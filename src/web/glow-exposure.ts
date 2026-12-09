import { ROTATIONS, matVec, type Vec3 } from "../core/geometry.ts";
import { centroid, dot } from "../core/polyhedron.ts";
import type { State } from "../core/puzzle.ts";

interface Plane { normal: Vec3; offset: number }
interface Solid { id: number; center: Vec3; radius: number; planes: Plane[]; moving: boolean }
interface Contact { center: Vec3; other: Vec3; moving: boolean }
type Motion = { def: number; angle: number };
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, t: number): Vec3 => [a[0] * t, a[1] * t, a[2] * t];
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function turn(v: Vec3, axis: number, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle), [x, y, z] = v;
  return axis === 0 ? [x, c * y - s * z, s * y + c * z] : axis === 1 ? [c * x + s * z, y, -s * x + c * z] : [c * x - s * y, s * x + c * y, z];
}
function interior(st: State, axis = 0, angle = 0, moving = false): Solid | undefined {
  const faces = st.puzzle.interiorFaces;
  if (!faces.length) return undefined;
  return { id: moving ? -2 : -1, center: [0, 0, 0], moving,
    radius: Math.max(...faces.flatMap((f) => f.vertices.map((v) => Math.hypot(...v)))),
    planes: faces.map((face) => ({ normal: turn(face.normal, axis, angle), offset: dot(face.normal, face.vertices[0]) })) };
}

/** Faces whose sample point just beyond the piece is outside every other solid. */
export function exposedFaces(st: State, motion?: Motion): boolean[][] {
  if (motion) return exposedDuringTurn(st, motion);
  return sampleExposure(st);
}

function sampleExposure(st: State): boolean[][] {
  const solids: Solid[] = [];
  const moving = new Set<number>();
  const transform = (_slot: number, v: Vec3): Vec3 => v;
  for (let slot = 0; slot < st.puzzle.numSlots; slot++) {
    const id = st.occ[slot];
    if (id < 0) continue;
    const center = transform(slot, st.puzzle.slotPos[slot]), rotation = ROTATIONS[st.ori[slot]];
    const faces = st.puzzle.pieces[id].faces;
    const planes = faces.map((f) => {
      const normal = transform(slot, matVec(rotation, f.normal));
      return { normal, offset: dot(f.normal, f.vertices[0]) + dot(normal, center) };
    });
    const radius = Math.max(...faces.flatMap((f) => f.vertices.map((v) => Math.hypot(...v))));
    solids.push({ id, center, radius, planes, moving: moving.has(slot) });
  }
  const core = interior(st);
  if (core) solids.push(core);
  const result: boolean[][] = [];
  for (let slot = 0; slot < st.puzzle.numSlots; slot++) {
    const id = st.occ[slot];
    if (id < 0) continue;
    const center = transform(slot, st.puzzle.slotPos[slot]), rotation = ROTATIONS[st.ori[slot]];
    result[id] = st.puzzle.pieces[id].faces.map((face) => {
      const point = plus(center, transform(slot, matVec(rotation, plus(centroid(face.vertices), scale(face.normal, .001)))));
      return !solids.some((solid) => solid.id !== id && distance(point, solid.center) <= solid.radius + 1e-8 &&
        solid.planes.every(({ normal, offset }) => dot(normal, point) <= offset + 1e-8));
    });
  }
  return result;
}

const cached = new WeakMap<State, { key: string; moves: Map<number, Contact[][][]> }>();

/**
 * Find contacts from the face polygons and convex half-spaces at each alignment of the
 * two groups. The turn engine's orientations are quarter turns. Remember the other
 * solid's center in this piece's frame at each contact; during motion a contact lasts
 * only while that center stays within .1 of the aligned position. This preserves the
 * grid puzzles' exposure timing without using their neighbor table.
 */
function alignedContacts(st: State, def: number): Contact[][][] {
  const key = `${st.occ.join(",")}/${st.ori.join(",")}`;
  let cache = cached.get(st);
  if (!cache || cache.key !== key) { cache = { key, moves: new Map() }; cached.set(st, cache); }
  const prior = cache.moves.get(def);
  if (prior) return prior;
  const move = st.puzzle.moves[def], moving = new Set(move.slots), contacts: Contact[][][] = [];
  const slots = Array.from({ length: st.puzzle.numSlots }, (_, i) => i).filter((s) => st.occ[s] >= 0);
  for (const s of slots) contacts[st.occ[s]] = st.puzzle.pieces[st.occ[s]].faces.map(() => []);
  for (const angle of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const tf = (slot: number, v: Vec3): Vec3 => moving.has(slot) ? turn(v, move.axis, angle) : v;
    const solids: Solid[] = slots.map((slot) => {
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
      st.puzzle.pieces[id].faces.forEach((face, faceIndex) => {
        const point = plus(center, tf(slot, matVec(rotation, plus(centroid(face.vertices), scale(face.normal, .001)))));
        for (const solid of solids) {
          if (solid.id === id || distance(point, solid.center) > solid.radius + 1e-8 || !solid.planes.every(({ normal, offset }) => dot(normal, point) <= offset + 1e-8)) continue;
          const other = solid.moving ? turn(solid.center, move.axis, -angle) : solid.center;
          const target = ownMoves ? turn(solid.center, move.axis, -angle) : solid.center;
          contacts[id][faceIndex].push({ center: target, other, moving: solid.moving });
        }
      });
    }
  }
  cache.moves.set(def, contacts);
  return contacts;
}

function exposedDuringTurn(st: State, motion: Motion): boolean[][] {
  const move = st.puzzle.moves[motion.def], moving = new Set(move.slots), contacts = alignedContacts(st, motion.def);
  const result: boolean[][] = [];
  for (let slot = 0; slot < st.puzzle.numSlots; slot++) {
    const id = st.occ[slot];
    if (id < 0) continue;
    result[id] = contacts[id].map((list) => !list.some((contact) => {
      let center = contact.moving ? turn(contact.other, move.axis, motion.angle) : contact.other;
      if (moving.has(slot)) center = turn(center, move.axis, -motion.angle);
      return distance(center, contact.center) <= .1 + 1e-8;
    }));
  }
  return result;
}
