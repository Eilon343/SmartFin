import { useEffect, useSyncExternalStore } from 'react';
import DialogSurface from './DialogSurface';
import { ENTER, EXIT, SLIDE_IN, SLIDE_OUT, NONE } from '../../lib/motion';

// Same breakpoint as index.css: a sheet on a phone, a centred dialog on a wide screen.
const wide = window.matchMedia('(min-width: 881px)');
const watchWide = (cb) => { wide.addEventListener('change', cb); return () => wide.removeEventListener('change', cb); };

const sheet = {
  hidden: { y: '100%', opacity: 1 },
  shown: { y: 0, opacity: 1, transition: SLIDE_IN },
  gone: (instant) => ({ y: '100%', opacity: 1, transition: instant ? NONE : SLIDE_OUT }),
};
const dialog = {
  hidden: { y: 10, opacity: 0 },
  shown: { y: 0, opacity: 1, transition: ENTER },
  gone: (instant) => ({ y: 10, opacity: 0, transition: instant ? NONE : EXIT }),
};

export default function BottomSheet({ open, ...props }) {
  const isWide = useSyncExternalStore(watchWide, () => wide.matches);

  useEffect(() => {
    if (!open) return undefined;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  return <DialogSurface {...props} open={open} className="bottom-sheet" motion={isWide ? dialog : sheet} />;
}
