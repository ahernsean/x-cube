// PROTOTYPE. Rounded bodies and stickers for pieces with curved faces.
import type * as Three from "three";
import type { Vec3 } from "../core/geometry.ts";
import type { ShapeFace } from "../core/piece-faces.ts";
import type { PieceLook } from "../core/puzzle.ts";
import type { CurvedPiece } from "../core/twist-cube.ts";
import { polygonSticker } from "./polyhedron-mesh.ts";

type Field = (p: Vec3) => { d: number; n: Vec3 };

/** The solid inside every surface, set in by `inset` of each, with its edges rounded by `radius`. */
function rounded(piece: CurvedPiece, inset: (sticker: number | null) => number, radius: number, skip = -1): Field {
  const surfaces = piece.surfaces.flatMap((s, i) => i === skip ? [] : [{ at: s.at, out: inset(s.sticker) + radius }]);
  return (p) => {
    let most = -Infinity, sum = 0, near: Vec3 = [0, 0, 1];
    const n: [number, number, number] = [0, 0, 0];
    for (const { at, out } of surfaces) {
      const hit = at(p), h = hit.d + out;
      if (h > most) { most = h; near = hit.n; }
      if (h > 0) { sum += h * h; for (let i = 0; i < 3; i++) n[i] += h * hit.n[i]; }
    }
    if (most <= 0) return { d: most - radius, n: near };
    const length = Math.hypot(...n);
    return { d: Math.sqrt(sum) - radius, n: [n[0] / length, n[1] / length, n[2] / length] };
  };
}
const slide = (p: Vec3, n: Vec3, t: number): Vec3 => [p[0] - n[0] * t, p[1] - n[1] * t, p[2] - n[2] * t];

/** Surface nets over the piece's cell, with every vertex moved onto the exact surface. */
export function curvedBody(THREE: typeof Three, piece: CurvedPiece, look: PieceLook, N = 16): Three.BufferGeometry {
  const field = rounded(piece, (sticker) => sticker === null ? look.gap : 0, look.radius);
  const lo = -0.54, step = 1.08 / N, M = N + 1;
  const index = (i: number, j: number, k: number) => (i * M + j) * M + k;
  const at = (i: number, j: number, k: number): Vec3 => [lo + i * step, lo + j * step, lo + k * step];
  const value = new Float32Array(M ** 3);
  for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) for (let k = 0; k < M; k++) value[index(i, j, k)] = field(at(i, j, k)).d;
  const vertex = new Int32Array(M ** 3).fill(-1);
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    let count = 0;
    const sum: [number, number, number] = [0, 0, 0];
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) {
      if (a & bit) continue;
      const b = a | bit, p = at(i + (a & 1), j + (a >> 1 & 1), k + (a >> 2)), q = at(i + (b & 1), j + (b >> 1 & 1), k + (b >> 2));
      const va = value[index(i + (a & 1), j + (a >> 1 & 1), k + (a >> 2))], vb = value[index(i + (b & 1), j + (b >> 1 & 1), k + (b >> 2))];
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      for (let c = 0; c < 3; c++) sum[c] += p[c] + t * (q[c] - p[c]);
      count++;
    }
    if (!count) continue;
    let p: Vec3 = [sum[0] / count, sum[1] / count, sum[2] / count];
    for (let c = 0; c < 4; c++) { const hit = field(p); p = slide(p, hit.n, hit.d); }
    vertex[index(i, j, k)] = positions.length / 3;
    positions.push(...p);
    normals.push(...field(p).n);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    const here = value[index(i, j, k)] < 0;
    const quad = (there: number, a: number, b: number, c: number, d: number) => {
      if (here === there < 0) return;
      indices.push(...(here ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).map((v) => vertex[v]));
    };
    if (j && k) quad(value[index(i + 1, j, k)], index(i, j - 1, k - 1), index(i, j, k - 1), index(i, j, k), index(i, j - 1, k));
    if (i && k) quad(value[index(i, j + 1, k)], index(i - 1, j, k - 1), index(i - 1, j, k), index(i, j, k), index(i, j, k - 1));
    if (i && j) quad(value[index(i, j, k + 1)], index(i - 1, j - 1, k), index(i, j - 1, k), index(i, j, k), index(i - 1, j, k));
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/** A sticker lying on a curved face. Its frame, and the flat outline reflections use, are the flat stand-in's. */
export function curvedSticker(THREE: typeof Three, piece: CurvedPiece, face: ShapeFace, look: PieceLook) {
  const flat = polygonSticker(THREE, face, look.radius, look.stickerInset, look.stickerRadius);
  const own = piece.surfaces.findIndex((s) => s.sticker === face.sticker!.index);
  const surface = piece.surfaces[own].at;
  const round = look.stickerRadius;
  const limit = rounded(piece, (sticker) => look.radius + look.stickerInset + (sticker === null ? look.gap : 0), round, own);
  const u = new THREE.Vector3(1, 0, 0).applyQuaternion(flat.rotation), v = new THREE.Vector3(0, 1, 0).applyQuaternion(flat.rotation);
  const n: Vec3 = face.normal;
  const lift = (x: number, y: number): Vec3 => {
    let p: Vec3 = [0, 1, 2].map((i) => flat.position.getComponent(i) + x * u.getComponent(i) + y * v.getComponent(i)) as unknown as Vec3;
    for (let k = 0; k < 6; k++) {
      const hit = surface(p);
      p = slide(p, n, hit.d / (hit.n[0] * n[0] + hit.n[1] * n[1] + hit.n[2] * n[2]));
    }
    return p;
  };
  // Start the rays from the spot farthest inside the outline.
  let cx = 0, cy = 0, best = Infinity;
  for (let x = -0.6; x <= 0.6; x += 0.04) for (let y = -0.6; y <= 0.6; y += 0.04) {
    const d = limit(lift(x, y)).d;
    if (d < best) [best, cx, cy] = [d, x, y];
  }
  const RAYS = 80, RINGS = 4;
  const toLocal = flat.rotation.clone().invert();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const emit = (x: number, y: number) => {
    const p = lift(x, y), m = new THREE.Vector3(...surface(p).n);
    const q = new THREE.Vector3(...p).addScaledVector(m, 0.002).sub(flat.position).applyQuaternion(toLocal);
    m.applyQuaternion(toLocal);
    positions.push(q.x, q.y, q.z);
    normals.push(m.x, m.y, m.z);
    uvs.push(q.x, q.y);
  };
  emit(cx, cy);
  for (let a = 0; a < RAYS; a++) {
    const dx = Math.cos(2 * Math.PI * a / RAYS), dy = Math.sin(2 * Math.PI * a / RAYS);
    let r = 0;
    while (r < 1.5 && limit(lift(cx + dx * (r + 0.02), cy + dy * (r + 0.02))).d < 0) r += 0.02;
    let hi = r + 0.02;
    for (let k = 0; k < 14; k++) {
      const mid = (r + hi) / 2;
      if (limit(lift(cx + dx * mid, cy + dy * mid)).d < 0) r = mid; else hi = mid;
    }
    for (let k = 1; k <= RINGS; k++) emit(cx + dx * r * k / RINGS, cy + dy * r * k / RINGS);
  }
  for (let a = 0; a < RAYS; a++) {
    const A = 1 + a * RINGS, B = 1 + (a + 1) % RAYS * RINGS;
    indices.push(0, A, B);
    for (let k = 0; k < RINGS - 1; k++) indices.push(A + k, A + k + 1, B + k + 1, A + k, B + k + 1, B + k);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.userData.reflectionOutline = flat.geometry;
  return { geometry, position: flat.position, rotation: flat.rotation };
}
