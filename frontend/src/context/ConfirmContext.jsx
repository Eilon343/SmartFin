import { createContext, useCallback, useContext, useRef, useState } from 'react';
import Modal from '../components/ui/Modal';
import { useI18n } from './I18nContext';

/**
 * In-app replacement for window.confirm. The native dialog shows the site's address as its
 * title, can't be translated or styled, and on an installed PWA looks like a browser error.
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title, body, confirmLabel, danger: true }))) return;
 *
 * Cancel holds the initial focus, so Enter on a destructive prompt does nothing harmful.
 */
const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const { t } = useI18n();
  const [req, setReq] = useState(null);
  const resolver = useRef(null);

  const confirm = useCallback((opts) => new Promise((resolve) => {
    resolver.current = resolve;
    setReq(opts);
  }), []);

  const answer = (v) => {
    resolver.current?.(v);
    resolver.current = null;
    setReq(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal open={!!req} onClose={() => answer(false)} label={req?.title}>
        {req && (
          <div className="confirm">
            <h2 className="h2 confirm-title">{req.title}</h2>
            {req.body && <p className="confirm-body">{req.body}</p>}
            <div className="confirm-actions">
              <button type="button" className="btn" data-autofocus onClick={() => answer(false)}>
                {req.cancelLabel || t('common_cancel')}
              </button>
              <button type="button" className={`btn ${req.danger ? 'danger-solid' : 'primary'}`} onClick={() => answer(true)}>
                {req.confirmLabel}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </ConfirmContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useConfirm() {
  return useContext(ConfirmContext);
}
