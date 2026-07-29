CREATE TABLE `baseline_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text NOT NULL,
	`value` integer NOT NULL,
	`effective_at` text NOT NULL,
	`reason` text,
	`evidence_id` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`restored_from_id` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evidence_id`) REFERENCES `evidence`(`id`) ON UPDATE no action ON DELETE set null
);
