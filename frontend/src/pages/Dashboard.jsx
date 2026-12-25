import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import ReviewCard from '../components/ReviewCard';
import Icon from '../components/ui/Icon';
import ProgressBar, { pct, tone } from '../components/ui/ProgressBar';
import GoalRing from '../components/ui/GoalRing';
import { reachesTarget, goalColor } from '../lib/goals';
import Sparkline from '../components/ui/Sparkline';
import PageHeader from '../components/ui/PageHeader';
import CategoryDrawer from '../components/CategoryDrawer';
import { ContributeModal, GoalModal } from '../components/GoalDialogs';
import LoadError from '../components/ui/LoadError';
import Toast from '../components/ui/Toast';
import { errorToast } from '../components/ui/toastTone';
import Sk from '../components/ui/Skeleton';
import { IntroContext, useIntro } from '../lib/intro';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, getRecentCycles, dayIndexIn, resolveCycle } from '../lib/cycle';
import { usePeriodParam } from '../lib/usePeriodParam';
import { money as fmt } from '../lib/money';
import { catIcon, catColor, TONE_COLOR } from '../lib/categories';
import PeriodPicker from '../components/ui/PeriodPicker';
import EmptyState from '../components/ui/EmptyState';

/**
 * Which of the three things went wrong, in the user's words.
 *
 * The distinction is worth drawing because the remedies are unrelated: a timeout or a
 * missing response means the phone never reached the box (VPN down, connection dropped
 * while the app was suspended), while a status code means it arrived and the server said
 * no. Reported as a translation key so this can live outside the component.
 */
function errorKeyFor(err) {
  if (err?.code === 'ECONNABORTED' || err?.code === 'ETIMEDOUT') return 'dash_err_timeout';
  if (!err?.response) return 'dash_err_offline';
  return 'dash_err_server';
}


function formatDate(isoOrDateStr, lang = 'en') {
  const d = new Date(isoOrDateStr);
  return d.toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'short', day: '2-digit' });
}

// Month options come from lib/cycle.getRecentCycles — a period is the user's financial
// cycle, not the calendar month, and every picker in the app is built from the same list.

/* -------- Category card -------- */
function CategoryCard({ budget, color, icon, onOpen }) {
  const { t } = useI18n();
  const hasLimit = !budget.no_budget && budget.effective_limit != null;
  const p = hasLimit ? pct(budget.spent, budget.effective_limit) : 0;
  const toneMap = tone(p);
  const barColor = TONE_COLOR[toneMap];
  const over = hasLimit && budget.spent > budget.effective_limit;
  return (
    <div className="card card-pad cat-card focusable" role="button" aria-haspopup="dialog" tabIndex={0} onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <div className="between" style={{ marginBottom: 10 }}>
        <div className="cat-icon" style={{ color, width: 36, height: 36, borderRadius: 10 }}>
          <Icon name={icon} size={17} />
        </div>
        <Icon name="chevron-right" size={14} color="var(--text-3)" />
      </div>
      <div style={{ fontWeight: 600, fontSize: 'var(--fs-meta)', marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {t(budget.category) || budget.category}
      </div>
      <div className="between" style={{ marginBottom: 6 }}>
        <span className="mono tnum" style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, letterSpacing: -0.5 }} dir="ltr">
          {fmt(budget.spent)}
        </span>
        {hasLimit && (
          <span className="mono tnum muted" style={{ fontSize: 'var(--fs-xs)' }}>
            / {fmt(budget.effective_limit)}
          </span>
        )}
      </div>
      {hasLimit && <ProgressBar value={budget.spent} max={budget.effective_limit} height={5} label={t(budget.category) || budget.category} />}
      {hasLimit && (
        <div style={{ marginTop: 8 }}>
          <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, letterSpacing: '0.04em', color: barColor }}>
            {over
              ? `${t('dash_over_by')} ${fmt(budget.spent - budget.effective_limit)}`
              : `${fmt(budget.remaining)} ${t('dash_left')}`}
          </span>
        </div>
      )}
      {!hasLimit && (
        <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{t('dash_no_budget')}</span>
      )}
    </div>
  );
}

/* -------- Savings card -------- */
function SavingsCard({ goals, failed, onRetry, reachedId, onCelebrated, onContribute, onEdit, onNew }) {
  const { t } = useI18n();
  return (
    <div className="card card-pad-lg">
      <div className="between" style={{ marginBottom: 16 }}>
        <h2 className="h2">{t('dash_savings_goals')}</h2>
        <div className="row" style={{ gap: 8 }}>
          {!(failed && goals.length === 0) && <span className="chip idg"><Icon name="piggy-bank" size={11} /> {goals.length === 1 ? t('dash_active_one') : `${goals.length} ${t('dash_active')}`}</span>}
          <button className="btn ghost" style={{ height: 26, fontSize: 'var(--fs-xs)', padding: '0 10px' }} onClick={onNew}>
            <Icon name="plus" size={12} /> {t('common_new')}
          </button>
        </div>
      </div>
      <div>
        {goals.map((g) => {
          const color = goalColor(g.goal_id);
          const p = pct(g.saved_amount, g.target_amount);
          return (
            <div key={g.goal_id} className="goal">
              {g.is_ongoing
                ? <div className="cat-icon" style={{ width: 64, height: 64, color: 'var(--text-2)' }}><Icon name="line-chart" size={22} /></div>
                : <GoalRing celebrate={reachedId === g.goal_id && g.saved_amount >= g.target_amount} onCelebrated={onCelebrated}
                    value={g.saved_amount} max={g.target_amount} color={color} size={64} stroke={7} label={`${Math.round(p)}%`} />}
              <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                <div className="row" style={{ gap: 8, minWidth: 0 }}>
                  <span className="clamp-2" style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }} title={g.name}>{g.name}</span>
                </div>
                <span className="mono tnum" style={{ fontWeight: 600, fontSize: 'var(--fs-meta)' }}>
                  {fmt(g.saved_amount)} {!g.is_ongoing && <span className="muted" style={{ fontWeight: 400 }}>/ {fmt(g.target_amount)}</span>}
                </span>
                {!g.is_ongoing && <div className="pb-track" style={{ height: 4 }}>
                  <div className="pb-fill" style={{ width: Math.min(100, p) + '%', background: color }} />
                </div>}
                <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                  <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--text-2)' }} onClick={() => onEdit(g)}
                    title={t('common_edit')} aria-label={`${t('common_edit')}: ${g.name}`}>
                    <Icon name="pencil" size={14} />
                  </button>
                  <button className="btn ghost" style={{ height: 36, padding: '0 10px', fontSize: 'var(--fs-meta)', whiteSpace: 'nowrap' }} onClick={() => onContribute(g)}
                    aria-label={`${t('dash_add_money')}: ${g.name}`}>
                    <Icon name="plus" size={13} /> {t('dash_add_money')}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        {goals.length === 0 && (failed
          ? <LoadError compact title={t('sav_err_load')} onRetry={onRetry} />
          : <div className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('dash_no_goals')}</div>)}
      </div>
    </div>
  );
}

/* -------- Subscriptions mini card -------- */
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

function ordinal(d) {
  const s = ['th', 'st', 'nd', 'rd'], v = d % 100;
  return d + (s[(v - 20) % 10] || s[v] || s[0]);
}

function SubscriptionsMini({ subs, failed, onRetry, onTogglePause }) {
  const { lang, t } = useI18n();
  const activeSubs = subs.filter(s => !s.paused);
  const total = activeSubs.reduce((s, x) => s + x.amount, 0);
  return (
    <div className="card card-pad-lg" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="between" style={{ marginBottom: 14 }}>
        <div className="stack">
          <h2 className="h2">{t('nav_subscriptions')}</h2>
          {!(failed && subs.length === 0) && <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{activeSubs.length === 1 ? t('dash_active_mo_one') : `${activeSubs.length} ${t('dash_active_mo')}`}</span>}
        </div>
        {!(failed && subs.length === 0) && <span className="chip idg"><Icon name="repeat" size={11} /> {fmt(total, 0)}{t('dash_mo')}</span>}
      </div>
      <div style={{ flex: 1 }}>
        {subs.slice(0, 5).map(s => (
          <div key={s.subscription_id} className="sub-row" style={{ gridTemplateColumns: '36px minmax(0, 1fr) auto auto' }}>
            <div style={{ width: 36, height: 36, borderRadius: 9, background: 'var(--hover-bg-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={subIcon(s.name)} size={15} color="var(--text-1)" />
            </div>
            <div className="stack" style={{ flex: 1, minWidth: 0 }}>
              <div className="row" style={{ gap: 8, minWidth: 0 }}>
                <span style={{ fontWeight: 500, fontSize: 'var(--fs-sm)', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: s.paused ? 'var(--text-2)' : undefined }} title={s.name}>{s.name}</span>
              </div>
              <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>
                {s.paused ? <><Icon name="pause" size={11} /> {t('sub_paused')}</> : <>{t('dash_next_on')} {lang === 'he' ? s.day_of_month : ordinal(s.day_of_month)}</>}
              </span>
            </div>
            <span className="mono tnum" style={{ fontSize: 'var(--fs-meta)', color: s.paused ? 'var(--text-2)' : undefined }}>{fmt(s.amount, s.amount % 1 ? 2 : 0)}</span>
            <button
              className="btn ghost icon"
              style={{ width: 40, height: 40, color: 'var(--text-1)' }}
              onClick={() => onTogglePause(s)}
              title={s.paused ? t('sub_resume') : t('sub_pause')}
              aria-label={`${s.paused ? t('sub_resume') : t('sub_pause')} ${s.name}`}
            >
              <Icon name={s.paused ? "play" : "pause"} size={16} style={{ fill: 'currentColor' }} />
            </button>
          </div>
        ))}
        {subs.length === 0 && (failed
          ? <LoadError compact title={t('sub_err_load')} onRetry={onRetry} />
          : <div className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('dash_no_subs')}</div>)}
      </div>
    </div>
  );
}

/* -------- What the totals are missing -------- */
// A total with something missing looks exactly like a right one, so it is said here, above the
// figures. Nothing is shown when nothing is missing.
function MissingData({ health, charges = [] }) {
  const { lang, t } = useI18n();
  const day = (d) => new Date(d).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'short' });
  const lines = [
    ...(health?.stale_connections || []).map(c => t(c.last_sync_at ? 'miss_stale' : 'miss_never')
      .replace('{name}', () => c.name).replace('{date}', () => (c.last_sync_at ? day(c.last_sync_at) : ''))),
    health?.failed_imports > 0 && t('miss_failed').replace('{n}', health.failed_imports),
    ...(health?.unconverted || []).slice(0, 3).map(r => t('miss_currency')
      .replace('{name}', () => r.description || '').replace('{amount}', () => `\u2066${r.original_currency} ${r.original_amount}\u2069`)),
    health?.unconverted?.length > 3 && t('miss_currency_more').replace('{n}', health.unconverted.length - 3),
    ...charges.map(c => t('miss_charge').replace('{name}', () => c.name).replace('{amount}', () => fmt(c.amount)).replace('{date}', () => day(c.due))),
  ].filter(Boolean);
  if (lines.length === 0) return null;
  return (
    <section className="card card-pad" role="status" style={{ marginBottom: 22, borderInlineStart: '3px solid var(--amber)' }}>
      <h2 className="meta-label row" style={{ gap: 6 }}><Icon name="alert-circle" size={14} color="var(--amber)" /> {t('miss_title')}</h2>
      <ul className="stack" style={{ gap: 6, margin: '8px 0 0', paddingInlineStart: 18, fontSize: 'var(--fs-meta)' }}>
        {lines.map(l => <li key={l}>{l}</li>)}
      </ul>
    </section>
  );
}

/* -------- Account balance (real, from the bank) -------- */
// What the bank itself reported on the latest sync — not a SmartFin calculation.
function BalanceCard({ balances }) {
  const { lang, t } = useI18n();
  const foreign = balances?.foreign_totals || [];
  if (!balances || (balances.current_total == null && foreign.length === 0)) return null;
  // The shekel accounts, which are what the total adds up. Other currencies are listed apart.
  const current = balances.accounts.filter(a => !a.is_savings && a.currency === 'ILS');
  const change = current.reduce((s, a) => s + (a.change ?? 0), 0);
  const hasChange = current.some(a => a.change != null);
  const asOf = balances.as_of
    ? new Date(balances.as_of).toLocaleString(lang === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;
  const prevDate = current.find(a => a.previous)?.previous?.date;
  return (
    <section className="card card-pad-lg" style={{ marginBottom: 22 }}>
      <div className="between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div className="stack">
          <span className="meta-label">{t('bal_title')}</span>
          <span className="big-num" style={{ fontSize: 'var(--fs-xl)', marginTop: 6 }} dir="ltr">
            {balances.current_total == null ? foreign.map(f => `${f.currency} ${f.balance.toLocaleString('en-US')}`).join(' · ') : fmt(balances.current_total, 0)}
          </span>
          <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>
            {current.map(a => `${a.bank}${a.account ? ` ··${a.account}` : ''}`).join(' · ')}{asOf ? ` · ${t('bal_as_of')} ${asOf}` : ''}
          </span>
        </div>
        <div className="stack" style={{ alignItems: 'flex-end', gap: 6 }}>
          {hasChange && (
            <span className={`chip ${change >= 0 ? 'up' : 'down'}`}>
              <Icon name={change >= 0 ? 'trending-up' : 'trending-down'} size={11} />
              <span dir="ltr">{change >= 0 ? '+' : '−'}{fmt(Math.abs(change), 0)}</span>
              {prevDate ? ` ${t('bal_since')} ${prevDate}` : ''}
            </span>
          )}
          {balances.current_total != null && foreign.map(f => (
            <span key={f.currency} className="muted mono" style={{ fontSize: 'var(--fs-xs)' }} dir="ltr">
              {f.currency} {f.balance.toLocaleString('en-US')}
            </span>
          ))}
          {balances.savings_total > 0 && (
            <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {t('bal_savings')}: <span className="mono" dir="ltr">{fmt(balances.savings_total, 0)}</span>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

/* -------- Recurring expenses (הוצאות שוטפות) -------- */
// The committed monthly outflow at a glance: subscriptions (incl. auto-detected recurring
// bank debits such as insurance and pension), active card installments, loan repayments.
function RecurringCard({ recurring, aheadThisCycle }) {
  const { t } = useI18n();
  if (!recurring) return null;
  const parts = [
    { key: 'subs', icon: 'repeat', label: t('rec_subscriptions'), amount: recurring.subscriptions?.monthly_total || 0, count: recurring.subscriptions?.count || 0, to: '/subscriptions' },
    { key: 'inst', icon: 'credit-card', label: t('rec_installments'), amount: recurring.installments?.monthly_commitment || 0, count: recurring.installments?.active_count || 0, to: '/subscriptions' },
    { key: 'loans', icon: 'landmark', label: t('rec_loans'), amount: recurring.loans?.total_monthly_payment || 0, count: recurring.loans?.count || 0, to: '/loans' },
  ];
  if (parts.every(p => p.count === 0) && !aheadThisCycle) return null;
  return (
    <section className="card card-pad-lg" style={{ marginBottom: 22 }}>
      <div className="between" style={{ marginBottom: 14, gap: 12, flexWrap: 'wrap' }}>
        <div className="stack">
          <h2 className="h2">{t('rec_title')}</h2>
          <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('rec_sub')}</span>
        </div>
        <div className="stack" style={{ alignItems: 'flex-end' }}>
          <span className="big-num" style={{ fontSize: 'var(--fs-xl)' }} dir="ltr">{fmt(recurring.total_monthly || 0, 0)}</span>
          <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{t('dash_mo')}</span>
        </div>
      </div>
      {/* A plain list, not cards in a card, and only the kinds this person has: "₪0 · 0 active"
          rows for loans nobody took out were noise. */}
      <ul className="rec-list">
        {parts.filter(p => p.count > 0).map(p => (
          <li key={p.key}>
            <Link to={p.to} className="rec-row">
              <Icon name={p.icon} size={16} color="var(--text-2)" />
              <span className="rec-row-label">{p.label}</span>
              <span className="muted-2 rec-row-count">{p.count === 1 ? t('dash_active_one') : `${p.count} ${t('dash_active')}`}</span>
              <span className="mono tnum" dir="ltr">{fmt(p.amount, 0)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {aheadThisCycle > 0 && (
        <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 12 }}>
          <Icon name="calendar-clock" size={12} /> {t('rec_ahead').replace('{amount}', fmt(aheadThisCycle, 0))}
        </p>
      )}
    </section>
  );
}

/* -------- Transactions table -------- */
function TransactionsTable({ expenses, failed, onRetry }) {
  const { lang, t } = useI18n();
  const PAGE_SIZE = 5;
  const [sortBy, setSortBy] = useState('date');

  const sorted = useMemo(() => {
    const arr = [...expenses];
    if (sortBy === 'amount') {
      arr.sort((a, b) => Number(b.amount) - Number(a.amount));
    } else if (sortBy === 'category') {
      arr.sort((a, b) => (a.category_name || '').localeCompare(b.category_name || '', lang));
    } else {
      arr.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    }
    return arr;
  }, [expenses, sortBy, lang]);

  // The five newest (or largest), and a link to the full list. Paging and swiping through
  // the month belongs on Expenses, where rows can be searched and edited.
  const pageItems = sorted.slice(0, PAGE_SIZE);

  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      <div className="between" style={{ padding: '18px 22px 12px' }}>
        <div className="stack">
          <h2 className="h2">{t('dash_recent_tx')}</h2>
          <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('dash_this_month')}</span>
        </div>
        <select
          className="select"
          aria-label={t('exp_sort')}
          style={{ height: 32, paddingInlineStart: 10, paddingInlineEnd: 36, fontSize: 'var(--fs-xs)' }}
          value={sortBy}
          onChange={e => setSortBy(e.target.value)}
        >
          <option value="date">{t('dash_sort_date')}</option>
          <option value="amount">{t('dash_sort_amount')}</option>
          <option value="category">{t('dash_sort_category')}</option>
        </select>
      </div>
      <div className="tx-row head">
        <div>{t('dash_date')}</div><div>{t('dash_desc')}</div><div className="desktop-only">{t('dash_cat')}</div><div style={{ textAlign: lang === 'he' ? 'left' : 'right' }}>{t('dash_amt')}</div><div className="desktop-only" style={{ textAlign: lang === 'he' ? 'left' : 'right' }}>{t('dash_src')}</div>
      </div>
      {pageItems.map(e => (
        <div key={e.expense_id} className="tx-row">
          <div className="mono muted desktop-only" style={{ fontSize: 'var(--fs-xs)' }}>{formatDate(e.created_at, lang)}</div>
          <div className="stack" style={{ minWidth: 0 }}>
            <span style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {t(e.description || e.category_name) || t('exp_uncat')}
            </span>
            <span className="tx-meta-mobile muted-2" style={{ fontSize: 'var(--fs-xs)', gap: 8 }}>
              {formatDate(e.created_at, lang)} · {t(e.category_name) || t('exp_uncat')}
            </span>
          </div>
          <div className="row desktop-only" style={{ gap: 8 }}>
            <Icon name={catIcon(e.category_name)} size={13} color="var(--text-2)" />
            <span style={{ fontSize: 'var(--fs-meta)', color: 'var(--text-1)' }}>{t(e.category_name) || t('exp_uncat')}</span>
          </div>
          <div className="mono tnum" style={{ textAlign: lang === 'he' ? 'left' : 'right', fontWeight: 600 }} dir="ltr">
            −{fmt(e.amount)}
          </div>
          <div className="desktop-only" style={{ textAlign: lang === 'he' ? 'left' : 'right' }}>
            {e.is_virtual ? (
              <span className="vr virtual">{t('tx_savings')}</span>
            ) : e.source === 'bank_sync' ? (
              <span className="vr src-bank"><Icon name="landmark" size={11} /> {t('tx_bank_sync')}</span>
            ) : e.source === 'apple_pay' ? (
              <span className="vr" style={{ background: 'var(--hover-bg-2)', color: 'var(--text-1)', fontSize: 'var(--fs-xs)' }}>Apple Pay</span>
            ) : e.source === 'bot' ? (
              <span className="vr" style={{ background: 'var(--indigo-soft)', color: 'var(--indigo)' }}>{t('bot')}</span>
            ) : e.source === 'web' ? (
              <span className="vr" style={{ background: 'var(--hover-bg-2)', color: 'var(--text-1)' }}>{t('web')}</span>
            ) : (
              <span className="vr" style={{ background: 'var(--hover-bg-2)', color: 'var(--text-1)' }}>{t(e.source?.toLowerCase() || 'manual')}</span>
            )}
          </div>
        </div>
      ))}
      {failed && <LoadError compact title={t('exp_err_load')} body="" onRetry={onRetry} />}
      {!failed && expenses.length === 0 && (
        <div style={{ padding: '24px 22px', color: 'var(--text-3)', fontSize: 'var(--fs-meta)' }}>{t('dash_no_tx_month')}</div>
      )}
      {sorted.length > PAGE_SIZE && (
        <div className="tx-foot">
          <Link to="/expenses" className="link-more">
            {t('dash_all_expenses').replace('{n}', sorted.length)} <Icon name="chevron-right" size={14} />
          </Link>
        </div>
      )}
    </div>
  );
}

/* -------- Compute real daily cumulative spending for sparkline -------- */
// Indexed by day OF THE CYCLE, and the cycle's boundaries are read off the /pnl response
// rather than re-derived here. The client used to rebuild the window itself — two
// definitions of "this month" in one codebase is one too many, and the client's copy was
// the one that could not know the user's anchor day.
function buildSpendingSparkline(expenses, pnl) {
  if (!pnl?.cycle_start) return [];
  const start = new Date(`${pnl.cycle_start}T00:00:00`);
  const lastDay = pnl.cycle_day > 0 ? pnl.cycle_day : pnl.days_in_cycle;

  const dailyTotals = new Array(lastDay).fill(0);
  for (const e of expenses) {
    if (e.is_virtual) continue;
    const d = new Date(e.created_at);
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = Math.round((at - start) / 86400000) + 1;
    if (day >= 1 && day <= lastDay) dailyTotals[day - 1] += Number(e.amount);
  }

  const cumulative = [];
  let sum = 0;
  for (const v of dailyTotals) { sum += v; cumulative.push(sum); }
  return cumulative;
}

/* -------- First steps -------- */
// Until SmartFin knows about any income, net position and "safe to spend" have nothing to stand
// on: a new account read "Safe to spend ₪0 a day", and its first coffee "You are ₪18 over".
// What is known (the spending) stays, with the two things that make the rest work.
function FirstSteps({ pnl }) {
  const { t } = useI18n();
  return (
    <section className="card card-pad-lg" style={{ marginBottom: 20 }} aria-labelledby="first-steps">
      <h2 className="h2" id="first-steps">{t('first_title')}</h2>
      <p className="muted" style={{ margin: '6px 0 0', fontSize: 'var(--fs-sm)', maxWidth: '60ch' }}>
        {pnl.total_expenses > 0 && <>{t('first_spent').replace('{amount}', () => fmt(pnl.total_expenses))} </>}
        {t('first_body')}
      </p>
      <ol className="first-steps">
        <li>
          <div>
            <strong>{t('first_income')}</strong>
            <div className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('first_income_sub')}</div>
          </div>
          <Link to="/income" className="btn primary"><Icon name="plus" size={14} /> {t('inc_add_btn')}</Link>
        </li>
        <li>
          <div>
            <strong>{t('first_bank')}</strong>
            <div className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('first_bank_sub')}</div>
          </div>
          <Link to="/settings#bank" className="btn"><Icon name="link" size={14} /> {t('settings_bank_connect')}</Link>
        </li>
      </ol>
    </section>
  );
}

/* -------- Net Position header -------- */
function NetPosition({ pnl, expenses, txFailed }) {
  const { lang, t } = useI18n();
  if (!pnl) return null;

  const currentNet = pnl.current_net_pnl ?? 0;
  const forecastNet = pnl.forecasted_net_pnl ?? 0;
  const lastNet = pnl.last_net_pnl;

  const prevMonthName = pnl.prev_month
    ? new Date(`${pnl.prev_month}-01T00:00:00Z`).toLocaleString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long' })
    : null;
  const currMonthName = new Date(`${pnl.month}-01T00:00:00Z`).toLocaleString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long' });
  const currYear = new Date(`${pnl.month}-01T00:00:00Z`).getFullYear();

  const diff = lastNet != null ? currentNet - lastNet : 0;
  const up = diff >= 0;
  // Clarity: negative net = spending exceeds income. Avoid double-negatives in copy.
  const isDeficit = currentNet < 0;
  const isForecastDeficit = forecastNet < 0;

  const spendingSparkData = buildSpendingSparkline(expenses, pnl);

  // The cycle the sparkline covers, taken from the response. `cycle_day` is 0 for a cycle
  // that has not started yet and the full length for one already finished, so the end of
  // the line is "today" only while the cycle is live.
  const today = new Date();
  const startDate = new Date(`${pnl.cycle_start}T00:00:00`);
  const cycleEnd = new Date(`${pnl.cycle_end}T00:00:00`);
  const isLive = today >= startDate && today < cycleEnd;
  const endDate = isLive ? today : cycleEnd;
  const startStr = startDate.toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'short', day: '2-digit' });
  const endStr = endDate.toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'short', day: '2-digit' });

  const totalIncomeActual = pnl.total_income_actual ?? 0;
  const forecastColor = forecastNet >= 0 ? 'var(--emerald)' : 'var(--rose)';
  // Both are null until there is enough history to stand behind them — the backend
  // returns no interval below two months rather than a fabricated one, and the point
  // estimate is shown alone in that case.
  const hasRange = pnl.forecast_low != null && pnl.forecast_high != null;
  const safePerDay = pnl.safe_to_spend_per_day;

  return (
    <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 40, alignItems: 'center' }} className="np-grid">

        <div className="stack" style={{ gap: 16 }}>
          <div className="row" style={{ gap: '6px 10px', flexWrap: 'wrap', fontSize: 'var(--fs-meta)', fontWeight: 600, color: 'var(--text-2)' }}>
            <span>{t('dash_net_pos')} · {currMonthName} {currYear}</span>
            {isLive && (
              <span className="chip" style={{ background: 'var(--hover-bg-2)', color: 'var(--text-1)', textTransform: 'none', fontWeight: 600 }}>
                <Icon name="wallet" size={11} /> {t('dash_live')}
              </span>
            )}
          </div>

          {/* Whole shekels, the same rounding as fmt() in the sentence below it. */}
          {/* The row follows the page direction (flush right in Hebrew); only the amount
              itself is held left-to-right, so "₪3,797" never reads as "3,797₪-". */}
          <div className="row">
            <bdi dir="ltr" style={{ display: 'inline-flex', alignItems: 'flex-start', gap: 6 }}>
              <span style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, color: 'var(--text-2)', marginTop: 8 }}>{currentNet < 0 ? '−' : ''}₪</span>
              <span style={{ fontSize: 'var(--fs-2xl)', fontWeight: 700, letterSpacing: -1, lineHeight: 1 }}>
                {Math.abs(currentNet).toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </span>
            </bdi>
          </div>

          <div style={{ padding: '12px 14px', background: isForecastDeficit ? 'var(--rose-soft)' : 'var(--emerald-soft)', borderRadius: 10, marginTop: 4 }}>
            <div className="row" style={{ gap: 10, fontSize: 'var(--fs-sm)', color: 'var(--text-1)', alignItems: 'flex-start' }}>
              <Icon name={isForecastDeficit ? 'trending-down' : 'trending-up'} size={16} color={forecastColor} style={{ marginTop: 2, flexShrink: 0 }} />
              <span>
                {isDeficit
                  ? <>{t('dash_np_exceeds')} <strong dir="ltr">{fmt(Math.abs(currentNet))}</strong>. </>
                  : <>{t('dash_np_currently')} <strong dir="ltr">{fmt(currentNet)}</strong>. </>}
                {isForecastDeficit
                  ? <>{t('dash_np_proj_red')} <strong style={{ color: forecastColor }} dir="ltr">{fmt(forecastNet)}</strong> {t('dash_np_in_red')}</>
                  : <>{t('dash_np_proj_at')} <strong style={{ color: forecastColor }} dir="ltr">{fmt(forecastNet)}</strong>.</>}
                {hasRange && (
                  <span className="muted"> {t('dash_np_likely')} <span dir="ltr">{fmt(pnl.forecast_low)}–{fmt(pnl.forecast_high)}</span>.</span>
                )}
              </span>
            </div>
          </div>

          {/* The one number that answers "can I buy this?". Absent for past months and
              for anyone on the last day, where a per-day allowance means nothing. */}
          {safePerDay != null && (
            <div className="row" style={{ gap: 8, fontSize: 'var(--fs-meta)', color: 'var(--text-2)' }}>
              <Icon name="wallet" size={13} color={safePerDay >= 0 ? 'var(--emerald)' : 'var(--rose)'} />
              {safePerDay >= 0 ? (
                <span>
                  {t('dash_safe_pre')} <strong style={{ color: 'var(--emerald)' }} dir="ltr">{fmt(safePerDay)}</strong>{' '}
                  {t('dash_safe_post')} <strong>{pnl.days_left}</strong> {t('dash_safe_days')}
                </span>
              ) : (
                <span>
                  {t('dash_safe_over_pre')} <strong style={{ color: 'var(--rose)' }} dir="ltr">{fmt(Math.abs(pnl.safe_to_spend_headroom))}</strong>{' '}
                  {t('dash_safe_over_post')}
                </span>
              )}
            </div>
          )}

          {/* An absolute difference, never a percentage: net is a balance that can sit near
              zero, and a ratio against a near-zero base printed "+1011.4%". */}
          {lastNet != null && prevMonthName && (
            <div className="row" style={{ gap: 8, marginTop: 4, fontSize: 'var(--fs-sm)' }}>
              <span className={`chip wrap ${Math.round(diff) === 0 ? '' : up ? 'up' : 'down'}`} style={{ fontWeight: 600, fontSize: 'var(--fs-meta)' }}>
                <Icon name={Math.round(diff) === 0 ? 'minus' : up ? 'trending-up' : 'trending-down'} size={13} />
                {Math.round(diff) === 0
                  ? t('dash_delta_same_mtd').replace('{month}', prevMonthName)
                  : t(`dash_delta_${up ? 'more' : 'less'}${pnl.prev_is_mtd ? '_mtd' : ''}`)
                      .replace('{amount}', fmt(Math.abs(diff)))
                      .replace('{month}', prevMonthName)}
              </span>
            </div>
          )}

          <div className="row" style={{ marginTop: 8, fontSize: 'var(--fs-meta)', gap: 16, color: 'var(--text-2)', flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 6 }}><span className="dot" style={{ background: 'var(--emerald)' }} /> {t('dash_in')} <span dir="ltr">{fmt(totalIncomeActual)}</span></div>
            <div className="row" style={{ gap: 6 }}><span className="dot" style={{ background: 'var(--rose)' }} /> {t('dash_out')} <span dir="ltr">{fmt(pnl.total_expenses)}</span></div>
            <div className="row" style={{ gap: 6 }}><span className="dot" style={{ background: 'var(--indigo)' }} /> {t('dash_save')} <span dir="ltr">{fmt(pnl.savings_allocation)}</span></div>
          </div>
          <OneOffNote oneOff={pnl.one_off} />
        </div>

        <div className="stack" style={{ gap: 16, height: '100%', justifyContent: 'space-between' }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: '6px 10px', fontSize: 'var(--fs-meta)', fontWeight: 600, color: 'var(--text-2)' }}>
            <span>{t('dash_trend')}</span>
            <span className="chip idg" style={{ fontWeight: 600 }}>
              <span dir="ltr">{fmt(pnl.total_expenses)}</span> {t('dash_spent')}
            </span>
          </div>
          <div style={{ flex: 1, minHeight: 60, position: 'relative' }}>
            {txFailed
              ? <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('dash_trend_err')}</span>
              : <Sparkline data={spendingSparkData.length ? spendingSparkData : [0]} color="var(--rose)" height={70} />}
          </div>
          {/* Under a line that runs left to right in both languages. */}
          <div className="between muted-2" dir="ltr" style={{ fontSize: 'var(--fs-xs)', fontWeight: 500 }}>
            <span>{startStr}</span>
            <span>{endStr}</span>
          </div>
        </div>

      </div>
      <style>{`@media (max-width: 760px){ .np-grid { grid-template-columns: minmax(0, 1fr) !important; gap: 32px !important; } }`}</style>
    </div>
  );
}

/* -------- What the spending total holds that will not repeat -------- */
// A ₪10,000 car paid for by a ₪10,000 loan adds nothing to the total, so without this line it
// would look as if the car had been lost.
function OneOffNote({ oneOff }) {
  const { t } = useI18n();
  if (!oneOff || (!oneOff.items.length && !oneOff.loans)) return null;
  const amount = (n) => `\u2066${fmt(n)}\u2069`;
  const items = oneOff.items.map(i => `${i.description} ${amount(i.amount)}`).join(', ');
  const text = !items ? 'once_loan' : oneOff.loans ? 'once_both' : 'once_items';
  return (
    <p className="muted" style={{ fontSize: 'var(--fs-meta)', margin: '10px 0 0' }}>
      {t(text).replace('{items}', () => items).replace('{loan}', () => amount(oneOff.loans))}
    </p>
  );
}

/* -------- Income card -------- */
function IncomeCard({ income }) {
  const { t } = useI18n();
  if (!income) return null;
  return (
    <div className="card card-pad-lg">
      <div className="between" style={{ marginBottom: 14 }}>
        <h2 className="h2">{t('nav_income')}</h2>
        <span className="chip up"><Icon name="arrow-down-to-line" size={11} /> {fmt(income.total)}</span>
      </div>
      <div className="stack" style={{ gap: 10 }}>
        <div className="between">
          <div className="row" style={{ gap: 8 }}>
            <span className="dot" style={{ background: 'var(--emerald)' }} />
            <span style={{ fontWeight: 500 }}>{t('dash_fixed')}</span>
            <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>· {income.fixed.length === 1 ? t('dash_source_one') : `${income.fixed.length} ${t('dash_sources')}`}</span>
          </div>
          <span className="mono tnum" style={{ fontWeight: 600 }}>{fmt(income.fixed_total)}</span>
        </div>
        {income.fixed.map((f, i) => (
          <div key={i} className="between" style={{ paddingInlineStart: 16 }}>
            <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{f.source}</span>
            <span className="mono tnum muted" style={{ fontSize: 'var(--fs-meta)' }}>{fmt(f.amount)}</span>
          </div>
        ))}
      </div>
      {income.variable.length > 0 && (
        <>
          <div className="div" />
          <div className="stack" style={{ gap: 10 }}>
            <div className="between">
              <div className="row" style={{ gap: 8 }}>
                <span className="dot" style={{ background: 'var(--indigo)' }} />
                <span style={{ fontWeight: 500 }}>{t('dash_variable')}</span>
                <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>· {income.variable.length === 1 ? t('dash_source_one') : `${income.variable.length} ${t('dash_sources')}`}</span>
              </div>
              <span className="mono tnum" style={{ fontWeight: 600 }}>{fmt(income.variable_total)}</span>
            </div>
            {income.variable.map((v, i) => (
              <div key={i} className="between" style={{ paddingInlineStart: 16 }}>
                <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{v.source}</span>
                <span className="mono tnum muted" style={{ fontSize: 'var(--fs-meta)' }}>{fmt(v.amount)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* -------- Main Dashboard -------- */
export default function Dashboard() {
  const { lang, t } = useI18n();
  const { settings } = useSettings();
  const recentMonths = useMemo(() => getRecentCycles(3, settings, lang), [settings, lang]);

  // Derived, not synced: no period in the URL means "whatever cycle we are in now", so the
  // page corrects itself when the anchor day arrives.
  const [month, setMonth] = usePeriodParam(recentMonths, currentCycle(settings));
  const [pnl, setPnl] = useState(null);
  const [budgets, setBudgets] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [income, setIncome] = useState(null);
  const [subs, setSubs] = useState([]);
  const [goals, setGoals] = useState([]);
  const [recurring, setRecurring] = useState(null);
  const [balances, setBalances] = useState(null);
  const [loading, setLoading] = useState(true);
  const intro = useIntro('dashboard', !loading);
  const [error, setError] = useState('');
  // Which of the page's other requests failed on the last load, by name. Each section says so
  // itself instead of drawing a zero or "none yet".
  const [failed, setFailed] = useState({});
  const [openBudget, setOpenBudget] = useState(null);
  const [reachedId, setReachedId] = useState(null); // goal this visit's deposit completed
  const [contributeGoal, setContributeGoal] = useState(null);
  const [contributeOpen, setContributeOpen] = useState(false);
  const [health, setHealth] = useState(null);
  const [toast, setToast] = useState('');
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editGoal, setEditGoal] = useState(null);
  const abortControllerRef = useRef(null);

  const load = useCallback(() => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const signal = controller.signal;

    setLoading(true);
    const [y, m] = month.split('-').map(Number);
    let py = y, pm = m - 1;
    if (pm === 0) { pm = 12; py--; }
    const prevM = `${py}-${String(pm).padStart(2, '0')}`;

    // MTD comparison: when viewing the live cycle, ask the backend for the previous cycle
    // clamped to the same day OF THE CYCLE, so we compare same-length windows. Not the
    // day of the month: on the 12th with an anchor of 10 we are two days into the cycle,
    // and asking for day 12 of the previous one would compare 2 days against 12.
    // Backend clamps automatically if the previous cycle is shorter.
    const today = new Date();
    const isLiveCurrentMonth = currentCycle(settings) === month;
    const cycleDay = dayIndexIn(month, today, settings);
    const prevPnlUrl = isLiveCurrentMonth
      ? `/pnl?month=${prevM}&as_of_day=${cycleDay}`
      : `/pnl?month=${prevM}`;

    Promise.allSettled([
      api.get(`/pnl?month=${month}`, { signal }),
      api.get(prevPnlUrl, { signal }),
      api.get(`/budgets?month=${month}`, { signal }),
      api.get(`/expenses?month=${month}`, { signal }),
      api.get(`/income/summary?month=${month}`, { signal }),
      api.get('/subscriptions', { signal }),
      api.get('/savings', { signal }),
      api.get('/recurring', { signal }),
      api.get('/bank-connections/balances', { signal }),
      api.get('/data-health', { signal }),
    ]).then(([p, prevP, b, e, inc, s, g, rec, bal, health]) => {
      if (signal.aborted) return;
      // allSettled means a dead network produces seven silent rejections and a page of
      // zeros — indistinguishable from a month with nothing in it, which is how a phone
      // that cannot reach the server ends up looking like an empty account. The P&L call
      // is the page's spine, so its failure is the page's failure and has to be said out
      // loud rather than absorbed.
      if (p.status === 'rejected') {
        setError(errorKeyFor(p.reason));
        return;
      }
      setError('');
      setFailed(Object.fromEntries(
        Object.entries({ budgets: b, expenses: e, income: inc, subs: s, goals: g, recurring: rec, balances: bal })
          .map(([key, r]) => [key, r.status === 'rejected'])
      ));
      if (p.status === 'fulfilled') {
        const prev = prevP.status === 'fulfilled' ? prevP.value.data : null;
        // A previous period with nothing in it is not a period to compare with.
        const prevHasData = prev && (prev.total_income_actual > 0 || prev.total_expenses > 0);
        setPnl({
          ...p.value.data,
          last_net_pnl: prevHasData ? (prev.current_net_pnl ?? null) : null,
          prev_month: prevM,
          prev_is_mtd: isLiveCurrentMonth,
          prev_as_of_day: isLiveCurrentMonth ? cycleDay : null,
        });
      }
      // These three belong to the period: on failure clear them, or the last period's figures
      // would stay on screen under this one's name.
      setBudgets(b.status === 'fulfilled' ? (b.value.data.budgets || []) : []);
      setExpenses(e.status === 'fulfilled' && Array.isArray(e.value.data) ? e.value.data : []);
      setIncome(inc.status === 'fulfilled' ? inc.value.data : null);
      if (s.status === 'fulfilled') setSubs(Array.isArray(s.value.data) ? s.value.data : []);
      if (g.status === 'fulfilled') setGoals(Array.isArray(g.value.data) ? g.value.data : []);
      if (rec.status === 'fulfilled') setRecurring(rec.value.data);
      if (bal.status === 'fulfilled') setBalances(bal.value.data);
      if (health.status === 'fulfilled') setHealth(health.value.data);
    }).finally(() => { if (!signal.aborted) setLoading(false); });
  }, [month, settings]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    window.addEventListener('smartfin:reload', load);
    return () => window.removeEventListener('smartfin:reload', load);
  }, [load]);

  // Both reject on failure; the dialogs stay open and report it (see GoalDialogs).
  const handleContribute = async (goalId, amount) => {
    await api.post(`/savings/${goalId}/deposit`, { amount });
    const goal = goals.find(g => g.goal_id === goalId);
    const reached = reachesTarget(goal, amount);
    setReachedId(reached ? goalId : null);
    setToast(t(reached ? 'sav_toast_reached' : 'dash_toast_contributed').replace('{amount}', () => fmt(amount)).replace('{name}', () => goal?.name || ''));
    load();
  };

  const handleTogglePauseSub = async (sub) => {
    try {
      await api.put(`/subscriptions/${sub.subscription_id}/pause`, { paused: !sub.paused });
      load();
    } catch (err) {
      console.error('Subscription update failed:', err);
      setToast(errorToast(t('dash_toast_sub_err')));
    }
  };

  const handleSaveGoal = async (data) => {
    if (data.goal_id) await api.put(`/savings/${data.goal_id}`, data);
    else await api.post('/savings', data);
    setToast(t(data.goal_id ? 'dash_toast_goal_saved' : 'dash_toast_goal_created').replace('{name}', () => data.name));
    load();
  };

  const today = new Date();
  const [selY, selM] = month.split('-').map(Number);
  // Days left in the CYCLE, which is what the user is actually budgeting against — with
  // an anchor of 10 there are still 19 days of money left on the 30th, not 1.
  const isCurrentMonth = currentCycle(settings) === month;
  const selCycle = resolveCycle(month, settings);
  // The P&L response's own count, so the header and the safe-to-spend line can never disagree.
  // A cycle that starts mid-month does not end with the month.
  const wholeMonth = selCycle.anchor === 1;
  const daysLeft = isCurrentMonth ? (pnl?.days_left ?? selCycle.days - dayIndexIn(selCycle, today)) : null;
  const daysLeftText = daysLeft === 1
    ? t(wholeMonth ? 'dash_day_left' : 'dash_day_left_period')
    : `${daysLeft} ${t(wholeMonth ? 'dash_days_left' : 'dash_days_left_period')}`;

  // Checked before the skeletons: a failed load that still had no data to fall back on
  // would otherwise show placeholder shimmer forever, which reads as "loading" rather
  // than "broken" and gives the user nothing to act on.
  // Figures from another period do not count as a fallback: they would answer for the wrong month.
  if (error && !loading && (!pnl || pnl.month !== month)) {
    return (
      <div className="view-enter">
        <PageHeader title={t('nav_dashboard')} />
        <div style={{ marginBottom: 20 }}>
          <PeriodPicker options={recentMonths} value={month} onChange={setMonth} />
        </div>
        <div className="card">
          <EmptyState tone="error" icon="wifi-off" title={t('dash_err_title')} body={t(error)}
            action={<button className="btn primary" onClick={load}><Icon name="refresh-cw" size={14} /> {t('dash_retry')}</button>} />
        </div>
      </div>
    );
  }

  if (loading && !pnl) {
    return (
      <div className="view-enter" style={{ padding: '20px 0' }}>
        {/* PageHeader */}
        <Sk width="38%" height={28} style={{ marginBottom: 8 }} />
        <Sk width="55%" height={13} style={{ marginBottom: 24 }} />
        {/* Month selector */}
        <div className="row" style={{ gap: 6, marginBottom: 20 }}>
          {[1,2,3,4].map(i => <Sk key={i} width={72} height={32} radius={99} />)}
        </div>
        {/* NetPosition card */}
        <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
          <Sk width="30%" height={13} style={{ marginBottom: 14 }} />
          <Sk width="50%" height={40} style={{ marginBottom: 10 }} />
          <Sk width="40%" height={12} style={{ marginBottom: 16 }} />
          <Sk height={8} radius={4} />
        </div>
        {/* Budget category grid */}
        <Sk width="35%" height={16} style={{ marginBottom: 12 }} />
        <div className="grid grid-4" style={{ marginBottom: 20 }}>
          {[1,2,3,4].map(i => (
            <div key={i} className="card card-pad">
              <Sk width={32} height={32} radius={9} style={{ marginBottom: 12 }} />
              <Sk width="60%" height={13} style={{ marginBottom: 8 }} />
              <Sk height={6} radius={3} style={{ marginBottom: 6 }} />
              <Sk width="40%" height={11} />
            </div>
          ))}
        </div>
        {/* grid-3: income / subs / savings */}
        <div className="grid grid-3" style={{ marginBottom: 20 }}>
          {[1,2,3].map(i => (
            <div key={i} className="card card-pad-lg">
              <Sk width="50%" height={13} style={{ marginBottom: 14 }} />
              <Sk width="65%" height={32} style={{ marginBottom: 10 }} />
              {[1,2,3].map(j => <Sk key={j} height={36} radius={8} style={{ marginBottom: 6 }} />)}
            </div>
          ))}
        </div>
        {/* Transactions table */}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--line)' }}>
            <Sk width={200} height={18} />
          </div>
          <div style={{ padding: '12px 22px 20px' }}>
            {[1,2,3,4,5].map(i => <Sk key={i} height={40} radius={8} style={{ marginBottom: 8 }} />)}
          </div>
        </div>
      </div>
    );
  }

  // The Dashboard shows only categories with a budget, the closest to (or past) their limit
  // first. Every category, budgeted or not, is one tap away on Categories.
  const isBudgeted = (b) => !b.no_budget && b.effective_limit > 0;
  const budgetedByRisk = budgets.filter(isBudgeted)
    .sort((a, b) => pct(b.spent, b.effective_limit) - pct(a.spent, a.effective_limit));
  const unbudgetedCount = budgets.length - budgetedByRisk.length;
  // Sections with no place of their own to report a failure; the others say it where they are.
  const failedNames = [
    ['budgets', 'dash_cat_budgets'], ['income', 'nav_income'], ['recurring', 'rec_title'], ['balances', 'bal_title_short'],
  ].filter(([key]) => failed[key]).map(([, label]) => t(label));
  const noIncomeYet = isCurrentMonth && !(pnl.total_income_actual > 0) && !(pnl.total_income_projected > 0);

  return (
    <IntroContext value={intro}>
    <div className="view-enter" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 150ms ease' }}>
      {/* A refresh that failed while earlier figures are still on screen. Keeping the old
          numbers is right — they were true when they arrived — but they must not be
          presented as current without saying so. */}
      {error && !loading && <LoadError stale title={t(error)} onRetry={load} />}
      {!error && failedNames.length > 0 && (
        <LoadError stale title={t('dash_err_partial').replace('{list}', () => failedNames.join(', '))} onRetry={load} />
      )}

      <PageHeader
        title={t('nav_dashboard')}
        sub={isCurrentMonth
          ? `${today.toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })} · ${daysLeftText}`
          : new Date(selY, selM - 1, 1).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long', year: 'numeric' })}
      />

      {/* A cycle is named for the month it starts in, so "September" on a 10th anchor means
          10 Sep – 9 Oct. The range is spelled out beneath the picker rather than left to
          be inferred from a month name that no longer means the calendar month.
          cycleRangeLabel returns null on the default anchor, where there is nothing to
          disambiguate. */}
      <div style={{ marginBottom: 20 }}>
        <PeriodPicker options={recentMonths} value={month} onChange={setMonth} />
      </div>

      <MissingData health={health} charges={pnl?.missing_charges} />
      <ReviewCard onChange={load} />

      {noIncomeYet
        ? <FirstSteps pnl={pnl} />
        : <NetPosition pnl={pnl} expenses={expenses} txFailed={failed.expenses} />}

      {budgetedByRisk.length > 0 && (
        <section style={{ marginBottom: 22 }}>
          <div className="between" style={{ marginBottom: 12 }}>
            <h2 className="h2">{t('dash_cat_budgets')}</h2>
            <div className="row" style={{ gap: 12 }}>
              <span className="legend">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: 'var(--emerald)' }} /> {t('budget_legend_ok')}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: 'var(--amber)' }} /> {t('budget_legend_warn')}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="dot" style={{ background: 'var(--rose)' }} /> {t('budget_legend_over')}</div>
              </span>
            </div>
          </div>
          <div className="grid grid-4">
            {budgetedByRisk.slice(0, 8).map((b) => (
              <CategoryCard
                key={b.budget_id ?? b.category}
                budget={b}
                color={catColor(b.category)}
                icon={catIcon(b.category)}
                onOpen={() => setOpenBudget({ budget: b, color: catColor(b.category), icon: catIcon(b.category) })}
              />
            ))}
          </div>
          <div className="budget-foot">
            {unbudgetedCount > 0 && <span className="muted">{t('dash_unbudgeted_n').replace('{n}', unbudgetedCount)}</span>}
            <Link to="/categories" className="link-more">{t('dash_all_categories')} <Icon name="chevron-right" size={14} /></Link>
          </div>
        </section>
      )}

      <BalanceCard balances={balances} />
      <RecurringCard recurring={recurring} aheadThisCycle={pnl?.commitments_ahead || 0} />

      <section className="grid grid-3" style={{ marginBottom: 22 }}>
        <IncomeCard income={income} />
        <SubscriptionsMini subs={subs} failed={failed.subs} onRetry={load} onTogglePause={handleTogglePauseSub} />
        <SavingsCard
          goals={goals.slice(0, 3)}
          failed={failed.goals}
          onRetry={load}
          reachedId={reachedId}
          onCelebrated={() => setReachedId(null)}
          onContribute={(g) => { setContributeGoal(g); setContributeOpen(true); }}
          onEdit={(g) => { setEditGoal(g); setGoalModalOpen(true); }}
          onNew={() => { setEditGoal(null); setGoalModalOpen(true); }}
        />
      </section>

      <section>
        <TransactionsTable expenses={expenses} failed={failed.expenses} onRetry={load} />
      </section>

      {/* Always mounted, so the drawer can slide out after the budget is cleared. */}
      <CategoryDrawer
        budget={openBudget?.budget}
        color={openBudget?.color}
        icon={openBudget?.icon}
        expenses={expenses}
        txFailed={failed.expenses}
        onRetry={load}
        onClose={() => setOpenBudget(null)}
        onBudgetSaved={() => { setToast(t('cat_toast_save')); load(); setOpenBudget(null); }}
      />

      <ContributeModal
        open={contributeOpen}
        goal={contributeGoal}
        onClose={() => setContributeOpen(false)}
        onSubmit={handleContribute}
      />

      <GoalModal
        open={goalModalOpen}
        goal={editGoal}
        onClose={() => setGoalModalOpen(false)}
        onSave={handleSaveGoal}
      />

      <Toast msg={toast} onDone={() => setToast('')} />
    </div>
    </IntroContext>
  );
}
