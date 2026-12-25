import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import AmountField, { enteredAmount, OriginalAmount } from '../components/AmountField';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, getCycleOptions } from '../lib/cycle';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import Modal from '../components/ui/Modal';
import PageHeader from '../components/ui/PageHeader';
import Sk from '../components/ui/Skeleton';
import Toast from '../components/ui/Toast';
import EmptyState from '../components/ui/EmptyState';
import Folding from '../components/ui/Folding';
import PeriodOptions from '../components/ui/PeriodOptions';
import { errorToast } from '../components/ui/toastTone';
import { money } from '../lib/money';
import { catIcon, catColor } from '../lib/categories';

const EMPTY_FORM = { description: '', amount: '', currency: 'ILS', category_id: '' };

// Transaction lists and forms show agorot; overview screens round to the shekel.
const fmt = (n) => money(n, 2);

// Calendar day in the viewer's zone. The server sends UTC; toISOString would file a
// purchase made before 02:00/03:00 Israel time under the previous day.
function localDay(value) {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function sourceKind(e) {
  if (e.is_virtual) return 'savings';
  if (e.source === 'bank_sync') return 'bank';
  return 'manual';
}

function SourceBadge({ e }) {
  const { t } = useI18n();
  const kind = sourceKind(e);
  if (kind === 'savings') return <span className="vr virtual">{t('tx_savings')}</span>;
  if (kind === 'bank') return <span className="vr src-bank"><Icon name="landmark" size={11} /> {t('tx_bank_sync')}</span>;
  // Apple Pay logging was removed, but historical rows keep the source value.
  const label = e.source === 'apple_pay' ? 'Apple Pay' : e.source === 'web' ? t('web') : e.source === 'manual' ? t('manual') : t('bot');
  return <span className="vr src-manual">{label}</span>;
}

// A loan received sits among the expenses with a minus: it offsets what it paid for.
function OnceBadge({ e }) {
  const { t } = useI18n();
  if (!Number(e.one_off)) return null;
  return <span className="vr once">{t(Number(e.amount) < 0 && e.category_name === 'Loans' ? 'exp_loan_received' : 'exp_once')}</span>;
}

const without = (set, id) => { const next = new Set(set); next.delete(id); return next; };

export default function Expenses() {
  const { lang, t } = useI18n();
  const { settings } = useSettings();
  const locale = lang === 'he' ? 'he-IL' : 'en-US';
  // Period, search, filters and sort live in the URL, so reload, Back and a shared link keep
  // them. Replace rather than push: typing a search must not add a history entry per key.
  const [params, setParams] = useSearchParams();
  const setParam = useCallback((key, value) => {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  }, [setParams]);
  // No period in the URL means "whatever cycle we are in now", which is only knowable once
  // the anchor day has loaded.
  const periodParam = params.get('period');
  const month = /^\d{4}-\d{2}$/.test(periodParam || '') ? periodParam : currentCycle(settings);
  const setPicked = (v) => setParam('period', v === currentCycle(settings) ? '' : v);
  const [expenses, setExpenses] = useState([]);
  const [cats, setCats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');

  const query = params.get('q') || '';
  const catFilter = params.get('cat') || '';
  const srcFilter = params.get('src') || '';
  const sortBy = params.get('sort') === 'amount' ? 'amount' : 'date';
  const setQuery = (v) => setParam('q', v);
  const setCatFilter = (v) => setParam('cat', v);
  const setSrcFilter = (v) => setParam('src', v);
  const setSortBy = (v) => setParam('sort', v === 'amount' ? 'amount' : '');

  // Only the newest request may fill the list: switching November → October quickly must not
  // let November's slower answer land under October's name.
  const requestSeq = useRef(0);
  const [loadedMonth, setLoadedMonth] = useState(null);
  const reload = useCallback(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    api.get(`/expenses?month=${month}`)
      .then(r => { if (seq === requestSeq.current) { setExpenses(r.data); setLoadedMonth(month); setLoadError(false); } })
      .catch(() => { if (seq === requestSeq.current) setLoadError(true); })
      .finally(() => { if (seq === requestSeq.current) setLoading(false); });
  }, [month]);
  // While another period loads, the old list stays (no jump) but is dimmed and its total
  // hidden, so it is never read as the new period's.
  const stale = loadedMonth !== null && loadedMonth !== month && !loadError;

  useEffect(() => { reload(); }, [reload]);
  // A save from the shared log sheet (the Log tab, or Add below) lands on this list too.
  useEffect(() => {
    window.addEventListener('smartfin:reload', reload);
    return () => window.removeEventListener('smartfin:reload', reload);
  }, [reload]);
  useEffect(() => { api.get('/categories').then(r => setCats(r.data)).catch(() => {}); }, []);

  // ── Delete with Undo ──
  // The server deletes for good, so the request is held back: the row disappears at once,
  // and the DELETE is sent once the message offering Undo is gone (timed out, or replaced by
  // another), or the page is left. The message alone keeps the time, so Undo never outlives
  // what it can undo. Undo simply cancels the request.
  const pending = useRef(null); // { expense, toast }
  // A set, not one id: a second delete can start while the first is still on its way to the
  // server, and neither row may come back in between.
  const [hidden, setHidden] = useState(() => new Set());

  const commitDelete = useCallback(async () => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const id = p.expense.expense_id;
    try {
      await api.delete(`/expenses/${id}`);
      // Dropped here as well, so the row does not flash back while the list reloads.
      setExpenses(list => list.filter(e => e.expense_id !== id));
    } catch {
      setToast(errorToast(t('exp_err_delete')));
    } finally {
      setHidden(h => without(h, id));
      reload();
    }
  }, [reload, t]);

  useEffect(() => () => { commitDelete(); }, [commitDelete]);
  useEffect(() => {
    if (pending.current && pending.current.toast !== toast) commitDelete();
  }, [toast, commitDelete]);

  // The dialog hands focus back to the row it opened from, but that row is about to vanish,
  // so focus would fall to the top of the page. Send it to the next row (or the one before).
  // Undo uses the same path in the other direction.
  const focusNext = useRef(null);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    requestAnimationFrame(() => {
      const el = document.querySelector(`.exp-row[data-id="${id}"]`) || document.querySelector('.exp-page button');
      el?.focus();
    });
  }, [hidden]);

  function startDelete(expense) {
    if (pending.current) commitDelete();
    const rows = [...document.querySelectorAll('.exp-row[data-id]')];
    const at = rows.findIndex(r => r.dataset.id === String(expense.expense_id));
    focusNext.current = (rows[at + 1] || rows[at - 1])?.dataset.id ?? 'none';
    setModalOpen(false);
    setHidden(h => new Set(h).add(expense.expense_id));
    const undoToast = {
      text: t('exp_deleted').replace('{what}', expense.description || fmt(expense.amount)),
      tone: 'info',
      action: { label: t('common_undo'), onClick: undoDelete },
    };
    pending.current = { expense, toast: undoToast };
    setToast(undoToast);
  }

  function undoDelete() {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    // Undo disappears with the message, so focus goes to the row it brought back.
    focusNext.current = p.expense.expense_id;
    setHidden(h => without(h, p.expense.expense_id));
    setToast('');
  }

  // ── Add / edit ──
  // Adding goes through the same log sheet as the Log tab, so there is one form with one
  // set of fields (date, most-used categories). This dialog only edits.
  function openAdd() {
    window.dispatchEvent(new Event('smartfin:log'));
  }

  function openEdit(tx) {
    setForm({
      expense_id: tx.expense_id,
      description: tx.description || '',
      ...enteredAmount(tx),
      category_id: tx.category_id || '',
      source: tx.source || 'web',
      day: localDay(tx.created_at),
      one_off: !!Number(tx.one_off),
      _tx: tx,
    });
    setFormError('');
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    const amount = parseFloat(String(form.amount).replace(',', '.'));
    // A refund is a negative amount, and stays editable.
    if (isNaN(amount) || amount === 0) { setFormError(t('exp_err_req')); return; }
    const payload = {
      amount,
      currency: form.currency,
      description: form.description.trim() || undefined,
      category_id: form.category_id ? parseInt(form.category_id, 10) : null,
      // Without it the server records every edited row as typed on the web, and a bank
      // transaction would lose its bank label after a category change.
      source: form.source,
    };
    // The day is sent only when it changed, so an edit never moves a purchase by accident.
    if (form.day && form._tx && form.day !== localDay(form._tx.created_at)) payload.date = form.day;
    // Likewise: left alone, it stays "not answered".
    if (form._tx && form.one_off !== !!Number(form._tx.one_off)) payload.one_off = form.one_off;
    setSaving(true);
    setFormError('');
    try {
      await api.put(`/expenses/${form.expense_id}`, payload);
      setModalOpen(false);
      setToast(t('exp_saved'));
      reload();
    } catch (err) {
      setFormError(err.response?.data?.error || t('exp_err_save'));
    } finally {
      setSaving(false);
    }
  }

  // ── Derived list ──
  const kept = useMemo(() => expenses.filter(e => !hidden.has(e.expense_id)), [expenses, hidden]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let arr = kept;
    if (q) {
      arr = arr.filter(e => [e.description, e.category_name, t(e.category_name)]
        .some(v => v && String(v).toLowerCase().includes(q)));
    }
    if (catFilter === 'none') arr = arr.filter(e => !e.category_id);
    else if (catFilter) arr = arr.filter(e => String(e.category_id) === catFilter);
    if (srcFilter) arr = arr.filter(e => sourceKind(e) === srcFilter);
    return arr;
  }, [kept, query, catFilter, srcFilter, t]);

  const groups = useMemo(() => {
    if (sortBy === 'amount') {
      return [{ key: 'all', items: [...visible].sort((a, b) => Number(b.amount) - Number(a.amount)) }];
    }
    const byDay = new Map();
    for (const e of [...visible].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))) {
      const k = localDay(e.created_at);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(e);
    }
    return [...byDay].map(([key, items]) => ({ key, items }));
  }, [visible, sortBy]);

  // Spending excludes transfers into savings goals (is_virtual): they are money kept, not spent.
  // A row dated ahead (an installment the card already lists) has not been spent yet: it is
  // reported beside the total, never in it, so this figure is the dashboard's.
  const todayKey = localDay(new Date());
  const isAhead = e => localDay(e.created_at) > todayKey;
  const total = rows => rows.filter(e => !e.is_virtual).reduce((s, e) => s + Number(e.amount), 0);
  const spent = total(kept.filter(e => !isAhead(e)));
  const ahead = total(kept.filter(isAhead));
  const count = kept.length;
  const bankCount = kept.filter(e => e.source === 'bank_sync').length;
  const filtered = query || catFilter || srcFilter;
  const filteredSpent = total(visible);

  const yesterdayKey = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return localDay(d); })();
  function dayLabel(key) {
    if (key === todayKey) return t('log_today');
    if (key === yesterdayKey) return t('log_yesterday');
    return new Date(`${key}T00:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  }

  if (loading && expenses.length === 0 && !loadError) return (
    <div className="view-enter exp-page">
      <Sk width="32%" height={28} style={{ marginBottom: 8 }} />
      <Sk width="52%" height={13} style={{ marginBottom: 24 }} />
      <Sk height={44} radius={10} style={{ marginBottom: 16 }} />
      <div className="card card-pad">
        {[1, 2, 3, 4, 5].map(i => <Sk key={i} height={48} radius={8} style={{ marginBottom: 8 }} />)}
      </div>
    </div>
  );

  return (
    <div className="view-enter exp-page">
      <PageHeader
        title={t('exp_title')}
        actions={
          <button className="btn primary" onClick={openAdd}>
            <Icon name="plus" size={14} /> {t('exp_add_btn')}
          </button>
        }
      />

      <div className="exp-period">
        <div className="period-select-wrap">
          <select className="input period-select" aria-label={t('ins_select_month')}
            value={month} onChange={e => setPicked(e.target.value)}>
            <PeriodOptions options={getCycleOptions(settings, lang)} current={currentCycle(settings)} />
          </select>
          <Icon name="calendar" size={14} color="var(--text-2)" className="period-select-icon" />
        </div>
        {!loadError && !stale && (
          <p className="exp-summary">
            <strong className="mono tnum">{money(spent, 2)}</strong> {t('exp_summary_spent')}
            {' · '}{t('exp_summary_count').replace('{n}', count)}
            {bankCount > 0 && <>{' · '}{t('exp_summary_bank').replace('{n}', bankCount)}</>}
            {ahead !== 0 && <>{' · '}{t('exp_summary_ahead').replace('{amount}', () => money(ahead, 2))}</>}
          </p>
        )}
      </div>

      {loadError ? (
        <div className="card">
          <EmptyState tone="error" icon="wifi-off" title={t('exp_err_load')}
            action={<button className="btn primary" onClick={reload}><Icon name="refresh-cw" size={14} /> {t('common_retry')}</button>} />
        </div>
      ) : (
        <div className="card exp-card" aria-busy={stale || undefined} style={{ opacity: stale ? 0.5 : 1, transition: 'opacity .15s' }}>
          <div className="exp-toolbar" role="search">
            <label className="exp-search">
              <Icon name="search" size={16} color="var(--text-2)" />
              <span className="sr-only">{t('exp_search')}</span>
              <input type="search" className="exp-search-input" placeholder={t('exp_search')}
                value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            <select className="select exp-filter" aria-label={t('dash_cat')} value={catFilter} onChange={e => setCatFilter(e.target.value)}>
              <option value="">{t('exp_all_categories')}</option>
              {cats.map(c => <option key={c.category_id} value={String(c.category_id)}>{t(c.name) || c.name}</option>)}
              <option value="none">{t('exp_uncat')}</option>
            </select>
            <select className="select exp-filter" aria-label={t('dash_src')} value={srcFilter} onChange={e => setSrcFilter(e.target.value)}>
              <option value="">{t('exp_all_sources')}</option>
              <option value="bank">{t('tx_bank_sync')}</option>
              <option value="manual">{t('exp_src_manual')}</option>
              <option value="savings">{t('tx_savings')}</option>
            </select>
            <select className="select exp-filter" aria-label={t('exp_sort')} value={sortBy} onChange={e => setSortBy(e.target.value)}>
              <option value="date">{t('dash_sort_date')}</option>
              <option value="amount">{t('dash_sort_amount')}</option>
            </select>
          </div>

          {filtered && (
            <div className="exp-filter-note">
              <span>{t('exp_filtered').replace('{n}', visible.length).replace('{amount}', money(filteredSpent, 2))}</span>
              <button type="button" className="btn ghost" onClick={() => setParams(prev => {
                const next = new URLSearchParams(prev);
                ['q', 'cat', 'src'].forEach(k => next.delete(k));
                return next;
              }, { replace: true })}>
                {t('exp_clear_filters')}
              </button>
            </div>
          )}

          {visible.length === 0 ? (
            <EmptyState icon={filtered ? 'search-x' : 'receipt'}
              title={t(filtered ? 'exp_none_match' : 'exp_none_title')}
              body={filtered ? null : t('exp_none_body')} />
          ) : (
            // Keyed by what is being looked at: another period, search or sort is a new list and
            // simply appears. Only rows added to or removed from the same list fold.
            <div key={[loadedMonth, query, catFilter, srcFilter, sortBy].join('|')} className="exp-list">
              <AnimatePresence initial={false}>
              {groups.map(g => (
                <Folding as="section" key={g.key} className="exp-day" label={g.key === 'all' ? undefined : dayLabel(g.key)}>
                  {g.key !== 'all' && (
                    <h2 className="exp-day-head">
                      <span>{dayLabel(g.key)}</span>
                      <span className="mono tnum">{money(g.items.filter(e => !e.is_virtual).reduce((s, e) => s + Number(e.amount), 0), 2)}</span>
                    </h2>
                  )}
                  <ul className="exp-rows">
                    <AnimatePresence initial={false}>
                    {g.items.map(e => (
                      <Folding as="li" key={e.expense_id}>
                        <button type="button" className="exp-row" data-id={e.expense_id} onClick={() => openEdit(e)}
                          aria-label={`${t('common_edit')}: ${e.description || t(e.category_name) || t('exp_uncat')}, ${fmt(e.amount)}`}>
                          <span className="exp-row-icon" style={{ color: e.category_name ? catColor(e.category_name) : 'var(--text-2)' }}>
                            <Icon name={catIcon(e.category_name)} size={16} />
                          </span>
                          <span className="exp-row-main">
                            <span className="exp-row-title">{e.description || t(e.category_name) || t('exp_uncat')}</span>
                            <span className="exp-row-meta">
                              {t(e.category_name) || e.category_name || t('exp_uncat')}
                              {sortBy === 'amount' && <> · {new Date(e.created_at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</>}
                              <OriginalAmount row={e} before="· " />
                              <OnceBadge e={e} />
                              <SourceBadge e={e} />
                            </span>
                          </span>
                          <span className={`exp-row-amt mono tnum ${e.is_virtual ? 'is-virtual' : ''}`}>
                            {e.currency && e.currency !== 'ILS' ? `${e.currency} ${Number(e.amount).toFixed(2)}` : fmt(e.amount)}
                          </span>
                        </button>
                      </Folding>
                    ))}
                    </AnimatePresence>
                  </ul>
                </Folding>
              ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} label={t('exp_edit')}>
        <form onSubmit={handleSave} className="exp-form">
          <h2 className="h2 confirm-title">{t('exp_edit')}</h2>
          {form._tx && (
            <p className="muted exp-form-sub">
              {new Date(form._tx.created_at).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
              {' · '}<SourceBadge e={form._tx} />
            </p>
          )}
          <div className="field">
            <label htmlFor="exp-desc">{t('inc_desc')}</label>
            <input id="exp-desc" className="input" placeholder={t('exp_eg_desc')} autoFocus
              value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          </div>
          <AmountField id="exp-amt" amount={form.amount} currency={form.currency} invalid={formError === t('exp_err_req')}
            onAmount={amount => setForm(f => ({ ...f, amount }))}
            onCurrency={currency => setForm(f => ({ ...f, currency }))} />
          {form._tx && sourceKind(form._tx) === 'manual' && (
            <div className="field">
              <label htmlFor="exp-date">{t('log_date')}</label>
              <input id="exp-date" className="input" type="date" value={form.day}
                max={localDay(new Date())} min={(() => { const d = new Date(); d.setDate(d.getDate() - 366); return localDay(d); })()}
                onChange={e => e.target.value && setForm(f => ({ ...f, day: e.target.value }))} />
            </div>
          )}
          <div className="field">
            <label htmlFor="exp-cat">{t('dash_cat')}</label>
            <select id="exp-cat" className="select" value={form.category_id} onChange={e => setForm(f => ({ ...f, category_id: e.target.value }))}>
              <option value="">{t('exp_uncat')}</option>
              {cats.map(c => <option key={c.category_id} value={c.category_id}>{t(c.name) || c.name}</option>)}
            </select>
          </div>
          {form._tx && !form._tx.is_virtual && (
            <label className="exp-once">
              <input type="checkbox" checked={!!form.one_off} onChange={e => setForm(f => ({ ...f, one_off: e.target.checked }))} />
              <span className="stack">
                <span>{t('exp_once_label')}</span>
                <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('exp_once_sub')}</span>
              </span>
            </label>
          )}
          {formError && <p className="log-hint" role="alert">{formError}</p>}
          <div className="exp-form-actions">
            {form.expense_id && (
              <button type="button" className="btn danger" onClick={() => startDelete(form._tx)}>
                <Icon name="trash-2" size={14} /> {t('common_delete')}
              </button>
            )}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>{t('common_cancel')}</button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? t('common_saving') : t('inc_save_changes')}
            </button>
          </div>
        </form>
      </Modal>

      <Toast msg={toast} onDone={() => setToast('')} />
    </div>
  );
}
