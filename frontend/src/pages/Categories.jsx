import { useEffect, useRef, useState, useCallback } from 'react';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, cycleRangeLabel, dayIndexIn, resolveCycle } from '../lib/cycle';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import ProgressBar, { pct, tone } from '../components/ui/ProgressBar';
import PageHeader from '../components/ui/PageHeader';
import CategoryDrawer from '../components/CategoryDrawer';
import LoadError from '../components/ui/LoadError';
import Collapse from '../components/ui/Collapse';
import Modal from '../components/ui/Modal';
import Toast from '../components/ui/Toast';
import Sk from '../components/ui/Skeleton';
import { IntroContext, useIntro } from '../lib/intro';
import { money as fmt } from '../lib/money';
import { catIcon, catColor, TONE_COLOR } from '../lib/categories';


function CategoryCard({ budget, color, icon, onOpen, cycleDay, cycleDays }) {
  const { t } = useI18n();
  const hasLimit = !budget.no_budget && budget.effective_limit != null;
  const p = hasLimit ? pct(budget.spent, budget.effective_limit) : 0;
  const toneVal = tone(p);
  const colorMap = TONE_COLOR;
  const over = hasLimit && budget.spent > budget.effective_limit;

  return (
    <div className="card card-pad cat-card focusable" role="button" aria-haspopup="dialog" tabIndex={0} onClick={onOpen}
         onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <div className="between">
        <div className="row" style={{ gap: 12 }}>
          <div className="cat-icon" style={{ color }}>
            <Icon name={icon} size={18} />
          </div>
          <div className="stack">
            <div style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }}>{t(budget.category) || budget.category}</div>
            <div className={hasLimit ? 'muted-2' : 'cat-set-budget'} style={{ fontSize: 'var(--fs-xs)' }}>
              {hasLimit ? `${Math.round(p)}% ${t('dash_used')}${over ? ` · ${t('dash_over_budget')}` : ''}` : t('cat_set_budget')}
            </div>
          </div>
        </div>
        <Icon name="chevron-right" size={16} color="var(--text-3)" />
      </div>
      <div>
        <div className="between" style={{ marginBottom: 6 }}>
          <span className="mono tnum" style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }} dir="ltr">{fmt(budget.spent)}</span>
          {hasLimit && <span className="mono tnum muted" style={{ fontSize: 'var(--fs-xs)' }} dir="ltr">/ {fmt(budget.effective_limit)}</span>}
        </div>
        {hasLimit && <ProgressBar value={budget.spent} max={budget.effective_limit} label={t(budget.category) || budget.category} />}
        {hasLimit && (
          <div className="between" style={{ marginTop: 8 }}>
            <span style={{ color: colorMap[toneVal], fontSize: 'var(--fs-meta)', fontWeight: 600 }}>
              {over ? t('dash_over_by') + ' ' + fmt(budget.spent - budget.effective_limit) : fmt(budget.remaining) + ' ' + t('dash_left')}
            </span>
            {cycleDay > 0 && (
              <span className="muted" style={{ fontSize: 'var(--fs-xs)', fontWeight: 500 }}>
                {t('sub_day')} {cycleDay} / {cycleDays}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------- New category modal -------- */
function NewCategoryModal({ open, onClose, onSave }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  useEffect(() => { if (open) { setName(''); setError(''); setSaving(false); } }, [open]);
  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    if (!name.trim()) { setError(t('cat_err_name')); return; }
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await onSave(name.trim());
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || t('cat_err_cre'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} label={t('cat_new')}>
      <form onSubmit={submit} className="stack" style={{ gap: 14 }} noValidate>
        <div className="between">
          <h2 className="h2">{t('cat_new')}</h2>
          <button type="button" className="btn ghost icon row-icon-btn" onClick={onClose} aria-label={t('common_close')}><Icon name="x" size={16} /></button>
        </div>
        <div className="field">
          <label htmlFor="cat-cat-name">{t('cat_name')}</label>
          <input id="cat-cat-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('cat_eg_name')}
            aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'cat-name-err' : undefined} />
        </div>
        {error && <div id="cat-name-err" className="form-error" role="alert">{error}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{t('common_cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? t('common_saving') : <><Icon name="check" size={13} /> {t('common_create')}</>}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function Categories() {
  const { lang, t } = useI18n();
  const { settings } = useSettings();
  // Budgets are scoped to the user's financial cycle, like every other figure.
  const month = currentCycle(settings);
  const [budgets, setBudgets] = useState([]);
  const [expenses, setExpenses] = useState([]);
  // The period on screen. A refresh of the same one keeps the cards where they are; the
  // skeleton is only for a period that has not arrived yet.
  const [loadedMonth, setLoadedMonth] = useState(null);
  const loading = loadedMonth !== month;
  const requestSeq = useRef(0);
  const intro = useIntro('categories', !loading);
  const [openBudget, setOpenBudget] = useState(null);
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [showIdle, setShowIdle] = useState(false);
  const [failed, setFailed] = useState({ budgets: false, expenses: false });

  const load = useCallback(() => {
    const seq = ++requestSeq.current;
    Promise.allSettled([
      api.get(`/budgets?month=${month}`),
      api.get(`/expenses?month=${month}`),
    ]).then(([b, e]) => {
      if (seq !== requestSeq.current) return;
      setFailed({ budgets: b.status === 'rejected', expenses: e.status === 'rejected' });
      if (b.status === 'fulfilled') setBudgets((b.value.data.budgets || []).slice().sort((a, z) => a.category.localeCompare(z.category)));
      if (e.status === 'fulfilled') setExpenses(Array.isArray(e.value.data) ? e.value.data : []);
      setLoadedMonth(month);
    });
  }, [month]);
  // With no cards to keep on screen, the skeleton shows that the retry is under way.
  const retry = () => { setLoadedMonth(null); load(); };

  useEffect(() => { load(); }, [load]);

  // Rejects on failure: the dialog stays open with the name and says what went wrong.
  const handleNewCategory = async (name) => {
    await api.post('/categories', { name });
    setToast(`${t('cat_toast_cre')} "${name}"`);
    load();
  };

  // Spend is compared only with the limits that exist: putting an unbudgeted category's
  // spending against the sum of other categories' limits showed a full red bar beside
  // "0 over budget". Unbudgeted spending is reported on its own line instead.
  const isBudgeted = (b) => !b.no_budget && b.effective_limit != null && b.effective_limit > 0;
  const budgeted = budgets.filter(isBudgeted);
  const totalBudget = budgeted.reduce((s, b) => s + b.effective_limit, 0);
  const budgetedSpent = budgeted.reduce((s, b) => s + b.spent, 0);
  const totalSpent = budgets.reduce((s, b) => s + b.spent, 0);
  const unbudgetedSpent = totalSpent - budgetedSpent;
  const overCount = budgeted.filter(b => b.spent > b.effective_limit).length;
  // "Close to the limit" is 80–100%: an over-budget category is counted once, as over.
  const riskCount = budgeted.filter(b => b.spent <= b.effective_limit && pct(b.spent, b.effective_limit) >= 80).length;
  // Order by what needs attention: budgeted categories by % used, then unbudgeted ones by
  // what was spent. Categories with no budget and nothing spent this cycle fold away.
  const byRisk = [...budgeted].sort((a, b) => pct(b.spent, b.effective_limit) - pct(a.spent, a.effective_limit));
  const unbudgetedActive = budgets.filter(b => !isBudgeted(b) && b.spent > 0).sort((a, b) => b.spent - a.spent);
  const idle = budgets.filter(b => !isBudgeted(b) && !(b.spent > 0))
    .sort((a, b) => (t(a.category) || a.category).localeCompare(t(b.category) || b.category, lang));
  const shown = [...byRisk, ...unbudgetedActive];
  const cycle = resolveCycle(month, settings);
  const cycleDay = dayIndexIn(cycle, new Date(), settings);
  const cycleName = new Date(`${month}-01T00:00:00`).toLocaleString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long', year: 'numeric' });
  const cycleRange = cycleRangeLabel(month, settings, lang);

  const card = (b) => (
    <CategoryCard
      key={b.budget_id ?? b.category}
      budget={b}
      color={catColor(b.category)}
      icon={catIcon(b.category)}
      cycleDay={cycleDay}
      cycleDays={cycle.days}
      onOpen={() => setOpenBudget({ budget: b, color: catColor(b.category), icon: catIcon(b.category) })}
    />
  );

  if (loading) return (
    <div className="view-enter">
      <Sk width="33%" height={28} style={{ marginBottom: 8 }} />
      <Sk width="60%" height={13} style={{ marginBottom: 24 }} />
      {/* Summary progress card */}
      <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
        <div className="between" style={{ marginBottom: 12 }}>
          <Sk width="45%" height={11} />
          <Sk width={80} height={14} />
        </div>
        <Sk height={8} radius={4} />
      </div>
      {/* Category grid */}
      <div className="grid grid-3">
        {[1,2,3,4,5,6].map(i => (
          <div key={i} className="card card-pad">
            <div className="row" style={{ gap: 10, marginBottom: 12 }}>
              <Sk width={32} height={32} radius={9} />
              <Sk width="55%" height={14} />
            </div>
            <Sk height={6} radius={3} style={{ marginBottom: 8 }} />
            <div className="between">
              <Sk width="35%" height={11} />
              <Sk width="25%" height={11} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <IntroContext value={intro}>
    <div className="view-enter">
      <PageHeader
        title={t('cat_title')}
        sub={t('cat_sub')}
        actions={
          <button className="btn primary" onClick={() => setNewCatOpen(true)}>
            <Icon name="plus" size={13} /> {t('cat_new')}
          </button>
        }
      />

      {failed.budgets && budgets.length > 0 && <LoadError stale title={t('load_err_stale')} onRetry={load} />}
      {failed.budgets && budgets.length === 0 && (
        <div className="card"><LoadError title={t('cat_err_load')} onRetry={retry} /></div>
      )}

      {totalSpent > 0 && (
        <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
          <div className="between" style={{ marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
            <span className="stack">
              <h2 className="h2">
                {totalBudget > 0 ? t('cat_budgeted_spend') : t('cat_all')} · {cycleName}
              </h2>
              {cycleRange && <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{cycleRange}</span>}
            </span>
            <span className="mono tnum" style={{ fontSize: 'var(--fs-md)' }} dir="ltr">
              <span style={{ fontWeight: 700 }}>{fmt(totalBudget > 0 ? budgetedSpent : totalSpent)}</span>
              {totalBudget > 0 && <span className="muted"> / {fmt(totalBudget)}</span>}
            </span>
          </div>
          {totalBudget > 0 && <ProgressBar value={budgetedSpent} max={totalBudget} height={8} label={t('cat_budgeted_spend')} />}
          {totalBudget > 0 && (
            <div className="row" style={{ marginTop: 12, gap: 16, flexWrap: 'wrap', fontSize: 'var(--fs-meta)' }}>
              <span className="muted">
                {t('cat_over_n').replace('{n}', overCount)} · {t('cat_risk_n').replace('{n}', riskCount)}
              </span>
              {unbudgetedSpent > 0 && (
                <span className="muted">{t('cat_unbudgeted').replace('{amount}', fmt(unbudgetedSpent))}</span>
              )}
            </div>
          )}
        </div>
      )}

      <h2 className="sr-only">{t('cat_all')}</h2>
      {!(failed.budgets && budgets.length === 0) && <div className="grid grid-3">
          {shown.map(card)}
          <button type="button" className="card card-pad cat-new-card" onClick={() => setNewCatOpen(true)}>
            <Icon name="plus" size={22} color="var(--text-2)" />
            <span>{t('cat_new')}</span>
          </button>
        </div>}
      {idle.length > 0 && (
        <button type="button" className="btn ghost cat-idle-toggle" aria-expanded={showIdle} onClick={() => setShowIdle(v => !v)}>
          <Icon name={showIdle ? 'chevron-up' : 'chevron-down'} size={14} />
          {t(showIdle ? 'cat_idle_hide' : 'cat_idle_show').replace('{n}', idle.length)}
        </button>
      )}
      {/* Below the button that opens them, so the button stays under the pointer. */}
      <Collapse open={showIdle && idle.length > 0} className="cat-idle">
        <div className="grid grid-3">{idle.map(card)}</div>
      </Collapse>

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

      <NewCategoryModal
        open={newCatOpen}
        onClose={() => setNewCatOpen(false)}
        onSave={handleNewCategory}
      />

      <Toast msg={toast} onDone={() => setToast('')} />
    </div>
    </IntroContext>
  );
}
