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
 * The puzzle's grid, for code that only works on a cubic grid. A puzzle without a grid
 * sets `flatView`, `gridFaces` and `editableShape` to false, but that is not enough: these
 * callers are grid-only too, and shared features no flag turns off reach them, so a
 * puzzle without a grid throws there until they are generalized.
 * - `isExposed` and the face views (`analyze.ts`): Lost?'s questions (`lost.ts`) and the
 *   color editor (`edit.ts`) use `isExposed`.
 * - `centerOnAxis` (`center-faces.ts`): the step guide (`solve.ts`, `solve-cube3.ts`),
 *   Lost? (`lost.ts`), and the Lab's Hold line and edge labels (`main.ts`).
 * - The color editor's opposite centers (`edit.ts`) and the X-Cube's ranking (`state-index.ts`).
 * - In the Lab (`main.ts`): the flat view and net, and the editor's halos (`haloSlots`,
 *   except for a placement editor), bare faces and views (`bareFace`, `faceView`).
 */
export function gridOf(puzzle: Pick<PuzzleDef, "name" | "grid">): PuzzleGrid {
  if (!puzzle.grid) throw new Error(`${puzzle.name} has no grid: this works only on a puzzle whose slots are on a cubic grid`);
  return puzzle.grid;
}
