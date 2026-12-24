import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import Icon from './ui/Icon';
import Modal from './ui/Modal';
import Ring from './ui/Ring';
import { pct } from './ui/ProgressBar';
import { money as fmt } from '../lib/money';

/**
 * The two savings dialogs, shared by the Dashboard and Savings.
 *
 * Both wait for the save. `onSubmit` / `onSave` must reject when the request fails: the dialog
 * then stays open with what was typed and says so next to the button, instead of closing on
 * money that was never recorded.
 */
function DialogHead({ title, onClose }) {
  const { t } = useI18n();
  return (
    <div className="between" style={{ gap: 10 }}>
      <h2 className="h2" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{title}</h2>
      <button type="button" className="btn ghost icon row-icon-btn" onClick={onClose} aria-label={t('common_close')}>
        <Icon name="x" size={16} />
      </button>
    </div>
  );
}

export function ContributeModal({ open, goal, onClose, onSubmit }) {
  const { t } = useI18n();
  const [amt, setAmt] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // `saving` only updates on the next render, too late for a double tap
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setAmt(''); setError(''); setSaving(false); } }, [open]);
  if (!goal) return null;
  const ongoing = Boolean(goal.is_ongoing);
  const title = t(ongoing ? 'sav_deposit_to' : 'sav_add_to').replace('{name}', () => goal.name);

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const n = parseFloat(amt);
    if (!(n > 0)) { setError(t('err_amount')); return; }
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await onSubmit(goal.goal_id, n);
      onClose();
    } catch {
      setError(t('sav_err_add'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label={title}>
      <form onSubmit={submit} className="stack" style={{ gap: 14 }} noValidate>
        <DialogHead title={title} onClose={onClose} />

        {ongoing ? (
          <div className="stack" style={{ gap: 3 }}>
            <span className="meta-label">{t('sav_accumulated')}</span>
            <span className="mono tnum" style={{ fontWeight: 700, fontSize: 'var(--fs-lg)' }}>{fmt(goal.saved_amount)}</span>
            {goal.monthly_allocation > 0 && (
              <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('sav_amount_month').replace('{amount}', fmt(goal.monthly_allocation))}</span>
            )}
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <Ring value={goal.saved_amount} max={goal.target_amount} color="var(--emerald)" size={120} stroke={10} />
            </div>
            <div className="muted" style={{ textAlign: 'center', fontSize: 'var(--fs-meta)' }}>
              <bdi dir="ltr">{fmt(goal.saved_amount)} / {fmt(goal.target_amount)}</bdi> ({Math.round(pct(goal.saved_amount, goal.target_amount))}%)
            </div>
          </>
        )}

        <div className="field">
          <label htmlFor="goal-add-amount">{t('dash_amt_add')}</label>
          <input id="goal-add-amount" className="input mono" type="number" step="0.01" min="0.01" inputMode="decimal" autoFocus value={amt}
            onChange={(e) => setAmt(e.target.value)} placeholder="500"
            aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'goal-add-err' : undefined} />
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {[100, 250, 500, 1000].map(v => (
            <button type="button" key={v} className="btn" style={{ fontSize: 'var(--fs-meta)' }} onClick={() => setAmt(String(v))}>
              <bdi dir="ltr">₪{v.toLocaleString('en-US')}</bdi>
            </button>
          ))}
        </div>
        {error && <div id="goal-add-err" className="form-error" role="alert">{error}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{t('common_cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? t('common_saving') : <><Icon name="plus" size={13} /> {t(ongoing ? 'sav_deposit' : 'dash_add_goal')}</>}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function GoalModal({ open, goal, onClose, onSave }) {
  const { t } = useI18n();
  const [isOngoing, setIsOngoing] = useState(false);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [alloc, setAlloc] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!open) return;
    setIsOngoing(Boolean(goal?.is_ongoing));
    setName(goal ? goal.name : '');
    setTarget(goal && !goal.is_ongoing ? String(goal.target_amount ?? '') : '');
    setAlloc(goal ? String(goal.monthly_allocation ?? '') : '');
    setErrors({});
    setSaving(false);
  }, [open, goal]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const found = {};
    if (!name.trim()) found.name = t('goal_err_name');
    if (!isOngoing && !(parseFloat(target) > 0)) found.target = t('goal_err_target');
    setErrors(found);
    if (found.name || found.target) {
      document.getElementById(found.name ? 'goal-name' : 'goal-target')?.focus();
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await onSave({
        goal_id: goal?.goal_id,
        name: name.trim(),
        target_amount: isOngoing ? null : parseFloat(target),
        monthly_allocation: parseFloat(alloc) || 0,
        is_ongoing: isOngoing,
      });
      onClose();
    } catch {
      setErrors({ form: t('goal_err_save') });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const title = goal ? t('dash_edit_goal') : t('sav_new');
  const invalid = (key) => (errors[key] ? { 'aria-invalid': 'true', 'aria-describedby': `goal-${key}-err` } : {});

  return (
    <Modal open={open} onClose={onClose} label={title}>
      <form onSubmit={submit} className="stack" style={{ gap: 16 }} noValidate>
        <DialogHead title={title} onClose={onClose} />

        <div className="goal-type" role="group" aria-label={t('goal_type')}>
          {[
            { ongoing: false, label: t('sav_type_goal'), sub: t('sav_type_goal_sub'), icon: 'target' },
            { ongoing: true, label: t('sav_type_inv'), sub: t('sav_type_inv_sub'), icon: 'line-chart' },
          ].map(opt => (
            <button key={String(opt.ongoing)} type="button" className="goal-type-btn"
              aria-pressed={isOngoing === opt.ongoing} onClick={() => { setIsOngoing(opt.ongoing); setErrors({}); }}>
              <Icon name={opt.icon} size={16} />
              <span className="goal-type-label">{opt.label}</span>
              <span className="goal-type-sub">{opt.sub}</span>
            </button>
          ))}
        </div>

        <div className="field">
          <label htmlFor="goal-name">{t('dash_goal_name')}</label>
          <input id="goal-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
            placeholder={t(isOngoing ? 'sav_inv_eg' : 'dash_goal_eg')} {...invalid('name')} />
          {errors.name && <span id="goal-name-err" className="field-err">{errors.name}</span>}
        </div>

        {!isOngoing && (
          <div className="field">
            <label htmlFor="goal-target">{t('dash_target_amt')}</label>
            <input id="goal-target" className="input mono" type="number" inputMode="decimal" min="0" value={target}
              onChange={(e) => setTarget(e.target.value)} placeholder="10000" {...invalid('target')} />
            {errors.target && <span id="goal-target-err" className="field-err">{errors.target}</span>}
          </div>
        )}

        <div className="field">
          <label htmlFor="goal-alloc">{t(isOngoing ? 'sav_monthly_dep' : 'dash_mo_alloc')}</label>
          <input id="goal-alloc" className="input mono" type="number" inputMode="decimal" min="0" value={alloc}
            onChange={(e) => setAlloc(e.target.value)} placeholder={isOngoing ? '500' : '0'} />
        </div>

        {errors.form && <div className="form-error" role="alert">{errors.form}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{t('common_cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? t('common_saving') : <><Icon name="check" size={13} /> {t(goal ? 'common_save' : 'common_create')}</>}
          </button>
        </div>
      </form>
    </Modal>
  );
}
