-- Email verification codes, registration anti-abuse risk logs, accounts.email_verified_at, and auth/mail system settings

ALTER TABLE `accounts`
  ADD COLUMN `email_verified_at` varchar(64) DEFAULT NULL AFTER `membership_tier`;

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `email_verification_codes` (
  `id` varchar(191) NOT NULL,
  `email` varchar(255) NOT NULL,
  `canonical_email` varchar(255) NOT NULL,
  `purpose` varchar(32) NOT NULL DEFAULT 'register',
  `code_hash` varchar(128) NOT NULL,
  `ip_hash` varchar(128) NOT NULL,
  `attempts` int NOT NULL DEFAULT 0,
  `expires_at` bigint NOT NULL,
  `consumed_at` bigint DEFAULT NULL,
  `created_at` bigint NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_evc_email_purpose_created` (`email`, `purpose`, `created_at`),
  KEY `idx_evc_ip_created` (`ip_hash`, `created_at`),
  KEY `idx_evc_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `registration_risk_logs` (
  `id` varchar(191) NOT NULL,
  `account_id` varchar(191) NOT NULL,
  `email` varchar(255) NOT NULL,
  `canonical_email` varchar(255) NOT NULL,
  `ip_hash` varchar(128) NOT NULL,
  `bonus_granted` tinyint(1) NOT NULL DEFAULT 0,
  `bonus_credits` bigint NOT NULL DEFAULT 0,
  `created_at` bigint NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_reg_risk_ip_created` (`ip_hash`, `created_at`),
  KEY `idx_reg_risk_canonical` (`canonical_email`),
  KEY `idx_reg_risk_account` (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--> statement-breakpoint

INSERT IGNORE INTO `system_settings` (`setting_key`, `setting_value`, `description`, `updated_by`, `updated_at`) VALUES
  ('auth_require_email_verify', 'true', '新用户注册是否强制校验邮箱 6 位验证码', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_require_captcha', 'true', '发送邮箱验证码及注册前是否强制通过内置 SVG 图形验证码', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_block_disposable_email', 'true', '拦截一次性临时邮箱域名及 + 别名套娃注册', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_only_mainstream_email', 'false', '严格模式：仅允许主流邮箱服务商及白名单域名注册', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_email_domain_whitelist', '', '额外放行的邮箱域名白名单（逗号分隔，如 company.com）', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_email_domain_blacklist', '', '额外拦截的邮箱域名黑名单（逗号分隔）', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_ip_daily_register_limit', '2', '同一 IP 24 小时内最多允许注册账号数（0 为不限制）', 'system', '2026-12-07T00:00:00.000Z'),
  ('auth_ip_bonus_limit', '1', '同一 IP 最多允许领取新人赠积分的账号数（0 为不限制）', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_provider', 'smtp', '发信通道：smtp（通用 SMTP）或 resend（Resend HTTP API）', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_from_name', '棱创AI', '系统验证邮件发件人显示名称', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_from_email', '', '系统验证邮件发件人邮箱地址', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_smtp_host', '', 'SMTP 服务器地址（如 smtp.qq.com / smtpdm.aliyun.com）', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_smtp_port', '465', 'SMTP 端口（SSL 通常 465，STARTTLS 通常 587）', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_smtp_secure', 'true', 'SMTP 是否启用 SSL/TLS 直连（465 端口填 true）', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_smtp_user', '', 'SMTP 登录用户名/邮箱账号', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_smtp_pass_encrypted', '', 'SMTP 授权码/密码（AES-256-GCM 密文）', 'system', '2026-12-07T00:00:00.000Z'),
  ('mail_resend_api_key_encrypted', '', 'Resend API Key（AES-256-GCM 密文）', 'system', '2026-12-07T00:00:00.000Z');
