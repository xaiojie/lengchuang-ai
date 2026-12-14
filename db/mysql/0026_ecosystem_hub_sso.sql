-- Ecosystem Hub: cross-app account links, one-time SSO tickets, and FastAPI 1-unit trial token ledger

CREATE TABLE IF NOT EXISTS `account_external_links` (
  `id` varchar(64) NOT NULL,
  `account_id` varchar(128) NOT NULL,
  `provider` varchar(32) NOT NULL COMMENT 'mall | prism_news | fastapi',
  `external_user_id` varchar(128) NOT NULL,
  `external_username` varchar(191) NOT NULL DEFAULT '',
  `metadata_json` text DEFAULT NULL,
  `created_at` varchar(64) NOT NULL,
  `updated_at` varchar(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_ext_link_account_provider` (`account_id`, `provider`),
  KEY `idx_ext_link_provider_ext` (`provider`, `external_user_id`),
  CONSTRAINT `fk_ext_links_account` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ecosystem_sso_tickets` (
  `ticket_hash` varchar(128) NOT NULL,
  `account_id` varchar(128) NOT NULL,
  `target` varchar(32) NOT NULL COMMENT 'mall | prism_news | fastapi',
  `expires_at` bigint NOT NULL,
  `consumed_at` bigint DEFAULT NULL,
  `created_at` varchar(64) NOT NULL,
  PRIMARY KEY (`ticket_hash`),
  KEY `idx_sso_tickets_account_target` (`account_id`, `target`),
  KEY `idx_sso_tickets_expires` (`expires_at`),
  CONSTRAINT `fk_sso_tickets_account` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `api_trial_tokens` (
  `id` varchar(64) NOT NULL,
  `account_id` varchar(128) NOT NULL,
  `provider` varchar(32) NOT NULL DEFAULT 'fastapi',
  `external_user_id` varchar(64) DEFAULT NULL,
  `external_token_id` varchar(64) DEFAULT NULL,
  `token_name` varchar(128) NOT NULL DEFAULT '棱创AI 试用令牌',
  `token_prefix` varchar(32) NOT NULL DEFAULT '',
  `encrypted_token` text DEFAULT NULL,
  `quota_units` decimal(10,2) NOT NULL DEFAULT 1.00,
  `raw_quota` bigint NOT NULL DEFAULT 500000,
  `status` varchar(24) NOT NULL DEFAULT 'active',
  `created_at` varchar(64) NOT NULL,
  `updated_at` varchar(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_api_trial_account_provider` (`account_id`, `provider`),
  CONSTRAINT `fk_api_trial_tokens_account` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
