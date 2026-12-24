/**
 * What a cycle still has coming, read from what the user's cycles actually look like.
 * Pure — no DB, no clock.
 *
 * Money that repeats monthly arrives once. A salary already received will not arrive again
 * this cycle, and rent not paid yet still will be, whatever share of the cycle has passed.
 * Spreading either evenly over the days doubled the salary of anyone paid early, halved it for
 * anyone paid late, and left unpaid rent out of the forecast altogether.
 *
 * So each payer or payee that repeats is followed on its own, and only what does not repeat is
 * treated as a flow.
 */
const { decayedMean, pastMonths } = require('./forecastMath');

const RECENT_CYCLES = 3;
// Past its usual day by this much, a payment is not late: it has stopped.
const OVERDUE_DAYS = 10;
const SAME_AMOUNT = 0.15;

const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** The payments that come about once a cycle: { key, amount, day }. */
function repeating(rows, month, spread) {
    const recent = pastMonths(month, RECENT_CYCLES);
    const byKey = new Map();
    for (const r of rows) {
        if (!r.key || !recent.includes(r.cycle)) continue;
        if (!byKey.has(r.key)) byKey.set(r.key, []);
        byKey.get(r.key).push(r);
    }
    const out = [];
    for (const [key, list] of byKey) {
        const cycles = [...new Set(list.map((r) => r.cycle))];
        if (cycles.length < 2 || !cycles.includes(recent[0])) continue;
        if (list.length > cycles.length * 1.5) continue; // several a cycle is a habit, not a bill
        const totals = cycles.map((c) => sum(list.filter((r) => r.cycle === c).map((r) => r.amount)));
        if (!(Math.min(...totals) > 0) || Math.max(...totals) > Math.min(...totals) * spread) continue;
        out.push({ key, amount: median(totals), day: median(list.map((r) => r.day)) });
    }
    return out;
}

/**
 * @param {Array<{cycle: 'YYYY-MM', key: string, amount: number, day: number}>} rows
 *        past cycles and the current one; `day` is 1-based inside the row's own cycle
 * @param {{month, dayIndex, remainingShare, spread}} now
 *        spread: how far a repeating payment may vary between cycles, largest over smallest
 * @returns {number} money still expected before the cycle ends
 */
function stillExpected(rows, { month, dayIndex, remainingShare, spread = 2 }) {
    if (!(remainingShare > 0)) return 0;
    const past = rows.filter((r) => r.cycle < month);
    const current = rows.filter((r) => r.cycle === month);
    const items = repeating(past, month, spread);
    const keys = new Set(items.map((i) => i.key));
    const unmatched = current.filter((r) => !keys.has(r.key));

    let expected = 0;
    for (const item of items) {
        const received = sum(current.filter((r) => r.key === item.key).map((r) => r.amount));
        if (received >= item.amount * 0.5) continue;
        // The same money under another description.
        const i = unmatched.findIndex((r) => Math.abs(r.amount - item.amount) <= SAME_AMOUNT * item.amount);
        if (i >= 0) { unmatched.splice(i, 1); continue; }
        if (dayIndex > item.day + OVERDUE_DAYS) continue;
        expected += item.amount - received;
    }

    // Everything else comes in its own time: the share of a usual cycle still ahead, and never
    // more than brings the cycle up to its usual total.
    const cycles = [...new Set(past.map((r) => r.cycle))];
    const usual = decayedMean(cycles.map((c) => ({
        month: c,
        total: sum(past.filter((r) => r.cycle === c && !keys.has(r.key)).map((r) => r.amount)),
    })), month);
    const sofar = sum(unmatched.map((r) => r.amount));
    return expected + Math.max(0, Math.min(usual * remainingShare, usual - sofar));
}

module.exports = { stillExpected };
