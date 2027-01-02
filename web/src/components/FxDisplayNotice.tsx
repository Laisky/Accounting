import { useTranslation } from 'react-i18next';
import type { FxSnapshot } from '@/lib/money';
import { Timestamp } from './Timestamp';
import './fx-display-notice.css';

// Native facts never change. The notice identifies a reference-rate display
// estimate, and makes a stale or unavailable snapshot explicit.
export function FxDisplayNotice({
  sourceCurrency,
  targetCurrency,
  snapshot,
  available,
}: {
  sourceCurrency: string;
  targetCurrency: string;
  snapshot?: FxSnapshot;
  available: boolean;
}) {
  const { t } = useTranslation();
  if (sourceCurrency === targetCurrency) return null;
  return (
    <p className="fxDisplayNotice" role="status">
      {available && snapshot ? (
        <>
          {t(snapshot.stale ? 'mobile.fx.stale' : 'mobile.fx.estimate', {
            currency: targetCurrency,
            source: snapshot.source,
          })}{' '}
          · <Timestamp value={snapshot.updatedAt}>{new Date(snapshot.updatedAt).toLocaleString()}</Timestamp>
        </>
      ) : (
        t('mobile.fx.unavailable', { currency: targetCurrency, sourceCurrency })
      )}
    </p>
  );
}
