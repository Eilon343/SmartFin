const request = require('supertest');
const app = require('./setup/testApp');
const db = require('./setup/dbMock');
const { authHeader, TEST_USER } = require('./setup/authHelper');

function authOk() {
    db.query.mockResolvedValueOnce([[{ user_id: TEST_USER.user_id }]]);
}

// ── GET /expenses ─────────────────────────────────────────────────────────────

describe('GET /api/expenses', () => {
    it('returns expenses array', async () => {
        authOk();
        db.query.mockResolvedValueOnce([[
            { expense_id: 1, amount: 55, description: 'shawarma', category_name: 'Food', source: 'bot', created_at: '2026-04-10' },
        ]]);

        const res = await request(app)
            .get('/api/expenses')
            .set(authHeader());

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body[0].expense_id).toBe(1);
    });

    it('returns empty array when no expenses', async () => {
        authOk();
        db.query.mockResolvedValueOnce([[]]);

        const res = await request(app).get('/api/expenses').set(authHeader());

        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
    });

    it('rejects invalid month format', async () => {
        authOk();

        const res = await request(app)
            .get('/api/expenses?month=not-a-month')
            .set(authHeader());

        expect(res.status).toBe(400);
    });

    it('requires auth', async () => {
        const res = await request(app).get('/api/expenses');
        expect(res.status).toBe(401);
    });
});

// ── POST /expenses ────────────────────────────────────────────────────────────

describe('POST /api/expenses', () => {
    it('creates expense and returns 200 with expense_id', async () => {
        authOk();
        db.query.mockResolvedValueOnce([[{ 1: 1 }]]);  // category ownership check
        db.query.mockResolvedValueOnce([{ insertId: 99 }]);

        const res = await request(app)
            .post('/api/expenses')
            .set(authHeader())
            .send({ amount: 55, description: 'shawarma', category_id: 3, currency: 'ILS' });

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('expense_id');
    });

    it('returns 400 when amount missing', async () => {
        authOk();

        const res = await request(app)
            .post('/api/expenses')
            .set(authHeader())
            .send({ description: 'shawarma' });

        expect(res.status).toBe(400);
    });

    it('returns 400 when amount is zero', async () => {
        authOk();

        const res = await request(app)
            .post('/api/expenses')
            .set(authHeader())
            .send({ amount: 0 });

        expect(res.status).toBe(400);
    });

    it('returns 400 when amount is negative', async () => {
        authOk();

        const res = await request(app)
            .post('/api/expenses')
            .set(authHeader())
            .send({ amount: -10 });

        expect(res.status).toBe(400);
    });

    it('accepts expense without category_id', async () => {
        authOk();
        db.query.mockResolvedValueOnce([{ insertId: 100 }]);

        const res = await request(app)
            .post('/api/expenses')
            .set(authHeader())
            .send({ amount: 30 });

        expect(res.status).toBe(200);
    });

    // A purchase logged after the fact carries its own day.
    const isoDaysAgo = (n) => {
        const d = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() - n);
        return d.toISOString().slice(0, 10);
    };

    it('stores a past date as created_at', async () => {
        authOk();
        db.query.mockResolvedValueOnce([{ insertId: 101 }]);
        const day = isoDaysAgo(3);

        const res = await request(app).post('/api/expenses').set(authHeader())
            .send({ amount: 30, date: day });

        expect(res.status).toBe(200);
        const insert = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO expenses'));
        expect(insert[0]).toMatch(/created_at/);
        expect(insert[1][insert[1].length - 1]).toBe(day);
    });

    it("keeps the real timestamp when the date is today", async () => {
        authOk();
        db.query.mockResolvedValueOnce([{ insertId: 102 }]);

        const res = await request(app).post('/api/expenses').set(authHeader())
            .send({ amount: 30, date: isoDaysAgo(0) });

        expect(res.status).toBe(200);
        const insert = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO expenses'));
        expect(insert[0]).toMatch(/created_at/);
        // The time it was logged, not midnight, on the Israeli day.
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
        expect(insert[1].some((v) => String(v).startsWith(`${today} `))).toBe(true);
    });

    it.each([
        ['a future day', () => isoDaysAgo(-1)],
        ['more than a year back', () => isoDaysAgo(400)],
        ['an impossible day', () => '2026-02-30'],
        ['a non-date', () => 'yesterday'],
    ])('rejects %s', async (_label, day) => {
        authOk();

        const res = await request(app).post('/api/expenses').set(authHeader())
            .send({ amount: 30, date: day() });

        expect(res.status).toBe(400);
        expect(db.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO expenses'))).toBe(false);
    });
});

// ── PUT /expenses/:id ─────────────────────────────────────────────────────────

/** The row the update/delete transaction finds; null is one that is not the user's. */
function storedRow(row) {
    db.getConnection.mockResolvedValue(db._conn);
    db._conn.query.mockImplementation(async (sql) => (/^\s*SELECT/.test(sql) ? [row ? [row] : []] : [{ affectedRows: row ? 1 : 0 }]));
}

describe('PUT /api/expenses/:id', () => {
    it('updates and returns 200', async () => {
        authOk();
        storedRow({ amount: 50 });

        const res = await request(app)
            .put('/api/expenses/1')
            .set(authHeader())
            .send({ amount: 60, description: 'updated' });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
    });

    it('leaves the day alone when no date is sent', async () => {
        authOk();
        storedRow({ amount: 50 });

        await request(app).put('/api/expenses/1').set(authHeader()).send({ amount: 60 });

        const update = db._conn.query.mock.calls.find(([sql]) => sql.includes('UPDATE expenses'));
        expect(update[0]).not.toMatch(/created_at/);
    });

    it('moves an expense to a past day', async () => {
        authOk();
        storedRow({ amount: 50 });
        const day = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })}T00:00:00Z`);
        day.setUTCDate(day.getUTCDate() - 2);
        const iso = day.toISOString().slice(0, 10);

        const res = await request(app).put('/api/expenses/1').set(authHeader()).send({ amount: 60, date: iso });

        expect(res.status).toBe(200);
        const update = db._conn.query.mock.calls.find(([sql]) => sql.includes('UPDATE expenses'));
        expect(update[0]).toMatch(/created_at = \?/);
        expect(update[1]).toEqual([60, 'ILS', null, null, 'web', iso, '1', expect.anything()]);
    });

    it('rejects a future date on update', async () => {
        authOk();
        const res = await request(app).put('/api/expenses/1').set(authHeader())
            .send({ amount: 60, date: '2999-01-01' });

        expect(res.status).toBe(400);
        expect(db._conn.query.mock.calls.some(([sql]) => sql.includes('UPDATE expenses'))).toBe(false);
    });

    it('returns 404 for expense not owned by user', async () => {
        authOk();
        storedRow(null);

        const res = await request(app)
            .put('/api/expenses/999')
            .set(authHeader())
            .send({ amount: 60 });

        expect(res.status).toBe(404);
    });

    it('lets a refund be edited', async () => {
        authOk();
        storedRow({ amount: -50 });
        const res = await request(app).put('/api/expenses/1').set(authHeader()).send({ amount: -50, category_id: null });
        expect(res.status).toBe(200);
    });

    it('moves the savings goal by the difference when a deposit is edited', async () => {
        authOk();
        storedRow({ amount: 200, goal_id: 7, is_virtual: 1 });
        await request(app).put('/api/expenses/1').set(authHeader()).send({ amount: 150 });
        const goal = db._conn.query.mock.calls.find(([sql]) => sql.includes('UPDATE savings_goals'));
        expect(goal[1].slice(0, 2)).toEqual([-50, 7]);
        expect(db._conn.commit).toHaveBeenCalled();
    });

    it('returns 400 for invalid amount', async () => {
        authOk();

        const res = await request(app)
            .put('/api/expenses/1')
            .set(authHeader())
            .send({ amount: 0 });

        expect(res.status).toBe(400);
    });
});

// ── DELETE /expenses/:id ──────────────────────────────────────────────────────

describe('DELETE /api/expenses/:id', () => {
    it('deletes and returns 200', async () => {
        authOk();
        storedRow({ amount: 50 });

        const res = await request(app)
            .delete('/api/expenses/1')
            .set(authHeader());

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
    });

    it('takes a deleted deposit back out of its goal', async () => {
        authOk();
        storedRow({ amount: 200, goal_id: 7, is_virtual: 1 });
        await request(app).delete('/api/expenses/1').set(authHeader());
        const goal = db._conn.query.mock.calls.find(([sql]) => sql.includes('UPDATE savings_goals'));
        expect(goal[1].slice(0, 2)).toEqual([-200, 7]);
    });

    it('returns 404 when expense not found', async () => {
        authOk();
        storedRow(null);

        const res = await request(app)
            .delete('/api/expenses/999')
            .set(authHeader());

        expect(res.status).toBe(404);
    });
});

// ── GET /expenses/summary ─────────────────────────────────────────────────────

describe('GET /api/expenses/summary', () => {
    it('returns summary object with by_category and grand_total', async () => {
        authOk();
        db.query.mockResolvedValueOnce([[
            { category: 'Food', total: 450 },
            { category: 'Transport', total: 120 },
        ]]);

        const res = await request(app)
            .get('/api/expenses/summary')
            .set(authHeader());

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('by_category');
        expect(res.body).toHaveProperty('grand_total');
        expect(res.body.grand_total).toBe(570);
    });

    it('grand_total is 0 for empty month', async () => {
        authOk();
        db.query.mockResolvedValueOnce([[]]);

        const res = await request(app)
            .get('/api/expenses/summary')
            .set(authHeader());

        expect(res.status).toBe(200);
        expect(res.body.grand_total).toBe(0);
    });
});
