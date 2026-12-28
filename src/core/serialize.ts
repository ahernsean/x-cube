// Text encodings of a state, for saving, sharing and typing by hand.
//
// X2 (written by encodeState): 44 letters A-Z in groups of 4, for example
//   "KOBR OMQX DWGW SCPY DMHJ LJLN WVLK WBDH RYWZ QQIS MZBR".
// Case, spaces, dashes and a leading "X2:" are ignored on input. It holds every position
// that turns can reach, losslessly (look-alike twins and center spins included), and
// nothing else. The letters are one base-26 number:
//   value = mix(index) * CHECK_PRIME + CHECK_REMAINDER
// where index (0..N-1) numbers the reachable positions (see state-index.ts) and mix is a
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
// made as X2 is from the index of the core alone.
// The prefix may be left out. Its check prime is about 4.3 billion, with X2's guarantees
// (6 neighboring letters, any swap).
// A2 uses the same ranking and check prime as C2, with its own prefix and remainder.
// C1 (the 3x3x3's, written only for positions turns can't reach): "C1:" and the same
// pairs for its 26 slots. An older C1 code's CRC-32, after a hyphen, is checked when present.
// A1 uses the same slot pairs.
//
import { matVec, NUM_ROT, ROTATIONS } from "./geometry.ts";
import { CUBE3, PUZZLES, XCUBE, State, cube3Ranking, xCubeRanking, type PuzzleDef, type StateCodeFormat } from "./puzzle.ts";

// ---------------------------------------------------------------- slot pairs

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const ORI_ALPHABET = "abcdefghijklmnopqrstuvwx";

/** Write the slot-by-slot code for this state. */
export function encodeSlots(st: State): string {
  let out = st.puzzle.stateCode.slots.prefix;
  for (let s = 0; s < st.puzzle.numSlots; s++) {
    const id = st.occ[s];
    out += id < 0 ? ".." : ID_ALPHABET[id] + ORI_ALPHABET[st.ori[s]];
  }
  return out;
}

function decodeSlots(body: string, puzzle: PuzzleDef): State {
  const slots = puzzle.stateCode.slots;
  const format = slots.prefix.slice(0, -1);
  if (slots.legacyCrc32) body = readLegacyC1Checksum(body);
  if (body.length !== puzzle.numSlots * 2) throw new Error(`${format} state code has the wrong length`);
  const st = new State(undefined, undefined, puzzle);
  const seen = new Set<number>();
  for (let s = 0; s < puzzle.numSlots; s++) {
    const a = body[s * 2];
    const b = body[s * 2 + 1];
    if (a === "." && slots.allowEmpty) continue;
    const id = ID_ALPHABET.indexOf(a);
    const o = ORI_ALPHABET.indexOf(b);
    if (id < 0 || id >= puzzle.numPieces || o < 0 || o >= NUM_ROT) throw new Error(`bad entry at slot ${s}`);
    if (seen.has(id)) throw new Error(`piece ${id} appears twice`);
    if (!slots.allowOrientationMismatch) {
      const home = puzzle.slotPos[puzzle.pieces[id].home];
      if (!matVec(ROTATIONS[o], home).every((value, axis) => value === puzzle.slotPos[s][axis]))
        throw new Error(`piece ${id} does not fit at slot ${s} in that orientation`);
    }
    seen.add(id);
    st.occ[s] = id;
    st.ori[s] = o;
  }
  if (seen.size !== puzzle.numPieces) throw new Error(`state has ${seen.size} pieces, expected ${puzzle.numPieces}`);
  return st;
}

/** Check the optional CRC-32 suffix on older C1 codes that were already saved. */
function readLegacyC1Checksum(body: string): string {
  const [slots, checksum, extra] = body.split("-");
  if (extra !== undefined || (checksum !== undefined && checksum.length !== 8)) throw new Error("C1 state code has the wrong length");
  if (checksum !== undefined && slotChecksum(slots) !== checksum.toLowerCase()) throw new Error("the code has a typo (its check doesn't match)");
  return slots;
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

// ---------------------------------------------------------------- index codes

/** Letters alone, as an index code is typed. */
const bare = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

/**
 * Index codes: an index 0..n-1, shuffled, times a check prime plus a remainder, written in
 * base 26. `prime` is the largest that fits `letters` letters, which the tests check.
 */
function letterCode(format: StateCodeFormat) {
  const n = format.ranking.positions;
  const { letters, checkPrime: prime, checkRemainder: remainder } = format.index;
  const offset = (n * 414213562373095048n) / 10n ** 18n;
  let fold = 1n;
  while (fold < 2n ** 32n && n % (fold * 2n) === 0n) fold *= 2n; // divides n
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
      const t = bare(code);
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

const indexCodecs = new WeakMap<StateCodeFormat, ReturnType<typeof letterCode>>();
function indexCodec(format: StateCodeFormat) {
  let codec = indexCodecs.get(format);
  if (!codec) {
    codec = letterCode(format);
    indexCodecs.set(format, codec);
  }
  return codec;
}

function stateAt(index: bigint, puzzle: PuzzleDef): State {
  const state = new State(undefined, undefined, puzzle);
  puzzle.stateCode.ranking.unrank(index, state);
  return state;
}

// ---------------------------------------------------------------- either format

// Keep reading codes already saved without prefixes: 24 letters were C2, and
// the original unprefixed format was X2.
function legacyUnprefixedPuzzle(code: string): PuzzleDef {
  return /^[A-Z]{24}$/.test(bare(code)) ? CUBE3 : XCUBE;
}

const prefixOf = (code: string) => code.slice(0, code.indexOf(":") + 1);

/** The prefix identifies the puzzle, including for codes that fail validation. */
export function stateCodePuzzle(code: string): PuzzleDef {
  const prefix = prefixOf(code.trim()).toUpperCase();
  return PUZZLES.find(({ stateCode }) => stateCode.index.prefix === prefix || stateCode.slots.prefix === prefix)
    ?? legacyUnprefixedPuzzle(code);
}

/** Why a state can't be reached by turning, or null if it can. */
export function unreachableReason(st: State): string | null {
  try {
    st.puzzle.stateCode.ranking.rank(st);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** An index code for positions turns can reach, a slot-by-slot one otherwise. */
export function encodeState(st: State): string {
  const format = st.puzzle.stateCode;
  let rank: bigint;
  try {
    rank = format.ranking.rank(st);
  } catch {
    return encodeSlots(st);
  }
  const { prefix, omitPrefixOnWrite } = format.index;
  return (omitPrefixOnWrite ? "" : prefix) + indexCodec(format).encode(rank);
}

/** Read a state code, checking its puzzle when one is expected. */
export function decodeState(code: string, expectedPuzzle?: PuzzleDef): State {
  const c = code.trim();
  const puzzle = stateCodePuzzle(c);
  if (expectedPuzzle && puzzle !== expectedPuzzle) throw new Error(`the state code is for ${puzzle.name}`);
  const format = puzzle.stateCode;
  const prefix = prefixOf(c);
  const upper = prefix.toUpperCase();
  if ((format.slots.caseSensitivePrefix ? prefix : upper) === format.slots.prefix)
    return decodeSlots(c.slice(prefix.length), puzzle);
  if (prefix && upper !== format.index.prefix) throw new Error("not an X-Cube state code");
  return stateAt(indexCodec(format).decode(c.slice(prefix.length)), puzzle);
}

// ---------------------------------------------------------------- format-specific entry points

export const rotsTo = xCubeRanking.rotsTo;
export const X2_POSITIONS = xCubeRanking.positions;
export const CHECK_PRIME = XCUBE.stateCode.index.checkPrime;
export const C2_POSITIONS = cube3Ranking.positions;
export const C2_CHECK_PRIME = CUBE3.stateCode.index.checkPrime;

/** The X2 index of a state; throws with the reason if turns can't reach it. */
export function positionIndex(st: State): bigint {
  const ranking = st.puzzle.stateCode.ranking;
  if (ranking !== xCubeRanking) throw new Error("X2 is an X-Cube state code");
  return ranking.rank(st);
}

export function positionAt(i: bigint): State {
  return stateAt(i, XCUBE);
}

export function encodeX2(st: State): string {
  return indexCodec(XCUBE.stateCode).encode(positionIndex(st));
}

/** The index of a state on the 3x3x3 mechanism; throws if turns can't reach it. */
export function cube3Index(st: State): bigint {
  const ranking = st.puzzle.stateCode.ranking;
  if (ranking !== cube3Ranking) throw new Error("this puzzle does not use the 3x3x3 mechanism");
  return ranking.rank(st);
}

export function cube3At(i: bigint): State {
  return stateAt(i, CUBE3);
}
