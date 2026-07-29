CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text,
	`code` text NOT NULL,
	`severity` text NOT NULL,
	`message` text NOT NULL,
	`created_at` text NOT NULL,
	`resolved_at` text,
	`evidence_id` text,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text,
	`platform` text NOT NULL,
	`kind` text NOT NULL,
	`source_url` text NOT NULL,
	`captured_at` text NOT NULL,
	`object_key` text,
	`checksum` text,
	`status` text NOT NULL,
	`raw_text` text,
	`parsed_value` integer,
	`precision` text NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `forecasts` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text,
	`generated_at` text NOT NULL,
	`policy_version` integer NOT NULL,
	`status` text NOT NULL,
	`p10` integer NOT NULL,
	`p50` integer NOT NULL,
	`p90` integer NOT NULL,
	`probability` real,
	`rate_6h` real,
	`rate_24h` real,
	`required_hard_rate` real,
	`required_operational_rate` real,
	`confidence` text NOT NULL,
	`model_version` text NOT NULL,
	`details_json` text NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `historical_campaigns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_url` text NOT NULL,
	`x_follows` integer NOT NULL,
	`retweets` integer NOT NULL,
	`telegram_tasks` integer NOT NULL,
	`discord_tasks` integer NOT NULL,
	`min_followers` integer,
	`x_age_months` real,
	`duration_weeks` real NOT NULL,
	`budget_usd` real NOT NULL,
	`participants` integer NOT NULL,
	`tag` text,
	`curve_coverage` real DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `historical_campaigns_source_url_unique` ON `historical_campaigns` (`source_url`);--> statement-breakpoint
CREATE TABLE `ingestion_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text,
	`kind` text NOT NULL,
	`scheduled_for` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text NOT NULL,
	`error` text,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ingestion_lock` ON `ingestion_runs` (`monitor_id`,`kind`,`scheduled_for`);--> statement-breakpoint
CREATE TABLE `interventions` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`kind` text NOT NULL,
	`happened_at` text NOT NULL,
	`cost_usd` real,
	`before_json` text,
	`after_json` text,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `model_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`status` text NOT NULL,
	`trained_samples` integer NOT NULL,
	`validation_error` real,
	`calibration_error` real,
	`range_start` text,
	`range_end` text,
	`created_at` text NOT NULL,
	`promoted_at` text,
	`details_json` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `model_versions_version_unique` ON `model_versions` (`version`);--> statement-breakpoint
CREATE TABLE `monitor_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`external_id` text,
	`platform` text NOT NULL,
	`metric_type` text NOT NULL,
	`label` text NOT NULL,
	`source_url` text NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`strict_new` integer DEFAULT false NOT NULL,
	`hard_goal` integer NOT NULL,
	`operational_goal` integer NOT NULL,
	`baseline_value` integer,
	`baseline_at` text,
	`current_value` integer,
	`current_at` text,
	`precision` text DEFAULT 'exact' NOT NULL,
	`raw_json` text,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitor_task_external` ON `monitor_tasks` (`monitor_id`,`external_id`,`metric_type`);--> statement-breakpoint
CREATE TABLE `monitors` (
	`id` text PRIMARY KEY NOT NULL,
	`taskon_id` text NOT NULL,
	`taskon_url` text NOT NULL,
	`name` text NOT NULL,
	`community` text DEFAULT '' NOT NULL,
	`base_goal` integer NOT NULL,
	`start_at` text NOT NULL,
	`end_at` text NOT NULL,
	`registered_at` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`policy_json` text,
	`source_json` text,
	`last_run_at` text,
	`next_run_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monitors_taskon_id_unique` ON `monitors` (`taskon_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`task_id` text,
	`captured_at` text NOT NULL,
	`metric_type` text NOT NULL,
	`value` integer NOT NULL,
	`source` text NOT NULL,
	`precision` text NOT NULL,
	`raw_text` text,
	`is_estimated` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `monitor_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `snapshot_slot` ON `snapshots` (`monitor_id`,`task_id`,`captured_at`,`metric_type`);