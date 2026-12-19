import { DIRS } from "./geometry.ts";
import { pieceStickerColors } from "./piece-faces.ts";
import { COLOR_NAME, type State } from "./puzzle.ts";

/** Stickers that name the center on a mechanism axis, outermost center first. */
export function centerOnAxis(st: State, direction: number) {
  const { puzzle } = st;
  const [x, y, z] = DIRS[direction];
  for (let k = puzzle.range; k >= 1; k -= puzzle.step) {
    const slot = puzzle.slotAtXYZ(x * k, y * k, z * k);
    const piece = puzzle.pieces[st.occ[slot]];
    if (!piece) continue;
    const colors = pieceStickerColors(piece);
    if (colors.length) return { slot, piece, colors: colors.sort((a, b) => COLOR_NAME[a].localeCompare(COLOR_NAME[b])) };
  }
  return undefined;
}
