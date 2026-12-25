import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * The chosen period, kept in the URL as `?period=YYYY-MM` like Expenses does, so a reload,
 * Back and a shared link keep it.
 *
 * No parameter means "whatever cycle we are in now", which is only knowable once the anchor
 * day has loaded; that is why `current` is passed in rather than copied. A period the page's
 * picker doesn't offer falls back to the current one.
 */
export function usePeriodParam(options, current) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('period');
  const month = options.some(o => o.iso === asked) ? asked : current;

  const setMonth = useCallback((value) => {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (value === current) next.delete('period'); else next.set('period', value);
      return next;
    }, { replace: true });
  }, [setParams, current]);

  return [month, setMonth];
}
