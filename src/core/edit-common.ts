// Draft state, problems and helpers shared by every part of the editor.
import { NUM_ROT } from "./geometry.ts";
import type { Color, State } from "./puzzle.ts";

/** A sticker that hasn't been painted: it may be any color. */
export const UNPAINTED = "?";

/**
 * Painted colors, indexed by slot * PAINT_FACES + direction (`paint-faces.ts`: the six grid
 * directions on a puzzle of cells, else the puzzle's own face directions): a color for a visible sticker, UNPAINTED for a
 * sticker of any color, null for a visible face without a sticker (black plastic),
 * undefined for a face that can't be seen.
 */
export type FaceColors = (Color | typeof UNPAINTED | null | undefined)[];

export interface Problem {
  /** What's wrong, in the owner's terms. It doesn't say where: the Lab points the slots out. */
  text: string;
  /** The slots it is about. */
  slots: number[];
  /**
   * What its hint calls "circled": stickers (slot, grid direction or index into the piece's faces) its colors can't tell
   * apart, or whole pieces (face -1) its halo can't tell apart.
   */
  marks?: { slot: number; face: number }[];
  /** For a shape problem, the spots its hint says to tap: extensions to take away or empty spots to fill. */
  taps?: number[];
}

/** What a problem's spots should probably show instead: its words, and where it means. */
export interface Hint {
  text: string;
  /** The one spot the hint is about, when the problem names several. */
  slots?: number[];
  marks?: { slot: number; face: number }[];
  /** Said on to the problem's sentence after a comma, not as a sentence of its own. */
  clause?: boolean;
}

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

export const ALL_ROTS = [...Array(NUM_ROT).keys()];
export const cap = (t: string) => t[0].toUpperCase() + t.slice(1);

export const problem = (text: string, slots: number[]): Problem => ({ text, slots });
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"];
export const numberWord = (n: number) => NUMBER_WORDS[n] ?? String(n);

