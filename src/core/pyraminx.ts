import type { Vec3 } from "./geometry.ts";
import { convexFaces, dot, type Plane } from "./polyhedron.ts";
import type { ShapeFace } from "./piece-faces.ts";
import type { Color } from "./puzzle.ts";

// The mechanism frame keeps all four vertex directions on integer coordinates.
export const VERTICES: readonly Vec3[] = [[1,1,1], [1,-1,-1], [-1,1,-1], [-1,-1,1]];
export const PYRAMINX_COLORS: readonly Color[] = ["Y", "G", "R", "B"];
const root3 = Math.sqrt(3);
// A face has three triangles along each edge, each one unit wide. The slot
// coordinates are exact turn references, not the positions of the solid vertices.
export const PYRAMINX_EDGE = 3;
export const PYRAMINX_SCALE = 1 / (2 * Math.SQRT2);
export const PYRAMINX_FACES: readonly Vec3[] = VERTICES.map(v => v.map(x => -x / root3) as unknown as Vec3);

/** The fixed central tetrahedron enclosed by the four layer cuts. */
export const PYRAMINX_INTERIOR: readonly ShapeFace[] = (() => {
  const planes: Plane[] = VERTICES.map(v => ({normal: v.map(x => x / root3) as unknown as Vec3, offset: PYRAMINX_SCALE / root3}));
  return convexFaces(planes).map(({plane, vertices}) => ({normal: planes[plane].normal, vertices, sticker: null}));
})();

/** Intersect the tetrahedron and the cut planes surrounding a home slot. */
export function pyraminxPieceFaces(home: Vec3, gap = 0, inset = 0): ShapeFace[] {
  const shell: Plane[] = PYRAMINX_FACES.map(normal => ({normal, offset: root3 * PYRAMINX_SCALE - dot(normal, home) - inset}));
  const cuts: Plane[] = [];
  for (const v of VERTICES) {
    const n = v.map(x => x / root3) as unknown as Vec3;
    const h = dot(v, home);
    if (h > 5) cuts.push({normal: n.map(x => -x) as unknown as Vec3, offset: (h - 5 * PYRAMINX_SCALE) / root3 - gap - inset});
    else {
      cuts.push({normal: n, offset: (5 * PYRAMINX_SCALE - h) / root3 - gap - inset});
      if (h > 1) cuts.push({normal: n.map(x => -x) as unknown as Vec3, offset: (h - PYRAMINX_SCALE) / root3 - gap - inset});
      else cuts.push({normal: n, offset: (PYRAMINX_SCALE - h) / root3 - gap - inset});
    }
  }
  const planes = [...shell, ...cuts];
  return convexFaces(planes).map(({plane, vertices}) => ({normal: planes[plane].normal, vertices,
    sticker: plane < 4 ? {index: plane, color: PYRAMINX_COLORS[plane]} : null}));
}
