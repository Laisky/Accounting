import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

// Native details provide mouse, keyboard and screen-reader disclosure.
// A search-scoped key at the call site restores the normal collapsed state
// after clearing search, without maintaining a parallel expansion state.
export function PickerGroup({
  label,
  icon,
  count,
  open = false,
  className = '',
  children,
}: {
  label: string;
  icon?: ReactNode;
  count?: number;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={'categorySheetGroup ' + className} open={open} aria-label={label}>
      <summary>
        {icon ? <span>{icon}</span> : null}
        <b>
          {label}
          {count !== undefined ? <small className="pickerGroupCount">{count}</small> : null}
        </b>
        <ChevronDown className="categorySheetChevron" size={18} aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}
