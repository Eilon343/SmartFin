import { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, resolveCycle } from '../lib/cycle';
import Icon from '../components/ui/Icon';
import LoadError from '../components/ui/LoadError';
import Sk from '../components/ui/Skeleton';
import PageHeader from '../components/ui/PageHeader';
import Modal from '../components/ui/Modal';
import Toast from '../components/ui/Toast';
import { errorToast } from '../components/ui/toastTone';
import DuplicateCleanupCard from '../components/DuplicateCleanupCard';
import TelegramLinkCard from '../components/TelegramLinkCard';
import PushNotificationsCard from '../components/PushNotificationsCard';
import PasswordCard from '../components/PasswordCard';
import api from '../api/client';
import { moneySigned } from '../lib/money';
import { useConfirm } from '../context/ConfirmContext';

/**
 * The two days that define what a "period" means for this user.
 *
 * `cycle_anchor_day` is the day their credit-card settlement leaves the bank, and so the
 * day a financial period starts: spending before it was already paid off by that charge
 * and belongs to the previous period, which is the whole reason this control exists.
 * `salary_day` reconstructs the missing day on `income.month`, mapping a salary to the
 * cycle it funds.
 *
 * Restricted to 1–28, and the copy says so. A cycle key has to be recoverable from a date
 * by a fixed day shift, which only works for a day that exists in every month.
 */
function CycleSettingsCard() {
  const { t, lang } = useI18n();
  const { settings, ready, failed, saveSettings, reloadSettings } = useSettings();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  // The inputs fall back to the loaded settings until the user types, so the saved values
  // are DERIVED rather than copied into state by an effect — there is no moment where the
  // fields show a stale 1 while the real anchor is on its way.
  const [draftAnchor, setDraftAnchor] = useState(null);
  const [draftSalary, setDraftSalary] = useState(null);
  const anchor = draftAnchor ?? String(settings.cycle_anchor_day ?? 1);
  const salary = draftSalary ?? String(settings.salary_day ?? 1);
  const setAnchor = setDraftAnchor;
  const setSalary = setDraftSalary;

  // Preview the cycle the ENTERED values would produce, not the saved ones — the point of
  // the preview is to answer "what will this do" before committing to it.
  const draft = { cycle_anchor_day: Number(anchor), salary_day: Number(salary) };
  const valid = [anchor, salary].every(v => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 28);
  const preview = valid ? resolveCycle(currentCycle(draft), draft) : null;
  const locale = lang === 'he' ? 'he-IL' : 'en-US';
  const fmtDay = (d) => d.toLocaleDateString(locale, { day: 'numeric', month: 'long' });

  const dirty = valid && (
    Number(anchor) !== Number(settings.cycle_anchor_day) ||
    Number(salary) !== Number(settings.salary_day)
  );

  const onSave = async () => {
    setSaving(true);
    setError('');
    try {
      await saveSettings({ cycle_anchor_day: Number(anchor), salary_day: Number(salary) });
      // Drop the drafts so the fields track the saved values again.
      setDraftAnchor(null);
      setDraftSalary(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err?.response?.data?.error || t('settings_cycle_err'));
    } finally {
      setSaving(false);
    }
  };

  const field = (label, value, onChange) => (
    <label className="stack" style={{ gap: 6, flex: 1, minWidth: 130 }}>
      <span className="meta-label">{label}</span>
      {/* A list of the 28 valid days instead of a number box: nothing to mistype, and the
          1–28 limit no longer needs explaining after the fact. */}
      <select className="select" value={value} onChange={e => onChange(e.target.value)}>
        {Array.from({ length: 28 }, (_, i) => String(i + 1)).map(d => (
          <option key={d} value={d}>{d}</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
      <div className="stack" style={{ gap: 4, marginBottom: 14 }}>
        <h3 className="h2">{t('settings_cycle')}</h3>
        <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('settings_cycle_sub')}</span>
      </div>

      {/* Without the saved days there is nothing true to show or to save over. */}
      {failed ? (
        <LoadError compact title={t('settings_cycle_err_load')} onRetry={reloadSettings} />
      ) : !ready ? <Sk height={92} /> : <>
      <div className="row" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        {field(t('settings_cycle_anchor'), anchor, setAnchor)}
        {field(t('settings_cycle_salary'), salary, setSalary)}
        <button className="btn primary" disabled={!dirty || saving} onClick={onSave}>
          {saving ? t('settings_cycle_saving') : t('settings_cycle_save')}
        </button>
      </div>

      <div className="muted" style={{ fontSize: 'var(--fs-meta)', marginTop: 12 }}>
        {valid
          ? t('settings_cycle_preview')
              .replace('{start}', fmtDay(preview.start))
              .replace('{end}', fmtDay(preview.lastDay))
          : t('settings_cycle_range_hint')}
      </div>
      </>}
      {saved && <div role="status" style={{ color: 'var(--emerald)', fontSize: 'var(--fs-meta)', marginTop: 8 }}>{t('settings_cycle_saved')}</div>}
      {error && <div className="form-error" role="alert" style={{ marginTop: 8 }}>{error}</div>}
    </div>
  );
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const isDark = theme === 'dark';
  return (
    <button
      className="tap"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8,
        height: 36, padding: '0 12px', borderRadius: 999,
        background: 'var(--input-bg)', border: '1px solid var(--line-2)',
        color: 'var(--text-1)', cursor: 'pointer',
        font: '500 var(--fs-meta) var(--font-sans)',
        transition: 'background .2s',
      }}>
      {isDark ? <Icon name="moon" size={15} color="var(--indigo)" /> : <Icon name="sun" size={15} color="var(--amber)" />}
      <span>{isDark ? t('settings_theme_btn_dark') : t('settings_theme_btn_light')}</span>
    </button>
  );
}

function BankConnectModal({ open, onClose, onSave }) {
  const { t } = useI18n();
  const [companies, setCompanies] = useState([]);
  const [companyId, setCompanyId] = useState('');
  const [credentials, setCredentials] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listFailed, setListFailed] = useState(false);

  const loadCompanies = useCallback(() => {
    setListFailed(false);
    api.get('/bank-connections/companies').then(res => {
      setCompanies(res.data || []);
      if (res.data?.length) setCompanyId(res.data[0].id);
    }).catch(() => setListFailed(true));
  }, []);

  useEffect(() => {
    if (!open) return;
    setCredentials({});
    setSaving(false);
    setError('');
    loadCompanies();
  }, [open, loadCompanies]);

  const company = companies.find(c => c.id === companyId);

  const submit = async (e) => {
    e.preventDefault();
    if (!company) return;
    setSaving(true);
    setError('');
    try {
      await onSave(companyId, credentials);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || t('settings_bank_err_connect'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label={t('settings_bank_connect')}>
      <form onSubmit={submit} className="stack" style={{ gap: 14 }}>
        <div className="between">
          <h3 className="h2">{t('settings_bank_connect')}</h3>
          <button type="button" className="btn ghost icon row-icon-btn" onClick={onClose} aria-label={t('common_close')}><Icon name="x" size={16} /></button>
        </div>
        {listFailed ? <LoadError compact title={t('settings_bank_err_companies')} onRetry={loadCompanies} /> : <div className="field">
          <label htmlFor="set-bank-company">{t('settings_bank_company')}</label>
          <select id="set-bank-company" className="select" value={companyId} onChange={e => { setCompanyId(e.target.value); setCredentials({}); }}>
            <optgroup label={t('settings_bank_group_bank')}>
              {companies.filter(c => c.kind !== 'card').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
            <optgroup label={t('settings_bank_group_card')}>
              {companies.filter(c => c.kind === 'card').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
          </select>
        </div>}
        {company?.loginFields.map(field => (
          <div className="field" key={field}>
            <label htmlFor={`set-bank-${field}`}>{t(`settings_bank_field_${field}`)}</label>
            <input
              id={`set-bank-${field}`}
              className="input"
              type={field.toLowerCase().includes('password') ? 'password' : 'text'}
              value={credentials[field] || ''}
              onChange={e => setCredentials(c => ({ ...c, [field]: e.target.value }))}
            />
          </div>
        ))}
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{t('common_cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving || !company}>
            {saving ? t('common_saving') : <><Icon name="check" size={13} /> {t('settings_bank_connect')}</>}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function statusColor(status) {
  if (status === 'active') return 'var(--emerald)';
  if (status === 'pending_first_sync') return 'var(--amber)';
  return 'var(--rose)';
}

/**
 * Explains a failed sync in terms of what the user can do about it.
 *
 * The bare status word was all this screen used to show. "Error" is indistinguishable
 * from a bank outage, and hides the fact that some failures never clear on their own —
 * a mistyped username retries hourly forever, spending a real login attempt each time.
 * So each failure states the cause, whether it will retry by itself, and the fix.
 *
 * The raw scraper message is kept behind a disclosure: useless to most people, but the
 * first thing you want when something unmapped goes wrong.
 */
function SyncFailureNotice({ failure }) {
  const { t } = useI18n();
  if (!failure) return null;

  // A failure nothing will retry needs the user now, so it is coloured as such.
  const urgent = !failure.retrying;

  return (
    <div
      className="stack"
      style={{
        gap: 6, marginTop: 10, padding: '10px 12px', borderRadius: 8,
        background: 'var(--hover-bg-2)',
        borderInlineStart: `3px solid ${urgent ? 'var(--rose)' : 'var(--amber)'}`,
      }}
    >
      <span style={{ fontSize: 'var(--fs-meta)', fontWeight: 500 }}>
        {t(`settings_bank_fail_${failure.code}`)}
      </span>
      <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>
        {t(`settings_bank_fix_${failure.code}`)}
      </span>
      <span className="muted-2" style={{ fontSize: 'var(--fs-xs)', opacity: 0.8 }}>
        {failure.retrying ? t('settings_bank_fail_will_retry') : t('settings_bank_fail_no_retry')}
      </span>
      {failure.detail && (
        <details style={{ fontSize: 'var(--fs-xs)' }}>
          <summary className="muted-2" style={{ cursor: 'pointer' }}>
            {t('settings_bank_fail_details')}
          </summary>
          <code
            dir="ltr"
            style={{
              display: 'block', marginTop: 6, padding: 8, borderRadius: 6,
              background: 'var(--input-bg)', color: 'var(--text-1)',
              fontSize: 'var(--fs-xs)', lineHeight: 1.5, wordBreak: 'break-all', whiteSpace: 'pre-wrap',
            }}
          >
            {failure.detail}
          </code>
        </details>
      )}
    </div>
  );
}

function BankSyncCard() {
  const { t } = useI18n();
  const { hash } = useLocation();
  const cardRef = useRef(null);
  // The dashboard's first steps link straight here; the card is below the fold on a phone.
  useEffect(() => { if (hash === '#bank') cardRef.current?.scrollIntoView({ block: 'start' }); }, [hash]);
  const confirm = useConfirm();
  const [connections, setConnections] = useState([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [toast, setToast] = useState('');
  const pollRef = useRef(null);

  const load = useCallback(() => {
    api.get('/bank-connections')
      .then(res => { setConnections(res.data || []); setLoadFailed(false); })
      .catch(() => setLoadFailed(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const anyPending = connections.some(c => c.status === 'pending_first_sync');
    clearInterval(pollRef.current);
    if (anyPending) {
      pollRef.current = setInterval(load, 5000);
    }
    return () => clearInterval(pollRef.current);
  }, [connections, load]);

  // Rejects on failure: the dialog stays open with the details and shows the reason.
  const connect = async (companyId, credentials) => {
    await api.post('/bank-connections', { companyId, credentials });
    setToast(t('settings_bank_toast_connected'));
    load();
  };

  const syncNow = async (id) => {
    try {
      await api.post(`/bank-connections/${id}/sync`);
      setToast(t('settings_bank_toast_sync'));
      load();
    } catch (err) {
      setToast(errorToast(err.response?.data?.error || t('settings_bank_err_sync')));
    }
  };

  const disconnect = async (id) => {
    if (!(await confirm({ title: t('confirm_bank_title'), body: t('confirm_bank_body'), confirmLabel: t('confirm_bank_btn'), danger: true }))) return;
    try {
      await api.delete(`/bank-connections/${id}`);
      setToast(t('settings_bank_toast_disconnected'));
      load();
    } catch {
      setToast(errorToast(t('auth_err_generic')));
    }
  };

  return (
    <div ref={cardRef} id="bank" className="card card-pad-lg" style={{ marginBottom: 20, scrollMarginTop: 72 }}>
      <h3 className="h2" style={{ marginBottom: 4 }}>{t('settings_bank')}</h3>
      <div className="muted" style={{ fontSize: 'var(--fs-meta)', marginBottom: 8 }}>{t('settings_bank_sub')}</div>
      <div className="muted-2" style={{ fontSize: 'var(--fs-xs)', marginBottom: 16 }}>{t('settings_bank_card_hint')}</div>

      {loadFailed && <LoadError compact title={t('settings_bank_err_load')} onRetry={load} />}
      {!loadFailed && connections.length === 0 && (
        <div className="muted-2" style={{ fontSize: 'var(--fs-meta)', marginBottom: 16 }}>{t('settings_bank_none')}</div>
      )}

      {connections.map(c => (
        <div key={c.id} style={{ padding: '12px 0', borderTop: '1px solid var(--line)' }}>
          {/* Wraps on a phone: the name plus a full timestamp plus two buttons does not
              fit 360px, and without wrapping the buttons were pushed off the card. */}
          <div className="between conn-row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="stack" style={{ minWidth: 0, flex: '1 1 180px' }}>
              <span style={{ fontWeight: 500, fontSize: 'var(--fs-sm)' }}>{c.display_name || c.company_id}</span>
              <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>
                <span style={{ color: statusColor(c.status) }}>{t(`settings_bank_status_${c.status}`)}</span>
                {' · '}
                {t('settings_bank_last_sync')}: {c.last_sync_at ? new Date(c.last_sync_at).toLocaleString() : t('settings_bank_last_sync_never')}
              </span>
            </div>
            <div className="row conn-actions" style={{ gap: 8 }}>
              <button className="btn" onClick={() => syncNow(c.id)}>{t('settings_bank_sync_now')}</button>
              <button className="btn" style={{ color: 'var(--rose)', borderColor: 'var(--rose-soft)' }} onClick={() => disconnect(c.id)}>
                {t('settings_bank_disconnect')}
              </button>
            </div>
          </div>
          <SyncFailureNotice failure={c.failure} />
        </div>
      ))}

      <button className="btn primary" style={{ marginTop: 16 }} onClick={() => setModalOpen(true)}>
        <Icon name="link" size={14} /> {t('settings_bank_connect')}
      </button>

      <BankConnectModal open={modalOpen} onClose={() => setModalOpen(false)} onSave={connect} />
      <Toast msg={toast} onDone={() => setToast('')} />
    </div>
  );
}

const LEFT_REASONS = ['card_settlement', 'own_transfer', 'savings_withdrawal'];

/** Bank rows kept out of the totals, so a wrong guess about one of them can be seen. */
function LeftOutCard() {
  const { lang, t } = useI18n();
  const [rows, setRows] = useState([]);
  useEffect(() => { api.get('/data-health').then(r => setRows(r.data.left_out || [])).catch(() => {}); }, []);
  if (rows.length === 0) return null;
  const day = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'short' });
  return (
    <details className="card card-pad-lg" style={{ marginBottom: 20 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 500 }}>{t('left_title').replace('{n}', rows.length)}</summary>
      <p className="muted" style={{ fontSize: 'var(--fs-meta)', margin: '8px 0 4px' }}>{t('left_sub')}</p>
      {rows.map(r => (
        <div key={r.id} className="between" style={{ gap: 12, padding: '10px 0', borderTop: '1px solid var(--line)', fontSize: 'var(--fs-meta)' }}>
          <div className="stack" style={{ minWidth: 0 }}>
            <span>{r.description}</span>
            <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>
              {day(r.date)}{LEFT_REASONS.includes(r.reason) ? ` · ${t(`left_${r.reason}`)}` : ''}
            </span>
          </div>
          <span className="mono tnum" dir="ltr">{moneySigned(r.amount, 2)}</span>
        </div>
      ))}
    </details>
  );
}

export default function Settings() {
  const { logout } = useAuth();
  const { theme } = useTheme();
  const { lang, setLang, t } = useI18n();

  const rows = [
    {
      icon: 'globe',
      name: t('settings_lang'),
      sub: t('settings_lang_sub'),
      val: (
        <select
          className="select"
          aria-label={t('settings_lang')}
          value={lang}
          onChange={e => setLang(e.target.value)}
        >
          <option value="en">English</option>
          <option value="he">עברית</option>
        </select>
      ),
    },
    {
      icon: 'banknote',
      name: t('settings_currency'),
      sub: t('settings_currency_sub'),
      val: <span className="muted">ILS</span>,
    },
    // The old static "Budget cycle · Monthly" row was replaced by CycleSettingsCard, which
    // makes it a real setting rather than a claim about the 1st of the month.
    {
      icon: theme === 'dark' ? 'moon' : 'sun',
      name: t('settings_theme'),
      sub: theme === 'dark' ? t('settings_theme_dark') : t('settings_theme_light'),
      val: <ThemeToggle />,
    },
  ];

  return (
    <div className="view-enter">
      <PageHeader title={t('settings_title')} sub={t('settings_sub')} />

      {/* First: it changes what every number in the app means. */}
      <h2 className="settings-section">{t('settings_sec_cycle')}</h2>
      <CycleSettingsCard />

      <h2 className="settings-section">{t('settings_sec_prefs')}</h2>
      <div className="card" style={{ overflow: 'hidden', marginBottom: 20 }}>
        {rows.map((r, i) => (
          <div key={i} className="between" style={{ padding: '16px 22px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
            <div className="row" style={{ gap: 14 }}>
              <div style={{
                width: 36, height: 36, borderRadius: 9,
                background: 'var(--hover-bg-2)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <Icon name={r.icon} size={16} color="var(--text-1)" />
              </div>
              <div className="stack">
                <span style={{ fontWeight: 500, fontSize: 'var(--fs-sm)' }}>{r.name}</span>
                <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{r.sub}</span>
              </div>
            </div>
            <div className="row" style={{ gap: 12 }}>
              {r.val}
            </div>
          </div>
        ))}
      </div>


      <h2 className="settings-section">{t('settings_sec_connections')}</h2>
      <BankSyncCard />
      <LeftOutCard />

      <TelegramLinkCard />

      <PushNotificationsCard />

      <h2 className="settings-section">{t('settings_sec_data')}</h2>
      <DuplicateCleanupCard />

      <h2 className="settings-section">{t('settings_sec_account')}</h2>
      {/* Above sign-out on purpose: it is the thing that makes signing out safe to do on
          a device where Google Sign-In cannot get you back in. */}
      <PasswordCard />

      <div className="card card-pad-lg">
        <h3 className="h2" style={{ marginBottom: 4 }}>{t('settings_account')}</h3>
        <div className="muted" style={{ fontSize: 'var(--fs-meta)', marginBottom: 16 }}>{t('settings_account_sub')}</div>
        <button className="btn danger" onClick={logout}>
          <Icon name="log-out" size={14} /> {t('settings_signout')}
        </button>
      </div>
    </div>
  );
}
