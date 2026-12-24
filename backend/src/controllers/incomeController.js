const db = require('../config/db');
const cy = require('../services/cycle');
const exchange = require('../services/exchange');
const incomeCycles = require('../services/incomeCycles');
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
