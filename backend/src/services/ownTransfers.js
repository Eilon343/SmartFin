/**
 * Money moved between the user's own pockets is neither income nor spending.
 *
 * Opening a deposit, cashing one in and moving money to or from a savings account change where
 * the money is, not how much there is. Booked as income, a ₪20,000 deposit coming back looked
 * like the best month of the year, and raised every income forecast after it.
 */
const db = require('../config/db');
const cy = require('./cycle');
const bankCompanies = require('../config/bankCompanies');
const { retire } = require('./settlements');

const ACCOUNT = String.raw`(?:פי?קדון|פיקדונות|פק["״]?[מם](?![א-ת])|פר["״]י(?![א-ת])|חי?סכון)`;
const MOVE = String.raw`(?:פדיון|פדית|פי?רעון|הפקדה|הפקדת|משיכה|משיכת|העברה|העברת|חידוש|שבירת|סגירת|פתיחת|זיכוי|חיוב)`;
const DEPOSIT = new RegExp(`${MOVE}[^0-9]{0,15}${ACCOUNT}`);
const SECURITIES = /(?:קני[יה]ת|קניה|רכישת|מכירת|מכירה)\s*(?:של\s*)?(?:ני["״]?ע|ניירות ערך|מניות|אג["״]?ח|קרן כספית|מק["״]?מ)/;
// Interest is earned, and the state's savings plan for a child is not the user's own account.
const NOT_OWN = /רי?בית|לכל ילד|עמל/;

function isOwnTransfer(description) {
    const d = description || '';
    return (DEPOSIT.test(d) || SECURITIES.test(d)) && !NOT_OWN.test(d);
}

const TRANSFER = /העבר|transfer|זה["״]ב|מס["״]ב/i;
const TO_A_PERSON = /BIT|ביט(?![א-ת])|PAYBOX|פייבוקס/i;
const PAIR_DAYS = 3;

/**
 * Two halves of one transfer between connected accounts: the same amount leaving one and
 * reaching another within a few days, and both called a transfer. Pure.
 *
 * @param {Array<{id, account, date, amount, description}>} rows amount as the bank signs it
 * @returns {Array<[out, in]>}
 */
function pairTransfers(rows) {
    const named = rows.filter((r) => TRANSFER.test(r.description || '') && !TO_A_PERSON.test(r.description || ''));
    const incoming = named.filter((r) => r.amount > 0);
    const used = new Set();
    const pairs = [];
    for (const out of named.filter((r) => r.amount < 0).sort((a, b) => a.date.localeCompare(b.date))) {
        const match = incoming
            .filter((r) => !used.has(r.id) && r.account !== out.account
                && Math.abs(r.amount + out.amount) < 0.005
                && Math.abs(cy.daysBetween(out.date, r.date)) <= PAIR_DAYS)
            .sort((a, b) => Math.abs(cy.daysBetween(out.date, a.date)) - Math.abs(cy.daysBetween(out.date, b.date)))[0];
        if (!match) continue;
        used.add(match.id);
        pairs.push([out, match]);
    }
    return pairs;
}

/** Takes own transfers that are already in the books out of them. */
async function reconcileTransfers(userId) {
    const banks = Object.entries(bankCompanies).filter(([, c]) => c.kind !== 'card').map(([id]) => id);
    const [rows] = await db.query(
        `SELECT t.id, t.expense_id, t.income_id, t.description, t.charged_amount AS amount,
                t.import_status = 'skipped' AS done,
                CONCAT(t.bank_connection_id, '|', COALESCE(t.account_number, '')) AS account,
                DATE_FORMAT(t.txn_date, '%Y-%m-%d') AS date
         FROM bank_transactions_raw t JOIN bank_connections c ON c.id = t.bank_connection_id
         WHERE t.user_id = ? AND c.company_id IN (?)
           AND ((t.import_status = 'imported' AND (t.expense_id IS NOT NULL OR t.income_id IS NOT NULL))
                -- One half can come back alone when its account is connected again.
                OR (t.import_status = 'skipped' AND t.skip_reason = 'own_transfer'))`,
        [userId, banks]
    );
    const all = (rows || []).map((r) => ({ ...r, amount: Number(r.amount), done: Number(r.done) === 1 }));
    const own = all.filter((r) => !r.done && isOwnTransfer(r.description));
    const paired = pairTransfers(all.filter((r) => !isOwnTransfer(r.description))).flat().filter((r) => !r.done);
    for (const r of [...own, ...paired]) await retire(r, 'own_transfer');
    const n = own.length + paired.length;
    if (n) console.log(`Own transfers: ${n} row(s) taken out of income and spending for user ${userId}`);
    return n;
}

module.exports = { isOwnTransfer, pairTransfers, reconcileTransfers };
