// Only the X-Cube changes shape; its editor follows the rules of its core and extensions.
import { axisRotation, DIRS, matVec, NUM_ROT, ROT_DIR, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { isExposed } from "./analyze.ts";
import { CUBE3, XCUBE, NUM_SLOTS, SLOT_NEIGHBOR, SLOT_POS, State, slotAt, type Color } from "./puzzle.ts";
import { UNPAINTED, outwardDir, cap, problem, numberWord, type FaceColors, type Problem } from "./edit.ts";

const ALL_ROTS = [...Array(NUM_ROT).keys()];
const CENTER_SLOTS = DIRS.map((d) => slotAt(d));

// ---------------------------------------------------------------- shape editing
//
// The shape is which outer spots are filled, and it follows from the core alone: a core
// corner has outer pieces on two of its three sides, a core single edge on one of its
// two, a core double edge on both, and the centers of two opposite faces have no
// extension center. A shape edit moves real pieces, each as a rotation of the whole
// puzzle would carry it, so the result is always a position that can be drawn and fitted.
// The one thing such a move can leave wrong is the sum of the core corners' twists, which
// reachableXCube reports.

/** The core slot the piece in outer slot s rests against. */
const coreOf = (s: number) => SLOT_NEIGHBOR[s * 6 + (outwardDir(s) ^ 1)];
/** The outer slots against core slot c. */
const outerOf = (c: number) => [0, 1, 2, 3, 4, 5].map((d) => SLOT_NEIGHBOR[c * 6 + d]).filter((n) => n >= 0 && outwardDir(n) >= 0);
/** How many coordinates of slot s are not zero: 3 for a corner, 2 for an edge, 1 for a center. */
const span = (s: number) => SLOT_POS[s].filter((c) => c !== 0).length;
const carries = (r: number, from: number, to: number) => slotAt(matVec(ROTATIONS[r], SLOT_POS[from])) === to;

/** One piece's part in a shape edit: from a slot to a slot, turned by rotation `rot`. */
export interface Carry {
  from: number;
  to: number;
  rot: number;
}

/**
 * How the piece in outer slot s can move by itself, as real pieces move:
 * - "swing": it moves at once (around its core corner or core single edge to the bare
 *   side, or, an extension center, with the one opposite it to the faces that have none);
 * - "lift": it is against a core double edge and can go to any of `targets`, the bare
 *   sides of the core single edges;
 * - null: nothing (an empty slot or a core piece).
 */
function shapeTap(shape: State, s: number): { kind: "swing" } | { kind: "lift"; targets: number[] } | null {
  if (s < 0 || shape.occ[s] < 0 || outwardDir(s) < 0) return null;
  const c = coreOf(s);
  if (span(c) !== 2 || outerOf(c).some((n) => shape.occ[n] < 0)) return { kind: "swing" };
  const targets: number[] = [];
  for (let e = 0; e < NUM_SLOTS; e++) {
    if (outwardDir(e) >= 0 || span(e) !== 2) continue;
    const bare = outerOf(e).filter((n) => shape.occ[n] < 0);
    if (bare.length === 1) targets.push(bare[0]);
  }
  return { kind: "lift", targets };
}

/** The pieces a tap on slot s moves (see shapeTap); `target` is where a lifted piece goes. */
function carriesFor(shape: State, s: number, target?: number): Carry[] | null {
  const tap = shapeTap(shape, s);
  if (!tap) return null;
  const c = coreOf(s);
  if (tap.kind === "lift") {
    if (target === undefined || !tap.targets.includes(target)) return null;
    const b = coreOf(target);
    // The double edge and the single edge trade places, the single edge's sticker to the side left bare.
    return [
      { from: s, to: target, rot: ALL_ROTS.find((r) => carries(r, s, target))! },
      { from: c, to: b, rot: ALL_ROTS.find((r) => carries(r, c, b))! },
      { from: b, to: c, rot: ALL_ROTS.find((r) => carries(r, b, c) && ROT_DIR[r * 6 + outwardDir(target)] === outwardDir(s))! },
    ];
  }
  if (span(c) === 1) {
    // A quarter turn of all the centers about the axis that keeps its extension centers.
    const axis = [0, 1, 2].find((a) => a !== outwardDir(s) >> 1 && shape.occ[SLOT_NEIGHBOR[CENTER_SLOTS[a * 2] * 6 + a * 2]] >= 0);
    if (axis === undefined) return null;
    const rot = axisRotation(axis, 1);
    const moved = CENTER_SLOTS.flatMap((x, d) => [x, SLOT_NEIGHBOR[x * 6 + d]]).filter((x) => x >= 0 && shape.occ[x] >= 0);
    return moved.map((from) => ({ from, to: slotAt(matVec(ROTATIONS[rot], SLOT_POS[from])), rot }));
  }
  // A turn of the core piece, with the outer pieces on it, that leaves side s bare.
  const bare = outerOf(c).find((n) => shape.occ[n] < 0);
  if (bare === undefined) return null;
  const rot = ALL_ROTS.find((r) => carries(r, c, c) && carries(r, bare, s))!;
  return [c, ...outerOf(c).filter((n) => shape.occ[n] >= 0)].map((from) => ({ from, to: slotAt(matVec(ROTATIONS[rot], SLOT_POS[from])), rot }));
}

/** The position after the piece in slot s moves (see shapeTap), or null if it can't; `target` is where a lifted piece goes. */
function editShape(shape: State, s: number, target?: number): { shape: State; carries: Carry[] } | null {
  const list = carriesFor(shape, s, target);
  if (!list) return null;
  const st = shape.clone();
  for (const { from } of list) st.occ[from] = -1;
  for (const { from, to, rot } of list) {
    st.occ[to] = shape.occ[from];
    st.ori[to] = ROT_MUL[rot * NUM_ROT + shape.ori[from]];
  }
  return { shape: st, carries: list };
}

// A shape being edited may be wrong for a while, as paint may. A draft is a real position
// (`shape`) and the changes tapped since that no moves of real pieces
// account for yet: extension pieces taken away (`removed`) and blank ones put in
// (`added`). When the changed shape is one the puzzle can have (draftProblems finds
// nothing), the changes are made by moving real pieces and the two sets empty.

export interface Draft {
  shape: State;
  /** Outer slots filled in `shape` that have been emptied. */
  removed: Set<number>;
  /** Outer slots empty in `shape` that have been filled. */
  added: Set<number>;
  /**
   * For a core piece with more bare spots than its one sticker, the bare spot its sticker
   * faces, as a tap with a color chose it (core slot → outer spot). Kept while that spot is
   * bare; see `stickerSpot`.
   */
  faces?: Map<number, number>;
}

/** Whether slot s is filled in the draft's shape. */
export const draftFilled = (d: Draft, s: number) => (d.shape.occ[s] >= 0 && !d.removed.has(s)) || d.added.has(s);

const EDGE_SLOTS = ALL_SLOTS().filter((s) => outwardDir(s) < 0 && span(s) === 2);
function ALL_SLOTS() {
  return [...Array(NUM_SLOTS).keys()];
}
const filledOn = (d: Draft, c: number) => outerOf(c).filter((n) => draftFilled(d, n));

/** The empty spots a tap can fill: every outer spot without a piece (each is against a core piece). */
export function draftSpots(d: Draft): number[] {
  return ALL_SLOTS().filter((s) => outwardDir(s) >= 0 && !draftFilled(d, s));
}

const CORNER_SLOTS = ALL_SLOTS().filter((s) => outwardDir(s) < 0 && span(s) === 3);

/** What keeps the draft's shape from being one the puzzle can have, apart from the core corners' twists. */
export function draftProblems(d: Draft): Problem[] {
  const out: Problem[] = [];
  const count = (n: number, one: string, many: string, limit: string) =>
    n > 4 ? `${cap(numberWord(n))} ${many}, but there can be only four` : `${n ? `Only ${numberWord(n)}` : "No"} ${n === 1 ? one : many}, but ${limit}`;
  // Core pieces with a number of extensions none of them can have: a problem for each,
  // since each is fixed on its own.
  const wrong = (slots: number[], text: string) => {
    for (const c of slots) out.push(problem(text, [c]));
  };
  wrong(CORNER_SLOTS.filter((c) => filledOn(d, c).length === 0), "This core corner has no extensions, but it has to have two");
  wrong(CORNER_SLOTS.filter((c) => filledOn(d, c).length === 1), "This core corner has only one extension, but it has to have two");
  wrong(CORNER_SLOTS.filter((c) => filledOn(d, c).length > 2), "This core corner has three extensions, but it can have only two");
  wrong(EDGE_SLOTS.filter((c) => filledOn(d, c).length === 0), "This core edge has no extensions, but it has to have one or two");
  const doubles = EDGE_SLOTS.filter((c) => filledOn(d, c).length === 2);
  if (doubles.length !== 4) out.push(problem(count(doubles.length, "core edge has two extensions", "core edges have two extensions", "there must be four"), doubles.length > 4 ? doubles : []));
  const bare = CENTER_SLOTS.filter((c) => filledOn(d, c).length === 0);
  if (bare.length !== 2) out.push(problem(count(6 - bare.length, "center has an extension center", "centers have an extension center", "there must be four"), []));
  else if (CENTER_SLOTS.indexOf(bare[0]) >> 1 !== CENTER_SLOTS.indexOf(bare[1]) >> 1) out.push(problem("The two centers without an extension center must be opposite each other", bare));
  if (!out.length) return out;
  const taps = shapeTaps(d);
  return out.map((p) => shapeHint(d, p, taps));
}

/**
 * The spots the fewest taps change on the way to a shape the puzzle can have. A shape is
 * one when every core corner has two of its three spots filled, every core edge one or
 * both of its two (both on exactly four of them), and every center its one spot filled but
 * for two opposite ones; so each core piece is chosen on its own, but for which four edges
 * have two, which two centers have none, and the corners' twists, which the bare spots set
 * and which must add up to whole turns (so of a corner's two bare spots, the one that keeps
 * the twists whole is the one to fill). A spot is in the answer when some way with the
 * fewest taps changes it (the least cost with that spot forced to change is the least).
 */
/**
 * How far a core corner is twisted when spot `bare` is its bare one: none with it up or
 * down, else a third of a turn one way or the other, by which side and the corner's
 * handedness. Turns keep the sum over the corners a whole number of turns.
 */
function cornerTwist(c: number, bare: number): number {
  const axis = outwardDir(bare) >> 1;
  const [x, y, z] = SLOT_POS[c];
  return axis === 1 ? 0 : (axis === 0) === x * y * z > 0 ? 1 : 2;
}

function shapeTaps(d: Draft): number[] {
  const BIG = 1000;
  const cost = (forced: number) => {
    const at = (t: number, want: boolean) => (want === draftFilled(d, t) ? (t === forced ? BIG : 0) : 1);
    // Corners: which spot is bare, with the twists adding up to a whole turn (by dynamic
    // programming over the sum, mod 3).
    let sums = [0, BIG, BIG];
    for (const c of CORNER_SLOTS) {
      const o = outerOf(c);
      const next = [BIG, BIG, BIG];
      o.forEach((bare, drop) => {
        const k = o.reduce((sum, t, i) => sum + at(t, i !== drop), 0);
        const w = cornerTwist(c, bare);
        for (let r = 0; r < 3; r++) next[(r + w) % 3] = Math.min(next[(r + w) % 3], sums[r] + k);
      });
      sums = next;
    }
    let total = sums[0];
    const extra: number[] = [];
    for (const c of EDGE_SLOTS) {
      const [a, b] = outerOf(c);
      const one = Math.min(at(a, true) + at(b, false), at(a, false) + at(b, true));
      total += one;
      extra.push(at(a, true) + at(b, true) - one);
    }
    total += extra.sort((x, y) => x - y).slice(0, 4).reduce((x, y) => x + y, 0);
    total += Math.min(...[0, 1, 2].map((k) => CENTER_SLOTS.reduce((sum, c, i) => sum + outerOf(c).reduce((t2, t) => t2 + at(t, i >> 1 !== k), 0), 0)));
    return total;
  };
  const least = cost(-1);
  if (!least) return [];
  return ALL_SLOTS().filter((t) => outwardDir(t) >= 0 && cost(t) === least);
}

/**
 * A shape problem with what to tap: of the spots the fewest taps change (`taps`), those on
 * the core pieces the problem names (or of the kind it is about, when it names none),
 * taking one away before putting one in, each haloed ("This extension should probably be
 * removed", "An extension should probably be added here"). One tap at a time: the next
 * problem's hint goes on from there.
 */
function shapeHint(d: Draft, p: Problem, taps: number[]): Problem {
  if (!taps.length) return p;
  const about = (t: number) =>
    p.slots.length ? p.slots.includes(coreOf(t)) || p.slots.includes(t) : / centers? /.test(p.text) ? span(coreOf(t)) === 1 : / core edges? /.test(p.text) ? span(coreOf(t)) === 2 : true;
  const mine = taps.filter(about);
  const pool = mine.length ? mine : taps;
  const off = pool.filter((t) => draftFilled(d, t));
  const pick = off.length ? off : pool;
  const noun = pick.every((t) => span(coreOf(t)) === 1) ? "extension center" : "extension";
  // A problem about one core corner or edge is fixed on that piece and nowhere else, so
  // what to do is certain and said plainly. Which of its spots is a guess only when the
  // halo marks fewer than all the spots that could be: then "probably". A core corner with
  // none must get two.
  const own = p.slots.length === 1 && (span(p.slots[0]) === 3 || span(p.slots[0]) === 2) && outwardDir(p.slots[0]) < 0 ? (span(p.slots[0]) === 3 ? "corner" : "edge") : null;
  const two = !off.length && own === "corner" && !filledOn(d, p.slots[0]).length;
  const could = own ? outerOf(p.slots[0]).filter((t) => draftFilled(d, t) === !!off.length).length : 0;
  const which = pick.length >= could ? (pick.length > 1 && !two ? " in one of these spots" : "") : off.length
    ? pick.length === 1 ? ", probably the circled one" : ", probably one of the circled ones"
    : pick.length === 1 ? ", probably here" : two && pick.length === 2 ? ", probably in these spots" : ", probably in one of these spots";
  const text = own
    ? off.length
      ? `Remove an ${noun} from this ${own}${which === " in one of these spots" ? "" : which}`
      : `Add ${two ? `two ${noun}s` : `an ${noun}`} to this ${own}${which}`
    : off.length
      ? pick.length === 1
        ? `This ${noun} should probably be removed`
        : `One of these ${noun}s should probably be removed`
      : `An ${noun} should probably be added ${pick.length === 1 ? "here" : "in one of these spots"}`;
  // The halo marks the extensions to take away, or the empty spots to fill (the Lab draws a
  // glass box in each, haloed).
  // "This core corner" and "this extension" (or "here") are both pointed at.
  // A core corner with three extensions is hidden on every side, so the halo marks it by
  // all three: the ones the hint means to take away are circled.
  const marks = own && off.length && which.includes("circled") ? pick.map((slot) => ({ slot, face: -1 })) : undefined;
  return { text: `${p.text}. ${text}`, slots: [...new Set([...p.slots, ...pick])], taps: pick, ...(marks ? { marks } : {}) };
}

/** Makes the draft's changes by moving real pieces, if its shape is one the puzzle can have. */
function settle(d: Draft) {
  if (!d.removed.size && !d.added.size) return;
  if (draftProblems(d).length) return;
  const want = ALL_SLOTS().map((s) => draftFilled(d, s));
  let shape = d.shape;
  for (let guard = 0; guard < 64; guard++) {
    // A piece that should not be where it is goes where one is missing.
    let next: ReturnType<typeof editShape> = null;
    for (const s of ALL_SLOTS()) {
      if (shape.occ[s] < 0 || want[s] || outwardDir(s) < 0) continue;
      const tap = shapeTap(shape, s);
      const target = tap?.kind === "lift" ? tap.targets.find((t) => want[t]) : undefined;
      if (tap?.kind === "lift" && target === undefined) continue;
      if ((next = editShape(shape, s, target))) break;
    }
    if (!next) break;
    shape = next.shape;
  }
  if (ALL_SLOTS().some((s) => shape.occ[s] >= 0 !== want[s])) return;
  d.shape = shape;
  d.removed.clear();
  d.added.clear();
}

/**
 * A tap with the Shape tool on slot s, changing only what is tapped:
 * - an extension piece goes away;
 * - an empty spot (draftSpots) gets a piece;
 * - a core corner or core single edge turns, with the pieces on it, when they are real
 *   (no change waits on them).
 * Returns null if the tap does nothing; otherwise what it does to the paint (see
 * repaint) and the real pieces the tap itself moved (`carries`, to animate).
 */
export function draftTap(d: Draft, s: number): TapResult | null {
  if (s < 0) return null;
  if (outwardDir(s) < 0) {
    // A tap on the core piece itself turns its unit: a corner clockwise as seen from
    // outside (a second tap gives the third way it can sit), a single edge over.
    const on = filledOn(d, s);
    if (outerOf(s).some((n) => d.removed.has(n) || d.added.has(n))) return null;
    const [bare] = outerOf(s).filter((n) => !draftFilled(d, n));
    const p = SLOT_POS[s];
    const clockwise = (n: number) => {
      const a = DIRS[outwardDir(bare)], b = DIRS[outwardDir(n)];
      return (a[1] * b[2] - a[2] * b[1]) * p[0] + (a[2] * b[0] - a[0] * b[2]) * p[1] + (a[0] * b[1] - a[1] * b[0]) * p[2] < 0;
    };
    const turn = span(s) === 3 ? on.find(clockwise) : span(s) === 2 && on.length === 1 ? on[0] : undefined;
    const next = turn === undefined ? null : editShape(d.shape, turn);
    if (!next) return null;
    d.shape = next.shape;
    return { carries: next.carries, unpaint: unitOf(s).flatMap(faces), move: [] };
  }
  const set = (t: number, on: boolean) => {
    const [undo, mark] = on ? [d.removed, d.added] : [d.added, d.removed];
    if (!undo.delete(t)) mark.add(t);
  };
  // Each face of a piece that comes covers the face of whatever is behind it, seen from
  // that side, and takes that face's color; a piece that goes leaves each of its colors
  // on the face it bares behind it. But not on the face away from the core: the core
  // piece's sticker it covers is white or yellow, which an extension piece never shows
  // there, and its own color there is a side color, which a core piece never shows. Each
  // of the two keeps its own color, unseen while covered or empty: the core face bared
  // again shows the color it had, and a piece put back shows the color it had.
  const comes = !draftFilled(d, s);
  const out = outwardDir(s);
  const pairs: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    const n = SLOT_NEIGHBOR[s * 6 + (k ^ 1)];
    if (n >= 0 && draftFilled(d, n) && k !== out) pairs.push([n * 6 + k, s * 6 + k]);
  }
  set(s, comes);
  settle(d);
  return {
    carries: [],
    unpaint: [...faces(s).filter((f) => f !== s * 6 + out), ...pairs.map(([behind]) => behind)],
    move: pairs.map(([behind, own]) => (comes ? [behind, own] : [own, behind])),
  };
}

/**
 * What a Shape tool tap does: the real pieces it moved (to animate), the faces (slot * 6
 * + direction) whose stickers are no longer the ones painted (`unpaint`: the whole unit when
 * it turns; when a piece only comes or goes, its own spot but for its face away from
 * the core, and every other face it covers or bares, on neighbors alike), and the paint
 * that moves from face to face (`move`, by slot * 6 + direction: from each face a piece
 * that comes covers to its own face over it, seen from the same side, and back when it
 * goes; never between its face away from the core and the core piece's face behind it,
 * which each keep their own).
 */
export interface TapResult {
  carries: Carry[];
  unpaint: number[];
  move: [from: number, to: number][];
}

/** The paint after a tap (see TapResult): what it moves goes with it, and the rest of what it changed is cleared. */
export function repaint(paint: readonly (Color | undefined)[], tap: TapResult): (Color | undefined)[] {
  const out = paint.slice();
  for (const f of tap.unpaint) out[f] = undefined;
  for (const [from, to] of tap.move) out[to] = paint[from];
  return out;
}

/** The six faces of slot s, by slot * 6 + direction. */
const faces = (s: number) => [0, 1, 2, 3, 4, 5].map((k) => s * 6 + k);

/** The core slot and outer slots of the unit outer slot s belongs to: a core piece with the spots against it. */
function unitOf(s: number): number[] {
  const c = outwardDir(s) < 0 ? s : coreOf(s);
  return [c, ...outerOf(c)];
}

/**
 * What the draft's shape shows, given the stickers painted so far (`paint`, by slot * 6 +
 * direction). An outer piece's stickers are on the faces nothing can touch. A core
 * piece's one is where the piece in the shape has it, when that face is bare: the
 * sticker drawn there can always be painted, even while the shape is wrong (a core corner
 * with one extension has two bare sides, and the sticker is on one of them). When that
 * face is covered, it is on the piece's bare side, if it has just one (a core edge with
 * pieces on both sides has none). A sticker without paint is UNPAINTED.
 */
export function draftColors(d: Draft, paint: readonly (Color | undefined)[]): FaceColors {
  if (d.shape.puzzle === CUBE3) {
    return Array.from({ length: d.shape.puzzle.numSlots * 6 }, (_, i) =>
      isExposed(d.shape, Math.floor(i / 6), i % 6) ? (paint[i] ?? UNPAINTED) : undefined,
    );
  }
  const out: FaceColors = new Array(NUM_SLOTS * 6).fill(undefined);
  const hinted = hintedSpots(d);
  for (const s of ALL_SLOTS()) {
    if (!draftFilled(d, s)) continue;
    const outer = outwardDir(s) >= 0;
    const open = (dir: number) => {
      const n = SLOT_NEIGHBOR[s * 6 + dir];
      return n !== -2 && !(n >= 0 && draftFilled(d, n));
    };
    const spot = outer ? -1 : stickerSpot(d, s, hinted);
    for (let dir = 0; dir < 6; dir++) {
      const n = SLOT_NEIGHBOR[s * 6 + dir];
      if (!open(dir)) continue;
      const sticker = outer ? n === -1 : n === spot;
      out[s * 6 + dir] = sticker ? (paint[s * 6 + dir] ?? UNPAINTED) : null;
    }
  }
  return out;
}

/**
 * The bare spot a core piece's one sticker faces in the draft, or -1 for none: the one
 * chosen by a tap (`Draft.faces`); else, where the piece has more bare spots than one,
 * the one the shape hint leaves bare (`hintedSpots`: the hint fills the others); else the
 * face the piece in the shape has its sticker on, if bare; else its only bare spot.
 */
function stickerSpot(d: Draft, s: number, hinted: Map<number, number>): number {
  const bare = outerOf(s).filter((n) => !draftFilled(d, n));
  if (!bare.length) return -1;
  const chosen = d.faces?.get(s);
  if (chosen !== undefined && bare.includes(chosen)) return chosen;
  const hint = hinted.get(s);
  if (hint !== undefined && bare.includes(hint)) return hint;
  if (d.shape.occ[s] >= 0) {
    const was = bare.find((n) => d.shape.colorAt(s, [0, 1, 2, 3, 4, 5].find((dir) => SLOT_NEIGHBOR[s * 6 + dir] === n)!) !== null);
    if (was !== undefined) return was;
  }
  return bare.length === 1 ? bare[0] : -1;
}

/**
 * For each core piece with more than one bare spot, the one bare spot the shape hint's
 * taps leave bare, when there is exactly one (the hint fills the rest): so a sticker isn't
 * drawn where the hint says to put an extension. Only while the shape is wrong.
 */
function hintedSpots(d: Draft): Map<number, number> {
  const out = new Map<number, number>();
  const many = ALL_SLOTS().filter((s) => outwardDir(s) < 0 && draftFilled(d, s) && outerOf(s).filter((n) => !draftFilled(d, n)).length > 1);
  if (!many.length || (!d.removed.size && !d.added.size)) return out;
  const taps = new Set(shapeTaps(d));
  for (const s of many) {
    const left = outerOf(s).filter((n) => !draftFilled(d, n) && !taps.has(n));
    if (left.length === 1) out.set(s, left[0]);
  }
  return out;
}

/**
 * The outer spot a tap on face `dir` of core piece s would put its sticker against: that
 * face's spot when it is bare and the piece has more than one bare spot (so the sticker
 * could be on either); else -1.
 */
export function stickerChoice(d: Draft, s: number, dir: number): number {
  if (d.shape.puzzle !== XCUBE || outwardDir(s) >= 0 || !draftFilled(d, s)) return -1;
  const n = SLOT_NEIGHBOR[s * 6 + dir];
  const bare = outerOf(s).filter((t) => !draftFilled(d, t));
  return bare.length > 1 && bare.includes(n) ? n : -1;
}
