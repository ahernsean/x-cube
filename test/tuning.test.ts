import assert from "node:assert/strict";
import test from "node:test";
import { changedTunables, onTunables, resetTunables, setTunable, stepDigits, tunable, tunables } from "../src/web/tuning.ts";

test("tuning: a setting starts at its default, holds to its range, and reports only what changed", () => {
  const seen: number[] = [];
  const a = tunable("test.a", { label: "A", group: "Test", default: 1, min: 0, max: 2, step: 0.05, onChange: (v) => seen.push(v) });
  const b = tunable("test.b", { label: "B", group: "Test", default: 3, min: 0, max: 10 });
  assert.equal(a.value, 1);
  assert.equal(tunable("test.a", { label: "Other", group: "Other", default: 0, min: 0, max: 1 }), a, "declaring a key again gives the same setting");
  assert.deepEqual(tunables().filter((t) => t.group === "Test").map((t) => t.key), ["test.a", "test.b"]);
  assert.equal(b.step, 0.1, "a hundred steps across its range by default");
  let calls = 0;
  const stop = onTunables(() => calls++);
  assert.ok(setTunable("test.a", 5));
  assert.equal(a.value, 2, "held to its maximum");
  assert.deepEqual(changedTunables(), { "test.a": 2 });
  assert.equal(setTunable("test.none", 1), false);
  assert.equal(setTunable("test.a", NaN), false);
  resetTunables();
  assert.equal(a.value, 1);
  assert.deepEqual(changedTunables(), {});
  assert.deepEqual(seen, [2, 1]);
  assert.equal(calls, 2);
  stop();
  setTunable("test.b", 4);
  assert.equal(calls, 2, "a listener stopped hears no more");
  assert.throws(() => tunable("test.c", { label: "C", group: "Test", default: 5, min: 0, max: 1 }));
});

test("tuning: a value shows as many decimals as its step needs", () => {
  assert.deepEqual([1, 0.1, 0.05, 0.001, 0.25].map(stepDigits), [0, 1, 2, 3, 2]);
});
