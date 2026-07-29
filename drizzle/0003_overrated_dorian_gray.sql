CREATE TABLE `baseline_estimates` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text NOT NULL,
	`generated_at` text NOT NULL,
	`start_at` text NOT NULL,
	`first_observed_at` text NOT NULL,
	`gap_hours` real NOT NULL,
	`method` text NOT NULL,
	`p10` integer NOT NULL,
	`p50` integer NOT NULL,
	`p90` integer NOT NULL,
	`confidence` text NOT NULL,
	`model_version` text NOT NULL,
	`details_json` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `evidence` ADD `queued_at` text;--> statement-breakpoint
ALTER TABLE `evidence` ADD `completed_at` text;--> statement-breakpoint
UPDATE `evidence` SET `queued_at` = `captured_at` WHERE `queued_at` IS NULL;--> statement-breakpoint
UPDATE `evidence` SET `completed_at` = `captured_at` WHERE `object_key` IS NOT NULL AND `completed_at` IS NULL;
