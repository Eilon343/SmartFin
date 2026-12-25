import { useEffect, useRef } from 'react';
import { AnimatePresence, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import Icon from './Icon';
import { useI18n } from '../../context/I18nContext';
import { ENTER, EXIT } from '../../lib/motion';

const TONES = {
  success: { icon: 'check-circle-2', color: 'var(--emerald)' },
  error:   { icon: 'alert-circle',   color: 'var(--rose)' },
  info:    { icon: 'info',           color: 'var(--text-2)' },
};

const canHover = window.matchMedia('(hover: hover)');

const RECHECK_MS = 3000;
const KEYBOARD_MS = 30000;

function ToastBox({ msg, text, tone, action, duration, onDone }) {
  const { t } = useI18n();
  const present = useIsPresent();
  const ref = useRef(null);

  // Callers pass an inline onDone; a ref keeps a parent re-render from restarting the timer.
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; });

  // Never leaves while someone is on it: with the pointer or the focus inside, it looks again
  // a few seconds later. On touch :hover sticks after a tap, so there only focus counts.
  useEffect(() => {
    if (!present || tone === 'error') return undefined;
    const inUse = () => (canHover.matches && ref.current?.matches(':hover'))
      || ref.current?.contains(document.activeElement);
    let timer;
    const check = () => {
      if (inUse()) timer = setTimeout(check, RECHECK_MS);
      else doneRef.current?.();
    };
    // Someone working by keyboard has the rest of the page to Tab through to reach the button.
    const byKeyboard = action && document.activeElement?.matches(':focus-visible');
    timer = setTimeout(check, byKeyboard ? KEYBOARD_MS : duration);
    return () => clearTimeout(timer);
  }, [msg, tone, action, duration, present]);

  const { icon, color } = TONES[tone] || TONES.success;
  const isError = tone === 'error';
  return (
    <m.div ref={ref} className={`toast toast-${tone}`} role={isError ? 'alert' : 'status'} aria-live={isError ? 'assertive' : 'polite'}
      inert={!present}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: ENTER }}
      exit={{ opacity: 0, y: 8, transition: EXIT }}>
      <Icon name={icon} size={16} color={color} />
      <span className="toast-text">{text}</span>
      {action && (
        <button type="button" className="btn ghost toast-action" onClick={action.onClick}>{action.label}</button>
      )}
      {isError && (
        <button className="btn ghost icon toast-close" onClick={onDone} aria-label={t('common_dismiss')}>
          <Icon name="x" size={14} />
        </button>
      )}
    </m.div>
  );
}

/**
 * `msg` is a string (a success) or `{ text, tone, action, duration }`. Errors do not time
 * out: a message the user may need to act on must not vanish before they have read it.
 * `action` ({ label, onClick }) adds one button, e.g. Undo; such a toast stays 10 s, or 30 s
 * when the keyboard is in use. None of them leaves while the pointer or the focus is on it.
 */
export default function Toast({ msg, onDone }) {
  const text = typeof msg === 'string' ? msg : msg?.text;
  const tone = (typeof msg === 'object' && msg?.tone) || 'success';
  const action = typeof msg === 'object' ? msg?.action : null;
  const duration = (typeof msg === 'object' && msg?.duration) || (action ? 10000 : 3200);

  return (
    <AnimatePresence>
      {text && <ToastBox key="toast" msg={msg} duration={duration} text={text} tone={tone} action={action} onDone={onDone} />}
    </AnimatePresence>
  );
}
