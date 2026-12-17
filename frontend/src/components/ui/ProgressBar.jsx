import { budgetTone } from '../../lib/categories';

export function pct(a, b) { return b <= 0 ? 0 : (a / b) * 100; }
/** @deprecated name kept for older callers; same as budgetTone. */
export const tone = budgetTone;

/** Budget bar. Fill is capped at the track; the colour carries the over-budget state, and
 *  callers always print the amount over beside it, so colour is never the only signal. */
export default function ProgressBar({ value, max, height = 6, label }) {
  const raw = pct(value, max);
  const t = budgetTone(raw);
  const p = Math.min(100, Math.max(0, raw));
  return (
    <div className="pb-track" style={{ height }} role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(raw)}>
      <div className={`pb-fill ${t}`} style={{ width: p + '%' }} />
    </div>
  );
}
