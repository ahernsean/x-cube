import assert from "node:assert/strict";
import { test } from "node:test";
import { NUM_ROT } from "../src/core/geometry.ts";
import { isSolved } from "../src/core/analyze.ts";
import { solveSteps, nextStep, planLessons, type SolveStep } from "../src/core/solve.ts";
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
      checkHold(st, step, `sample ${sample}`);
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

/**
 * The yellow edges are solved held point down with yellow on top, the last three point up
 * with yellow on the bottom; a regrip that keeps the hold only spins the puzzle level.
 */
function checkHold(st: State, step: SolveStep, where: string) {
  if (step.stage === "pyraminxFirstLayer" || step.stage === "pyraminxLastLayer") {
    assert.deepEqual(PYRAMINX.landmark(st, 0)?.colors, ["Y"], `${where}: ${step.goal}`);
    assert.equal(st.over, step.stage === "pyraminxFirstLayer", `${where}: ${step.goal} is held ${st.over ? "point down" : "point up"}`);
  }
  if (step.stage === "regrip" && PYRAMINX.landmark(st, 0)?.colors.includes("Y") && !step.turns.some((turn) => PYRAMINX.moves[turn.def].turnsOver))
    assert.ok(step.turns.every((turn) => PYRAMINX.moves[turn.def].name === "Uv"), `${where}: ${step.alg}`);
}

test("pyraminx solve: yellow edges are solved point down, yellow up, and the last three point up", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("R U' L B u r' U L'", PYRAMINX));
  const plan = solveSteps(st);
  const turnOvers = plan.filter((step) => step.turns.some((turn) => PYRAMINX.moves[turn.def].turnsOver));
  assert.deepEqual(turnOvers.map((step) => step.goal), [
    "Turn the puzzle over, vertex down, so yellow is on top and green is in front",
    "Turn the puzzle back over, vertex up, so yellow is on the bottom and blue is in front",
  ]);
  for (const step of plan) {
    checkHold(st, step, "plan");
    applyTurns(st, step.turns);
  }
  assert.ok(isSolved(st));
  // Point down, the turns are named as held: the point underneath is D.
  assert.deepEqual(plan.filter((step) => step.stage === "pyraminxFirstLayer").map((step) => step.alg), ["L R' L' R", "R' D' R D"]);
});

test("pyraminx solve: tip and center goals identify the piece as held", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("b R", PYRAMINX));
  assert.equal(nextStep(st)?.goal, "Turn the back tip to match the center beside it");
  applyTurns(st, nextStep(st)!.turns);
  assert.equal(nextStep(st)?.goal, "Turn the front-right center to match the other centers");
  // Held point down, the same center is on the front-left, and its turn is named L.
  const down = State.solved(PYRAMINX);
  applyTurns(down, parseAlg("z2 L", PYRAMINX));
  assert.equal(nextStep(down)?.goal, "Turn the front-left center to match the other centers");
  assert.equal(nextStep(down)?.alg, "L'");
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

test("pyraminx solve: a center step keeps the other centers and their tips in color", () => {
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("R", PYRAMINX));
  const step = nextStep(st)!;
  assert.equal(step.stage, "pyraminxCenters");
  // R's center is slot 7 and its tip slot 3; the other three centers and tips are the references.
  assert.deepEqual([...step.referencePieces!].sort((a, b) => a - b), [0, 1, 2, 4, 5, 6].map((slot) => st.occ[slot]).sort((a, b) => a - b));
});
