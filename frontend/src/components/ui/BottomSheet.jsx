import { useEffect, useRef } from 'react';
import useDialogFocus from './useDialogFocus';

export default function BottomSheet({ open, onClose, label, children }) {
  const ref = useRef(null);
  useDialogFocus(open, ref, onClose);

  useEffect(() => {
    if (!open) return undefined;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  if (!open) return null;
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="bottom-sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </>
  );
}
