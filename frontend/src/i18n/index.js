import en from './en';

const LANG_KEY = 'smartfin-lang';

// English ships with the app and is the fallback. Hebrew is fetched when it is chosen; the
// service worker keeps it, so it also opens offline.
const loaded = { en };
const loaders = { he: () => import('./he') };

export function savedLanguage() {
  try { return localStorage.getItem(LANG_KEY) || 'en'; } catch { return 'en'; }
}

export function saveLanguage(lang) {
  try { localStorage.setItem(LANG_KEY, lang); } catch { /* storage blocked */ }
}

/** Resolves to whether the language can be shown now. */
export async function loadLanguage(lang) {
  if (loaded[lang]) return true;
  try {
    loaded[lang] = (await loaders[lang]()).default;
    return true;
  } catch {
    return false;
  }
}

export const isLoaded = (lang) => !!loaded[lang];

export const translate = (lang, key) => loaded[lang]?.[key] || en[key] || key;
