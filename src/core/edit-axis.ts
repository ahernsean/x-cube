// The Axis Cube's rules for placing pieces in the editor.

import { problem, type Problem } from "./edit-common.ts";
import { CUBE_KINDS, cubeReachability } from "./edit-cube.ts";
import { pieceName, turnedPose, type PlacementRules } from "./edit-fit.ts";
import { DIRS, ROT_DIR } from "./geometry.ts";
import { AXIS_CUBE, type State } from "./puzzle.ts";

export const axisRules: PlacementRules = {
  tool: "placements",
  singleStickerShapes: { 3: "triangle", 4: "trapezoid" },
  kindNames: CUBE_KINDS,
  pose: turnedPose,
  reachable: reachablePlacements,
};

const unreachable = cubeReachability(AXIS_CUBE);

function reachablePlacements(st: State): Problem | null {
  const centers = DIRS.map((d) => st.puzzle.slotAt(d));
  const home = centers.map((s) => centers.indexOf(st.puzzle.pieces[st.occ[s]].home));
  // The centers move together as a frame. Their orientation in their spots is checked below.
  if (!st.puzzle.symmetries.some((r) => home.every((h, d) => ROT_DIR[r * 6 + h] === d))) {
    const apart = [0, 2, 4].find((d) => (home[d] ^ 1) !== home[d + 1]);
    if (apart !== undefined) {
      const opposite = home.indexOf(home[apart] ^ 1);
      const slots = [centers[apart], centers[opposite]];
      const [first, second] = slots.map((s) => pieceName(axisRules, st.puzzle.pieces[st.occ[s]]));
      return problem(`The ${first} must be opposite the ${second}`, slots);
    }
    return problem("Wrong center color order", centers);
  }
  const reason = unreachable(st);
  return reason ? problem(reason, []) : null;
}
