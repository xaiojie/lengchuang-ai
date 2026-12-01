-- Run as DBA against lengchuang_ai after applying db/mysql/0010_commercialization.sql.
-- Grants minimum required privileges for Cool Admin business user (lc_cool_business) on commercialization tables.
USE lengchuang_ai;

GRANT SELECT, INSERT, UPDATE, DELETE ON lengchuang_ai.ai_providers TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON lengchuang_ai.ai_models TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON lengchuang_ai.pricing_plans TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON lengchuang_ai.system_settings TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE ON lengchuang_ai.user_wallets TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT ON lengchuang_ai.credit_ledger TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE ON lengchuang_ai.payment_orders TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE ON lengchuang_ai.redemption_codes TO 'lc_cool_business'@'%';

-- Allow updating membership_tier on accounts when adjusting user membership in Cool Admin
GRANT SELECT (id, email, display_name, membership_tier, created_at), UPDATE (display_name, membership_tier)
  ON lengchuang_ai.accounts TO 'lc_cool_business'@'%';

-- Read access on upgraded model_usage columns for revenue/margin reporting
GRANT SELECT ON lengchuang_ai.model_usage TO 'lc_cool_business'@'%';
GRANT SELECT ON lengchuang_ai.projects TO 'lc_cool_business'@'%';
GRANT SELECT, UPDATE ON lengchuang_ai.jobs TO 'lc_cool_business'@'%';
GRANT SELECT ON lengchuang_ai.versions TO 'lc_cool_business'@'%';
GRANT SELECT ON lengchuang_ai.version_bundles TO 'lc_cool_business'@'%';
GRANT SELECT, DELETE ON lengchuang_ai.publications TO 'lc_cool_business'@'%';
GRANT SELECT ON lengchuang_ai.owners TO 'lc_cool_business'@'%';

FLUSH PRIVILEGES;
