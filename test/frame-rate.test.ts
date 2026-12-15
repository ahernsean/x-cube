import assert from "node:assert/strict";
import test from "node:test";
import { FrameRate, frameRateLines, rateFps, rateFrameMs } from "../src/web/frame-rate.ts";

test("fps: the rate while drawing, and the longest wait between frames drawn back to back", () => {
  const rate = new FrameRate();
  for (let t = 0; t <= 1000; t += 20) rate.tick(t, true);
  rate.tick(1100, true); // a slow frame: 100 ms
  const r = rate.reading(1100);
  // The waits ending after 100 ms: 45 of 20 ms (ending 120..1000) and the slow one.
  assert.equal(r.maxMs, 100);
  assert.ok(Math.abs(r.fps! - 46000 / 1000) < 1e-9, `46 waits over 1000 ms (${r.fps})`);
  assert.deepEqual(frameRateLines(r), [{ text: "46 FPS", rating: "fair" }, { text: "max 100 ms", rating: "poor" }]);
  assert.deepEqual(rate.reading(2200), { fps: null, maxMs: null }, "a second later, nothing drawn");
  assert.deepEqual(frameRateLines(rate.reading(2200)), [{ text: "Idle" }]);
});

test("fps: a short turn drawn smoothly reads as smooth, and a rest is not a slow frame", () => {
  const rate = new FrameRate();
  for (let t = 0; t <= 200; t += 16) rate.tick(t, true); // a quarter turn, about 200 ms
  rate.tick(216, false); // at rest: animation frames that draw nothing
  rate.tick(232, false);
  rate.tick(700, true); // one frame drawn after the rest, on its own
  const r = rate.reading(800);
  assert.ok(Math.abs(r.fps! - 62.5) < 1e-9, `16 ms frames read as 62.5 FPS however short the drawing (${r.fps})`);
  assert.equal(r.maxMs, 16, "the rest before the lone frame doesn't count");
  assert.deepEqual(frameRateLines(r), [{ text: "63 FPS", rating: "good" }, { text: "max 16 ms", rating: "good" }]);
});

test("fps: ratings: good, questionable and bad", () => {
  assert.deepEqual([60, 50, 49, 30, 29, 25, 20, 19].map(rateFps), ["good", "good", "fair", "fair", "slow", "slow", "slow", "poor"]);
  assert.deepEqual([17, 20, 21, 33, 34, 40, 50, 51].map(rateFrameMs), ["good", "good", "fair", "fair", "slow", "slow", "slow", "poor"]);
});
