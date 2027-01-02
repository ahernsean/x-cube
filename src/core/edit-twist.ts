// The Twist Cube's curved stickers can cross the grid's face directions, so
// its editor identifies whole pieces and their orientations instead of coloring
// one grid face at a time.

import { CUBE_KINDS, cubePlacementReachability } from "./edit-cube.ts";
import { turnedPose, type PlacementRules } from "./edit-fit.ts";
import { TWIST_CUBE } from "./puzzle.ts";

export const twistRules: PlacementRules = {
  tool: "placements",
  shapeColors: true,
  kindNames: CUBE_KINDS,
  pose: turnedPose,
  reachable: (st) => twistReach(st),
};

const twistReach = cubePlacementReachability(twistRules, TWIST_CUBE);
