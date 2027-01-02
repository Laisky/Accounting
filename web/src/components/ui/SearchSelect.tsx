import { Check, ChevronDown } from 'lucide-react';
import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useImeInput } from '@/hooks/useImeInput';
import { isImeKey } from '@/hooks/useImeKeyboardGuard';
import './search-select.css';

type Option = { value: string; label: string; disabled?: boolean };
type Props = {
  value: string | undefined;
  className?: string;
  onChange: (event: { target: { value: string } }) => void;
  children: ReactNode;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-required'?: boolean;
  placeholder?: string;
  'data-import-required'?: boolean;
  onOpen?: () => void;
};

function optionText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      typeof child === 'string' || typeof child === 'number'
        ? String(child)
        : isValidElement<{ children?: ReactNode }>(child)
          ? optionText(child.props.children)
          : '',
    )
    .join('');
}

function collectOptions(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap((node) => {
    if (!isValidElement<{ children?: ReactNode; value?: string; disabled?: boolean }>(node)) return [];
    if (node.type !== 'option') return collectOptions(node.props.children);
    const label = optionText(node.props.children);
    return [{ value: node.props.value ?? label, label, disabled: node.props.disabled }];
  });
}

const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
function fuzzyOptionMatch(label: string, query: string) {
  const target = normalize(label);
  return normalize(query)
    .trim()
    .split(/\s+/)
    .every((word) => {
      let cursor = 0;
      for (const character of word) {
        cursor = target.indexOf(character, cursor) + 1;
        if (cursor === 0) return false;
      }
      return true;
    });
}

export function SearchSelect({
  value = '',
  className,
  children,
  onChange,
  disabled,
  onOpen,
  placeholder,
  ...attributes
}: Props) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const open = anchor !== null;
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const options = collectOptions(children);
  const selected = options.find((option) => option.value === value);
  const label = selected?.label ?? (value ? t('common.optionUnavailable') : (placeholder ?? t('common.selectOption')));
  const close = (restore = true) => {
    setAnchor(null);
    if (restore) trigger.current?.focus();
  };
  const show = () => {
    if (disabled || open) return;
    onOpen?.();
    setAnchor(trigger.current);
  };
  return (
    <>
      <button
        {...attributes}
        ref={trigger}
        type="button"
        className={['searchSelect', className].filter(Boolean).join(' ')}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-description={label}
        data-value={value}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (isImeKey(event.nativeEvent)) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show();
          }
        }}
      >
        <span>{label}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open &&
        !disabled &&
        anchor &&
        createPortal(
          <SelectPopup
            anchor={anchor}
            id={id}
            options={options}
            value={value}
            label={attributes['aria-label'] ?? t('common.selectOption')}
            close={close}
            choose={(next) => {
              close();
              if (next !== value) onChange({ target: { value: next } });
            }}
          />,
          document.body,
        )}
    </>
  );
}

function SelectPopup({
  anchor,
  id,
  options,
  value,
  label,
  close,
  choose,
}: {
  anchor: HTMLButtonElement;
  id: string;
  options: Option[];
  value: string;
  label: string;
  close: (restore?: boolean) => void;
  choose: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [index, setIndex] = useState(0);
  const [position, setPosition] = useState<CSSProperties>({ left: 0, top: 0, width: 0, maxHeight: 0 });
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const searchInput = useImeInput(search, (next) => {
    setSearch(next);
    setIndex(0);
  });
  const exact = normalize(search).trim();
  const matching = options.filter((option) => fuzzyOptionMatch(option.label, search));
  // A typed exact label must win over fuzzy subsequence matches (e.g. EUR vs. Choose currency).
  if (exact) matching.sort((a, b) => Number(normalize(b.label) === exact) - Number(normalize(a.label) === exact));
  const enabled = matching.filter((option) => !option.disabled);
  const active = enabled[Math.min(index, Math.max(0, enabled.length - 1))];
  useEffect(() => {
    function place() {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(Math.max(rect.width, 180), window.innerWidth - 16);
      const below = (window.visualViewport?.height ?? window.innerHeight) - rect.bottom - 8;
      const above = rect.top - 8;
      const up = below < 180 && above > below;
      const maxHeight = Math.max(80, Math.min(320, up ? above : below));
      setPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        top: up ? undefined : rect.bottom + 4,
        bottom: up ? window.innerHeight - rect.top + 4 : undefined,
        width,
        maxHeight,
      });
    }
    place();
    input.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!popup.current?.contains(event.target as Node) && !anchor.contains(event.target as Node)) close(false);
    };
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true);
    };
    // Only the anchored popup lifecycle needs to register listeners.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);
  useEffect(() => {
    const container = popup.current?.querySelector<HTMLElement>('.searchSelectOptions');
    const option = popup.current?.querySelector<HTMLElement>('[data-active=true]');
    if (!container || !option) return;
    const outer = container.getBoundingClientRect();
    const inner = option.getBoundingClientRect();
    if (inner.top < outer.top) container.scrollTop -= outer.top - inner.top;
    else if (inner.bottom > outer.bottom) container.scrollTop += inner.bottom - outer.bottom;
  }, [active?.value]);
  return (
    <div className="searchSelectPopup" ref={popup} style={position}>
      <input
        {...searchInput}
        ref={input}
        role="searchbox"
        aria-label={t('common.filterOptions')}
        placeholder={t('common.filterOptions')}
        aria-controls={id}
        aria-activedescendant={active ? id + '-' + matching.indexOf(active) : undefined}
        onKeyDown={(event) => {
          if (isImeKey(event.nativeEvent)) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
          if (event.key === 'Tab') close();
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setIndex((previous) =>
              Math.max(0, Math.min(enabled.length - 1, previous + (event.key === 'ArrowDown' ? 1 : -1))),
            );
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            if (active) choose(active.value);
          }
        }}
      />
      <div id={id} className="searchSelectOptions" role="listbox" aria-label={label}>
        {matching.map((option, optionIndex) => (
          <button
            type="button"
            role="option"
            id={id + '-' + optionIndex}
            key={option.value}
            aria-selected={option.value === value}
            disabled={option.disabled}
            data-value={option.value}
            data-active={active?.value === option.value}
            tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(option.value)}
          >
            <span>{option.label}</span>
            {option.value === value ? <Check size={16} aria-hidden="true" /> : null}
          </button>
        ))}
        {!matching.length && <p role="status">{t('common.noMatchingOptions')}</p>}
      </div>
    </div>
  );
}
