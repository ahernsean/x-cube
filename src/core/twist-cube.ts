// PROTOTYPE. The Twist Cube: the 3x3x3's mechanism in a shell whose side faces are ruled
// surfaces. Each side sweeps a straight segment from one top edge of the cube to the
// bottom edge a quarter turn counterclockwise from it, seen from above.
import { DIRS, ROTATIONS, matVec, type Vec3 } from "./geometry.ts";
import { buildAppearances, type ShapeFace } from "./piece-faces.ts";
import { convexFaces, dot, type Plane } from "./polyhedron.ts";
import type { Color, Piece, State } from "./puzzle.ts";

/** Signed distance (to first order) and outward unit normal. */
export type Surface = (p: Vec3) => { d: number; n: Vec3 };
export interface CurvedPiece {
  /** In the piece's frame. `sticker` is the face index, or null for a cut. */
  surfaces: readonly { at: Surface; sticker: number | null }[];
}

const H = 1.5;
export const TWIST_COLORS: readonly Color[] = ["R", "O", "W", "Y", "G", "B"];
const plane = (n: Vec3, offset: number): Surface => (p) => ({ d: dot(n, p) - offset, n });
// Quarter turns about y that bring each side (R, L, F, B) to the front.
const TO_FRONT: Record<number, (p: Vec3) => Vec3> = {
  4: (p) => p, 0: ([x, y, z]) => [-z, y, x], 5: ([x, y, z]) => [-x, y, -z], 1: ([x, y, z]) => [z, y, -x],
};
const FROM_FRONT: Record<number, (p: Vec3) => Vec3> = { 4: TO_FRONT[4], 0: TO_FRONT[1], 5: TO_FRONT[5], 1: TO_FRONT[0] };

/** At height y the front's segment lies on t x + (1 - t) z = H (t² + (1 - t)²), t from 0 at the top to 1. */
function side(d: number): Surface {
  return (p) => {
    const [x, y, z] = TO_FRONT[d](p), t = 0.5 - y / (2 * H), u = 1 - t;
    const g = t * x + u * z - H * (t * t + u * u);
    const gy = -(x - z - H * (4 * t - 2)) / (2 * H), length = Math.hypot(t, gy, u);
    return { d: g / length, n: FROM_FRONT[d]([t / length, gy / length, u / length]) };
  };
}
const SHELL = DIRS.map((n, d) => d === 2 || d === 3 ? plane(n, H) : side(d));

/** Points over a shell face, symmetric about its middle. */
function facePoints(d: number): Vec3[] {
  const N = 90, at = (i: number) => H * ((2 * i + 1) / N - 1), points: Vec3[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const s = at(i), y = at(j), t = 0.5 - y / (2 * H);
    points.push(d === 2 || d === 3 ? [s, DIRS[d][1] * H, y] : FROM_FRONT[d]([(1 - t) * s + t * H, y, (1 - t) * H - t * s]));
  }
  return points;
}
const FACE_POINTS = DIRS.map((_, d) => facePoints(d));

/** The piece's true surfaces, and flat faces near them for the code that needs a convex solid. */
export function twistPiece(home: Vec3): { faces: ShapeFace[]; curved: CurvedPiece } {
  const cuts = DIRS.filter((n) => dot(n, home) <= 0);
  const local = (p: Vec3): Vec3 => [p[0] - home[0], p[1] - home[1], p[2] - home[2]];
  const surfaces: { at: Surface; sticker: number | null }[] = cuts.map((n) => ({ at: plane(n, 0.5), sticker: null }));
  const planes: Plane[] = cuts.map((normal) => ({ normal, offset: 0.5 }));
  const stickers: (number | null)[] = cuts.map(() => null);
  SHELL.forEach((shell, d) => {
    const own = FACE_POINTS[d].map(local).filter((p) => cuts.every((n) => dot(n, p) < 0.5 - 1e-6));
    if (own.length < 40) return;
    const at: Surface = (p) => shell([p[0] + home[0], p[1] + home[1], p[2] + home[2]]);
    surfaces.push({ at, sticker: d });
    let middle: Vec3 = [0, 1, 2].map((i) => own.reduce((sum, p) => sum + p[i], 0) / own.length) as unknown as Vec3;
    for (let i = 0; i < 8; i++) {
      const { d: off, n } = at(middle);
      middle = [middle[0] - off * n[0], middle[1] - off * n[1], middle[2] - off * n[2]];
    }
    const { n } = at(middle);
    planes.push({ normal: n, offset: dot(n, middle) });
    stickers.push(d);
  });
  const faces = convexFaces(planes).map(({ plane: i, vertices }): ShapeFace => ({
    normal: planes[i].normal, vertices, sticker: stickers[i] === null ? null : { index: stickers[i]!, color: TWIST_COLORS[stickers[i]!] },
  }));
  return { faces, curved: { surfaces } };
}

/** The outline alone matches the solved outline, in some orientation or only at home. */
export function twistShapeTest(pieces: readonly Piece[]) {
  const outline = buildAppearances(pieces, false);
  let keys: string[] | undefined;
  return (st: State, homeOnly = false): boolean => {
    const P = st.puzzle;
    const key = (occ: ArrayLike<number>, ori: ArrayLike<number>) => P.slotPos.map((_, s) => outline[occ[s] * 24 + ori[s]]).join();
    keys ??= [0, ...P.symmetries.filter((r) => r !== 0)].map((r) => {
      const occ: number[] = [], ori: number[] = [];
      for (const { id, home } of P.pieces) {
        const s = P.slotAt(matVec(ROTATIONS[r], P.slotPos[home]));
        occ[s] = id; ori[s] = r;
      }
      return key(occ, ori);
    });
    const now = key(st.occ, st.ori);
    return homeOnly ? now === keys[0] : keys.includes(now);
  };
}
