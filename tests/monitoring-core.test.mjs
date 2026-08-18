import assert from "node:assert/strict";
import test from "node:test";
import { computeDeliveryForecast, computeForecast, estimateBaselineGap, goalsForTask, isSocialPlatform, summarizeDelivery, taskonTargetRate } from "../lib/monitoring/core.mjs";
import { nextIntervalAt, nextScheduledMinute, queueEta } from "../lib/monitoring/screenshot-queue.mjs";

const policy = {
  hardCompletionRate: 1,
  xTargetRate: 1.3,
  telegramTargetRate: 1.2,
  discordTargetRate: 1.2,
  version: 1,
  effectiveAt: "2026-07-15T00:00:00.000Z",
};

test("target policy calculates X and TG/DC operating goals", () => {
  assert.deepEqual(goalsForTask(5000, "x", policy), { hardGoal: 5000, operationalGoal: 6500 });
  assert.deepEqual(goalsForTask(8000, "x", policy), { hardGoal: 8000, operationalGoal: 10400 });
  assert.deepEqual(goalsForTask(10000, "telegram", policy), { hardGoal: 10000, operationalGoal: 12000 });
  assert.deepEqual(goalsForTask(10000, "discord", policy), { hardGoal: 10000, operationalGoal: 12000 });
  assert.equal(taskonTargetRate([{ platform: "telegram", required: true }, { platform: "x", required: true }], policy), 1.3);
});

test("delivery summary excludes required tasks whose target is not configured", () => {
  const result = summarizeDelivery([
    { id: "taskon", platform: "taskon", current_value: 1200 },
    { id: "configured", platform: "x", required: 1, goal_configured_at: "2026-08-18T00:00:00.000Z", effectiveBaseline: 1000, current_value: 1800, hard_goal: 1000, operational_goal: 1300, forecast: { status: "red" } },
    { id: "pending", platform: "x", required: 1, goal_configured_at: null, effectiveBaseline: 2000, current_value: 2600, hard_goal: 0, operational_goal: 0, forecast: null },
  ]);
  assert.equal(result.taskCount, 1);
  assert.equal(result.unconfiguredCount, 1);
  assert.equal(result.primaryTask.taskId, "configured");
});

test("automatic screenshot scope only includes social platforms", () => {
  assert.equal(isSocialPlatform("x"), true);
  assert.equal(isSocialPlatform("telegram"), true);
  assert.equal(isSocialPlatform("discord"), true);
  assert.equal(isSocialPlatform("taskon"), false);
  assert.equal(isSocialPlatform("other"), false);
});

test("late Taskon registration creates an auditable uncertainty curve", () => {
  const estimate = estimateBaselineGap({
    startAt: Date.UTC(2026, 6, 14, 8),
    observedAt: Date.UTC(2026, 6, 15, 8),
    observedValue: 1347,
    platform: "taskon",
    metricType: "qualifiers",
  });
  assert.ok(estimate);
  assert.equal(estimate.gapHours, 24);
  assert.equal(estimate.p50, 0);
  assert.equal(estimate.method, "bounded-launch-curve");
  assert.equal(estimate.curve[0].p50, 0);
  assert.equal(estimate.curve.at(-1).p50, 1347);
  assert.ok(estimate.curve[Math.floor(estimate.curve.length / 2)].p10 < estimate.curve[Math.floor(estimate.curve.length / 2)].p90);
});

test("late social baseline backcasts a range from Taskon completion", () => {
  const estimate = estimateBaselineGap({
    startAt: Date.UTC(2026, 6, 14, 8),
    observedAt: Date.UTC(2026, 6, 15, 8),
    observedValue: 5000,
    taskonValueAtObserved: 1000,
    platform: "x",
    metricType: "followers",
    strictNew: false,
  });
  assert.ok(estimate);
  assert.deepEqual([estimate.p10, estimate.p50, estimate.p90], [4100, 4350, 4650]);
  assert.equal(estimate.method, "taskon-conversion-backcast");
  assert.equal(estimate.modelVersion, "baseline-gap-v3");
});

test("six observed changes recalibrate a late baseline with current campaign conversion", () => {
  const estimate = estimateBaselineGap({
    startAt: Date.UTC(2026, 6, 14, 8), observedAt: Date.UTC(2026, 6, 15, 8), observedValue: 5000,
    taskonValueAtObserved: 1000, platform: "x", metricType: "followers", conversionOverride: { low: 0.4, mid: 0.5, high: 0.6 },
  });
  assert.ok(estimate);
  assert.deepEqual([estimate.p10, estimate.p50, estimate.p90], [4400, 4500, 4600]);
  assert.equal(estimate.method, "observed-conversion-backcast");
  assert.equal(estimate.modelVersion, "baseline-gap-v3-observed");
});

test("delivery summary ignores Taskon and never defaults missing social data to green", () => {
  const result = summarizeDelivery([
    { id: "taskon", platform: "taskon", required: 1, current_value: 9000, baseline_value: 0, hard_goal: 0, operational_goal: 0 },
    { id: "x", label: "关注", platform: "x", required: 1, baseline_value: null, current_value: null, hard_goal: 5000, operational_goal: 6500 },
  ]);
  assert.equal(result.taskCount, 1);
  assert.equal(result.status, "data_missing");
  assert.equal(result.primaryTask.actualGrowth, null);
});

test("delivery summary uses net social growth and worst required task", () => {
  const result = summarizeDelivery([
    { id: "x1", label: "关注 A", platform: "x", required: 1, baseline_value: 10000, current_value: 13200, hard_goal: 5000, operational_goal: 6500, forecast: { status: "red" } },
    { id: "tg1", label: "加入频道", platform: "telegram", required: 1, baseline_value: 2000, current_value: 7200, hard_goal: 5000, operational_goal: 6000, forecast: { status: "yellow" } },
  ]);
  assert.equal(result.status, "red");
  assert.equal(result.primaryTask.taskId, "x1");
  assert.equal(result.primaryTask.actualGrowth, 3200);
  assert.equal(result.primaryTask.hardGap, 1800);
});

test("delivery summary preserves negative follower growth", () => {
  const result = summarizeDelivery([
    { id: "taskon", platform: "taskon", current_value: 1000 },
    { id: "x", label: "关注", platform: "x", required: 1, baseline_value: 12000, current_value: 11800, hard_goal: 5000, operational_goal: 6500, forecast: { status: "red" } },
  ]);
  assert.equal(result.primaryTask.actualGrowth, -200);
  assert.equal(result.primaryTask.hardGap, 5200);
  assert.equal(result.primaryTask.deliveryRate, -0.2);
});

test("baseline estimates never create fake probability", () => {
  const forecast = computeForecast({
    current: 1400,
    hardGoal: 5000,
    operationalGoal: 6500,
    nowAt: Date.UTC(2026, 6, 15, 12),
    endAt: Date.UTC(2026, 6, 23, 15),
    points: [
      { value: 0, at: Date.UTC(2026, 6, 14, 8), estimated: true },
      { value: 1400, at: Date.UTC(2026, 6, 15, 8) },
    ],
  });
  assert.equal(forecast.usedBaselineEstimate, true);
  assert.equal(forecast.probability, null);
  assert.equal(forecast.validChanges, 0);
  assert.ok(forecast.trajectory.length >= 2);
});

test("forecast with fewer than six hourly changes never invents probability", () => {
  const forecast = computeForecast({
    current: 1400,
    hardGoal: 5000,
    operationalGoal: 6500,
    nowAt: Date.UTC(2026, 6, 15, 12),
    endAt: Date.UTC(2026, 6, 23, 15),
    points: [
      { value: 1300, at: Date.UTC(2026, 6, 15, 10) },
      { value: 1400, at: Date.UTC(2026, 6, 15, 11) },
    ],
  });
  assert.equal(forecast.probability, null);
  assert.equal(forecast.confidence, "insufficient");
  assert.ok(forecast.trajectory.length >= 2);
  assert.equal(forecast.trajectory[0].p50, forecast.current);
  assert.equal(forecast.trajectory.at(-1).p50, forecast.p50);
});

test("repeated rounded social values do not count as observed changes", () => {
  const forecast = computeForecast({
    current: 23000,
    hardGoal: 10000,
    operationalGoal: 13000,
    nowAt: Date.UTC(2026, 6, 22, 12),
    endAt: Date.UTC(2026, 7, 10, 12),
    points: Array.from({ length: 15 }, (_, index) => ({ value: 23000, at: Date.UTC(2026, 6, 21, index) })),
  });
  assert.equal(forecast.validChanges, 0);
  assert.equal(forecast.probability, null);
});

test("delivery forecast follows future Taskon participation and retention", () => {
  const participantForecast = computeForecast({
    current: 4921, hardGoal: 10000, operationalGoal: 13000,
    nowAt: Date.UTC(2026, 6, 22, 12), endAt: Date.UTC(2026, 6, 30, 12),
    points: Array.from({ length: 8 }, (_, index) => ({ value: 4000 + index * 120, at: Date.UTC(2026, 6, 22, index) })),
  });
  const delivery = computeDeliveryForecast({
    currentParticipants: 4921,
    participantForecast,
    currentGrowth: { low: 3000, mid: 3900, high: 4700 },
    hardGoal: 10000,
    operationalGoal: 13000,
    retentionRate: 0.7,
    baselineSource: "estimated",
    baselineConfidence: "very_low",
  });
  assert.ok(delivery.p50 > 3900);
  assert.equal(delivery.probability, null);
  assert.equal(delivery.modelVersion, "participation-delivery-v1");
});

test("forecast never draws a future trajectory without an observed rate", () => {
  const forecast = computeForecast({
    current: 500,
    hardGoal: 1000,
    operationalGoal: 1300,
    nowAt: Date.UTC(2026, 6, 15, 12),
    endAt: Date.UTC(2026, 6, 20, 12),
    points: [{ value: 500, at: Date.UTC(2026, 6, 15, 12) }],
    priorRate: 10,
  });
  assert.deepEqual(forecast.trajectory, []);
  assert.equal(forecast.probability, null);
});

test("red yellow and green status use hard and operating thresholds", () => {
  const base = { hardGoal: 1000, operationalGoal: 1300, nowAt: 0, endAt: 0, points: [] };
  assert.equal(computeForecast({ ...base, current: 900 }).status, "red");
  assert.equal(computeForecast({ ...base, current: 1100 }).status, "yellow");
  assert.equal(computeForecast({ ...base, current: 1300 }).status, "green");
});

test("data and screenshot schedulers report the next real trigger", () => {
  assert.equal(nextScheduledMinute(Date.UTC(2026, 6, 20, 9, 4), 5), "2026-07-20T09:05:00.000Z");
  assert.equal(nextScheduledMinute(Date.UTC(2026, 6, 20, 9, 5), 5), "2026-07-20T10:05:00.000Z");
  assert.equal(nextIntervalAt(Date.UTC(2026, 6, 20, 9, 6), 5), "2026-07-20T09:10:00.000Z");
});

test("queue ETA fills three slots before starting the next batch", () => {
  const nowAt = Date.UTC(2026, 6, 20, 9);
  const result = queueEta([
    { id: "1", status: "pending" },
    { id: "2", status: "pending" },
    { id: "3", status: "pending" },
    { id: "4", status: "pending" },
    { id: "5", status: "paused" },
  ], { nowAt, durationMs: 30_000, concurrency: 3, perMinute: 6 });
  assert.equal(result[0].estimatedStartAt, "2026-07-20T09:00:00.000Z");
  assert.equal(result[2].estimatedStartAt, "2026-07-20T09:00:00.000Z");
  assert.equal(result[3].estimatedStartAt, "2026-07-20T09:00:30.000Z");
  assert.equal(result[4].estimatedStartAt, null);
});

test("queue ETA respects a retry backoff", () => {
  const nowAt = Date.UTC(2026, 6, 20, 9);
  const result = queueEta([
    { id: "retry", status: "retry_wait", next_attempt_at: "2026-07-20T09:15:00.000Z" },
  ], { nowAt, durationMs: 30_000 });
  assert.equal(result[0].estimatedStartAt, "2026-07-20T09:15:00.000Z");
});

test("queue ETA reserves slots already used by active screenshots", () => {
  const nowAt = Date.UTC(2026, 6, 20, 9);
  const result = queueEta([
    { id: "active-1", status: "processing", started_at: "2026-07-20T09:00:00.000Z" },
    { id: "active-2", status: "processing", started_at: "2026-07-20T09:00:00.000Z" },
    { id: "waiting-1", status: "pending" },
    { id: "waiting-2", status: "pending" },
  ], { nowAt, durationMs: 30_000, concurrency: 3, perMinute: 6 });
  assert.equal(result[2].estimatedStartAt, "2026-07-20T09:00:00.000Z");
  assert.equal(result[3].estimatedStartAt, "2026-07-20T09:00:30.000Z");
});
