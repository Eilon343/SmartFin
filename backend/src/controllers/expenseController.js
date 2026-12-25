const db = require('../config/db');
const fx = require('../services/forecastMath');
const loanSchedule = require('../services/loanSchedule');
const cy = require('../services/cycle');
const inst = require('../services/installments');
const exchange = require('../services/exchange');
const { payeeKey } = require('../services/recurringDetector');
const { payerOf } = require('../services/incomeCycles');
const { stillExpected } = require('../services/expected');
const { matchCommitted, LATE_DAYS } = require('../services/committed');
const { loggedDate } = require('../utils/loggedDate');

/**
 * Every endpoint below scopes its numbers to one financial CYCLE, not one calendar month.
 * `?month=YYYY-MM` still names the period — it is the month the cycle starts in — but the
 * boundary comes from services/cycle.js and the user's settings, never from `-01`.
 * `req.cycleSettings` is attached by the auth middleware.
 */
const MONTH_KEY = /^\d{4}-\d{2}$/;

/**
 * A category may be used by a caller only if it is a shared base category
 * (user_id IS NULL) or one they own. The FK alone only proves the category
 * exists — without this check a user could attach their own row to another
 * user's private category and read that category's name back out through the
 * joins in getAllExpenses / getSummary / getBudgets.
 * Returns true when category_id is absent (it is optional on every caller).
 */
async function categoryAllowed(category_id, user_id) {
    if (category_id == null) return true;
    const [rows] = await db.query(
        'SELECT 1 FROM categories WHERE category_id = ? AND (user_id IS NULL OR user_id = ?)',
        [category_id, user_id]
    );
    return rows.length > 0;
}

/**
 * Where "spent" ends. A row may carry a date still ahead (an installment the card already
 * lists), and that money has not left yet. Every screen stops at today, or they disagree.
 */
function spentUntil(cycle) {
    return [cycle.end, cy.addDays(cy.todayISO(), 1)].sort()[0];
}

exports.getAllExpenses = async (req, res) => {
    const user_id = req.user.user_id;
    const { month } = req.query; // optional: "2025-04" — the cycle starting in that month
    if (month && !MONTH_KEY.test(month)) return res.status(400).json({ error: 'Invalid month format' });

    try {
        // The category join is scoped too: a row already pointing at a foreign
        // category yields a NULL name rather than leaking someone else's label.
        let query = 'SELECT e.*, c.name AS category_name, e.source FROM expenses e LEFT JOIN categories c ON e.category_id = c.category_id AND (c.user_id IS NULL OR c.user_id = ?) WHERE e.user_id = ?';
        const params = [user_id, user_id];

        if (month) {
            const cycle = cy.resolveCycle(month, req.cycleSettings);
            query += ' AND e.created_at >= ? AND e.created_at < ?';
            params.push(cycle.start, cycle.end);
        }

        query += ' ORDER BY e.created_at DESC';
        const [rows] = await db.query(query, params);
        res.json(rows);
    } catch (err) {
        console.error('getAllExpenses error:', err);
        res.status(500).json({ error: 'Failed to fetch expenses' });
    }
};

exports.getSummary = async (req, res) => {
    const user_id = req.user.user_id;
    const month = req.query.month || cy.currentCycleKey(req.cycleSettings); // default current cycle
    if (month && !MONTH_KEY.test(month)) return res.status(400).json({ error: 'Invalid month format' });

    try {
        const cycle = cy.resolveCycle(month, req.cycleSettings);
        const [rows] = await db.query(
            `SELECT COALESCE(c.name, 'Uncategorized') AS category, SUM(e.amount) AS total
             FROM expenses e
             LEFT JOIN categories c ON e.category_id = c.category_id AND (c.user_id IS NULL OR c.user_id = ?)
             WHERE e.user_id = ? AND e.created_at >= ? AND e.created_at < ? AND e.is_virtual = FALSE
             GROUP BY e.category_id
             ORDER BY total DESC`,
            [user_id, user_id, cycle.start, spentUntil(cycle)]
        );
        const grand_total = rows.reduce((sum, r) => sum + Number(r.total), 0);
        res.json({ month, grand_total, by_category: rows });
    } catch (err) {
        console.error('getSummary error:', err);
        res.status(500).json({ error: 'Failed to fetch summary' });
    }
};

exports.getBudgets = async (req, res) => {
    const user_id = req.user.user_id;
    const month = req.query.month || cy.currentCycleKey(req.cycleSettings); // 'YYYY-MM' cycle key
    if (month && !MONTH_KEY.test(month)) return res.status(400).json({ error: 'Invalid month format' });

    try {
        const cycle = cy.resolveCycle(month, req.cycleSettings);
        // Shifting a date back by (anchor - 1) days puts the anchor day on the 1st, so the
        // ordinary month truncation then yields the cycle the row belongs to. Used for both
        // the budget's own first cycle and the per-cycle spend buckets below.
        const shift = cy.anchorShiftDays(req.cycleSettings);
        const [budgetRows] = await db.query(
            `SELECT b.budget_id, b.category_id, c.name AS category,
                    b.monthly_limit, b.carry_over,
                    DATE_FORMAT(DATE_SUB(b.created_at, INTERVAL ? DAY), '%Y-%m') AS start_month
             FROM budgets b JOIN categories c ON b.category_id = c.category_id
                  AND (c.user_id IS NULL OR c.user_id = ?)
             WHERE b.user_id = ?`,
            [shift, user_id, user_id]
        );

        // Fetch all expense totals per category per month in one query
        const earliestStart = budgetRows.reduce((min, b) => {
            const s = b.start_month <= month ? b.start_month : month;
            return s < min ? s : min;
        }, month);
        const [expenseRows] = await db.query(
            `SELECT category_id,
                    DATE_FORMAT(DATE_SUB(created_at, INTERVAL ? DAY), '%Y-%m') AS mo,
                    COALESCE(SUM(amount), 0) AS total
             FROM expenses
             WHERE user_id = ?
               AND created_at >= ?
               AND created_at < ?
               AND is_virtual = FALSE
             GROUP BY category_id, mo`,
            [shift, user_id, cy.cycleStart(earliestStart, req.cycleSettings), spentUntil(cycle)]
        );
        const spentMap = {};
        for (const r of expenseRows) {
            if (!spentMap[r.category_id]) spentMap[r.category_id] = {};
            spentMap[r.category_id][r.mo] = Number(r.total);
        }
        const getSpent = (catId, mo) => (spentMap[catId]?.[mo] || 0);

        const result = [];
        const budgetedCategoryIds = new Set();

        for (const b of budgetRows) {
            budgetedCategoryIds.add(b.category_id);
            const limit = Number(b.monthly_limit);
            const startMonth = b.start_month <= month ? b.start_month : month;

            let carry = 0;
            if (b.carry_over) {
                const months = monthsBetween(startMonth, month);
                for (const m of months.slice(0, -1)) {
                    carry = fx.carryForward(limit, carry, getSpent(b.category_id, m));
                }
            }

            const spent_this_month = getSpent(b.category_id, month);
            const effective_limit = limit + carry;
            const remaining = effective_limit - spent_this_month;

            result.push({
                budget_id: b.budget_id,
                category_id: b.category_id,
                category: b.category,
                monthly_limit: limit,
                carry_over: !!b.carry_over,
                carried_in: Math.round(carry * 100) / 100,
                spent: Math.round(spent_this_month * 100) / 100,
                effective_limit: Math.round(effective_limit * 100) / 100,
                remaining: Math.round(remaining * 100) / 100,
                pct_used: effective_limit > 0 ? Math.round((spent_this_month / effective_limit) * 100) : 0,
                no_budget: false,
            });
        }

        // Also include all base/user categories not already covered by a budget entry
        const [allCatRows] = await db.query(
            `SELECT category_id, name AS category
             FROM categories
             WHERE user_id IS NULL OR user_id = ?
             ORDER BY is_base DESC, name`,
            [user_id]
        );

        for (const c of allCatRows) {
            if (!budgetedCategoryIds.has(c.category_id)) {
                result.push({
                    budget_id: null,
                    category_id: c.category_id,
                    category: c.category,
                    monthly_limit: null,
                    carry_over: false,
                    carried_in: 0,
                    spent: Math.round(getSpent(c.category_id, month) * 100) / 100,
                    effective_limit: null,
                    remaining: null,
                    pct_used: null,
                    no_budget: true,
                });
            }
        }

        // Include null-category expenses as "Uncategorized" if any exist this month
        const uncategorizedSpent = getSpent(null, month);
        if (uncategorizedSpent !== 0) {
            result.push({
                budget_id: null,
                category_id: null,
                category: 'Uncategorized',
                monthly_limit: null,
                carry_over: false,
                carried_in: 0,
                spent: Math.round(uncategorizedSpent * 100) / 100,
                effective_limit: null,
                remaining: null,
                pct_used: null,
                no_budget: true,
            });
        }

        res.json({ month, budgets: result });
    } catch (err) {
        console.error('getBudgets error:', err);
        res.status(500).json({ error: 'Failed to fetch budgets' });
    }
};


function monthsBetween(start, end) {
    // start, end as 'YYYY-MM'; returns inclusive list
    const [sy, sm] = start.split('-').map(Number);
    const [ey, em] = end.split('-').map(Number);
    const months = [];
    let y = sy, m = sm;
    while (y < ey || (y === ey && m <= em)) {
        months.push(`${y}-${String(m).padStart(2, '0')}`);
        m++;
        if (m > 12) { m = 1; y++; }
    }
    return months;
}

exports.getSubscriptions = async (req, res) => {
    const user_id = req.user.user_id;
    try {
        const [rows] = await db.query(
            `SELECT s.subscription_id, s.name, s.amount, s.currency,
                    s.original_amount, s.original_currency,
                    s.day_of_month, s.active, s.paused, s.last_charged_month,
                    s.category_id, c.name AS category,
                    s.auto_detected, s.confirmed_at
             FROM subscriptions s
             LEFT JOIN categories c ON s.category_id = c.category_id
             WHERE s.user_id = ? AND s.active = TRUE
             ORDER BY s.day_of_month`,
            [user_id]
        );
        res.json(rows.map(r => ({
            ...r,
            amount: Number(r.amount),
            // Auto-detected rows await the user's approval until confirmed_at is set.
            auto_detected: !!Number(r.auto_detected),
            needs_review: !!Number(r.auto_detected) && r.confirmed_at == null,
        })));
    } catch (err) {
        console.error('getSubscriptions error:', err);
        res.status(500).json({ error: 'Failed to fetch subscriptions' });
    }
};

exports.addSubscription = async (req, res) => {
    const user_id = req.user.user_id;
    const { name, amount, currency = 'ILS', category_id, day_of_month } = req.body;
    if (!name || amount == null || !day_of_month) {
        return res.status(400).json({ error: 'name, amount, day_of_month required' });
    }
    const day = parseInt(day_of_month, 10);
    if (day < 1 || day > 28) return res.status(400).json({ error: 'day_of_month must be 1–28' });
    try {
        if (!await categoryAllowed(category_id, user_id)) return res.status(400).json({ error: 'Invalid category' });
        const [result] = await db.query(
            `INSERT INTO subscriptions (user_id, name, amount, currency, category_id, day_of_month)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [user_id, name.trim(), Number(amount), currency, category_id || null, day]
        );
        await exchange.settle(user_id, currency);
        res.json({ subscription_id: result.insertId });
    } catch (err) {
        console.error('addSubscription error:', err);
        res.status(500).json({ error: 'Failed to add subscription' });
    }
};

exports.updateSubscription = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    const { name, amount, currency, category_id, day_of_month } = req.body;
    if (!name || amount == null || !day_of_month) {
        return res.status(400).json({ error: 'name, amount, day_of_month required' });
    }
    const day = parseInt(day_of_month, 10);
    if (day < 1 || day > 28) return res.status(400).json({ error: 'day_of_month must be 1–28' });
    try {
        if (!await categoryAllowed(category_id, user_id)) return res.status(400).json({ error: 'Invalid category' });
        const [result] = await db.query(
            `UPDATE subscriptions SET name=?, amount=?, currency=?, original_amount=NULL, original_currency=NULL, category_id=?, day_of_month=?
             WHERE subscription_id=? AND user_id=?`,
            [name.trim(), Number(amount), currency || 'ILS', category_id || null, day, id, user_id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
        await exchange.settle(user_id, currency);
        res.json({ success: true });
    } catch (err) {
        console.error('updateSubscription error:', err);
        res.status(500).json({ error: 'Failed to update subscription' });
    }
};

exports.deleteSubscription = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    try {
        const [result] = await db.query(
            `UPDATE subscriptions SET active=FALSE WHERE subscription_id=? AND user_id=?`,
            [id, user_id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('deleteSubscription error:', err);
        res.status(500).json({ error: 'Failed to delete subscription' });
    }
};

exports.togglePauseSubscription = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    const { paused } = req.body;
    try {
        const [result] = await db.query(
            'UPDATE subscriptions SET paused=? WHERE subscription_id=? AND user_id=?',
            [paused ? 1 : 0, id, user_id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('togglePauseSubscription error:', err);
        res.status(500).json({ error: 'Failed to toggle pause' });
    }
};

// P&L = projected_income - projected_expenses - subscription_total - savings_transferred
// savings_transferred = SUM(amount) of virtual expenses this month (actual moves to savings goals).
//
// Every formula below lives in `services/forecastMath.js` and is pure — this controller
// fetches rows and shapes a response, nothing more. Read that module's header before
// changing any of it; it records which estimators were rejected and why.
//
//   projected_income   = received + what is still expected (services/expected.js): a payer
//                        that repeats monthly is expected once, and not again once received.
//   projected_expenses = fixed_sum + charges already paid + credibility-weighted projection of
//                        the rest of variable spend, blending this month's pace with the
//                        user's own history by w = d_eff / (d_eff + 10). Subscriptions and
//                        installments are taken out of both sides of the blend first: they are
//                        counted one by one below, and projecting them too counted them twice.
//   fixed_ahead        = fixed costs the user's cycles usually hold that have not been paid yet
//                        in this one (rent, bills). Fixed costs are never run-rated.
//   forecast_low/high  = ±1σ of the *unspent* part of the month, or null below 2 months
//                        of history — never a fabricated interval.
//   safe_to_spend      = what is left per remaining day after everything committed.
//
// Averages use a 6-month window with a 2-month half-life, and the denominator is always
// months_with_data — a user with two months of history is never divided by six.
//
// subscription_total counts ONLY subscriptions not yet billed in the requested month
// (future month → all of them; current month → billing day still ahead; past month → 0).
// It is a forecast of money still to leave, not a record of money that left. A charge is
// "billed" when its row is in `expenses` (services/committed.js), not when its day passes: a
// card may post it early, or days late, and either way it has to be counted exactly once. Being forward-only, it is NOT pro-rated by the MTD clamp, and it
// belongs to forecasted_net_pnl alone — current_net_pnl is actuals only.
//
// installments_ahead and loan_payments_ahead follow exactly the same rule (migration 016):
// money already committed that has not reached `expenses` yet.
//   installments_ahead  = card installment payments not yet imported whose month falls in
//                         this cycle (installment_plans; a payment is either imported or
//                         projected, never both — see services/installments.js).
//   loan_payments_ahead = active loans (manual entry) whose payment day in this cycle is
//                         still ahead. Once it passes, the real debit is in `expenses`.

exports.getPnL = async (req, res) => {
    const user_id = req.user.user_id;
    const settings = req.cycleSettings;
    const month = req.query.month || cy.currentCycleKey(settings);
    if (month && !MONTH_KEY.test(month)) return res.status(400).json({ error: 'Invalid month format' });

    // The cycle is the period. `month` names the calendar month it starts in; everything
    // below reads its boundaries from here and never reconstructs them.
    const cycle = cy.resolveCycle(month, settings);
    const daysInCycle = cycle.days;

    // Cycle-to-Date clamp (`?as_of_day=N`): only count data for days 1..N OF THE CYCLE.
    // Used by the dashboard to compare same-length windows (e.g. days 1–8 of this cycle vs
    // days 1–8 of the last) so the previous cycle doesn't look artificially better/worse
    // just because it's complete. Clamped to this cycle's real length, which handles the
    // 28-vs-31 day spread cycles inherit from the calendar underneath them.
    const asOfRaw = req.query.as_of_day != null ? Number(req.query.as_of_day) : NaN;
    const asOfDay = Number.isFinite(asOfRaw)
        ? Math.max(1, Math.min(daysInCycle, Math.floor(asOfRaw)))
        : null;
    const isMTD = asOfDay != null;
    // Income is clamped by the day it arrived, like everything else. Pro-rating it instead
    // compared a whole salary in this cycle with a third of one in the last, and two identical
    // cycles came out thousands of shekels apart.
    // One window end for every expense query: the clamp is a shorter window, not a
    // different query, which is what collapsed the old MTD/full SQL pairs into one each.
    //
    // ...and the actuals half of it never reaches past today. An expense row may carry a
    // future date: card sync imports each installment payment dated to the month it belongs
    // to, and the scraper returns some of those ahead of time. That money is real and
    // committed, but it has not been spent, so it must not sit in total_expenses,
    // current_net_pnl (actuals only) or the projection's spentToDate.
    //
    // It must not vanish either. installments.installmentsAhead projects only the payments
    // AFTER a plan's last imported one, so an imported future payment is in no projection:
    // it exists only as this row. The same query therefore also sums the rows from today to
    // the cycle's end (`ahead`), and that sum joins commitments_ahead. Every payment is still
    // counted exactly once -- as an actual once its date has passed, as a commitment before.
    const tomorrow = cy.addDays(cy.todayISO(), 1);
    const requestedEnd = isMTD ? cy.addDays(cycle.start, asOfDay) : cycle.end;
    const windowEnd = requestedEnd < tomorrow ? requestedEnd : tomorrow;
    // How far the query reads. Under the MTD clamp, nothing past the clamp is wanted at all.
    const queryEnd = isMTD ? windowEnd : cycle.end;

    try {
        const lookback = fx.pastMonths(month, fx.LOOKBACK_MONTHS);
        const oldestLookback = lookback[lookback.length - 1];
        const lookbackStart = cy.cycleStart(oldestLookback, settings);
        const shift = cy.anchorShiftDays(settings);
        // `income.month` has no day, so the cycle a salary belongs to is derived from the
        // user's salary_day rather than read off the row. See cycle.incomeMonthOf.
        const incomeMonth = cycle.income_month;
        const lookbackIncomeMonths = lookback.map(k => cy.incomeMonthOf(k, settings));
        // The day a payment counts by. One filed by month alone is taken to arrive when it was
        // logged, or on the user's salary day if that was in another cycle.
        const incomeDaySql = `COALESCE(counted_on,
            CASE WHEN created_at >= ? AND created_at < ? THEN DATE(created_at) END, ?)`;
        const salaryDate = cy.chargeDateInCycle(cycle, cycle.salary_day);
        const incomeArgs = [user_id, incomeMonth, cycle.start, cycle.end, salaryDate, isMTD ? windowEnd : '9999-12-31'];

        // Expenses have a real `created_at` timestamp, so we clamp them via SQL rather than pro-rating.
        // Split into fixed vs variable buckets via categories.is_fixed for smart forecasting.
        // NULL category_id (uncategorized) treated as variable.
        // One query, two sums, so the positional query order every getPnL test mocks against
        // is unchanged: `total` is actuals up to windowEnd, `ahead` the dated rows after it.
        const expensesSql =
            `SELECT COALESCE(c.is_fixed, FALSE) AS is_fixed,
                    COALESCE(SUM(CASE WHEN e.created_at < ? THEN e.amount END), 0) AS total,
                    COALESCE(SUM(CASE WHEN e.created_at >= ? THEN e.amount END), 0) AS ahead,
                    SUM(e.amount = 0 AND e.original_amount <> 0) AS unconverted
             FROM expenses e LEFT JOIN categories c ON e.category_id = c.category_id
             WHERE e.user_id = ? AND e.created_at >= ? AND e.created_at < ? AND e.is_virtual = FALSE
             GROUP BY COALESCE(c.is_fixed, FALSE)`;

        const [[expRows], [subRows], [savRows], [fixedRows], [varActualRows], [varPastRows], [expPastRows], [dowRows], [planRows], [loanRows]] = await Promise.all([
            db.query(expensesSql, [windowEnd, windowEnd, user_id, cycle.start, queryEnd]),
            // Subscriptions that have NOT been charged yet in this cycle. Once the billing
            // day passes, the real charge is already in `expenses` — imported by bank/card
            // sync — so counting the subscription too would subtract it twice.
            // Future cycle  → every subscription is still ahead.
            // Current cycle → only those whose billing day has not arrived.
            // Past cycle    → all already charged, hence 0.
            //
            // The "has it happened yet" test moved out of SQL. `day_of_month > DAY(CURDATE())`
            // is meaningless once a cycle straddles two months: with an anchor of 10, the 5th
            // is the END of the cycle, not the start, so a numeric day comparison ranks the
            // charges in the wrong order. The rows are resolved to real dates in JS below.
            db.query(
                `SELECT subscription_id, name, match_key, category_id, amount, day_of_month,
                        DATE_FORMAT(created_at, '%Y-%m-%d') AS added_on,
                        (SELECT c.name FROM categories c WHERE c.category_id = subscriptions.category_id) AS category
                 FROM subscriptions
                 WHERE user_id = ? AND active = TRUE AND paused = FALSE
                   AND created_at < ?`,
                [user_id, cycle.end]
            ),
            db.query(
                `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
                 WHERE user_id = ? AND is_virtual = TRUE
                   AND created_at >= ? AND created_at < ?`,
                [user_id, cycle.start, windowEnd]
            ),
            db.query(
                `SELECT COALESCE(SUM(amount), 0) AS total, SUM(amount = 0 AND original_amount <> 0) AS unconverted
                 FROM income WHERE user_id = ? AND type = 'fixed' AND month = ? AND ${incomeDaySql} < ?`,
                incomeArgs
            ),
            db.query(
                `SELECT COALESCE(SUM(amount), 0) AS total, SUM(amount = 0 AND original_amount <> 0) AS unconverted
                 FROM income WHERE user_id = ? AND type = 'variable' AND month = ? AND ${incomeDaySql} < ?`,
                incomeArgs
            ),
            // Every payment of the past cycles and this one, with who paid it: what is still
            // expected depends on which payers repeat and which of them have already paid.
            db.query(
                `SELECT month, type, source, description, amount AS total,
                        DATE_FORMAT(counted_on, '%Y-%m-%d') AS counted_on, DATE_FORMAT(created_at, '%Y-%m-%d') AS on_date
                 FROM income
                 WHERE user_id = ? AND month IN (${[incomeMonth, ...lookbackIncomeMonths].map(() => '?').join(', ')})`,
                [user_id, incomeMonth, ...lookbackIncomeMonths]
            ),
            // Every expense of the past cycles and this one, fixed and variable. The same
            // is_virtual exclusion and fixed/variable split as the current-month query above,
            // or the prior would not be comparable to S_d.
            db.query(
                `SELECT DATE_FORMAT(DATE_SUB(e.created_at, INTERVAL ? DAY), '%Y-%m') AS month,
                        e.amount AS total, COALESCE(c.is_fixed, FALSE) AS is_fixed, c.name AS category,
                        e.category_id, e.description, e.one_off, DATE_FORMAT(e.created_at, '%Y-%m-%d') AS on_date
                 FROM expenses e LEFT JOIN categories c ON e.category_id = c.category_id
                 WHERE e.user_id = ? AND e.is_virtual = FALSE
                   AND e.created_at >= ?
                   AND e.created_at < ?`,
                [shift, user_id, lookbackStart, queryEnd]
            ),
            // Day-of-week spending shape over the same window. DAYOFWEEK() is 1=Sunday..7,
            // shifted to JS getDay() order (0=Sunday) on the way out.
            db.query(
                `SELECT DAYOFWEEK(e.created_at) - 1 AS dow, COALESCE(SUM(e.amount), 0) AS total
                 FROM expenses e LEFT JOIN categories c ON e.category_id = c.category_id
                 WHERE e.user_id = ? AND e.is_virtual = FALSE AND COALESCE(c.is_fixed, FALSE) = FALSE
                   AND e.one_off IS NOT TRUE
                   AND e.created_at >= ?
                   AND e.created_at < ?
                 GROUP BY dow`,
                [user_id, lookbackStart, cycle.start]
            ),
            // Card installment plans: future payments are projected from these. Finished ones
            // too, because their past payments are in the history and will not repeat.
            db.query(
                `SELECT merchant, monthly_amount, total_payments, last_number, last_payment_date
                 FROM installment_plans WHERE user_id = ?`,
                [user_id]
            ),
            // Active loans with a known payment day.
            db.query(
                `SELECT lender, monthly_payment, payment_day, next_payment_date, match_key,
                        original_amount, outstanding_balance, interest_rate, remaining_payments
                 FROM loans
                 WHERE user_id = ? AND active = TRUE AND monthly_payment > 0
                   AND (remaining_payments IS NULL OR remaining_payments > 0)`,
                [user_id]
            ),
        ]);

        // Bucket expenses by fixed/variable. Row may be missing if no rows in that bucket.
        let fixed_sum = 0, variable_sum = 0, scheduled_ahead = 0;
        for (const r of expRows) {
            if (Number(r.is_fixed) === 1) fixed_sum = Number(r.total);
            else variable_sum = Number(r.total);
            // Fixed or variable alike: a dated charge still to come is a commitment either way.
            scheduled_ahead += Number(r.ahead) || 0;
        }
        const total_expenses = fixed_sum + variable_sum;

        // Which of the rows paid a subscription, a loan or an installment.
        const currentCycle = cy.currentCycleKey(settings);
        const isCurrentCycle = month === currentCycle;
        const spendRows = (expPastRows || []).map(r => ({
            cycle: r.month,
            amount: Number(r.total),
            is_fixed: Number(r.is_fixed) === 1,
            category: r.category || null,
            category_id: r.category_id ?? null,
            description: r.description || '',
            one_off: Number(r.one_off) === 1,
            date: r.on_date || `${r.month}-01`,
        }));
        const { committed, paid, isAhead } = matchCommitted(spendRows, {
            subscriptions: subRows || [], loans: loanRows || [], plans: planRows || [],
        });
        // Subscriptions still ahead of us, resolved to real dates inside this cycle. A
        // billing day is placed on whichever side of the anchor it belongs to, so with an
        // anchor of 10 a subscription billed on the 3rd is near the cycle's END and stays
        // "ahead" for almost the whole period — which the old day-number comparison in SQL
        // got exactly backwards.
        //
        // Not pro-rated by the MTD clamp: this is already only the charges still ahead,
        // not a whole-cycle figure being narrowed to a partial window.
        const todayISO = cy.todayISO();
        // Outside the current cycle there is nothing to wait for: only the date decides.
        const stillDue = (charge, due) => (isCurrentCycle ? isAhead(charge, due, todayISO) : due > todayISO);
        const subscriptions_due = (subRows || [])
            .map(s => ({ sub: s, date: cy.chargeDateInCycle(cycle, s.day_of_month) }))
            .filter(({ sub, date }) => stillDue(sub, date))
            .map(({ sub, date }) => ({ name: sub.name, amount: Number(sub.amount), category: sub.category ?? null, date }))
            .sort((a, b) => a.date.localeCompare(b.date));
        const subscription_total = subscriptions_due.reduce((sum, s) => sum + s.amount, 0);
        // Subscriptions whose day has passed with nothing in the books to show for it: charged to
        // a card that is not connected, cancelled, or charged under a name that was not
        // recognised. No figure can include them, so the app asks.
        const missing_charges = !isCurrentCycle ? [] : (subRows || [])
            .map(s => ({ sub: s, due: cy.chargeDateInCycle(cycle, s.day_of_month) }))
            .filter(({ sub, due }) => cy.daysBetween(due, todayISO) > LATE_DAYS && !paid(sub, due)
                // Added after its day: this month's charge was before the app knew of it.
                && !(sub.added_on > due))
            .map(({ sub, due }) => ({ name: sub.name, amount: Number(sub.amount), due }));
        // Committed money still to leave this cycle that is not in `expenses` yet.
        // A past cycle has none: every date in it is already behind us.
        // DATE columns come back as local-midnight Dates; read them with local getters.
        const installments_ahead = inst.installmentsAhead(
            (planRows || []).map(r => ({ ...r, last_payment_date: loanSchedule.isoDate(r.last_payment_date) }))
                .filter(r => r.last_payment_date),
            // A plan's payments are the ones NOT imported yet, so one whose day has just passed
            // is late rather than paid, and is still waited for.
            [cycle.start, cy.addDays(todayISO, isCurrentCycle ? -LATE_DAYS : 1)].sort().pop(),
            cycle.end
        );
        const loan_payments_ahead = (loanRows || [])
            .map(l => {
                const date = loanSchedule.dueInCycle(l, cycle, todayISO);
                return date ? { loan: l, amount: Number(l.monthly_payment), date } : null;
            })
            .filter(l => l && stillDue(l.loan, l.date))
            .reduce((sum, l) => sum + l.amount, 0);
        // What this cycle's spending holds that will not repeat, and the loans that paid for it.
        const oneOffs = spendRows.filter(r => r.cycle === month && r.one_off && r.date < windowEnd);
        const sumOf = (rows) => Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
        const isPayout = (r) => r.amount < 0 && r.category === 'Loans';
        const one_off = {
            spent: sumOf(oneOffs.filter(r => !isPayout(r))),
            loans: Math.abs(sumOf(oneOffs.filter(isPayout))),
            variable: sumOf(oneOffs.filter(r => !r.is_fixed)),
            items: oneOffs.filter(r => r.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 3)
                .map(r => ({ description: r.description, amount: r.amount })),
        };
        const savings_allocation = Number(savRows[0].total);
        const fixed_income = Number(fixedRows[0].total);
        const variable_actual = Number(varActualRows[0].total);
        // Rows in a currency with no known rate. They count as 0 until they are resolved, so
        // the totals above are short by them and the app has to say so.
        const unconverted = [...expRows, fixedRows[0], varActualRows[0]].reduce((n, r) => n + (Number(r.unconverted) || 0), 0);

        // Decayed means over the lookback. `months_with_data` is the row count, so a user
        // with two months of history is divided by two, never by LOOKBACK_MONTHS.
        // Income rows come back keyed by `income.month`; the decay ages them by distance
        // from the anchor CYCLE, so they are mapped back before being weighed.
        const perCycle = (rows) => {
            const totals = new Map();
            for (const r of rows) if (r.cycle < month) totals.set(r.cycle, (totals.get(r.cycle) || 0) + r.amount);
            return [...totals].map(([key, total]) => ({ month: key, total })).sort((a, b) => a.month.localeCompare(b.month));
        };
        const dayInCycle = (key, date) => Math.max(1, cy.dayIndexIn(cy.resolveCycle(key, settings), date));
        const incomeRows = (varPastRows || []).map(r => {
            const key = cy.cycleKeyOfIncomeMonth(r.month, settings);
            const c = cy.resolveCycle(key, settings);
            // The same rule as incomeDaySql.
            const logged = r.on_date >= c.start && r.on_date < c.end ? r.on_date : null;
            const date = r.counted_on || logged || cy.chargeDateInCycle(c, c.salary_day);
            return {
                cycle: key,
                variable: r.type !== 'fixed',
                key: payerOf(r),
                amount: Number(r.total),
                day: dayInCycle(key, date),
            };
        });
        const incomeHistory = perCycle(incomeRows.filter(r => r.variable));
        const variableRows = spendRows.filter(r => !r.is_fixed);
        // A one-off counts in full in its own cycle and says nothing about a usual one. Its cycle
        // still counts as history, so one that held little else weighs in with what it held.
        const expenseHistory = perCycle(variableRows.map(r => (r.one_off ? { ...r, amount: 0 } : r)));
        const incomeMonths = incomeHistory.length;
        const expenseMonths = expenseHistory.length;
        const variable_avg = fx.decayedMean(incomeHistory, month);
        const variable_expense_avg = fx.decayedMean(expenseHistory, month);

        // Day-of-week shape. dayCounts must come from the same window the totals did, or
        // the rates are not comparable across weekdays.
        const dowTotals = new Array(7).fill(0);
        for (const r of dowRows || []) {
            const i = Number(r.dow);
            if (i >= 0 && i <= 6) dowTotals[i] = Number(r.total);
        }
        const dow_weights = fx.dowWeights(dowTotals, fx.weekdayCounts(lookbackStart, cycle.start));

        const actual_income = fixed_income + variable_actual;
        // Subscriptions are deliberately NOT subtracted here. subscription_total is money
        // still ahead of us this month; current_net_pnl is where the user stands right now,
        // built only from money that has actually moved. Mixing the two also broke the
        // month-vs-month delta on the dashboard: a past month always scores 0 subscriptions,
        // so the current month was penalised by charges that had not happened in either.
        // The forecast below is where subscription_total belongs.
        const current_net_pnl = actual_income - total_expenses - savings_allocation;

        // Smart Forecast. Fixed expenses (rent, utilities) are flat — already paid, won't
        // recur this month — so only variable spend is projected forward, by the
        // credibility blend in forecastMath. Unlike the run-rate this replaced, it needs
        // no minimum-day guard and no special case for zero spend: with S_d = 0 it simply
        // returns the historical expectation, which is the right answer on the 1st.
        // For MTD requests (prev-month comparison anchor), keep projection = actual.
        // A future cycle is day 0 — nothing has happened yet, so the whole cycle is still
        // ahead and both estimators fall through to the historical expectation on their
        // own. A past cycle is fully elapsed and its "projection" is simply its actuals.
        const isFutureCycle = month > currentCycle;
        const isLiveCycle = !isMTD && month >= currentCycle;
        const dayIndex = isFutureCycle
            ? 0
            : (isCurrentCycle ? Math.max(1, cy.dayIndexIn(cycle, todayISO)) : daysInCycle);
        const remaining_share = isLiveCycle
            ? 1 - fx.elapsedShare(dayIndex, cycle.start, daysInCycle, dow_weights)
            : 0;

        let projected_expenses = total_expenses;
        let projected_variable = variable_sum;
        let fixed_ahead = 0;
        if (isLiveCycle) {
            // Charges counted one by one are not a pace, and neither is a purchase made once. Their cycles still count as history,
            // so a cycle that held nothing else weighs in as zero.
            const flexHistory = expenseHistory.map(h => ({
                month: h.month,
                total: h.total - variableRows.reduce((s, r) => s + (r.cycle === h.month && !r.one_off && committed.has(r) ? r.amount : 0), 0),
            }));
            const paidCharges = variableRows
                .filter(r => r.cycle === month && r.date <= todayISO && (r.one_off || committed.has(r)))
                .reduce((s, r) => s + r.amount, 0);
            projected_variable = paidCharges + fx.projectVariableExpenses({
                spentToDate: variable_sum - paidCharges,
                dayIndex,
                days: daysInCycle,
                historicalMean: fx.decayedMean(flexHistory, month),
                monthsWithData: expenseMonths,
                startDate: cycle.start,
                weights: dow_weights,
            });
            projected_expenses = fixed_sum + projected_variable;

            // Rent and bills not paid yet. Without them the forecast, and the daily allowance
            // with it, spent the rent until the day it left. Money received into a fixed
            // category (a loan paid out) says nothing about what it costs.
            fixed_ahead = stillExpected(
                spendRows.filter(r => r.is_fixed && r.amount > 0 && !r.one_off && !committed.has(r)).map(r => ({
                    cycle: r.cycle,
                    key: payeeKey(r.description) && `${r.category}|${payeeKey(r.description)}`,
                    amount: r.amount,
                    day: dayInCycle(r.cycle, r.date),
                })),
                { month, dayIndex, remainingShare: (daysInCycle - dayIndex) / daysInCycle, spread: 3 }
            );
        }
        const commitments_ahead = subscription_total + installments_ahead + loan_payments_ahead + scheduled_ahead + fixed_ahead;

        const projected_income = isLiveCycle
            ? actual_income + stillExpected(incomeRows, {
                month, dayIndex, remainingShare: (daysInCycle - dayIndex) / daysInCycle,
            })
            : actual_income;
        // The forecast is the only place subscription_total belongs — in both branches,
        // so "money still to come out" is never silently dropped by the MTD clamp.
        const forecasted_net_pnl = isMTD
            ? current_net_pnl - commitments_ahead
            : projected_income - projected_expenses - commitments_ahead - savings_allocation;

        // ±1σ on the unspent part of the month only. Suppressed entirely outside the live
        // month: a completed month has no uncertainty left to describe.
        const range = isLiveCycle
            ? fx.forecastRange(forecasted_net_pnl, {
                expenseStdDev: fx.monthlyStdDev(expenseHistory),
                incomeStdDev: fx.monthlyStdDev(incomeHistory),
                remainingShare: remaining_share,
            })
            : { low: null, high: null, sigma: null };

        // What is left per remaining day once everything already committed is off the top,
        // fixed costs still to be paid included.
        const safe = isLiveCycle
            ? fx.safeToSpendPerDay({
                projectedIncome: projected_income,
                spentToDate: total_expenses,
                subscriptionsAhead: commitments_ahead,
                savingsAllocation: savings_allocation,
                dayIndex,
                days: daysInCycle,
            })
            : { per_day: null, headroom: null, days_left: 0 };

        res.json({
            month,
            as_of_day: asOfDay,
            // The period, spelled out. The client draws its date axis and its "days left"
            // from these rather than re-deriving a boundary it would have to keep in sync.
            days_in_cycle: daysInCycle,
            cycle_start: cycle.start,
            cycle_end: cycle.last_day,
            cycle_day: dayIndex,
            income_month: incomeMonth,
            is_mtd: isMTD,
            fixed_income: Math.round(fixed_income * 100) / 100,
            variable_income_actual: Math.round(variable_actual * 100) / 100,
            variable_income_avg: Math.round(variable_avg * 100) / 100,
            total_income_actual: Math.round(actual_income * 100) / 100,
            total_income_projected: Math.round(projected_income * 100) / 100,
            total_expenses: Math.round(total_expenses * 100) / 100,
            fixed_expenses: Math.round(fixed_sum * 100) / 100,
            variable_expenses: Math.round(variable_sum * 100) / 100,
            // The user's usual everyday spend per cycle: the decayed mean of past cycles'
            // variable spend, the same prior the projection blends toward. Unlike the
            // projection it does not move with this cycle's spending, which is what makes it
            // a fair yardstick for "faster than usual".
            variable_expense_avg: Math.round(variable_expense_avg * 100) / 100,
            projected_variable_expenses: Math.round(projected_variable * 100) / 100,
            projected_expenses: Math.round(projected_expenses * 100) / 100,
            subscription_total: Math.round(subscription_total * 100) / 100,
            installments_ahead: Math.round(installments_ahead * 100) / 100,
            // Expense rows already imported with a date still ahead in this cycle.
            scheduled_ahead: Math.round(scheduled_ahead * 100) / 100,
            loan_payments_ahead: Math.round(loan_payments_ahead * 100) / 100,
            // Rent, bills and other fixed costs this cycle usually holds and has not paid yet.
            fixed_ahead: Math.round(fixed_ahead * 100) / 100,
            commitments_ahead: Math.round(commitments_ahead * 100) / 100,
            savings_allocation: Math.round(savings_allocation * 100) / 100,
            current_net_pnl: Math.round(current_net_pnl * 100) / 100,
            forecasted_net_pnl: Math.round(forecasted_net_pnl * 100) / 100,
            // null below two months of history — the UI shows the point estimate alone
            // rather than an interval nobody can stand behind.
            forecast_low: fx.money(range.low),
            forecast_high: fx.money(range.high),
            safe_to_spend_per_day: fx.money(safe.per_day),
            safe_to_spend_headroom: fx.money(safe.headroom),
            days_left: safe.days_left,
            history_months: Math.max(incomeMonths, expenseMonths),
            one_off,
            unconverted_count: unconverted,
            missing_charges,
            subscriptions_due,
        });
    } catch (err) {
        console.error('getPnL error:', err);
        res.status(500).json({ error: 'Failed to calculate P&L' });
    }
};

exports.upsertBudget = async (req, res) => {
    const user_id = req.user.user_id;
    const { category_id, monthly_limit, carry_over } = req.body;
    if (!category_id || monthly_limit == null) {
        return res.status(400).json({ error: 'category_id and monthly_limit required' });
    }
    try {
        if (!await categoryAllowed(category_id, user_id)) return res.status(400).json({ error: 'Invalid category' });
        await db.query(
            `INSERT INTO budgets (user_id, category_id, monthly_limit, carry_over)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE monthly_limit = VALUES(monthly_limit), carry_over = VALUES(carry_over)`,
            [user_id, category_id, Number(monthly_limit), carry_over ? 1 : 0]
        );
        res.json({ success: true });
    } catch (err) {
        console.error('upsertBudget error:', err);
        res.status(500).json({ error: 'Failed to save budget' });
    }
};

exports.loggedDate = loggedDate;

exports.addExpense = async (req, res) => {
    const user_id = req.user.user_id;
    const { amount, currency = 'ILS', description, category_id } = req.body;
    if (amount == null || isNaN(Number(amount)) || Number(amount) <= 0) return res.status(400).json({ error: 'Valid amount required' });
    const date = loggedDate(req.body.date);
    if (date === false) return res.status(400).json({ error: 'Invalid date' });
    try {
        if (!await categoryAllowed(category_id, user_id)) return res.status(400).json({ error: 'Invalid category' });
        // Today keeps the real timestamp. A past day is stored as that date, the same form
        // the bank import writes (bankDateOf), so both land in the same cycle and day.
        const [result] = await db.query(
            'INSERT INTO expenses (user_id, amount, currency, description, category_id, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [user_id, Number(amount), currency, description?.trim() || null, category_id || null, 'web', date || cy.nowForSql()]
        );
        await exchange.settle(user_id, currency);
        res.json({ expense_id: result.insertId });
    } catch (err) {
        console.error('addExpense error:', err);
        res.status(500).json({ error: 'Failed to add expense' });
    }
};

exports.updateExpense = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    const { amount, currency = 'ILS', description, category_id, source, one_off } = req.body;

    // A refund is a negative row, and has to be editable like any other: refusing it left a
    // refund stuck in whatever category it was given.
    if (amount == null || isNaN(Number(amount)) || Number(amount) === 0) {
        return res.status(400).json({ error: 'Valid amount required' });
    }

    // The day is changed only when the client sends one, with the same rules as logging:
    // a past day is stored as that date, today as the current time.
    let extraSql = '';
    const extraArgs = [];
    if (one_off !== undefined) {
        extraSql += ', one_off = ?';
        extraArgs.push(one_off == null ? null : !!one_off);
    }
    if (req.body.date !== undefined) {
        const date = loggedDate(req.body.date);
        if (date === false) return res.status(400).json({ error: 'Invalid date' });
        extraSql += ', created_at = ?';
        extraArgs.push(date || cy.nowForSql());
    }

    try {
        if (!await categoryAllowed(category_id, user_id)) return res.status(400).json({ error: 'Invalid category' });
        const found = await withGoal(user_id, id, (conn) => conn.query(
            `UPDATE expenses SET amount = ?, currency = ?, original_amount = NULL, original_currency = NULL, description = ?, category_id = ?, source = ?${extraSql} WHERE expense_id = ? AND user_id = ?`,
            [Number(amount), currency, description?.trim() || null, category_id || null, source || 'web', ...extraArgs, id, user_id]
        ), Number(amount));
        if (!found) return res.status(404).json({ error: 'Not found' });
        await exchange.settle(user_id, currency);
        res.json({ success: true });
    } catch (err) {
        console.error('updateExpense error:', err);
        res.status(500).json({ error: 'Failed to update expense' });
    }
};

/** The answer to "will this repeat?", without touching anything else on the row. */
exports.setOneOff = async (req, res) => {
    if (typeof req.body.one_off !== 'boolean') return res.status(400).json({ error: 'one_off must be true or false' });
    try {
        const [result] = await db.query(
            'UPDATE expenses SET one_off = ? WHERE expense_id = ? AND user_id = ? AND is_virtual = FALSE',
            [req.body.one_off, req.params.id, req.user.user_id]
        );
        if (!result.affectedRows) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('setOneOff error:', err);
        res.status(500).json({ error: 'Failed to update expense' });
    }
};

/**
 * Changes an expense row and, when it is a deposit to a savings goal, the goal with it. The row
 * is the only record of the deposit, so deleting it alone left the goal holding money that had
 * been taken back. Returns false when the row is not the user's.
 */
async function withGoal(user_id, id, write, amountAfter) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[row] = []] = await conn.query(
            'SELECT amount, goal_id, is_virtual FROM expenses WHERE expense_id = ? AND user_id = ? FOR UPDATE',
            [id, user_id]
        );
        if (!row) {
            await conn.rollback();
            return false;
        }
        await write(conn);
        if (row.goal_id && Number(row.is_virtual)) {
            await conn.query(
                'UPDATE savings_goals SET saved_amount = GREATEST(0, saved_amount + ?) WHERE goal_id = ? AND user_id = ?',
                [amountAfter - Number(row.amount), row.goal_id, user_id]
            );
        }
        await conn.commit();
        return true;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

exports.deleteExpense = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    try {
        const found = await withGoal(user_id, id, (conn) => conn.query(
            'DELETE FROM expenses WHERE expense_id = ? AND user_id = ?',
            [id, user_id]
        ), 0);
        if (!found) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('deleteExpense error:', err);
        res.status(500).json({ error: 'Failed to delete expense' });
    }
};

exports.getCategories = async (req, res) => {
    const user_id = req.user.user_id;
    try {
        const [rows] = await db.query(
            'SELECT category_id, name, is_base FROM categories WHERE user_id IS NULL OR user_id = ? ORDER BY is_base DESC, name',
            [user_id]
        );
        res.json(rows);
    } catch (err) {
        console.error('getCategories error:', err);
        res.status(500).json({ error: 'Failed to fetch categories' });
    }
};

exports.addCategory = async (req, res) => {
    const user_id = req.user.user_id;
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name is required' });
    try {
        const [existing] = await db.query(
            'SELECT 1 FROM categories WHERE (user_id IS NULL OR user_id = ?) AND LOWER(name) = LOWER(?) LIMIT 1',
            [user_id, name.trim()]
        );
        if (existing.length > 0) return res.status(400).json({ error: 'Category already exists' });
        const [result] = await db.query(
            'INSERT INTO categories (user_id, name, is_base) VALUES (?, ?, FALSE)',
            [user_id, name.trim()]
        );
        res.json({ category_id: result.insertId });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: 'Category already exists' });
        console.error('addCategory error:', err);
        res.status(500).json({ error: 'Failed to add category' });
    }
};
