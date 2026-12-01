CREATE TABLE IF NOT EXISTS `ai_providers` (
	`id` varchar(32) NOT NULL,
	`name` varchar(64) NOT NULL,
	`protocol` varchar(32) NOT NULL DEFAULT 'openai_chat',
	`base_url` varchar(512) NOT NULL,
	`encrypted_api_key` text,
	`is_domestic` boolean NOT NULL DEFAULT true,
	`enabled` boolean NOT NULL DEFAULT true,
	`sort_order` int NOT NULL DEFAULT 100,
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `ai_providers_id` PRIMARY KEY(`id`),
	INDEX `ai_providers_enabled_sort_idx` (`enabled`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ai_models` (
	`id` varchar(128) NOT NULL,
	`provider_id` varchar(32) NOT NULL,
	`model_id` varchar(128) NOT NULL,
	`display_name` varchar(128) NOT NULL,
	`description` varchar(255),
	`context_length` int unsigned NOT NULL DEFAULT 128000,
	`effort_options_json` text NOT NULL,
	`default_effort` varchar(16) NOT NULL DEFAULT 'high',
	`official_input_cny` decimal(18,6) NOT NULL DEFAULT '0.000000',
	`official_cache_read_cny` decimal(18,6) NOT NULL DEFAULT '0.000000',
	`official_output_cny` decimal(18,6) NOT NULL DEFAULT '0.000000',
	`billing_multiplier` decimal(8,4),
	`min_tier` varchar(16) NOT NULL DEFAULT 'free',
	`is_default` boolean NOT NULL DEFAULT false,
	`enabled` boolean NOT NULL DEFAULT true,
	`sort_order` int NOT NULL DEFAULT 100,
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `ai_models_id` PRIMARY KEY(`id`),
	CONSTRAINT `ai_models_provider_id_ai_providers_id_fk` FOREIGN KEY (`provider_id`) REFERENCES `ai_providers`(`id`) ON DELETE cascade ON UPDATE no action,
	UNIQUE INDEX `ai_models_provider_model_idx` (`provider_id`, `model_id`),
	INDEX `ai_models_enabled_sort_idx` (`enabled`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `pricing_plans` (
	`id` varchar(64) NOT NULL,
	`kind` varchar(24) NOT NULL,
	`tier` varchar(16),
	`name` varchar(64) NOT NULL,
	`description` varchar(255),
	`badge` varchar(64),
	`price_fen` int unsigned NOT NULL DEFAULT 0,
	`original_price_fen` int unsigned,
	`duration_days` int unsigned NOT NULL DEFAULT 0,
	`grant_credits` bigint NOT NULL DEFAULT 0,
	`discount_multiplier` decimal(8,4) NOT NULL DEFAULT '1.0000',
	`max_projects` int unsigned NOT NULL DEFAULT 1,
	`max_sandboxes` int unsigned NOT NULL DEFAULT 1,
	`features_json` text NOT NULL,
	`is_featured` boolean NOT NULL DEFAULT false,
	`enabled` boolean NOT NULL DEFAULT true,
	`sort_order` int NOT NULL DEFAULT 100,
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `pricing_plans_id` PRIMARY KEY(`id`),
	INDEX `pricing_plans_kind_enabled_idx` (`kind`, `enabled`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_wallets` (
	`account_id` varchar(128) NOT NULL,
	`balance_credits` bigint NOT NULL DEFAULT 0,
	`frozen_credits` bigint NOT NULL DEFAULT 0,
	`total_recharged_fen` bigint unsigned NOT NULL DEFAULT 0,
	`total_spent_credits` bigint unsigned NOT NULL DEFAULT 0,
	`membership_tier` varchar(16) NOT NULL DEFAULT 'free',
	`membership_expires_at` varchar(32),
	`status` varchar(16) NOT NULL DEFAULT 'active',
	`suspend_reason` varchar(255),
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `user_wallets_account_id` PRIMARY KEY(`account_id`),
	CONSTRAINT `user_wallets_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `user_wallets_tier_status_idx` (`membership_tier`, `status`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `credit_ledger` (
	`id` varchar(128) NOT NULL,
	`account_id` varchar(128) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`delta_credits` bigint NOT NULL,
	`balance_after` bigint NOT NULL,
	`ref_type` varchar(32),
	`ref_id` varchar(128),
	`detail_json` text,
	`remark` varchar(255),
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `credit_ledger_id` PRIMARY KEY(`id`),
	CONSTRAINT `credit_ledger_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `credit_ledger_account_created_idx` (`account_id`, `created_at`),
	INDEX `credit_ledger_ref_idx` (`ref_type`, `ref_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `payment_orders` (
	`order_no` varchar(64) NOT NULL,
	`trade_no` varchar(128),
	`account_id` varchar(128) NOT NULL,
	`plan_id` varchar(64) NOT NULL,
	`plan_snapshot_json` text NOT NULL,
	`amount_fen` int unsigned NOT NULL,
	`paid_fen` int unsigned NOT NULL DEFAULT 0,
	`channel` varchar(24) NOT NULL,
	`status` varchar(24) NOT NULL DEFAULT 'pending',
	`paid_at` varchar(32),
	`expires_at` varchar(32),
	`raw_notify_json` longtext,
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `payment_orders_order_no` PRIMARY KEY(`order_no`),
	CONSTRAINT `payment_orders_trade_no_unique` UNIQUE(`trade_no`),
	CONSTRAINT `payment_orders_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `payment_orders_account_created_idx` (`account_id`, `created_at`),
	INDEX `payment_orders_status_created_idx` (`status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `redemption_codes` (
	`code` varchar(64) NOT NULL,
	`plan_id` varchar(64),
	`grant_credits` bigint NOT NULL DEFAULT 0,
	`membership_tier` varchar(16),
	`duration_days` int unsigned NOT NULL DEFAULT 0,
	`status` varchar(16) NOT NULL DEFAULT 'active',
	`used_by_account_id` varchar(128),
	`used_at` varchar(32),
	`expires_at` varchar(32),
	`batch_note` varchar(128),
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `redemption_codes_code` PRIMARY KEY(`code`),
	INDEX `redemption_codes_status_idx` (`status`, `expires_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `system_settings` (
	`setting_key` varchar(64) NOT NULL,
	`setting_value` text NOT NULL,
	`description` varchar(255),
	`updated_by` varchar(128),
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `system_settings_setting_key` PRIMARY KEY(`setting_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
ALTER TABLE `model_usage`
	ADD COLUMN `official_cost_cny` decimal(18,6),
	ADD COLUMN `billed_cost_cny` decimal(18,6),
	ADD COLUMN `billed_credits` bigint,
	ADD COLUMN `billing_multiplier` decimal(8,4),
	ALGORITHM=INSTANT;
--> statement-breakpoint
INSERT IGNORE INTO `ai_providers` (`id`, `name`, `protocol`, `base_url`, `encrypted_api_key`, `is_domestic`, `enabled`, `sort_order`, `updated_at`) VALUES
	('deepseek', 'DeepSeek', 'openai_chat', 'https://api.deepseek.com/v1/chat/completions', NULL, true, true, 10, '2026-12-01T00:00:00.000Z'),
	('moonshotai', 'Kimi', 'openai_chat', 'https://api.moonshot.cn/v1/chat/completions', NULL, true, true, 20, '2026-12-01T00:00:00.000Z');
--> statement-breakpoint
INSERT IGNORE INTO `ai_models` (`id`, `provider_id`, `model_id`, `display_name`, `description`, `context_length`, `effort_options_json`, `default_effort`, `official_input_cny`, `official_cache_read_cny`, `official_output_cny`, `billing_multiplier`, `min_tier`, `is_default`, `enabled`, `sort_order`, `updated_at`) VALUES
	('deepseek/deepseek-flash', 'deepseek', 'deepseek-flash', 'DeepSeek V4.1 Flash', '极速高性价比国产全栈生成主力模型', 128000, '["none","low","high","max"]', 'high', 2.000000, 0.040000, 8.000000, NULL, 'free', true, true, 10, '2026-12-01T00:00:00.000Z'),
	('deepseek/deepseek-v4-pro', 'deepseek', 'deepseek-v4-pro', 'DeepSeek V4 Pro', '复杂架构与深度推理旗舰模型', 128000, '["none","low","high","max"]', 'high', 9.000000, 0.300000, 27.000000, NULL, 'free', false, true, 20, '2026-12-01T00:00:00.000Z'),
	('moonshotai/kimi-k2.7-code-highspeed', 'moonshotai', 'kimi-k2.7-code-highspeed', 'Kimi K2.7 Code 高速版', '高吞吐代码生成与实时改版引擎', 256000, '["none","low","medium","high"]', 'medium', 13.000000, 2.600000, 54.000000, NULL, 'free', false, true, 30, '2026-12-01T00:00:00.000Z'),
	('moonshotai/kimi-k2.7-code', 'moonshotai', 'kimi-k2.7-code', 'Kimi K2.7 Code', '均衡代码工程与多文件重构引擎', 256000, '["none","low","medium","high"]', 'medium', 6.500000, 1.300000, 27.000000, NULL, 'free', false, true, 40, '2026-12-01T00:00:00.000Z'),
	('moonshotai/kimi-k3.1-pro', 'moonshotai', 'kimi-k3.1-pro', 'Kimi K3.1 Pro', '复杂产品设计与高质感视觉创作旗舰', 256000, '["none","low","medium","high"]', 'medium', 13.000000, 1.300000, 68.000000, NULL, 'free', false, true, 50, '2026-12-01T00:00:00.000Z'),
	('moonshotai/kimi-k3', 'moonshotai', 'kimi-k3', 'Kimi K3', '高阶多模态与复杂业务逻辑推理模型', 256000, '["none","low","medium","high"]', 'medium', 20.000000, 2.000000, 100.000000, NULL, 'free', false, true, 60, '2026-12-01T00:00:00.000Z'),
	('moonshotai/kimi-k2.6', 'moonshotai', 'kimi-k2.6', 'Kimi K2.6', '稳定轻量的日常页面与应用改版模型', 256000, '["none","low","medium","high"]', 'medium', 6.500000, 1.100000, 27.000000, NULL, 'free', false, true, 70, '2026-12-01T00:00:00.000Z');
--> statement-breakpoint
INSERT IGNORE INTO `pricing_plans` (`id`, `kind`, `tier`, `name`, `description`, `badge`, `price_fen`, `original_price_fen`, `duration_days`, `grant_credits`, `discount_multiplier`, `max_projects`, `max_sandboxes`, `features_json`, `is_featured`, `enabled`, `sort_order`, `updated_at`) VALUES
	('plan_free', 'subscription', 'free', '免费版', '先做出第一个完整应用，发给朋友或客户试用。', NULL, 0, NULL, 0, 300, 1.0000, 3, 1, '["注册即赠 300 体验积分","最多 3 个可编辑项目","同时运行 1 个云端沙箱","1 个公开在线作品与完整源码导出"]', false, true, 10, '2026-12-01T00:00:00.000Z'),
	('plan_vip_monthly', 'subscription', 'vip', '个人版', '适合持续打磨多个项目，长期托管线上作品。', '最受欢迎', 2900, 3900, 30, 3500, 0.9000, 15, 2, '["开通立赠 3,500 积分（约 ¥35 额度）","调用全系模型享 9 折会员优惠","最多 15 个可编辑项目","支持 5 个长期在线公开作品"]', true, true, 20, '2026-12-01T00:00:00.000Z'),
	('plan_pro_monthly', 'subscription', 'pro', '专业版', '多项目并行开发，更充裕的云端生成时长与托管配额。', '高阶推荐', 9900, 12900, 30, 12500, 0.8000, 50, 4, '["开通立赠 12,500 积分（约 ¥125 额度）","调用全系模型享 8 折尊享优惠","最多 50 个项目与 4 个并发沙箱","支持 20 个长期在线公开作品与优先队列"]', false, true, 30, '2026-12-01T00:00:00.000Z'),
	('pack_credits_10', 'credit_pack', NULL, '1,000 积分体验包', '轻量按需加购，积分永久有效不过期。', NULL, 1000, NULL, 0, 1000, 1.0000, 0, 0, '["立得 1,000 平台通用积分","积分永久有效，支持全系国产模型"]', false, true, 110, '2026-12-01T00:00:00.000Z'),
	('pack_credits_30', 'credit_pack', NULL, '3,200 积分加油包', '多赠 200 积分，适合高频迭代与改版。', '多赠 200', 3000, 3200, 0, 3200, 1.0000, 0, 0, '["实得 3,200 积分（含 200 赠分）","积分永久有效，可与会员折扣叠加"]', true, true, 120, '2026-12-01T00:00:00.000Z'),
	('pack_credits_100', 'credit_pack', NULL, '11,500 积分畅享包', '多赠 1,500 积分，团队与重度创作首选。', '立省 15%', 10000, 11500, 0, 11500, 1.0000, 0, 0, '["实得 11,500 积分（含 1,500 赠分）","积分永久有效，可与会员折扣叠加"]', false, true, 130, '2026-12-01T00:00:00.000Z');
--> statement-breakpoint
INSERT IGNORE INTO `system_settings` (`setting_key`, `setting_value`, `description`, `updated_by`, `updated_at`) VALUES
	('credits_per_yuan', '100', '积分汇率（每 1 元人民币对应的积分数）', 'system', '2026-12-01T00:00:00.000Z'),
	('global_billing_multiplier', '1.5', '全局默认商业扣费倍率（未配置单模型倍率时生效）', 'system', '2026-12-01T00:00:00.000Z'),
	('trial_free_mode', 'true', '试运营免扣费总开关（true 时记录成本与应收但不扣除用户积分余额）', 'system', '2026-12-01T00:00:00.000Z'),
	('register_bonus_credits', '300', '新用户注册自动赠送体验积分数', 'system', '2026-12-01T00:00:00.000Z'),
	('min_credits_to_start', '5', '关闭试运营后发起新对话所需的最低可用积分门槛', 'system', '2026-12-01T00:00:00.000Z');
--> statement-breakpoint
INSERT IGNORE INTO `user_wallets` (`account_id`, `balance_credits`, `frozen_credits`, `total_recharged_fen`, `total_spent_credits`, `membership_tier`, `membership_expires_at`, `status`, `suspend_reason`, `updated_at`)
SELECT `id`, 300, 0, 0, 0, `membership_tier`, NULL, 'active', NULL, `created_at`
FROM `accounts`;
