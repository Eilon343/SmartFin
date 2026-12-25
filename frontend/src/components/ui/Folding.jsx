import { useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import { SLIDE_OUT } from '../../lib/motion';

// A row, or a whole day, that arrives or leaves takes its height with it, so the list closes
// up and opens instead of jumping. On the way out it is already gone for keyboard and clicks.
export default function Folding({ as, className, label, children }) {
  const present = useIsPresent();
  const Tag = m[as];
  return (
    <Tag className={`collapse ${className || ''}`} aria-label={label} inert={!present}
      initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
      transition={SLIDE_OUT}>
      {children}
    </Tag>
  );
}
