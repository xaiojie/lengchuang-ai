CREATE TABLE `model_keys` (
	`identity` text PRIMARY KEY NOT NULL,
	`encrypted` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `publications` (
	`project_id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`published_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_id`) REFERENCES `versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `versions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`label` text NOT NULL,
	`html` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `versions_project_idx` ON `versions` (`project_id`);