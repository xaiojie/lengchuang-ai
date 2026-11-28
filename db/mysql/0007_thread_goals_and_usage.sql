ALTER TABLE `jobs` ADD COLUMN `goal_snapshot` text, ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `model_usage` ADD COLUMN `pricing_state` varchar(24),
  ADD COLUMN `rate_snapshot` text, ADD COLUMN `cost_cny` decimal(36,12), ALGORITHM=INSTANT;
--> statement-breakpoint
ALTER TABLE `project_threads` ADD COLUMN `goal_spec` text,
  ADD COLUMN `goal_revision` int unsigned NOT NULL DEFAULT 0, ALGORITHM=INSTANT;
