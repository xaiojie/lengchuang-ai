CREATE TABLE IF NOT EXISTS `version_bundles` (
  `version_id` varchar(128) PRIMARY KEY,
  `project_id` varchar(128) NOT NULL,
  `runtime` varchar(16) NOT NULL,
  `bundle_json` longtext NOT NULL,
  CONSTRAINT `version_bundles_version_id_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `versions`(`id`) ON DELETE CASCADE,
  CONSTRAINT `version_bundles_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `app_states` (
  `scope_id` char(64) PRIMARY KEY,
  `project_id` varchar(128) NOT NULL,
  `revision` bigint unsigned NOT NULL,
  `state_json` longtext NOT NULL,
  `size_bytes` int unsigned NOT NULL,
  INDEX `app_states_project_idx` (`project_id`),
  CONSTRAINT `app_states_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `app_requests` (
  `id` char(64) PRIMARY KEY,
  `project_id` varchar(128) NOT NULL,
  `fingerprint` char(64) NOT NULL,
  `result_json` longtext NOT NULL,
  `size_bytes` int unsigned NOT NULL,
  `expires_at` bigint unsigned NOT NULL,
  INDEX `app_requests_project_expiry_idx` (`project_id`,`expires_at`),
  CONSTRAINT `app_requests_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
