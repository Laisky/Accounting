import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { Sheet } from '@/components/ui/Sheet';

type Choice = { value: string; label: string };

type RecordChoiceProps = {
  label: string;
  value: string;
  choices: Choice[];
  placeholder?: string;
  onChange: (value: string) => void;
  icon?: ReactNode;
  variant?: 'currency' | 'control';
};

export function RecordChoiceField(props: RecordChoiceProps) {
  const { key } = useLocation();
  // Remount the transient chooser on navigation; going Back must not reopen it.
  return <RecordChoiceControl key={key} {...props} />;
}

function RecordChoiceControl({
  label,
  value,
  choices,
  placeholder = '—',
  onChange,
  icon,
  variant = 'control',
}: RecordChoiceProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const selected = choices.find((choice) => choice.value === value);
  const text = selected?.label ?? placeholder;
  const canChoose = choices.length > 1 || (choices.length === 1 && !selected);
  if (!canChoose) {
    return (
      <div
        className={`recordField recordFieldStatic recordCompactChoice recordChoice-${variant}`}
        role="group"
        aria-label={label}
      >
        {icon ? (
          <span className="recordFieldIcon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className="recordFieldValue" title={text}>
          {text}
        </span>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        className={`recordField recordFieldTrigger recordCompactChoice recordChoice-${variant}`}
        aria-label={label}
        aria-description={text}
        data-action-hint={`${label}: ${text}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {icon ? (
          <span className="recordFieldIcon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className="recordFieldValue">
          <span className="recordFieldText">{text}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </button>
      {open &&
        createPortal(
          <Sheet open title={label} closeLabel={t('mobile.shortcuts.close')} onClose={close}>
            <div className="recordChoiceOptions">
              {choices.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className="recordChoiceOption"
                  aria-pressed={value === choice.value}
                  onClick={() => {
                    onChange(choice.value);
                    close();
                  }}
                >
                  <span>{choice.label}</span>
                  {value === choice.value ? <Check size={18} aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          </Sheet>,
          document.body,
        )}
    </>
  );
}
