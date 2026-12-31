import { BookOpen, CalendarDays, ChevronDown, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { localInputTimestamp } from '@/lib/timestamp';
import { type BookListItem } from '@/lib/api/ledger';
import { RecordChoiceField } from './RecordChoiceField';

type Props = {
  books: BookListItem[];
  bookId: string;
  occurredAt: string;
  timestamp?: string;
  onBookChange: (value: string) => void;
  onDateChange: (value: string) => void;
};

export function RecordTopBar({ books, bookId, occurredAt, timestamp, onBookChange, onDateChange }: Props) {
  const { t, i18n } = useTranslation();
  const date = new Date(occurredAt);
  const label = Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(i18n.language, { month: 'short', day: 'numeric' }).format(date) +
      ' · ' +
      date.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return (
    <div className="recordTopBar">
      <RecordChoiceField
        icon={<BookOpen size={18} />}
        label={t('mobile.a11y.switchBook')}
        value={bookId}
        choices={books.map((book) => ({ value: book.id, label: book.name }))}
        placeholder={t('common.noBookYet')}
        onChange={onBookChange}
      />
      <label className="recordDateControl recordCompactChoice" title={timestamp ?? localInputTimestamp(occurredAt)}>
        <CalendarDays size={18} aria-hidden="true" />
        <span>{label}</span>
        <input
          aria-label={t('mobile.record.time')}
          type="datetime-local"
          title={timestamp ?? localInputTimestamp(occurredAt)}
          aria-description={timestamp ?? localInputTimestamp(occurredAt)}
          value={occurredAt}
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              /* Input remains directly editable. */
            }
          }}
          onChange={(event) => onDateChange(event.target.value)}
        />
      </label>
    </div>
  );
}

export function RecordAccountControl({
  name,
  label,
  expanded,
  disabled,
  onClick,
}: {
  name: string;
  label: string;
  expanded: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="recordField recordFieldTrigger recordCompactChoice recordAccountControl"
      aria-label={label}
      aria-description={name}
      data-action-hint={`${label}: ${name}`}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      onClick={onClick}
    >
      <Wallet size={18} aria-hidden="true" />
      <span className="recordFieldValue">
        <span className="recordFieldText">{name}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </span>
    </button>
  );
}
