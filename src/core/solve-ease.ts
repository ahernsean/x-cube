import { matVec, NUM_ROT, ROT_INV, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { parseAlg } from "./notation.ts";
import { rotationOf, turnTableIndex, type PuzzleDef, type Turn } from "./puzzle.ts";

// Shared costs for hand movement, visibility and changing grip.
export const FACE_EASE = { U: 4, R: 4, L: 5, F: 7, M: 4, D: 8, S: 12, E: 12, B: 16, x: 8, y: 8, z: 8 };
const UNSEEN_DOWN = 4, UNSEEN_BACK = 2;
const LAYER_DOWN = 6;
const FLIP_COST = 16;
/**
 * Extra cost where a named algorithm or a commutator meets a turn of the same layer
 * within a step (a setup U2 before an algorithm starting with U): the algorithm is played
 * as taught, so the two can't be merged, and a choice that doesn't clash is preferred.
 */
export const CLASH_COST = 8;

export const workingLayerCost = (below: boolean, turns: number) => below ? LAYER_DOWN * turns : 0;

/** Slot permutations indexed by the puzzle's symmetry rotation indices. */
export function rotatedSlots(puzzle: PuzzleDef): ReadonlyMap<number, Int16Array> {
  return new Map(puzzle.symmetries.map((r) => [r, Int16Array.from(puzzle.slotPos, (p) => puzzle.slotAt(matVec(ROTATIONS[r], p)))]));
}

/** Turn and slot transforms stay in the puzzle's own notation and geometry. */
export function solveMotion(puzzle: PuzzleDef, ease: Readonly<Record<string, number>>, gripChoices?: readonly { turns: readonly Turn[]; extraCost?: number }[]) {
  const turnCost = (turn: Turn) => {
    const name = puzzle.moves[turn.def].name;
    const cost = ease[name];
    if (cost === undefined) throw new Error(`No solve effort for ${name}`);
    return cost;
  };
  const cost = (turns: readonly Turn[]) => turns.reduce((sum, turn) => sum + turnCost(turn), 0);
  const slots = puzzle.slotPos.map((_, s) => s);
  const perms = puzzle.turnTables.map(({ from, to }) => {
    const perm = Int16Array.from(slots);
    from.forEach((s, i) => { perm[s] = to[i]; });
    return perm;
  });
  const perm = (turn: Turn) => perms[turnTableIndex(puzzle, turn)];
  const symmetricSlots = rotatedSlots(puzzle);
  // Piece poses include all rotations, even those that are not slot symmetries.
  const poseSlots = puzzle.pieces.map(({ home }) => ROTATIONS.map((r) => puzzle.slotAt(matVec(r, puzzle.slotPos[home]))));
  const turns = puzzle.moves.flatMap((move, def) => Array.from({ length: move.order - 1 }, (_, i) => ({ def, amount: i + 1 })));
  const signature = (kind: string, rot: number, layer: Iterable<number>) => `${kind}|${rot}|${[...layer].sort((a, b) => a - b).join()}`;
  const byLayer = new Map<string, Turn>();
  for (const turn of turns) {
    const { from, rot } = puzzle.turnTables[turnTableIndex(puzzle, turn)];
    const key = signature(puzzle.moves[turn.def].kind, rot, from);
    if (!byLayer.has(key)) byLayer.set(key, turn);
  }
  const renamed = new Map(puzzle.symmetries.map((r) => [r, new Map<number, Turn>()]));
  function asHeld(turn: Turn, rotation: number): Turn {
    if (!rotation) return turn;
    const i = turnTableIndex(puzzle, turn), cache = renamed.get(rotation)!, saved = cache.get(i);
    if (saved) return saved;
    const { from, rot } = puzzle.turnTables[i];
    const conjugate = ROT_MUL[ROT_MUL[rotation * NUM_ROT + rot] * NUM_ROT + ROT_INV[rotation]];
    const key = signature(puzzle.moves[turn.def].kind, conjugate, from.map((slot) => symmetricSlots.get(rotation)![slot]));
    const result = byLayer.get(key);
    if (!result) throw new Error(`No equivalent ${puzzle.moves[turn.def].name} turn in this hold`);
    cache.set(i, result);
    return result;
  }

  // The cube methods use these holds to break route ties by hand movement and visibility.
  const choices = gripChoices ?? ["", "y", "y2", "y'", "x2", "x2 y", "x2 y2", "x2 y'"]
    .map((alg, i) => ({ turns: parseAlg(alg, puzzle), extraCost: i >= 4 ? FLIP_COST : 0 }));
  const grips = choices.map(({ turns: source, extraCost = 0 }) => {
    const turns = [...source];
    const rotation = rotationOf(puzzle, turns);
    const allowed = symmetricSlots.has(rotation);
    return { turns, rotation, allowed, cost: cost(turns) + extraCost, slots: symmetricSlots.get(rotation)! };
  }).filter(({ allowed }) => allowed);
  const visibility = Int8Array.from(puzzle.slotPos, ([, y, z]) => (y < 0 ? UNSEEN_DOWN : 0) + (z < 0 ? UNSEEN_BACK : 0));
  const visibilityAt = (slot: number, rotation = 0) => visibility[symmetricSlots.get(rotation)![slot]];
  function visibilityAlong(at: readonly number[], perms: readonly Int16Array[], rotation = 0): number {
    let result = 0;
    for (let slot of at) {
      result += visibilityAt(slot, rotation);
      for (const move of perms) {
        slot = move[slot];
        result += visibilityAt(slot, rotation);
      }
    }
    return result;
  }
  return { puzzle, grips, perm, poseSlots, asHeld, cost, turnCost, visibilityAt, visibilityAlong };
}

export type SolveMotion = ReturnType<typeof solveMotion>;
type Grip = SolveMotion["grips"][number];

/** Rank routes by effort, including the cost of changing grip. */
export function bestSolveGrip<T extends { cost: number }>(
  grips: readonly Grip[], score: (grip: Grip, index: number) => T | null,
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
