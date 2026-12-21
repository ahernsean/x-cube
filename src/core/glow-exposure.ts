import { ROTATIONS, matVec, type Vec3 } from "./geometry.ts";
import { dot } from "./polyhedron.ts";
import type { State } from "./puzzle.ts";

interface Plane { normal: Vec3; offset: number }
interface Solid { id: number; center: Vec3; radius: number; planes: Plane[] }
export type ExposureRange = readonly [number, number];
export interface ExposureSample { face: number; point: Vec3; end?: Vec3 }
export type ExposureSamples = readonly (readonly ExposureSample[])[];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, t: number): Vec3 => [a[0] * t, a[1] * t, a[2] * t];
function interior(st: State): Solid | undefined {
  const faces = st.puzzle.grid?.interiorFaces ?? [];
  if (!faces.length) return undefined;
  return { id: -1, center: [0, 0, 0],
    radius: Math.max(...faces.flatMap((f) => f.vertices.map((v) => Math.hypot(...v)))),
    planes: faces.map((face) => ({ normal: face.normal, offset: dot(face.normal, face.vertices[0]) })) };
}

type Segment = { start: Vec3; delta: Vec3; middle: Vec3; halfLength: number };
const segment = (start: Vec3, end: Vec3): Segment => {
  const delta: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  return { start, delta, middle: plus(start, scale(delta, .5)), halfLength: Math.hypot(...delta) / 2 };
};

/** The portion of a sample segment inside one convex solid. */
function insideRange(line: Segment, solid: Solid): ExposureRange | undefined {
  const dx = line.middle[0] - solid.center[0], dy = line.middle[1] - solid.center[1], dz = line.middle[2] - solid.center[2];
  const reach = solid.radius + line.halfLength + 1e-8;
  if (dx * dx + dy * dy + dz * dz > reach * reach) return undefined;
  let lo = 0, hi = 1;
  for (const { normal, offset } of solid.planes) {
    const a = dot(normal, line.start) - offset - 1e-8, delta = dot(normal, line.delta);
    if (Math.abs(delta) < 1e-12) { if (a > 0) return undefined; continue; }
    const t = -a / delta;
    if (delta > 0) hi = Math.min(hi, t); else lo = Math.max(lo, t);
    if (hi <= lo) return undefined;
  }
  return [Math.max(0, lo), Math.min(1, hi)];
}

/** Complement the union of the covered intervals. */
function uncovered(covered: ExposureRange[]): ExposureRange[] {
  covered.sort((a, b) => a[0] - b[0]);
  const open: ExposureRange[] = [];
  let at = 0;
  for (const [lo, hi] of covered) {
    if (lo > at + 1e-7) open.push([at, lo]);
    at = Math.max(at, hi);
  }
  if (at < 1 - 1e-7) open.push([at, 1]);
  return open;
}

/** Uncovered portions of points or segments just outside the supporting face, at rest. */
export function exposedRanges(st: State, samples: ExposureSamples): ExposureRange[][][] {
  return rangesAtRest(st, samples);
}

/** A placement draft may show the same piece in two slots, each with its own exposure. */
export function exposedRangesBySlot(st: State, samples: ExposureSamples, slots: Iterable<number>): ExposureRange[][][] {
  return rangesAtRest(st, samples, slots, true);
}

function rangesAtRest(st: State, samples: ExposureSamples, slots: Iterable<number> = st.occ.keys(), bySlot = false): ExposureRange[][][] {
  const solids: Solid[] = [];
  for (let slot = 0; slot < st.puzzle.numSlots; slot++) {
    const id = st.occ[slot];
    if (id < 0) continue;
    const center = st.puzzle.slotPos[slot], rotation = ROTATIONS[st.ori[slot]], faces = st.puzzle.pieces[id].faces;
    const planes = faces.map((f) => { const normal = matVec(rotation, f.normal); return { normal, offset: dot(f.normal, f.vertices[0]) + dot(normal, center) }; });
    const radius = Math.max(...faces.flatMap((f) => f.vertices.map((v) => Math.hypot(...v))));
    solids.push({ id: slot, center, radius, planes });
  }
  const core = interior(st);
  if (core) solids.push(core);
  const result: ExposureRange[][][] = [];
  for (const slot of slots) {
    const id = st.occ[slot];
    if (id < 0) continue;
    const center = st.puzzle.slotPos[slot], rotation = ROTATIONS[st.ori[slot]];
    result[bySlot ? slot : id] = samples[id].map((sample) => {
      const face = st.puzzle.pieces[id].faces[sample.face];
      const world = (point: Vec3) => plus(center, matVec(rotation, plus(point, scale(face.normal, .001))));
      const line = segment(world(sample.point), world(sample.end ?? sample.point)), covered: ExposureRange[] = [];
      for (const solid of solids) if (solid.id !== slot) { const range = insideRange(line, solid); if (range) covered.push(range); }
      return uncovered(covered);
    });
  }
  return result;
}
