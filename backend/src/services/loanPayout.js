/**
 * A loan paid into the account is not income: it is owed back. It becomes a negative expense in
 * Loans, so it offsets whatever it paid for, and the repayments that follow are the real cost.
 * Marked one-off, because it says nothing about what a usual cycle holds.
 *
 * The bank's own row, and what a removed connection remembers of it, follow the money to its new
 * row, so the next sync does not bring it back as income.
 */
async function moveToLoans(conn, income) {
    const [[cat] = []] = await conn.query("SELECT category_id FROM categories WHERE user_id IS NULL AND name = 'Loans' LIMIT 1");
    const [ins] = await conn.query(
        `INSERT INTO expenses (user_id, amount, currency, original_amount, original_currency, description, category_id, source, one_off, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?)`,
        [income.user_id, -Number(income.amount), income.currency || 'ILS',
            income.original_amount == null ? null : -Number(income.original_amount), income.original_currency || null,
            income.description || income.source || null, cat?.category_id ?? null,
            income.source === 'Bank Sync' ? 'bank_sync' : 'web', income.created_at]
    );
    for (const table of ['bank_transactions_raw', 'bank_import_history']) {
        await conn.query(`UPDATE ${table} SET income_id = NULL, expense_id = ? WHERE income_id = ? AND user_id = ?`, [ins.insertId, income.income_id, income.user_id]);
    }
    await conn.query('DELETE FROM income WHERE income_id = ? AND user_id = ?', [income.income_id, income.user_id]);
    return ins.insertId;
}

module.exports = { moveToLoans };
