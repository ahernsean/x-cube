// Piece effects shared by the guide's stage operations, checkpoints, and paths.

import { parseAlg } from "./notation.ts";
import { hasColor } from "./piece-faces.ts";
import { applyTurns, invertTurns, type State } from "./puzzle.ts";
import type { SolveStep } from "./solve.ts";

/** Describe pieces in the chosen presentation order, by their positions before the step. */
export function describeChanges(
  before: State, after: State, slots: Iterable<number>, focuses: (id: number) => boolean,
  solved: (id: number, to: number) => boolean = () => false,
): Pick<SolveStep, "moved" | "free" | "lands"> {
  const moved: SolveStep["moved"] = [], free: number[] = [], lands: number[] = [];
  for (const from of slots) {
    const id = before.occ[from];
    if (id < 0) continue;
    const to = after.occ.indexOf(id);
    if (to === from && before.ori[from] === after.ori[to]) continue;
    if (focuses(id)) {
      moved.push([from, to]);
      if (solved(id, to)) lands.push(from);
    } else free.push(from);
  }
  return { moved, free, lands };
}

/** The guide follows each sticker by its index on the piece. */
export function guideMotion(before: State, step: SolveStep) {
  const after = before.clone();
  applyTurns(after, step.turns);
  if (step.regrip) applyTurns(after, invertTurns(parseAlg(step.regrip, before.puzzle, before.over), before.puzzle));
  const positioning = step.stage === "shape" || step.stage.startsWith("core");
  const pieces = step.moved.flatMap(([from, named]) => {
    const id = before.occ[from];
    const to = positioning ? after.occ.indexOf(id) : named;
    if (to === from && after.ori[to] === before.ori[from]) return [];
    const piece = before.puzzle.pieces[id];
    const follow = step.followColor && hasColor(piece, step.followColor) ? step.followColor : null;
    const stickers = piece.faces.flatMap(({ sticker }) =>
      sticker && (!follow || sticker.color === follow) ? [{ color: sticker.color, face: sticker.index }] : []);
    const lands = step.lands.includes(from);
    return [{ from, to, stickers, lands, dashed: !positioning && !lands }];
  });
  return { after, pieces };
}
