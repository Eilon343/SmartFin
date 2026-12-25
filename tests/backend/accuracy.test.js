/**
 * The rules that decide whether a bank row is counted, once, in the right cycle, at the right
 * amount. Each case here is a way the totals were once wrong without any sign of it.
 * tests/simulation runs the same rules end to end against a real database.
 */
const { amountsToKeep } = require('../../backend/src/services/settlements');
const { isOwnTransfer, pairTransfers, reconcileTransfers } = require('../../backend/src/services/ownTransfers');
const { matchRevisions, pairCopies } = require('../../backend/src/services/importLedger');
const { assignCycles } = require('../../backend/src/services/incomeCycles');
const { stillExpected } = require('../../backend/src/services/expected');
const { matchCommitted } = require('../../backend/src/services/committed');
const cy = require('../../backend/src/services/cycle');
const dataHealth = require('../../backend/src/controllers/dataHealthController');
const db = require('./setup/dbMock');

describe('card settlements on the bank account', () => {
    const lump = (id, date, amount = 3000) => ({ id, date, amount, description: 'ישראכרט בע"מ' });
    const feed = (o = {}) => ({ start: '2026-06-01', lastGood: '2026-12-01', billed: [], orphans: [], ...o });

    test('is left out when the card reported the whole period', () => {
        expect(amountsToKeep([lump(1, '2026-10-02')], feed()).get(1)).toBe(0);
    });
    test('stays when it is older than anything the card reported', () => {
        expect(amountsToKeep([lump(1, '2026-05-02')], feed()).get(1)).toBe(3000);
    });
    test('stays without a card', () => {
        expect(amountsToKeep([lump(1, '2026-10-02')], feed({ start: null, lastGood: null })).get(1)).toBe(3000);
    });
    test('keeps only what the card did not report', () => {
        const f = feed({ billed: [{ on: '2026-06-10', amount: 1200 }, { on: '2026-07-10', amount: 900 }] });
        expect(amountsToKeep([lump(1, '2026-06-10')], f).get(1)).toBe(1800);
    });
    test('comes back when the card has stopped syncing', () => {
        const f = feed({ lastGood: '2026-09-01', billed: [{ on: '2026-09-10', amount: 500 }] });
        expect(amountsToKeep([lump(1, '2026-10-10')], f).get(1)).toBe(3000);
    });
});

describe('money moved between own accounts', () => {
    test.each(['פדיון פיקדון', 'הפקדה לפיקדון', 'העברה מחשבון חיסכון', 'קניית ני"ע'])('%s is neither income nor spending', (d) => {
        expect(isOwnTransfer(d)).toBe(true);
    });
    test.each(['ריבית על פיקדון', 'משכורת', 'חיסכון לכל ילד', 'שופרסל', null])('%s is counted', (d) => {
        expect(isOwnTransfer(d)).toBe(false);
    });

    const row = (id, account, date, amount, description = 'העברה לחשבון') => ({ id, account, date, amount, description });
    test('pairs the two halves', () => {
        expect(pairTransfers([row(1, 'a', '2026-10-05', -500), row(2, 'b', '2026-10-06', 500)])).toHaveLength(1);
    });
    test.each([
        ['the same account', row(2, 'a', '2026-10-06', 500)],
        ['another amount', row(2, 'b', '2026-10-06', 501)],
        ['another week', row(2, 'b', '2026-10-15', 500)],
        ['a person paying back', row(2, 'b', '2026-10-06', 500, 'העברה ב BIT')],
        ['a salary', row(2, 'b', '2026-10-06', 500, 'משכורת')],
    ])('does not pair %s', (_what, other) => {
        expect(pairTransfers([row(1, 'a', '2026-10-05', -500), other])).toHaveLength(0);
    });

    test('takes out a half that comes back alone after a reconnect', async () => {
        const base = { expense_id: null, income_id: null, description: 'העברה לחשבון' };
        db.query.mockResolvedValueOnce([[
            { ...base, id: 1, account: 'a', date: '2026-10-05', amount: '-500.00', expense_id: 9, done: 0 },
            { ...base, id: 2, account: 'b', date: '2026-10-06', amount: '500.00', done: 1 },
        ]]);
        db.getConnection.mockResolvedValue(db._conn);
        db._conn.query.mockResolvedValue([{}]);
        expect(await reconcileTransfers(1)).toBe(1);
        expect(db._conn.query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM expenses'), [9]);
    });
});

describe('a transaction the bank corrected', () => {
    const t = (o) => ({ account: '1', date: '2026-10-05', amount: -100, description: 'מסעדה', ...o });
    test('replaces the stored one when a tip was added', () => {
        const [a, b] = [t({ amount: -108 }), t()];
        expect(matchRevisions([a], [b]).get(a)).toBe(b);
    });
    test.each([['a much larger one', { amount: -300 }], ['a refund', { amount: 100 }], ['a later one', { date: '2026-10-15' }], ['another account', { account: '2' }]])(
        'does not take %s for it', (_what, o) => expect(matchRevisions([t(o)], [t()]).size).toBe(0));
    test('one stored row answers for one new row only', () => {
        expect(matchRevisions([t({ amount: -101 }), t({ amount: -102 })], [t()]).size).toBe(1);
    });
});

describe('second copies from an account connected again', () => {
    const r = (id, staged, o = {}) => ({ id, staged, date: '2026-10-05', amount: '-20.00', description: 'ארומה', ...o });
    test('one left behind takes over one copy', () => {
        expect(pairCopies([r(1, 0), r(9, 1)])).toEqual([[1, 9]]);
    });
    test('two equal purchases stay two', () => {
        expect(pairCopies([r(1, 0), r(2, 0), r(8, 1), r(9, 1)])).toEqual([[1, 8], [2, 9]]);
        expect(pairCopies([r(8, 1), r(9, 1)])).toEqual([]);
    });
    test('a row that differs in anything stays', () => {
        expect(pairCopies([r(1, 0), r(9, 1, { amount: '-21.00' }), r(10, 1, { date: '2026-10-06' })])).toEqual([]);
    });
});

describe('which cycle a payment belongs to', () => {
    const s = { cycle_anchor_day: 10, salary_day: 10 };
    const run = (dates, o = {}) => {
        const out = assignCycles(dates.map((d, i) => ({ income_id: i, date: [d].flat()[0], payer: 'עבודה', amount: [d].flat()[1] || 15000, ...o })), s);
        return dates.map((_, i) => out.get(i).month);
    };
    test('by its date, not by its calendar month', () => {
        expect(run(['2026-10-05'])).toEqual(['2026-09']);
        expect(run(['2026-10-10'])).toEqual(['2026-10']);
    });
    test('a salary paid before a weekend is still that payday\'s', () => {
        expect(run(['2026-08-10', '2026-09-10', '2026-10-08', '2026-11-10'])).toEqual(['2026-08', '2026-09', '2026-10', '2026-11']);
    });
    test('one the bank calls a salary goes by the payday the user set, with no history', () => {
        const pays = [['2026-10-12', 2300], ['2026-11-08', 7200], ['2026-12-09', 7150]];
        expect(run(pays, { salary: true })).toEqual(['2026-10', '2026-11', '2026-12']);
        expect(run(['2026-12-04'], { salary: true })).toEqual(['2026-11']); // six days is not early
        expect(run(['2026-12-09'])).toEqual(['2026-11']); // any other payment goes by its date
        const at = (set) => assignCycles([{ income_id: 1, date: '2026-12-09', payer: 'x', amount: 1, salary: true }], set).get(1).counted_on;
        expect(at({ cycle_anchor_day: 10, salary_day: 1 })).toBe('2026-12-09');
        expect(at({ cycle_anchor_day: 10, salary_day: 12 })).toBe('2026-12-10');
    });
    test('two payments of one payer that are not alike are not a salary', () => {
        expect(run([['2026-05-16', 2000], ['2026-06-08', 1200]])).toEqual(['2026-05', '2026-05']);
        expect(run([['2026-05-12', 2000], ['2026-06-08', 1200]])).toEqual(['2026-05', '2026-05']);
        // Now and then from one client, near the end of a cycle by chance.
        expect(run([['2026-01-20', 1900], ['2026-09-13', 1500], ['2026-10-07', 2300]])[2]).toBe('2026-09');
    });
});

describe('what a cycle still has coming', () => {
    const monthly = (day, amount = 15000, key = 'עבודה') => ['2026-08', '2026-09', '2026-10'].map((cycle) => ({ cycle, key, amount, day }));
    const at = (dayIndex) => ({ month: '2026-11', dayIndex, remainingShare: (30 - dayIndex) / 30 });
    test('a salary that arrived does not arrive again', () => {
        expect(stillExpected([...monthly(1), { cycle: '2026-11', key: 'עבודה', amount: 15000, day: 1 }], at(6))).toBe(0);
    });
    test('a salary due later is expected whole', () => {
        expect(stillExpected(monthly(28), at(20))).toBe(15000);
    });
    test('one long overdue is not', () => {
        expect(stillExpected(monthly(1), at(20))).toBe(0);
    });
    test('nothing is expected of a cycle that is over', () => {
        expect(stillExpected(monthly(28), { month: '2026-11', dayIndex: 30, remainingShare: 0 })).toBe(0);
    });
});

describe('charges and the rows that paid them', () => {
    const sub = { name: 'Netflix', amount: 50, day_of_month: 20, category_id: 4 };
    const row = (date, o = {}) => ({ date, amount: 50, description: 'NETFLIX.COM', category_id: 4, ...o });
    const due = '2026-11-20';
    test('posted early: not still ahead', () => {
        expect(matchCommitted([row('2026-11-18')], { subscriptions: [sub] }).isAhead(sub, due, '2026-11-19')).toBe(false);
    });
    test('posted late: still ahead until it is there', () => {
        const { isAhead } = matchCommitted([row('2026-10-20')], { subscriptions: [sub] });
        expect(isAhead(sub, due, '2026-11-22')).toBe(true);
        expect(isAhead(sub, due, '2026-11-30')).toBe(false);
    });
    test('a row pays one charge, not two', () => {
        const other = { ...sub, name: 'netflix.com' };
        expect(matchCommitted([row('2026-11-18')], { subscriptions: [sub, other] }).committed.size).toBe(1);
        const m = matchCommitted([row('2026-11-18')], { subscriptions: [sub, other] });
        expect([m.paid(sub, due), m.paid(other, due)]).toEqual([true, false]);
    });
    test('found by price, category and day when the name says nothing', () => {
        const gym = { name: 'gym', amount: 200, day_of_month: 5, category_id: 4 };
        const charge = row('2026-11-06', { amount: 200, description: 'HOLMES PL 0412' });
        expect(matchCommitted([charge], { subscriptions: [gym] }).paid(gym, '2026-11-05')).toBe(true);
        expect(matchCommitted([{ ...charge, category_id: 1 }], { subscriptions: [gym] }).paid(gym, '2026-11-05')).toBe(false);
    });
});

describe('today, just after midnight in Israel', () => {
    // 1 November 00:30 in Israel; still 31 October on the server.
    const now = new Date('2026-10-31T22:30:00Z');
    test('is the Israeli day, for the cycle and for the row', () => {
        expect(cy.todayISO(now)).toBe('2026-11-01');
        expect(cy.nowForSql(now)).toBe('2026-11-01 00:00:00');
        expect(cy.nowForSql(new Date('2026-11-01T10:15:00Z'))).toBe('2026-11-01 10:15:00');
    });
});

describe('GET /data-health', () => {
    test('points out what the totals are missing, and what was left out on purpose', async () => {
        const old = new Date(Date.now() - 5 * 86400000);
        db.query
            .mockResolvedValueOnce([[{ kind: 'expense', id: 1, description: 'Bangkok', original_amount: '900.00', original_currency: 'THB' }]])
            .mockResolvedValueOnce([[{ n: 2 }]])
            .mockResolvedValueOnce([[
                { name: 'Max', status: 'error', last_sync_at: old, created_at: old },
                { name: 'Leumi', status: 'active', last_sync_at: new Date(), created_at: old },
                { name: 'New', status: 'pending_first_sync', last_sync_at: null, created_at: new Date() },
            ]])
            .mockResolvedValueOnce([[{ id: 5, date: '2026-12-10', description: 'ישראכרט', charged_amount: '-3000.00', skip_reason: null }]]);
        const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
        await dataHealth.getDataHealth({ user: { user_id: 7 } }, res);
        const out = res.json.mock.calls[0][0];
        expect(out.unconverted[0].original_amount).toBe(900);
        expect(out.failed_imports).toBe(2);
        expect(out.stale_connections.map((c) => c.name)).toEqual(['Max']);
        expect(out.left_out).toEqual([{ id: 5, date: '2026-12-10', description: 'ישראכרט', amount: -3000, reason: 'card_settlement' }]);
        for (const [, params] of db.query.mock.calls) expect(params[0]).toBe(7);
    });
});
