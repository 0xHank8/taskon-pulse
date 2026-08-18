export const DEFAULT_TARGET_POLICY = Object.freeze({
  hardCompletionRate: 1,
  xTargetRate: 1.3,
  telegramTargetRate: 1.2,
  discordTargetRate: 1.2,
  xRetentionRate: 0.7,
  telegramRetentionRate: 0.8,
  discordRetentionRate: 0.8,
  version: 1,
  effectiveAt: "2026-07-15T00:00:00.000Z",
});

const SOCIAL_PLATFORMS = new Set(["x", "telegram", "discord"]);

export function isSocialPlatform(platform) {
  return SOCIAL_PLATFORMS.has(String(platform).toLowerCase());
}

export function normalizePolicy(value = {}) {
  const positive = (candidate, fallback) => {
    const number = Number(candidate);
    return Number.isFinite(number) && number >= 1 && number <= 3 ? number : fallback;
  };
  const rate = (candidate, fallback) => {
    const number = Number(candidate);
    return Number.isFinite(number) && number >= 0.1 && number <= 1.5 ? number : fallback;
  };
  return {
    hardCompletionRate: 1,
    xTargetRate: positive(value.xTargetRate, DEFAULT_TARGET_POLICY.xTargetRate),
    telegramTargetRate: positive(value.telegramTargetRate, DEFAULT_TARGET_POLICY.telegramTargetRate),
    discordTargetRate: positive(value.discordTargetRate, DEFAULT_TARGET_POLICY.discordTargetRate),
    xRetentionRate: rate(value.xRetentionRate, DEFAULT_TARGET_POLICY.xRetentionRate),
    telegramRetentionRate: rate(value.telegramRetentionRate, DEFAULT_TARGET_POLICY.telegramRetentionRate),
    discordRetentionRate: rate(value.discordRetentionRate, DEFAULT_TARGET_POLICY.discordRetentionRate),
    version: Math.max(1, Math.trunc(Number(value.version) || DEFAULT_TARGET_POLICY.version)),
    effectiveAt: typeof value.effectiveAt === "string" ? value.effectiveAt : new Date().toISOString(),
  };
}

export function retentionRateForPlatform(platform, policy = DEFAULT_TARGET_POLICY) {
  const normalized = normalizePolicy(policy);
  switch (String(platform).toLowerCase()) {
    case "x":
    case "twitter":
      return normalized.xRetentionRate;
    case "telegram":
    case "tg":
      return normalized.telegramRetentionRate;
    case "discord":
    case "dc":
      return normalized.discordRetentionRate;
    default:
      return 1;
  }
}

export function targetRateForPlatform(platform, policy = DEFAULT_TARGET_POLICY) {
  const normalized = normalizePolicy(policy);
  switch (String(platform).toLowerCase()) {
    case "x":
    case "twitter":
      return normalized.xTargetRate;
    case "telegram":
    case "tg":
      return normalized.telegramTargetRate;
    case "discord":
    case "dc":
      return normalized.discordTargetRate;
    default:
      return normalized.hardCompletionRate;
  }
}

export function taskonTargetRate(tasks, policy = DEFAULT_TARGET_POLICY) {
  const required = tasks.filter((task) => task.required !== false && task.platform !== "taskon");
  return Math.max(1, ...required.map((task) => targetRateForPlatform(task.platform, policy)));
}

export function goalsForTask(baseGoal, platform, policy = DEFAULT_TARGET_POLICY) {
  const hardGoal = Math.max(0, Math.round(Number(baseGoal) || 0));
  return {
    hardGoal,
    operationalGoal: Math.round(hardGoal * targetRateForPlatform(platform, policy)),
  };
}

const GAP_CONVERSION_RANGES = Object.freeze({
  x_follow: { low: 0.35, mid: 0.65, high: 0.9 },
  x_follow_strict: { low: 0.65, mid: 0.85, high: 1 },
  x_engagement: { low: 0.6, mid: 0.85, high: 1 },
  telegram: { low: 0.55, mid: 0.8, high: 0.98 },
  discord: { low: 0.5, mid: 0.75, high: 0.95 },
});

function gapConversion(platform, metricType, strictNew) {
  if (platform === "x" && metricType === "followers") {
    return strictNew ? GAP_CONVERSION_RANGES.x_follow_strict : GAP_CONVERSION_RANGES.x_follow;
  }
  if (platform === "x") return GAP_CONVERSION_RANGES.x_engagement;
  if (platform === "telegram") return GAP_CONVERSION_RANGES.telegram;
  if (platform === "discord") return GAP_CONVERSION_RANGES.discord;
  return null;
}

export function estimateBaselineGap(input) {
  const startAt = Number(input.startAt);
  const observedAt = Number(input.observedAt);
  const observedValue = Math.max(0, Number(input.observedValue) || 0);
  const gapHours = (observedAt - startAt) / 3_600_000;
  if (!Number.isFinite(gapHours) || gapHours <= 2) return null;
  const platform = String(input.platform ?? "").toLowerCase();
  const metricType = String(input.metricType ?? "").toLowerCase();
  const steps = Math.min(49, Math.max(2, Math.ceil(gapHours / 6) + 1));
  const confidence = gapHours <= 6 ? "medium" : gapHours <= 24 ? "low" : "very_low";
  let p10 = 0;
  let p50 = 0;
  let p90 = 0;
  let method = "bounded-launch-curve";
  let conversion = null;
  const supplied = input.conversionOverride;

  if (platform !== "taskon") {
    conversion = supplied && Number.isFinite(Number(supplied.mid))
      ? {
          low: Math.max(0, Number.isFinite(Number(supplied.low)) ? Number(supplied.low) : Number(supplied.mid) * 0.8),
          mid: Math.max(0, Number(supplied.mid)),
          high: Math.max(0, Number.isFinite(Number(supplied.high)) ? Number(supplied.high) : Number(supplied.mid) * 1.2),
        }
      : gapConversion(platform, metricType, Boolean(input.strictNew));
    const taskonValue = Math.max(0, Number(input.taskonValueAtObserved) || 0);
    if (!conversion || taskonValue <= 0) return null;
    p10 = Math.max(0, Math.round(observedValue - taskonValue * conversion.high));
    p50 = Math.max(p10, Math.round(observedValue - taskonValue * conversion.mid));
    p90 = Math.max(p50, Math.round(observedValue - taskonValue * conversion.low));
    method = supplied
      ? input.conversionSource === "policy" ? "policy-conversion-backcast" : "observed-conversion-backcast"
      : "taskon-conversion-backcast";
  }

  const curve = Array.from({ length: steps }, (_, index) => {
    const ratio = index / Math.max(1, steps - 1);
    const at = new Date(startAt + (observedAt - startAt) * ratio).toISOString();
    if (platform === "taskon") {
      return {
        at,
        p10: Math.round(observedValue * ratio ** 1.35),
        p50: Math.round(observedValue * ratio),
        p90: Math.round(observedValue * ratio ** 0.72),
      };
    }
    return {
      at,
      p10: Math.round(p10 + (observedValue - p10) * ratio),
      p50: Math.round(p50 + (observedValue - p50) * ratio),
      p90: Math.round(p90 + (observedValue - p90) * ratio),
    };
  });

  return {
    startAt: new Date(startAt).toISOString(),
    observedAt: new Date(observedAt).toISOString(),
    observedValue,
    gapHours,
    p10,
    p50,
    p90,
    confidence,
    method,
    modelVersion: supplied
      ? input.conversionSource === "policy" ? "baseline-gap-v3-policy" : "baseline-gap-v3-observed"
      : "baseline-gap-v3",
    conversion,
    curve,
  };
}

const DELIVERY_RANK = Object.freeze({ green: 1, yellow: 2, data_missing: 3, red: 4 });

export function summarizeDelivery(tasks = []) {
  const taskon = tasks.find((task) => String(task.platform).toLowerCase() === "taskon");
  const participants = taskon?.currentValue ?? taskon?.current_value;
  const requiredSocial = tasks.filter((task) => isSocialPlatform(task.platform) && task.required !== false && task.required !== 0);
  const goalConfigured = (task) => {
    if (Object.prototype.hasOwnProperty.call(task, "goalConfigured")) return task.goalConfigured !== false;
    if (Object.prototype.hasOwnProperty.call(task, "goal_configured_at")) return task.goal_configured_at != null;
    return true;
  };
  const social = requiredSocial.filter(goalConfigured);
  const items = social.map((task) => {
    const rawBaseline = task.effectiveBaseline ?? task.baselineValue ?? task.baseline_value;
    const rawCurrent = task.currentValue ?? task.current_value;
    const baseline = Number(rawBaseline);
    const current = Number(rawCurrent);
    const hardGoal = Math.max(0, Number(task.hardGoal ?? task.hard_goal) || 0);
    const operationalGoal = Math.max(hardGoal, Number(task.operationalGoal ?? task.operational_goal) || hardGoal);
    const hasData = rawBaseline != null && rawCurrent != null && Number.isFinite(baseline) && Number.isFinite(current);
    const rawGrowthRange = task.growthRange;
    const growthRange = hasData
      ? {
          low: Number(rawGrowthRange?.low ?? current - baseline),
          mid: Number(rawGrowthRange?.mid ?? current - baseline),
          high: Number(rawGrowthRange?.high ?? current - baseline),
        }
      : null;
    const actualGrowth = growthRange?.mid ?? null;
    const forecast = task.forecast ?? null;
    const status = !hasData || !forecast
      ? "data_missing"
      : ["red", "yellow", "green"].includes(forecast.status)
        ? forecast.status
        : "data_missing";
    return {
      taskId: task.id,
      label: task.label,
      platform: task.platform,
      metricType: task.metricType ?? task.metric_type,
      baseline: hasData ? baseline : null,
      current: hasData ? current : null,
      actualGrowth,
      growthMode: String(task.growthMode ?? "actual"),
      growthRange,
      baselineSource: String(task.baselineSource ?? "captured"),
      currentAt: task.currentAt ?? task.current_at ?? null,
      deliveryRate: actualGrowth == null || participants == null || Number(participants) <= 0 ? null : actualGrowth / Number(participants),
      hardGoal,
      operationalGoal,
      hardGap: actualGrowth == null ? null : Math.max(0, hardGoal - actualGrowth),
      operationalGap: actualGrowth == null ? null : Math.max(0, operationalGoal - actualGrowth),
      hardGapRange: growthRange == null ? null : {
        low: Math.max(0, hardGoal - growthRange.high),
        mid: Math.max(0, hardGoal - growthRange.mid),
        high: Math.max(0, hardGoal - growthRange.low),
      },
      operationalGapRange: growthRange == null ? null : {
        low: Math.max(0, operationalGoal - growthRange.high),
        mid: Math.max(0, operationalGoal - growthRange.mid),
        high: Math.max(0, operationalGoal - growthRange.low),
      },
      completionRate: actualGrowth == null ? null : actualGrowth / Math.max(1, hardGoal),
      status,
      forecast,
    };
  });
  const overallStatus = items.reduce((worst, item) => DELIVERY_RANK[item.status] > DELIVERY_RANK[worst] ? item.status : worst, "green");
  const primaryTask = [...items].sort((a, b) => {
    const rank = DELIVERY_RANK[b.status] - DELIVERY_RANK[a.status];
    if (rank) return rank;
    return (a.completionRate ?? -1) - (b.completionRate ?? -1);
  })[0] ?? null;
  return {
    status: items.length ? overallStatus : "data_missing",
    taskCount: items.length,
    missingCount: items.filter((item) => item.status === "data_missing").length,
    unconfiguredCount: requiredSocial.length - social.length,
    primaryTask,
    items,
  };
}

function hourlyRate(points, windowHours, nowMs) {
  const start = nowMs - windowHours * 3_600_000;
  const eligible = points.filter((point) => point.at >= start && point.at <= nowMs);
  if (eligible.length < 2) return null;
  const first = eligible[0];
  const last = eligible[eligible.length - 1];
  const hours = (last.at - first.at) / 3_600_000;
  return hours >= 1 ? (last.value - first.value) / hours : null;
}

export function computeForecast(input) {
  const nowMs = Number(input.nowAt ?? Date.now());
  const endMs = Number(input.endAt);
  const rawCurrent = Number(input.current);
  const current = Number.isFinite(rawCurrent) ? rawCurrent : 0;
  const hardGoal = Math.max(0, Number(input.hardGoal) || 0);
  const operationalGoal = Math.max(hardGoal, Number(input.operationalGoal) || hardGoal);
  const points = (input.points ?? [])
    .map((point) => ({ value: Number(point.value) || 0, at: Number(point.at), estimated: Boolean(point.estimated) }))
    .filter((point) => Number.isFinite(point.at))
    .sort((a, b) => a.at - b.at);
  const observedPoints = points.filter((point) => !point.estimated);
  const estimatedPoints = points.filter((point) => point.estimated);
  const validChanges = observedPoints.reduce((count, point, index) => index > 0 && point.value !== observedPoints[index - 1].value ? count + 1 : count, 0);
  const remainingHours = Math.max(0, (endMs - nowMs) / 3_600_000);
  const rate6h = hourlyRate(observedPoints, 6, nowMs);
  const rate24h = hourlyRate(observedPoints, 24, nowMs);
  const fullHours = observedPoints.length >= 2 ? (observedPoints.at(-1).at - observedPoints[0].at) / 3_600_000 : 0;
  const fullRate = fullHours >= 1
    ? (observedPoints.at(-1).value - observedPoints[0].value) / fullHours
    : null;
  const gapRate = observedPoints.length && estimatedPoints.length
    ? Math.max(0, (observedPoints[0].value - estimatedPoints[0].value) / Math.max(1, (observedPoints[0].at - estimatedPoints[0].at) / 3_600_000))
    : null;
  const observedRate = rate6h ?? rate24h ?? fullRate ?? gapRate;
  const usedBaselineEstimate = rate6h == null && rate24h == null && fullRate == null && gapRate != null;
  const priorRate = Number.isFinite(Number(input.priorRate)) ? Math.max(0, Number(input.priorRate)) : null;
  const blendedRate = observedRate == null
    ? (priorRate ?? 0)
    : priorRate == null
      ? observedRate
      : observedRate * 0.75 + priorRate * 0.25;
  const decay = input.strictNew ? 0.66 : 0.76;
  const projectedDelta = blendedRate * remainingHours * decay;
  const uncertainty = Math.abs(projectedDelta) * (usedBaselineEstimate ? 0.65 : 0.45);
  const projected = remainingHours === 0 ? current : Math.round(current + projectedDelta);
  const p10 = Math.round(projected - uncertainty);
  const p90 = Math.round(projected + uncertainty);
  const trajectorySteps = Math.min(121, Math.max(2, Math.ceil(remainingHours / 6) + 1));
  const trajectory = observedRate == null || remainingHours <= 0
    ? []
    : Array.from({ length: trajectorySteps }, (_, index) => {
      const ratio = index / Math.max(1, trajectorySteps - 1);
      return {
        at: new Date(nowMs + remainingHours * ratio * 3_600_000).toISOString(),
        p10: Math.round(current + (p10 - current) * ratio),
        p50: Math.round(current + (projected - current) * ratio),
        p90: Math.round(current + (p90 - current) * ratio),
      };
    });
  const status = projected < hardGoal ? "red" : projected < operationalGoal ? "yellow" : "green";
  const enoughForProbability = validChanges >= 6;
  const probability = enoughForProbability
    ? Math.max(1, Math.min(99, Math.round(((projected - p10) / Math.max(1, p90 - p10)) * 50 + (projected >= hardGoal ? 45 : 8))))
    : null;
  const requiredHardRate = remainingHours > 0 ? Math.max(0, hardGoal - current) / remainingHours : null;
  const requiredOperationalRate = remainingHours > 0 ? Math.max(0, operationalGoal - current) / remainingHours : null;
  const conservativeDailyRate = Math.max(0, blendedRate * decay * 24);
  const extensionDays = conservativeDailyRate > 0
    ? Math.max(0, Math.ceil((hardGoal - projected) / conservativeDailyRate))
    : null;
  return {
    current,
    hardGoal,
    operationalGoal,
    p10,
    p50: projected,
    p90,
    probability,
    status,
    confidence: enoughForProbability ? (validChanges >= 24 ? "medium" : "low") : "insufficient",
    validChanges,
    remainingHours,
    rate6h,
    rate24h,
    observedRate,
    usedBaselineEstimate,
    requiredHardRate,
    requiredOperationalRate,
    hardGap: Math.max(0, hardGoal - projected),
    operationalGap: Math.max(0, operationalGoal - projected),
    extensionDays,
    trajectory,
    modelVersion: "robust-decay-v1",
  };
}

export function computeDeliveryForecast(input) {
  const currentParticipants = Math.max(0, Number(input.currentParticipants) || 0);
  const participantForecast = input.participantForecast;
  const hardGoal = Math.max(0, Number(input.hardGoal) || 0);
  const operationalGoal = Math.max(hardGoal, Number(input.operationalGoal) || hardGoal);
  const retentionMid = Math.max(0.1, Math.min(1.5, Number(input.retentionRate) || 0.7));
  const retentionLow = Math.max(0, retentionMid - 0.15);
  const retentionHigh = Math.min(1.5, retentionMid + 0.2);
  const currentRange = {
    low: Number(input.currentGrowth?.low ?? input.currentGrowth?.mid ?? 0),
    mid: Number(input.currentGrowth?.mid ?? 0),
    high: Number(input.currentGrowth?.high ?? input.currentGrowth?.mid ?? 0),
  };
  const futureParticipants = {
    low: Math.max(0, Number(participantForecast?.p10 ?? currentParticipants) - currentParticipants),
    mid: Math.max(0, Number(participantForecast?.p50 ?? currentParticipants) - currentParticipants),
    high: Math.max(0, Number(participantForecast?.p90 ?? currentParticipants) - currentParticipants),
  };
  const p10 = Math.round(currentRange.low + futureParticipants.low * retentionLow);
  const p50 = Math.round(currentRange.mid + futureParticipants.mid * retentionMid);
  const p90 = Math.round(currentRange.high + futureParticipants.high * retentionHigh);
  const status = p50 < hardGoal ? "red" : p50 < operationalGoal ? "yellow" : "green";
  const reliableBaseline = input.baselineSource !== "estimated" || !["low", "very_low"].includes(String(input.baselineConfidence ?? ""));
  const enoughForProbability = reliableBaseline && Number(participantForecast?.validChanges ?? 0) >= 6;
  const probability = enoughForProbability
    ? Math.max(1, Math.min(99, Math.round(((p50 - p10) / Math.max(1, p90 - p10)) * 50 + (p50 >= hardGoal ? 45 : 8))))
    : null;
  const rate6h = participantForecast?.rate6h == null ? null : participantForecast.rate6h * retentionMid;
  const rate24h = participantForecast?.rate24h == null ? null : participantForecast.rate24h * retentionMid;
  const remainingHours = Number(participantForecast?.remainingHours ?? 0);
  const requiredHardRate = remainingHours > 0 ? Math.max(0, hardGoal - currentRange.mid) / remainingHours : null;
  const requiredOperationalRate = remainingHours > 0 ? Math.max(0, operationalGoal - currentRange.mid) / remainingHours : null;
  const trajectory = Array.isArray(participantForecast?.trajectory)
    ? participantForecast.trajectory.map((point) => ({
        at: point.at,
        p10: Math.round(currentRange.low + Math.max(0, point.p10 - currentParticipants) * retentionLow),
        p50: Math.round(currentRange.mid + Math.max(0, point.p50 - currentParticipants) * retentionMid),
        p90: Math.round(currentRange.high + Math.max(0, point.p90 - currentParticipants) * retentionHigh),
      }))
    : [];
  const fallbackHourlyRate = participantForecast?.observedRate == null ? 0 : Number(participantForecast.observedRate) * retentionMid;
  const conservativeDailyRate = Math.max(0, Number(rate24h ?? fallbackHourlyRate) * 24);
  return {
    current: currentRange.mid,
    hardGoal,
    operationalGoal,
    p10,
    p50,
    p90,
    probability,
    status,
    confidence: enoughForProbability ? String(participantForecast?.confidence ?? "low") : "insufficient",
    validChanges: Number(participantForecast?.validChanges ?? 0),
    remainingHours,
    rate6h,
    rate24h,
    observedRate: participantForecast?.observedRate == null ? null : participantForecast.observedRate * retentionMid,
    usedBaselineEstimate: input.baselineSource === "estimated",
    requiredHardRate,
    requiredOperationalRate,
    hardGap: Math.max(0, hardGoal - p50),
    operationalGap: Math.max(0, operationalGoal - p50),
    extensionDays: conservativeDailyRate > 0 ? Math.max(0, Math.ceil((hardGoal - p50) / conservativeDailyRate)) : null,
    trajectory,
    modelVersion: "participation-delivery-v1",
    retentionRate: retentionMid,
    participantForecast: { p10: participantForecast?.p10 ?? null, p50: participantForecast?.p50 ?? null, p90: participantForecast?.p90 ?? null },
  };
}
