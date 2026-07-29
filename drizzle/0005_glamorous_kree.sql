CREATE TABLE `archives` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text,
	`monitor_name` text,
	`scope` text NOT NULL,
	`kind` text NOT NULL,
	`file_name` text NOT NULL,
	`object_key` text,
	`status` text NOT NULL,
	`generated_at` text,
	`data_cutoff_at` text NOT NULL,
	`size_bytes` integer,
	`checksum` text,
	`downloaded_at` text,
	`expires_at` text,
	`error` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `deletion_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`monitor_name` text NOT NULL,
	`archive_id` text,
	`status` text NOT NULL,
	`started_at` text,
	`finished_at` text,
	`error` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`archive_id`) REFERENCES `archives`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `extraction_audits` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text,
	`evidence_id` text,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`status` text NOT NULL,
	`confidence` real,
	`extracted_value` integer,
	`extracted_at` text,
	`browser_ms` integer,
	`payload_json` text NOT NULL,
	`raw_json` text NOT NULL,
	`created_at` text NOT NULL,
	`reviewed_at` text,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evidence_id`) REFERENCES `evidence`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `monitors` ADD `archived_at` text;--> statement-breakpoint
ALTER TABLE `monitors` ADD `archived_reason` text;--> statement-breakpoint
ALTER TABLE `monitors` ADD `deletion_status` text;