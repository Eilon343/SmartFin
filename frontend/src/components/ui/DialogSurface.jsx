import { useRef, useState } from 'react';
import { AnimatePresence, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import useDialogFocus from './useDialogFocus';
import { EXIT, NONE } from '../../lib/motion';

const scrimMotion = {
  hidden: { opacity: 0 },
  shown: { opacity: 1, transition: { duration: 0.18 } },
  gone: (instant) => ({ opacity: 0, transition: instant ? NONE : EXIT }),
};

/** On its way out a dialog is only a picture: `inert` keeps clicks, Tab and screen readers
 *  off it, so the page behind is usable from the moment the user closes it. */
function Panel({ panelRef, className, label, motion, instant, onClick, children }) {
  const present = useIsPresent();
  return (
    <m.div ref={panelRef} className={className} role="dialog" aria-modal="true" aria-label={label}
      tabIndex={-1} inert={!present} onClick={onClick}
      variants={motion} custom={instant} initial="hidden" animate="shown" exit="gone">
      {children}
    </m.div>
  );
}

function Scrim({ instant, onClick }) {
  const present = useIsPresent();
  return (
    <m.div className="scrim" aria-hidden="true" onClick={onClick}
      style={{ pointerEvents: present ? 'auto' : 'none' }}
      variants={scrimMotion} custom={instant} initial="hidden" animate="shown" exit="gone" />
  );
}

/**
 * What Modal, Drawer and BottomSheet share: scrim, focus handling, and staying on screen
 * until the exit has played. `motion` has the states hidden, shown and gone; gone is a
 * function of `instant`.
 *
 * Escape closes instantly, as does following a link inside the dialog when
 * `instantOnNavigate` is set: neither a key press nor changing page should wait for motion.
 */
export default function DialogSurface({ open, onClose, className, label, motion, instantOnNavigate = false, children }) {
  const ref = useRef(null);
  const [instant, setInstant] = useState(false);
  useDialogFocus(open, ref, () => { setInstant(true); onClose?.(); });

  return (
    <AnimatePresence custom={instant} onExitComplete={() => setInstant(false)}>
      {open && <Scrim key="scrim" instant={instant} onClick={onClose} />}
      {open && (
        <Panel key="panel" panelRef={ref} className={className} label={label} motion={motion} instant={instant}
          onClick={instantOnNavigate ? (e) => { if (e.target.closest('a[href]')) setInstant(true); } : undefined}>
          {children}
        </Panel>
      )}
    </AnimatePresence>
  );
}
