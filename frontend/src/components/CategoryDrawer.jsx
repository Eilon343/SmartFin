import { useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import api from '../api/client';
import Icon from './ui/Icon';
import Drawer from './ui/Drawer';
import LoadError from './ui/LoadError';
import ProgressBar, { pct } from './ui/ProgressBar';
import { money as fmt } from '../lib/money';

function formatDate(isoOrDateStr, lang) {
  return new Date(isoOrDateStr).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'short', day: '2-digit' });
}

/**
 * One category's budget and its transactions, opened from the Dashboard and from Categories.
 * `txFailed` means the transactions did not load, which is not the same as there being none.
 */
export default function CategoryDrawer({ budget, color, icon, expenses, txFailed, onRetry, onClose, onBudgetSaved }) {
  const { lang, t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [limitVal, setLimitVal] = useState('');
  const [carryOver, setCarryOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (budget) {
      setLimitVal(budget.monthly_limit != null ? String(budget.monthly_limit) : '');
      setCarryOver(!!budget.carry_over);
      setEditing(false);
      setError('');
    }
  }, [budget]);

  // Still a Drawer, so it can slide out after the page clears the budget.
  if (!budget) return <Drawer open={false} onClose={onClose} />;
  const name = t(budget.category) || budget.category;
  const catExpenses = expenses.filter(e =>
    budget.category_id === null
      ? e.category_name == null
      : e.category_name === budget.category
  );
  const hasLimit = !budget.no_budget && budget.effective_limit != null;
  const p = hasLimit ? pct(budget.spent, budget.effective_limit) : 0;
  const startEditing = () => { setError(''); setEditing(true); };

  async function saveBudget(e) {
    e.preventDefault();
    const n = parseFloat(limitVal);
    if (!n || n <= 0) { setError(t('err_amount')); return; }
    setSaving(true);
    setError('');
    try {
      await api.post('/budgets', { category_id: budget.category_id, monthly_limit: n, carry_over: carryOver });
      setEditing(false);
      onBudgetSaved();
    } catch {
      setError(t('cat_err_budget'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={!!budget} onClose={onClose} label={name}>
      <div className="between" style={{ padding: '18px 20px', borderBottom: '1px solid var(--line)' }}>
        <div className="row" style={{ gap: 12 }}>
          <div className="cat-icon" style={{ color }}><Icon name={icon} size={18} /></div>
          <div className="stack">
            <span style={{ fontWeight: 700, fontSize: 'var(--fs-md)' }}>{name}</span>
            {!txFailed && <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{catExpenses.length} {t('dash_tx_month')}</span>}
          </div>
        </div>
        <button type="button" className="btn ghost icon row-icon-btn" onClick={onClose} aria-label={t('common_close')}><Icon name="x" size={16} /></button>
      </div>
      <div style={{ padding: 20, overflow: 'auto', flex: 1 }}>
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          {editing ? (
            <form onSubmit={saveBudget} className="stack" style={{ gap: 12 }} noValidate>
              <span style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }}>{t('dash_set_budget')}</span>
              <div className="field">
                <label htmlFor="cat-monthly-limit">{t('dash_monthly_limit')}</label>
                <input id="cat-monthly-limit" className="input mono" type="number" inputMode="decimal" min="1" autoFocus
                  value={limitVal} onChange={e => setLimitVal(e.target.value)} placeholder="2000"
                  aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'cat-limit-err' : undefined} />
              </div>
              <label className="row" style={{ gap: 8, cursor: 'pointer', fontSize: 'var(--fs-meta)' }}>
                <input type="checkbox" checked={carryOver} onChange={e => setCarryOver(e.target.checked)} />
                <span className="muted">{t('dash_roll_balance')}</span>
              </label>
              {error && <div id="cat-limit-err" className="form-error" role="alert">{error}</div>}
              <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setEditing(false)}>{t('common_cancel')}</button>
                <button type="submit" className="btn primary" disabled={saving}>
                  <Icon name="check" size={13} /> {saving ? t('common_saving') : t('common_save')}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="between" style={{ marginBottom: hasLimit ? 10 : 0 }}>
                <span className="mono tnum" style={{ fontWeight: 700, fontSize: 'var(--fs-lg)' }} dir="ltr">{fmt(budget.spent)}</span>
                <div className="row" style={{ gap: 8 }}>
                  {hasLimit && <span className="mono muted" dir="ltr">/ {fmt(budget.effective_limit)}</span>}
                  {budget.category_id !== null && (
                    <button type="button" className="btn ghost icon row-icon-btn" onClick={startEditing}
                      title={t('dash_set_budget')} aria-label={`${t('dash_set_budget')}: ${name}`}>
                      <Icon name="pencil" size={14} color="var(--text-2)" />
                    </button>
                  )}
                </div>
              </div>
              {hasLimit && (
                <>
                  <ProgressBar value={budget.spent} max={budget.effective_limit} height={8} label={name} />
                  <div className="between" style={{ marginTop: 10 }}>
                    <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{Math.round(p)}% {t('dash_pct_used')}</span>
                    <span className="mono" style={{ fontSize: 'var(--fs-xs)', color: budget.spent > budget.effective_limit ? 'var(--rose)' : 'var(--emerald)' }}>
                      {budget.spent > budget.effective_limit
                        ? `${t('dash_over_by')} ${fmt(budget.spent - budget.effective_limit)}`
                        : `${fmt(budget.remaining)} ${t('dash_left')}`}
                    </span>
                  </div>
                  {!!budget.carry_over && (
                    <div className="row" style={{ marginTop: 10, gap: 8 }}>
                      <span className="chip amb"><Icon name="arrow-right" size={10} /> {t('dash_carry_over')}</span>
                      {budget.carried_in > 0 && <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>+{fmt(budget.carried_in)} {t('dash_rolled_in')}</span>}
                    </div>
                  )}
                </>
              )}
              {!hasLimit && budget.category_id !== null && (
                <button type="button" className="btn ghost" style={{ marginTop: 8, width: '100%', justifyContent: 'center', gap: 6 }}
                  onClick={startEditing}>
                  <Icon name="plus" size={13} /> {t('dash_set_limit')}
                </button>
              )}
            </>
          )}
        </div>
        <div className="meta-label" style={{ marginBottom: 10 }}>{t('dash_transactions')}</div>
        {txFailed ? (
          <LoadError compact title={t('exp_err_load')} body="" onRetry={onRetry} />
        ) : catExpenses.length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('dash_no_tx_cat')}</div>
        ) : catExpenses.map(e => (
          <div key={e.expense_id} className="between" style={{ padding: '12px 0', borderBottom: '1px solid var(--row-divider)' }}>
            <div className="stack">
              <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>{t(e.description || e.category_name) || t('exp_uncat')}</span>
              <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{formatDate(e.created_at, lang)}</span>
            </div>
            <span className="mono tnum" style={{ fontWeight: 600 }} dir="ltr">−{fmt(e.amount)}</span>
          </div>
        ))}
      </div>
    </Drawer>
  );
}
