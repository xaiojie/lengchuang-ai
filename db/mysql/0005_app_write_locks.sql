CREATE TABLE IF NOT EXISTS `app_write_locks` (
  `project_id` varchar(128) PRIMARY KEY,
  CONSTRAINT `app_write_locks_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
