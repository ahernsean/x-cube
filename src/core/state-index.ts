// Index. Every move turns a piece's position and its orientation by the same rotation,
// so ROTATIONS[ori] maps a piece's home position to its slot. A reachable position is
// then given by, in this order of mixed-radix digits:
//   - the whole-puzzle rotation that carries the six core centers home (24);
//   - with that rotation undone, the core as a supercube: corner permutation (8!),
//     corner twists (3^7), core edge permutation of the same parity as the corners
//     (12!/2), edge flips (2^11), center spins (4^5 * 2);
//   - the outer pieces by "site": the core piece and its face that each one rests
//     against. Inner turns never change sites; outer turns permute them. Outer corner
//     sites (16!), outer edge sites with the parity of the corners' (16!/2), extension
//     center spins relative to the fused core center (4^3 * 2).
// The parity-fixed digits are recovered from these invariants of reachable positions:
//   twist sum = 0 (mod 3); flip sum even; corner and edge permutations of equal parity;
//   center spin sum = corner parity (mod 2); outer corner and outer edge site
//   permutations of equal parity; extension center spin sum = outer corner parity (mod 2).

import { axisRotation, matVec, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS, type Vec3 } from "./geometry.ts";
import { gridOf } from "./grid.ts";
import type { XCubeKind, PuzzleDef, State } from "./puzzle.ts";

export interface PositionRanking {
  positions: bigint;
  /** Throws with the reason if turns can't reach the position. */
  rank(st: State): bigint;
  /** Writes the position with this index into an empty state for the puzzle. */
  unrank(index: bigint, st: State): void;
}

type Grid = Pick<PuzzleDef, "name" | "numSlots" | "numPieces" | "pieces" | "slotPos" | "grid" | "slotAt">;

const same = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const rotate = (r: number, v: Vec3) => matVec(ROTATIONS[r], v);
const axisOf = (d: number) => d >> 1;
/** Direction of the axis a slot sticks out along (outer slots, and core centers). */
const outwardDir = (p: Vec3) => {
  const a = p.findIndex((c) => Math.abs(c) === (p.some((c) => Math.abs(c) === 2) ? 2 : 1));
  return a * 2 + (p[a] > 0 ? 0 : 1);
};
/**
 * Corner twist 0..2: where the piece's home up/down face points, counted around the
 * corner in one fixed turning sense (y axis first).
 */
function twistOf(home: Vec3, p: Vec3, ori: number): number {
  const cyc = p[0] * p[1] * p[2] > 0 ? [1, 0, 2] : [1, 2, 0];
  const homeY = home[1] > 0 ? 2 : 3;
  return cyc.indexOf(axisOf(ROT_DIR[ori * 6 + homeY]));
}

/** Edge flip 0..1: whether the piece's main face misses the slot's main axis (y in the up and down layers, z in the middle). */
function flipOf(h: Vec3, p: Vec3, ori: number): number {
  const main = h[1] ? (h[1] > 0 ? 2 : 3) : h[2] > 0 ? 4 : 5;
  const slotAxis = p[1] ? 1 : 2;
  return axisOf(ROT_DIR[ori * 6 + main]) === slotAxis ? 0 : 1;
}

/** Quarter turns 0..3 of rotation r about the axis of direction d, or -1 if r is not such a turn. */
function spinOf(r: number, d: number): number {
  for (let k = 0; k < 4; k++) if (axisRotation(axisOf(d), k) === r) return k;
  return -1;
}

// ---------------------------------------------------------------- permutation ranks

/** Lehmer digits of a permutation: d[i] = how many later entries are smaller (radix n - i). */
function lehmer(p: readonly number[]): number[] {
  return p.map((v, i) => p.slice(i + 1).filter((w) => w < v).length);
}
function fromLehmer(d: readonly number[]): number[] {
  const pool = [...Array(d.length).keys()];
  return d.map((k) => pool.splice(k, 1)[0]);
}
const parity = (p: readonly number[]) => lehmer(p).reduce((a, b) => a + b, 0) & 1;

// Mixed-radix digits, most significant first. "Free" digits are written; the rest follow from the invariants.
class Digits {
  value = 0n;
  push(digit: number, radix: number) {
    this.value = this.value * BigInt(radix) + BigInt(digit);
  }
  pushPerm(p: readonly number[], dropLast2: boolean) {
    const d = lehmer(p);
    d.forEach((x, i) => {
      const radix = p.length - i;
      if (radix > (dropLast2 ? 2 : 1)) this.push(x, radix);
    });
  }
}
class Reader {
  // Digits are read from the least significant end, so callers read fields in reverse order.
  value: bigint;
  constructor(value: bigint) {
    this.value = value;
  }
  pop(radix: number): number {
    const d = Number(this.value % BigInt(radix));
    this.value /= BigInt(radix);
    return d;
  }
  /** A permutation of n written by pushPerm; with fixParity, its parity is made `want`. */
  popPerm(n: number, fixParity: boolean, want = 0): number[] {
    const d = new Array(n).fill(0);
    for (let i = n - (fixParity ? 3 : 2); i >= 0; i--) d[i] = this.pop(n - i);
    if (fixParity) d[n - 2] = (d.reduce((a, b) => a + b, 0) & 1) ^ want;
    return fromLehmer(d);
  }
}

const fact = (n: number) => {
  let r = 1n;
  for (let i = 2n; i <= BigInt(n); i++) r *= i;
  return r;
};
// ---------------------------------------------------------------- the core as a supercube

/**
 * A puzzle's 3x3x3 core, numbered as the "Index" notes above say: the X-Cube's core and the
 * 3x3x3 itself. Corners and edges are listed in slot order, which fixes the digits.
 */
interface Core {
  puzzle: Grid;
  corners: number[];
  edges: number[];
  centers: number[];
  cornerSlots: number[];
  edgeSlots: number[];
  up: number;
  front: number;
}
function core(puzzle: Grid, corner: string[], edge: string[], center: string): Core {
  const pos = puzzle.slotPos;
  const inCore = (s: number) => pos[s].every((c) => Math.abs(c) <= 1);
  const count = (s: number) => pos[s].filter((c) => c !== 0).length;
  const slots = [...Array(puzzle.numSlots).keys()].filter(inCore);
  const of = (kinds: string[]) => puzzle.pieces.filter((p) => kinds.includes(p.kind)).map((p) => p.id);
  const centers = of([center]);
  const at = (axis: number) => centers.find((id) => pos[puzzle.pieces[id].home][axis] === 1)!;
  return {
    puzzle,
    corners: of(corner),
    edges: of(edge),
    centers,
    cornerSlots: slots.filter((s) => count(s) === 3),
    edgeSlots: slots.filter((s) => count(s) === 2),
    up: at(1),
    front: at(2),
  };
}
/** The core's share of an index: 24 * 8! * 3^7 * 12!/2 * 2^11 * 4^5 * 2. */
const CORE_POSITIONS = 24n * fact(8) * 3n ** 7n * (fact(12) / 2n) * 2n ** 11n * 4n ** 5n * 2n;

/** The core's digits, most significant first; throws with the reason if turns can't reach it. */
function coreDigits(c: Core, st: State, slotOf: Int16Array): { out: Digits; parity: number } {
  const pos = c.puzzle.slotPos;
  const home = (id: number) => pos[c.puzzle.pieces[id].home];
  const o = st.puzzle.symmetries.find(
    (r) => same(rotate(r, [0, 1, 0]), pos[slotOf[c.up]]) && same(rotate(r, [0, 0, 1]), pos[slotOf[c.front]]),
  );
  if (o === undefined) throw new Error("the core centers are not in a turnable arrangement");
  const oi = ROT_INV[o];
  const normSlot = (id: number) => c.puzzle.slotAt(rotate(oi, pos[slotOf[id]]));
  const normOri = (id: number) => ROT_MUL[oi * NUM_ROT + st.ori[slotOf[id]]];

  const corner = new Array(8);
  const twists: number[] = [];
  for (const id of c.corners) {
    const s = normSlot(id);
    const i = c.cornerSlots.indexOf(s);
    corner[i] = c.corners.indexOf(id);
    twists[i] = twistOf(home(id), pos[s], normOri(id));
  }
  const edge = new Array(12);
  const flips: number[] = [];
  for (const id of c.edges) {
    const s = normSlot(id);
    const i = c.edgeSlots.indexOf(s);
    edge[i] = c.edges.indexOf(id);
    flips[i] = flipOf(home(id), pos[s], normOri(id));
  }
  const spins = c.centers.map((id) => spinOf(normOri(id), outwardDir(home(id))));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  if (sum(twists) % 3) throw new Error("the core corners are twisted");
  if (sum(flips) % 2) throw new Error("a core edge is flipped");
  if (parity(corner) !== parity(edge)) throw new Error("two core pieces are swapped");
  if (spins.includes(-1) || (sum(spins) & 1) !== parity(corner)) throw new Error("a core center is turned");

  const out = new Digits();
  out.push(o, 24);
  out.pushPerm(corner, false);
  twists.slice(0, 7).forEach((t) => out.push(t, 3));
  out.pushPerm(edge, true);
  flips.slice(0, 11).forEach((f) => out.push(f, 2));
  spins.slice(0, 5).forEach((k) => out.push(k, 4));
  out.push(spins[5] >> 1, 2);
  return { out, parity: parity(corner) };
}

/** Reads the core's digits (the most significant, so read last) and places its pieces in st. */
function popCore(c: Core, r: Reader, st: State) {
  const pos = c.puzzle.slotPos;
  const home = (id: number) => pos[c.puzzle.pieces[id].home];
  const spin5 = r.pop(2);
  const spins = [0, 0, 0, 0, 0].map(() => r.pop(4)).reverse();
  const flips = new Array(11).fill(0).map(() => r.pop(2)).reverse();
  const edge0 = r.popPerm(12, true);
  const twists = new Array(7).fill(0).map(() => r.pop(3)).reverse();
  const corner = r.popPerm(8, false);
  const o = r.pop(24);

  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const cp = parity(corner);
  const edge = parity(edge0) === cp ? edge0 : [...edge0.slice(0, 10), edge0[11], edge0[10]];
  twists.push((3 - (sum(twists) % 3)) % 3);
  flips.push(sum(flips) & 1);
  spins.push(spin5 * 2 + ((sum(spins) & 1) ^ cp));

  const fits = (id: number, s: number) => [...Array(NUM_ROT).keys()].filter((q) => same(rotate(q, home(id)), pos[s]));
  const put = (id: number, normSlot: number, normOri: number) => {
    const s = c.puzzle.slotAt(rotate(o, pos[normSlot]));
    st.occ[s] = id;
    st.ori[s] = ROT_MUL[o * NUM_ROT + normOri];
  };
  c.cornerSlots.forEach((s, i) => {
    const id = c.corners[corner[i]];
    put(id, s, fits(id, s).find((q) => twistOf(home(id), pos[s], q) === twists[i])!);
  });
  c.edgeSlots.forEach((s, i) => {
    const id = c.edges[edge[i]];
    put(id, s, fits(id, s).find((q) => flipOf(home(id), pos[s], q) === flips[i])!);
  });
  c.centers.forEach((id, i) => put(id, c.puzzle.pieces[id].home, axisRotation(axisOf(outwardDir(home(id))), spins[i])));
}

/** Outer sites: [core piece, its own face direction], ordered by the home slot of the outer piece on it. */
interface Site {
  core: number;
  face: number;
}
export function buildXCubeRanking(puzzle: Grid) {
  const { pieces, numSlots, slotPos } = puzzle;
  const { slotNeighbor } = gridOf(puzzle);
  const ids = (kind: XCubeKind) => pieces.filter((piece) => piece.kind === kind).map((piece) => piece.id);
  const outerCorners = ids("outerCorner");
  const outerEdges = ids("outerEdge");
  const extCenters = ids("extCenter");
  const xCore = core(puzzle, ["coreCorner"], ["singleEdge", "doubleEdge"], "center");
  const positions = CORE_POSITIONS * fact(16) * (fact(16) / 2n) * 4n ** 3n * 2n;

  /** Rotations that carry piece id's home position to slot s. */
  const rotationsTo: number[][][] = pieces.map((c) =>
    slotPos.map((p) => [...Array(NUM_ROT).keys()].filter((r) => same(rotate(r, slotPos[c.home]), p))),
  );
  const rotsTo = (id: number, s: number): readonly number[] => rotationsTo[id][s];

  const homeOccupancy = new Int16Array(numSlots).fill(-1);
  for (const { id, home } of pieces) homeOccupancy[home] = id;
  const siteOfHome = new Map<number, Site>();
  for (const c of pieces) {
    if (c.outward === null) continue;
    const inward = slotNeighbor[c.home * 6 + (c.outward ^ 1)];
    siteOfHome.set(c.id, { core: homeOccupancy[inward], face: c.outward });
  }
  const sitesOf = (pieces: number[]) => pieces.map((id) => siteOfHome.get(id)!);
  const cornerSites = sitesOf(outerCorners);
  const edgeSites = sitesOf(outerEdges);
  const extSites = sitesOf(extCenters);
  const siteKey = (core: number, face: number) => core * 6 + face;

  function rank(st: State): bigint {
    const slotOf = new Int16Array(pieces.length).fill(-1);
    for (let s = 0; s < numSlots; s++) {
      const id = st.occ[s];
      if (id < 0) continue;
      if (!rotsTo(id, s).includes(st.ori[s])) throw new Error(`piece in ${s} is turned in a way no move turns it`);
      slotOf[id] = s;
    }
    if (slotOf.some((s) => s < 0)) throw new Error("a piece is missing");

    const core = coreDigits(xCore, st, slotOf);

    const siteIndex = new Map<number, number>();
    const where = (id: number) => {
      const s = slotOf[id];
      const d = outwardDir(slotPos[s]);
      const core = st.occ[slotNeighbor[s * 6 + (d ^ 1)]];
      return siteKey(core, ROT_DIR[ROT_INV[st.ori[slotOf[core]]] * 6 + d]);
    };
    cornerSites.forEach((x, i) => siteIndex.set(siteKey(x.core, x.face), i));
    edgeSites.forEach((x, i) => siteIndex.set(siteKey(x.core, x.face), 100 + i));
    const sitePerm = (pieces: number[], base: number) => {
      const p = new Array(16);
      pieces.forEach((id, j) => {
        const i = (siteIndex.get(where(id)) ?? -1) - base;
        if (i < 0 || i >= 16 || p[i] !== undefined) throw new Error("an outer piece is not against a matching core piece");
        p[i] = j;
      });
      return p;
    };
    const oc = sitePerm(outerCorners, 0);
    const oe = sitePerm(outerEdges, 100);
    const extSpins = extCenters.map((id, i) => {
      const site = extSites[i];
      if (where(id) !== siteKey(site.core, site.face)) throw new Error("an extension center is off its core center");
      return spinOf(ROT_MUL[ROT_INV[st.ori[slotOf[site.core]]] * NUM_ROT + st.ori[slotOf[id]]], site.face);
    });

    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    if (parity(oc) !== parity(oe)) throw new Error("two outer pieces are swapped");
    if (extSpins.includes(-1) || (sum(extSpins) & 1) !== parity(oc)) throw new Error("an extension center is turned");

    const out = core.out;
    out.pushPerm(oc, false);
    out.pushPerm(oe, true);
    extSpins.slice(0, 3).forEach((k) => out.push(k, 4));
    out.push(extSpins[3] >> 1, 2);
    return out.value;
  }

  function unrank(i: bigint, st: State): void {
    if (i < 0n || i >= positions) throw new RangeError("position index out of range");
    const r = new Reader(i);
    const ext3 = r.pop(2);
    const extSpins = [0, 0, 0].map(() => r.pop(4)).reverse();
    const oe0 = r.popPerm(16, true); // parity fixed below
    const oc = r.popPerm(16, false);
    popCore(xCore, r, st);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const ocp = parity(oc);
    const oe = parity(oe0) === ocp ? oe0 : [...oe0.slice(0, 14), oe0[15], oe0[14]];
    extSpins.push(ext3 * 2 + ((sum(extSpins) & 1) ^ ocp));

    const coreSlot = new Map<number, number>();
    for (let s = 0; s < numSlots; s++) if (st.occ[s] >= 0) coreSlot.set(st.occ[s], s);
    const siteSlot = (x: Site) => {
      const s = coreSlot.get(x.core)!;
      return slotNeighbor[s * 6 + ROT_DIR[st.ori[s] * 6 + x.face]];
    };
    const place = (id: number, s: number) => {
      st.occ[s] = id;
      st.ori[s] = rotsTo(id, s)[0];
    };
    cornerSites.forEach((x, i) => place(outerCorners[oc[i]], siteSlot(x)));
    edgeSites.forEach((x, i) => place(outerEdges[oe[i]], siteSlot(x)));
    extSites.forEach((x, i) => {
      const s = siteSlot(x);
      st.occ[s] = extCenters[i];
      st.ori[s] = ROT_MUL[st.ori[coreSlot.get(x.core)!] * NUM_ROT + axisRotation(axisOf(x.face), extSpins[i])];
    });
  }

  return { positions, rank, unrank, rotsTo };
}

export function buildFixedCoreRanking(puzzle: Grid): PositionRanking {
  const tables = core(puzzle, ["corner"], ["edge"], "center");

  function rank(st: State): bigint {
    const pos = puzzle.slotPos;
    const slotOf = new Int16Array(puzzle.numPieces).fill(-1);
    for (let s = 0; s < puzzle.numSlots; s++) {
      const id = st.occ[s];
      if (id < 0) continue;
      if (id >= puzzle.numPieces || !ROTATIONS[st.ori[s]]) throw new Error(`slot ${s} holds no piece of the puzzle`);
      if (slotOf[id] >= 0) throw new Error("a piece appears twice");
      if (!same(rotate(st.ori[s], pos[puzzle.pieces[id].home]), pos[s])) throw new Error(`piece in ${s} is turned in a way no move turns it`);
      slotOf[id] = s;
    }
    if (slotOf.some((s) => s < 0)) throw new Error("a piece is missing");
    return coreDigits(tables, st, slotOf).out.value;
  }

  return {
    positions: CORE_POSITIONS,
    rank,
    unrank(i, st) {
      if (i < 0n || i >= CORE_POSITIONS) throw new RangeError("position index out of range");
      popCore(tables, new Reader(i), st);
    },
  };
}

/** Ranking of a tetrahedron: a hold, even edge permutation and flip sum in that
 * hold, and independent turns of each axial and tip. */
export function buildTetrahedronRanking(puzzle: Grid & Pick<PuzzleDef, "symmetries">): PositionRanking {
  const { pieces, slotPos, symmetries } = puzzle;
  const edges = pieces.filter(p => p.kind === "edge");
  const fixed = pieces.filter(p => p.kind !== "edge");
  const slots = edges.map(p => p.home);
  const mul = (a: number, b: number) => ROT_MUL[a * NUM_ROT + b];
  const fits = (r: number, a: number, b: number) => same(rotate(r, slotPos[a]), slotPos[b]);
  const frame = slots.map(s => symmetries.find(r => fits(r, slots[0], s))!);
  const edgeSpin = symmetries.filter(r => fits(r, slots[0], slots[0]));
  const fixedSpin = fixed.map(p => symmetries.filter(r => fits(r, p.home, p.home)));
  const fixedPositions = 360n * 32n * 3n ** 8n;
  const positions = fixedPositions * BigInt(symmetries.length);
  const axials = pieces.filter(p => p.kind === "axial");
  // The axial permutation determines the whole-puzzle hold, independently of twists.
  function holding(st: State): number {
    const index = symmetries.findIndex(r => axials.every(p => st.occ[puzzle.slotAt(rotate(r, slotPos[p.home]))] === p.id));
    if (index < 0) throw new Error("the vertex pieces do not share a hold");
    return index;
  }
  function rotated(st: State, r: number): State {
    const out = st.clone();
    for (let s = 0; s < puzzle.numSlots; s++) {
      const to = puzzle.slotAt(rotate(r, slotPos[s]));
      out.occ[to] = st.occ[s];
      out.ori[to] = mul(r, st.ori[s]);
    }
    return out;
  }
  function rankFixed(st: State): bigint {
    const perm = slots.map(s => edges.findIndex(p => p.id === st.occ[s]));
    if (perm.some(i => i < 0) || new Set(perm).size !== edges.length) throw new Error("edge pieces are missing or repeated");
    if (parity(perm)) throw new Error("two edges are swapped");
    const flips = slots.map((s, i) => edgeSpin.indexOf(mul(ROT_INV[frame[i]], mul(st.ori[s], frame[perm[i]]))));
    if (flips.includes(-1)) throw new Error("an edge does not fit its spot");
    if (flips.reduce((a,b) => a+b, 0) % 2) throw new Error("an edge is flipped");
    const spins = fixed.map((p, i) => {
      if (st.occ[p.home] !== p.id) throw new Error("a vertex piece is in the wrong spot");
      const spin = fixedSpin[i].indexOf(st.ori[p.home]);
      if (spin < 0) throw new Error("a vertex piece does not fit its spot");
      return spin;
    });
    const out = new Digits();
    out.pushPerm(perm, true);
    flips.slice(0, -1).forEach(x => out.push(x, 2));
    spins.forEach(x => out.push(x, 3));
    return out.value;
  }
  function rank(st: State): bigint {
    const hold = holding(st);
    return rankFixed(rotated(st, ROT_INV[symmetries[hold]])) * BigInt(symmetries.length) + BigInt(hold);
  }
  function unrank(index: bigint, st: State) {
    if (index < 0n || index >= positions) throw new RangeError("position index out of range");
    const hold = Number(index % BigInt(symmetries.length));
    const reader = new Reader(index / BigInt(symmetries.length));
    const spins = fixed.map(() => reader.pop(3)).reverse();
    const flips = slots.slice(1).map(() => reader.pop(2)).reverse();
    flips.push(flips.reduce((a,b) => a+b, 0) % 2);
    const perm = reader.popPerm(edges.length, true);
    slots.forEach((s, i) => {
      st.occ[s] = edges[perm[i]].id;
      st.ori[s] = mul(frame[i], mul(edgeSpin[flips[i]], ROT_INV[frame[perm[i]]]));
    });
    fixed.forEach((p, i) => { st.occ[p.home] = p.id; st.ori[p.home] = fixedSpin[i][spins[i]]; });
    const held = rotated(st, symmetries[hold]);
    st.occ.set(held.occ);
    st.ori.set(held.ori);
  }
  return {positions, rank, unrank};
}

/** A ranking for a puzzle that can be turned over (State.over): twice the positions, the lowest digit saying which way up. */
export function withTurnedOver(ranking: PositionRanking): PositionRanking {
  return {
    positions: ranking.positions * 2n,
    rank: (st) => ranking.rank(st) * 2n + (st.over ? 1n : 0n),
    unrank(index, st) {
      if (index < 0n || index >= ranking.positions * 2n) throw new RangeError("position index out of range");
      ranking.unrank(index / 2n, st);
      st.over = index % 2n === 1n;
    },
  };
}
