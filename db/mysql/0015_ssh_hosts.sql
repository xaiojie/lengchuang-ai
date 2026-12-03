-- Controlled external SSH host management (admin-authorized accounts only; host self-access strictly blocked)
ALTER TABLE `accounts`
  ADD COLUMN `ssh_enabled` tinyint(1) NOT NULL DEFAULT 0 AFTER `membership_tier`;

CREATE TABLE IF NOT EXISTS `user_ssh_hosts` (
  `id` varchar(64) NOT NULL,
  `account_id` varchar(64) NOT NULL,
  `name` varchar(64) NOT NULL,
  `host` varchar(255) NOT NULL,
  `port` int NOT NULL DEFAULT 22,
  `username` varchar(64) NOT NULL,
  `auth_type` varchar(16) NOT NULL DEFAULT 'password',
  `encrypted_secret` text NOT NULL,
  `passphrase_encrypted` text DEFAULT NULL,
  `last_tested_at` varchar(40) DEFAULT NULL,
  `last_status` varchar(32) DEFAULT NULL,
  `created_at` varchar(40) NOT NULL,
  `updated_at` varchar(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_user_ssh_hosts_account` (`account_id`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ssh_audit_logs` (
  `id` varchar(64) NOT NULL,
  `account_id` varchar(64) NOT NULL,
  `project_id` varchar(64) DEFAULT NULL,
  `host_id` varchar(64) NOT NULL,
  `target_host` varchar(255) NOT NULL,
  `command` text NOT NULL,
  `exit_code` int DEFAULT NULL,
  `output_preview` text DEFAULT NULL,
  `blocked_reason` varchar(255) DEFAULT NULL,
  `duration_ms` int DEFAULT NULL,
  `created_at` varchar(40) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ssh_audit_account` (`account_id`, `created_at`),
  KEY `idx_ssh_audit_host` (`host_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
