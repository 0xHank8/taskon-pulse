function percentage(value, maximum) {
  return Math.max(0, Math.min(100, (value / Math.max(1, maximum)) * 100));
}

export function targetProgressSegments(value, hardGoal, operationalGoal) {
  const current = Math.max(0, value ?? 0);
  const hard = Math.max(0, hardGoal);
  const operational = Math.max(0, operationalGoal);
  const maximum = Math.max(1, hard, operational);
  const currentPosition = percentage(current, maximum);
  const hardMarker = percentage(hard, maximum);

  return {
    hardWidth: Math.min(currentPosition, hardMarker),
    operatingLeft: hardMarker,
    operatingWidth: Math.max(0, currentPosition - hardMarker),
    hardMarker,
  };
}
