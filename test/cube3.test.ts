// The 3x3x3 as a second puzzle definition: the same engine, its own slots, pieces and notation.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fitColors, visibleColors, UNPAINTED } from "../src/core/edit.ts";
import { matVec, NUM_ROT, ROTATIONS } from "../src/core/geometry.ts";
import { AXIS_CUBE, TWIST_CUBE, CUBE3, XCUBE, State, applyTurns, invertTurns, type Turn } from "../src/core/puzzle.ts";
import { decodeState, encodeState, positionAt, positionIndex, stateCodePuzzle, unreachableReason } from "../src/core/serialize.ts";
import { formatAlg, formatGrouped, notationHelp, parseAlg } from "../src/core/notation.ts";
import { CUBE3_ALGORITHMS } from "../src/core/algorithms.ts";
import { effect, faceView, isSolved, netView, statusLine } from "../src/core/analyze.ts";
import { search } from "../src/core/search.ts";
import { METHODS, planSteps, planLessons, readSolveAnswers, solveContext, solveSteps, type SolveStep } from "../src/core/solve.ts";
import { looksLike } from "../src/core/goals.ts";

const C2_POSITIONS = CUBE3.stateCode.ranking.positions;
const C2_CHECK_PRIME = CUBE3.stateCode.index.checkPrime;

const after = (alg: string) => {
  const st = State.solved(CUBE3);
  const r = applyTurns(st, parseAlg(alg, CUBE3));
  assert.ok(r.ok, r.error);
  return st;
};
const solved = State.solved(CUBE3);
/** Looks solved (a center's spin doesn't show). */
const looksSolved = (st: State) => st.appearanceKey() === solved.appearanceKey();

test("cube3: 26 pieces, 54 stickers, 8 corners, 12 edges and 6 centers, each unique", () => {
  assert.equal(CUBE3.numSlots, 26);
  assert.equal(CUBE3.numPieces, 26);
  assert.equal(CUBE3.pieces.flatMap((p) => p.stickers.filter((c) => c)).length, 54);
  const count = (k: string) => CUBE3.pieces.filter((p) => p.kind === k).length;
  assert.deepEqual([count("corner"), count("edge"), count("center")], [8, 12, 6]);
  assert.equal(new Set(CUBE3.pieces.map(({ id }) => CUBE3.orientedAppearance[id * NUM_ROT])).size, 26);
  assert.equal(CUBE3.slotName(CUBE3.slotAt([1, 1, 1])), "UFR");
});

test("cube3: solved, held any way, and not after a face turn", () => {
  assert.ok(isSolved(solved));
  assert.ok(isSolved(after("x y2 z'")));
  assert.ok(!isSolved(after("R")));
  assert.equal(statusLine(solved), "SOLVED");
});

test("cube3: turns have the orders and identities a 3x3x3 has", () => {
  for (const m of ["R", "L", "U", "D", "F", "B", "M", "E", "S"]) assert.ok(after(`${m}4`).equals(solved), m);
  assert.ok(after("(R U R' U')6").equals(solved));
  assert.ok(!after("(R U R' U')3").equals(solved));
  assert.ok(looksSolved(after("(R U)105")));
  assert.ok(!after("(R U)105").equals(solved), "the up center has turned a quarter, which doesn't show");
  assert.ok(!looksSolved(after("(R U)35")) && !looksSolved(after("(R U)21")) && !looksSolved(after("(R U)15")));
});

test("cube3: the superflip turns every edge over in place and leaves the corners solved", () => {
  const st = after("U R2 F B R B2 R U2 L B2 R U' D' R2 F R' L B2 U2 F2");
  const e = effect(solved, st);
  assert.equal(e.moved.length, 0);
  assert.equal(e.twisted.length, 12);
  for (let s = 0; s < CUBE3.numSlots; s++) assert.equal(st.occ[s], solved.occ[s]);
});

test("cube3: wide turns are Rw and 2Rw, as the WCA writes them; a lowercase r is refused", () => {
  assert.ok(after("Rw").equals(after("R M'")));
  assert.ok(after("2Rw2").equals(after("Rw2")));
  assert.ok(after("R 2Rw'").equals(after("R Rw'")));
  assert.ok(after("R2Rw").equals(after("R2 Rw")), "a count right after a turn is its amount");
  assert.ok(after("(R U) 2Rw").equals(after("R U Rw")), "after a space, 2Rw is a turn, not the group's count");
  assert.ok(after("[R, U] 2Fw").equals(after("R U R' U' Fw")), "and after a commutator");
  assert.ok(after("(R U)2Rw").equals(after("R U R U Rw")), "run together, the digit is the group's count");
  assert.ok(after("(R U) 2").equals(after("R U R U")), "a spaced count with no turn after it is still a count");
  assert.ok(after("Rw").appearanceKey() === after("L x").appearanceKey());
  assert.ok(after("Rw").appearanceKey() !== after("L' x").appearanceKey());
  assert.ok(after("x").equals(after("R M' L'")));
  assert.ok(after("Uw").equals(after("U E'")));
  assert.equal(formatAlg(parseAlg("Rw U' 2Fw2", CUBE3), CUBE3), "Rw U' 2Fw2");
  for (const lower of ["r", "u", "f", "l", "d", "b"]) assert.throws(() => parseAlg(lower, CUBE3), /unknown move/);
  // On the X-Cube, r is the extension alone, and it has no wide turns.
  assert.equal(XCUBE.moves[XCUBE.moveByName.get("r")!].kind, "outer");
  assert.throws(() => parseAlg("Rw", XCUBE));
  assert.throws(() => parseAlg("2R", XCUBE), /unexpected character '2'/);
});

test("cube3: the notation help says what is the WCA's and what isn't, and offers no wide turns", () => {
  const cube = notationHelp(CUBE3), x = notationHelp(XCUBE);
  // Wide turns are read when typed but never offered.
  assert.ok(!cube.rows.some((r) => /w/.test(r.notation)) && !/Rw/.test(cube.note));
  assert.ok(!cube.rows.some((r) => r.notation.startsWith("r ")));
  assert.equal(cube.note, "R L U D F B, x y z, ′ and 2 are the WCA's notation (WCA Regulations, Article 12). M, E and S are not in the Regulations; they are the usual names for the middle slices.");
  assert.ok(!cube.rows.some((r) => r.notation === "H") && cube.rows.some((r) => r.notation === "E"));
  assert.deepEqual(CUBE3.moves.filter((m) => m.typedOnly).map((m) => m.name).sort(), ["2Bw", "2Dw", "2Fw", "2Lw", "2Rw", "2Uw", "Bw", "Dw", "Fw", "Lw", "Rw", "Uw"]);
  assert.ok(!XCUBE.moves.some((m) => m.typedOnly));
  assert.ok(x.rows.some((r) => r.notation === "r l u d f b"));
  assert.ok(!x.rows.some((r) => r.notation === "H") && x.rows.some((r) => r.notation === "E"));
  assert.ok(!x.rows.some((r) => r.notation.startsWith("Rw")));
  assert.match(x.note, /r l u d f b are the Lab's own/);
  assert.throws(() => parseAlg("H", CUBE3), /unknown move/);
  assert.throws(() => parseAlg("H", XCUBE), /unknown move/);
  assert.ok(after("E'").equals(after("E E E")));
  // What the help shows parses: ′ is read as '.
  assert.ok(after("R′ U2").equals(after("R' U2")));
});

test("notation: every listed puzzle keeps its exact help text", () => {
  const common = [
    { notation: "E", meaning: "The horizontal middle slice, turned like D." },
    { notation: "M", meaning: "The middle slice between L and R, turned like L." },
    { notation: "S", meaning: "The middle slice between F and B, turned like F." },
    { notation: "x y z", meaning: "The whole puzzle, rotated like R, U and F." },
    { notation: "R′  R2", meaning: "′ is counterclockwise, 2 a half turn." },
    { notation: "(R U)3  (R U)′", meaning: "A group repeated, or undone: its turns in reverse order, each the other way." },
    { notation: "[A, B]  [A: B]", meaning: "A B A′ B′, and A B A′." },
  ];
  const note = "R L U D F B, x y z, ′ and 2 are the WCA's notation (WCA Regulations, Article 12). M, E and S are not in the Regulations; they are the usual names for the middle slices.";
  assert.deepEqual(notationHelp(XCUBE), {
    rows: [
      { notation: "R L U D F B", meaning: "A side's layer of the 3x3x3 inside, with everything beyond it on that side. Clockwise, looking at that side." },
      { notation: "r l u d f b", meaning: "An extension alone. Only when it has all 9 pieces." },
      ...common,
    ],
    note: note + " No standard covers the X-Cube's extensions, so r l u d f b are the Lab's own.",
  });
  assert.deepEqual(notationHelp(CUBE3), {
    rows: [{ notation: "R L U D F B", meaning: "One side's layer, clockwise, looking at that side." }, ...common],
    note,
  });
  assert.deepEqual(notationHelp(TWIST_CUBE), notationHelp(CUBE3));
  assert.deepEqual(notationHelp(AXIS_CUBE), {
    rows: [{ notation: "R L U D F B", meaning: "One layer, named for its two-color center. Clockwise, looking along that center's turn axis." }, ...common],
    note,
  });
});

test("cube3: face views are 3 by 3", () => {
  assert.deepEqual(faceView(after("R"), 4), ["GGY", "GGY", "GGY"]);
  assert.equal(netView(solved).split("\n").length, 3 * 3 + 3);
});

test("cube3: search finds the way back from a few turns", () => {
  const r = search(after("R U F'"), looksLike(solved), { maxDepth: 3 });
  assert.equal(formatAlg(r.solutions[0], CUBE3), "F U' R'");
});

test("cube3: C2 codes keep slots and orientations after face, slice and wide turns", () => {
  const state = after("R M E2 2Fw' y S");
  const code = encodeState(state);
  assert.match(code, /^C2:(?:[A-Z]{4} ){5}[A-Z]{4}$/);
  assert.equal(encodeState(solved), "C2:NKID DJIB PENZ YRJU IMTM WLXQ");
  for (const typed of [code, `  c2:${code.slice(3).toLowerCase()}  `, code.replace(/ /g, "-"), code.replace(/ /g, "")]) {
    const decoded = decodeState(typed);
    assert.equal(decoded.puzzle, CUBE3, typed);
    assert.ok(decoded.equals(state), typed);
    assert.equal(stateCodePuzzle(typed), CUBE3, typed);
  }
  assert.throws(() => decodeState(code.slice(0, -1)), /24 letters/);
  assert.throws(() => decodeState("C2:" + code.slice(3, -1) + "1"), /not a letter/);
});

test("cube3: the C2 index numbers exactly the reachable positions", () => {
  assert.equal(C2_POSITIONS, 24n * 43252003274489856000n * 2048n);
  for (const i of [0n, 1n, 12345678901234567n, C2_POSITIONS - 1n]) assert.equal(positionIndex(positionAt(i, CUBE3)), i);
  assert.throws(() => positionAt(C2_POSITIONS, CUBE3), /out of range/);
});

test("cube3: the C2 check's prime is the largest that fits, and its guarantees hold", () => {
  const isPrime = (n: bigint) => {
    for (let d = 2n; d * d <= n; d++) if (n % d === 0n) return false;
    return n > 1n;
  };
  assert.ok(isPrime(C2_CHECK_PRIME));
  for (let p = C2_CHECK_PRIME + 1n; p <= 26n ** 24n / C2_POSITIONS; p++) assert.ok(!isPrime(p), `${p} is a larger prime that fits`);
  assert.ok((C2_POSITIONS - 1n) * C2_CHECK_PRIME + C2_CHECK_PRIME - 1n < 26n ** 24n, "every value fits in 24 letters");
  assert.ok(26n ** 6n < C2_CHECK_PRIME, "a change within 6 neighboring letters");
  let x = 1n;
  for (let d = 1; d < 24; d++) {
    x = (x * 26n) % C2_CHECK_PRIME;
    assert.notEqual(x, 1n, `26^${d} = 1 mod p, so a swap ${d} apart could pass`);
  }
});

test("cube3: the C2 check refuses one wrong letter and any swap", () => {
  const code = encodeState(after("R U2 F' Lw D S'")).slice(3).replace(/ /g, "");
  const at = (c: string, i: number, ch: string) => c.slice(0, i) + ch + c.slice(i + 1);
  for (let i = 0; i < 24; i++)
    for (let c = 65; c < 91; c++) {
      const ch = String.fromCharCode(c);
      if (ch !== code[i]) assert.throws(() => decodeState("C2:" + at(code, i, ch)), /typo/, `one wrong letter at ${i}`);
    }
  for (let i = 0; i < 24; i++)
    for (let j = i + 1; j < 24; j++)
      if (code[i] !== code[j]) assert.throws(() => decodeState("C2:" + at(at(code, i, code[j]), j, code[i])), /typo/, `swap of ${i} and ${j}`);
});

test("cube3: positions turns can't reach are written as C1, slot by slot, and read back", () => {
  const change = (kind: "corner" | "edge" | "center") => {
    const st = solved.clone();
    const { home } = CUBE3.pieces.find((piece) => piece.kind === kind)!;
    const p = CUBE3.slotPos[home];
    st.ori[home] = ROTATIONS.findIndex((r, i) =>
      i !== st.ori[home] && matVec(r, p).every((v, axis) => v === p[axis]) &&
      (kind !== "center" || r[0] + r[4] + r[8] === 1),
    );
    return st;
  };
  const swapped = solved.clone();
  const [a, b] = CUBE3.pieces.filter((piece) => piece.kind === "edge" && CUBE3.slotPos[piece.home][1] === -1);
  for (const [from, to] of [[a, b], [b, a]]) {
    const p = CUBE3.slotPos[to.home];
    swapped.occ[to.home] = from.id;
    swapped.ori[to.home] = ROTATIONS.findIndex((r) => matVec(r, CUBE3.slotPos[from.home]).every((v, axis) => v === p[axis]) &&
      r[4] === 1);
  }
  const cases: [State, RegExp][] = [
    [change("corner"), /corners are twisted/],
    [change("edge"), /edge is flipped/],
    [change("center"), /center is turned/],
    [swapped, /pieces are swapped/],
  ];
  for (const [st, why] of cases) {
    assert.match(unreachableReason(st) ?? "", why);
    const code = encodeState(st);
    assert.match(code, /^C1:(?:[A-Z][a-x]){26}$/);
    assert.ok(decodeState(code).equals(st));
  }
  assert.equal(unreachableReason(solved), null);
});

test("cube3: a C1 code needs a complete set of fitting pieces, and an older one's CRC is checked", () => {
  const body = "AaBaCaDaEaFaGaHaIaJaKaLaMaNaOaPaQaRaSaTaUaVaWaXaYaZa";
  assert.ok(decodeState("C1:" + body).equals(solved));
  assert.ok(decodeState("C1:" + body + "-02c2a852").equals(solved));
  assert.throws(() => decodeState("C1:" + body + "-02c2a853"), /check doesn't match/);
  assert.throws(() => decodeState("C1:" + body.replace("Ba", "Aa")), /appears twice/);
  const x = after("x");
  assert.throws(() => decodeState("C1:" + body.replace(/^Aa/, "A" + "abcdefghijklmnopqrstuvwx"[x.ori[0]])), /does not fit/);
});

test("cube3: checked codes accept mixed turns from every move definition", () => {
  const st = solved.clone();
  const names = CUBE3.moves.map((move) => move.name);
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < names.length; i++) {
      const name = names[(pass + i * 7) % names.length];
      assert.ok(applyTurns(st, parseAlg(name + ["", "2", "'"][(pass + i) % 3], CUBE3)).ok);
      assert.ok(decodeState(encodeState(st)).equals(st), name);
    }
  }
});

test("cube3 editor: colors fit legal positions, including invisible center spins", () => {
  for (const algorithm of ["", "R", "F2 R' M E2 2Uw' y S", "x U R2 D' B E"]) {
    const target = after(algorithm);
    const fit = fitColors(solved, visibleColors(target));
    assert.equal(fit.level, "reachable");
    assert.equal(fit.state!.appearanceKey(), target.appearanceKey());
    assert.ok(decodeState(encodeState(fit.state!)).equals(fit.state!));
    assert.ok(fitColors(target, visibleColors(target)).state!.equals(target));
  }
});

test("cube3 editor: reports color conflicts and unreachable sticker arrangements", () => {
  const flipped = solved.clone();
  const edge = CUBE3.pieces.find(({ kind }) => kind === "edge")!;
  const p = CUBE3.slotPos[edge.home];
  flipped.ori[edge.home] = ROTATIONS.findIndex((r, i) => i !== solved.ori[edge.home] && matVec(r, p).every((v, j) => v === p[j]));
  const fit = fitColors(solved, visibleColors(flipped));
  assert.equal(fit.level, "possible");
  assert.match(fit.problems[0].text, /edge is flipped/i);

  const colors = visibleColors(solved);
  const index = colors.findIndex((color) => color === "W");
  colors[index] = "Y";
  const conflict = fitColors(solved, colors);
  assert.equal(conflict.level, null);
  assert.ok(conflict.problems.some(({ slots }) => slots.includes(Math.floor(index / 6))));
  colors[index] = UNPAINTED;
  assert.equal(fitColors(solved, colors).level, "possible");
});

test("cube3 editor: turn constraints distinguish a corner twist, an odd swap and center order", () => {
  const ufr = CUBE3.slotAt([1, 1, 1]), uf = CUBE3.slotAt([0, 1, 1]), ub = CUBE3.slotAt([0, 1, -1]);
  const twisted = visibleColors(solved);
  [twisted[ufr * 6], twisted[ufr * 6 + 2], twisted[ufr * 6 + 4]] =
    [twisted[ufr * 6 + 2], twisted[ufr * 6 + 4], twisted[ufr * 6]];
  const swapped = visibleColors(solved);
  [swapped[uf * 6 + 4], swapped[ub * 6 + 5]] = [swapped[ub * 6 + 5], swapped[uf * 6 + 4]];
  for (const [colors, message] of [[twisted, /corners.*needs to be rotated/], [swapped, /Two pieces are swapped/]] as const) {
    const fit = fitColors(solved, colors);
    assert.equal(fit.level, "possible");
    assert.match(fit.problems[0].text, message);
    assert.deepEqual(fit.problems[0].slots, []);
    assert.ok(unreachableReason(fit.state!));
  }

  const centers = visibleColors(solved);
  const r = CUBE3.slotAt([1, 0, 0]), l = CUBE3.slotAt([-1, 0, 0]);
  [centers[r * 6], centers[l * 6 + 1]] = [centers[l * 6 + 1], centers[r * 6]];
  const fit = fitColors(solved, centers);
  assert.equal(fit.level, "possible");
  assert.match(fit.problems[0].text, /Wrong center color order.*red and orange centers should/);
  assert.ok(fit.problems[0].slots.includes(r) && fit.problems[0].slots.includes(l));
});

test("cube3 solver: all seven stages preserve earlier goals across regrips", () => {
  const scramble = "L L2 R2 U L U D2 B' L' B2 R D2 U D' D' F2 R2 B R' D'";
  // The 3x3x3's first layer is solved against the side centers, so it is never lined up.
  const stages = [
    "cubeTopEdges", "cubeTopCorners", "cubeSideEdges", "cubeBottomEdgeOrientation",
    "cubeBottomCornerPositions", "cubeBottomCornerOrientation", "cubeBottomEdgePositions",
  ];
  for (const grip of ["", "z x"]) {
    const st = after(grip + " " + scramble), target = after(grip);
    const groups = (kind: string, y: number) => CUBE3.slotPos.flatMap(([, level], s) =>
      level === y && CUBE3.pieces[target.occ[s]].kind === kind ? [s] : [],
    );
    const topEdges = groups("edge", 1), topCorners = groups("corner", 1), sideEdges = groups("edge", 0);
    const bottomEdges = groups("edge", -1), bottomCorners = groups("corner", -1);
    let checkState = st;
    const correctIn = (state: State, slots: number[]) => slots.every((s) => state.occ[s] === target.occ[s] && state.ori[s] === target.ori[s]);
    const correct = (slots: number[]) => correctIn(checkState, slots);
    const goals = [
      () => correct(topEdges), () => correct([...topEdges, ...topCorners]), () => correct(sideEdges),
      () => bottomEdges.every((s) => checkState.colorAt(s, 3) === target.colorAt(s, 3)),
      () => bottomCorners.every((s) => checkState.occ[s] === target.occ[s]),
      () => correct(bottomCorners), () => correct(bottomEdges),
    ];
    const steps = solveSteps(st);
    const regrips: Turn[] = [];
    assert.ok(steps.some((step) => step.stage === "regrip" && step.alg.includes("x2")), "brings the lower layers into view");
    let completed = -1;
    for (const step of steps) {
      assert.ok(applyTurns(st, step.turns).ok);
      // Turns of the whole puzzle: regrip steps, and a step's own before a named algorithm.
      regrips.push(...step.turns.filter((t) => CUBE3.moves[t.def].kind === "rotation"));
      if (step.stage !== "regrip") {
        const i = stages.indexOf(step.stage);
        assert.ok(i >= completed, "working stages advance in order");
        completed = i;
      }
      checkState = st.clone();
      applyTurns(checkState, invertTurns(regrips, CUBE3));
      // A stage may take several steps (the first layer's edges, one at a time), so its goal
      // is checked from the first step of a later stage on.
      for (let earlier = 0; earlier < completed; earlier++)
        assert.ok(goals[earlier](), `${step.stage} preserves ${stages[earlier]}`);
    }
    assert.equal(checkState.appearanceKey(), target.appearanceKey());
    assert.deepEqual(solveSteps(st), []);
  }
});

test("cube3 solver: a solved puzzle has no step in any hold with either first layer choice", () => {
  for (const tilt of ["", "x", "x2", "x'", "z", "z'"]) {
    for (const spin of ["", "y", "y2", "y'"]) {
      const hold = `${tilt} ${spin}`.trim();
      const st = after(hold);
      for (const startFrom of ["white", "top"]) {
        const { mode, top } = solveContext(st, readSolveAnswers(CUBE3, { startFrom }));
        assert.equal(planLessons(st, mode, top).next().done, true, `${startFrom}, hold ${hold || "as solved"}`);
      }
    }
  }
});

test("cube3 solver: the lesson route keeps setups short and named algorithms intact", () => {
  const st = after("F B2 D' R2 R2 B' D B2 F' U2 D U D R2 D B' F2 R F' F");
  const operations = solveSteps(st);
  const lessons = [...planLessons(st)];
  assert.ok(lessons.length > operations.length);
  // The same turns, except that regrips in a row are made as one.
  const byLessons = st.clone(), byOperations = st.clone();
  applyTurns(byLessons, lessons.flatMap((step) => step.turns));
  applyTurns(byOperations, operations.flatMap((step) => step.turns));
  assert.equal(byLessons.appearanceKey(), byOperations.appearanceKey());
  const notGrip = (steps: SolveStep[]) => steps.filter((step) => step.stage !== "regrip").flatMap((step) => step.turns);
  assert.deepEqual(formatAlg(notGrip(lessons), CUBE3).replace(/[xyz]['2]? ?/g, ""), formatAlg(notGrip(operations), CUBE3).replace(/[xyz]['2]? ?/g, ""));
  assert.ok(lessons.some((step) => step.parts[0].name === "setup" && /position|line up|set up/i.test(step.goal)));
  assert.ok(lessons.some((step) => step.parts[0].name === "algorithm" && /insertion/.test(step.goal)));
  assert.ok(lessons.some((step) => step.parts[0].name === "algorithm" && /Sune/.test(step.goal)));
  // A first-layer edge's step is one lesson, of at most four turns.
  assert.ok(lessons.every((step) => step.turns.length <= (step.parts[0].name === "algorithm" ? 11 : step.stage === "cubeTopEdges" ? 4 : 3)));
  for (const step of lessons) assert.ok(applyTurns(st, step.turns).ok);
  assert.ok(isSolved(st));
});

test("cube3 solver: the first layer's edges are solved one at a time, each step naming its edge", () => {
  const st = decodeState("C1:ThJvZjWmPsUpAtSkXhBrNoHmEjVrDjMjLlIpFoRsOuKsYvGrQvCw-1251b961");
  const lessons = [...planLessons(st, "kinds", "B")];
  const edges = lessons.filter((l) => l.stage === "cubeTopEdges");
  assert.deepEqual(edges.map((l) => [l.alg, l.goal]), [
    ["F", "Solve the red-blue edge"], ["D2 R2", "Solve the yellow-blue edge"], ["U' F' U", "Solve the white-blue edge"],
  ]);
  for (const edge of edges) assert.equal(edge.lands.length, 1, edge.alg);
  for (const step of lessons) assert.ok(applyTurns(st, step.turns).ok);
  assert.ok(isSolved(st));
});

test("cube3 solver: mixed face, slice, wide and whole turns are solvable", () => {
  let random = 328147;
  const moves = CUBE3.moves.map(({ name }) => name);
  for (let sample = 0; sample < 24; sample++) {
    const scramble = Array.from({ length: 28 }, () => {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return moves[(random >>> 8) % moves.length] + ["", "2", "'"][(random >>> 16) % 3];
    }).join(" ");
    const st = after(scramble);
    for (const step of solveSteps(st)) assert.ok(applyTurns(st, step.turns).ok, scramble);
    assert.ok(isSolved(st), scramble);
  }
});

test("cube3 solver: a checkpoint marks every piece it leaves solved as landing, including one it only puts back", () => {
  // The owner's debug session: the cross's last turn, U, puts all four edges in place, one
  // of which was solved before the cross began and was moved out and back.
  const lessons = [...planLessons(decodeState("C1:ThDlZjQsMcWkXcSnGbYwVxOqPuKuHwEsUjIpBhRsFhNwLwAjJjCk-a2488f87"), "kinds", "O")];
  // One edge a step: each lands the edge it solves. R U F' U' takes the orange-yellow edge
  // out and puts it back, so it has no path and doesn't land again.
  assert.deepEqual(lessons.slice(0, 3).map((s) => [s.alg, s.goal, s.lands.length]), [
    ["R F'", "Solve the orange-yellow edge", 1], ["R U F' U'", "Solve the orange-green edge", 1], ["L' U' F U", "Solve the orange-blue edge", 1],
  ]);
  // In every stage that solves its pieces, its last checkpoint lands every piece it moves.
  const finishing = new Set(["cubeTopEdges", "cubeTopCorners", "cubeSideEdges", "cubeBottomCornerOrientation", "cubeBottomEdgePositions"]);
  for (const scramble of ["R U2 F' L D B2 R'", "F2 L' U B' D2 R F U'", "B R2 D' L F2 U' R B'"]) {
    const all = [...planLessons(after(scramble))].filter((s) => s.stage !== "regrip");
    all.forEach((step, i) => {
      if (!finishing.has(step.stage) || all[i + 1]?.stage === step.stage) return;
      assert.equal(step.lands.length, step.moved.length, `${scramble}: the last ${step.stage} checkpoint, ${step.alg}, lands every piece it moves`);
    });
  }
});

test("cube3 solver: a named algorithm is chosen by its turns' ease, not by where its pieces go", () => {
  // The owner's debug session: the yellow cross's edge orientation. Watching the pieces made
  // y' L U F U' F' L' look easier than y2 F U R U' R' F', which a person plays from memory.
  const st = decodeState("C1:ThDlZjQsMcWkXcSnGbYwVxOqPuKuHwEsUjIpBhRsFhNwLwAjJjCk-a2488f87");
  applyTurns(st, parseAlg("R2 U F' L' U2 F U D2 R' D R L' D' L D' R D R' F' D F x2 y2 U' R' U R U B U' B' U R U' R' U' F' U F U' L' U L U F U' F' L U L' U' B' U' B U B U B' U' R' U' R U", CUBE3));
  const steps = [...planLessons(st, "kinds", "O")].slice(0, 2);
  assert.deepEqual(steps.map((s) => s.alg), ["y2", "F U R U' R' F'"]);
});

test("cube3 solver: the puzzle is turned before a named algorithm so it is played as taught", () => {
  // Taught: as listed, inverted, or the same held the other way up (x2 swaps U and D, F and B).
  const flip = (alg: string) => alg.replace(/[UDFB]/g, (f) => ({ U: "D", D: "U", F: "B", B: "F" })[f]!);
  const taught = new Set(Object.values(CUBE3_ALGORITHMS).flatMap(({ alg }) => {
    const inverse = formatAlg(invertTurns(parseAlg(alg, CUBE3), CUBE3), CUBE3);
    return [alg, inverse, flip(alg), flip(inverse)];
  }));
  let named = 0, turned = 0;
  for (const scramble of ["R U2 F' L D B2 R'", "F2 L' U B' D2 R F U'", "B R2 D' L F2 U' R B'", "L2 D F' U2 R' B L' D2"]) {
    const st = after(scramble);
    const lessons = [...planLessons(st)];
    lessons.forEach((step, i) => {
      if (step.parts[0].name !== "algorithm") return;
      named++;
      assert.ok(taught.has(formatAlg(step.turns, CUBE3)), `${scramble}: ${step.alg} is played as taught`);
      assert.equal(step.alg, formatGrouped(step.turns, CUBE3), "and written with its repeats grouped");
      if (lessons[i - 1]?.stage === "regrip") turned++;
    });
    for (const step of lessons) assert.ok(applyTurns(st, step.turns).ok);
    assert.ok(isSolved(st));
  }
  assert.ok(named > 20 && turned > 0, `${named} named algorithms, ${turned} after a turn of the puzzle`);
});

test("cube3 solver: a checkpoint marks a piece as landing only when it is solved, not when it only meets the stage's goal", () => {
  // Codex's case: the first edge orientation orients the orange-yellow edge but leaves it
  // at the front, where it doesn't belong.
  const st = after("L2 L2 U B2 B U2 B F2 R2 U' B' R' F2 L2 R U L2 D R L'");
  for (const step of planLessons(st)) {
    for (const from of step.lands) {
      const id = st.occ[from];
      const to = step.moved.find(([f]) => f === from)![1];
      const next = st.clone();
      applyTurns(next, step.turns);
      // Solved here: the piece shows the same colors on the same faces as where it belongs, held as the puzzle is.
      const home = CUBE3.pieces[id].home;
      const centers = (s: State) => [0, 1, 2, 3, 4, 5].map((d) => s.colorAt(CUBE3.slotAt([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]][d] as [number, number, number]), d));
      const c = centers(next);
      // The first layer is built around its own center alone: only its face toward that center counts.
      const firstLayer = step.stage === "cubeTopEdges" || step.stage === "cubeTopCorners";
      for (let d = 0; d < 6; d++) {
        if (firstLayer && d !== 2) continue;
        const color = next.colorAt(to, d);
        if (color) assert.equal(color, c[d], `${step.alg}: a piece marked as landing shows the center's color on every face (piece ${id}, home ${home})`);
      }
    }
    applyTurns(st, step.turns);
  }
});

test("cube3 solver: the first layer is built around a center that shows its turn, else against the side centers", () => {
  // A solved puzzle with its top layer turned. The Axis Cube's top center shows which way it
  // is turned, so its first layer is done, only lined up wrong.
  const turned = State.solved(AXIS_CUBE);
  applyTurns(turned, parseAlg("U", AXIS_CUBE));
  const lessons = [...planLessons(turned)];
  assert.deepEqual(lessons.map((l) => [l.stage, l.alg]), [["cubeTopAlign", "U'"]]);
  assert.match(lessons[0].goal, /line it up with the side centers/);
  // An edge at a time, around the center: the second turns the layer to bring the first
  // along, and the layer needs no lining up after.
  const st = State.solved(AXIS_CUBE);
  applyTurns(st, parseAlg("U' R U R'", AXIS_CUBE));
  const steps = [...planLessons(st)];
  assert.deepEqual(steps.map((l) => [l.stage, l.alg]), [["cubeTopEdges", "R"], ["cubeTopEdges", "U' R' U"]]);
  for (const step of steps) applyTurns(st, step.turns);
  assert.ok(isSolved(st));
  // The 3x3x3's top center looks the same however it is turned, so an edge is solved only
  // against its side center: the turned layer's edges are unsolved, and nothing is lined up
  // after the cross.
  const cube = State.solved(CUBE3);
  applyTurns(cube, parseAlg("U", CUBE3));
  assert.deepEqual([...planLessons(cube)].map((l) => [l.stage, l.alg]), [["cubeTopEdges", "U'"]]);
  for (const scramble of ["U' R U R'", "R U2 F' L D B2 R'", "F2 L' U B' D2 R F U'"]) {
    assert.ok(!solveSteps(after(scramble)).some((step) => step.stage === "cubeTopAlign"), scramble);
  }
  // The Axis Cube's first layer solved but turned away from the side centers, its center turned
  // on its own: lining the layer up turns the center with it, so a center algorithm turns it.
  const own = State.solved(AXIS_CUBE);
  applyTurns(own, parseAlg("M E M' U M E' M' U' U", AXIS_CUBE));
  const ownSteps = solveSteps(own);
  assert.deepEqual(ownSteps.map((s) => s.stage), ["cubeTopAlign", "cubeFinalCenters"]);
  for (const step of ownSteps) applyTurns(own, step.turns);
  assert.ok(isSolved(own));
});

test("cube3 solver: regrips in a row are one regrip, in the fewest turns", () => {
  // These shuffles each had regrips in a row (y then y2, x2 y then y2, x' then x2, z' then x2).
  for (const [P, scramble] of [
    [CUBE3, "D B2 D2 L F F' R2 L' B D2 D' R' D' F2 U' F2 B L2 R2 R2 F B D U R"],
    [AXIS_CUBE, "U F2 R R U2 U R U' R2 L' D2 F' B' B F2 L2 F2 L2 F D2 L' D' U F2 R"],
    [AXIS_CUBE, "U U2 L' F R D L U2 F' D2 R' L R' R B2 D2 R' R L B2 F' L U' D L"],
  ] as const) {
    const st = State.solved(P);
    applyTurns(st, parseAlg(scramble, P));
    const lessons = [...planLessons(st)];
    lessons.forEach((step, i) => {
      if (step.stage !== "regrip") return;
      assert.notEqual(lessons[i + 1]?.stage, "regrip", `${P.name}: ${step.alg} is followed by another regrip`);
      assert.ok(step.turns.length <= 2, `${P.name}: ${step.alg} is one tilt and one spin at most`);
    });
    for (const step of lessons) applyTurns(st, step.turns);
    assert.ok(isSolved(st), P.name);
  }
});

test("cube3 solver: a route that costs a little more to avoid a clash is kept", () => {
  // The middle-layer edges here have two routes to the same poses: the cheaper one so far
  // ended where the next insertion met its layer (F' U F then F U F'), and kept by poses
  // alone, the search dropped the other and the solve had two such meetings. Now one is left,
  // where turning the layer between two insertions can't be avoided as cheaply.
  const st = decodeState("A2:DJMJ NOPR NAIQ OBCM PCPK JFWC");
  const steps = solveSteps(st);
  const meetings = steps.flatMap((step) => step.turns.filter((turn, i) => i > 0 && turn.def === step.turns[i - 1].def).map(() => step.alg));
  assert.ok(meetings.length <= 1, meetings.join("\n"));
  for (const step of steps) applyTurns(st, step.turns);
  assert.ok(isSolved(st));
});

test("cube3 solver: no first-layer edge is solved twice, on either puzzle", () => {
  // On the Axis Cube a step could solve its edge in another frame than the one before,
  // taking that one apart: "Solve the purple-yellow edge" came twice in a solve.
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (const P of [CUBE3, AXIS_CUBE]) {
    for (let i = 0; i < 10; i++) {
      const st = State.solved(P);
      applyTurns(st, parseAlg(Array.from({ length: 25 }, () => "UDRLFB"[rnd(6)] + ["", "'", "2"][rnd(3)]).join(" "), P));
      const goals = [...planSteps(st, "kinds", METHODS.get(P)?.initialTop?.(st))].filter((s) => s.stage === "cubeTopEdges").map((s) => s.goal);
      assert.ok(goals.length <= 4 && new Set(goals).size === goals.length, `${P.name}: ${goals.join("; ")}`);
    }
  }
});
