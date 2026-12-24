const db = require('./setup/dbMock');
const exchange = require('../../backend/src/services/exchange');

const NOW = new Date('2026-12-24T10:00:00Z');
const HEAD = 'SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,TIME_PERIOD,OBS_VALUE,RELEASE_STATUS';
const line = (cur, day, rate, mult = 0) => `RER_${cur}_ILS,D,${cur},ILS,ILS,OF00,BOI_MRKT,V,F,Y,${mult},,${day},${rate},YP`;
// 2026-12-18 is a Friday; nothing is published on the 19th and 20th.
const USD = [HEAD, line('USD', '2026-12-17', 3.363), line('USD', '2026-12-18', 3.321), line('USD', '2026-12-21', 3.327), line('USD', '2026-12-23', 3.308)].join('\n');

/** A tiny stand-in for the tables, so a second pass sees what the first one wrote. */
let tables;
let rates;
beforeEach(() => {
    exchange._reset();
    tables = { expenses: [], income: [], subscriptions: [] };
    rates = new Map();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => USD });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    db.query.mockImplementation(async (sql, args) => {
        if (/FROM fx_rates.*rate_date = \?/s.test(sql)) {
            const r = rates.get(args.join('|'));
            return [r ? [{ rate: r }] : []];
        }
        if (/FROM fx_rates.*BETWEEN/s.test(sql)) {
            const hit = [...rates].filter(([k]) => k.startsWith(args[0]) && k.slice(4) >= args[1] && k.slice(4) <= args[2]).sort().pop();
            return [hit ? [{ rate: hit[1] }] : []];
        }
        if (/INSERT INTO fx_rates/.test(sql)) { args[0].forEach(([c, d, r]) => rates.set(`${c}|${d}`, r)); return [{}]; }
        const table = /(?:FROM|UPDATE) (\w+)/.exec(sql)[1];
        if (/original_currency IS NOT NULL/.test(sql)) return [tables[table].filter((r) => r.original_currency)];
        if (/^SELECT/.test(sql)) return [tables[table].filter((r) => r.currency !== 'ILS' || (Number(r.amount) === 0 && Number(r.original_amount) && args[0].includes(r.original_currency))).map((r) => ({ ...r }))];
        if (/SET original_amount/.test(sql)) {
            const [original_amount, original_currency, amount, id, currency, was] = args;
            const row = tables[table].find((r) => r.id === id && r.currency === currency && r.amount === was);
            if (row) Object.assign(row, { original_amount, original_currency, amount, currency: 'ILS' });
            return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/SET currency = 'ILS'/.test(sql)) { tables[table].find((r) => r.id === args[0]).currency = 'ILS'; return [{ affectedRows: 1 }]; }
        if (/UPDATE subscriptions SET amount/.test(sql)) { tables.subscriptions[0].amount = args[0]; return [{ affectedRows: 1 }]; }
        throw new Error(`unexpected query: ${sql}`);
    });
});
afterEach(() => jest.restoreAllMocks());

describe('normalizeCurrency', () => {
    it.each([['₪', 'ILS'], ['NIS', 'ILS'], ['ש"ח', 'ILS'], [null, 'ILS'], ['', 'ILS'], ['$', 'USD'], ['€', 'EUR'], ['usd', 'USD'], ['THB', 'THB']])('%s is %s', (from, to) => {
        expect(exchange.normalizeCurrency(from)).toBe(to);
    });
});

describe('rateOn', () => {
    it('takes the rate of the day', async () => {
        expect(await exchange.rateOn('USD', '2026-12-17', NOW)).toBe(3.363);
    });
    it('takes the last rate before a weekend', async () => {
        expect(await exchange.rateOn('USD', '2026-12-20', NOW)).toBe(3.321);
    });
    it('asks the service once for a stretch of days', async () => {
        await exchange.rateOn('USD', '2026-12-17', NOW);
        await exchange.rateOn('USD', '2026-12-21', NOW);
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('does not store today, whose rate may still be published', async () => {
        await exchange.rateOn('USD', '2026-12-24', NOW);
        expect(rates.has('USD|2026-12-23')).toBe(true);
        expect(rates.has('USD|2026-12-24')).toBe(false);
    });
    it('reads the yen per one, though it is published per hundred', async () => {
        fetch.mockResolvedValue({ ok: true, text: async () => [HEAD, line('JPY', '2026-12-17', 2.045, 2)].join('\n') });
        expect(await exchange.rateOn('JPY', '2026-12-17', NOW)).toBeCloseTo(0.02045, 6);
    });
    it('uses a recent stored rate in an outage, and does not hammer the service', async () => {
        rates.set('USD|2026-12-15', 3.356);
        fetch.mockRejectedValue(new Error('down'));
        expect(await exchange.rateOn('USD', '2026-12-17', NOW)).toBe(3.356);
        expect(await exchange.rateOn('USD', '2026-12-17', NOW)).toBe(3.356);
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('answers null rather than guess when the service sends a web page', async () => {
        fetch.mockResolvedValue({ ok: true, text: async () => '<!DOCTYPE html>' });
        expect(await exchange.rateOn('USD', '2026-12-17', NOW)).toBeNull();
    });
});

describe('convertPending', () => {
    it('stores shekels and keeps what was paid', async () => {
        tables.expenses = [{ id: 1, amount: '100.00', currency: 'USD', day: '2026-12-17' }];
        await exchange.convertPending(null, NOW);
        expect(tables.expenses[0]).toMatchObject({ amount: 336.3, currency: 'ILS', original_amount: '100.00', original_currency: 'USD' });
    });
    it('changes nothing the second time', async () => {
        tables.expenses = [{ id: 1, amount: '100.00', currency: '$', day: '2026-12-17' }];
        await exchange.convertPending(null, NOW);
        expect(await exchange.convertPending(null, NOW)).toBe(0);
        expect(tables.expenses[0].amount).toBe(336.3);
    });
    it('keeps a refund negative', async () => {
        tables.expenses = [{ id: 1, amount: '-10.00', currency: 'USD', day: '2026-12-17' }];
        await exchange.convertPending(null, NOW);
        expect(tables.expenses[0].amount).toBe(-33.63);
    });
    it('relabels a shekel sign without touching the amount', async () => {
        tables.expenses = [{ id: 1, amount: '80.00', currency: '₪', day: '2026-12-17' }];
        await exchange.convertPending(null, NOW);
        expect(tables.expenses[0]).toMatchObject({ amount: '80.00', currency: 'ILS' });
        expect(tables.expenses[0].original_currency).toBeUndefined();
        expect(fetch).not.toHaveBeenCalled();
    });
    it('never counts an unconverted amount as shekels, and converts it once there is a rate', async () => {
        fetch.mockRejectedValue(new Error('down'));
        tables.expenses = [{ id: 1, amount: '100.00', currency: 'USD', day: '2026-12-17' }];
        expect(await exchange.convertPending(null, NOW)).toBe(0);
        expect(tables.expenses[0]).toMatchObject({ amount: 0, currency: 'ILS', original_amount: '100.00', original_currency: 'USD' });

        exchange._reset();
        fetch.mockResolvedValue({ ok: true, text: async () => USD });
        expect(await exchange.convertPending(null, NOW)).toBe(1);
        expect(tables.expenses[0]).toMatchObject({ amount: 336.3, currency: 'ILS', original_amount: '100.00' });
        expect(await exchange.convertPending(null, NOW)).toBe(0);
    });
    it('parks a currency the bank does not publish', async () => {
        tables.expenses = [{ id: 1, amount: '10000.00', currency: 'THB', day: '2026-12-17' }];
        await exchange.convertPending(null, NOW);
        expect(tables.expenses[0]).toMatchObject({ amount: 0, original_amount: '10000.00', original_currency: 'THB' });
    });
});

it('moves a dollar subscription with the rate', async () => {
    tables.subscriptions = [{ subscription_id: 1, id: 1, amount: '30.00', currency: 'ILS', original_amount: '10.00', original_currency: 'USD' }];
    await exchange.refreshSubscriptions(NOW);
    expect(tables.subscriptions[0].amount).toBe(33.08);
});

it('settle never fails the request that called it', async () => {
    db.query.mockRejectedValue(new Error('db gone'));
    await expect(exchange.settle(1, 'USD')).resolves.toBeUndefined();
});

it('settle does no work for shekels', async () => {
    await exchange.settle(1, 'ILS');
    expect(db.query).not.toHaveBeenCalled();
});
