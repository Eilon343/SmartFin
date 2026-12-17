import { useEffect, useState, useCallback } from 'react';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, cycleRangeLabel, dayIndexIn, resolveCycle } from '../lib/cycle';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import ProgressBar, { pct, tone } from '../components/ui/ProgressBar';
import PageHeader from '../components/ui/PageHeader';
import Drawer from '../components/ui/Drawer';
import Modal from '../components/ui/Modal';
import Toast from '../components/ui/Toast';
import { errorToast } from '../components/ui/toastTone';
import Sk from '../components/ui/Skeleton';
import { money as fmt } from '../lib/money';
import { catIcon, catColor, TONE_COLOR } from '../lib/categories';


function formatDate(isoOrDateStr, lang) {
  const d = new Date(isoOrDateStr);
  return d.toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'short', day: '2-digit' });
}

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
            <div style={{ fontWeight: 600, fontSize: 14 }}>{t(budget.category) || budget.category}</div>
            <div className={hasLimit ? 'muted-2' : 'cat-set-budget'} style={{ fontSize: 12 }}>
              {hasLimit ? `${Math.round(p)}% ${t('dash_used')}${over ? ` · ${t('dash_over_budget')}` : ''}` : t('cat_set_budget')}
            </div>
          </div>
        </div>
        <Icon name="chevron-right" size={16} color="var(--text-3)" />
      </div>
      <div>
        <div className="between" style={{ marginBottom: 6 }}>
          <span className="mono tnum" style={{ fontSize: 14, fontWeight: 600 }} dir="ltr">{fmt(budget.spent)}</span>
          {hasLimit && <span className="mono tnum muted" style={{ fontSize: 12 }} dir="ltr">/ {fmt(budget.effective_limit)}</span>}
        </div>
        {hasLimit && <ProgressBar value={budget.spent} max={budget.effective_limit} />}
        {hasLimit && (
          <div className="between" style={{ marginTop: 8 }}>
            <span style={{ color: colorMap[toneVal], fontSize: 13, fontWeight: 600 }}>
              {over ? t('dash_over_by') + ' ' + fmt(budget.spent - budget.effective_limit) : fmt(budget.remaining) + ' ' + t('dash_left')}
            </span>
            {cycleDay > 0 && (
              <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                {t('sub_day')} {cycleDay} / {cycleDays}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CategoryDrawer({ budget, color, icon, expenses, onClose, onBudgetSaved }) {
  const { lang, t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [limitVal, setLimitVal] = useState('');
  const [carryOver, setCarryOver] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (budget) {
      setLimitVal(budget.monthly_limit != null ? String(budget.monthly_limit) : '');
      setCarryOver(!!budget.carry_over);
      setEditing(false);
    }
  }, [budget]);

  if (!budget) return null;
  const catExpenses = expenses.filter(e =>
    budget.category_id === null
      ? e.category_name == null
      : e.category_name === budget.category
  );
  const hasLimit = !budget.no_budget && budget.effective_limit != null;
  const p = hasLimit ? pct(budget.spent, budget.effective_limit) : 0;

  async function saveBudget(e) {
    e.preventDefault();
    const n = parseFloat(limitVal);
    if (!n || n <= 0) return;
    setSaving(true);
    try {
      await api.post('/budgets', { category_id: budget.category_id, monthly_limit: n, carry_over: carryOver });
      setEditing(false);
      onBudgetSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={!!budget} onClose={onClose}>
      <div className="between" style={{ padding: '18px 20px', borderBottom: '1px solid var(--line)' }}>
        <div className="row" style={{ gap: 12 }}>
          <div className="cat-icon" style={{ color }}><Icon name={icon} size={18} /></div>
          <div className="stack">
            <span style={{ fontWeight: 700, fontSize: 16 }}>{t(budget.category) || budget.category}</span>
            <span className="muted" style={{ fontSize: 12 }}>{catExpenses.length} {t('dash_tx_month')}</span>
          </div>
        </div>
        <button className="btn ghost icon" onClick={onClose}><Icon name="x" size={16} /></button>
      </div>
      <div style={{ padding: 20, overflow: 'auto', flex: 1 }}>
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          {editing ? (
            <form onSubmit={saveBudget} className="stack" style={{ gap: 12 }}>
              <div className="between">
                <span style={{ fontWeight: 600, fontSize: 14 }}>{t('dash_set_budget')}</span>
                <button type="button" className="btn ghost icon" onClick={() => setEditing(false)}><Icon name="x" size={14} /></button>
              </div>
              <div className="field">
                <label htmlFor="cat-dash-monthly-limit">{t('dash_monthly_limit')}</label>
                <input id="cat-dash-monthly-limit" className="input mono" type="number" step="1" min="1" autoFocus
                  value={limitVal} onChange={e => setLimitVal(e.target.value)} placeholder="2000" />
              </div>
              <label className="row" style={{ gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={carryOver} onChange={e => setCarryOver(e.target.checked)} />
                <span className="muted">{t('dash_roll_balance')}</span>
              </label>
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
                <span className="mono tnum" style={{ fontWeight: 700, fontSize: 22 }} dir="ltr">{fmt(budget.spent)}</span>
                <div className="row" style={{ gap: 8 }}>
                  {hasLimit && <span className="mono muted" dir="ltr">/ {fmt(budget.effective_limit)}</span>}
                  {budget.category_id !== null && (
                    <button className="btn ghost icon" style={{ width: 28, height: 28 }} onClick={() => setEditing(true)}>
                      <Icon name="pencil" size={13} color="var(--text-3)" />
                    </button>
                  )}
                </div>
              </div>
              {hasLimit && (
                <>
                  <ProgressBar value={budget.spent} max={budget.effective_limit} height={8} />
                  <div className="between" style={{ marginTop: 10 }}>
                    <span className="muted" style={{ fontSize: 12 }}>{Math.round(p)}% {t('dash_pct_used')}</span>
                    <span className="mono" style={{ fontSize: 12, color: budget.spent > budget.effective_limit ? 'var(--rose)' : 'var(--emerald)' }} dir="ltr">
                      {budget.spent > budget.effective_limit
                        ? t('dash_over_by') + ' ' + fmt(budget.spent - budget.effective_limit)
                        : fmt(budget.remaining) + ' ' + t('dash_left')}
                    </span>
                  </div>
                  {budget.carry_over && (
                    <div className="row" style={{ marginTop: 10, gap: 8 }}>
                      <span className="chip amb"><Icon name="arrow-right" size={10} /> {t('dash_carry_over')}</span>
                      {budget.carried_in > 0 && <span className="muted" style={{ fontSize: 12 }} dir="ltr">+{fmt(budget.carried_in)} {t('dash_rolled_in')}</span>}
                    </div>
                  )}
                </>
              )}
              {!hasLimit && budget.category_id !== null && (
                <button className="btn ghost" style={{ marginTop: 8, width: '100%', justifyContent: 'center', gap: 6 }}
                  onClick={() => setEditing(true)}>
                  <Icon name="plus" size={13} /> {t('dash_set_limit')}
                </button>
              )}
            </>
          )}
        </div>
        <div className="meta-label" style={{ marginBottom: 10 }}>{t('dash_transactions')}</div>
        {catExpenses.length === 0
          ? <div className="muted" style={{ fontSize: 13 }}>{t('dash_no_tx_cat')}</div>
          : catExpenses.map(e => (
              <div key={e.expense_id} className="between" style={{ padding: '12px 0', borderBottom: '1px solid var(--row-divider)' }}>
                <div className="stack">
                  <span style={{ fontSize: 13.5, fontWeight: 500 }}>{t(e.description || e.category_name) || e.description || e.category_name}</span>
                  <span className="muted-2" style={{ fontSize: 12 }}>{formatDate(e.created_at, lang)}</span>
                </div>
                <span className="mono tnum" style={{ fontWeight: 600 }} dir="ltr">−{fmt(e.amount)}</span>
              </div>
            ))
        }
      </div>
    </Drawer>
  );
}

/* -------- New category modal -------- */
function NewCategoryModal({ open, onClose, onSave }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  useEffect(() => { if (open) setName(''); }, [open]);
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave(name.trim());
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose}>
      <form onSubmit={submit} className="stack" style={{ gap: 14 }}>
        <div className="between">
          <h3 className="h2" style={{ fontSize: 17 }}>{t('cat_new')}</h3>
          <button type="button" className="btn ghost icon" onClick={onClose}><Icon name="x" size={16} /></button>
        </div>
        <div className="field">
          <label htmlFor="cat-cat-name">{t('cat_name')}</label>
          <input id="cat-cat-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('cat_eg_name')} />
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{t('common_cancel')}</button>
          <button type="submit" className="btn primary"><Icon name="check" size={13} /> {t('common_create')}</button>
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
  const [loading, setLoading] = useState(true);
  const [openBudget, setOpenBudget] = useState(null);
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [showIdle, setShowIdle] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    Promise.allSettled([
      api.get(`/budgets?month=${month}`),
      api.get(`/expenses?month=${month}`),
    ]).then(([b, e]) => {
      if (b.status === 'fulfilled') setBudgets((b.value.data.budgets || []).slice().sort((a, z) => a.category.localeCompare(z.category)));
      if (e.status === 'fulfilled') setExpenses(Array.isArray(e.value.data) ? e.value.data : []);
    }).finally(() => setLoading(false));
  }, [month]);

  useEffect(() => { load(); }, [load]);

  const handleNewCategory = async (name) => {
    try {
      await api.post('/categories', { name });
      setToast(`${t('cat_toast_cre')} "${name}"`);
      load();
    } catch (err) {
      setToast(errorToast(err.response?.data?.error || t('cat_err_cre')));
    }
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
  const shown = [...byRisk, ...unbudgetedActive, ...(showIdle ? idle : [])];
  const cycle = resolveCycle(month, settings);
  const cycleDay = dayIndexIn(cycle, new Date(), settings);
  const cycleName = new Date(`${month}-01T00:00:00`).toLocaleString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'long', year: 'numeric' });
  const cycleRange = cycleRangeLabel(month, settings, lang);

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

      {totalSpent > 0 && (
        <div className="card card-pad-lg" style={{ marginBottom: 20 }}>
          <div className="between" style={{ marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
            <span className="stack">
              <span style={{ fontWeight: 600, fontSize: 15 }}>
                {totalBudget > 0 ? t('cat_budgeted_spend') : t('cat_all')} · {cycleName}
              </span>
              {cycleRange && <span className="muted" style={{ fontSize: 13 }}>{cycleRange}</span>}
            </span>
            <span className="mono tnum" style={{ fontSize: 15 }} dir="ltr">
              <span style={{ fontWeight: 700 }}>{fmt(totalBudget > 0 ? budgetedSpent : totalSpent)}</span>
              {totalBudget > 0 && <span className="muted"> / {fmt(totalBudget)}</span>}
            </span>
          </div>
          {totalBudget > 0 && <ProgressBar value={budgetedSpent} max={totalBudget} height={8} />}
          {totalBudget > 0 && (
            <div className="row" style={{ marginTop: 12, gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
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

      <div className="grid grid-3">
          {shown.map((b) => (
            <CategoryCard
              key={b.budget_id ?? b.category}
              budget={b}
              color={catColor(b.category)}
              icon={catIcon(b.category)}
              cycleDay={cycleDay}
              cycleDays={cycle.days}
              onOpen={() => setOpenBudget({ budget: b, color: catColor(b.category), icon: catIcon(b.category), key: b.budget_id ?? b.category })}
            />
          ))}
          <button type="button" className="card card-pad cat-new-card" onClick={() => setNewCatOpen(true)}>
            <Icon name="plus" size={22} color="var(--text-2)" />
            <span>{t('cat_new')}</span>
          </button>
        </div>
      {idle.length > 0 && (
        <button type="button" className="btn ghost cat-idle-toggle" aria-expanded={showIdle} onClick={() => setShowIdle(v => !v)}>
          <Icon name={showIdle ? 'chevron-up' : 'chevron-down'} size={14} />
          {t(showIdle ? 'cat_idle_hide' : 'cat_idle_show').replace('{n}', idle.length)}
        </button>
      )}

      {openBudget && (
        <CategoryDrawer
          budget={openBudget.budget}
          color={openBudget.color}
          icon={openBudget.icon}
          expenses={expenses}
          onClose={() => setOpenBudget(null)}
          onBudgetSaved={() => { setToast(t('cat_toast_save')); load(); setOpenBudget(null); }}
        />
      )}

      <NewCategoryModal
        open={newCatOpen}
        onClose={() => setNewCatOpen(false)}
        onSave={handleNewCategory}
      />

      <Toast msg={toast} onDone={() => setToast('')} />
    </div>
  );
}
