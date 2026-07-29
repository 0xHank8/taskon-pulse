export type HistoricalCampaignSeed = {
  xFollows: number;
  retweets: number;
  telegramTasks: number;
  discordTasks: number;
  minFollowers: number | null;
  xAgeMonths: number | null;
  durationWeeks: number;
  budgetUsd: number;
  participants: number;
  taskonUrl: string;
  tag: string | null;
};

// Synthetic examples keep a fresh installation usable without publishing
// customer campaign IDs, account handles, budgets, or proprietary results.
const rows: Array<[
  number,
  number,
  number,
  number,
  number | null,
  number | null,
  number,
  number,
  number,
  string,
  string | null,
]> = [
  [1, 0, 0, 0, 5, 1, 2, 100, 3100, "https://example.invalid/campaign/demo-001", null],
  [1, 1, 0, 0, 10, 3, 2, 180, 4200, "https://example.invalid/campaign/demo-002", null],
  [2, 0, 1, 0, 5, 1, 3, 240, 5600, "https://example.invalid/campaign/demo-003", null],
  [1, 0, 0, 1, 10, 3, 2, 160, 3500, "https://example.invalid/campaign/demo-004", null],
  [1, 0, 1, 1, 30, 3, 4, 400, 6800, "https://example.invalid/campaign/demo-005", "Boost"],
  [3, 0, 0, 0, 5, 1, 4, 320, 7200, "https://example.invalid/campaign/demo-006", null],
  [1, 0, 0, 0, 10, 3, 2, 120, 3900, "https://example.invalid/campaign/demo-007", "New"],
  [2, 1, 0, 0, 30, 6, 3, 300, 5100, "https://example.invalid/campaign/demo-008", "New"],
  [0, 0, 1, 0, null, null, 2, 80, 2700, "https://example.invalid/campaign/demo-009", null],
  [0, 0, 0, 1, null, null, 2, 80, 2400, "https://example.invalid/campaign/demo-010", null],
  [2, 0, 1, 1, 10, 3, 4, 360, 6200, "https://example.invalid/campaign/demo-011", "Boost"],
  [4, 0, 0, 0, 5, 1, 4, 420, 7500, "https://example.invalid/campaign/demo-012", null],
];

export const HISTORICAL_CAMPAIGNS: HistoricalCampaignSeed[] = rows.map((row) => ({
  xFollows: row[0],
  retweets: row[1],
  telegramTasks: row[2],
  discordTasks: row[3],
  minFollowers: row[4],
  xAgeMonths: row[5],
  durationWeeks: row[6],
  budgetUsd: row[7],
  participants: row[8],
  taskonUrl: row[9],
  tag: row[10],
}));
