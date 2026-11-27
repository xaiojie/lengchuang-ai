CREATE TABLE IF NOT EXISTS `project_threads` (
  `id` varchar(128) NOT NULL PRIMARY KEY,
  `project_id` varchar(128) NOT NULL,
  `creation_request_id` varchar(128),
  `base_mode` varchar(16) NOT NULL DEFAULT 'empty',
  `title` varchar(255) NOT NULL,
  `provider` varchar(32) NOT NULL,
  `model` varchar(191) NOT NULL,
  `base_version_id` varchar(128),
  `head_version_id` varchar(128),
  `published_base_version_id` varchar(128),
  `created_at` varchar(32) NOT NULL,
  `updated_at` varchar(32) NOT NULL,
  CONSTRAINT `threads_project_request_idx` UNIQUE (`project_id`,`creation_request_id`),
  CONSTRAINT `project_threads_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
  INDEX `threads_project_updated_idx` (`project_id`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `queue_lock` (
  `id` int NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `queue_tenants` (
  `tenant_key` varchar(128) NOT NULL PRIMARY KEY,
  `last_started_at` varchar(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
INSERT INTO queue_lock (id) VALUES (1) ON DUPLICATE KEY UPDATE id=1;
--> statement-breakpoint
ALTER TABLE `jobs` ADD COLUMN `thread_id` varchar(128),
  ADD COLUMN `base_version_id` varchar(128),
  ADD COLUMN `started_at` varchar(32),
  ADD COLUMN `cancel_requested_at` varchar(32), ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `thread_id` varchar(128), ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `messages` ADD COLUMN `request_thread_id` varchar(128) GENERATED ALWAYS AS (coalesce(`thread_id`, `project_id`)) VIRTUAL, ALGORITHM=INPLACE, LOCK=NONE;
--> statement-breakpoint
ALTER TABLE `model_usage` ADD COLUMN `thread_id` varchar(128), ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `versions` ADD COLUMN `thread_id` varchar(128),
  ADD COLUMN `published_base_version_id` varchar(128),
  ADD COLUMN `detached` boolean DEFAULT false NOT NULL, ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `messages` ADD UNIQUE INDEX `messages_thread_request_idx` (`request_thread_id`,`request_id`),
  ADD INDEX `messages_thread_idx` (`project_id`,`thread_id`,`seq`),
  DROP INDEX `messages_project_request_idx`, ALGORITHM=INPLACE, LOCK=NONE;
--> statement-breakpoint
ALTER TABLE `jobs` ADD INDEX `jobs_thread_idx` (`project_id`,`thread_id`,`seq`),
  ADD INDEX `jobs_queue_idx` (`status`,`created_at`,`seq`), ALGORITHM=INPLACE, LOCK=NONE;
--> statement-breakpoint
ALTER TABLE `model_usage` ADD INDEX `model_usage_thread_idx` (`project_id`,`thread_id`,`created_at`), ALGORITHM=INPLACE, LOCK=NONE;
--> statement-breakpoint
ALTER TABLE `versions` ADD INDEX `versions_thread_idx` (`project_id`,`thread_id`,`seq`), ALGORITHM=INPLACE, LOCK=NONE;
