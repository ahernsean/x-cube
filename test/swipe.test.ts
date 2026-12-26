import { test } from "node:test";
import assert from "node:assert/strict";
import { AXIS_CUBE, CUBE3, XCUBE } from "../src/core/puzzle.ts";
import { surfaceTangent, swipeLayers } from "../src/web/swipe.ts";

const table: Record<number, Record<number, string>> = {
  0: { 2: "r", 1: "R", 0: "M", [-1]: "L", [-2]: "l" },
  1: { 2: "u", 1: "U", 0: "E", [-1]: "D", [-2]: "d" },
  2: { 2: "f", 1: "F", 0: "S", [-1]: "B", [-2]: "b" },
};

test("swipe: smallest layers match the existing cube selections without ties", () => {
  for (const puzzle of [XCUBE, CUBE3, AXIS_CUBE]) {
    let count = 0;
    puzzle.slotPos.forEach((pos, slot) => {
      const selected = swipeLayers(puzzle, slot);
      for (let axis = 0; axis < 3; axis++) {
        const expected = puzzle.moveByName.get(table[axis][pos[axis]]);
        const actual = selected.filter(({def}) => puzzle.moves[def].axis[axis] === 1);
        assert.deepEqual(actual, expected === undefined ? [] : [{def: expected, complement: false}], `${puzzle.id} slot ${slot} axis ${axis}`);
        if (expected === undefined) continue;
        count++;
        const move = puzzle.moves[expected];
        const ties = puzzle.moves.filter((m) => m.kind !== "rotation" && !m.typedOnly && m.slots.includes(slot) && m.slots.length === move.slots.length && m.axis.every((v, k) => v === move.axis[k]));
        assert.equal(ties.length, 1, `${puzzle.id} slot ${slot} axis ${axis}`);
      }
    });
    assert.equal(count, puzzle === XCUBE ? 240 : 78);
  }
});

test("swipe: diagonal axes select the smallest offered layer and ties use puzzle order", () => {
  const base = XCUBE.moves[0];
  const axis: [number, number, number] = [Math.SQRT1_2, Math.SQRT1_2, 0];
  const moves = [
    { ...base, axis, slots: [0, 1] },
    { ...base, axis, slots: [0] },
    { ...base, axis, slots: [0] },
    { ...base, axis, slots: [0], kind: "rotation" as const },
    { ...base, axis, slots: [0], typedOnly: true },
  ];
  const puzzle = { ...XCUBE, moves };
  assert.deepEqual(swipeLayers(puzzle, 0), [{def: 1, complement: false}]);
  assert.deepEqual(swipeLayers(puzzle, 1), [{def: 0, complement: false}]);
  assert.deepEqual(swipeLayers(puzzle, -1), []);
});

test("swipe: a point at the back of the top face starts to move along the face, toward the front", () => {
  // The back right corner sticker of a 3x3x3's top face, turning counterclockwise about +x (R′).
  // Its circle is past its highest point, so it first rises: the part along the top
  // face is all that says which way a swipe down the screen goes.
  const [x, y, z] = surfaceTangent([1, 0, 0], [1, 1.5, -1], [0, 1, 0]);
  assert.deepEqual([x, y, z].map((v) => v + 0), [0, 0, 1.5]);
});

test("swipe: on a tilted face the motion stays in the face's plane", () => {
  const n = [0, Math.SQRT1_2, Math.SQRT1_2];
  const t = surfaceTangent([1, 0, 0], [0.3, 1.2, 0.4], n);
  assert.ok(Math.abs(t[0] * n[0] + t[1] * n[1] + t[2] * n[2]) < 1e-12);
});

test("swipe: an axis without the touched slot uses the nearest offered layer", () => {
  const base = XCUBE.moves.find(m => m.kind === "inner")!;
  const axis: [number, number, number] = [1, 0, 0];
  const puzzle = { ...XCUBE, slotPos: [[0,0,0], [1,0,0], [2,0,0], [3,0,0]] as const,
    moves: [
      { ...base, axis, slots: [3] },
      { ...base, axis, slots: [1,2] },
    ],
  };
  assert.deepEqual(swipeLayers(puzzle, 0), [{def: 1, complement: true}]);
  assert.deepEqual(swipeLayers(puzzle, 3), [{def: 0, complement: false}]);
  assert.deepEqual(swipeLayers({ ...puzzle, symmetries: [] }, 0), [], "a non-symmetrical rotation cannot represent a complement");
});
