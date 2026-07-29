export const SCREENSHOT_CONCURRENCY: number;
export const SCREENSHOT_STARTS_PER_MINUTE: number;
export const DEFAULT_SCREENSHOT_DURATION_MS: number;

export function nextScheduledMinute(nowAt: number, minute: number): string;
export function nextIntervalAt(nowAt: number, intervalMinutes?: number): string;

export type QueueEtaItem = {
  status: string;
  started_at?: string | null;
  next_attempt_at?: string | null;
  [key: string]: unknown;
};

export function queueEta<T extends QueueEtaItem>(
  items: T[],
  options?: { nowAt?: number; durationMs?: number; concurrency?: number; perMinute?: number },
): Array<T & { estimatedStartAt: string | null; estimatedFinishAt: string | null }>;
