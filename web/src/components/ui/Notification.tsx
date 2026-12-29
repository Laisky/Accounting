import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Notice } from './Notice';

type NotificationProps = {
  message: string;
  tone?: 'success' | 'error';
  className?: string;
  onDismiss: () => void;
  onUndo?: () => void;
};

// Notification provides a common operation-feedback banner with accessible dismissal.
export function Notification({ message, tone = 'success', className, onDismiss, onUndo }: NotificationProps) {
  const { t } = useTranslation();
  const dismissLabel = t('common.dismissNotification');
  return (
    <Notice
      tone={tone}
      className={className}
      actions={
        <>
          {onUndo ? (
            <button type="button" className="ui-notice-undo" onClick={onUndo}>
              {t('common.undo')}
            </button>
          ) : null}
          <button
            type="button"
            className="ui-notice-dismiss"
            onClick={onDismiss}
            aria-label={dismissLabel}
            title={dismissLabel}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </>
      }
    >
      {message}
    </Notice>
  );
}
