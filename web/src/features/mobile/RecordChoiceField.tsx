import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { Sheet } from '@/components/ui/Sheet';

type Choice = { value: string; label: string };

export function RecordChoiceField({
  label,
  value,
  choices,
  placeholder = '—',
  onChange,
}: {
  label: string;
  value: string;
  choices: Choice[];
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const [openLocation, setOpenLocation] = useState<string | null>(null);
  const open = openLocation === location.key;
  const close = useCallback(() => setOpenLocation(null), []);
  const selected = choices.find((choice) => choice.value === value);
  const text = selected?.label ?? placeholder;
  const canChoose = choices.length > 1 || (choices.length === 1 && !selected);
  if (!canChoose) {
    return (
      <div className="recordField recordFieldStatic" role="group" aria-label={label}>
        <span className="recordFieldLabel">{label}</span>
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
        className="recordField recordFieldTrigger"
        aria-label={label}
        aria-description={text}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpenLocation(location.key)}
      >
        <span className="recordFieldLabel">{label}</span>
        <span className="recordFieldValue">
          <span className="recordFieldText" title={text}>
            {text}
          </span>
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
