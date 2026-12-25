-- Migration 020: foreign amounts are converted to shekels.
--
-- Every total is SUM(amount), so a $100 charge counted as 100 shekels. From now on `amount` is
-- shekels and `currency` says ILS; what was really charged is kept beside it. Both columns
-- are NULL for a row that was in shekels to begin with.
--
-- This file only adds the columns and the rate cache. The rows already stored in another
-- currency are converted by backend/src/services/exchange.js when the API starts, because
-- that needs the Bank of Israel's rate for each row's date. Nothing is lost: the original
-- amount and currency stay on the row.
--
-- The deleted_* archives get the same columns: cleanup copies whole rows between the two.
--
-- Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS fx_rates (
    currency  CHAR(3)        NOT NULL,
    rate_date DATE           NOT NULL,
    rate      DECIMAL(18, 8) NOT NULL,
    PRIMARY KEY (currency, rate_date)
);

SET @dbname = DATABASE();

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'expenses' AND COLUMN_NAME = 'original_currency'
);
SET @sql = IF(@had > 0,
    'SELECT ''expenses.original_currency already exists''',
    'ALTER TABLE expenses ADD COLUMN original_amount DECIMAL(10, 2) NULL, ADD COLUMN original_currency VARCHAR(10) NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'deleted_expenses' AND COLUMN_NAME = 'original_currency'
);
SET @sql = IF(@had > 0,
    'SELECT ''deleted_expenses.original_currency already exists''',
    'ALTER TABLE deleted_expenses ADD COLUMN original_amount DECIMAL(10, 2) NULL, ADD COLUMN original_currency VARCHAR(10) NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'income' AND COLUMN_NAME = 'original_currency'
);
SET @sql = IF(@had > 0,
    'SELECT ''income.original_currency already exists''',
    'ALTER TABLE income ADD COLUMN original_amount DECIMAL(10, 2) NULL, ADD COLUMN original_currency VARCHAR(10) NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'deleted_income' AND COLUMN_NAME = 'original_currency'
);
SET @sql = IF(@had > 0,
    'SELECT ''deleted_income.original_currency already exists''',
    'ALTER TABLE deleted_income ADD COLUMN original_amount DECIMAL(10, 2) NULL, ADD COLUMN original_currency VARCHAR(10) NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'original_currency'
);
SET @sql = IF(@had > 0,
    'SELECT ''subscriptions.original_currency already exists''',
    'ALTER TABLE subscriptions ADD COLUMN original_amount DECIMAL(10, 2) NULL, ADD COLUMN original_currency VARCHAR(10) NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
