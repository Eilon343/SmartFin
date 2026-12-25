import { useI18n } from '../../context/I18nContext';

/**
 * The options of a long period <select>, given newest first. The current period and the past
 * come first; months still ahead sit in their own group below, nearest first. Listing straight
 * from the top put next December ahead of the month everyone is looking for.
 */
export default function PeriodOptions({ options, current }) {
  const { t } = useI18n();
  const upcoming = options.filter(o => o.iso > current).reverse();
  const row = (o) => <option key={o.iso} value={o.iso}>{o.label}</option>;
  return (
    <>
      {options.filter(o => o.iso <= current).map(row)}
      {upcoming.length > 0 && <optgroup label={t('period_upcoming')}>{upcoming.map(row)}</optgroup>}
    </>
  );
}
