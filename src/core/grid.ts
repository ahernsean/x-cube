// A puzzle's cubic grid: the tables only a puzzle whose slots sit on a cubic grid has.

import type { ShapeFace } from "./piece-faces.ts";
import type { PuzzleDef } from "./puzzle.ts";

export interface PuzzleGrid {
  /** Slot coordinates are integers in -range..range, spaced `step` apart (2 on even cubes, whose slots are at odd coordinates). */
  range: number;
  step: number;
  /** slotNeighbor[s * 6 + d] = slot next to s in direction d (DIRS), -1 if outside the grid, -2 for the puzzle's solid interior. */
  slotNeighbor: Int16Array;
  /** Fixed solid at the mechanism's center, omitted from the movable pieces. */
  interiorFaces: readonly ShapeFace[];
}

/**
 * The puzzle's grid, for code that only works on a cubic grid: neighbors along the six
 * cube directions, the face views and their width (`analyze.ts`), centers along an axis,
 * the editor's opposite centers, the X-Cube's ranking, and the Lab's flat view, net and
 * editor shading. A puzzle without a grid has none of those features, so its definition
 * sets `flatView`, `gridFaces` and `editableShape` to false.
 */
export function gridOf(puzzle: Pick<PuzzleDef, "name" | "grid">): PuzzleGrid {
  if (!puzzle.grid) throw new Error(`${puzzle.name} has no grid: this works only on a puzzle whose slots are on a cubic grid`);
  return puzzle.grid;
}
