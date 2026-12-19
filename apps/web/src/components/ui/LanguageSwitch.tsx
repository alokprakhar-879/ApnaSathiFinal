import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function LanguageSwitch() {
  const { i18n, t } = useTranslation();
  const isHindi = i18n.language === 'hi';

  const toggleLanguage = () => {
    const next = isHindi ? 'en' : 'hi';
    void i18n.changeLanguage(next);
    document.documentElement.lang = next;
  };

  return (
    <button
      type="button"
      className="tap-control"
      onClick={toggleLanguage}
      aria-label={t('a11y.languageLabel')}
    >
      <Languages size={20} aria-hidden="true" />
      <span>{isHindi ? 'English' : 'हिंदी'}</span>
    </button>
  );
}
