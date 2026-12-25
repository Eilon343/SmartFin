const db = require('../config/db');
const cy = require('../services/cycle');
const loansController = require('./loansController');
const { unusualIncome, unusualExpenses, HISTORY_DAYS, ASK_DAYS } = require('../services/unusual');

/**
 * What the app cannot tell on its own and asks about: a large payment that may be a loan, a large
 * purchase that will not repeat, a debit that looks like a loan's repayment. An answer is stored
 * on the row itself, so it is asked once.
 */
exports.getReview = async (req, res) => {
    const user_id = req.user.user_id;
    const today = cy.todayISO();
    const since = cy.addDays(today, -HISTORY_DAYS);
    const range = { from: cy.addDays(today, -ASK_DAYS), today };
    try {
        const [[income], [expenses], repayments] = await Promise.all([
            db.query(
                `SELECT income_id AS id, source, description, amount, confirmed, DATE_FORMAT(created_at, '%Y-%m-%d') AS date
                 FROM income WHERE user_id = ? AND created_at >= ? ORDER BY created_at DESC`,
                [user_id, since]
            ),
            db.query(
                `SELECT e.expense_id AS id, e.description, e.amount, e.one_off, c.name AS category,
                        COALESCE(c.is_fixed, FALSE) AS is_fixed, DATE_FORMAT(e.created_at, '%Y-%m-%d') AS date,
                        EXISTS (SELECT 1 FROM installment_plans p
                                WHERE p.user_id = e.user_id AND p.merchant = TRIM(e.description)) AS installment
                 FROM expenses e LEFT JOIN categories c ON c.category_id = e.category_id
                 WHERE e.user_id = ? AND e.is_virtual = FALSE AND e.created_at >= ? ORDER BY e.created_at DESC`,
                [user_id, since]
            ),
            loansController.suggestedRepayments(user_id),
        ]);
        const num = (rows) => (rows || []).map((r) => ({ ...r, amount: Number(r.amount) }));
        const shape = (kind) => (r) => ({ kind, id: r.id, description: r.description, amount: r.amount, date: r.date, category: r.category || null });
        res.json({
            questions: [
                ...unusualIncome(num(income), range).map(shape('income')),
                ...unusualExpenses(num(expenses), range).map(shape('expense')),
                ...repayments.map((r) => ({
                    kind: 'repayment', id: r.loan_id, description: r.description, amount: r.last_amount, date: r.last_date,
                    lender: r.lender, match_key: r.match_key,
                })),
            ],
        });
    } catch (err) {
        console.error('getReview error:', err);
        res.status(500).json({ error: 'Failed to look for unusual amounts' });
    }
};
