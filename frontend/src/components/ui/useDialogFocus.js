import { useEffect, useInsertionEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard handling shared by every dialog surface (sheet, modal, drawer).
 *
 * On open: remembers what had focus, then focuses the element marked `data-autofocus`, or the
 * first focusable element inside. While open: Tab and Shift+Tab cycle inside the dialog, and
 * Escape closes it. On close: focus goes back to whatever opened it, so a keyboard user lands
 * where they were instead of at the top of the page.
 */
export default function useDialogFocus(open, ref, onEscape) {
  // Callers pass inline closures; keeping the latest in a ref stops every re-render from
  // tearing the effect down, which would bounce focus back to the opener mid-typing.
  const closeRef = useRef(onEscape);
  useEffect(() => { closeRef.current = onEscape; });

  // Read before React applies a field's autoFocus. By the time an ordinary effect runs that
  // field already has focus, so it was remembered as the opener and focus was lost on close.
  const openerRef = useRef(null);
  useInsertionEffect(() => {
    if (open) openerRef.current = document.activeElement;
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const opener = openerRef.current;

    // After paint, so the dialog's children exist.
    const raf = requestAnimationFrame(() => {
      const root = ref.current;
      // A field with React's autoFocus already has focus by now; leave it there.
      if (!root || root.contains(document.activeElement)) return;
      const target = root.querySelector('[data-autofocus]') || root.querySelector(FOCUSABLE) || root;
      target.focus({ preventScroll: true });
    });

    const onKey = (e) => {
      if (e.key === 'Escape') { closeRef.current?.(); return; }
      if (e.key !== 'Tab') return;
      const root = ref.current;
      if (!root) return;
      const items = [...root.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open, ref]);
}
