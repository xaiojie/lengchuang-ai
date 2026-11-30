ALTER TABLE `jobs` ADD COLUMN `reasoning_effort` varchar(16), ALGORITHM=INSTANT;--> statement-breakpoint
ALTER TABLE `project_threads` ADD COLUMN `reasoning_effort` varchar(16), ALGORITHM=INSTANT;--> statement-breakpoint
ALTER TABLE `projects` ADD COLUMN `reasoning_effort` varchar(16), ALGORITHM=INSTANT;
