import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { DIRS } from "../src/core/geometry.ts";
import { pieceStickerColors } from "../src/core/piece-faces.ts";
import { gridOf } from "../src/core/grid.ts";
import { isHomeShape, isInShape, isSolved } from "../src/core/analyze.ts";
import { FACE_EASE, rotatedSlots, solveMotion } from "../src/core/solve-ease.ts";
import { centerChoices, centerColor, holdAs, slipCandidates } from "../src/core/lost.ts";
import { formatAlg, notationHelp, parseAlg } from "../src/core/notation.ts";
import { NUM_ROT, ROT_INV, ROT_MUL, ROTATIONS, matVec, type Vec3 } from "../src/core/geometry.ts";
import { AXIS_CUBE, COLOR_NAME, CUBE3, PYRAMINX, PUZZLES, XCUBE, State, applyTurn, applyTurns, buildPuzzle, centerOnAxis, rotationOf, type MoveSpec, type PuzzleDef } from "../src/core/puzzle.ts";
import { encodeState } from "../src/core/serialize.ts";
import { METHODS, planLessons } from "../src/core/solve.ts";

/** The grid-only tables, wherever the definition keeps them. */
const gridData = (P: PuzzleDef) => gridOf(P);

/** Everything buildPuzzle makes for a puzzle, as one hash. */
function fingerprint(P: PuzzleDef): string {
  const grid = gridData(P);
  const data = {
    slotPos: P.slotPos,
    names: P.slotPos.map((_, s) => P.slotName(s)),
    pieces: P.pieces.map((c) => ({ id: c.id, home: c.home, kind: c.kind, outward: c.outward, name: c.name, faces: c.faces, stickers: c.stickers })),
    moves: P.moves.map(({ description, notationOrder, turnPadGroup, ...move }) => move),
    turnTables: P.turnTables.map((t) => ({ from: [...t.from], to: [...t.to], rot: t.rot })),
    turnOffsets: P.turnOffsets,
    moveByName: [...P.moveByName],
    range: grid.range,
    step: grid.step,
    slotNeighbor: [...grid.slotNeighbor],
    interiorFaces: P.interiorFaces,
    homeShapes: P.homeShapes,
    orientedAppearance: [...P.orientedAppearance],
    slotAt: P.slotPos.map((p) => P.slotAt(p)),
    gridFaces: P.gridFaces,
  };
  return createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16);
}

test("puzzle: slots, pieces, turn tables and grid tables are unchanged for every puzzle", () => {
  assert.deepEqual(
    { xcube: fingerprint(XCUBE), cube3: fingerprint(CUBE3), axis: fingerprint(AXIS_CUBE) },
    { xcube: "67f812500beda92c", cube3: "12564c7d49b35796", axis: "ae0090b1720a02f1" },
  );
});

test("puzzle: state codes for fixed scrambles are unchanged", () => {
  const code = (P: PuzzleDef, alg: string) => {
    const st = State.solved(P);
    assert.ok(applyTurns(st, parseAlg(alg, P)).ok);
    return encodeState(st);
  };
  assert.deepEqual(
    [
      code(XCUBE, "r U f2 D b' L2 l U' R2 f R U"),
      code(XCUBE, "U2 R2 l b' D F2 r x y' F R' E"),
      code(CUBE3, "R U R' U' F2 D L' B2 M E S'"),
      code(CUBE3, "Rw U2 x' D' L2 z"),
      code(AXIS_CUBE, "R U F' D2 B L"),
      code(AXIS_CUBE, "U2 R2 M E' y"),
    ],
    [
      "X2:FSRN MPQK ADLM WRDN XGXY PJGP EUJA TUAR PGBY BOCI DGSJ",
      "X2:MQFI CSBU SJWE YBQM VLMY LOLI FIOR JAZU THGG MQIN PBBH",
      "C2:WQOB XKIL PYDM JCUN NVZW LWDS",
      "C2:PGRZ WQOF NCAP VBND ALET UZKL",
      "A2:KHVB LHVI HKKL CLTT THBC XZDC",
      "A2:WOKY UJSC QEIR FHUW CIWX QIBG",
    ],
  );
});

test("solve: grip candidates are limited to slot symmetries", () => {
  const puzzle = { ...CUBE3, symmetries: [0] };
  const motion = solveMotion(puzzle, FACE_EASE);
  assert.deepEqual(motion.grips.map((grip) => grip.rotation), [0]);
  assert.equal(motion.poseSlots[0].length, NUM_ROT);
});

test("solve: a grip is accepted by its final rotation", () => {
  const turns = parseAlg("x2 y", CUBE3);
  const rotation = rotationOf(CUBE3, turns);
  assert.equal(ROT_MUL[rotation * NUM_ROT + rotation], 0);
  const puzzle = { ...CUBE3, symmetries: [0, rotation] };
  assert.ok(!puzzle.symmetries.includes(rotationOf(puzzle, turns.slice(0, 1))));
  const grip = solveMotion(puzzle, FACE_EASE).grips.find((g) => g.rotation === rotation);
  assert.deepEqual(grip?.turns, turns);
});

test("pyraminx solve: grip choices use the puzzle's own rotations and costs", () => {
  const grips = ["", "Uv", "Lv'"].map((alg) => ({ turns: parseAlg(alg, PYRAMINX) }));
  const motion = solveMotion(PYRAMINX, { Uv: 4, Lv: 5 }, grips);
  assert.deepEqual(motion.grips.map((grip) => grip.cost), [0, 4, 5]);
  assert.deepEqual(motion.grips.map((grip) => grip.rotation), grips.map(({ turns }) => rotationOf(PYRAMINX, turns)));
});

test("puzzle: indexed center frames use slot symmetries", () => {
  const puzzle = { ...CUBE3, symmetries: [0] };
  const st = State.solved(puzzle);
  assert.ok(encodeState(st).startsWith("C2:"));
  assert.ok(applyTurn(st, parseAlg("y", puzzle)[0]));
  assert.ok(encodeState(st).startsWith("C1:"));
});

test("puzzle: grid-only code refuses a puzzle without a grid, and such a puzzle has no flat view, grid faces or editable shape", () => {
  assert.throws(() => gridOf({ ...CUBE3, name: "Test puzzle", grid: null }), /Test puzzle has no grid/);
  for (const P of PUZZLES)
    assert.ok(P.grid || (!P.flatView && !P.gridFaces && !P.editableShape), `${P.name} has grid-only features without a grid`);
});

/** A puzzle spec from bare positions, every slot filled, with placeholder faces. */
const fromPositions = (id: string, positions: Vec3[], moves: MoveSpec[], marked = false) => buildPuzzle({
  id, name: id,
  slots: positions.map((pos) => ({ pos, home: true, kind: "piece", outward: null, name: pos.join(",") })),
  pieceFaces: () => marked ? [{ normal: [1, 0, 0], vertices: [[0, 0, 0], [0, 1, 0], [0, 0, 1]], sticker: { index: 0, color: "W" } }] : [],
  gridFaces: false,
  grid: null,
  interiorFaces: [],
  moves,
});

test("puzzle: a slot list builds with slotAt over its bounding box, and refuses a position that isn't an integer", () => {
  const P = fromPositions("line", [[3, 0, 0], [-3, 0, 0], [0, 5, -1]], []);
  assert.deepEqual([P.slotAt([3, 0, 0]), P.slotAtXYZ(-3, 0, 0), P.slotAt([0, 5, -1])], [0, 1, 2]);
  assert.deepEqual([P.slotAtXYZ(0, 0, 0), P.slotAtXYZ(4, 0, 0), P.slotAtXYZ(0, 6, -1), P.slotAtXYZ(2.5, 0, 0), P.slotAtXYZ(-2.5, 0.5, 0)], [-1, -1, -1, -1, -1]);
  assert.equal(P.grid, null);
  assert.throws(() => fromPositions("half", [[0.5, 0, 0]], []), /half: slot 0.5,0,0 is at \(0.5, 0, 0\), but slots must be at integer coordinates/);
  assert.throws(() => fromPositions("twice", [[1, 0, 0], [1, 0, 0]], []), /both at \(1, 0, 0\)/);
});

test("puzzle: a turn that takes a slot where there is none names the move and the position", () => {
  const turn: MoveSpec = { name: "T", kind: "inner", turnPadGroup: { id: "face", label: "Faces" }, axis: [0, 0, 1], order: 4, ccw: 1, layer: () => true, layerOrder: 0, description: "test" };
  assert.throws(() => fromPositions("lopsided", [[1, 0, 0], [0, 1, 0], [-1, 0, 0]], [turn]), /lopsided: move T takes slot -1,0,0 to \(0, -1, 0\), which is not a slot/);
});

// A puzzle on the Pyraminx's slots, which are not a cubic grid: a tip at 3 times each
// vertex, an axial at each vertex, and an edge at each of (±2,0,0), (0,±2,0), (0,0,±2).
// Each vertex has a layer turn and a tip turn. A vertex whose first nonzero component is
// negative turns about the opposite axis, with ccw flipped to keep the turn sense.
const VERTICES: Vec3[] = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const vertexTurns = VERTICES.flatMap((v, i): MoveSpec[] => {
  const sign = v.find((c) => c !== 0)! > 0 ? 1 : -1;
  const axis = scale(v, sign / Math.sqrt(3));
  // The layer tests read the dot product with the vertex itself: sqrt(3) times c along it.
  const alongVertex = (c: number) => sign * c * Math.sqrt(3);
  return [
    { name: `V${i}`, kind: "inner", turnPadGroup: { id: "face", label: "Faces" }, axis, order: 3, ccw: sign, layer: (c) => alongVertex(c) > 0, layerOrder: 0, description: "vertex layer" },
    { name: `T${i}`, kind: "outer", turnPadGroup: { id: "tip", label: "Tips" }, axis, order: 3, ccw: sign, layer: (c) => alongVertex(c) > 5, layerOrder: 1, description: "tip" },
  ];
});
const tetraSlots: Vec3[] = [
  ...VERTICES.map((v) => scale(v, 3)),
  ...VERTICES,
  [2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 2], [0, 0, -2],
];
const TETRA: PuzzleDef = { ...CUBE3, ...fromPositions("tetra", tetraSlots, vertexTurns, true), turnButtons: vertexTurns.map((m) => m.name) };

test("notation: order-three moves supply the help rows without a half turn", () => {
  const puzzle = {
    ...TETRA,
    moves: TETRA.moves.map((move) => ({ ...move, description: move.kind === "inner" ? "A layer." : "A tip." })),
    notationNote: "This puzzle uses turns of 120 degrees.",
  };
  const { rows, note } = notationHelp(puzzle);
  assert.deepEqual(rows.slice(0, 2), [
    { notation: puzzle.moves.filter((move) => move.kind === "inner").map((move) => move.name).join(" "), meaning: "A layer." },
    { notation: puzzle.moves.filter((move) => move.kind !== "inner").map((move) => move.name).join(" "), meaning: "A tip." },
  ]);
  assert.equal(rows[2].meaning, "′ is counterclockwise.");
  assert.doesNotMatch(rows.map((row) => row.meaning).join(" "), /half turn/);
  assert.equal(note, puzzle.notationNote);
});

test("lost: a tetrahedral symmetry is accepted even when its first turn is not a symmetry", () => {
  const puzzle = { ...CUBE3, symmetries: TETRA.symmetries };
  const turns = parseAlg("x y", puzzle);
  assert.equal(rotationOf(puzzle, []), 0);
  assert.equal(rotationOf(puzzle, turns), ROT_MUL[rotationOf(puzzle, turns.slice(1)) * NUM_ROT + rotationOf(puzzle, turns.slice(0, 1))]);
  assert.ok(!puzzle.symmetries.includes(rotationOf(puzzle, turns.slice(0, 1))));
  assert.ok(puzzle.symmetries.includes(rotationOf(puzzle, turns)));
  const home = State.solved(puzzle);
  const target = home.clone();
  assert.ok(applyTurns(target, turns).ok);
  const [found] = holdAs(slipCandidates(home, []), centerColor(target, 2)!, centerColor(target, 4)!);
  assert.ok(found);
  assert.deepEqual(found.grip, turns);
  assert.equal(found.state.appearanceKey(), target.appearanceKey());
});

test("solve: regrips are shortened by their final hold", () => {
  const puzzle = { ...CUBE3, symmetries: TETRA.symmetries };
  const home = State.solved(puzzle);
  METHODS.set(puzzle, {
    questions: [], setup: () => ({}), centerName: () => "a center",
    operations: (st) => st.equals(home) ? [() => ({ grip: parseAlg("x2 y z'", puzzle) })] : [],
  });
  try {
    const [step] = planLessons(home);
    assert.equal(formatAlg(step.turns, puzzle), "x y");
  } finally {
    METHODS.delete(puzzle);
  }
});

test("puzzle: a puzzle on the Pyraminx's slots builds without a grid, its turns permute their layers and close in three", () => {
  assert.equal(TETRA.numSlots, 14);
  assert.equal(TETRA.grid, null);
  assert.deepEqual(TETRA.moves.map((m) => m.slots.length), [5, 1, 5, 1, 5, 1, 5, 1]);
  for (let i = 0; i < 4; i++) assert.deepEqual(TETRA.moves[2 * i + 1].slots, [TETRA.slotAt(tetraSlots[i])], "each tip turn holds its own tip");
  for (let i = 0; i < 4; i++) {
    // Every single turn is counterclockwise seen from its vertex, flipped axis or not.
    const v = VERTICES[i], m = ROTATIONS[TETRA.turnTables[TETRA.turnOffsets[2 * i]].rot], e: Vec3 = [2 * v[0], 0, 0], q = matVec(m, e);
    assert.ok((e[1] * q[2] - e[2] * q[1]) * v[0] + (e[2] * q[0] - e[0] * q[2]) * v[1] + (e[0] * q[1] - e[1] * q[0]) * v[2] > 0, `V${i} turns counterclockwise about its vertex`);
  }
  for (const table of TETRA.turnTables) assert.deepEqual([...table.to].sort((a, b) => a - b), [...table.from].sort((a, b) => a - b));
  const scrambled = State.solved(TETRA);
  for (const def of [0, 2, 5, 4, 6, 1, 2, 7]) applyTurn(scrambled, { def, amount: 1 });
  for (let def = 0; def < TETRA.moves.length; def++) {
    const st = scrambled.clone();
    for (let k = 0; k < 3; k++) applyTurn(st, { def, amount: 1 });
    assert.ok(st.equals(scrambled), `three turns of ${TETRA.moves[def].name}`);
  }
});

test("puzzle: tetrahedral symmetries form a group and turn solved positions to solved positions", () => {
  const symmetries = ROTATIONS.filter((m) => tetraSlots.every((p) => TETRA.slotAt(matVec(m, p)) >= 0));
  assert.equal(symmetries.length, 12);
  assert.equal(TETRA.symmetries.length, 12);
  const slotsBySymmetry = rotatedSlots(TETRA);
  assert.deepEqual([...slotsBySymmetry.keys()], TETRA.symmetries);
  assert.ok(TETRA.symmetries.includes(0));
  for (const a of TETRA.symmetries) {
    assert.ok(tetraSlots.every((p) => TETRA.slotAt(matVec(ROTATIONS[a], p)) >= 0));
    assert.deepEqual([...slotsBySymmetry.get(a)!].sort((x, y) => x - y), tetraSlots.map((_, s) => s));
    assert.ok(TETRA.symmetries.includes(ROT_INV[a]));
    for (const b of TETRA.symmetries) assert.ok(TETRA.symmetries.includes(ROT_MUL[a * NUM_ROT + b]));
    const turned = new State(TETRA);
    for (const { id, home } of TETRA.pieces) {
      const slot = TETRA.slotAt(matVec(ROTATIONS[a], TETRA.slotPos[home]));
      turned.occ[slot] = id;
      turned.ori[slot] = a;
    }
    assert.ok(isSolved(turned));
    assert.ok(isInShape(turned));
    assert.ok(isHomeShape(turned), "every tetrahedral slot is occupied in this fixture");
  }
  const mixed = State.solved(TETRA);
  mixed.ori[0] = TETRA.symmetries.find((r) => matVec(ROTATIONS[r], [1, 0, 0])[0] !== 1)!;
  assert.equal(isSolved(mixed), false);
  for (const puzzle of [XCUBE, CUBE3, AXIS_CUBE]) assert.deepEqual(puzzle.symmetries, [...Array(NUM_ROT).keys()]);
  assert.deepEqual(TETRA.homeShapes, ["1".repeat(14)]);
});

test("puzzle: tetrahedral symmetries recognize a turned solved shape", () => {
  const built = buildPuzzle({
    id: "tetra-sparse", name: "tetra-sparse",
    slots: tetraSlots.map((pos, s) => ({ pos, home: s === 0, kind: "piece", outward: null, name: String(s) })),
    pieceFaces: () => [{ normal: [1, 0, 0], vertices: [[0, 0, 0], [0, 1, 0], [0, 0, 1]], sticker: { index: 0, color: "W" } }],
    gridFaces: false, grid: null, interiorFaces: [], moves: [],
  });
  const puzzle: PuzzleDef = { ...TETRA, ...built };
  let tipped = 0;
  for (const r of puzzle.symmetries) {
    const st = new State(puzzle);
    const slot = puzzle.slotAt(matVec(ROTATIONS[r], puzzle.slotPos[0]));
    st.occ[slot] = 0;
    st.ori[slot] = r;
    assert.ok(isSolved(st));
    assert.ok(isInShape(st));
    assert.equal(isHomeShape(st), slot === 0);
    if (slot !== 0) tipped++;
  }
  assert.ok(tipped > 0);
});

/** Order of the group the permutations generate (Schreier-Sims, with base points 0, 1, 2, ...). */
function groupOrder(gens: number[][]): bigint {
  type Perm = number[];
  const n = gens[0].length;
  const compose = (a: Perm, b: Perm) => b.map((x) => a[x]); // b, then a
  const inverse = (a: Perm) => { const r: Perm = []; a.forEach((x, i) => (r[x] = i)); return r; };
  const identity = [...Array(n).keys()];
  // T[k][x]: an element fixing points below k that takes k to x. S[k]: generators added at level k.
  const T: (Perm | undefined)[][] = Array.from({ length: n }, (_, k) => { const t: (Perm | undefined)[] = []; t[k] = identity; return t; });
  const S: Perm[][] = Array.from({ length: n }, () => []);
  const sift = (g: Perm, from: number): [Perm, number] | null => {
    for (let k = from; k < n; k++) {
      const t = T[k][g[k]];
      if (!t) return [g, k];
      g = compose(inverse(t), g);
    }
    return null;
  };
  const extend = (k: number, x: number, s: Perm) => {
    const st = compose(s, T[k][x]!), y = st[k];
    if (!T[k][y]) {
      T[k][y] = st;
      for (let j = k; j < n; j++) for (const s2 of S[j]) extend(k, y, s2);
    } else {
      const rest = sift(compose(inverse(T[k][y]!), st), k + 1);
      if (rest) add(...rest);
    }
  };
  const add = (g: Perm, k: number) => {
    S[k].push(g);
    for (let i = k; i >= 0; i--) for (let x = 0; x < n; x++) if (T[i][x]) extend(i, x, g);
  };
  for (const g of gens) {
    const rest = sift(g, 0);
    if (rest) add(...rest);
  }
  return T.reduce((order, t) => order * BigInt(t.filter(Boolean).length), 1n);
}

test("puzzle: the Pyraminx's turns reach 75,582,720 positions", () => {
  // The (slot, orientation) points each piece reaches from its home, and each move's
  // single turn as a permutation of them, read from the turn tables.
  const stepTo = (s: number, r: number, def: number) => {
    const table = TETRA.turnTables[TETRA.turnOffsets[def]];
    const i = table.from.indexOf(s);
    return i < 0 ? s * NUM_ROT + r : table.to[i] * NUM_ROT + ROT_MUL[table.rot * NUM_ROT + r];
  };
  const points: number[] = [], index = new Map<number, number>();
  const visit = (key: number) => { if (!index.has(key)) { index.set(key, points.length); points.push(key); } };
  for (const piece of TETRA.pieces) visit(piece.home * NUM_ROT);
  for (let i = 0; i < points.length; i++) for (let def = 0; def < TETRA.moves.length; def++) visit(stepTo(Math.floor(points[i] / NUM_ROT), points[i] % NUM_ROT, def));
  const gens = TETRA.moves.map((_, def) => points.map((key) => index.get(stepTo(Math.floor(key / NUM_ROT), key % NUM_ROT, def))!));
  // 4 tips and 4 axials with 3 orientations each, and 6 edges with 6 places and 2 flips each.
  assert.equal(points.length, 4 * 3 + 4 * 3 + 6 * 12);
  assert.equal(groupOrder(gens), 75_582_720n);
});

test("centers: slot rays match a grid walk through turns on every cube puzzle", () => {
  for (const P of PUZZLES.filter(p => p.grid)) {
    const st = State.solved(P);
    const walk = (d: number) => {
      const [x, y, z] = DIRS[d];
      const { range, step } = gridOf(P);
      for (let k = range; k >= 1; k -= step) {
        const slot = P.slotAtXYZ(x * k, y * k, z * k);
        const piece = P.pieces[st.occ[slot]];
        if (!piece) continue;
        const colors = pieceStickerColors(piece).sort((a, b) => COLOR_NAME[a].localeCompare(COLOR_NAME[b]));
        if (colors.length) return { slot, piece, colors };
      }
      return undefined;
    };
    const turns = parseAlg("R U F D L B x y z R' U2 F'", P);
    for (let i = 0; i < 400; i++) {
      for (let d = 0; d < 6; d++) assert.deepEqual(centerOnAxis(st, d), walk(d), `${P.id} position ${i} direction ${d}`);
      assert.ok(applyTurn(st, turns[i % turns.length]));
    }
  }
});

test("centers: a slot ray works without a cubic grid", () => {
  const st = State.solved(TETRA);
  assert.equal(TETRA.grid, null);
  assert.doesNotThrow(() => centerOnAxis(st, 0));
});

test("puzzle: a gridless puzzle supplies its own landmark", () => {
  const P = { ...TETRA, landmarkDirs: [[1, 1, 1]] as Vec3[], landmark: (st: State, i: number) => ({ slot: 0, piece: st.puzzle.pieces[st.occ[0]], colors: ["W" as const] }) };
  assert.deepEqual(P.landmark(State.solved(P), 0)?.colors, ["W"]);
});

test("puzzle: cube grips name up, front and right for every current puzzle", () => {
  for (const P of PUZZLES.filter(p => p.grips[0].directions.length === 3)) {
    assert.deepEqual(P.grips[0].directions.map(({ direction, word }) => [direction, word]), [[2, "up"], [4, "front"], [0, "right"]]);
    assert.deepEqual(P.grips[0].directions[0].question, "is on top");
    assert.deepEqual(P.grips[0].directions[0].position, "on top");
    assert.deepEqual(P.grips[0].directions[1].question, "faces you");
    assert.deepEqual(P.grips[0].directions[1].position, "in front");
  }
});

test("puzzle: rotation turns cover each symmetry once, including tetrahedral slots", () => {
  for (const P of PUZZLES) {
    assert.deepEqual(new Set(P.symmetryTurns.map(({ rotation }) => rotation)), new Set(P.moves.some(m => m.kind === "rotation") ? P.symmetries : []));
    assert.equal(P.symmetryTurns.length, P.moves.some(m => m.kind === "rotation") ? P.symmetries.length : 0);
    for (const { rotation, turns } of P.symmetryTurns) assert.equal(rotationOf(P, turns), rotation);
  }
  const tetraTurns = CUBE3.symmetryTurns.filter(({ rotation }) => TETRA.symmetries.includes(rotation));
  const tetraRotationPuzzle = { ...TETRA, moves: CUBE3.moves, turnOffsets: CUBE3.turnOffsets, turnTables: CUBE3.turnTables, symmetryTurns: tetraTurns };
  assert.equal(tetraTurns.length, 12);
  assert.deepEqual(new Set(tetraTurns.map(({ rotation }) => rotation)), new Set(TETRA.symmetries));
  for (const { rotation, turns } of tetraRotationPuzzle.symmetryTurns) assert.equal(rotationOf(tetraRotationPuzzle, turns), rotation);
});

test("lost: a half-turn hold uses z2", () => {
  const home = State.solved(CUBE3);
  const turned = home.clone();
  assert.ok(applyTurns(turned, parseAlg("z2", CUBE3)).ok);
  const [held] = holdAs([{ made: [], as: [], at: -1, slip: "none", state: home, grip: [], last: -1 }], centerColor(turned, 2)!, centerColor(turned, 4)!);
  assert.equal(formatAlg(held.grip, CUBE3), "z2");
});

test("lost: a four-direction landmark offers every valid second direction", () => {
  const colors = ["W", "Y", "G", "B"] as const;
  const P: PuzzleDef = {
    ...TETRA, landmarkDirs: VERTICES, landmarkColors: "two-color",
    grips: [{ directions: [
      { direction: 0, word: "bottom", question: "is on the bottom", position: "on the bottom", view: [0, -2, 1] },
      { direction: 1, word: "front", question: "faces you", position: "in front", view: [0, 0, 2] },
    ] }],
    landmark: (st, i) => ({ slot: 0, piece: st.puzzle.pieces[0], colors: [colors[i]] }),
  };
  assert.deepEqual(new Set(centerChoices(P, "W")), new Set(["Y", "G", "B"]));
});

test("lost: a landmark direction outside the symmetry set is rejected", () => {
  const P: PuzzleDef = { ...CUBE3, landmarkDirs: [DIRS[2]], grips: [{ directions: [
    { direction: 0, word: "up", question: "is on top", position: "on top", view: [0, 2, 1] },
    { direction: 0, word: "front", question: "faces you", position: "in front", view: [0, 0, 2] },
  ] }] };
  assert.throws(() => centerChoices(P), /rotation .* takes landmark 0 outside landmarkDirs/);
});
