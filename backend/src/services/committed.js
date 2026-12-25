/**
 * Matching committed charges (subscriptions, loan repayments, installments) to the rows that
 * paid them. Pure — no DB, no clock.
 *
 * "Its day has passed" is not the same as "it was charged". A card posts days late and
 * sometimes early, so going by the day alone lost a charge that was late and counted one that
 * was early twice. A charge is paid when its row is there.
 */
const cy = require('./cycle');
const { payeeKey } = require('./recurringDetector');
const { plausible, namesLender, olderPayees } = require('./loanPayments');

const NEAR_DAYS = 12; // how far from its day a charge can post and still be that charge
const LATE_DAYS = 7;  // how long an unpaid charge is waited for

const near = (a, b, share, floor) => Math.abs(a - b) <= Math.max(floor, share * Math.max(a, b));

function paysSubscription(sub, row) {
    const amount = Number(sub.amount);
    const key = payeeKey(row.description);
    // A detected subscription's key is its payee and rounded amount.
    if (sub.match_key) return key === String(sub.match_key).replace(/\|\d+$/, '') && near(row.amount, amount, 0.3, 10);
    const name = payeeKey(sub.name);
    return name.length >= 3 && key.includes(name) && near(row.amount, amount, 0.3, 10);
}

/**
 * A subscription entered by hand may be charged under a name nobody would recognise ("gym" as
 * "HOLMES PL 0412"). The same price, in the same category, around the same day of the month is
 * taken for it.
 */
function looksLikeSubscription(sub, row) {
    if (!near(row.amount, Number(sub.amount), 0.01, 1)) return false;
    if (sub.category_id == null || sub.category_id !== row.category_id) return false;
    const apart = Math.abs(Number(row.date.slice(8, 10)) - Number(sub.day_of_month));
    return Math.min(apart, 30 - apart) <= 5;
}

function paysLoan(loan, row) {
    const amount = Number(loan.monthly_payment);
    if (loan.match_key) return payeeKey(row.description) === loan.match_key && plausible(row.amount, amount);
    return (row.category === 'Loans' || namesLender(loan.lender, row.description)) && plausible(row.amount, amount);
}

function paysInstallment(plan, row) {
    return !!plan.merchant && String(row.description || '').trim() === plan.merchant
        && near(row.amount, Number(plan.monthly_amount), 0.02, 1);
}

/**
 * Finds the rows committed charges account for, and which charges are still to come.
 *
 * @param {Array<{amount, description, category, date}>} rows spending, past cycles and this one
 * @param {{subscriptions, loans, plans}} charges
 * @returns {{committed: Set<row>, paid: (charge, due) => boolean, isAhead: (charge, due, today) => boolean}}
 */
function matchCommitted(rows, { subscriptions = [], loans = [], plans = [] }) {
    const committed = new Set();
    const paidBy = new Map(); // charge → its rows
    const link = (charge, test) => {
        const mine = rows.filter((r) => r.amount > 0 && !committed.has(r) && test(charge, r));
        mine.forEach((r) => committed.add(r));
        paidBy.set(charge, mine);
    };
    plans.forEach((p) => link(p, paysInstallment));
    loans.forEach((l) => {
        const others = l.match_key ? new Set() : olderPayees(l, rows);
        link(l, (loan, row) => paysLoan(loan, row) && !others.has(payeeKey(row.description)));
    });
    subscriptions.forEach((s) => link(s, paysSubscription));
    subscriptions.filter((s) => paidBy.get(s).length === 0).forEach((s) => link(s, looksLikeSubscription));

    /** The row that paid the charge due on `due`, if there is one. */
    const paid = (charge, due) => (paidBy.get(charge) || []).some((r) => Math.abs(cy.daysBetween(r.date, due)) <= NEAR_DAYS);

    /** Whether a charge due on `due` is still to leave the account. */
    const isAhead = (charge, due, today) => {
        if (paid(charge, due)) return false;
        if (due > today) return true;
        // Waited for only when this charge is one the books are known to show. Otherwise it may
        // be there already under a name that cannot be recognised.
        return (paidBy.get(charge) || []).length > 0 && cy.daysBetween(due, today) <= LATE_DAYS;
    };
    return { committed, paid, isAhead };
}

module.exports = { matchCommitted, LATE_DAYS };
