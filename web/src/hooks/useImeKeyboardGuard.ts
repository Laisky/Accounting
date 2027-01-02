import { useEffect } from 'react';

// keyCode 229 covers browser/IME combinations where Enter confirming a candidate
// is dispatched after compositionend (notably WebKit).
export function isImeKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

// Protect IME keystrokes on every route. Leave the browser's default keyboard
// action intact; IME needs Escape, Enter and arrows to operate its candidate UI.
export function useImeKeyboardGuard() {
  useEffect(() => {
    let composing: EventTarget | null = null;
    let guardedForm: HTMLFormElement | null = null;
    let release: ReturnType<typeof setTimeout> | undefined;
    function onStart(event: Event) {
      composing = event.target;
    }
    function onEnd(event: Event) {
      if (event.target === composing) composing = null;
    }
    function formOf(target: EventTarget | null): HTMLFormElement | null {
      return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target.form : null;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (!isImeKey(event) && (!composing || event.target !== composing)) return;
      if (event.key === 'Enter' || event.keyCode === 229) {
        guardedForm = formOf(event.target);
        clearTimeout(release);
        release = setTimeout(() => {
          guardedForm = null;
        }, 0);
      }
      event.stopPropagation();
    }
    function onSubmit(event: Event) {
      if (event.target !== guardedForm && event.target !== formOf(composing)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    document.addEventListener('compositionstart', onStart, true);
    document.addEventListener('compositionend', onEnd, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('submit', onSubmit, true);
    return () => {
      clearTimeout(release);
      document.removeEventListener('compositionstart', onStart, true);
      document.removeEventListener('compositionend', onEnd, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('submit', onSubmit, true);
    };
  }, []);
}
