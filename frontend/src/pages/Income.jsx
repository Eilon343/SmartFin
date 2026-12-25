import { useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence } from 'motion/react';
import AmountField, { enteredAmount, OriginalAmount } from '../components/AmountField';
import { useI18n } from '../context/I18nContext';
import { currentMonth } from '../lib/month';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, getCycleOptions, incomeMonthOf } from '../lib/cycle';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import Modal from '../components/ui/Modal';
import NotIncomeDialog from '../components/NotIncomeDialog';
import { money } from '../lib/money';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import Folding from '../components/ui/Folding';
import LoadError from '../components/ui/LoadError';
import PeriodOptions from '../components/ui/PeriodOptions';
import Sk from '../components/ui/Skeleton';

const EMPTY_FORM = {
  source: '',
  amount: '',
  currency: 'ILS',
  type: 'fixed',
  month: currentMonth(),
  description: '',
};

/**
 * The month list for the ADD/EDIT FORM, which writes `income.month`.
 *
 * Deliberately still calendar months, and deliberately not the cycle picker at the top of
 * the page: `income.month` records WHICH SALARY a row is ("my September pay"), while the
 * page filter selects which CYCLE is being viewed. The mapping between the two is the
 * user's salary_day, and the backend owns it — see cycle.incomeMonthOf.
 */
function getMonthOptions(lang) {
  const result = [];
  const now = new Date();
  let y = now.getFullYear() + 1;
  let m = 11;
  const locale = lang === 'he' ? 'he-IL' : 'en-US';

  for (let i = 0; i < 60; i++) {
    const d = new Date(y, m, 1);
    const iso = `${y}-${String(m + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    result.push({ iso, label });
    m--;
    if (m < 0) { m = 11; y--; }
  }
  return result;
}

// The amount alone. Wrapped in LRMs so a number never reorders inside the RTL layout.
// Every amount on this page renders ₪ as its own styled glyph or a currency
// prefix, so the formatter must not add one — doing both printed it twice.
function fmtNum(n) {
  return `‎${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}‎`;
}

function TypeBadge({ type }) {
  const { t } = useI18n();
  return (
    <span className={`chip ${type === 'fixed' ? 'up' : 'idg'}`} style={{ fontSize: 'var(--fs-xs)' }}>
      {t(type === 'fixed' ? 'dash_fixed' : 'dash_variable') || type}
    </span>
  );
}

export default function Income() {
  const { lang, t } = useI18n();
  const { settings } = useSettings();
  // The page filter selects a CYCLE; the form below writes a calendar income.month.
  // Derived, not synced — see Dashboard.
  const [picked, setPicked] = useState(null);
  const month = picked ?? currentCycle(settings);
  const setMonth = setPicked;
  const [entries, setEntries] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [notIncome, setNotIncome] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);

  // Only the newest request may fill the list, and it says which period it filled.
  const requestSeq = useRef(0);
  const [loadedMonth, setLoadedMonth] = useState(null);
  const reload = useCallback(() => {
    const seq = ++requestSeq.current;
    const newest = () => seq === requestSeq.current;
    Promise.all([
      api.get(`/income?month=${month}`),
      api.get(`/income/summary?month=${month}`),
    ])
      .then(([r1, r2]) => {
        if (!newest()) return;
        setEntries(r1.data);
        setSummary(r2.data);
        setLoadFailed(false);
      })
      // Clear the last period's rows: they would sit under this period's name.
      .catch(() => { if (newest()) { setEntries([]); setSummary(null); setLoadFailed(true); } })
      .finally(() => { if (newest()) { setLoadedMonth(month); setLoading(false); } });
  }, [month]);
  // While another period loads, the old list stays (no jump) but is dimmed and its totals
  // hidden, so it is never read as the new period's.
  const stale = loadedMonth !== null && loadedMonth !== month && !loadFailed;
  // A failed load leaves no list to keep on screen, so the skeleton shows the retry is under way.
  const retry = () => { setLoading(true); reload(); };

  useEffect(() => { reload(); }, [reload]);

  function openAdd() {
    // Pre-fill with the salary the VIEWED CYCLE is funded by, not the cycle key itself:
    // with a payday before the anchor those are different months.
    setForm({ ...EMPTY_FORM, month: incomeMonthOf(month, settings) });
    setError('');
    setModalOpen(true);
  }

  function openEdit(entry) {
    setForm({
      income_id: entry.income_id,
      source: entry.source,
      ...enteredAmount(entry),
      type: entry.type,
      month: entry.month,
      description: entry.description || '',
    });
    setError('');
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setError('');
  }

  async function handleSave(e) {
    e.preventDefault();
    setError('');
    const payload = {
      source: form.source.trim(),
      amount: parseFloat(String(form.amount).replace(',', '.')),
      currency: form.currency,
      type: form.type,
      month: form.month,
      description: form.description.trim() || undefined,
    };
    if (!payload.source || isNaN(payload.amount) || !payload.month) {
      setError(t('inc_err_req'));
      return;
    }
    setSaving(true);
    try {
      if (form.income_id) {
        await api.put(`/income/${form.income_id}`, payload);
      } else {
        await api.post('/income', payload);
      }
      closeModal();
      reload();
    } catch (err) {
      setError(err.response?.data?.error || t('inc_err_save'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/income/${deleteTarget.income_id}`);
      setDeleteTarget(null);
      reload();
    } catch (err) {
      setError(err.response?.data?.error || t('inc_err_del'));
    } finally {
      setDeleting(false);
    }
  }

  // An error belongs to the period that failed: once another is chosen, that one is loading.
  if (loading || (loadFailed && loadedMonth !== month)) return (
    <div className="view-enter">
      <Sk width="25%" height={28} style={{ marginBottom: 8 }} />
      <Sk width="55%" height={13} style={{ marginBottom: 24 }} />
      <div className="exp-period" style={{ marginBottom: 18 }}>
        <Sk width={220} height={44} radius={10} />
        <Sk width={260} height={16} />
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="between" style={{ padding: '18px 22px', borderBottom: '1px solid var(--line)' }}>
          <Sk width={120} height={18} />
        </div>
        <div style={{ padding: '12px 22px 20px' }}>
          {[1,2,3,4].map(i => <Sk key={i} height={44} radius={8} style={{ marginBottom: 8 }} />)}
        </div>
      </div>
    </div>
  );

  return (
    <div className="view-enter">
      <PageHeader
        title={t('nav_income')}
        sub={t('inc_sub')}
        actions={<button className="btn primary" onClick={openAdd}><Icon name="plus" size={14} /> {t('inc_add_btn')}</button>}
      />

      <div className="exp-period" style={{ marginBottom: 18 }}>
        <div className="period-select-wrap">
          <select className="input period-select" aria-label={t('ins_select_month')}
            value={month} onChange={e => setMonth(e.target.value)}>
            <PeriodOptions options={getCycleOptions(settings, lang)} current={currentCycle(settings)} />
          </select>
          <Icon name="calendar" size={14} color="var(--text-2)" className="period-select-icon" />
        </div>
        {!loadFailed && !stale && <p className="exp-summary">
          <strong className="mono tnum">{money(summary?.total ?? 0)}</strong> {t('inc_summary_total')}
          {' · '}{t('inc_summary_fixed')} <span className="mono tnum">{money(summary?.fixed_total ?? 0)}</span>
          {' · '}{t('inc_summary_var')} <span className="mono tnum">{money(summary?.variable_total ?? 0)}</span>
        </p>}
      </div>

      {/* Entries */}
      <div className="card" aria-busy={stale || undefined} style={{ overflow: 'hidden', opacity: stale ? 0.5 : 1, transition: 'opacity .15s' }}>
        <div className="between" style={{ padding: '18px 22px' }}>
          <h2 className="h2">{t('inc_entries')}</h2>
        </div>

        {loadFailed ? (
          <LoadError title={t('inc_err_load')} body="" onRetry={retry} />
        ) : entries.length === 0 ? (
          <EmptyState compact icon="wallet" title={t('inc_none_title')} body={t('inc_none_body')} />
        ) : (
          <div key={loadedMonth} style={{ padding: '0 22px 14px' }}>
            <AnimatePresence initial={false}>
              {entries.map(entry => (
                <Folding as="div" key={entry.income_id} className="fold-row">
                  <div className="inc-row">
                    <div className="inc-icon">
                      <Icon name="trending-up" size={16} />
                    </div>
                    <div className="stack inc-text">
                      <span className="inc-source">{entry.source}</span>
                      <span className="muted-2 inc-meta">
                        {new Date(`${entry.month}-01T00:00:00`).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long', year: 'numeric' })}
                        {entry.description ? ` · ${entry.description}` : ''}
                        <OriginalAmount row={entry} before=" · " />
                      </span>
                    </div>
                    <span className="mono tnum inc-amount" style={{ fontSize: 'var(--fs-sm)' }}>
                      <bdi dir="ltr">{entry.currency !== 'ILS' ? `${entry.currency} ` : '₪'}{fmtNum(entry.amount)}</bdi>
                    </span>
                    {/* Badge and the two actions travel together so they can drop to a second
                        line as one group on a phone, instead of squeezing the source name to
                        nothing between them. */}
                    <div className="inc-actions">
                      <TypeBadge type={entry.type} />
                      <button
                        className="btn ghost icon"
                        style={{ width: 40, height: 40, color: 'var(--text-2)' }}
                        onClick={() => setNotIncome({ id: entry.income_id, description: entry.description || entry.source, amount: entry.amount })}
                        title={t('ni_title')}
                        aria-label={`${t('ni_title')}: ${entry.description || entry.source}`}
                      >
                        <Icon name="hand-coins" size={14} />
                      </button>
                      <button
                        className="btn ghost icon"
                        style={{ width: 40, height: 40, color: 'var(--text-2)' }}
                        onClick={() => openEdit(entry)}
                        title={t('common_edit')}
                        aria-label={`${t('common_edit')}: ${entry.source}`}
                      >
                        <Icon name="edit-2" size={13} />
                      </button>
                      <button
                        className="btn ghost icon"
                        style={{ width: 40, height: 40, color: 'var(--rose)' }}
                        onClick={() => setDeleteTarget(entry)}
                        title={t('common_delete')}
                        aria-label={`${t('common_delete')}: ${entry.source}`}
                      >
                        <Icon name="trash-2" size={13} />
                      </button>
                    </div>
                  </div>
                </Folding>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      <style>{`
        .inc-row {
          display: grid;
          grid-template-columns: 36px minmax(0, 1fr) auto auto;
          align-items: center;
          gap: 12px;
          padding: 10px 0;
          border-bottom: 1px solid var(--line);
        }
        .inc-icon {
          width: 36px; height: 36px; border-radius: 9px;
          background: var(--hover-bg-2);
          display: flex; align-items: center; justify-content: center;
          color: var(--emerald); flex-shrink: 0;
        }
        .inc-text { min-width: 0; }
        .inc-source { font-weight: 500; font-size: var(--fs-sm); }
        .inc-meta { font-size: var(--fs-xs); }
        /* Both lines ellipsize rather than wrapping: a two-line source name and a
           description clipped mid-word are what made these rows look broken. */
        .inc-source, .inc-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .inc-actions { display: flex; align-items: center; gap: 8px; }

        @media (max-width: 640px) {
          /* Amount stays on line one beside the name; badge and actions take line two, which
             gives the name the full width of the card instead of ~30px of leftovers. */
          .inc-row {
            grid-template-columns: 36px minmax(0, 1fr) auto;
            row-gap: 6px;
            column-gap: 10px;
          }
          .inc-actions { grid-column: 2 / -1; grid-row: 2; justify-content: flex-end; }
        }
      `}</style>


      {/* Add Modal */}
      <Modal open={modalOpen} onClose={closeModal} label={form.income_id ? t('inc_edit') : t('inc_new')}>
        <div>
          <h2 className="h2" style={{ marginBottom: 20 }}>
            {form.income_id ? t('inc_edit') : t('inc_new')}
          </h2>
          <form onSubmit={handleSave} className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="inc-inc-source">{t('inc_source')}</label>
              <input id="inc-inc-source"
                className="input"
                placeholder={t('inc_eg_source')}
                value={form.source}
                onChange={e => setForm(f => ({ ...f, source: e.target.value }))}
                autoFocus
              />
            </div>
            <AmountField id="inc-amt" amount={form.amount} currency={form.currency}
              onAmount={amount => setForm(f => ({ ...f, amount }))}
              onCurrency={currency => setForm(f => ({ ...f, currency }))} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <div className="field">
                <label htmlFor="inc-inc-type">{t('inc_type')}</label>
                <select id="inc-inc-type"
                  className="select"
                  value={form.type}
                  onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
                >
                  <option value="fixed">{t('dash_fixed')}</option>
                  <option value="variable">{t('dash_variable')}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="inc-inc-month">{t('inc_month')}</label>
                <div style={{ position: 'relative' }}>
                  <select id="inc-inc-month"
                    className="input period-select"
                    style={{ width: '100%', maxWidth: 'none' }}
                    value={form.month}
                    onChange={e => setForm(f => ({ ...f, month: e.target.value }))}
                  >
                    <PeriodOptions options={getMonthOptions(lang)} current={currentMonth()} />
                  </select>
                  <Icon name="calendar" size={14} color="var(--text-3)" style={{ position: 'absolute', [lang === 'he' ? 'left' : 'right']: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                </div>
              </div>
            </div>
            <div className="field">
              <label htmlFor="inc-inc-desc">{t('inc_desc')}</label>
              <input id="inc-inc-desc"
                className="input"
                placeholder={t('inc_eg_desc')}
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              />
            </div>
            {error && (
              <div className="form-error" role="alert">{error}</div>
            )}
            <div className="row" style={{ gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
              <button type="button" className="btn" onClick={closeModal}>{t('common_cancel')}</button>
              <button type="submit" className="btn primary" disabled={saving}>
                {saving ? t('common_saving') : form.income_id ? t('inc_save_changes') : t('inc_add_btn')}
              </button>
            </div>
          </form>
        </div>
      </Modal>

      <NotIncomeDialog row={notIncome} onClose={() => setNotIncome(null)} onDone={() => { setNotIncome(null); reload(); }} />

      {/* Delete confirmation */}
      <Modal open={!!deleteTarget} onClose={() => { setDeleteTarget(null); setError(''); }} label={t('inc_del_title')}>
        <div>
          <h2 className="h2" style={{ marginBottom: 10 }}>{t('inc_del_title')}</h2>
          <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-meta)', marginBottom: 20 }}>
            {t('inc_del_confirm')} <strong style={{ color: 'var(--text-0)' }}>{deleteTarget?.source}</strong> ({deleteTarget && new Date(`${deleteTarget.month}-01T00:00:00`).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long', year: 'numeric' })})?
          </p>
          {error && <div className="form-error" role="alert" style={{ marginBottom: 15 }}>{error}</div>}
          <div className="row" style={{ gap: 10, justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => { setDeleteTarget(null); setError(''); }}>{t('common_cancel')}</button>
            <button className="btn danger" onClick={handleDelete} disabled={deleting}>
              {deleting ? t('common_saving') : t('common_delete')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
