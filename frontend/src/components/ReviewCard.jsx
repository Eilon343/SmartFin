import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import api from '../api/client';
import Icon from './ui/Icon';
import NotIncomeDialog from './NotIncomeDialog';
import { money } from '../lib/money';

const SHOWN = 3;
const keyOf = (q) => (q.kind === 'repayment' ? `${q.id}|${q.match_key}` : `${q.kind}|${q.id}`);
// "Not a repayment" has no row of its own to be stored on, so this device remembers it.
const DECLINED = 'smartfin_not_repayments';
const declined = () => { try { return JSON.parse(localStorage.getItem(DECLINED)) || []; } catch { return []; } };

/** Unusual amounts the app cannot classify on its own. Nothing is shown when there are none. */
export default function ReviewCard({ onChange }) {
  const { lang, t } = useI18n();
  const [questions, setQuestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(null); // { row, kind }

  const load = useCallback(() => {
    api.get('/review')
      .then(r => { const no = declined(); setQuestions((r.data.questions || []).filter(q => q.kind !== 'repayment' || !no.includes(keyOf(q)))); })
      .catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  if (questions.length === 0) return null;
  const day = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'long' });

  const answered = (q) => { setQuestions(list => list.filter(x => keyOf(x) !== keyOf(q))); onChange(); };
  async function answer(q, request) {
    setBusy(true);
    setFailed(false);
    try { await request(); answered(q); } catch { setFailed(true); } finally { setBusy(false); }
  }
  const decline = (q) => {
    try { localStorage.setItem(DECLINED, JSON.stringify([...declined(), keyOf(q)])); } catch { /* asked again next time */ }
    setQuestions(list => list.filter(x => x !== q));
  };

  const answers = {
    income: (q) => [
      ['rev_income', () => answer(q, () => api.post(`/income/${q.id}/confirm`))],
      ['rev_loan', () => setAsking({ q, kind: 'loan' })],
      ['rev_savings', () => setAsking({ q, kind: 'savings' })],
    ],
    expense: (q) => [
      ['rev_once', () => answer(q, () => api.put(`/expenses/${q.id}/one-off`, { one_off: true }))],
      ['rev_usual', () => answer(q, () => api.put(`/expenses/${q.id}/one-off`, { one_off: false }))],
    ],
    repayment: (q) => [
      ['rev_link', () => answer(q, () => api.put(`/loans/${q.id}`, { match_key: q.match_key }))],
      ['rev_not_link', () => decline(q)],
    ],
  };

  return (
    <section className="card card-pad" style={{ marginBottom: 22, borderInlineStart: '3px solid var(--indigo)' }}>
      <h2 className="meta-label row" style={{ gap: 6 }}><Icon name="info" size={14} color="var(--indigo)" /> {t('rev_title')}</h2>
      <ul className="rev-list">
        {questions.slice(0, SHOWN).map(q => (
          <li key={keyOf(q)}>
            <div className="between" style={{ gap: 12, alignItems: 'baseline' }}>
              <span style={{ fontWeight: 500, minWidth: 0, overflowWrap: 'anywhere' }}>{q.description || t('exp_uncat')}</span>
              <span className="mono tnum" dir="ltr">{money(q.amount)}</span>
            </div>
            <p className="muted" style={{ fontSize: 'var(--fs-meta)', margin: '2px 0 8px' }}>
              {day(q.date)} · {t(`rev_ask_${q.kind}`).replace('{lender}', () => q.lender || '')}
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {answers[q.kind](q).map(([label, act]) => (
                <button key={label} type="button" className="btn" disabled={busy} onClick={act}
                  aria-label={`${t(label)}: ${q.description || ''}`}>{t(label)}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {questions.length > SHOWN && <p className="muted-2" style={{ fontSize: 'var(--fs-xs)', margin: '10px 0 0' }}>{t('rev_more').replace('{n}', questions.length - SHOWN)}</p>}
      {failed && <div className="form-error" role="alert" style={{ marginTop: 10 }}>{t('ni_err')}</div>}
      <NotIncomeDialog row={asking?.q || null} kind={asking?.kind} onClose={() => setAsking(null)}
        onDone={() => { const { q } = asking; setAsking(null); answered(q); }} />
      <style>{`
        .rev-list { list-style: none; margin: 8px 0 0; padding: 0; }
        .rev-list li { padding: 12px 0; border-top: 1px solid var(--line); }
        .rev-list li:first-child { border-top: 0; padding-top: 4px; }
        .rev-list li:last-child { padding-bottom: 0; }
      `}</style>
    </section>
  );
}
