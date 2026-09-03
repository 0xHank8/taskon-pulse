"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { campaignDisplayName } from "../lib/monitoring/names.mjs";
import { targetProgressSegments } from "../lib/monitoring/progress.mjs";

type Risk = "red" | "yellow" | "green" | "data_missing";
type TimelinePoint = { captured_at: string; value: number; precision?: string; source?: string };
type ForecastPoint = { at: string; p10: number; p50: number; p90: number };
type BaselineEstimate = {
  gap_hours: number; p10: number; p50: number; p90: number; confidence: string; method: string;
  first_observed_at: string; details: { curve?: ForecastPoint[] };
};
type Forecast = {
  status: Risk; p10: number; p50: number; p90: number; probability: number | null;
  rate_6h: number | null; rate_24h: number | null; required_hard_rate: number | null;
  required_operational_rate: number | null; confidence: string; policy_version: number;
  model_version: string; details: { hardGap?: number; operationalGap?: number; extensionDays?: number | null; validChanges?: number; trajectory?: ForecastPoint[] };
};
type Task = {
  id: string; platform: string; metric_type: string; label: string; source_url: string; required: number;
  strict_new: number; hard_goal: number; operational_goal: number; baseline_value: number | null;
  baseline_at: string | null; current_value: number | null; current_at: string | null; precision: string;
  tracking_start_at: string | null; last_synced_at: string | null; removed_at: string | null; removed_reason: string | null;
  goal_configured_at: string | null; goalConfigured: boolean;
  effectiveBaseline: number | null; actualGrowth: number | null;
  baselineSource: "manual" | "estimated" | "captured" | "missing";
  baselineOverride: BaselineOverride | null;
  growthMode: "actual" | "estimated";
  growthRange: { low: number; mid: number; high: number } | null;
  currentDataStatus: "fresh" | "delayed" | "missing";
  forecast: Forecast | null; snapshots: Array<{ captured_at: string; value: number; is_estimated: number }>;
  baselineEstimate: BaselineEstimate | null;
  baselineGap: { hours: number; status: "captured" | "manual" | "estimated" | "missing"; firstObservedAt: string | null };
};
type BaselineOverride = {
  id: string; value: number; effective_at: string; reason: string | null; evidence_id: string | null;
  source: "manual" | "restored"; restored_from_id: string | null; active: number; created_at: string;
};
type BaselineHistory = {
  taskId: string;
  captured: { value: number; effectiveAt: string | null; precision: string } | null;
  overrides: BaselineOverride[];
  estimates: BaselineEstimate[];
};
type Evidence = {
  id: string; task_id: string; platform: string; kind: string; captured_at: string;
  status: string; source_url: string; object_key: string | null; browser_ms?: number | null;
  queued_at?: string | null; completed_at?: string | null;
  extraction?: { id: string; status: string; confidence: number | null; extracted_value: number | null } | null;
};
type ScreenshotQueueItem = Evidence & {
  monitor_id: string; monitor_name: string | null; task_label: string | null; taskon_id: string | null;
  queue_position: number | null; priority: number; started_at: string | null; attempt_count: number;
  next_attempt_at: string | null; paused_at: string | null; lease_until: string | null;
  error_code: string | null; position: number | null; displayOrder: number;
  estimatedStartAt: string | null; estimatedFinishAt: string | null;
};
type ScreenshotQueueData = {
  settings: { paused: boolean; revision: number; updatedAt: string };
  queue: ScreenshotQueueItem[];
  completed: ScreenshotQueueItem[];
  summary: {
    paused: boolean; waiting: number; processing: number; pausedItems: number; failed: number;
    completed: number; todayBrowserMs: number; freeDailyLimitMs: number; guardDailyLimitMs: number; concurrency: number;
    perMinute: number; medianDurationMs: number; lastRun: Record<string, unknown> | null;
    nextRunAt: string; cadence: string;
  };
};
type Intervention = {
  id: string; kind: string; happened_at: string; cost_usd: number | null; notes: string;
  before?: { value?: string } | null; after?: { value?: string } | null;
  effect?: { beforeDailyRate: number | null; afterDailyRate: number | null; changePercent: number | null; status: string };
};
type Monitor = {
  id: string; taskon_id: string; taskon_url: string; name: string; community: string; base_goal: number;
  start_at: string; end_at: string; registered_at: string; last_run_at: string | null; next_run_at: string | null; status: string;
  archived_at: string | null; archived_reason: string | null; deletion_status: string | null;
  created_at: string; updated_at: string;
  policy: Policy | null; tasks: Task[]; retiredTasks: Task[];
  taskChanges: Array<{ id: string; task_id: string | null; external_id: string | null; change_type: string; changed_at: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>;
  alerts: Array<{ id: string; severity: string; message: string; created_at: string }>;
  evidence: Evidence[]; interventions: Intervention[];
  participationSummary: { current: number | null; firstObserved: number | null; changeSinceMonitoring: number | null; updatedAt: string | null; forecast: { p10: number; p50: number; p90: number; probability: number | null; trajectory: ForecastPoint[] } | null };
  deliverySummary: {
    status: Risk; taskCount: number; missingCount: number; unconfiguredCount: number;
    primaryTask: DeliveryItem | null; items: DeliveryItem[];
  };
  timeline: { series: TimelineSeries[]; actual: TimelinePoint[]; estimated: ForecastPoint[]; forecast: ForecastPoint[]; participation: TimelinePoint[]; participationForecast: ForecastPoint[]; hardGoal: number; operationalGoal: number; taskId: string | null; label: string | null; platform: string | null };
  capture: { configured: boolean; todayBrowserMs: number; freeDailyLimitMs: number; pending: number; baselineTotal: number; baselineCompleted: number; baselineFailed: number; lastStatus: string | null };
};
type TimelineSeries = {
  taskId: string; label: string; platform: string; metricType: string; required: boolean;
  goalConfigured: boolean; hardGoal: number | null; operationalGoal: number | null;
  actual: TimelinePoint[]; estimated: ForecastPoint[]; forecast: ForecastPoint[];
};
type PreviewTask = {
  externalId: string; platform: string; metricType: string; label: string; sourceUrl: string;
  required: boolean; strictNew: boolean;
};
type MonitorPreview = {
  taskonId: string; name: string; endAt: string; tasks: PreviewTask[];
};
type DeliveryItem = {
  taskId: string; label: string; platform: string; metricType: string; baseline: number | null; current: number | null;
  actualGrowth: number | null; growthMode: "actual" | "estimated"; growthRange: { low: number; mid: number; high: number } | null;
  baselineSource: string; currentAt: string | null; deliveryRate: number | null;
  hardGoal: number; operationalGoal: number; hardGap: number | null; operationalGap: number | null;
  hardGapRange: { low: number; mid: number; high: number } | null; operationalGapRange: { low: number; mid: number; high: number } | null;
  completionRate: number | null; status: Risk; forecast: Forecast | null;
};
type Archive = {
  id: string; monitor_id: string | null; monitor_name: string | null; scope: string; kind: string; file_name: string;
  status: string; generated_at: string | null; data_cutoff_at: string; size_bytes: number | null; checksum: string | null;
  downloaded_at: string | null; expires_at: string | null; error: string | null; created_at: string;
};
type Policy = { hardCompletionRate: 1; xTargetRate: number; telegramTargetRate: number; discordTargetRate: number; xRetentionRate: number; telegramRetentionRate: number; discordRetentionRate: number; version: number; effectiveAt: string };
type Dashboard = {
  monitors: Monitor[];
  archivedMonitors: Monitor[];
  archives: Archive[];
  settings: { targetPolicy: Policy };
  screenshots: ScreenshotQueueData;
  scheduler: {
    data: { lastRunAt: string | null; nextRunAt: string; cadence: string };
    screenshots: { lastRunAt: string | null; nextRunAt: string; cadence: string; paused: boolean };
  };
  learning: { historicalSamples: number; completeCurves: number; completeCampaigns: number; upgradeThreshold: number; averageCpa: number | null; model: Record<string, unknown> | null; lastRun: Record<string, unknown> | null };
};

const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const shortDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric" });
const riskLabel: Record<Risk, string> = { red: "硬标准风险", yellow: "运营目标风险", green: "目标健康", data_missing: "数据缺失" };
const platformLabel: Record<string, string> = { taskon: "Taskon", x: "X", telegram: "TG", discord: "DC" };
const interventionLabel: Record<string, string> = { extend: "延期", budget: "追加预算", external: "外部增长", threshold: "调整门槛", boost: "Boost", other: "其他" };
const evidenceLabel: Record<string, string> = {
  captured: "已留证", manual_upload: "人工证据", pending: "等待处理", processing: "截图中",
  retry_wait: "等待重试", quota_wait: "额度等待", paused: "已暂停", failed: "失败", blocked: "需处理",
};
const baselineSourceLabel: Record<string, string> = { manual: "人工基线", estimated: "估算基线", captured: "自动基线", missing: "基线缺失" };

function signed(value: number) {
  return `${value >= 0 ? "+" : "−"}${number.format(Math.abs(value))}`;
}

function growthText(value: { actualGrowth: number | null; growthMode?: string; growthRange?: { low: number; mid: number; high: number } | null }) {
  if (value.actualGrowth == null) return "—";
  if (value.growthMode === "estimated" && value.growthRange) return `${signed(value.growthRange.low)}～${signed(value.growthRange.high)}`;
  return signed(value.actualGrowth);
}

function gapText(value: DeliveryItem | null, kind: "hard" | "operational" = "hard") {
  if (!value) return "—";
  const range = kind === "hard" ? value.hardGapRange : value.operationalGapRange;
  const single = kind === "hard" ? value.hardGap : value.operationalGap;
  if (single == null) return "—";
  return value.growthMode === "estimated" && range ? `${number.format(range.low)}～${number.format(range.high)}` : number.format(single);
}

function relativeTime(value: string | null, now: number) {
  if (!value) return "尚未运行";
  const minutes = Math.max(0, Math.round((now - Date.parse(value)) / 60_000));
  if (minutes < 2) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  return dateTime.format(new Date(value));
}

function localInputTime() {
  const value = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  return value.toISOString().slice(0, 16);
}

function localInputTimeFor(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function progress(value: number | null, goal: number) {
  return Math.max(0, Math.min(100, ((value ?? 0) / Math.max(1, goal)) * 100));
}

function policyTargetRate(platform: string, policy: Policy | null) {
  if (platform === "x") return policy?.xTargetRate ?? 1.3;
  if (platform === "telegram") return policy?.telegramTargetRate ?? 1.2;
  if (platform === "discord") return policy?.discordTargetRate ?? 1.2;
  return 1;
}

function progressVars(value: number) {
  return { "--value": `${value}%` } as CSSProperties;
}

function fileSize(value: number | null) {
  if (value == null) return "—";
  if (value < 1024 * 1024) return `${number.format(value / 1024)} KB`;
  return `${number.format(value / 1024 / 1024)} MB`;
}

function cleanTaskLabel(task: Task) {
  if (task.platform === "taskon") return "合格人数";
  return task.label.replace(/^(?:Taskon|X|Telegram|Discord)\s*[·\-:]\s*/i, "");
}

function visualState(monitor: Monitor | null, stale: boolean) {
  if (!monitor) return { key: "idle", label: "未选择" };
  if (monitor.status === "completed") return { key: "completed", label: "已结束" };
  if (monitor.status === "paused") return { key: "paused", label: "已暂停" };
  if (stale) return { key: "stale", label: "数据延迟" };
  return { key: "active", label: "运行中" };
}

function StatusPill({ risk }: { risk: Risk }) {
  return <span className={`status-pill ${risk}`}><i />{riskLabel[risk]}</span>;
}

function Sparkline({ task }: { task: Task }) {
  const baselineReference = task.platform === "taskon" ? 0 : task.effectiveBaseline ?? task.current_value ?? 0;
  const values = task.snapshots.map((item) => task.platform === "taskon" ? item.value : item.value - baselineReference);
  if (values.length < 2) return <div className="spark-empty">等待数据</div>;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, task.operational_goal, 1);
  const y = (value: number) => 42 - ((value - min) / Math.max(1, max - min)) * 36;
  const points = values.map((value, index) => `${(index / Math.max(1, values.length - 1)) * 100},${y(value)}`).join(" ");
  return <svg className="sparkline" viewBox="0 0 100 46" preserveAspectRatio="none" role="img" aria-label={`${cleanTaskLabel(task)}趋势`}>
    <line x1="0" y1={y(task.hard_goal)} x2="100" y2={y(task.hard_goal)} className="hard-line" />
    <line x1="0" y1={y(task.operational_goal)} x2="100" y2={y(task.operational_goal)} className="operating-line" />
    <polyline points={points} />
  </svg>;
}

const timelineColors = ["#5a4ee5", "#0f9f78", "#ef8b2c", "#3478d4", "#d04f8c", "#7b61a8", "#2d9aa6", "#a16c32"];

function timelineColor(taskId: string) {
  let hash = 0;
  for (const character of taskId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return timelineColors[hash % timelineColors.length];
}

function TimelineChart({ monitor }: { monitor: Monitor }) {
  const series = monitor.timeline.series;
  const taskSignature = series.map((item) => item.taskId).join("|");
  const knownTaskIds = useRef(new Set(series.map((item) => item.taskId)));
  const [visibleTaskIds, setVisibleTaskIds] = useState(() => series.map((item) => item.taskId));
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(() => monitor.timeline.taskId ?? series[0]?.taskId ?? null);

  useEffect(() => {
    const ids = series.map((item) => item.taskId);
    const valid = new Set(ids);
    const added = ids.filter((id) => !knownTaskIds.current.has(id));
    setVisibleTaskIds((current) => [...current.filter((id) => valid.has(id)), ...added]);
    setFocusedTaskId((current) => valid.has(current ?? "") ? current : monitor.timeline.taskId ?? ids[0] ?? null);
    knownTaskIds.current = valid;
  }, [taskSignature, monitor.timeline.taskId, series]);

  const chart = useMemo(() => {
    const selected = series.filter((item) => visibleTaskIds.includes(item.taskId));
    const effectiveFocusedTaskId = visibleTaskIds.includes(focusedTaskId ?? "") ? focusedTaskId : visibleTaskIds[0] ?? null;
    const focused = selected.find((item) => item.taskId === effectiveFocusedTaskId) ?? selected[0] ?? null;
    const estimated = focused?.estimated ?? [];
    const forecast = (focused?.actual.length ?? 0) >= 2 ? focused?.forecast ?? [] : [];
    const participation = monitor.timeline.participation ?? [];
    const participationForecast = monitor.timeline.participationForecast ?? [];
    const allActual = selected.flatMap((item) => item.actual);
    const start = Math.min(
      Date.parse(monitor.start_at),
      ...allActual.map((point) => Date.parse(point.captured_at)),
      ...estimated.map((point) => Date.parse(point.at)),
      ...participation.map((point) => Date.parse(point.captured_at)),
    );
    const end = Math.max(
      start + 1,
      Date.parse(monitor.end_at),
      ...forecast.map((point) => Date.parse(point.at)),
      ...participationForecast.map((point) => Date.parse(point.at)),
    );
    const low = Math.min(0, ...allActual.map((point) => point.value), ...estimated.map((point) => point.p10), ...forecast.map((point) => point.p10));
    const focusedGoals = focused?.goalConfigured ? [focused.hardGoal ?? 0, focused.operationalGoal ?? 0] : [];
    const high = Math.max(1, ...focusedGoals, ...allActual.map((point) => point.value), ...estimated.map((point) => point.p90), ...forecast.map((point) => point.p90), ...participation.map((point) => point.value), ...participationForecast.map((point) => point.p90)) * 1.08;
    const width = 900; const height = 260; const left = 54; const right = 18; const top = 18; const bottom = 32;
    const x = (value: string | number) => left + ((typeof value === "number" ? value : Date.parse(value)) - start) / (end - start) * (width - left - right);
    const y = (value: number) => top + (1 - (value - low) / Math.max(1, high - low)) * (height - top - bottom);
    const actualLines = selected.map((item) => ({
      ...item,
      color: timelineColor(item.taskId),
      points: item.actual.map((point) => `${x(point.captured_at)},${y(point.value)}`).join(" "),
    }));
    const estimateLine = estimated.map((point) => `${x(point.at)},${y(point.p50)}`).join(" ");
    const estimateBand = estimated.length ? [...estimated.map((point) => `${x(point.at)},${y(point.p90)}`), ...[...estimated].reverse().map((point) => `${x(point.at)},${y(point.p10)}`)].join(" ") : "";
    const forecastLine = forecast.map((point) => `${x(point.at)},${y(point.p50)}`).join(" ");
    const band = forecast.length ? [...forecast.map((point) => `${x(point.at)},${y(point.p90)}`), ...[...forecast].reverse().map((point) => `${x(point.at)},${y(point.p10)}`)].join(" ") : "";
    const participationLine = participation.map((point) => `${x(point.captured_at)},${y(point.value)}`).join(" ");
    const participationForecastLine = participationForecast.map((point) => `${x(point.at)},${y(point.p50)}`).join(" ");
    return { selected, focused, estimated, forecast, participation, start, end, low, high, width, height, left, right, top, bottom, x, y, actualLines, estimateLine, estimateBand, forecastLine, band, participationLine, participationForecastLine };
  }, [monitor, focusedTaskId, visibleTaskIds, series]);

  const toggleSeries = (taskId: string, checked: boolean) => {
    const next = checked ? [...visibleTaskIds, taskId] : visibleTaskIds.filter((id) => id !== taskId);
    setVisibleTaskIds(next);
    if (!checked && focusedTaskId === taskId) setFocusedTaskId(next[0] ?? null);
    if (checked && !focusedTaskId) setFocusedTaskId(taskId);
  };
  const hasChartData = chart.actualLines.some((item) => item.actual.length >= 2) || chart.estimated.length >= 2;
  return <div className="timeline-wrap">
    <div className="timeline-task-switcher" aria-label="选择主图任务">{series.map((item) => {
      const visible = visibleTaskIds.includes(item.taskId);
      const focused = item.taskId === chart.focused?.taskId;
      const color = timelineColor(item.taskId);
      return <div className={`timeline-task-chip ${visible ? "visible" : ""} ${focused ? "focused" : ""}`} key={item.taskId} style={{ "--series-color": color } as CSSProperties}>
        <input type="checkbox" checked={visible} onChange={(event) => toggleSeries(item.taskId, event.target.checked)} aria-label={`${visible ? "隐藏" : "显示"}${item.label}`} />
        <button type="button" disabled={!visible} onClick={() => setFocusedTaskId(item.taskId)}><i />{item.label.replace(/^(?:Taskon|X|Telegram|Discord)\s*[·\-:]\s*/i, "")}</button>
        <small>{!item.goalConfigured ? "待设置目标" : item.actual.length < 2 && item.estimated.length < 2 ? "等待数据" : focused ? "分析中" : `${item.actual.length} 点`}</small>
      </div>;
    })}</div>
    <div className="chart-legend"><span><i className="participation-key" />Taskon参与</span>{chart.estimated.length > 0 && <span><i className="estimate-key" />聚焦任务估算缺口</span>}<span><i className="forecast-key" />聚焦任务预测</span><span><i className="band-key" />预测区间</span><span><i className="hard-key" />硬标准</span><span><i className="operating-key" />运营目标</span></div>
    {!chart.selected.length ? <div className="chart-empty"><strong>请选择任务</strong><span>勾选至少一项社媒任务以显示趋势</span></div> : !hasChartData ? <div className="chart-empty"><strong>等待数据</strong><span>任一任务形成两个真实小时点后显示趋势</span></div> : <svg className="timeline-chart" viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label="多任务社媒实际交付趋势">
      {[0, .25, .5, .75, 1].map((ratio) => <line key={ratio} x1={chart.left} y1={chart.y(chart.low + (chart.high - chart.low) * ratio)} x2={chart.width - chart.right} y2={chart.y(chart.low + (chart.high - chart.low) * ratio)} className="grid-line" />)}
      {chart.focused?.goalConfigured && chart.focused.hardGoal != null && <><line x1={chart.left} y1={chart.y(chart.focused.hardGoal)} x2={chart.width - chart.right} y2={chart.y(chart.focused.hardGoal)} className="target-line hard-target" /><text x={chart.width - chart.right} y={chart.y(chart.focused.hardGoal) - 6} textAnchor="end" className="target-text hard-text">硬标准 {number.format(chart.focused.hardGoal)}</text></>}
      {chart.focused?.goalConfigured && chart.focused.operationalGoal != null && <><line x1={chart.left} y1={chart.y(chart.focused.operationalGoal)} x2={chart.width - chart.right} y2={chart.y(chart.focused.operationalGoal)} className="target-line operating-target" /><text x={chart.width - chart.right} y={chart.y(chart.focused.operationalGoal) - 6} textAnchor="end" className="target-text operating-text">运营目标 {number.format(chart.focused.operationalGoal)}</text></>}
      {chart.estimateBand && <polygon points={chart.estimateBand} className="estimate-band" />}
      {chart.estimateLine && <polyline points={chart.estimateLine} className="estimate-line" />}
      {chart.band && <polygon points={chart.band} className="forecast-band" />}
      {chart.forecastLine && <polyline points={chart.forecastLine} className="forecast-line" />}
      {chart.participationLine && <polyline points={chart.participationLine} className="participation-line" />}
      {chart.participationForecastLine && <polyline points={chart.participationForecastLine} className="participation-forecast-line" />}
      {chart.actualLines.map((item) => item.actual.length >= 2 && <polyline key={item.taskId} points={item.points} className="actual-line" style={{ stroke: item.color }} />)}
      {chart.actualLines.flatMap((item) => { const sampleEvery = Math.max(1, Math.ceil(item.actual.length / 80)); return item.actual.filter((_, index) => index % sampleEvery === 0 || index === item.actual.length - 1).map((point) => <circle key={`${item.taskId}-${point.captured_at}`} cx={chart.x(point.captured_at)} cy={chart.y(point.value)} r="4" className="chart-point actual-point" style={{ fill: item.color }}><title>{item.label} · {dateTime.format(new Date(point.captured_at))} · 实际 {number.format(point.value)}</title></circle>); })}
      {chart.forecast.map((point) => <circle key={point.at} cx={chart.x(point.at)} cy={chart.y(point.p50)} r="5" className="chart-point forecast-point"><title>{dateTime.format(new Date(point.at))} · 预计 {number.format(point.p50)}</title></circle>)}
      {chart.participation.filter((_, index) => index % Math.max(1, Math.ceil(chart.participation.length / 40)) === 0 || index === chart.participation.length - 1).map((point) => <circle key={`p-${point.captured_at}`} cx={chart.x(point.captured_at)} cy={chart.y(point.value)} r="3" className="chart-point participation-point"><title>{dateTime.format(new Date(point.captured_at))} · Taskon参与 {number.format(point.value)}</title></circle>)}
      {monitor.interventions.filter((item) => { const at = Date.parse(item.happened_at); return at >= chart.start && at <= chart.end; }).map((item) => <g key={item.id}><line x1={chart.x(item.happened_at)} y1={chart.top} x2={chart.x(item.happened_at)} y2={chart.height - chart.bottom} className="intervention-line" /><circle cx={chart.x(item.happened_at)} cy={chart.top + 7} r="5" className="intervention-dot"><title>{dateTime.format(new Date(item.happened_at))} · {interventionLabel[item.kind] ?? "措施"}{item.effect?.changePercent == null ? "" : ` · 速度 ${item.effect.changePercent >= 0 ? "+" : ""}${item.effect.changePercent}%`}</title></circle></g>)}
      <text x={chart.left} y={chart.height - 8} className="axis-text">{shortDate.format(new Date(chart.start))}</text>
      <text x={chart.width - chart.right} y={chart.height - 8} textAnchor="end" className="axis-text">{shortDate.format(new Date(chart.end))}</text>
    </svg>}
  </div>;
}

export default function Home() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [selectedId, setSelectedId] = useState("");
  const [view, setView] = useState<"monitor" | "screenshots" | "archives" | "learning" | "settings">("monitor");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [addUrl, setAddUrl] = useState("");
  const [addGoal, setAddGoal] = useState(10000);
  const [preview, setPreview] = useState<MonitorPreview | null>(null);
  const [taskGoalDrafts, setTaskGoalDrafts] = useState<Record<string, string>>({});
  const [targetTask, setTargetTask] = useState<Task | null>(null);
  const [targetValue, setTargetValue] = useState("");
  const [evidenceTask, setEvidenceTask] = useState<Task | null>(null);
  const [manualValue, setManualValue] = useState("");
  const [manualFile, setManualFile] = useState<File | null>(null);
  const [baselineTask, setBaselineTask] = useState<Task | null>(null);
  const [baselineHistoryData, setBaselineHistoryData] = useState<BaselineHistory | null>(null);
  const [baselineValue, setBaselineValue] = useState("");
  const [baselineEffectiveAt, setBaselineEffectiveAt] = useState("");
  const [baselineReason, setBaselineReason] = useState("");
  const [baselineFile, setBaselineFile] = useState<File | null>(null);
  const [policyDraft, setPolicyDraft] = useState<Policy | null>(null);
  const [campaignPolicyDraft, setCampaignPolicyDraft] = useState<Policy | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Monitor | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [intervention, setIntervention] = useState(() => ({ kind: "extend", happenedAt: localInputTime(), costUsd: "", before: "", after: "", notes: "" }));

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "加载失败");
      setData(result);
      setSelectedId((current) => result.monitors.some((item: Monitor) => item.id === current) ? current : result.monitors[0]?.id || "");
      setPolicyDraft((current) => current || result.settings.targetPolicy);
      setCampaignPolicyDraft((current) => current || result.monitors[0]?.policy || result.settings.targetPolicy);
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "加载失败"); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    const firstLoad = window.setTimeout(() => { void load(); }, 0);
    const clockTimer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => { window.clearTimeout(firstLoad); window.clearInterval(clockTimer); };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (view !== "screenshots") return;
    const timer = window.setInterval(() => { void load(true); }, 10_000);
    return () => window.clearInterval(timer);
  }, [view]);

  const selected = data?.monitors.find((item) => item.id === selectedId) ?? data?.monitors[0] ?? null;
  const taskonTask = selected?.tasks.find((task) => task.platform === "taskon") ?? null;
  const primaryDelivery = selected?.deliverySummary.primaryTask ?? null;
  const overviewProgress = targetProgressSegments(
    primaryDelivery?.actualGrowth ?? null,
    primaryDelivery?.hardGoal ?? selected?.base_goal ?? 0,
    primaryDelivery?.operationalGoal ?? selected?.base_goal ?? 0,
  );
  const summaryForecast = primaryDelivery?.forecast ?? null;
  const risk = selected?.deliverySummary.status ?? "data_missing";
  const daysLeft = selected ? Math.max(0, Math.ceil((Date.parse(selected.end_at) - clock) / 86_400_000)) : 0;
  const freshnessAt = primaryDelivery?.currentAt ?? selected?.last_run_at ?? null;
  const stale = selected?.status === "active" && (!freshnessAt || clock - Date.parse(freshnessAt) > 7_200_000);
  const state = visualState(selected, Boolean(stale));
  const estimatedGapCount = selected?.tasks.filter((task) => task.platform !== "taskon" && task.baselineGap.status === "estimated").length ?? 0;
  const missingGapCount = selected?.tasks.filter((task) => task.platform !== "taskon" && task.baselineGap.status === "missing").length ?? 0;
  const targetPendingCount = selected?.tasks.filter((task) => ["x", "telegram", "discord"].includes(task.platform) && !task.goalConfigured).length ?? 0;
  const previewSocialTasks = preview?.tasks.filter((task) => ["x", "telegram", "discord"].includes(task.platform)) ?? [];
  const previewGoalsValid = previewSocialTasks.every((task) => Number.isInteger(Number(taskGoalDrafts[task.externalId])) && Number(taskGoalDrafts[task.externalId]) > 0);

  const selectMonitor = (id: string) => {
    setSelectedId(id);
    const monitor = data?.monitors.find((item) => item.id === id);
    const policy = monitor?.policy ?? data?.settings.targetPolicy;
    if (policy) setCampaignPolicyDraft({ ...policy });
  };

  const mutate = async (key: string, url: string, init: RequestInit, message: string) => {
    setBusy(key);
    try {
      const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers || {}) } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "操作失败");
      await load(true); setNotice(message); return result;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "操作失败"); return null; }
    finally { setBusy(""); }
  };

  const refresh = () => selected && mutate("refresh", `/api/monitors/${selected.id}/refresh`, { method: "POST" }, "已更新");
  const changeStatus = () => selected && mutate("status", `/api/monitors/${selected.id}/status`, { method: "PATCH", body: JSON.stringify({ status: selected.status === "paused" ? "active" : "paused" }) }, selected.status === "paused" ? "已恢复" : "已暂停");
  const archiveSelected = async () => {
    if (!selected) return;
    const result = await mutate("archive", `/api/monitors/${selected.id}/archive`, { method: "PATCH", body: JSON.stringify({ archived: true }) }, "已归档");
    if (result) setView("archives");
  };
  const restoreMonitor = (monitor: Monitor) => mutate(`restore-${monitor.id}`, `/api/monitors/${monitor.id}/archive`, { method: "PATCH", body: JSON.stringify({ archived: false }) }, "已恢复");
  const createArchive = (monitorId: string | null = null) => mutate(`archive-create-${monitorId ?? "all"}`, "/api/archives", { method: "POST", body: JSON.stringify(monitorId ? { monitorId } : {}) }, "存档已生成");
  const downloadArchive = async (archive: Archive) => {
    setBusy(`archive-download-${archive.id}`);
    try {
      const response = await fetch(`/api/archives/${archive.id}/download`);
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || "下载失败"); }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = href; anchor.download = archive.file_name; anchor.click();
      URL.revokeObjectURL(href); await load(true); setNotice("已下载");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "下载失败"); }
    finally { setBusy(""); }
  };
  const permanentlyDelete = async () => {
    if (!deleteTarget || !data) return;
    const archive = data.archives.find((item) => item.monitor_id === deleteTarget.id && item.status === "ready" && item.downloaded_at && Date.parse(item.data_cutoff_at) >= Date.parse(deleteTarget.updated_at ?? deleteTarget.last_run_at ?? deleteTarget.created_at));
    if (!archive) { setError("请先生成并下载最新活动存档"); return; }
    const result = await mutate(`delete-${deleteTarget.id}`, `/api/monitors/${deleteTarget.id}`, { method: "DELETE", body: JSON.stringify({ archiveId: archive.id, confirmation: deleteConfirmation }) }, "删除任务已开始");
    if (result) { setDeleteTarget(null); setDeleteConfirmation(""); }
  };
  const previewLink = async () => {
    setBusy("preview");
    try {
      const response = await fetch("/api/monitors/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: addUrl }) });
      const result = await response.json() as MonitorPreview & { error?: string };
      if (!response.ok) throw new Error(result.error || "解析失败");
      setPreview(result);
      setTaskGoalDrafts(Object.fromEntries(result.tasks.filter((task) => ["x", "telegram", "discord"].includes(task.platform)).map((task) => [task.externalId, String(addGoal)])));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "解析失败"); }
    finally { setBusy(""); }
  };
  const create = async () => {
    const taskGoals = Object.fromEntries(Object.entries(taskGoalDrafts).map(([id, value]) => [id, Number(value)]));
    const result = await mutate("create", "/api/monitors", { method: "POST", body: JSON.stringify({ url: addUrl, baseGoal: addGoal, taskGoals }) }, "监控已创建");
    if (result) { setShowAdd(false); setPreview(null); setTaskGoalDrafts({}); setAddUrl(""); setSelectedId(result.id); }
  };
  const saveTarget = async () => {
    if (!selected || !targetTask || targetValue === "") return;
    const result = await mutate("target", `/api/monitors/${selected.id}/tasks/${encodeURIComponent(targetTask.id)}/target`, { method: "PUT", body: JSON.stringify({ hardGoal: Number(targetValue) }) }, "目标已更新");
    if (result) { setTargetTask(null); setTargetValue(""); }
  };
  const saveGlobalPolicy = async () => {
    if (!policyDraft) return;
    const result = await mutate("policy", "/api/settings/target-policy", { method: "PUT", body: JSON.stringify(policyDraft) }, "已保存");
    if (result) setPolicyDraft(result);
  };
  const saveCampaignPolicy = async () => {
    if (!selected || !campaignPolicyDraft) return;
    const result = await mutate("campaign-policy", `/api/monitors/${selected.id}/target-policy`, { method: "PUT", body: JSON.stringify(campaignPolicyDraft) }, "已保存");
    if (result) setCampaignPolicyDraft(result);
  };
  const saveManual = async () => {
    if (!selected || !evidenceTask || manualValue === "") return;
    const result = await mutate("manual", `/api/monitors/${selected.id}/tasks/${encodeURIComponent(evidenceTask.id)}/manual`, { method: "PUT", body: JSON.stringify({ value: Number(manualValue) }) }, "已保存");
    if (result) { setEvidenceTask(null); setManualValue(""); setManualFile(null); }
  };
  const confirmExtraction = (evidence: Evidence) => evidence.extraction && mutate(
    `extract-${evidence.extraction.id}`,
    `/api/extractions/${evidence.extraction.id}`,
    { method: "PATCH", body: JSON.stringify({ value: evidence.extraction.extracted_value }) },
    "已确认",
  );
  const uploadEvidence = async () => {
    if (!selected || !evidenceTask || !manualFile) return;
    setBusy("upload");
    try {
      const form = new FormData(); form.append("file", manualFile);
      const response = await fetch(`/api/monitors/${selected.id}/tasks/${encodeURIComponent(evidenceTask.id)}/evidence`, { method: "POST", body: form });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "上传失败");
      await load(true); setEvidenceTask(null); setManualFile(null); setManualValue(""); setNotice("已上传");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "上传失败"); }
    finally { setBusy(""); }
  };
  const openBaselineEditor = async (task: Task) => {
    if (!selected) return;
    setBaselineTask(task);
    setBaselineValue(task.effectiveBaseline == null ? "" : String(task.effectiveBaseline));
    setBaselineEffectiveAt(localInputTimeFor(task.baselineOverride?.effective_at ?? task.tracking_start_at ?? selected.start_at));
    setBaselineReason(""); setBaselineFile(null); setBaselineHistoryData(null);
    try {
      const response = await fetch(`/api/monitors/${selected.id}/tasks/${encodeURIComponent(task.id)}/baseline-history`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "基线记录加载失败");
      setBaselineHistoryData(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "基线记录加载失败"); }
  };
  const saveBaseline = async () => {
    if (!selected || !baselineTask || baselineValue === "" || !baselineEffectiveAt) return;
    setBusy("baseline");
    try {
      let evidenceId: string | null = null;
      if (baselineFile) {
        const form = new FormData(); form.append("file", baselineFile);
        const upload = await fetch(`/api/monitors/${selected.id}/tasks/${encodeURIComponent(baselineTask.id)}/evidence`, { method: "POST", body: form });
        const uploadResult = await upload.json();
        if (!upload.ok) throw new Error(uploadResult.error || "截图上传失败");
        evidenceId = uploadResult.uploadedEvidenceId ?? null;
      }
      const response = await fetch(`/api/monitors/${selected.id}/tasks/${encodeURIComponent(baselineTask.id)}/baseline`, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ value: Number(baselineValue), effectiveAt: new Date(baselineEffectiveAt).toISOString(), reason: baselineReason, evidenceId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "保存失败");
      await load(true); setBaselineTask(null); setBaselineHistoryData(null); setNotice("基线已更新");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "保存失败"); }
    finally { setBusy(""); }
  };
  const restoreBaseline = async (version: BaselineOverride) => {
    if (!selected || !baselineTask) return;
    const result = await mutate(`baseline-restore-${version.id}`, `/api/monitors/${selected.id}/tasks/${encodeURIComponent(baselineTask.id)}/baseline/${encodeURIComponent(version.id)}/restore`, { method: "POST", body: "{}" }, "基线已恢复");
    if (result) { setBaselineTask(null); setBaselineHistoryData(null); }
  };
  const saveIntervention = async () => {
    if (!selected) return;
    const payload = { kind: intervention.kind, happenedAt: new Date(intervention.happenedAt).toISOString(), costUsd: intervention.costUsd ? Number(intervention.costUsd) : null, before: intervention.before ? { value: intervention.before } : null, after: intervention.after ? { value: intervention.after } : null, notes: intervention.notes };
    const result = await mutate("intervention", `/api/monitors/${selected.id}/interventions`, { method: "POST", body: JSON.stringify(payload) }, "已保存");
    if (result) setIntervention({ kind: "extend", happenedAt: localInputTime(), costUsd: "", before: "", after: "", notes: "" });
  };
  const queueAction = async (item: ScreenshotQueueItem, action: "prioritize" | "run_now" | "pause" | "resume" | "retry") => {
    const runNowMessage = data && data.screenshots.summary.processing >= data.screenshots.summary.concurrency ? "等待当前截图完成" : "已开始处理";
    const messages = { prioritize: "已置顶", run_now: runNowMessage, pause: "已暂停", resume: "已恢复", retry: "已重新排队" };
    const result = await mutate(`queue-${item.id}-${action}`, `/api/evidence/${encodeURIComponent(item.id)}/queue`, { method: "PATCH", body: JSON.stringify({ action }) }, messages[action]);
    if (result && action === "run_now") window.setTimeout(() => { void load(true); }, 2500);
  };
  const changeQueueStatus = async () => {
    if (!data) return;
    const paused = !data.screenshots.settings.paused;
    await mutate("queue-status", "/api/screenshots/queue/status", { method: "PATCH", body: JSON.stringify({ paused }) }, paused ? "队列已暂停" : "队列已恢复");
    if (!paused) window.setTimeout(() => { void load(true); }, 2500);
  };
  const reorderQueue = async (targetId: string) => {
    if (!data || !draggingId || draggingId === targetId) return setDraggingId(null);
    const reorderable = data.screenshots.queue.filter((item) => item.status !== "processing");
    const from = reorderable.findIndex((item) => item.id === draggingId);
    const to = reorderable.findIndex((item) => item.id === targetId);
    if (from < 0 || to < 0) return setDraggingId(null);
    const next = [...reorderable];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraggingId(null);
    await mutate("queue-order", "/api/screenshots/queue/order", {
      method: "PUT",
      body: JSON.stringify({ revision: data.screenshots.settings.revision, ids: next.map((item) => item.id) }),
    }, "顺序已保存");
  };

  if (loading) return <main className="loading-screen"><div className="loading-mark">TP</div><h1>正在加载</h1></main>;

  return <div className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={() => setView("monitor")}><span>TP</span><b>Taskon Pulse</b></button>
      <nav><button className={view === "monitor" ? "active" : ""} onClick={() => setView("monitor")}>监控</button><button className={view === "screenshots" ? "active" : ""} onClick={() => setView("screenshots")}>截图</button><button className={view === "archives" ? "active" : ""} onClick={() => setView("archives")}>存档</button><button className={view === "learning" ? "active" : ""} onClick={() => setView("learning")}>模型</button><button className={view === "settings" ? "active" : ""} onClick={() => setView("settings")}>目标</button></nav>
      <div className="scheduler-stack">
        <div className={`scheduler ${state.key}`}><i /><span>数据</span><small>{data?.scheduler.data.lastRunAt ? `${relativeTime(data.scheduler.data.lastRunAt, clock)}更新` : "尚未运行"}{selected?.status === "active" && data?.scheduler.data.nextRunAt ? ` · 下次 ${dateTime.format(new Date(data.scheduler.data.nextRunAt))}` : ""}</small></div>
        <div className={`scheduler ${data?.screenshots.settings.paused ? "paused" : data?.screenshots.summary.failed ? "stale" : "active"}`}><i /><span>截图</span><small>{data?.screenshots.settings.paused ? "已暂停" : `${data?.screenshots.summary.processing ?? 0} 处理中 · ${data?.screenshots.summary.waiting ?? 0} 等待`}</small></div>
      </div>
      <button className="secondary add-button" onClick={() => setShowAdd(true)}>＋ 监控</button>
    </header>

    {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError("")}>×</button></div>}
    {notice && <div className="toast">{notice}</div>}

    {view === "monitor" && data && selected && <main className="dashboard">
      <aside className="campaign-rail">
        <div className="rail-heading"><h2>活动</h2><b>{data.monitors.length}</b></div>
        <div className="campaign-list">{data.monitors.map((monitor) => {
          const task = monitor.tasks.find((item) => item.platform === "taskon");
          const delivery = monitor.deliverySummary.primaryTask;
          const itemRisk = monitor.deliverySummary.status;
          const displayName = campaignDisplayName(monitor.name, monitor.taskon_id);
          return <button key={monitor.id} className={`campaign-item ${monitor.id === selected.id ? "selected" : ""}`} onClick={() => selectMonitor(monitor.id)}>
            <span className="campaign-name"><strong title={displayName}>{displayName}</strong><StatusPill risk={itemRisk} /></span>
            <span className="campaign-count"><b>{delivery ? growthText(delivery) : "—"}</b><small>/ {number.format(delivery?.hardGoal ?? monitor.base_goal)}</small></span>
            <span className="mini-progress" style={progressVars(progress(delivery?.actualGrowth ?? null, delivery?.operationalGoal ?? monitor.base_goal))}><i /></span>
            <span className="campaign-foot"><small>参与 {number.format(task?.current_value ?? 0)} · {monitor.status === "paused" ? "已暂停" : `剩 ${Math.max(0, Math.ceil((Date.parse(monitor.end_at) - clock) / 86_400_000))} 天`}</small><small>{delivery?.forecast ? `预计 ${signed(delivery.forecast.p50)}` : "等待社媒数据"}</small></span>
          </button>;
        })}</div>
      </aside>

      <section className="main-column">
        <section className="hero-card">
          <div className="hero-title"><div><h1 title={campaignDisplayName(selected.name, selected.taskon_id)}>{campaignDisplayName(selected.name, selected.taskon_id)}</h1><p>Taskon #{selected.taskon_id} · 截止 {dateTime.format(new Date(selected.end_at))} · 剩余 {daysLeft} 天</p></div>
            <div className="hero-actions"><StatusPill risk={risk} /><button className="secondary" disabled={busy === "refresh" || selected.status !== "active"} onClick={refresh}>{busy === "refresh" ? "更新中" : "立即更新"}</button>{selected.status !== "completed" && <button className="secondary" disabled={busy === "status"} onClick={changeStatus}>{busy === "status" ? "处理中" : selected.status === "paused" ? "恢复" : "暂停"}</button>}<button className="secondary" disabled={busy === "archive"} onClick={archiveSelected}>{busy === "archive" ? "处理中" : "归档活动"}</button><a href={selected.taskon_url} target="_blank" rel="noreferrer">打开任务 ↗</a></div>
          </div>
          {stale && <div className="data-warning">数据延迟 · 已超过 2 小时</div>}
          {targetPendingCount > 0 && <div className="target-warning">目标待设置 · {targetPendingCount} 项社媒任务继续采集，但暂不参与预测和风险</div>}
          {(estimatedGapCount > 0 || missingGapCount > 0) && <div className="baseline-warning">基线缺口 · {estimatedGapCount > 0 ? `${estimatedGapCount} 项已估算` : ""}{estimatedGapCount > 0 && missingGapCount > 0 ? " · " : ""}{missingGapCount > 0 ? `${missingGapCount} 项待补数据` : ""}</div>}
          <div className="dual-progress"><div className="progress-copy"><span>{primaryDelivery?.growthMode === "estimated" ? "估算增长" : "实际增长"}{primaryDelivery ? ` · ${cleanTaskLabel(selected.tasks.find((task) => task.id === primaryDelivery.taskId) ?? taskonTask!)}` : ""}</span><strong>{primaryDelivery ? growthText(primaryDelivery) : "—"}</strong><small>{primaryDelivery?.baseline == null ? "基线缺失" : `${baselineSourceLabel[primaryDelivery.baselineSource] ?? "基线"} ${number.format(primaryDelivery.baseline)} · 当前 ${number.format(primaryDelivery.current ?? 0)}${primaryDelivery.currentAt ? ` · ${relativeTime(primaryDelivery.currentAt, clock)}更新` : ""}`}</small></div>
            <div className="progress-track-wrap"><div className="target-labels"><span>硬标准 {number.format(primaryDelivery?.hardGoal ?? selected.base_goal)}</span><span>运营目标 {number.format(primaryDelivery?.operationalGoal ?? selected.base_goal)}</span></div><div className="dual-track"><span className="hard-fill" style={{ width: `${overviewProgress.hardWidth}%` }} /><span className="operating-fill" style={{ left: `${overviewProgress.operatingLeft}%`, width: `${overviewProgress.operatingWidth}%` }} /><i className="hard-marker" style={{ left: `${overviewProgress.hardMarker}%` }} /></div><div className="progress-legend"><span><i className="hard" />硬标准</span><span><i className="operating" />运营目标</span><b>{primaryDelivery?.actualGrowth == null ? "—" : `${number.format(progress(primaryDelivery.actualGrowth, primaryDelivery.hardGoal))}%`}</b></div></div>
          </div>
          <div className="metric-strip"><div><span>活动参与</span><strong>{selected.participationSummary.current == null ? "—" : number.format(selected.participationSummary.current)}</strong><small>{selected.participationSummary.forecast ? `预计 ${number.format(selected.participationSummary.forecast.p50)}` : "Taskon 参考值"}</small></div><div><span>参与转化</span><strong>{primaryDelivery?.deliveryRate == null ? "—" : `${number.format(primaryDelivery.deliveryRate * 100)}%`}</strong><small>{primaryDelivery?.deliveryRate != null && primaryDelivery.deliveryRate < .55 ? "实际增长偏低" : primaryDelivery?.deliveryRate != null && primaryDelivery.deliveryRate > 1.2 ? "存在任务外增长" : "增长 / 参与"}</small></div><div><span>目标缺口</span><strong>{gapText(primaryDelivery)}</strong><small>距硬标准</small></div><div><span>预计结果</span><strong>{summaryForecast ? `${signed(summaryForecast.p10)}～${signed(summaryForecast.p90)}` : "等待数据"}</strong><small>{summaryForecast ? `中位 ${signed(summaryForecast.p50)}` : "—"}</small></div><div><span>日增 / 所需</span><strong>{summaryForecast ? `${summaryForecast.rate_24h == null ? "—" : number.format(summaryForecast.rate_24h * 24)} / ${summaryForecast.required_hard_rate == null ? "—" : number.format(summaryForecast.required_hard_rate * 24)}` : "—"}</strong><small>人 / 天</small></div></div>
        </section>

        <section className="section-card chart-card"><div className="section-heading"><h2>交付趋势</h2><span>{selected.timeline.series.length} 项社媒任务 · {selected.timeline.series.reduce((sum, item) => sum + item.actual.length, 0)} 个真实点</span></div><TimelineChart key={selected.id} monitor={selected} /></section>

        <section className="section-card"><div className="section-heading"><h2>任务数据</h2><span>X 130% · TG/DC 120%</span></div><div className="task-table"><div className="task-row table-head"><span>任务</span><span>当前 / 基线</span><span>硬标准</span><span>运营目标</span><span>趋势</span><span>证据</span></div>
          {selected.tasks.map((task) => {
            if (task.platform === "taskon") return <div className="task-row reference-row" key={task.id}><span className="task-name"><i className="platform taskon">Taskon</i><b>参与人数</b><em>参考</em></span><span><strong>{task.current_value == null ? "待采集" : number.format(task.current_value)}</strong><small>{task.current_at ? `${relativeTime(task.current_at, clock)}更新` : "等待数据"}</small></span><span><strong>—</strong><small>不作为目标</small></span><span><strong>—</strong><small>不参与风险</small></span><span><small>每小时采集</small></span><span className="evidence-cell"><small>不需要证据</small></span></div>;
            const taskEvidence = selected.evidence.filter((item) => item.task_id === task.id && (item.kind === "baseline" || item.kind === "final" || item.kind === "manual"));
            const latestEvidence = taskEvidence[0];
            const availableEvidence = taskEvidence.find((item) => item.object_key);
            const progressValue = task.actualGrowth;
            const socialTask = ["x", "telegram", "discord"].includes(task.platform);
            const hasTarget = socialTask && task.goalConfigured;
            const baselineCopy = task.baselineSource === "manual" && task.baselineOverride
              ? `人工基线 ${number.format(task.baselineOverride.value)} · 当前 ${number.format(task.current_value ?? 0)}`
              : task.baselineGap.status === "estimated" && task.baselineEstimate
              ? `首次 ${number.format(task.baseline_value ?? task.current_value ?? 0)} · 估算开始 ${number.format(task.baselineEstimate.p10)}–${number.format(task.baselineEstimate.p90)}`
              : task.baselineGap.status === "missing"
                ? `基线缺失 · ${number.format(task.baselineGap.hours)}h`
                : `基线 ${task.baseline_value == null ? "—" : number.format(task.baseline_value)} · ${task.precision === "approximate" ? "近似" : task.precision === "manual" ? "人工" : "公开"}`;
            return <div className={`task-row ${socialTask && !hasTarget ? "target-pending-row" : ""}`} key={task.id}><span className="task-name"><i className={`platform ${task.platform}`}>{platformLabel[task.platform] ?? "?"}</i><b title={cleanTaskLabel(task)}>{cleanTaskLabel(task)}</b>{Boolean(task.strict_new) && <em>严格新增</em>}</span><span><strong>{progressValue == null ? "待采集" : growthText(task)}</strong><small>{baselineCopy}</small><small>{task.current_at ? `${task.currentDataStatus === "delayed" ? "数据延迟 · " : ""}${relativeTime(task.current_at, clock)}更新` : "等待当前数据"}</small></span><span className="target-cell"><strong>{hasTarget ? number.format(task.hard_goal) : socialTask ? "待设置" : "—"}</strong>{socialTask && ["active", "paused"].includes(selected.status) && <button onClick={() => { setTargetTask(task); setTargetValue(hasTarget ? String(task.hard_goal) : ""); }}>{hasTarget ? "修改" : "设置目标"}</button>}<small>{hasTarget ? "100%" : socialTask ? "不参与风险" : "不适用"}</small></span><span><strong>{hasTarget ? number.format(task.operational_goal) : "—"}</strong><small>{hasTarget ? `${number.format(task.operational_goal / Math.max(1, task.hard_goal) * 100)}%` : "设置后自动计算"}</small></span><span className="forecast-cell"><Sparkline task={task} />{!hasTarget && socialTask ? <small>等待设置目标</small> : task.forecast ? <small>预计 {signed(task.forecast.p50)} · <b className={task.forecast.status}>{riskLabel[task.forecast.status]}</b></small> : <small>等待数据</small>}</span><span className="evidence-cell"><span className="evidence-actions"><button onClick={() => void openBaselineEditor(task)}>改基线</button>{availableEvidence && <a href={`/api/evidence/${availableEvidence.id}`} target="_blank">查看</a>}{latestEvidence?.extraction?.status === "review" && <button onClick={() => void confirmExtraction(latestEvidence)}>确认 {number.format(latestEvidence.extraction.extracted_value ?? 0)}</button>}<button onClick={() => { setEvidenceTask(task); setManualValue(task.current_value == null ? "" : String(task.current_value)); setManualFile(null); }}>补证</button></span><small>{latestEvidence?.extraction?.status === "review" ? "AI 待确认" : evidenceLabel[latestEvidence?.status ?? ""] ?? "暂无基线截图"}</small></span></div>;
          })}</div>{selected.retiredTasks.length > 0 && <details className="retired-tasks"><summary>已移除任务 {selected.retiredTasks.length}</summary><div>{selected.retiredTasks.map((task) => <span key={task.id}><b>{cleanTaskLabel(task)}</b><small>{task.removed_at ? `${dateTime.format(new Date(task.removed_at))}移除` : "已移除"} · 不参与当前监控</small></span>)}</div></details>}</section>
      </section>

      <aside className="decision-column"><section className="decision-card"><div className="section-heading compact"><h2>缺口与建议</h2></div><div className={`decision-callout ${risk}`}><StatusPill risk={risk} /><strong>{risk === "data_missing" ? targetPendingCount > 0 && !primaryDelivery ? `${targetPendingCount} 项任务待设置目标` : "缺少社媒基线或当前值" : risk === "red" ? `硬标准还差 ${gapText(primaryDelivery)}` : risk === "yellow" ? `运营目标还差 ${gapText(primaryDelivery, "operational")}` : "预计达成运营目标"}</strong></div><div className="decision-grid"><div><span>剩余时间</span><strong>{daysLeft} 天</strong></div><div><span>建议延期</span><strong>{summaryForecast?.details.extensionDays == null ? "—" : `${summaryForecast.details.extensionDays} 天`}</strong></div><div><span>达标概率</span><strong>{summaryForecast?.probability == null ? "—" : `${summaryForecast.probability}%`}</strong></div><div><span>预算参考</span><strong>{summaryForecast && data.learning.averageCpa != null ? `$${number.format((summaryForecast.details.hardGap ?? 0) * data.learning.averageCpa)}` : "—"}</strong></div></div><div className="alert-list"><h3>预警</h3>{selected.alerts.length ? selected.alerts.slice(0, 4).map((alert) => <div className={`alert-item ${alert.severity}`} key={alert.id}><i /><span>{alert.message}</span></div>) : <p className="empty-copy">暂无预警</p>}</div></section>

        <details className="decision-card intervention-card"><summary><span>记录措施</span><b>{selected.interventions.length}</b></summary><div className="intervention-form"><label>类型<select value={intervention.kind} onChange={(event) => setIntervention({ ...intervention, kind: event.target.value })}><option value="extend">延期</option><option value="budget">追加预算</option><option value="external">外部增长</option><option value="threshold">调整门槛</option><option value="boost">Boost</option></select></label><label>时间<input type="datetime-local" value={intervention.happenedAt} onChange={(event) => setIntervention({ ...intervention, happenedAt: event.target.value })} /></label><div className="split-fields"><label>修改前<input value={intervention.before} onChange={(event) => setIntervention({ ...intervention, before: event.target.value })} placeholder="原值" /></label><label>修改后<input value={intervention.after} onChange={(event) => setIntervention({ ...intervention, after: event.target.value })} placeholder="新值" /></label></div><label>成本（USD）<input inputMode="decimal" value={intervention.costUsd} onChange={(event) => setIntervention({ ...intervention, costUsd: event.target.value })} placeholder="可选" /></label><label>备注<textarea value={intervention.notes} onChange={(event) => setIntervention({ ...intervention, notes: event.target.value })} /></label><button className="primary full" disabled={busy === "intervention"} onClick={saveIntervention}>{busy === "intervention" ? "保存中" : "保存措施"}</button></div>{selected.interventions.length > 0 && <div className="intervention-list">{selected.interventions.slice(0, 3).map((item) => <div key={item.id}><strong>{interventionLabel[item.kind] ?? "措施"}</strong><span>{dateTime.format(new Date(item.happened_at))}</span><small>{item.effect?.changePercent == null ? "效果采集中" : `日增 ${item.effect.changePercent >= 0 ? "+" : ""}${item.effect.changePercent}%`}</small></div>)}</div>}</details>

        <section className="decision-card capture-card"><div className="section-heading compact"><h2>社媒基线</h2><button className="text-button" onClick={() => setView("screenshots")}>查看队列</button></div><div className="capture-usage"><span style={progressVars(progress(selected.capture.baselineCompleted, selected.capture.baselineTotal))}><i /></span><small>已完成 {selected.capture.baselineCompleted}/{selected.capture.baselineTotal} · 排队 {selected.capture.pending}{selected.capture.baselineFailed > 0 ? ` · 失败 ${selected.capture.baselineFailed}` : ""}</small></div></section>
      </aside>
    </main>}

    {view === "monitor" && data && !selected && <main className="single-view empty-state"><h1>暂无运行中的活动</h1><p>已结束或手动归档的活动保留在存档页。</p><div><button className="primary" onClick={() => setShowAdd(true)}>添加监控</button><button className="secondary" onClick={() => setView("archives")}>查看归档</button></div></main>}

    {view === "screenshots" && data && <main className="single-view screenshot-view">
      <div className="page-heading"><div><h1>截图队列</h1><p>新活动自动置顶，最多同时处理 3 张</p></div><div className="queue-toolbar"><span className={`queue-run-state ${data.screenshots.settings.paused ? "paused" : "active"}`}><i />{data.screenshots.settings.paused ? "已暂停" : "运行中"}</span><button className="secondary" disabled={busy === "queue-status"} onClick={changeQueueStatus}>{busy === "queue-status" ? "处理中" : data.screenshots.settings.paused ? "恢复队列" : "暂停队列"}</button></div></div>
      <div className="queue-stats"><div><span>等待</span><strong>{data.screenshots.summary.waiting}</strong></div><div><span>处理中</span><strong>{data.screenshots.summary.processing} / {data.screenshots.summary.concurrency}</strong></div><div><span>需处理</span><strong>{data.screenshots.summary.failed}</strong></div><div><span>今日用量</span><strong>{number.format(data.screenshots.summary.todayBrowserMs / 1000)}s</strong><small>/ 590s 保护线</small></div></div>
      <section className="queue-panel">
        <div className="queue-panel-head"><div><h2>待处理</h2><span>{data.screenshots.summary.cadence} · 下次 {dateTime.format(new Date(data.screenshots.summary.nextRunAt))}</span></div><small>拖动手柄调整顺序</small></div>
        <div className="queue-list">
          {data.screenshots.queue.length === 0 && <div className="queue-empty">队列为空</div>}
          {data.screenshots.queue.map((item) => {
            const canDrag = item.status !== "processing";
            const eta = item.estimatedStartAt && item.estimatedFinishAt
              ? `${dateTime.format(new Date(item.estimatedStartAt))}–${dateTime.format(new Date(item.estimatedFinishAt))}`
              : item.status === "paused" ? "恢复后计算" : item.status === "failed" || item.status === "blocked" ? "等待处理" : "计算中";
            return <div key={item.id} className={`queue-row ${draggingId === item.id ? "dragging" : ""}`} onDragOver={(event) => canDrag && event.preventDefault()} onDrop={() => { if (canDrag) void reorderQueue(item.id); }}>
              <span className={`drag-handle ${canDrag ? "" : "disabled"}`} draggable={canDrag} onDragStart={() => setDraggingId(item.id)} onDragEnd={() => setDraggingId(null)} aria-label="拖动排序">⋮⋮</span>
              <span className={`platform ${item.platform}`}>{platformLabel[item.platform] ?? "?"}</span>
              <span className="queue-task"><strong title={item.task_label ?? ""}>{(item.task_label ?? "社媒任务").replace(/^(?:Taskon|X|Telegram|Discord)\s*[·\-:]\s*/i, "")}</strong><small title={campaignDisplayName(item.monitor_name, item.taskon_id)}>{campaignDisplayName(item.monitor_name, item.taskon_id)}</small></span>
              <span className="queue-meta"><b className={`queue-status ${item.status}`}>{evidenceLabel[item.status] ?? item.status}</b><small>{item.status === "processing" ? "已占用并发位" : `队列 ${item.position ?? "—"} · 尝试 ${item.attempt_count}/3`}</small></span>
              <span className="queue-eta"><strong>{eta}</strong><small>{item.next_attempt_at ? `最早重试 ${dateTime.format(new Date(item.next_attempt_at))}` : `排队 ${relativeTime(item.queued_at ?? item.captured_at, clock)}`}</small></span>
              <span className="queue-actions">
                {item.status === "processing" ? <small>处理中</small> : item.status === "paused" ? <button onClick={() => void queueAction(item, "resume")}>恢复</button> : <>
                  <button onClick={() => void queueAction(item, "prioritize")}>置顶</button>
                  <button className="accent" onClick={() => void queueAction(item, "run_now")}>立即执行</button>
                  {["failed", "blocked", "retry_wait", "quota_wait"].includes(item.status) && <button onClick={() => void queueAction(item, "retry")}>重试</button>}
                  <button onClick={() => void queueAction(item, "pause")}>暂停</button>
                </>}
              </span>
            </div>;
          })}
        </div>
      </section>
      <section className="queue-panel completed-panel"><div className="queue-panel-head"><div><h2>最近完成</h2><span>累计 {data.screenshots.summary.completed}</span></div></div><div className="completed-list">{data.screenshots.completed.slice(0, 12).map((item) => <div key={item.id}><span className={`platform ${item.platform}`}>{platformLabel[item.platform] ?? "?"}</span><span><strong>{item.task_label ?? "社媒任务"}</strong><small title={campaignDisplayName(item.monitor_name, item.taskon_id)}>{campaignDisplayName(item.monitor_name, item.taskon_id)}</small></span><time>{dateTime.format(new Date(item.completed_at ?? item.captured_at))}</time><a href={`/api/evidence/${item.id}`} target="_blank">查看</a></div>)}</div></section>
    </main>}

    {view === "archives" && data && <main className="single-view archive-view">
      <div className="page-heading"><div><h1>存档</h1><p>云端每日生成，下载后保存到本地</p></div><button className="primary" disabled={busy === "archive-create-all"} onClick={() => void createArchive()}>{busy === "archive-create-all" ? "生成中" : "生成全量存档"}</button></div>
      <div className="archive-stats"><div><span>云端备份</span><strong>{data.archives.find((item) => item.scope === "all" && item.status === "ready")?.generated_at ? dateTime.format(new Date(data.archives.find((item) => item.scope === "all" && item.status === "ready")!.generated_at!)) : "尚未生成"}</strong></div><div><span>本地下载</span><strong>{data.archives.find((item) => item.downloaded_at)?.downloaded_at ? dateTime.format(new Date(data.archives.find((item) => item.downloaded_at)!.downloaded_at!)) : "尚未下载"}</strong></div><div><span>已归档活动</span><strong>{data.archivedMonitors.length}</strong></div></div>
      <section className="archive-panel"><div className="archive-panel-head"><h2>活动归档</h2><span>归档停止采集，历史数据保留</span></div>{data.archivedMonitors.length === 0 ? <div className="queue-empty">暂无归档活动</div> : <div className="archive-list">{data.archivedMonitors.map((monitor) => {
        const archive = data.archives.find((item) => item.monitor_id === monitor.id && item.status === "ready");
        const displayName = campaignDisplayName(monitor.name, monitor.taskon_id);
        return <div className="archive-monitor" key={monitor.id}><span><strong title={displayName}>{displayName}</strong><small>{monitor.status === "completed" ? "已结束" : "已归档"} · 参与 {number.format(monitor.participationSummary.current ?? 0)}</small></span><span><strong>{monitor.deliverySummary.primaryTask ? `${monitor.deliverySummary.primaryTask.growthMode === "estimated" ? "估算" : "实际"} ${growthText(monitor.deliverySummary.primaryTask)}` : "交付数据缺失"}</strong><small>{monitor.deliverySummary.taskCount} 项社媒任务</small></span><span className="archive-actions">{archive && <button onClick={() => void downloadArchive(archive)}>{archive.downloaded_at ? "重新下载" : "下载存档"}</button>}<button disabled={busy === `archive-create-${monitor.id}`} onClick={() => void createArchive(monitor.id)}>{busy === `archive-create-${monitor.id}` ? "生成中" : "生成存档"}</button><button onClick={() => void restoreMonitor(monitor)}>恢复</button><button className="danger" onClick={() => { setDeleteTarget(monitor); setDeleteConfirmation(""); }}>永久删除</button></span></div>;
      })}</div>}</section>
      <section className="archive-panel"><div className="archive-panel-head"><h2>备份文件</h2><span>Excel、社媒证据、清单和校验值</span></div><div className="archive-files">{data.archives.length === 0 ? <div className="queue-empty">尚未生成存档</div> : data.archives.slice(0, 30).map((archive) => <div key={archive.id}><span><strong>{archive.file_name}</strong><small>{archive.scope === "all" ? "全部活动" : archive.monitor_name ?? "活动存档"} · 数据截至 {dateTime.format(new Date(archive.data_cutoff_at))}</small></span><span><strong>{fileSize(archive.size_bytes)}</strong><small>{archive.status === "ready" ? archive.downloaded_at ? `已下载 ${dateTime.format(new Date(archive.downloaded_at))}` : "云端已备份" : archive.status === "failed" ? "生成失败" : "生成中"}</small></span>{archive.status === "ready" ? <button disabled={busy === `archive-download-${archive.id}`} onClick={() => void downloadArchive(archive)}>{busy === `archive-download-${archive.id}` ? "下载中" : "下载"}</button> : <span />}</div>)}</div></section>
    </main>}

    {view === "learning" && data && <main className="single-view"><div className="page-heading"><h1>模型</h1><span className="model-badge">robust-decay-v1</span></div><div className="learning-stats"><div><span>历史样本</span><strong>{data.learning.historicalSamples}</strong></div><div><span>完整曲线</span><strong>{data.learning.completeCurves}</strong></div><div><span>升级门槛</span><strong>{data.learning.upgradeThreshold}</strong></div><div><span>最近检查</span><strong>{data.learning.lastRun ? relativeTime(String(data.learning.lastRun.started_at ?? ""), clock) : "—"}</strong></div></div><div className="model-grid"><section className="policy-card"><h2>训练状态</h2><dl><div><dt>当前模型</dt><dd>实时速度＋相似样本</dd></div><div><dt>完整样本</dt><dd>{data.learning.completeCampaigns} / {data.learning.upgradeThreshold}</dd></div><div><dt>升级条件</dt><dd>样本外误差改善 ≥10%</dd></div><div><dt>验证结果</dt><dd>{data.learning.model?.validation_error == null ? "样本积累中" : String(data.learning.model.validation_error)}</dd></div></dl></section><section className="policy-card"><h2>数据质量</h2><dl><div><dt>Taskon</dt><dd>精确</dd></div><div><dt>X / TG</dt><dd>公开值或人工值</dd></div><div><dt>Discord</dt><dd>近似值</dd></div><div><dt>基线缺口</dt><dd>P10–P90 估算</dd></div></dl></section></div></main>}

    {view === "settings" && data && policyDraft && <main className="single-view settings-view"><div className="page-heading"><h1>目标</h1><span className="model-badge">v{data.settings.targetPolicy.version}</span></div><section className="policy-card"><div className="policy-title"><h2>全局策略</h2><span>硬标准 100%</span></div><div className="policy-grid"><label><span>X目标</span><div><input type="number" min="1" max="3" step="0.05" value={policyDraft.xTargetRate} onChange={(event) => setPolicyDraft({ ...policyDraft, xTargetRate: Number(event.target.value) })} /><b>×</b></div></label><label><span>TG目标</span><div><input type="number" min="1" max="3" step="0.05" value={policyDraft.telegramTargetRate} onChange={(event) => setPolicyDraft({ ...policyDraft, telegramTargetRate: Number(event.target.value) })} /><b>×</b></div></label><label><span>DC目标</span><div><input type="number" min="1" max="3" step="0.05" value={policyDraft.discordTargetRate} onChange={(event) => setPolicyDraft({ ...policyDraft, discordTargetRate: Number(event.target.value) })} /><b>×</b></div></label><label><span>X留存</span><div><input type="number" min="0.1" max="1.5" step="0.05" value={policyDraft.xRetentionRate} onChange={(event) => setPolicyDraft({ ...policyDraft, xRetentionRate: Number(event.target.value) })} /><b>×</b></div></label><label><span>TG留存</span><div><input type="number" min="0.1" max="1.5" step="0.05" value={policyDraft.telegramRetentionRate} onChange={(event) => setPolicyDraft({ ...policyDraft, telegramRetentionRate: Number(event.target.value) })} /><b>×</b></div></label><label><span>DC留存</span><div><input type="number" min="0.1" max="1.5" step="0.05" value={policyDraft.discordRetentionRate} onChange={(event) => setPolicyDraft({ ...policyDraft, discordRetentionRate: Number(event.target.value) })} /><b>×</b></div></label></div><button className="primary" disabled={busy === "policy"} onClick={saveGlobalPolicy}>{busy === "policy" ? "保存中" : "保存策略"}</button></section><section className="policy-card"><div className="policy-title"><h2>活动覆盖</h2><span>独立于全局策略</span></div><div className="override-row"><select value={selectedId} onChange={(event) => selectMonitor(event.target.value)}>{data.monitors.map((monitor) => <option key={monitor.id} value={monitor.id} title={campaignDisplayName(monitor.name, monitor.taskon_id)}>{campaignDisplayName(monitor.name, monitor.taskon_id)}</option>)}</select>{campaignPolicyDraft && <div className="override-inputs"><label>X目标<input type="number" min="1" max="3" step="0.05" value={campaignPolicyDraft.xTargetRate} onChange={(event) => setCampaignPolicyDraft({ ...campaignPolicyDraft, xTargetRate: Number(event.target.value) })} /></label><label>TG目标<input type="number" min="1" max="3" step="0.05" value={campaignPolicyDraft.telegramTargetRate} onChange={(event) => setCampaignPolicyDraft({ ...campaignPolicyDraft, telegramTargetRate: Number(event.target.value) })} /></label><label>DC目标<input type="number" min="1" max="3" step="0.05" value={campaignPolicyDraft.discordTargetRate} onChange={(event) => setCampaignPolicyDraft({ ...campaignPolicyDraft, discordTargetRate: Number(event.target.value) })} /></label><label>X留存<input type="number" min=".1" max="1.5" step=".05" value={campaignPolicyDraft.xRetentionRate} onChange={(event) => setCampaignPolicyDraft({ ...campaignPolicyDraft, xRetentionRate: Number(event.target.value) })} /></label><label>TG留存<input type="number" min=".1" max="1.5" step=".05" value={campaignPolicyDraft.telegramRetentionRate} onChange={(event) => setCampaignPolicyDraft({ ...campaignPolicyDraft, telegramRetentionRate: Number(event.target.value) })} /></label><label>DC留存<input type="number" min=".1" max="1.5" step=".05" value={campaignPolicyDraft.discordRetentionRate} onChange={(event) => setCampaignPolicyDraft({ ...campaignPolicyDraft, discordRetentionRate: Number(event.target.value) })} /></label></div>}<button className="secondary" disabled={busy === "campaign-policy"} onClick={saveCampaignPolicy}>{busy === "campaign-policy" ? "保存中" : "保存覆盖"}</button></div></section></main>}

    {showAdd && <div className="modal-backdrop" onMouseDown={() => setShowAdd(false)}><section className="modal add-monitor-modal" onMouseDown={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setShowAdd(false)}>×</button><h2>添加监控</h2><label>Taskon 链接<input value={addUrl} onChange={(event) => { setAddUrl(event.target.value); setPreview(null); setTaskGoalDrafts({}); }} placeholder="https://taskon.xyz/quest/..." /></label><button className="secondary full" disabled={!addUrl || busy === "preview"} onClick={previewLink}>{busy === "preview" ? "解析中" : "解析任务"}</button>{preview && <div className="preview-box"><strong title={campaignDisplayName(preview.name, preview.taskonId)}>{campaignDisplayName(preview.name, preview.taskonId)}</strong><span>{preview.tasks.length} 个任务 · 截止 {dateTime.format(new Date(preview.endAt))}</span><div className="goal-fill-row"><label>批量默认目标<input type="number" min="1" step="1" value={addGoal} onChange={(event) => setAddGoal(Number(event.target.value))} /></label><button className="secondary" onClick={() => setTaskGoalDrafts(Object.fromEntries(previewSocialTasks.map((task) => [task.externalId, String(addGoal)])))}>应用到全部</button></div><div className="preview-task-goals">{previewSocialTasks.map((task) => <label key={task.externalId}><span><i className={`platform ${task.platform}`}>{platformLabel[task.platform] ?? "?"}</i><b>{task.label.replace(/^(?:Taskon|X|Telegram|Discord)\s*[·\-:]\s*/i, "")}</b>{!task.required && <em>可选</em>}</span><input type="number" min="1" step="1" value={taskGoalDrafts[task.externalId] ?? ""} onChange={(event) => setTaskGoalDrafts({ ...taskGoalDrafts, [task.externalId]: event.target.value })} aria-label={`${task.label}硬目标`} /></label>)}</div><button className="primary full" disabled={busy === "create" || !previewGoalsValid} onClick={create}>{busy === "create" ? "创建中" : "开始监控"}</button></div>}</section></div>}

    {targetTask && selected && <div className="modal-backdrop" onMouseDown={() => setTargetTask(null)}><section className="modal small target-modal" onMouseDown={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setTargetTask(null)}>×</button><h2>{targetTask.goalConfigured ? "修改任务目标" : "设置任务目标"}</h2><span className="modal-context">{platformLabel[targetTask.platform]} · {cleanTaskLabel(targetTask)}</span><div className="target-preview"><span>当前硬目标<strong>{targetTask.goalConfigured ? number.format(targetTask.hard_goal) : "未设置"}</strong></span><i>→</i><span>新运营目标<strong>{targetValue && Number(targetValue) > 0 ? number.format(Math.round(Number(targetValue) * policyTargetRate(targetTask.platform, selected.policy))) : "—"}</strong></span></div><label>硬目标<input type="number" min="1" step="1" value={targetValue} onChange={(event) => setTargetValue(event.target.value)} autoFocus /></label><small className="target-policy-copy">运营目标按当前活动策略自动计算：{number.format(policyTargetRate(targetTask.platform, selected.policy) * 100)}%</small><button className="primary full" disabled={!Number.isInteger(Number(targetValue)) || Number(targetValue) <= 0 || busy === "target"} onClick={saveTarget}>{busy === "target" ? "保存中" : "保存并重新计算"}</button></section></div>}

    {baselineTask && selected && <div className="modal-backdrop" onMouseDown={() => setBaselineTask(null)}><section className="modal baseline-modal" onMouseDown={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setBaselineTask(null)}>×</button><h2>修改开始基线</h2><span className="modal-context">{platformLabel[baselineTask.platform]} · {cleanTaskLabel(baselineTask)}</span><div className="baseline-current"><span>当前社媒值</span><strong>{baselineTask.current_value == null ? "—" : number.format(baselineTask.current_value)}</strong><small>{baselineTask.current_at ? `${dateTime.format(new Date(baselineTask.current_at))} 更新` : "等待数据"}</small></div><label>活动开始人数<input type="number" min="0" value={baselineValue} onChange={(event) => setBaselineValue(event.target.value)} /></label><label>数据对应时间<input type="datetime-local" value={baselineEffectiveAt} onChange={(event) => setBaselineEffectiveAt(event.target.value)} /></label><label>修改原因<textarea value={baselineReason} onChange={(event) => setBaselineReason(event.target.value)} placeholder="可选" /></label><label>基线截图<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setBaselineFile(event.target.files?.[0] ?? null)} /></label><button className="primary full" disabled={baselineValue === "" || !baselineEffectiveAt || busy === "baseline"} onClick={saveBaseline}>{busy === "baseline" ? "保存中" : "保存基线"}</button><div className="baseline-history"><h3>修改记录</h3>{baselineHistoryData == null ? <small>加载中</small> : baselineHistoryData.overrides.length === 0 ? <small>暂无人工修改</small> : baselineHistoryData.overrides.map((item) => <div key={item.id}><span><strong>{number.format(item.value)}</strong><small>{dateTime.format(new Date(item.created_at))} · {item.source === "restored" ? "恢复版本" : "人工填写"}{item.reason ? ` · ${item.reason}` : ""}</small></span>{item.active ? <b>当前</b> : <button disabled={busy === `baseline-restore-${item.id}`} onClick={() => void restoreBaseline(item)}>恢复</button>}</div>)}</div></section></div>}

    {evidenceTask && selected && <div className="modal-backdrop" onMouseDown={() => setEvidenceTask(null)}><section className="modal small" onMouseDown={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setEvidenceTask(null)}>×</button><h2>补充证据</h2><span className="modal-context">{platformLabel[evidenceTask.platform]} · {cleanTaskLabel(evidenceTask)}</span><label>截图<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setManualFile(event.target.files?.[0] ?? null)} /></label><button className="primary full" disabled={!manualFile || busy === "upload"} onClick={uploadEvidence}>{busy === "upload" ? "上传中" : "上传截图"}</button><div className="modal-divider"><span>或</span></div><label>当前数值<input type="number" min="0" value={manualValue} onChange={(event) => setManualValue(event.target.value)} /></label><button className="secondary full" disabled={manualValue === "" || busy === "manual"} onClick={saveManual}>{busy === "manual" ? "保存中" : "保存数值"}</button></section></div>}

    {deleteTarget && data && <div className="modal-backdrop" onMouseDown={() => setDeleteTarget(null)}><section className="modal small delete-modal" onMouseDown={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setDeleteTarget(null)}>×</button><h2>永久删除</h2><p>删除后线上数据和社媒截图将被清理。活动存档会保留 7 天。</p>{(() => { const archive = data.archives.find((item) => item.monitor_id === deleteTarget.id && item.status === "ready"); return archive ? <div className="delete-backup"><span>{archive.downloaded_at ? "本地已下载" : "请先下载存档"}</span><button onClick={() => void downloadArchive(archive)}>{archive.downloaded_at ? "重新下载" : "下载存档"}</button></div> : <div className="delete-backup"><span>尚未生成活动存档</span><button onClick={() => void createArchive(deleteTarget.id)}>生成存档</button></div>; })()}<label>输入活动完整名称确认<input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} placeholder={deleteTarget.name} /></label><button className="danger-button full" disabled={deleteConfirmation !== deleteTarget.name || busy === `delete-${deleteTarget.id}`} onClick={permanentlyDelete}>{busy === `delete-${deleteTarget.id}` ? "删除中" : "永久删除"}</button></section></div>}
  </div>;
}
