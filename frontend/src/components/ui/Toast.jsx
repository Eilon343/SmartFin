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

function ToastBox({ text, tone, action, onDone }) {
  const { t } = useI18n();
  const present = useIsPresent();
  const { icon, color } = TONES[tone] || TONES.success;
  const isError = tone === 'error';
  return (
    <m.div className={`toast toast-${tone}`} role={isError ? 'alert' : 'status'} aria-live={isError ? 'assertive' : 'polite'}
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
 * `action` ({ label, onClick }) adds one button, e.g. Undo; such a toast stays 6 s.
 */
export default function Toast({ msg, onDone }) {
  const text = typeof msg === 'string' ? msg : msg?.text;
  const tone = (typeof msg === 'object' && msg?.tone) || 'success';
  const isError = tone === 'error';
  const action = typeof msg === 'object' ? msg?.action : null;
  const duration = (typeof msg === 'object' && msg?.duration) || (action ? 6000 : 3200);

  // Callers pass an inline onDone; a ref keeps a parent re-render from restarting the timer.
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; });

  useEffect(() => {
    if (!text || isError) return undefined;
    const timer = setTimeout(() => doneRef.current?.(), duration);
    return () => clearTimeout(timer);
  }, [text, isError, duration]);

  return (
    <AnimatePresence>
      {text && <ToastBox key="toast" text={text} tone={tone} action={action} onDone={onDone} />}
    </AnimatePresence>
  );
}
