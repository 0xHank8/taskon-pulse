ALTER TABLE `monitor_tasks` ADD `goal_configured_at` text;--> statement-breakpoint
UPDATE `monitor_tasks`
SET `goal_configured_at` = COALESCE(
	`last_synced_at`,
	`tracking_start_at`,
	(SELECT `registered_at` FROM `monitors` WHERE `monitors`.`id` = `monitor_tasks`.`monitor_id`)
)
WHERE `platform` IN ('x', 'telegram', 'discord') AND `hard_goal` > 0;
