/**
 * Which rows are worth asking the user about. Pure — no DB, no clock.
 *
 * A loan paid out looks like a salary and a car looks like a shopping habit. The bank's wording
 * does not say which, so the app asks instead of guessing. Only for money that is large for this
 * user, came from or went to someone seen once, and has not been answered about already.
 */
const { payeeKey } = require('./recurringDetector');
const { payerOf, isSalary } = require('./incomeCycles');

const HISTORY_DAYS = 190;
const ASK_DAYS = 45;
const INCOME_FLOOR = 2000;
const EXPENSE_FLOOR = 1000;
const EXPENSE_FACTOR = 5;

function median(values) {
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    if (!s.length) return 0;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function countBy(rows, keyOf) {
    const n = new Map();
    for (const r of rows) n.set(keyOf(r), (n.get(keyOf(r)) || 0) + 1);
    return n;
}

/** @param rows income of the last HISTORY_DAYS: {source, description, amount, date, confirmed} */
function unusualIncome(rows, { from, today }) {
    const seen = countBy(rows, payerOf);
    return rows.filter((r) => r.source === 'Bank Sync' && !Number(r.confirmed)
        && r.date >= from && r.date <= today
        && r.amount >= INCOME_FLOOR
        && !isSalary(r) && seen.get(payerOf(r)) === 1);
}

/** @param rows spending of the last HISTORY_DAYS: {description, amount, date, one_off, is_fixed, installment} */
function unusualExpenses(rows, { from, today }) {
    const keyOf = (r) => payeeKey(r.description);
    const seen = countBy(rows, keyOf);
    const usual = median(rows.filter((r) => r.amount > 0 && !Number(r.is_fixed)).map((r) => r.amount));
    const floor = Math.max(EXPENSE_FLOOR, EXPENSE_FACTOR * usual);
    return rows.filter((r) => r.one_off == null && !Number(r.is_fixed) && !Number(r.installment)
        && r.date >= from && r.date <= today
        && r.amount >= floor
        && (!keyOf(r) || seen.get(keyOf(r)) === 1));
}

module.exports = { unusualIncome, unusualExpenses, HISTORY_DAYS, ASK_DAYS };
