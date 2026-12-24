// Editing a position: its shape, and the colors of its stickers.
//
// The Lab's editor (Edit puzzle) lets the owner set the shape (shape editing, in edit-shape.ts) and paint the stickers that can be seen. fitColors finds a state with that shape whose
// visible faces show exactly those colors, using each piece once, or says why there is
// none. Faces that can't be seen (pressed against a neighbor) are not constrained, so
// hidden pieces and the hidden faces of visible ones are filled in as needed, keeping
// the starting state wherever possible.
//
// Three levels of validity:
// - "pieces": every slot can hold a real piece showing those colors, each piece once;
// - "possible": also obeys the puzzle's local pose and color rules;
// - "reachable": some state showing those colors can be reached by turning.
//
// Reachable. Many states show the same colors: look-alike core pieces can trade places,
// and pieces and faces nobody can see can be anything. The colors are reachable when
// any one of those states is. Turns keep six things true (serialize.ts lists them), and
// the paint settles fewer of them than it seems:
// - Every sticker of an outer corner or outer edge is on a face nothing can cover, so the
//   paint settles which outer piece is in each spot and how it is turned, and the
//   outward-color rule is the whole of what turns demand of that.
// - A core corner or core single edge shows its one sticker on its one bare face, so the
//   shape settles the corner twists and the single edges' flips. A shape that turns made
//   has them right.
// - The center colors must be arranged as turning the whole puzzle arranges them. The
//   paint settles this, and it is the one thing the paint can get wrong.
// - Every parity can be put right without changing what shows: flipping a core double
//   edge (never seen) fixes the flip sum; trading two look-alike core single edges fixes
//   the outer swap parity, because it trades the sites of the outer edges on them; trading
//   two look-alike core corners then fixes the core swap parity; a quarter turn of a
//   white or yellow center, and of an extension center, fixes the two center spin sums.
// So colors that are "possible" are reachable exactly when the centers are arranged
// right. reachableXCube doesn't rely on that argument: it builds the state and has
// unreachableReason check it.

import { UNPAINTED, outwardDir, cap, problem, numberWord, ALL_ROTS, CENTER_SLOTS, type Draft } from "./edit-common.ts";
import { shapeDraftColors } from "./edit-shape.ts";
import { axisRotation, DIRS, matVec, NUM_ROT, ROT_DIR, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { gridOf } from "./grid.ts";
import { gridStickerColor, hasColor, pieceStickerColors } from "./piece-faces.ts";
import { isExposed } from "./analyze.ts";
import { fixedOrbitReachability } from "./edit-reachability.ts";
import { AXIS_CUBE, PYRAMINX, COLOR_NAME, CUBE3, XCUBE, PIECES, FACE_COLOR, NUM_SLOTS, SLOT_NEIGHBOR, SLOT_POS, State, slotAt, type Color, type Kind, type PuzzleDef } from "./puzzle.ts";
import { rotsTo, unreachableReason } from "./serialize.ts";

/** A sticker that hasn't been painted: it may be any color. */
export { UNPAINTED, draftFilled } from "./edit-common.ts";
export type { Draft } from "./edit-common.ts";
/**
 * The grid editor paints square cells, indexed by slot * 6 + direction: a color for a visible sticker, UNPAINTED for a
 * sticker of any color, null for a visible face without a sticker (black plastic),
 * undefined for a face that can't be seen.
 */
export type FaceColors = (Color | typeof UNPAINTED | null | undefined)[];

/** The visible colors of the grid cells for the editor. */
export function visibleColors(st: State): FaceColors {
  const out: FaceColors = new Array(st.puzzle.numSlots * 6).fill(undefined);
  if (!st.puzzle.gridFaces) return out;
  for (let s = 0; s < st.puzzle.numSlots; s++) {
    if (st.occ[s] < 0) continue;
    for (let d = 0; d < 6; d++) if (isExposed(st, s, d)) out[s * 6 + d] = st.colorAt(s, d);
  }
  return out;
}

export interface Fit {
  /** "pieces", "possible" or "reachable" (see above); null when the colors can't be real pieces. */
  level: "pieces" | "possible" | "reachable" | null;
  /**
   * A state with the shape and these colors: one that turns can reach when level is
   * "reachable", one obeying the puzzle's local rules when it is "possible", if a fit is available.
   */
  state: State | null;
  /** Why the colors fall short of "reachable". Empty when level is "reachable". */
  problems: Problem[];
}

export interface Problem {
  /** What's wrong, in the owner's terms. It doesn't say where: the Lab points the slots out. */
  text: string;
  /** The slots it is about. */
  slots: number[];
  /**
   * What its hint calls "circled": stickers (slot, grid direction or index into the piece's faces) its colors can't tell
   * apart, or whole pieces (face -1) its halo can't tell apart.
   */
  marks?: { slot: number; face: number }[];
  /** For a shape problem, the spots its hint says to tap: extensions to take away or empty spots to fill. */
  taps?: number[];
}

/** What a problem's spots should probably show instead: its words, and where it means. */
export interface Hint {
  text: string;
  /** The one spot the hint is about, when the problem names several. */
  slots?: number[];
  marks?: { slot: number; face: number }[];
  /** Said on to the problem's sentence after a comma, not as a sentence of its own. */
  clause?: boolean;
}

/** "red, yellow, and orange". */
function listColors(cs: Color[], and = "and"): string {
  const n = cs.map((c) => COLOR_NAME[c]);
  return n.length < 3 ? n.join(` ${and} `) : `${n.slice(0, -1).join(", ")}, ${and} ${n[n.length - 1]}`;
}

/** The order colors are listed in. */
const COLOR_ORDER: Color[] = ["W", "Y", "G", "B", "R", "O"];

/** The colors showing on slot s (a color twice if painted twice), in COLOR_ORDER. */
function shownColors(colors: FaceColors, s: number): Color[] {
  const out: Color[] = [];
  for (let d = 0; d < 6; d++) {
    const c = colors[s * 6 + d];
    if (c && c !== UNPAINTED) out.push(c);
  }
  return out.sort((a, b) => COLOR_ORDER.indexOf(a) - COLOR_ORDER.indexOf(b));
}

/** The pieces that can compete for a slot in the current shape. */
const kindOf = (shape: State, s: number) => shape.puzzle.pieces[shape.occ[s]].kind;
const piecesOf = (puzzle: PuzzleDef, kind: string) => puzzle.pieces.filter((c) => c.kind === kind);
const oneSticker = (puzzle: PuzzleDef, kind: string) => piecesOf(puzzle, kind).every((c) => pieceStickerColors(c).length <= 1);

function noPiece(shape: State, rules: ColorRules, s: number, cs: Color[]): string {
  const { puzzle } = shape;
  const kind = kindOf(shape, s);
  const sameKind = piecesOf(puzzle, kind);
  const [singular] = rules.kindNames[kind];
  const can = new Set(sameKind.flatMap(pieceStickerColors));
  const allowed = listColors(COLOR_ORDER.filter((c) => can.has(c)), "or");
  const cannot = [...new Set(cs)].filter((c) => !can.has(c));
  // A piece with one sticker: the problem is that sticker, named as such (and circled).
  if (cannot.length && oneSticker(puzzle, kind)) return `This ${singular}'s sticker must be ${allowed}, never ${listColors(cannot, "or")}`;
  if (cannot.length)
    return `${/^[aeiouX]/.test(singular) ? "An" : "A"} ${singular} must be ${allowed}, never ${listColors(cannot, "or")}`;
  const dup = cs.find((c, i) => cs.indexOf(c) !== i);
  if (dup) return `No piece has two ${COLOR_NAME[dup]} stickers`;
  const faceColors = puzzle.faceColor;
  for (let k = 0; k < faceColors.length; k += 2)
    if (cs.includes(faceColors[k]) && cs.includes(faceColors[k + 1]))
      return `${cap(COLOR_NAME[faceColors[k]])} and ${COLOR_NAME[faceColors[k + 1]]} can never be on the same piece`;
  // Three colors on a corner go around it in a fixed order that no turn can mirror.
  const hasColors = sameKind.some((c) => cs.every((color) => hasColor(c, color)));
  if (hasColors && cs.length === 3) return `No piece has ${listColors(cs)} arranged this way`;
  if (hasColors) return `No piece in this position can show ${listColors(cs)} this way`;
  return `No piece in this position has ${listColors(cs)}`;
}

/** A problem whose text ends in `hint`, if any (else `fallback`), haloing and marking where the hint means. */
const hinted = (text: string, slots: number[], hint: Hint | null, fallback?: string): Problem => {
  const end = hint?.text ?? fallback;
  const out: Problem = { text: end ? `${text}${hint?.clause ? "," : "."} ${end}` : text, slots: hint?.slots ?? slots };
  if (hint?.marks) out.marks = hint.marks;
  return out;
};


type PoseRule = (puzzle: PuzzleDef, s: number, id: number, ori: number) => boolean;
type ReachableFit = { state: State; problem?: undefined } | { state: null; problem: Problem };

interface EditPoses {
  kindNames: Readonly<Record<string, readonly [string, string]>>;
  pose: PoseRule;
}

interface PlacementRules extends EditPoses {
  tool: "placements";
  singleStickerShapes?: Readonly<Partial<Record<number, string>>>;
  reachable: (state: State) => Problem | null;
}

interface ColorRules extends EditPoses {
  tool: "colors";
  /** With a loose fit, report color-rule violations separately from impossible pieces. */
  colorRuleFace?: (s: number) => number;
  /** The kinds counted as centers and eligible for opposite-center hints. */
  centerKinds: readonly string[];
  priorityProblems?: (shape: State, colors: FaceColors) => Problem[];
  reachable: (shape: State, colors: FaceColors, fit: MatchedFit) => ReachableFit;
  needsEveryColor?: boolean;
}

const anyPose: PoseRule = () => true;
const outwardPose: PoseRule = (puzzle, s, id, ori) => {
  const outward = puzzle.pieces[id].outward;
  return outward === null || ROT_DIR[ori * 6 + outward] === outwardDir(s);
};
const turnedPose: PoseRule = (puzzle, s, id, ori) =>
  puzzle.slotAt(matVec(ROTATIONS[ori], puzzle.slotPos[puzzle.pieces[id].home])) === s;

/** Every (piece, orientation) that could sit in slot s and show these colors there. */
function candidates(shape: State, colors: FaceColors, s: number, pose: PoseRule): [number, number][] {
  const { puzzle } = shape;
  const current = shape.occ[s], ori = shape.ori[s];
  const out: [number, number][] = [];
  // Try the current occupant and orientation first, so an unchanged slot keeps its piece.
  const ids = [current, ...piecesOf(puzzle, kindOf(shape, s)).map((c) => c.id).filter((id) => id !== current)];
  const oris = [ori, ...ALL_ROTS.filter((o) => o !== ori)];
  for (const id of ids) {
    for (const o of oris) {
      if (!pose(puzzle, s, id, o)) continue;
      let ok = true;
      for (let d = 0; d < 6 && ok; d++) {
        const want = colors[s * 6 + d];
        if (want === undefined) continue;
        const has = gridStickerColor(puzzle.pieces[id], o, d);
        if (want === UNPAINTED ? has === null : has !== want) ok = false;
      }
      if (ok) out.push([id, o]);
    }
  }
  return out;
}

/**
 * Whether a spot still has a sticker with no color. Spots competing for too few pieces
 * are found among finished spots only: an unfinished spot fits many pieces, so a group
 * that takes one in can spread over most of a kind (13 X-face corners for 12 in a
 * play-tester's edit, where two unfinished corners each needed the last red, white, and
 * blue one), and no hint can narrow it until its colors are in.
 */
const unfinished = (colors: FaceColors, spots: number[]) => spots.some((t) => [0, 1, 2, 3, 4, 5].some((d) => colors[t * 6 + d] === UNPAINTED));

/** Assigns each filled slot a distinct piece (bipartite matching by augmenting paths). */
function match(slots: number[], cand: Map<number, [number, number][]>) {
  const slotOf = new Map<number, number>(); // piece id -> slot
  const choice = new Map<number, [number, number]>(); // slot -> (id, ori)
  const tryAssign = (s: number, seen: Set<number>): boolean => {
    for (const [id, o] of cand.get(s)!) {
      if (seen.has(id)) continue;
      seen.add(id);
      const other = slotOf.get(id);
      if (other === undefined || tryAssign(other, seen)) {
        slotOf.set(id, s);
        choice.set(s, [id, o]);
        return true;
      }
    }
    return false;
  };
  const unmatched: number[] = [];
  for (const s of slots) if (!tryAssign(s, new Set())) unmatched.push(s);
  return { choice, slotOf, unmatched };
}

/** A matching of the filled slots to pieces; with `finished`, of only those whose stickers all have a color. */
function attempt(shape: State, colors: FaceColors, pose: PoseRule, finished = false) {
  const slots = [...Array(shape.puzzle.numSlots).keys()].filter((s) => shape.occ[s] >= 0 && !(finished && unfinished(colors, [s])));
  const cand = new Map(slots.map((s) => [s, candidates(shape, colors, s, pose)] as const));
  const m = match(slots, cand);
  let state: State | null = null;
  if (m.unmatched.length === 0) {
    state = new State(undefined, undefined, shape.puzzle);
    for (const [s, [id, o]] of m.choice) {
      state.occ[s] = id;
      state.ori[s] = o;
    }
  }
  return { slots, cand, ...m, state };
}

/**
 * Spots competing for too few pieces in a failed attempt. From a spot left without one,
 * the spots reachable by trading pieces (its candidates, the spots those fill, their
 * candidates, ...) are N spots sharing N - 1 pieces; spots whose sets overlap are one
 * group. Any of them may be the one painted wrong.
 */
function competing(a: ReturnType<typeof attempt>) {
  const groups: { slots: Set<number>; ids: Set<number> }[] = [];
  for (const s of a.unmatched) {
    const slots = new Set<number>(), ids = new Set<number>();
    const visit = (t: number) => {
      if (slots.has(t)) return;
      slots.add(t);
      for (const [id] of a.cand.get(t)!) {
        ids.add(id);
        const holder = a.slotOf.get(id);
        if (holder !== undefined) visit(holder);
      }
    };
    visit(s);
    const g = groups.find((g) => [...slots].some((t) => g.slots.has(t)));
    if (g) for (const t of slots) g.slots.add(t), [...ids].forEach((id) => g.ids.add(id));
    else groups.push({ slots, ids });
  }
  return groups;
}

type MatchedFit = ReturnType<typeof attempt> & { state: State };

const SOLVED = State.solved();
/** The core center each extension center is fused to. */
const FUSED_TO = new Map(PIECES.filter((c) => c.kind === "extCenter").map((c) => [c.id, SOLVED.occ[SLOT_NEIGHBOR[c.home * 6 + (c.outward! ^ 1)]]]));
/** The core center slot in each direction. */

/** Slots of `st` holding pieces of this kind, optionally only those with this sticker color. */
const slotsOf = (st: State, kind: Kind, color?: Color) =>
  [...Array(NUM_SLOTS).keys()].filter((s) => st.occ[s] >= 0 && PIECES[st.occ[s]].kind === kind && (!color || hasColor(PIECES[st.occ[s]], color)));

/** Trades the pieces in slots a and b, each turned to show what the other showed. False if they can't. */
function trade(st: State, a: number, b: number): boolean {
  const look = (s: number) => [0, 1, 2, 3, 4, 5].map((d) => st.colorAt(s, d)).join();
  const [la, lb, ia, ib] = [look(a), look(b), st.occ[a], st.occ[b]];
  const put = (s: number, id: number, want: string) => {
    st.occ[s] = id;
    for (const o of rotsTo(id, s)) {
      st.ori[s] = o;
      if (look(s) === want) return true;
    }
    return false;
  };
  return put(a, ib, la) && put(b, ia, lb);
}

/** Gives the piece in slot s a quarter turn about the axis its slot is on (a center's spin). */
function spin(st: State, s: number) {
  const axis = SLOT_POS[s].findIndex((c) => c !== 0);
  st.ori[s] = ROT_MUL[axisRotation(axis, 1) * NUM_ROT + st.ori[s]];
}

/**
 * Changes to a state that nobody can see, each changing a different set of the parities
 * turns keep (see the top of this file). Each returns false if the state has no place for it.
 */
const UNSEEN_CHANGES: ((st: State) => boolean)[] = [
  // Flip a core double edge: it has no stickers.
  (st) => {
    const [s] = slotsOf(st, "doubleEdge");
    if (s === undefined) return false;
    const other = rotsTo(st.occ[s], s).find((o) => o !== st.ori[s]);
    if (other === undefined) return false;
    st.ori[s] = other;
    return true;
  },
  // Trade two look-alike core single edges, or two look-alike core corners.
  ...(["singleEdge", "coreCorner"] as const).map((kind) => (st: State) => {
    for (const color of ["W", "Y"] as const) {
      const [a, b] = slotsOf(st, kind, color);
      if (b !== undefined) return trade(st, a, b);
    }
    return false;
  }),
  // Spin a white or yellow center, or an extension center: only the face on its axis has a sticker.
  ...(["center", "extCenter"] as const).map((kind) => (st: State) => {
    const s = slotsOf(st, kind).find((s) => PIECES[st.occ[s]].faces.some(({ sticker }) => sticker));
    if (s === undefined) return false;
    spin(st, s);
    return true;
  }),
];
/** Every set of unseen changes, fewest first, so a fit keeps as much of the start as it can. */
const CHANGE_SETS = [...Array(1 << UNSEEN_CHANGES.length).keys()].sort((a, b) => bits(a) - bits(b) || a - b);
function bits(n: number): number {
  return n ? (n & 1) + bits(n >> 1) : 0;
}

/** What's wrong with the center arrangement, using the slots that show the centers' colors. */
function centerProblem(puzzle: PuzzleDef, home: number[], spot: (d: number) => number, allows: (home: number, dir: number) => boolean): Problem | null {
  if (puzzle.symmetries.some((r) => home.every((h, d) => ROT_DIR[r * 6 + h] === d))) return null;
  const hint = centerHint(puzzle, home, allows, spot);
  const apart = [0, 2, 4].filter((d) => (home[d] ^ 1) !== home[d + 1]);
  if (apart.length) {
    const pairs = [0, 4, 2].map((h) => `${COLOR_NAME[FACE_COLOR[h]]} and ${COLOR_NAME[FACE_COLOR[h + 1]]}`);
    return hinted(`Opposite centers must be ${pairs[0]}, ${pairs[1]}, or ${pairs[2]}`, apart.flatMap((d) => [spot(d), spot(d + 1)]), hint);
  }
  return hinted("Wrong center color order", [0, 1, 2, 3, 4, 5].map(spot), hint);
}

function xCenterProblem(st: State): Problem | null {
  const ids = CENTER_SLOTS.map((s) => st.occ[s]);
  if (ids.some((id) => id < 0 || PIECES[id].kind !== "center")) return null;
  const home = ids.map((id) => CENTER_SLOTS.indexOf(PIECES[id].home));
  // An extension center shows the color for the fused core center behind it.
  const spot = (d: number) => {
    const out = SLOT_NEIGHBOR[CENTER_SLOTS[d] * 6 + d];
    return out >= 0 && st.occ[out] >= 0 ? out : CENTER_SLOTS[d];
  };
  return centerProblem(st.puzzle, home, spot, (h, d) => (h === 2 || h === 3) === (spot(d) === CENTER_SLOTS[d]));
}

/**
 * Which centers should be which color. A real puzzle's center colors are always some
 * rotation of solved's that satisfies the puzzle's color rules. The likeliest are those rotations that change the
 * fewest centers; each center shows a different color, so its color names it ("The red
 * center should probably be blue", "The red and orange centers should probably trade
 * places"). A center has one sticker, so up to three ways, as for one-sticker hints; else none.
 */
function centerHint(puzzle: PuzzleDef, home: number[], allows: (home: number, dir: number) => boolean, spot: (d: number) => number): Hint | null {
  const name = (h: number) => COLOR_NAME[FACE_COLOR[h]];
  let best = Infinity;
  let ways: [number, number, number][][] = []; // per rotation: (direction, color now, color then)
  for (const r of puzzle.symmetries) {
    const want = [0, 1, 2, 3, 4, 5].map((d) => [0, 1, 2, 3, 4, 5].find((h) => ROT_DIR[r * 6 + h] === d)!);
    if (want.some((h, d) => !allows(h, d))) continue;
    const changes = [0, 1, 2, 3, 4, 5].filter((d) => want[d] !== home[d]).map((d): [number, number, number] => [d, home[d], want[d]]);
    if (changes.length > best) continue;
    if (changes.length < best) (best = changes.length), (ways = []);
    ways.push(changes);
  }
  if (!ways.length || best === 0 || ways.length > HINT_ONE_STICKER_OPTIONS) return null;
  // In the order colors are listed in, by the first color each way changes.
  const rank = (w: [number, number, number][]) => Math.min(...w.map(([, now]) => COLOR_ORDER.indexOf(FACE_COLOR[now])));
  ways.sort((a, b) => rank(a) - rank(b));
  const say = (changes: [number, number, number][], modal: string) => {
    if (changes.length === 2 && changes[0][1] === changes[1][2] && changes[0][2] === changes[1][1])
      return `the ${listColors(COLOR_ORDER.filter((c) => c === FACE_COLOR[changes[0][1]] || c === FACE_COLOR[changes[1][1]]))} centers ${modal} trade places`;
    if (changes.length > HINT_STICKERS) return null;
    return changes.map(([, now, then], i) => `the ${name(now)} center ${i ? "should" : modal} be ${name(then)}`).join(", and ");
  };
  const texts = ways.map((w, i) => say(w, i ? "should" : ways.length === 1 ? "should probably" : "should maybe"));
  if (texts.some((t) => t === null)) return null;
  return {
    text: texts.map((t, i) => (i ? `Or ${t}` : cap(t!))).join(". "),
    slots: [...new Set(ways.flatMap((w) => w.map(([d]) => spot(d))))],
  };
}

/**
 * A state turns can reach that has the shape and shows the colors, or the problem that
 * leaves none. Call it only for colors that fit under the outward-color rule.
 */
function reachableXCube(shape: State, colors: FaceColors): ReachableFit {
  const a = attempt(shape, colors, turnedPose);
  const start = "The position editing started from can't be reached by turning";
  if (!a.state) return { state: null, problem: problem(start, []) };
  const st = a.state;
  // A side core center has no stickers, so any of them fits behind any extension center.
  // Only the one fused to it is ever there.
  for (const s of slotsOf(st, "extCenter")) {
    const behind = SLOT_NEIGHBOR[s * 6 + (outwardDir(s) ^ 1)];
    const own = FUSED_TO.get(st.occ[s])!;
    const at = st.occ.indexOf(own);
    if (behind < 0 || st.occ[behind] < 0 || PIECES[st.occ[behind]].kind !== "center") return { state: null, problem: problem(start, []) };
    if (at !== behind && !trade(st, at, behind)) return { state: null, problem: problem(start, []) };
  }
  const centers = xCenterProblem(st);
  if (centers) return { state: null, problem: centers };
  for (const set of CHANGE_SETS) {
    const t = st.clone();
    if (UNSEEN_CHANGES.every((change, i) => !(set & (1 << i)) || change(t)) && unreachableReason(t) === null) return { state: t };
  }
  // A shape edit can leave the core corners turned as no turns leave them. Any one of
  // them may be the one turned wrong, so the problem points at none.
  if (unreachableReason(st) === "the core corners are twisted")
    return { state: null, problem: problem("The core corners can't all be oriented as they are now. One of them needs to be rotated", []) };
  return { state: null, problem: problem(`${start} (${unreachableReason(st)})`, []) };
}

/**
 * What the spots should probably show instead, from counting. No sticker is ever covered,
 * so once every sticker on the pieces of one kind has a color, the colors they show,
 * piece by piece, are exactly the puzzle's pieces of that kind. A piece no spot
 * shows is what one of the wrong spots should be; of those, the ones sharing the most
 * colors with what these spots show are named ("One of these should probably be yellow,
 * blue, and red"). Every center color shows on exactly one center of either kind, so for
 * centers it is the color no center shows. "Probably" for one answer, "maybe" for several:
 * the counts give the fewest stickers to change, and more than that may be wrong. Null when
 * the counts can't say: a sticker of that kind with no color yet, or nothing missing.
 * `wrong` is how many of the spots are wrong at least.
 */
export function missingColors(shape: State, colors: FaceColors, spots: number[], wrong = 1): Hint | null {
  const h = hintFor(shape, colors, spots, wrong);
  return h === null ? null : typeof h === "string" ? { text: h } : h;
}

function hintFor(shape: State, colors: FaceColors, spots: number[], wrong: number): string | Hint | null {
  const { puzzle } = shape;
  const rules = editorRules(puzzle);
  const kind = kindOf(shape, spots[0]);
  const lead = spots.length === 1 ? "This sticker" : `${cap(numberWord(wrong))} of these`;
  // Single colors join with "or"; lists of colors each get a sentence, so their commas can't run together.
  const say = (names: string[]) =>
    names.length === 1
      ? `${lead} should probably be ${names[0]}`
      : names.some((n) => / and |,/.test(n))
        ? [`${lead} should maybe be ${names[0]}`, ...names.slice(1).map((n) => `It could also be ${n}`)].join(". ")
        : `${lead} should maybe be ${names.join(" or ")}`;
  const centers = rules.centerKinds.includes(kind);
  const counted = (s: number) => shape.occ[s] >= 0 && (centers ? rules.centerKinds.includes(kindOf(shape, s)) : kindOf(shape, s) === kind);
  const key = (cs: readonly (Color | null)[]) => COLOR_ORDER.flatMap((c) => cs.filter((x) => c === x)).join("");
  const shown = new Map<string, number>();
  for (let s = 0; s < puzzle.numSlots; s++) {
    if (!counted(s)) continue;
    const cs: Color[] = [];
    for (let d = 0; d < 6; d++) {
      const c = colors[s * 6 + d];
      if (c === UNPAINTED) return null;
      if (c) cs.push(c);
    }
    if (centers) for (const c of cs) shown.set(c, (shown.get(c) ?? 0) + 1);
    else shown.set(key(cs), (shown.get(key(cs)) ?? 0) + 1);
  }
  if (centers) {
    // The colors a center of these spots' kind can have (white or yellow on a core center,
    // a side color on an extension center) that no center of that kind shows.
    const kinds = new Set(spots.map((t) => kindOf(shape, t)));
    const can = new Set(puzzle.pieces.filter((c) => kinds.has(c.kind)).flatMap(pieceStickerColors));
    const there = new Set<Color>();
    for (let s = 0; s < puzzle.numSlots; s++) if (shape.occ[s] >= 0 && kinds.has(kindOf(shape, s))) for (const c of shownColors(colors, s)) there.add(c);
    const none = COLOR_ORDER.filter((c) => can.has(c) && !there.has(c));
    // Every color the kind can have is no help: the problem already says so.
    if (!none.length || none.length === can.size) return null;
    // A center's color is opposite the color of the center across from it, so of those
    // colors, the ones opposite those across from these spots are likelier.
    const across = (t: number) => {
      const p = puzzle.slotPos[t];
      const axis = p.findIndex((v) => v !== 0);
      const { range, step } = gridOf(puzzle);
      for (let r = step; r <= range; r += step) {
        const o = puzzle.slotAt(p.map((v) => -v * r / Math.abs(p[axis])) as [number, number, number]);
        const c = o >= 0 && counted(o) ? shownColors(colors, o)[0] : undefined;
        if (c) return puzzle.faceColor[puzzle.faceColor.indexOf(c) ^ 1];
      }
      return undefined;
    };
    // Several wrong centers each need a different missing color: name them all, when the
    // counts leave exactly that many, else nothing a person could follow.
    if (wrong > 1) return none.length === wrong ? `${lead} should be ${listColors(none)}, one each` : null;
    const likely = none.filter((c) => spots.some((t) => across(t) === c));
    const left = likely.length ? likely : none;
    return left.length === 1 ? `${lead} should be ${COLOR_NAME[left[0]]}` : say(left.map((c) => COLOR_NAME[c]));
  }
  const have = new Map<string, number>();
  for (const c of puzzle.pieces) if (c.kind === kind) {
    const colors = key(pieceStickerColors(c));
    have.set(colors, (have.get(colors) ?? 0) + 1);
  }
  let short = new Set([...have].filter(([k, n]) => n > (shown.get(k) ?? 0)).map(([k]) => k));
  // With no piece missing, a spot's own colors are right and only their arrangement is wrong.
  if (!short.size) short = new Set(spots.map((t) => key(shownColors(colors, t))).filter((k) => have.has(k)));
  if (!short.size) return null;
  // A piece with one sticker is fixed by naming its color: the one color the counts
  // leave, said plainly. When they leave every color its kind can have, they add nothing
  // to the problem ("must be white or yellow"), so there is no hint.
  if (spots.every((t) => shownColors(colors, t).length === 1)) {
    const best = Math.min(...[...short].map((k) => Math.min(...spots.map((t) => (k.includes(shownColors(colors, t)[0]) ? 0 : 1)))));
    const left = [...short].filter((k) => spots.some((t) => (k.includes(shownColors(colors, t)[0]) ? 0 : 1) === best));
    if (left.length === [...have.keys()].length) return null;
    if (left.length === 1) return `${lead} should be ${listColors([...left[0]] as Color[])}`;
    return say(left.map((k) => listColors([...k] as Color[])));
  }
  // Otherwise, sticker by sticker. Every spot of this kind is some piece of this kind,
  // each a different one, turned as the puzzle's rules allow. The likeliest ways to
  // make that so recolor the fewest stickers over all those spots together (two trading
  // places is one change), so a fix for one of these spots is offered only if some such
  // way uses it. A fix that suits this spot alone, but leaves another spot without the
  // piece it needs, is not.
  const all = [...Array(puzzle.numSlots).keys()].filter(counted);
  const ids = puzzle.pieces.filter((c) => c.kind === kind).map((c) => c.id);
  if (all.length !== ids.length) return null;
  const fits = all.map((t) => ids.map((id) => fitAt(puzzle, colors, t, id, rules.pose)));
  const cost = fits.map((row) => row.map((f) => f?.cost ?? IMPOSSIBLE));
  const least = assignCost(cost);
  if (least >= IMPOSSIBLE) return null;
  const options: { spot: number; changes: Change[] }[] = [];
  let best = Infinity;
  for (const t of spots) {
    const i = all.indexOf(t);
    for (let j = 0; j < ids.length; j++) {
      const f = fits[i][j];
      if (!f || f.cost === 0) continue;
      const rest = cost.filter((_, r) => r !== i).map((row) => row.filter((_, c) => c !== j));
      if (f.cost + assignCost(rest) !== least) continue;
      if (f.cost < best) (best = f.cost), (options.length = 0);
      if (f.cost === best) for (const changes of f.options) options.push({ spot: t, changes });
    }
  }
  // A hint is worth reading only while it is short: a fix of more than two stickers is
  // more a guess than a hint.
  if (!options.length || best > HINT_STICKERS) return null;
  return fixesText(colors, spots, options, wrong);
}

const IMPOSSIBLE = 1e6;

/** One sticker to recolor: its color, the color it should be, and the face it is on. */
type Change = [Color, Color, number];

/**
 * The fewest stickers of spot t to recolor so that it shows piece `id`, turned as the
 * puzzle's pose rule allows, with all equally cheap options. Null if no pose fits the
 * spot's shape of stickers. Two stickers trading places, and nothing else, counts as one change.
 */
function fitAt(puzzle: PuzzleDef, colors: FaceColors, t: number, id: number, pose: PoseRule): { cost: number; options: Change[][] } | null {
  const c = puzzle.pieces[id];
  let best: { cost: number; options: Change[][] } | null = null;
  for (let o = 0; o < NUM_ROT; o++) {
    if (!pose(puzzle, t, id, o)) continue;
    const changes: Change[] = [];
    let ok = true;
    for (let d = 0; d < 6 && ok; d++) {
      const want = colors[t * 6 + d];
      if (want === undefined) continue;
      const has = gridStickerColor(c, o, d);
      if (want === null || want === UNPAINTED) ok = want === null ? has === null : has !== null;
      else if (has === null) ok = false;
      else if (has !== want) changes.push([want, has, d]);
    }
    if (!ok) continue;
    const cost = changes.length === 2 && changes[0][0] === changes[1][1] && changes[0][1] === changes[1][0] ? 1 : changes.length;
    if (!best || cost < best.cost) best = { cost, options: [] };
    if (cost === best.cost) best.options.push(changes);
  }
  return best;
}

/** The least total of a square cost matrix over one-to-one assignments (the Hungarian method). */
function assignCost(a: number[][]): number {
  const n = a.length;
  if (!n) return 0;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0), p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity), used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++)
        if (!used[j]) {
          const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) (minv[j] = cur), (way[j] = j0);
          if (minv[j] < delta) (delta = minv[j]), (j1 = j);
        }
      for (let j = 0; j <= n; j++)
        if (used[j]) (u[p[j]] += delta), (v[j] -= delta);
        else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  let total = 0;
  for (let j = 1; j <= n; j++) total += a[p[j] - 1][j - 1];
  return total;
}

/** The colors of one spot, as a key that tells spots showing the same colors apart. */
const shownKey = (colors: FaceColors, s: number) => shownColors(colors, s).join("");

/**
 * Says which stickers to recolor: "Its red sticker should probably be orange", "Its blue and
 * orange stickers should probably trade places". Options on one sticker merge ("should maybe
 * be orange or blue"); each other option gets its own sentence, starting "Or". With several
 * spots, each option says which one by its colors, unless they all show the same.
 */
/**
 * The most stickers a hint asks to recolor, and the most ways it offers: three when each
 * recolors one sticker, which reads quickly, else two.
 */
const HINT_STICKERS = 2, HINT_OPTIONS = 2, HINT_ONE_STICKER_OPTIONS = 3;

function fixesText(colors: FaceColors, spots: number[], options: { spot: number; changes: Change[] }[], wrong: number): Hint | null {
  // Merge options that recolor the same single sticker of the same spot.
  const seen = new Map<string, { spot: number; changes: Change[]; to: Color[]; faces: Set<number> }>();
  for (const o of options) {
    const k = o.changes.length === 1 ? `${o.spot}|${o.changes[0][0]}` : `${o.spot}|${o.changes.map((c) => `${c[0]}>${c[1]}`).sort().join(",")}`;
    const had = seen.get(k);
    if (!had) seen.set(k, { ...o, to: o.changes.length === 1 ? [o.changes[0][1]] : [], faces: new Set(o.changes.map((c) => c[2])) });
    else {
      if (o.changes.length === 1 && !had.to.includes(o.changes[0][1])) had.to.push(o.changes[0][1]);
      for (const c of o.changes) had.faces.add(c[2]);
    }
  }
  // The same fix on look-alike spots is one fix: either spot will do.
  const list = [...new Map([...seen.values()].map((o) => [`${shownKey(colors, o.spot)}|${o.changes.map((c) => `${c[0]}>${c[1]}`).sort().join(",")}|${o.to.join()}`, o])).values()];
  if (list.length > (list.every((o) => o.changes.length === 1) ? HINT_ONE_STICKER_OPTIONS : HINT_OPTIONS)) return null;
  // The hint is about the spots its options are for, and the halo marks only those: a fix
  // that works on one look-alike spot may not on another.
  const mine = [...new Set(list.map((o) => o.spot).concat(options.map((o) => o.spot)))].filter((t) => spots.includes(t));
  const at = mine.length < spots.length ? mine : spots;
  const one = at.length === 1;
  const same = at.every((t) => shownKey(colors, t) === shownKey(colors, at[0]));
  const where = (t: number) => {
    if (one) return "";
    if (same) return "on one of these, ";
    const like = at.filter((u) => shownKey(colors, u) === shownKey(colors, t)).length;
    const cs = listColors(shownColors(colors, t));
    return like === 1 ? `on the one that is ${cs}, ` : `on one of those that are ${cs}, `;
  };
  const its = one ? "its" : "the";
  const marks: { slot: number; face: number }[] = [];
  // One clause per sticker, or per pair of stickers trading places. Stickers of one color
  // can't be told apart by it, so one meant alone is circled in the view ("its circled
  // yellow sticker"), when the hint is sure which; else "one of its yellow stickers".
  const clauses = (t: number, changes: Change[], modal: string, sure: boolean) => {
    const left = [...changes];
    const out: string[] = [];
    const mark = (face: number) => marks.push({ slot: t, face });
    while (left.length) {
      const [from, to, face] = left.shift()!;
      const verb = out.length ? "should" : modal;
      const back = left.findIndex(([f, x]) => f === to && x === from);
      if (back >= 0) {
        left.splice(back, 1);
        out.push(`${its} ${listColors(COLOR_ORDER.filter((c) => c === from || c === to))} stickers ${verb} trade places`);
        continue;
      }
      const n = shownColors(colors, t).filter((c) => c === from).length;
      const alike = left.filter(([f]) => f === from);
      if (n > 1 && alike.length === n - 1) {
        for (const x of alike) left.splice(left.indexOf(x), 1);
        if (sure && n === 2) {
          mark(face);
          out.push(`${its} circled ${COLOR_NAME[from]} sticker ${verb} be ${COLOR_NAME[to]}, and ${its} other ${COLOR_NAME[from]} sticker ${COLOR_NAME[alike[0][1]]}`);
        } else out.push(`${its} ${COLOR_NAME[from]} stickers ${verb} be ${listColors([to, ...alike.map(([, x]) => x)])}, one each`);
      } else if (n > 1 && sure && !alike.length) {
        mark(face);
        out.push(`${its} circled ${COLOR_NAME[from]} sticker ${verb} be ${COLOR_NAME[to]}`);
      } else out.push(`${n > 1 ? `one of ${its} ${COLOR_NAME[from]} stickers` : `${its} ${COLOR_NAME[from]} sticker`} ${verb} be ${COLOR_NAME[to]}`);
    }
    return out.length < 3 ? out.join(", and ") : `${out.slice(0, -1).join(", ")}, and ${out[out.length - 1]}`;
  };
  const modal = list.length === 1 && list[0].to.length <= 1 ? "should probably" : "should maybe";
  // Sure of a sticker: one option, on one spot, its changes on one face each.
  const sure = list.length === 1 && one && list[0].faces.size === new Set(list[0].changes.map((c) => c[2])).size;
  const sentences = list.map((o, i) => {
    let body: string;
    if (o.to.length > 1) {
      const [from, , face] = o.changes[0];
      const n = shownColors(colors, o.spot).filter((c) => c === from).length;
      const named = n > 1 && sure && o.faces.size === 1 ? (marks.push({ slot: o.spot, face }), `${its} circled ${COLOR_NAME[from]} sticker`) : n > 1 ? `one of ${its} ${COLOR_NAME[from]} stickers` : `${its} ${COLOR_NAME[from]} sticker`;
      body = `${named} ${i ? "should" : modal} be ${listColors(COLOR_ORDER.filter((c) => o.to.includes(c)), "or")}`;
    } else body = clauses(o.spot, o.changes, i ? "should" : modal, sure);
    const text = `${i && where(o.spot) === where(list[i - 1].spot) ? "" : where(o.spot)}${body}`;
    return i ? `Or ${text}` : cap(text);
  });
  const lead = wrong > 1 && at === spots ? `At least ${numberWord(wrong)} of these have a sticker with the wrong color. ` : "";
  return { text: lead + sentences.join(". "), slots: at !== spots ? at : undefined, marks: marks.length ? marks : undefined };
}

/**
 * An extension piece's sticker facing away from
 * the core is never white or yellow, which needs no counting and says for certain which
 * sticker is wrong, so it is told first, and other problems on that piece wait for it:
 * a play-tester recolored the other sticker of an extension edge with yellow facing down
 * through all six colors, told each time about the pair or a count.
 */
function outwardProblems(shape: State, colors: FaceColors): Problem[] {
  const facing: Problem[] = [];
  for (let s = 0; s < NUM_SLOTS; s++) {
    const id = shape.occ[s], out = outwardDir(s);
    if (id < 0 || out < 0 || !["outerCorner", "outerEdge"].includes(PIECES[id].kind)) continue;
    const c = colors[s * 6 + out];
    if (c !== "W" && c !== "Y") continue;
    const counted = missingColors(shape, colors, [s]);
    // With another sticker of the same color on the piece, "its white sticker" could be
    // either: the one meant is circled, and called the circled one.
    const twin = [0, 1, 2, 3, 4, 5].some((d) => d !== out && colors[s * 6 + d] === c);
    const name = `${twin ? "circled " : ""}${COLOR_NAME[c]} sticker`;
    const hint = counted ?? sideHint(shape, colors, s, out, c);
    if (twin && hint) hint.text = hint.text.replace(`Its ${COLOR_NAME[c]} sticker`, `Its ${name}`);
    const p = hinted(`This piece's ${name} has the wrong color`, [s], hint);
    // Where the counts can't say, the sticker it means is circled: the halo outlines the
    // whole piece, whose other stickers may be all the view shows of it.
    if (!counted || twin) p.marks = [{ slot: s, face: out }];
    facing.push(p);
  }
  return facing;
}

/**
 * What a white or yellow sticker facing away from the core should be, from its piece's
 * other stickers alone, for when the counts can't say (a sticker of that kind has no color
 * yet): the side colors some piece of that kind could show there, turned as the rule
 * allows, beside them. Every side color is no narrowing, and is said as the rule.
 */
function sideHint(shape: State, colors: FaceColors, s: number, out: number, c: Color): Hint {
  const sides: Color[] = ["G", "B", "R", "O"];
  const can = sides.filter((x) => {
    const tried = colors.slice();
    tried[s * 6 + out] = x;
    return candidates(shape, tried, s, outwardPose).length > 0;
  });
  const its = `Its ${COLOR_NAME[c]} sticker`;
  const names = can.map((x) => COLOR_NAME[x]);
  // No color fits there beside the others: the white or yellow belongs on another of its
  // sides, so the colors trade places (a play-tester tried every color on the sticker).
  if (!can.length) return swapHint(shape, colors, s, outwardPose, out) ?? twoHint(shape, colors, s, out);
  if (can.length === sides.length) return { text: `${its} must be ${listColors(sides, "or")}` };
  return { text: can.length === 1 ? `${its} should probably be ${names[0]}` : `${its} should maybe be ${listColors(can, "or")}` };
}

/**
 * Where neither a color nor a trade fixes a white or yellow sticker facing away from the
 * core, another of its stickers is certainly wrong too: the ones some fix recoloring it and
 * one other makes a piece of its kind, turned as the rule allows, by color, said on to the
 * problem's own sentence ("..., and so does either its orange or blue sticker"). Spelling
 * out each fix's colors made four sentences a play-tester found overwhelming; the puzzle in
 * hand shows what the colors should be.
 */
function twoHint(shape: State, colors: FaceColors, s: number, out: number): Hint {
  const sides: Color[] = ["G", "B", "R", "O"];
  const others = [0, 1, 2, 3, 4, 5].filter((d) => d !== out && !!colors[s * 6 + d] && colors[s * 6 + d] !== UNPAINTED);
  const wrong = others.filter((d) =>
    COLOR_ORDER.some(
      (to) =>
        to !== colors[s * 6 + d] &&
        sides.some((x) => {
          const tried = colors.slice();
          tried[s * 6 + d] = to;
          tried[s * 6 + out] = x;
          return candidates(shape, tried, s, outwardPose).length > 0;
        }),
    ),
  );
  const named = (wrong.length ? wrong : others).map((d) => COLOR_NAME[colors[s * 6 + d] as Color]);
  const list = named.length <= 2 ? named.join(" or ") : `${named.slice(0, -1).join(", ")}, or ${named[named.length - 1]}`;
  return { text: `and so does ${named.length === 1 ? "" : "either "}its ${list} sticker`, clause: true };
}

/**
 * Two of a piece's stickers trading places, where that makes it a piece of its kind
 * turned as the rule allows: for colors on the wrong sides of it, as a corner whose colors go
 * around it the wrong way, which "no piece has them arranged this way" leaves a mystery.
 * With `with`, only trades with that face. Null if no trade fits.
 */
function swapHint(shape: State, colors: FaceColors, s: number, pose: PoseRule, withFace = -1): Hint | null {
  const faces = [0, 1, 2, 3, 4, 5].filter((d) => { const c = colors[s * 6 + d]; return !!c && c !== UNPAINTED; });
  const trades: [Color, Color][] = [];
  for (const a of faces)
    for (const b of faces) {
      if (b <= a || (withFace >= 0 && a !== withFace && b !== withFace)) continue;
      const tried = colors.slice();
      [tried[s * 6 + a], tried[s * 6 + b]] = [tried[s * 6 + b], tried[s * 6 + a]];
      if (candidates(shape, tried, s, pose).length) trades.push([colors[s * 6 + a] as Color, colors[s * 6 + b] as Color]);
    }
  if (!trades.length || trades.length > HINT_OPTIONS) return null;
  const pair = ([x, y]: [Color, Color]) => listColors(COLOR_ORDER.filter((c) => c === x || c === y));
  const [first, ...more] = trades;
  return { text: [`Its ${pair(first)} stickers should probably trade places`, ...more.map((t) => `Or its ${pair(t)} stickers should`)].join(". ") };
}

/** Fits the colors to distinct pieces, then checks whether turns can reach the fit. */
export function fitColors(shape: State, colors: FaceColors): Fit {
  const rules = editorRules(shape.puzzle);
  const strict = attempt(shape, colors, rules.pose);
  const incomplete = unfinished(colors, strict.slots);
  if (strict.state) {
    if (incomplete && rules.needsEveryColor) return { level: "possible", state: null, problems: [] };
    const reach = rules.reachable(shape, colors, { ...strict, state: strict.state });
    if (reach.state) return { level: "reachable", state: reach.state, problems: [] };
    return { level: "possible", state: strict.state, problems: [reach.problem] };
  }

  const loose = rules.colorRuleFace ? attempt(shape, colors, anyPose) : null;
  const looseState = loose?.state ?? null;
  const failed = loose && !looseState ? loose : strict;
  const pose = failed === strict ? rules.pose : anyPose;
  const priority = rules.priorityProblems?.(shape, colors) ?? [];
  const named = new Set(priority.flatMap((p) => p.slots));
  const other = colorProblems(shape, colors, rules, failed, pose, !!looseState, incomplete);
  return {
    level: looseState ? "pieces" : null,
    state: looseState,
    problems: [...priority, ...other.filter((p) => !p.slots.some((t) => named.has(t)))],
  };
}

function colorProblems(
  shape: State, colors: FaceColors, rules: ColorRules, failed: ReturnType<typeof attempt>,
  pose: PoseRule, looseFit: boolean, incomplete: boolean,
): Problem[] {
  const problems: Problem[] = [];
  for (const s of failed.slots) {
    if (failed.cand.get(s)!.length) continue;
    const cs = shownColors(colors, s);
    const kind = kindOf(shape, s);
    const text = looseFit ? `No piece has ${listColors(cs)} arranged this way` : noPiece(shape, rules, s, cs);
    const hint = missingColors(shape, colors, [s]) ?? swapHint(shape, colors, s, rules.pose);
    const p = hinted(text, [s], hint, looseFit ? "One of its stickers has the wrong color" : undefined);
    // The halo outlines the whole piece. Show turns to the ring on its one sticker.
    const face = [0, 1, 2, 3, 4, 5].find((d) => shownSticker(colors[s * 6 + d]));
    if (cs.length === 1 && oneSticker(shape.puzzle, kind) && face !== undefined) p.marks ??= [{ slot: s, face }];
    problems.push(p);
  }
  if (problems.length) return problems;

  // Find conflicts among finished pieces, so unfinished pieces don't broaden the group.
  const groups = competing(incomplete ? attempt(shape, colors, pose, true) : failed);
  for (const g of groups) {
    const spots = [...g.slots];
    const shown = new Set(spots.map((t) => listColors(shownColors(colors, t))));
    const n = cap(numberWord(spots.length)), k = numberWord(g.ids.size);
    const kind = rules.kindNames[kindOf(shape, spots[0])][1];
    const hint = missingColors(shape, colors, spots, spots.length - g.ids.size);
    if (looseFit) {
      const out = new Set(spots.map((t) => colors[t * 6 + rules.colorRuleFace!(t)]));
      const [o] = out;
      const text = out.size === 1 && shownSticker(o) && shown.size === 1
        ? `${n} ${kind} look the same, but the puzzle has only ${k} like that`
        : `${n} ${kind} can't all be right at once`;
      problems.push(hinted(text, spots, hint, "One of them has a sticker with the wrong color"));
    } else if (shown.size === 1) {
      problems.push(hinted(`${n} ${kind} are ${[...shown][0]}, but there can be only ${k} like that`, spots, hint));
    } else {
      problems.push(hinted(`${n} ${kind} have colors that only ${k} can have`, spots, hint, "At least one of them has a sticker with the wrong color"));
    }
  }
  return problems;
}

const shownSticker = (c: FaceColors[number]): c is Color => !!c && c !== UNPAINTED;

const CUBE_KINDS: EditPoses["kindNames"] = {
  center: ["center", "centers"], edge: ["edge", "edges"], corner: ["corner", "corners"],
};

export const EDITOR_RULES = new Map<PuzzleDef, ColorRules | PlacementRules>([
  [XCUBE, {
    tool: "colors",
    kindNames: {
      center: ["core center", "centers"],
      extCenter: ["extension center", "centers"],
      coreCorner: ["core corner", "core corners"],
      singleEdge: ["core single edge", "core single edges"],
      doubleEdge: ["core double edge", "core double edges"],
      outerCorner: ["X-face corner", "X-face corners"],
      outerEdge: ["extension edge", "extension edges"],
    },
    pose: outwardPose,
    colorRuleFace: outwardDir,
    centerKinds: ["center", "extCenter"],
    priorityProblems: outwardProblems,
    reachable: reachableXCube,
  }],
  [CUBE3, {
    tool: "colors",
    kindNames: CUBE_KINDS,
    pose: turnedPose,
    centerKinds: ["center"],
    reachable: reachableCube3,
    needsEveryColor: true,
  }],
  [PYRAMINX, {
    tool: "placements",
    kindNames: {tip: ["tip", "tips"], axial: ["axial", "axials"], edge: ["edge", "edges"]},
    pose: (puzzle, s, id, ori) => puzzle.symmetries.includes(ori) && turnedPose(puzzle, s, id, ori) &&
      (puzzle.pieces[id].kind === "edge" || puzzle.pieces[id].home === s),
    reachable: (st) => { const reason = tetraReachability(st); return reason ? problem(reason, []) : null; },
  }],
  [AXIS_CUBE, {
    tool: "placements",
    singleStickerShapes: { 3: "triangle", 4: "trapezoid" },
    kindNames: CUBE_KINDS,
    pose: turnedPose,
    reachable: reachablePlacements,
  }],
]);

const cube3Centers = DIRS.map((d) => CUBE3.slotAt(d));
const cubeChecks: Parameters<typeof fixedOrbitReachability>[1] = [
  { components: [{ kind: "corner", value: "total" }], message: "The corners can't all be oriented as they are now. One of them needs to be rotated" },
  { components: [{ kind: "edge", value: "total" }], message: "An edge is flipped" },
  {
    components: ["corner", "edge", "center"].map((kind) => ({ kind, value: "parity" })),
    message: "Two pieces are swapped",
  },
  { components: [{ kind: "center", value: "total" }], message: "A center needs to be rotated" },
];

const tetraReachability = fixedOrbitReachability(PYRAMINX, [
  {components: [{kind: "edge", value: "parity"}], message: "Two edges are swapped"},
  {components: [{kind: "edge", value: "total"}], message: "An edge is flipped"},
]);
const cube3Reachability = fixedOrbitReachability(CUBE3, cubeChecks);
const axisReachability = fixedOrbitReachability(AXIS_CUBE, cubeChecks);

function reachablePlacements(st: State): Problem | null {
  const centers = DIRS.map((d) => st.puzzle.slotAt(d));
  const home = centers.map((s) => centers.indexOf(st.puzzle.pieces[st.occ[s]].home));
  // The centers move together as a frame. Their orientation in their spots is checked below.
  if (!st.puzzle.symmetries.some((r) => home.every((h, d) => ROT_DIR[r * 6 + h] === d))) {
    const apart = [0, 2, 4].find((d) => (home[d] ^ 1) !== home[d + 1]);
    if (apart !== undefined) {
      const opposite = home.indexOf(home[apart] ^ 1);
      const slots = [centers[apart], centers[opposite]];
      const [first, second] = slots.map((s) => placementName(st.puzzle, st.occ[s]));
      return problem(`The ${first} must be opposite the ${second}`, slots);
    }
    return problem("Wrong center color order", centers);
  }
  const reason = axisReachability(st);
  return reason ? problem(reason, []) : null;
}

function reachableCube3(_shape: State, _colors: FaceColors, fit: MatchedFit): ReachableFit {
  const st = fit.state;
  const home = cube3Centers.map((s) => cube3Centers.indexOf(CUBE3.pieces[st.occ[s]].home));
  const centers = centerProblem(st.puzzle, home, (d) => cube3Centers[d], () => true);
  if (centers) return { state: null, problem: centers };
  const reason = cube3Reachability(st);
  if (!reason) return { state: st };

  // Only the spin of a center is invisible. One center's candidates include both
  // spin parities, so changing it suffices whenever the coloring can be reached.
  const s = cube3Centers[0];
  const candidate = st.clone();
  for (const [id, ori] of fit.cand.get(s)!) {
    if (id !== st.occ[s] || ori === st.ori[s]) continue;
    candidate.ori[s] = ori;
    if (!cube3Reachability(candidate)) return { state: candidate };
  }
  return { state: null, problem: problem(reason, []) };
}

function editorRules(puzzle: PuzzleDef): ColorRules {
  const rules = EDITOR_RULES.get(puzzle);
  if (rules?.tool !== "colors") throw new Error(`No editor rules for coloring ${puzzle.name}`);
  return rules;
}


/** The position drawn during placement, with the untouched spots still to match. */
export interface PlacementDraft {
  position: State;
  /** Ordered by when each spot was last matched. */
  matched: Set<number>;
}

export type Placement = { id: number; ori: number };

export function placementDraft(start: State): PlacementDraft {
  return { position: start.clone(), matched: new Set() };
}

export function placementName(puzzle: PuzzleDef, id: number): string {
  const piece = puzzle.pieces[id];
  const rules = EDITOR_RULES.get(puzzle)!;
  const kind = rules.kindNames[piece.kind][0];
  const stickers = piece.faces.filter((face) => face.sticker);
  const shape = rules.tool === "placements" && stickers.length === 1
    ? rules.singleStickerShapes?.[stickers[0].vertices.length] : undefined;
  return [listColors(pieceStickerColors(piece)), shape, kind].filter(Boolean).join(" ");
}

/** The allowed placements, grouped by piece. Placed pieces stay available for corrections. */
export function placementChoices(draft: PlacementDraft, slot: number) {
  const { position, matched } = draft;
  const { puzzle } = position;
  const rules = EDITOR_RULES.get(puzzle);
  const choices = { available: [] as Placement[], placed: [] as Placement[] };
  if (rules?.tool !== "placements" || !puzzle.slotPos[slot]) return choices;
  const taken = new Set([...matched].filter((s) => s !== slot).map((s) => position.occ[s]));
  const ids = [...puzzle.pieces].sort((a, b) => pieceStickerColors(b).length - pieceStickerColors(a).length);
  for (const { id } of ids) {
    const group = taken.has(id) ? choices.placed : choices.available;
    for (const ori of ALL_ROTS) if (rules.pose(puzzle, slot, id, ori)) group.push({ id, ori });
  }
  return choices;
}

export function setPlacement(draft: PlacementDraft, slot: number, { id, ori }: Placement): boolean {
  const { position } = draft;
  const { puzzle } = position;
  const rules = EDITOR_RULES.get(puzzle);
  if (rules?.tool !== "placements" || !puzzle.slotPos[slot] || !puzzle.pieces[id] || !ROTATIONS[ori] ||
      !rules.pose(puzzle, slot, id, ori)) return false;
  position.occ[slot] = id;
  position.ori[slot] = ori;
  draft.matched.delete(slot);
  draft.matched.add(slot);
  return true;
}

/** Duplicate pieces are certain as soon as both spots are matched. Missing pieces are
 * certain only after all spots are matched, and turn constraints require a whole set. */
export function fitPlacements(draft: PlacementDraft): Fit {
  const { position, matched } = draft;
  const { puzzle } = position;
  const rules = EDITOR_RULES.get(puzzle);
  if (rules?.tool !== "placements") throw new Error(`No placement editor rules for ${puzzle.name}`);
  const spots = puzzle.pieces.map((): number[] => []);
  for (const slot of matched) spots[position.occ[slot]].push(slot);
  const problems: Problem[] = [];
  for (const [id, slots] of spots.entries()) {
    if (slots.length < 2) continue;
    const name = placementName(puzzle, id);
    const colors = pieceStickerColors(puzzle.pieces[id]);
    const p = problem(`${cap(numberWord(slots.length))} spots show the ${name}. Check the marked pieces`, slots);
    // A one-sticker piece can be hard to recognize where only its plastic is showing.
    if (colors.length === 1) {
      const face = puzzle.pieces[id].faces.findIndex((f) => f.sticker);
      p.marks = slots.map((slot) => ({ slot, face }));
    }
    problems.push(p);
  }
  if (matched.size < puzzle.numSlots) return { level: null, state: null, problems };
  if (problems.length) {
    for (const [id, seats] of spots.entries()) {
      if (seats.length) continue;
      const kind = puzzle.pieces[id].kind;
      const slots = problems.flatMap((p) => p.slots).filter((s) => puzzle.pieces[position.occ[s]].kind === kind);
      problems.push(problem(`The ${placementName(puzzle, id)} isn't anywhere. Check the marked pieces`, [...new Set(slots)]));
    }
    return { level: null, state: null, problems };
  }
  const issue = rules.reachable(position);
  return { level: issue ? "possible" : "reachable", state: position, problems: issue ? [issue] : [] };
}

/** The colors shown by a draft, including an unfinished X-Cube shape. */
export function draftColors(d: Draft, paint: readonly (Color | undefined)[]): FaceColors {
  if (d.shape.puzzle.editableShape) return shapeDraftColors(d, paint);
  return Array.from({ length: d.shape.puzzle.numSlots * 6 }, (_, i) =>
    isExposed(d.shape, Math.floor(i / 6), i % 6) ? (paint[i] ?? UNPAINTED) : undefined,
  );
}
