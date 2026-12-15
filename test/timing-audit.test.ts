import { test } from "node:test";
import assert from "node:assert/strict";
import { frameGaps, quantile, spread } from "../src/web/timing-audit.ts";

test("timing: quantiles and spreads of measured times", () => {
  assert.equal(quantile([5, 1, 3], 0.5), 3);
  assert.equal(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.9), 10);
  assert.ok(Number.isNaN(quantile([], 0.5)));
  assert.deepEqual(spread([10, 12, 11, 40, 10.04]), { ms: 11, p90: 40 });
});

test("timing: frame gaps count frames drawn back to back, not the rests between turns", () => {
  // 10 frames 20 ms apart, a 600 ms rest, then 10 more at 25 ms with one of 60 ms.
  const times: number[] = [];
  for (let i = 0; i < 10; i++) times.push(i * 20);
  for (let i = 0; i < 10; i++) times.push(780 + i * 25 + (i >= 5 ? 35 : 0));
  const gaps = frameGaps(times);
  assert.equal(gaps.frames, 20);
  // 9 gaps of 20, 8 of 25 and one of 60: 18 gaps over 440 ms.
  assert.equal(gaps.fps, 40.9);
  assert.equal(gaps.maxMs, 60);
  assert.equal(gaps.medianMs, 25);
  assert.deepEqual(frameGaps([5]), { frames: 1, fps: null, medianMs: null, p90Ms: null, maxMs: null });
  // Counting every gap, the rest counts too: a slow frame, where turns play back to back.
  assert.equal(frameGaps(times, Infinity).maxMs, 600);
});
