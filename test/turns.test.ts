import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { ROTATIONS, cubeAxisIndex, type Vec3 } from "../src/core/geometry.ts";
import { guidePaths, turnAngle } from "../src/web/guide-paths.ts";
import { formatAlg, parseAlg, simplify } from "../src/core/notation.ts";
import { CUBE3, PUZZLES, State, applyTurn, applyTurns, buildPuzzle, gridSlots, invertTurns, turnName, turnTable, type PuzzleDef, type Turn } from "../src/core/puzzle.ts";

// Rodrigues' formula, applied to a vector, independently checks each table's matrix.
function rotated(v: Vec3, axis: Vec3, angle: number): number[] {
  const [x, y, z] = axis, c = Math.cos(angle), s = Math.sin(angle);
  const dot = x * v[0] + y * v[1] + z * v[2];
  return [v[0]*c + (y*v[2]-z*v[1])*s + x*dot*(1-c), v[1]*c + (z*v[0]-x*v[2])*s + y*dot*(1-c), v[2]*c + (x*v[1]-y*v[0])*s + z*dot*(1-c)];
}

test("turns: all puzzle tables match their axis and order, invert and round-trip", () => {
  for (const puzzle of PUZZLES) for (const [def, move] of puzzle.moves.entries()) {
    for (let amount = 1; amount < move.order; amount++) {
      const turn = { def, amount }, table = turnTable(puzzle, turn), matrix = ROTATIONS[table.rot];
      // A turn-over move (the Pyraminx's z2) moves no slot: it turns the position over instead.
      if (move.turnsOver) {
        const st = State.solved(puzzle);
        assert.ok(table.from.length === 0 && applyTurn(st, turn) && st.over, `${puzzle.id} ${move.name} turns over`);
        assert.deepEqual(parseAlg(turnName(turn, puzzle), puzzle), [turn]);
        continue;
      }
      for (const [i, basis] of ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).entries()) {
        const expected = rotated(basis, move.axis, move.ccw * amount * 2 * Math.PI / move.order);
        expected.forEach((value, row) => assert.ok(Math.abs(matrix[row * 3 + i] - value) < 1e-8, `${puzzle.id} ${move.name} ${amount}`));
      }
      const st = State.solved(puzzle);
      for (const slot of move.slots) if (st.occ[slot] < 0) st.occ[slot] = 0;
      const before = st.clone();
      assert.ok(applyTurns(st, [turn, ...invertTurns([turn], puzzle)]).ok);
      assert.deepEqual(st.occ, before.occ); assert.deepEqual(st.ori, before.ori);
      assert.deepEqual(parseAlg(turnName(turn, puzzle), puzzle), [turn]);
    }
  }
});

const u = 1 / Math.sqrt(3);
const grid = buildPuzzle({
  id: "synthetic", name: "synthetic",
  ...gridSlots({
    range: 1, step: 1,
    isSlot: (p) => p.some(Boolean), isInterior: (p) => p.every((v) => v === 0),
    isHome: () => true, kindOf: () => "piece", slotName: (p) => p.join(","),
  }),
  moves: [{ name: "T", kind: "inner", turnPadGroup: { id: "face", label: "Faces" }, axis: [u, u, u], order: 3, ccw: 1, layer: (c) => c > 1e-8, layerOrder: 0, description: "test" }],
});
const synthetic: PuzzleDef = { ...CUBE3, ...grid, turnButtons: ["T"] };

test("turns: a body-diagonal order-three move closes and parses modulo three", () => {
  const one: Turn = { def: 0, amount: 1 }, two: Turn = { def: 0, amount: 2 };
  assert.ok(ROTATIONS[turnTable(synthetic, one).rot]);
  const state = State.solved(synthetic), before = state.clone();
  for (let i = 0; i < 3; i++) assert.ok(applyTurn(state, one));
  assert.deepEqual(state.occ, before.occ); assert.deepEqual(state.ori, before.ori);
  assert.equal(formatAlg([one, two], synthetic), "T T'");
  assert.ok(Math.abs(turnAngle(synthetic, one) - 2 * Math.PI / 3) < 1e-9);
  assert.ok(Math.abs(turnAngle(synthetic, two) + 2 * Math.PI / 3) < 1e-9);
  assert.deepEqual(parseAlg("T1 T2 T3 T4 T5 T6", synthetic), [one, two, one, two]);
  assert.deepEqual(parseAlg("(T)'", synthetic), [two]);
  assert.deepEqual(simplify([one, one], synthetic), [two]);
  assert.deepEqual(invertTurns([one], synthetic), [two]);
});

test("turns: search uses each move's amounts and can repeat when restricted", async () => {
  const { search } = await import("../src/core/search.ts");
  const target = State.solved(synthetic);
  applyTurn(target, { def: 0, amount: 2 });
  const goal = (st: State) => st.occ.every((v, i) => v === target.occ[i]) && st.ori.every((v, i) => v === target.ori[i]);
  const start = State.solved(synthetic);
  assert.deepEqual(search(start, goal, { maxDepth: 1 }).solutions[0], [{ def: 0, amount: 2 }]);
  assert.deepEqual(search(start, goal, { maxDepth: 2, amounts: [1] }).solutions[0], [{ def: 0, amount: 1 }, { def: 0, amount: 1 }]);
});

test("turns: a move outside the cube rotation group fails at build time", () => {
  assert.throws(() => buildPuzzle({
    id: "unsupported", name: "unsupported",
    ...gridSlots({
      range: 1, step: 1,
      isSlot: (p) => p.some(Boolean), isInterior: (p) => p.every((v) => v === 0),
      isHome: () => true, kindOf: () => "piece", slotName: (p) => p.join(","),
    }),
    moves: [{ name: "T", kind: "inner", turnPadGroup: { id: "face", label: "Faces" }, axis: [u, u, u], order: 4, ccw: 1, layer: () => true, layerOrder: 0, description: "test" }],
  }), /not in ROTATIONS/);
});


test("turns: guide spins use the exact diagonal move axis in either direction", () => {
  const reverseGrid = buildPuzzle({
    id: "reverse", name: "reverse",
    ...gridSlots({
      range: 1, step: 1,
      isSlot: (p) => p.some(Boolean), isInterior: (p) => p.every((v) => v === 0),
      isHome: () => true, kindOf: () => "piece", slotName: (p) => p.join(","),
    }),
    moves: [{ name: "T", kind: "inner", turnPadGroup: { id: "face", label: "Faces" }, axis: [u, u, u], order: 3, ccw: -1, layer: (c) => c > 1e-8, layerOrder: 0, description: "test" }],
  });
  const reversed: PuzzleDef = { ...CUBE3, ...reverseGrid, turnButtons: ["T"] };
  for (const [puzzle, amount] of [[synthetic, 1], [reversed, 2]] as const) {
    const before = State.solved(puzzle), after = before.clone();
    const from = puzzle.slotAt([1, 0, 0]);
    applyTurn(after, { def: 0, amount });
    const to = after.occ.indexOf(before.occ[from]);
    const step = { stage: "corners" as const, goal: "", alg: "T", turns: [{ def: 0, amount }],
      moved: [[from, to]] as [number, number][], free: [], parts: [], lands: [from], regrip: "" };
    const spin = guidePaths(THREE).singleTurnSpins(before, step, after).get(before.occ[from]);
    assert.ok(spin, "the moved piece has a turn axis");
    assert.deepEqual(spin.axis, [u, u, u]);
    assert.ok(Math.abs(spin.angle - 2 * Math.PI / 3) < 1e-9);
  }
});

test("turns: move axes must have their first nonzero component positive", () => {
  for (const axis of [[-1, 0, 0], [0, -1, 0], [0, 0, -1], [-u, u, -u]] as Vec3[]) {
    assert.throws(() => buildPuzzle({
      id: "negative", name: "negative",
      ...gridSlots({
        range: 1, step: 1,
        isSlot: (p) => p.some(Boolean), isInterior: (p) => p.every((v) => v === 0),
        isHome: () => true, kindOf: () => "piece", slotName: (p) => p.join(","),
      }),
      moves: [{ name: "T", kind: "inner", turnPadGroup: { id: "face", label: "Faces" }, axis, order: 4, ccw: 1, layer: () => true, layerOrder: 0, description: "test" }],
    }), /first nonzero component.*positive/);
  }
});


test("turns: cube axis indices identify only positive coordinate axes", () => {
  assert.deepEqual(([[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [u, u, u]] as Vec3[]).map(cubeAxisIndex), [0, 1, 2, null, null]);
});

test("turns: all four canonical body-diagonal axes build", () => {
  const axes: Vec3[] = [[u, u, u], [u, -u, -u], [u, -u, u], [u, u, -u]];
  const puzzle = buildPuzzle({
    id: "diagonals", name: "diagonals",
    ...gridSlots({
      range: 1, step: 1,
      isSlot: (p) => p.some(Boolean), isInterior: (p) => p.every((v) => v === 0),
      isHome: () => true, kindOf: () => "piece", slotName: (p) => p.join(","),
    }),
    moves: axes.map((axis, i) => ({ name: `T${i}`, kind: "inner" as const, turnPadGroup: { id: "face", label: "Faces" }, axis, order: 3, ccw: 1 as const, layer: () => true, layerOrder: 0, description: "test" })),
  });
  assert.deepEqual(puzzle.moves.map((move) => move.axis), axes);
});
