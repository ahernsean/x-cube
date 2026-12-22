import { DIRS } from "./geometry.ts";
import { pieceStickerColors } from "./piece-faces.ts";
import { COLOR_NAME, type State } from "./puzzle.ts";

/** Stickers that name the center on a mechanism axis, outermost center first. */
export function centerOnAxis(st: State, direction: number) {
  const { puzzle } = st;
  const [x, y, z] = DIRS[direction];
  const ray = puzzle.slotPos.map(([a, b, c], slot) => ({ slot, k: a * x + b * y + c * z }))
    .filter(({ slot, k }) => k > 0 && puzzle.slotPos[slot].every((v, i) => v === k * DIRS[direction][i]))
    .sort((a, b) => b.k - a.k);
  for (const { slot } of ray) {
    const piece = puzzle.pieces[st.occ[slot]];
    if (!piece) continue;
    const colors = pieceStickerColors(piece);
    if (colors.length) return { slot, piece, colors: colors.sort((a, b) => COLOR_NAME[a].localeCompare(COLOR_NAME[b])) };
  }
  return undefined;
}
