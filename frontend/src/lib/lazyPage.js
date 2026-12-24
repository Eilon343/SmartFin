import { lazy } from 'react';

const RELOAD_FLAG = 'sf_chunk_reload';

/**
 * React.lazy for a page, surviving a release that lands while the app is open: the old build
 * then asks for a file the server no longer has. One reload fetches the new build. The flag
 * keeps a file that is really missing from reloading forever; the ErrorBoundary takes over.
 */
export default function lazyPage(load) {
  return lazy(() => load().then(
    (mod) => {
      try { sessionStorage.removeItem(RELOAD_FLAG); } catch { /* storage blocked */ }
      return mod;
    },
    (err) => {
      try {
        if (navigator.onLine && !sessionStorage.getItem(RELOAD_FLAG)) {
          sessionStorage.setItem(RELOAD_FLAG, '1');
          window.location.reload();
          return new Promise(() => {});
        }
      } catch { /* storage blocked: without the flag a reload could loop, so show the error */ }
      throw err;
    },
  ));
}
