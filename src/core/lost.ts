// "Lost?": finding the position a person reached when they followed turns on their own
// puzzle and slipped once, by asking about a few stickers.
//
// The person was following `turns` from `start`, up to the turn they say they made last.
// Each candidate is what one slip gives: a turn made by another amount (the other way, or a
// half turn for a quarter), a turn left out, a turn made twice, an inner turn made as the
// outer one or the reverse (R for r), or as another face's (F for R).
// A turn the puzzle won't make (an outer turn on an incomplete extension) is left out, as
// the person couldn't make it either. With no slip at all among them, an answer can also
// say the puzzle is where it should be. Candidates that look the same are one candidate.
//
// The person may hold the puzzle any way, so the interview first asks which center color is
// up and which is in front, and every candidate is turned whole to be held that way. Where
// no piece shows a side's color (a Pyraminx face: its color is the one its center pieces
// lack), it asks only whether the puzzle is turned over, and every candidate is turned
// every way it can be held, which the questions tell apart along with the slips. Then
// each question is about one spot of the puzzle as held: the color on one face of one
// piece, or whether a spot of an extension holds a piece at all. The question asked is
// the one whose answers split the candidates left most evenly.

import { DIRS, NUM_ROT, ROT_INV, ROTATIONS, matVec, type Vec3 } from "./geometry.ts";
import { buildAppearances } from "./piece-faces.ts";
import { dot } from "./polyhedron.ts";
import { parseAlg, simplify } from "./notation.ts";
import { isExposed } from "./analyze.ts";
import { State, applyTurn, invertTurns, landmarkIndexForDirection, type Color, type PuzzleDef, type Turn } from "./puzzle.ts";

/** Distinct ways the center in a spot can look, regardless of whether Edit puzzle is offered. */
export function centerOrientationChoices(st: State, slot: number): { id: number; ori: number }[] {
  const { puzzle } = st;
  const id = st.occ[slot];
  const piece = puzzle.pieces[id];
  if (piece?.kind !== "center") return [];
  const home = puzzle.slotPos[piece.home], target = puzzle.slotPos[slot];
  const seen = new Set<number>();
  const choices: { id: number; ori: number }[] = [];
  for (let ori = 0; ori < NUM_ROT; ori++) {
    if (matVec(ROTATIONS[ori], home).some((value, axis) => value !== target[axis])) continue;
    const look = puzzle.orientedAppearance[id * NUM_ROT + ori];
    if (seen.has(look)) continue;
    seen.add(look);
    choices.push({ id, ori });
  }
  return choices;
}

/** One way the turns may have gone. */
export interface Candidate {
  /** The turns the person made, as far as this candidate goes: only those the puzzle took (a slip can leave a later outer turn refused). */
  made: Turn[];
  /** What the slipped turn was made as (nothing for a turn left out or no slip). */
  as: Turn[];
  /** A second slip, later in the turns (two stacked mistakes), if this candidate has one. */
  second?: { at: number; slip: Exclude<Candidate["slip"], "none">; as: Turn[] };
  /** Which turn slipped (an index into the turns followed), or -1 for none. */
  at: number;
  /** What happened to that turn. */
  slip: "none" | "amount" | "skipped" | "twice" | "layer" | "face";
  /** The position the made turns give, turned whole to the grip the person holds (once the grip is known). */
  state: State;
  /** The whole-puzzle turns that took `state` from the made turns' position to that grip. */
  grip: Turn[];
  /** The turn followed that the person made last (an index into the turns followed). */
  last: number;
}

/** The face is indexed on the reference piece. Its held normal identifies the face to compare on other pieces. */
export type Question =
  | { kind: "color"; slot: number; face: number; normal: Vec3 }
  | { kind: "filled"; slot: number }
  | { kind: "shape"; slot: number; direction: Vec3 };

/** What a candidate shows at a question's spot: a color, "black" for a face without a sticker, or "yes"/"no". */
type ShapeAnswer = `shape:${number}`;
export type Answer = Color | "black" | "yes" | "no" | ShapeAnswer;

const run = (start: State, turns: readonly Turn[]): State => {
  const st = start.clone();
  for (const t of turns) applyTurn(st, t); // a blocked turn is left out
  return st;
};

/** The same face's turn by the other letter case (r for R, R for r: an outer or wide turn for an inner one, and the reverse); null for slices and rotations. */
function otherLayer(P: PuzzleDef, t: Turn): Turn | null {
  const d = P.moves[t.def];
  if (d.kind !== "inner" && d.kind !== "outer" && d.kind !== "wide") return null;
  const name = d.kind === "inner" ? d.name.toLowerCase() : d.name.toUpperCase();
  const def = P.moveByName.get(name);
  return def === undefined || t.amount >= P.moves[def].order ? null : { def, amount: t.amount };
}

/** The other faces' inner turns, by the same amount (F for R): a turn made on the wrong face. Empty for any other kind of turn. */
function otherFaces(P: PuzzleDef, t: Turn): Turn[] {
  if (P.moves[t.def].kind !== "inner") return [];
  return P.moves.flatMap((d, def) => (d.kind === "inner" && def !== t.def && t.amount < d.order ? [{ def, amount: t.amount }] : []));
}

/**
 * Every distinct-looking position one slip (or none) in `turns` from `start` gives, the
 * right one first. Slips are looked for in the turns from index `from` on.
 */
/** Every way turn t can slip: what it is made as instead (nothing for left out). */
function slipsOf(P: PuzzleDef, t: Turn): { slip: Exclude<Candidate["slip"], "none">; as: Turn[] }[] {
  const out: { slip: Exclude<Candidate["slip"], "none">; as: Turn[] }[] = [];
  for (let a = 1; a < P.moves[t.def].order; a++) if (a !== t.amount) out.push({ slip: "amount", as: [{ def: t.def, amount: a }] });
  out.push({ slip: "skipped", as: [] });
  out.push({ slip: "twice", as: [t, t] });
  const o = otherLayer(P, t);
  if (o) out.push({ slip: "layer", as: [o] });
  for (const f of otherFaces(P, t)) out.push({ slip: "face", as: [f] });
  return out;
}

export function slipCandidates(start: State, turns: readonly Turn[], from = 0, seen = new Set<string>()): Candidate[] {
  const out: Candidate[] = [];
  const add = (tried: Turn[], at: number, slip: Candidate["slip"], as: Turn[], second?: Candidate["second"]) => {
    const state = start.clone();
    const made = tried.filter((t) => applyTurn(state, t));
    const key = state.appearanceKey();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ made, as, at, slip, state, grip: [], last: turns.length - 1, ...(second ? { second } : {}) });
  };
  add([...turns], -1, "none", []);
  turns.forEach((t, i) => {
    if (i < from) return;
    for (const v of slipsOf(start.puzzle, t)) add([...turns.slice(0, i), ...v.as, ...turns.slice(i + 1)], i, v.slip, v.as);
  });
  return out;
}

/**
 * Two slips in the turns from index `from` on (two stacked mistakes: a slip, then another
 * while putting it right), the person stopping after each of `ends` (indices into `turns`;
 * the last turn if none are given), with both slips within `window` turns up to where they
 * stopped. Looks already in `seen` (from one slip, say) are left out.
 */
export function twoSlipCandidates(start: State, turns: readonly Turn[], from = 0, seen = new Set<string>(), ends: readonly number[] = [turns.length - 1], window = Infinity): Candidate[] {
  return [...twoSlips(start, turns, from, seen, ends, window)];
}

/** `twoSlipCandidates` one at a time, so a search for one of them can stop when it finds it (`seen` null: no looks left out). */
export function* twoSlips(start: State, turns: readonly Turn[], from = 0, seen: Set<string> | null = new Set<string>(), ends: readonly number[] = [turns.length - 1], window = Infinity): Generator<Candidate> {
  const stops = [...new Set(ends)].filter((e) => e >= 0 && e < turns.length).sort((x, y) => x - y);
  if (!stops.length) return;
  const last = stops[stops.length - 1];
  for (let i = Math.max(0, from, stops[0] + 1 - window); i < last; i++) {
    // The position before turn i, once: the second slip's variants share it.
    const before = start.clone();
    for (const t of turns.slice(0, i)) applyTurn(before, t);
    // The stops this first slip is within `window` turns of.
    const far = Math.min(last, i + window - 1);
    for (const a of slipsOf(start.puzzle, turns[i])) {
      for (let j = i + 1; j <= far; j++) {
        for (const b of slipsOf(start.puzzle, turns[j])) {
          // Turn by turn after the second slip, a candidate at each stop it may have been.
          const state = before.clone();
          const made = [...turns.slice(0, i), ...[...a.as, ...turns.slice(i + 1, j), ...b.as].filter((t) => applyTurn(state, t))];
          for (let e = j; e <= far; e++) {
            if (e > j && applyTurn(state, turns[e])) made.push(turns[e]);
            if (!stops.includes(e) || i < e + 1 - window) continue;
            // Looks seen before are left out (`seen` null: every one, for a search that stops at the first it wants).
            if (seen) {
              const key = state.appearanceKey();
              if (seen.has(key)) continue;
              seen.add(key);
            }
            yield { made: [...made], as: a.as, at: i, slip: a.slip, second: { at: j, slip: b.slip, as: b.as }, state: state.clone(), grip: [], last: e };
          }
        }
      }
    }
  }
}

/**
 * The first of `cands` that looks like `target` held some way, turned to be held as the
 * target is (by its up and front centers): one search, without turning every candidate.
 */
export function findAsHeld(cands: Iterable<Candidate>, target: State): Candidate | undefined {
  const hold = holdOf(target);
  if (!hold) return undefined;
  const held = symmetryTurns(target.puzzle).map(({ turns }) => run(target, turns));
  // A cheap first look (the colors facing away on the extension spots) before the full one.
  const prints = target.puzzle.extensionFaces && new Set(held.map(outerPrint));
  const keys = new Set(held.map((st) => st.appearanceKey()));
  const want = target.appearanceKey();
  for (const c of cands) {
    if (prints && !prints.has(outerPrint(c.state))) continue;
    if (!keys.has(c.state.appearanceKey())) continue;
    // Held as the target is, turned over or not as well (which no appearance shows).
    const found = heldAs([c], hold).find((h) => h.state.appearanceKey() === want && h.state.over === target.over);
    if (found) return found;
  }
  return undefined;
}

/** Per puzzle, kept once made. */
function perPuzzle<T>(make: (P: PuzzleDef) => T): (P: PuzzleDef) => T {
  const made = new WeakMap<PuzzleDef, T>();
  return (P) => {
    if (!made.has(P)) made.set(P, make(P));
    return made.get(P)!;
  };
}

/** What the extension spots show facing away from the core: equal for positions that look alike. */
function outerPrint(st: State): string {
  let k = "";
  for (const [slot, dir] of st.puzzle.extensionFaces ?? []) {
    k += st.occ[slot] < 0 ? "_" : (axisColors(st.puzzle)[st.occ[slot] * NUM_ROT + st.ori[slot]][dir] ?? "-");
  }
  return k;
}

/**
 * The candidates when the person may misremember which turn they made last: one slip (or
 * none) in the turns up to each of `ends`, in that order (the turn they named first), and
 * no slip up to each of `stops` (stopping anywhere in a step is easy to misremember).
 * Candidates that look alike are one, the earlier kept.
 */
export function endCandidates(start: State, turns: readonly Turn[], ends: readonly number[], stops: readonly number[] = []): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const keep = (c: Candidate) => {
    const key = c.state.appearanceKey();
    if (!seen.has(key)) seen.add(key), out.push(c);
  };
  for (const j of ends) if (j >= 0 && j < turns.length) slipCandidates(start, turns.slice(0, j + 1)).forEach(keep);
  for (const j of stops) if (j >= 0 && j < turns.length) keep({ made: turns.slice(0, j + 1), as: [], at: -1, slip: "none", state: run(start, turns.slice(0, j + 1)), grip: [], last: j });
  return out;
}

/** The center's name as a key, with its colors in Hold line order. */
export function centerColor(st: State, landmarkIndex: number): string | null {
  return st.puzzle.landmark(st, landmarkIndex)?.colors.join("") ?? null;
}

/** The landmark colors on one of the puzzle's sides (an index into landmarkDirs). */
export function sideCenterColors(st: State, side: number): Color[] {
  return st.puzzle.landmark(st, side)?.colors ?? [];
}

/** Names to offer for the hold, excluding the up center and its opposite once known. */
export function centerChoices(P: PuzzleDef, up?: string | null): string[] {
  const names = homeCenterNames(P);
  const knownUp = up && names.includes(up) ? up : null;
  const allowed = new Set(P.symmetries.flatMap((r) => {
    const inverse = ROT_INV[r];
    const [up, front] = P.grips[0].directions;
    const upLandmark = up.direction, frontLandmark = front.direction;
    const heldUp = names[rotatedLandmark(P, inverse, upLandmark)];
    if (knownUp && heldUp !== knownUp) return [];
    const name = names[rotatedLandmark(P, inverse, knownUp ? frontLandmark : upLandmark)];
    return name === null ? [] : [name];
  }));
  if (P.landmarkColors === "single") return P.colors.filter((c) => c !== up && c !== P.opposites[up as Color] && allowed.has(c));
  return names.filter((c): c is string => c !== null && allowed.has(c));
}

const homeCenterNames = perPuzzle((P) => {
  const st = State.solved(P);
  return P.landmarkDirs.map((_, landmarkIndex) => centerColor(st, landmarkIndex));
});

/** The named direction reached by a slot symmetry. */
function rotatedLandmark(P: PuzzleDef, r: number, landmarkIndex: number): number {
  const v = matVec(ROTATIONS[r], P.landmarkDirs[landmarkIndex]);
  const index = landmarkIndexForDirection(P, v);
  if (index < 0) throw new Error(`${P.name}: rotation ${r} takes landmark ${landmarkIndex} outside landmarkDirs`);
  return index;
}
/** Slot symmetries as whole-puzzle turns from the way it is held now. */
const symmetryTurns = perPuzzle((P) => P.symmetryTurns.filter(({ rotation }) => P.symmetries.includes(rotation)).map(({ turns, rotation }) => {
  const inv = ROT_INV[rotation];
  const [up, front] = P.grips[0].directions;
  return { turns, upFrom: rotatedLandmark(P, inv, up.direction), frontFrom: rotatedLandmark(P, inv, front.direction) };
}));

/**
 * How the person says they hold the puzzle: the colors of its up and front centers, or,
 * where no piece shows a side's color (`holdByCenters`), only whether it is turned over.
 */
export type Hold = { up: string; front: string } | { over: boolean };

/**
 * Whether the person can tell their hold by center colors. Not where a side's landmark is
 * the side itself (`landmarkNoun` "face", the Pyraminx): its color shows on no piece
 * until the centers are solved.
 */
export const holdByCenters = (P: PuzzleDef): boolean => P.landmarkNoun !== "face";

/** The hold a person with this puzzle in hand would tell, as it is held now. */
export function holdOf(st: State): Hold | null {
  const P = st.puzzle;
  if (!holdByCenters(P)) return { over: st.over };
  const [up, front] = P.grips[0].directions;
  const upColor = centerColor(st, up.direction), frontColor = centerColor(st, front.direction);
  return upColor && frontColor ? { up: upColor, front: frontColor } : null;
}

/** Whether a turn, made by this amount, turns the whole puzzle over (an odd amount of a turnsOver move). */
const turnsOver = (P: PuzzleDef, t: Turn): boolean => !!P.moves[t.def].turnsOver && t.amount % 2 === 1;

/**
 * Whether the person held the puzzle turned over just before turn k of `turns` (from a
 * start held `startOver`), as the candidate made them: a slip that left out or added a
 * turn-over changes the hold for the turns after it. Turn names follow it.
 */
export function overBefore(P: PuzzleDef, turns: readonly Turn[], startOver: boolean, k: number, c?: Candidate): boolean {
  let over = startOver;
  for (let j = 0; j < k && j < turns.length; j++) if (turnsOver(P, turns[j])) over = !over;
  const flips = (planned: Turn, as: readonly Turn[]) => as.filter((t) => turnsOver(P, t)).length % 2 !== (turnsOver(P, planned) ? 1 : 0);
  if (c && c.slip !== "none" && c.at < k && flips(turns[c.at], c.as)) over = !over;
  if (c?.second && c.second.at < k && flips(turns[c.second.at], c.second.as)) over = !over;
  return over;
}

/** Turns each candidate whole to the hold the person told: by its centers, or every way it can be held, turned over as told. */
export function heldAs(cands: Candidate[], hold: Hold): Candidate[] {
  return "up" in hold ? holdAs(cands, hold.up, hold.front) : everyHold(cands, hold.over);
}

/**
 * Each candidate turned whole every way the puzzle's symmetries hold it (the way it is
 * held first), turned over or not as told, by the puzzle's turn-over move (which moves no
 * piece). Held alike, candidates that look the same are one, the first kept.
 */
function everyHold(cands: Candidate[], over: boolean): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const c of cands) {
    const P = c.state.puzzle;
    const turnOver = P.moves.findIndex((m) => m.turnsOver);
    const from = c.grip.length ? run(c.state, invertTurns(c.grip, P)) : c.state;
    for (const { turns } of symmetryTurns(P)) {
      const grip = [...turns];
      const st = run(from, grip);
      if (st.over !== over && turnOver >= 0) {
        const t = { def: turnOver, amount: 1 };
        applyTurn(st, t);
        grip.push(t);
      }
      const key = st.appearanceKey();
      if (!seen.has(key)) out.push({ ...c, state: st, grip });
      seen.add(key);
    }
  }
  return out;
}

/** Turns each candidate whole so the given centers are up and in front, as the person holds it. */
export function holdAs(cands: Candidate[], up: string, front: string): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const c of cands) {
    const from = c.grip.length ? run(c.state, invertTurns(c.grip, c.state.puzzle)) : c.state;
    const centers = from.puzzle.landmarkDirs.map((_, landmarkIndex) => centerColor(from, landmarkIndex));
    const hold = symmetryTurns(from.puzzle).find(({ upFrom, frontFrom }) => centers[upFrom] === up && centers[frontFrom] === front);
    if (!hold) continue;
    const st = run(from, hold.turns);
    // Held alike, candidates that differ only by a whole rotation look the same.
    const key = st.appearanceKey();
    if (!seen.has(key)) out.push({ ...c, state: st, grip: [...hold.turns] });
    seen.add(key);
  }
  return out;
}


/** The index of the direction nearest v, the first in order when v points equally along two. */
function nearest(directions: readonly Vec3[], v: Vec3): number {
  let best = 0;
  for (let d = 1; d < directions.length; d++) if (dot(v, directions[d]) > dot(v, directions[best]) + 1e-8) best = d;
  return best;
}

/**
 * The puzzle's side nearest a direction, as an index into its landmarkDirs: one of a
 * cube's six sides, or one of the Pyraminx's four faces.
 */
export function nearestSide(P: PuzzleDef, normal: Vec3): number {
  return nearest(P.landmarkDirs, normal);
}

/** The hold the person uses: the puzzle's first grip, or its turned-over one (State.over). */
function heldGripOf(P: PuzzleDef, over = false) {
  return over && P.turnedOver ? P.turnedOver.grip : P.grips[0];
}

const frameUp = perPuzzle((P) => makeFrame(P, false)), frameOver = perPuzzle((P) => makeFrame(P, true));
/** Right, up and front as the puzzle is held, in the puzzle's own coordinates. */
const heldFrame = (P: PuzzleDef, over = false) => (over ? frameOver : frameUp)(P);
function makeFrame(P: PuzzleDef, over: boolean) {
  const unit = (v: Vec3): Vec3 => {
    const length = Math.hypot(...v);
    return [v[0] / length, v[1] / length, v[2] / length];
  };
  const grip = heldGripOf(P, over);
  const up = unit(grip.tumbleUp ?? P.landmarkDirs[grip.directions[0].direction]);
  const toward = P.landmarkDirs[grip.directions[1].direction];
  const along = dot(toward, up);
  const front = unit([toward[0] - along * up[0], toward[1] - along * up[1], toward[2] - along * up[2]]);
  const right: Vec3 = [up[1] * front[2] - up[2] * front[1], up[2] * front[0] - up[0] * front[2], up[0] * front[1] - up[1] * front[0]];
  return [right, up, front] as const;
}

/** A direction as the person holds the puzzle: +x right, +y up, +z toward them. */
function asHeld(P: PuzzleDef, v: Vec3, over = false): Vec3 {
  const [right, up, front] = heldFrame(P, over);
  return [dot(v, right), dot(v, up), dot(v, front)];
}

/**
 * Where a side of the puzzle is as the person holds it, as an index into DIRS (right,
 * left, top, bottom, front, back): the nearest, so a Pyraminx face tilted up toward the
 * person is the side facing them. Turned over (State.over), top and bottom and left and
 * right trade places.
 */
export function heldSide(P: PuzzleDef, side: number, over = false): number {
  return nearest(DIRS, asHeld(P, P.landmarkDirs[side], over));
}

interface HeldFace {
  face: number;
  normal: Vec3;
  /** The nearest of the puzzle's sides (landmarkDirs). */
  side: number;
  /** Whether the face points straight out of that side. */
  aligned: boolean;
  /** The cube direction (DIRS) the face points straight along, or -1: only there can a neighboring piece cover it. */
  cube: number;
  color: Color | null;
}

const heldFaces = perPuzzle((P) => P.pieces.flatMap((piece) => ROTATIONS.map((rotation) =>
  piece.faces.map(({ normal, sticker }, face): HeldFace => {
    const held = matVec(rotation, normal);
    const side = nearestSide(P, held);
    const cube = nearest(DIRS, held);
    return {
      face, normal: held, side, aligned: dot(held, P.landmarkDirs[side]) > 1 - 1e-8,
      cube: dot(held, DIRS[cube]) > 1 - 1e-8 ? cube : -1, color: sticker?.color ?? null,
    };
  }),
)));

/** Whether a face can be seen: one pointing straight along a cube direction can be covered by the piece beside it. */
function faceShows(st: State, slot: number, f: HeldFace): boolean {
  return f.cube < 0 || isExposed(st, slot, f.cube);
}

const axisColors = perPuzzle((P) => heldFaces(P).map((faces) =>
  DIRS.map((_, d) => faces.find((f) => f.cube === d)?.color),
));

function facesAt(st: State, slot: number): readonly HeldFace[] {
  return heldFaces(st.puzzle)[st.occ[slot] * NUM_ROT + st.ori[slot]] ?? [];
}

function faceToward(st: State, q: Extract<Question, { kind: "color" }>): HeldFace | undefined {
  const faces = facesAt(st, q.slot);
  const matches = (f: HeldFace) => dot(f.normal, q.normal) > 1 - 1e-8;
  const face = faces[q.face];
  return face && matches(face) ? face : faces.find(matches);
}

/** The held direction of the face, piece or extension spot as a unit vector. */
export function questionDirection(P: PuzzleDef, q: Question): Vec3 {
  if (q.kind === "color") return q.normal;
  if (q.kind === "shape") {
    const [x, y, z] = q.direction;
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
  }
  return DIRS[P.extensionFaces!.get(q.slot)!];
}

/** The puzzle's side the question is about, as an index into its landmarkDirs. */
export function questionSide(P: PuzzleDef, q: Question): number {
  return nearestSide(P, questionDirection(P, q));
}

/** For a whole-piece question, use the side nearest the face being compared. */
export function pieceShapeQuestion(P: PuzzleDef, q: Extract<Question, { kind: "color" }>): Extract<Question, { kind: "shape" }> {
  return { kind: "shape", slot: q.slot, direction: P.landmarkDirs[nearestSide(P, q.normal)] };
}

/** The face on the shown piece that the question points to, if present. */
export function questionFace(st: State, q: Extract<Question, { kind: "color" }>): number | undefined {
  return faceToward(st, q)?.face;
}

/**
 * Whether a color question's sticker points along none of a cube's six directions, so it
 * is not the face of a grid cell: the Lab rings it by its own outline and checks that the
 * view shows it (the Axis Cube's tilted stickers, every Pyraminx sticker).
 */
export function isOffGridQuestion(q: Question | null): boolean {
  return q?.kind === "color" && dot(q.normal, DIRS[nearest(DIRS, q.normal)]) < 1 - 1e-8;
}

/** Whether a color question's sticker points between the puzzle's sides rather than straight out of one. */
export function isTiltedQuestion(P: PuzzleDef, q: Question | null): boolean {
  return q?.kind === "color" && dot(q.normal, P.landmarkDirs[nearestSide(P, q.normal)]) < 1 - 1e-8;
}

const orientedShapes = perPuzzle((P) => buildAppearances(P.pieces, false));

function shapeAt(st: State, slot: number): ShapeAnswer {
  return `shape:${orientedShapes(st.puzzle)[st.occ[slot] * NUM_ROT + st.ori[slot]]}`;
}

export function samePieceShape(a: State, b: State, slot: number): boolean {
  return a.occ[slot] < 0 || b.occ[slot] < 0 ? a.occ[slot] === b.occ[slot] : shapeAt(a, slot) === shapeAt(b, slot);
}

/** One example of each shape, as held, in candidate order. */
export function shapeChoices(cands: readonly Candidate[], slot: number) {
  const choices = new Map<ShapeAnswer, { id: number; ori: number }>();
  for (const { state } of cands) {
    if (state.occ[slot] < 0) continue;
    const answer = shapeAt(state, slot);
    if (!choices.has(answer)) choices.set(answer, { id: state.occ[slot], ori: state.ori[slot] });
  }
  return choices;
}

/** What a candidate shows at the marked spot. A covered face or empty spot can't be read. */
export function answerOf(st: State, q: Question): Answer | null {
  if (q.kind === "filled") return st.occ[q.slot] >= 0 ? "yes" : "no";
  if (st.occ[q.slot] < 0) return null;
  if (q.kind === "shape") return shapeAt(st, q.slot);
  const f = faceToward(st, q);
  if (f && !faceShows(st, q.slot, f)) return null;
  return f?.color ?? "black";
}

/** Whether a spot can be empty in some shape. */
export const canBeEmpty = (P: PuzzleDef, s: number) => P.extensionFaces?.has(s) ?? false;

/** Top, front and right, as the puzzle is held, are easiest to look at. Bottom and back are hardest. */
function spotCost(P: PuzzleDef, q: Question, over = false): number {
  const p = asHeld(P, P.slotPos[q.slot], over);
  const v = DIRS[heldSide(P, questionSide(P, q), over)];
  let cost = 0;
  if (v[1] < 0 || p[1] < 0) cost += 2;
  if (v[2] < 0 || p[2] < 0) cost += 1;
  if (v[0] < 0) cost += 0.5;
  if (q.kind === "filled") cost += 3;
  return cost;
}

/** Questions about the visible faces of the reference, in held side order. */
function* questions(reference: State): Generator<Question> {
  const P = reference.puzzle;
  const held = (f: HeldFace) => heldSide(P, f.side, reference.over);
  for (let slot = 0; slot < P.numSlots; slot++) {
    const faces = [...facesAt(reference, slot)].sort((a, b) => held(a) - held(b));
    for (const f of faces) {
      if (f.cube >= 0 ? isExposed(reference, slot, f.cube) : f.color !== null) yield { kind: "color", slot, face: f.face, normal: f.normal };
    }
    if (canBeEmpty(P, slot)) yield { kind: "filled", slot };
  }
}

export type ShapeQuestions = "color-only" | "missing-face" | "whole-piece";

/**
 * Whether a question is about a face the person sees without turning anything: the side
 * facing them, or the one on top, as they hold the puzzle.
 */
export function inHeldView(P: PuzzleDef, q: Question, over = false): boolean {
  const side = heldSide(P, questionSide(P, q), over);
  return side === 4 || side === 2;
}

/**
 * The question that splits the candidates best: the fewest left after the worst answer,
 * then the easiest spot to look at. Null when no question tells them apart (or one is left).
 *
 * Where the hold isn't told by center colors (`holdByCenters`: a Pyraminx's faces show no
 * color of their own until its centers are solved), nothing on the puzzle tells the person
 * which face a question means but where it is as they hold it, so the questions about a
 * face they see without turning anything come first (`inHeldView`), and the view turns
 * only once none of those tells the candidates apart. On the cubes, a question names its
 * side by a center color, and the question that splits best is asked wherever it is.
 */
export function bestQuestion(cands: Candidate[], shapes: ShapeQuestions = "whole-piece", previous: Question | null = null): Question | null {
  const P = cands[0]?.state.puzzle;
  return (P && !holdByCenters(P) && chooseQuestion(cands, shapes, previous, true)) || chooseQuestion(cands, shapes, previous, false);
}

function chooseQuestion(cands: Candidate[], shapes: ShapeQuestions, previous: Question | null, inView: boolean): Question | null {
  if (cands.length < 2) return null;
  let best: Question | null = null, bestWorst = Infinity, bestCost = Infinity;
  const shapeSplits = new Map<number, number>();
  const nearby: { question: Question; worst: number; cost: number }[] = [];
  const reference = cands[0].state;
  for (const q of questions(reference)) {
    if (inView && !inHeldView(reference.puzzle, q, reference.over)) continue;
    const groups = new Map<Answer, number>();
    const tilted = q.kind === "color" && isTiltedQuestion(reference.puzzle, q);
    let missingFace = false;
    for (const c of cands) {
      const a = answerOf(c.state, q);
      if (a === null) {
        groups.clear();
        break;
      }
      if (shapes === "missing-face" && tilted && a === "black" && !missingFace && !faceToward(c.state, q)) missingFace = true;
      groups.set(a, (groups.get(a) ?? 0) + 1);
    }
    if (!groups.size) continue;
    const cost = spotCost(reference.puzzle, q, reference.over);
    let question: Question = q;
    let worst = Math.max(...groups.values());
    if (tilted && (shapes === "whole-piece" || missingFace)) {
      // A matching face can belong to a differently shaped piece. Score the whole-piece
      // choices when candidates have different shapes here, even if their colors agree.
      if (!shapeSplits.has(q.slot)) {
        const counts = new Map<ShapeAnswer, number>();
        for (const { state } of cands) {
          const answer = shapeAt(state, q.slot);
          counts.set(answer, (counts.get(answer) ?? 0) + 1);
        }
        shapeSplits.set(q.slot, Math.max(...counts.values()));
      }
      const shapeWorst = shapeSplits.get(q.slot)!;
      if (shapeWorst < cands.length) {
        question = pieceShapeQuestion(reference.puzzle, q);
        worst = shapeWorst;
      }
    }
    if (worst === cands.length) continue;
    if (previous) nearby.push({ question, worst, cost });
    if (worst < bestWorst || (worst === bestWorst && cost < bestCost)) (best = question), (bestWorst = worst), (bestCost = cost);
  }
  if (!previous || !best) return best;
  // Prefer looking near the last spot among questions with a comparable split.
  const limit = bestWorst + Math.floor(cands.length / 10);
  const P = reference.puzzle, origin = P.slotPos[previous.slot];
  const from = questionDirection(P, previous);
  let closest = Infinity, easiest = Infinity, split = Infinity;
  for (const { question, worst, cost } of nearby) {
    if (worst > limit) continue;
    const p = P.slotPos[question.slot];
    const distance = Math.hypot(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]) + 2 * (1 - dot(questionDirection(P, question), from));
    if (distance < closest || distance === closest && (worst < split || worst === split && cost < easiest)) {
      best = question;
      closest = distance;
      easiest = cost;
      split = worst;
    }
  }
  return best;
}

/** The answers the candidates give to q, each once, in a fixed order. */
export function answersTo(cands: Candidate[], q: Question): Answer[] {
  if (q.kind === "shape") return [...shapeChoices(cands, q.slot).keys()];
  const order: Answer[] = [...(cands[0]?.state.puzzle.colors ?? []), "black", "yes", "no"];
  const set = new Set(cands.map((c) => answerOf(c.state, q)));
  return order.filter((a) => set.has(a));
}

/** The candidates that give answer a to q. */
export function narrow(cands: Candidate[], q: Question, a: Answer): Candidate[] {
  return cands.filter((c) => answerOf(c.state, q) === a);
}

/**
 * The turns that take a candidate's position, held as the person holds it, back to where
 * its made turns from index `from` began (back to `start`, as it was held, by default).
 */
export function wayBack(c: Candidate, from = 0): Turn[] {
  return simplify(invertTurns([...c.made.slice(from), ...c.grip], c.state.puzzle), c.state.puzzle);
}
