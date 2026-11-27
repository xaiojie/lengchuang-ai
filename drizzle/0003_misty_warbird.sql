CREATE TABLE `model_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`job_id` text,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`key_source` text NOT NULL,
	`status` text NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_read_tokens` integer,
	`cache_write_tokens` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `model_usage_project_idx` ON `model_usage` (`project_id`);--> statement-breakpoint
CREATE INDEX `model_usage_job_idx` ON `model_usage` (`job_id`);--> statement-breakpoint
CREATE INDEX `model_usage_created_idx` ON `model_usage` (`created_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_model_keys` (
	`identity` text NOT NULL,
	`provider` text NOT NULL,
	`encrypted` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_model_keys`("identity", "provider", "encrypted") SELECT "identity", 'deepseek', "encrypted" FROM `model_keys`;--> statement-breakpoint
DROP TABLE `model_keys`;--> statement-breakpoint
ALTER TABLE `__new_model_keys` RENAME TO `model_keys`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `model_keys_identity_provider_idx` ON `model_keys` (`identity`,`provider`);--> statement-breakpoint
ALTER TABLE `jobs` ADD `provider` text DEFAULT 'deepseek' NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `model` text DEFAULT 'deepseek-chat' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `provider` text DEFAULT 'deepseek' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `model` text DEFAULT 'deepseek-chat' NOT NULL;