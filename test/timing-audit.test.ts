import { test } from "node:test";
import assert from "node:assert/strict";
import { auditLines, frameGaps, quantile, spread, type TimingAudit } from "../src/web/timing-audit.ts";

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

test("timing: the summary gives each puzzle's frames and motion a line each", () => {
  const audit: TimingAudit = {
    lab: "x-cube timing 3", at: "", device: { agent: "", touch: 5, width: 1366, height: 972, ratio: 2, gpu: null },
    effects: {}, fasterMotion: false, roundedPlasticReflections: true, msPerTurn: 400, seconds: 80,
    puzzles: [{
      puzzle: "X-Cube", position: "", view: { width: 600, height: 500, ratio: 2, zoom: 1.5 }, flatShown: false, parts: {},
      frames: [{ label: "As set", frame: { ms: 31.2, p90: 33 } }],
      motion: [{ label: "as set", motion: "turns", gaps: { frames: 30, fps: 28.4, medianMs: 34, p90Ms: 40, maxMs: 61.5 } },
        { label: "Reflections off", motion: "rocking", gaps: { frames: 1, fps: null, medianMs: null, p90Ms: null, maxMs: null } }],
    }],
  };
  assert.deepEqual(auditLines(audit), ["X-Cube", "  As set: 31.2 ms a frame", "  turns, as set: 28.4 FPS, max 61.5 ms", "  rocking, Reflections off: no frames"]);
});
