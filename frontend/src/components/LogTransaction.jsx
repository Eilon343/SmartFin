import { useState, useEffect, useCallback } from 'react';
import api from '../api/client';
import Icon from './ui/Icon';
import BottomSheet from './ui/BottomSheet';
import Collapse from './ui/Collapse';
import { useI18n } from '../context/I18nContext';
import { catIcon } from '../lib/categories';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, addMonths } from '../lib/cycle';

const TOP_CATS = 6;

// Local calendar day as YYYY-MM-DD (toISOString would give the UTC day, a day early in Israel
// before 03:00).
function isoDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function daysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); }

// Digits and one decimal separator; a comma is accepted and read as a point, since Hebrew
// and many European keyboards offer only the comma on the decimal pad.
function cleanAmount(raw) {
  const s = raw.replace(',', '.').replace(/[^\d.]/g, '');
  const [whole, ...rest] = s.split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
}

export default function LogTransaction({ open, onClose, onSaved }) {
  const { t, lang } = useI18n();
  const { settings } = useSettings();
  const [tab, setTab] = useState('expense');
  const [day, setDay] = useState(daysAgo(0));
  const [usage, setUsage] = useState({});
  const [showAllCats, setShowAllCats] = useState(false);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState([]);
  const [catsFailed, setCatsFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [triedSave, setTriedSave] = useState(false);

  const loadCategories = useCallback(() => {
    setCatsFailed(false);
    api.get('/categories')
      .then(r => setCategories(r.data))
      .catch(() => setCatsFailed(true));
  }, []);

  // Rank categories by how often they were used this cycle and last, so the six chips on
  // show are the ones this person actually picks. Best effort: without it the order is
  // alphabetical and "More" still reaches everything.
  useEffect(() => {
    if (!open) return;
    const cur = currentCycle(settings);
    Promise.all([cur, addMonths(cur, -1)].map(m => api.get(`/expenses?month=${m}`).then(r => r.data).catch(() => [])))
      .then(lists => {
        const n = {};
        for (const e of lists.flat()) if (e.category_id) n[e.category_id] = (n[e.category_id] || 0) + 1;
        setUsage(n);
      });
  }, [open, settings]);

  useEffect(() => {
    if (open) {
      setDay(daysAgo(0));
      setShowAllCats(false);
      setAmount('');
      setDescription('');
      setCategoryId('');
      setError('');
      setTriedSave(false);
      loadCategories();
    }
    // Reset on the way out, not in: changed while the sheet opens, the categories would fold
    // open as it slides up. The closing sheet keeps showing what it showed.
    else setTab('expense');
  }, [open, loadCategories]);

  const ranked = [...categories].sort((a, b) =>
    (usage[b.category_id] || 0) - (usage[a.category_id] || 0)
    || (t(a.name) || a.name).localeCompare(t(b.name) || b.name, lang));
  // The picked category always stays visible, even when it is not in the top six.
  const visibleCats = showAllCats ? ranked : ranked.filter((c, i) => i < TOP_CATS || String(c.category_id) === categoryId);
  const hiddenCount = ranked.length - visibleCats.length;

  const amt = parseFloat(amount);
  const valid = amt > 0;

  async function handleSave(e) {
    e.preventDefault();
    setTriedSave(true);
    if (!valid) return;
    setSaving(true);
    setError('');
    try {
      let id;
      if (tab === 'expense') {
        ({ data: { expense_id: id } } = await api.post('/expenses', {
          amount: amt,
          currency: 'ILS',
          description: description.trim() || undefined,
          category_id: categoryId || undefined,
          source: 'web',
          date: day,
        }));
      } else {
        // income.month records which month's income this is; the backend maps it onto the
        // financial cycle through salary_day (see incomeMonthOf), so the literal month is right.
        ({ data: { income_id: id } } = await api.post('/income', {
          amount: amt,
          currency: 'ILS',
          source: description.trim() || t('log_income'),
          type: 'variable',
          month: day.slice(0, 7),
        }));
      }
      // Layout confirms the save with an Undo, so a mistyped amount is one tap from gone.
      onSaved?.({ kind: tab, id, amount: amt });
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || t('log_err_save'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} label={t('log_title')}>
      <form onSubmit={handleSave} noValidate>
        <div className="log-head">
          <div className="between">
            <h2 className="log-title">{t('log_title')}</h2>
            <button type="button" className="btn ghost icon" onClick={onClose} aria-label={t('common_close')}>
              <Icon name="x" size={18} />
            </button>
          </div>
          <div className="seg log-seg" role="radiogroup" aria-label={t('log_title')}>
            {['expense', 'income'].map(k => (
              <button key={k} type="button" role="radio" aria-checked={tab === k}
                className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {t(k === 'expense' ? 'log_expense' : 'log_income')}
              </button>
            ))}
          </div>
        </div>

        <div className="log-body">
          <label className="log-amount" htmlFor="log-amount">
            <span className="sr-only">{t('log_amount')}</span>
            <span className="log-amount-ccy" aria-hidden="true">{tab === 'expense' ? '−' : '+'}₪</span>
            <input
              id="log-amount"
              data-autofocus
              className="log-amount-input mono"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              dir="ltr"
              value={amount}
              aria-invalid={triedSave && !valid ? 'true' : undefined}
              aria-describedby={triedSave && !valid ? 'log-amount-hint' : undefined}
              onChange={e => setAmount(cleanAmount(e.target.value))}
            />
          </label>
          {triedSave && !valid && (
            <p id="log-amount-hint" className="log-hint">{t('log_need_amount')}</p>
          )}

          <fieldset className="log-date">
            <legend className="field-label">{t('log_date')}</legend>
            <div className="log-chips">
              {[0, 1].map(n => (
                <button key={n} type="button" className={`log-chip ${day === daysAgo(n) ? 'on' : ''}`}
                  aria-pressed={day === daysAgo(n)} onClick={() => setDay(daysAgo(n))}>
                  {t(n === 0 ? 'log_today' : 'log_yesterday')}
                </button>
              ))}
              <label className={`log-chip log-date-pick ${day < daysAgo(1) ? 'on' : ''}`}
                onClick={e => { try { e.currentTarget.querySelector('input').showPicker?.(); } catch { /* not allowed here: typing still works */ } }}>
                <Icon name="calendar" size={14} />
                <span className="sr-only">{t('log_other_day')}</span>
                <input type="date" value={day} max={daysAgo(0)} min={daysAgo(366)}
                  onChange={e => e.target.value && setDay(e.target.value)} />
              </label>
            </div>
          </fieldset>

          <div className="field" style={{ marginBottom: 16 }}>
            <label htmlFor="log-desc">{t('log_desc')}</label>
            <input id="log-desc" className="input" style={{ height: 44 }}
              placeholder={t(tab === 'expense' ? 'log_desc_ph_exp' : 'log_desc_ph_inc')}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </div>

          <Collapse open={tab === 'expense'} className="log-cats-fold">
            <fieldset className="log-cats">
              <legend className="field-label">{t('log_category')}</legend>
              {catsFailed ? (
                <div className="log-cats-err" role="alert">
                  <span>{t('log_cats_err')}</span>
                  <button type="button" className="btn" onClick={loadCategories}>
                    <Icon name="refresh-cw" size={14} /> {t('common_retry')}
                  </button>
                </div>
              ) : (
                <div className="log-chips">
                  {visibleCats.map(c => {
                    const on = categoryId === String(c.category_id);
                    return (
                      <button
                        key={c.category_id}
                        type="button"
                        aria-pressed={on}
                        className={`log-chip ${on ? 'on' : ''}`}
                        onClick={() => setCategoryId(on ? '' : String(c.category_id))}
                      >
                        <Icon name={catIcon(c.name)} size={14} />
                        {t(c.name) || c.name}
                      </button>
                    );
                  })}
                  {hiddenCount > 0 && (
                    <button type="button" className="log-chip log-chip-more" onClick={() => setShowAllCats(true)}>
                      {t('log_more_cats').replace('{n}', hiddenCount)}
                    </button>
                  )}
                </div>
              )}
            </fieldset>
          </Collapse>

          {error && <p className="log-hint" role="alert">{error}</p>}
        </div>

        <div className="log-foot">
          <button
            type="submit"
            className="btn primary log-save"
            disabled={saving}
            data-invalid={!valid || undefined}
          >
            <Icon name="check" size={16} />
            {saving ? t('common_saving') : t('log_save')}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
