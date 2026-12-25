/**
 * Fills a local test account with data that shows every screen in use.
 *
 *     node scripts/seed_ui_test.js            (API on http://localhost:3301)
 *     node scripts/seed_ui_test.js 3300       (another port)
 *
 * Run it again to put the account back to this starting point: it deletes what the account
 * holds first. It only ever talks to localhost, and dates are relative to today.
 */
const EMAIL = 'uitest@smartfin.test';
const PASSWORD = 'UiTest!2026';
const API = `http://localhost:${Number(process.argv[2]) || 3301}/api`;
const ANCHOR = 10;

let token = '';
async function call(method, path, body, okStatuses = []) {
    const res = await fetch(API + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !okStatuses.includes(res.status)) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    return { ok: res.ok, data };
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function main() {
    const login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD }, [400, 401, 404]);
    const session = login.ok ? login : await call('POST', '/auth/signup', { email: EMAIL, password: PASSWORD, name: 'UI Test' });
    token = session.data.token;

    await call('PATCH', '/settings', { cycle_anchor_day: ANCHOR, salary_day: ANCHOR });
    await call('POST', '/me/onboarded');

    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - (now.getDate() < ANCHOR ? 1 : 0), ANCHOR);
    const cycle = (back) => new Date(start.getFullYear(), start.getMonth() - back, ANCHOR);
    const key = (back) => iso(cycle(back)).slice(0, 7);

    // Back to empty.
    for (let back = 0; back <= 4; back++) {
        for (const e of (await call('GET', `/expenses?month=${key(back)}`)).data) await call('DELETE', `/expenses/${e.expense_id}`);
        for (const i of (await call('GET', `/income?month=${key(back)}`)).data) await call('DELETE', `/income/${i.income_id}`, null, [404]);
    }
    for (const g of (await call('GET', '/savings')).data) await call('DELETE', `/savings/${g.goal_id}`);
    for (const s of (await call('GET', '/subscriptions')).data) await call('DELETE', `/subscriptions/${s.subscription_id}`);
    for (const l of (await call('GET', '/loans')).data.loans) await call('DELETE', `/loans/${l.loan_id}`);

    const cats = Object.fromEntries((await call('GET', '/categories')).data.map((c) => [c.name, c.category_id]));
    const cat = (name) => {
        if (name && !cats[name]) throw new Error(`No category "${name}". There are: ${Object.keys(cats).join(', ')}`);
        return name ? cats[name] : undefined;
    };

    // [day of the cycle, amount, description, category]
    const rows = [
        [0, 4300, 'Rent', 'Housing'], [1, 312, 'Shufersal', 'Food'], [2, 96, 'Falafel and drinks', 'Food'],
        [3, 240, 'Fuel', 'Transport'], [4, 180, 'Concert ticket', 'Entertainment'], [5, 405, 'Electricity', 'Utilities'],
        [6, 389, 'Winter coat', 'Shopping'], [7, 268, 'Shufersal', 'Food'], [9, 74, 'Taxi', 'Transport'],
        [11, 154, 'Dinner out', 'Food'], [12, 88, 'Cinema', 'Entertainment'], [13, 47, undefined, undefined],
        [16, 290, 'Weekly shop', 'Food'], [19, 210, 'Fuel', 'Transport'], [22, 130, 'Bar', 'Entertainment'],
        [26, 245, 'Weekly shop', 'Food'],
    ];
    const scale = [1, 1.12, 0.9, 1.05];
    for (let back = 3; back >= 0; back--) {
        const from = cycle(back);
        for (const [day, amount, description, name] of rows) {
            const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + day);
            if (d > now) continue;
            await call('POST', '/expenses', {
                amount: name === 'Housing' ? amount : Math.round(amount * scale[back]),
                currency: 'ILS', description, category_id: cat(name), source: 'web', date: iso(d),
            });
        }
        await call('POST', '/income', { source: 'Salary', amount: 14000, currency: 'ILS', type: 'fixed', month: key(back) });
        if (back !== 1) await call('POST', '/income', { source: 'Freelance', amount: 1200, currency: 'ILS', type: 'variable', month: key(back) });
    }

    // Paid in other currencies: listed in shekels, at that day's rate, with the original beside it.
    for (const [day, amount, currency, description] of [[2, 100, 'USD', 'Online course'], [8, 40, 'EUR', 'Train tickets']]) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + day);
        if (d <= now) await call('POST', '/expenses', { amount, currency, description, source: 'web', date: iso(d) });
    }

    // One budget with room, one close to its limit, one over it.
    for (const [name, monthly_limit] of [['Food', 900], ['Transport', 700], ['Entertainment', 250], ['Shopping', 600]]) {
        await call('POST', '/budgets', { category_id: cat(name), monthly_limit, carry_over: false });
    }

    for (const [name, amount, day_of_month, paused] of [['Netflix', 54.9, 26, false], ['Spotify', 21.9, 3, false], ['Gym', 189, 1, false], ['iCloud', 11.9, 18, true]]) {
        const s = await call('POST', '/subscriptions', { name, amount, currency: 'ILS', day_of_month });
        if (paused) await call('PUT', `/subscriptions/${s.data.subscription_id}/pause`, { paused: true });
    }

    await call('POST', '/subscriptions', { name: 'ChatGPT', amount: 20, currency: 'USD', day_of_month: 5 });

    // "Trip to Rome" is 200 short: a deposit of 200 completes it.
    for (const [goal, deposits] of [
        [{ name: 'Trip to Rome', target_amount: 1500, monthly_allocation: 300 }, [800, 500]],
        [{ name: 'Emergency fund', target_amount: 20000, monthly_allocation: 500 }, [600]],
        [{ name: 'Index fund', target_amount: null, monthly_allocation: 400, is_ongoing: true }, [400]],
    ]) {
        const g = await call('POST', '/savings', { currency: 'ILS', ...goal });
        for (const amount of deposits) await call('POST', `/savings/${g.data.goal_id}/deposit`, { amount });
    }

    await call('POST', '/loans', {
        lender: 'Bank Leumi', loan_type: 'loan', original_amount: 60000, outstanding_balance: 42000,
        interest_rate: 5.2, monthly_payment: 1200, remaining_payments: 38, payment_day: 15,
    });
    console.log(`Ready: ${EMAIL}. The password is at the top of this file.`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
