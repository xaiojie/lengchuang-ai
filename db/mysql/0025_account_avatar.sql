-- 0025_account_avatar.sql
-- Adds persistent user avatar URL column to accounts table.

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(255) NULL AFTER display_name;
