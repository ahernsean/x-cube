// What the editor rules of the 3x3x3 and the puzzles cut like it (the Axis Cube) share.

import { fixedOrbitReachability } from "./edit-reachability.ts";
import type { EditPoses } from "./edit-fit.ts";
import type { PuzzleDef } from "./puzzle.ts";

export const CUBE_KINDS: EditPoses["kindNames"] = {
  center: ["center", "centers"], edge: ["edge", "edges"], corner: ["corner", "corners"],
};

const cubeChecks: Parameters<typeof fixedOrbitReachability>[1] = [
  { components: [{ kind: "corner", value: "total" }], message: "The corners can't all be oriented as they are now. One of them needs to be rotated" },
  { components: [{ kind: "edge", value: "total" }], message: "An edge is flipped" },
  {
    components: ["corner", "edge", "center"].map((kind) => ({ kind, value: "parity" })),
    message: "Two pieces are swapped",
  },
  { components: [{ kind: "center", value: "total" }], message: "A center needs to be rotated" },
];

/** Why turns can't reach a position whose centers are arranged right, or null if they can. */
export const cubeReachability = (puzzle: PuzzleDef) => fixedOrbitReachability(puzzle, cubeChecks);
