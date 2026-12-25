/**
 * When a loan's payments fall and how many are left. Pure — no DB, no clock.
 *
 * `next_payment_date` is the day the next payment is due. Until then nothing is owed: a loan
 * taken in December and repaid from February must not appear in January's forecast.
 */
const cy = require('./cycle');
const { addMonthsISO } = require('./installments');

const pad2 = (n) => String(n).padStart(2, '0');
/** DATE columns come back as local-midnight Dates, so they are read with local getters. */
function isoDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
    return String(v).slice(0, 10);
}

/** The next date a loan is due, on or after `today`, rolled forward by whole months. */
function nextDueDate(loan, today) {
    const first = isoDate(loan.next_payment_date);
    if (loan.payment_day) {
        const day = pad2(Math.min(28, Math.max(1, Number(loan.payment_day))));
        if (first && first > today) return `${first.slice(0, 7)}-${day}`;
        const thisMonth = `${today.slice(0, 7)}-${day}`;
        return thisMonth >= today ? thisMonth : addMonthsISO(thisMonth, 1);
    }
    if (!first) return null;
    let d = first;
    for (let i = 0; d < today && i < 600; i++) d = addMonthsISO(d, 1);
    return d;
}

/**
 * How many equal payments pay the balance off. Without an interest rate it is a lower bound.
 * null when there is nothing to work from, or when the payment does not even cover the interest.
 */
function estimatePayments({ outstanding_balance, monthly_payment, interest_rate }) {
    const balance = Number(outstanding_balance) || 0;
    const monthly = Number(monthly_payment) || 0;
    if (!(balance > 0) || !(monthly > 0)) return null;
    const rate = (Number(interest_rate) || 0) / 1200;
    if (rate > 0 && balance * rate >= monthly) return null;
    const n = rate > 0 ? -Math.log(1 - (balance * rate) / monthly) / Math.log(1 + rate) : balance / monthly;
    return Math.ceil(n - 1e-6);
}

/** Payments left: as entered, or worked out from the balance. null = unknown. */
function paymentsLeft(loan) {
    if (loan.remaining_payments != null) return Number(loan.remaining_payments);
    if (Number(loan.original_amount) > 0 && loan.outstanding_balance != null && Number(loan.outstanding_balance) === 0) return 0;
    return estimatePayments(loan);
}

const monthIndex = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));

/** The day this loan is charged inside a cycle, or null when it has not begun or is over by then. */
function dueInCycle(loan, cycle, today) {
    const first = isoDate(loan.next_payment_date);
    const day = loan.payment_day || (first ? Number(first.slice(8, 10)) : null);
    if (!day) return null;
    const date = cy.chargeDateInCycle(cycle, day);
    // Half a month: the day entered and the first date may disagree by a few days.
    if (first && cy.daysBetween(date, first) > 15) return null;
    const left = paymentsLeft(loan);
    if (left != null) {
        const next = nextDueDate(loan, today);
        if (left <= 0 || monthIndex(date) - monthIndex(next) >= left) return null;
    }
    return date;
}

module.exports = { isoDate, nextDueDate, estimatePayments, paymentsLeft, dueInCycle };
