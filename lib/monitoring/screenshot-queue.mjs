export const SCREENSHOT_CONCURRENCY = 3;
export const SCREENSHOT_STARTS_PER_MINUTE = 6;
export const DEFAULT_SCREENSHOT_DURATION_MS = 30_000;

export function nextScheduledMinute(nowAt, minute) {
  const now = new Date(Number(nowAt));
  const candidate = new Date(now);
  candidate.setUTCMinutes(minute, 0, 0);
  if (candidate.getTime() <= now.getTime()) candidate.setUTCHours(candidate.getUTCHours() + 1);
  return candidate.toISOString();
}

export function nextIntervalAt(nowAt, intervalMinutes = 5) {
  const now = new Date(Number(nowAt));
  const intervalMs = Math.max(1, intervalMinutes) * 60_000;
  return new Date(Math.ceil((now.getTime() + 1) / intervalMs) * intervalMs).toISOString();
}

export function queueEta(items, options = {}) {
  const nowAt = Number(options.nowAt ?? Date.now());
  const durationMs = Math.max(1_000, Number(options.durationMs) || DEFAULT_SCREENSHOT_DURATION_MS);
  const concurrency = Math.max(1, Number(options.concurrency) || SCREENSHOT_CONCURRENCY);
  const perMinute = Math.max(concurrency, Number(options.perMinute) || SCREENSHOT_STARTS_PER_MINUTE);
  const slotReady = Array.from({ length: concurrency }, () => nowAt);
  const starts = [];

  return items.map((item) => {
    if (item.status === "processing") {
      const started = Date.parse(item.started_at ?? "") || nowAt;
      const slotIndex = slotReady.indexOf(Math.min(...slotReady));
      slotReady[slotIndex] = Math.max(nowAt, started + durationMs);
      starts.push(started);
      return {
        ...item,
        estimatedStartAt: new Date(started).toISOString(),
        estimatedFinishAt: new Date(Math.max(nowAt, started + durationMs)).toISOString(),
      };
    }
    if (["paused", "failed", "blocked"].includes(item.status)) {
      return { ...item, estimatedStartAt: null, estimatedFinishAt: null };
    }
    let slotIndex = slotReady.indexOf(Math.min(...slotReady));
    let startAt = Math.max(slotReady[slotIndex], Date.parse(item.next_attempt_at ?? "") || nowAt);
    while (starts.filter((value) => value > startAt - 60_000 && value <= startAt).length >= perMinute) {
      const recent = starts.filter((value) => value > startAt - 60_000 && value <= startAt);
      startAt = Math.min(...recent) + 60_000;
    }
    starts.push(startAt);
    slotReady[slotIndex] = startAt + durationMs;
    return {
      ...item,
      estimatedStartAt: new Date(startAt).toISOString(),
      estimatedFinishAt: new Date(startAt + durationMs).toISOString(),
    };
  });
}
