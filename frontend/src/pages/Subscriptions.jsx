import { useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence } from 'motion/react';
import AmountField, { enteredAmount, OriginalAmount } from '../components/AmountField';
import { useI18n } from '../context/I18nContext';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import PageHeader from '../components/ui/PageHeader';
import Modal from '../components/ui/Modal';
import Sk from '../components/ui/Skeleton';
import EmptyState from '../components/ui/EmptyState';
import Folding from '../components/ui/Folding';
import Collapse from '../components/ui/Collapse';
import LoadError from '../components/ui/LoadError';
import { money as fmt } from '../lib/money';


const SUB_ICONS_MAP = {
  spotify: 'music-2', apple: 'apple', netflix: 'clapperboard', youtube: 'clapperboard',
  icloud: 'cloud', google: 'cloud', dropbox: 'cloud', notion: 'notebook-pen',
  gym: 'dumbbell', fitness: 'dumbbell', domain: 'globe', hosting: 'server',
  phone: 'smartphone', mobile: 'smartphone', amazon: 'shopping-bag',
  microsoft: 'laptop', adobe: 'pen-tool', github: 'code',
};

function subIcon(name) {
  const key = name?.toLowerCase().replace(/[^a-z]/g, '');
  for (const [k, v] of Object.entries(SUB_ICONS_MAP)) {
    if (key?.includes(k)) return v;
  }
  return 'repeat';
}

const EMPTY_FORM = { name: '', amount: '', currency: 'ILS', category_id: '', day_of_month: '1' };

export default function Subscriptions() {
  const { lang, t } = useI18n();
  const [subs, setSubs] = useState([]);
  const [cats, setCats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null); // subscription object or null
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [error, setError] = useState('');
  const [installments, setInstallments] = useState({ plans: [], summary: null });

  const [failed, setFailed] = useState({ subs: false, inst: false });
  const [actionError, setActionError] = useState('');

  // Only the newest request may fill the lists: after two quick changes, a slow first answer
  // would bring back the older state.
  const requestSeq = useRef(0);
  const reload = useCallback(() => {
    const seq = ++requestSeq.current;
    const newest = () => seq === requestSeq.current;
    api.get('/subscriptions')
      .then(r => { if (newest()) { setSubs(r.data); setFailed(f => ({ ...f, subs: false })); } })
      .catch(() => { if (newest()) setFailed(f => ({ ...f, subs: true })); })
      .finally(() => { if (newest()) setLoading(false); });
    // Card installment plans live beside subscriptions: both are money already committed
    // for the months ahead. A failure here must not blank the subscriptions list.
    api.get('/installments')
      .then(r => { if (newest()) { setInstallments(r.data); setFailed(f => ({ ...f, inst: false })); } })
      .catch(() => { if (newest()) setFailed(f => ({ ...f, inst: true })); });
  }, []);
  // With no list to keep on screen, the skeleton shows that the retry is under way.
  const retry = () => { if (!subs.length) setLoading(true); reload(); };

  useEffect(() => {
    reload();
    // Only fills the category picker in the form; the list does not depend on it.
    api.get('/categories').then(r => setCats(r.data)).catch(() => {});
  }, [reload]);

  function openAdd() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setError('');
    setModalOpen(true);
  }

  function openEdit(s) {
    setEditing(s);
    setForm({
      name: s.name,
      ...enteredAmount(s),
      category_id: s.category_id ? String(s.category_id) : '',
      day_of_month: String(s.day_of_month),
    });
    setError('');
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditing(null);
    setError('');
  }

  async function handleSave(e) {
    e.preventDefault();
    setError('');
    const payload = {
      name: form.name.trim(),
      amount: parseFloat(String(form.amount).replace(',', '.')),
      currency: form.currency,
      category_id: form.category_id ? parseInt(form.category_id, 10) : null,
      day_of_month: parseInt(form.day_of_month, 10),
    };
    if (!payload.name || isNaN(payload.amount) || isNaN(payload.day_of_month)) {
      setError(t('sub_err_req'));
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.put(`/subscriptions/${editing.subscription_id}`, payload);
      } else {
        await api.post('/subscriptions', payload);
      }
      closeModal();
      reload();
    } catch (err) {
      setError(err.response?.data?.error || t('sub_err_save'));
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePause(s) {
    try {
      await api.put(`/subscriptions/${s.subscription_id}/pause`, { paused: !s.paused });
      setActionError('');
      reload();
    } catch {
      setActionError(t('sub_err_pause'));
    }
  }

  // Approves an auto-detected subscription; removing one is the normal delete, which keeps
  // a tombstone server-side so it is not detected again.
  async function handleConfirm(s) {
    try {
      await api.put(`/subscriptions/${s.subscription_id}/confirm`);
      setActionError('');
      reload();
    } catch {
      setActionError(t('sub_err_confirm'));
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/subscriptions/${deleteTarget.subscription_id}`);
      setDeleteTarget(null);
      reload();
    } catch {
      setDeleteError(t('sub_err_delete'));
    } finally {
      setDeleting(false);
    }
  }

  const activeSubs = subs.filter(s => !s.paused);
  const monthlyTotal = activeSubs.reduce((s, x) => s + x.amount, 0);
  const annualized = monthlyTotal * 12;
  const locale = lang === 'he' ? 'he-IL' : 'en-US';

  // The next charge of each active subscription. A billing day past the end of a short
  // month falls on that month's last day, as card issuers do.
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const chargeIn = (y, m, day) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
  const nextCharge = (day) => {
    const d = chargeIn(now.getFullYear(), now.getMonth(), day);
    return d < startOfToday ? chargeIn(now.getFullYear(), now.getMonth() + 1, day) : d;
  };
  const daysUntil = (d) => Math.round((d - startOfToday) / 86400000);
  const dateLabel = (d) => {
    const n = daysUntil(d);
    if (n === 0) return t('log_today');
    if (n === 1) return t('sub_tomorrow');
    return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  };
  const withNext = activeSubs.map(s => ({ ...s, next: nextCharge(s.day_of_month) }))
    .sort((a, b) => a.next - b.next || a.name.localeCompare(b.name));
  const upcoming = withNext.filter(s => daysUntil(s.next) <= 14);
  const upcomingTotal = upcoming.reduce((sum, s) => sum + s.amount, 0);
  const paused = subs.filter(s => s.paused).sort((a, b) => a.name.localeCompare(b.name));

  if (loading) return (
    <div className="view-enter">
      <Sk width="38%" height={28} style={{ marginBottom: 8 }} />
      <Sk width="52%" height={13} style={{ marginBottom: 24 }} />
      <div className="grid grid-2" style={{ marginBottom: 20 }}>
        {[1,2].map(i => (
          <div key={i} className="card card-pad-lg">
            <Sk width="45%" height={11} style={{ marginBottom: 12 }} />
            <Sk width="55%" height={36} style={{ marginBottom: 8 }} />
            <Sk width="35%" height={11} />
          </div>
        ))}
      </div>
      <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
        <Sk width="40%" height={14} style={{ marginBottom: 16 }} />
        <Sk height={52} radius={8} />
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="between" style={{ padding: '18px 22px', borderBottom: '1px solid var(--line)' }}>
          <Sk width={180} height={18} />
          <Sk width={64} height={32} radius={8} />
        </div>
        <div style={{ padding: '12px 22px 20px' }}>
          {[1,2,3,4].map(i => <Sk key={i} height={56} radius={8} style={{ marginBottom: 8 }} />)}
        </div>
      </div>
    </div>
  );

  const amountOf = (x) => fmt(x, x % 1 ? 2 : 0);
  const subRow = (s) => (
    <Folding as="div" key={s.subscription_id} className="fold-row">
      <div className={`sub-row${s.paused ? ' is-paused' : ''}`}>
        <span className="sub-icon"><Icon name={subIcon(s.name)} size={16} /></span>
        <button type="button" className="sub-main" onClick={() => openEdit(s)}
                aria-label={`${t('common_edit')}: ${s.name}`}>
          <span className="sub-name-line">
            <span className="sub-name">{s.name}</span>
            {s.auto_detected && (
              <span className="chip idg sub-chip" title={t('sub_auto_hint')}>
                {s.needs_review ? t('sub_auto_review') : t('sub_auto')}
              </span>
            )}
          </span>
          <span className="sub-meta">
            {s.paused
              ? t('sub_paused_meta')
              : t('sub_next_on').replace('{date}', dateLabel(s.next || nextCharge(s.day_of_month)))}
            {s.category ? ` · ${t(s.category) || s.category}` : ''}
            <OriginalAmount row={s} before=" · " />
          </span>
        </button>
        <span className="mono tnum sub-amt">{amountOf(s.amount)}</span>
        <span className="sub-actions">
          {s.needs_review && (
            <button type="button" className="btn ghost icon row-icon-btn sub-approve"
                    onClick={() => handleConfirm(s)} title={t('sub_approve')} aria-label={`${t('sub_approve')}: ${s.name}`}>
              <Icon name="check" size={16} />
            </button>
          )}
          <button type="button" className="btn ghost icon row-icon-btn"
                  onClick={() => handleTogglePause(s)}
                  title={s.paused ? t('sub_resume') : t('sub_pause')}
                  aria-label={`${s.paused ? t('sub_resume') : t('sub_pause')}: ${s.name}`}>
            <Icon name={s.paused ? 'play' : 'pause'} size={15} />
          </button>
          <button type="button" className="btn ghost icon row-icon-btn sub-row-delete"
                  onClick={() => setDeleteTarget(s)} title={t('common_delete')} aria-label={`${t('common_delete')}: ${s.name}`}>
            <Icon name="trash-2" size={14} />
          </button>
        </span>
      </div>
    </Folding>
  );

  return (
    <div className="view-enter">
      <PageHeader
        title={t('sub_title')}
        sub={t('sub_sub')}
        actions={<button className="btn primary" onClick={openAdd}><Icon name="plus" size={14} /> {t('sub_add_btn')}</button>}
      />

      {subs.length > 0 && (
        <p className="exp-summary" style={{ marginBottom: 18 }}>
          <strong className="mono tnum">{fmt(monthlyTotal)}</strong> {t('sub_per_month')}
          {' · '}<span className="mono tnum">{fmt(annualized)}</span> {t('sub_per_year')}
          {' · '}{t('sub_active_n').replace('{n}', activeSubs.length)}
        </p>
      )}

      {actionError && <div className="form-error" role="alert" style={{ marginBottom: 16 }}>{actionError}</div>}
      {failed.subs && subs.length > 0 && <LoadError stale title={t('load_err_stale')} onRetry={reload} />}

      {subs.length === 0 && failed.subs ? (
        <div className="card" style={{ marginBottom: 20 }}><LoadError title={t('sub_err_load')} onRetry={retry} /></div>
      ) : subs.length === 0 ? (
        <EmptyState icon="repeat" title={t('sub_none_title')} body={t('sub_no_subs')}
          action={<button className="btn primary" onClick={openAdd}><Icon name="plus" size={14} /> {t('sub_add_btn')}</button>} />
      ) : (
        <>
          <section className="card sub-card" aria-labelledby="sub-upcoming">
            <div className="sub-card-head">
              <h2 className="h2" id="sub-upcoming">{t('sub_upcoming')}</h2>
              {upcoming.length > 0 && <span className="muted mono tnum" style={{ fontSize: 'var(--fs-meta)' }}>{fmt(upcomingTotal)}</span>}
            </div>
            {upcoming.length === 0 ? (
              <p className="muted sub-card-empty">{t('sub_upcoming_none')}</p>
            ) : (
              <ol className="sub-upcoming">
                <AnimatePresence initial={false}>
                  {upcoming.map(s => (
                    <Folding as="li" key={s.subscription_id}><div className="sub-upcoming-row">
                      <span className={`sub-when${daysUntil(s.next) <= 1 ? ' soon' : ''}`}>{dateLabel(s.next)}</span>
                      <span className="sub-name">{s.name}</span>
                      <span className="mono tnum">{amountOf(s.amount)}</span>
                    </div></Folding>
                  ))}
                </AnimatePresence>
              </ol>
            )}
          </section>

          <section className="card sub-card" aria-labelledby="sub-all">
            <div className="sub-card-head">
              <h2 className="h2" id="sub-all">{t('sub_all')}</h2>
            </div>
            <div className="sub-list"><AnimatePresence initial={false}>{withNext.map(subRow)}</AnimatePresence></div>
            <Collapse open={paused.length > 0}>
              <h3 className="sub-group-label">{t('sub_paused_group').replace('{n}', paused.length)}</h3>
              <div className="sub-list"><AnimatePresence initial={false}>{paused.map(subRow)}</AnimatePresence></div>
            </Collapse>
          </section>
        </>
      )}

      {/* Card installment plans */}
      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="between" style={{ padding: '18px 22px', gap: 12, flexWrap: 'wrap' }}>
          <div className="stack" style={{ gap: 2 }}>
            <h2 className="h2">{t('inst_title')}</h2>
            <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{t('inst_sub')}</span>
          </div>
          {installments.summary && (
            <div className="stack" style={{ alignItems: 'flex-end', gap: 2 }}>
              <span className="meta-label">{t('inst_monthly')}</span>
              <span className="mono tnum" style={{ fontSize: 'var(--fs-lg)', fontWeight: 600 }}>
                {fmt(installments.summary.monthly_commitment || 0)}
              </span>
            </div>
          )}
        </div>
        {failed.inst && !installments.summary ? (
          <LoadError compact title={t('inst_err_load')} onRetry={reload} />
        ) : (installments.plans || []).filter(p => p.active).length === 0 ? (
          <div style={{ padding: '0 22px 22px', color: 'var(--text-3)', fontSize: 'var(--fs-meta)' }}>
            {t('inst_none')}
          </div>
        ) : (
          <div style={{ padding: '0 22px 14px' }}>
            {installments.plans.filter(p => p.active).map(p => (
              <div key={p.plan_id} className="sub-row">
                <div style={{
                  width: 36, height: 36, borderRadius: 9, background: 'var(--hover-bg-2)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                }}>
                  <Icon name="credit-card" size={16} />
                </div>
                <div className="stack" style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 500, fontSize: 'var(--fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.merchant}</span>
                  <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>
                    {t('inst_progress').replace('{made}', p.payments_made).replace('{total}', p.total_payments)}
                    {' · '}{t('inst_remaining').replace('{n}', p.remaining_payments)}
                    {p.end_date ? ` · ${t('inst_ends')} ${p.end_date}` : ''}
                  </span>
                </div>
                <div className="stack" style={{ alignItems: 'flex-end' }}>
                  <span className="mono tnum" style={{ fontSize: 'var(--fs-meta)' }}>{fmt(p.monthly_amount, p.monthly_amount % 1 ? 2 : 0)}</span>
                  <span className="muted-2 mono" style={{ fontSize: 'var(--fs-xs)' }}>{fmt(p.remaining_amount)} {t('inst_left')}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      <Modal open={modalOpen} onClose={closeModal} label={editing ? t('sub_edit') : t('sub_new')}>
        <div>
          <h2 className="h2" style={{ marginBottom: 20 }}>
            {editing ? t('sub_edit') : t('sub_new')}
          </h2>
          <form onSubmit={handleSave} className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="sub-sub-name">{t('sub_name')}</label>
              <input id="sub-sub-name"
                className="input"
                placeholder={t('sub_eg_name')}
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                autoFocus
              />
            </div>
            <AmountField id="sub-amt" amount={form.amount} currency={form.currency}
              onAmount={amount => setForm(f => ({ ...f, amount }))}
              onCurrency={currency => setForm(f => ({ ...f, currency }))} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <div className="field">
                <label htmlFor="sub-sub-billing">{t('sub_billing')}</label>
                <input id="sub-sub-billing"
                  className="input mono"
                  type="number"
                  min="1"
                  max="28"
                  placeholder="1–28"
                  value={form.day_of_month}
                  onChange={e => setForm(f => ({ ...f, day_of_month: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="sub-dash-cat">{t('dash_cat')}</label>
                <select id="sub-dash-cat"
                  className="select"
                  value={form.category_id}
                  onChange={e => setForm(f => ({ ...f, category_id: e.target.value }))}
                >
                  <option value="">{t('sub_none')}</option>
                  {cats.map(c => (
                    <option key={c.category_id} value={c.category_id}>{t(c.name) || c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            {error && (
              <div className="form-error" role="alert">{error}</div>
            )}
            <div className="row" style={{ gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
              {editing && (
                <button type="button" className="btn danger" style={{ marginInlineEnd: 'auto' }}
                        onClick={() => { const target = editing; closeModal(); setDeleteTarget(target); }}>
                  <Icon name="trash-2" size={14} /> {t('common_delete')}
                </button>
              )}
              <button type="button" className="btn" onClick={closeModal}>{t('common_cancel')}</button>
              <button type="submit" className="btn primary" disabled={saving}>
                {saving ? t('common_saving') : editing ? t('inc_save_changes') : t('sub_add_btn')}
              </button>
            </div>
          </form>
        </div>
      </Modal>

      {/* Delete confirmation */}
      <Modal open={!!deleteTarget} onClose={() => { setDeleteTarget(null); setDeleteError(''); }} label={t('sub_del_title')}>
        <div>
          <h2 className="h2" style={{ marginBottom: 10 }}>{t('sub_del_title')}</h2>
          <p style={{ color: 'var(--text-2)', fontSize: 'var(--fs-meta)', marginBottom: 20 }}>
            {t('inc_del_confirm')} <strong style={{ color: 'var(--text-0)' }}>{deleteTarget?.name}</strong>?
            <br/>{t('sub_auto_stop')}
          </p>
          {deleteError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{deleteError}</div>}
          <div className="row" style={{ gap: 10, justifyContent: 'flex-end' }}>
            <button className="btn" data-autofocus onClick={() => { setDeleteTarget(null); setDeleteError(''); }}>{t('common_cancel')}</button>
            <button className="btn danger-solid" onClick={handleDelete} disabled={deleting}>
              {deleting ? t('common_saving') : t('common_delete')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
