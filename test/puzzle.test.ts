import assert from "node:assert/strict";
import { test } from "node:test";
import { NUM_ROT, ROT_DIR, ROT_MUL } from "../src/core/geometry.ts";
import { effect, isExposed, isHomeX, isSolved, isXShape, outerAvailability } from "../src/core/analyze.ts";
import { formatAlg, formatGrouped, parseAlg, turnsLike } from "../src/core/notation.ts";
import { PUZZLES, AXIS_CUBE, CUBE3, XCUBE, State, applyTurn, applyTurns, blockedReason, type Turn } from "../src/core/puzzle.ts";
import { decodeState, encodeState } from "../src/core/serialize.ts";

const run = (alg: string, from = State.solved(XCUBE)) => {
  const st = from.clone();
  const r = applyTurns(st, parseAlg(alg, st.puzzle));
  return { st, r };
};
const avail = (st: State) => Object.fromEntries(outerAvailability(st));

// Deterministic pseudo-random generator so failures are reproducible.
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}
function randomLegalScramble(st: State, n: number, rand: () => number, kinds = ["inner", "outer", "slice"]) {
  const turns: Turn[] = [];
  while (turns.length < n) {
    const def = Math.floor(rand() * XCUBE.moves.length);
    if (!kinds.includes(XCUBE.moves[def].kind)) continue;
    const t: Turn = { def, amount: (1 + Math.floor(rand() * 3)) as 1 | 2 | 3 };
    if (blockedReason(st, t)) continue;
    applyTurn(st, t);
    turns.push(t);
  }
  return turns;
}

test("geometry: 24 rotations form a group", () => {
  assert.equal(NUM_ROT, 24);
  for (let a = 0; a < 24; a++) {
    assert.equal(ROT_MUL[a * 24], a);
    assert.equal(ROT_MUL[a], a);
  }
});

test("inventory: 80 slots, 62 pieces, counts by kind match the agreed inventory", () => {
  assert.equal(XCUBE.numSlots, 80);
  assert.equal(XCUBE.pieces.length, 62);
  const count: Record<string, number> = {};
  for (const c of XCUBE.pieces) count[c.kind] = (count[c.kind] ?? 0) + 1;
  assert.deepEqual(count, {
    center: 6,
    extCenter: 4,
    coreCorner: 8,
    singleEdge: 8,
    doubleEdge: 4,
    outerCorner: 16,
    outerEdge: 16,
  });
  const stickers = (k: string) => [...new Set(XCUBE.pieces.filter((c) => c.kind === k).map((c) => c.stickers.filter(Boolean).length))];
  assert.deepEqual(stickers("coreCorner"), [1]);
  assert.deepEqual(stickers("singleEdge"), [1]);
  assert.deepEqual(stickers("doubleEdge"), [0]);
  assert.deepEqual(stickers("outerCorner"), [3]);
  assert.deepEqual(stickers("outerEdge"), [2]);
  assert.deepEqual(stickers("extCenter"), [1]);
  // 18 core stickers: 8 corners + 8 single edges + 2 X-face centers
  const core = XCUBE.pieces.filter((c) => !["outerCorner", "outerEdge", "extCenter"].includes(c.kind));
  assert.equal(core.reduce((n, c) => n + c.stickers.filter(Boolean).length, 0), 18);
});

test("shape: the solved state is an X and solved", () => {
  const st = State.solved(XCUBE);
  assert.ok(isHomeX(st));
  assert.ok(isSolved(st));
});

test("moves: every move, four times, is the identity; every move then its inverse is the identity", () => {
  const rand = rng(1);
  const st = State.solved(XCUBE);
  randomLegalScramble(st, 40, rand);
  for (let def = 0; def < XCUBE.moves.length; def++) {
    const t: Turn = { def, amount: 1 };
    if (blockedReason(st, t)) continue;
    const a = st.clone();
    for (let k = 0; k < 4; k++) applyTurn(a, t);
    assert.ok(a.equals(st), XCUBE.moves[def].name);
    const b = st.clone();
    applyTurn(b, t);
    applyTurn(b, { def, amount: 3 });
    assert.ok(b.equals(st), XCUBE.moves[def].name + "'");
  }
});

test("owner-confirmed: after R, r and l turn; f and b refuse (6/9); u and d have 3", () => {
  const { st } = run("R");
  assert.deepEqual(avail(st), { r: 9, l: 9, u: 3, d: 3, f: 6, b: 6 });
});

test("owner-confirmed: after F, f and b turn freely; l and r refuse", () => {
  const { st, r } = run("F f f' b b'");
  assert.ok(r.ok);
  assert.equal(avail(st).l, 6);
  assert.equal(avail(st).r, 6);
});

test("owner-confirmed: U and R2 keep the X shape", () => {
  assert.ok(isHomeX(run("U").st));
  assert.ok(isHomeX(run("R2").st));
  assert.ok(isHomeX(run("U R2 D' F2 E'").st));
  assert.ok(!isHomeX(run("R").st));
});

test("stickers: no sticker is ever covered by another piece, in or out of shape", () => {
  const rand = rng(23);
  const st = State.solved(XCUBE);
  for (let i = 0; i < 2000; i++) {
    randomLegalScramble(st, 1, rand);
    for (let s = 0; s < st.occ.length; s++)
      for (let d = 0; d < 6; d++) if (st.occ[s] >= 0 && st.colorAt(s, d)) assert.ok(isExposed(st, s, d), `after ${i + 1} turns the ${st.colorAt(s, d)} sticker in slot ${s} facing ${d} is covered`);
  }
});

test("fused centers: an extension center always stays next to its core face center", () => {
  const rand = rng(7);
  const st = State.solved(XCUBE);
  const ext = XCUBE.pieces.filter((c) => c.kind === "extCenter");
  for (let i = 0; i < 300; i++) {
    randomLegalScramble(st, 1, rand);
    for (const e of ext) {
      const p = XCUBE.slotPos[e.home];
      const coreHome = XCUBE.slotAt([p[0] / 2, p[1] / 2, p[2] / 2]);
      const coreId = XCUBE.pieces.find((c) => c.home === coreHome)!.id;
      const se = st.occ.indexOf(e.id);
      const sc = st.occ.indexOf(coreId);
      const pe = XCUBE.slotPos[se], pc = XCUBE.slotPos[sc];
      assert.deepEqual([pe[0] - pc[0], pe[1] - pc[1], pe[2] - pc[2]], [pc[0], pc[1], pc[2]]);
    }
  }
});

test("outer pieces: the outward-facing color never changes (so look-alike twins are NOT interchangeable)", () => {
  const rand = rng(3);
  const st = State.solved(XCUBE);
  for (let i = 0; i < 400; i++) {
    randomLegalScramble(st, 1, rand);
    for (let s = 0; s < XCUBE.numSlots; s++) {
      const id = st.occ[s];
      if (id < 0) continue;
      const c = XCUBE.pieces[id];
      if (c.outward === null) continue;
      // the piece's outward face must point away from the core: the axis where |coord| == 2
      const p = XCUBE.slotPos[s];
      const axis = p.findIndex((v) => Math.abs(v) === 2);
      const worldOut = axis * 2 + (p[axis] > 0 ? 0 : 1);
      assert.equal(ROT_DIR[st.ori[s] * 6 + c.outward], worldOut);
    }
  }
});

test("shape: outer turns never change the shape", () => {
  const rand = rng(11);
  const st = State.solved(XCUBE);
  for (let i = 0; i < 300; i++) {
    randomLegalScramble(st, 1, rand, ["inner", "slice"]);
    const before = st.shapeKey();
    for (let def = 0; def < XCUBE.moves.length; def++) {
      if (XCUBE.moves[def].kind !== "outer") continue;
      const t: Turn = { def, amount: 1 };
      if (blockedReason(st, t)) continue;
      const a = st.clone();
      applyTurn(a, t);
      assert.equal(a.shapeKey(), before);
    }
  }
});

test("algorithms: Baum's 3-cycles, translated to the white-up grip, keep the X shape and move exactly 3 pieces", () => {
  for (const alg of ["R' S' R b R' S R b'", "R' F' R b R' F R b'"]) {
    const { st, r } = run(alg);
    assert.ok(r.ok, alg);
    assert.ok(isHomeX(st), alg);
    const e = effect(State.solved(XCUBE), st);
    assert.equal(e.moved.length, 3, alg);
    assert.equal(e.cycles.length, 1, alg);
  }
  // Taken literally in a white-up grip (his H as our horizontal slice, turned like U: E'), it jams.
  assert.equal(run("R' E' R u R' E R u'").r.ok, false);
});

test("notation: commutators, conjugates, repeats, inverses", () => {
  const f = (s: string) => formatAlg(parseAlg(s, XCUBE), XCUBE);
  assert.equal(f("[R' E R, u]"), "R' E R u R' E' R u'");
  assert.equal(f("[R: U]"), "R U R'");
  assert.equal(f("(R U2)3"), "R U2 R U2 R U2");
  assert.equal(f("(R U2) x 2"), "R U2 R U2");
  assert.equal(f("(R U2)*2"), "R U2 R U2");
  assert.equal(f("(R U)'"), "U' R'");
  assert.equal(f("R2' x y' z2"), "R2 x y' z2");
  assert.equal(f("R' E R, u, R' E' R, u'"), "R' E R u R' E' R u'");
  assert.throws(() => parseAlg("Q", XCUBE));
  assert.throws(() => parseAlg("H", XCUBE), /unknown move 'H'/, "the horizontal middle slice is E, the standard name");
});

test("state codes: a state code round-trips", () => {
  const rand = rng(5);
  const st = State.solved(XCUBE);
  randomLegalScramble(st, 50, rand);
  assert.ok(decodeState(encodeState(st)).equals(st));
});

test("moves: x, y and z rotations keep the puzzle looking solved", () => {
  for (const a of ["x", "y", "z", "x y", "z2 y'"]) {
    const { st } = run(a);
    assert.ok(isXShape(st), a);
    assert.ok(isSolved(st), a);
  }
});

test("flat view rim: the U face shows each neighbor's color, including the 90-degree sides in the notches", async () => {
  const { faceRimView } = await import("../src/core/analyze.ts");
  const g = faceRimView(State.solved(XCUBE), 2); // U, back at the top of the page
  // ring above the back extension shows blue (the back extension's back faces)
  assert.deepEqual([2, 3, 4].map((C) => g[0][C].bottom), ["B", "B", "B"]);
  // notch at the back-left corner: back extension's left side is orange, left extension's back side is blue
  assert.equal(g[1][1].face, null);
  assert.equal(g[1][1].right, "O");
  assert.equal(g[1][1].bottom, "B");
  // ring left of the left extension shows orange; ring below the front extension shows green
  assert.deepEqual([2, 3, 4].map((R) => g[R][0].right), ["O", "O", "O"]);
  assert.deepEqual([2, 3, 4].map((C) => g[6][C].top), ["G", "G", "G"]);
  // F face (5 wide, 3 tall): the ring above shows white, the empty top row of the 5x5 too
  const f = faceRimView(State.solved(XCUBE), 4);
  assert.deepEqual([1, 2, 3, 4, 5].map((C) => f[1][C].bottom), ["W", "W", "W", "W", "W"]);
  assert.equal(f[3][0].right, "O"); // left end of the wide face: the left extension's left side
});

test("shape stage: one flipped single edge is fixed by R F D R2 D' R' F' (UF) and F R U F2 U' F' R' (DR)", () => {
  // The owner's saved position "One edge flipped": only the DR single edge is flipped.
  const owner = decodeState(
    "X1:7k4qIb6h5hYwwc2kTc......qhphZcMaNalsskthukFm0hzhkrWaXa............chbhaaor8pgefeendsDjVrjcihhh........vb..GvnaLdKh1rOkPkQqRcHfAjUryaxr3p......9e..CoBqEhScmmruJm",
  );
  assert.ok(!isHomeX(owner));
  const a = owner.clone();
  assert.ok(applyTurns(a, parseAlg("F R U F2 U' F' R'", a.puzzle)).ok);
  assert.ok(isHomeX(a), "DR fix restores the X shape on the owner's position");

  // UF case on many differently scrambled cubes: the fix depends only on the shape.
  const keep = ["U", "D", "R2", "L2", "F2", "B2", "r", "l", "f", "b"].map((n) => parseAlg(n, XCUBE)[0]);
  const rand = rng(21);
  for (let k = 0; k < 50; k++) {
    const st = State.solved(XCUBE);
    for (let i = 0; i < 30; i++) {
      const t = keep[Math.floor(rand() * keep.length)];
      if (!blockedReason(st, t)) applyTurn(st, t);
    }
    applyTurns(st, parseAlg("(R F D R2 D' R' F')'", st.puzzle)); // create the flipped UF edge
    assert.ok(!isHomeX(st));
    applyTurns(st, parseAlg("R F D R2 D' R' F'", st.puzzle));
    assert.ok(isHomeX(st));
  }
});

test("search: with restricted turn amounts, repeated turns of one move are still searched", async () => {
  const { search } = await import("../src/core/search.ts");
  const { looksLike } = await import("../src/core/goals.ts");
  const target = State.solved(XCUBE);
  applyTurns(target, parseAlg("R2", target.puzzle));
  const r = search(State.solved(XCUBE), looksLike(target), { moves: ["R"], amounts: [1], maxDepth: 2 });
  assert.deepEqual(r.solutions.map((t) => formatAlg(t, target.puzzle)), ["R R"]);
  // With all amounts allowed, the same goal is found as a single half turn.
  const all = search(State.solved(XCUBE), looksLike(target), { moves: ["R"], maxDepth: 2 });
  assert.deepEqual(all.solutions.map((t) => formatAlg(t, target.puzzle)), ["R2"]);
});

test("notation: the same text uses the chosen puzzle's turns", () => {
  const x = parseAlg("U", XCUBE);
  const cube = parseAlg("U", CUBE3);
  assert.deepEqual(x, [{ def: XCUBE.moveByName.get("U"), amount: 1 }]);
  assert.deepEqual(cube, [{ def: CUBE3.moveByName.get("U"), amount: 1 }]);
  assert.notDeepEqual(x, cube);
  assert.deepEqual(parseAlg("U r", XCUBE), [...x, { def: XCUBE.moveByName.get("r"), amount: 1 }]);
  for (const puzzle of [CUBE3, AXIS_CUBE]) {
    assert.throws(() => parseAlg("U r", puzzle), /unknown move 'r'/, puzzle.name);
  }
});

test("notation: every puzzle lists each offered turn once for its turn buttons", () => {
  for (const puzzle of PUZZLES) {
    const offered = puzzle.moves.filter((m) => !m.typedOnly).map((m) => m.name);
    assert.equal(new Set(puzzle.turnButtons).size, puzzle.turnButtons.length, `${puzzle.id}: no turn twice`);
    assert.deepEqual([...puzzle.turnButtons].sort(), [...offered].sort(), `${puzzle.id}: exactly the offered turns`);
  }
});

test("notation: slices and rotations are named with the inner turn they turn like", () => {
  for (const puzzle of PUZZLES) {
    assert.deepEqual(turnsLike(puzzle, "slice"), puzzle.moves.some(m => m.kind === "slice") ? [["M", "L"], ["E", "D"], ["S", "F"]] : [], `${puzzle.id} slices`);
    const rotations: Record<string, string[][]> = {
      xcube: [["x", "R"], ["y", "U"], ["z", "F"]], cube3: [["x", "R"], ["y", "U"], ["z", "F"]],
      axis: [["x", "R"], ["y", "U"], ["z", "F"]], twist: [["x", "R"], ["y", "U"], ["z", "F"]],
      pyraminx: [["Uv", "U"], ["Lv", "L"], ["Rv", "R"], ["Bv", "B"]],
    };
    assert.deepEqual(turnsLike(puzzle, "rotation"), rotations[puzzle.id], `${puzzle.id} rotations`);
  }
  // The pairs follow the definition's axes and directions, not the names, in the buttons' order.
  const rename = (name: string) => ({ M: "Q", L: "K", x: "w" })[name] ?? name;
  const moves = CUBE3.moves.map((m) => ({ ...m, name: rename(m.name) }));
  const renamed = { ...CUBE3, moves, moveByName: new Map(moves.map((m, i) => [m.name, i])), turnButtons: [...CUBE3.turnButtons].reverse().map(rename) };
  assert.deepEqual(turnsLike(renamed, "slice"), [["S", "F"], ["E", "D"], ["Q", "K"]]);
  assert.deepEqual(turnsLike(renamed, "rotation"), [["z", "F"], ["y", "U"], ["w", "R"]]);
  // A turn with no inner turn the same way is left out.
  const noR = { ...CUBE3, turnButtons: CUBE3.turnButtons.filter((n) => n !== "R") };
  assert.deepEqual(turnsLike(noR, "rotation"), [["y", "U"], ["z", "F"]]);
});

test("notation: a named algorithm is written with its repeats grouped, and reads back as the same turns", () => {
  for (const [alg, grouped] of [
    ["R U' R U R U R U' R' U' R2", "R U' (R U)2 R U' R' U' R2"],
    ["R U R' U' R U R' U' R U R' U'", "(R U R' U')3"],
    ["R U R' U R U2 R' U2", "R U R' U R U2 R' U2"],
    ["U U U", "U U U"],
  ]) {
    const turns = parseAlg(alg, CUBE3);
    assert.equal(formatGrouped(turns, CUBE3), grouped);
    assert.equal(formatAlg(parseAlg(grouped, CUBE3), CUBE3), alg);
  }
});
