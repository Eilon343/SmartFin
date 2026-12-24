import { AnimatePresence, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import { SLIDE_OUT, EXIT } from '../../lib/motion';

function Body({ className, style, children }) {
  const present = useIsPresent();
  return (
    <m.div className={`collapse ${className || ''}`} style={style} inert={!present}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, transition: SLIDE_OUT }}
      exit={{ height: 0, opacity: 0, transition: EXIT }}>
      {children}
    </m.div>
  );
}

/** A section that opens and closes in place, moving what is below it instead of making it jump.
 *  Put spacing inside the children: a margin on the box itself would still snap. */
export default function Collapse({ open, className, style, children }) {
  return (
    <AnimatePresence initial={false}>
      {open && <Body key="body" className={className} style={style}>{children}</Body>}
    </AnimatePresence>
  );
}
