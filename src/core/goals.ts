// Fast goal tests for search.
//
// Each occupied slot gets the appearance code of its piece's turned faces.
// Goals compare codes on a chosen set of slots, so "don't care" regions can be left out.

import { NUM_ROT } from "./geometry.ts";
import type { State } from "./puzzle.ts";

/** Appearance code of one slot: -1 for empty. */
export function slotCode(st: State, s: number): number {
  const id = st.occ[s];
  if (id < 0) return -1;
  const P = st.puzzle;
  return P.orientedAppearance[id * NUM_ROT + st.ori[s]];
}

export function appearanceCodes(st: State): Int32Array {
  const out = new Int32Array(st.puzzle.numSlots);
  for (let s = 0; s < out.length; s++) out[s] = slotCode(st, s);
  return out;
}

/** Goal: the slots in `mask` (default: all) look exactly as they do in `target`. */
export function looksLike(target: State, mask?: readonly number[]): (st: State) => boolean {
  const slots = Int16Array.from(mask ?? [...Array(target.puzzle.numSlots).keys()]);
  const codes = appearanceCodes(target);
  const want = Int32Array.from(slots, (s) => codes[s]);
  return (st: State) => {
    if (st.puzzle !== target.puzzle) return false;
    for (let i = 0; i < slots.length; i++) if (slotCode(st, slots[i]) !== want[i]) return false;
    return true;
  };
}

/** Goal: the occupancy (shape) of `mask` slots matches `target`. */
export function shapeLike(target: State, mask?: readonly number[]): (st: State) => boolean {
  const slots = Int16Array.from(mask ?? [...Array(target.puzzle.numSlots).keys()]);
  const want = Int8Array.from(slots, (s) => (target.occ[s] >= 0 ? 1 : 0));
  return (st: State) => {
    for (let i = 0; i < slots.length; i++) if ((st.occ[slots[i]] >= 0 ? 1 : 0) !== want[i]) return false;
    return true;
  };
}

export const all =
  (...goals: ((st: State) => boolean)[]) =>
  (st: State) =>
    goals.every((g) => g(st));
