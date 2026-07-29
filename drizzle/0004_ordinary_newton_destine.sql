CREATE TABLE `screenshot_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text,
	`evidence_id` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`status` text NOT NULL,
	`browser_ms` integer,
	`error_code` text,
	FOREIGN KEY (`run_id`) REFERENCES `screenshot_runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`evidence_id`) REFERENCES `evidence`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `screenshot_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`monitor_id` text,
	`scheduled_for` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text NOT NULL,
	`selected_count` integer DEFAULT 0 NOT NULL,
	`captured_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `evidence` ADD `queue_position` integer;--> statement-breakpoint
ALTER TABLE `evidence` ADD `priority` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `evidence` ADD `started_at` text;--> statement-breakpoint
ALTER TABLE `evidence` ADD `attempt_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `evidence` ADD `next_attempt_at` text;--> statement-breakpoint
ALTER TABLE `evidence` ADD `paused_at` text;--> statement-breakpoint
ALTER TABLE `evidence` ADD `lease_until` text;--> statement-breakpoint
UPDATE `evidence`
SET `queue_position` = (
  SELECT COUNT(*)
  FROM `evidence` AS `older`
  WHERE `older`.`kind` = 'baseline'
    AND (
      COALESCE(`older`.`queued_at`, `older`.`captured_at`) < COALESCE(`evidence`.`queued_at`, `evidence`.`captured_at`)
      OR (
        COALESCE(`older`.`queued_at`, `older`.`captured_at`) = COALESCE(`evidence`.`queued_at`, `evidence`.`captured_at`)
        AND `older`.`id` <= `evidence`.`id`
      )
    )
)
WHERE `kind` = 'baseline' AND `queue_position` IS NULL;--> statement-breakpoint
INSERT OR IGNORE INTO `screenshot_attempts`
  (`id`, `run_id`, `evidence_id`, `started_at`, `finished_at`, `status`, `browser_ms`, `error_code`)
SELECT
  `id` || ':legacy',
  NULL,
  `id`,
  COALESCE(`queued_at`, `captured_at`),
  COALESCE(`completed_at`, `captured_at`),
  `status`,
  `browser_ms`,
  `error_code`
FROM `evidence`
WHERE `browser_ms` IS NOT NULL;
