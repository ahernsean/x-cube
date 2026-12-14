import assert from "node:assert/strict";
import test from "node:test";
import { changedTunables, onTunables, resetTunables, setTunable, stepDigits, tunable, tunableText, tunables } from "../src/web/tuning.ts";

test("tuning: a setting starts at its default, holds to its range, and reports only what changed", () => {
  const seen: number[] = [];
  const a = tunable("test.a", { label: "A", group: "Test", help: "A test setting.", default: 1, min: 0, max: 2, step: 0.05, onChange: (v) => seen.push(v) });
  const b = tunable("test.b", { label: "B", group: "Test", help: "A test setting.", default: 3, min: 0, max: 10 });
  assert.equal(a.value, 1);
  assert.equal(tunable("test.a", { label: "Other", group: "Other", help: "A test setting.", default: 0, min: 0, max: 1 }), a, "declaring a key again gives the same setting");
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
  assert.throws(() => tunable("test.c", { label: "C", group: "Test", help: "A test setting.", default: 5, min: 0, max: 1 }));
});

test("tuning: a value shows as many decimals as its step needs", () => {
  assert.deepEqual([1, 0.1, 0.05, 0.001, 0.25].map(stepDigits), [0, 1, 2, 3, 2]);
});

test("tuning: a switch takes only booleans and a menu only its options, and both reset with the rest", () => {
  resetTunables();
  const seen: (boolean | string)[] = [];
  const sw = tunable("test.switch", { label: "S", group: "Kinds", help: "A test setting.", default: true, onChange: (v) => seen.push(v) });
  const menu = tunable("test.menu", { label: "M", group: "Kinds", help: "A test setting.", default: "neutral", options: ["neutral", { value: "aces", label: "ACES filmic" }], onChange: (v) => seen.push(v) });
  const slider = tunable("test.slider", { label: "N", group: "Kinds", help: "A test setting.", default: 0.5, min: 0, max: 1, step: 0.25 });
  assert.deepEqual([sw.kind, menu.kind, slider.kind], ["switch", "choice", "slider"]);
  assert.deepEqual(menu.options, [{ value: "neutral", label: "neutral" }, { value: "aces", label: "ACES filmic" }], "an option's words default to its value");
  assert.equal(setTunable("test.switch", 0), false, "a switch takes no number");
  assert.equal(setTunable("test.menu", "agx"), false, "a menu takes only its options");
  assert.equal(setTunable("test.slider", "1"), false, "a slider takes no text");
  assert.ok(setTunable("test.switch", false) && setTunable("test.menu", "aces"));
  assert.deepEqual([sw.value, menu.value], [false, "aces"]);
  assert.deepEqual(changedTunables(), { "test.switch": false, "test.menu": "aces" });
  assert.deepEqual([tunableText(sw), tunableText(menu), tunableText(slider)], ["off", "ACES filmic", "0.50"]);
  resetTunables();
  assert.deepEqual([sw.value, menu.value], [true, "neutral"]);
  assert.deepEqual(seen, [false, "aces", true, "neutral"]);
  assert.throws(() => tunable("test.badMenu", { label: "B", group: "Kinds", help: "A test setting.", default: "c", options: ["a", "b"] }));
});

test("tuning: a setting must say what it does", () => {
  assert.throws(() => tunable("test.unexplained", { label: "U", group: "Test", default: 1, min: 0, max: 2, help: " " }), /help/);
  assert.equal(tunable("test.explained", { label: "E", group: "Test", default: 1, min: 0, max: 2, help: "What it does." }).help, "What it does.");
});
