import { createContext, useEffect, useState } from 'react';

/** True while a page is making its entrance: bars, rings and charts under it fill in. */
export const IntroContext = createContext(false);

// Pages that have made their entrance since the app was loaded.
const played = new Set();

/**
 * For a page to provide through IntroContext. `page` is its id in the menu. The entrance plays
 * once per page until the app is reloaded: people come back to these pages many times a day, and
 * a bar that refills on every visit reads as empty before it reads as true. A moment after the
 * data is `ready` it is over, so saving, deleting or switching the period redraws the shapes in
 * place as well.
 */
export function useIntro(page, ready) {
  const [on, setOn] = useState(() => !played.has(page));
  useEffect(() => {
    if (!ready) return undefined;
    played.add(page);
    const timer = setTimeout(() => setOn(false), 600);
    return () => clearTimeout(timer);
  }, [page, ready]);
  return on;
}
