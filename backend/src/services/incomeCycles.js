/**
 * Which cycle a received payment counts in.
 *
 * `income.month` is a tag, and every reader (P&L, the income page, the bot) selects by it.
 * For a payment with a known date the tag is DERIVED from that date here, never guessed from
 * the calendar month: with an anchor of 10, ₪500 received on 5 October belongs to the cycle
 * that started on 10 September. `counted_on` holds the date it counts by; NULL means the user
 * chose the month by hand, and then the tag is left alone.
 *
 * A salary does not respect the boundary. When payday falls on a weekend it arrives a day or
 * two early, which put two salaries in one cycle and none in the next. So a payment that
 * repeats monthly from the same payer may move across the boundary, by a few days only, and
 * only when that is what gives each cycle exactly one.
 *
 * A payment the bank calls a salary needs no such history: the user has said which day is payday,
 * so one that posts up to EARLY_DAYS before it is that payday's.
 */
const db = require('../config/db');
const cy = require('./cycle');
const { payeeKey } = require('./recurringDetector');

const EARLY_DAYS = 5; // a payday brought forward past a weekend and a holiday
const LATE_DAYS = 4;
const MONTHLY_GAP_DAYS = 24; // closer together than this, two payments are not two paydays
const MONTHLY_MAX_DAYS = 40;

// One earlier payment is thin evidence of a salary, so it has to match closely. After two in a
// row a bonus or a short month does not break the pattern.
const sameSize = (a, b, share) => Math.min(a, b) >= share * Math.max(a, b);

const SALARY = /משכורת|(?:^|[^א-ת])שכר(?! ?(?:דירה|לימוד|טרח))(?![א-ת])|salary|payroll/i;

/** The first payday on or after a date, by the day the user set. */
function nextPayday(date, settings) {
    const { salaryDay } = cy.normalizeSettings(settings);
    const inMonth = `${date.slice(0, 7)}-${String(salaryDay).padStart(2, '0')}`;
    return inMonth >= date ? inMonth : `${cy.addMonths(date.slice(0, 7), 1)}-${inMonth.slice(8)}`;
}

/**
 * Pure. `rows` is [{ income_id, date: 'YYYY-MM-DD', payer, amount, salary }] in any order;
 * `salary` says the payment is called one.
 * Returns Map(income_id → { counted_on, month }).
 */
function assignCycles(rows, settings) {
    const out = new Map();
    const paidBy = new Map(); // payer → earlier payments, oldest first
    const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.income_id - b.income_id);
    for (const r of sorted) {
        let cycle = cy.resolveCycle(cy.cycleKeyOfDate(r.date, settings), settings);
        let countedOn = r.date;
        const payday = r.salary ? nextPayday(r.date, settings) : null;
        const beforePayday = payday && payday >= cycle.end && cy.daysBetween(r.date, payday) <= EARLY_DAYS;
        const past = paidBy.get(r.payer) || [];
        let earlier = past.filter((p) => sameSize(p.amount, r.amount, 0.5));
        const [a, b] = earlier.slice(-2);
        if (!b || cy.daysBetween(a.date, b.date) > MONTHLY_MAX_DAYS) earlier = past.filter((p) => sameSize(p.amount, r.amount, 0.8));
        const last = earlier[earlier.length - 1];
        const beforeLast = earlier[earlier.length - 2];
        if (beforePayday) {
            countedOn = cycle.end;
        } else if (last && r.payer && cy.daysBetween(last.date, r.date) >= MONTHLY_GAP_DAYS) {
            // A payday brought forward across the boundary is one that usually falls just after it.
            const early = last.key === cycle.key && cy.daysBetween(r.date, cycle.end) <= EARLY_DAYS
                && cy.daysBetween(cycle.start, last.date) <= EARLY_DAYS;
            const late = beforeLast
                && last.key === cy.addMonths(cycle.key, -2)
                && beforeLast.key === cy.addMonths(cycle.key, -3)
                && cy.daysBetween(cycle.start, r.date) < LATE_DAYS;
            if (early) countedOn = cycle.end;
            else if (late) countedOn = cy.addDays(cycle.start, -1);
        }
        if (countedOn !== r.date) cycle = cy.resolveCycle(cy.cycleKeyOfDate(countedOn, settings), settings);
        if (!paidBy.has(r.payer)) paidBy.set(r.payer, []);
        paidBy.get(r.payer).push({ key: cycle.key, date: r.date, amount: r.amount });
        out.set(r.income_id, { counted_on: countedOn, month: cycle.income_month });
    }
    return out;
}

/** Brings one user's dated income in line. Run after an import and when the cycle settings change. */
async function refreshUser(userId, settings) {
    let s = settings;
    if (!s) {
        const [[row] = []] = await db.query('SELECT cycle_anchor_day, salary_day FROM users WHERE user_id = ?', [userId]);
        s = row;
    }
    const [rows] = await db.query(
        `SELECT income_id, source, description, amount, month,
                DATE_FORMAT(created_at, '%Y-%m-%d') AS date, DATE_FORMAT(counted_on, '%Y-%m-%d') AS counted_on
         FROM income WHERE user_id = ? AND counted_on IS NOT NULL`,
        [userId]
    );
    const wanted = assignCycles((rows || []).map((r) => ({
        income_id: r.income_id,
        date: r.date,
        payer: payerOf(r),
        salary: isSalary(r),
        amount: Number(r.amount),
    })), s);
    let changed = 0;
    for (const r of rows || []) {
        const w = wanted.get(r.income_id);
        if (w.counted_on === r.counted_on && w.month === r.month) continue;
        await db.query('UPDATE income SET counted_on = ?, month = ? WHERE income_id = ? AND counted_on IS NOT NULL', [w.counted_on, w.month, r.income_id]);
        changed++;
    }
    return changed;
}

/** Who paid. Every imported row carries the same source, so there the description says it. */
function payerOf(row) {
    return payeeKey(row.source === 'Bank Sync' ? row.description : row.source);
}

/** Whether the bank, or the user, calls this payment a salary. */
function isSalary(row) {
    return SALARY.test(`${row.source || ''} ${row.description || ''}`);
}

module.exports = { assignCycles, refreshUser, payerOf, isSalary };
