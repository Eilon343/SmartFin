-- Migration 021: closes several ways money could be counted twice, or not at all.
--
--   income.counted_on      the date a payment counts by. The cycle is derived from it
--                          (services/incomeCycles.js). NULL = the user chose the month.
--   bank_import_history    what a disconnected account had already imported, so connecting it
--                          again continues where it stopped instead of importing a second copy.
--   bank_transactions_raw.skip_reason   why a bank row is not in the books, so the app can say so.
--
-- Hand-logged rows stamped between midnight and 02:00/03:00 in Israel carry yesterday's UTC
-- date. They move to the start of the Israeli day the app already displays them on.
--
-- Idempotent: safe to run repeatedly.

SET @dbname = DATABASE();

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'income' AND COLUMN_NAME = 'counted_on'
);
SET @sql = IF(@had > 0,
    'SELECT ''income.counted_on already exists''',
    'ALTER TABLE income ADD COLUMN counted_on DATE NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Only on the run that adds the column: later, NULL means the user picked the month.
SET @sql = IF(@had > 0,
    'SELECT ''income.counted_on already filled''',
    'UPDATE income SET counted_on = DATE(created_at) WHERE source = ''Bank Sync'''
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Also once: read the last three months again. Purchases the card reported more than three days
-- late were never asked for. Three months is what a first sync reads, so nothing from before the
-- account was connected comes in.
SET @sql = IF(@had > 0,
    'SELECT ''full resync already armed''',
    'UPDATE bank_connections SET full_resync_pending = TRUE'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'deleted_income' AND COLUMN_NAME = 'counted_on'
);
SET @sql = IF(@had > 0,
    'SELECT ''deleted_income.counted_on already exists''',
    'ALTER TABLE deleted_income ADD COLUMN counted_on DATE NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @had = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = @dbname AND TABLE_NAME = 'bank_transactions_raw' AND COLUMN_NAME = 'skip_reason'
);
SET @sql = IF(@had > 0,
    'SELECT ''bank_transactions_raw.skip_reason already exists''',
    'ALTER TABLE bank_transactions_raw ADD COLUMN skip_reason VARCHAR(40) NULL'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS bank_import_history (
    id            INT PRIMARY KEY AUTO_INCREMENT,
    user_id       BIGINT NOT NULL,
    company_id    VARCHAR(50) NOT NULL,
    external_hash CHAR(64) NOT NULL,
    txn_date      DATE NOT NULL,
    billed_on     DATE NULL,
    amount        DECIMAL(10, 2) NOT NULL,
    expense_id    INT NULL,
    income_id     INT NULL,
    archived_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_import_history (user_id, company_id, external_hash),
    FOREIGN KEY (user_id) REFERENCES users(user_id),
    CONSTRAINT fk_bih_expense FOREIGN KEY (expense_id) REFERENCES expenses(expense_id) ON DELETE SET NULL,
    CONSTRAINT fk_bih_income  FOREIGN KEY (income_id)  REFERENCES income(income_id)   ON DELETE SET NULL
);

-- CONVERT_TZ answers NULL when the server has no zone tables, and then nothing moves.
UPDATE expenses
   SET created_at = DATE(CONVERT_TZ(created_at, '+00:00', 'Asia/Jerusalem'))
 WHERE source <> 'bank_sync'
   AND DATE(CONVERT_TZ(created_at, '+00:00', 'Asia/Jerusalem')) > DATE(created_at);
