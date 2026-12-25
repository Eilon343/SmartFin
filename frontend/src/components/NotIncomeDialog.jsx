import { useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import api from '../api/client';
import Modal from './ui/Modal';
import { money } from '../lib/money';

const num = (v) => {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/**
 * What a payment was, when it was not income: a loan, which is owed back, or the person's own
 * savings. A loan opens with only its amount known; the rest can be filled in on the Loans page.
 *
 * @param row   {id, description, amount} the income row; null = closed
 * @param kind  'loan' | 'savings', the choice it opens with
 */
export default function NotIncomeDialog({ row, kind = 'loan', onClose, onDone }) {
  return (
    <Modal open={!!row} onClose={onClose} label={row ? row.description : ''}>
      {row && <Form key={row.id} row={row} startWith={kind} onClose={onClose} onDone={onDone} />}
    </Modal>
  );
}

function Form({ row, startWith, onClose, onDone }) {
  const { t } = useI18n();
  const [kind, setKind] = useState(startWith);
  const [loans, setLoans] = useState([]);
  const [loanId, setLoanId] = useState('');
  const [f, setF] = useState({ monthly: '', first: '', payments: '', rate: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/loans').then(r => setLoans(r.data.loans || [])).catch(() => {}); }, []);

  const monthly = num(f.monthly);
  const estimate = monthly > 0 && !f.payments && !num(f.rate) ? Math.ceil(row.amount / monthly - 1e-6) : null;
  const field = (key, label, props) => (
    <div className="field">
      <label htmlFor={`ni-${key}`}>{label}</label>
      <input id={`ni-${key}`} className="input" value={f[key]} onChange={e => setF(v => ({ ...v, [key]: e.target.value }))} {...props} />
    </div>
  );
  const decimal = { type: 'text', inputMode: 'decimal', dir: 'ltr' };

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (kind === 'savings') await api.post(`/income/${row.id}/withdrawal`);
      else if (loanId) await api.post(`/income/${row.id}/loan`, { loan_id: Number(loanId) });
      else await api.post(`/income/${row.id}/loan`, {
        ...(monthly != null && { monthly_payment: monthly }),
        ...(f.first && { next_payment_date: f.first }),
        ...(num(f.payments) != null && { remaining_payments: num(f.payments) }),
        ...(num(f.rate) != null && { interest_rate: num(f.rate) }),
      });
      onDone(kind);
    } catch (err) {
      setError(err.response?.data?.error || t('ni_err'));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="stack" style={{ gap: 14 }}>
      <div>
        <h2 className="h2" style={{ marginBottom: 4 }}>{t('ni_title')}</h2>
        <p className="muted" style={{ fontSize: 'var(--fs-meta)', margin: 0 }}>
          {row.description} · <bdi dir="ltr" className="mono tnum">{money(row.amount)}</bdi>
        </p>
      </div>
      <fieldset className="ni-kinds">
        <legend className="sr-only">{t('ni_title')}</legend>
        {['loan', 'savings'].map(k => (
          <label key={k} className="ni-kind">
            <input type="radio" name="ni-kind" checked={kind === k} onChange={() => setKind(k)} />
            <span className="stack">
              <span style={{ fontWeight: 500 }}>{t(`ni_${k}`)}</span>
              <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t(`ni_${k}_sub`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {kind === 'loan' && loans.length > 0 && (
        <div className="field">
          <label htmlFor="ni-which">{t('ni_which')}</label>
          <select id="ni-which" className="select" value={loanId} onChange={e => setLoanId(e.target.value)}>
            <option value="">{t('loan_new')}</option>
            {loans.map(l => <option key={l.loan_id} value={l.loan_id}>{l.lender}</option>)}
          </select>
        </div>
      )}
      {kind === 'loan' && !loanId && (
        <>
          <p className="muted" style={{ fontSize: 'var(--fs-meta)', margin: 0 }}>{t('ni_optional')}</p>
          <div className="ni-grid">
            {field('monthly', t('loan_monthly'), decimal)}
            {field('first', t('loan_first'), { type: 'date' })}
            {field('payments', t('loan_remaining'), { ...decimal, inputMode: 'numeric', placeholder: estimate ? t('loan_about').replace('{n}', estimate) : '' })}
            {field('rate', t('loan_rate'), decimal)}
          </div>
        </>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="row" style={{ gap: 10, justifyContent: 'flex-end' }}>
        <button type="button" className="btn" onClick={onClose}>{t('common_cancel')}</button>
        <button type="submit" className="btn primary" disabled={saving}>{saving ? t('common_saving') : t('common_save')}</button>
      </div>
      <style>{`
        .ni-kinds { border: 0; margin: 0; padding: 0; display: grid; gap: 8px; }
        .ni-kind { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid var(--line-2); border-radius: 10px; cursor: pointer; }
        .ni-kind:has(:checked) { border-color: var(--indigo); background: var(--indigo-soft); }
        .ni-kind input { margin-top: 3px; accent-color: var(--indigo); }
        .ni-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: end; }
      `}</style>
    </form>
  );
}
