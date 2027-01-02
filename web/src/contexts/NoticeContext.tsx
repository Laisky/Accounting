import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTransientNotice } from '@/hooks/useTransientNotice';

export type NoticeTone = 'success' | 'error' | 'warning';
export type NoticeItem = {
  id: number;
  message: string;
  tone: NoticeTone;
  context?: string;
  warningKey?: string;
  signature?: string;
  dismissed: boolean;
  createdAt: number;
};
type Notice = {
  id: number;
  error: string;
  status: string;
  warning: string;
  undo: (() => void) | null;
};
type NoticeContextValue = Notice & {
  items: NoticeItem[];
  clearNotice: () => void;
  dismissItem: (id: number) => void;
  dismissAll: () => void;
  notifyError: (message: string) => void;
  notifyStatus: (message: string) => void;
  notifyUndo: (message: string, onUndo: () => void) => void;
  runUndo: () => void;
  reportWarning: (key: string, count: number, message: string, context: string) => void;
};

const NoticeContext = createContext<NoticeContextValue | null>(null);
const UNDO_WINDOW_MS = 10_000;
const MAX_HISTORY = 100;
const EMPTY_NOTICE: Notice = { id: 0, error: '', status: '', warning: '', undo: null };

function loadDismissed(storageKey?: string): Record<string, string> {
  if (!storageKey) return {};
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// One authenticated workspace owns all operation feedback and scoped financial caveats.
export function NoticeProvider({ children, userId }: { children: ReactNode; userId?: string }) {
  const storageKey = userId ? 'accounting:notice-dismissed:' + userId : undefined;
  const { value: notice, show, dismiss: hideToast } = useTransientNotice(EMPTY_NOTICE);
  const [items, setItems] = useState<NoticeItem[]>([]);
  const [dismissed, setDismissed] = useState(() => loadDismissed(storageKey));
  const dismissedRef = useRef(dismissed);
  const sequence = useRef(0);
  const warnings = useRef(new Map<string, { signature: string; id: number }>());
  useEffect(() => {
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(dismissed));
      } catch {
        /* optional browser persistence */
      }
    }
  }, [storageKey, dismissed]);
  const rememberDismissal = useCallback((next: Record<string, string>) => {
    const bounded = Object.fromEntries(Object.entries(next).slice(-500));
    dismissedRef.current = bounded;
    setDismissed(bounded);
  }, []);
  const append = useCallback((item: NoticeItem) => {
    setItems((previous) => [item, ...previous].slice(0, MAX_HISTORY));
  }, []);
  const publish = useCallback(
    (message: string, tone: NoticeTone, undo: (() => void) | null = null) => {
      const id = ++sequence.current;
      append({ id, message, tone, dismissed: false, createdAt: Date.now() });
      show(
        {
          id,
          error: tone === 'error' ? message : '',
          status: tone === 'success' ? message : '',
          warning: tone === 'warning' ? message : '',
          undo,
        },
        undo ? UNDO_WINDOW_MS : undefined,
      );
    },
    [append, show],
  );
  const notifyStatus = useCallback((message: string) => publish(message, 'success'), [publish]);
  const notifyError = useCallback((message: string) => publish(message, 'error'), [publish]);
  const notifyUndo = useCallback((message: string, undo: () => void) => publish(message, 'success', undo), [publish]);

  const reportWarning = useCallback(
    (key: string, count: number, message: string, context: string) => {
      const existing = warnings.current.get(key);
      if (count === 0) {
        if (existing) {
          setItems((previous) => previous.filter((item) => item.id !== existing.id));
          warnings.current.delete(key);
        }
        if (dismissedRef.current[key]) {
          const next = { ...dismissedRef.current };
          delete next[key];
          rememberDismissal(next);
        }
        return;
      }
      const signature = String(count);
      if (existing?.signature === signature) {
        setItems((previous) => {
          if (!previous.some((item) => item.id === existing.id)) {
            const item: NoticeItem = {
              id: existing.id,
              message,
              context,
              warningKey: key,
              signature,
              tone: 'warning',
              dismissed: dismissedRef.current[key] === signature,
              createdAt: Date.now(),
            };
            return [item, ...previous].slice(0, MAX_HISTORY);
          }
          return previous.map((item) =>
            item.id === existing.id && (item.message !== message || item.context !== context)
              ? { ...item, message, context }
              : item,
          );
        });
        return;
      }
      const id = ++sequence.current;
      const isDismissed = dismissedRef.current[key] === signature;
      if (!isDismissed && dismissedRef.current[key]) {
        const next = { ...dismissedRef.current };
        delete next[key];
        rememberDismissal(next);
      }
      warnings.current.set(key, { signature, id });
      setItems((previous) =>
        [
          {
            id,
            message,
            context,
            warningKey: key,
            signature,
            tone: 'warning' as const,
            dismissed: isDismissed,
            createdAt: Date.now(),
          },
          ...previous.filter((item) => item.warningKey !== key),
        ].slice(0, MAX_HISTORY),
      );
      if (!isDismissed) show({ id, error: '', status: '', warning: message, undo: null });
    },
    [show, rememberDismissal],
  );

  const dismissItems = useCallback(
    (ids: number[]) => {
      const selected = items.filter((item) => ids.includes(item.id));
      const next = { ...dismissedRef.current };
      for (const item of selected) {
        if (item.warningKey && item.signature) next[item.warningKey] = item.signature;
      }
      rememberDismissal(next);
      setItems((previous) => previous.map((item) => (ids.includes(item.id) ? { ...item, dismissed: true } : item)));
      if (ids.includes(notice.id)) hideToast();
    },
    [items, notice.id, hideToast, rememberDismissal],
  );
  const dismissItem = useCallback((id: number) => dismissItems([id]), [dismissItems]);
  const dismissAll = useCallback(() => dismissItems(items.map((item) => item.id)), [dismissItems, items]);
  const clearNotice = useCallback(() => {
    dismissItem(notice.id);
    hideToast();
  }, [dismissItem, notice.id, hideToast]);
  const runUndo = useCallback(() => {
    const action = notice.undo;
    clearNotice();
    action?.();
  }, [clearNotice, notice.undo]);

  const value = useMemo(
    () => ({
      ...notice,
      items,
      clearNotice,
      dismissItem,
      dismissAll,
      notifyError,
      notifyStatus,
      notifyUndo,
      runUndo,
      reportWarning,
    }),
    [
      notice,
      items,
      clearNotice,
      dismissItem,
      dismissAll,
      notifyError,
      notifyStatus,
      notifyUndo,
      runUndo,
      reportWarning,
    ],
  );

  return <NoticeContext value={value}>{children}</NoticeContext>;
}

export function useNotice(): NoticeContextValue {
  const value = useContext(NoticeContext);
  if (!value) throw new Error('useNotice must be used within NoticeProvider');
  return value;
}

// Unknown/loading data must be undefined so it never resets an acknowledged warning.
export function useScopedWarning(key: string, count: number | undefined, message: string, context: string) {
  const reportWarning = useContext(NoticeContext)?.reportWarning;
  useEffect(() => {
    if (count !== undefined) reportWarning?.(key, count, message, context);
  }, [reportWarning, key, count, message, context]);
}
