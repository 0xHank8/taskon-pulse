import assert from "node:assert/strict";
import test from "node:test";
import { targetProgressSegments } from "../lib/monitoring/progress.mjs";

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.0001, `${actual} should be close to ${expected}`);
}

test("progress below the hard goal stays before the hard-goal marker", () => {
  const segments = targetProgressSegments(9100, 10000, 13000);

  closeTo(segments.hardWidth, 70);
  closeTo(segments.hardMarker, 76.9230769231);
  closeTo(segments.operatingLeft, 76.9230769231);
  assert.equal(segments.operatingWidth, 0);
});

test("progress above the hard goal fills the operating segment from the marker", () => {
  const segments = targetProgressSegments(11500, 10000, 13000);

  closeTo(segments.hardWidth, 76.9230769231);
  closeTo(segments.operatingLeft, 76.9230769231);
  closeTo(segments.operatingWidth, 11.5384615385);
  closeTo(segments.hardWidth + segments.operatingWidth, 88.4615384615);
});

test("progress segments clamp to the shared track", () => {
  assert.deepEqual(targetProgressSegments(null, 10000, 13000), {
    hardWidth: 0,
    operatingLeft: 76.92307692307693,
    operatingWidth: 0,
    hardMarker: 76.92307692307693,
  });

  const completed = targetProgressSegments(15000, 10000, 13000);
  closeTo(completed.hardWidth, 76.9230769231);
  closeTo(completed.operatingWidth, 23.0769230769);
  closeTo(completed.hardWidth + completed.operatingWidth, 100);
});
