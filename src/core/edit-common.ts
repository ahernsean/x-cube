// Shared draft state and helpers for the color and shape editors.
import { DIRS, NUM_ROT } from "./geometry.ts";
import { SLOT_POS, slotAt, type State } from "./puzzle.ts";
import type { Problem } from "./edit.ts";

export const UNPAINTED = "?";
// A shape being edited may be wrong for a while, as paint may. A draft is a real position
// (`shape`) and the changes tapped since that no moves of real pieces
// account for yet: extension pieces taken away (`removed`) and blank ones put in
// (`added`). When the changed shape is one the puzzle can have (draftProblems finds
// nothing), the changes are made by moving real pieces and the two sets empty.

export interface Draft {
  shape: State;
  /** Outer slots filled in `shape` that have been emptied. */
  removed: Set<number>;
  /** Outer slots empty in `shape` that have been filled. */
  added: Set<number>;
  /**
   * For a core piece with more bare spots than its one sticker, the bare spot its sticker
   * faces, as a tap with a color chose it (core slot → outer spot). Kept while that spot is
   * bare; see `stickerSpot`.
   */
  faces?: Map<number, number>;
}

/** Whether slot s is filled in the draft's shape. */
export const draftFilled = (d: Draft, s: number) => (d.shape.occ[s] >= 0 && !d.removed.has(s)) || d.added.has(s);

/** Direction pointing away from the core for an outer (extension) slot, or -1. */
export function outwardDir(s: number): number {
  const p = SLOT_POS[s];
  const axis = p.findIndex((c) => Math.abs(c) === 2);
  return axis < 0 ? -1 : axis * 2 + (p[axis] > 0 ? 0 : 1);
}

export const ALL_ROTS = [...Array(NUM_ROT).keys()];
export const CENTER_SLOTS = DIRS.map((d) => slotAt(d));
export const cap = (t: string) => t[0].toUpperCase() + t.slice(1);

export const problem = (text: string, slots: number[]): Problem => ({ text, slots });
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"];
export const numberWord = (n: number) => NUMBER_WORDS[n] ?? String(n);

