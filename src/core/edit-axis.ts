// The Axis Cube's rules for placing pieces in the editor.

import { CUBE_KINDS, cubePlacementReachability } from "./edit-cube.ts";
import { turnedPose, type PlacementRules } from "./edit-fit.ts";
import { AXIS_CUBE } from "./puzzle.ts";

export const axisRules: PlacementRules = {
  tool: "placements",
  singleStickerShapes: { 3: "triangle", 4: "trapezoid" },
  kindNames: CUBE_KINDS,
  pose: turnedPose,
  reachable: (st) => axisReach(st),
};

const axisReach = cubePlacementReachability(axisRules, AXIS_CUBE);
