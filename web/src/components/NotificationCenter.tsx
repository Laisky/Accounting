import { Bell, CheckCircle2, AlertTriangle, CircleAlert, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotice } from '@/contexts/NoticeContext';
import { useDismiss } from '@/hooks/useDismiss';
import { Notification } from '@/components/ui/Notification';
import './notification-center.css';

const icons = { success: CheckCircle2, error: CircleAlert, warning: AlertTriangle };

export function NotificationToast() {
  const { error, status, warning, undo, runUndo, clearNotice } = useNotice();
  const message = error || status || warning;
  return message ? (
    <Notification
      message={message}
      tone={error ? 'error' : warning ? 'warning' : 'success'}
      className="globalNotificationToast"
      onDismiss={clearNotice}
      onUndo={undo ? runUndo : undefined}
    />
  ) : null;
}

// Anchored nonmodal notification center; the active inbox and dismissed history share one source.
export function NotificationCenter() {
  const { t } = useTranslation();
  const { items, dismissItem, dismissAll, id: toastId, undo, runUndo } = useNotice();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const inbox = useRef<HTMLButtonElement>(null);
  const count = items.filter((item) => !item.dismissed).length;
  const displayed = items.filter((item) => item.dismissed === history);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);
  return (
    <div
      className="notificationCenter"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        className="notificationBell"
        aria-label={t('common.notifications.title')}
        aria-description={t('common.notifications.unread', { count })}
        aria-expanded={open}
        aria-controls="notification-center-panel"
        onClick={() => {
          setOpen((value) => !value);
          setHistory(false);
        }}
      >
        <Bell size={21} aria-hidden="true" />
        {count ? (
          <span className="notificationBadge" aria-label={t('common.notifications.unread', { count })}>
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </button>
      {open ? (
        <section
          id="notification-center-panel"
          className="notificationPanel"
          aria-label={t('common.notifications.title')}
        >
          <header className="notificationHeading">
            <h2>{t('common.notifications.title')}</h2>
            <button
              type="button"
              aria-label={t('common.notifications.close')}
              onClick={() => {
                close();
                button.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          </header>
          <div className="notificationTabs">
            <button ref={inbox} type="button" aria-pressed={!history} onClick={() => setHistory(false)}>
              {t('common.notifications.inbox')}
              {count ? ' (' + count + ')' : ''}
            </button>
            <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>
              {t('common.notifications.history')}
            </button>
            {!history && count ? (
              <button
                type="button"
                className="notificationClear"
                onClick={() => {
                  dismissAll();
                  inbox.current?.focus();
                }}
              >
                {t('common.notifications.clear')}
              </button>
            ) : null}
          </div>
          {displayed.length ? (
            <ul className="notificationList">
              {displayed.map((item) => {
                const Icon = icons[item.tone];
                return (
                  <li key={item.id} className={'notificationRow notificationRow-' + item.tone}>
                    <Icon size={18} aria-hidden="true" />
                    <div className="notificationText">
                      <span className="notificationTone">
                        {t('common.notifications.' + item.tone)} ·{' '}
                        {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <div className="notificationMessage">{item.message}</div>
                      {!history && item.id === toastId && undo ? (
                        <button type="button" onClick={runUndo}>
                          {t('common.undo')}
                        </button>
                      ) : null}
                      {item.context ? <small>{item.context}</small> : null}
                    </div>
                    {!history ? (
                      <button
                        type="button"
                        aria-label={t('common.dismissNotification') + ': ' + item.message}
                        onClick={() => {
                          dismissItem(item.id);
                          inbox.current?.focus();
                        }}
                      >
                        <X size={17} />
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="notificationEmpty">
              {t(history ? 'common.notifications.emptyHistory' : 'common.notifications.empty')}
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
