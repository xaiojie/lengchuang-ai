ALTER TABLE `versions` ADD COLUMN `parent_version_id` varchar(128),
  ADD COLUMN `parent_known` boolean DEFAULT false NOT NULL,
  ADD COLUMN `restored_from_version_id` varchar(128),
  ADD COLUMN `edit_hash` char(64), ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `versions` ADD UNIQUE INDEX `versions_thread_edit_idx` (`thread_id`,`edit_hash`), ALGORITHM=INPLACE, LOCK=NONE;
