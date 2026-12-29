import type { Entry } from '@/lib/api/ledger';
import { formatEntryNativeAmount, formatMoney } from '@/lib/money';
import './native-transfer-amount.css';

// Keep each observed transfer leg intact in tight amount columns; only break between legs.
export function EntryNativeAmount({ entry }: { entry: Entry }) {
  const legs = entry.transferLegs;
  if (!legs) return <b>{formatEntryNativeAmount(entry)}</b>;
  return (
    <b className="nativeTransferAmount">
      <span>{formatMoney(legs.sourceAmountCents, legs.sourceCurrency)}</span>
      <span>→ {formatMoney(legs.destinationAmountCents, legs.destinationCurrency)}</span>
    </b>
  );
}
