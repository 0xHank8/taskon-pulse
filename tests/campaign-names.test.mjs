import assert from "node:assert/strict";
import test from "node:test";
import { campaignDisplayName } from "../lib/monitoring/names.mjs";

test("campaign names preserve complete Taskon titles", () => {
  assert.equal(
    campaignDisplayName("Social Boost: Follow X to unlock rewards- BeatSwap-2", "768098575"),
    "Social Boost: Follow X to unlock rewards- BeatSwap-2",
  );
  assert.equal(campaignDisplayName("Project - Phase-2 - 2026", "1"), "Project - Phase-2 - 2026");
  assert.equal(campaignDisplayName("中文活动-第二期-2", "2"), "中文活动-第二期-2");
});

test("campaign names trim whitespace and fall back to the Taskon id", () => {
  assert.equal(campaignDisplayName("  Full Taskon title  ", "3"), "Full Taskon title");
  assert.equal(campaignDisplayName("  ", "768098575"), "Taskon #768098575");
  assert.equal(campaignDisplayName(null, null), "Taskon #—");
});
