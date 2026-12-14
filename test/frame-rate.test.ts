import assert from "node:assert/strict";
import test from "node:test";
import { FrameRate, frameRateText } from "../src/web/frame-rate.ts";

test("fps: counts the frames drawn in the last second, and the longest wait between frames drawn back to back", () => {
  const rate = new FrameRate();
  for (let t = 0; t <= 1000; t += 20) rate.tick(t, true);
  rate.tick(1050, true); // a slow frame: 50 ms
  let r = rate.reading(1050);
  assert.equal(r.fps, 49, "the 48 frames at 60..1000 ms, 20 ms apart, and the slow one at 1050");
  assert.equal(r.longestMs, 50);
  assert.equal(frameRateText(r), "49 FPS\nmax 50 ms");
  r = rate.reading(2100);
  assert.deepEqual(r, { fps: 0, longestMs: null }, "a second later, nothing drawn");
  assert.equal(frameRateText(r), "Idle");
});

test("fps: a rest between frames is not a slow frame", () => {
  const rate = new FrameRate();
  rate.tick(0, true);
  rate.tick(16, false); // at rest: an animation frame that draws nothing
  rate.tick(500, true); // drawn again after the rest
  const r = rate.reading(600);
  assert.equal(r.fps, 2);
  assert.equal(r.longestMs, null, "no two frames were drawn back to back");
  assert.equal(frameRateText(r), "2 FPS");
  rate.tick(517, true);
  assert.equal(rate.reading(600).longestMs, 17);
});
