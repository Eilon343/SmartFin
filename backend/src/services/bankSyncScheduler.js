const crypto = require('crypto');
const db = require('../config/db');
const { decrypt } = require('../utils/cryptoUtil');
const { sendPush } = require('../utils/push');
const { zonedParts, instantAtLocalHour } = require('../utils/zonedTime');
const bankCompanies = require('../config/bankCompanies');
const { scrapeAccount, SCRAPER_ERROR_TYPES } = require('./bankScraperService');
const { ruleCategoryOfRow, geminiHintOf } = require('./categoryRules');
const commitments = require('./commitments');
const incomeCycles = require('./incomeCycles');
const ledger = require('./importLedger');
const { settlementIssuerOf, reconcileSettlements } = require('./settlements');
const { isOwnTransfer, reconcileTransfers } = require('./ownTransfers');
const exchange = require('./exchange');
const cy = require('./cycle');

/**
 * Money coming back that is NOT income — it reverses spending you already recorded.
 * Classic case: you pay ₪200 for a shared meal, three friends send ₪50 each via Bit,
 * you move it to the bank. Booking that as income inflates earnings and, because
 * P&L uses max(variable_actual, variable_avg), inflates future forecasts too. It is
 * a negative expense instead, mirroring how card refunds are handled.
 *
 * Patterns must be the FULL phrase. Matching bare "ביט" would also match "ביטוח"
 * (insurance) — "מגדל חברה לביטוח" is a real ₪1,000 payment in this account.
 */
const REFUND_PATTERNS = [
    /זיכוי מביט/,   // Bit transfer credited to the account
    /החזר זיכוי/,   // a transfer that bounced and was credited back
];

/**
 * Money a bank lends you is not income. Booked as income, a ₪41,000 car loan made one
 * month look like a windfall and — through the decayed income average — inflated every
 * income forecast after it. It becomes a negative expense in Loans instead, offsetting
 * whatever it paid for; the repayments that follow are ordinary Loans expenses.
 */
const LOAN_DISBURSEMENT_PATTERN = /העמדת הלו?ואה|העמדת אשראי/;

function isLoanDisbursement(description) {
    return LOAN_DISBURSEMENT_PATTERN.test(description || '');
}

function isRefund(description) {
    return REFUND_PATTERNS.some((p) => p.test(description || ''));
}

/**
 * Decides what a staged transaction becomes. Pure — no DB, no network — so every
 * rule below is unit-testable.
 *
 * @param {object} row  a bank_transactions_raw row joined with its connection's company_id
 * @param {Set<string>} connectedCardIssuers  company ids of cards this user has, or had, connected
 * @returns {{action: 'expense'|'income'|'skip', amount: number, reason: string}}
 */
function classifyRow(row, connectedCardIssuers = new Set()) {
    const amount = Number(row.charged_amount);
    const isCard = bankCompanies[row.company_id]?.kind === 'card';

    if (isCard) {
        // Everything on a card is spending. A positive amount is a refund, which becomes
        // a negative expense so it nets out correctly in every SUM().
        return { action: 'expense', amount: -amount, reason: amount > 0 ? 'card_refund' : 'card_purchase' };
    }

    // A bank settlement duplicates the card's own transactions — but only skip it when
    // that card is actually connected, otherwise the money would vanish from the books.
    // Set aside for now: reconcileSettlements then puts back whatever the card does not cover.
    const issuer = settlementIssuerOf(row.description);
    if (issuer && connectedCardIssuers.has(issuer)) {
        return { action: 'skip', amount: 0, reason: `settlement_of_${issuer}` };
    }

    if (isOwnTransfer(row.description)) {
        return { action: 'skip', amount: 0, reason: 'own_transfer' };
    }

    if (amount < 0) {
        return { action: 'expense', amount: Math.abs(amount), reason: 'bank_debit' };
    }

    if (isLoanDisbursement(row.description)) {
        return { action: 'expense', amount: -amount, reason: 'loan_disbursement' };
    }

    // Money in that reverses spending rather than earning it.
    if (isRefund(row.description)) {
        return { action: 'expense', amount: -amount, reason: 'reimbursement' };
    }

    return { action: 'income', amount, reason: 'bank_credit' };
}

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
// How often the scheduler CHECKS whether anything is due — not how often a bank is
// scraped. Most ticks find nothing and cost one indexed query.
const SYNC_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
const DRAIN_INTERVAL_MS = 60 * 1000; // 1 minute
const DRAIN_BATCH_SIZE = 40; // categorized in a single Gemini call, so this is 1 request per tick
// When an active connection is scraped, as local wall-clock hours in BANK_TIMEZONE:
// morning and evening, twice a day. A connection is due once it has not synced since
// the most recent of these that has passed, so the times stay put instead of drifting.
//
// This replaced a rolling 24h interval measured from the last SUCCESS. That cadence
// slid a few minutes later every day (each sync's stamp includes however long the
// scrape took), so over a few months the sync time walked all the way around the clock.
const SYNC_HOURS_LOCAL = [7, 19];
const FIRST_SYNC_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000; // 3 months
// Every sync reads this far back again. A purchase is dated by the day it was made but may only
// appear when it settles, and an issuer that reports settled charges alone (Isracard, Amex) can
// take a whole billing cycle. With three days, everything slower than that was lost for good.
// Reading a row again is free: it hashes to the same identity.
const INCREMENTAL_OVERLAP_MS = 45 * 24 * 60 * 60 * 1000;
const RETRY_ERRORED_AFTER_MS = 60 * 60 * 1000; // a transient scrape failure gets another go in an hour
const MAX_IMPORT_ATTEMPTS = 3; // tries before a staged row is parked as 'failed'
const BANK_TIMEZONE = 'Asia/Jerusalem';
// A cycle is presumed wedged after this long and the lock is broken. Must comfortably
// exceed one full pass over every connection at SCRAPE_TIMEOUT_MS each.
const STALE_CYCLE_MS = 30 * 60 * 1000;
// Consecutive failed sends before an import notification is given up on, so a
// permanently unreachable device cannot grow `unannounced` without bound.
const MAX_NOTIFY_ATTEMPTS = 5;

// When the running cycle started, or null when idle. A timestamp rather than a boolean
// so a cycle that somehow never returns cannot leave the flag stuck and silently
// suppress every future sync.
let syncingSince = null;
let cycleToken = 0;
const forceSyncIds = new Set();
// user_id -> { count, parked, attempts } for transactions imported but not yet
// announced, accumulated across drain ticks and RETAINED until the push service
// actually accepts the message.
const unannounced = new Map();

// A manual sync is a queued request, not an immediate one: the caller registers the
// connection and the next cycle (≤2 min) picks it up. Queuing rather than refusing means
// one user's slow scrape no longer makes every other user's "Sync now" fail.
exports.requestSyncNow = (connectionId) => forceSyncIds.add(connectionId);
exports.isSyncQueued = (connectionId) => forceSyncIds.has(connectionId);

/**
 * Stable identity for a scraped transaction, backing the UNIQUE key on
 * bank_transactions_raw so re-syncing never re-imports the same row.
 *
 * Deliberately content-based. The scraper's `txn.identifier` looks like a transaction
 * id but is NOT one — on Otsar HaHayal it identifies the counterparty/standing order,
 * so 51 real transactions shared only 11 identifiers (every monthly Isracard
 * settlement carries the same one). Keying on it would merge distinct transactions
 * and destroy data.
 *
 * `occurrence` disambiguates genuinely identical transactions — two ₪19.90 coffees at
 * the same shop on the same day are two expenses, not one. It is the index of the
 * transaction among its identical siblings within a single scrape, so a re-sync
 * returning the same list reproduces the same hashes and dedupes correctly.
 */
function hashTxn({ accountNumber, date, chargedAmount, description, occurrence = 0 }) {
    return crypto
        .createHash('sha256')
        .update(`${accountNumber}|${date}|${chargedAmount}|${description}|${occurrence}`)
        .digest('hex');
}

/**
 * The calendar date a scraped transaction belongs to, in the bank's own timezone.
 *
 * The scraper reports each date as Israel-local midnight expressed in UTC —
 * `2026-08-09T00:00+03:00` serializes to `2026-08-08T21:00:00.000Z`. Truncating that
 * ISO string in UTC (`.toISOString().slice(0,10)`) dated EVERY transaction one day
 * early, which silently moved month-boundary transactions into the wrong month and
 * corrupted that month's summaries, budgets and P&L.
 */
function bankDateOf(value) {
    // en-CA formats as YYYY-MM-DD, which is exactly MySQL's DATE literal.
    return new Date(value).toLocaleDateString('en-CA', { timeZone: BANK_TIMEZONE });
}

/**
 * ON DUPLICATE KEY UPDATE rather than INSERT IGNORE: a transaction first seen while
 * still pending must flip to 'completed' when a later scrape returns it settled,
 * otherwise it stays staged forever and the transaction is lost rather than delayed.
 * Only `status`/`raw_json` are refreshed — every other column feeds the hash, so a row
 * that changed anything else is a different transaction by definition.
 */
const STAGE_TXN_QUERY =
    `INSERT INTO bank_transactions_raw
      (bank_connection_id, user_id, external_hash, account_number, txn_date, description, memo, charged_amount, currency, status, raw_json, import_status, expense_id, income_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = VALUES(status), raw_json = VALUES(raw_json)`;

const BALANCE_SNAPSHOT_QUERY =
    `INSERT INTO account_balance_snapshots
       (bank_connection_id, user_id, account_number, is_savings, snapshot_date, balance, currency)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE balance = VALUES(balance), is_savings = VALUES(is_savings), synced_at = NOW()`;

/**
 * Pending transactions are deliberately left staged. A pending charge can still change
 * its amount or date when it settles (restaurant tips, foreign currency), and since the
 * dedup hash is content-based the settled version arrives as a NEW row — importing the
 * pending one first would double-count the purchase.
 */
const DRAIN_QUERY =
    `SELECT t.*, c.company_id FROM bank_transactions_raw t
     JOIN bank_connections c ON c.id = t.bank_connection_id
     WHERE t.import_status = 'pending_categorization' AND t.status = 'completed'
     ORDER BY t.created_at ASC LIMIT ${DRAIN_BATCH_SIZE}`;

/**
 * The most recent scheduled sync time that has already passed.
 *
 * A connection is due when its last success predates this, which is what pins syncs to
 * SYNC_HOURS_LOCAL instead of letting them drift. Exported for tests.
 */
function lastDueSlot(now = new Date(), timeZone = BANK_TIMEZONE) {
    const hours = [...SYNC_HOURS_LOCAL].sort((a, b) => a - b);
    const local = zonedParts(now, timeZone);

    for (const hour of [...hours].reverse()) {
        if (local.hour >= hour) return instantAtLocalHour(local, hour, timeZone);
    }
    // Before the day's first slot, so the most recent one was yesterday's last. Stepping
    // back 24h can land on a 23h/25h DST day, but never outside the previous calendar
    // day, which is all that is read off it.
    const yesterday = zonedParts(new Date(now.getTime() - 24 * 60 * 60 * 1000), timeZone);
    return instantAtLocalHour(yesterday, hours[hours.length - 1], timeZone);
}

/**
 * Which connections are due for a scrape.
 *
 * 'error' connections MUST be included — a bank timeout is transient, and the failure
 * notification tells the user the next scheduled sync will try again. Excluding them
 * (the original behaviour) meant one blip stopped a connection permanently, until the
 * user happened to press Sync now. They retry on a shorter backoff than the scheduled
 * cadence, paced by last_attempt_at so a persistently failing bank is not hammered.
 *
 * 'invalid_credentials' is deliberately absent: retrying a password the bank already
 * rejected risks locking the real account (most Israeli banks lock after ~3 attempts),
 * so it waits for the user to reconnect.
 */
const DUE_CONNECTIONS_QUERY =
    `SELECT * FROM bank_connections
     WHERE status = 'pending_first_sync'
        OR (status = 'active' AND (last_sync_at IS NULL OR last_sync_at < ?))
        OR (status = 'error'  AND (last_attempt_at IS NULL OR last_attempt_at < ?))
        OR id IN (?)`;

/**
 * How far back a scrape should reach.
 *
 * Keyed on last_sync_at, NOT on status: a connection whose first sync failed sits in
 * 'error', and reading that as an incremental sync would shorten the first backfill.
 */
function syncWindowStart(connection, now = Date.now()) {
    // full_resync_pending: a one-off full re-scrape (migration 016 arms it on card
    // connections so installment payments the old scrape options dropped get backfilled).
    if (!connection.last_sync_at || connection.full_resync_pending) return new Date(now - FIRST_SYNC_LOOKBACK_MS);
    return new Date(new Date(connection.last_sync_at).getTime() - INCREMENTAL_OVERLAP_MS);
}

/**
 * The bank corrected a transaction that is already in the books: the same row takes the new
 * figures. An amount the user has changed by hand since is left as they set it.
 */
async function applyRevision(old, fresh) {
    const { txn } = fresh;
    await db.query(
        `UPDATE bank_transactions_raw SET external_hash=?, txn_date=?, description=?, charged_amount=?, currency=?, raw_json=? WHERE id=?`,
        [fresh.hash, fresh.date, txn.description, txn.chargedAmount, txn.chargedCurrency || 'ILS', JSON.stringify(txn), old.id]
    );
    if (exchange.normalizeCurrency(txn.chargedCurrency) !== 'ILS') return;
    for (const [table, pk, id] of [['expenses', 'expense_id', old.expense_id], ['income', 'income_id', old.income_id]]) {
        if (!id) continue;
        await db.query(
            `UPDATE ${table} SET created_at = IF(DATE(created_at) = ?, ?, created_at),
                    amount = IF(ABS(amount) = ?, SIGN(amount) * ?, amount) WHERE ${pk} = ?`,
            [old.date, fresh.date, Math.abs(old.amount), Math.abs(fresh.amount), id]
        );
    }
}

async function syncConnection(connection) {
    const startDate = syncWindowStart(connection);

    // Stamped before the attempt, separately from last_sync_at (which must keep pointing
    // at the last SUCCESS so the incremental window doesn't shrink past a failure run).
    // This is what paces the retry of an errored connection.
    await db.query('UPDATE bank_connections SET last_attempt_at = NOW() WHERE id = ?', [connection.id]);

    let credentials;
    try {
        credentials = JSON.parse(decrypt(connection.credentials_encrypted));
    } catch (err) {
        console.error(`Bank connection ${connection.id}: failed to decrypt credentials`, err.message);
        await db.query(
            "UPDATE bank_connections SET status='error', last_sync_status=?, last_sync_error=? WHERE id=?",
            ['error', 'Could not decrypt stored credentials', connection.id]
        );
        return;
    }

    const result = await scrapeAccount({ companyId: connection.company_id, credentials, startDate });

    if (!result.success) {
        // Compared against the library's own enum VALUE. This read 'InvalidPassword'
        // — the enum's member name — which never equals the 'INVALID_PASSWORD' the
        // scraper actually returns, so a rejected password was filed as a plain
        // 'error' and retried every hour. Israeli issuers lock an account after about
        // three bad logins, so that mismatch was actively dangerous, not just noisy.
        const status = result.errorType === SCRAPER_ERROR_TYPES.INVALID_PASSWORD
            ? 'invalid_credentials'
            : 'error';
        await db.query(
            'UPDATE bank_connections SET status=?, last_sync_status=?, last_sync_error=? WHERE id=?',
            [status, result.errorType || 'error', result.errorMessage, connection.id]
        );

        const bankName = connection.display_name || connection.company_id;

        // Only tell the user when something CHANGED.
        //
        // A failing connection is retried every hour, and every retry used to fire the
        // same notification — so a single bad Max row produced an alert an hour,
        // indefinitely, saying nothing new each time. The first alert is the useful
        // one; the 24th that day is why people mute the app, and a muted app misses
        // the alerts that do matter.
        //
        // Keyed on the pair actually shown to the user, so a failure that turns into a
        // *different* failure still gets through. A recovery clears last_sync_error on
        // the success path, so the next failure after a good sync always notifies.
        const isRepeat = connection.status === status
            && connection.last_sync_error === result.errorMessage;
        if (isRepeat) {
            console.log(
                `Bank connection ${connection.id}: same failure as last attempt ` +
                `(${status}: ${result.errorMessage}) — not re-notifying`
            );
        } else if (status === 'invalid_credentials') {
            // Banks lock accounts after a few bad logins, so auto-sync stays stopped
            // until the user re-enters credentials. Tell them loudly why.
            await sendPush(connection.user_id, {
                title: '🔐 Bank sync stopped — wrong credentials',
                body:
                    `${bankName} rejected the saved username/password. Auto-sync is paused so ` +
                    `your bank account doesn't get locked. Reconnect it in Settings → Bank sync.`,
                url: '/settings',
                tag: `bank-sync-${connection.id}`,
                renotify: true,
                requireInteraction: true,
            });
        } else {
            await sendPush(connection.user_id, {
                title: '⚠️ Bank sync failed',
                body: `${bankName}: ${result.errorMessage}. SmartFin will try again on the next scheduled sync.`,
                url: '/settings',
                tag: `bank-sync-${connection.id}`,
                renotify: true,
            });
        }
        return;
    }

    // Which transactions this connection has already staged. Counting new rows from
    // affectedRows does NOT work: mysql2 connects with CLIENT_FOUND_ROWS, so an
    // ON DUPLICATE KEY UPDATE that merely matched an existing row still reports 1 and
    // every re-sync claimed to have found new transactions.
    const [knownRows] = await db.query(
        `SELECT id, external_hash, account_number, DATE_FORMAT(txn_date, '%Y-%m-%d') AS date, description,
                charged_amount, status, import_status, expense_id, income_id
         FROM bank_transactions_raw WHERE bank_connection_id = ?`,
        [connection.id]
    );
    const known = new Map(knownRows.map((r) => [r.external_hash, r]));
    // What this account imported before it was disconnected and connected again.
    const history = await ledger.loadHistory(connection.user_id, connection.company_id);

    const scraped = [];
    for (const account of result.accounts) {
        // Counts repeats of otherwise-identical transactions so the fallback identity
        // can tell them apart (see hashTxn).
        const occurrences = new Map();
        for (const txn of account.txns) {
            const contentKey = `${txn.date}|${txn.chargedAmount}|${txn.description}`;
            const occurrence = occurrences.get(contentKey) || 0;
            occurrences.set(contentKey, occurrence + 1);
            scraped.push({
                txn,
                account: account.accountNumber,
                date: bankDateOf(txn.date),
                amount: Number(txn.chargedAmount),
                description: txn.description,
                hash: hashTxn({
                    accountNumber: account.accountNumber,
                    date: txn.date,
                    chargedAmount: txn.chargedAmount,
                    description: txn.description,
                    occurrence,
                }),
            });
        }
    }
    const seen = scraped.length;

    // Stored rows the bank no longer returns although this scrape asked for their dates. A day
    // of margin, because the scraper compares instants and the edge day may be cut. An account
    // that returned nothing at all says nothing about its rows.
    const seenHashes = new Set(scraped.map((s) => s.hash));
    const answered = new Set(scraped.map((s) => s.account));
    const reliableFrom = cy.addDays(bankDateOf(startDate), 1);
    const missing = knownRows
        .filter((r) => !seenHashes.has(r.external_hash) && answered.has(r.account_number) && r.date > reliableFrom)
        .map((r) => ({ ...r, account: r.account_number, amount: Number(r.charged_amount) }));
    const revisions = ledger.matchRevisions(
        scraped.filter((s) => !known.has(s.hash) && !history.has(s.hash) && s.txn.status === 'completed'),
        missing.filter((r) => r.status === 'completed' && r.import_status === 'imported')
    );

    let inserted = 0;
    for (const s of scraped) {
        const { txn, hash } = s;
        const replaced = revisions.get(s);
        if (replaced) {
            await applyRevision(replaced, s);
            continue;
        }
        const before = history.get(hash);
        await db.query(
            STAGE_TXN_QUERY,
            [
                connection.id,
                connection.user_id,
                hash,
                s.account,
                s.date,
                txn.description,
                txn.memo || null,
                txn.chargedAmount,
                txn.chargedCurrency || 'ILS',
                txn.status,
                JSON.stringify(txn),
                before ? 'imported' : 'pending_categorization',
                before?.expense_id ?? null,
                before?.income_id ?? null,
            ]
        );
        if (!known.has(hash) && !before) inserted++;
    }

    // A pending charge that is gone was cancelled, or has settled under another amount and is
    // staged again as that. It was never imported, so nothing in the books changes.
    const gone = missing.filter((r) => r.status === 'pending' && r.import_status === 'pending_categorization');
    if (gone.length) await db.query('DELETE FROM bank_transactions_raw WHERE id IN (?)', [gone.map((r) => r.id)]);

    // The balance the bank itself reports. One snapshot per account per local day; a later
    // sync the same day overwrites it with the fresher figure. Cards are skipped: Max does
    // report a balance (the amount owed, negative), which is debt, not money in the bank.
    const today = bankDateOf(new Date());
    const accountsWithBalance = bankCompanies[connection.company_id]?.kind === 'card' ? [] : result.accounts;
    for (const account of accountsWithBalance) {
        const balance = Number(account.balance);
        if (account.balance == null || !Number.isFinite(balance)) continue;
        await db.query(BALANCE_SNAPSHOT_QUERY, [
            connection.id, connection.user_id, account.accountNumber, !!account.savingsAccount,
            today, balance, account.currency || 'ILS',
        ]);
    }

    await db.query(
        "UPDATE bank_connections SET status='active', last_sync_at=NOW(), last_sync_status='ok', last_sync_error=NULL, full_resync_pending=FALSE WHERE id=?",
        [connection.id]
    );
    console.log(
        `Bank connection ${connection.id}: synced from ${startDate.toISOString().slice(0, 10)}, ` +
        `${result.accounts.length} account(s), ${seen} transactions seen, ${inserted} new`
    );

    if (bankCompanies[connection.company_id]?.kind === 'card') {
        await reconcileSettlements(connection.user_id, connection.company_id);
    }

    if (inserted > 0) {
        await sendPush(connection.user_id, {
            title: '🏦 Bank sync complete',
            body:
                `${connection.display_name || connection.company_id}: ${inserted} new ` +
                `transaction${inserted === 1 ? '' : 's'} found. They'll appear in SmartFin within a few minutes.`,
            url: '/',
            tag: `bank-sync-${connection.id}`,
            renotify: true,
        });
    }
}

async function runSyncCycle() {
    if (syncingSince) {
        const runningFor = Date.now() - syncingSince;
        if (runningFor < STALE_CYCLE_MS) return;
        // Every scrape is individually bounded, so reaching this means something else
        // wedged. Pressing on is the lesser evil: the alternative is a lock nobody ever
        // releases and auto-sync that is silently dead until the container restarts.
        console.error(
            `runSyncCycle: previous cycle still running after ${Math.round(runningFor / 60000)} ` +
            `minutes — breaking the lock and starting a new cycle`
        );
    }
    const token = ++cycleToken;
    syncingSince = Date.now();
    try {
        const [connections] = await db.query(
            DUE_CONNECTIONS_QUERY,
            [
                lastDueSlot(),
                new Date(Date.now() - RETRY_ERRORED_AFTER_MS),
                Array.from(forceSyncIds).length ? Array.from(forceSyncIds) : [0],
            ]
        );
        for (const connection of connections) {
            forceSyncIds.delete(connection.id);
            try {
                await syncConnection(connection);
            } catch (err) {
                console.error(`Bank connection ${connection.id}: sync failed`, err);
                await db.query(
                    "UPDATE bank_connections SET status='error', last_sync_status='error', last_sync_error=? WHERE id=?",
                    [err.message, connection.id]
                );
            }
        }
    } catch (err) {
        console.error('runSyncCycle error:', err);
    } finally {
        // Guarded: if this cycle's lock was broken and a newer cycle took over, that
        // newer cycle now owns the flag and this one must not clear it.
        if (cycleToken === token) syncingSince = null;
    }
}

/**
 * Categorizes a whole batch in one request. Bank statements arrive in bulk (a 3-month
 * backfill is 50+ rows), and one Gemini call per row was both slow and needlessly
 * expensive. Returns an array of category names aligned to `descriptions` by index,
 * with null where nothing fits.
 */
async function callGeminiForCategories(descriptions, categoryNames) {
    const numbered = descriptions.map((d, i) => `${i + 1}. ${d}`).join('\n');
    const prompt =
        `You are a bank transaction categorizer for an Israeli bank account. Descriptions may be in Hebrew.\n` +
        `For EACH numbered transaction below, pick the single best matching category from this list: ` +
        `[${categoryNames.join(', ')}].\n` +
        `If nothing fits (e.g. a credit-card settlement, a transfer between own accounts, or an unclear code), use null.\n` +
        `Respond with ONLY a JSON object mapping each number to a category, like ` +
        `{"1": "Food", "2": null, "3": "Transport"}. Include every number from 1 to ${descriptions.length}.\n\n` +
        `Transactions:\n${numbered}`;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const res = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }],
                        generationConfig: { responseMimeType: 'application/json' },
                    }),
                }
            );
            if (!res.ok) {
                const retryable = res.status === 429 || res.status >= 500;
                if (retryable && attempt < 3) {
                    await new Promise((r) => setTimeout(r, 2000 * attempt));
                    continue;
                }
                throw new Error(`Gemini HTTP error: ${res.status}`);
            }
            const data = await res.json();
            const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!raw) throw new Error('Empty Gemini response');
            const parsed = JSON.parse(raw);
            // Only accept names that actually exist, so a hallucinated category
            // can't create junk rows in `categories`.
            return descriptions.map((_, i) => {
                const name = parsed[String(i + 1)];
                return name && categoryNames.includes(name) ? name : null;
            });
        } catch (err) {
            if (attempt < 3) {
                await new Promise((r) => setTimeout(r, 2000 * attempt));
                continue;
            }
            console.error('callGeminiForCategories failed:', err.message);
            return descriptions.map(() => null);
        }
    }
    return descriptions.map(() => null);
}

async function resolveOrCreateCategory(userId, categoryName) {
    const [rows] = await db.query(
        'SELECT category_id FROM categories WHERE (user_id IS NULL OR user_id = ?) AND name = ? LIMIT 1',
        [userId, categoryName]
    );
    if (rows.length > 0) return rows[0].category_id;
    const [ins] = await db.query(
        'INSERT INTO categories (user_id, name, is_base) VALUES (?, ?, FALSE) ON DUPLICATE KEY UPDATE category_id=LAST_INSERT_ID(category_id)',
        [userId, categoryName]
    );
    return ins.insertId;
}

/** `expenses`/`income` date their rows by `created_at`, so it must be written
 *  explicitly from the bank's transaction date — otherwise every imported row
 *  lands on the day the sync ran instead of the day the money moved.
 *
 *  `txn_date` is a DATE column, which mysql2 hands back as a Date at midnight in the
 *  *process* timezone — so it must be read back with local getters. `toISOString()`
 *  would re-interpret that midnight as UTC and shift the date whenever the container
 *  runs on anything east of UTC. */
function txnDateOf(row) {
    if (!(row.txn_date instanceof Date)) return String(row.txn_date).slice(0, 10);
    const d = row.txn_date;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function importExpense(row, amount, categoryName, oneOff = null) {
    const date = txnDateOf(row);
    let id = await ledger.findOrphan('expenses', { userId: row.user_id, date, description: row.description, amount });
    if (!id) {
        const categoryId = categoryName ? await resolveOrCreateCategory(row.user_id, categoryName) : null;
        const [ins] = await db.query(
            'INSERT INTO expenses (user_id, amount, currency, description, category_id, source, created_at, one_off) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [row.user_id, amount, exchange.normalizeCurrency(row.currency), row.description, categoryId, 'bank_sync', date, oneOff]
        );
        id = ins.insertId;
    }
    await db.query(
        "UPDATE bank_transactions_raw SET import_status='imported', expense_id=? WHERE id=?",
        [id, row.id]
    );
}

async function importIncome(row, amount) {
    const date = txnDateOf(row);
    let id = await ledger.findOrphan('income', { userId: row.user_id, date, description: row.description, amount });
    if (!id) {
        // The month is provisional: incomeCycles.refreshUser derives it from counted_on at the
        // end of the drain, with the user's own cycle.
        const [ins] = await db.query(
            "INSERT INTO income (user_id, source, amount, currency, type, month, description, created_at, counted_on) VALUES (?, 'Bank Sync', ?, ?, 'variable', ?, ?, ?, ?)",
            [row.user_id, amount, exchange.normalizeCurrency(row.currency), date.slice(0, 7), row.description, date, date]
        );
        id = ins.insertId;
    }
    await db.query(
        "UPDATE bank_transactions_raw SET import_status='imported', income_id=? WHERE id=?",
        [id, row.id]
    );
}

async function runCategorizationDrain() {
    try {
        const [rows] = await db.query(
            DRAIN_QUERY
        );
        if (rows.length === 0) return;

        // Which card issuers this user has, or had, connected. Whatever the state of the
        // connection: what a settlement duplicates is the purchases already imported, and
        // reconcileSettlements below measures exactly those.
        const [cardConns] = await db.query(
            `SELECT DISTINCT user_id, company_id FROM bank_connections
             UNION SELECT DISTINCT user_id, company_id FROM bank_import_history`
        );
        const connectedCards = new Set(
            cardConns
                .filter((c) => bankCompanies[c.company_id]?.kind === 'card')
                .map((c) => `${c.user_id}:${c.company_id}`)
        );

        const issuersFor = (userId) =>
            new Set(
                [...connectedCards]
                    .filter((k) => k.startsWith(`${userId}:`))
                    .map((k) => k.slice(String(userId).length + 1))
            );
        const decisions = new Map(rows.map((r) => [r.id, classifyRow(r, issuersFor(r.user_id))]));

        // Settlements never reach Gemini or the ledger.
        const skipRows = rows.filter((r) => decisions.get(r.id).action === 'skip');
        for (const row of skipRows) {
            const { reason } = decisions.get(row.id);
            await db.query(
                "UPDATE bank_transactions_raw SET import_status='skipped', skip_reason=? WHERE id=?",
                [reason === 'own_transfer' ? reason : 'card_settlement', row.id]
            );
        }
        const settled = new Map(); // "user:issuer" → [user_id, issuer]
        for (const row of skipRows) {
            const issuer = decisions.get(row.id).reason === 'own_transfer' ? null : settlementIssuerOf(row.description);
            if (issuer) settled.set(`${row.user_id}:${issuer}`, [row.user_id, issuer]);
        }
        for (const [userId, issuer] of settled.values()) await reconcileSettlements(userId, issuer);

        const liveRows = rows.filter((r) => decisions.get(r.id).action !== 'skip');
        const expenseRows = liveRows.filter((r) => decisions.get(r.id).action === 'expense');
        const incomeRows = liveRows.filter((r) => decisions.get(r.id).action === 'income');

        // Deterministic rules first (services/categoryRules.js): loan repayments, fees,
        // insurance and the like are not a judgement call, and Gemini got them wrong.
        // Reimbursements are excluded — "credit from Bit" has no category, and a guess
        // would land in the wrong budget.
        const categoryByRowId = new Map();
        for (const r of expenseRows) {
            const reason = decisions.get(r.id).reason;
            if (reason === 'loan_disbursement') categoryByRowId.set(r.id, 'Loans');
            else if (reason !== 'reimbursement') {
                const ruled = ruleCategoryOfRow(r);
                if (ruled) categoryByRowId.set(r.id, ruled);
            }
        }
        // One Gemini call per user, not per transaction, for what no rule claimed.
        const categorizable = expenseRows.filter(
            (r) => decisions.get(r.id).reason !== 'reimbursement' && !categoryByRowId.has(r.id)
        );
        const userIds = [...new Set(categorizable.map((r) => r.user_id))];
        for (const userId of userIds) {
            const userRows = categorizable.filter((r) => r.user_id === userId);
            const [categories] = await db.query(
                'SELECT name FROM categories WHERE user_id IS NULL OR user_id = ? ORDER BY is_base DESC, name',
                [userId]
            );
            // The issuer's own category (Max / Visa Cal label every purchase) rides along
            // as a hint — it was in raw_json all along and never reached the categorizer.
            const names = await callGeminiForCategories(
                userRows.map((r) => geminiHintOf(r)),
                categories.map((c) => c.name)
            );
            userRows.forEach((r, i) => categoryByRowId.set(r.id, names[i]));
        }

        let imported = 0;
        const importedBy = new Map(); // user_id -> count, for the "done" notification
        const parkedBy = new Map();   // user_id -> rows that exhausted their retries NOW
        for (const row of liveRows) {
            try {
                const { action, amount, reason } = decisions.get(row.id);
                if (action === 'expense') {
                    await importExpense(row, amount, categoryByRowId.get(row.id), reason === 'loan_disbursement' || null);
                } else {
                    await importIncome(row, amount);
                }
                imported++;
                importedBy.set(row.user_id, (importedBy.get(row.user_id) || 0) + 1);
            } catch (err) {
                // A single failure is usually transient (deadlock, DB blip), so the row
                // goes back in the queue and is only parked as 'failed' once it has
                // genuinely resisted MAX_IMPORT_ATTEMPTS tries. Parking it silently on
                // the first error meant real transactions vanished with no trace
                // anywhere except the container log.
                console.error(`bank_transactions_raw ${row.id}: import failed`, err);
                await db.query(
                    `UPDATE bank_transactions_raw
                     SET import_attempts = import_attempts + 1,
                         import_status = IF(import_attempts + 1 >= ?, 'failed', 'pending_categorization')
                     WHERE id = ?`,
                    [MAX_IMPORT_ATTEMPTS, row.id]
                );
                // Only count it as lost once this attempt was the last one — an earlier
                // attempt that still has retries left may yet succeed, and warning about
                // it would cry wolf.
                if ((row.import_attempts || 0) + 1 >= MAX_IMPORT_ATTEMPTS) {
                    parkedBy.set(row.user_id, (parkedBy.get(row.user_id) || 0) + 1);
                }
            }
        }
        // Shekels first: everything below reads the amounts that were just imported.
        const foreignBy = new Map(liveRows.filter((r) => exchange.normalizeCurrency(r.currency) !== 'ILS').map((r) => [r.user_id, r.currency]));
        for (const [userId, currency] of foreignBy) await exchange.settle(userId, currency);

        // Installment plans and detected subscriptions are derived from what was just
        // imported; refresh them in the same tick so a payment that moved from "projected"
        // to "imported" is never counted as both.
        for (const userId of importedBy.keys()) {
            await reconcileTransfers(userId);
            await incomeCycles.refreshUser(userId);
            await commitments.refreshUser(userId);
        }

        console.log(
            `Categorization drain: ${imported} imported ` +
            `(${expenseRows.length} expense, ${incomeRows.length} income), ` +
            `${skipRows.length} settlement(s) and own transfer(s) set aside`
        );

        // Notify only once the user's backlog is fully drained, so a multi-tick
        // import produces one message instead of one per batch. The count has to
        // accumulate across those ticks — reporting only the final batch told a user
        // whose 177-row backfill took five ticks that 40 transactions were imported.
        for (const [userId, count] of importedBy) {
            const pending = unannounced.get(userId) || { count: 0, parked: 0, attempts: 0 };
            pending.count += count;
            unannounced.set(userId, pending);
        }
        // Rows that gave up in THIS drain ride along on the tally, so a notification
        // that has to be retried still carries the warning it was meant to carry.
        // Only users already awaiting a message are touched — a parked row on its own
        // has never triggered a notification and should not start now.
        for (const [userId, parked] of parkedBy) {
            const pending = unannounced.get(userId);
            if (pending) pending.parked += parked;
        }
        for (const [userId, pending] of unannounced) {
            // Pending rows are excluded for the same reason the drain skips them: they
            // are parked until they settle, and would otherwise hold the backlog open
            // forever and suppress the notification entirely.
            const [[{ remaining }]] = await db.query(
                `SELECT COUNT(*) AS remaining FROM bank_transactions_raw
                 WHERE user_id = ? AND import_status = 'pending_categorization' AND status = 'completed'`,
                [userId]
            );
            if (remaining > 0) continue;

            // A row that exhausted its retries is money the user believes was imported,
            // so it is called out in the same message. Only rows that gave up in THIS
            // drain trigger the warning — keying it on the standing 'failed' count would
            // repeat the same complaint after every future sync, with nothing the user
            // could do to clear it.
            const { count: total, parked } = pending;
            const warning = parked > 0
                ? ` ⚠️ ${parked} transaction${parked === 1 ? '' : 's'} could not be imported and ` +
                  `${parked === 1 ? 'is' : 'are'} missing from your totals.`
                : '';

            const delivered = await sendPush(userId, {
                title: '✅ Bank transactions added',
                body:
                    `${total} transaction${total === 1 ? '' : 's'} imported and categorized. ` +
                    `Tap to review them.${warning}`,
                url: '/',
                tag: 'bank-import',
                renotify: true,
            });

            // Cleared only once the push service has actually taken the message. It used to be
            // cleared BEFORE the send, so a one-second network blip destroyed the only
            // signal the user gets that a sync worked — they saw nothing at all and
            // concluded sync was broken. Now it survives to the next tick and retries.
            if (delivered) {
                unannounced.delete(userId);
                continue;
            }
            pending.attempts++;
            if (pending.attempts >= MAX_NOTIFY_ATTEMPTS) {
                console.error(
                    `Categorization drain: giving up on the import notification for user ${userId} ` +
                    `after ${pending.attempts} failed sends (${total} transaction(s) went unannounced)`
                );
                unannounced.delete(userId);
            }
        }
        if (parkedBy.size > 0) {
            console.error('Categorization drain: rows parked as failed by user —', [...parkedBy.entries()]);
        }
    } catch (err) {
        console.error('runCategorizationDrain error:', err);
    }
}

// Pure helpers, exported for unit tests.
exports.classifyRow = classifyRow;
exports.settlementIssuerOf = settlementIssuerOf;
exports.isRefund = isRefund;
exports.isLoanDisbursement = isLoanDisbursement;
exports.hashTxn = hashTxn;
exports.txnDateOf = txnDateOf;
exports.bankDateOf = bankDateOf;
// Exported so the import-eligibility rules can be asserted without a live DB.
exports.DRAIN_QUERY = DRAIN_QUERY;
exports.STAGE_TXN_QUERY = STAGE_TXN_QUERY;
exports.BALANCE_SNAPSHOT_QUERY = BALANCE_SNAPSHOT_QUERY;
exports.DUE_CONNECTIONS_QUERY = DUE_CONNECTIONS_QUERY;
exports.syncWindowStart = syncWindowStart;
exports.lastDueSlot = lastDueSlot;
exports.SYNC_HOURS_LOCAL = SYNC_HOURS_LOCAL;

exports.start = () => {
    const loop = (fn, interval, label) => {
        const run = async () => {
            // The next tick is queued from `finally`, so an exception must never escape
            // — one throw here and this loop stops for the lifetime of the process.
            try {
                await fn();
            } catch (err) {
                console.error(`${label} loop error:`, err);
            } finally {
                setTimeout(run, interval);
            }
        };
        run();
    };
    console.log(
        `Bank sync scheduled for ${SYNC_HOURS_LOCAL.map((h) => `${String(h).padStart(2, '0')}:00`).join(' and ')} ` +
        `${BANK_TIMEZONE} — next due slot passed at ${lastDueSlot().toISOString()}`
    );
    // Derived tables (installment plans, detected subscriptions) and one-off repairs,
    // so a deploy shows them without waiting for the next scrape.
    commitments.refreshAll().catch((err) => console.error('commitments.refreshAll:', err));
    loop(runSyncCycle, SYNC_INTERVAL_MS, 'runSyncCycle');
    loop(runCategorizationDrain, DRAIN_INTERVAL_MS, 'runCategorizationDrain');
};
