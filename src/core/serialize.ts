// Text encodings of a state, for saving, sharing and typing by hand.
//
// X2 (written by encodeState): 44 letters A-Z in groups of 4, for example
//   "KOBR OMQX DWGW SCPY DMHJ LJLN WVLK WBDH RYWZ QQIS MZBR".
// Case, spaces, dashes and a leading "X2:" are ignored on input. It holds every position
// that turns can reach, losslessly (look-alike twins and center spins included), and
// nothing else. The letters are one base-26 number:
//   value = mix(index) * CHECK_PRIME + CHECK_REMAINDER
// where index (0..N-1) numbers the reachable positions (see "Index" below) and mix is a
// fixed shuffle of 0..N-1. A code is
// accepted only if value mod CHECK_PRIME is CHECK_REMAINDER, which catches every error
// confined to 6 neighboring letters, every swap of two letters, and all but about
// 1 in 3 billion other errors. The shuffle spreads near-solved positions over the whole
// range, so their codes share no letters by pattern.
//
// X1 (read always; written only for positions turns can't reach): "X1:" followed by 80
// pairs of characters, one pair per slot in slot order. First char: piece id (alphabet
// below) or "." for empty. Second char: orientation a..x.
//
// C2 (the 3x3x3's, for every position turns can reach): "C2:" and 24 letters in groups of 4,
// made as X2 is from the index of the core alone (the first two kinds of digit below).
// The prefix may be left out. Its check prime is about 4.3 billion, with X2's guarantees
// (6 neighboring letters, any swap).
// C1 (the 3x3x3's, written only for positions turns can't reach): "C1:" and the same
// pairs for its 26 slots. An older C1 code's CRC-32, after a hyphen, is checked when present.
//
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
import { PIECES, NUM_SLOTS, SLOT_NEIGHBOR, SLOT_POS, AXIS_CUBE, CUBE3, XCUBE, State, slotAt, type Kind, type PuzzleDef } from "./puzzle.ts";

// ---------------------------------------------------------------- X1

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const ORI_ALPHABET = "abcdefghijklmnopqrstuvwx";
const X1_PREFIX = "X1:";

/** Letters alone, as a code without a prefix is typed. */
const bare = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

/** A prefix selects the puzzle. Without one, 24 letters select the 3x3x3 and other codes the X-Cube. */
export function stateCodePuzzle(code: string): PuzzleDef {
  if (/^\s*A[12]:/i.test(code)) return AXIS_CUBE;
  return /^\s*C[12]:/i.test(code) || /^[A-Z]{24}$/.test(bare(code)) ? CUBE3 : XCUBE;
}

function encodeSlots(st: State, prefix: string): string {
  let out = prefix;
  for (let s = 0; s < st.puzzle.numSlots; s++) {
    const id = st.occ[s];
    out += id < 0 ? ".." : ID_ALPHABET[id] + ORI_ALPHABET[st.ori[s]];
  }
  return out;
}

export function encodeX1(st: State): string {
  if (st.puzzle !== XCUBE) throw new Error("X1 is an X-Cube state code");
  return encodeSlots(st, X1_PREFIX);
}

function decodeSlots(body: string, puzzle: PuzzleDef, format: string): State {
  if (body.length !== puzzle.numSlots * 2) throw new Error(`${format} state code has the wrong length`);
  const st = new State(undefined, undefined, puzzle);
  const seen = new Set<number>();
  for (let s = 0; s < puzzle.numSlots; s++) {
    const a = body[s * 2];
    const b = body[s * 2 + 1];
    if (a === "." && puzzle === XCUBE) continue;
    const id = ID_ALPHABET.indexOf(a);
    const o = ORI_ALPHABET.indexOf(b);
    if (id < 0 || id >= puzzle.numPieces || o < 0 || o >= NUM_ROT) throw new Error(`bad entry at slot ${s}`);
    if (seen.has(id)) throw new Error(`piece ${id} appears twice`);
    if (puzzle !== XCUBE && !same(rotate(o, puzzle.slotPos[puzzle.pieces[id].home]), puzzle.slotPos[s]))
      throw new Error(`piece ${id} does not fit at slot ${s} in that orientation`);
    seen.add(id);
    st.occ[s] = id;
    st.ori[s] = o;
  }
  if (seen.size !== puzzle.numPieces) throw new Error(`state has ${seen.size} pieces, expected ${puzzle.numPieces}`);
  return st;
}

// ---------------------------------------------------------------- tables

const same = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const rotate = (r: number, v: Vec3) => matVec(ROTATIONS[r], v);
const isOuterSlot = (s: number) => SLOT_POS[s].some((c) => Math.abs(c) === 2);
const nonzero = (s: number) => SLOT_POS[s].filter((c) => c !== 0).length;
const axisOf = (d: number) => d >> 1;
/** Direction of the axis a slot sticks out along (outer slots, and core centers). */
const outwardDir = (p: Vec3) => {
  const a = p.findIndex((c) => Math.abs(c) === (p.some((c) => Math.abs(c) === 2) ? 2 : 1));
  return a * 2 + (p[a] > 0 ? 0 : 1);
};
const ids = (...kinds: Kind[]) => PIECES.filter((c) => kinds.includes(c.kind)).map((c) => c.id);

const CORE_SLOTS = [...Array(NUM_SLOTS).keys()].filter((s) => !isOuterSlot(s));
const CORNER_SLOTS = CORE_SLOTS.filter((s) => nonzero(s) === 3);
const EDGE_SLOTS = CORE_SLOTS.filter((s) => nonzero(s) === 2);
const CORNERS = ids("coreCorner");
const EDGES = ids("singleEdge", "doubleEdge");
const CENTERS = ids("center");
const OUTER_CORNERS = ids("outerCorner");
const OUTER_EDGES = ids("outerEdge");
const EXT_CENTERS = ids("extCenter");
const U_CENTER = CENTERS.find((id) => SLOT_POS[PIECES[id].home][1] === 1)!;
const F_CENTER = CENTERS.find((id) => SLOT_POS[PIECES[id].home][2] === 1)!;

/** Rotations that carry piece id's home position to slot s. */
const ROTS_TO: number[][][] = PIECES.map((c) =>
  SLOT_POS.map((p) => [...Array(NUM_ROT).keys()].filter((r) => same(rotate(r, SLOT_POS[c.home]), p))),
);
export const rotsTo = (id: number, s: number): readonly number[] => ROTS_TO[id][s];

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

/** Outer sites: [core piece, its own face direction], ordered by the home slot of the outer piece on it. */
interface Site {
  core: number;
  face: number;
}
const SITE_OF_HOME = new Map<number, Site>(); // outer piece id -> its home site
for (const c of PIECES) {
  if (c.outward === null) continue;
  const inward = SLOT_NEIGHBOR[c.home * 6 + (c.outward ^ 1)];
  SITE_OF_HOME.set(c.id, { core: State.solved().occ[inward], face: c.outward });
}
const sitesOf = (pieces: number[]) => pieces.map((id) => SITE_OF_HOME.get(id)!);
const CORNER_SITES = sitesOf(OUTER_CORNERS);
const EDGE_SITES = sitesOf(OUTER_EDGES);
const EXT_SITES = sitesOf(EXT_CENTERS);
const siteKey = (core: number, face: number) => core * 6 + face;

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
  puzzle: PuzzleDef;
  corners: number[];
  edges: number[];
  centers: number[];
  cornerSlots: number[];
  edgeSlots: number[];
  up: number;
  front: number;
}
function core(puzzle: PuzzleDef, corner: string[], edge: string[], center: string): Core {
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
const XCORE = core(XCUBE, ["coreCorner"], ["singleEdge", "doubleEdge"], "center");
const CCORE = core(CUBE3, ["corner"], ["edge"], "center");
/** The core's share of an index: 24 * 8! * 3^7 * 12!/2 * 2^11 * 4^5 * 2. */
const CORE_POSITIONS = 24n * fact(8) * 3n ** 7n * (fact(12) / 2n) * 2n ** 11n * 4n ** 5n * 2n;

/** The core's digits, most significant first; throws with the reason if turns can't reach it. */
function coreDigits(c: Core, st: State, slotOf: Int16Array): { out: Digits; parity: number } {
  const pos = c.puzzle.slotPos;
  const home = (id: number) => pos[c.puzzle.pieces[id].home];
  const o = [...Array(NUM_ROT).keys()].find(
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

/** Number of reachable positions: the X2 index runs 0..N-1. */
export const X2_POSITIONS: bigint =
  CORE_POSITIONS * fact(16) * (fact(16) / 2n) * 4n ** 3n * 2n;

// ---------------------------------------------------------------- position <-> index

/** Why a state of either puzzle can't be reached by turning, or null if it can. */
export function unreachableReason(st: State): string | null {
  try {
    if (st.puzzle === XCUBE) positionIndex(st);
    else cube3Index(st);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** The X2 index of a state; throws with the reason if turns can't reach it. */
export function positionIndex(st: State): bigint {
  if (st.puzzle !== XCUBE) throw new Error("X2 is an X-Cube state code");
  const slotOf = new Int16Array(PIECES.length).fill(-1);
  for (let s = 0; s < NUM_SLOTS; s++) {
    const id = st.occ[s];
    if (id < 0) continue;
    if (!rotsTo(id, s).includes(st.ori[s])) throw new Error(`piece in ${s} is turned in a way no move turns it`);
    slotOf[id] = s;
  }
  if (slotOf.some((s) => s < 0)) throw new Error("a piece is missing");

  const core = coreDigits(XCORE, st, slotOf);

  const siteIndex = new Map<number, number>();
  const where = (id: number) => {
    const s = slotOf[id];
    const d = outwardDir(SLOT_POS[s]);
    const core = st.occ[SLOT_NEIGHBOR[s * 6 + (d ^ 1)]];
    return siteKey(core, ROT_DIR[ROT_INV[st.ori[slotOf[core]]] * 6 + d]);
  };
  CORNER_SITES.forEach((x, i) => siteIndex.set(siteKey(x.core, x.face), i));
  EDGE_SITES.forEach((x, i) => siteIndex.set(siteKey(x.core, x.face), 100 + i));
  const sitePerm = (pieces: number[], base: number) => {
    const p = new Array(16);
    pieces.forEach((id, j) => {
      const i = (siteIndex.get(where(id)) ?? -1) - base;
      if (i < 0 || i >= 16 || p[i] !== undefined) throw new Error("an outer piece is not against a matching core piece");
      p[i] = j;
    });
    return p;
  };
  const oc = sitePerm(OUTER_CORNERS, 0);
  const oe = sitePerm(OUTER_EDGES, 100);
  const extSpins = EXT_CENTERS.map((id, i) => {
    const site = EXT_SITES[i];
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

/** The state with X2 index i (0 <= i < X2_POSITIONS). */
export function positionAt(i: bigint): State {
  if (i < 0n || i >= X2_POSITIONS) throw new RangeError("position index out of range");
  const r = new Reader(i);
  const ext3 = r.pop(2);
  const extSpins = [0, 0, 0].map(() => r.pop(4)).reverse();
  const oe0 = r.popPerm(16, true); // parity fixed below
  const oc = r.popPerm(16, false);
  const st = new State();
  popCore(XCORE, r, st);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const ocp = parity(oc);
  const oe = parity(oe0) === ocp ? oe0 : [...oe0.slice(0, 14), oe0[15], oe0[14]];
  extSpins.push(ext3 * 2 + ((sum(extSpins) & 1) ^ ocp));

  const coreSlot = new Map<number, number>();
  for (let s = 0; s < NUM_SLOTS; s++) if (st.occ[s] >= 0) coreSlot.set(st.occ[s], s);
  const siteSlot = (x: Site) => {
    const s = coreSlot.get(x.core)!;
    return SLOT_NEIGHBOR[s * 6 + ROT_DIR[st.ori[s] * 6 + x.face]];
  };
  const place = (id: number, s: number) => {
    st.occ[s] = id;
    st.ori[s] = rotsTo(id, s)[0];
  };
  CORNER_SITES.forEach((x, i) => place(OUTER_CORNERS[oc[i]], siteSlot(x)));
  EDGE_SITES.forEach((x, i) => place(OUTER_EDGES[oe[i]], siteSlot(x)));
  EXT_SITES.forEach((x, i) => {
    const s = siteSlot(x);
    st.occ[s] = EXT_CENTERS[i];
    st.ori[s] = ROT_MUL[st.ori[coreSlot.get(x.core)!] * NUM_ROT + axisRotation(axisOf(x.face), extSpins[i])];
  });
  return st;
}

// ---------------------------------------------------------------- letters

/**
 * Index codes: an index 0..n-1, shuffled, times a check prime plus a remainder, written in
 * base 26. `prime` is the largest that fits `letters` letters, which the tests check.
 */
function letterCode(n: bigint, letters: number, prime: bigint, remainder: bigint, prefix: string) {
  const offset = (n * 414213562373095048n) / 10n ** 18n;
  const fold = 2n ** 32n; // divides n
  const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a);
  let m = (n * 618033988749894848n) / 10n ** 18n;
  while (gcd(m, n) !== 1n) m++;
  let [r0, r1, s0, s1] = [m, n, 1n, 0n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1];
  }
  const mInv = ((s0 % n) + n) % n;
  const mod = (a: bigint, k: bigint) => ((a % k) + k) % k;
  // Each round multiplies (which spreads low digits upward) and then adds the high part
  // into the low 32 bits (which a multiply alone can't change for indexes with trailing zeros).
  const mix = (x: bigint) => {
    for (let round = 0; round < 2; round++) {
      x = (x * m + offset) % n;
      x = x - (x % fold) + mod(x + x / fold, fold);
    }
    return x;
  };
  const unmix = (x: bigint) => {
    for (let round = 0; round < 2; round++) {
      x = x - (x % fold) + mod(x - x / fold, fold);
      x = mod((x - offset) * mInv, n);
    }
    return x;
  };
  const strip = new RegExp(`^${prefix}`, "i");
  return {
    encode(index: bigint): string {
      let v = mix(index) * prime + remainder;
      let s = "";
      for (let i = 0; i < letters; i++) {
        s = String.fromCharCode(65 + Number(v % 26n)) + s;
        v /= 26n;
      }
      return s.replace(/(.{4})(?=.)/g, "$1 ");
    },
    decode(code: string): bigint {
      const t = code.trim().replace(strip, "").toUpperCase().replace(/[\s-]/g, "");
      const bad = t.match(/[^A-Z]/);
      if (bad) throw new Error(`"${bad[0]}" is not a letter`);
      if (t.length !== letters) throw new Error(`a state code has ${letters} letters, this has ${t.length}`);
      let v = 0n;
      for (const ch of t) v = v * 26n + BigInt(ch.charCodeAt(0) - 65);
      if (v % prime !== remainder) throw new Error("the code has a typo (its check doesn't match)");
      const mixed = v / prime;
      if (mixed >= n) throw new Error("the code has a typo (it is out of range)");
      return unmix(mixed);
    },
  };
}

/** Largest prime no greater than 26^44 / X2_POSITIONS (checked in the tests). */
export const CHECK_PRIME = 3046917721n;
const X2 = letterCode(X2_POSITIONS, 44, CHECK_PRIME, 1n, "X2:");

export function encodeX2(st: State): string {
  return X2.encode(positionIndex(st));
}

// ---------------------------------------------------------------- 3x3x3 codes

/** Number of reachable 3x3x3 positions, center spins and the whole puzzle's rotation kept. */
export const C2_POSITIONS = CORE_POSITIONS;
/** Largest prime no greater than 26^24 / C2_POSITIONS (checked in the tests). */
export const C2_CHECK_PRIME = 4283639641n;
const C2_PREFIX = "C2:";
const C2 = letterCode(C2_POSITIONS, 24, C2_CHECK_PRIME, 2n, C2_PREFIX);
const C1_PREFIX = "C1:";
const A1_PREFIX = "A1:";
const A2_PREFIX = "A2:";
// Same rank and check prime as C2, with a different remainder so an Axis Cube
// code with its prefix mistyped or missing cannot be read as a 3x3x3 position.
const A2 = letterCode(C2_POSITIONS, 24, C2_CHECK_PRIME, 3n, A2_PREFIX);

/** The C2 index of a 3x3x3 state; throws with the reason if turns can't reach it. */
export function cube3Index(st: State): bigint {
  if (st.puzzle !== CUBE3 && st.puzzle !== AXIS_CUBE) throw new Error("this puzzle does not use the 3x3x3 mechanism");
  const pos = CUBE3.slotPos;
  const slotOf = new Int16Array(CUBE3.numPieces).fill(-1);
  for (let s = 0; s < CUBE3.numSlots; s++) {
    const id = st.occ[s];
    if (id < 0) continue;
    if (id >= CUBE3.numPieces || !ROTATIONS[st.ori[s]]) throw new Error(`slot ${s} holds no piece of the puzzle`);
    if (slotOf[id] >= 0) throw new Error("a piece appears twice");
    if (!same(rotate(st.ori[s], pos[CUBE3.pieces[id].home]), pos[s])) throw new Error(`piece in ${s} is turned in a way no move turns it`);
    slotOf[id] = s;
  }
  if (slotOf.some((s) => s < 0)) throw new Error("a piece is missing");
  return coreDigits(CCORE, st, slotOf).out.value;
}

/** The 3x3x3 state with C2 index i (0 <= i < C2_POSITIONS). */
export function cube3At(i: bigint): State {
  return fixedCoreAt(i, CUBE3);
}

function fixedCoreAt(i: bigint, puzzle: PuzzleDef): State {
  if (i < 0n || i >= C2_POSITIONS) throw new RangeError("position index out of range");
  const st = new State(undefined, undefined, puzzle);
  popCore(CCORE, new Reader(i), st);
  return st;
}

/** C1: slot by slot, for 3x3x3 positions turns can't reach. A CRC-32 after a hyphen is checked if present. */
function decodeC1(code: string): State {
  const [slots, checksum, extra] = code.slice(C1_PREFIX.length).split("-");
  if (extra !== undefined || (checksum !== undefined && checksum.length !== 8)) throw new Error("C1 state code has the wrong length");
  if (checksum !== undefined && slotChecksum(slots) !== checksum.toLowerCase()) throw new Error("the code has a typo (its check doesn't match)");
  return decodeSlots(slots, CUBE3, "C1");
}

/** CRC-32 of the case-sensitive ASCII slot payload, which older C1 codes carry. */
function slotChecksum(payload: string): string {
  let crc = 0xffffffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i);
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------- either format

/** An index code for positions turns can reach, a slot-by-slot one otherwise. */
export function encodeState(st: State): string {
  if (st.puzzle === CUBE3 || st.puzzle === AXIS_CUBE) {
    const axis = st.puzzle === AXIS_CUBE;
    return unreachableReason(st) === null
      ? (axis ? A2_PREFIX + A2.encode(cube3Index(st)) : C2_PREFIX + C2.encode(cube3Index(st)))
      : encodeSlots(st, axis ? A1_PREFIX : C1_PREFIX);
  }
  return unreachableReason(st) === null ? encodeX2(st) : encodeX1(st);
}

/** Read a state code and select its puzzle. */
export function decodeState(code: string): State {
  const c = code.trim();
  if (/^A2:/i.test(c)) return fixedCoreAt(A2.decode(c), AXIS_CUBE);
  if (/^A1:/i.test(c)) return decodeSlots(c.slice(A1_PREFIX.length), AXIS_CUBE, "A1");
  if (/^C1:/i.test(c)) return decodeC1(c);
  if (/^C2:/i.test(c) || /^[A-Z]{24}$/.test(bare(c))) return cube3At(C2.decode(c));
  if (c.startsWith(X1_PREFIX)) return decodeSlots(c.slice(X1_PREFIX.length), XCUBE, "X1");
  if (c.includes(":") && !/^x2:/i.test(c)) throw new Error("not an X-Cube state code");
  return positionAt(X2.decode(c));
}
