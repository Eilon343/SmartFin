/**
 * Card settlements on a bank account.
 *
 * A current account shows one lump per card per month, while the card connection shows the
 * purchases behind it. Counting both doubles the spending, and dropping the lump when the
 * purchases are NOT all there loses money without a trace. So a settlement is measured against
 * what the card feed really delivered:
 *
 *   the feed covers the whole billing period     → the lump is left out
 *   the feed starts later, or the card is not
 *   connected                                    → the lump stays: it is the only record
 *   the feed covers part of it                   → only the uncovered part stays
 *
 * Every call decides again from the stored rows, in both directions, so a card that breaks,
 * recovers, or is connected late ends in the same place as one that worked all along.
 */
const db = require('../config/db');
const cy = require('./cycle');

const CARD_SETTLEMENT_PATTERNS = [
    { companyId: 'isracard', pattern: /ישראכרט|isracard/i },
    // A Leumi debit card is issued by MAX, and each swipe posts to the Leumi account on its
    // own ("לאומי דביט", plus the monthly "דמי כרטיס דביט") as well as to the MAX feed with
    // the real merchant. Per purchase rather than a monthly lump, but the same duplicate.
    { companyId: 'max', pattern: /מקס איט|max it|לאומי קארד|לאומי דביט|דמי כרטיס דביט/i },
    // "כאל" must stand alone — it is a substring of ordinary words like מיכאל,
    // and a false match here silently deletes a real transaction.
    // Leumi shows the monthly Cal debit as "כרטיסי אשראי-י" (Cal's legal name, כרטיסי
    // אשראי לישראל, cut short by the bank's direct-debit label). It was not matched, so on
    // a real Leumi + Cal account every Cal purchase was counted twice — once per swipe
    // from the card feed and again as the ~₪2,000 lump on the 10th. Anchored to the whole
    // description so an unrelated row that merely mentions credit cards is not skipped.
    { companyId: 'visaCal', pattern: /ויזה כאל|כ\.א\.ל|(?<![א-ת])כאל(?![א-ת])|כרטיסי אשראי לישראל|^\s*כרטיסי אשראי(-י)?\s*$/i },
    { companyId: 'amex', pattern: /אמריקן אקספרס|american express|amex/i },
];
const DEBIT_PATTERN = /דביט/;

// A purchase can be billed up to about six weeks after it was made.
const BILLING_REACH_DAYS = 45;
const BILLED_WITHIN_DAYS = 3; // the bank may post the debit a few days off the billing date
const STALE_AFTER_DAYS = 2;

const cents = (n) => Math.round(n * 100) / 100;

function settlementIssuerOf(description) {
    const match = CARD_SETTLEMENT_PATTERNS.find((p) => p.pattern.test(description || ''));
    return match ? match.companyId : null;
}

/**
 * How much of each settlement must stay in the books. Pure.
 *
 * @param {Array<{id, date, amount, description}>} rows one issuer's settlements; amount is
 *        spending, so a debit is positive
 * @param {{start: string|null, lastGood: string|null, billed: Array<{on, amount}>, orphans: string[]}} feed
 *        start     date of the earliest purchase known from the card
 *        lastGood  date of the last successful card sync
 *        billed    purchases with the date the issuer charges them
 *        orphans   dates of card purchases whose connection is gone and cannot be traced
 * @returns {Map<id, number|null>} the amount to keep; 0 leaves the row out, null changes nothing
 */
function amountsToKeep(rows, feed) {
    const keep = new Map();
    const partial = new Map(); // date → rows
    for (const r of rows) {
        if (!feed.start || r.date < feed.start) {
            const traced = !feed.orphans.some((d) => d <= r.date && d >= cy.addDays(r.date, -BILLING_REACH_DAYS));
            keep.set(r.id, traced ? r.amount : null);
            continue;
        }
        const healthy = feed.lastGood && feed.lastGood >= cy.addDays(r.date, -STALE_AFTER_DAYS);
        const reach = DEBIT_PATTERN.test(r.description || '') ? 0 : BILLING_REACH_DAYS;
        if (reach === 0) keep.set(r.id, healthy ? 0 : r.amount);
        else if (healthy && feed.start <= cy.addDays(r.date, -reach)) keep.set(r.id, 0);
        else if (!partial.has(r.date)) partial.set(r.date, [r]);
        else partial.get(r.date).push(r);
    }
    for (const [date, group] of partial) {
        // Without billing dates the overlap cannot be measured, and the purchases are there.
        if (!feed.billed.length) { group.forEach((r) => keep.set(r.id, 0)); continue; }
        let covered = feed.billed
            .filter((b) => Math.abs(cy.daysBetween(b.on, date)) <= BILLED_WITHIN_DAYS)
            .reduce((s, b) => s + b.amount, 0);
        const total = group.reduce((s, r) => s + r.amount, 0);
        if (total - covered <= Math.max(5, total * 0.02)) covered = total;
        for (const r of group) {
            const taken = Math.min(Math.max(covered, 0), Math.max(r.amount, 0));
            covered -= taken;
            keep.set(r.id, cents(r.amount - taken));
        }
    }
    return keep;
}

const day = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
// The scraper gives the billing date as Israeli midnight in UTC, 21:00 or 22:00 the day before.
const BILLED_ON_SQL = "DATE(ADDTIME(STR_TO_DATE(LEFT(JSON_UNQUOTE(JSON_EXTRACT(t.raw_json, '$.processedDate')), 19), '%Y-%m-%dT%H:%i:%s'), '03:00:00'))";

// A purchase abroad is reported in its own currency, and billed in shekels.
const SHEKELS_SQL = "IF(t.currency IN ('ILS', 'NIS', '₪'), t.charged_amount, COALESCE(-e.amount, t.charged_amount))";

async function loadFeed(userId, companyId) {
    const [bought] = await db.query(
        `SELECT ${day('t.txn_date')} AS date, ${day(BILLED_ON_SQL)} AS billed_on, -${SHEKELS_SQL} AS amount
         FROM bank_transactions_raw t JOIN bank_connections c ON c.id = t.bank_connection_id
         LEFT JOIN expenses e ON e.expense_id = t.expense_id
         WHERE t.user_id = ? AND c.company_id = ? AND t.status = 'completed'
         UNION ALL
         SELECT ${day('h.txn_date')}, ${day('h.billed_on')}, -h.amount FROM bank_import_history h
         WHERE h.user_id = ? AND h.company_id = ? AND NOT EXISTS (
             SELECT 1 FROM bank_transactions_raw t JOIN bank_connections c ON c.id = t.bank_connection_id
             WHERE t.user_id = h.user_id AND c.company_id = h.company_id AND t.external_hash = h.external_hash)`,
        [userId, companyId, userId, companyId]
    );
    const [[last] = []] = await db.query(
        `SELECT ${day('MAX(at)')} AS last_good FROM (
             SELECT last_sync_at AS at FROM bank_connections WHERE user_id = ? AND company_id = ?
             UNION ALL
             SELECT archived_at FROM bank_import_history WHERE user_id = ? AND company_id = ?) x`,
        [userId, companyId, userId, companyId]
    );
    const [orphans] = await db.query(
        `SELECT DISTINCT ${day('e.created_at')} AS date FROM expenses e
         LEFT JOIN bank_transactions_raw t ON t.expense_id = e.expense_id
         LEFT JOIN bank_import_history h ON h.expense_id = e.expense_id
         WHERE e.user_id = ? AND e.source = 'bank_sync' AND t.id IS NULL AND h.id IS NULL`,
        [userId]
    );
    const rows = bought || [];
    return {
        start: rows.map((r) => r.date).sort()[0] || null,
        lastGood: last?.last_good || null,
        billed: rows.filter((r) => r.billed_on).map((r) => ({ on: r.billed_on, amount: Number(r.amount) })),
        orphans: (orphans || []).map((r) => r.date),
    };
}

/** Takes an imported row out of the books, keeping the bank's own record of it. */
async function retire(row, reason) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        // Unlink before deleting — bank_transactions_raw.expense_id/income_id are FKs.
        await conn.query(
            "UPDATE bank_transactions_raw SET import_status='skipped', skip_reason=?, expense_id=NULL, income_id=NULL WHERE id=?",
            [reason, row.id]
        );
        if (row.expense_id) await conn.query('DELETE FROM expenses WHERE expense_id = ?', [row.expense_id]);
        if (row.income_id) await conn.query('DELETE FROM income WHERE income_id = ?', [row.income_id]);
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

async function restore(row, amount) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [ins] = await conn.query(
            `INSERT INTO expenses (user_id, amount, currency, description, category_id, source, created_at)
             VALUES (?, ?, 'ILS', ?, NULL, 'bank_sync', ?)`,
            [row.user_id, amount, row.description, row.date]
        );
        await conn.query(
            "UPDATE bank_transactions_raw SET import_status='imported', skip_reason=NULL, expense_id=? WHERE id=?",
            [ins.insertId, row.id]
        );
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

/** Brings every settlement of one card in line with what the card feed covers. */
async function reconcileSettlements(userId, companyId) {
    if (!CARD_SETTLEMENT_PATTERNS.some((p) => p.companyId === companyId)) return 0;
    const [all] = await db.query(
        `SELECT t.id, t.user_id, t.description, t.charged_amount, t.import_status, t.expense_id, t.income_id,
                ${day('t.txn_date')} AS date, e.amount AS booked
         FROM bank_transactions_raw t
         JOIN bank_connections c ON c.id = t.bank_connection_id
         LEFT JOIN expenses e ON e.expense_id = t.expense_id
         WHERE t.user_id = ? AND c.company_id <> ? AND t.status = 'completed'
           AND t.import_status IN ('imported', 'skipped')`,
        [userId, companyId]
    );
    const rows = (all || []).filter((r) => settlementIssuerOf(r.description) === companyId);
    if (rows.length === 0) return 0;

    const feed = await loadFeed(userId, companyId);
    const keep = amountsToKeep(
        rows.map((r) => ({ id: r.id, date: r.date, amount: -Number(r.charged_amount), description: r.description })),
        feed
    );
    let changed = 0;
    for (const r of rows) {
        const amount = keep.get(r.id);
        if (amount == null) continue;
        const linked = r.expense_id || r.income_id;
        if (r.import_status === 'imported') {
            if (!linked) continue; // the user deleted it
            if (amount === 0) await retire(r, 'card_settlement');
            else if (r.expense_id && amount < -Number(r.charged_amount) && amount !== Number(r.booked)) {
                await db.query('UPDATE expenses SET amount = ? WHERE expense_id = ?', [amount, r.expense_id]);
            } else continue;
        } else if (amount !== 0) await restore(r, amount);
        else continue;
        changed++;
    }
    if (changed) console.log(`Settlements: ${changed} ${companyId} row(s) brought in line with the card for user ${userId}`);
    return changed;
}

module.exports = {
    CARD_SETTLEMENT_PATTERNS, BILLED_ON_SQL, SHEKELS_SQL, settlementIssuerOf, amountsToKeep, reconcileSettlements, retire,
};
