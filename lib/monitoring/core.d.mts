export type TargetPolicy = {
  hardCompletionRate: 1;
  xTargetRate: number;
  telegramTargetRate: number;
  discordTargetRate: number;
  xRetentionRate: number;
  telegramRetentionRate: number;
  discordRetentionRate: number;
  version: number;
  effectiveAt: string;
};
export const DEFAULT_TARGET_POLICY: Readonly<TargetPolicy>;
export function isSocialPlatform(platform: string): boolean;
export function normalizePolicy(value?: Partial<TargetPolicy> | Record<string, unknown>): TargetPolicy;
export function targetRateForPlatform(platform: string, policy?: TargetPolicy): number;
export function retentionRateForPlatform(platform: string, policy?: TargetPolicy): number;
export function taskonTargetRate(tasks: Array<{ platform: string; required?: boolean | number }>, policy?: TargetPolicy): number;
export function goalsForTask(baseGoal: number, platform: string, policy?: TargetPolicy): { hardGoal: number; operationalGoal: number };
export type ForecastResult = {
  current: number; hardGoal: number; operationalGoal: number; p10: number; p50: number; p90: number;
  probability: number | null; status: "red" | "yellow" | "green"; confidence: string; validChanges: number;
  remainingHours: number; rate6h: number | null; rate24h: number | null; observedRate: number | null;
  usedBaselineEstimate: boolean;
  requiredHardRate: number | null; requiredOperationalRate: number | null; hardGap: number; operationalGap: number;
  extensionDays: number | null; modelVersion: string;
  trajectory: Array<{ at: string; p10: number; p50: number; p90: number }>;
};
export function computeForecast(input: {
  current: number; hardGoal: number; operationalGoal: number; endAt: number; nowAt?: number;
  points?: Array<{ value: number; at: number; estimated?: boolean }>; priorRate?: number; strictNew?: boolean;
}): ForecastResult;
export type BaselineGapEstimate = {
  startAt: string; observedAt: string; observedValue: number; gapHours: number;
  p10: number; p50: number; p90: number; confidence: string; method: string; modelVersion: string;
  conversion: { low: number; mid: number; high: number } | null;
  curve: Array<{ at: string; p10: number; p50: number; p90: number }>;
};
export function estimateBaselineGap(input: {
  startAt: number; observedAt: number; observedValue: number; taskonValueAtObserved?: number;
  platform: string; metricType: string; strictNew?: boolean;
  conversionOverride?: { low?: number; mid: number; high?: number };
  conversionSource?: "policy" | "observed";
}): BaselineGapEstimate | null;
export type DeliveryItem = {
  taskId: string; label: string; platform: string; metricType: string; baseline: number | null;
  current: number | null; actualGrowth: number | null; growthMode: string;
  growthRange: { low: number; mid: number; high: number } | null; baselineSource: string;
  currentAt: string | null; deliveryRate: number | null; hardGoal: number; operationalGoal: number;
  hardGap: number | null; operationalGap: number | null; completionRate: number | null;
  hardGapRange: { low: number; mid: number; high: number } | null;
  operationalGapRange: { low: number; mid: number; high: number } | null;
  status: "red" | "yellow" | "green" | "data_missing"; forecast: ForecastResult | null;
};
export function computeDeliveryForecast(input: {
  currentParticipants: number;
  participantForecast: ForecastResult;
  currentGrowth: { low: number; mid: number; high: number };
  hardGoal: number;
  operationalGoal: number;
  retentionRate: number;
  baselineSource: string;
  baselineConfidence?: string | null;
}): ForecastResult & { retentionRate: number; participantForecast: { p10: number | null; p50: number | null; p90: number | null } };
export function summarizeDelivery(tasks: Array<Record<string, unknown>>): {
  status: "red" | "yellow" | "green" | "data_missing";
  taskCount: number; missingCount: number; unconfiguredCount: number; primaryTask: DeliveryItem | null; items: DeliveryItem[];
};
