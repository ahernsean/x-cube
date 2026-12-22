// A puzzle's cubic grid: the tables only a puzzle whose slots sit on a cubic grid has.

import type { PuzzleDef } from "./puzzle.ts";

export interface PuzzleGrid {
  /** Slot coordinates are integers in -range..range, spaced `step` apart (2 on even cubes, whose slots are at odd coordinates). */
  range: number;
  step: number;
  /** slotNeighbor[s * 6 + d] = slot next to s in direction d (DIRS), -1 if outside the grid, -2 for the puzzle's solid interior. */
  slotNeighbor: Int16Array;
}

/**
 * The puzzle's grid, for code specific to cubic cells. `isExposed` and the face views
 * (`analyze.ts`) use grid neighbors; Lost? asks exposure only for axis-aligned faces,
 * while a puzzle with non-grid faces asks whether the face has a sticker. The color
 * editor (`edit.ts`) and its opposite-center checks use the grid; a puzzle without one
 * uses a placement editor. The X-Cube's ranking (`state-index.ts`) is grid-specific.
 * The Lab's flat view and net, color-editor halos, bare faces and editor views
 * (`main.ts`) use the grid; a puzzle without one disables those features. The cube
 * solve methods may still use cube centers. Shared holding, Lost? and guide regrips
 * use puzzle landmarks, grips and symmetry turns without reading the grid.
 */
export function gridOf(puzzle: Pick<PuzzleDef, "name" | "grid">): PuzzleGrid {
  if (!puzzle.grid) throw new Error(`${puzzle.name} has no grid: this works only on a puzzle whose slots are on a cubic grid`);
  return puzzle.grid;
}
