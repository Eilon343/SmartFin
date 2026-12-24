import { createContext, useEffect, useState } from 'react';

/** True while a page is making its entrance: bars, rings and charts under it fill in. */
export const IntroContext = createContext(false);

/**
 * For a page to provide through IntroContext. Only arriving counts: a moment after the data is
 * `ready` the entrance is over, so saving, deleting or switching the period redraws the shapes
 * in place instead of replaying the show.
 */
export function useIntro(ready) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!ready) return undefined;
    const timer = setTimeout(() => setOn(false), 600);
    return () => clearTimeout(timer);
  }, [ready]);
  return on;
}
