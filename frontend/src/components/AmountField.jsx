import { useI18n } from '../context/I18nContext';

const CHOICES = ['ILS', 'USD', 'EUR', 'GBP'];

/** What was typed: the server stores shekels and keeps a foreign charge's own amount beside them. */
export function enteredAmount(row) {
  return row.original_currency
    ? { amount: String(Number(row.original_amount)), currency: row.original_currency }
    : { amount: String(row.amount), currency: row.currency || 'ILS' };
}

/** "USD 100.00", for a row that was paid in another currency. */
export function OriginalAmount({ row, before = '' }) {
  if (!row.original_currency) return null;
  return <>{before}<bdi dir="ltr" className="mono tnum">{row.original_currency} {Number(row.original_amount).toFixed(2)}</bdi></>;
}

/** An amount and its currency. The currency is a real choice because the server converts it. */
export default function AmountField({ id, amount, currency, onAmount, onCurrency, invalid }) {
  const { t } = useI18n();
  const choices = CHOICES.includes(currency) ? CHOICES : [...CHOICES, currency];
  const foreign = currency !== 'ILS';
  return (
    <div className="field">
      <label htmlFor={id}>{t('dash_amt')}</label>
      <div className="amt-field">
        <input id={id} className="input mono" type="text" inputMode="decimal" dir="ltr" placeholder="0.00"
          value={amount} onChange={e => onAmount(e.target.value)}
          aria-invalid={invalid || undefined} aria-describedby={foreign ? `${id}-fx` : undefined} />
        <select className="select" aria-label={t('inc_currency')} value={currency} onChange={e => onCurrency(e.target.value)}>
          {choices.map(c => <option key={c} value={c}>{c === 'ILS' ? '₪ ILS' : c}</option>)}
        </select>
      </div>
      {foreign && <p id={`${id}-fx`} className="muted amt-field-note">{t('fx_note')}</p>}
    </div>
  );
}
