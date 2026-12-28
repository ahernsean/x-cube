import { applyTurn, blockedReason, type PuzzleDef, type State, type Turn } from "./puzzle.ts";

/** The turns a shuffle may use: every turn the puzzle offers, except rotations and typed-only turns. */
export function shuffleMoveDefs(puzzle: PuzzleDef): number[] {
  return puzzle.moves.flatMap((move, def) => move.typedOnly || move.kind === "rotation" ? [] : [def]);
}

/**
 * `count` turns from `state`, chosen by `random` (a number from 0 up to 1 each call): none
 * refused, and never the same turn twice in a row. `state` is left turned by them.
 */
export function randomTurns(state: State, count: number, random: () => number = Math.random): Turn[] {
  const moves = shuffleMoveDefs(state.puzzle);
  const turns: Turn[] = [];
  let previous = -1;
  for (let guard = 0; turns.length < count && guard < 10000; guard++) {
    const def = moves[Math.floor(random() * moves.length)];
    if (def === previous) continue;
    const turn: Turn = { def, amount: 1 + Math.floor(random() * (state.puzzle.moves[def].order - 1)) };
    if (blockedReason(state, turn)) continue;
    applyTurn(state, turn);
    turns.push(turn);
    previous = def;
  }
  return turns;
}

/** Numbers from 0 up to 1, the same sequence for the same seed on every device (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
