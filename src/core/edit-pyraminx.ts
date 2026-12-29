// The Pyraminx's rules for painting colors in the editor. Its shape never changes and each
// of its pieces has colors no other piece of its kind has, so the colors alone say which
// piece is in each spot and how it is turned, as on the 3x3x3. Its centers aren't a fixed
// frame of single colors (each has three, as its tip does), so no center rules apply.

import { cap, problem, type FaceColors } from "./edit-common.ts";
import type { ColorRules, MatchedFit, ReachableFit } from "./edit-fit.ts";
import { turnedPose } from "./edit-fit.ts";
import type { State } from "./puzzle.ts";

export const pyraminxRules: ColorRules = {
  tool: "colors",
  kindNames: { tip: ["tip", "tips"], axial: ["center", "centers"], edge: ["edge", "edges"] },
  pose: (puzzle, s, id, ori) => puzzle.symmetries.includes(ori) && turnedPose(puzzle, s, id, ori),
  centerKinds: [],
  reachable: reachablePyraminx,
  needsEveryColor: true,
};

/** The state code's ranking checks the edges' flips and swaps after undoing the hold the centers show. */
function reachablePyraminx(_shape: State, _colors: FaceColors, fit: MatchedFit): ReachableFit {
  try {
    fit.state.puzzle.stateCode.ranking.rank(fit.state);
    return { state: fit.state };
  } catch (e) {
    return { state: null, problem: problem(cap(e instanceof Error ? e.message : "the pieces cannot reach these spots"), []) };
  }
}
