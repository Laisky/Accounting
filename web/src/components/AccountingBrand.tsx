import { WalletCards } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './accounting-brand.css';

// AccountingBrand is the shared localized product identity for public and authenticated views.
export function AccountingBrand() {
  const { t } = useTranslation();
  return (
    <span className="accountingBrand">
      <WalletCards size={24} aria-hidden="true" />
      <span className="accountingBrandLabel">{t('common.brand')}</span>
    </span>
  );
}
