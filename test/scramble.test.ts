import assert from "node:assert/strict";
import { test } from "node:test";
import { PUZZLES, State } from "../src/core/puzzle.ts";
import { randomTurns, seededRandom, shuffleMoveDefs } from "../src/core/scramble.ts";

test("scramble: a seeded scramble is the same every time and uses only each puzzle's own turns", () => {
  for (const puzzle of PUZZLES) {
    const scramble = () => randomTurns(State.solved(puzzle), 17, seededRandom(20261226));
    const turns = scramble();
    assert.equal(turns.length, 17, puzzle.name);
    assert.deepEqual(scramble(), turns, `${puzzle.name}: the same seed gives the same turns`);
    const allowed = new Set(shuffleMoveDefs(puzzle));
    assert.ok(turns.every((turn) => allowed.has(turn.def)), `${puzzle.name}: no rotation or typed-only turn`);
    assert.ok(turns.every((turn, i) => i === 0 || turn.def !== turns[i - 1].def), `${puzzle.name}: no turn twice in a row`);
    assert.ok(!State.solved(puzzle).equals(randomTurnsState(puzzle)), `${puzzle.name}: the turns are applied to the position`);
  }
  assert.notDeepEqual(randomTurns(State.solved(PUZZLES[0]), 17, seededRandom(1)), randomTurns(State.solved(PUZZLES[0]), 17, seededRandom(2)), "another seed, another scramble");
});

function randomTurnsState(puzzle: (typeof PUZZLES)[number]) {
  const state = State.solved(puzzle);
  randomTurns(state, 17, seededRandom(20261226));
  return state;
}
