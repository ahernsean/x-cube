// Rounded bodies and stickers for pieces with curved faces.
//
// Each face of a piece gets an outline: its edges set in from the surfaces it meets, and its
// corners rounded. A narrow roll joins the outlines of two faces along their shared edge, and
// a smooth patch fills the hole left at each corner. The roll and the corners have radii of
// their own, as on the real puzzle, whose edges are tight but whose tips are cut well back.
import type * as Three from "three";
import { matVec, ROTATIONS, type Vec3 } from "../core/geometry.ts";
import type { ShapeFace } from "../core/piece-faces.ts";
import { centroid, cross, dot, subtract } from "../core/polyhedron.ts";
import type { PieceLook } from "../core/puzzle.ts";
import type { CurvedPiece, Surface } from "../core/twist-cube.ts";
import { evenOut } from "./mesh-quality.ts";
import { polygonSticker } from "./polyhedron-mesh.ts";

/** A surface moved inward by `by`. A point's h value for it is its distance past that. */
interface Inset { at: Surface; by: number }
type Target = readonly [surface: number, h: number];
interface Corner { point: Vec3; on: readonly [number, number, number] }

/** Steps across a roll, around an outline's corner (even), and along an edge (even). */
const ACROSS = 4, AROUND = 6, ALONG = 20;
/** How far the plastic goes on under a sticker, and how far the sticker is above it. */
const OVERLAP = 0.01, LIFT = 0.002;
/** How far down a sticker's lip goes, into the plastic, so there is no looking under its edge. */
const LIP = 0.004;
/** Times a corner's points are spread out: more can push some over the edge of a corner that curves inward. */
const SPREADING = 10;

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
const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

interface Point { p: Vec3; n: Vec3 }

/** A corner of a face sharper than this (its angle's cosine) is one of the piece's long points. */
const LONG_POINT = Math.cos(Math.PI / 3);

/** How far the edge between two cuts is rounded, past the rim's own roll: less where it ends in a long point. */
function cutRounding(piece: CurvedPiece, look: PieceLook): (a: number, b: number) => number {
  const broad = look.cornerRadius ?? look.radius, long = new Set<string>();
  const corners = findCorners(piece.surfaces.map(({ at }) => ({ at, by: 0 })));
  for (const { point, on } of corners) {
    const cuts = on.filter((i) => piece.surfaces[i].sticker === null), face = on.find((i) => piece.surfaces[i].sticker !== null);
    if (cuts.length !== 2 || face === undefined) continue;
    const n = piece.surfaces[face].at(point).n, [a, b] = cuts.map((i) => dot(piece.surfaces[i].at(point).n, n));
    // The cuts are square to each other, so this is the cosine of the angle they make on the face.
    if (a * b > LONG_POINT * Math.sqrt((1 - a * a) * (1 - b * b))) long.add(cuts.join());
  }
  return (a, b) => long.has(a < b ? `${a},${b}` : `${b},${a}`) ? look.pointRadius ?? broad : broad;
}
interface Outline {
  points: Point[];
  /** The straight part along each neighboring surface, as indices into `points`, both ends included. */
  sides: Map<number, number[]>;
}

/**
 * A face's outline, `inset` in from its edges (each edge's own amount). A sticker's corners
 * are rounded; `inset` comes off that rounding, so its outlines match point for point. A
 * cut's corners are left sharp, as the edge between two cuts has the rounding instead,
 * except between two stickers. That way the rolls on both sides of a corner end squarely.
 */
function faceOutline(piece: CurvedPiece, face: number, look: PieceLook, inset: number): Outline {
  const cut = (i: number) => piece.surfaces[i].sticker === null;
  const tip = look.cornerRadius ?? look.radius, shrink = cut(face) ? 0 : tip, rounding = cutRounding(piece, look);
  const surfaces = piece.surfaces.map(({ at }, i): Inset => ({ at, by: (cut(i) ? look.gap : 0) + (i === face ? 0
    : (cut(i) !== cut(face) ? look.radius : cut(i) ? look.radius + rounding(face, i) : look.ridgeRadius ?? look.radius) + shrink) }));
  let loop = faceLoop(findCorners(surfaces), face);
  // Counterclockwise as the face is seen, so two faces' sides along a shared edge run opposite ways.
  const area = loop.reduce((sum, { corner: { point } }, i) => plus(sum, cross(point, loop[(i + 1) % loop.length].corner.point)), [0, 0, 0] as Vec3);
  if (loop.length && dot(area, surfaces[face].at(loop[0].corner.point).n) < 0)
    loop = loop.map((_, i) => ({ corner: loop.at(-1 - i)!.corner, next: loop[(2 * loop.length - 2 - i) % loop.length].next }));
  const put = (from: Vec3, targets: Target[]): Point => {
    const p = solve(surfaces, from, [[face, 0], ...targets]);
    if (!p) throw new Error("a curved piece's surface could not be followed");
    return { p, n: surfaces[face].at(p).n };
  };
  const arcs = loop.map(({ corner: at, next }, i) => {
    const before = loop.at(i - 1)!.next;
    if (cut(face) && (cut(before) || cut(next))) return [put(at.point, [[before, 0], [next, 0]])];
    // The arc's middle is `shrink` in already on a sticker, and still to be taken in on a cut.
    const own = cut(before) && cut(next) ? rounding(before, next) : tip, middle = shrink - own, round = own - inset;
    return Array.from({ length: AROUND + 1 }, (_, k) => {
      const turn = k / AROUND * Math.PI / 2;
      return put(at.point, [[before, middle + round * Math.cos(turn)], [next, middle + round * Math.sin(turn)]]);
    });
  });
  const points: Point[] = [], sides = new Map<number, number[]>();
  arcs.forEach((arc, i) => {
    points.push(...arc);
    const start = points.length - 1, from = arc.at(-1)!.p, to = arcs[(i + 1) % arcs.length][0].p;
    for (let s = 1; s < ALONG; s++) points.push(put(mix(from, to, s / ALONG), [[loop[i].next, shrink - inset]]));
    sides.set(loop[i].next, Array.from({ length: ALONG + 1 }, (_, s) => start + s));
  });
  for (const side of sides.values()) side[ALONG] %= points.length;
  return { points, sides };
}

/** A place on the round arc between two points that leaves and meets their surfaces smoothly. */
function onArc(A: Point, B: Point, t: number): Point {
  const chord = subtract(B.p, A.p), length = Math.hypot(...chord);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(A.n, B.n)))), half = Math.sin(angle / 2), s = Math.sin(angle);
  const reach = half < 1e-3 ? length / 3 : length / (2 * half) * (4 / 3) * Math.tan(angle / 4);
  const along = (n: Vec3) => unit(subtract(chord, scale(n, dot(chord, n))));
  const c = plus(A.p, scale(along(A.n), reach)), d = plus(B.p, scale(along(B.n), -reach)), u = 1 - t;
  return {
    p: plus(plus(scale(A.p, u * u * u), scale(c, 3 * u * u * t)), plus(scale(d, 3 * u * t * t), scale(B.p, t * t * t))),
    n: unit(s < 1e-3 ? mix(A.n, B.n, t) : plus(scale(A.n, Math.sin(u * angle) / s), scale(B.n, Math.sin(t * angle) / s))),
  };
}

/** How deep a point is in the plastic, and which way that shrinks. */
interface Depth { h: number; n: Vec3 }

/** The depth in what several faces enclose, with the edges and corners between them rounded to `radius`. */
function rounded(faces: readonly Depth[], radius: number): Depth {
  const near = faces.map(({ h }) => Math.max(0, radius - h)), total = Math.hypot(...near);
  if (total < 1e-12) return faces.reduce((least, face) => face.h < least.h ? face : least);
  return { h: radius - total, n: faces.reduce((sum, { n }, i) => plus(sum, scale(n, near[i] / total)), [0, 0, 0] as Vec3) };
}

/**
 * The depth in what the cuts enclose. Each edge between two is rounded by its own radius,
 * blended where edges meet.
 */
function cutDepth(piece: CurvedPiece, look: PieceLook): (p: Vec3) => Depth {
  const cuts = piece.surfaces.flatMap(({ sticker }, i) => sticker === null ? [i] : []);
  const rounding = cutRounding(piece, look), broad = look.radius + (look.cornerRadius ?? look.radius);
  return (p) => {
    const depths = cuts.map((i): Depth => {
      const { d, n } = piece.surfaces[i].at(p);
      return { h: -d - look.gap, n };
    });
    const near = depths.map(({ h }) => Math.max(0, broad - h));
    let total = 0, sum = 0;
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
      total += near[i] * near[j];
      sum += near[i] * near[j] * (look.radius + rounding(cuts[i], cuts[j]));
    }
    return rounded(depths, total > 1e-12 ? sum / total : broad);
  };
}

/**
 * The piece's rounded shape, as a move onto it from nearby. As on the real puzzle's molds, the
 * edges between cuts are rounded broadly (less at a long point), those between stickered faces
 * less so, and then the rim where the two kinds meet is rolled tightly.
 */
export function ontoPiece(piece: CurvedPiece, look: PieceLook) {
  const inCuts = cutDepth(piece, look), faces = piece.surfaces.filter(({ sticker }) => sticker !== null);
  const depth = (p: Vec3): Depth => rounded([inCuts(p), rounded(faces.map(({ at }): Depth => {
    const { d, n } = at(p);
    return { h: -d, n };
  }), look.ridgeRadius ?? look.radius)], look.radius);
  return (from: Vec3): Point => {
    let p = from, at = depth(p);
    for (let step = 0; step < 12 && Math.abs(at.h) > 1e-7; step++) {
      p = plus(p, scale(at.n, at.h / dot(at.n, at.n)));
      at = depth(p);
    }
    return { p, n: unit(at.n) };
  };
}

class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];

  add({ p, n }: Point): number {
    this.positions.push(...p);
    this.normals.push(...n);
    return this.positions.length / 3 - 1;
  }

  at(i: number): Point {
    const three = (a: number[]): Vec3 => [a[3 * i], a[3 * i + 1], a[3 * i + 2]];
    return { p: three(this.positions), n: three(this.normals) };
  }

  /** A patch of quads, each going around the same way, wound as a whole to face the way its normals do. */
  patch(quads: readonly (readonly [number, number, number, number])[]) {
    const triangles = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]).filter(([a, b, c]) => a !== b && b !== c && c !== a);
    const facing = triangles.reduce((sum, corners) => {
      const [A, B, C] = corners.map((i) => this.at(i));
      return sum + dot(cross(subtract(B.p, A.p), subtract(C.p, A.p)), plus(plus(A.n, B.n), C.n));
    }, 0);
    for (const [a, b, c] of triangles) this.indices.push(...(facing >= 0 ? [a, b, c] : [a, c, b]));
  }

  band(a: readonly number[], b: readonly number[]) {
    this.patch(a.map((v, i) => [v, a[(i + 1) % a.length], b[(i + 1) % a.length], b[i]]));
  }

  /** Any triangles that close a rim. */
  fan(rim: readonly number[]) {
    for (let i = 2; i < rim.length; i++) this.indices.push(rim[0], rim[i - 1], rim[i]);
  }

  /** Fold the open edges down by `LIP`. */
  lip() {
    for (const loop of this.openLoops()) {
      const low = loop.map((i) => { const { p, n } = this.at(i); return this.add({ p: plus(p, scale(n, -LIP)), n }); });
      loop.forEach((u, i) => { const j = (i + 1) % loop.length; this.indices.push(u, loop[j], low[j], u, low[j], low[i]); });
    }
  }

  /** The triangles of a sticker without its lip, and the vertices along its edge. */
  withoutLip() {
    const low = new Set(this.openLoops().flat()), edge = new Set<number>(), indices: number[] = [];
    for (let t = 0; t < this.indices.length; t += 3) {
      const corners = this.indices.slice(t, t + 3), top = corners.filter((v) => !low.has(v));
      if (top.length === 3) indices.push(...corners);
      else for (const v of top) edge.add(v);
    }
    return { indices, edge };
  }

  /** A patch from rows of vertices of the same length. */
  sheet(rows: readonly (readonly number[])[]) {
    this.patch(rows.slice(1).flatMap((row, i) => row.slice(1).map((v, k) => [rows[i][k], row[k], v, rows[i][k + 1]] as const)));
  }

  /**
   * Fill a face's outline with grids, to keep the triangles from being long and thin: one
   * for four corners, whose middles are the grid's, or else one from each corner to the middle.
   */
  face(rim: readonly number[], corners: number, onto: (p: Vec3) => Point) {
    const n = rim.length / corners, ring = [...rim.slice(AROUND / 2), ...rim.slice(0, AROUND / 2)];
    if (corners === 4) return this.grid([0, 1, 2, 3].map((c) => Array.from({ length: n + 1 }, (_, i) => ring[(c * n + i) % ring.length])), onto);
    const half = n / 2, hub = this.add(onto(centroid(ring.map((i) => this.at(i).p))));
    const spokes = Array.from({ length: corners }, (_, c) => {
      const from = ring[c * n + half], [a, b] = [this.at(from).p, this.at(hub).p];
      return Array.from({ length: half + 1 }, (_, k) => k === 0 ? from : k === half ? hub : this.add(onto(mix(a, b, k / half))));
    });
    for (let c = 0; c < corners; c++) {
      const side = (from: number) => Array.from({ length: half + 1 }, (_, i) => ring[(from + i + ring.length) % ring.length]);
      this.grid([side(c * n), spokes[c], [...spokes.at(c - 1)!].reverse(), side(c * n - half)], onto);
    }
  }

  /** A grid inside four sides, each from one corner to the next. */
  private grid([bottom, right, top, left]: number[][], onto: (p: Vec3) => Point) {
    const N = bottom.length - 1, at = (i: number) => this.at(i).p;
    const sum = (...terms: [number, Vec3][]) => terms.reduce((t, [w, v]) => plus(t, scale(v, w)), [0, 0, 0] as Vec3);
    this.sheet(Array.from({ length: N + 1 }, (_, i) => Array.from({ length: N + 1 }, (_, j) => {
      if (j === 0) return bottom[i];
      if (i === N) return right[j];
      if (j === N) return top[N - i];
      if (i === 0) return left[N - j];
      const u = i / N, v = j / N;
      return this.add(onto(sum([1 - v, at(bottom[i])], [v, at(top[N - i])], [1 - u, at(left[N - j])], [u, at(right[j])],
        [-(1 - u) * (1 - v), at(bottom[0])], [-u * (1 - v), at(bottom[N])], [-u * v, at(top[0])], [-(1 - u) * v, at(left[0])])));
    })));
  }

  /** Fill a flat outline, which can be concave, without vertices of its own. */
  flat(rim: readonly number[], shapes: typeof Three.ShapeUtils, point: (x: number, y: number) => Three.Vector2) {
    const { n } = this.at(rim[0]), along = unit(cross(n, Math.abs(n[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0])), up = cross(n, along);
    const outline = rim.map((i) => point(dot(this.at(i).p, along), dot(this.at(i).p, up)));
    this.patch(shapes.triangulateShape(outline, []).map(([a, b, c]) => [rim[a], rim[b], rim[c], rim[c]]));
  }

  /** The vertices of a round arc from one vertex to another. */
  arc(a: number, b: number): number[] {
    const A = this.at(a), B = this.at(b);
    return Array.from({ length: ACROSS + 1 }, (_, k) => k === 0 ? a : k === ACROSS ? b : this.add(onArc(A, B, k / ACROSS)));
  }

  /**
   * Fill the holes left at the corners. A hole's rim runs along one face after another, with
   * a roll's end between each two. `faceAt` gives the face a rim vertex is on, and `cut`
   * whether that face is one. A sheet of round arcs crosses from the stickered faces to the
   * cuts, or from one face to the rest where they are all alike.
   */
  fillHoles(faceAt: ReadonlyMap<number, number>, cut: (face: number) => boolean) {
    for (const rim of this.openLoops()) {
      const faces = new Set(rim.flatMap((i) => faceAt.get(i) ?? []));
      const mixed = [...faces].some(cut) && ![...faces].every(cut), first = Math.min(...faces);
      const side = (i: number) => {
        const face = faceAt.get(rim[i % rim.length]);
        return face === undefined ? undefined : mixed ? cut(face) : face !== first;
      };
      // Where the rim leaves one side for the other: the last vertex on it, and the first across.
      const crossings = rim.flatMap((_, i) => {
        if (side(i) === undefined || side(i + 1) !== undefined) return [];
        let to = i + 1;
        while (side(to) === undefined) to++;
        return side(to) === side(i) ? [] : [{ from: i, to }];
      });
      if (crossings.length !== 2) throw new Error("a curved piece's corner has no two sides");
      const run = (from: number, to: number) => Array.from({ length: (to - from + rim.length) % rim.length + 1 }, (_, i) => rim[(from + i) % rim.length]);
      const [one, two] = crossings;
      this.span(run(two.to, one.from), run(one.to, two.from).reverse(), run(two.from, two.to).reverse(), run(one.from, one.to));
    }
  }

  /** A sheet of arcs from one line of vertices to another; `start` and `end` are its first and last arcs. */
  private span(near: number[], far: number[], start: readonly number[], end: readonly number[]) {
    // Join each vertex of the longer line to the nearest place on the shorter, never going back
    // along it, or part of the way to an even spacing where that comes out smoother.
    const swap = near.length > far.length, [short, long] = swap ? [far, near] : [near, far];
    const places = this.fractions(short), nearest = this.nearest(long, short, places), even = this.fractions(long);
    const tries = [0, 0.25, 0.5, 0.75, 1].map((t) => this.arcs(short, long, places, nearest.map((n, i) => n + (even[i] - n) * t), swap, start, end));
    this.patch(tries.reduce((best, quads) => this.unevenness(quads) < this.unevenness(best) ? quads : best));
  }

  /** How far a patch's triangles are from facing as their shading does. */
  private unevenness(quads: readonly (readonly [number, number, number, number])[]): number {
    const parts = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]).map((corners) => {
      const [A, B, C] = corners.map((i) => this.at(i)), facing = cross(subtract(B.p, A.p), subtract(C.p, A.p));
      return { area: Math.hypot(...facing), along: dot(facing, unit(plus(plus(A.n, B.n), C.n))) };
    });
    const way = Math.sign(parts.reduce((sum, { along }) => sum + along, 0));
    return parts.reduce((sum, { area, along }) => sum + area - way * along, 0);
  }

  /** The quads of a sheet of arcs, with each of `long`'s vertices joined to its place in `steps` along `short`. */
  private arcs(short: number[], long: number[], places: number[], steps: number[], swap: boolean, start: readonly number[], end: readonly number[]) {
    const rows = Array.from({ length: ACROSS - 1 }, (_, k) => {
      const t = (swap ? ACROSS - 1 - k : k + 1) / ACROSS, at = Math.round(t * ACROSS);
      const edge = (line: readonly number[]) => line[swap ? ACROSS - at : at];
      return steps.map((place, i) => i === 0 ? edge(start) : i === steps.length - 1 ? edge(end) :
        this.add(onArc(this.along(short, places, place), this.at(long[i]), t)));
    });
    if (swap) rows.reverse();
    const lines = [short, ...rows, long], quads: [number, number, number, number][] = [];
    for (let i = 0, j = 0; i < short.length - 1 || j < steps.length - 1;) {
      // Along whichever line is behind, or both together.
      const p = places[i + 1] ?? Infinity, q = steps[j + 1] ?? Infinity, both = Math.abs(p - q) < 1e-9;
      const ni = both || p < q ? i + 1 : i, nj = both || q < p ? j + 1 : j;
      quads.push([short[i], short[ni], lines[1][nj], lines[1][j]]);
      [i, j] = [ni, nj];
    }
    for (let k = 1; k < ACROSS; k++) for (let j = 1; j < long.length; j++) quads.push([lines[k][j - 1], lines[k][j], lines[k + 1][j], lines[k + 1][j - 1]]);
    return quads;
  }

  private nearest(from: readonly number[], line: readonly number[], places: readonly number[]): number[] {
    let last = 0;
    return from.map((v, i) => {
      if (i === from.length - 1) return 1;
      if (i === 0) return 0;
      const { p } = this.at(v);
      let best = Infinity, place = last;
      for (let k = 1; k < line.length; k++) {
        const a = this.at(line[k - 1]).p, b = this.at(line[k]).p, ab = subtract(b, a);
        const u = Math.max(0, Math.min(1, dot(subtract(p, a), ab) / (dot(ab, ab) || 1))), away = Math.hypot(...subtract(p, mix(a, b, u)));
        const at = places[k - 1] + (places[k] - places[k - 1]) * u;
        if (away < best - 1e-9 && at >= last) [best, place] = [away, at];
      }
      return last = place;
    });
  }

  /** How far along a line each of its vertices is, from 0 to 1. */
  private fractions(line: readonly number[]): number[] {
    const lengths = [0];
    for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...subtract(this.at(line[i]).p, this.at(line[i - 1]).p)));
    return lengths.map((l, i) => i === line.length - 1 ? 1 : l / lengths.at(-1)!);
  }

  private along(line: readonly number[], places: readonly number[], t: number): Point {
    if (line.length === 1) return this.at(line[0]);
    const i = Math.max(1, places.findIndex((p) => p >= t - 1e-12)), u = (t - places[i - 1]) / (places[i] - places[i - 1] || 1);
    const a = this.at(line[i - 1]), b = this.at(line[i]);
    return { p: mix(a.p, b.p, u), n: unit(mix(a.n, b.n, u)) };
  }

  move(i: number, { p, n }: Point) {
    for (let k = 0; k < 3; k++) [this.positions[3 * i + k], this.normals[3 * i + k]] = [p[k], n[k]];
  }

  /** Spread the points from `first` to `end` evenly among their neighbors. */
  spread(first: number, end: number, onto: (p: Vec3) => Point) {
    const near = new Map<number, Set<number>>();
    for (let i = 0; i < this.indices.length; i += 3) {
      const triangle = this.indices.slice(i, i + 3);
      for (const v of triangle) if (v >= first && v < end) near.set(v, new Set([...near.get(v) ?? [], ...triangle].filter((u) => u !== v)));
    }
    for (let round = 0; round < SPREADING; round++) for (const [v, around] of near) this.move(v, onto(centroid([...around].map((u) => this.at(u).p))));
  }

  turned(turn: (v: Vec3) => Vec3): Builder {
    const other = new Builder();
    for (let i = 0; i < this.count; i++) other.add({ p: turn(this.at(i).p), n: turn(this.at(i).n) });
    other.indices.push(...this.indices);
    return other;
  }

  get count() { return this.positions.length / 3; }

  /** Even out the triangles from index `first` on, and drop those before it. */
  evenOut(middle: (a: Point, b: Point) => Point, first = 0) {
    const points = Array.from({ length: this.positions.length / 3 }, (_, i) => this.at(i));
    const triangles: [number, number, number][] = [];
    for (let i = first; i < this.indices.length; i += 3) triangles.push([this.indices[i], this.indices[i + 1], this.indices[i + 2]]);
    const made = evenOut(points, triangles, middle);
    // Keep only the points still used.
    const used = new Map<number, number>();
    this.positions.length = this.normals.length = this.indices.length = 0;
    for (const v of made.flat()) {
      if (!used.has(v)) used.set(v, this.add(points[v]));
      this.indices.push(used.get(v)!);
    }
  }

  /** The mesh's open edges as loops, each going the way that closes it. */
  openLoops(): number[][] {
    const open = new Map<string, [number, number]>();
    for (let i = 0; i < this.indices.length; i += 3) for (const [j, k] of [[0, 1], [1, 2], [2, 0]]) {
      const a = this.indices[i + j], b = this.indices[i + k], key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!open.delete(key)) open.set(key, [a, b]);
    }
    const after = new Map([...open.values()].map(([a, b]) => [b, a])), loops: number[][] = [];
    if (after.size !== open.size) throw new Error("a curved piece's holes touch");
    while (after.size) {
      const loop: number[] = [];
      let v = after.keys().next().value!;
      while (after.has(v)) {
        loop.push(v);
        const next = after.get(v)!;
        after.delete(v);
        v = next;
      }
      loops.push(loop);
    }
    return loops;
  }

  geometry(THREE: typeof Three): Three.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.indices);
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    return geo;
  }
}

/** Moves a point onto a surface, `sink` under it. */
const onSurface = (at: Surface, sink: number) => (from: Vec3): Point => {
  const p = solve([{ at, by: sink }], from, [[0, 0]]);
  if (!p) throw new Error("a curved piece's surface could not be followed");
  return { p, n: at(p).n };
};

const SAMPLES: readonly Vec3[] = [[0, 0, 0], [0.31, 0.17, -0.23], [-0.11, 0.37, 0.29], [0.23, -0.41, 0.07]];

type ShapeBuild = (THREE: typeof Three, piece: CurvedPiece, look: PieceLook, face: number) => Builder;

/** Steps in a unit of a stored shape's positions and of its normals. */
const POSITION_STEPS = 40000, NORMAL_STEPS = 32767;

/** A mesh as text: its vertex count, positions, normals and corners, each number two bytes. */
function pack({ positions, normals, indices, count }: Builder): string {
  const whole = (values: readonly number[], steps: number) => values.map((v) => {
    const n = Math.round(v * steps);
    if (Math.abs(n) > 32767) throw new Error("a curved piece is too big to store");
    return n;
  });
  const numbers = Uint16Array.from([count, ...whole(positions, POSITION_STEPS), ...whole(normals, NORMAL_STEPS), ...indices]);
  const bytes = new Uint8Array(numbers.buffer);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function unpack(stored: string): Builder {
  const { buffer } = Uint8Array.from(atob(stored), (c) => c.charCodeAt(0));
  const [count] = new Uint16Array(buffer, 0, 1), mesh = new Builder();
  for (const v of new Int16Array(buffer, 2, 3 * count)) mesh.positions.push(v / POSITION_STEPS);
  for (const v of new Int16Array(buffer, 2 + 6 * count, 3 * count)) mesh.normals.push(v / NORMAL_STEPS);
  for (const v of new Uint16Array(buffer, 2 + 12 * count)) mesh.indices.push(v);
  return mesh;
}

/** How far a flat-view tile stops inside its face's edges, on every puzzle, leaving the dark lines between tiles. */
export const FLAT_TILE_INSET = 0.04;
/**
 * The flat view's looks for a curved piece: colored tiles, and the dark backing behind them,
 * which covers every face to its edges. Neither shows any rounding, so both need far fewer
 * triangles than the 3D view's body. (A tile's inset comes off its corners' rounding.) The
 * backing goes slightly past the cuts, so no light shows between neighboring pieces.
 */
const FLAT_TILE_LOOK: Partial<PieceLook> = { radius: 0.002, ridgeRadius: 0.002, cornerRadius: FLAT_TILE_INSET + 0.02, pointRadius: undefined, stickerInset: FLAT_TILE_INSET };
const FLAT_BACK_LOOK: Partial<PieceLook> = { gap: -0.006, radius: 0.002, ridgeRadius: 0.002, cornerRadius: 0.002, pointRadius: undefined, stickerInset: 0 };
/** One object per puzzle's look, since shapes are shared between pieces with the same look. */
const flatLooks = new WeakMap<PieceLook, { tile: PieceLook; back: PieceLook }>();
function flatLook(look: PieceLook) {
  if (!flatLooks.has(look)) flatLooks.set(look, { tile: { ...look, ...FLAT_TILE_LOOK }, back: { ...look, ...FLAT_BACK_LOOK } });
  return flatLooks.get(look)!;
}

type CurvedPuzzle = { id: string; pieceLook: PieceLook; flatView?: object | null; pieces: readonly { id: number; curved?: CurvedPiece }[] };
/** Each look a puzzle's curved pieces are drawn in, by the name its shapes are stored under. */
const looksOf = (puzzle: CurvedPuzzle): [string, PieceLook][] => [["", puzzle.pieceLook],
  ...(puzzle.flatView ? Object.entries(flatLook(puzzle.pieceLook)).map(([name, look]): [string, PieceLook] => [` ${name}`, look]) : [])];
const shapeKey = (puzzle: CurvedPuzzle, piece: number, face: number, look = "") => `${puzzle.id} ${piece} ${face}${look}`;
/** Finds a shape made ahead of time, if there is one for this look. */
let storedShape = (_piece: CurvedPiece, _look: PieceLook, _face: number): string | undefined => undefined;

/** Every shape the puzzles' curved pieces need, for the page to be built with: making them takes a second or more. */
export function shapesToStore(THREE: typeof Three, puzzles: readonly CurvedPuzzle[]): Record<string, string> {
  const shapes: Record<string, string> = {};
  for (const puzzle of puzzles) for (const [name, drawn] of looksOf(puzzle)) {
    const store = (build: ShapeBuild) => sharedByShape((_, piece, look, face) => {
      const mesh = build(THREE, piece, look, face);
      shapes[shapeKey(puzzle, puzzle.pieces.find(({ curved }) => curved === piece)!.id, face, name)] = pack(mesh);
      return mesh;
    });
    const body = store(buildBody), sticker = store(buildSticker);
    for (const { curved } of puzzle.pieces) if (curved) {
      if (!name) body(THREE, curved, drawn); // the flat view draws a piece's faces alone
      curved.surfaces.forEach((surface, face) => { if (surface.sticker !== null || name === " back") sticker(THREE, curved, drawn, face); });
    }
  }
  return shapes;
}

/** Take shapes from `shapesToStore`'s. Any it lacks are made when they are needed. */
export function useStoredShapes(puzzles: readonly CurvedPuzzle[], shapes: Readonly<Record<string, string>>) {
  const owners = new Map(puzzles.flatMap((puzzle) => puzzle.pieces.flatMap(({ id, curved }) => curved ? [[curved, { puzzle, id }] as const] : [])));
  storedShape = (piece, look, face) => {
    const owner = owners.get(piece);
    const name = owner && looksOf(owner.puzzle).find(([, own]) => JSON.stringify(look) === JSON.stringify(own))?.[0];
    return name === undefined ? undefined : shapes[shapeKey(owner!.puzzle, owner!.id, face, name)];
  };
}

/** Makes each shape once: a piece that is an earlier one turned gets that one's mesh, turned. */
function sharedByShape(build: ShapeBuild) {
  const made = new Map<PieceLook, { piece: CurvedPiece; face: number; mesh: Builder }[]>();
  return (THREE: typeof Three, piece: CurvedPiece, look: PieceLook, face = -1): Builder => {
    if (!made.has(look)) made.set(look, []);
    const same = (one: CurvedPiece["surfaces"][number], other: CurvedPiece["surfaces"][number], turn: (p: Vec3) => Vec3) =>
      (one.sticker === null) === (other.sticker === null) && SAMPLES.every((p) => Math.abs(one.at(p).d - other.at(turn(p)).d) < 1e-9);
    for (const earlier of made.get(look)!) for (const rotation of ROTATIONS) {
      const turn = (p: Vec3) => matVec(rotation, p), { surfaces } = piece;
      if (surfaces.length === earlier.piece.surfaces.length && (face < 0 || same(earlier.piece.surfaces[earlier.face], surfaces[face], turn))
        && earlier.piece.surfaces.every((one) => surfaces.some((other) => same(one, other, turn)))) return earlier.mesh.turned(turn);
    }
    const mesh = build(THREE, piece, look, face);
    made.get(look)!.push({ piece, face, mesh });
    return mesh;
  };
}

export function curvedBody(THREE: typeof Three, piece: CurvedPiece, look: PieceLook): Three.BufferGeometry {
  return bodyMesh(THREE, piece, look).geometry(THREE);
}

const buildBody: ShapeBuild = (THREE, piece, look) => {
  const mesh = new Builder(), sides = new Map<string, number[]>(), faceAt = new Map<number, number>();
  const cut = (face: number) => piece.surfaces[face].sticker === null;
  const flat = (rim: readonly number[]) => mesh.flat(rim, THREE.ShapeUtils, (x, y) => new THREE.Vector2(x, y));
  const outlines = piece.surfaces.map((_, face) => {
    const outline = faceOutline(piece, face, look, 0), rim = outline.points.map((point) => mesh.add(point));
    for (const i of rim) faceAt.set(i, face);
    for (const [next, side] of outline.sides) sides.set(`${face},${next}`, side.map((i) => rim[i]));
    // Only a border of a stickered face is plastic: the sticker covers the rest.
    return { rim, inner: cut(face) ? null : faceOutline(piece, face, look, look.stickerInset + OVERLAP).points.map((point) => mesh.add(point)) };
  });
  // These stand in for the cuts and the covered parts until the rest is evened out.
  for (const { rim, inner } of outlines) mesh.fan(inner ?? rim);
  const rest = mesh.indices.length, onto = ontoPiece(piece, look);
  for (const { rim, inner } of outlines) if (inner) mesh.band(rim, inner);
  const rolls = mesh.count;
  for (const [key, near] of sides) {
    const [f, g] = key.split(",").map(Number);
    const far = sides.get(`${g},${f}`);
    if (f < g && far) mesh.sheet(near.map((from, s) => mesh.arc(from, far[ALONG - s])));
  }
  const corners = mesh.count;
  for (let i = rolls; i < corners; i++) mesh.move(i, onto(mesh.at(i).p));
  mesh.fillHoles(faceAt, cut);
  mesh.spread(corners, mesh.count, onto);
  mesh.evenOut((a, b) => onto(onArc(a, b, 0.5).p), rest);
  // What is left open is the cuts, and under each sticker a hole that stays.
  for (const loop of mesh.openLoops())
    if (piece.surfaces.some(({ at }, face) => cut(face) && loop.every((i) => Math.abs(at(mesh.at(i).p).d + look.gap) < 1e-6))) flat(loop);
  return mesh;
};

const buildSticker: ShapeBuild = (THREE, piece, look, face) => {
  const mesh = new Builder(), { points, sides } = faceOutline(piece, face, look, look.stickerInset);
  if (points.every(({ n }) => dot(n, points[0].n) > 1 - 1e-9)) {
    // A flat one needs only its corners' points.
    const turns = points.filter(({ p }, i) => {
      const a = subtract(p, points.at(i - 1)!.p), b = subtract(points[(i + 1) % points.length].p, p);
      return Math.hypot(...cross(a, b)) > 1e-3 * Math.hypot(...a) * Math.hypot(...b);
    });
    mesh.flat(turns.map((point) => mesh.add(point)), THREE.ShapeUtils, (x, y) => new THREE.Vector2(x, y));
    mesh.lip();
    return mesh;
  }
  mesh.face(points.map((point) => mesh.add(point)), sides.size, onSurface(piece.surfaces[face].at, 0));
  mesh.evenOut((a, b) => onArc(a, b, 0.5));
  mesh.lip();
  return mesh;
};

const storedOr = (build: ShapeBuild): ShapeBuild => (THREE, piece, look, face) => {
  const stored = storedShape(piece, look, face);
  return stored === undefined ? build(THREE, piece, look, face) : unpack(stored);
};
const bodyMesh = sharedByShape(storedOr(buildBody)), stickerMesh = sharedByShape(storedOr(buildSticker));

/** A sticker lying on a curved face. Its frame, and the flat outline reflections use, are the flat stand-in's. */
export function curvedSticker(THREE: typeof Three, piece: CurvedPiece, face: ShapeFace, look: PieceLook) {
  const flat = polygonSticker(THREE, face, look.radius, look.stickerInset, look.stickerRadius);
  const own = piece.surfaces.findIndex((s) => s.sticker === face.sticker!.index);
  const geometry = stickerMesh(THREE, piece, look, own).geometry(THREE);
  const position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
  const toLocal = flat.rotation.clone().invert(), p = new THREE.Vector3(), n = new THREE.Vector3();
  const uvs: number[] = [];
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i);
    p.fromBufferAttribute(position, i).addScaledVector(n, LIFT).sub(flat.position).applyQuaternion(toLocal);
    n.applyQuaternion(toLocal);
    position.setXYZ(i, p.x, p.y, p.z);
    normal.setXYZ(i, n.x, n.y, n.z);
    uvs.push(p.x, p.y);
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.userData.reflectionOutline = flat.geometry;
  return { geometry, position: flat.position, rotation: flat.rotation };
}

/** A flat-view tile on a curved face. It has no lip, which would show as a thin line past the edge of a tile seen edge-on. */
export function curvedTile(THREE: typeof Three, piece: CurvedPiece, face: ShapeFace, look: PieceLook) {
  const own = piece.surfaces.findIndex((s) => s.sticker === face.sticker!.index), { tile } = flatLook(look);
  const made = curvedSticker(THREE, piece, face, tile);
  made.geometry.setIndex(stickerMesh(THREE, piece, tile, own).withoutLip().indices);
  return made;
}

/** How far the middle of the flat view's backing is sunk into the piece: the tiles' triangles follow a curve differently, so any closer it shows through them. */
const FLAT_BACK_SUNK = 0.02;
/** The flat view's dark backing for a curved piece: all of its faces, to their edges, which stay in place so that neighboring faces meet. */
export function curvedBacking(THREE: typeof Three, piece: CurvedPiece, look: PieceLook): Three.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  piece.surfaces.forEach((_, face) => {
    const mesh = stickerMesh(THREE, piece, flatLook(look).back, face), from = positions.length / 3;
    const { indices: own, edge } = mesh.withoutLip();
    mesh.positions.forEach((v, i) => positions.push(edge.has(Math.floor(i / 3)) ? v : v - FLAT_BACK_SUNK * mesh.normals[i]));
    normals.push(...mesh.normals);
    for (const i of own) indices.push(from + i);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // Its plain material doesn't read them, but a shape without them would need a shader of its own.
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}
