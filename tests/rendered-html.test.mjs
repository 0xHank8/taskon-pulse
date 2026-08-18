import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

async function evidenceWorker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("evidence-test", `${process.pid}-${Date.now()}-${Math.random()}`);
  return (await import(workerUrl.href)).default;
}

function evidenceEnvironment() {
  const row = {
    id: "evidence-1",
    monitor_id: "monitor-1",
    task_id: "task-1",
    platform: "x",
    kind: "risk",
    source_url: "https://x.com/example/status/1",
    captured_at: "2026-07-20T06:40:42.214Z",
    queued_at: "2026-07-20T06:40:42.214Z",
    completed_at: "2026-07-20T06:45:12.214Z",
    object_key: "monitor-1/x/evidence.png",
    checksum: "abc123",
    status: "captured",
    raw_text: "",
    parsed_value: null,
    precision: "exact",
    browser_ms: 15940,
    error_code: null,
    task_label: "转推 · Example",
    monitor_name: "Example Campaign",
  };
  const statement = {
    bind() { return statement; },
    async all() { return { results: [row] }; },
  };
  return {
    DB: { prepare() { return statement; } },
    EVIDENCE: {
      async get() {
        return {
          body: new Blob(["png"]).stream(),
          httpMetadata: { contentType: "image/png" },
          httpEtag: "\"etag-1\"",
        };
      },
    },
  };
}

function targetEnvironment({ archived = false, platform = "x", removed = false } = {}) {
  const monitor = {
    id: "monitor-1", status: "active", archived_at: archived ? "2026-08-18T00:00:00.000Z" : null,
    deletion_status: null,
  };
  const task = {
    id: "task-1", monitor_id: "monitor-1", external_id: "external-1", platform,
    removed_at: removed ? "2026-08-18T00:00:00.000Z" : null, goal_configured_at: null,
    hard_goal: 0, operational_goal: 0,
  };
  return {
    DB: {
      prepare(sql) {
        const statement = {
          bind() { return statement; },
          async all() {
            if (sql.includes("FROM monitors WHERE id")) return { results: [monitor] };
            if (sql.includes("FROM monitor_tasks WHERE id")) return { results: [task] };
            return { results: [] };
          },
        };
        return statement;
      },
    },
  };
}

test("server-renders Taskon Pulse loading shell and metadata", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /Taskon Pulse/);
  assert.match(html, /活动运营监控/);
  assert.match(html, /正在加载/);
});

test("evidence link renders timestamped detail page and preserves raw image access", async () => {
  const worker = await evidenceWorker();
  const env = evidenceEnvironment();
  const context = { waitUntil() {}, passThroughOnException() {} };
  const detail = await worker.fetch(new Request("http://localhost/api/evidence/evidence-1"), env, context);
  assert.equal(detail.status, 200);
  assert.match(detail.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await detail.text();
  assert.match(html, /截图时间（上海）/);
  assert.match(html, /2026\/07\/20 14:45:12/);
  assert.match(html, /请求时间 2026\/07\/20 14:40:42/);
  assert.match(html, /图片校验值/);
  assert.match(html, /abc123/);
  assert.match(html, /转推 · Example/);
  assert.match(html, /\?raw=1/);

  const raw = await worker.fetch(new Request("http://localhost/api/evidence/evidence-1?raw=1"), env, context);
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get("content-type"), "image/png");
  assert.equal(raw.headers.get("x-evidence-captured-at"), "2026-07-20T06:45:12.214Z");
  assert.equal(raw.headers.get("x-evidence-queued-at"), "2026-07-20T06:40:42.214Z");
  assert.equal(raw.headers.get("x-evidence-checksum"), "abc123");
  assert.equal(await raw.text(), "png");
});

test("task target endpoint rejects invalid values and read-only targets", async () => {
  const worker = await evidenceWorker();
  const context = { waitUntil() {}, passThroughOnException() {} };
  const invalid = await worker.fetch(new Request("http://localhost/api/monitors/monitor-1/tasks/task-1/target", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ hardGoal: 0 }),
  }), targetEnvironment(), context);
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /正整数目标/);

  const archived = await worker.fetch(new Request("http://localhost/api/monitors/monitor-1/tasks/task-1/target", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ hardGoal: 5000 }),
  }), targetEnvironment({ archived: true }), context);
  assert.equal(archived.status, 409);

  const taskon = await worker.fetch(new Request("http://localhost/api/monitors/monitor-1/tasks/task-1/target", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ hardGoal: 5000 }),
  }), targetEnvironment({ platform: "taskon" }), context);
  assert.equal(taskon.status, 409);
});

test("dashboard source exposes commercial monitoring and evidence surfaces", async () => {
  const [page, worker, schema, core, vite] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../worker/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/monitoring/core.mjs", import.meta.url), "utf8"),
    readFile(new URL("../vite.config.ts", import.meta.url), "utf8"),
  ]);
  assert.match(page, /交付趋势/);
  assert.match(page, /任务数据/);
  assert.match(page, /记录措施/);
  assert.match(page, /补充证据/);
  assert.match(page, /修改开始基线/);
  assert.match(page, /参与转化/);
  assert.match(page, /社媒基线/);
  assert.match(page, /截图队列/);
  assert.match(page, /立即执行/);
  assert.match(page, /draggable=/);
  assert.match(page, /估算缺口/);
  assert.match(page, /基线缺口/);
  assert.match(page, /不需要证据/);
  assert.match(page, /生成全量存档/);
  assert.match(page, /永久删除/);
  assert.match(page, /已移除任务/);
  assert.match(page, /批量默认目标/);
  assert.match(page, /设置任务目标/);
  assert.match(page, /timeline-task-switcher/);
  assert.match(page, /visibleTaskIds/);
  assert.match(page, /campaignDisplayName/);
  assert.doesNotMatch(page, /Social Boost:\.\*-/);
  assert.doesNotMatch(page, /现在真正发生的学习/);
  assert.doesNotMatch(page, /为什么当前不训练复杂模型/);
  assert.match(worker, /\/api\/monitors\/preview/);
  assert.match(worker, /capture_service_required/);
  assert.match(worker, /processEvidenceQueue/);
  assert.match(worker, /\/api\/screenshots\/queue/);
  assert.match(worker, /\/api\/internal\/screenshots\/run/);
  assert.match(worker, /\/api\/internal\/scheduled/);
  assert.match(worker, /SCHEDULER_SECRET/);
  assert.match(worker, /cloud_cron/);
  assert.match(worker, /status = 'interrupted'/);
  assert.match(worker, /SCREENSHOT_CONCURRENCY/);
  assert.match(worker, /lease_until/);
  assert.match(worker, /screenshot_attempts/);
  assert.match(worker, /"registration"/);
  assert.match(worker, /kind = 'baseline'/);
  assert.match(worker, /baseline_estimates/);
  assert.match(worker, /baseline_overrides/);
  assert.match(worker, /baseline-history/);
  assert.match(worker, /computeDeliveryForecast/);
  assert.match(worker, /baseline_gap/);
  assert.match(worker, /baselineReference/);
  assert.match(worker, /syncMonitorStructure/);
  assert.match(worker, /removed_from_taskon/);
  assert.match(worker, /task_identity_changed/);
  assert.match(worker, /AND removed_at IS NULL/);
  assert.match(worker, /task_changes/);
  assert.match(worker, /target_updated/);
  assert.match(worker, /requestedTaskGoals/);
  assert.match(worker, /timelineSeries/);
  assert.match(worker, /goal_configured_at/);
  assert.match(worker, /code IN \('forecast_risk','delivery_mismatch','baseline_gap'\)/);
  assert.match(worker, /completed_at/);
  assert.doesNotMatch(worker, /createEvidenceRows\(env,\s*monitor\.id,\s*"(?:daily|risk|anomaly|parse_failure)"/);
  assert.match(worker, /createEvidenceRows\(env, monitor\.id, "final"/);
  assert.match(worker, /platform IN \('x','telegram','discord'\)/);
  assert.match(worker, /taskon_data_anomaly/);
  assert.match(worker, /status = 'not_required'/);
  assert.match(worker, /\/status\$/);
  assert.match(worker, /\/evidence\$/);
  assert.match(worker, /截图时间（上海）/);
  assert.match(worker, /x-evidence-captured-at/);
  assert.match(worker, /similarCampaignPrior/);
  assert.match(worker, /expandedMatch/);
  assert.match(worker, /\/api\/archives/);
  assert.match(worker, /deleteMonitorData/);
  assert.match(worker, /gpt-5\.6-luna/);
  assert.match(core, /validChanges/);
  assert.match(schema, /policyVersion/);
  assert.match(schema, /historicalCampaigns/);
  assert.match(schema, /ingestionRuns/);
  assert.match(schema, /browserMs/);
  assert.match(schema, /screenshotRuns/);
  assert.match(schema, /screenshotAttempts/);
  assert.match(schema, /queuePosition/);
  assert.match(schema, /extractionAudits/);
  assert.match(schema, /baselineOverrides/);
  assert.match(schema, /trackingStartAt/);
  assert.match(schema, /removedAt/);
  assert.match(schema, /taskChanges/);
  assert.match(schema, /goalConfiguredAt/);
  assert.match(schema, /deletionJobs/);
  assert.match(schema, /export const archives/);
  assert.match(vite, /\\*\/5 \* \* \* \*/);
});
