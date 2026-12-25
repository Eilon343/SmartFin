const db = require('../config/db');
const cy = require('../services/cycle');
const { settlementIssuerOf } = require('../services/settlements');

/**
 * Everything that makes the totals incomplete, or that was left out of them on purpose.
 *
 * Each of these used to be visible in the server log at most. A total with a transaction
 * missing looks exactly like a correct one, so the app has to be the one to say it.
 */
const STALE_HOURS = 48;
const LEFT_OUT_DAYS = 90;
const LEFT_OUT_LIMIT = 100;

exports.getDataHealth = async (req, res) => {
    const user_id = req.user.user_id;
    try {
        const [[foreignRows], [failedRows], [connections], [leftOut]] = await Promise.all([
            db.query(
                `SELECT 'expense' AS kind, expense_id AS id, description, original_amount, original_currency, created_at
                 FROM expenses WHERE user_id = ? AND amount = 0 AND original_amount <> 0
                 UNION ALL
                 SELECT 'income', income_id, COALESCE(description, source), original_amount, original_currency, created_at
                 FROM income WHERE user_id = ? AND amount = 0 AND original_amount <> 0
                 ORDER BY created_at DESC`,
                [user_id, user_id]
            ),
            db.query(
                "SELECT COUNT(*) AS n FROM bank_transactions_raw WHERE user_id = ? AND import_status = 'failed'",
                [user_id]
            ),
            db.query(
                `SELECT COALESCE(display_name, company_id) AS name, status, last_sync_at, created_at
                 FROM bank_connections WHERE user_id = ? AND status <> 'disabled'`,
                [user_id]
            ),
            db.query(
                `SELECT id, DATE_FORMAT(txn_date, '%Y-%m-%d') AS date, description, charged_amount, skip_reason
                 FROM bank_transactions_raw
                 WHERE user_id = ? AND (import_status = 'skipped' OR skip_reason = 'savings_withdrawal') AND txn_date >= ?
                 ORDER BY txn_date DESC, id DESC LIMIT ${LEFT_OUT_LIMIT}`,
                [user_id, cy.addDays(cy.todayISO(), -LEFT_OUT_DAYS)]
            ),
        ]);
        const cutoff = Date.now() - STALE_HOURS * 60 * 60 * 1000;
        res.json({
            unconverted: (foreignRows || []).map((r) => ({ ...r, original_amount: Number(r.original_amount) })),
            failed_imports: Number(failedRows?.[0]?.n) || 0,
            stale_connections: (connections || [])
                // One still waiting for its first sync is new until it has had two days.
                .filter((c) => c.status === 'invalid_credentials' || new Date(c.last_sync_at || c.created_at).getTime() < cutoff)
                .map((c) => ({ name: c.name, last_sync_at: c.last_sync_at })),
            left_out: (leftOut || []).map((r) => ({
                id: r.id,
                date: r.date,
                description: r.description,
                amount: Number(r.charged_amount),
                // Rows skipped before the reason was stored were all settlements.
                reason: r.skip_reason || (settlementIssuerOf(r.description) ? 'card_settlement' : 'own_transfer'),
            })),
        });
    } catch (err) {
        console.error('getDataHealth error:', err);
        res.status(500).json({ error: 'Failed to check the data' });
    }
};
