import { SearchSelect } from '@/components/ui/SearchSelect';
import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { changeAppLanguage, supportedLanguages, type SupportedLanguage } from '../i18n';
import { IconChoiceMenu } from './IconChoiceMenu';
import './language-selector.css';

type LanguageOption = { code: SupportedLanguage; label: string };

const languages: LanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'zh', label: '简体中文' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'ja', label: '日本語' },
];

type LanguageSelectorProps = {
  className?: string;
  compact?: boolean;
};

// LanguageSelector renders an accessible language switcher as a compact menu or a native settings select.
export function LanguageSelector({ className, compact = false }: LanguageSelectorProps) {
  const { i18n, t } = useTranslation();
  const current = normalizeCurrent(i18n.language);
  const label = t('mobile.a11y.selectLanguage');

  // handleChange receives a select change event and switches the active application language.
  const handleChange = (event: { target: { value: string } }) => {
    void changeAppLanguage(event.target.value);
  };

  if (compact) {
    return (
      <IconChoiceMenu
        className={className}
        label={label}
        icon={Languages}
        value={current}
        choices={languages.map(({ code, label }) => ({ value: code, label, lang: code, icon: Languages }))}
        onChange={(language) => void changeAppLanguage(language)}
      />
    );
  }

  return (
    <label className={`languageSelector ${className ?? ''}`.trim()}>
      <span className="languageSelectorLabel">
        <Languages size={16} aria-hidden="true" />
        {label}
      </span>
      <SearchSelect aria-label={label} value={current} onChange={handleChange}>
        {languages.map((language) => (
          <option key={language.code} value={language.code}>
            {language.label}
          </option>
        ))}
      </SearchSelect>
    </label>
  );
}

// normalizeCurrent receives the active i18next language and returns the matching supported base language.
function normalizeCurrent(language: string | undefined): SupportedLanguage {
  const base = language?.split('-')[0] as SupportedLanguage | undefined;
  return base && supportedLanguages.includes(base) ? base : 'en';
}
