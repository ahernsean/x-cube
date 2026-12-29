// The Pyraminx's rules for painting colors in the editor. Its shape never changes and each
// of its pieces has colors no other piece of its kind has, so the colors alone say which
// piece is in each spot and how it is turned, as on the 3x3x3. Its centers aren't a fixed
// frame of single colors (each has three, as its tip does), so no center rules apply.

import { UNPAINTED, cap, problem, type FaceColors, type Hint, type Problem } from "./edit-common.ts";
import type { ColorRules, MatchedFit, ReachableFit } from "./edit-fit.ts";
import { hinted, listColors, turnedPose } from "./edit-fit.ts";
import { PAINT_FACES } from "./paint-faces.ts";
import { COLOR_NAME, type Color, type State } from "./puzzle.ts";

export const pyraminxRules: ColorRules = {
  tool: "colors",
  kindNames: { tip: ["tip", "tips"], axial: ["center", "centers"], edge: ["edge", "edges"] },
  pose: (puzzle, s, id, ori) => puzzle.symmetries.includes(ori) && turnedPose(puzzle, s, id, ori),
  centerKinds: [],
  reachable: reachablePyraminx,
  needsEveryColor: true,
};

/**
 * Why turns can't reach the fitted position, in what a person can check on the puzzle:
 * first a tip whose colors aren't its center's (a tip only turns on its center, so the two
 * always show the same three colors), then the centers' order, then the edges' swaps and
 * flips, which the state code's ranking checks after undoing the hold the centers show.
 */
function reachablePyraminx(_shape: State, colors: FaceColors, fit: MatchedFit): ReachableFit {
  const st = fit.state, puzzle = st.puzzle;
  const shows = (slot: number) => [...Array(PAINT_FACES).keys()]
    .map((d) => colors[slot * PAINT_FACES + d])
    .filter((c): c is Color => typeof c === "string" && c !== UNPAINTED);
  const apart: Problem[] = [];
  for (const point of [0, 1, 2, 3]) {
    const tip = point, center = point + 4;
    const tipShows = shows(tip), centerShows = shows(center);
    if (tipShows.every((c) => centerShows.includes(c))) continue;
    // Any one wrong sticker makes a piece no Pyraminx has, which the color checks find first;
    // so here the tip or the center is painted as another real one. Their colors are said,
    // to compare with that point on the puzzle.
    const hint: Hint = { text: `The tip shows ${listColors(tipShows)}, and the center ${listColors(centerShows)}` };
    apart.push(hinted("This tip and the center next to it must show the same three colors", [tip, center], hint));
  }
  if (apart.length) return { state: null, problem: apart[0], problems: apart };
  try {
    puzzle.stateCode.ranking.rank(st);
    return { state: st };
  } catch (e) {
    const why = e instanceof Error ? e.message : "";
    // Centers in an order only a mirror image has: no turn puts them that way.
    if (/share a hold/.test(why)) return { state: null, problem: problem("Wrong center color order", [4, 5, 6, 7]) };
    return { state: null, problem: problem(cap(why || "the pieces cannot reach these spots"), []) };
  }
}

