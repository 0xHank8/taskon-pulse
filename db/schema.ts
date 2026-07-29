import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const monitors = sqliteTable("monitors", {
  id: text("id").primaryKey(),
  taskonId: text("taskon_id").notNull().unique(),
  taskonUrl: text("taskon_url").notNull(),
  name: text("name").notNull(),
  community: text("community").notNull().default(""),
  baseGoal: integer("base_goal").notNull(),
  startAt: text("start_at").notNull(),
  endAt: text("end_at").notNull(),
  registeredAt: text("registered_at").notNull(),
  status: text("status").notNull().default("active"),
  policyJson: text("policy_json"),
  sourceJson: text("source_json"),
  lastRunAt: text("last_run_at"),
  nextRunAt: text("next_run_at"),
  archivedAt: text("archived_at"),
  archivedReason: text("archived_reason"),
  deletionStatus: text("deletion_status"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const monitorTasks = sqliteTable("monitor_tasks", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  externalId: text("external_id"),
  platform: text("platform").notNull(),
  metricType: text("metric_type").notNull(),
  label: text("label").notNull(),
  sourceUrl: text("source_url").notNull(),
  required: integer("required", { mode: "boolean" }).notNull().default(true),
  strictNew: integer("strict_new", { mode: "boolean" }).notNull().default(false),
  hardGoal: integer("hard_goal").notNull(),
  operationalGoal: integer("operational_goal").notNull(),
  baselineValue: integer("baseline_value"),
  baselineAt: text("baseline_at"),
  currentValue: integer("current_value"),
  currentAt: text("current_at"),
  precision: text("precision").notNull().default("exact"),
  rawJson: text("raw_json"),
  trackingStartAt: text("tracking_start_at"),
  lastSyncedAt: text("last_synced_at"),
  removedAt: text("removed_at"),
  removedReason: text("removed_reason"),
}, (table) => [uniqueIndex("monitor_task_external").on(table.monitorId, table.externalId, table.metricType)]);

export const taskChanges = sqliteTable("task_changes", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => monitorTasks.id, { onDelete: "set null" }),
  externalId: text("external_id"),
  changeType: text("change_type").notNull(),
  changedAt: text("changed_at").notNull(),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
});

export const snapshots = sqliteTable("snapshots", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => monitorTasks.id, { onDelete: "cascade" }),
  capturedAt: text("captured_at").notNull(),
  metricType: text("metric_type").notNull(),
  value: integer("value").notNull(),
  source: text("source").notNull(),
  precision: text("precision").notNull(),
  rawText: text("raw_text"),
  isEstimated: integer("is_estimated", { mode: "boolean" }).notNull().default(false),
}, (table) => [uniqueIndex("snapshot_slot").on(table.monitorId, table.taskId, table.capturedAt, table.metricType)]);

export const forecasts = sqliteTable("forecasts", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => monitorTasks.id, { onDelete: "cascade" }),
  generatedAt: text("generated_at").notNull(),
  policyVersion: integer("policy_version").notNull(),
  status: text("status").notNull(),
  p10: integer("p10").notNull(),
  p50: integer("p50").notNull(),
  p90: integer("p90").notNull(),
  probability: real("probability"),
  rate6h: real("rate_6h"),
  rate24h: real("rate_24h"),
  requiredHardRate: real("required_hard_rate"),
  requiredOperationalRate: real("required_operational_rate"),
  confidence: text("confidence").notNull(),
  modelVersion: text("model_version").notNull(),
  detailsJson: text("details_json").notNull(),
});

export const alerts = sqliteTable("alerts", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => monitorTasks.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  severity: text("severity").notNull(),
  message: text("message").notNull(),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at"),
  evidenceId: text("evidence_id"),
});

export const evidence = sqliteTable("evidence", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => monitorTasks.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  kind: text("kind").notNull(),
  sourceUrl: text("source_url").notNull(),
  capturedAt: text("captured_at").notNull(),
  objectKey: text("object_key"),
  checksum: text("checksum"),
  status: text("status").notNull(),
  rawText: text("raw_text"),
  parsedValue: integer("parsed_value"),
  precision: text("precision").notNull(),
  browserMs: integer("browser_ms"),
  errorCode: text("error_code"),
  queuedAt: text("queued_at"),
  completedAt: text("completed_at"),
  queuePosition: integer("queue_position"),
  priority: integer("priority").notNull().default(0),
  startedAt: text("started_at"),
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: text("next_attempt_at"),
  pausedAt: text("paused_at"),
  leaseUntil: text("lease_until"),
});

export const screenshotRuns = sqliteTable("screenshot_runs", {
  id: text("id").primaryKey(),
  trigger: text("trigger").notNull(),
  monitorId: text("monitor_id").references(() => monitors.id, { onDelete: "set null" }),
  scheduledFor: text("scheduled_for").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status").notNull(),
  selectedCount: integer("selected_count").notNull().default(0),
  capturedCount: integer("captured_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
});

export const screenshotAttempts = sqliteTable("screenshot_attempts", {
  id: text("id").primaryKey(),
  runId: text("run_id").references(() => screenshotRuns.id, { onDelete: "set null" }),
  evidenceId: text("evidence_id").notNull().references(() => evidence.id, { onDelete: "cascade" }),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at").notNull(),
  status: text("status").notNull(),
  browserMs: integer("browser_ms"),
  errorCode: text("error_code"),
});

export const baselineEstimates = sqliteTable("baseline_estimates", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").notNull().references(() => monitorTasks.id, { onDelete: "cascade" }),
  generatedAt: text("generated_at").notNull(),
  startAt: text("start_at").notNull(),
  firstObservedAt: text("first_observed_at").notNull(),
  gapHours: real("gap_hours").notNull(),
  method: text("method").notNull(),
  p10: integer("p10").notNull(),
  p50: integer("p50").notNull(),
  p90: integer("p90").notNull(),
  confidence: text("confidence").notNull(),
  modelVersion: text("model_version").notNull(),
  detailsJson: text("details_json").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

export const baselineOverrides = sqliteTable("baseline_overrides", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").notNull().references(() => monitorTasks.id, { onDelete: "cascade" }),
  value: integer("value").notNull(),
  effectiveAt: text("effective_at").notNull(),
  reason: text("reason"),
  evidenceId: text("evidence_id").references(() => evidence.id, { onDelete: "set null" }),
  source: text("source").notNull().default("manual"),
  restoredFromId: text("restored_from_id"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
});

export const extractionAudits = sqliteTable("extraction_audits", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => monitorTasks.id, { onDelete: "cascade" }),
  evidenceId: text("evidence_id").references(() => evidence.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  status: text("status").notNull(),
  confidence: real("confidence"),
  extractedValue: integer("extracted_value"),
  extractedAt: text("extracted_at"),
  browserMs: integer("browser_ms"),
  payloadJson: text("payload_json").notNull(),
  rawJson: text("raw_json").notNull(),
  createdAt: text("created_at").notNull(),
  reviewedAt: text("reviewed_at"),
});

export const archives = sqliteTable("archives", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").references(() => monitors.id, { onDelete: "set null" }),
  monitorName: text("monitor_name"),
  scope: text("scope").notNull(),
  kind: text("kind").notNull(),
  fileName: text("file_name").notNull(),
  objectKey: text("object_key"),
  status: text("status").notNull(),
  generatedAt: text("generated_at"),
  dataCutoffAt: text("data_cutoff_at").notNull(),
  sizeBytes: integer("size_bytes"),
  checksum: text("checksum"),
  downloadedAt: text("downloaded_at"),
  expiresAt: text("expires_at"),
  error: text("error"),
  createdAt: text("created_at").notNull(),
});

export const deletionJobs = sqliteTable("deletion_jobs", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull(),
  monitorName: text("monitor_name").notNull(),
  archiveId: text("archive_id").references(() => archives.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  startedAt: text("started_at"),
  finishedAt: text("finished_at"),
  error: text("error"),
  createdAt: text("created_at").notNull(),
});

export const interventions = sqliteTable("interventions", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").notNull().references(() => monitors.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  happenedAt: text("happened_at").notNull(),
  costUsd: real("cost_usd"),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  notes: text("notes"),
  createdAt: text("created_at").notNull(),
});

export const historicalCampaigns = sqliteTable("historical_campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceUrl: text("source_url").notNull(),
  xFollows: integer("x_follows").notNull(),
  retweets: integer("retweets").notNull(),
  telegramTasks: integer("telegram_tasks").notNull(),
  discordTasks: integer("discord_tasks").notNull(),
  minFollowers: integer("min_followers"),
  xAgeMonths: real("x_age_months"),
  durationWeeks: real("duration_weeks").notNull(),
  budgetUsd: real("budget_usd").notNull(),
  participants: integer("participants").notNull(),
  tag: text("tag"),
  curveCoverage: real("curve_coverage").notNull().default(0),
});

export const modelVersions = sqliteTable("model_versions", {
  id: text("id").primaryKey(),
  version: text("version").notNull().unique(),
  status: text("status").notNull(),
  trainedSamples: integer("trained_samples").notNull(),
  validationError: real("validation_error"),
  calibrationError: real("calibration_error"),
  rangeStart: text("range_start"),
  rangeEnd: text("range_end"),
  createdAt: text("created_at").notNull(),
  promotedAt: text("promoted_at"),
  detailsJson: text("details_json").notNull(),
});

export const ingestionRuns = sqliteTable("ingestion_runs", {
  id: text("id").primaryKey(),
  monitorId: text("monitor_id").references(() => monitors.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  scheduledFor: text("scheduled_for").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status").notNull(),
  error: text("error"),
}, (table) => [uniqueIndex("ingestion_lock").on(table.monitorId, table.kind, table.scheduledFor)]);
