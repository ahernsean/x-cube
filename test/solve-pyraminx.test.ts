import assert from "node:assert/strict";
import { test } from "node:test";
import { NUM_ROT } from "../src/core/geometry.ts";
import { isSolved } from "../src/core/analyze.ts";
import { solveSteps, nextStep, planLessons } from "../src/core/solve.ts";
import { parseAlg } from "../src/core/notation.ts";
import { PYRAMINX, State, applyTurns } from "../src/core/puzzle.ts";
import { pyraminxEarlyStep, pyraminxFirstLayerStep, pyraminxLastLayerStep } from "../src/core/solve-pyraminx.ts";

const appearance = (id: number, pose: number) => PYRAMINX.orientedAppearance[id * NUM_ROT + pose];

test("pyraminx solve: tip and center steps match the vertex pieces in shuffled positions", () => {
  let seed = 1234567;
  for (let sample = 0; sample < 60; sample++) {
    const st = State.solved(PYRAMINX);
    const moves = ["U", "L", "R", "B", "u", "l", "r", "b"];
    for (let i = 0; i < 25; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const name = moves[(seed >>> 0) % moves.length] + (seed & 0x100 ? "'" : "");
      applyTurns(st, parseAlg(name, PYRAMINX));
    }
    let centers = false;
    for (let count = 0; count < 9; count++) {
      const step = pyraminxEarlyStep(st);
      if (!step) break;
      if (step.stage === "pyraminxCenters") centers = true;
      assert.ok(!centers || step.stage === "pyraminxCenters", "tips are completed before centers");
      const before = st.clone();
      applyTurns(st, step.turns);
      const named = new Set([...step.moved.map(([from]) => from), ...step.free]);
      for (const from of before.occ.keys()) {
        const id = before.occ[from], to = st.occ.indexOf(id);
        if (from !== to || before.ori[from] !== st.ori[to]) assert.ok(named.has(from));
      }
    }
    assert.equal(pyraminxEarlyStep(st), null);
    for (let i = 0; i < 4; i++) {
      assert.equal(appearance(st.occ[i], st.ori[i]), appearance(st.occ[i], st.ori[i + 4]), "tip matches its vertex");
      assert.equal(appearance(st.occ[i + 4], st.ori[i + 4]), appearance(st.occ[i + 4], 0), "vertex matches its faces");
    }
  }
});

test("pyraminx solve: first-layer steps keep earlier yellow edges and vertices", () => {
  let seed = 17;
  for (let sample = 0; sample < 50; sample++) {
    const st = State.solved(PYRAMINX);
    for (let i = 0; i < 20; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const choices = ["U", "L", "R", "B"];
      applyTurns(st, parseAlg(choices[(seed >>> 0) % 4] + (seed & 0x100 ? "'" : ""), PYRAMINX));
    }
    for (let step = pyraminxEarlyStep(st); step; step = pyraminxEarlyStep(st)) applyTurns(st, step.turns);
    for (let i = 0; i < 3; i++) {
      const step = pyraminxFirstLayerStep(st);
      if (!step) break;
      const before = st.clone();
      const already = [9, 11, 13].filter((id) => before.occ[id] === id && appearance(id, before.ori[id]) === appearance(id, 0));
      applyTurns(st, step.turns);
      for (const id of already) assert.equal(appearance(id, st.ori[id]), appearance(id, 0));
      for (const id of [4, 5, 6, 7]) assert.equal(appearance(id, st.ori[id]), appearance(id, 0));
      const now = [9, 11, 13].filter((id) => st.occ[id] === id && appearance(id, st.ori[id]) === appearance(id, 0));
      assert.ok(now.length > already.length);
    }
    assert.equal(pyraminxFirstLayerStep(st), null);
  }
});

test("pyraminx solve: last-layer steps solve shuffled positions", () => {
  let seed = 8191;
  for (let sample = 0; sample < 50; sample++) {
    const st = State.solved(PYRAMINX);
    for (let i = 0; i < 25; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const choices = ["U", "L", "R", "B", "u", "l", "r", "b"];
      applyTurns(st, parseAlg(choices[(seed >>> 0) % 8] + (seed & 256 ? "'" : ""), PYRAMINX));
    }
    if (sample % 2) applyTurns(st, parseAlg("Lv' Uv", PYRAMINX));
    for (let i = 0; i < 30; i++) {
      const step = pyraminxEarlyStep(st) ?? pyraminxFirstLayerStep(st) ?? pyraminxLastLayerStep(st);
      if (!step) break;
      applyTurns(st, step.turns);
    }
    assert.ok(isSolved(st), `sample ${sample} solved`);
  }
});

test("pyraminx solve: replanning each position gives the remaining steps", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("U L' b R U' B r L B' u", PYRAMINX));
  const plan = solveSteps(st);
  for (let i = 0; i < plan.length; i++) {
    assert.deepEqual(solveSteps(st), plan.slice(i));
    applyTurns(st, plan[i].turns);
  }
  assert.ok(isSolved(st));
});

test("pyraminx solve: the shared guide solves 50 shuffled positions and names every changed piece", () => {
  let seed = 6241;
  for (let sample = 0; sample < 50; sample++) {
    const st = State.solved(PYRAMINX);
    for (let i = 0; i < 30; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const names = ["U", "L", "R", "B", "u", "l", "r", "b"];
      applyTurns(st, parseAlg(names[(seed >>> 0) % 8] + (seed & 256 ? "'" : ""), PYRAMINX));
    }
    if (sample % 3 === 0) applyTurns(st, parseAlg("Rv Lv'", PYRAMINX));
    const plan = solveSteps(st);
    for (const step of plan) {
      const before = st.clone();
      if (step.stage === "pyraminxFirstLayer" || step.stage === "pyraminxLastLayer")
        assert.deepEqual(PYRAMINX.landmark(st, 0)?.colors, ["Y"], `sample ${sample}: ${step.goal}`);
      if (step.stage === "regrip" && PYRAMINX.landmark(st, 0)?.colors.includes("Y"))
        assert.ok(step.turns.every((turn) => PYRAMINX.moves[turn.def].name === "Uv"), `sample ${sample}: ${step.alg}`);
      applyTurns(st, step.turns);
      if (step.stage === "regrip") continue;
      const named = new Set([...step.moved.map(([from]) => from), ...step.free]);
      for (const from of before.occ.keys()) {
        const id = before.occ[from], to = st.occ.indexOf(id);
        if (from !== to || before.ori[from] !== st.ori[to]) assert.ok(named.has(from), `${step.goal}: ${from}`);
      }
    }
    assert.ok(isSolved(st), `sample ${sample}`);
  }
});

test("pyraminx solve: a single back turn does not prompt a rotation", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("B", PYRAMINX));
  const step = nextStep(st);
  assert.equal(step?.stage, "pyraminxCenters");
  assert.equal(step?.alg, "B'");
  const tip = State.solved(PYRAMINX);
  applyTurns(tip, parseAlg("b", PYRAMINX));
  const tipStep = nextStep(tip);
  assert.equal(tipStep?.stage, "pyraminxTips");
  assert.equal(tipStep?.alg, "b'");
  assert.deepEqual(tipStep?.referencePieces, [tip.occ[5]], "the vertex below the tip stays in color");
});

test("pyraminx solve: the first and last layers keep yellow on the bottom", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("R U' L B u r' U L'", PYRAMINX));
  const plan = solveSteps(st);
  for (const step of plan) {
    if (step.stage === "pyraminxFirstLayer" || step.stage === "pyraminxLastLayer") {
      assert.deepEqual(PYRAMINX.landmark(st, 0)?.colors, ["Y"], step.goal);
    }
    if (step.stage === "regrip" && PYRAMINX.landmark(st, 0)?.colors.includes("Y")) {
      assert.ok(step.turns.every((turn) => PYRAMINX.moves[turn.def].name === "Uv"));
    }
    applyTurns(st, step.turns);
  }
  assert.ok(isSolved(st));
});

test("pyraminx solve: tip and center goals identify the piece as held", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("b R", PYRAMINX));
  assert.equal(nextStep(st)?.goal, "Turn the back tip to match the vertex below it");
  applyTurns(st, nextStep(st)!.turns);
  assert.equal(nextStep(st)?.goal, "Turn the front-right vertex to match the faces around it");
});

test("pyraminx solve: replanning after each displayed step keeps the remaining guide", () => {
  for (const alg of ["U L' b R U' B r L B' u", "B U R L' B' r l", "L U R' B L' U b"]) {
    const st = State.solved(PYRAMINX);
    applyTurns(st, parseAlg(alg, PYRAMINX));
    const guide = [...planLessons(st)];
    for (let i = 0; i < guide.length; i++) {
      assert.deepEqual([...planLessons(st)], guide.slice(i), `after step ${i}`);
      applyTurns(st, guide[i].turns);
    }
    assert.ok(isSolved(st));
  }
});
