import { useI18n } from '../../context/I18nContext';

/**
 * The one period picker. Options come from lib/cycle.getRecentCycles, so every screen offers
 * the same periods with the same names. When the user's cycle is not a calendar month the
 * selected period's date range is printed under it: "Dec" alone would be a lie on an
 * anchor of the 10th.
 */
export default function PeriodPicker({ options, value, onChange, showRange = true }) {
  const { t } = useI18n();
  const sel = options.find(o => o.iso === value);
  return (
    <div className="period-picker">
      <div className="seg" role="group" aria-label={t('ins_select_month')}>
        {options.map(o => (
          <button key={o.iso} type="button" aria-pressed={o.iso === value}
            className={o.iso === value ? 'on' : ''} onClick={() => onChange(o.iso)}
            title={o.full}>
            {o.label}
          </button>
        ))}
      </div>
      {showRange && sel?.range && <div className="period-range">{sel.range}</div>}
    </div>
  );
}
