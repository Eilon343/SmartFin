import { useRef } from 'react';
import useDialogFocus from './useDialogFocus';

export default function Drawer({ open, onClose, label, children }) {
  const ref = useRef(null);
  useDialogFocus(open, ref, onClose);
  if (!open) return null;
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="drawer" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>{children}</div>
    </>
  );
}
