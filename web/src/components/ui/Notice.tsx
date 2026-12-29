import type { ReactNode } from 'react';
import './ui.css';

type NoticeTone = 'info' | 'success' | 'error' | 'warning';

type NoticeProps = {
  tone?: NoticeTone;
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
};

// Notice is the shared translatable status/error banner primitive. The live region contains
// only the message; optional controls remain separate so they keep their accessible names.
export function Notice({ tone = 'info', children, className, actions }: NoticeProps) {
  const toneClass = tone === 'info' ? '' : `ui-notice-${tone}`;
  return (
    <div className={['ui-notice', toneClass, className].filter(Boolean).join(' ')}>
      <span className="ui-notice-message" role={tone === 'error' ? 'alert' : 'status'} aria-atomic="true">
        {children}
      </span>
      {actions ? <div className="ui-notice-actions">{actions}</div> : null}
    </div>
  );
}
