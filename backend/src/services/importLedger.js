/**
 * Recognising a bank transaction that is already in the books.
 *
 * A transaction's identity is its content (hashTxn in bankSyncScheduler). That holds as long as
 * the bank keeps describing it the same way and the connection stays, and neither is certain:
 * reconnecting starts from an empty staging table, and an issuer may correct an amount or a
 * date when a charge settles. Either way the row looked new, and was imported a second time.
 */
const db = require('../config/db');
const cy = require('./cycle');
const { BILLED_ON_SQL, SHEKELS_SQL } = require('./settlements');

const REVISED_WITHIN_DAYS = 5;
const REVISED_WITHIN_SHARE = 0.1;

/** Remembers what a connection imported, for the day the same account is connected again. */
async function archiveConnection(conn, connectionId) {
    await conn.query(
        `INSERT INTO bank_import_history (user_id, company_id, external_hash, txn_date, billed_on, amount, expense_id, income_id)
         SELECT t.user_id, c.company_id, t.external_hash, t.txn_date, ${BILLED_ON_SQL}, ${SHEKELS_SQL}, t.expense_id, t.income_id
         FROM bank_transactions_raw t JOIN bank_connections c ON c.id = t.bank_connection_id
         LEFT JOIN expenses e ON e.expense_id = t.expense_id
         WHERE t.bank_connection_id = ? AND t.import_status = 'imported'
         ON DUPLICATE KEY UPDATE expense_id = VALUES(expense_id), income_id = VALUES(income_id), archived_at = NOW()`,
        [connectionId]
    );
}

/** hash → { expense_id, income_id } for everything this account imported before. */
async function loadHistory(userId, companyId) {
    const [rows] = await db.query(
        'SELECT external_hash, expense_id, income_id FROM bank_import_history WHERE user_id = ? AND company_id = ?',
        [userId, companyId]
    );
    return new Map((rows || []).map((r) => [r.external_hash, r]));
}

/**
 * Pairs new rows with stored ones they replace. Pure.
 *
 * A replacement needs both sides: a stored row the bank no longer returns although its date was
 * asked for, and a new row like it. Two equal purchases are both still in the feed, so neither
 * has gone missing and they are never taken for one.
 *
 * @param {Array<{account, date, amount, description}>} fresh
 * @param {Array<{account, date, amount, description}>} missing
 * @returns {Map<fresh, missing>}
 */
function matchRevisions(fresh, missing) {
    const out = new Map();
    const free = new Set(missing);
    for (const f of fresh) {
        const match = [...free]
            .filter((m) => {
                if (m.account !== f.account || Math.sign(m.amount) !== Math.sign(f.amount)) return false;
                const days = Math.abs(cy.daysBetween(m.date, f.date));
                if (days === 0 && m.amount === f.amount) return true; // only the wording changed
                return m.description === f.description && days <= REVISED_WITHIN_DAYS
                    && Math.abs(m.amount - f.amount) <= REVISED_WITHIN_SHARE * Math.abs(m.amount);
            })
            .sort((a, b) => Math.abs(a.amount - f.amount) - Math.abs(b.amount - f.amount)
                || Math.abs(cy.daysBetween(a.date, f.date)) - Math.abs(cy.daysBetween(b.date, f.date)))[0];
        if (!match) continue;
        free.delete(match);
        out.set(f, match);
    }
    return out;
}

/**
 * A row imported by a connection that was removed before bank_import_history existed: it is in
 * the books, marked as the bank's, and belongs to no staged transaction.
 */
async function findOrphan(table, { userId, date, description, amount }) {
    const pk = table === 'income' ? 'income_id' : 'expense_id';
    const from = table === 'income' ? "e.source = 'Bank Sync'" : "e.source = 'bank_sync'";
    const [[row] = []] = await db.query(
        `SELECT e.${pk} AS id FROM ${table} e
         LEFT JOIN bank_transactions_raw t ON t.${pk} = e.${pk}
         LEFT JOIN bank_import_history h ON h.${pk} = e.${pk}
         WHERE e.user_id = ? AND ${from} AND t.id IS NULL AND h.id IS NULL
           AND DATE(e.created_at) = ? AND e.description <=> ? AND (e.amount = ? OR e.original_amount = ?)
         ORDER BY e.${pk} LIMIT 1`,
        [userId, date, description ?? null, amount, amount]
    );
    return row ? row.id : null;
}

/**
 * Pairs rows a removed connection left behind with their second copies, imported when the same
 * account was connected again before bank_import_history existed. Pure, one to one: two equal
 * purchases leave two rows and get two copies, and both stay.
 *
 * @param {Array<{id, date, description, amount, staged}>} rows staged: a bank row points at it
 * @returns {Array<[left, copy]>} ids
 */
function pairCopies(rows) {
    const copies = new Map();
    const keyOf = (r) => `${r.date}|${Number(r.amount)}|${r.original_currency || ''}|${r.description}`;
    for (const r of rows.filter((x) => Number(x.staged))) copies.set(keyOf(r), [...(copies.get(keyOf(r)) || []), r.id]);
    const pairs = [];
    for (const r of rows.filter((x) => !Number(x.staged))) {
        const copy = copies.get(keyOf(r))?.shift();
        if (copy) pairs.push([r.id, copy]);
    }
    return pairs;
}

/** A repayment counted against a loan twice: the second one is taken back. */
async function takeBackLoanPayment(conn, left, copy) {
    const [[twice] = []] = await conn.query('SELECT loan_id, principal, paid_on FROM loan_payments WHERE expense_id = ?', [copy]);
    if (!twice) return;
    const [[first] = []] = await conn.query('SELECT loan_id FROM loan_payments WHERE expense_id = ?', [left]);
    if (!first) {
        await conn.query('UPDATE loan_payments SET expense_id = ? WHERE expense_id = ?', [left, copy]);
        return;
    }
    // A balance the user has typed in since is already right.
    await conn.query(
        `UPDATE loans SET outstanding_balance = outstanding_balance + ?, remaining_payments = remaining_payments + 1
         WHERE loan_id = ? AND (balance_updated_at IS NULL OR balance_updated_at < ?)`,
        [twice.principal, twice.loan_id, twice.paid_on]
    );
    await conn.query('DELETE FROM loan_payments WHERE expense_id = ?', [copy]);
}

/**
 * Removes the second copies. The first row stays, with whatever the user did to it, and takes
 * over the bank row. One changed by hand no longer matches and is left alone.
 */
async function removeCopies(userId) {
    let removed = 0;
    for (const [table, pk, from] of [['expenses', 'expense_id', "e.source = 'bank_sync'"], ['income', 'income_id', "e.source = 'Bank Sync'"]]) {
        const [rows] = await db.query(
            `SELECT e.${pk} AS id, DATE_FORMAT(e.created_at, '%Y-%m-%d') AS date, e.description, e.original_currency,
                    COALESCE(e.original_amount, e.amount) AS amount, t.id IS NOT NULL AS staged
             FROM ${table} e
             LEFT JOIN bank_transactions_raw t ON t.${pk} = e.${pk}
             LEFT JOIN bank_import_history h ON h.${pk} = e.${pk}
             WHERE e.user_id = ? AND ${from} AND h.id IS NULL ORDER BY e.${pk}`,
            [userId]
        );
        for (const [left, copy] of pairCopies(rows || [])) {
            const conn = await db.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query(`UPDATE bank_transactions_raw SET ${pk} = ? WHERE ${pk} = ?`, [left, copy]);
                if (table === 'expenses') await takeBackLoanPayment(conn, left, copy);
                await conn.query(`DELETE FROM ${table} WHERE ${pk} = ? AND user_id = ?`, [copy, userId]);
                await conn.commit();
                removed++;
            } catch (err) {
                await conn.rollback();
                throw err;
            } finally {
                conn.release();
            }
        }
    }
    if (removed) console.log(`Reconnected accounts: ${removed} second copies removed for user ${userId}`);
    return removed;
}

module.exports = { pairCopies, removeCopies, archiveConnection, loadHistory, matchRevisions, findOrphan };
