// Faces of a convex solid defined by half-spaces n · p <= offset.
import type { Vec3 } from "./geometry.ts";

export interface Plane {
  normal: Vec3;
  offset: number;
}

export interface Polygon {
  plane: number; // index of the supporting plane
  vertices: Vec3[]; // counterclockwise as seen from outside
}

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

export function centroid(points: readonly Vec3[]): Vec3 {
  const sum: [number, number, number] = [0, 0, 0];
  for (const p of points) for (let axis = 0; axis < 3; axis++) sum[axis] += p[axis] / points.length;
  return sum;
}

const EPS = 1e-8;

export function convexFaces(planes: readonly Plane[]): Polygon[] {
  const points: Vec3[] = [];
  // A vertex is the intersection of three independent boundary planes.
  for (let i = 0; i < planes.length; i++) {
    const a = planes[i];
    for (let j = i + 1; j < planes.length; j++) {
      const b = planes[j];
      for (let k = j + 1; k < planes.length; k++) {
        const c = planes[k];
        const bc = cross(b.normal, c.normal);
        const det = dot(a.normal, bc);
        if (Math.abs(det) < EPS) continue;
        const ca = cross(c.normal, a.normal), ab = cross(a.normal, b.normal);
        const coord = (d: number) => (a.offset * bc[d] + b.offset * ca[d] + c.offset * ab[d]) / det;
        const p: Vec3 = [coord(0), coord(1), coord(2)];
        if (planes.some(({ normal, offset }) => dot(normal, p) > offset + EPS)) continue;
        if (points.some((q) => Math.hypot(...subtract(p, q)) < EPS)) continue;
        points.push(p);
      }
    }
  }
  return planes.flatMap(({ normal, offset }, plane) => {
    const vertices = points.filter((p) => Math.abs(dot(normal, p) - offset) < EPS);
    if (vertices.length < 3) return [];
    const center = centroid(vertices);
    const u = subtract(vertices[0], center), v = cross(normal, u);
    const angle = (p: Vec3) => Math.atan2(dot(subtract(p, center), v), dot(subtract(p, center), u));
    vertices.sort((a, b) => angle(a) - angle(b));
    return [{ plane, vertices }];
  });
}
