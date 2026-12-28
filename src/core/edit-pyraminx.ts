// The Pyraminx's rules for placing pieces in the editor.

import { cap, problem } from "./edit-common.ts";
import { turnedPose, type PlacementRules } from "./edit-fit.ts";

export const pyraminxRules: PlacementRules = {
  tool: "placements",
  kindNames: {tip: ["tip", "tips"], axial: ["axial", "axials"], edge: ["edge", "edges"]},
  pose: (puzzle, s, id, ori) => puzzle.symmetries.includes(ori) && turnedPose(puzzle, s, id, ori),
  reachable: (st) => {
    try { st.puzzle.stateCode.ranking.rank(st); return null; }
    catch (e) { const message = e instanceof Error ? e.message : "the pieces cannot reach these spots"; return problem(cap(message), []); }
  },
};
