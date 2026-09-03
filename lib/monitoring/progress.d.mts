export type TargetProgressSegments = {
  hardWidth: number;
  operatingLeft: number;
  operatingWidth: number;
  hardMarker: number;
};

export function targetProgressSegments(
  value: number | null,
  hardGoal: number,
  operationalGoal: number,
): TargetProgressSegments;
