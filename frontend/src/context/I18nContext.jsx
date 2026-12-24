import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { isLoaded, loadLanguage, savedLanguage, saveLanguage, translate } from '../i18n';

const I18nContext = createContext();

export function I18nProvider({ children }) {
  // main.jsx loads the saved language before the first render. If that failed, English shows
  // for this visit and the saved choice is kept for the next one.
  const [lang, setLangState] = useState(() => (isLoaded(savedLanguage()) ? savedLanguage() : 'en'));

  useEffect(() => {
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  // Switches once the words are here, so the page never shows one language in the other's layout.
  const setLang = useCallback(async (next) => {
    if (!await loadLanguage(next)) return;
    saveLanguage(next);
    setLangState(next);
  }, []);

  const t = (key) => translate(lang, key);

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
