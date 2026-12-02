-- Run as DBA against lengchuang_ai after applying db/mysql/0011_showcase_and_image_studio.sql.
USE lengchuang_ai;

GRANT SELECT, INSERT, UPDATE, DELETE ON lengchuang_ai.showcase_cases TO 'lc_cool_business'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON lengchuang_ai.ai_image_models TO 'lc_cool_business'@'%';
GRANT SELECT, DELETE ON lengchuang_ai.image_generations TO 'lc_cool_business'@'%';
GRANT SELECT, DELETE ON lengchuang_ai.chat_sessions TO 'lc_cool_business'@'%';
GRANT SELECT, DELETE ON lengchuang_ai.chat_messages TO 'lc_cool_business'@'%';

FLUSH PRIVILEGES;
