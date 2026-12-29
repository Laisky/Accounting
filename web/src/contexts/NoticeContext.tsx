import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useTransientNotice } from '@/hooks/useTransientNotice';

type Notice = {
  error: string;
  status: string;
  undo: (() => void) | null;
};

type NoticeContextValue = Notice & {
  clearNotice: () => void;
  notifyError: (message: string) => void;
  notifyStatus: (message: string) => void;
  // notifyUndo shows a status message with an Undo action that auto-dismisses after 10s.
  notifyUndo: (message: string, onUndo: () => void) => void;
  runUndo: () => void;
};

const NoticeContext = createContext<NoticeContextValue | null>(null);

type NoticeProviderProps = {
  children: ReactNode;
};

const UNDO_WINDOW_MS = 10_000;
const EMPTY_NOTICE: Notice = { error: '', status: '', undo: null };

// NoticeProvider owns transient, translatable status/error banners and the undo window.
export function NoticeProvider({ children }: NoticeProviderProps) {
  const { value: notice, show, dismiss: clearNotice } = useTransientNotice(EMPTY_NOTICE);

  const notifyStatus = useCallback((message: string) => show({ error: '', status: message, undo: null }), [show]);

  const notifyError = useCallback((message: string) => show({ error: message, status: '', undo: null }), [show]);

  const notifyUndo = useCallback(
    (message: string, onUndo: () => void) => show({ error: '', status: message, undo: onUndo }, UNDO_WINDOW_MS),
    [show],
  );

  const runUndo = useCallback(() => {
    const action = notice.undo;
    clearNotice();
    action?.();
  }, [clearNotice, notice.undo]);

  const value = useMemo(
    () => ({ ...notice, clearNotice, notifyError, notifyStatus, notifyUndo, runUndo }),
    [notice, clearNotice, notifyError, notifyStatus, notifyUndo, runUndo],
  );

  return <NoticeContext value={value}>{children}</NoticeContext>;
}

// useNotice returns the current shell notices and their updaters.
export function useNotice(): NoticeContextValue {
  const value = useContext(NoticeContext);
  if (!value) {
    throw new Error('useNotice must be used within NoticeProvider');
  }

  return value;
}
