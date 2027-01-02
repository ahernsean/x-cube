// The step-by-step solver (src/core/solve.ts).
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { isHomeX, isSolved } from "../src/core/analyze.ts";
import { fitColors, visibleColors } from "../src/core/edit.ts";
import { DIRS } from "../src/core/geometry.ts";
import { formatAlg, parseAlg } from "../src/core/notation.ts";
import { AXIS_CUBE, CUBE3, FACE_COLOR, TWIST_CUBE, XCUBE, State, applyTurn, applyTurns, invertTurns, turnName, type XCubeKind, xCubeRanking } from "../src/core/puzzle.ts";
import { decodeState, encodeState, unreachableReason } from "../src/core/serialize.ts";
import { METHODS, nextStep, planLessons, planSteps, readSolveAnswers, solveContext, solveSteps, type Mode, type SolveStep } from "../src/core/solve.ts";
import { guideMotion } from "../src/core/solve-effects.ts";
import { planMessages } from "../src/web/planner.ts";

const after = (alg: string) => {
  const st = State.solved(XCUBE);
  assert.ok(applyTurns(st, parseAlg(alg, st.puzzle)).ok);
  return st;
};
const random = (seed: number) => (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >>> 12) % n);
const scrambled = (rnd: (n: number) => number) => {
  const st = State.solved(XCUBE);
  for (let i = 5 + rnd(40); i > 0; i--) applyTurn(st, { def: rnd(XCUBE.moves.length), amount: (1 + rnd(3)) as 1 | 2 | 3 });
  return st;
};
/** What shows in slots whose pieces the step leaves alone. */
function checkEffects(before: State, after: State, step: SolveStep) {
  const named = new Set([...step.moved.map(([from]) => before.occ[from]), ...step.free.map((slot) => before.occ[slot])]);
  const was = before.appearanceKey(), now = after.appearanceKey();
  for (let slot = 0; slot < before.occ.length; slot++) {
    const appearance = (st: State, key: string) => st.occ[slot] < 0 || named.has(st.occ[slot]) ? "" : key[slot];
    assert.equal(appearance(after, now), appearance(before, was), `${step.alg} changes only what it names at ${before.puzzle.slotName(slot)}`);
  }
}
const usage = { turns: 0, back: 0 };
const LAYER_CORE = ["coreTop", "coreTopC", "coreMiddle", "coreBottom", "coreBottomC"];
/** How many core pieces of the i-th layer stage's kind are where they belong in st. */
function coreInPlace(st: State, i: number): number {
  const wanted = [
    ["singleEdge", "W", 1], ["coreCorner", "W", 1], ["doubleEdge", null, 0], ["singleEdge", "Y", -1], ["coreCorner", "Y", -1],
  ][i] as [string, string | null, number];
  let n = 0;
  for (let s = 0; s < XCUBE.numSlots; s++) {
    const c = XCUBE.pieces[st.occ[s]];
    if (!c || c.kind !== wanted[0] || (wanted[1] && !c.stickers.includes(wanted[1] as "W"))) continue;
    if (XCUBE.slotPos[s][1] !== wanted[2] || XCUBE.slotPos[s].some((v) => Math.abs(v) > 1)) continue;
    // A white or yellow sticker must face up or down; a double edge only has to be in the middle.
    if (wanted[1] && st.colorAt(s, wanted[2] > 0 ? 2 : 3) !== wanted[1]) continue;
    n++;
  }
  return n;
}
/** Whether the piece in a slot is home: each of its stickers matches the center of the face it is on. */
const atHome = (st: State, slot: number) =>
  [0, 1, 2, 3, 4, 5].every((d) => {
    const center = XCUBE.pieces[st.occ[XCUBE.slotAt(DIRS[d])]];
    const color = st.colorAt(slot, d);
    return !color || color === FACE_COLOR[[0, 1, 2, 3, 4, 5].find((h) => XCUBE.slotAt(DIRS[h]) === center.home)!];
  });
/** Whether the white center is up (yellow is up once an outer step has flipped the puzzle over). */
const whiteUp = (st: State) => XCUBE.pieces[st.occ[XCUBE.slotAt([0, 1, 0])]].home === XCUBE.slotAt([0, 1, 0]);
/** st turned white up, if it is held yellow up. */
const upright = (st: State) => {
  if (whiteUp(st)) return st;
  const turned = st.clone();
  applyTurns(turned, parseAlg("x2", turned.puzzle));
  return turned;
};
/** Plays the steps from st, checking each does what it reports; returns the final state. */
function play(start: State, steps: SolveStep[], mode: Mode = "kinds"): State {
  const st = start.clone();
  const order = ["hold", "shape", "core", "parity", ...(mode === "kinds" ? ["corners", "edges"] : ["topEdges", "topCorners", "sideEdges", "bottomCorners", "bottomEdges"])];
  if (mode === "layers") order.splice(1, 2, ...LAYER_CORE);
  let stage = 0;
  for (const step of steps) {
    if (step.stage === "regrip") {
      // A regrip is a step of its own, anywhere: it only turns the whole puzzle.
      assert.ok(step.turns.length && step.turns.every((t) => XCUBE.moves[t.def].kind === "rotation"), `a regrip step only turns the whole puzzle (${step.alg})`);
      assert.ok(step.turns.length <= 2, `${step.alg} regrips with at most a flip and a turn`);
      assert.equal(step.regrip, step.alg);
      assert.deepEqual(step.moved, []);
      assert.ok(applyTurns(st, step.turns).ok);
      continue;
    }
    assert.ok(order.indexOf(step.stage) >= stage, `${step.stage} comes after ${order[stage]}`);
    stage = order.indexOf(step.stage);
    const before = st.clone();
    assert.ok(applyTurns(st, step.turns).ok, `every turn of ${step.alg} is allowed`);
    assert.deepEqual(parseAlg(step.alg, st.puzzle), step.turns, "the notation is the turns");
    assert.equal(step.parts.reduce((n, part) => n + part.turns, 0), step.turns.length, `the parts of ${step.alg} are all of its turns`);
    if (step.stage === "hold") continue;
    // Any regrip is a step before this one: this one turns no whole puzzle.
    assert.equal(step.regrip, "", `${step.alg} has no regrip of its own`);
    assert.ok(!step.turns.some((t) => XCUBE.moves[t.def].kind === "rotation"), `${step.alg} turns no whole puzzle`);
    const seen = st.clone();
    usage.turns += step.turns.length;
    for (const t of step.turns) if (/^[Bb]/.test(turnName(t, XCUBE))) usage.back++;
    if (["corners", "edges"].includes(step.stage)) assert.ok(!/[bBSE]/.test(step.alg.slice(step.alg.indexOf(":") + 1)), `the cycle in ${step.alg} has no back turn and no S or E`);
    checkEffects(before, seen, step);
    if (LAYER_CORE.includes(step.stage)) {
      // One more piece of the stage's kind where it belongs, and every earlier kind kept.
      const k = LAYER_CORE.indexOf(step.stage);
      const n = (st: State) => LAYER_CORE.map((_, i) => coreInPlace(upright(st), i));
      const [was, now] = [n(before), n(seen)];
      assert.ok(now[k] > was[k] && now.slice(0, k).every((c) => c === 4), `${step.alg} brings one more of its kind in, keeping the earlier kinds (${was} to ${now})`);
      assert.match(step.goal, new RegExp(`\\(${now[k]} of 4\\)$`));
      continue;
    }
    assert.ok(isHomeX(seen), `${step.alg} ends in the X shape`);
    if (step.stage === "shape") continue;
    for (let s = 0; s < XCUBE.numSlots; s++)
      if (["coreCorner", "singleEdge"].includes(XCUBE.pieces[seen.occ[s]]?.kind)) assert.equal(seen.colorAt(s, XCUBE.slotPos[s][1] > 0 ? 2 : 3), XCUBE.slotPos[s][1] > 0 === whiteUp(seen) ? "W" : "Y", `after ${step.alg}, the core pieces are the color of their X-face center`);
    if (step.stage !== "core") for (const [from, to] of step.moved) assert.equal(seen.occ[to], before.occ[from], `${step.alg} moves the piece it says where it says`);
    // A cycle brings home the pieces it says, and at least one.
    if (!["core", "parity"].includes(step.stage)) {
      // Its parts: the setup, the eight turns of the cycle, and the setup undone, after any regrip.
      const names = step.parts.map((part) => part.name).join();
      assert.ok(["cycle", "setup,cycle,undo", "regrip,cycle", "regrip,setup,cycle,undo"].includes(names), `${step.alg} is ${names}`);
      const [setup, undo] = [step.parts.find((part) => part.name === "setup"), step.parts.find((part) => part.name === "undo")];
      assert.equal(setup?.turns, undo?.turns);
      if (setup) assert.deepEqual(step.turns.slice(-setup.turns), parseAlg(`(${step.alg.slice(step.alg.indexOf("[") + 1, step.alg.indexOf(":"))})'`, st.puzzle), `${step.alg} ends by undoing its setup`);
      assert.ok(step.lands.length >= 1, `${step.alg} brings a piece home`);
      assert.match(step.goal, [/One ends up solved$/, /Two end up solved$/, /All three end up solved$/][step.lands.length - 1]);
      for (const [from, to] of step.moved) assert.equal(atHome(seen, to), step.lands.includes(from), `${step.alg} says which pieces end at home`);
    }
  }
  return st;
}

test("solve: the grid guides keep their operation order, lesson counts and turn counts", () => {
  const xcube = after("R E' L F M L M M M F D R E' M U E' E' S");
  const cube3 = State.solved(CUBE3);
  assert.ok(applyTurns(cube3, parseAlg("F B2 D' R2 R2 B' D B2 F' U2 D U D R2 D B' F2 R F' F", CUBE3)).ok);
  const fixtures = [
    {
      state: xcube, mode: "kinds", lessons: 28, turns: 166,
      operations: [
        "hold:1 shape:10 core:6",
        "corners:12 regrip:1 corners:12 regrip:1 corners:10 regrip:1 corners:12 regrip:1 corners:10 regrip:1 corners:12",
        "edges:12 regrip:1 edges:12 regrip:1 edges:10 regrip:1 edges:12 regrip:1 edges:14 edges:12",
      ],
    },
    {
      state: xcube, mode: "layers", lessons: 35, turns: 197,
      operations: [
        "hold:1 coreTop:1 regrip:1 coreTop:1 coreTop:3 coreTop:3 coreTopC:3 regrip:1 coreTopC:3 coreTopC:7",
        "regrip:1 coreMiddle:5 coreMiddle:6 coreMiddle:7 coreBottom:8 coreBottomC:7 regrip:1 coreBottomC:9",
        "parity:1 regrip:2 topEdges:16 topCorners:12 regrip:1 topCorners:12",
        "sideEdges:14 regrip:1 sideEdges:10 sideEdges:10 regrip:1 sideEdges:10 sideEdges:12 regrip:1 bottomCorners:12 regrip:1 bottomCorners:14",
      ],
    },
    {
      state: cube3, mode: "kinds", lessons: 30, turns: 106,
      operations: [
        "cubeTopEdges:1 regrip:1 cubeTopEdges:2 cubeTopEdges:3 regrip:1 cubeTopEdges:4 regrip:1 cubeTopCorners:11",
        "regrip:1 cubeSideEdges:44 cubeBottomEdgeOrientation:7",
        "cubeBottomCornerPositions:1 cubeBottomCornerOrientation:17 cubeBottomEdgePositions:12",
      ],
    },
  ] as const;
  for (const { state, mode, operations, lessons, turns } of fixtures) {
    const name = `${state.puzzle.name} ${mode}`;
    const steps = [...planSteps(state, mode)];
    assert.deepEqual(steps.map((s) => `${s.stage}:${s.turns.length}`), operations.join(" ").split(" "), name);
    const checkpoints = [...planLessons(state, mode)];
    assert.equal(checkpoints.length, lessons, name);
    assert.equal(checkpoints.reduce((sum, step) => sum + step.turns.length, 0), turns, name);
    // The same turns, except that regrips in a row are made as one.
    const notGrip = (list: SolveStep[]) => formatAlg(list.filter((s) => s.stage !== "regrip").flatMap((s) => s.turns), state.puzzle).replace(/[xyz]['2]? ?/g, "");
    assert.equal(notGrip(checkpoints), notGrip(steps), name);
  }
});

test("solve: a twisting corner's guide path follows the working layer's sticker", () => {
  const solution = "(R U R' U R U2 R')2";
  const turns = parseAlg(solution, CUBE3);
  const st = State.solved(CUBE3);
  assert.ok(applyTurns(st, invertTurns(turns, st.puzzle)).ok);
  const corner = CUBE3.slotAt([1, 1, 1]);
  const step: SolveStep = {
    stage: "cubeBottomCornerOrientation", followColor: "W", goal: "Orient the white corners",
    alg: solution, turns, moved: [[corner, corner]], free: [], lands: [corner],
    regrip: "", parts: [{ name: "algorithm", turns: turns.length }],
  };
  const { after, pieces } = guideMotion(st, step);
  assert.equal(after.ori[corner], 0);
  assert.deepEqual(pieces, [{
    from: corner, to: corner, stickers: [{ color: "W", face: 2 }], lands: true, dashed: false,
  }]);
});

test("solve: scrambled positions are solved, each step changing only what it reports", () => {
  const rnd = random(11);
  let turns = 0, most = 0;
  for (let trial = 0; trial < 60; trial++) {
    const st = scrambled(rnd);
    const steps = solveSteps(st);
    assert.ok(isSolved(play(st, steps)), `trial ${trial}`);
    const n = steps.reduce((sum, s) => sum + s.turns.length, 0);
    turns += n;
    most = Math.max(most, n);
    const shape = steps.find((s) => s.stage === "shape");
    assert.ok(!shape || shape.turns.length <= 12, "the shape step is at most 12 turns");
  }
  assert.ok(most <= 300 && turns / 60 <= 220, `solutions stay learnable in length (average ${turns / 60}, most ${most})`);
  // Ease: the back face and back extension are the hardest to turn, so they are rare.
  assert.ok(usage.back / usage.turns < 0.03, `back turns are rare (${usage.back} of ${usage.turns})`);
});

test("solve: positions from the color editor are solved, whichever parity they need", () => {
  // Outer pieces traded at random, then fitted as the editor fits paint. This is the
  // constructive check of the editor's "Valid": each such position gets actual turns to solved.
  const rnd = random(2026);
  const parity = new Set<string>();
  for (let trial = 0; trial < 60; trial++) {
    const st = scrambled(rnd);
    for (const kind of ["outerCorner", "outerEdge"] as XCubeKind[]) {
      const slots = [...Array(XCUBE.numSlots).keys()].filter((s) => st.occ[s] >= 0 && XCUBE.pieces[st.occ[s]].kind === kind);
      for (let i = rnd(4); i > 0; i--) {
        const [a, b] = [slots[rnd(slots.length)], slots[rnd(slots.length)]];
        if (a === b) continue;
        const [ia, ib] = [st.occ[a], st.occ[b]];
        [st.occ[a], st.ori[a], st.occ[b], st.ori[b]] = [ib, xCubeRanking.rotsTo(ib, a)[0], ia, xCubeRanking.rotsTo(ia, b)[0]];
      }
    }
    const fit = fitColors(st, visibleColors(st));
    assert.equal(fit.level, "reachable");
    const steps = solveSteps(fit.state!);
    assert.ok(isSolved(play(fit.state!, steps)), `trial ${trial}`);
    parity.add(steps.find((s) => s.stage === "parity")?.alg ?? "none");
  }
  assert.deepEqual([...parity].sort(), ["U", "U r", "none", "r"], "the sample needs every parity fix, and none");
});

test("solve: layer by layer solves the same positions, the core a piece at a time from the top, each white or yellow layer worked on top nearly always", () => {
  // The other order: white X-face edges, its corners, the side edges, then the yellow
  // X-face's corners and edges. A layer, once done, stays done.
  const rnd = random(77);
  const trials = 20;
  let turns = 0, layerSteps = 0, down = 0;
  for (let trial = 0; trial < trials; trial++) {
    const st = scrambled(rnd);
    const steps = solveSteps(st, "layers");
    assert.ok(isSolved(play(st, steps, "layers")), `trial ${trial}`);
    turns += steps.reduce((sum, s) => sum + s.turns.length, 0);
    assert.ok(steps.every((s) => s.stage !== "corners" && s.stage !== "edges"));
    for (const step of steps) {
      const held = st.clone();
      applyTurns(held, parseAlg(step.regrip, held.puzzle));
      const white = /^(coreTop|top)/.test(step.stage), yellow = /^(coreBottom|bottom)/.test(step.stage);
      if (white || yellow) {
        layerSteps++;
        if (white !== whiteUp(held)) down++;
      }
      applyTurns(st, step.turns);
    }
  }
  assert.ok(turns / trials <= 260, `layer by layer stays learnable in length (average ${turns / trials})`);
  assert.ok(down / layerSteps < 0.06, `${down} of ${layerSteps} steps build a layer while it is on the bottom`);
});

test("solve: two outer edges traded alone are solved through the U parity step", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  const [fu, ru] = [XCUBE.pieces.find((c) => c.name === "Fx.U")!.home, XCUBE.pieces.find((c) => c.name === "Rx.U")!.home];
  [colors[fu * 6 + 4], colors[ru * 6 + 0]] = ["R", "G"];
  const fit = fitColors(st, colors);
  const steps = solveSteps(fit.state!);
  assert.equal(steps[0].stage, "parity");
  assert.equal(steps[0].alg, "U");
  assert.ok(isSolved(play(fit.state!, steps)));
});

test("solve: an outer step flips the puzzle over when the pieces it cycles are on the bottom", () => {
  // Shape and core done; the first corners to cycle are three yellow X-face corners.
  const st = decodeState("X2:GAQB MAQZ OPMU ADTJ BUGX BTTM REMC BKDW RYUV XEPY LUSB");
  for (const mode of ["kinds", "layers"] as Mode[]) {
    const steps = solveSteps(st, mode);
    assert.ok(isSolved(play(st, steps, mode)), mode);
    const i = steps.findIndex((s) => s.stage === "regrip" && s.alg.includes("x2"));
    assert.ok(i >= 0, `${mode}: some regrip step flips the puzzle over`);
    const next = steps[i + 1];
    assert.ok(next.moved.filter(([from]) => XCUBE.slotPos[from][1] > 0).length >= 2, `${mode}: the step after the flip is for pieces now on top (${next.alg})`);
    assert.ok(!steps.some((s) => s.stage === "hold"), `${mode}: the steps go on with yellow up, with no hold step`);
  }
  const first = nextStep(st)!;
  assert.equal(first.stage, "regrip");
  assert.equal(first.alg, "x2", "the first step flips the puzzle over, alone");
  assert.match(first.goal, /^Flip the puzzle over, so yellow is up\. Nothing else moves$/);
  const turned = st.clone();
  applyTurns(turned, first.turns);
  const second = nextStep(turned)!;
  assert.equal(second.stage, "corners");
  assert.ok(second.moved.every(([from]) => XCUBE.slotPos[from][1] > 0), "its three corners are on top, where the flip brought them");
});

test("solve: a layer core step flips the puzzle over for yellow core pieces on the bottom, and the next goes on yellow up", () => {
  // Layer by layer, at the yellow core corners, all four of them still to place.
  const st = decodeState("X2:GWSV OIRU LSII FXSG YHCO UAHZ SCBW RRHP LSSB IWGO GTNA");
  const flip = nextStep(st, "layers")!;
  assert.equal(flip.stage, "regrip");
  assert.ok(flip.alg.startsWith("x2"), `it flips the puzzle over, in a step of its own (${flip.alg})`);
  const next = st.clone();
  applyTurns(next, flip.turns);
  const first = nextStep(next, "layers")!;
  assert.equal(first.stage, "coreBottomC");
  assert.equal(first.regrip, "", `it goes on yellow up (${first.alg})`);
  assert.ok(first.moved.every(([from]) => XCUBE.slotPos[from][1] > 0), "its corners are on top, where the flip brought them");
  assert.match(first.goal, /top layer, yellow up \([1-4] of 4\)$/, "the goal is as the puzzle is held");
  applyTurns(next, first.turns);
  const second = nextStep(next, "layers")!;
  assert.ok(second.stage === "coreBottomC" || (second.stage === "regrip" && !second.alg.includes("x2")), `it goes on yellow up (${second.alg})`);
  assert.ok(isSolved(play(st, solveSteps(st, "layers"), "layers")));
});

test("solve: a position held yellow up starts with a hold step until its core is done, layer by layer goes on yellow up", () => {
  const st = after("x2 R U");
  assert.equal(nextStep(st)!.stage, "hold");
  const steps = solveSteps(st, "layers");
  assert.ok(isSolved(play(st, steps, "layers")));
  assert.notEqual(steps[0].stage, "hold", "layer by layer, the core steps go on yellow up");
  const flipped = after("U r x2");
  assert.notEqual(nextStep(flipped)!.stage, "hold", "with the shape and core done, the outer steps go on yellow up");
});

test("solve: the stages come as needed", () => {
  assert.deepEqual(solveSteps(State.solved(XCUBE)), []);
  assert.equal(nextStep(State.solved(XCUBE)), null);
  assert.deepEqual(solveSteps(after("x y")).map((s) => s.stage), ["hold"], "a turned-over solved puzzle only needs holding");
  assert.equal(nextStep(after("R"))!.stage, "shape");
  assert.equal(nextStep(after("R"))!.turns.length, 1, "one turn undoes one turn");
  assert.equal(nextStep(after("R2"))!.stage, "core");
  const cycle = nextStep(after("(F' L' F) r (F' L F) r'"))!;
  assert.equal(cycle.stage, "corners");
  assert.equal(cycle.alg, "r (F' L' F) r' (F' L F)", "one 3-cycle is undone by its inverse, with no setup, written as a commutator");
  assert.match(cycle.goal, /All three end up solved/);
  assert.equal(cycle.lands.length, 3);
  // So is the mirrored one, with R inside for a right-handed person.
  for (const [kind, alg, undo] of [["corners", "(F R F') l' (F R' F') l", "l' (F R F') l (F R' F')"], ["edges", "(F M' F') l' (F M F') l", "l' (F M' F') l (F M F')"]]) {
    const mirrored = nextStep(after(alg))!;
    assert.equal(mirrored.stage, kind);
    assert.equal(mirrored.alg, undo, `the mirrored ${kind} cycle is undone by its own inverse`);
  }
  // The hold step only brings white up; whichever side is in front then is the grip, and
  // the rest is solved from there. Later steps turn the whole puzzle only about its
  // vertical axis, so white stays up.
  const start = after("R U F' x");
  const tipped = solveSteps(start);
  assert.equal(tipped[0].stage, "hold");
  assert.match(tipped[0].goal, /so the white center is up \(now \w+ is up\)/);
  assert.ok(tipped.slice(1).every((s) => s.turns.every((t) => !/^[xz]/.test(turnName(t, XCUBE)))));
  assert.ok(isSolved(play(start, tipped)));
  assert.deepEqual(solveSteps(after("y")), [], "a solved puzzle is solved in any grip");
});

test("solve: a position no turns reach is refused", () => {
  const st = State.solved(XCUBE);
  const [a, b] = [XCUBE.pieces.find((c) => c.name === "Fx.U")!.home, XCUBE.pieces.find((c) => c.name === "Rx.U")!.home];
  const [ia, ib] = [st.occ[a], st.occ[b]];
  [st.occ[a], st.ori[a], st.occ[b], st.ori[b]] = [ib, xCubeRanking.rotsTo(ib, a)[0], ia, xCubeRanking.rotsTo(ia, b)[0]];
  assert.ok(unreachableReason(st));
  assert.throws(() => solveSteps(st), /turns can't reach this position/);
});

test("solve: a regrip that flips the puzzle both over and around is said as one move", () => {
  const st = State.solved(XCUBE);
  for (const t of parseAlg("R E' L F M L M M M F D R E' M U E' E' S", st.puzzle)) applyTurn(st, t);
  applyTurns(st, parseAlg("x' R y R L' U2 F R' U F' R' D2 R y2 R' D2 R R F U F U' F2 R' x2 L2 D2 R' U2 R2 F U L F' L' F' L U2 F U2 F' U2 L' F D U' F R F' D' F' R' U2 R U R' U R y2 R F L F' U2 F L' F' R' U", st.puzzle));
  const step = nextStep(st, "layers")!;
  assert.equal(step.stage, "regrip");
  assert.equal(step.alg, "x2 y2");
  assert.equal(step.goal, "Reorient the puzzle in your hand so that white is up and blue is in front. Nothing else moves");
});

test("solve: the guide's plan gives the solve's steps one at a time, each with the position after it", () => {
  const rnd = random(5);
  for (const mode of ["kinds", "layers"] as Mode[]) {
    const st = scrambled(rnd);
    // solveSteps is planSteps collected, so this is the solve itself.
    const steps = [...planSteps(st, mode)];
    const lessons = [...planLessons(st, mode)];
    assert.deepEqual(lessons.flatMap((lesson) => lesson.turns), steps.flatMap((step) => step.turns));
    assert.ok(lessons.filter((lesson) => lesson.stage === "shape" || lesson.stage === "core").every((lesson) => lesson.turns.length <= 3 || lesson.regrip));
    const messages = [...planMessages(7, encodeState(st), mode)];
    assert.ok(messages.every((m) => m.id === 7));
    assert.deepEqual(messages.at(-1), { id: 7, done: true });
    const walk = st.clone();
    messages.slice(0, -1).forEach((m, i) => {
      assert.ok("step" in m);
      assert.deepEqual(m.step, lessons[i]);
      applyTurns(walk, m.step.turns);
      assert.equal(m.at, encodeState(walk));
    });
  }
});

test("solve: method questions select the order or starting layer", () => {
  const xcube = State.solved(XCUBE);
  const cube = State.solved(CUBE3);
  applyTurns(cube, parseAlg("R U F x", CUBE3));
  assert.equal(solveContext(xcube, readSolveAnswers(xcube.puzzle, { order: "layers" })).mode, "layers");
  assert.deepEqual(readSolveAnswers(xcube.puzzle, { order: "unknown", startFrom: "top" }), { order: "kinds" });
  for (const [values, expectedTop, expectedEdges] of [
    [{ startFrom: "top" }, "G", "Green edges"],
    [{ startFrom: "unknown", order: "layers" }, "W", "White edges"],
  ] as const) {
    const answers = readSolveAnswers(CUBE3, values);
    assert.deepEqual(answers, { startFrom: expectedTop === "W" ? "white" : "top" });
    const { mode, top } = solveContext(cube, answers);
    assert.equal(top, expectedTop);
    const steps = [...planLessons(cube, mode, top)];
    assert.equal(steps.find((step) => step.stage === "cubeTopEdges")?.label, expectedEdges);
    const end = cube.clone();
    for (const step of steps) assert.ok(applyTurns(end, step.turns).ok);
    assert.ok(isSolved(end));
  }
});

test("solve: the guide's plan says why, for a position turns can't reach", () => {
  const st = State.solved(XCUBE);
  const [a, b] = [XCUBE.pieces.find((c) => c.name === "Fx.U")!.home, XCUBE.pieces.find((c) => c.name === "Rx.U")!.home];
  const [ia, ib] = [st.occ[a], st.occ[b]];
  [st.occ[a], st.ori[a], st.occ[b], st.ori[b]] = [ib, xCubeRanking.rotsTo(ib, a)[0], ia, xCubeRanking.rotsTo(ia, b)[0]];
  const messages = [...planMessages(1, encodeState(st), "kinds")];
  assert.equal(messages.length, 1);
  assert.ok("error" in messages[0] && /turns can't reach/.test(messages[0].error));
});

test("solve: every method solves sampled positions and lessons change only the named pieces", () => {
  let sawFinalCenters = false, sawEarlyCenters = false;
  for (const puzzle of METHODS.keys()) {
    const rnd = random(187);
    for (let i = 0; i < 12; i++) {
      const st = State.solved(puzzle);
      for (let n = 0; n < 25; n++) {
        const def = rnd(puzzle.moves.length);
        applyTurn(st, { def, amount: 1 + rnd(puzzle.moves[def].order - 1) });
      }
      const lessons = [...planLessons(st)];
      const centers = lessons.findIndex((step) => step.stage === "cubeCenters");
      const lastLayer = lessons.findIndex((step) => step.stage.startsWith("cubeBottom"));
      if (centers >= 0 && lastLayer >= 0) {
        assert.ok(centers < lastLayer);
        sawEarlyCenters = true;
      }
      const final = lessons.findIndex((step) => step.stage === "cubeFinalCenters");
      if (final >= 0 && lastLayer >= 0) {
        assert.ok(lessons.slice(final).every((step) => step.stage === "cubeFinalCenters" || step.stage === "regrip"));
        sawFinalCenters = true;
      }
      for (const step of lessons) {
        const before = st.clone();
        assert.ok(applyTurns(st, step.turns).ok);
        if (step.stage === "regrip" || step.stage === "hold") continue;
        checkEffects(before, st, step);
        if (step.stage === "cubeCenters" || step.stage === "cubeFinalCenters") {
          assert.ok(step.moved.length && step.moved.every(([from, to]) =>
            from === to && puzzle.pieces[before.occ[from]].kind === "center"));
          if (puzzle === TWIST_CUBE) assert.ok(step.free.every((slot) =>
            ["U", "D"].includes(puzzle.pieces[before.occ[slot]].name)), "only an unseen center turn may be left free");
          else assert.deepEqual(step.free, []);
        }
      }
      assert.ok(isSolved(st), puzzle.name);
      if (puzzle === AXIS_CUBE) assert.ok(st.ori.every((ori) => ori === st.ori[0]), "every center is upright in this hold");
    }
  }
  assert.ok(sawEarlyCenters && sawFinalCenters);
});

test("solve: sampled 3x3x3 steps and turns stay as planned", () => {
  let seed = 9382;
  const rand = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  // Both operation and lesson plans of sampled solves, so any change to them is seen.
  const plans = createHash("sha256");
  for (let i = 0; i < 12; i++) {
    const st = State.solved(CUBE3);
    const alg = Array.from({ length: 25 }, () => "RLUDFBMESxyz"[rand(12)] + ["", "2", "'"][rand(3)]).join(" ");
    applyTurns(st, parseAlg(alg, CUBE3));
    const top = i % 2 ? "W" : undefined;
    // The corner steps' reference centers, goals and lands are tested on their own, so they
    // are left out.
    const before = (key: string, v: any) =>
      key === "goal" && typeof v === "string" && v !== "" ? "" : key === "lands" ? [] :
      v && ["cubeTopCorners", "cubeBottomCornerOrientation"].includes(v.stage) && "referenceCenters" in v ? { ...v, referenceCenters: [] } : v;
    plans.update(JSON.stringify({ alg, steps: [...planSteps(st, "kinds", top)], lessons: [...planLessons(st, "kinds", top)] }, before) + "\n");
  }
  assert.equal(plans.digest("hex"), "9dfc1f1d012470ed6a3168ff1c3670a91ec001c10c7abd1c2fb1351d1d69feeb");
});

test("solve: an Axis Cube step depends only on the position, so planning again in the last layer adds no center step", () => {
  const rnd = random(311);
  let replans = 0;
  for (let i = 0; i < 4; i++) {
    const st = State.solved(AXIS_CUBE);
    for (let n = 0; n < 30; n++) applyTurn(st, { def: rnd(AXIS_CUBE.moves.length), amount: (1 + rnd(3)) as 1 | 2 | 3 });
    // The Lab plans again with the solve's starting center, as here.
    const top = METHODS.get(AXIS_CUBE)!.initialTop!(st);
    const steps = [...planSteps(st, "kinds", top)];
    const at = st.clone();
    for (const [k, step] of steps.entries()) {
      if (["cubeBottomCornerPositions", "cubeBottomEdgePositions"].includes(step.stage)) {
        replans++;
        const again = [...planSteps(at, "kinds", top)];
        assert.deepEqual(again.map((s) => s.alg), steps.slice(k).map((s) => s.alg), `planned again before ${step.stage}`);
      }
      applyTurns(at, step.turns);
    }
  }
  assert.ok(replans >= 4);
});

test("solve: the Axis Cube's first layer edges line up with the center on top, which no later step turns", () => {
  // The owner's solve: its edges were solved against the side centers, with the center
  // on top a quarter turn out, turned upright only 24 steps later.
  const st = decodeState("A2:DSCK YWPL ZDGE BUMC RHOP FEGY");
  const top = METHODS.get(AXIS_CUBE)!.initialTop!(st);
  const steps = [...planSteps(st, "kinds", top)];
  const up = AXIS_CUBE.slotAtXYZ(0, 1, 0);
  const center = st.occ[up];
  // The edges' steps, with any regrip before or among them.
  const end = steps.map((step) => step.stage).lastIndexOf("cubeTopEdges") + 1;
  assert.ok(end > 0 && steps.slice(0, end).every((step) => ["cubeTopEdges", "regrip"].includes(step.stage)));
  for (const step of steps.slice(0, end)) applyTurns(st, step.turns);
  assert.equal(st.occ[up], center);
  for (const [x, z] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    assert.equal(st.ori[AXIS_CUBE.slotAtXYZ(x, 1, z)], st.ori[up], `the edge at ${x},${z} is turned as the center is`);
  }
  // Each later step keeps those edges solved, so the center still turns as they do.
  const ring = [[0, 1], [1, 0], [0, -1], [-1, 0]].map(([x, z]) => st.occ[AXIS_CUBE.slotAtXYZ(x, 1, z)]);
  for (const step of steps.slice(end)) {
    applyTurns(st, step.turns);
    const turned = st.ori[st.occ.indexOf(center)];
    if (step.stage.startsWith("cubeTop") || step.stage === "cubeSideEdges" || step.stage === "regrip") {
      for (const id of ring) assert.equal(st.ori[st.occ.indexOf(id)], turned, `${step.stage} keeps the center turned as its edges`);
    }
    assert.ok(!(step.stage === "cubeCenters" || step.stage === "cubeFinalCenters") || turned === st.ori[st.occ.indexOf(ring[0])], `${step.stage} doesn't turn it`);
  }
  // With the whole layer solved already, the center is left to a center algorithm rather
  // than undoing the layer: two centers a quarter turn out is one 8-turn algorithm.
  const practice = decodeState("A2:LILN FLKI BUUJ DRRG JRWZ SNIJ");
  assert.deepEqual([...planSteps(practice, "kinds")].map((step) => step.alg), ["M E M' U M E' M' U'"]);
  // With only its corners unsolved, the center is turned into place with the edges: the
  // edges are taken down, the top turned, and the edges brought back.
  applyTurns(practice, parseAlg("D R D R' D2 F' D' F D L' D L", AXIS_CUBE));
  const [first] = planSteps(practice, "kinds");
  applyTurns(practice, first.turns);
  assert.equal(first.stage, "cubeTopEdges");
  for (const [x, z] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    assert.equal(practice.ori[AXIS_CUBE.slotAtXYZ(x, 1, z)], practice.ori[up], `${first.alg}: the edge at ${x},${z} is turned as the center is`);
  }
});

test("solve: a layer checkpoint marks a piece as landing only where it ends solved against the center it rings", () => {
  // The owner's Axis Cube first step, R U R' L' U L R: R U put two edges where they end
  // when the step is done, but the center they ring was a quarter turn out from there, so
  // neither looked solved. Solved means against the center as it is where the checkpoint ends.
  const st = decodeState("A2:NVOA ULVK HGFC RWAV WHZZ RJJG");
  const all = [...planLessons(st, "kinds", 21)];
  const lessons = all.filter((l) => l.stage === "cubeTopEdges");
  assert.deepEqual(lessons.map((l) => [l.alg, l.goal]), [["U L' U2", "Solve the purple edge"], ["U' R U", "Solve the green edge"],
    ["R'", "Solve the yellow-green edge"], ["U R U'", "Solve the purple-yellow edge"]]);
  // The owner's iPad session: R' leaves the green edge solved against the center, half a
  // turn from where the step ends, and it lands there.
  const green = decodeState("A2:WEKM GGQU SWCW OHTN XIHT TQHZ");
  const [regrip, first] = planLessons(green, "kinds", 13);
  assert.equal(regrip.alg, "y");
  applyTurns(green, regrip.turns);
  assert.equal(first.alg, "R'");
  assert.equal(first.goal, "Solve the green edge");
  assert.deepEqual(first.lands.map((slot) => green.occ[slot]), [22], "the green edge lands");
  // Each piece marked as landing is turned as the center on top is where its checkpoint ends.
  // (A checkpoint's lands are the spots its pieces start from.)
  const up = AXIS_CUBE.slotAtXYZ(0, 1, 0);
  const at = st.clone();
  for (const l of all.slice(0, all.indexOf(lessons.at(-1)!) + 1)) {
    const before = at.clone();
    applyTurns(at, l.turns);
    for (const slot of l.lands) {
      const id = before.occ[slot];
      assert.equal(at.ori[at.occ.indexOf(id)], at.ori[up], `${l.alg}: the piece from ${AXIS_CUBE.slotName(slot)} ends turned as the center is`);
    }
  }
});

test("solve: a layer step names the centers its pieces are placed against: on the Axis Cube the one its goal names, on the 3x3x3 those around them", () => {
  // The owner's Axis Cube solve at steps 4 and 5, edges and corners around the blue and red
  // center: only that center, on top, keeps its colors, not the side centers.
  const st = decodeState("A2:YYCD AOBP BYLS WWGF HKZN OCFH");
  applyTurns(st, parseAlg("y U' R2 F' U", AXIS_CUBE));
  const up = st.occ[AXIS_CUBE.slotAtXYZ(0, 1, 0)];
  const [edges] = planSteps(st, "kinds", 4);
  assert.equal(edges.stage, "cubeTopEdges");
  assert.deepEqual(edges.referencePieces, [up], "the edges step: the center on top alone");
  applyTurns(st, edges.turns);
  // The edges are solved one a step; the corners' step comes after the rest of them.
  let step = planSteps(st, "kinds", 4).next().value!;
  while (step.stage !== "cubeTopCorners") {
    applyTurns(st, step.turns);
    step = planSteps(st, "kinds", 4).next().value!;
  }
  assert.deepEqual(step.referencePieces, [st.occ[AXIS_CUBE.slotAtXYZ(0, 1, 0)]], "the corners step: the center on top alone");
  // The 3x3x3's white corners: the white center among the centers named by color.
  const cube = State.solved(CUBE3);
  applyTurns(cube, parseAlg("R U R' U' F2 D L R", CUBE3));
  const corners = [...planSteps(cube, "kinds")].find((s) => s.stage === "cubeTopCorners");
  assert.ok(corners?.referenceCenters?.includes("W"), `the white center keeps its colors (${corners?.referenceCenters})`);
});

test("solve: a named algorithm or commutator seldom meets a turn of its own layer", () => {
  // Played as taught, it can't be merged with that turn (a setup U2 before an algorithm
  // starting with U), so the solver prefers a choice where they don't meet.
  const named = (part: string) => part === "algorithm" || part === "cycle";
  const meetings = (st: State) => {
    let n = 0, prev: { def: number; part: string } | null = null;
    for (const step of planLessons(st)) {
      let at = 0;
      for (const part of step.parts) for (let k = 0; k < part.turns; k++) {
        const turn = { def: step.turns[at++].def, part: part.name };
        if (prev && prev.def === turn.def && (named(prev.part) || named(turn.part))) n++;
        prev = turn;
      }
    }
    return n;
  };
  const rnd = random(5);
  const count = (P: State["puzzle"]) => {
    let n = 0;
    for (let i = 0; i < 6; i++) {
      const st = State.solved(P);
      for (let k = 0; k < 30; k++) applyTurn(st, { def: rnd(P.moves.length), amount: (1 + rnd(3)) as 1 | 2 | 3 });
      n += meetings(st);
    }
    return n;
  };
  const xcube = count(State.solved(XCUBE).puzzle), cube3 = count(CUBE3);
  // With no extra cost for meeting, 34 and 13; with it, 4 and 8. Between solver steps they
  // still meet: each step is found from its position alone, not from the step before.
  assert.ok(xcube <= 10, `X-Cube: ${xcube} meetings in 6 solves`);
  assert.ok(cube3 <= 10, `3x3x3: ${cube3} meetings in 6 solves`);
});
