import type { Vec3 } from "./geometry.ts";
import type { ShapeFace } from "./piece-faces.ts";
import { centroid, cross, dot, subtract } from "./polyhedron.ts";
import type { ExposureSample } from "./glow-exposure.ts";

/** A sticker edge and the two faces at its ends, in piece-local coordinates. */
export interface GlowEdge {
  a: number;
  b: number;
  lo: number;
  hi: number;
  start: Vec3;
  end: Vec3;
}

const samePoint = (a: Vec3, b: Vec3) => Math.hypot(...subtract(a, b)) < 1e-7;
const hasPoint = (face: ShapeFace, p: Vec3) => face.vertices.some((v) => samePoint(v, p));

/** Fraction inset from an edge's endpoints and into each face for exposure sampling. */
export const GLOW_EDGE_INSET = .05;

/** Sample a segment on each side just inside the edge, where that side's glow starts. */
export function glowEdgeSamples(faces: readonly ShapeFace[], edge: GlowEdge): [ExposureSample, ExposureSample] {
  const mid: Vec3 = [(edge.start[0] + edge.end[0]) / 2, (edge.start[1] + edge.end[1]) / 2, (edge.start[2] + edge.end[2]) / 2];
  const along = subtract(edge.end, edge.start), length2 = dot(along, along);
  // Both sides use the same positions along the edge, and stay off the neighboring edges.
  const sample = (index: number): ExposureSample => {
    const toward = subtract(centroid(faces[index].vertices), mid), projection = dot(toward, along) / length2;
    const inside = (p: Vec3): Vec3 => {
      const coordinate = (i: number) => p[i] + GLOW_EDGE_INSET * (mid[i] - p[i] + toward[i] - projection * along[i]);
      return [coordinate(0), coordinate(1), coordinate(2)];
    };
    return { face: index, point: inside(edge.start), end: inside(edge.end) };
  };
  return [sample(edge.a), sample(edge.b)];
}

/** Find each edge of each sticker, including the faces that meet at its ends. */
export function glowEdges(faces: readonly ShapeFace[]): GlowEdge[] {
  const result: GlowEdge[] = [];
  faces.forEach((face, b) => {
    if (!face.sticker) return;
    for (let i = 0; i < face.vertices.length; i++) {
      const p = face.vertices[i], q = face.vertices[(i + 1) % face.vertices.length];
      const a = faces.findIndex((f, j) => j !== b && hasPoint(f, p) && hasPoint(f, q));
      if (a < 0) throw new Error("sticker edge has no adjacent face");
      const x = cross(face.normal, faces[a].normal);
      const [start, end] = dot(subtract(q, p), x) >= 0 ? [p, q] : [q, p];
      const atEnd = (v: Vec3) => faces.findIndex((f, j) => j !== a && j !== b && hasPoint(f, v) && f.vertices.some((w) => !samePoint(w, v) && hasPoint(face, w)));
      result.push({ a, b, lo: atEnd(start), hi: atEnd(end), start, end });
    }
  });
  return result.sort((x, y) => x.a - y.a || x.b - y.b);
}
