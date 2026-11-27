CREATE TABLE IF NOT EXISTS `accounts` (
	`id` varchar(128) NOT NULL,
	`email` varchar(254) NOT NULL,
	`display_name` varchar(128),
	`password_hash` varchar(255) NOT NULL,
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `accounts_email_unique` UNIQUE(`email`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `owners` (
	`id` varchar(128) NOT NULL,
	`account_id` varchar(128),
	CONSTRAINT `owners_id` PRIMARY KEY(`id`),
	CONSTRAINT `owners_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `owners_account_idx` (`account_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sessions` (
	`token_hash` varchar(64) NOT NULL,
	`owner_id` varchar(128) NOT NULL,
	`expires_at` bigint unsigned NOT NULL,
	CONSTRAINT `sessions_token_hash` PRIMARY KEY(`token_hash`),
	CONSTRAINT `sessions_owner_id_owners_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `owners`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `sessions_expiry_idx` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `auth_limits` (
	`key` varchar(80) NOT NULL,
	`attempts` int unsigned NOT NULL,
	`expires_at` bigint unsigned NOT NULL,
	CONSTRAINT `auth_limits_key` PRIMARY KEY(`key`),
	INDEX `auth_limits_expiry_idx` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `projects` (
	`seq` bigint AUTO_INCREMENT NOT NULL,
	`id` varchar(128) NOT NULL,
	`owner_id` varchar(128) NOT NULL,
	`creation_request_id` varchar(128) NOT NULL,
	`title` varchar(255) NOT NULL,
	`provider` varchar(32) NOT NULL DEFAULT 'deepseek',
	`model` varchar(191) NOT NULL DEFAULT 'deepseek-flash',
	`created_at` varchar(32) NOT NULL,
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `projects_seq` PRIMARY KEY(`seq`),
	CONSTRAINT `projects_id_unique` UNIQUE(`id`),
	CONSTRAINT `projects_owner_request_idx` UNIQUE(`owner_id`,`creation_request_id`),
	CONSTRAINT `projects_owner_id_owners_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `owners`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `projects_owner_updated_idx` (`owner_id`,`updated_at`,`seq`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `messages` (
	`seq` bigint AUTO_INCREMENT NOT NULL,
	`id` varchar(128) NOT NULL,
	`project_id` varchar(128) NOT NULL,
	`role` varchar(16) NOT NULL,
	`content` longtext NOT NULL,
	`request_id` varchar(128),
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `messages_seq` PRIMARY KEY(`seq`),
	CONSTRAINT `messages_id_unique` UNIQUE(`id`),
	CONSTRAINT `messages_project_request_idx` UNIQUE(`project_id`,`request_id`),
	CONSTRAINT `messages_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `messages_project_idx` (`project_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `jobs` (
	`seq` bigint AUTO_INCREMENT NOT NULL,
	`id` varchar(128) NOT NULL,
	`project_id` varchar(128) NOT NULL,
	`message_id` varchar(128) NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'queued',
	`detail` text,
	`preview_url` text,
	`workspace_url` text,
	`provider` varchar(32) NOT NULL DEFAULT 'deepseek',
	`model` varchar(191) NOT NULL DEFAULT 'deepseek-flash',
	`created_at` varchar(32) NOT NULL,
	`updated_at` varchar(32) NOT NULL,
	CONSTRAINT `jobs_seq` PRIMARY KEY(`seq`),
	CONSTRAINT `jobs_id_unique` UNIQUE(`id`),
	CONSTRAINT `jobs_message_id_unique` UNIQUE(`message_id`),
	CONSTRAINT `jobs_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `jobs_message_id_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE cascade ON UPDATE no action,
	INDEX `jobs_project_idx` (`project_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `versions` (
	`seq` bigint AUTO_INCREMENT NOT NULL,
	`id` varchar(128) NOT NULL,
	`project_id` varchar(128) NOT NULL,
	`label` varchar(191) NOT NULL,
	`html` longtext NOT NULL,
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `versions_seq` PRIMARY KEY(`seq`),
	CONSTRAINT `versions_id_unique` UNIQUE(`id`),
	CONSTRAINT `versions_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `versions_project_idx` (`project_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `publications` (
	`project_id` varchar(128) NOT NULL,
	`version_id` varchar(128) NOT NULL,
	`published_at` varchar(32) NOT NULL,
	CONSTRAINT `publications_project_id` PRIMARY KEY(`project_id`),
	CONSTRAINT `publications_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `publications_version_id_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `versions`(`id`) ON DELETE no action ON UPDATE no action
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `model_keys` (
	`identity` varchar(128) NOT NULL,
	`provider` varchar(32) NOT NULL,
	`encrypted` text NOT NULL,
	CONSTRAINT `model_keys_identity_provider_pk` PRIMARY KEY(`identity`,`provider`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `model_usage` (
	`id` varchar(128) NOT NULL,
	`project_id` varchar(128) NOT NULL,
	`job_id` varchar(128),
	`provider` varchar(32) NOT NULL,
	`model` varchar(191) NOT NULL,
	`key_source` varchar(16) NOT NULL,
	`status` varchar(16) NOT NULL,
	`input_tokens` bigint unsigned,
	`output_tokens` bigint unsigned,
	`cache_read_tokens` bigint unsigned,
	`cache_write_tokens` bigint unsigned,
	`created_at` varchar(32) NOT NULL,
	CONSTRAINT `model_usage_id` PRIMARY KEY(`id`),
	CONSTRAINT `model_usage_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `model_usage_job_id_jobs_id_fk` FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON DELETE set null ON UPDATE no action,
	INDEX `model_usage_project_idx` (`project_id`),
	INDEX `model_usage_job_idx` (`job_id`),
	INDEX `model_usage_created_idx` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
