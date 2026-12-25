import { useEffect, useState, useCallback } from 'react';
import { useI18n } from '../context/I18nContext';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import Ring from '../components/ui/Ring';
import GoalRing from '../components/ui/GoalRing';
import Collapse from '../components/ui/Collapse';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import LoadError from '../components/ui/LoadError';
import { ContributeModal, GoalModal } from '../components/GoalDialogs';
import Toast from '../components/ui/Toast';
import { pct } from '../components/ui/ProgressBar';
import Sk from '../components/ui/Skeleton';
import { money as fmt } from '../lib/money';
import { reachesTarget, goalColor } from '../lib/goals';
import { IntroContext, useIntro } from '../lib/intro';
import { barFill } from '../lib/motion';
import FillIn from '../components/ui/FillIn';
import * as m from 'motion/react-m';
import { useConfirm } from '../context/ConfirmContext';
import { errorToast } from '../components/ui/toastTone';


// One line per goal: how much goes in each month and when that reaches the target.
function goalPace(g, t, lang) {
  const due = calcDue(g, t, lang);
  if (due === t('sav_complete')) return due;
  if (!due) return t('sav_no_pace');
  return t('sav_pace').replace('{amount}', fmt(g.monthly_allocation)).replace('{date}', due);
}

function calcDue(g, t, lang) {
  const remaining = (g.target_amount || 0) - g.saved_amount;
  if (remaining <= 0) return t('sav_complete');
  if (!g.monthly_allocation || g.monthly_allocation <= 0) return null;
  const months = Math.ceil(remaining / g.monthly_allocation);
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toLocaleString(lang === 'he' ? 'he-IL' : 'en-US', { month: 'short', year: 'numeric' });
}


/* -------- Transfers into one goal -------- */
/** Two boxes, so the placeholder folds away while the result unfolds: one swap in a single box
 *  made the card jump twice. */
function GoalHistory({ open, g, t, lang, history, onRetry }) {
  const box = { marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' };
  return (
    <>
      <Collapse open={open && !history}>
        <div style={box}>
          <div className="stack" style={{ gap: 6 }}><Sk height={14} /><Sk height={14} width="80%" /></div>
        </div>
      </Collapse>
      <Collapse open={open && !!history}>
        <div style={box}>
          {history === 'failed' ? (
            <LoadError compact title={t('sav_err_history')} onRetry={() => onRetry(g.goal_id)} />
          ) : history?.length ? (
            <div className="stack" style={{ gap: 6 }}>
              {history.map(h => (
                <div key={h.expense_id} className="between" style={{ fontSize: 'var(--fs-meta)' }}>
                  <span className="muted">
                    {new Date(h.created_at).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </span>
                  <span className="mono tnum" style={{ fontWeight: 600 }} dir="ltr">+{fmt(h.amount)}</span>
                </div>
              ))}
            </div>
          ) : (
            <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>{t('sav_no_history')}</span>
          )}
        </div>
      </Collapse>
    </>
  );
}

/* -------- Investment card -------- */
function InvestmentCard({ g, t, lang, onContribute, onEdit, onDelete, historyOpen, history, onToggleHistory, onLoadHistory }) {
  return (
    <div className="card card-pad-lg">
      <div style={{ display: 'flex' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="between" style={{ marginBottom: 8 }}>
            <div className="row" style={{ gap: 7, minWidth: 0 }}>
              <span style={{ fontWeight: 700, fontSize: 'var(--fs-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {g.name}
              </span>
            </div>
            <button type="button" className="btn sav-add-money" onClick={() => onContribute(g)}
                    aria-label={`${t('sav_deposit')}: ${g.name}`}>
              <Icon name="plus" size={14} /> {t('sav_deposit')}
            </button>
          </div>

          {/* Accumulated amount */}
          <div style={{ marginBottom: 6 }}>
            <span className="meta-label" style={{ display: 'block', marginBottom: 3 }}>{t('sav_accumulated')}</span>
            <div className="mono tnum" style={{ fontWeight: 700, fontSize: 'var(--fs-lg)', letterSpacing: '-0.02em' }}>
              {fmt(g.saved_amount)}
            </div>
          </div>

          {/* Stats row */}
          <div className="between">
            <div className="row" style={{ gap: 10 }}>
              {g.monthly_allocation > 0 && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--fs-xs)', color: 'var(--text-2)' }}>
                  <Icon name="repeat" size={12} color="var(--text-3)" />
                  {t('sav_amount_month').replace('{amount}', fmt(g.monthly_allocation))}
                </span>
              )}
            </div>
            <div className="row" style={{ gap: 2 }}>
              <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--text-2)' }}
                      title={historyOpen ? t('sav_hide_history') : t('sav_history')}
                      aria-label={`${historyOpen ? t('sav_hide_history') : t('sav_history')}: ${g.name}`} aria-expanded={!!historyOpen}
                      onClick={() => onToggleHistory(g.goal_id)}>
                <Icon name={historyOpen ? 'chevron-up' : 'history'} size={15} />
              </button>
              <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--text-2)' }}
                      title={t('common_edit')} aria-label={`${t('common_edit')}: ${g.name}`}
                      onClick={() => onEdit(g)}>
                <Icon name="edit-2" size={15} />
              </button>
              <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--rose)' }}
                      title={t('common_delete')} aria-label={`${t('common_delete')}: ${g.name}`}
                      onClick={() => onDelete(g.goal_id, g.name)}>
                <Icon name="trash-2" size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <GoalHistory open={!!historyOpen} g={g} t={t} lang={lang} history={history} onRetry={onLoadHistory} />
    </div>
  );
}

/* -------- Target goal card -------- */
function GoalCard({ g, celebrate, onCelebrated, t, lang, onContribute, onEdit, onDelete, historyOpen, history, onToggleHistory, onLoadHistory }) {
  const color = goalColor(g.goal_id);
  const p     = pct(g.saved_amount, g.target_amount || 1);
  return (
    <div className="card card-pad-lg">
      <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
        <GoalRing celebrate={celebrate} onCelebrated={onCelebrated} value={g.saved_amount} max={g.target_amount || 1} color={color} size={76} stroke={7}
              label={`${Math.round(p)}%`} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="between" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
            <div className="row" style={{ gap: 7, minWidth: 0, flex: '1 1 140px' }}>
              <span style={{ fontWeight: 700, fontSize: 'var(--fs-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {g.name}
              </span>
            </div>
            <button type="button" className="btn sav-add-money" onClick={() => onContribute(g)}
                    aria-label={`${t('dash_add_money')}: ${g.name}`}>
              <Icon name="plus" size={14} /> {t('dash_add_money')}
            </button>
          </div>
          <div className="row" style={{ gap: 4, marginBottom: 6 }}>
            <span className="mono tnum" style={{ fontWeight: 600, fontSize: 'var(--fs-sm)' }}>{fmt(g.saved_amount)}</span>
            <span className="muted mono tnum" style={{ fontSize: 'var(--fs-meta)' }}>/ {fmt(g.target_amount)}</span>
          </div>
          <FillIn className="pb-track" style={{ height: 4, marginBottom: 5 }}>
            <m.div className="pb-fill" variants={barFill} style={{ width: Math.min(100, p) + '%', background: color }} />
          </FillIn>
          <div className="between" style={{ flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: 'var(--fs-xs)', flex: '1 1 150px' }}>{goalPace(g, t, lang)}</span>
            <div className="row" style={{ gap: 2 }}>
              <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--text-2)' }}
                      title={historyOpen ? t('sav_hide_history') : t('sav_history')}
                      aria-label={`${historyOpen ? t('sav_hide_history') : t('sav_history')}: ${g.name}`} aria-expanded={!!historyOpen}
                      onClick={() => onToggleHistory(g.goal_id)}>
                <Icon name={historyOpen ? 'chevron-up' : 'history'} size={15} />
              </button>
              <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--text-2)' }}
                      title={t('common_edit')} aria-label={`${t('common_edit')}: ${g.name}`}
                      onClick={() => onEdit(g)}>
                <Icon name="edit-2" size={15} />
              </button>
              <button className="btn ghost icon row-icon-btn" style={{ color: 'var(--rose)' }}
                      title={t('common_delete')} aria-label={`${t('common_delete')}: ${g.name}`}
                      onClick={() => onDelete(g.goal_id, g.name)}>
                <Icon name="trash-2" size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <GoalHistory open={!!historyOpen} g={g} t={t} lang={lang} history={history} onRetry={onLoadHistory} />
    </div>
  );
}

/* -------- Main page -------- */
export default function Savings() {
  const { lang, t } = useI18n();
  const confirm = useConfirm();
  const [goals, setGoals]               = useState([]);
  const [loading, setLoading]           = useState(true);
  const [contributeGoal, setContributeGoal] = useState(null);
  const [contributeOpen, setContributeOpen] = useState(false);
  const [editGoal, setEditGoal]         = useState(null);
  const [newOpen, setNewOpen]           = useState(false);
  const [toast, setToast]               = useState('');
  const [reachedId, setReachedId]       = useState(null); // goal this visit's deposit completed
  const [historyOpen, setHistoryOpen]   = useState({});
  const [history, setHistory]           = useState({});
  const [loadFailed, setLoadFailed]     = useState(false);
  const intro = useIntro('savings', !loading);

  // undefined while loading, 'failed' when the request did, otherwise the list. A failure must
  // not turn into an empty list: "No transfers yet" is a claim about the money.
  const loadHistory = (goalId) => {
    // Rows already on screen stay until the new ones arrive, so the card does not fold and unfold.
    setHistory(h => (Array.isArray(h[goalId]) ? h : { ...h, [goalId]: undefined }));
    api.get(`/savings/${goalId}/history`)
      .then(r => setHistory(h => ({ ...h, [goalId]: r.data })))
      .catch(() => setHistory(h => ({ ...h, [goalId]: 'failed' })));
  };

  const toggleHistory = (goalId) => {
    const opening = !historyOpen[goalId];
    setHistoryOpen(prev => ({ ...prev, [goalId]: opening }));
    if (opening && !Array.isArray(history[goalId])) loadHistory(goalId);
  };

  const load = useCallback(() => {
    api.get('/savings')
      .then(r => { setGoals(r.data); setLoadFailed(false); })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }, []);

  const retry = () => { if (!goals.length) setLoading(true); load(); };

  useEffect(() => { load(); }, [load]);

  const targetGoals = goals.filter(g => !g.is_ongoing);
  const ongoingInvs = goals.filter(g =>  g.is_ongoing);

  const totalSaved   = targetGoals.reduce((s, g) => s + g.saved_amount, 0);
  const totalTarget  = targetGoals.reduce((s, g) => s + (g.target_amount || 0), 0);
  const totalInvested = ongoingInvs.reduce((s, g) => s + g.saved_amount, 0);
  const monthlyInv    = ongoingInvs.reduce((s, g) => s + g.monthly_allocation, 0);

  // Both reject on failure; the dialogs stay open and report it (see GoalDialogs).
  const handleContribute = async (goalId, amount) => {
    await api.post(`/savings/${goalId}/deposit`, { amount });
    const g = goals.find(x => x.goal_id === goalId);
    const reached = reachesTarget(g, amount);
    setReachedId(reached ? goalId : null);
    setToast(t(reached ? 'sav_toast_reached' : 'dash_toast_contributed').replace('{amount}', () => fmt(amount)).replace('{name}', () => g?.name || ''));
    if (historyOpen[goalId]) loadHistory(goalId);
    else setHistory(h => ({ ...h, [goalId]: undefined }));
    load();
  };

  const handleSaveGoal = async (data) => {
    if (data.goal_id) {
      await api.put(`/savings/${data.goal_id}`, data);
      setToast(`${t('sav_toast_upd')} "${data.name}"`);
    } else {
      await api.post('/savings', data);
      setToast(`${t('sav_toast_cre')} "${data.name}"`);
    }
    load();
  };

  const handleDelete = async (goalId, name) => {
    const ok = await confirm({
      title: t('confirm_goal_title').replace('{name}', name),
      body: t('confirm_goal_body'),
      confirmLabel: t('confirm_goal_btn'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/savings/${goalId}`);
      setToast(`${t('sav_toast_del')} "${name}"`);
      load();
    } catch {
      setToast(errorToast(t('sav_err_del')));
    }
  };

  const openContribute = (g) => { setContributeGoal(g); setContributeOpen(true); };
  const openEdit = (g) => { setEditGoal(g); setNewOpen(true); };

  if (loading) return (
    <div className="view-enter">
      <Sk width="40%" height={28} style={{ marginBottom: 8 }} />
      <Sk width="55%" height={13} style={{ marginBottom: 24 }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, marginBottom: 16 }}>
        <div className="card card-pad-lg" style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <Sk width={100} height={100} radius={50} />
          <div className="stack" style={{ gap: 8, flex: 1 }}>
            <Sk width="40%" height={11} />
            <Sk width="60%" height={32} />
            <Sk width="35%" height={12} />
          </div>
        </div>
      </div>
      <div className="stack" style={{ gap: 10 }}>
        {[1,2,3].map(i => (
          <div key={i} className="card card-pad-lg" style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <Sk width={76} height={76} radius={38} />
            <div style={{ flex: 1 }}>
              <Sk width="50%" height={15} style={{ marginBottom: 10 }} />
              <Sk height={6} radius={3} style={{ marginBottom: 8 }} />
              <Sk width="40%" height={12} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const bothTypes = targetGoals.length > 0 && ongoingInvs.length > 0;

  return (
    <IntroContext value={intro}>
    <div className="view-enter">
      <PageHeader
        title={t('sav_title')}
        sub={t('sav_sub')}
        actions={
          <button className="btn primary" onClick={() => { setEditGoal(null); setNewOpen(true); }}>
            <Icon name="plus" size={13} /> {t('sav_new')}
          </button>
        }
      />

      {loadFailed && goals.length > 0 && <LoadError stale title={t('load_err_stale')} onRetry={retry} />}

      {/* Hero cards */}
      {goals.length > 0 && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: bothTypes ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)',
          gap: 12,
          marginBottom: 16,
        }}
        className="sav-hero-grid"
        >
          {/* Target goals hero */}
          {targetGoals.length > 0 && (
            <div className="card card-pad-lg" style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
              <Ring
                value={totalSaved} max={totalTarget || 1}
                color="var(--emerald)" size={bothTypes ? 84 : 120} stroke={bothTypes ? 8 : 11}
                label={`${Math.round(pct(totalSaved, totalTarget || 1))}%`}
              />
              <div className="stack" style={{ gap: 6 }}>
                <span className="meta-label">{t('sav_goals_hero_sub')}</span>
                <div className="big-num" style={{ fontSize: bothTypes ? 'var(--fs-xl)' : 'var(--fs-2xl)', lineHeight: 1 }}>
                  <bdi dir="ltr">
                    <span className="ccy" style={{ fontSize: 'var(--fs-md)' }}>₪</span>
                    {Math.round(totalSaved).toLocaleString('en-US')}
                  </bdi>
                </div>
                <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('sav_of')} {fmt(totalTarget)}</span>
                {(() => {
                  const totalAlloc = targetGoals.reduce((s, g) => s + (g.monthly_allocation || 0), 0);
                  if (totalAlloc <= 0) return null;
                  return (
                    <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>
                      {t('sav_amount_month').replace('{amount}', fmt(totalAlloc))}
                    </span>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Ongoing investments hero */}
          {ongoingInvs.length > 0 && (
            <div className="card card-pad-lg">
              <span className="meta-label" style={{ display: 'block', marginBottom: 12 }}>{t('sav_inv_hero_sub')}</span>
              <div className="big-num" style={{ fontSize: 'var(--fs-xl)', lineHeight: 1 }}>
                <bdi dir="ltr">
                  <span className="ccy" style={{ fontSize: 'var(--fs-lg)' }}>₪</span>
                  {Math.round(totalInvested).toLocaleString('en-US')}
                </bdi>
              </div>
              <div className="stack" style={{ gap: 6, marginTop: 10 }}>
                {monthlyInv > 0 && (
                  <span className="muted" style={{ fontSize: 'var(--fs-meta)' }}>
                    {t('sav_amount_month').replace('{amount}', fmt(monthlyInv))}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {goals.length === 0 && loadFailed ? (
        <div className="card"><LoadError title={t('sav_err_load')} onRetry={retry} /></div>
      ) : goals.length === 0 ? (
        <EmptyState icon="piggy-bank" title={t('sav_none_title')} body={t('sav_no_goals')}
          action={<button className="btn primary" onClick={() => { setEditGoal(null); setNewOpen(true); }}>
            <Icon name="plus" size={13} /> {t('sav_new')}
          </button>} />
      ) : (
        <div className="stack" style={{ gap: 10 }}>

          {/* Target goals section */}
          {targetGoals.length > 0 && (
            <>
              {/* With no investments beside them the goals need no visible title. */}
              <h2 className={bothTypes ? 'meta-label' : 'sr-only'} style={bothTypes ? { margin: '4px 0 2px' } : undefined}>
                <Icon name="target" size={11} /> {t('sav_section_goals')}
              </h2>
              {targetGoals.map((g) => (
                <GoalCard
                  key={g.goal_id}
                  celebrate={reachedId === g.goal_id && g.saved_amount >= g.target_amount}
                  onCelebrated={() => setReachedId(null)}
                  g={g} t={t} lang={lang}
                  onContribute={openContribute}
                  onEdit={openEdit}
                  onDelete={handleDelete}
                  historyOpen={historyOpen[g.goal_id]}
                  history={history[g.goal_id]}
                  onToggleHistory={toggleHistory}
                  onLoadHistory={loadHistory}
                />
              ))}
            </>
          )}

          {/* Ongoing investments section */}
          {ongoingInvs.length > 0 && (
            <>
              <h2 className="meta-label" style={{ margin: `${bothTypes ? 10 : 4}px 0 2px` }}>
                <Icon name="line-chart" size={11} /> {t('sav_section_inv')}
              </h2>
              {ongoingInvs.map((g) => (
                <InvestmentCard
                  key={g.goal_id}
                  g={g} t={t} lang={lang}
                  onContribute={openContribute}
                  onEdit={openEdit}
                  onDelete={handleDelete}
                  historyOpen={historyOpen[g.goal_id]}
                  history={history[g.goal_id]}
                  onToggleHistory={toggleHistory}
                  onLoadHistory={loadHistory}
                />
              ))}
            </>
          )}

        </div>
      )}

      <ContributeModal
        open={contributeOpen}
        goal={contributeGoal}
        onClose={() => setContributeOpen(false)}
        onSubmit={handleContribute}
      />
      <GoalModal
        open={newOpen}
        goal={editGoal}
        onClose={() => setNewOpen(false)}
        onSave={handleSaveGoal}
      />
      <Toast msg={toast} onDone={() => setToast('')} />
    </div>
    </IntroContext>
  );
}
