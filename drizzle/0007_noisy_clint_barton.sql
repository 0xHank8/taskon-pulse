CREATE TABLE `task_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text,
	`external_id` text,
	`change_type` text NOT NULL,
	`changed_at` text NOT NULL,
	`before_json` text,
	`after_json` text,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `monitor_tasks` ADD `tracking_start_at` text;--> statement-breakpoint
ALTER TABLE `monitor_tasks` ADD `last_synced_at` text;--> statement-breakpoint
ALTER TABLE `monitor_tasks` ADD `removed_at` text;--> statement-breakpoint
ALTER TABLE `monitor_tasks` ADD `removed_reason` text;