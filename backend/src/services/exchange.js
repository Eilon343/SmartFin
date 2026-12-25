const db = require('../config/db');

/**
 * Foreign amounts, converted to shekels.
 *
 * Every total in the app is a plain SUM(amount), in this API and in the bot, so `amount` has
 * to be shekels. Rows arrive in other currencies from three places (a card charged in dollars,
 * a Telegram message, an edit in the app), and none of them converts. So conversion is one
 * step over what was stored: a row whose currency is not ILS is rewritten in shekels, and what
 * was really charged moves to original_amount / original_currency. A converted row is ILS, so
 * a second pass skips it.
 *
 *   expenses, income   the rate of the day the money moved, once
 *   subscriptions      today's rate, kept up to date, because the next charge is still ahead
 *
 * A row that cannot be converted (no rate, or a currency the Bank of Israel does not publish)
 * is PARKED: amount 0, with what was charged kept in original_*. 10,000 baht is not 10,000
 * shekels, and a total that is missing a row the app points at is better than one that is wrong
 * without a sign. Parked rows are tried again on every pass, and typing the shekel amount in the
 * app settles one for good.
 */

// The Bank of Israel's public series of representative rates. Only a currency code and dates
// are sent.
const SERIES_URL = 'https://edge.boi.gov.il/FusionEdgeServer/sdmx/v2/data/dataflow/BOI.STATISTICS/EXR/1.0';
const SUPPORTED = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'DKK', 'NOK', 'ZAR', 'SEK', 'CHF', 'JOD', 'LBP', 'EGP']);
// Visa Cal reports the symbol, Isracard and the bot a code.
const ALIASES = {
    '₪': 'ILS', NIS: 'ILS', 'ש"ח': 'ILS', 'ש״ח': 'ILS', 'שח': 'ILS',
    $: 'USD', US$: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY',
};

const TICK_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const TODAY_TTL_MS = 60 * 60 * 1000;
const RETRY_AFTER_MS = 5 * 60 * 1000;
// No rate is published on weekends and holidays; the last one before them applies.
const MAX_GAP_DAYS = 14;
const BATCH = 200;

function normalizeCurrency(value) {
    const s = String(value ?? '').trim().toUpperCase();
    return s === '' ? 'ILS' : ALIASES[s] || s;
}

const isoOf = (date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
function addDays(day, n) {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}
const round2 = (n) => Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;

/** The series as [{ day, rate }], oldest first, each rate being shekels for ONE unit. */
function parseSeries(csv) {
    const lines = String(csv).trim().split(/\r?\n/);
    const head = lines[0].split(',');
    const [iDay, iRate, iMult] = ['TIME_PERIOD', 'OBS_VALUE', 'UNIT_MULT'].map((h) => head.indexOf(h));
    if (iDay < 0 || iRate < 0 || iMult < 0) throw new Error('unexpected answer from the rate service');
    return lines.slice(1)
        .map((line) => line.split(','))
        // The yen is quoted per 100 and the Lebanese pound per 10: UNIT_MULT is that power of ten.
        .map((c) => ({ day: c[iDay], rate: Number(c[iRate]) / 10 ** Number(c[iMult] || 0) }))
        .filter((o) => /^\d{4}-\d{2}-\d{2}$/.test(o.day) && Number.isFinite(o.rate) && o.rate > 0)
        .sort((a, b) => (a.day < b.day ? -1 : 1));
}

async function fetchSeries(currency, from, to) {
    const res = await fetch(
        `${SERIES_URL}/RER_${currency}_ILS?startperiod=${from}&endperiod=${to}&format=csv`,
        { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
    );
    if (!res.ok) throw new Error(`the rate service answered ${res.status}`);
    return parseSeries(await res.text());
}

const todayRates = new Map(); // currency -> { day, rate, at }
const failedAt = new Map();   // currency -> ms, so an outage is not hammered

/** Shekels for one unit of `currency` on `day` ('YYYY-MM-DD'), or null when it is not known. */
async function rateOn(currency, day, now = new Date()) {
    if (!SUPPORTED.has(currency)) return null;
    const today = isoOf(now);
    const wanted = day > today ? today : day;

    const memo = todayRates.get(currency);
    if (wanted === today && memo?.day === today && now - memo.at < TODAY_TTL_MS) return memo.rate;
    if (wanted !== today) {
        const [[row] = []] = await db.query('SELECT rate FROM fx_rates WHERE currency = ? AND rate_date = ?', [currency, wanted]);
        if (row) return Number(row.rate);
    }

    if (now - (failedAt.get(currency) ?? -Infinity) >= RETRY_AFTER_MS) {
        try {
            const from = addDays(wanted, -MAX_GAP_DAYS);
            const ahead = addDays(wanted, 45);
            const to = ahead < today ? ahead : today;
            const series = await fetchSeries(currency, from, to);
            // One row per calendar day, days without a rate taking the last one before them.
            // Today is left out: its rate may not be published yet.
            const rows = [];
            let last = null;
            let i = 0;
            let answer = null;
            for (let d = from; d <= to; d = addDays(d, 1)) {
                while (i < series.length && series[i].day <= d) last = series[i++].rate;
                if (last == null) continue;
                if (d < today) rows.push([currency, d, last]);
                if (d === wanted) answer = last;
            }
            if (rows.length) {
                await db.query('INSERT INTO fx_rates (currency, rate_date, rate) VALUES ? ON DUPLICATE KEY UPDATE rate = VALUES(rate)', [rows]);
            }
            if (answer != null) {
                if (wanted === today) todayRates.set(currency, { day: today, rate: answer, at: now });
                return answer;
            }
        } catch (err) {
            failedAt.set(currency, Number(now));
            console.error(`exchange: no ${currency} rate for ${wanted} —`, err.message);
        }
    }

    const [[near] = []] = await db.query(
        'SELECT rate FROM fx_rates WHERE currency = ? AND rate_date BETWEEN ? AND ? ORDER BY rate_date DESC LIMIT 1',
        [currency, addDays(wanted, -MAX_GAP_DAYS), wanted]
    );
    return near ? Number(near.rate) : null;
}

// `day` is when the money moved. Income is filed by month: the day it was entered when that
// is the same month, the month's last day otherwise.
const TABLES = {
    expenses: { pk: 'expense_id', day: "DATE_FORMAT(created_at, '%Y-%m-%d')" },
    income: {
        pk: 'income_id',
        day: `IF(counted_on IS NOT NULL OR DATE_FORMAT(created_at, '%Y-%m') = month, DATE_FORMAT(created_at, '%Y-%m-%d'),
                 DATE_FORMAT(LAST_DAY(CONCAT(month, '-01')), '%Y-%m-%d'))`,
    },
    subscriptions: { pk: 'subscription_id', day: null },
};

async function convertTable(table, userId, now) {
    const { pk, day } = TABLES[table];
    // Parked rows whose currency can never convert are left out, so they cannot fill the batch.
    const [rows] = await db.query(
        `SELECT ${pk} AS id, amount, currency, original_amount, original_currency, ${day || 'NULL'} AS day FROM ${table}
         WHERE (currency <> 'ILS' OR (amount = 0 AND original_amount <> 0 AND original_currency IN (?)))
               ${userId ? 'AND user_id = ?' : ''}
         ORDER BY ${pk} DESC LIMIT ${BATCH}`,
        userId ? [[...SUPPORTED], userId] : [[...SUPPORTED]]
    );
    let converted = 0;
    for (const row of rows || []) {
        const parked = row.currency === 'ILS';
        const currency = normalizeCurrency(parked ? row.original_currency : row.currency);
        const charged = parked ? row.original_amount : row.amount;
        if (!parked && currency === 'ILS') {
            await db.query(`UPDATE ${table} SET currency = 'ILS' WHERE ${pk} = ? AND currency = ?`, [row.id, row.currency]);
            continue;
        }
        const rate = await rateOn(currency, row.day || isoOf(now), now);
        if (rate == null && parked) continue;
        // Guarded by the values just read: an edit in between, or a second pass running at the
        // same time, leaves this matching nothing instead of converting twice.
        const [result] = await db.query(
            `UPDATE ${table} SET original_amount = ?, original_currency = ?, amount = ?, currency = 'ILS'
             WHERE ${pk} = ? AND currency = ? AND amount = ?`,
            [charged, currency, rate == null ? 0 : round2(Number(charged) * rate), row.id, row.currency, row.amount]
        );
        if (rate != null) converted += result.affectedRows;
    }
    return converted;
}

/** A dollar subscription costs what the dollar costs now. */
async function refreshSubscriptions(now) {
    const [subs] = await db.query(
        `SELECT subscription_id, amount, original_amount, original_currency FROM subscriptions
         WHERE active = TRUE AND original_currency IS NOT NULL`
    );
    for (const s of subs || []) {
        const rate = await rateOn(s.original_currency, isoOf(now), now);
        if (rate == null) continue;
        const amount = round2(Number(s.original_amount) * rate);
        if (amount === Number(s.amount)) continue;
        await db.query(
            'UPDATE subscriptions SET amount = ? WHERE subscription_id = ? AND original_currency = ? AND original_amount = ?',
            [amount, s.subscription_id, s.original_currency, s.original_amount]
        );
    }
}

async function convertPending(userId = null, now = new Date()) {
    let total = 0;
    for (const table of Object.keys(TABLES)) total += await convertTable(table, userId, now);
    if (total) console.log(`exchange: ${total} foreign amount(s) converted to shekels`);
    return total;
}

/**
 * For a request that has just stored a row: converts it before answering, so the next read
 * already has shekels. Never throws. The row is saved either way, and the timer retries.
 */
async function settle(userId, currency) {
    if (normalizeCurrency(currency) === 'ILS') return;
    try {
        await convertPending(userId);
    } catch (err) {
        console.error('exchange: conversion failed —', err.message);
    }
}

let running = false;
async function tick() {
    if (running) return;
    running = true;
    try {
        await convertPending();
        await refreshSubscriptions(new Date());
    } catch (err) {
        console.error('exchange: pass failed —', err.message);
    } finally {
        running = false;
    }
}

// The timer is what catches rows the bot writes straight to the database, and on the first
// run everything stored before this existed.
function start() {
    tick();
    setInterval(tick, TICK_MS).unref();
}

module.exports = {
    normalizeCurrency, parseSeries, rateOn, convertPending, refreshSubscriptions, settle, start,
    _reset: () => { todayRates.clear(); failedAt.clear(); },
};
