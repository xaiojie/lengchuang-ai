ALTER TABLE `jobs` ADD COLUMN `activity_revision` int unsigned NOT NULL DEFAULT 0,
  ADD COLUMN `activity_snapshot` text, ALGORITHM=INSTANT;
