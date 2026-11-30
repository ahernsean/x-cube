import { NUM_ROT, ROT_MUL, type Vec3 } from "./geometry.ts";
import { parseAlg } from "./notation.ts";
import type { PuzzleDef, Turn } from "./puzzle.ts";

// Shared solve-guide costs for hand movement, visibility and changing grip.
export const EASE: Record<string, number> = { U: 4, R: 4, L: 5, F: 7, r: 4, l: 5, f: 7, M: 4, D: 8, d: 8, u: 8, S: 12, E: 12, B: 16, b: 16, x: 8, y: 8, z: 8 };
export const UNSEEN_DOWN = 4, UNSEEN_BACK = 2;
export const LAYER_DOWN = 6;
export const FLIP_COST = 16;

export const turnEase = (puzzle: PuzzleDef, turn: Turn) => EASE[puzzle.moves[turn.def].name];
export const pieceVisibilityCost = ([, y, z]: Vec3) => (y < 0 ? UNSEEN_DOWN : 0) + (z < 0 ? UNSEEN_BACK : 0);
export const workingLayerCost = (below: boolean, turns: number) => below ? LAYER_DOWN * turns : 0;

/** Upright and flipped holds, in tie-breaking order. */
export function solveGrips(puzzle: PuzzleDef) {
  return ["", "y", "y2", "y'", "x2", "x2 y", "x2 y2", "x2 y'"].map((alg, i) => {
    const turns = parseAlg(alg, puzzle);
    const rotation = turns.reduce((r, turn) =>
      ROT_MUL[puzzle.turnTables[turn.def * 3 + turn.amount - 1].rot * NUM_ROT + r], 0);
    const cost = turns.reduce((sum, turn) => sum + turnEase(puzzle, turn), i >= 4 ? FLIP_COST : 0);
    return { turns, rotation, cost };
  });
}

/**
 * Rank candidates by effort, including the cost of changing grip. The operation
 * supplies its own route and the cost of doing it in the proposed hold.
 */
export function bestSolveGrip<T extends { cost: number }>(
  grips: ReturnType<typeof solveGrips>, score: (grip: ReturnType<typeof solveGrips>[number], index: number) => T | null,
  best?: { candidate: T; regrip: number; cost: number },
) {
  for (const [regrip, grip] of grips.entries()) {
    const candidate = score(grip, regrip);
    if (!candidate) continue;
    const cost = candidate.cost + grip.cost;
    if (!best || cost < best.cost) best = { candidate, regrip, cost };
  }
  return best;
}
