import type * as Three from "three";
import type { ShapeFace } from "../core/piece-faces.ts";
import type { GlowEdge } from "../core/glow-geometry.ts";

/** Construction parameters shared by the glow shader and the mesh generator. */
export interface GlowMeshLook {
  depthInset: number;
  startInset: number;
  width: number;
}

/**
 * A sticker's glow along one of its edges, in the flat view: a strip in the plane of the face beside
 * the sticker (face a, inset by depthInset), running the edge's length, from startInset
 * under the sticker's plane (face b) to width past that. Its uv runs 0 to 1 along the edge
 * (x) and across it (y); each vertex carries face b's normal (glowSide).
 */
export function makeStickerGlow(THREE: typeof Three, faces: readonly ShapeFace[], edge: GlowEdge, look: GlowMeshLook) {
  const vec = (p: readonly number[]) => new THREE.Vector3(p[0], p[1], p[2]);
  const a = vec(faces[edge.a].normal), b = vec(faces[edge.b].normal);
  const x = new THREE.Vector3().crossVectors(b, a).normalize();
  const p0 = vec(edge.start), p1 = vec(edge.end);
  const planeA = a.dot(p0) - look.depthInset;
  const planeB = b.dot(p0);
  // Intersection of three planes. Face normals need not be perpendicular.
  const intersect = (n: Three.Vector3, d: number, m: Three.Vector3, e: number, k: Three.Vector3, f: number) => {
    const mk = new THREE.Vector3().crossVectors(m, k);
    const det = n.dot(mk);
    if (Math.abs(det) < 1e-8) throw new Error("degenerate sticker glow");
    return mk.multiplyScalar(d).add(new THREE.Vector3().crossVectors(k, n).multiplyScalar(e)).add(new THREE.Vector3().crossVectors(n, m).multiplyScalar(f)).multiplyScalar(1 / det);
  };
  const positions: number[] = [], uvs: number[] = [], sides: number[] = [];
  for (let row = 0; row < 2; row++) {
    const h = planeB - look.startInset + row * look.width;
    for (const [end, u] of [[p0, 0], [p1, 1]] as const) {
      positions.push(...intersect(a, planeA, b, h, x, x.dot(end)).toArray());
      uvs.push(u, row);
      sides.push(...b.toArray());
    }
  }
  const strip = new THREE.BufferGeometry();
  strip.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  strip.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  strip.setAttribute("glowSide", new THREE.Float32BufferAttribute(sides, 3));
  strip.setIndex([0, 1, 2, 1, 3, 2]);
  return strip;
}
