const { ruleCategoryOfRow } = require('../../backend/src/services/categoryRules');

describe('ruleCategoryOfRow', () => {
    test("Max's promotion club in the memo does not decide the category", () => {
        const memo = 'מועדון דלק: 12.5';
        expect(ruleCategoryOfRow({ company_id: 'max', description: 'סופר השכונה', memo })).toBeNull();
        expect(ruleCategoryOfRow({ company_id: 'max', description: 'תחנת דלק', memo: null })).toBe('Transport');
    });

    test('other sources still use the memo', () => {
        expect(ruleCategoryOfRow({ company_id: 'leumi', description: 'חיוב', memo: 'פרעון הלוואה' })).toBe('Loans');
    });
});
