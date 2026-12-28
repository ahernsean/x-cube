// Evens out a triangle mesh: no long, thin triangles, and none folded over.
import type { Vec3 } from "../core/geometry.ts";
import { cross, dot, subtract } from "../core/polyhedron.ts";

export interface MeshPoint { p: Vec3; n: Vec3 }
type Triangle = readonly [number, number, number];

/** The most a triangle's longest side should be, in multiples of its height over that side. */
export const MAX_ASPECT = 4;
/** The most two merged points' normals may differ, and a triangle's from its corners', as cosines. */
const MERGE = Math.cos(0.5), FACING = Math.cos(0.7);
/** How far a merge may move the surface, where a piece is 1 wide: little at first, and more for what is still bad after that. */
const STRAYS = [0.001, 0.002, 0.004, 0.008, 0.016];
/** The most the shading halfway along a new edge may be off the surface's own there (radians), unless it was already: more shows as a nick. */
const BEND = 0.06;
/** The most an edge may cut inside the surface when points are thinned out, where a piece is 1 wide, and turn along it (as a cosine). */
const SAG = 0.0008, TURN = Math.cos(0.55);
/** Badness past this means a triangle turned away from its shading. */
const TURNED = 100;
const ROUNDS = 20;
/** A merge can leave the worst triangle this much worse: a run of thin triangles needs several before any improves. */
const EASE = 1.6;

/** A triangle's longest side over its height, made worse where it doesn't face the way its corners do. */
function badness(A: MeshPoint, B: MeshPoint, C: MeshPoint): number {
  const ab = subtract(B.p, A.p), ac = subtract(C.p, A.p), bc = subtract(C.p, B.p), normal = cross(ab, ac), twice = Math.hypot(...normal);
  if (twice < 1e-12) return 1e6;
  const n: Vec3 = [A.n[0] + B.n[0] + C.n[0], A.n[1] + B.n[1] + C.n[1], A.n[2] + B.n[2] + C.n[2]];
  const facing = dot(normal, n) / (twice * Math.hypot(...n)), aspect = Math.max(dot(ab, ab), dot(ac, ac), dot(bc, bc)) / twice;
  return facing > FACING ? aspect : aspect + TURNED * (1 + FACING - facing);
}

/** How far a point is from a triangle. */
function distance(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const normal = cross(subtract(b, a), subtract(c, a)), length = Math.hypot(...normal);
  const inside = length > 1e-12 && ([[a, b], [b, c], [c, a]] as const).every(([u, v]) => dot(cross(subtract(v, u), subtract(p, u)), normal) >= 0);
  if (inside) return Math.abs(dot(subtract(p, a), normal)) / length;
  return Math.min(...([[a, b], [b, c], [c, a]] as const).map(([u, v]) => {
    const along = subtract(v, u), t = Math.max(0, Math.min(1, dot(subtract(p, u), along) / (dot(along, along) || 1)));
    return Math.hypot(...subtract(p, [u[0] + along[0] * t, u[1] + along[1] * t, u[2] + along[2] * t]));
  }));
}

/**
 * Improve a mesh by flipping, merging and splitting the edges of its bad triangles, each
 * step only where the worst triangle around it gets better. `middle` gives the point of the
 * surface halfway between two others. An open edge stays on its line, but its points can
 * merge or grow. Then points are merged wherever the surface is flat enough to do without
 * them. Adds to `points`, and returns the new triangles.
 */
export function evenOut(points: MeshPoint[], from: readonly Triangle[], middle: (a: MeshPoint, b: MeshPoint) => MeshPoint): Triangle[] {
  const triangles = new Map<number, Triangle>(), around = new Map<number, Set<number>>();
  /** When a triangle at each point last came or went, counted in triangles. */
  const touched: number[] = [];
  let nextId = 0, clock = 0;
  const add = (t: Triangle) => {
    clock++;
    triangles.set(nextId, t);
    for (const v of t) {
      touched[v] = clock;
      around.has(v) ? around.get(v)!.add(nextId) : around.set(v, new Set([nextId]));
    }
    return nextId++;
  };
  const remove = (id: number) => {
    clock++;
    for (const v of triangles.get(id)!) {
      touched[v] = clock;
      around.get(v)!.delete(id);
    }
    triangles.delete(id);
  };
  for (const t of from) add(t);
  const bad = ([a, b, c]: Triangle) => badness(points[a], points[b], points[c]);
  const worst = (list: readonly Triangle[]) => list.reduce((most, t) => Math.max(most, bad(t)), 0);
  const onEdge = (a: number, b: number) => [...around.get(a)!].filter((id) => around.get(b)!.has(id));
  const isOpen = (v: number) => {
    const once = new Set<number>();
    for (const id of around.get(v)!) for (const u of triangles.get(id)!) if (u !== v && !once.delete(u)) once.add(u);
    return once.size > 0;
  };
  const others = (v: number) => {
    const found = new Set<number>();
    for (const id of around.get(v)!) for (const u of triangles.get(id)!) if (u !== v) found.add(u);
    return found;
  };

  const edge = (a: number, b: number) => Math.min(a, b) * 2 ** 26 + Math.max(a, b);
  const halves = new Map<number, MeshPoint>();
  /** The point of the surface halfway between two of `points`, worked out once. */
  const half = (a: number, b: number): MeshPoint => {
    const key = edge(a, b), known = halves.get(key);
    if (known) return known;
    const made = middle(points[a], points[b]);
    halves.set(key, made);
    return made;
  };

  let stray = 0;
  /** Whether losing a point for these triangles leaves it, or the middle of an edge it had, too far off them. */
  const strays = (lose: number, made: readonly Triangle[]) => [points[lose].p, ...[...others(lose)].map((v) => half(lose, v).p)]
    .some((p) => made.every(([a, b, c]) => distance(p, points[a].p, points[b].p, points[c].p) > stray));

  const bends = new Map<number, number>();
  /** How far off the surface's shading is halfway along an edge. */
  const bend = (a: number, b: number): number => {
    const key = edge(a, b);
    if (!bends.has(key)) {
      const A = points[a].n, B = points[b].n, n: Vec3 = [A[0] + B[0], A[1] + B[1], A[2] + B[2]], m = half(a, b).n;
      bends.set(key, Math.acos(Math.min(1, dot(n, m) / (Math.hypot(...n) * Math.hypot(...m)))));
    }
    return bends.get(key)!;
  };
  const bent = (list: readonly Triangle[]) => list.reduce((most, [a, b, c]) => Math.max(most, bend(a, b), bend(b, c), bend(c, a)), 0);

  interface Change { gone: number[]; made: Triangle[]; point?: MeshPoint; after: number }
  /** Replacements for the triangles beside edge a-b, with how bad the worst would be. */
  const changes = (a: number, b: number): Change[] => {
    const beside = onEdge(a, b), found: Change[] = [];
    const propose = (gone: number[], made: Triangle[], point?: MeshPoint, lose?: number) => {
      if (point) points.push(point);
      const after = worst(made), before = worst(gone.map((id) => triangles.get(id)!));
      if (point) points.pop();
      if (after < before * (made.length < gone.length ? EASE : 0.98) && (lose === undefined || !strays(lose, made))
        && (point || before > TURNED || bent(made) <= Math.max(BEND, bent(gone.map((id) => triangles.get(id)!))))) found.push({ gone, made, point, after });
    };
    const swap = (t: Triangle, v: number, to: number) => t.map((u) => u === v ? to : u) as unknown as Triangle;
    if (beside.length === 2) {
      const [s, t] = beside.map((id) => triangles.get(id)!), c = s.find((v) => v !== a && v !== b)!, d = t.find((v) => v !== a && v !== b)!;
      if (c !== d && !onEdge(c, d).length) propose(beside, [swap(s, a, d), swap(s, b, d)]);
    }
    propose(beside, beside.flatMap((id) => [swap(triangles.get(id)!, a, points.length), swap(triangles.get(id)!, b, points.length)]), middle(points[a], points[b]));
    // A merge can't pinch the mesh: the two may share only the neighbors across their edge.
    if (dot(points[a].n, points[b].n) > MERGE) {
      const near = others(a), shared = [...others(b)].filter((v) => near.has(v)).length;
      if (shared === beside.length) for (const [lose, keep] of [[a, b], [b, a]]) {
        if (isOpen(lose) && beside.length === 2) continue;
        const gone = [...around.get(lose)!], open = isOpen(lose);
        // An open line keeps its corners and curves.
        if (open) {
          const ends = [...others(lose)].filter((v) => onEdge(lose, v).length === 1);
          const [p, q] = ends.map((v) => subtract(points[v].p, points[lose].p));
          if (ends.length !== 2 || dot(p, q) > -0.985 * Math.hypot(...p) * Math.hypot(...q)) continue;
        }
        propose(gone, gone.filter((id) => !beside.includes(id)).map((id) => swap(triangles.get(id)!, lose, keep)), undefined, lose);
      }
    }
    return found;
  };

  for (stray of STRAYS) {
    /** The triangles nothing could improve, and when. Until something near one changes, nothing can. */
    const stuck = new Map<number, number>();
    const isStuck = (id: number, t: Triangle) => stuck.has(id) && t.every((v) => [v, ...others(v)].every((u) => touched[u] <= stuck.get(id)!));
    for (let round = 0; round < ROUNDS; round++) {
      const queue = [...triangles].map(([id, t]) => [id, bad(t)] as const).filter(([, q]) => q > MAX_ASPECT).sort((s, t) => t[1] - s[1]);
      let changed = false;
      for (const [id] of queue) {
        const t = triangles.get(id);
        if (!t || isStuck(id, t)) continue;
        const best = [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]].flatMap(([a, b]) => changes(a, b))
          .reduce<Change | null>((least, change) => !least || change.after < least.after ? change : least, null);
        if (!best) {
          stuck.set(id, clock);
          continue;
        }
        if (best.point) points.push(best.point);
        best.gone.forEach(remove);
        best.made.forEach(add);
        changed = true;
      }
      if (!changed) break;
    }
  }

  // Thin out: the triangles left are as large as the surface's curvature allows.
  const across = (a: number, b: number) => subtract(points[a].p, points[b].p);
  const follows = (a: number, b: number) => {
    if (dot(points[a].n, points[b].n) <= TURN) return false;
    const m = half(a, b).p, A = points[a].p, B = points[b].p;
    return Math.hypot(m[0] - (A[0] + B[0]) / 2, m[1] - (A[1] + B[1]) / 2, m[2] - (A[2] + B[2]) / 2) < SAG && bend(a, b) < BEND;
  };
  /** The points an open edge now runs past. */
  const passed = new Map<number, number[]>();
  /** The points near the last changes: elsewhere, what couldn't be merged still can't. */
  let moved = new Set(around.keys());
  const thin = (lose: number, keep: number): boolean => {
    const beside = onEdge(lose, keep);
    if (!beside.length || dot(points[lose].n, points[keep].n) <= TURN) return false;
    const near = others(lose), open = isOpen(lose);
    if (open && beside.length === 2 || [...others(keep)].filter((v) => near.has(v)).length !== beside.length) return false;
    let line: number[] = [], end = -1;
    if (open) {
      end = [...near].find((v) => v !== keep && onEdge(lose, v).length === 1)!;
      line = [lose, ...passed.get(edge(lose, keep)) ?? [], ...passed.get(edge(lose, end)) ?? []];
      const A = points[keep].p, along = across(end, keep), length = Math.hypot(...along);
      if (line.some((v) => Math.hypot(...cross(subtract(points[v].p, A), along)) > SAG * length)) return false;
    }
    const gone = [...around.get(lose)!], made = gone.filter((id) => !beside.includes(id))
      .map((id) => triangles.get(id)!.map((u) => u === lose ? keep : u) as unknown as Triangle);
    if (!made.length || worst(made) > MAX_ASPECT) return false;
    stray = SAG;
    if (strays(lose, made) || ![...near].every((v) => v === keep || v === end || follows(keep, v))) return false;
    gone.forEach(remove);
    made.forEach(add);
    for (const v of near) moved.add(v);
    if (open) passed.set(edge(keep, end), line);
    return true;
  };
  while (moved.size) {
    const near = moved, edges = new Map<number, readonly [number, number]>();
    moved = new Set();
    for (const [a, b, c] of triangles.values()) for (const [u, v] of [[a, b], [b, c], [c, a]] as const)
      if (near.has(u) || near.has(v)) edges.set(edge(u, v), [u, v]);
    const byLength = [...edges.values()].map((pair) => ({ pair, length: Math.hypot(...across(...pair)) })).sort((s, t) => s.length - t.length);
    for (const { pair: [a, b] } of byLength) if (!thin(a, b)) thin(b, a);
  }
  return [...triangles.values()];
}
