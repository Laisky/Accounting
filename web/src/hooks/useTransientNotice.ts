import { useCallback, useEffect, useRef, useState } from 'react';

const NOTICE_WINDOW_MS = 5_000;

// useTransientNotice owns one operation notification and its expiry. Replacing even an identical
// message starts a fresh window; explicit dismissal and unmount cancel the outstanding timer.
export function useTransientNotice<Value>(empty: Value) {
  const [value, setValue] = useState(() => empty);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTimer = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    stopTimer();
    setValue(() => empty);
  }, [empty, stopTimer]);

  const show = useCallback(
    (next: Value, duration = NOTICE_WINDOW_MS) => {
      stopTimer();
      setValue(() => next);
      timer.current = setTimeout(dismiss, duration);
    },
    [dismiss, stopTimer],
  );

  useEffect(() => stopTimer, [stopTimer]);

  return { value, show, dismiss };
}
