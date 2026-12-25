-- Migration 022: one-off spending, and money received that is not income.
--
--   expenses.one_off     TRUE  = will not repeat: it counts in full in its own cycle, and is left
--                                out of the spending pace and of every "usual" figure.
--                        FALSE = the user said it is ordinary. NULL = nobody has said.
--   income.confirmed     the user said this unusual payment really is income, so the app stops asking.
--
-- Idempotent: safe to run repeatedly.

SET @dbname = DATABASE();

SET @sql = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
               WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'expenses' AND COLUMN_NAME = 'one_off') > 0,
    'SELECT ''expenses.one_off already exists''',
    'ALTER TABLE expenses ADD COLUMN one_off BOOLEAN NULL');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
               WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'deleted_expenses' AND COLUMN_NAME = 'one_off') > 0,
    'SELECT ''deleted_expenses.one_off already exists''',
    'ALTER TABLE deleted_expenses ADD COLUMN one_off BOOLEAN NULL');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
               WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'income' AND COLUMN_NAME = 'confirmed') > 0,
    'SELECT ''income.confirmed already exists''',
    'ALTER TABLE income ADD COLUMN confirmed BOOLEAN NOT NULL DEFAULT FALSE');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
               WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'deleted_income' AND COLUMN_NAME = 'confirmed') > 0,
    'SELECT ''deleted_income.confirmed already exists''',
    'ALTER TABLE deleted_income ADD COLUMN confirmed BOOLEAN NOT NULL DEFAULT FALSE');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Loans paid out that the import already recognised. One of them inside a cycle would otherwise
-- pull the usual cost of the Loans category far below what the repayments are.
UPDATE expenses SET one_off = TRUE
 WHERE one_off IS NULL AND amount < 0 AND source = 'bank_sync'
   AND (description LIKE '%העמדת הלואה%' OR description LIKE '%העמדת הלוואה%' OR description LIKE '%העמדת אשראי%');
