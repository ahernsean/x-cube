// The 3x3x3's rules for painting colors in the editor.

import { type FaceColors, problem } from "./edit-common.ts";
import { CUBE_KINDS, cubeReachability } from "./edit-cube.ts";
import { centerProblem, turnedPose, type ColorRules, type MatchedFit, type ReachableFit } from "./edit-fit.ts";
import { DIRS } from "./geometry.ts";
import { CUBE3, type State } from "./puzzle.ts";

export const cube3Rules: ColorRules = {
  tool: "colors",
  kindNames: CUBE_KINDS,
  pose: turnedPose,
  centerKinds: ["center"],
  reachable: reachableCube3,
  needsEveryColor: true,
};

const centerSlots = DIRS.map((d) => CUBE3.slotAt(d));
const unreachable = cubeReachability(CUBE3);

function reachableCube3(_shape: State, _colors: FaceColors, fit: MatchedFit): ReachableFit {
  const st = fit.state;
  const home = centerSlots.map((s) => centerSlots.indexOf(CUBE3.pieces[st.occ[s]].home));
  const centers = centerProblem(st.puzzle, home, (d) => centerSlots[d], () => true);
  if (centers) return { state: null, problem: centers };
  const reason = unreachable(st);
  if (!reason) return { state: st };

  // Only the spin of a center is invisible. One center's candidates include both
  // spin parities, so changing it suffices whenever the coloring can be reached.
  const s = centerSlots[0];
  const candidate = st.clone();
  for (const [id, ori] of fit.cand.get(s)!) {
    if (id !== st.occ[s] || ori === st.ori[s]) continue;
    candidate.ori[s] = ori;
    if (!unreachable(candidate)) return { state: candidate };
  }
  return { state: null, problem: problem(reason, []) };
}
