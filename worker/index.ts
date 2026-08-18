/** Cloudflare Worker entry point for Taskon Pulse. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { HISTORICAL_CAMPAIGNS } from "../lib/monitoring/history-seed";
import { buildWorkbook, sha256Hex, zipFiles } from "../lib/archive/export.mjs";
import {
  DEFAULT_TARGET_POLICY,
  computeDeliveryForecast,
  computeForecast,
  estimateBaselineGap,
  goalsForTask,
  isSocialPlatform,
  normalizePolicy,
  retentionRateForPlatform,
  summarizeDelivery,
  targetRateForPlatform,
} from "../lib/monitoring/core.mjs";
import {
  DEFAULT_SCREENSHOT_DURATION_MS,
  SCREENSHOT_CONCURRENCY,
  SCREENSHOT_STARTS_PER_MINUTE,
  nextIntervalAt,
  nextScheduledMinute,
  queueEta,
} from "../lib/monitoring/screenshot-queue.mjs";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  EVIDENCE?: R2Bucket;
  CLOUDFLARE_ACCOUNT_ID?: string;
  BROWSER_RUN_ENDPOINT?: string;
  BROWSER_RUN_TOKEN?: string;
  BROWSER_RUN_JSON_ENDPOINT?: string;
  OPENAI_API_KEY?: string;
  AI_EXTRACT_MODEL?: string;
  SCHEDULER_SECRET?: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

type Dict = Record<string, unknown>;
type MonitorRow = {
  id: string; taskon_id: string; taskon_url: string; name: string; community: string;
  base_goal: number; start_at: string; end_at: string; registered_at: string; status: string;
  policy_json: string | null; source_json: string | null; last_run_at: string | null;
  next_run_at: string | null; archived_at: string | null; archived_reason: string | null;
  deletion_status: string | null; created_at: string; updated_at: string;
};
type TaskRow = {
  id: string; monitor_id: string; external_id: string | null; platform: string; metric_type: string;
  label: string; source_url: string; required: number; strict_new: number; hard_goal: number;
  operational_goal: number; baseline_value: number | null; baseline_at: string | null;
  current_value: number | null; current_at: string | null; precision: string; raw_json: string | null;
  tracking_start_at: string | null; last_synced_at: string | null; removed_at: string | null;
  removed_reason: string | null; goal_configured_at: string | null;
};
type HistoricalRow = {
  x_follows: number; retweets: number; telegram_tasks: number; discord_tasks: number;
  min_followers: number | null; x_age_months: number | null; duration_weeks: number;
  budget_usd: number; participants: number; tag: string | null;
};
type EvidenceDetailRow = {
  id: string; monitor_id: string; task_id: string | null; platform: string; kind: string;
  source_url: string; captured_at: string; object_key: string | null; checksum: string | null;
  status: string; raw_text: string | null; parsed_value: number | null; precision: string;
  browser_ms: number | null; error_code: string | null; queued_at: string | null; completed_at: string | null;
  task_label: string | null; monitor_name: string | null;
};
type BaselineEstimateRow = {
  id: string; monitor_id: string; task_id: string; generated_at: string; start_at: string;
  first_observed_at: string; gap_hours: number; method: string; p10: number; p50: number;
  p90: number; confidence: string; model_version: string; details_json: string; active: number;
};
type BaselineOverrideRow = {
  id: string; monitor_id: string; task_id: string; value: number; effective_at: string;
  reason: string | null; evidence_id: string | null; source: string; restored_from_id: string | null;
  active: number; created_at: string;
};
type ScreenshotQueueRow = {
  id: string; monitor_id: string; task_id: string; platform: string; kind: string; source_url: string;
  captured_at: string; queued_at: string | null; completed_at: string | null; object_key: string | null;
  status: string; queue_position: number | null; priority: number; started_at: string | null;
  attempt_count: number; next_attempt_at: string | null; paused_at: string | null; lease_until: string | null;
  browser_ms: number | null; error_code: string | null; task_label: string | null;
  monitor_name: string | null; taskon_id: string | null;
};
type ArchiveRow = {
  id: string; monitor_id: string | null; monitor_name: string | null; scope: string; kind: string;
  file_name: string; object_key: string | null; status: string; generated_at: string | null;
  data_cutoff_at: string; size_bytes: number | null; checksum: string | null;
  downloaded_at: string | null; expires_at: string | null; error: string | null; created_at: string;
};

const TASKON_API = "https://api.taskon.xyz";
const DEFAULT_MONITORS = [
  { url: "https://taskon.xyz/quest/811680672", goal: 5000 },
  { url: "https://taskon.xyz/quest/897986561", goal: 10000 },
];

const fallbackCampaigns: Record<string, Dict> = {
  "811680672": {
    id: 811680672, name: "Social Boost: Follow X to unlock rewards- Faroo", community_name: "TaskOn Club",
    start_time: 1784018285000, end_time: 1784818800000, campaign_status: "OnGoing",
    eligs: [],
    tasks: [
      { id: 606166, template_id: "FollowTwitter", platform: "Twitter", is_optional: false, params: JSON.stringify({ project_name: "Bitflux", user_to_follow: "BitfluxCard", user_to_follow_id: "2059538650891956224" }) },
      { id: 605950, template_id: "FollowTwitter", platform: "Twitter", is_optional: false, params: JSON.stringify({ project_name: "Faroo", user_to_follow: "Farooxyz", user_to_follow_id: "1993575387985854466" }) },
      { id: 605951, template_id: "RetweetTwitter", platform: "Twitter", is_optional: false, params: JSON.stringify({ tweet_id: "2074414715728765269", retweet_of: "Farooxyz", project_name: "Faroo" }) },
      { id: 605952, template_id: "RetweetTwitter", platform: "Twitter", is_optional: false, params: JSON.stringify({ tweet_id: "2072869249933246769", retweet_of: "Farooxyz", project_name: "Faroo" }) },
    ],
  },
  "897986561": {
    id: 897986561, name: "Social Boost: Follow X to unlock rewards- BeatSwap", community_name: "TaskOn Club",
    start_time: 1783937098000, end_time: 1786354408000, campaign_status: "OnGoing",
    eligs: [{ template_id: "StrictNetNewTwitterFollow", params: JSON.stringify({ twitter_user_ids: ["1897190137806905350"] }) }],
    tasks: [
      { id: 606065, template_id: "FollowTwitter", platform: "Twitter", is_optional: false, params: JSON.stringify({ project_name: "BeatSwap", user_to_follow: "BeatXswap", user_to_follow_id: "1897190137806905350" }) },
    ],
  },
};

function json(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

class ApiError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function safeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "#";
  } catch {
    return "#";
  }
}

function shanghaiTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).format(date);
}

function evidencePage(row: EvidenceDetailRow) {
  const platform = ({ x: "X", telegram: "Telegram", discord: "Discord", taskon: "Taskon" } as Record<string, string>)[row.platform] ?? row.platform;
  const kind = ({
    baseline: "基线", daily: "每日", risk: "风险", anomaly: "异常",
    final: "结束", parse_failure: "解析失败", manual: "手动",
  } as Record<string, string>)[row.kind] ?? row.kind;
  const status = ({
    captured: "已留证", manual_upload: "人工证据", pending: "等待处理",
    processing: "截图中", retry_wait: "等待重试", quota_wait: "额度等待",
    paused: "已暂停", failed: "截图失败", blocked: "需处理",
  } as Record<string, string>)[row.status] ?? row.status;
  const evidenceId = encodeURIComponent(row.id);
  const sourceUrl = safeHttpUrl(row.source_url);
  const checksum = row.checksum || "—";
  const browserSeconds = row.browser_ms == null ? "—" : `${Math.round(row.browser_ms / 100) / 10} 秒`;
  const title = row.task_label || `${platform} 证据`;
  const completedAt = row.completed_at || row.captured_at;
  const queuedAt = row.queued_at || row.captured_at;
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)} · Taskon Pulse</title>
  <style>
    :root{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;color:#171d2d;background:#f4f6f9}
    *{box-sizing:border-box}body{margin:0}.top{height:64px;padding:0 32px;display:flex;align-items:center;justify-content:space-between;background:#fff;border-bottom:1px solid #dfe3eb}.brand{font-weight:800}.brand i{display:inline-grid;place-items:center;width:34px;height:34px;margin-right:10px;border-radius:10px;background:#5a4ee5;color:#fff;font-style:normal}.top span{font-size:13px;color:#667085}
    main{width:min(1180px,calc(100% - 32px));margin:28px auto 48px}.head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:20px}.eyebrow{display:block;margin-bottom:8px;color:#667085;font-size:13px}.head h1{margin:0;font-size:28px;line-height:1.3}.status{padding:8px 12px;border-radius:999px;background:#eaf8ef;color:#187843;font-size:13px;font-weight:750}
    .meta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:20px;background:#fff;border:1px solid #dfe3eb;border-radius:16px;overflow:hidden}.meta div{min-width:0;padding:17px 20px;border-right:1px solid #e8ebf1}.meta div:last-child{border:0}.meta span{display:block;margin-bottom:7px;color:#667085;font-size:12px}.meta strong,.meta code{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}.meta code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
    .actions{display:flex;gap:10px;margin-bottom:16px}.actions a{padding:9px 13px;border:1px solid #cfd5e1;border-radius:9px;background:#fff;color:#38405a;text-decoration:none;font-size:13px;font-weight:700}.actions a.primary{border-color:#5a4ee5;background:#5a4ee5;color:#fff}.shot{padding:14px;background:#fff;border:1px solid #dfe3eb;border-radius:18px}.shot img{display:block;width:100%;height:auto;border-radius:10px;background:#eef1f6}
    .source{margin-top:16px;padding:16px 18px;background:#fff;border:1px solid #dfe3eb;border-radius:14px}.source span{display:block;margin-bottom:7px;color:#667085;font-size:12px}.source a{display:block;overflow-wrap:anywhere;color:#4f46d8;text-decoration:none;font-size:13px}
    @media(max-width:760px){.top{padding:0 16px}.top span{display:none}main{margin-top:20px}.head{align-items:center}.head h1{font-size:22px}.meta{grid-template-columns:1fr 1fr}.meta div:nth-child(2){border-right:0}.meta div:nth-child(-n+2){border-bottom:1px solid #e8ebf1}.actions{flex-wrap:wrap}}
  </style>
</head>
<body>
  <header class="top"><div class="brand"><i>TP</i>Taskon Pulse</div><span>社媒证据</span></header>
  <main>
    <section class="head"><div><span class="eyebrow">${escapeHtml(row.monitor_name || "活动")} · ${escapeHtml(platform)}</span><h1>${escapeHtml(title)}</h1></div><b class="status">${escapeHtml(status)}</b></section>
    <section class="meta">
      <div><span>截图时间（上海）</span><strong>${escapeHtml(shanghaiTime(completedAt))}</strong></div>
      <div><span>证据类型</span><strong>${escapeHtml(kind)}</strong></div>
      <div><span>截图耗时</span><strong>${escapeHtml(browserSeconds)}</strong></div>
      <div><span>图片校验值</span><code title="${escapeHtml(checksum)}">${escapeHtml(checksum)}</code></div>
    </section>
    <nav class="actions"><a class="primary" href="/api/evidence/${evidenceId}?raw=1" target="_blank" rel="noreferrer">打开原图</a><a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer">打开来源 ↗</a></nav>
    <section class="shot"><img src="/api/evidence/${evidenceId}?raw=1" alt="${escapeHtml(title)}截图"></section>
    <section class="source"><span>来源 · 请求时间 ${escapeHtml(shanghaiTime(queuedAt))}</span><a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(row.source_url)}</a></section>
  </main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function taskonIdFromUrl(value: string) {
  const match = String(value).match(/(?:quest|campaign\/detail)\/(\d+)/);
  if (!match) throw new Error("无法从链接识别 Taskon 活动 ID");
  return match[1];
}

function nowIso() { return new Date().toISOString(); }
function hourSlot(date = new Date()) { return `${date.toISOString().slice(0, 13)}:00:00.000Z`; }
function nextHourAt(date = new Date()) {
  return nextScheduledMinute(date.getTime(), 5);
}

async function all<T>(statement: D1PreparedStatement) {
  const result = await statement.all<T>();
  return result.results ?? [];
}

async function one<T>(statement: D1PreparedStatement) {
  return (await all<T>(statement))[0] ?? null;
}

async function taskonPost(path: string, body: Dict) {
  const response = await fetch(`${TASKON_API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Taskon 返回 ${response.status}`);
  const payload = await response.json() as { result?: Dict; error?: unknown };
  if (!payload.result) throw new Error(`Taskon 数据为空${payload.error ? `：${String(payload.error)}` : ""}`);
  return payload.result;
}

async function fetchCampaignInfo(taskonId: string) {
  try { return await taskonPost("/v1/getCampaignInfo", { campaign_id: Number(taskonId) }); }
  catch (error) {
    if (fallbackCampaigns[taskonId]) return fallbackCampaigns[taskonId];
    throw error;
  }
}

async function fetchCampaignStatus(taskonId: string) {
  return taskonPost("/v1/getCampaignStatusInfo", { id: Number(taskonId) });
}

function safeParams(value: unknown) {
  if (typeof value !== "string") return {} as Dict;
  return parseJson<Dict>(value, {});
}

function platformForTask(task: Dict) {
  const raw = String(task.platform ?? "").toLowerCase();
  const template = String(task.template_id ?? "").toLowerCase();
  if (raw.includes("twitter") || template.includes("twitter")) return "x";
  if (raw.includes("telegram") || template.includes("telegram")) return "telegram";
  if (raw.includes("discord") || template.includes("discord")) return "discord";
  return raw || "other";
}

function normalizeTask(task: Dict, strictIds: Set<string>) {
  const platform = platformForTask(task);
  const params = safeParams(task.params);
  const template = String(task.template_id ?? "Task");
  let metricType = template.toLowerCase();
  let label = String(task.custom_name ?? template);
  let sourceUrl = "https://taskon.xyz";
  let strictNew = false;
  if (platform === "x") {
    if (template.toLowerCase().includes("follow")) {
      const handle = String(params.user_to_follow ?? "");
      metricType = "followers";
      label = `关注 · @${handle || "未知账号"}`;
      sourceUrl = handle ? `https://x.com/${handle}` : sourceUrl;
      strictNew = strictIds.has(String(params.user_to_follow_id ?? ""));
    } else if (template.toLowerCase().includes("retweet")) {
      const author = String(params.retweet_of ?? "i");
      const tweetId = String(params.tweet_id ?? "");
      metricType = "retweets";
      label = `转推 · ${String(params.project_name ?? author)}`;
      sourceUrl = tweetId ? `https://x.com/${author}/status/${tweetId}` : sourceUrl;
    } else if (template.toLowerCase().includes("like")) {
      metricType = "likes";
      label = `点赞 · ${String(params.project_name ?? "帖子")}`;
    }
  } else if (platform === "telegram") {
    metricType = "members";
    label = String(params.channel_name ?? params.group_name ?? "成员");
    sourceUrl = String(params.url ?? params.telegram_url ?? sourceUrl);
  } else if (platform === "discord") {
    metricType = "members_approx";
    label = String(params.server_name ?? "成员");
    sourceUrl = String(params.url ?? params.invite_url ?? sourceUrl);
  }
  return {
    externalId: String(task.id ?? crypto.randomUUID()), platform, metricType, label, sourceUrl,
    required: task.is_optional !== true, strictNew, raw: { task, params },
  };
}

async function getGlobalPolicy(env: Env) {
  const row = await one<{ value_json: string }>(env.DB.prepare("SELECT value_json FROM settings WHERE key = ?").bind("target_policy"));
  return normalizePolicy(parseJson(row?.value_json, DEFAULT_TARGET_POLICY));
}

type ScreenshotQueueSettings = { paused: boolean; revision: number; updatedAt: string };

async function getScreenshotQueueSettings(env: Env): Promise<ScreenshotQueueSettings> {
  const row = await one<{ value_json: string }>(env.DB.prepare("SELECT value_json FROM settings WHERE key = 'screenshot_queue'"));
  return parseJson<ScreenshotQueueSettings>(row?.value_json, { paused: false, revision: 1, updatedAt: nowIso() });
}

async function saveScreenshotQueueSettings(env: Env, settings: ScreenshotQueueSettings) {
  await env.DB.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('screenshot_queue', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at")
    .bind(JSON.stringify(settings), settings.updatedAt).run();
}

async function bumpScreenshotQueueRevision(env: Env) {
  const current = await getScreenshotQueueSettings(env);
  const next = { ...current, revision: current.revision + 1, updatedAt: nowIso() };
  await saveScreenshotQueueSettings(env, next);
  return next;
}

function nextUtcQuotaReset(value = Date.now()) {
  const reset = new Date(value);
  reset.setUTCHours(24, 5, 0, 0);
  return reset.toISOString();
}

async function bootstrap(env: Env) {
  const now = nowIso();
  const bootstrapKey = "runtime_bootstrap_v4";
  const completed = await one<{ value_json: string }>(env.DB.prepare("SELECT value_json FROM settings WHERE key = ?").bind(bootstrapKey));
  if (completed) {
    await env.DB.prepare("UPDATE evidence SET status = 'pending', started_at = NULL, lease_until = NULL WHERE kind = 'baseline' AND object_key IS NULL AND status = 'processing' AND lease_until < ?")
      .bind(now).run();
    return;
  }
  const captureReady = captureConfigured(env) ? 1 : 0;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)")
      .bind("target_policy", JSON.stringify(DEFAULT_TARGET_POLICY), now),
    env.DB.prepare("INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES ('screenshot_queue', ?, ?)")
      .bind(JSON.stringify({ paused: false, revision: 1, updatedAt: now }), now),
    env.DB.prepare("INSERT OR IGNORE INTO model_versions (id, version, status, trained_samples, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind("robust-decay-v1", "robust-decay-v1", "active", 0, JSON.stringify({ reason: "少于 20 条完整小时曲线，使用实时速度、相似活动中位数与保守衰减" }), now),
    env.DB.prepare("UPDATE monitor_tasks SET label = '合格人数' WHERE platform = 'taskon' AND label != '合格人数'"),
    env.DB.prepare("UPDATE monitor_tasks SET tracking_start_at = COALESCE(tracking_start_at, (SELECT start_at FROM monitors WHERE monitors.id = monitor_tasks.monitor_id)), last_synced_at = COALESCE(last_synced_at, (SELECT registered_at FROM monitors WHERE monitors.id = monitor_tasks.monitor_id))"),
    env.DB.prepare("UPDATE monitor_tasks SET goal_configured_at = COALESCE(last_synced_at, tracking_start_at, (SELECT registered_at FROM monitors WHERE monitors.id = monitor_tasks.monitor_id)) WHERE platform IN ('x','telegram','discord') AND hard_goal > 0 AND goal_configured_at IS NULL"),
    env.DB.prepare("UPDATE monitors SET archived_at = COALESCE(updated_at, end_at), archived_reason = 'ended', next_run_at = NULL WHERE status = 'completed' AND archived_at IS NULL"),
    env.DB.prepare("UPDATE evidence SET queued_at = COALESCE(queued_at, captured_at)"),
    env.DB.prepare("UPDATE evidence SET completed_at = COALESCE(completed_at, captured_at) WHERE object_key IS NOT NULL"),
    env.DB.prepare("UPDATE evidence SET queue_position = (SELECT COUNT(*) FROM evidence older WHERE older.kind = 'baseline' AND (older.queued_at < evidence.queued_at OR (older.queued_at = evidence.queued_at AND older.id <= evidence.id))) WHERE kind = 'baseline' AND queue_position IS NULL"),
    env.DB.prepare("UPDATE evidence SET status = 'pending', error_code = NULL WHERE kind = 'baseline' AND object_key IS NULL AND status = 'capture_service_required' AND ? = 1").bind(captureReady),
    env.DB.prepare("UPDATE evidence SET status = 'blocked', error_code = 'capture_service_required' WHERE kind = 'baseline' AND object_key IS NULL AND status = 'capture_service_required' AND ? = 0").bind(captureReady),
    env.DB.prepare("UPDATE evidence SET status = 'retry_wait', next_attempt_at = COALESCE(next_attempt_at, ?) WHERE kind = 'baseline' AND object_key IS NULL AND status IN ('capture_failed','rate_limited')").bind(now),
    env.DB.prepare("UPDATE evidence SET status = 'quota_wait', next_attempt_at = COALESCE(next_attempt_at, ?) WHERE kind = 'baseline' AND object_key IS NULL AND status = 'quota_exceeded'").bind(nextUtcQuotaReset()),
    env.DB.prepare("UPDATE evidence SET status = 'blocked' WHERE kind = 'baseline' AND object_key IS NULL AND status IN ('auth_required','storage_unavailable')"),
    env.DB.prepare("UPDATE evidence SET status = 'pending', started_at = NULL, lease_until = NULL WHERE kind = 'baseline' AND object_key IS NULL AND status = 'processing' AND lease_until < ?").bind(now),
    env.DB.prepare("UPDATE evidence SET status = 'not_required', error_code = 'social_only' WHERE platform = 'taskon' AND kind != 'manual' AND object_key IS NULL AND status != 'not_required'"),
    env.DB.prepare("UPDATE evidence SET status = 'not_required', error_code = 'baseline_and_final_only' WHERE kind NOT IN ('baseline','final','manual') AND object_key IS NULL AND status != 'not_required'"),
  ]);
  const historyCount = await one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM historical_campaigns"));
  if (!historyCount?.count) {
    const statements = HISTORICAL_CAMPAIGNS.map((row) => env.DB.prepare(
      "INSERT OR IGNORE INTO historical_campaigns (source_url, x_follows, retweets, telegram_tasks, discord_tasks, min_followers, x_age_months, duration_weeks, budget_usd, participants, tag, curve_coverage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
    ).bind(row.taskonUrl, row.xFollows, row.retweets, row.telegramTasks, row.discordTasks, row.minFollowers, row.xAgeMonths, row.durationWeeks, row.budgetUsd, row.participants, row.tag));
    if (statements.length) await env.DB.batch(statements);
  }
  const monitorCount = await one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM monitors"));
  if (!monitorCount?.count) {
    for (const item of DEFAULT_MONITORS) await createMonitor(env, item.url, item.goal, true);
  }
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)")
    .bind(bootstrapKey, JSON.stringify({ completedAt: now }), now).run();
}

async function previewMonitor(url: string) {
  const taskonId = taskonIdFromUrl(url);
  const info = await fetchCampaignInfo(taskonId);
  const strictIds = new Set<string>();
  for (const elig of (info.eligs as Dict[] ?? [])) {
    if (String(elig.template_id).includes("StrictNetNewTwitterFollow")) {
      const params = safeParams(elig.params);
      for (const id of (params.twitter_user_ids as string[] ?? [])) strictIds.add(String(id));
    }
  }
  const tasks = (info.tasks as Dict[] ?? []).map((task) => normalizeTask(task, strictIds));
  let status: Dict | null = null;
  try { status = await fetchCampaignStatus(taskonId); } catch { /* keep preview usable */ }
  return {
    taskonId,
    taskonUrl: `https://taskon.xyz/quest/${taskonId}`,
    name: String(info.name ?? `Taskon ${taskonId}`),
    community: String(info.community_name ?? ""),
    startAt: new Date(Number(info.start_time) || Date.now()).toISOString(),
    endAt: new Date(Number(info.end_time) || Date.now() + 30 * 86_400_000).toISOString(),
    campaignStatus: String(info.campaign_status ?? "Unknown"),
    tasks,
    statistics: status?.statistics ?? null,
    raw: info,
  };
}

async function createMonitor(env: Env, url: string, baseGoal: number, refresh = true, requestedTaskGoals: Dict | null = null) {
  const preview = await previewMonitor(url);
  const existing = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE taskon_id = ?").bind(preview.taskonId));
  if (existing) return existing;
  const normalizedBaseGoal = Math.round(Number(baseGoal));
  if (!Number.isInteger(normalizedBaseGoal) || normalizedBaseGoal <= 0) throw new ApiError("请输入有效的默认目标");
  const normalizedTasks = preview.tasks as Array<ReturnType<typeof normalizeTask>>;
  const configuredGoals = new Map<string, number>();
  for (const task of normalizedTasks) {
    if (!isSocialPlatform(task.platform)) continue;
    const requestedGoal = requestedTaskGoals ? Number(requestedTaskGoals[task.externalId]) : normalizedBaseGoal;
    if (!Number.isInteger(requestedGoal) || requestedGoal <= 0) {
      throw new ApiError("Taskon 任务已变化，请重新解析并设置所有社媒目标", 409);
    }
    configuredGoals.set(task.externalId, requestedGoal);
  }
  const id = crypto.randomUUID();
  const now = nowIso();
  const policy = await getGlobalPolicy(env);
  await env.DB.prepare(
    "INSERT INTO monitors (id, taskon_id, taskon_url, name, community, base_goal, start_at, end_at, registered_at, status, source_json, next_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, preview.taskonId, preview.taskonUrl, preview.name, preview.community, normalizedBaseGoal, preview.startAt, preview.endAt, now, "active", JSON.stringify(preview.raw), nextHourAt(), now, now).run();
  const qualifier = Number((preview.statistics as Dict | null)?.qualifier_number ?? 0);
  const taskStatements = [env.DB.prepare(
    "INSERT INTO monitor_tasks (id, monitor_id, external_id, platform, metric_type, label, source_url, required, strict_new, hard_goal, operational_goal, goal_configured_at, baseline_value, baseline_at, current_value, current_at, precision, raw_json, tracking_start_at, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(`${id}:taskon`, id, `taskon:${preview.taskonId}`, "taskon", "qualifiers", "合格人数", preview.taskonUrl, 1, 0, 0, 0, null, qualifier, now, qualifier, now, "exact", JSON.stringify({ statistics: preview.statistics }), preview.startAt, now)];
  for (const task of normalizedTasks) {
    const social = isSocialPlatform(task.platform);
    const requestedGoal = configuredGoals.get(task.externalId) ?? normalizedBaseGoal;
    const goals = goalsForTask(social ? requestedGoal : normalizedBaseGoal, task.platform, policy);
    taskStatements.push(env.DB.prepare(
      "INSERT INTO monitor_tasks (id, monitor_id, external_id, platform, metric_type, label, source_url, required, strict_new, hard_goal, operational_goal, goal_configured_at, precision, raw_json, tracking_start_at, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(`${id}:${task.externalId}`, id, task.externalId, task.platform, task.metricType, task.label, task.sourceUrl, task.required ? 1 : 0, task.strictNew ? 1 : 0, goals.hardGoal, goals.operationalGoal, social ? now : null, task.platform === "discord" ? "approximate" : "exact", JSON.stringify(task.raw), preview.startAt, now));
  }
  await env.DB.batch(taskStatements);
  await recordSnapshot(env, id, `${id}:taskon`, "qualifiers", qualifier, "taskon_status", "exact", JSON.stringify(preview.statistics), now);
  await createEvidenceRows(env, id, "baseline", true);
  if (refresh) await refreshMonitor(env, id, "registration");
  return (await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(id)))!;
}

type NormalizedMonitorTask = ReturnType<typeof normalizeTask>;

function taskSyncView(task: TaskRow | NormalizedMonitorTask) {
  const row = task as TaskRow;
  const normalized = task as NormalizedMonitorTask;
  return {
    externalId: row.external_id ?? normalized.externalId,
    platform: row.platform ?? normalized.platform,
    metricType: row.metric_type ?? normalized.metricType,
    label: row.label ?? normalized.label,
    sourceUrl: row.source_url ?? normalized.sourceUrl,
    required: Boolean(row.required ?? normalized.required),
    strictNew: Boolean(row.strict_new ?? normalized.strictNew),
  };
}

async function recordTaskChange(
  env: Env,
  monitorId: string,
  taskId: string | null,
  externalId: string | null,
  changeType: "added" | "updated" | "removed" | "replaced" | "target_updated",
  changedAt: string,
  before: unknown,
  after: unknown,
) {
  await env.DB.prepare(
    "INSERT INTO task_changes (id, monitor_id, task_id, external_id, change_type, changed_at, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), monitorId, taskId, externalId, changeType, changedAt, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after)).run();
}

async function retireTask(env: Env, task: TaskRow, changedAt: string, reason: string, replacement: NormalizedMonitorTask | null = null) {
  const originalExternalId = task.external_id;
  const retiredExternalId = originalExternalId ? `${originalExternalId}#removed:${crypto.randomUUID()}` : null;
  await env.DB.prepare(
    "UPDATE monitor_tasks SET external_id = ?, required = 0, removed_at = ?, removed_reason = ?, last_synced_at = ? WHERE id = ?"
  ).bind(retiredExternalId, changedAt, reason, changedAt, task.id).run();
  await env.DB.prepare(
    "UPDATE evidence SET status = 'not_required', error_code = 'task_removed', started_at = NULL, lease_until = NULL WHERE task_id = ? AND object_key IS NULL AND status IN ('pending','processing','retry_wait','quota_wait','blocked','failed')"
  ).bind(task.id).run();
  await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE task_id = ? AND resolved_at IS NULL").bind(changedAt, task.id).run();
  await recordTaskChange(env, task.monitor_id, task.id, originalExternalId, replacement ? "replaced" : "removed", changedAt, taskSyncView(task), replacement ? taskSyncView(replacement) : null);
}

async function insertSyncedTask(env: Env, monitor: MonitorRow, task: NormalizedMonitorTask, policy: ReturnType<typeof normalizePolicy>, changedAt: string) {
  const id = `${monitor.id}:${task.externalId}:${crypto.randomUUID()}`;
  const goals = isSocialPlatform(task.platform) ? { hardGoal: 0, operationalGoal: 0 } : goalsForTask(monitor.base_goal, task.platform, policy);
  await env.DB.prepare(
    "INSERT INTO monitor_tasks (id, monitor_id, external_id, platform, metric_type, label, source_url, required, strict_new, hard_goal, operational_goal, goal_configured_at, precision, raw_json, tracking_start_at, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, monitor.id, task.externalId, task.platform, task.metricType, task.label, task.sourceUrl, task.required ? 1 : 0, task.strictNew ? 1 : 0, goals.hardGoal, goals.operationalGoal, null, task.platform === "discord" ? "approximate" : "exact", JSON.stringify(task.raw), changedAt, changedAt).run();
  await recordTaskChange(env, monitor.id, id, task.externalId, "added", changedAt, null, taskSyncView(task));
  return id;
}

async function syncMonitorStructure(env: Env, monitor: MonitorRow) {
  const info = await fetchCampaignInfo(monitor.taskon_id);
  const strictIds = new Set<string>();
  for (const eligibility of (info.eligs as Dict[] ?? [])) {
    if (!String(eligibility.template_id).includes("StrictNetNewTwitterFollow")) continue;
    const params = safeParams(eligibility.params);
    for (const id of (params.twitter_user_ids as string[] ?? [])) strictIds.add(String(id));
  }
  const incoming = (info.tasks as Dict[] ?? []).map((task) => normalizeTask(task, strictIds));
  const existing = await all<TaskRow>(env.DB.prepare(
    "SELECT * FROM monitor_tasks WHERE monitor_id = ? AND platform != 'taskon' AND removed_at IS NULL"
  ).bind(monitor.id));
  const activeByExternalId = new Map(existing.filter((task) => task.external_id).map((task) => [String(task.external_id), task]));
  const incomingIds = new Set(incoming.map((task) => task.externalId));
  const policy = normalizePolicy(parseJson(monitor.policy_json, await getGlobalPolicy(env)));
  const changedAt = nowIso();
  let addedCount = 0;
  let updatedCount = 0;
  let removedCount = 0;
  let replacedCount = 0;

  for (const task of incoming) {
    const current = activeByExternalId.get(task.externalId);
    if (!current) {
      await insertSyncedTask(env, monitor, task, policy, changedAt);
      addedCount += 1;
      continue;
    }
    const identityChanged = current.platform !== task.platform || current.metric_type !== task.metricType || current.source_url !== task.sourceUrl;
    if (identityChanged) {
      await retireTask(env, current, changedAt, "task_identity_changed", task);
      await insertSyncedTask(env, monitor, task, policy, changedAt);
      replacedCount += 1;
      continue;
    }
    const before = taskSyncView(current);
    const after = taskSyncView(task);
    const changed = current.label !== task.label || Boolean(current.required) !== task.required || Boolean(current.strict_new) !== task.strictNew;
    const operationalGoal = current.goal_configured_at
      ? Math.round(current.hard_goal * targetRateForPlatform(task.platform, policy))
      : 0;
    await env.DB.prepare(
      "UPDATE monitor_tasks SET label = ?, required = ?, strict_new = ?, operational_goal = ?, raw_json = ?, last_synced_at = ?, removed_at = NULL, removed_reason = NULL WHERE id = ?"
    ).bind(task.label, task.required ? 1 : 0, task.strictNew ? 1 : 0, operationalGoal, JSON.stringify(task.raw), changedAt, current.id).run();
    if (changed) {
      await recordTaskChange(env, monitor.id, current.id, task.externalId, "updated", changedAt, before, after);
      updatedCount += 1;
    }
  }

  for (const task of existing) {
    if (task.external_id && incomingIds.has(task.external_id)) continue;
    await retireTask(env, task, changedAt, "removed_from_taskon");
    removedCount += 1;
  }

  await env.DB.prepare(
    "UPDATE monitor_tasks SET tracking_start_at = COALESCE(tracking_start_at, ?), last_synced_at = COALESCE(last_synced_at, ?) WHERE monitor_id = ?"
  ).bind(monitor.start_at, changedAt, monitor.id).run();
  const updatedStartAt = new Date(Number(info.start_time) || Date.parse(monitor.start_at)).toISOString();
  const updatedEndAt = new Date(Number(info.end_time) || Date.parse(monitor.end_at)).toISOString();
  await env.DB.prepare(
    "UPDATE monitors SET name = ?, community = ?, start_at = ?, end_at = ?, source_json = ?, updated_at = ? WHERE id = ?"
  ).bind(String(info.name ?? monitor.name), String(info.community_name ?? monitor.community), updatedStartAt, updatedEndAt, JSON.stringify(info), changedAt, monitor.id).run();
  if (addedCount || updatedCount || removedCount || replacedCount) {
    await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE monitor_id = ? AND code = 'task_structure_changed' AND resolved_at IS NULL").bind(changedAt, monitor.id).run();
    const changes = [
      addedCount ? `新增 ${addedCount}` : "",
      updatedCount ? `更新 ${updatedCount}` : "",
      removedCount ? `移除 ${removedCount}` : "",
      replacedCount ? `更换 ${replacedCount}` : "",
    ].filter(Boolean).join(" · ");
    await env.DB.prepare("INSERT INTO alerts (id, monitor_id, code, severity, message, created_at) VALUES (?, ?, 'task_structure_changed', 'data', ?, ?)")
      .bind(crypto.randomUUID(), monitor.id, `Taskon 任务已同步：${changes}`, changedAt).run();
  }
  await createEvidenceRows(env, monitor.id, "baseline", true);
  return (await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitor.id))) ?? monitor;
}

async function recordSnapshot(env: Env, monitorId: string, taskId: string, metricType: string, value: number, source: string, precision: string, rawText: string, capturedAt = nowIso(), isEstimated = false) {
  await env.DB.prepare("INSERT OR IGNORE INTO snapshots (id, monitor_id, task_id, captured_at, metric_type, value, source, precision, raw_text, is_estimated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), monitorId, taskId, capturedAt, metricType, Math.round(value), source, precision, rawText.slice(0, 4000), isEstimated ? 1 : 0).run();
}

function normalizeDisplayedMetric(value: unknown, displayedText: unknown, fallbackPrecision: string) {
  const raw = String(displayedText ?? value ?? "").trim();
  const abbreviated = raw.match(/(-?\d[\d,.]*)\s*([KMB])\b/i);
  if (abbreviated) {
    const base = Number(abbreviated[1].replace(/,/g, ""));
    const multiplier = ({ K: 1_000, M: 1_000_000, B: 1_000_000_000 } as Record<string, number>)[abbreviated[2].toUpperCase()];
    if (Number.isFinite(base)) return { value: Math.round(base * multiplier), precision: "public_display", raw };
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? { value: Math.round(numeric), precision: fallbackPrecision, raw } : null;
}

async function directPublicMetric(task: TaskRow): Promise<{ value: number; precision: string; raw: string } | null> {
  try {
    if (task.platform === "discord") {
      const code = task.source_url.split("/").filter(Boolean).at(-1);
      if (!code) return null;
      const response = await fetch(`https://discord.com/api/v10/invites/${code}?with_counts=true`);
      if (!response.ok) return null;
      const data = await response.json() as Dict;
      const value = Number(data.approximate_member_count);
      return Number.isFinite(value) ? { value, precision: "approximate", raw: JSON.stringify(data) } : null;
    }
    const response = await fetch(task.source_url, { headers: { "user-agent": "Mozilla/5.0 TaskonPulse/1.0" } });
    if (!response.ok) return null;
    const raw = await response.text();
    const patterns = task.platform === "telegram"
      ? [/(\d[\d,.\s]*\s*[KMB]?)(?:\s+)(?:members|subscribers)/i, /tgme_page_extra[^>]*>\s*([\d,.\s]+\s*[KMB]?)\s+(?:members|subscribers)/i]
      : task.metric_type === "followers"
        ? [/"followers_count"\s*:\s*(\d+)/i, /([\d,.]+\s*[KMB]?)\s+Followers/i]
        : [/"retweet_count"\s*:\s*(\d+)/i, /([\d,.]+\s*[KMB]?)\s+(?:Reposts|Retweets)/i];
    for (const pattern of patterns) {
      const match = raw.match(pattern);
      if (match) {
        const normalized = normalizeDisplayedMetric(match[1], match[0], task.platform === "x" ? "public_display" : "exact");
        if (normalized) return normalized;
      }
    }
  } catch { /* public pages can rate limit or change markup */ }
  return null;
}

function browserJsonEndpoint(env: Env) {
  if (env.BROWSER_RUN_JSON_ENDPOINT) return env.BROWSER_RUN_JSON_ENDPOINT;
  if (!env.CLOUDFLARE_ACCOUNT_ID) return null;
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/browser-rendering/json`;
}

function extractionSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      value: { type: ["integer", "null"] },
      displayedText: { type: ["string", "null"] },
      capturedAt: { type: ["string", "null"] },
      confidence: { type: "number", minimum: 0, maximum: 1 },
    },
    required: ["value", "displayedText", "capturedAt", "confidence"],
  };
}

function parseStructuredPayload(payload: unknown): Dict | null {
  if (payload && typeof payload === "object") {
    const dict = payload as Dict;
    if (dict.value != null || dict.confidence != null) return dict;
    if (dict.result && typeof dict.result === "object") return dict.result as Dict;
    if (typeof dict.result === "string") return parseJson<Dict>(dict.result, null as unknown as Dict);
  }
  if (typeof payload === "string") return parseJson<Dict>(payload, null as unknown as Dict);
  return null;
}

async function browserRenderedMetric(env: Env, task: TaskRow) {
  const endpoint = browserJsonEndpoint(env);
  if (!endpoint || !env.BROWSER_RUN_TOKEN) return null;
  const startOfUtcDay = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
  const usage = await one<{ total: number }>(env.DB.prepare(
    "SELECT (SELECT COALESCE(SUM(browser_ms), 0) FROM screenshot_attempts WHERE finished_at >= ?) + (SELECT COALESCE(SUM(browser_ms), 0) FROM extraction_audits WHERE provider = 'cloudflare_json' AND created_at >= ?) AS total"
  ).bind(startOfUtcDay, startOfUtcDay));
  if ((usage?.total ?? 0) >= 590_000) return null;
  const startedAt = nowIso();
  let browserMs = 0;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${env.BROWSER_RUN_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({
        url: task.source_url,
        prompt: `提取这个公开社媒页面中与任务相关的当前数值。平台=${task.platform}，指标=${task.metric_type}，任务=${task.label}。不要把日期、浏览量或账号ID当成结果。`,
        response_format: { type: "json_schema", json_schema: { name: "social_metric", strict: true, schema: extractionSchema() } },
      }),
    });
    browserMs = Math.max(0, Number(response.headers.get("x-browser-ms-used")) || 0);
    const rawText = await response.text();
    const payload = parseJson<unknown>(rawText, rawText);
    const parsed = response.ok ? parseStructuredPayload(payload) : null;
    const normalized = normalizeDisplayedMetric(parsed?.value, parsed?.displayedText, "rendered_exact");
    const value = Number(normalized?.value);
    const confidence = Math.max(0, Math.min(1, Number(parsed?.confidence) || 0));
    const status = Number.isFinite(value) && confidence >= 0.9 ? "accepted" : confidence >= 0.7 ? "review" : "failed";
    await env.DB.prepare("INSERT INTO extraction_audits (id, monitor_id, task_id, provider, model, status, confidence, extracted_value, extracted_at, browser_ms, payload_json, raw_json, created_at) VALUES (?, ?, ?, 'cloudflare_json', 'browser-rendering-json', ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), task.monitor_id, task.id, status, confidence, Number.isFinite(value) ? Math.round(value) : null, parsed?.capturedAt ?? startedAt, browserMs, JSON.stringify({ sourceUrl: task.source_url, metricType: task.metric_type }), rawText.slice(0, 20_000), nowIso()).run();
    if (status !== "accepted") return null;
    return normalized;
  } catch (error) {
    await env.DB.prepare("INSERT INTO extraction_audits (id, monitor_id, task_id, provider, model, status, confidence, browser_ms, payload_json, raw_json, created_at) VALUES (?, ?, ?, 'cloudflare_json', 'browser-rendering-json', 'failed', 0, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), task.monitor_id, task.id, browserMs, JSON.stringify({ sourceUrl: task.source_url, metricType: task.metric_type }), error instanceof Error ? error.message : String(error), nowIso()).run();
    return null;
  }
}

async function publicMetric(env: Env, task: TaskRow): Promise<{ value: number; precision: string; raw: string } | null> {
  return await directPublicMetric(task) ?? await browserRenderedMetric(env, task);
}

function browserRunEndpoint(env: Env) {
  if (env.BROWSER_RUN_ENDPOINT) return env.BROWSER_RUN_ENDPOINT;
  if (!env.CLOUDFLARE_ACCOUNT_ID) return null;
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/browser-rendering/screenshot`;
}

function captureConfigured(env: Env) {
  return Boolean(browserRunEndpoint(env) && env.BROWSER_RUN_TOKEN && env.EVIDENCE);
}

async function checksumFor(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

type CaptureResult = {
  status: string;
  objectKey?: string;
  checksum?: string;
  browserMs?: number;
  errorCode?: string;
  message?: string;
  bytes?: ArrayBuffer;
  contentType?: string;
};

async function captureScreenshot(env: Env, sourceUrl: string, objectKey: string): Promise<CaptureResult> {
  const endpoint = browserRunEndpoint(env);
  if (!env.EVIDENCE) return { status: "storage_unavailable", errorCode: "storage_unavailable", message: "证据存储未配置" };
  if (!endpoint || !env.BROWSER_RUN_TOKEN) return { status: "capture_service_required", errorCode: "capture_service_required", message: "截图服务待配置" };
  const startOfUtcDay = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
  const usage = await one<{ total: number }>(env.DB.prepare("SELECT COALESCE(SUM(browser_ms), 0) AS total FROM screenshot_attempts WHERE finished_at >= ?").bind(startOfUtcDay));
  if ((usage?.total ?? 0) >= 590_000) return { status: "quota_exceeded", errorCode: "daily_guard", message: "今日截图额度不足" };
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${env.BROWSER_RUN_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({
        url: sourceUrl,
        screenshotOptions: { fullPage: true },
        viewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
        gotoOptions: { waitUntil: "networkidle0", timeout: 45_000 },
        userAgent: "Mozilla/5.0 (compatible; TaskonPulse/1.0; +https://taskon.xyz)",
      }),
    });
    const browserMs = Math.max(0, Number(response.headers.get("x-browser-ms-used")) || 0);
    if (!response.ok) {
      const message = (await response.text()).slice(0, 500);
      if (response.status === 401 || response.status === 403) return { status: "auth_required", browserMs, errorCode: `http_${response.status}`, message: "截图认证失败" };
      if (response.status === 429) {
        const quota = /time limit|browser time|exceeded for today/i.test(message);
        return { status: quota ? "quota_exceeded" : "rate_limited", browserMs, errorCode: quota ? "daily_quota" : "rate_limit", message: quota ? "今日截图额度不足" : "截图请求受限" };
      }
      return { status: "capture_failed", browserMs, errorCode: `http_${response.status}`, message: "截图失败" };
    }
    const contentType = response.headers.get("content-type") ?? "image/png";
    if (!contentType.startsWith("image/")) return { status: "capture_failed", browserMs, errorCode: "invalid_content", message: "截图返回格式异常" };
    const bytes = await response.arrayBuffer();
    const checksum = await checksumFor(bytes);
    await env.EVIDENCE.put(objectKey, bytes, { httpMetadata: { contentType }, customMetadata: { sourceUrl, checksum } });
    return { status: "captured", objectKey, checksum, browserMs, bytes, contentType };
  } catch {
    return { status: "capture_failed", errorCode: "network_error", message: "截图连接失败" };
  }
}

function base64For(input: ArrayBuffer) {
  const values = new Uint8Array(input);
  let binary = "";
  for (let index = 0; index < values.length; index += 32_768) {
    binary += String.fromCharCode(...values.subarray(index, Math.min(values.length, index + 32_768)));
  }
  return btoa(binary);
}

function responseOutputText(payload: Dict) {
  if (typeof payload.output_text === "string") return payload.output_text;
  for (const output of (payload.output as Dict[] | undefined) ?? []) {
    for (const content of (output.content as Dict[] | undefined) ?? []) {
      if (content.type === "output_text" && typeof content.text === "string") return content.text;
    }
  }
  return "";
}

async function extractScreenshotMetric(env: Env, evidenceRow: ScreenshotQueueRow, imageBytes: ArrayBuffer, contentType = "image/png") {
  if (!env.OPENAI_API_KEY || !imageBytes.byteLength) return null;
  const task = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE id = ?").bind(evidenceRow.task_id));
  if (!task || !isSocialPlatform(task.platform)) return null;
  const model = env.AI_EXTRACT_MODEL || "gpt-5.6-luna";
  const auditId = crypto.randomUUID();
  const createdAt = nowIso();
  const requestPayload = {
    model,
    input: [{
      role: "user",
      content: [
        { type: "input_text", text: `读取这张社媒留底截图。平台=${task.platform}；指标=${task.metric_type}；任务=${task.label}。提取该账号或内容在截图时的指标总数，不要把日期、浏览量、账号ID或活动参与人数当成结果。` },
        { type: "input_image", image_url: `data:${contentType};base64,${base64For(imageBytes)}` },
      ],
    }],
    text: { format: { type: "json_schema", name: "social_metric_extraction", strict: true, schema: extractionSchema() } },
  };
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(requestPayload),
    });
    const rawText = await response.text();
    const payload = parseJson<Dict>(rawText, {});
    const parsed = response.ok ? parseJson<Dict>(responseOutputText(payload), {}) : {};
    const normalized = normalizeDisplayedMetric(parsed.value, parsed.displayedText, "ai_exact");
    const value = Number(normalized?.value);
    const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0));
    const status = Number.isFinite(value) && confidence >= 0.9 ? "accepted" : confidence >= 0.7 ? "review" : "failed";
    const extractedAt = typeof parsed.capturedAt === "string" && Number.isFinite(Date.parse(parsed.capturedAt)) ? parsed.capturedAt : nowIso();
    await env.DB.prepare("INSERT INTO extraction_audits (id, monitor_id, task_id, evidence_id, provider, model, status, confidence, extracted_value, extracted_at, payload_json, raw_json, created_at) VALUES (?, ?, ?, ?, 'openai', ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(auditId, task.monitor_id, task.id, evidenceRow.id, model, status, confidence, Number.isFinite(value) ? Math.round(value) : null, extractedAt, JSON.stringify({ platform: task.platform, metricType: task.metric_type, kind: evidenceRow.kind }), rawText.slice(0, 50_000), createdAt).run();
    if (status === "accepted") {
      const acceptedValue = Math.round(value);
      const acceptedPrecision = normalized?.precision ?? "ai_exact";
      await env.DB.prepare("UPDATE evidence SET parsed_value = ?, raw_text = ?, precision = ? WHERE id = ?")
        .bind(acceptedValue, normalized?.raw ?? String(parsed.displayedText ?? acceptedValue), acceptedPrecision, evidenceRow.id).run();
      await recordSnapshot(env, task.monitor_id, task.id, task.metric_type, acceptedValue, "ai_screenshot", acceptedPrecision, rawText.slice(0, 20_000), extractedAt);
      if (evidenceRow.kind === "baseline") {
        await env.DB.prepare("UPDATE monitor_tasks SET baseline_value = ?, baseline_at = ?, current_value = COALESCE(current_value, ?), current_at = COALESCE(current_at, ?), precision = ? WHERE id = ?")
          .bind(acceptedValue, extractedAt, acceptedValue, extractedAt, acceptedPrecision, task.id).run();
      } else if (evidenceRow.kind === "final") {
        await env.DB.prepare("UPDATE monitor_tasks SET current_value = ?, current_at = ?, precision = ? WHERE id = ?")
          .bind(acceptedValue, extractedAt, acceptedPrecision, task.id).run();
      }
      const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(task.monitor_id));
      if (monitor) await recalculateMonitor(env, monitor);
    }
    return { id: auditId, status, confidence, value: Number.isFinite(value) ? Math.round(value) : null };
  } catch (error) {
    await env.DB.prepare("INSERT INTO extraction_audits (id, monitor_id, task_id, evidence_id, provider, model, status, confidence, payload_json, raw_json, created_at) VALUES (?, ?, ?, ?, 'openai', ?, 'failed', 0, ?, ?, ?)")
      .bind(auditId, task.monitor_id, task.id, evidenceRow.id, model, JSON.stringify({ platform: task.platform, metricType: task.metric_type, kind: evidenceRow.kind }), error instanceof Error ? error.message : String(error), createdAt).run();
    return null;
  }
}

async function backfillScreenshotExtractions(env: Env, limit = 2) {
  if (!env.OPENAI_API_KEY || !env.EVIDENCE) return { processed: 0 };
  const rows = await all<ScreenshotQueueRow>(env.DB.prepare(
    `SELECT e.*, t.label AS task_label, m.name AS monitor_name, m.taskon_id
     FROM evidence e
     LEFT JOIN monitor_tasks t ON t.id = e.task_id
     LEFT JOIN monitors m ON m.id = e.monitor_id
     WHERE e.platform IN ('x','telegram','discord') AND e.kind IN ('baseline','final') AND e.object_key IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM extraction_audits a WHERE a.evidence_id = e.id AND a.provider = 'openai')
     ORDER BY e.completed_at ASC LIMIT ?`
  ).bind(limit));
  let processed = 0;
  for (const row of rows) {
    const object = row.object_key ? await env.EVIDENCE.get(row.object_key) : null;
    if (!object) continue;
    await extractScreenshotMetric(env, row, await object.arrayBuffer(), object.httpMetadata?.contentType ?? "image/png");
    processed += 1;
  }
  return { processed };
}

async function queueEvidenceForTask(env: Env, monitorId: string, task: TaskRow, kind: string, queuePosition: number, onlyMissing = false) {
  if (!isSocialPlatform(task.platform) || !["baseline", "final"].includes(kind)) return false;
  const capturedAt = nowIso();
  if (onlyMissing) {
    const existing = await one<{ id: string }>(env.DB.prepare("SELECT id FROM evidence WHERE task_id = ? AND kind = ? LIMIT 1").bind(task.id, kind));
    if (existing) return false;
  }
  const evidenceId = crypto.randomUUID();
  const status = captureConfigured(env) ? "pending" : "blocked";
  await env.DB.prepare("INSERT INTO evidence (id, monitor_id, task_id, platform, kind, source_url, captured_at, status, raw_text, parsed_value, precision, error_code, queued_at, queue_position, priority, attempt_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)")
    .bind(evidenceId, monitorId, task.id, task.platform, kind, task.source_url, capturedAt, status, task.current_value == null ? "" : String(task.current_value), task.current_value, task.precision, status === "pending" ? null : "capture_service_required", capturedAt, queuePosition).run();
  return true;
}

async function createEvidenceRows(env: Env, monitorId: string, kind: string, onlyMissing = false) {
  const tasks = await all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND platform IN ('x','telegram','discord') AND removed_at IS NULL").bind(monitorId));
  const minimum = await one<{ value: number | null }>(env.DB.prepare("SELECT MIN(queue_position) AS value FROM evidence WHERE kind IN ('baseline','final') AND object_key IS NULL"));
  const firstPosition = (minimum?.value ?? 0) - tasks.length;
  let created = 0;
  for (const [index, task] of tasks.entries()) {
    if (await queueEvidenceForTask(env, monitorId, task, kind, firstPosition + index, onlyMissing)) created += 1;
  }
  if (created) await bumpScreenshotQueueRevision(env);
  return created;
}

async function screenshotDurationMs(env: Env) {
  const rows = await all<{ browser_ms: number | null; started_at: string; finished_at: string }>(env.DB.prepare(
    "SELECT browser_ms, started_at, finished_at FROM screenshot_attempts WHERE status = 'captured' ORDER BY finished_at DESC LIMIT 20"
  ));
  const durations = rows.map((row) => row.browser_ms && row.browser_ms > 0
    ? row.browser_ms
    : Date.parse(row.finished_at) - Date.parse(row.started_at))
    .filter((value) => Number.isFinite(value) && value > 0);
  return durations.length ? Math.max(5_000, Math.min(120_000, median(durations))) : DEFAULT_SCREENSHOT_DURATION_MS;
}

async function recoverExpiredScreenshotLocks(env: Env) {
  const now = nowIso();
  const cutoff = new Date(Date.now() - 10 * 60_000).toISOString();
  await env.DB.prepare("UPDATE evidence SET status = 'pending', started_at = NULL, lease_until = NULL WHERE kind IN ('baseline','final') AND object_key IS NULL AND status = 'processing' AND lease_until < ?")
    .bind(now).run();
  await env.DB.prepare(
    `UPDATE screenshot_runs SET
       finished_at = COALESCE(finished_at, ?),
       status = 'interrupted',
       captured_count = (SELECT COUNT(*) FROM screenshot_attempts a WHERE a.run_id = screenshot_runs.id AND a.status = 'captured'),
       failed_count = (SELECT COUNT(*) FROM screenshot_attempts a WHERE a.run_id = screenshot_runs.id AND a.status != 'captured')
     WHERE status = 'running' AND started_at < ?`
  ).bind(now, cutoff).run();
}

async function claimScreenshotRows(env: Env, limit: number, monitorId: string | null, runId: string) {
  await recoverExpiredScreenshotLocks(env);
  const settings = await getScreenshotQueueSettings(env);
  if (settings.paused) return [];
  const now = nowIso();
  const active = await one<{ count: number }>(env.DB.prepare(
    "SELECT COUNT(*) AS count FROM evidence WHERE kind IN ('baseline','final') AND object_key IS NULL AND status = 'processing' AND lease_until >= ?"
  ).bind(now));
  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
  const recent = await one<{ count: number }>(env.DB.prepare(
    "SELECT COALESCE(SUM(selected_count), 0) AS count FROM screenshot_runs WHERE started_at >= ?"
  ).bind(oneMinuteAgo));
  const available = Math.max(0, Math.min(
    SCREENSHOT_CONCURRENCY - (active?.count ?? 0),
    SCREENSHOT_STARTS_PER_MINUTE - (recent?.count ?? 0),
    limit,
  ));
  if (!available) return [];
  const monitorClause = monitorId ? " AND e.monitor_id = ?" : "";
  const statement = env.DB.prepare(
    `SELECT e.*, t.label AS task_label, m.name AS monitor_name, m.taskon_id
     FROM evidence e
     LEFT JOIN monitor_tasks t ON t.id = e.task_id
     LEFT JOIN monitors m ON m.id = e.monitor_id
     WHERE e.kind IN ('baseline','final') AND e.platform IN ('x','telegram','discord')
       AND t.removed_at IS NULL
       AND e.object_key IS NULL AND e.paused_at IS NULL
       AND (e.status = 'pending' OR (e.status IN ('retry_wait','quota_wait') AND COALESCE(e.next_attempt_at, ?) <= ?))
       ${monitorClause}
     ORDER BY e.priority DESC, e.queue_position ASC, e.queued_at ASC
     LIMIT ?`
  );
  const candidates = monitorId
    ? await all<ScreenshotQueueRow>(statement.bind(now, now, monitorId, available))
    : await all<ScreenshotQueueRow>(statement.bind(now, now, available));
  const claimed: ScreenshotQueueRow[] = [];
  for (const candidate of candidates) {
    const startedAt = nowIso();
    const leaseUntil = new Date(Date.now() + 10 * 60_000).toISOString();
    const rateReservation = await env.DB.prepare(
      "UPDATE screenshot_runs SET selected_count = selected_count + 1 WHERE id = ? AND (SELECT COALESCE(SUM(selected_count), 0) FROM screenshot_runs WHERE started_at >= ?) < ?"
    ).bind(runId, oneMinuteAgo, SCREENSHOT_STARTS_PER_MINUTE).run();
    if (Number(rateReservation.meta?.changes ?? 0) < 1) break;
    const result = await env.DB.prepare(
      "UPDATE evidence SET status = 'processing', started_at = ?, lease_until = ?, next_attempt_at = NULL, attempt_count = attempt_count + 1 WHERE id = ? AND object_key IS NULL AND paused_at IS NULL AND (status = 'pending' OR status IN ('retry_wait','quota_wait')) AND (SELECT COUNT(*) FROM evidence active WHERE active.kind IN ('baseline','final') AND active.object_key IS NULL AND active.status = 'processing' AND active.lease_until >= ?) < ?"
    ).bind(startedAt, leaseUntil, candidate.id, startedAt, SCREENSHOT_CONCURRENCY).run();
    if (Number(result.meta?.changes ?? 0) > 0) {
      claimed.push({ ...candidate, status: "processing", started_at: startedAt, lease_until: leaseUntil, attempt_count: candidate.attempt_count + 1 });
    } else {
      await env.DB.prepare("UPDATE screenshot_runs SET selected_count = MAX(0, selected_count - 1) WHERE id = ?").bind(runId).run();
    }
  }
  return claimed;
}

function screenshotRetryState(result: CaptureResult, attemptCount: number) {
  if (result.status === "captured") return { status: "captured", nextAttemptAt: null };
  if (["auth_required", "storage_unavailable", "capture_service_required"].includes(result.status)) {
    return { status: "blocked", nextAttemptAt: null };
  }
  if (result.status === "quota_exceeded") return { status: "quota_wait", nextAttemptAt: nextUtcQuotaReset() };
  if (attemptCount >= 3) return { status: "failed", nextAttemptAt: null };
  const waitMinutes = result.status === "rate_limited" ? 30 : 15;
  return { status: "retry_wait", nextAttemptAt: new Date(Date.now() + waitMinutes * 60_000).toISOString() };
}

async function processScreenshotRow(env: Env, row: ScreenshotQueueRow, runId: string) {
  const startedAt = row.started_at ?? nowIso();
  const key = `${row.monitor_id}/${row.platform}/${startedAt.slice(0, 10)}/${row.kind}-${row.id}.png`;
  const result = await captureScreenshot(env, row.source_url, key);
  const finishedAt = nowIso();
  const next = screenshotRetryState(result, row.attempt_count);
  await env.DB.prepare("INSERT INTO screenshot_attempts (id, run_id, evidence_id, started_at, finished_at, status, browser_ms, error_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), runId, row.id, startedAt, finishedAt, result.status, result.browserMs ?? null, result.errorCode ?? null).run();
  await env.DB.prepare(
    "UPDATE evidence SET object_key = ?, checksum = ?, status = ?, browser_ms = ?, error_code = ?, completed_at = CASE WHEN ? = 'captured' THEN ? ELSE completed_at END, next_attempt_at = ?, started_at = NULL, lease_until = NULL, priority = CASE WHEN ? = 'captured' THEN 0 ELSE priority END, raw_text = CASE WHEN ? != '' THEN ? ELSE raw_text END WHERE id = ?"
  ).bind(
    result.objectKey ?? null, result.checksum ?? null, next.status, result.browserMs ?? null,
    result.errorCode ?? null, next.status, finishedAt, next.nextAttemptAt, next.status,
    result.message ?? "", result.message ?? "", row.id,
  ).run();
  if (next.status === "captured" && result.bytes) {
    await extractScreenshotMetric(env, row, result.bytes, result.contentType ?? "image/png");
  }
  return { captured: next.status === "captured", status: next.status };
}

async function safelyProcessScreenshotRow(env: Env, row: ScreenshotQueueRow, runId: string) {
  try {
    return await processScreenshotRow(env, row, runId);
  } catch {
    const finishedAt = nowIso();
    const next = row.attempt_count >= 3 ? "failed" : "retry_wait";
    const nextAttemptAt = next === "retry_wait" ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
    try {
      await env.DB.prepare("INSERT INTO screenshot_attempts (id, run_id, evidence_id, started_at, finished_at, status, browser_ms, error_code) VALUES (?, ?, ?, ?, ?, 'capture_failed', NULL, 'queue_worker_error')")
        .bind(crypto.randomUUID(), runId, row.id, row.started_at ?? finishedAt, finishedAt).run();
      await env.DB.prepare("UPDATE evidence SET status = ?, error_code = 'queue_worker_error', next_attempt_at = ?, started_at = NULL, lease_until = NULL WHERE id = ?")
        .bind(next, nextAttemptAt, row.id).run();
    } catch {
      // The 10-minute lease remains the final recovery path if D1 is unavailable.
    }
    return { captured: false, status: next };
  }
}

async function processEvidenceQueue(env: Env, limit = 6, monitorId: string | null = null, trigger = "recovery") {
  if (!captureConfigured(env)) return { processed: 0, captured: 0, failed: 0, configured: false };
  const settings = await getScreenshotQueueSettings(env);
  if (settings.paused) return { processed: 0, captured: 0, failed: 0, configured: true, paused: true };
  const runId = crypto.randomUUID();
  const startedAt = nowIso();
  await env.DB.prepare("INSERT INTO screenshot_runs (id, trigger, monitor_id, scheduled_for, started_at, status, selected_count, captured_count, failed_count) VALUES (?, ?, ?, ?, ?, 'running', 0, 0, 0)")
    .bind(runId, trigger, monitorId, trigger === "recovery" ? nextIntervalAt(Date.now() - 5 * 60_000, 5) : startedAt, startedAt).run();
  let processed = 0;
  let captured = 0;
  let failed = 0;
  const cappedLimit = Math.max(1, Math.min(12, limit));
  while (processed < cappedLimit) {
    const rows = await claimScreenshotRows(env, Math.min(SCREENSHOT_CONCURRENCY, cappedLimit - processed), monitorId, runId);
    if (!rows.length) break;
    const results = await Promise.all(rows.map((row) => safelyProcessScreenshotRow(env, row, runId)));
    processed += results.length;
    captured += results.filter((result) => result.captured).length;
    failed += results.filter((result) => !result.captured).length;
  }
  await env.DB.prepare("UPDATE screenshot_runs SET finished_at = ?, status = 'success', captured_count = ?, failed_count = ? WHERE id = ?")
    .bind(nowIso(), captured, failed, runId).run();
  if (processed) await bumpScreenshotQueueRevision(env);
  return { processed, captured, failed, configured: true };
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function similarCampaignPrior(env: Env, monitor: MonitorRow, tasks: TaskRow[]) {
  const source = parseJson<Dict>(monitor.source_json, {});
  const rewards = source.winner_rewards_simple as Dict[] | undefined;
  const budget = Number(rewards?.[0]?.reward_amount ?? 0);
  const durationWeeks = Math.max(0.1, (Date.parse(monitor.end_at) - Date.parse(monitor.start_at)) / (7 * 86_400_000));
  const profile = {
    xFollows: tasks.filter((task) => task.platform === "x" && task.metric_type === "followers").length,
    retweets: tasks.filter((task) => task.platform === "x" && task.metric_type === "retweets").length,
    telegramTasks: tasks.filter((task) => task.platform === "telegram").length,
    discordTasks: tasks.filter((task) => task.platform === "discord").length,
    strictNew: tasks.some((task) => Boolean(task.strict_new)),
  };
  const rows = await all<HistoricalRow>(env.DB.prepare("SELECT x_follows, retweets, telegram_tasks, discord_tasks, min_followers, x_age_months, duration_weeks, budget_usd, participants, tag FROM historical_campaigns WHERE participants > 0"));
  const samePlatform = rows.filter((row) =>
    Boolean(row.x_follows || row.retweets) === Boolean(profile.xFollows || profile.retweets)
    && Boolean(row.telegram_tasks) === Boolean(profile.telegramTasks)
    && Boolean(row.discord_tasks) === Boolean(profile.discordTasks));
  const pool = samePlatform.length >= 5 ? samePlatform : rows;
  const ranked = pool.map((row) => {
    const taskDistance = Math.abs(row.x_follows - profile.xFollows) * 2
      + Math.abs(row.retweets - profile.retweets) * 2
      + Math.abs(row.telegram_tasks - profile.telegramTasks) * 2.5
      + Math.abs(row.discord_tasks - profile.discordTasks) * 2.5;
    const durationDistance = Math.abs(Math.log((row.duration_weeks + 0.2) / (durationWeeks + 0.2))) * 2;
    const budgetDistance = budget > 0 && row.budget_usd > 0 ? Math.abs(Math.log(row.budget_usd / budget)) : 0.8;
    const strictDistance = profile.strictNew === (row.tag === "New") ? 0 : 1.5;
    return { row, score: taskDistance + durationDistance + budgetDistance + strictDistance };
  }).sort((a, b) => a.score - b.score).slice(0, Math.min(8, Math.max(5, pool.length)));
  return {
    rate: median(ranked.map(({ row }) => row.participants / Math.max(1, row.duration_weeks * 7 * 24))),
    sampleCount: ranked.length,
    expandedMatch: samePlatform.length < 5,
    profile,
  };
}

async function updateBaselineGapAlert(
  env: Env,
  monitorId: string,
  task: TaskRow,
  gapHours: number,
  estimated: boolean,
) {
  const existing = await one<{ id: string }>(env.DB.prepare(
    "SELECT id FROM alerts WHERE monitor_id = ? AND task_id = ? AND code = 'baseline_gap' AND resolved_at IS NULL LIMIT 1"
  ).bind(monitorId, task.id));
  if (gapHours <= 2) {
    if (existing) await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE id = ?").bind(nowIso(), existing.id).run();
    return;
  }
  const roundedGap = Math.round(gapHours * 10) / 10;
  const severity = gapHours > 24 ? "red" : "yellow";
  const message = estimated
    ? `基线晚于活动开始 ${roundedGap} 小时，已生成 P10–P90 缺口估算`
    : `基线数据缺口 ${roundedGap} 小时，尚无有效数据`;
  if (existing) {
    await env.DB.prepare("UPDATE alerts SET severity = ?, message = ? WHERE id = ?")
      .bind(severity, message, existing.id).run();
  } else {
    await env.DB.prepare("INSERT INTO alerts (id, monitor_id, task_id, code, severity, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), monitorId, task.id, "baseline_gap", severity, message, nowIso()).run();
  }
}

async function refreshBaselineEstimates(env: Env, monitor: MonitorRow, tasks: TaskRow[], policy = DEFAULT_TARGET_POLICY) {
  const estimates = new Map<string, BaselineEstimateRow & { details: Dict }>();
  const activeOverrides = new Map((await all<BaselineOverrideRow>(env.DB.prepare(
    "SELECT * FROM baseline_overrides WHERE monitor_id = ? AND active = 1"
  ).bind(monitor.id))).map((row) => [row.task_id, row]));
  const taskonTask = tasks.find((task) => task.platform === "taskon");
  const taskonObserved = taskonTask
    ? await all<{ captured_at: string; value: number }>(env.DB.prepare(
      "SELECT captured_at, value FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at ASC"
    ).bind(taskonTask.id))
    : [];
  const elapsedTo = Math.min(Date.now(), Date.parse(monitor.end_at));

  for (const task of tasks) {
    if (!isSocialPlatform(task.platform)) {
      await env.DB.prepare("UPDATE baseline_estimates SET active = 0 WHERE task_id = ?").bind(task.id).run();
      await env.DB.prepare("DELETE FROM snapshots WHERE task_id = ? AND is_estimated = 1 AND source = 'baseline_gap_estimate'").bind(task.id).run();
      await updateBaselineGapAlert(env, monitor.id, task, 0, false);
      continue;
    }
    if (activeOverrides.has(task.id)) {
      await env.DB.prepare("UPDATE baseline_estimates SET active = 0 WHERE task_id = ?").bind(task.id).run();
      await env.DB.prepare("DELETE FROM snapshots WHERE task_id = ? AND is_estimated = 1 AND source = 'baseline_gap_estimate'").bind(task.id).run();
      await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE task_id = ? AND code = 'baseline_gap' AND resolved_at IS NULL").bind(nowIso(), task.id).run();
      continue;
    }
    const firstObserved = await one<{ captured_at: string; value: number }>(env.DB.prepare(
      "SELECT captured_at, value FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at ASC LIMIT 1"
    ).bind(task.id));
    const taskStartAt = Date.parse(task.tracking_start_at ?? monitor.start_at);
    const firstObservedAt = firstObserved ? Date.parse(firstObserved.captured_at) : null;
    const gapHours = ((firstObservedAt ?? elapsedTo) - taskStartAt) / 3_600_000;
    if (!firstObserved || !Number.isFinite(gapHours) || gapHours <= 2) {
      await env.DB.prepare("UPDATE baseline_estimates SET active = 0 WHERE task_id = ?").bind(task.id).run();
      await env.DB.prepare("DELETE FROM snapshots WHERE task_id = ? AND is_estimated = 1 AND source = 'baseline_gap_estimate'").bind(task.id).run();
      await updateBaselineGapAlert(env, monitor.id, task, Math.max(0, gapHours), false);
      continue;
    }

    const matchingTaskon = taskonObserved.filter((point) => Date.parse(point.captured_at) <= firstObservedAt!).at(-1)
      ?? taskonObserved[0];
    const taskonValueAtObserved = matchingTaskon?.value;
    const observedSocial = await all<{ captured_at: string; value: number }>(env.DB.prepare(
      "SELECT captured_at, value FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at ASC"
    ).bind(task.id));
    const configuredRetention = retentionRateForPlatform(task.platform, policy);
    let conversionOverride: { low: number; mid: number; high: number } | undefined = {
      low: Math.max(0, configuredRetention - 0.15),
      mid: configuredRetention,
      high: Math.min(1.5, configuredRetention + 0.2),
    };
    let conversionSource: "policy" | "observed" = "policy";
    const meaningfulSocialChanges = observedSocial.reduce((count, point, index) => index > 0 && point.value !== observedSocial[index - 1].value ? count + 1 : count, 0);
    if (meaningfulSocialChanges >= 6 && taskonObserved.length >= 2) {
      const socialFirst = observedSocial[0];
      const socialLast = observedSocial.at(-1)!;
      const taskonFirst = taskonObserved.filter((point) => Date.parse(point.captured_at) <= Date.parse(socialFirst.captured_at)).at(-1) ?? taskonObserved[0];
      const taskonLast = taskonObserved.filter((point) => Date.parse(point.captured_at) <= Date.parse(socialLast.captured_at)).at(-1) ?? taskonObserved.at(-1)!;
      const participantChange = taskonLast.value - taskonFirst.value;
      const socialChange = socialLast.value - socialFirst.value;
      if (participantChange > 0 && socialChange !== 0) {
        const mid = Math.max(0, Math.min(2, socialChange / participantChange));
        conversionOverride = { low: mid * 0.8, mid, high: mid * 1.2 };
        conversionSource = "observed";
      }
    }
    const estimate = estimateBaselineGap({
      startAt: taskStartAt,
      observedAt: firstObservedAt!,
      observedValue: firstObserved.value,
      taskonValueAtObserved,
      platform: task.platform,
      metricType: task.metric_type,
      strictNew: Boolean(task.strict_new),
      conversionOverride,
      conversionSource,
    });
    if (!estimate) {
      await updateBaselineGapAlert(env, monitor.id, task, gapHours, false);
      continue;
    }

    const generatedAt = nowIso();
    const details = {
      curve: estimate.curve,
      conversion: estimate.conversion,
      observedValue: estimate.observedValue,
      reason: "first_observation_after_campaign_start",
      observedPoints: observedSocial.length,
      meaningfulSocialChanges,
      recalibratedFromCurrentCampaign: conversionSource === "observed",
    };
    const currentEstimate = await one<BaselineEstimateRow>(env.DB.prepare(
      "SELECT * FROM baseline_estimates WHERE task_id = ? AND active = 1 ORDER BY generated_at DESC LIMIT 1"
    ).bind(task.id));
    if (currentEstimate && currentEstimate.p10 === estimate.p10 && currentEstimate.p50 === estimate.p50 && currentEstimate.p90 === estimate.p90 && currentEstimate.method === estimate.method) {
      estimates.set(task.id, { ...currentEstimate, details: parseJson<Dict>(currentEstimate.details_json, {}) });
      await updateBaselineGapAlert(env, monitor.id, task, gapHours, true);
      continue;
    }
    const estimateId = crypto.randomUUID();
    await env.DB.prepare("UPDATE baseline_estimates SET active = 0 WHERE task_id = ?").bind(task.id).run();
    await env.DB.prepare(
      "INSERT INTO baseline_estimates (id, monitor_id, task_id, generated_at, start_at, first_observed_at, gap_hours, method, p10, p50, p90, confidence, model_version, details_json, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)"
    ).bind(
      estimateId, monitor.id, task.id, generatedAt, estimate.startAt, estimate.observedAt,
      estimate.gapHours, estimate.method, estimate.p10, estimate.p50, estimate.p90,
      estimate.confidence, estimate.modelVersion, JSON.stringify(details),
    ).run();
    await env.DB.prepare("DELETE FROM snapshots WHERE task_id = ? AND is_estimated = 1 AND source = 'baseline_gap_estimate'").bind(task.id).run();
    for (const point of estimate.curve.slice(0, -1)) {
      await recordSnapshot(
        env, monitor.id, task.id, task.metric_type, point.p50, "baseline_gap_estimate", "estimated",
        JSON.stringify({ estimateId, p10: point.p10, p50: point.p50, p90: point.p90, modelVersion: estimate.modelVersion }),
        point.at, true,
      );
    }
    const row: BaselineEstimateRow & { details: Dict } = {
      id: estimateId, monitor_id: monitor.id, task_id: task.id, generated_at: generatedAt,
      start_at: estimate.startAt, first_observed_at: estimate.observedAt, gap_hours: estimate.gapHours,
      method: estimate.method, p10: estimate.p10, p50: estimate.p50, p90: estimate.p90,
      confidence: estimate.confidence, model_version: estimate.modelVersion, details_json: JSON.stringify(details),
      active: 1, details,
    };
    estimates.set(task.id, row);
    await updateBaselineGapAlert(env, monitor.id, task, gapHours, true);
  }
  return estimates;
}

async function recalculateMonitor(env: Env, monitor: MonitorRow) {
  const globalPolicy = await getGlobalPolicy(env);
  const policy = normalizePolicy(parseJson(monitor.policy_json, globalPolicy));
  const tasks = await all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND removed_at IS NULL").bind(monitor.id));
  const analog = await similarCampaignPrior(env, monitor, tasks);
  const baselineEstimates = await refreshBaselineEstimates(env, monitor, tasks, policy);
  const baselineOverrides = new Map((await all<BaselineOverrideRow>(env.DB.prepare(
    "SELECT * FROM baseline_overrides WHERE monitor_id = ? AND active = 1"
  ).bind(monitor.id))).map((row) => [row.task_id, row]));
  const taskonTask = tasks.find((task) => task.platform === "taskon") ?? null;
  const configuredRequiredSocial = tasks.filter((task) => (
    isSocialPlatform(task.platform)
    && Boolean(task.required)
    && task.goal_configured_at != null
    && task.hard_goal > 0
  ));
  const participantHardGoal = Math.max(0, ...configuredRequiredSocial.map((task) => task.hard_goal));
  const participantOperationalGoal = Math.max(0, ...configuredRequiredSocial.map((task) => (
    Math.round(task.hard_goal * targetRateForPlatform(task.platform, policy))
  )));
  let participantForecast: ReturnType<typeof computeForecast> | null = null;

  if (taskonTask?.current_value != null && configuredRequiredSocial.length > 0) {
    const participantSnapshots = await all<{ value: number; captured_at: string }>(env.DB.prepare(
      "SELECT value, captured_at FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at ASC"
    ).bind(taskonTask.id));
    participantForecast = computeForecast({
      current: taskonTask.current_value,
      hardGoal: participantHardGoal,
      operationalGoal: participantOperationalGoal,
      endAt: Date.parse(monitor.end_at),
      nowAt: Date.now(),
      points: participantSnapshots.map((point) => ({ value: point.value, at: Date.parse(point.captured_at) })),
      priorRate: analog.rate || undefined,
      strictNew: false,
    });
    await env.DB.prepare("INSERT INTO forecasts (id, monitor_id, task_id, generated_at, policy_version, status, p10, p50, p90, probability, rate_6h, rate_24h, required_hard_rate, required_operational_rate, confidence, model_version, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), monitor.id, taskonTask.id, nowIso(), policy.version, participantForecast.status, participantForecast.p10, participantForecast.p50, participantForecast.p90, participantForecast.probability, participantForecast.rate6h, participantForecast.rate24h, participantForecast.requiredHardRate, participantForecast.requiredOperationalRate, participantForecast.confidence, participantForecast.modelVersion, JSON.stringify({ ...participantForecast, kind: "participation_reference", similarSamples: analog.sampleCount, priorHourlyRate: analog.rate })).run();
  }

  for (const task of tasks) {
    if (task.platform === "taskon") {
      await env.DB.prepare("UPDATE monitor_tasks SET hard_goal = 0, operational_goal = 0 WHERE id = ?").bind(task.id).run();
      await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE task_id = ? AND code IN ('forecast_risk','baseline_gap') AND resolved_at IS NULL").bind(nowIso(), task.id).run();
      continue;
    }
    if (!isSocialPlatform(task.platform)) continue;
    if (!task.goal_configured_at || task.hard_goal <= 0) {
      await env.DB.prepare("UPDATE monitor_tasks SET hard_goal = 0, operational_goal = 0 WHERE id = ?").bind(task.id).run();
      await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE task_id = ? AND code IN ('forecast_risk','delivery_mismatch','baseline_gap') AND resolved_at IS NULL").bind(nowIso(), task.id).run();
      continue;
    }
    const hardGoal = task.hard_goal;
    const operationalGoal = Math.round(hardGoal * targetRateForPlatform(task.platform, policy));
    await env.DB.prepare("UPDATE monitor_tasks SET operational_goal = ? WHERE id = ?")
      .bind(operationalGoal, task.id).run();
    if (task.current_value == null) continue;
    const snapshotsForTask = await all<{ value: number; captured_at: string }>(env.DB.prepare("SELECT value, captured_at FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at ASC").bind(task.id));
    const baselineEstimate = baselineEstimates.get(task.id);
    const baselineOverride = baselineOverrides.get(task.id);
    const capturedBaselineOnTime = task.baseline_value != null && task.baseline_at != null && Date.parse(task.baseline_at) - Date.parse(task.tracking_start_at ?? monitor.start_at) <= 2 * 3_600_000;
    const baselineSource = baselineOverride ? "manual" : baselineEstimate ? "estimated" : capturedBaselineOnTime ? "captured" : "missing";
    if (baselineSource === "missing") {
      await env.DB.prepare("DELETE FROM forecasts WHERE task_id = ?").bind(task.id).run();
      continue;
    }
    const baselineReference = baselineOverride?.value ?? baselineEstimate?.p50 ?? task.baseline_value!;
    const growthRange = baselineEstimate && !baselineOverride
      ? {
          low: task.current_value - baselineEstimate.p90,
          mid: task.current_value - baselineEstimate.p50,
          high: task.current_value - baselineEstimate.p10,
        }
      : { low: task.current_value - baselineReference, mid: task.current_value - baselineReference, high: task.current_value - baselineReference };
    const forecast = participantForecast && taskonTask?.current_value != null
      ? computeDeliveryForecast({
          currentParticipants: taskonTask.current_value,
          participantForecast,
          currentGrowth: growthRange,
          hardGoal,
          operationalGoal,
          retentionRate: retentionRateForPlatform(task.platform, policy),
          baselineSource,
          baselineConfidence: baselineEstimate?.confidence ?? null,
        })
      : computeForecast({
          current: growthRange.mid, hardGoal, operationalGoal, endAt: Date.parse(monitor.end_at), nowAt: Date.now(),
          points: [
            ...(baselineEstimate ? [{ value: 0, at: Date.parse(baselineEstimate.start_at), estimated: true }] : []),
            ...snapshotsForTask.map((point) => ({ value: point.value - baselineReference, at: Date.parse(point.captured_at) })),
          ],
          priorRate: analog.rate ? analog.rate * retentionRateForPlatform(task.platform, policy) : undefined, strictNew: Boolean(task.strict_new),
        });
    await env.DB.prepare("INSERT INTO forecasts (id, monitor_id, task_id, generated_at, policy_version, status, p10, p50, p90, probability, rate_6h, rate_24h, required_hard_rate, required_operational_rate, confidence, model_version, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), monitor.id, task.id, nowIso(), policy.version, forecast.status, forecast.p10, forecast.p50, forecast.p90, forecast.probability, forecast.rate6h, forecast.rate24h, forecast.requiredHardRate, forecast.requiredOperationalRate, forecast.confidence, forecast.modelVersion, JSON.stringify({ ...forecast, absoluteCurrent: task.current_value, baselineReference, baselineSource, growthRange, netCurrent: growthRange.mid, baselineOverride: baselineOverride ? { id: baselineOverride.id, effectiveAt: baselineOverride.effective_at } : null, baselineEstimate: baselineEstimate ? { id: baselineEstimate.id, gapHours: baselineEstimate.gap_hours, p10: baselineEstimate.p10, p50: baselineEstimate.p50, p90: baselineEstimate.p90, confidence: baselineEstimate.confidence } : null, similarSamples: analog.sampleCount, expandedMatch: analog.expandedMatch, priorHourlyRate: analog.rate, similarityProfile: analog.profile })).run();
    await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE monitor_id = ? AND task_id = ? AND code = 'forecast_risk' AND resolved_at IS NULL")
      .bind(nowIso(), monitor.id, task.id).run();
    await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE monitor_id = ? AND task_id = ? AND code = 'delivery_mismatch' AND resolved_at IS NULL")
      .bind(nowIso(), monitor.id, task.id).run();
    if (taskonTask?.current_value && taskonTask.current_value > 0) {
      const deliveryRate = growthRange.mid / taskonTask.current_value;
      const expectedRetention = retentionRateForPlatform(task.platform, policy);
      let mismatch: { severity: string; message: string } | null = null;
      if (deliveryRate < expectedRetention - 0.15) {
        mismatch = { severity: deliveryRate < Math.max(0.25, expectedRetention - 0.35) ? "red" : "yellow", message: `社媒${baselineSource === "estimated" ? "估算" : "实际"}增长仅为参与人数的 ${Math.round(deliveryRate * 100)}%，低于当前留存基准 ${Math.round(expectedRetention * 100)}%` };
      } else if (deliveryRate > 1.2) {
        mismatch = { severity: "data", message: `社媒增长为参与人数的 ${Math.round(deliveryRate * 100)}%，存在任务外增长，需确认来源` };
      }
      if (mismatch) await env.DB.prepare("INSERT INTO alerts (id, monitor_id, task_id, code, severity, message, created_at) VALUES (?, ?, ?, 'delivery_mismatch', ?, ?, ?)")
        .bind(crypto.randomUUID(), monitor.id, task.id, mismatch.severity, mismatch.message, nowIso()).run();
    }
    if (forecast.status !== "green") {
      const severity = forecast.status === "red" ? "red" : "yellow";
      const message = severity === "red" ? `预计截止仅 ${forecast.p50.toLocaleString()}，低于硬标准 ${hardGoal.toLocaleString()}` : `预计达到硬标准，但低于运营目标 ${operationalGoal.toLocaleString()}`;
      await env.DB.prepare("INSERT INTO alerts (id, monitor_id, task_id, code, severity, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), monitor.id, task.id, "forecast_risk", severity, message, nowIso()).run();
    }
  }
}

async function finalizeMonitor(env: Env, monitor: MonitorRow) {
  const tasks = await all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND removed_at IS NULL").bind(monitor.id));
  const taskonTask = tasks.find((task) => task.platform === "taskon");
  const snapshotCount = taskonTask
    ? await one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM snapshots WHERE task_id = ? AND is_estimated = 0").bind(taskonTask.id))
    : null;
  const monitoredHours = Math.max(1, (Date.parse(monitor.end_at) - Date.parse(monitor.registered_at)) / 3_600_000);
  const coverage = Math.min(1, (snapshotCount?.count ?? 0) / monitoredHours);
  const source = parseJson<Dict>(monitor.source_json, {});
  const rewards = source.winner_rewards_simple as Dict[] | undefined;
  const budget = Number(rewards?.[0]?.reward_amount ?? 0);
  const eligibility = source.eligs as Dict[] | undefined;
  let minFollowers: number | null = null;
  let ageMonths: number | null = null;
  for (const item of eligibility ?? []) {
    const params = safeParams(item.params);
    if (params.min_followers != null) minFollowers = Number(params.min_followers);
    if (params.account_created_before != null) ageMonths = Number(params.account_created_before) / (30 * 86_400_000);
  }
  const durationWeeks = Math.max(0.1, (Date.parse(monitor.end_at) - Date.parse(monitor.start_at)) / (7 * 86_400_000));
  await env.DB.prepare("INSERT INTO historical_campaigns (source_url, x_follows, retweets, telegram_tasks, discord_tasks, min_followers, x_age_months, duration_weeks, budget_usd, participants, tag, curve_coverage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(
      monitor.taskon_url,
      tasks.filter((task) => task.platform === "x" && task.metric_type === "followers").length,
      tasks.filter((task) => task.platform === "x" && task.metric_type === "retweets").length,
      tasks.filter((task) => task.platform === "telegram").length,
      tasks.filter((task) => task.platform === "discord").length,
      minFollowers,
      ageMonths,
      durationWeeks,
      budget,
      taskonTask?.current_value ?? 0,
      tasks.some((task) => Boolean(task.strict_new)) ? "New" : null,
      coverage,
    ).run();
  await createEvidenceRows(env, monitor.id, "final", true);
  const completedAt = nowIso();
  await env.DB.prepare("UPDATE monitors SET status = 'completed', archived_at = COALESCE(archived_at, ?), archived_reason = COALESCE(archived_reason, 'ended'), next_run_at = NULL, updated_at = ? WHERE id = ?")
    .bind(completedAt, completedAt, monitor.id).run();
}

async function refreshMonitor(env: Env, monitorId: string, kind = "hourly") {
  let monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId));
  if (!monitor) throw new Error("监控不存在");
  if (kind !== "hourly") {
    const activeRun = await one<{ id: string }>(env.DB.prepare(
      "SELECT id FROM ingestion_runs WHERE monitor_id = ? AND status = 'running' AND started_at >= ? LIMIT 1"
    ).bind(monitor.id, new Date(Date.now() - 10 * 60_000).toISOString()));
    if (activeRun) return { skipped: true, reason: "active_lock" };
  }
  const scheduledFor = kind === "hourly" ? hourSlot() : `${nowIso()}:${kind}`;
  const runId = crypto.randomUUID();
  try {
    await env.DB.prepare("INSERT INTO ingestion_runs (id, monitor_id, kind, scheduled_for, started_at, status) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(runId, monitor.id, kind, scheduledFor, nowIso(), "running").run();
  } catch {
    return { skipped: true, reason: "duplicate_lock" };
  }
  try {
    monitor = await syncMonitorStructure(env, monitor);
    const status = await fetchCampaignStatus(monitor.taskon_id);
    const stats = status.statistics as Dict ?? {};
    const qualifier = Number(stats.qualifier_number ?? stats.submitter_number ?? 0);
    const taskonTask = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND platform = 'taskon' LIMIT 1").bind(monitor.id));
    if (taskonTask && Number.isFinite(qualifier)) {
      const previous = taskonTask.current_value;
      const capturedAt = kind === "hourly" ? hourSlot() : nowIso();
      await recordSnapshot(env, monitor.id, taskonTask.id, "qualifiers", qualifier, "taskon_status", "exact", JSON.stringify(stats), capturedAt);
      await env.DB.prepare("UPDATE monitor_tasks SET current_value = ?, current_at = ?, baseline_value = COALESCE(baseline_value, ?), baseline_at = COALESCE(baseline_at, ?) WHERE id = ?")
        .bind(qualifier, nowIso(), qualifier, nowIso(), taskonTask.id).run();
      const taskonAnomaly = previous != null && (qualifier < previous || Math.abs(qualifier - previous) / Math.max(1, previous) >= 0.3);
      if (taskonAnomaly) {
        const existingAlert = await one<{ id: string }>(env.DB.prepare("SELECT id FROM alerts WHERE monitor_id = ? AND task_id = ? AND code = 'taskon_data_anomaly' AND resolved_at IS NULL LIMIT 1").bind(monitor.id, taskonTask.id));
        if (!existingAlert) {
          const direction = qualifier < previous ? "下降" : "跳升";
          await env.DB.prepare("INSERT INTO alerts (id, monitor_id, task_id, code, severity, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind(crypto.randomUUID(), monitor.id, taskonTask.id, "taskon_data_anomaly", "data", `Taskon 合格人数异常${direction}：${previous.toLocaleString()} → ${qualifier.toLocaleString()}`, nowIso()).run();
        }
      } else {
        await env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE monitor_id = ? AND task_id = ? AND code = 'taskon_data_anomaly' AND resolved_at IS NULL")
          .bind(nowIso(), monitor.id, taskonTask.id).run();
      }
    }
    const socialTasks = await all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND platform IN ('x','telegram','discord') AND removed_at IS NULL").bind(monitor.id));
    for (const task of socialTasks) {
      const metric = await publicMetric(env, task);
      if (!metric) continue;
      const capturedAt = kind === "hourly" ? hourSlot() : nowIso();
      await recordSnapshot(env, monitor.id, task.id, task.metric_type, metric.value, "public_page", metric.precision, metric.raw, capturedAt);
      await env.DB.prepare("UPDATE monitor_tasks SET current_value = ?, current_at = ?, precision = ?, baseline_value = COALESCE(baseline_value, ?), baseline_at = COALESCE(baseline_at, ?) WHERE id = ?")
        .bind(metric.value, nowIso(), metric.precision, metric.value, nowIso(), task.id).run();
    }
    await env.DB.prepare("UPDATE monitors SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?")
      .bind(nowIso(), nextHourAt(), nowIso(), monitor.id).run();
    await recalculateMonitor(env, { ...monitor, last_run_at: nowIso() });
    await env.DB.prepare("UPDATE ingestion_runs SET finished_at = ?, status = ? WHERE id = ?").bind(nowIso(), "success", runId).run();
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await env.DB.prepare("UPDATE ingestion_runs SET finished_at = ?, status = ?, error = ? WHERE id = ?").bind(nowIso(), "failed", message, runId).run();
    await env.DB.prepare("INSERT INTO alerts (id, monitor_id, code, severity, message, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), monitor.id, "collection_failed", "data", `本轮采集失败：${message}`, nowIso()).run();
    throw error;
  }
}

function dailyRate(points: Array<{ captured_at: string; value: number }>, start: number, end: number) {
  const window = points.filter((point) => {
    const at = Date.parse(point.captured_at);
    return at >= start && at <= end;
  });
  if (window.length < 2) return null;
  const first = window[0];
  const last = window.at(-1)!;
  const hours = (Date.parse(last.captured_at) - Date.parse(first.captured_at)) / 3_600_000;
  return hours > 0 ? Math.round(((last.value - first.value) / hours) * 24 * 10) / 10 : null;
}

async function screenshotQueueDetail(env: Env) {
  await recoverExpiredScreenshotLocks(env);
  const settings = await getScreenshotQueueSettings(env);
  const durationMs = await screenshotDurationMs(env);
  const rows = await all<ScreenshotQueueRow>(env.DB.prepare(
    `SELECT e.*, t.label AS task_label, m.name AS monitor_name, m.taskon_id
     FROM evidence e
     LEFT JOIN monitor_tasks t ON t.id = e.task_id
     LEFT JOIN monitors m ON m.id = e.monitor_id
     WHERE e.kind IN ('baseline','final') AND e.platform IN ('x','telegram','discord') AND e.object_key IS NULL
       AND e.status != 'not_required'
     ORDER BY CASE e.status WHEN 'processing' THEN 0 WHEN 'pending' THEN 1 WHEN 'retry_wait' THEN 1 WHEN 'quota_wait' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END,
       e.priority DESC, e.queue_position ASC, e.queued_at ASC`
  ));
  let waitingPosition = 0;
  const withEta = queueEta(rows, {
    nowAt: Date.now(),
    durationMs,
    concurrency: SCREENSHOT_CONCURRENCY,
    perMinute: SCREENSHOT_STARTS_PER_MINUTE,
  }).map((row, index) => ({
    ...row,
    position: row.status === "processing" ? null : ++waitingPosition,
    displayOrder: index + 1,
  }));
  const completed = await all<ScreenshotQueueRow>(env.DB.prepare(
    `SELECT e.*, t.label AS task_label, m.name AS monitor_name, m.taskon_id
     FROM evidence e
     LEFT JOIN monitor_tasks t ON t.id = e.task_id
     LEFT JOIN monitors m ON m.id = e.monitor_id
     WHERE e.kind IN ('baseline','final') AND e.platform IN ('x','telegram','discord') AND e.object_key IS NOT NULL
     ORDER BY e.completed_at DESC LIMIT 50`
  ));
  const completedCount = await one<{ count: number }>(env.DB.prepare(
    "SELECT COUNT(*) AS count FROM evidence WHERE kind IN ('baseline','final') AND platform IN ('x','telegram','discord') AND object_key IS NOT NULL"
  ));
  const lastRun = await one<Record<string, unknown>>(env.DB.prepare("SELECT * FROM screenshot_runs ORDER BY started_at DESC LIMIT 1"));
  const startOfUtcDay = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
  const usage = await one<{ total: number }>(env.DB.prepare("SELECT COALESCE(SUM(browser_ms), 0) AS total FROM screenshot_attempts WHERE finished_at >= ?").bind(startOfUtcDay));
  return {
    settings,
    queue: withEta,
    completed,
    summary: {
      paused: settings.paused,
      waiting: rows.filter((row) => ["pending", "retry_wait", "quota_wait"].includes(row.status)).length,
      processing: rows.filter((row) => row.status === "processing").length,
      pausedItems: rows.filter((row) => row.status === "paused").length,
      failed: rows.filter((row) => ["failed", "blocked"].includes(row.status)).length,
      completed: completedCount?.count ?? 0,
      todayBrowserMs: usage?.total ?? 0,
      freeDailyLimitMs: 600_000,
      guardDailyLimitMs: 590_000,
      concurrency: SCREENSHOT_CONCURRENCY,
      perMinute: SCREENSHOT_STARTS_PER_MINUTE,
      medianDurationMs: durationMs,
      lastRun,
      nextRunAt: nextIntervalAt(Date.now(), 5),
      cadence: "每 5 分钟恢复",
    },
  };
}

async function reorderScreenshotQueue(env: Env, body: Dict) {
  const requestedRevision = Number(body.revision);
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
  if (!Number.isInteger(requestedRevision) || !ids.length || new Set(ids).size !== ids.length) {
    return { error: "队列顺序无效", status: 400 };
  }
  const settings = await getScreenshotQueueSettings(env);
  if (settings.revision !== requestedRevision) return { error: "队列已变化，请重试", status: 409 };
  const rows = await all<{ id: string }>(env.DB.prepare(
    "SELECT id FROM evidence WHERE kind IN ('baseline','final') AND platform IN ('x','telegram','discord') AND object_key IS NULL AND status != 'processing' AND status != 'not_required'"
  ));
  const current = rows.map((row) => row.id).sort();
  const requested = [...ids].sort();
  if (current.length !== requested.length || current.some((id, index) => id !== requested[index])) {
    return { error: "队列已变化，请重试", status: 409 };
  }
  const statements = ids.map((id, index) => env.DB.prepare(
    "UPDATE evidence SET queue_position = ?, priority = 100 WHERE id = ? AND object_key IS NULL AND status != 'processing'"
  ).bind((index + 1) * 1000, id));
  if (statements.length) await env.DB.batch(statements);
  const nextSettings = await bumpScreenshotQueueRevision(env);
  return { data: { revision: nextSettings.revision }, status: 200 };
}

async function updateScreenshotQueueItem(env: Env, evidenceId: string, action: string) {
  const row = await one<ScreenshotQueueRow>(env.DB.prepare(
    "SELECT e.*, t.label AS task_label, m.name AS monitor_name, m.taskon_id FROM evidence e LEFT JOIN monitor_tasks t ON t.id = e.task_id LEFT JOIN monitors m ON m.id = e.monitor_id WHERE e.id = ? AND e.kind IN ('baseline','final') AND e.platform IN ('x','telegram','discord')"
  ).bind(evidenceId));
  if (!row || row.object_key) return { error: "截图任务不存在", status: 404, run: false };
  if (row.status === "processing" && action !== "prioritize") {
    return { error: "截图正在处理", status: 409, run: false };
  }
  const now = nowIso();
  if (action === "pause") {
    if (row.status === "processing") return { error: "已开始的截图不能暂停", status: 409, run: false };
    await env.DB.prepare("UPDATE evidence SET status = 'paused', paused_at = ?, next_attempt_at = NULL WHERE id = ?").bind(now, row.id).run();
  } else if (action === "resume") {
    if (row.status !== "paused") return { error: "任务未暂停", status: 409, run: false };
    await env.DB.prepare("UPDATE evidence SET status = 'pending', paused_at = NULL, next_attempt_at = NULL WHERE id = ?").bind(row.id).run();
  } else if (action === "retry") {
    if (!["failed", "blocked", "retry_wait", "quota_wait"].includes(row.status)) return { error: "当前状态无需重试", status: 409, run: false };
    await env.DB.prepare("UPDATE evidence SET status = 'pending', paused_at = NULL, next_attempt_at = NULL, attempt_count = 0, error_code = NULL WHERE id = ?").bind(row.id).run();
  } else if (action === "prioritize" || action === "run_now") {
    if (row.status === "processing") return { error: "截图已经开始", status: 409, run: false };
    const minimum = await one<{ value: number | null }>(env.DB.prepare("SELECT MIN(queue_position) AS value FROM evidence WHERE kind IN ('baseline','final') AND object_key IS NULL"));
    if (action === "run_now") {
      const settings = await getScreenshotQueueSettings(env);
      if (settings.paused) return { error: "截图队列已暂停", status: 409, run: false };
      await env.DB.prepare("UPDATE evidence SET status = 'pending', queue_position = ?, priority = 1000, paused_at = NULL, next_attempt_at = NULL, attempt_count = CASE WHEN status IN ('failed','blocked') THEN 0 ELSE attempt_count END, error_code = NULL WHERE id = ?")
        .bind((minimum?.value ?? 0) - 1, row.id).run();
    } else {
      await env.DB.prepare("UPDATE evidence SET queue_position = ?, priority = 500 WHERE id = ?").bind((minimum?.value ?? 0) - 1, row.id).run();
    }
  } else {
    return { error: "操作无效", status: 400, run: false };
  }
  await bumpScreenshotQueueRevision(env);
  return { data: { ok: true }, status: 200, run: action === "run_now" };
}

async function updateScreenshotQueueStatus(env: Env, paused: boolean) {
  const current = await getScreenshotQueueSettings(env);
  const next = { paused, revision: current.revision + 1, updatedAt: nowIso() };
  await saveScreenshotQueueSettings(env, next);
  return next;
}

async function monitorDetail(env: Env, monitorId: string) {
  const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId));
  if (!monitor) return null;
  const [globalPolicy, tasks, retiredTasks] = await Promise.all([
    getGlobalPolicy(env),
    all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND removed_at IS NULL ORDER BY CASE platform WHEN 'taskon' THEN 0 WHEN 'x' THEN 1 WHEN 'telegram' THEN 2 ELSE 3 END, label").bind(monitorId)),
    all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE monitor_id = ? AND removed_at IS NOT NULL ORDER BY removed_at DESC, label").bind(monitorId)),
  ]);
  const effectivePolicy = normalizePolicy(parseJson(monitor.policy_json, globalPolicy));
  const enriched: Array<TaskRow & Dict> = await Promise.all(tasks.map(async (task) => {
    const social = isSocialPlatform(task.platform);
    const [forecast, snapshotsRows, estimate, baselineOverride, firstObserved] = await Promise.all([
      one<Record<string, unknown>>(env.DB.prepare("SELECT * FROM forecasts WHERE task_id = ? ORDER BY generated_at DESC LIMIT 1").bind(task.id)),
      all<Record<string, unknown>>(env.DB.prepare("SELECT captured_at, value, precision, is_estimated FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at DESC LIMIT 48").bind(task.id)),
      social
        ? one<BaselineEstimateRow>(env.DB.prepare("SELECT * FROM baseline_estimates WHERE task_id = ? AND active = 1 ORDER BY generated_at DESC LIMIT 1").bind(task.id))
        : Promise.resolve(null),
      social
        ? one<BaselineOverrideRow>(env.DB.prepare("SELECT * FROM baseline_overrides WHERE task_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1").bind(task.id))
        : Promise.resolve(null),
      one<{ captured_at: string }>(env.DB.prepare("SELECT captured_at FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at ASC LIMIT 1").bind(task.id)),
    ]);
    const supportsGapMonitoring = isSocialPlatform(task.platform);
    const taskStartAt = Date.parse(task.tracking_start_at ?? monitor.start_at);
    const gapHours = supportsGapMonitoring
      ? Math.max(0, ((firstObserved ? Date.parse(firstObserved.captured_at) : Math.min(Date.now(), Date.parse(monitor.end_at))) - taskStartAt) / 3_600_000)
      : 0;
    const baselineEstimate = estimate
      ? { ...estimate, details: parseJson<Dict>(estimate.details_json, {}) }
      : null;
    const parsedForecast = forecast && (task.platform === "taskon" || task.goal_configured_at)
      ? { ...forecast, details: parseJson<Record<string, unknown>>(String(forecast.details_json ?? ""), {}) }
      : null;
    const capturedBaselineOnTime = task.baseline_value != null && task.baseline_at != null && Date.parse(task.baseline_at) - taskStartAt <= 2 * 3_600_000;
    const effectiveBaseline = isSocialPlatform(task.platform)
      ? baselineOverride?.value ?? baselineEstimate?.p50 ?? (capturedBaselineOnTime ? task.baseline_value : null)
      : null;
    const baselineSource = baselineOverride ? "manual" : baselineEstimate ? "estimated" : capturedBaselineOnTime ? "captured" : "missing";
    const growthRange = isSocialPlatform(task.platform) && task.current_value != null && effectiveBaseline != null
      ? baselineEstimate && !baselineOverride
        ? { low: task.current_value - baselineEstimate.p90, mid: task.current_value - baselineEstimate.p50, high: task.current_value - baselineEstimate.p10 }
        : { low: task.current_value - effectiveBaseline, mid: task.current_value - effectiveBaseline, high: task.current_value - effectiveBaseline }
      : null;
    const currentAgeHours = task.current_at ? Math.max(0, (Date.now() - Date.parse(task.current_at)) / 3_600_000) : null;
    return {
      ...task,
      goalConfigured: task.goal_configured_at != null,
      forecast: parsedForecast,
      snapshots: snapshotsRows.reverse(),
      baselineEstimate,
      baselineOverride,
      effectiveBaseline,
      baselineSource,
      growthMode: baselineSource === "estimated" ? "estimated" : "actual",
      growthRange,
      actualGrowth: growthRange?.mid ?? null,
      currentDataStatus: currentAgeHours == null ? "missing" : currentAgeHours > 2 ? "delayed" : "fresh",
      baselineGap: {
        hours: Math.round(gapHours * 10) / 10,
        status: baselineOverride ? "manual" : !supportsGapMonitoring || gapHours <= 2 ? "captured" : baselineEstimate ? "estimated" : "missing",
        firstObservedAt: firstObserved?.captured_at ?? null,
      },
    };
  }));
  const deliverySummary = summarizeDelivery(enriched);
  const [alertsRows, evidenceRowsRaw, extractionRows] = await Promise.all([
    all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM alerts WHERE monitor_id = ? AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 30").bind(monitorId)),
    all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM evidence WHERE monitor_id = ? AND platform IN ('x','telegram','discord') ORDER BY captured_at DESC LIMIT 100").bind(monitorId)),
    all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM extraction_audits WHERE monitor_id = ? ORDER BY created_at DESC LIMIT 200").bind(monitorId)),
  ]);
  const evidenceRows: Array<Record<string, unknown>> = evidenceRowsRaw.map((row) => ({
    ...row,
    extraction: extractionRows.find((item) => item.evidence_id === row.id) ?? null,
  } as Record<string, unknown>));
  const taskonTask = tasks.find((task) => task.platform === "taskon") ?? null;
  const enrichedTaskon = enriched.find((task) => task.platform === "taskon") ?? null;
  const primaryTask = deliverySummary.primaryTask
    ? enriched.find((task) => task.id === deliverySummary.primaryTask?.taskId) ?? null
    : null;
  const timelineSeries = await Promise.all(enriched.filter((item) => isSocialPlatform(item.platform)).map(async (task) => {
    const timelineRows = await all<{ captured_at: string; value: number; precision: string; source: string }>(env.DB.prepare(
      "SELECT captured_at, value, precision, source FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at DESC LIMIT 1000"
    ).bind(task.id));
    const baselineReference = task.effectiveBaseline == null ? null : Number(task.effectiveBaseline);
    const taskActual = baselineReference == null || !Number.isFinite(baselineReference)
      ? []
      : timelineRows.reverse().map((point) => ({ ...point, value: point.value - baselineReference }));
    const estimate = task.baselineEstimate as (BaselineEstimateRow & { details: Dict }) | null | undefined;
    const taskEstimated = Array.isArray(estimate?.details?.curve)
      ? (estimate.details.curve as Array<{ at: string; p10: number; p50: number; p90: number }>).map((point) => ({
          at: point.at,
          p10: point.p10 - estimate.p90,
          p50: point.p50 - estimate.p50,
          p90: point.p90 - estimate.p10,
        }))
      : [];
    const taskForecast = task.forecast as { details?: Dict } | null | undefined;
    return {
      taskId: task.id,
      label: task.label,
      platform: task.platform,
      metricType: task.metric_type,
      required: Boolean(task.required),
      goalConfigured: task.goal_configured_at != null,
      hardGoal: task.goal_configured_at ? Number(task.hard_goal) : null,
      operationalGoal: task.goal_configured_at ? Number(task.operational_goal) : null,
      actual: taskActual,
      estimated: taskEstimated,
      forecast: Array.isArray(taskForecast?.details?.trajectory) ? taskForecast.details.trajectory : [],
    };
  }));
  const primarySeries = timelineSeries.find((series) => series.taskId === primaryTask?.id) ?? null;
  const actual = primarySeries?.actual ?? [];
  const estimatedTimeline = primarySeries?.estimated ?? [];
  const [participationTimeline, interventionRows, taskChangeRows] = await Promise.all([
    taskonTask
      ? all<{ captured_at: string; value: number; precision: string; source: string }>(env.DB.prepare(
          "SELECT captured_at, value, precision, source FROM snapshots WHERE task_id = ? AND is_estimated = 0 ORDER BY captured_at DESC LIMIT 1000"
        ).bind(taskonTask.id)).then((rows) => rows.reverse())
      : Promise.resolve([]),
    all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM interventions WHERE monitor_id = ? ORDER BY happened_at DESC LIMIT 30").bind(monitorId)),
    all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM task_changes WHERE monitor_id = ? ORDER BY changed_at DESC LIMIT 100").bind(monitorId)),
  ]);
  const now = Date.now();
  const interventionsRows = interventionRows.map((row) => {
    const happenedAt = Date.parse(String(row.happened_at));
    const beforeDailyRate = dailyRate(actual, happenedAt - 86_400_000, happenedAt);
    const afterDailyRate = dailyRate(actual, happenedAt, Math.min(now, happenedAt + 86_400_000));
    const changePercent = beforeDailyRate != null && beforeDailyRate !== 0 && afterDailyRate != null
      ? Math.round(((afterDailyRate - beforeDailyRate) / Math.abs(beforeDailyRate)) * 100)
      : null;
    return {
      ...row,
      before: parseJson(String(row.before_json ?? ""), null),
      after: parseJson(String(row.after_json ?? ""), null),
      effect: { beforeDailyRate, afterDailyRate, changePercent, status: now - happenedAt >= 86_400_000 ? "complete" : "collecting" },
    };
  });
  const startOfUtcDay = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
  const baselineTotal = tasks.filter((task) => isSocialPlatform(task.platform)).length;
  const [browserUsage, pendingEvidence, baselineCompleted, baselineFailed] = await Promise.all([
    one<{ total: number }>(env.DB.prepare("SELECT COALESCE(SUM(browser_ms), 0) AS total FROM screenshot_attempts WHERE finished_at >= ?").bind(startOfUtcDay)),
    one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM evidence WHERE monitor_id = ? AND kind IN ('baseline','final') AND platform IN ('x','telegram','discord') AND object_key IS NULL AND status IN ('pending','processing','retry_wait','quota_wait')").bind(monitorId)),
    one<{ count: number }>(env.DB.prepare("SELECT COUNT(DISTINCT task_id) AS count FROM evidence WHERE monitor_id = ? AND kind = 'baseline' AND platform IN ('x','telegram','discord') AND object_key IS NOT NULL").bind(monitorId)),
    one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM evidence WHERE monitor_id = ? AND kind = 'baseline' AND platform IN ('x','telegram','discord') AND object_key IS NULL AND status IN ('failed','blocked')").bind(monitorId)),
  ]);
  const latestEvidence = evidenceRows.find((row) => isSocialPlatform(String(row["platform"])) && row["kind"] === "baseline") ?? null;
  const primaryForecast = primaryTask?.forecast as { details?: Dict } | null | undefined;
  const participantForecast = enrichedTaskon?.forecast as (Record<string, unknown> & { details?: Dict }) | null | undefined;
  return {
    ...monitor,
    policy: effectivePolicy,
    tasks: enriched,
    retiredTasks,
    taskChanges: taskChangeRows.map((row) => ({
      ...row,
      before: parseJson(String(row.before_json ?? ""), null),
      after: parseJson(String(row.after_json ?? ""), null),
    })),
    alerts: alertsRows.filter((alert) => !(alert.task_id === taskonTask?.id && ["forecast_risk", "baseline_gap"].includes(String(alert.code)))),
    evidence: evidenceRows,
    interventions: interventionsRows,
    participationSummary: {
      current: taskonTask?.current_value ?? null,
      firstObserved: taskonTask?.baseline_value ?? null,
      changeSinceMonitoring: taskonTask?.current_value != null && taskonTask.baseline_value != null ? taskonTask.current_value - taskonTask.baseline_value : null,
      updatedAt: taskonTask?.current_at ?? null,
      forecast: participantForecast ? {
        p10: Number(participantForecast.p10 ?? 0),
        p50: Number(participantForecast.p50 ?? 0),
        p90: Number(participantForecast.p90 ?? 0),
        probability: participantForecast.probability == null ? null : Number(participantForecast.probability),
        trajectory: Array.isArray(participantForecast.details?.trajectory) ? participantForecast.details.trajectory : [],
      } : null,
    },
    deliverySummary,
    timeline: {
      series: timelineSeries,
      actual,
      estimated: estimatedTimeline,
      forecast: Array.isArray(primaryForecast?.details?.trajectory) ? primaryForecast.details.trajectory : [],
      hardGoal: Number(primaryTask?.hard_goal ?? monitor.base_goal),
      operationalGoal: Number(primaryTask?.operational_goal ?? monitor.base_goal),
      taskId: primaryTask?.id ?? null,
      label: primaryTask?.label ?? null,
      platform: primaryTask?.platform ?? null,
      participation: participationTimeline,
      participationForecast: Array.isArray(participantForecast?.details?.trajectory) ? participantForecast.details.trajectory : [],
    },
    capture: {
      configured: captureConfigured(env),
      todayBrowserMs: browserUsage?.total ?? 0,
      freeDailyLimitMs: 600_000,
      pending: pendingEvidence?.count ?? 0,
      baselineTotal,
      baselineCompleted: baselineCompleted?.count ?? 0,
      baselineFailed: baselineFailed?.count ?? 0,
      lastStatus: latestEvidence?.["status"] ?? null,
    },
  };
}

async function dashboard(env: Env) {
  await bootstrap(env);
  const deliveryBackfill = await one<{ value_json: string }>(env.DB.prepare("SELECT value_json FROM settings WHERE key = 'delivery_logic_v3_backfill'"));
  if (!deliveryBackfill) {
    const rows = await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE deletion_status IS NULL OR deletion_status != 'deleting'"));
    for (const row of rows) await recalculateMonitor(env, row);
    await env.DB.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('delivery_logic_v3_backfill', ?, ?)")
      .bind(JSON.stringify({ completedAt: nowIso(), version: 3 }), nowIso()).run();
  }
  const allMonitorRows = await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors ORDER BY end_at ASC"));
  const monitorRows = allMonitorRows.filter((row) => !row.archived_at && row.deletion_status !== "deleting");
  const archivedRows = allMonitorRows.filter((row) => Boolean(row.archived_at) || row.deletion_status === "deleting");
  const [monitorDetails, archivedMonitors, globalPolicy, stats, cpa, model, lastRun, screenshots, archiveRows] = await Promise.all([
    Promise.all(monitorRows.map((monitor) => monitorDetail(env, monitor.id))),
    Promise.all(archivedRows.map((monitor) => monitorDetail(env, monitor.id))),
    getGlobalPolicy(env),
    one<{ total: number; complete_curves: number; complete_campaigns: number }>(env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN curve_coverage >= 0.8 THEN 1 ELSE 0 END) AS complete_curves, SUM(CASE WHEN curve_coverage >= 0.8 THEN 1 ELSE 0 END) AS complete_campaigns FROM historical_campaigns")),
    one<{ avg: number }>(env.DB.prepare("SELECT AVG(budget_usd / participants) AS avg FROM historical_campaigns WHERE participants > 0")),
    one<Record<string, unknown>>(env.DB.prepare("SELECT * FROM model_versions WHERE status = 'active' ORDER BY created_at DESC LIMIT 1")),
    one<Record<string, unknown>>(env.DB.prepare("SELECT * FROM ingestion_runs ORDER BY started_at DESC LIMIT 1")),
    screenshotQueueDetail(env),
    all<ArchiveRow>(env.DB.prepare("SELECT * FROM archives ORDER BY created_at DESC LIMIT 120")),
  ]);
  const dataScheduler = {
    lastRunAt: lastRun?.started_at ?? monitorRows.map((row) => row.last_run_at).filter(Boolean).sort().at(-1) ?? null,
    nextRunAt: nextHourAt(),
    cadence: "每小时第 5 分钟",
  };
  return {
    monitors: monitorDetails,
    archivedMonitors,
    archives: archiveRows,
    settings: { targetPolicy: globalPolicy },
    learning: { historicalSamples: stats?.total ?? 0, completeCurves: stats?.complete_curves ?? 0, completeCampaigns: stats?.complete_campaigns ?? 0, upgradeThreshold: 20, averageCpa: cpa?.avg ?? null, model, lastRun },
    screenshots,
    scheduler: {
      data: dataScheduler,
      screenshots: {
        lastRunAt: screenshots.summary.lastRun?.started_at ?? null,
        nextRunAt: screenshots.summary.nextRunAt,
        cadence: screenshots.summary.cadence,
        paused: screenshots.summary.paused,
      },
      ...dataScheduler,
    },
  };
}

function archiveTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => ({ ...result, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function archiveDateKey(value = new Date()) {
  return new Date(value.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

function archiveClockKey(value = new Date()) {
  return new Date(value.getTime() + 8 * 3_600_000).toISOString().slice(11, 16).replace(":", "");
}

function safeArchiveName(value: string) {
  return value.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fff]/g, "-").replace(/-+/g, "-").slice(0, 80);
}

async function archiveSourceData(env: Env, monitorId: string | null) {
  const monitorsRows = monitorId
    ? await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId))
    : await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors ORDER BY created_at"));
  const monitorIds = new Set(monitorsRows.map((row) => row.id));
  const filter = <T extends { monitor_id?: string | null }>(rows: T[]) => rows.filter((row) => row.monitor_id && monitorIds.has(row.monitor_id));
  const tasksRows = filter(await all<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks ORDER BY monitor_id, platform, label")));
  const taskIds = new Set(tasksRows.map((row) => row.id));
  const socialTaskIds = new Set(tasksRows.filter((row) => isSocialPlatform(row.platform)).map((row) => row.id));
  const snapshotsRows = (await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM snapshots ORDER BY captured_at"))).filter((row) => taskIds.has(String(row.task_id ?? "")));
  const forecastsRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM forecasts ORDER BY generated_at")))
    .filter((row) => socialTaskIds.has(String(row.task_id ?? "")));
  const alertsRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM alerts ORDER BY created_at")))
    .filter((row) => !row.task_id || socialTaskIds.has(String(row.task_id)));
  const interventionRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM interventions ORDER BY happened_at")));
  const evidenceRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM evidence WHERE platform IN ('x','telegram','discord') ORDER BY captured_at")));
  const extractionRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM extraction_audits ORDER BY created_at")))
    .filter((row) => socialTaskIds.has(String(row.task_id ?? "")));
  const estimateRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM baseline_estimates ORDER BY generated_at")));
  const baselineOverrideRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM baseline_overrides ORDER BY created_at")));
  const taskChangeRows = filter(await all<Record<string, unknown>>(env.DB.prepare("SELECT * FROM task_changes ORDER BY changed_at")));
  return { monitorsRows, tasksRows, snapshotsRows, forecastsRows, alertsRows, interventionRows, evidenceRows, extractionRows, estimateRows, baselineOverrideRows, taskChangeRows };
}

function rowsForWorkbook(source: Awaited<ReturnType<typeof archiveSourceData>>, evidencePaths: Map<string, string>) {
  const taskonByMonitor = new Map(source.tasksRows.filter((task) => task.platform === "taskon").map((task) => [task.monitor_id, task]));
  const socialTasks = source.tasksRows.filter((task) => isSocialPlatform(task.platform));
  const estimateByTask = new Map(source.estimateRows.filter((row) => Boolean(row.active)).map((row) => [String(row.task_id), row]));
  const overrideByTask = new Map(source.baselineOverrideRows.filter((row) => Boolean(row.active)).map((row) => [String(row.task_id), row]));
  const latestForecast = new Map<string, Record<string, unknown>>();
  for (const row of source.forecastsRows) latestForecast.set(String(row.task_id), row);
  return [
    {
      name: "活动汇总",
      rows: [["活动ID", "Taskon ID", "活动", "状态", "归档时间（上海）", "开始时间（上海）", "结束时间（上海）", "参与人数", "社媒任务数", "最后更新（上海）", "开始时间 UTC", "结束时间 UTC"], ...source.monitorsRows.map((monitor) => [
        monitor.id, monitor.taskon_id, monitor.name, monitor.status, archiveTime(monitor.archived_at), archiveTime(monitor.start_at), archiveTime(monitor.end_at),
        taskonByMonitor.get(monitor.id)?.current_value ?? null, socialTasks.filter((task) => task.monitor_id === monitor.id && !task.removed_at).length,
        archiveTime(monitor.last_run_at), monitor.start_at, monitor.end_at,
      ])],
    },
    {
      name: "社媒任务",
      rows: [["活动ID", "任务ID", "平台", "指标", "任务", "状态", "追踪起点（上海）", "移除时间（上海）", "必做", "严格新增", "目标状态", "目标设置时间（上海）", "截图基线", "有效基线", "基线来源", "当前总量", "净增长", "硬标准", "硬标准缺口", "运营目标", "运营目标缺口", "预测状态", "数据时间（上海）", "来源"], ...socialTasks.map((task) => {
        const estimate = estimateByTask.get(task.id);
        const override = overrideByTask.get(task.id);
        const baseline = Number(override?.value ?? estimate?.p50 ?? task.baseline_value);
        const hasData = (override?.value ?? estimate?.p50 ?? task.baseline_value) != null && task.current_value != null;
        const growth = hasData ? Number(task.current_value) - baseline : null;
        const baselineSource = override ? "人工填写" : estimate ? "系统估算" : task.baseline_value != null ? "自动采集" : "缺失";
        const forecast = latestForecast.get(task.id);
        return [task.monitor_id, task.id, task.platform, task.metric_type, task.label, task.removed_at ? "已移除" : "监控中", archiveTime(task.tracking_start_at), archiveTime(task.removed_at), Boolean(task.required), Boolean(task.strict_new), task.goal_configured_at ? "已设置" : "待设置", archiveTime(task.goal_configured_at), task.baseline_value,
          hasData ? baseline : null, baselineSource, task.current_value, growth, task.hard_goal, growth == null ? null : Math.max(0, task.hard_goal - growth),
          task.operational_goal, growth == null ? null : Math.max(0, task.operational_goal - growth), forecast?.status ?? "data_missing",
          archiveTime(task.current_at), task.source_url];
      })],
    },
    {
      name: "任务变更",
      rows: [["活动ID", "任务ID", "Taskon任务ID", "变更类型", "变更时间（上海）", "变更时间 UTC", "变更前", "变更后"], ...source.taskChangeRows.map((row) => [row.monitor_id, row.task_id, row.external_id, row.change_type, archiveTime(String(row.changed_at)), row.changed_at, row.before_json, row.after_json])],
    },
    {
      name: "小时数据",
      rows: [["活动ID", "任务ID", "采集时间（上海）", "采集时间 UTC", "指标", "数值", "来源", "精度", "是否估算", "原始文本"], ...source.snapshotsRows.map((row) => [row.monitor_id, row.task_id, archiveTime(String(row.captured_at)), row.captured_at, row.metric_type, row.value, row.source, row.precision, Boolean(row.is_estimated), row.raw_text])],
    },
    {
      name: "预测",
      rows: [["活动ID", "任务ID", "生成时间（上海）", "生成时间 UTC", "状态", "P10", "P50", "P90", "达标概率", "6小时速度", "24小时速度", "硬标准所需速度", "运营目标所需速度", "置信度", "模型", "策略版本"], ...source.forecastsRows.map((row) => [row.monitor_id, row.task_id, archiveTime(String(row.generated_at)), row.generated_at, row.status, row.p10, row.p50, row.p90, row.probability, row.rate_6h, row.rate_24h, row.required_hard_rate, row.required_operational_rate, row.confidence, row.model_version, row.policy_version])],
    },
    {
      name: "预警",
      rows: [["活动ID", "任务ID", "代码", "级别", "信息", "创建时间（上海）", "创建时间 UTC", "解除时间（上海）", "解除时间 UTC"], ...source.alertsRows.map((row) => [row.monitor_id, row.task_id, row.code, row.severity, row.message, archiveTime(String(row.created_at)), row.created_at, archiveTime(row.resolved_at as string | null), row.resolved_at])],
    },
    {
      name: "运营措施",
      rows: [["活动ID", "措施ID", "类型", "发生时间（上海）", "发生时间 UTC", "成本 USD", "修改前", "修改后", "备注"], ...source.interventionRows.map((row) => [row.monitor_id, row.id, row.kind, archiveTime(String(row.happened_at)), row.happened_at, row.cost_usd, row.before_json, row.after_json, row.notes])],
    },
    {
      name: "基线修订",
      rows: [["活动ID", "任务ID", "版本ID", "开始人数", "对应时间（上海）", "对应时间 UTC", "来源", "原因", "证据ID", "当前版本", "创建时间（上海）", "创建时间 UTC", "恢复自版本"], ...source.baselineOverrideRows.map((row) => [row.monitor_id, row.task_id, row.id, row.value, archiveTime(String(row.effective_at)), row.effective_at, row.source, row.reason, row.evidence_id, Boolean(row.active), archiveTime(String(row.created_at)), row.created_at, row.restored_from_id])],
    },
    {
      name: "基线估算",
      rows: [["活动ID", "任务ID", "估算ID", "P10", "P50", "P90", "缺口小时", "方法", "置信度", "模型", "当前版本", "生成时间（上海）", "生成时间 UTC"], ...source.estimateRows.map((row) => [row.monitor_id, row.task_id, row.id, row.p10, row.p50, row.p90, row.gap_hours, row.method, row.confidence, row.model_version, Boolean(row.active), archiveTime(String(row.generated_at)), row.generated_at])],
    },
    {
      name: "证据索引",
      rows: [["活动ID", "任务ID", "证据ID", "平台", "类型", "截图时间（上海）", "截图时间 UTC", "状态", "解析值", "精度", "SHA-256", "离线文件", "来源"], ...source.evidenceRows.map((row) => [row.monitor_id, row.task_id, row.id, row.platform, row.kind, archiveTime(String(row.completed_at ?? row.captured_at)), row.completed_at ?? row.captured_at, row.status, row.parsed_value, row.precision, row.checksum, evidencePaths.get(String(row.id)) ?? "文件缺失", row.source_url])],
    },
    {
      name: "AI提取记录",
      rows: [["活动ID", "任务ID", "证据ID", "服务", "模型", "状态", "置信度", "提取值", "提取时间（上海）", "提取时间 UTC", "创建时间（上海）", "创建时间 UTC", "审核时间（上海）"], ...source.extractionRows.map((row) => [row.monitor_id, row.task_id, row.evidence_id, row.provider, row.model, row.status, row.confidence, row.extracted_value, archiveTime(row.extracted_at as string | null), row.extracted_at, archiveTime(String(row.created_at)), row.created_at, archiveTime(row.reviewed_at as string | null)])],
    },
  ];
}

async function generateArchive(env: Env, monitorId: string | null, kind: string) {
  if (!env.EVIDENCE) throw new Error("存档存储不可用");
  const source = await archiveSourceData(env, monitorId);
  if (monitorId && !source.monitorsRows.length) throw new Error("活动不存在");
  const archiveId = crypto.randomUUID();
  const createdAt = nowIso();
  const dateKey = archiveDateKey(new Date(createdAt));
  const clockKey = archiveClockKey(new Date(createdAt));
  const monitorName = monitorId ? source.monitorsRows[0].name : null;
  const label = monitorName ? safeArchiveName(monitorName) : "all";
  const fileName = monitorId
    ? `taskon-pulse-${label}-${dateKey}-${clockKey}.zip`
    : `taskon-pulse-backup-${dateKey.replaceAll("-", "")}-${clockKey}.zip`;
  const expiresAt = kind === "deletion" ? new Date(Date.now() + 7 * 86_400_000).toISOString() : null;
  await env.DB.prepare("INSERT INTO archives (id, monitor_id, monitor_name, scope, kind, file_name, status, data_cutoff_at, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 'generating', ?, ?, ?)")
    .bind(archiveId, monitorId, monitorName, monitorId ? "monitor" : "all", kind, fileName, createdAt, expiresAt, createdAt).run();
  try {
    const evidencePaths = new Map<string, string>();
    const packageFiles: Array<{ name: string; data: Uint8Array | ArrayBuffer | string }> = [];
    const fileChecksums: Array<{ path: string; sha256: string; size: number }> = [];
    for (const row of source.evidenceRows) {
      const objectKey = String(row.object_key ?? "");
      if (!objectKey) continue;
      const object = await env.EVIDENCE.get(objectKey);
      if (!object) continue;
      const data = await object.arrayBuffer();
      const extension = objectKey.split(".").at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
      const path = `evidence/${row.monitor_id}/${row.platform}/${row.id}.${extension}`;
      evidencePaths.set(String(row.id), path);
      packageFiles.push({ name: path, data });
      fileChecksums.push({ path, sha256: String(row.checksum || await sha256Hex(data)), size: data.byteLength });
    }
    const workbook = buildWorkbook(rowsForWorkbook(source, evidencePaths));
    packageFiles.unshift({ name: "taskon-pulse.xlsx", data: workbook });
    fileChecksums.unshift({ path: "taskon-pulse.xlsx", sha256: await sha256Hex(workbook), size: workbook.byteLength });
    const manifest = {
      schemaVersion: 1,
      archiveId,
      scope: monitorId ? "monitor" : "all",
      monitorId,
      generatedAtUtc: createdAt,
      generatedAtShanghai: archiveTime(createdAt),
      counts: {
        monitors: source.monitorsRows.length, tasks: source.tasksRows.length, snapshots: source.snapshotsRows.length,
        forecasts: source.forecastsRows.length, alerts: source.alertsRows.length, interventions: source.interventionRows.length,
        evidence: source.evidenceRows.length, aiExtractions: source.extractionRows.length, baselineOverrides: source.baselineOverrideRows.length, baselineEstimates: source.estimateRows.length, taskChanges: source.taskChangeRows.length,
      },
      files: fileChecksums,
    };
    const checksumText = fileChecksums.map((file) => `${file.sha256}  ${file.path}`).join("\n") + "\n";
    packageFiles.push({ name: "manifest.json", data: JSON.stringify(manifest, null, 2) });
    packageFiles.push({ name: "checksums.sha256", data: checksumText });
    const archiveBytes = zipFiles(packageFiles);
    const objectKey = `archives/${dateKey.slice(0, 7)}/${archiveId}/${fileName}`;
    const checksum = await sha256Hex(archiveBytes);
    await env.EVIDENCE.put(objectKey, archiveBytes, { httpMetadata: { contentType: "application/zip" }, customMetadata: { checksum, scope: monitorId ? "monitor" : "all" } });
    await env.DB.prepare("UPDATE archives SET object_key = ?, status = 'ready', generated_at = ?, size_bytes = ?, checksum = ? WHERE id = ?")
      .bind(objectKey, nowIso(), archiveBytes.byteLength, checksum, archiveId).run();
    return await one<ArchiveRow>(env.DB.prepare("SELECT * FROM archives WHERE id = ?").bind(archiveId));
  } catch (error) {
    await env.DB.prepare("UPDATE archives SET status = 'failed', error = ? WHERE id = ?")
      .bind(error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500), archiveId).run();
    throw error;
  }
}

async function cleanupArchives(env: Env) {
  if (!env.EVIDENCE) return;
  const daily = await all<ArchiveRow>(env.DB.prepare("SELECT * FROM archives WHERE scope = 'all' AND kind = 'daily' AND status = 'ready' ORDER BY generated_at DESC"));
  const monthly = await all<ArchiveRow>(env.DB.prepare("SELECT * FROM archives WHERE scope = 'all' AND kind = 'monthly' AND status = 'ready' ORDER BY generated_at DESC"));
  const expired = await all<ArchiveRow>(env.DB.prepare("SELECT * FROM archives WHERE expires_at IS NOT NULL AND expires_at <= ?").bind(nowIso()));
  const remove = [...daily.slice(90), ...monthly.slice(12), ...expired];
  for (const row of remove) {
    if (row.object_key) await env.EVIDENCE.delete(row.object_key);
    await env.DB.prepare("DELETE FROM archives WHERE id = ?").bind(row.id).run();
  }
}

async function setMonitorArchived(env: Env, monitorId: string, archived: boolean) {
  const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId));
  if (!monitor) throw new Error("监控不存在");
  const now = nowIso();
  if (archived) {
    await env.DB.batch([
      env.DB.prepare("UPDATE monitors SET archived_at = ?, archived_reason = 'manual', next_run_at = NULL, updated_at = ? WHERE id = ?").bind(now, now, monitor.id),
      env.DB.prepare("UPDATE evidence SET status = 'paused', paused_at = ?, error_code = 'monitor_archived' WHERE monitor_id = ? AND object_key IS NULL AND status IN ('pending','retry_wait','quota_wait','blocked','failed')").bind(now, monitor.id),
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare("UPDATE monitors SET archived_at = NULL, archived_reason = NULL, next_run_at = CASE WHEN status = 'active' THEN ? ELSE NULL END, updated_at = ? WHERE id = ?").bind(nextHourAt(), now, monitor.id),
      env.DB.prepare("UPDATE evidence SET status = 'pending', paused_at = NULL, error_code = NULL WHERE monitor_id = ? AND object_key IS NULL AND status = 'paused' AND error_code = 'monitor_archived'").bind(monitor.id),
    ]);
    const restored = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitor.id));
    if (restored?.status === "active" && Date.parse(restored.end_at) > Date.now()) await refreshMonitor(env, monitor.id, "restore");
  }
  return await monitorDetail(env, monitor.id);
}

async function deleteMonitorData(env: Env, monitor: MonitorRow, archive: ArchiveRow, jobId: string) {
  try {
    await env.DB.prepare("UPDATE deletion_jobs SET status = 'running', started_at = ? WHERE id = ?").bind(nowIso(), jobId).run();
    const objects = await all<{ object_key: string | null }>(env.DB.prepare("SELECT object_key FROM evidence WHERE monitor_id = ? AND object_key IS NOT NULL").bind(monitor.id));
    if (env.EVIDENCE) {
      const keys = objects.map((row) => row.object_key).filter((key): key is string => Boolean(key));
      for (let index = 0; index < keys.length; index += 1000) await env.EVIDENCE.delete(keys.slice(index, index + 1000));
    }
    await env.DB.prepare("DELETE FROM monitors WHERE id = ?").bind(monitor.id).run();
    await env.DB.prepare("UPDATE deletion_jobs SET status = 'complete', finished_at = ? WHERE id = ?").bind(nowIso(), jobId).run();
    await env.DB.prepare("UPDATE archives SET monitor_id = NULL, monitor_name = ?, expires_at = COALESCE(expires_at, ?) WHERE id = ?")
      .bind(monitor.name, new Date(Date.now() + 7 * 86_400_000).toISOString(), archive.id).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await env.DB.prepare("UPDATE deletion_jobs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?").bind(nowIso(), message.slice(0, 500), jobId).run();
    await env.DB.prepare("UPDATE monitors SET deletion_status = 'failed', updated_at = ? WHERE id = ?").bind(nowIso(), monitor.id).run();
  }
}

async function updatePolicy(env: Env, monitorId: string | null, body: Dict) {
  const current = monitorId
    ? normalizePolicy(parseJson((await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId)))?.policy_json, await getGlobalPolicy(env)))
    : await getGlobalPolicy(env);
  const policy = normalizePolicy({ ...current, ...body, version: current.version + 1, effectiveAt: nowIso() });
  if (monitorId) {
    await env.DB.prepare("UPDATE monitors SET policy_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(policy), nowIso(), monitorId).run();
    const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId));
    if (monitor) await recalculateMonitor(env, monitor);
  } else {
    await env.DB.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'target_policy'").bind(JSON.stringify(policy), nowIso()).run();
    const monitorRows = await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE policy_json IS NULL"));
    for (const monitor of monitorRows) await recalculateMonitor(env, monitor);
  }
  return policy;
}

async function updateTaskTarget(env: Env, monitorId: string, taskId: string, body: Dict) {
  const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId));
  if (!monitor) return { error: "监控不存在", status: 404 };
  if (monitor.archived_at || monitor.deletion_status || !["active", "paused"].includes(monitor.status)) {
    return { error: "当前活动目标只读", status: 409 };
  }
  const task = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE id = ? AND monitor_id = ?").bind(taskId, monitorId));
  if (!task) return { error: "任务不存在", status: 404 };
  if (task.removed_at) return { error: "任务已从 Taskon 移除，不能修改目标", status: 409 };
  if (!isSocialPlatform(task.platform)) return { error: "Taskon 参与人数不设置社媒目标", status: 409 };
  const hardGoal = Number(body.hardGoal);
  if (!Number.isInteger(hardGoal) || hardGoal <= 0) return { error: "请输入有效的正整数目标", status: 400 };
  if (task.goal_configured_at && task.hard_goal === hardGoal) return { data: await monitorDetail(env, monitorId), status: 200 };

  const policy = normalizePolicy(parseJson(monitor.policy_json, await getGlobalPolicy(env)));
  const goals = goalsForTask(hardGoal, task.platform, policy);
  const changedAt = nowIso();
  await env.DB.batch([
    env.DB.prepare("UPDATE monitor_tasks SET hard_goal = ?, operational_goal = ?, goal_configured_at = ? WHERE id = ?")
      .bind(goals.hardGoal, goals.operationalGoal, changedAt, task.id),
    env.DB.prepare("UPDATE monitors SET updated_at = ? WHERE id = ?").bind(changedAt, monitor.id),
    env.DB.prepare("INSERT INTO task_changes (id, monitor_id, task_id, external_id, change_type, changed_at, before_json, after_json) VALUES (?, ?, ?, ?, 'target_updated', ?, ?, ?)")
      .bind(
        crypto.randomUUID(), monitor.id, task.id, task.external_id, changedAt,
        JSON.stringify({ hardGoal: task.goal_configured_at ? task.hard_goal : null, operationalGoal: task.goal_configured_at ? task.operational_goal : null, goalConfiguredAt: task.goal_configured_at }),
        JSON.stringify({ hardGoal: goals.hardGoal, operationalGoal: goals.operationalGoal, goalConfiguredAt: changedAt }),
      ),
  ]);
  await recalculateMonitor(env, { ...monitor, updated_at: changedAt });
  return { data: await monitorDetail(env, monitorId), status: 200 };
}

async function saveBaselineOverride(env: Env, monitorId: string, taskId: string, body: Dict, restoredFromId: string | null = null) {
  const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitorId));
  const task = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE id = ? AND monitor_id = ?").bind(taskId, monitorId));
  if (!monitor || !task) return { error: "任务不存在", status: 404 };
  if (task.removed_at) return { error: "任务已从 Taskon 移除，不能修改当前基线", status: 409 };
  if (!isSocialPlatform(task.platform)) return { error: "Taskon 参与人数不需要社媒基线", status: 409 };
  const value = Number(body.value);
  if (!Number.isFinite(value) || value < 0) return { error: "请输入有效的开始人数", status: 400 };
  const effectiveAt = String(body.effectiveAt ?? task.tracking_start_at ?? monitor.start_at);
  if (!Number.isFinite(Date.parse(effectiveAt))) return { error: "数据时间无效", status: 400 };
  const evidenceId = body.evidenceId ? String(body.evidenceId) : null;
  if (evidenceId) {
    const linkedEvidence = await one<{ id: string }>(env.DB.prepare("SELECT id FROM evidence WHERE id = ? AND task_id = ? AND object_key IS NOT NULL").bind(evidenceId, task.id));
    if (!linkedEvidence) return { error: "基线截图不存在", status: 400 };
  }
  const now = nowIso();
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("UPDATE baseline_overrides SET active = 0 WHERE task_id = ? AND active = 1").bind(task.id),
    env.DB.prepare("INSERT INTO baseline_overrides (id, monitor_id, task_id, value, effective_at, reason, evidence_id, source, restored_from_id, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)")
      .bind(id, monitor.id, task.id, Math.round(value), effectiveAt, String(body.reason ?? "").trim().slice(0, 500) || null, evidenceId, restoredFromId ? "restored" : "manual", restoredFromId, now),
    env.DB.prepare("UPDATE baseline_estimates SET active = 0 WHERE task_id = ?").bind(task.id),
    env.DB.prepare("DELETE FROM snapshots WHERE task_id = ? AND is_estimated = 1 AND source = 'baseline_gap_estimate'").bind(task.id),
    env.DB.prepare("UPDATE alerts SET resolved_at = ? WHERE task_id = ? AND code = 'baseline_gap' AND resolved_at IS NULL").bind(now, task.id),
  ]);
  await recalculateMonitor(env, monitor);
  return { data: await monitorDetail(env, monitor.id), status: 200 };
}

async function baselineHistory(env: Env, monitorId: string, taskId: string) {
  const task = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE id = ? AND monitor_id = ?").bind(taskId, monitorId));
  if (!task || !isSocialPlatform(task.platform)) return null;
  const overrides = await all<BaselineOverrideRow>(env.DB.prepare("SELECT * FROM baseline_overrides WHERE task_id = ? ORDER BY created_at DESC").bind(task.id));
  const estimates = await all<BaselineEstimateRow>(env.DB.prepare("SELECT * FROM baseline_estimates WHERE task_id = ? ORDER BY generated_at DESC LIMIT 20").bind(task.id));
  return {
    taskId: task.id,
    captured: task.baseline_value == null ? null : { value: task.baseline_value, effectiveAt: task.baseline_at, precision: task.precision },
    overrides,
    estimates: estimates.map((row) => ({ ...row, details: parseJson<Dict>(row.details_json, {}) })),
  };
}

async function handleApi(request: Request, env: Env, ctx: ExecutionContext) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  try {
    if (url.pathname.startsWith("/api/internal/")) {
      const schedulerSecret = request.headers.get("x-taskon-pulse-scheduler");
      if (!env.SCHEDULER_SECRET || schedulerSecret !== env.SCHEDULER_SECRET) {
        return json({ error: "未授权" }, { status: 401 });
      }
      if (url.pathname === "/api/internal/screenshots/run" && method === "POST") {
        await bootstrap(env);
        return json(await processEvidenceQueue(env, 3, null, "cloud_cron"));
      }
      if (url.pathname === "/api/internal/scheduled" && method === "POST") {
        const body = await request.json() as Dict;
        const cron = String(body.cron ?? "");
        const allowed = new Set(["5 * * * *", "15 */6 * * *", "30 19 * * 0", "30 18 * * *"]);
        if (!allowed.has(cron)) return json({ error: "任务无效" }, { status: 400 });
        await scheduledRun({ cron } as ScheduledController, env);
        return json({ ok: true, cron });
      }
      return json({ error: "API 不存在" }, { status: 404 });
    }
    if (url.pathname === "/api/dashboard" && method === "GET") return json(await dashboard(env));
    if (url.pathname === "/api/monitors" && method === "GET") {
      await bootstrap(env);
      const status = url.searchParams.get("status") ?? "active";
      const rows = await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors ORDER BY end_at ASC"));
      const selectedRows = status === "archived"
        ? rows.filter((row) => Boolean(row.archived_at))
        : status === "completed"
          ? rows.filter((row) => row.status === "completed")
          : rows.filter((row) => !row.archived_at && row.status !== "completed");
      const details = [];
      for (const row of selectedRows) details.push(await monitorDetail(env, row.id));
      return json(details);
    }
    if (url.pathname === "/api/archives" && method === "GET") {
      await bootstrap(env);
      return json(await all<ArchiveRow>(env.DB.prepare("SELECT * FROM archives ORDER BY created_at DESC LIMIT 120")));
    }
    if (url.pathname === "/api/archives" && method === "POST") {
      await bootstrap(env);
      const body = await request.json() as Dict;
      const monitorId = body.monitorId ? String(body.monitorId) : null;
      return json(await generateArchive(env, monitorId, monitorId ? "deletion" : "manual"), { status: 201 });
    }
    const archiveDownloadMatch = url.pathname.match(/^\/api\/archives\/([^/]+)\/download$/);
    if (archiveDownloadMatch && method === "GET") {
      const row = await one<ArchiveRow>(env.DB.prepare("SELECT * FROM archives WHERE id = ?").bind(decodeURIComponent(archiveDownloadMatch[1])));
      if (!row?.object_key || row.status !== "ready" || !env.EVIDENCE) return json({ error: "存档尚未生成" }, { status: 404 });
      const object = await env.EVIDENCE.get(row.object_key);
      if (!object) return json({ error: "存档文件不存在" }, { status: 404 });
      await env.DB.prepare("UPDATE archives SET downloaded_at = ? WHERE id = ?").bind(nowIso(), row.id).run();
      return new Response(object.body, { headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
        "cache-control": "private, no-store",
        "x-archive-sha256": row.checksum ?? "",
      } });
    }
    if (url.pathname === "/api/screenshots/queue" && method === "GET") {
      await bootstrap(env);
      return json(await screenshotQueueDetail(env));
    }
    if (url.pathname === "/api/screenshots/queue/order" && method === "PUT") {
      await bootstrap(env);
      const result = await reorderScreenshotQueue(env, await request.json() as Dict);
      return result.data ? json(result.data, { status: result.status }) : json({ error: result.error }, { status: result.status });
    }
    if (url.pathname === "/api/screenshots/queue/status" && method === "PATCH") {
      await bootstrap(env);
      const body = await request.json() as Dict;
      if (typeof body.paused !== "boolean") return json({ error: "状态无效" }, { status: 400 });
      const settings = await updateScreenshotQueueStatus(env, body.paused);
      if (!body.paused) ctx.waitUntil(processEvidenceQueue(env, 6, null, "resume"));
      return json(settings);
    }
    if (url.pathname === "/api/monitors/preview" && method === "POST") {
      const body = await request.json() as Dict;
      return json(await previewMonitor(String(body.url ?? body.taskonUrl ?? "")));
    }
    if (url.pathname === "/api/monitors" && method === "POST") {
      await bootstrap(env);
      const body = await request.json() as Dict;
      const taskGoals = body.taskGoals && typeof body.taskGoals === "object" && !Array.isArray(body.taskGoals)
        ? body.taskGoals as Dict
        : null;
      const monitor = await createMonitor(env, String(body.url ?? body.taskonUrl ?? ""), Number(body.baseGoal), true, taskGoals);
      ctx.waitUntil(processEvidenceQueue(env, 6, monitor.id, "registration"));
      return json(await monitorDetail(env, monitor.id), { status: 201 });
    }
    if (url.pathname === "/api/settings/target-policy" && method === "PUT") {
      const body = await request.json() as Dict;
      return json(await updatePolicy(env, null, body));
    }
    const refreshMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/refresh$/);
    if (refreshMatch && method === "POST") {
      const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(refreshMatch[1]));
      if (!monitor) return json({ error: "监控不存在" }, { status: 404 });
      if (monitor.archived_at) return json({ error: "活动已归档" }, { status: 409 });
      if (monitor.status === "paused") return json({ error: "监控已暂停" }, { status: 409 });
      if (monitor.status === "completed") return json({ error: "活动已结束" }, { status: 409 });
      await refreshMonitor(env, refreshMatch[1], "manual");
      return json(await monitorDetail(env, refreshMatch[1]));
    }
    const statusMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/status$/);
    if (statusMatch && method === "PATCH") {
      const body = await request.json() as Dict;
      const desired = String(body.status ?? "");
      if (!['active', 'paused'].includes(desired)) return json({ error: "状态无效" }, { status: 400 });
      const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(statusMatch[1]));
      if (!monitor) return json({ error: "监控不存在" }, { status: 404 });
      if (monitor.archived_at) return json({ error: "活动已归档" }, { status: 409 });
      if (monitor.status === "completed") return json({ error: "活动已结束" }, { status: 409 });
      await env.DB.prepare("UPDATE monitors SET status = ?, next_run_at = ?, updated_at = ? WHERE id = ?")
        .bind(desired, desired === "active" ? nextHourAt() : null, nowIso(), monitor.id).run();
      if (desired === "active") {
        try { await refreshMonitor(env, monitor.id, "resume"); } catch { /* the refresh run records the alert */ }
        const latest = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(monitor.id));
        if (latest && Date.parse(latest.end_at) <= Date.now()) await finalizeMonitor(env, latest);
      }
      return json(await monitorDetail(env, monitor.id));
    }
    const archiveMonitorMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/archive$/);
    if (archiveMonitorMatch && method === "PATCH") {
      const body = await request.json() as Dict;
      if (typeof body.archived !== "boolean") return json({ error: "归档状态无效" }, { status: 400 });
      return json(await setMonitorArchived(env, archiveMonitorMatch[1], body.archived));
    }
    const policyMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/target-policy$/);
    if (policyMatch && method === "PUT") {
      const body = await request.json() as Dict;
      return json(await updatePolicy(env, policyMatch[1], body));
    }
    const targetMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/tasks\/([^/]+)\/target$/);
    if (targetMatch && method === "PUT") {
      const result = await updateTaskTarget(env, targetMatch[1], decodeURIComponent(targetMatch[2]), await request.json() as Dict);
      return result.data ? json(result.data, { status: result.status }) : json({ error: result.error }, { status: result.status });
    }
    const interventionMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/interventions$/);
    if (interventionMatch && method === "POST") {
      const body = await request.json() as Dict;
      const now = nowIso();
      await env.DB.prepare("INSERT INTO interventions (id, monitor_id, kind, happened_at, cost_usd, before_json, after_json, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), interventionMatch[1], String(body.kind ?? "other"), String(body.happenedAt ?? now), body.costUsd == null ? null : Number(body.costUsd), body.before == null ? null : JSON.stringify(body.before), body.after == null ? null : JSON.stringify(body.after), String(body.notes ?? ""), now).run();
      return json(await monitorDetail(env, interventionMatch[1]), { status: 201 });
    }
    const baselineHistoryMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/tasks\/([^/]+)\/baseline-history$/);
    if (baselineHistoryMatch && method === "GET") {
      const result = await baselineHistory(env, baselineHistoryMatch[1], decodeURIComponent(baselineHistoryMatch[2]));
      return result ? json(result) : json({ error: "任务不存在" }, { status: 404 });
    }
    const baselineRestoreMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/tasks\/([^/]+)\/baseline\/([^/]+)\/restore$/);
    if (baselineRestoreMatch && method === "POST") {
      const taskId = decodeURIComponent(baselineRestoreMatch[2]);
      const versionId = decodeURIComponent(baselineRestoreMatch[3]);
      const version = await one<BaselineOverrideRow>(env.DB.prepare("SELECT * FROM baseline_overrides WHERE id = ? AND monitor_id = ? AND task_id = ?").bind(versionId, baselineRestoreMatch[1], taskId));
      if (!version) return json({ error: "基线版本不存在" }, { status: 404 });
      const result = await saveBaselineOverride(env, baselineRestoreMatch[1], taskId, {
        value: version.value,
        effectiveAt: version.effective_at,
        reason: `恢复版本 ${archiveTime(version.created_at)}`,
        evidenceId: version.evidence_id,
      }, version.id);
      return result.data ? json(result.data) : json({ error: result.error }, { status: result.status });
    }
    const baselineMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/tasks\/([^/]+)\/baseline$/);
    if (baselineMatch && method === "PUT") {
      const result = await saveBaselineOverride(env, baselineMatch[1], decodeURIComponent(baselineMatch[2]), await request.json() as Dict);
      return result.data ? json(result.data) : json({ error: result.error }, { status: result.status });
    }
    const manualMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/tasks\/([^/]+)\/manual$/);
    if (manualMatch && method === "PUT") {
      const body = await request.json() as Dict;
      const task = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE id = ? AND monitor_id = ?").bind(decodeURIComponent(manualMatch[2]), manualMatch[1]));
      if (!task) return json({ error: "任务不存在" }, { status: 404 });
      const value = Number(body.value);
      if (!Number.isFinite(value) || value < 0) return json({ error: "请输入有效数值" }, { status: 400 });
      const capturedAt = nowIso();
      await recordSnapshot(env, task.monitor_id, task.id, task.metric_type, value, "manual", task.platform === "discord" ? "approximate" : "manual", String(value), capturedAt);
      await env.DB.prepare("UPDATE monitor_tasks SET current_value = ?, current_at = ?, baseline_value = COALESCE(baseline_value, ?), baseline_at = COALESCE(baseline_at, ?), precision = ? WHERE id = ?")
        .bind(Math.round(value), capturedAt, Math.round(value), capturedAt, task.platform === "discord" ? "approximate" : "manual", task.id).run();
      const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(task.monitor_id));
      if (monitor) await recalculateMonitor(env, monitor);
      return json(await monitorDetail(env, task.monitor_id));
    }
    const uploadMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)\/tasks\/([^/]+)\/evidence$/);
    if (uploadMatch && method === "POST") {
      if (!env.EVIDENCE) return json({ error: "证据存储不可用" }, { status: 503 });
      const taskId = decodeURIComponent(uploadMatch[2]);
      const task = await one<TaskRow>(env.DB.prepare("SELECT * FROM monitor_tasks WHERE id = ? AND monitor_id = ?").bind(taskId, uploadMatch[1]));
      if (!task) return json({ error: "任务不存在" }, { status: 404 });
      if (!isSocialPlatform(task.platform)) return json({ error: "Taskon 参与人数不需要证据" }, { status: 409 });
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return json({ error: "请选择截图" }, { status: 400 });
      const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
      if (!allowed.has(file.type)) return json({ error: "仅支持 PNG、JPEG、WebP" }, { status: 415 });
      if (file.size <= 0 || file.size > 10 * 1024 * 1024) return json({ error: "图片需小于 10 MB" }, { status: 413 });
      const bytes = await file.arrayBuffer();
      const checksum = await checksumFor(bytes);
      const evidenceId = crypto.randomUUID();
      const capturedAt = nowIso();
      const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
      const key = `${task.monitor_id}/${task.platform}/${capturedAt.slice(0, 10)}/manual-${evidenceId}.${extension}`;
      await env.EVIDENCE.put(key, bytes, { httpMetadata: { contentType: file.type }, customMetadata: { sourceUrl: task.source_url, checksum, fileName: file.name } });
      await env.DB.prepare("INSERT INTO evidence (id, monitor_id, task_id, platform, kind, source_url, captured_at, object_key, checksum, status, raw_text, parsed_value, precision, error_code, queued_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(evidenceId, task.monitor_id, task.id, task.platform, "manual", task.source_url, capturedAt, key, checksum, "manual_upload", file.name.slice(0, 240), task.current_value, "manual", null, capturedAt, capturedAt).run();
      return json({ ...(await monitorDetail(env, task.monitor_id)), uploadedEvidenceId: evidenceId }, { status: 201 });
    }
    const detailMatch = url.pathname.match(/^\/api\/monitors\/([^/]+)$/);
    if (detailMatch && method === "GET") {
      const detail = await monitorDetail(env, detailMatch[1]);
      return detail ? json(detail) : json({ error: "监控不存在" }, { status: 404 });
    }
    if (detailMatch && method === "DELETE") {
      const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(detailMatch[1]));
      if (!monitor) return json({ error: "监控不存在" }, { status: 404 });
      if (!monitor.archived_at) return json({ error: "请先归档活动" }, { status: 409 });
      const body = await request.json() as Dict;
      if (String(body.confirmation ?? "").trim() !== monitor.name.trim()) return json({ error: "活动名称不匹配" }, { status: 400 });
      const archive = await one<ArchiveRow>(env.DB.prepare("SELECT * FROM archives WHERE id = ? AND monitor_id = ? AND status = 'ready'").bind(String(body.archiveId ?? ""), monitor.id));
      if (!archive?.downloaded_at || Date.parse(archive.data_cutoff_at) < Date.parse(monitor.updated_at)) {
        return json({ error: "请先生成并下载最新活动存档", requiresArchive: true }, { status: 409 });
      }
      const jobId = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO deletion_jobs (id, monitor_id, monitor_name, archive_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)").bind(jobId, monitor.id, monitor.name, archive.id, nowIso()),
        env.DB.prepare("UPDATE monitors SET deletion_status = 'deleting', updated_at = ? WHERE id = ?").bind(nowIso(), monitor.id),
        env.DB.prepare("UPDATE evidence SET status = 'paused', paused_at = ?, error_code = 'monitor_deleting' WHERE monitor_id = ? AND object_key IS NULL AND status != 'processing'").bind(nowIso(), monitor.id),
      ]);
      ctx.waitUntil(deleteMonitorData(env, monitor, archive, jobId));
      return json({ ok: true, jobId }, { status: 202 });
    }
    const queueItemMatch = url.pathname.match(/^\/api\/evidence\/([^/]+)\/queue$/);
    if (queueItemMatch && method === "PATCH") {
      await bootstrap(env);
      const body = await request.json() as Dict;
      const result = await updateScreenshotQueueItem(env, decodeURIComponent(queueItemMatch[1]), String(body.action ?? ""));
      if (result.run) ctx.waitUntil(processEvidenceQueue(env, 6, null, "manual"));
      return result.data ? json(result.data, { status: result.status }) : json({ error: result.error }, { status: result.status });
    }
    const extractionMatch = url.pathname.match(/^\/api\/extractions\/([^/]+)$/);
    if (extractionMatch && method === "PATCH") {
      const audit = await one<Record<string, unknown>>(env.DB.prepare(
        `SELECT a.*, e.kind AS evidence_kind, e.completed_at AS evidence_completed_at, t.metric_type, t.platform
         FROM extraction_audits a
         LEFT JOIN evidence e ON e.id = a.evidence_id
         LEFT JOIN monitor_tasks t ON t.id = a.task_id
         WHERE a.id = ?`
      ).bind(decodeURIComponent(extractionMatch[1])));
      if (!audit) return json({ error: "AI 提取记录不存在" }, { status: 404 });
      const body = await request.json() as Dict;
      const value = Number(body.value ?? audit.extracted_value);
      if (!Number.isFinite(value) || value < 0) return json({ error: "确认数值无效" }, { status: 400 });
      const accepted = Math.round(value);
      const reviewedAt = nowIso();
      await env.DB.prepare("UPDATE extraction_audits SET status = 'accepted_reviewed', extracted_value = ?, reviewed_at = ? WHERE id = ?")
        .bind(accepted, reviewedAt, audit.id).run();
      if (audit.evidence_id) await env.DB.prepare("UPDATE evidence SET parsed_value = ?, precision = 'ai_reviewed' WHERE id = ?").bind(accepted, audit.evidence_id).run();
      if (audit.task_id && audit.monitor_id) {
        const capturedAt = String(audit.extracted_at ?? audit.evidence_completed_at ?? reviewedAt);
        await recordSnapshot(env, String(audit.monitor_id), String(audit.task_id), String(audit.metric_type ?? "social"), accepted, "ai_reviewed", "ai_reviewed", String(audit.raw_json ?? ""), capturedAt);
        if (audit.evidence_kind === "baseline") {
          await env.DB.prepare("UPDATE monitor_tasks SET baseline_value = ?, baseline_at = ?, current_value = COALESCE(current_value, ?), current_at = COALESCE(current_at, ?), precision = 'ai_reviewed' WHERE id = ?")
            .bind(accepted, capturedAt, accepted, capturedAt, audit.task_id).run();
        } else if (audit.evidence_kind === "final") {
          await env.DB.prepare("UPDATE monitor_tasks SET current_value = ?, current_at = ?, precision = 'ai_reviewed' WHERE id = ?")
            .bind(accepted, capturedAt, audit.task_id).run();
        }
        const monitor = await one<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE id = ?").bind(audit.monitor_id));
        if (monitor) await recalculateMonitor(env, monitor);
        return json(await monitorDetail(env, String(audit.monitor_id)));
      }
      return json({ ok: true });
    }
    const evidenceMatch = url.pathname.match(/^\/api\/evidence\/([^/]+)$/);
    if (evidenceMatch && method === "GET") {
      const row = await one<EvidenceDetailRow>(env.DB.prepare(
        "SELECT e.*, t.label AS task_label, m.name AS monitor_name FROM evidence e LEFT JOIN monitor_tasks t ON t.id = e.task_id LEFT JOIN monitors m ON m.id = e.monitor_id WHERE e.id = ?"
      ).bind(decodeURIComponent(evidenceMatch[1])));
      if (!row?.object_key || !env.EVIDENCE) return json({ error: "截图尚未生成" }, { status: 404 });
      if (url.searchParams.get("raw") !== "1") return evidencePage(row);
      const object = await env.EVIDENCE.get(row.object_key);
      if (!object) return json({ error: "截图不存在" }, { status: 404 });
      const headers = new Headers({
        "content-type": object.httpMetadata?.contentType ?? "image/png",
        "cache-control": "private, no-store",
        etag: object.httpEtag,
        "x-content-type-options": "nosniff",
        "x-evidence-captured-at": row.completed_at || row.captured_at,
        "x-evidence-queued-at": row.queued_at || row.captured_at,
      });
      if (row.checksum) headers.set("x-evidence-checksum", row.checksum);
      return new Response(object.body, { headers });
    }
    return json({ error: "API 不存在" }, { status: 404 });
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const message = /Taskon 返回|Taskon 数据为空/i.test(raw) ? "Taskon 暂时不可用" : /unique|constraint|database/i.test(raw) ? "数据保存失败" : raw;
    ctx.waitUntil(Promise.resolve());
    return json({ error: message }, { status: error instanceof ApiError ? error.status : 500 });
  }
}

async function scheduledRun(controller: ScheduledController, env: Env) {
  await bootstrap(env);
  if (controller.cron === "*/5 * * * *") {
    await processEvidenceQueue(env, 6, null, "recovery");
    return;
  }
  if (controller.cron === "30 19 * * 0") {
    const complete = await one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM historical_campaigns WHERE curve_coverage >= 0.8"));
    if ((complete?.count ?? 0) < 20) {
      await env.DB.prepare("INSERT OR IGNORE INTO model_versions (id, version, status, trained_samples, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(`audit-${nowIso().slice(0, 10)}`, `audit-${nowIso().slice(0, 10)}`, "rejected", complete?.count ?? 0, JSON.stringify({ reason: "完整活动少于 20 个，未训练复杂模型" }), nowIso()).run();
    }
    return;
  }
  if (controller.cron === "30 18 * * *") {
    const today = archiveDateKey();
    const tomorrow = archiveDateKey(new Date(Date.now() + 86_400_000));
    const kind = today.slice(0, 7) !== tomorrow.slice(0, 7) ? "monthly" : "daily";
    const existing = await one<{ id: string }>(env.DB.prepare("SELECT id FROM archives WHERE scope = 'all' AND kind IN ('daily','monthly') AND file_name LIKE ? AND status IN ('generating','ready')").bind(`taskon-pulse-backup-${today.replaceAll("-", "")}-%`));
    if (!existing) await generateArchive(env, null, kind);
    await cleanupArchives(env);
    return;
  }
  if (controller.cron === "15 */6 * * *") {
    const pool = await one<{ count: number }>(env.DB.prepare("SELECT COUNT(*) AS count FROM historical_campaigns"));
    await env.DB.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES ('benchmark_pool', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at")
      .bind(JSON.stringify({ samples: pool?.count ?? 0, refreshedAt: nowIso() }), nowIso()).run();
    await backfillScreenshotExtractions(env, 2);
    return;
  }
  const monitors = await all<MonitorRow>(env.DB.prepare("SELECT * FROM monitors WHERE status = 'active' AND archived_at IS NULL AND deletion_status IS NULL"));
  for (const monitor of monitors) {
    try {
      await refreshMonitor(env, monitor.id, "hourly");
      if (Date.parse(monitor.end_at) <= Date.now()) await finalizeMonitor(env, monitor);
    } catch {
      // refreshMonitor records the gap and alert; continue with other monitors.
    }
  }
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env, ctx);
    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }
    return handler.fetch(request, env, ctx);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(scheduledRun(controller, env));
  },
};

export default worker;
