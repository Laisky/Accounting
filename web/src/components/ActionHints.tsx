import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './action-hints.css';
import { actionHintText } from './actionHintPolicy';

const actions =
  'button, [role="button"], a[href], summary, input[type="submit"], input[type="button"], input[type="reset"]';
const revealDelay = 350;
const leaveDelay = 160;

type Hint = { anchor: HTMLElement; text: string; name: string };

function clean(value: string | null | undefined) {
  return value?.replace(/\s+/g, ' ').trim() ?? '';
}

function actionAt(target: EventTarget | null, pointer = false): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const action = target.closest<HTMLElement>(actions);
  // Timestamps retain their independent browser-managed exact UTC hover hint.
  const nativeHint = target.closest('[title]');
  if (pointer && nativeHint && nativeHint !== action && action?.contains(nativeHint)) return null;
  return action;
}

// Accessible names can be supplied by aria-label/labelledby or visually hidden
// text. Inspect only rendered text, not SVG icon metadata or hidden labels.
function visibleActionText(anchor: HTMLElement): string {
  if (anchor instanceof HTMLInputElement) return clean(anchor.value);
  const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
  const words: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest('svg') || !clean(node.textContent)) continue;
    let hidden = false;
    for (let element: HTMLElement | null = parent; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        style.opacity === '0' ||
        style.clipPath !== 'none' ||
        (style.clip !== 'auto' && style.clip !== '')
      ) {
        hidden = true;
        break;
      }
      if (element === anchor) break;
    }
    if (hidden) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!Array.from(range.getClientRects()).some((rect) => rect.width > 1 && rect.height > 1)) continue;
    words.push(node.textContent ?? '');
  }
  return clean(words.join(' '));
}

function readHint(anchor: HTMLElement): Hint | null {
  if (!anchor.isConnected || anchor.closest('[inert], [aria-hidden="true"]')) return null;
  const labelledBy = anchor
    .getAttribute('aria-labelledby')
    ?.split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
  const name =
    clean(labelledBy) ||
    clean(anchor.getAttribute('aria-label')) ||
    clean(anchor instanceof HTMLInputElement ? anchor.value : (anchor.innerText ?? anchor.textContent));
  const text = actionHintText(name, visibleActionText(anchor), clean(anchor.getAttribute('data-action-hint')));
  return text ? { anchor, name, text } : null;
}

// ActionHints is the single app-wide visual hint layer for native and custom actions,
// including portal dialogs. Icon-only actions use their localized accessible names;
// data-action-hint can specify a more useful label without changing the action's name.
export function ActionHints() {
  const [hint, setHint] = useState<Hint | null>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    let hovered: HTMLElement | null = null;
    let focused: HTMLElement | null = null;
    let active: HTMLElement | null = null;
    let pointerFocus = false;
    const canHover = () => window.matchMedia('(any-hover: hover)').matches;
    let showTimer: ReturnType<typeof setTimeout> | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;

    const cancelHide = () => clearTimeout(hideTimer);
    const hide = () => {
      clearTimeout(showTimer);
      cancelHide();
      active = null;
      setHint(null);
    };
    const show = (anchor: HTMLElement, delay: number) => {
      cancelHide();
      if (active === anchor) return;
      hide();
      active = anchor;
      const reveal = () => {
        const next = readHint(anchor);
        if (next) setHint(next);
        else hide();
      };
      if (delay) showTimer = setTimeout(reveal, delay);
      else reveal();
    };
    const hideSoon = () => {
      cancelHide();
      clearTimeout(showTimer);
      // A small bridge lets people move their pointer into the hint without
      // dismissing it, including when they use screen magnification.
      hideTimer = setTimeout(hide, leaveDelay);
    };
    const overHint = (target: EventTarget | null) =>
      target instanceof Node && Boolean(tooltip.current?.contains(target));

    const pointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !canHover()) return;
      if (overHint(event.target)) {
        cancelHide();
        return;
      }
      const next = actionAt(event.target, true);
      if (hovered === next) return;
      hovered = next;
      if (next) show(next, revealDelay);
      else if (focused && active !== focused) show(focused, 0);
      else if (!focused) hideSoon();
    };
    const pointerOut = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !canHover()) return;
      if (overHint(event.relatedTarget)) {
        cancelHide();
        return;
      }
      if (overHint(event.target)) {
        const next = actionAt(event.relatedTarget, true);
        if (next === active) {
          hovered = next;
          return;
        }
      } else if (!hovered || actionAt(event.target, true) !== hovered) {
        return;
      }
      if (actionAt(event.relatedTarget, true) === hovered && hovered) return;
      hovered = null;
      if (focused && active !== focused) show(focused, 0);
      else if (!focused) hideSoon();
    };
    const focusIn = (event: FocusEvent) => {
      const next = actionAt(event.target);
      if (!pointerFocus && next && next === event.target && next.matches(':focus-visible')) {
        focused = next;
        show(next, 0);
      }
    };
    const focusOut = (event: FocusEvent) => {
      if (!focused || actionAt(event.target) !== focused) return;
      focused = null;
      if (hovered && active !== hovered) show(hovered, revealDelay);
      else if (!hovered) hide();
    };
    const pointerDown = () => {
      pointerFocus = true;
      focused = null;
      hide();
    };
    const keyDown = (event: KeyboardEvent) => {
      // Never change key handling or interfere with an active IME composition.
      if (event.isComposing || event.keyCode === 229) return;
      pointerFocus = false;
      if (['Escape', 'Enter', ' '].includes(event.key)) hide();
    };

    document.addEventListener('pointerover', pointerOver, true);
    document.addEventListener('pointerout', pointerOut, true);
    document.addEventListener('focusin', focusIn);
    document.addEventListener('focusout', focusOut);
    document.addEventListener('pointerdown', pointerDown, true);
    document.addEventListener('keydown', keyDown, true);
    window.addEventListener('blur', hide);
    return () => {
      clearTimeout(showTimer);
      cancelHide();
      document.removeEventListener('pointerover', pointerOver, true);
      document.removeEventListener('pointerout', pointerOut, true);
      document.removeEventListener('focusin', focusIn);
      document.removeEventListener('focusout', focusOut);
      document.removeEventListener('pointerdown', pointerDown, true);
      document.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  useLayoutEffect(() => {
    const element = tooltip.current;
    if (!hint || !element) return undefined;
    const { anchor } = hint;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const box = element.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= height || rect.right <= 0 || rect.left >= width) {
        element.style.visibility = 'hidden';
        return;
      }
      const margin = 8;
      const gap = 4;
      const left = Math.min(Math.max(rect.left + (rect.width - box.width) / 2, margin), width - box.width - margin);
      const top = rect.top >= box.height + margin + gap ? rect.top - box.height - gap : rect.bottom + gap;
      element.style.left = `${Math.max(margin, left)}px`;
      element.style.top = `${Math.max(margin, Math.min(top, height - box.height - margin))}px`;
      element.style.visibility = 'visible';
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);

    // Use the visible tooltip as a description only when it adds information to
    // the existing accessible name. Repeated names need not be announced twice.
    const describe = !hint.name.includes(hint.text) && !anchor.hasAttribute('aria-description');
    if (describe) {
      anchor.setAttribute('aria-describedby', [anchor.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
    }
    const observer = new MutationObserver(() => {
      const next = readHint(anchor);
      if (!next) setHint(null);
      else if (next.text !== hint.text || next.name !== hint.name) setHint(next);
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-label', 'aria-labelledby', 'data-action-hint', 'aria-hidden', 'inert'],
    });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      if (describe) {
        const ids =
          anchor
            .getAttribute('aria-describedby')
            ?.split(/\s+/)
            .filter((item) => item !== id) ?? [];
        if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '));
        else anchor.removeAttribute('aria-describedby');
      }
    };
  }, [hint, id]);

  return hint
    ? createPortal(
        <div ref={tooltip} id={id} className="actionHint" role="tooltip">
          {hint.text}
        </div>,
        document.body,
      )
    : null;
}
