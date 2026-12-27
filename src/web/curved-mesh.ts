// PROTOTYPE. Rounded bodies and stickers for pieces with curved faces.
//
// A piece is the solid inside a few surfaces. Each is set in by an amount of its own, and
// `h` is the distance past the set-in surface. The rounded body is where the positive h
// values have length `radius`: a face where one is positive, an edge where two are, and a
// corner where three are. Every vertex is solved for from the h values it should have, so
// the triangles follow the faces, edges and corners, however those run.
import type * as Three from "three";
import type { Vec3 } from "../core/geometry.ts";
import type { ShapeFace } from "../core/piece-faces.ts";
import { centroid, cross, dot, subtract } from "../core/polyhedron.ts";
import type { PieceLook } from "../core/puzzle.ts";
import type { CurvedPiece, Surface } from "../core/twist-cube.ts";
import { polygonSticker } from "./polyhedron-mesh.ts";

interface Inset { at: Surface; by: number }
type Target = readonly [surface: number, h: number];
interface Corner { point: Vec3; on: readonly [number, number, number] }

/** Steps across an edge's rounding, along an edge, and from a curved face's middle to its rim. */
const ACROSS = 6, ALONG = 12, RINGS = 4;

/** How far the plastic is sunk under a sticker, so that neither's triangles cut the other's. */
const SINK = 0.01;

/** The nearest point (closely enough) where each listed surface has its h value. */
function solve(surfaces: readonly Inset[], from: Vec3, targets: readonly Target[]): Vec3 | null {
  let p = from;
  for (let step = 0; step < 30; step++) {
    const rows = targets.map(([i, h]) => {
      const { d, n } = surfaces[i].at(p);
      return { n, off: h - surfaces[i].by - d };
    });
    if (rows.every(({ off }) => Math.abs(off) < 1e-10)) return p;
    // The shortest move that meets every row: a combination of the normals.
    const m = rows.map((a) => [...rows.map((b) => dot(a.n, b.n)), a.off]);
    for (let c = 0; c < m.length; c++) {
      const pivot = m.reduce((best, row, r) => r >= c && Math.abs(row[c]) > Math.abs(m[best][c]) ? r : best, c);
      [m[c], m[pivot]] = [m[pivot], m[c]];
      if (Math.abs(m[c][c]) < 1e-9) return null;
      for (let r = 0; r < m.length; r++) if (r !== c) {
        const f = m[r][c] / m[c][c];
        for (let k = c; k <= m.length; k++) m[r][k] -= f * m[c][k];
      }
    }
    const move = [0, 0, 0];
    rows.forEach(({ n }, r) => { for (let k = 0; k < 3; k++) move[k] += n[k] * m[r][m.length] / m[r][r]; });
    if (Math.hypot(...move) > 2) return null;
    p = [p[0] + move[0], p[1] + move[1], p[2] + move[2]];
  }
  return null;
}

/** Where three set-in surfaces meet inside all the others. */
function findCorners(surfaces: readonly Inset[]): Corner[] {
  const starts: Vec3[] = [[0, 0, 0]];
  for (const x of [-0.4, 0.4]) for (const y of [-0.4, 0.4]) for (const z of [-0.4, 0.4]) starts.push([x, y, z]);
  const corners: Corner[] = [];
  for (let a = 0; a < surfaces.length; a++) for (let b = a + 1; b < surfaces.length; b++) for (let c = b + 1; c < surfaces.length; c++) {
    for (const start of starts) {
      const point = solve(surfaces, start, [[a, 0], [b, 0], [c, 0]]);
      if (!point || Math.max(...point.map(Math.abs)) > 0.6) continue;
      if (surfaces.some((s, i) => i !== a && i !== b && i !== c && s.at(point).d + s.by > 1e-9)) continue;
      if (corners.some((k) => k.on[0] === a && k.on[1] === b && k.on[2] === c && Math.hypot(...subtract(k.point, point)) < 1e-6)) continue;
      corners.push({ point, on: [a, b, c] });
    }
  }
  return corners;
}

/** The corners around one face, in order, each with the surface its next edge runs along. */
function faceLoop(corners: readonly Corner[], face: number): { corner: Corner; next: number }[] {
  const own = corners.filter(({ on }) => on.includes(face));
  const loop: { corner: Corner; next: number }[] = [];
  let corner = own[0], next = corner?.on.find((i) => i !== face)!;
  while (corner && loop.length < own.length) {
    loop.push({ corner, next });
    const ends = own.filter((c) => c.on.includes(next));
    if (ends.length !== 2) throw new Error("a curved piece's edge must have two ends");
    corner = ends[0] === corner ? ends[1] : ends[0];
    next = corner.on.find((i) => i !== face && i !== next)!;
  }
  return loop;
}

const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};
/** h values for a step across a rounding, from all on the first surface to all on the second. */
const turned = (step: number, radius: number): [number, number] => {
  const t = step / ACROSS, length = Math.hypot(1 - t, t);
  return [radius * (1 - t) / length, radius * t / length];
};

class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];
  private seen = new Map<string, number>();
  private surfaces: readonly Inset[];
  private radius: number;

  /** Points past the rounding of `radius`, where more surfaces blend than were asked for, are pulled back to it. */
  constructor(surfaces: readonly Inset[], radius = Infinity) {
    this.surfaces = surfaces;
    this.radius = radius;
  }

  /** The point on the rounded surface nearest this one, and its normal; null for one inside it unless `outward`. */
  private pulled(from: Vec3, outward = false): { p: Vec3; n: Vec3 } | null {
    let p = from;
    for (let step = 0; ; step++) {
      let g: Vec3 = [0, 0, 0], sum = 0;
      for (const { at, by } of this.surfaces) {
        const { d, n } = at(p), h = d + by;
        if (h <= 0) continue;
        g = [g[0] + h * n[0], g[1] + h * n[1], g[2] + h * n[2]];
        sum += h * h;
      }
      const length = Math.sqrt(sum), past = length - this.radius;
      if (step === 0 && past < 1e-7 && !outward) return null;
      if (Math.abs(past) < 1e-9 || step === 40) return { p, n: unit(g) };
      const k = past * length / dot(g, g);
      p = [p[0] - k * g[0], p[1] - k * g[1], p[2] - k * g[2]];
    }
  }

  /** Add the point with these h values nearest `from`, facing as the surfaces blend there. */
  add(from: Vec3, targets: readonly Target[], facing = targets): number {
    let p = solve(this.surfaces, from, targets);
    if (!p) throw new Error("a curved piece's surface could not be followed");
    let n: Vec3 = [0, 0, 0];
    for (const [i, h] of facing) n = mix(n, [n[0] + this.surfaces[i].at(p).n[0], n[1] + this.surfaces[i].at(p).n[1], n[2] + this.surfaces[i].at(p).n[2]], h);
    n = unit(n);
    const back = this.pulled(p);
    if (back) ({ p, n } = back);
    return this.vertex(p, n);
  }

  private vertex(p: Vec3, n: Vec3): number {
    const key = [...p, ...n].map((v) => Math.round(v * 1e6) + 0).join();
    let index = this.seen.get(key);
    if (index === undefined) {
      index = this.positions.length / 3;
      this.seen.set(key, index);
      this.positions.push(...p);
      this.normals.push(...n);
    }
    return index;
  }

  at(i: number): Vec3 {
    return [this.positions[3 * i], this.positions[3 * i + 1], this.positions[3 * i + 2]];
  }

  /** A triangle, wound to face the way its normals do. */
  triangle(a: number, b: number, c: number) {
    if (a === b || b === c || c === a) return;
    const facing = cross(subtract(this.at(b), this.at(a)), subtract(this.at(c), this.at(a)));
    const n: Vec3 = [0, 1, 2].map((k) => this.normals[3 * a + k] + this.normals[3 * b + k] + this.normals[3 * c + k]) as unknown as Vec3;
    this.indices.push(...(dot(facing, n) >= 0 ? [a, b, c] : [a, c, b]));
  }

  quad(a: number, b: number, c: number, d: number) {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  /** Fill a rim on one surface, whose corners are `sides` equal steps apart: four sides in a grid, any other number in rings. */
  fill(rim: number[], sides: number, target: Target, rings: number) {
    const facing: Target[] = [[target[0], 1]];
    const inner = (p: Vec3) => this.add(p, [target], facing);
    if (sides !== 4) return this.rings(rim, rings, inner);
    const N = rim.length / 4, at = (i: number) => this.at(rim[i % rim.length]);
    const sum = (...terms: [number, Vec3][]): Vec3 => [0, 1, 2].map((k) => terms.reduce((t, [w, v]) => t + w * v[k], 0)) as unknown as Vec3;
    const grid = Array.from({ length: N + 1 }, (_, i) => Array.from({ length: N + 1 }, (_, j) => {
      if (j === 0) return rim[i];
      if (i === N) return rim[N + j];
      if (j === N) return rim[3 * N - i];
      if (i === 0) return rim[4 * N - j];
      const u = i / N, v = j / N;
      return inner(sum([1 - v, at(i)], [v, at(3 * N - i)], [1 - u, at(4 * N - j)], [u, at(N + j)],
        [-(1 - u) * (1 - v), at(0)], [-u * (1 - v), at(N)], [-u * v, at(2 * N)], [-(1 - u) * v, at(3 * N)]));
    }));
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) this.quad(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
  }

  /** Fill a rim on a flat surface with one fan from its middle, where that doesn't fold. */
  fillFlat(rim: number[], sides: number, target: Target) {
    const middle = centroid(rim.map((i) => this.at(i))), { n } = this.surfaces[target[0]].at(middle);
    const ways = rim.map((v, i) => dot(cross(subtract(this.at(v), middle), subtract(this.at(rim[(i + 1) % rim.length]), middle)), n));
    this.fill(rim, ways.every((w) => w > 0) || ways.every((w) => w < 0) ? 0 : sides, target, 1);
  }

  /** Fill the holes left between faces and edges, on the rounded surface. `tips` gives each corner of a face that face, then the two it meets there. */
  fillHoles(tips: ReadonlyMap<number, readonly number[]>, radius: number) {
    const open = new Map<string, [number, number]>();
    for (let i = 0; i < this.indices.length; i += 3) for (const [j, k] of [[0, 1], [1, 2], [2, 0]]) {
      const a = this.indices[i + j], b = this.indices[i + k], key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!open.delete(key)) open.set(key, [a, b]);
    }
    const after = new Map([...open.values()].map(([a, b]) => [b, a]));
    if (after.size !== open.size) throw new Error("a curved piece's holes touch");
    const onto = (p: Vec3) => {
      const on = this.pulled(p, true)!;
      return this.vertex(on.p, on.n);
    };
    while (after.size) {
      const rim: number[] = [];
      let v = [...after.keys()].find((i) => tips.has(i))!;
      while (after.has(v)) {
        rim.push(v);
        const next = after.get(v)!;
        after.delete(v);
        v = next;
      }
      if (rim.length === 3 * ACROSS && [1, 2].every((side) => tips.has(rim[side * ACROSS]))) this.corner(rim, [0, 1, 2].map((side) => tips.get(rim[side * ACROSS])![0]), radius);
      else this.rings(rim, RINGS, onto);
    }
  }

  private corner(rim: number[], [a, b, c]: number[], radius: number) {
    const N = ACROSS, middle = centroid(rim.map((i) => this.at(i)));
    const grid = Array.from({ length: N + 1 }, (_, i) => Array.from({ length: N + 1 - i }, (_, j) => {
      if (j === 0) return rim[i];
      if (i + j === N) return rim[N + j];
      if (i === 0) return rim[3 * N - j];
      const h = unit([N - i - j, i, j]).map((v) => v * radius);
      return this.add(middle, [[a, h[0]], [b, h[1]], [c, h[2]]]);
    }));
    for (let i = 0; i < N; i++) for (let j = 0; j < N - i; j++) {
      this.triangle(grid[i][j], grid[i + 1][j], grid[i][j + 1]);
      if (j < N - i - 1) this.triangle(grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
    }
  }

  private rings(rim: number[], rings: number, add: (p: Vec3) => number) {
    const points = rim.map((i) => this.at(i));
    const hub = add(centroid(points));
    let inner = rim.map(() => hub);
    for (let k = 1; k <= rings; k++) {
      const ring = k === rings ? rim : points.map((p) => add(mix(this.at(hub), p, k / rings)));
      ring.forEach((_, i) => {
        const j = (i + 1) % ring.length;
        this.quad(inner[i], ring[i], ring[j], inner[j]);
      });
      inner = ring;
    }
  }

  geometry(THREE: typeof Three): Three.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.indices);
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    return geo;
  }
}

export function curvedBody(THREE: typeof Three, piece: CurvedPiece, look: PieceLook): Three.BufferGeometry {
  const radius = look.radius;
  const surfaces = piece.surfaces.map(({ at, sticker }) => ({ at, by: radius + (sticker === null ? look.gap : 0) }));
  const mesh = new Builder(surfaces, radius);
  // One face's corners where it is flat to its own surface and `past` the others.
  const outline = (face: number, past: number) =>
    findCorners(surfaces.map(({ at, by }, i) => ({ at, by: i === face ? by - radius : by + past })));

  const tips = new Map<number, number[]>(), sides = new Map<string, number[]>();
  surfaces.forEach((_, face) => {
    const loop = faceLoop(outline(face, 0), face), up: Target[] = [[face, 1]];
    if (!loop.length) return;
    const ends = loop.map(({ corner }) => mesh.add(corner.point, corner.on.map((i): Target => [i, i === face ? radius : 0]), up));
    ends.forEach((v, i) => tips.set(v, [face, ...loop[i].corner.on.filter((other) => other !== face)]));
    const rim = loop.flatMap(({ next }, i) => {
      const from = ends[i], to = ends[(i + 1) % ends.length];
      const side = Array.from({ length: ALONG + 1 }, (_, s) => s === 0 ? from : s === ALONG ? to :
        mesh.add(mix(mesh.at(from), mesh.at(to), s / ALONG), [[face, radius], [next, 0]], up));
      sides.set(`${face},${next}`, side);
      return side.slice(0, -1);
    });
    if (piece.surfaces[face].sticker === null) return mesh.fillFlat(rim, loop.length, [face, radius]);

    // A band out to the sticker's edge, then the part under it.
    const inset = look.stickerInset, under = outline(face, inset);
    // A very short edge of the body can be gone by there; its points all meet at the corner that takes its place.
    const lasts = (i: number) => under.some(({ on }) => on.includes(face) && on.includes(loop.at(i % loop.length)!.next));
    const corners = loop.map((_, i) => {
      let after = i, before = i - 1;
      while (!lasts(after)) after++;
      while (!lasts(before)) before--;
      const pair = [loop[after % loop.length].next, loop.at(before)!.next];
      const corner = under.find(({ on }) => on.includes(face) && pair.every((side) => on.includes(side)));
      if (!corner) throw new Error("a sticker's corner is missing");
      return { point: corner.point, targets: [[face, radius], ...pair.map((side): Target => [side, -inset])] as Target[] };
    });
    const edge = loop.flatMap(({ next }, i) => Array.from({ length: ALONG }, (_, s) => {
      const from = corners[i], to = corners[(i + 1) % corners.length];
      return mesh.add(mix(from.point, to.point, s / ALONG), s && lasts(i) ? [[face, radius], [next, -inset]] : from.targets, up);
    }));
    rim.forEach((_, i) => {
      const j = (i + 1) % rim.length;
      mesh.quad(rim[i], rim[j], edge[j], edge[i]);
    });
    const inner = edge.filter((v, i) => v !== edge.at(i - 1));
    mesh.fill(inner, inner.length / ALONG, [face, radius - SINK], RINGS);
  });

  // The rounded edge between each two faces that meet.
  for (const [key, near] of sides) {
    const [f, g] = key.split(",").map(Number);
    let far = sides.get(`${g},${f}`);
    if (f > g || !far) continue;
    const gap = (i: number) => Math.hypot(...subtract(mesh.at(near[0]), mesh.at(far![i])));
    if (gap(ALONG) < gap(0)) far = [...far].reverse();
    const rows = near.map((from, s) => {
      // An end stops at the third surface there, when both faces' corners are on the same one.
      const [third, other] = [from, far![s]].map((v) => tips.get(v)?.find((i) => i !== f && i !== g));
      const stop: Target[] = third !== undefined && third === other ? [[third, 0]] : [];
      return Array.from({ length: ACROSS + 1 }, (_, k) => {
        const [a, b] = turned(k, radius);
        return k === 0 ? from : k === ACROSS ? far![s] : mesh.add(mix(mesh.at(from), mesh.at(far![s]), k / ACROSS), [[f, a], [g, b], ...stop]);
      });
    });
    for (let s = 0; s < ALONG; s++) for (let k = 0; k < ACROSS; k++) mesh.quad(rows[s][k], rows[s + 1][k], rows[s + 1][k + 1], rows[s][k + 1]);
  }
  mesh.fillHoles(tips, radius);
  return mesh.geometry(THREE);
}

/** A sticker lying on a curved face. Its frame, and the flat outline reflections use, are the flat stand-in's. */
export function curvedSticker(THREE: typeof Three, piece: CurvedPiece, face: ShapeFace, look: PieceLook) {
  const flat = polygonSticker(THREE, face, look.radius, look.stickerInset, look.stickerRadius);
  const own = piece.surfaces.findIndex((s) => s.sticker === face.sticker!.index), round = look.stickerRadius;
  // The other surfaces set in to where the sticker's corners start to round.
  const surfaces = piece.surfaces.map(({ at, sticker }, i) => ({ at,
    by: i === own ? 0 : look.radius + look.stickerInset + round + (sticker === null ? look.gap : 0) }));
  const mesh = new Builder(surfaces);
  const up: Target[] = [[own, 1]];
  const loop = faceLoop(findCorners(surfaces), own);
  const arcs = loop.map(({ corner, next }, i) => {
    const before = loop.at(i - 1)!.next;
    return Array.from({ length: ACROSS + 1 }, (_, k) => {
      const [f, g] = turned(k, round);
      return mesh.add(corner.point, [[own, 0], [before, f], [next, g]], up);
    });
  });
  const rim = arcs.flatMap((arc, i) => {
    const from = mesh.at(arc[ACROSS]), to = mesh.at(arcs[(i + 1) % arcs.length][0]);
    return [...arc, ...Array.from({ length: ALONG - 1 }, (_, s) => mesh.add(mix(from, to, (s + 1) / ALONG), [[own, 0], [loop[i].next, round]], up))];
  });
  // Its corners are the middles of the arcs.
  mesh.fill([...rim.slice(ACROSS / 2), ...rim.slice(0, ACROSS / 2)], loop.length, [own, 0], RINGS);

  const geometry = mesh.geometry(THREE);
  const position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
  const toLocal = flat.rotation.clone().invert(), p = new THREE.Vector3(), n = new THREE.Vector3();
  const uvs: number[] = [];
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i);
    p.fromBufferAttribute(position, i).addScaledVector(n, 0.002).sub(flat.position).applyQuaternion(toLocal);
    n.applyQuaternion(toLocal);
    position.setXYZ(i, p.x, p.y, p.z);
    normal.setXYZ(i, n.x, n.y, n.z);
    uvs.push(p.x, p.y);
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.userData.reflectionOutline = flat.geometry;
  return { geometry, position: flat.position, rotation: flat.rotation };
}
