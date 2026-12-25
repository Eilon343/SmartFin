const db = require('../config/db');
const cy = require('../services/cycle');
const exchange = require('../services/exchange');
const incomeCycles = require('../services/incomeCycles');
const loans = require('./loansController');
const { moveToLoans } = require('../services/loanPayout');
const { loggedDate } = require('../utils/loggedDate');

/**
 * `income.month` is the month a salary is TAGGED with, which is not the same thing as the
 * financial cycle it funds — a salary paid on the 5th arrives near the end of a cycle
 * anchored on the 10th. `?month=` names a cycle, exactly as it does everywhere else, and
 * cycle.incomeMonthOf translates it into the row key.
 *
 * A write says either which day the money arrived (`date`), and the cycle follows from it, or
 * which month it is for (`month`), and that tag is kept as given.
 */
exports.getIncome = async (req, res) => {
    const user_id = req.user.user_id;
    const month = req.query.month || cy.currentCycleKey(req.cycleSettings);
    if (month && !/^\d{4}-\d{2}$/.test(month)) {
        return res.status(400).json({ error: 'Invalid month format. Expected YYYY-MM.' });
    }
    try {
        const [rows] = await db.query(
            'SELECT * FROM income WHERE user_id = ? AND month = ? ORDER BY created_at DESC',
            [user_id, cy.incomeMonthOf(month, req.cycleSettings)]
        );
        res.json(rows.map(r => ({ ...r, amount: Number(r.amount) })));
    } catch (err) {
        console.error('getIncome error:', err);
        res.status(500).json({ error: 'Failed to fetch income' });
    }
};

exports.addIncome = async (req, res) => {
    const user_id = req.user.user_id;
    const { source, amount, type, currency, description, date } = req.body;
    if (date != null && loggedDate(date) === false) return res.status(400).json({ error: 'Invalid date' });
    const month = date ? cy.incomeMonthOf(cy.cycleKeyOfDate(date, req.cycleSettings), req.cycleSettings) : req.body.month;
    if (!source || amount == null || isNaN(Number(amount)) || Number(amount) <= 0) {
        return res.status(400).json({ error: 'source and a valid positive amount are required' });
    }
    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
        return res.status(400).json({ error: 'month is required and must be in YYYY-MM format' });
    }
    if (type && type !== 'fixed' && type !== 'variable') {
        return res.status(400).json({ error: 'type must be "fixed" or "variable"' });
    }
    try {
        const [result] = await db.query(
            'INSERT INTO income (user_id, source, amount, currency, type, month, description, created_at, counted_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [user_id, source, Number(amount), currency || 'ILS', type || 'fixed', month, description || null,
                (date && loggedDate(date)) || cy.nowForSql(), date || null]
        );
        if (date) await incomeCycles.refreshUser(user_id, req.cycleSettings);
        await exchange.settle(user_id, currency);
        res.json({ income_id: result.insertId });
    } catch (err) {
        console.error('addIncome error:', err);
        res.status(500).json({ error: 'Failed to add income' });
    }
};

exports.updateIncome = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    const { source, amount, type, month, currency, description } = req.body;
    
    if (!source || amount == null || isNaN(Number(amount)) || Number(amount) <= 0 || !month) {
        return res.status(400).json({ error: 'source, amount (must be positive), and month are required' });
    }
    
    try {
        const [result] = await db.query(
            'UPDATE income SET source = ?, amount = ?, currency = ?, original_amount = NULL, original_currency = NULL, type = ?, counted_on = IF(month = ?, counted_on, NULL), month = ?, description = ? WHERE income_id = ? AND user_id = ?',
            [source, Number(amount), currency || 'ILS', type || 'fixed', month, month, description || null, id, user_id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
        await exchange.settle(user_id, currency);
        res.json({ success: true });
    } catch (err) {
        console.error('updateIncome error:', err);
        res.status(500).json({ error: 'Failed to update income' });
    }
};

exports.deleteIncome = async (req, res) => {
    const user_id = req.user.user_id;
    const { id } = req.params;
    try {
        const [result] = await db.query('DELETE FROM income WHERE income_id = ? AND user_id = ?', [id, user_id]);
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('deleteIncome error:', err);
        res.status(500).json({ error: 'Failed to delete income' });
    }
};

/** Runs `work(conn, row)` on one of the user's income rows, in a transaction. False = not theirs. */
async function withIncome(user_id, id, work) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[row] = []] = await conn.query('SELECT * FROM income WHERE income_id = ? AND user_id = ? FOR UPDATE', [id, user_id]);
        if (!row) {
            await conn.rollback();
            return false;
        }
        const result = await work(conn, row);
        await conn.commit();
        return result || true;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

/** The user says an unusual payment really is income. */
exports.confirmIncome = async (req, res) => {
    try {
        const found = await withIncome(req.user.user_id, req.params.id, (conn, row) =>
            conn.query('UPDATE income SET confirmed = TRUE WHERE income_id = ?', [row.income_id]).then(() => true));
        if (!found) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('confirmIncome error:', err);
        res.status(500).json({ error: 'Failed to update income' });
    }
};

/**
 * The payment was a loan: it leaves income, offsets spending, and is owed. The body holds the
 * loan's details, all optional, or `loan_id` for one the user has already entered.
 */
exports.markAsLoan = async (req, res) => {
    const user_id = req.user.user_id;
    const { loan_id, ...body } = req.body || {};
    // Checked on their own first; what is missing is filled in from the payment itself.
    const { errors } = loans.validateLoan(body, { partial: true });
    if (errors.length) return res.status(400).json({ error: errors.join('; ') });
    try {
        const done = await withIncome(user_id, req.params.id, async (conn, row) => {
            let id = null;
            if (loan_id) {
                const [[own] = []] = await conn.query('SELECT loan_id FROM loans WHERE loan_id = ? AND user_id = ? AND active = TRUE', [loan_id, user_id]);
                if (!own) return { missing: true };
                id = own.loan_id;
            } else {
                const { values } = loans.validateLoan({
                    ...body,
                    lender: body.lender || row.description || row.source,
                    original_amount: body.original_amount ?? Number(row.amount),
                    outstanding_balance: body.outstanding_balance ?? Number(row.amount),
                    monthly_payment: body.monthly_payment ?? 0,
                });
                id = await loans.insertLoan(conn, user_id, values);
            }
            return { loan_id: id, expense_id: await moveToLoans(conn, row) };
        });
        if (!done) return res.status(404).json({ error: 'Not found' });
        if (done.missing) return res.status(404).json({ error: 'Loan not found' });
        res.json(done);
    } catch (err) {
        console.error('markAsLoan error:', err);
        res.status(500).json({ error: 'Failed to record the loan' });
    }
};

/**
 * The payment was the user's own money coming back from savings. It leaves income; the bank's
 * row stays, marked, so it is listed with what the totals leave out and is not imported again.
 */
exports.markAsWithdrawal = async (req, res) => {
    try {
        const found = await withIncome(req.user.user_id, req.params.id, async (conn, row) => {
            await conn.query("UPDATE bank_transactions_raw SET income_id = NULL, skip_reason = 'savings_withdrawal' WHERE income_id = ?", [row.income_id]);
            await conn.query('DELETE FROM income WHERE income_id = ?', [row.income_id]);
        });
        if (!found) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (err) {
        console.error('markAsWithdrawal error:', err);
        res.status(500).json({ error: 'Failed to update income' });
    }
};

// Returns fixed income for the month plus averaged variable income (past 3 months).
exports.getIncomeSummary = async (req, res) => {
    const user_id = req.user.user_id;
    const month = req.query.month || cy.currentCycleKey(req.cycleSettings);
    if (month && !/^\d{4}-\d{2}$/.test(month)) {
        return res.status(400).json({ error: 'Invalid month format. Expected YYYY-MM.' });
    }

    try {
        const incomeMonth = cy.incomeMonthOf(month, req.cycleSettings);
        const [fixedRows] = await db.query(
            "SELECT source, SUM(amount) AS amount FROM income WHERE user_id = ? AND type = 'fixed' AND month = ? GROUP BY source",
            [user_id, incomeMonth]
        );

        const [varRows] = await db.query(
            "SELECT source, SUM(amount) AS amount " +
            "FROM income WHERE user_id = ? AND type = 'variable' AND month = ? GROUP BY source",
            [user_id, incomeMonth]
        );

        const variableActual = varRows.map(r => ({
            source: r.source,
            amount: Number(r.amount),
            type: 'variable',
            averaged: false,
        }));

        const fixedTotal = fixedRows.reduce((s, r) => s + Number(r.amount), 0);
        const variableTotal = variableActual.reduce((s, r) => s + r.amount, 0);

        res.json({
            month,
            income_month: incomeMonth,
            fixed: fixedRows.map(r => ({ source: r.source, amount: Number(r.amount), type: 'fixed' })),
            variable: variableActual,
            fixed_total: Math.round(fixedTotal * 100) / 100,
            variable_total: Math.round(variableTotal * 100) / 100,
            total: Math.round((fixedTotal + variableTotal) * 100) / 100,
        });
    } catch (err) {
        console.error('getIncomeSummary error:', err);
        res.status(500).json({ error: 'Failed to fetch income summary' });
    }
};
