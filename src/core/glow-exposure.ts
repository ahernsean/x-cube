import { ROTATIONS, matVec, type Vec3 } from "./geometry.ts";
import { centroid, dot } from "./polyhedron.ts";
import type { State } from "./puzzle.ts";

interface Plane { normal: Vec3; offset: number }
interface Solid { id: number; center: Vec3; radius: number; planes: Plane[] }
type MovingSolid = Solid & { moving: boolean };
export type ExposureRange = readonly [number, number];
interface Contact { center: Vec3; other: Vec3; moving: boolean; range: ExposureRange }
type Motion = { def: number; angle: number };
export interface ExposureSample { face: number; point: Vec3; end?: Vec3 }
export type ExposureSamples = readonly (readonly ExposureSample[])[];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, t: number): Vec3 => [a[0] * t, a[1] * t, a[2] * t];
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function turn(v: Vec3, axis: number, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle), [x, y, z] = v;
  return axis === 0 ? [x, c * y - s * z, s * y + c * z] : axis === 1 ? [c * x + s * z, y, -s * x + c * z] : [c * x - s * y, s * x + c * y, z];
}
function interior(st: State, axis = 0, angle = 0, moving = false): MovingSolid | undefined {
  const faces = st.puzzle.interiorFaces;
  if (!faces.length) return undefined;
  return { id: moving ? -2 : -1, center: [0, 0, 0], moving,
    radius: Math.max(...faces.flatMap((f) => f.vertices.map((v) => Math.hypot(...v)))),
    planes: faces.map((face) => ({ normal: turn(face.normal, axis, angle), offset: dot(face.normal, face.vertices[0]) })) };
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

const faceSamples = new WeakMap<State["puzzle"], ExposureSamples>();
/** Faces whose sample point just beyond the piece is outside every other solid. */
export function exposedFaces(st: State, motion?: Motion): boolean[][] {
  let samples = faceSamples.get(st.puzzle);
  if (!samples) {
    samples = st.puzzle.pieces.map((piece) => piece.faces.map((face, index) => ({ face: index, point: centroid(face.vertices) })));
    faceSamples.set(st.puzzle, samples);
  }
  return exposedSamples(st, samples, motion);
}

/** Whether each face sample has any uncovered portion. */
export function exposedSamples(st: State, samples: ExposureSamples, motion?: Motion): boolean[][] {
  return exposedRanges(st, samples, motion).map((list) => list?.map((ranges) => ranges.length > 0));
}

/** Uncovered portions of points or segments just outside the supporting face. */
export function exposedRanges(st: State, samples: ExposureSamples, motion?: Motion): ExposureRange[][][] {
  return motion ? rangesDuringTurn(st, samples, motion) : rangesAtRest(st, samples);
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

const cached = new WeakMap<State, { key: string; samples: ExposureSamples; moves: Map<number, Contact[][][]> }>();
/**
 * Find covered segments from convex half-spaces at each alignment of the two groups.
 * The turn engine's orientations are quarter turns. A contact lasts only while the other
 * solid's center remains within .1 of its aligned position in this piece's frame.
 */
function alignedContacts(st: State, samples: ExposureSamples, def: number): Contact[][][] {
  const key = `${st.occ.join(",")}/${st.ori.join(",")}`;
  let cache = cached.get(st);
  if (!cache || cache.key !== key || cache.samples !== samples) { cache = { key, samples, moves: new Map() }; cached.set(st, cache); }
  const prior = cache.moves.get(def);
  if (prior) return prior;
  const move = st.puzzle.moves[def], moving = new Set(move.slots), contacts: Contact[][][] = [];
  const slots = Array.from({ length: st.puzzle.numSlots }, (_, i) => i).filter((s) => st.occ[s] >= 0);
  for (const s of slots) contacts[st.occ[s]] = samples[st.occ[s]].map(() => []);
  for (const angle of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const tf = (slot: number, v: Vec3): Vec3 => moving.has(slot) ? turn(v, move.axis, angle) : v;
    const solids: MovingSolid[] = slots.map((slot) => {
      const id = st.occ[slot], rotation = ROTATIONS[st.ori[slot]], center = tf(slot, st.puzzle.slotPos[slot]);
      const faces = st.puzzle.pieces[id].faces;
      return { id, center, moving: moving.has(slot), radius: Math.max(...faces.flatMap((f) => f.vertices.map((v) => Math.hypot(...v)))),
        planes: faces.map((f) => { const normal = tf(slot, matVec(rotation, f.normal)); return { normal, offset: dot(f.normal, f.vertices[0]) + dot(normal, center) }; }) };
    });
    const fixedCore = interior(st), turnedCore = interior(st, move.axis, angle, true);
    if (fixedCore) solids.push(fixedCore);
    if (turnedCore) solids.push(turnedCore);
    for (const slot of slots) {
      const id = st.occ[slot], center = tf(slot, st.puzzle.slotPos[slot]), rotation = ROTATIONS[st.ori[slot]], ownMoves = moving.has(slot);
      samples[id].forEach((sample, sampleIndex) => {
        const face = st.puzzle.pieces[id].faces[sample.face];
        const world = (point: Vec3) => plus(center, tf(slot, matVec(rotation, plus(point, scale(face.normal, .001)))));
        const line = segment(world(sample.point), world(sample.end ?? sample.point));
        for (const solid of solids) {
          if (solid.id === id) continue;
          const range = insideRange(line, solid);
          if (!range) continue;
          const other = solid.moving ? turn(solid.center, move.axis, -angle) : solid.center;
          const target = ownMoves ? turn(solid.center, move.axis, -angle) : solid.center;
          contacts[id][sampleIndex].push({ center: target, other, moving: solid.moving, range });
        }
      });
    }
  }
  cache.moves.set(def, contacts);
  return contacts;
}

function rangesDuringTurn(st: State, samples: ExposureSamples, motion: Motion): ExposureRange[][][] {
  const move = st.puzzle.moves[motion.def], moving = new Set(move.slots), contacts = alignedContacts(st, samples, motion.def);
  const result: ExposureRange[][][] = [];
  for (let slot = 0; slot < st.puzzle.numSlots; slot++) {
    const id = st.occ[slot];
    if (id < 0) continue;
    result[id] = contacts[id].map((list) => {
      const covered: ExposureRange[] = [];
      for (const contact of list) {
        let center = contact.moving ? turn(contact.other, move.axis, motion.angle) : contact.other;
        if (moving.has(slot)) center = turn(center, move.axis, -motion.angle);
        if (distance(center, contact.center) <= .1 + 1e-8) covered.push(contact.range);
      }
      return uncovered(covered);
    });
  }
  return result;
}
