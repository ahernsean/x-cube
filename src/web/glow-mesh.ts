import type * as Three from "three";
import type { ShapeFace } from "../core/piece-faces.ts";
import type { GlowEdge } from "../core/glow-geometry.ts";

/** Construction parameters shared by the band shader and the mesh generator. */
export interface GlowMeshLook {
  depthInset: number;
  startInset: number;
  width: number;
  radius: number;
}

/** Keep the two rounded ends of every band on a sticker from crossing. */
export function fitGlowRadius(THREE: typeof Three, faces: readonly ShapeFace[], edges: readonly GlowEdge[], look: GlowMeshLook): number {
  let limit = look.radius;
  for (const edge of edges) {
    const candidate = makeGlowMeshes(THREE, faces, edge, look);
    const uv = candidate.band.getAttribute("uv");
    const spans = [0, 1].map((row) => uv.getX(row * 4 + 2) - uv.getX(row * 4 + 1));
    candidate.band.dispose(); candidate.joint.dispose();
    if (spans.every((span) => span >= 0)) continue;
    const zero = makeGlowMeshes(THREE, faces, edge, { ...look, radius: 0 });
    const baseUv = zero.band.getAttribute("uv");
    for (let row = 0; row < 2; row++) if (spans[row] < 0) {
      const base = baseUv.getX(row * 4 + 2) - baseUv.getX(row * 4 + 1);
      limit = Math.min(limit, look.radius * Math.max(0, base) / (base - spans[row]) * .999);
    }
    zero.band.dispose(); zero.joint.dispose();
  }
  return limit;
}

/** Build a band and its high-end joint from the planes meeting a sticker edge. */
export function makeGlowMeshes(THREE: typeof Three, faces: readonly ShapeFace[], edge: GlowEdge, look: GlowMeshLook) {
  const vec = (p: readonly number[]) => new THREE.Vector3(p[0], p[1], p[2]);
  const a = vec(faces[edge.a].normal), b = vec(faces[edge.b].normal);
  const x = new THREE.Vector3().crossVectors(b, a).normalize();
  const p0 = vec(edge.start), p1 = vec(edge.end);
  const x0 = x.dot(p0), x1 = x.dot(p1), length = x1 - x0;
  const planeA = a.dot(p0) - look.depthInset;
  const planeB = b.dot(p0);

  // Intersection of three planes. Face normals need not be perpendicular.
  const intersect = (n: Three.Vector3, d: number, m: Three.Vector3, e: number, k: Three.Vector3, f: number) => {
    const mk = new THREE.Vector3().crossVectors(m, k);
    const det = n.dot(mk);
    if (Math.abs(det) < 1e-8) throw new Error("degenerate glow corner");
    return mk.multiplyScalar(d).add(new THREE.Vector3().crossVectors(k, n).multiplyScalar(e)).add(new THREE.Vector3().crossVectors(n, m).multiplyScalar(f)).multiplyScalar(1 / det);
  };
  const atEnd = (face: number, vertex: Three.Vector3, h: number) => {
    const c = vec(faces[face].normal), planeC = c.dot(vertex) - look.depthInset;
    const intersection = intersect(a, planeA, c, planeC, b, h);
    const na = a.clone().addScaledVector(b, -a.dot(b)).normalize();
    const nc = c.clone().addScaledVector(b, -c.dot(b)).normalize();
    const divisor = 1 + na.dot(nc);
    if (divisor < 1e-8) throw new Error("degenerate glow corner angle");
    const center = intersection.clone().addScaledVector(na.clone().add(nc), -look.radius / divisor);
    return { center, na, nc, tangent: center.clone().addScaledVector(na, look.radius) };
  };
  const positions: number[] = [], opened: number[] = [], uvs: number[] = [], openedUvs: number[] = [], sides: number[] = [], ends: number[] = [], indices: number[] = [];
  const add = (p: Three.Vector3, open: Three.Vector3, uv: number[], openUv: number[], end: number) => {
    positions.push(...p.toArray()); opened.push(...open.toArray()); uvs.push(...uv); openedUvs.push(...openUv); sides.push(...b.toArray()); ends.push(end);
  };
  for (let row = 0; row < 2; row++) {
    const h = planeB - look.startInset + row * look.width;
    const low = intersect(a, planeA, b, h, x, x0), high = intersect(a, planeA, b, h, x, x1);
    const lowCut = atEnd(edge.lo, p0, h).tangent, highCut = atEnd(edge.hi, p1, h).tangent;
    const uvx = (p: Three.Vector3) => (x.dot(p) - x0) / length;
    add(low, lowCut, [0, row], [uvx(lowCut), row], 1);
    add(lowCut, lowCut, [uvx(lowCut), row], [uvx(lowCut), row], 0);
    add(highCut, highCut, [uvx(highCut), row], [uvx(highCut), row], 0);
    add(high, highCut, [1, row], [uvx(highCut), row], 2);
  }
  for (let i = 0; i < 3; i++) indices.push(i, i + 1, i + 4, i + 1, i + 5, i + 4);
  const band = new THREE.BufferGeometry();
  band.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  band.setAttribute("openPosition", new THREE.Float32BufferAttribute(opened, 3));
  band.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  band.setAttribute("openUv", new THREE.Float32BufferAttribute(openedUvs, 2));
  band.setAttribute("glowSide", new THREE.Float32BufferAttribute(sides, 3));
  band.setAttribute("glowEnd", new THREE.Float32BufferAttribute(ends, 1));
  band.setIndex(indices);

  const jointPositions: number[] = [], jointUvs: number[] = [], jointSides: number[] = [], jointIndices: number[] = [];
  const segments = 12;
  for (let i = 0; i <= segments; i++) for (let row = 0; row < 2; row++) {
    const h = planeB - look.startInset + row * look.width;
    const { center, na, nc } = atEnd(edge.hi, p1, h);
    const angle = Math.acos(Math.max(-1, Math.min(1, na.dot(nc))));
    const n = angle < 1e-8 ? na : na.clone().multiplyScalar(Math.sin((1 - i / segments) * angle) / Math.sin(angle)).addScaledVector(nc, Math.sin(i / segments * angle) / Math.sin(angle));
    const p = center.addScaledVector(n, look.radius);
    jointPositions.push(...p.toArray()); jointUvs.push(.5, row); jointSides.push(...b.toArray());
    if (row === 1 && i < segments) jointIndices.push(2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3);
  }
  const joint = new THREE.BufferGeometry();
  joint.setAttribute("position", new THREE.Float32BufferAttribute(jointPositions, 3));
  joint.setAttribute("openPosition", new THREE.Float32BufferAttribute(jointPositions, 3));
  joint.setAttribute("uv", new THREE.Float32BufferAttribute(jointUvs, 2));
  joint.setAttribute("openUv", new THREE.Float32BufferAttribute(jointUvs, 2));
  joint.setAttribute("glowSide", new THREE.Float32BufferAttribute(jointSides, 3));
  joint.setAttribute("glowEnd", new THREE.Float32BufferAttribute(new Array(jointPositions.length / 3).fill(0), 1));
  joint.setIndex(jointIndices);
  return { band, joint };
}
