import type { Vec3 } from "../core/geometry.ts";
import type { ShapeFace } from "../core/piece-faces.ts";
import { cross, dot, subtract } from "../core/polyhedron.ts";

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
