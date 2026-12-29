// The directions a painted sticker can face, shared by the editor's color painting on every
// puzzle. Painted colors are indexed slot * PAINT_FACES + direction: on a puzzle of cells,
// the six grid directions (DIRS); otherwise the puzzle's own face directions (the
// Pyraminx's four, `PuzzleViews.faceDirs`). A direction a spot shows no sticker toward is
// left undefined.

import { DIRS, NUM_ROT, ROTATIONS, matVec, type Vec3 } from "./geometry.ts";
import { isExposed } from "./analyze.ts";
import type { Color, PuzzleDef, State } from "./puzzle.ts";

/** The most face directions a spot is painted in: a puzzle with more would raise it. */
export const PAINT_FACES = 6;

export function paintDirs(P: PuzzleDef): readonly Vec3[] {
  return P.gridFaces ? DIRS : P.views.faceDirs;
}

const unit = (v: Vec3): Vec3 => { const n = Math.hypot(...v); return [v[0] / n, v[1] / n, v[2] / n]; };

/** The paint direction nearest to v, in the puzzle's frame. */
export function paintDirIndex(P: PuzzleDef, v: Vec3): number {
  const u = unit(v);
  let best = 0, most = -Infinity;
  paintDirs(P).forEach((d, i) => {
    const along = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / Math.hypot(...d);
    if (along > most) { most = along; best = i; }
  });
  return best;
}

/** For each piece and pose, the index of its face turned toward each paint direction that has a sticker, or -1. */
const towardCache = new WeakMap<PuzzleDef, Int16Array>();
function towardTable(P: PuzzleDef): Int16Array {
  let table = towardCache.get(P);
  if (table) return table;
  const dirs = paintDirs(P).map(unit);
  table = new Int16Array(P.pieces.length * NUM_ROT * PAINT_FACES).fill(-1);
  for (const piece of P.pieces) {
    for (let ori = 0; ori < NUM_ROT; ori++) {
      piece.faces.forEach((face, f) => {
        if (!face.sticker) return;
        const n = unit(matVec(ROTATIONS[ori], face.normal));
        const d = dirs.findIndex((dir) => dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2] > 0.999);
        if (d >= 0) table![(piece.id * NUM_ROT + ori) * PAINT_FACES + d] = f;
      });
    }
  }
  towardCache.set(P, table);
  return table;
}

/** The index (in `piece.faces`) of the stickered face of piece `id`, in pose `ori`, turned toward paint direction d, or -1. */
export function faceToward(P: PuzzleDef, id: number, ori: number, d: number): number {
  return towardTable(P)[(id * NUM_ROT + ori) * PAINT_FACES + d];
}

/** The color piece `id`, in pose `ori`, shows toward paint direction d, or null for none. */
export function paintColor(P: PuzzleDef, id: number, ori: number, d: number): Color | null {
  const f = faceToward(P, id, ori, d);
  return f < 0 ? null : P.pieces[id].faces[f].sticker!.color;
}

/**
 * Whether a spot shows a face toward paint direction d. On a puzzle of cells, where nothing
 * is next to it that way; on a puzzle whose shape never changes, where the piece that is
 * there when solved has a sticker that way, as every piece there does in every pose turns give it.
 */
export function paintExposed(st: State, s: number, d: number): boolean {
  const P = st.puzzle;
  if (st.occ[s] < 0) return false;
  if (P.gridFaces) return isExposed(st, s, d);
  return faceToward(P, P.pieces.findIndex((piece) => piece.home === s), 0, d) >= 0;
}
