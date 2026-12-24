/**
 * Lives through one invented world (world.js) with the real backend and the real bot code:
 * syncs, imports, reconnects, logs cash, saves, and at many points compares every total the
 * app shows with the facts. Only the bank's website, the clock, and the internet are stand-ins.
 *
 * node worker.js <repo root> <database> <seed>     prints one JSON line
 */
const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const w = require('./world');

const [root, database, seed] = process.argv.slice(2);
Object.assign(process.env, {
    TZ: 'UTC', DB_HOST: process.env.SIM_DB_HOST, DB_PORT: process.env.SIM_DB_PORT, DB_USER: 'root',
    DB_PASSWORD: process.env.SIM_DB_PASSWORD, DB_NAME: database, GEMINI_API_KEY: 'none', BANK_CREDENTIALS_KEY: 'a'.repeat(64),
});
const src = path.join(path.resolve(root), 'backend/src/');
const say = console.log.bind(console);
const errors = [];
console.log = () => {};
console.error = (...a) => { errors.push(a.map((x) => x?.stack || x).join(' ')); };

// ── The clock: JavaScript's and MySQL's ──────────────────────────────────────────────────────
const RealDate = Date;
let now = RealDate.now();
global.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
};
const at = (s) => { now = RealDate.parse(s); };

const pool = require(`${src}config/db`);
const take = pool.getConnection.bind(pool);
pool.getConnection = async () => {
    const conn = await take();
    const stamp = Math.floor(now / 1000);
    const raw = conn.connection;
    if (raw.simStamp !== stamp) { await conn.query(`SET timestamp = ${stamp}`); raw.simStamp = stamp; }
    return conn;
};
pool.query = async (sql, args) => {
    const conn = await pool.getConnection();
    try { return await conn.query(sql, args); } finally { conn.release(); }
};

// ── The internet: exchange rates and the categorizer ─────────────────────────────────────────
global.fetch = async (url, options) => {
    if (String(url).includes('boi.gov.il')) {
        const q = new URL(url);
        const currency = /RER_(\w+)_ILS/.exec(url)[1];
        const lines = ['TIME_PERIOD,OBS_VALUE,UNIT_MULT'];
        for (let d = q.searchParams.get('startperiod'); d <= q.searchParams.get('endperiod'); d = w.add(d, 1)) {
            if (currency === 'USD' && w.published(d)) lines.push(`${d},${w.usdOn(d)},0`);
        }
        return { ok: true, text: async () => lines.join('\n') };
    }
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    const answer = {};
    for (const [, n, description] of prompt.split('Transactions:\n')[1].matchAll(/^(\d+)\. (.*)$/gm)) answer[n] = w.categoryOf(description);
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) };
};

// ── The bank's website ───────────────────────────────────────────────────────────────────────
const world = w.build(Number(seed));
const stub = (file, exports) => { const id = require.resolve(src + file); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const down = (company, day) => world.outage && world.outage.company === company && day >= world.outage.from && day <= world.outage.to;
stub('services/bankScraperService', {
    SCRAPER_ERROR_TYPES: { INVALID_PASSWORD: 'INVALID_PASSWORD' },
    ERROR_MESSAGES: {},
    scrapeAccount: async ({ companyId, startDate }) => {
        const today = w.iso(now);
        if (down(companyId, today)) return { success: false, errorType: 'GENERIC', errorMessage: 'down', accounts: [] };
        const txns = world.feeds[companyId]
            .filter((t) => t.seen <= today && !(t.until && t.until <= today) && RealDate.parse(t.date) >= RealDate.parse(startDate))
            .map(({ seen, until, ...t }) => t);
        return { success: true, accounts: [{ accountNumber: '1', txns }] };
    },
});
stub('utils/push', { sendPush: async () => true });

const { encrypt } = require(`${src}utils/cryptoUtil`);
const scheduler = require(`${src}services/bankSyncScheduler`);
const expense = require(`${src}controllers/expenseController`);
const insights = require(`${src}controllers/insightsController`);
const income = require(`${src}controllers/incomeController`);
const savings = require(`${src}controllers/savingsController`);
const agent = require(`${src}controllers/agentController`);
const banks = require(`${src}controllers/bankConnectionController`);
let health = null;
try { health = require(`${src}controllers/dataHealthController`); } catch { /* not in every version */ }

// The scheduler's two loops queue themselves with setTimeout; here they run when told to.
const realTimeout = global.setTimeout;
let loops = [];
global.setTimeout = (fn, ms, ...a) => {
    if (fn.name === 'run' && ms >= 30000) { loops.push({ fn, ms }); return null; }
    return realTimeout(fn, ms, ...a);
};
const settled = async () => { while (loops.length < 2) await new Promise((ok) => realTimeout(ok, 2)); };
async function sync(ids) {
    ids.forEach(scheduler.requestSyncNow);
    for (let i = 0; i < 30; i++) {
        await settled();
        const due = loops.sort((a, b) => b.ms - a.ms); // the scrape first, then the import
        loops = [];
        await due[0].fn();
        await due[1].fn();
        const [[{ n }]] = await pool.query("SELECT COUNT(*) n FROM bank_transactions_raw WHERE status = 'completed' AND import_status = 'pending_categorization'");
        if (Number(n) === 0) return;
    }
    throw new Error('the import never finished');
}

const call = (fn, extra = {}) => new Promise((ok, no) => {
    const res = {
        code: 200, status(c) { this.code = c; return this; },
        json(b) { this.code >= 400 ? no(new Error(`${this.code} ${JSON.stringify(b)}`)) : ok(b); },
    };
    const req = { user: { user_id: user }, cycleSettings: world.settings, query: {}, body: {}, params: {}, get: () => null, ...extra };
    Promise.resolve(fn(req, res, no)).catch(no);
});

let user;
(async () => {
    at('2026-04-01T05:00:00Z');
    [{ insertId: user }] = await pool.query('INSERT INTO users (email, cycle_anchor_day, salary_day) VALUES (?, ?, ?)',
        [`sim${seed}@example.test`, world.settings.cycle_anchor_day, world.settings.salary_day]);
    const [{ insertId: goal }] = await pool.query("INSERT INTO savings_goals (user_id, name, target_amount) VALUES (?, 'trip', 50000)", [user]);
    await pool.query("INSERT INTO subscriptions (user_id, name, amount, day_of_month, category_id) VALUES (?, 'חדר כושר', ?, 17, (SELECT c.category_id FROM categories c WHERE c.name = 'Entertainment' AND c.user_id IS NULL))", [user, world.gym]);
    scheduler.start();

    const bot = process.env.SIM_PYTHON
        ? spawn(process.env.SIM_PYTHON, [path.join(__dirname, 'bot_totals.py'), root, database], { stdio: ['pipe', 'pipe', 'inherit'] })
        : null;
    const answers = bot && readline.createInterface({ input: bot.stdout })[Symbol.asyncIterator]();
    if (bot) await answers.next();

    const connect = async (company) => (await pool.query(
        'INSERT INTO bank_connections (user_id, company_id, credentials_encrypted) VALUES (?, ?, ?)', [user, company, encrypt('{}')]))[0].insertId;
    const ids = {};
    const lastSync = {};
    const cardFeed = () => world.feeds[world.card].filter((t) => t.status === 'completed');
    let cardFrom = null;
    let saved = 0;
    const baht = [];
    const wrong = [];
    const forecasts = [];
    let checks = 0;
    const expect = (day, what, app, fact) => {
        checks++;
        if (!(Math.abs(app - fact) <= 0.02)) wrong.push({ day, what, app, fact: Math.round(fact * 100) / 100 });
    };

    const events = [...world.events];
    async function live(until) {
        while (events.length && events[0].at < until) {
            const e = events.shift();
            at(e.at);
            if (e.do === 'cash') await call(expense.addExpense, { body: { amount: e.amount, description: 'מזומן', category_id: 1 } });
            if (e.do === 'baht') { await call(expense.addExpense, { body: { amount: e.amount, currency: 'THB', description: 'Bangkok market' } }); baht.push(e); }
            if (e.do === 'save') {
                await call(savings.depositToGoal, { params: { id: goal }, body: { amount: e.amount } });
                saved += e.amount;
                if (e.takeBack) {
                    const [[row]] = await pool.query('SELECT expense_id FROM expenses WHERE goal_id = ? ORDER BY expense_id DESC LIMIT 1', [goal]);
                    await call(expense.deleteExpense, { params: { id: row.expense_id } });
                    saved -= e.amount;
                }
            }
            if (e.do === 'reconnect') {
                await call(banks.deleteConnection, { params: { id: ids[e.company] } });
                ids[e.company] = await connect(e.company);
            }
        }
    }

    const { cycle_anchor_day: anchor } = world.settings;
    let n = 0;
    for (let day = '2026-04-01'; day < '2026-11-30'; day = w.add(day, 1 + (n++ % 3))) {
        await live(`${day}T05:00:00Z`);
        at(`${day}T05:00:00Z`);
        if (day === '2026-04-01') { ids.leumi = await connect('leumi'); ids.hapoalim = await connect('hapoalim'); }
        if (day >= world.connected && !ids[world.card]) ids[world.card] = await connect(world.card);
        await sync(Object.values(ids));
        for (const company of Object.keys(ids)) if (!down(company, day)) lastSync[company] = day;
        if (ids[world.card] && !cardFrom) {
            cardFrom = cardFeed().filter((t) => t.seen <= day).map((t) => t.date.slice(0, 10)).filter((d) => d >= w.add(day, -90)).sort()[0];
        }
        if (day < '2026-06-20') continue;

        // ── Every figure for this moment ────────────────────────────────────────────────────
        const moment = `${day}T12:00:00Z`;
        await live(moment);
        at(moment);
        const known = { bankFrom: w.add('2026-04-01', -90), cardFrom, bankSync: lastSync.leumi, otherSync: lastSync.hapoalim, cardSync: lastSync[world.card] || '0' };
        const fact = w.truth(world, day, known);
        const month = fact.start.slice(0, 7);
        const pnl = await call(expense.getPnL, { query: { month } });
        const ins = await call(insights.getInsights, { query: { month } });
        const bud = await call(expense.getBudgets, { query: { month } });
        const inc = await call(income.getIncomeSummary, { query: { month } });
        const summary = await call(expense.getSummary, { query: { month } });
        expect(day, 'spent: dashboard', pnl.total_expenses, fact.spent);
        expect(day, 'spent: insights', ins.total_spent, fact.spent);
        expect(day, 'spent: categories', bud.budgets.reduce((s, b) => s + b.spent, 0), fact.spent);
        expect(day, 'spent: summary', summary.grand_total, fact.spent);
        expect(day, 'income: dashboard', pnl.total_income_actual, fact.income);
        expect(day, 'income: income page', inc.fixed_total + inc.variable_total, fact.income);
        const snapshot = await call(agent.getSnapshot);
        expect(day, 'spent: assistant', snapshot.spent, fact.spent);
        if (bot) {
            bot.stdin.write(`${JSON.stringify({ user, now: moment })}\n`);
            expect(day, 'spent: bot', JSON.parse((await answers.next()).value).spent, fact.spent);
        }
        const [[g]] = await pool.query('SELECT saved_amount AS n FROM savings_goals WHERE goal_id = ?', [goal]);
        expect(day, 'savings goal', Number(g.n), saved);

        // The change the dashboard shows against the previous cycle to the same day.
        const before = w.cycleStart(w.add(fact.start, -1), anchor);
        const past = await call(expense.getPnL, { query: { month: before.slice(0, 7), as_of_day: String(pnl.cycle_day) } });
        const pastDay = [w.add(before, pnl.cycle_day - 1), w.add(fact.start, -1)].sort()[0];
        const pastFact = w.truth(world, before, { ...known, from: before, to: pastDay });
        expect(day, 'previous cycle to date', past.total_income_actual - past.total_expenses, pastFact.income - pastFact.spent);

        if (health) {
            const h = await call(health.getDataHealth);
            expect(day, 'unconverted amounts pointed out', h.unconverted.length, baht.length);
            const stale = Object.keys(ids).filter((c) => lastSync[c] < w.add(day, -2)).length;
            expect(day, 'stale banks pointed out', h.stale_connections.length, stale);
        } else {
            expect(day, 'unconverted amounts pointed out', 0, baht.length);
        }
        // Compared later with how the cycle ended, for cycles that are over by then.
        if (fact.end <= '2026-11-20') forecasts.push({ start: fact.start, share: pnl.cycle_day / pnl.days_in_cycle, app: pnl.forecasted_net_pnl + (pnl.savings_allocation || 0) });
    }

    const misses = forecasts.map((f) => {
        const end = w.truth(world, f.start, { bankFrom: '2026-01-01', cardFrom, bankSync: '2026-11-29', cardSync: '2026-11-29', from: f.start, to: '2026-11-29' });
        return { share: f.share, error: f.app - (end.income - end.spent), of: world.salary };
    });
    say(JSON.stringify({ seed: Number(seed), checks, wrong, errors: misses, settings: world.settings, card: world.card, connected: world.connected, outage: world.outage }));
    process.exit(0);
})().catch((err) => { process.stderr.write(`account ${seed}: ${err.stack}\n${errors.slice(-3).join('\n')}\n`); process.exit(1); });
