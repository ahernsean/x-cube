import { test } from "node:test";
import assert from "node:assert/strict";
import { AXIS_CUBE, CUBE3, XCUBE } from "../src/core/puzzle.ts";
import { swipeLayers } from "../src/web/swipe.ts";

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
        const actual = selected.filter((i) => puzzle.moves[i].axis[axis] === 1);
        assert.deepEqual(actual, expected === undefined ? [] : [expected], `${puzzle.id} slot ${slot} axis ${axis}`);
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
  assert.deepEqual(swipeLayers(puzzle, 0), [1]);
  assert.deepEqual(swipeLayers(puzzle, 1), [0]);
  assert.deepEqual(swipeLayers(puzzle, -1), []);
});
