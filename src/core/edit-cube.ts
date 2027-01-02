// What the editor rules of puzzles with the 3x3x3 mechanism share.

import { fixedOrbitReachability } from "./edit-reachability.ts";
import { problem, type Problem } from "./edit-common.ts";
import { pieceName, type EditPoses, type PlacementRules } from "./edit-fit.ts";
import { DIRS, ROT_DIR } from "./geometry.ts";
import type { PuzzleDef, State } from "./puzzle.ts";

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

/** Placement editors for the cube mechanism share the same center frame and turn checks. */
export function cubePlacementReachability(rules: PlacementRules, puzzle: PuzzleDef): (st: State) => Problem | null {
  const unreachable = cubeReachability(puzzle);
  return (st) => {
    const centers = DIRS.map((d) => st.puzzle.slotAt(d));
    const home = centers.map((s) => centers.indexOf(st.puzzle.pieces[st.occ[s]].home));
    if (!st.puzzle.symmetries.some((r) => home.every((h, d) => ROT_DIR[r * 6 + h] === d))) {
      const apart = [0, 2, 4].find((d) => (home[d] ^ 1) !== home[d + 1]);
      if (apart !== undefined) {
        const opposite = home.indexOf(home[apart] ^ 1);
        const slots = [centers[apart], centers[opposite]];
        const [first, second] = slots.map((s) => pieceName(rules, st.puzzle.pieces[st.occ[s]]));
        return problem(`The ${first} must be opposite the ${second}`, slots);
      }
      return problem("Wrong center color order", centers);
    }
    const reason = unreachable(st);
    return reason ? problem(reason, []) : null;
  };
}
