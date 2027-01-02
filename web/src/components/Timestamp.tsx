import type { ReactNode } from 'react';
import { utcTimestamp } from '@/lib/timestamp';
import './timestamp.css';

type TimestampProps = {
  value: string;
  children?: ReactNode;
  className?: string;
  // Standalone read-only timestamps need keyboard access, but dates inside a
  // transaction button must not introduce a second tab stop.
  focusable?: boolean;
};

// Timestamp keeps the localized label while exposing the original instant in UTC.
export function Timestamp({ value, children, className, focusable = false }: TimestampProps) {
  const timestamp = utcTimestamp(value);
  if (!timestamp) return <span className={className}>{children ?? value}</span>;
  return (
    <time
      className={className}
      dateTime={timestamp}
      title={timestamp}
      tabIndex={focusable ? 0 : undefined}
      aria-description={timestamp}
      data-utc-timestamp={focusable ? timestamp : undefined}
    >
      {children ?? value}
    </time>
  );
}

// Calendar labels are days, months, and report periods rather than instants.
// Exposing their ISO calendar identifier avoids inventing a midnight timestamp.
export function CalendarPeriod({ value, children }: { value: string; children: ReactNode }) {
  return <span title={value}>{children}</span>;
}
