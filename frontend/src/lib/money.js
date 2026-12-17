/**
 * The one money formatter. Every amount on screen goes through here so the same number
 * can never appear in two roundings (the Dashboard once showed ₪3,796.9 and ₪3,797 on one card).
 *
 * Rule: whole shekels on overview screens (the default), 2 decimals in transaction lists and
 * forms. Digits are Western with en-US grouping in both languages, the sign is U+2212 before
 * the symbol ("−₪221", not "₪-221"), and the whole string is wrapped in Left-To-Right Marks so
 * it keeps its order inside Hebrew text.
 */
const LRM = '‎';

export function money(n, dp = 0) {
  const v = Number(n);
  if (n == null || Number.isNaN(v)) return '—';
  const sign = v < 0 ? '−' : '';
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${LRM}${sign}₪${abs}${LRM}`;
}

/** Always shows the sign: "+₪120" / "−₪120". For differences, never for balances. */
export function moneySigned(n, dp = 0) {
  const v = Number(n);
  if (n == null || Number.isNaN(v)) return '—';
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${LRM}${v < 0 ? '−' : '+'}₪${abs}${LRM}`;
}
