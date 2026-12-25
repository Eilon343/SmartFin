const request = require('supertest');
const app = require('./setup/testApp');
const db = require('./setup/dbMock');
const { authHeader, TEST_USER } = require('./setup/authHelper');
const { dueInCycle, estimatePayments, nextDueDate, paymentsLeft } = require('../../backend/src/services/loanSchedule');
const { unusualIncome, unusualExpenses } = require('../../backend/src/services/unusual');
const { matchCommitted } = require('../../backend/src/services/committed');
const { namesLender } = require('../../backend/src/services/loanPayments');
const cy = require('../../backend/src/services/cycle');

const SETTINGS = { cycle_anchor_day: 10, salary_day: 10 };
const DECEMBER = cy.resolveCycle('2026-12', SETTINGS); // 10 Dec to 9 Jan

describe('a loan taken in December and repaid from February', () => {
    const loan = { original_amount: '10000', outstanding_balance: '10000', monthly_payment: '720', next_payment_date: '2027-02-10', payment_day: null, remaining_payments: null };
    const due = (key, over = {}, today = '2026-12-25') => dueInCycle({ ...loan, ...over }, cy.resolveCycle(key, SETTINGS), today);

    it('owes nothing until its first payment', () => {
        expect(due('2026-12')).toBeNull();
        expect(due('2027-01')).toBeNull();
        expect(due('2027-02')).toBe('2027-02-10');
        expect(due('2027-03')).toBe('2027-03-10');
    });
    it('stops after its last payment', () => {
        expect(estimatePayments(loan)).toBe(14);
        expect(due('2028-03')).toBe('2028-03-10'); // the 14th
        expect(due('2028-04')).toBeNull();
        expect(due('2027-04', { remaining_payments: 2 })).toBeNull();
        expect(paymentsLeft({ ...loan, outstanding_balance: '0' })).toBe(0);
    });
    it('counts interest when it is known', () => {
        expect(estimatePayments({ ...loan, interest_rate: 9 })).toBe(15);
        expect(estimatePayments({ ...loan, interest_rate: 100 })).toBeNull(); // never paid off
    });
    it('shows the first payment as the next one, with a payment day or without', () => {
        expect(nextDueDate(loan, '2026-12-25')).toBe('2027-02-10');
        expect(nextDueDate({ ...loan, payment_day: 2, next_payment_date: '2027-02-04' }, '2026-12-25')).toBe('2027-02-02');
        expect(nextDueDate(loan, '2027-02-11')).toBe('2027-03-10');
    });
    it('works as before for a loan with only a payment day', () => {
        expect(dueInCycle({ monthly_payment: 500, payment_day: 5 }, DECEMBER, '2026-12-25')).toBe('2027-01-05');
        expect(dueInCycle({ monthly_payment: 500 }, DECEMBER, '2026-12-25')).toBeNull();
    });
    it('is not paid by the repayments of an older loan of a similar size', () => {
        const row = (date, amount, description) => ({ date, amount, description, category: 'Loans', category_id: 1 });
        const mine = { ...loan, lender: 'מגדל מקפת קרנות' };
        const old = ['2026-12-12', '2027-01-12', '2027-02-08'].map((d) => row(d, 800, 'פרעון הלוואה'));
        expect(matchCommitted(old, { loans: [mine] }).paid(mine, '2027-02-10')).toBe(false);
        expect(matchCommitted([...old, row('2027-02-10', 720, 'מגדל ביטוח')], { loans: [mine] }).paid(mine, '2027-02-10')).toBe(true);
    });
    it('is recognised by the lender\'s name', () => {
        expect(namesLender('מגדל מקפת קרנות', 'מגדל חברה לביטוח')).toBe(true);
        expect(namesLender('הלוואת רכב בלאומי', 'החזר הלוואה')).toBe(false);
    });
});

describe('what the app asks about', () => {
    const range = { from: '2026-11-10', today: '2026-12-25' };
    const income = (over) => ({ source: 'Bank Sync', description: 'מגדל מקפת קרנות', amount: 10000, date: '2026-12-13', confirmed: 0, ...over });
    it('asks about a large payment from someone seen once', () => {
        expect(unusualIncome([income()], range)).toHaveLength(1);
    });
    it.each([
        ['a salary', [income({ description: 'משכורת' })]],
        ['one already confirmed', [income({ confirmed: 1 })]],
        ['one typed in by hand', [income({ source: 'Gift' })]],
        ['a small one', [income({ amount: 300 })]],
        ['an old one', [income({ date: '2026-08-01' })]],
        ['a payer who paid before', [income(), income({ date: '2026-07-13' })]],
    ])('does not ask about %s', (_, rows) => {
        expect(unusualIncome(rows, range)).toHaveLength(0);
    });

    const groceries = Array.from({ length: 10 }, () => ({ description: 'שופרסל', amount: 200, date: '2026-12-01', one_off: null, is_fixed: 0, installment: 0 }));
    const car = (over) => ({ description: 'רכישת רכב', amount: 10000, date: '2026-12-16', one_off: null, is_fixed: 0, installment: 0, ...over });
    it('asks about a purchase far above the usual', () => {
        expect(unusualExpenses([...groceries, car()], range)).toHaveLength(1);
    });
    it.each([
        ['one answered yes', { one_off: 1 }], ['one answered no', { one_off: 0 }], ['rent', { is_fixed: 1 }],
        ['a card instalment', { installment: 1, amount: 1069 }], ['an ordinary purchase', { amount: 900 }],
        ['a payment still to come', { date: '2027-01-05' }],
    ])('does not ask about %s', (_, over) => {
        expect(unusualExpenses([...groceries, car(over)], range)).toHaveLength(0);
    });
});

describe('GET /api/pnl with a car bought on a loan', () => {
    const clock = (now) => jest.useFakeTimers({
        now: new Date(now),
        doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
            'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'],
    });
    afterEach(() => jest.useRealTimers());

    const spend = (month, date, total, over = {}) => ({ month, on_date: date, total: String(total), is_fixed: 0, category: 'Food', description: 'שופרסל', one_off: null, ...over });
    const past = ['2026-09', '2026-10', '2026-11'].flatMap((m) => [spend(m, `${m}-15`, 1500), spend(m, `${m}-25`, 1500)]);
    const usual = [spend('2026-12', '2026-12-12', 800), spend('2026-12', '2026-12-20', 700)];
    const car = (one_off) => spend('2026-12', '2026-12-16', 10000, { category: 'Transport', description: 'רכישת רכב', one_off });
    const payout = spend('2026-12', '2026-12-13', -10000, { category: 'Loans', is_fixed: 1, description: 'מגדל', one_off: 1 });

    async function pnl(rows, history = past) {
        clock('2026-12-25T10:00:00Z');
        const total = (fixed) => rows.filter((r) => r.is_fixed === fixed).reduce((s, r) => s + Number(r.total), 0);
        db.query
            .mockResolvedValueOnce([[{ user_id: TEST_USER.user_id, ...SETTINGS }]])
            .mockResolvedValueOnce([[{ is_fixed: 0, total: total(0), ahead: 0 }, { is_fixed: 1, total: total(1), ahead: 0 }]])
            .mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ total: 0 }]])
            .mockResolvedValueOnce([[{ total: 7000 }]]).mockResolvedValueOnce([[{ total: 0 }]])
            .mockResolvedValueOnce([[]]).mockResolvedValueOnce([[...history, ...rows]])
            .mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);
        return (await request(app).get('/api/pnl?month=2026-12').set(authHeader())).body;
    }

    it('forecasts the same as if neither had happened, and says what is inside the total', async () => {
        const without = await pnl(usual);
        const withBoth = await pnl([...usual, car(1), payout]);
        expect(withBoth.total_expenses).toBe(1500);
        expect(withBoth.forecasted_net_pnl).toBeCloseTo(without.forecasted_net_pnl, 2);
        expect(withBoth.variable_expense_avg).toBe(without.variable_expense_avg);
        expect(withBoth.one_off).toEqual({ spent: 10000, loans: 10000, variable: 10000, items: [{ description: 'רכישת רכב', amount: 10000 }] });
    });
    it('counts a one-off in full, exactly once', async () => {
        const without = await pnl(usual);
        const withCar = await pnl([...usual, car(1)]);
        expect(withCar.total_expenses).toBe(11500);
        expect(withCar.forecasted_net_pnl).toBeCloseTo(without.forecasted_net_pnl - 10000, 2);
    });
    it('without the mark, the same car is taken for a habit', async () => {
        const marked = await pnl([...usual, car(1)]);
        const unmarked = await pnl([...usual, car(null)]);
        expect(unmarked.forecasted_net_pnl).toBeLessThan(marked.forecasted_net_pnl - 500);
    });
    it('leaves later cycles alone', async () => {
        const old = { ...car(1), month: '2026-11', on_date: '2026-11-16' };
        expect((await pnl(usual, [...past, old])).variable_expense_avg).toBe((await pnl(usual)).variable_expense_avg);
    });
});

describe('answers', () => {
    const auth = () => db.query.mockResolvedValueOnce([[{ user_id: TEST_USER.user_id, ...SETTINGS }]]);
    const row = { income_id: 8, user_id: TEST_USER.user_id, source: 'Bank Sync', description: 'מגדל', amount: '10000.00', currency: 'ILS', created_at: '2026-12-13' };
    beforeEach(() => {
        db.getConnection.mockResolvedValue(db._conn);
        db._conn.query.mockReset();
    });

    it('one-off needs a yes or a no, and an expense of the user', async () => {
        auth();
        expect((await request(app).put('/api/expenses/5/one-off').set(authHeader()).send({})).status).toBe(400);
        auth();
        db.query.mockResolvedValueOnce([{ affectedRows: 0 }]);
        expect((await request(app).put('/api/expenses/5/one-off').set(authHeader()).send({ one_off: true })).status).toBe(404);
        expect(db.query.mock.calls.at(-1)[1]).toEqual([true, '5', TEST_USER.user_id]);
    });

    it('a loan leaves income and opens with the payment\'s own amount', async () => {
        auth();
        db._conn.query
            .mockResolvedValueOnce([[row]])
            .mockResolvedValueOnce([{ insertId: 3 }])
            .mockResolvedValueOnce([[{ category_id: 20 }]])
            .mockResolvedValueOnce([{ insertId: 99 }])
            .mockResolvedValue([{ affectedRows: 1 }]);
        const res = await request(app).post('/api/income/8/loan').set(authHeader()).send({ monthly_payment: 720, next_payment_date: '2027-02-10' });
        expect(res.body).toEqual({ loan_id: 3, expense_id: 99 });
        const [sql, args] = db._conn.query.mock.calls[1];
        expect(sql).toMatch(/INSERT INTO loans/);
        expect(args).toEqual(expect.arrayContaining(['מגדל', 10000, 720, '2027-02-10']));
        expect(db._conn.query.mock.calls.at(-1)[0]).toMatch(/DELETE FROM income/);
    });

    it('refuses bad loan details, and a loan of someone else, before moving anything', async () => {
        auth();
        expect((await request(app).post('/api/income/8/loan').set(authHeader()).send({ interest_rate: 500 })).status).toBe(400);
        auth();
        db._conn.query.mockResolvedValueOnce([[row]]).mockResolvedValueOnce([[]]);
        expect((await request(app).post('/api/income/8/loan').set(authHeader()).send({ loan_id: 77 })).status).toBe(404);
        expect(db._conn.query).toHaveBeenCalledTimes(2);
    });

    it.each(['confirm', 'loan', 'withdrawal'])('%s answers 404 for an income row of someone else', async (action) => {
        auth();
        db._conn.query.mockResolvedValueOnce([[]]);
        expect((await request(app).post(`/api/income/8/${action}`).set(authHeader()).send({})).status).toBe(404);
        expect(db._conn.query).toHaveBeenCalledTimes(1);
    });

    it('a withdrawal keeps the bank\'s row as imported, so it does not come back', async () => {
        auth();
        db._conn.query.mockResolvedValueOnce([[row]]).mockResolvedValue([{ affectedRows: 1 }]);
        await request(app).post('/api/income/8/withdrawal').set(authHeader()).expect(200);
        const [sql] = db._conn.query.mock.calls[1];
        expect(sql).toContain("skip_reason = 'savings_withdrawal'");
        expect(sql).not.toContain('import_status');
    });
});
