/**
 * An invented account with known answers.
 *
 * Eleven months of a household's money, written down as facts first (who was paid, how much,
 * on which day, when the bank reported it), and only then turned into what a bank and a card
 * issuer would send. The simulation compares every figure the app shows with the facts, so
 * nothing here may use the app's own code.
 */
const DAY = 86400000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const add = (day, n) => iso(Date.parse(day) + n * DAY);
const cents = (n) => Math.round(n * 100) / 100;

/** Small seeded generator, so a failing world can be run again by its number. */
function rng(seed) {
    let a = seed * 2654435761 >>> 0;
    const next = () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
        next,
        int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
        pick: (xs) => xs[Math.floor(next() * xs.length)],
        chance: (p) => next() < p,
    };
}

const START = '2026-01-01';
const END = '2026-12-01';
const MONTHS = Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);

/** The published dollar rate: weekdays only, the last one before a weekend applies to it. */
const usdOn = (day) => 3 + (Number(day.slice(8)) % 7) / 100;
const published = (day) => ![0, 6].includes(new Date(day).getUTCDay());
function usdRate(day) {
    let d = day;
    while (!published(d)) d = add(d, -1);
    return usdOn(d);
}

/** Anchor-day cycles, written independently of the app's own resolver. */
function cycleStart(day, anchor) {
    const [y, m, d] = day.split('-').map(Number);
    return iso(Date.UTC(y, d >= anchor ? m - 1 : m - 2, anchor));
}
function nextStart(start) {
    const [y, m, d] = start.split('-').map(Number);
    return iso(Date.UTC(y, m, d));
}

const SHOPS = [['שופרסל דיל', 40, 420], ['רמי לוי', 60, 500], ['מסעדת הגן', 60, 260], ['ארומה', 14, 60], ['זארה', 90, 400], ['סונול', 120, 320]];
const CATEGORY = { שופרסל: 'Food', רמי: 'Food', מסעדת: 'Food', ארומה: 'Food', זארה: 'Shopping', שכר: 'Housing', AMAZON: 'Shopping', חדר: 'Entertainment' };
const categoryOf = (description) => CATEGORY[description.split(' ')[0]] || null;

/**
 * @returns {{settings, card, salary, facts, feeds, events, car, tuition}}
 *   facts   { day, spent?, income?, cycleDay?, seen, bill?, group? }: what is true. `seen` is
 *           when the app can first know it; `cycleDay` the day that decides the cycle.
 *   feeds   company → what the scraper returns, each row with `seen` and maybe `until`
 *   events  things the user does in the app
 */
function build(seed) {
    const r = rng(seed);
    const anchor = r.pick([1, 1, 10, 10, 15, 20]);
    // Some banks post the salary a day or two ahead every month, and the first one may be part of a
    // month. It matters where the cycle opens on payday, so these accounts are set that way.
    const ahead = seed % 3 === 0 ? 1 + (seed % 2) : 0;
    const otherDay = r.pick([1, 9, 10, 10, 28]);
    const salaryDay = ahead ? anchor : otherDay;
    const card = r.pick(['visaCal', 'max', 'isracard']);
    const lump = { visaCal: 'כרטיסי אשראי-י', max: 'מקס איט פיננסים', isracard: 'ישראכרט בע"מ' }[card];
    const connected = r.chance(0.3) ? '2026-06-05' : '2026-04-01'; // the card; the bank is always the latter
    const facts = [];
    const feeds = { leumi: [], hapoalim: [], [card]: [] };
    const events = [];
    const txn = (day, amount, description, seen = day, extra = {}) => ({
        date: `${day}T00:00:00.000Z`, chargedAmount: cents(amount), chargedCurrency: 'ILS', description, status: 'completed', seen, ...extra,
    });

    const salary = r.int(90, 200) * 100;
    const rent = r.int(35, 60) * 100;
    const rentDay = r.int(1, 25);
    const loan = r.int(8, 15) * 100;
    const gym = r.int(150, 300);
    for (const m of MONTHS) {
        // Paid before a weekend when payday falls on one. It is still that payday's salary.
        const payday = `${m}-${String(salaryDay).padStart(2, '0')}`;
        let paid = payday;
        while ([5, 6].includes(new Date(paid).getUTCDay())) paid = add(paid, -1);
        paid = add(paid, -ahead);
        const amount = cents(salary * (1 + (r.next() - 0.5) * 0.06) * (ahead && m === MONTHS[0] ? 0.4 : 1));
        facts.push({ day: paid, income: amount, cycleDay: payday, seen: paid });
        feeds.leumi.push(txn(paid, amount, 'משכורת אלפא מערכות'));

        const bill = (day, sum, description) => {
            const seen = add(day, r.int(0, 2));
            facts.push({ day, spent: sum, seen });
            feeds.leumi.push(txn(day, -sum, description, seen));
        };
        bill(`${m}-${String(rentDay).padStart(2, '0')}`, rent, 'שכר דירה ועד');
        bill(`${m}-12`, loan, 'פרעון הלוואה');

        // Its own money, moved. Never income and never spending.
        if (r.chance(0.35)) {
            const sum = r.int(5, 40) * 1000;
            feeds.leumi.push(txn(`${m}-08`, -sum, 'הפקדה לפיקדון'), txn(`${m}-22`, sum + 0, 'פדיון פיקדון'));
        }
        if (r.chance(0.5)) {
            const sum = r.int(10, 60) * 50;
            const day = `${m}-${String(r.int(3, 26)).padStart(2, '0')}`;
            const arrives = add(day, r.int(0, 1));
            feeds.leumi.push(txn(day, -sum, 'העברה לחשבון אחר'));
            feeds.hapoalim.push(txn(arrives, sum, 'העברה מחשבון אחר'));
            // Until the other half is there, one half alone is a payment like any other.
            facts.push({ day, spent: sum, seen: day, otherHalf: arrives });
            facts.push({ day: arrives, income: sum, cycleDay: arrives, seen: arrives, otherHalf: day, at: 'hapoalim' });
        }
        // A friend pays back a share of a meal.
        if (r.chance(0.6)) {
            const day = `${m}-${String(r.int(2, 27)).padStart(2, '0')}`;
            const sum = r.int(40, 200);
            facts.push({ day, spent: -sum, seen: day });
            feeds.leumi.push(txn(day, sum, 'זיכוי מביט'));
        }
        // Freelance work, once in a while.
        if (r.chance(0.3)) {
            const day = `${m}-${String(r.int(2, 27)).padStart(2, '0')}`;
            const sum = r.int(5, 25) * 100;
            facts.push({ day, income: sum, cycleDay: day, seen: day });
            feeds.leumi.push(txn(day, sum, `לקוח ${m.slice(5)}`));
        }
    }

    // The card: purchases billed to the bank in one lump on the 10th.
    const billOn = (day) => (Number(day.slice(8)) < 3 ? `${day.slice(0, 7)}-10` : `${nextStart(`${day.slice(0, 7)}-01`).slice(0, 7)}-10`);
    const bills = new Map();
    const buy = (day, amount, description, seen = day, extra = {}) => {
        const on = billOn(day);
        const ils = extra.chargedCurrency === 'USD' ? cents(amount * usdRate(day)) : amount;
        bills.set(on, cents((bills.get(on) || 0) + ils));
        facts.push({ day, spent: ils, seen, bill: on });
        // As the scrapers give it: Israeli midnight, in UTC.
        feeds[card].push(txn(day, -amount, description, seen, { processedDate: `${add(on, -1)}T21:00:00.000Z`, ...extra }));
    };
    for (let day = START; day < END; day = add(day, 1)) {
        const n = r.pick([0, 1, 1, 2, 3]);
        for (let i = 0; i < n; i++) {
            const [shop, lo, hi] = r.pick(SHOPS);
            const amount = cents(lo + r.next() * (hi - lo));
            const late = r.chance(0.12) ? r.int(4, 20) : 0; // reported to the issuer days later
            if (r.chance(0.08)) {
                // Seen pending first; settles two days on, sometimes with a tip added.
                const settles = add(day, late + 2);
                const last = r.chance(0.5) ? cents(amount * 1.12) : amount;
                feeds[card].push(txn(day, -amount, shop, add(day, late), { status: 'pending', until: settles }));
                buy(day, last, shop, settles);
            } else {
                buy(day, amount, shop, add(day, late));
                if (r.chance(0.03)) buy(day, amount, shop, add(day, late)); // the same coffee, twice
            }
        }
        if (r.chance(0.02)) buy(day, r.int(10, 80), 'AMAZON US', day, { chargedCurrency: 'USD' });
        if (r.chance(0.02)) buy(day, -r.int(50, 300), 'זארה'); // a return
        if (day.endsWith('-17')) buy(day, gym, 'חדר כושר הולמס', add(day, r.int(0, 3)));
    }
    // A car, paid for by a loan three days earlier, which is repaid from two months later.
    let car = null;
    if (seed % 2 === 0) {
        const m = MONTHS[5 + (seed % 3)];
        const first = `${MONTHS[MONTHS.indexOf(m) + 2]}-15`;
        car = { amount: 10000, monthly: 720, boughtOn: `${m}-16`, loanOn: `${m}-13`, first, paid: [] };
        feeds.leumi.push(txn(car.loanOn, car.amount, 'מגדל מקפת קרנות'), txn(car.boughtOn, -car.amount, 'רכישת רכב'));
        // Received, but owed: from the first day it lowers what was spent, and is never income.
        facts.push({ day: car.loanOn, spent: -car.amount, seen: car.loanOn }, { day: car.boughtOn, spent: car.amount, seen: car.boughtOn });
        for (const due of MONTHS.map((x) => `${x}-15`).filter((d) => d >= first)) {
            feeds.leumi.push(txn(due, -car.monthly, 'מגדל ביטוח ופנסיה'));
            facts.push({ day: due, spent: car.monthly, seen: due });
            car.paid.push(due);
        }
    }
    // Tuition in four card payments, and then no more.
    let tuition = null;
    if (seed % 3 !== 0) {
        tuition = { monthly: 1069, dates: MONTHS.slice(4, 8).map((m) => `${m}-12`) };
        tuition.dates.forEach((day, i) => buy(day, tuition.monthly, 'שנקר שכר לימוד', day,
            { type: 'installments', originalAmount: -4 * tuition.monthly, installments: { number: i + 1, total: 4 } }));
    }
    for (const [on, total] of bills) {
        if (on >= END) continue;
        feeds.leumi.push(txn(on, -total, lump, add(on, 1)));
    }

    // What the user does in the app. Cash, sometimes after midnight.
    for (let day = '2026-04-20'; day < END; day = add(day, r.int(4, 12))) {
        const amount = r.int(10, 150);
        const night = r.chance(0.3);
        events.push({ at: night ? `${add(day, -1)}T22:20:00Z` : `${day}T08:00:00Z`, do: 'cash', amount, day });
        facts.push({ day, spent: amount, seen: '2026-01-01', cash: true });
    }
    for (const m of MONTHS.slice(4)) {
        if (r.chance(0.6)) events.push({ at: `${m}-14T09:00:00Z`, do: 'save', amount: r.int(2, 10) * 100, takeBack: r.chance(0.3) });
        if (r.chance(0.3)) events.push({ at: `${m}-25T09:00:00Z`, do: 'baht', amount: r.int(500, 3000) });
    }
    if (r.chance(0.4)) events.push({ at: '2026-07-19T06:00:00Z', do: 'reconnect', company: r.pick(['leumi', card]) });
    const outage = r.chance(0.4) ? { company: r.pick(['leumi', card]), from: '2026-08-03', to: add('2026-08-03', r.int(5, 18)) } : null;

    return {
        seed, settings: { cycle_anchor_day: anchor, salary_day: salaryDay }, card, lump, connected, outage, salary, gym, car, tuition,
        facts, feeds, events: events.sort((a, b) => a.at.localeCompare(b.at)),
    };
}

/**
 * The true totals of the cycle holding `day`, from what could be known by then.
 * `synced` gives each company's last good sync; `first` the earliest purchase its card reported.
 */
function truth(world, day, { bankFrom, cardFrom, bankSync, otherSync = bankSync, cardSync, from, to = day }) {
    const start = from || cycleStart(day, world.settings.cycle_anchor_day);
    const end = nextStart(start);
    const inside = (d) => d >= start && d < end && d <= to;
    let spent = 0;
    let income = 0;
    for (const f of world.facts) {
        if (f.otherHalf && f.otherHalf <= (f.at ? bankSync : otherSync)) continue;
        if (f.income) {
            if (f.day >= bankFrom && f.seen <= (f.at ? otherSync : bankSync) && f.day <= to && f.cycleDay >= start && f.cycleDay < end) income += f.income;
        } else if (f.cash) {
            if (inside(f.day)) spent += f.spent;
        } else if (f.bill) {
            if (cardFrom && f.day >= cardFrom) {
                if (f.seen <= cardSync) spent += inside(f.day) ? f.spent : 0;
                // The card has stopped answering, but the bank shows what it was charged.
                else if (cardSync < add(f.bill, -2) && add(f.bill, 1) <= bankSync && inside(f.bill)) spent += f.spent;
            } else if (f.bill >= bankFrom && add(f.bill, 1) <= bankSync && inside(f.bill)) {
                spent += f.spent; // known only as part of the bank's lump
            }
        } else if (f.day >= bankFrom && f.seen <= bankSync && inside(f.day)) spent += f.spent;
    }
    return { start, end, spent: cents(spent), income: cents(income) };
}

module.exports = { build, truth, usdOn, published, categoryOf, add, iso, cycleStart, nextStart };
