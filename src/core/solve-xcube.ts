import { turnTable } from "./puzzle.ts";
// Stage operations for the X-Cube.
//
// The method (it is not the shortest; it is one a person can learn):
//   1. hold:   turn the whole puzzle so white is up.
//   2. shape:  back to the X shape, with face turns (found by search).
//   3. core:   white core pieces up, yellow down, with the shape-keeping turns
//              (U, D, R2, L2, F2, B2).
//   4. parity: if the outer corners, or the outer edges, need an odd number of swaps, one
//              turn makes both even: an outer turn swaps both oddly, and U swaps only the
//              edges oddly (the white core pieces it moves are look-alikes).
//   5. corners, 6. edges: three at a time, each step one fixed 3-cycle wrapped in setup
//              turns: [setup: cycle]. An outer piece is turned one way in each spot, so
//              placing it is all there is to do.
// Steps 2 and 3 scramble the outer pieces freely, and may trade look-alike core pieces; steps 4 to 6 change nothing but the
// pieces they name.
//
// Ease. Turns are chosen for a person's hands, not for their number: the back
// face and back extension are the hardest to turn, then the bottom, then the E and S
// slices; M is fine. A step may begin with a regrip, a turn of the whole puzzle about its
// vertical axis, when that makes the rest easier; a regrip is never in the middle of a
// step. A cycle step or a layer core step may also flip the puzzle over (x2) first, when
// that keeps the pieces it is for off the bottom and the back while the person turns
// (see unseen), and the steps after it go on with yellow up. So the centers are not fixed
// in space: the "grip" is which of eight holds the puzzle is in, and each outer piece's
// home turns with it.

import { isHomeX } from "./analyze.ts";
import { DIRS, ROT_DIR, type Vec3 } from "./geometry.ts";
import { formatAlg, parseAlg } from "./notation.ts";
import { hasColor } from "./piece-faces.ts";
import { COLOR_NAME, XCUBE, FACE_COLOR, State, applyTurn, applyTurns, type Color, type XCubeKind, type Turn } from "./puzzle.ts";
import { positioningLessons } from "./solve-algorithms.ts";
import { cycleSearch, parityCorrection } from "./solve-cycles.ts";
import { bestSolveGrip, FACE_EASE, solveMotion, workingLayerCost } from "./solve-ease.ts";
import { describeChanges } from "./solve-effects.ts";
import { distancesTo, easiestFirst, projectedRoutes, reachableArrangements } from "./solve-search.ts";
import type { Mode, SolveContext, SolveMethod, SolveOperation, SolveStep, Stage } from "./solve.ts";

// ---------------------------------------------------------------- shared tables

// These turn names build the X-Cube solver’s tables, including extension turns.
const turn = (name: string): Turn => parseAlg(name, XCUBE)[0];
const SLOTS = [...Array(XCUBE.numSlots).keys()];
const isCore = (s: number) => XCUBE.slotPos[s].every((c) => Math.abs(c) < 2);
const nonzero = (s: number) => XCUBE.slotPos[s].filter((c) => c !== 0).length;
const CORNER_SLOTS = SLOTS.filter((s) => isCore(s) && nonzero(s) === 3);
const EDGE_SLOTS = SLOTS.filter((s) => isCore(s) && nonzero(s) === 2);
const SOLVED = State.solved(XCUBE);
const homeSlots = (kind: XCubeKind) => XCUBE.pieces.filter((c) => c.kind === kind).map((c) => c.home);
const kindAt = (st: State, s: number) => XCUBE.pieces[st.occ[s]].kind;

const motion = solveMotion(XCUBE, { ...FACE_EASE, r: 4, l: 5, f: 7, b: 16, u: 8, d: 8 });
const { grips: HOLDS, perm: slotPerm, cost: ease, turnCost } = motion;
const GRIPS = HOLDS.map(({ turns }) => turns);
const GRIP_PERM = HOLDS.map(({ slots }) => slots);
const REGRIP = GRIPS.slice(0, 4);
const X2 = GRIP_PERM[4];
const gripped = (turns: readonly Turn[], k: number) => turns.map((turn) => motion.asHeld(turn, HOLDS[k].rotation));
const flippedTurns = (turns: readonly Turn[]) => gripped(turns, 4);

// ---------------------------------------------------------------- 1. hold

const ROTATION_TURNS = ["x", "x'", "z", "z'", "x2"].map(turn);
const centerAt = (st: State, home: number) => st.occ.indexOf(SOLVED.occ[home]);
const UP = XCUBE.slotAt([0, 1, 0]);
const FRONT = XCUBE.slotAt([0, 0, 1]);
const DOWN = XCUBE.slotAt([0, -1, 0]);
const held = (st: State) => centerAt(st, UP) === UP;
/** The grip: which of GRIPS turns the puzzle from white up, green front to as it is held now (-1 for neither white nor yellow up). */
const gripOf = (st: State) => GRIP_PERM.findIndex((p) => p[FRONT] === centerAt(st, FRONT) && p[UP] === centerAt(st, UP));

function holdTurns(st: State): Turn[] {
  for (const t of ROTATION_TURNS) {
    const after = st.clone();
    applyTurn(after, t);
    if (held(after)) return [t];
  }
  throw new Error("the centers can't be turned to white up");
}

// ---------------------------------------------------------------- 2. shape
//
// The shape depends on the core alone: which way each core corner's and core single
// edge's sticker faces, and where the four core double edges are. Each piece's
// "marker" is that sticker's face (for a double edge, its front or back face), and the
// tables below follow the markers' axes through face turns, as three coordinates:
// corners (3^8), edges (2^12), and the double edges' places (495).

const FACE_TURNS = ["R", "L", "U", "D", "F", "B"].flatMap((f) => [f, f + "2", f + "'"]).map(turn);
const FACE_TURN_COUNT = FACE_TURNS.length;
/** Opposite faces commute, so only one order is needed. */
const allowsFaceTurn = (previous: number, next: number) => {
  if (previous < 0) return true;
  const lastFace = (previous / 3) | 0, face = (next / 3) | 0;
  return face !== lastFace && (face !== (lastFace ^ 1) || face > lastFace);
};
const N_TWIST = 3 ** 8, N_FLIP = 1 << 12;
/** The axis an edge slot's marker is on when its bit is 0: up-down in the top and bottom layers, front-back in the middle. */
const mainAxis = (s: number) => (XCUBE.slotPos[s][1] ? 1 : 2);
const otherAxis = (s: number) => [0, 1, 2].find((a) => XCUBE.slotPos[s][a] !== 0 && a !== mainAxis(s))!;
const MIDDLE_MASK = EDGE_SLOTS.reduce((m, s, i) => m | (XCUBE.slotPos[s][1] === 0 ? 1 << i : 0), 0);
const PLACE_MASKS = [...Array(N_FLIP).keys()].filter((m) => bitCount(m) === 4);
const PLACE_INDEX = new Int16Array(N_FLIP).fill(-1);
PLACE_MASKS.forEach((m, i) => (PLACE_INDEX[m] = i));
const N_PLACE = PLACE_MASKS.length; // 495
function bitCount(n: number): number {
  return n ? (n & 1) + bitCount(n >> 1) : 0;
}

/** The three coordinates of a position's core. */
function shapeCoords(st: State): [twist: number, flip: number, place: number] {
  const markerAxis = (s: number) => {
    const c = XCUBE.pieces[st.occ[s]];
    const h = XCUBE.slotPos[c.home];
    const marker = h[1] ? (h[1] > 0 ? 2 : 3) : h[2] > 0 ? 4 : 5;
    return ROT_DIR[st.ori[s] * 6 + marker] >> 1;
  };
  let twist = 0, flip = 0, place = 0;
  CORNER_SLOTS.forEach((s, i) => (twist += markerAxis(s) * 3 ** i));
  EDGE_SLOTS.forEach((s, i) => {
    if (markerAxis(s) !== mainAxis(s)) flip |= 1 << i;
    if (kindAt(st, s) === "doubleEdge") place |= 1 << i;
  });
  return [twist, flip, PLACE_INDEX[place]];
}

interface ShapeTables {
  twist: Uint16Array; // [coordinate * 18 + face turn] -> coordinate
  flip: Uint16Array;
  place: Uint16Array;
  /** Fewest face turns to the X shape, from the corners and places alone, and from the edges and places alone. */
  twistDist: Uint8Array;
  flipDist: Uint8Array;
}
let shapeTables: ShapeTables | null = null;

function buildShapeTables(): ShapeTables {
  const twist = new Uint16Array(N_TWIST * FACE_TURN_COUNT), flip = new Uint16Array(N_FLIP * FACE_TURN_COUNT), place = new Uint16Array(N_PLACE * FACE_TURN_COUNT);
  FACE_TURNS.forEach((t, m) => {
    const { rot } = turnTable(XCUBE, t);
    const perm = slotPerm(t);
    const axisTo = [0, 1, 2].map((a) => ROT_DIR[rot * 6 + a * 2] >> 1);
    const cTo = CORNER_SLOTS.map((s) => CORNER_SLOTS.indexOf(perm[s]));
    const eTo = EDGE_SLOTS.map((s) => EDGE_SLOTS.indexOf(perm[s]));
    for (let c = 0; c < N_TWIST; c++) {
      let out = 0;
      for (let i = 0, rest = c; i < 8; i++, rest = (rest / 3) | 0) out += (cTo[i] === i ? rest % 3 : axisTo[rest % 3]) * 3 ** cTo[i];
      twist[c * FACE_TURN_COUNT + m] = out;
    }
    for (let c = 0; c < N_FLIP; c++) {
      let out = 0;
      EDGE_SLOTS.forEach((s, i) => {
        const before = c & (1 << i) ? otherAxis(s) : mainAxis(s);
        const axis = eTo[i] === i ? before : axisTo[before]; // only the turned layer's pieces turn
        if (axis !== mainAxis(EDGE_SLOTS[eTo[i]])) out |= 1 << eTo[i];
      });
      flip[c * FACE_TURN_COUNT + m] = out;
    }
    PLACE_MASKS.forEach((mask, c) => {
      let out = 0;
      for (let i = 0; i < 12; i++) if (mask & (1 << i)) out |= 1 << eTo[i];
      place[c * FACE_TURN_COUNT + m] = PLACE_INDEX[out];
    });
  });
  // The X shape: every corner's marker up or down, the double edges in the middle layer,
  // and every single edge's marker up or down. A double edge may face either way.
  const goalPlace = PLACE_INDEX[MIDDLE_MASK];
  const distances = (moves: Uint16Array, goals: number[]) =>
    distancesTo(moves, goals.map((g) => g * N_PLACE + goalPlace), FACE_TURN_COUNT, place);
  const upright = [...Array(8).keys()].reduce((sum, i) => sum + 3 ** i, 0);
  const flipGoals = [...Array(N_FLIP).keys()].filter((f) => (f & ~MIDDLE_MASK) === 0);
  return { twist, flip, place, twistDist: distances(twist, [upright]), flipDist: distances(flip, flipGoals) };
}

/**
 * The easiest turns found that bring the held position st to the X shape, and the regrip
 * to begin with: every way with the fewest face turns, and (while the search stays small)
 * with one more, is weighed by ease under each of the four grips.
 */
function shapeTurns(st: State): { turns: Turn[]; regrip: number } {
  const T = (shapeTables ??= buildShapeTables());
  const found = projectedRoutes({
    states: shapeCoords(st),
    bounds: [T.twistDist, T.flipDist],
    transitions: [T.twist, T.flip, T.place],
    distanceIndex: (coordinate, state) => state[coordinate] * N_PLACE + state[2],
  }, FACE_TURN_COUNT, allowsFaceTurn, { depth: 14, routes: 4000, nodes: 400000, extraThrough: 15 });
  if (!found.length) throw new Error("no face turns bring this core to the X shape");
  const grips = HOLDS.slice(0, REGRIP.length);
  let best: ReturnType<typeof bestSolveGrip<{ turns: Turn[]; cost: number }>> | undefined;
  for (const way of found) {
    const pathTurns = way.map((i) => FACE_TURNS[i]);
    best = bestSolveGrip(grips, (_, m) => {
      const turns = gripped(pathTurns, m);
      return { turns, cost: ease(turns) };
    }, best);
  }
  return { turns: best!.candidate.turns, regrip: best!.regrip };
}

// ---------------------------------------------------------------- 3. core
//
// In the X shape every core corner and core single edge shows white or yellow, up or
// down. Which of the eight corner spots, and which of the eight edge spots, show white is
// one of 70 x 70 arrangements, so the fewest shape-keeping turns to "white up" is a table.

const KEEP_TURNS = ["U", "U2", "U'", "D", "D2", "D'", "R2", "L2", "F2", "B2"].map(turn);
const SINGLE_SLOTS = EDGE_SLOTS.filter((s) => XCUBE.slotPos[s][1] !== 0);
const upMask = (slots: number[]) => slots.reduce((m, s, i) => m | (XCUBE.slotPos[s][1] > 0 ? 1 << i : 0), 0);
let coreTable: Int8Array | null = null; // [corner mask * 256 + edge mask] -> the next turn of the easiest way to white up, -1 at the goal, -2 unreachable
const KEEP_PERMS = KEEP_TURNS.map((t) => {
  const p = slotPerm(t);
  return { corners: CORNER_SLOTS.map((s) => CORNER_SLOTS.indexOf(p[s])), edges: SINGLE_SLOTS.map((s) => SINGLE_SLOTS.indexOf(p[s])) };
});
const moveMask = (mask: number, to: number[]) => to.reduce((out, t, i) => out | (mask & (1 << i) ? 1 << t : 0), 0);

function buildCoreTable(): Int8Array {
  const table = new Int8Array(256 * 256).fill(-2);
  const goal = upMask(CORNER_SLOTS) * 256 + upMask(SINGLE_SLOTS);
  const inverse = KEEP_TURNS.map((t) => KEEP_TURNS.findIndex((u) => u.def === t.def && u.amount === XCUBE.moves[t.def].order - t.amount));
  table[goal] = -1;
  const next = (state: number, move: number) =>
    moveMask(state >> 8, KEEP_PERMS[move].corners) * 256 + moveMask(state & 255, KEEP_PERMS[move].edges);
  for (const { state, via } of easiestFirst(goal, KEEP_TURNS.map(turnCost), (state) => state, next)) {
    if (via) table[state] = inverse[via.move];
  }
  return table;
}

const whiteMask = (st: State, slots: number[]) => slots.reduce((m, s, i) => m | (hasColor(XCUBE.pieces[st.occ[s]], "W") ? 1 << i : 0), 0);

function coreTurns(st: State): Turn[] {
  const table = (coreTable ??= buildCoreTable());
  let corners = whiteMask(st, CORNER_SLOTS), edges = whiteMask(st, SINGLE_SLOTS);
  const out: Turn[] = [];
  for (let m = table[corners * 256 + edges]; m !== -1; m = table[corners * 256 + edges]) {
    if (m === -2) throw new Error("the shape-keeping turns can't bring the white core pieces up");
    out.push(KEEP_TURNS[m]);
    corners = moveMask(corners, KEEP_PERMS[m].corners);
    edges = moveMask(edges, KEEP_PERMS[m].edges);
  }
  return out;
}

// ---------------------------------------------------------------- 2-3, by layers
//
// In the layers mode the shape and core stages are replaced by five, each step of which
// brings one more core piece of one kind where it belongs, keeping those already there:
//   coreTop      white core single edges in the top layer, white up;
//   coreTopC     white core corners in the top layer, white up;
//   coreMiddle   core double edges in the middle layer;
//   coreBottom   yellow core single edges in the bottom layer, yellow down;
//   coreBottomC  yellow core corners in the bottom layer, yellow down.
// When all five are done the puzzle is in the X shape and the core is solved. Look-alike
// pieces are interchangeable, so each kind is tracked as a set of four (slot, axis)
// codes: the slot, and the axis its white or yellow sticker (for a double edge, its front
// or back face) points along. For each kind and each count, a table gives the fewest
// face turns to have at least that many of the four where they belong; a step is found by
// iterative deepening on face turns with the largest of those distances as the bound, and
// among the fewest turns (and, for short steps, one more) the easiest is taken.

/** The five kinds tracked, in stage order, with the slots their codes index into. */
const TRACKED = (() => {
  const marker = (h: Vec3) => (h[1] ? (h[1] > 0 ? 2 : 3) : h[2] > 0 ? 4 : 5);
  const of = (kind: XCubeKind, color: "W" | "Y" | null) => XCUBE.pieces.filter((c) => c.kind === kind && (!color || hasColor(c, color))).map((c) => c.id);
  const kinds = [
    { stage: "coreTop", target: 1, ids: of("singleEdge", "W"), slots: EDGE_SLOTS, good: (s: number, axis: number) => XCUBE.slotPos[s][1] === 1 && axis === 1 },
    { stage: "coreTopC", target: 1, ids: of("coreCorner", "W"), slots: CORNER_SLOTS, good: (s: number, axis: number) => XCUBE.slotPos[s][1] === 1 && axis === 1 },
    { stage: "coreMiddle", target: 0, ids: of("doubleEdge", null), slots: EDGE_SLOTS, good: (s: number) => XCUBE.slotPos[s][1] === 0 },
    { stage: "coreBottom", target: -1, ids: of("singleEdge", "Y"), slots: EDGE_SLOTS, good: (s: number, axis: number) => XCUBE.slotPos[s][1] === -1 && axis === 1 },
    { stage: "coreBottomC", target: -1, ids: of("coreCorner", "Y"), slots: CORNER_SLOTS, good: (s: number, axis: number) => XCUBE.slotPos[s][1] === -1 && axis === 1 },
  ] as const;
  return kinds.map((k) => ({ ...k, marker: (id: number) => marker(XCUBE.slotPos[XCUBE.pieces[id].home]) }));
})();

interface LayerTables {
  /** For each kind: its reachable arrangements numbered 0..n-1 by their sorted codes' index. */
  id: Map<number, number>[];
  /** next[k][state * 18 + m]: the arrangement after face turn m. */
  next: Uint16Array[];
  /** dist[k][j][state]: fewest face turns to at least j of kind k where they belong (255: never). */
  dist: Uint8Array[][];
}
let layerTables: LayerTables | null = null;

const base = (k: number) => TRACKED[k].slots.length * 3;
/** The index of four codes of kind k, taken in ascending order. */
function tupleIndex(k: number, codes: number[]): number {
  const B = base(k);
  const c = [...codes].sort((x, y) => x - y);
  return ((c[0] * B + c[1]) * B + c[2]) * B + c[3];
}
const countGood = (k: number, codes: number[]) => codes.filter((code) => TRACKED[k].good(TRACKED[k].slots[(code / 3) | 0], code % 3)).length;

/** The four codes of kind k in st. */
function codesOf(st: State, k: number): number[] {
  const t = TRACKED[k];
  return t.ids.map((id) => {
    const s = st.occ.indexOf(id);
    return t.slots.indexOf(s) * 3 + (ROT_DIR[st.ori[s] * 6 + t.marker(id)] >> 1);
  });
}

function buildLayerTables(): LayerTables {
  const ids: Map<number, number>[] = [], next: Uint16Array[] = [], dist: Uint8Array[][] = [];
  TRACKED.forEach((t, k) => {
    const B = base(k);
    // Where each code goes under each face turn.
    const step = new Uint8Array(FACE_TURN_COUNT * B);
    FACE_TURNS.forEach((turnDef, m) => {
      const d = XCUBE.moves[turnDef.def];
      const { rot } = turnTable(XCUBE, turnDef);
      const perm = slotPerm(turnDef);
      const axisTo = [0, 1, 2].map((a) => ROT_DIR[rot * 6 + a * 2] >> 1);
      t.slots.forEach((s, i) => {
        const moves = d.slots.includes(s);
        for (let axis = 0; axis < 3; axis++) step[m * B + i * 3 + axis] = moves ? t.slots.indexOf(perm[s]) * 3 + axisTo[axis] : i * 3 + axis;
      });
    });
    // Every arrangement reachable from solved, numbered as found, and its moves.
    const { states, index, edges } = reachableArrangements(codesOf(SOLVED, k), FACE_TURN_COUNT,
      (codes) => tupleIndex(k, codes), (codes, m) => codes.map((code) => step[m * B + code]));
    const table = Uint16Array.from(edges);
    const good = states.map((codes) => countGood(k, codes));
    const perCount = Array.from({ length: 5 }, (_, count) => {
      const goals = good.flatMap((n, i) => n >= count ? [i] : []);
      return distancesTo(table, goals, FACE_TURN_COUNT);
    });
    ids.push(index);
    next.push(table);
    dist.push(perCount);
  });
  return { id: ids, next, dist };
}

/** The next layer-by-layer core step from st, or null when the core is done. */
function layerCoreStep(st: State, flipped: boolean): SolveStep | null {
  const T = (layerTables ??= buildLayerTables());
  const codes = TRACKED.map((_, k) => codesOf(st, k));
  const counts = codes.map((c, k) => countGood(k, c));
  const k = counts.findIndex((n) => n < 4);
  if (k < 0) return null;
  // Keep every kind before k complete, and bring at least one more of kind k.
  const kinds = TRACKED.map((_, i) => i).filter((i) => i <= k);
  const need = kinds.map((i) => (i < k ? 4 : counts[k] + 1));
  const at = kinds.map((i) => T.id[i].get(tupleIndex(i, codes[i]))!);
  const tables = kinds.map((i, n) => T.dist[i][need[n]]);
  const nexts = kinds.map((i) => T.next[i]);
  const found = projectedRoutes({ states: at, bounds: tables, transitions: nexts },
    FACE_TURN_COUNT, allowsFaceTurn, { depth: 16, routes: 200, extraThrough: 8 });
  if (!found.length) throw new Error("no face turns place the next core piece");
  const t = TRACKED[k];
  // The step is for the pieces of kind k not yet where they belong.
  const wrong = t.ids.map((id) => st.occ.indexOf(id)).filter((s) => !t.good(s, ROT_DIR[st.ori[s] * 6 + t.marker(st.occ[s])] >> 1));
  const done = TRACKED.slice(0, k).flatMap((x) => x.ids.map((id) => st.occ.indexOf(id)));
  // The easiest way under any of the eight grips, counting, as a cycle step does, where
  // the pieces the step is for are while the person turns.
  let best: ReturnType<typeof bestSolveGrip<{ turns: Turn[]; cost: number }>> | undefined;
  for (const way of found) {
    const pathTurns = way.map((i) => FACE_TURNS[i]);
    best = bestSolveGrip(HOLDS, (grip, m) => {
      const turns = gripped(pathTurns, m);
      const cost = ease(flipped ? flippedTurns(turns) : turns) + layerDown(t.target, flipped !== m >= 4, turns.length);
      if (best && cost + grip.cost >= best.cost) return null;
      return { turns, cost: cost + motion.visibilityAlong(wrong.map((s) => grip.slots[s]), turns.map(slotPerm), flipped ? HOLDS[4].rotation : 0) };
    }, best);
  }
  const { candidate: { turns }, regrip } = best!;
  const all = [...GRIPS[regrip], ...turns];
  const result = st.clone();
  applyTurns(result, all);
  // The goal is as the puzzle is held after the regrip: after a flip, upside down.
  if (regrip >= 4) applyTurns(result, parseAlg("x2", result.puzzle));
  const goal = LAYER_GOAL[k](countGood(k, codesOf(result, k)));
  return {
    stage: t.stage,
    ...(t.target ? { followColor: layerColor(t.target) } : {}),
    goal: regrip >= 4 ? otherWayUp(goal) : goal,
    alg: formatAlg(all, st.puzzle),
    turns: all,
    parts: [...(regrip ? [{ name: "regrip" as const, turns: GRIPS[regrip].length }] : []), { name: "turns", turns: turns.length }],
    moved: wrong.map((s) => [s, s]),
    free: SLOTS.filter((s) => st.occ[s] >= 0 && !wrong.includes(s) && !done.includes(s) && !["center", "extCenter"].includes(kindAt(st, s))),
    lands: [],
    regrip: formatAlg(GRIPS[regrip], st.puzzle),
  };
}

const LAYER_GOAL: ((n: number) => string)[] = [
  (n) => `Put a white core edge in the top layer, white up (${n} of 4)`,
  (n) => `Put a white core corner in the top layer, white up (${n} of 4)`,
  (n) => `Put a core double edge in the middle layer (${n} of 4)`,
  (n) => `Put a yellow core edge in the bottom layer, yellow down (${n} of 4)`,
  (n) => `Put a yellow core corner in the bottom layer, yellow down (${n} of 4)`,
];

// ---------------------------------------------------------------- 4-6. outer pieces
//
// With the shape and core done, each outer corner and outer edge has one home, and is
// turned the one right way whenever it is there. So each kind is a plain permutation of
// 16 spots, solved with 3-cycles when it is even.

/**
 * The 3-cycles the method uses, two per kind. Each is a commutator, "(A) o (A undone) o
 * undone", with A three face or slice turns and o an outer turn, and is written grouped
 * that way. The second of each is Dave Baum's cycle turned a quarter around the puzzle,
 * which puts it on the front, left and right: no back turn, and M in place of S. The
 * first is its mirror image, left for right, with R inside for a right-handed person.
 * A step takes whichever, with its setup, is easiest; on a tie, the first.
 */
const CYCLES: Record<"outerCorner" | "outerEdge", { a: string; o: string }[]> = {
  outerCorner: [{ a: "F R F'", o: "l'" }, { a: "F' L' F", o: "r" }],
  outerEdge: [{ a: "F M' F'", o: "l'" }, { a: "F' M' F", o: "r" }],
};
/** Setup turns keep the shape, so a taught cycle has the same effect as from solved. */
const SETUP_TURNS = [...KEEP_TURNS, ...["r", "l", "f", "b"].flatMap((f) => [f, f + "2", f + "'"]).map(turn)];
const outerCycles = cycleSearch(motion, SOLVED, SETUP_TURNS);

const OUTER_NAME = { outerCorner: ["X-face corners", "corners"], outerEdge: ["extension edges", "edges"] } as const;

/** For each slot of this kind, the slot its piece belongs in, as the puzzle is gripped. */
const homes = (st: State, kind: XCubeKind) => {
  const turned = GRIP_PERM[gripOf(st)];
  return new Map(homeSlots(kind).map((s) => [s, turned[XCUBE.pieces[st.occ[s]].home]]));
};

/** A set of outer spots solved together, as one stage. */
interface Group {
  stage: Stage;
  kind: "outerCorner" | "outerEdge";
  /** What the spots are called, for the goal. */
  name: string;
  /** The layer the group's spots are in, as held white up (1 white, -1 yellow), or 0 for none. */
  target: number;
  /** Whether a home slot, as the puzzle is held white up and green front, is one of the group's. */
  has: (slot: number) => boolean;
}
const layer = (y: number) => (slot: number) => XCUBE.slotPos[slot][1] === y;
const GROUPS: Record<Mode, Group[]> = {
  kinds: [
    { stage: "corners", kind: "outerCorner", name: "", target: 0, has: () => true },
    { stage: "edges", kind: "outerEdge", name: "", target: 0, has: () => true },
  ],
  layers: [
    { stage: "topEdges", kind: "outerEdge", name: "the white X-face's edges", target: 1, has: layer(1) },
    { stage: "topCorners", kind: "outerCorner", name: "the white X-face's corners", target: 1, has: layer(1) },
    { stage: "sideEdges", kind: "outerEdge", name: "the extension side edges", target: 0, has: layer(0) },
    { stage: "bottomCorners", kind: "outerCorner", name: "the yellow X-face's corners", target: -1, has: layer(-1) },
    { stage: "bottomEdges", kind: "outerEdge", name: "the yellow X-face's edges", target: -1, has: layer(-1) },
  ],
};

const layerColor = (target: number): Color | undefined => target > 0 ? "W" : target < 0 ? "Y" : undefined;
/** The cost of working on a target layer held on the bottom. */
const layerDown = (target: number, yellowUp: boolean, turns: number) => workingLayerCost(target !== 0 && target > 0 === yellowUp, turns);
/** The next 3-cycle step for this group, or null when all of it is home. */
function cycleStep(st: State, group: Group): SolveStep | null {
  const { kind } = group;
  const home = homes(st, kind);
  const toRef = GRIP_PERM[gripOf(st)];
  const yellowUp = centerAt(st, DOWN) === UP;
  const result = outerCycles(home, (slot) => group.has(toRef.indexOf(slot)), CYCLES[kind],
    (grip, turns) => layerDown(group.target, yellowUp !== grip >= 4, turns));
  if (!result) return null;
  const landing = result.lands.length;
  return {
    ...result,
    stage: group.stage,
    ...(group.target ? { followColor: layerColor(group.target) } : {}),
    goal: `${group.name ? `For ${group.name}: cycle` : "Cycle"} three ${OUTER_NAME[kind][0]}. ${landing === 3 ? "All three end up solved" : landing === 2 ? "Two end up solved" : "One ends up solved"}`,
    free: [],
  };
}

const parityOrbits = (["outerCorner", "outerEdge"] as const).map((kind) => (st: State) => homes(st, kind));
// On the X-Cube, U changes the edge parity and an extension turn changes both.
const parityAlgorithms = ["r", "U", "U r"].map((alg) => parseAlg(alg, XCUBE));

function parityStep(st: State): SolveStep | null {
  const correction = parityCorrection(st, parityOrbits, parityAlgorithms);
  if (!correction) return null;
  const { turns, after, parities: [corners, edges] } = correction;
  const alg = formatAlg(turns, st.puzzle);
  const changed = SLOTS.filter((s) => st.occ[s] >= 0 && !isCore(s) && after.occ[s] !== st.occ[s]);
  const what = corners && edges ? "The X-face corners and the extension edges each need" : `The ${OUTER_NAME[corners ? "outerCorner" : "outerEdge"][0]} need`;
  return {
    stage: "parity",
    goal: `${what} an odd number of swaps, which 3-cycles can't do. ${corners && edges ? "One outer turn makes" : edges ? "A U turn makes" : "A U turn and an outer turn make"} both even`,
    alg,
    turns,
    parts: [{ name: "turns", turns: turns.length }],
    ...describeChanges(st, after, changed, () => true),
    regrip: "",
  };
}

// ---------------------------------------------------------------- the whole method

/**
 * What the shape and core steps leave free: every piece but the centers and the ones the
 * step is for. The other core pieces may trade places with their look-alikes.
 */
const others = (st: State, wrong: number[]) => SLOTS.filter((s) => st.occ[s] >= 0 && !wrong.includes(s) && !["center", "extCenter"].includes(kindAt(st, s)));

/** Operations offered in the X-Cube's stage order, with the core upright when needed. */
function* xcubeOperations(st: State, { mode }: SolveContext): Generator<SolveOperation> {
  if (centerAt(st, DOWN) === UP) {
    const upright = st.clone();
    applyTurns(upright, parseAlg("x2", upright.puzzle));
    if (mode === "layers") yield () => {
      const step = layerCoreStep(upright, true);
      return step ? asFlipped(step) : null;
    };
    if (isHomeX(upright) && !coreTurns(upright).length) {
      yield* outerOperations(st, mode);
      return;
    }
  }
  if (!held(st)) {
    yield () => {
      const turns = holdTurns(st);
      return { stage: "hold", goal: `Rotate the whole puzzle so the white center is up (now ${COLOR_NAME[xcubeCenter(st, 2)]} is up). Nothing else moves`, alg: formatAlg(turns, st.puzzle), turns, parts: [{ name: "turns", turns: turns.length }], moved: [], free: [], lands: [], regrip: "" };
    };
    return;
  }
  if (mode === "layers") yield () => layerCoreStep(st, false);
  if (!isHomeX(st)) yield () => shapeOperation(st);
  yield () => coreOperation(st);
  yield* outerOperations(st, mode);
}

function xcubeCenter(st: State, direction: number): Color {
  const home = XCUBE.pieces[st.occ[XCUBE.slotAt(DIRS[direction])]].home;
  return FACE_COLOR[DIRS.findIndex((d) => XCUBE.slotAt(d) === home)];
}

/** A core step's goal for the puzzle held the other way up. */
const otherWayUp = (goal: string) => goal.replace(/\b(up|down|top|bottom)\b/g, (w) => ({ up: "down", down: "up", top: "bottom", bottom: "top" })[w]!);

/** A layer core step found with the puzzle turned white up, for the X-Cube as it is held, using its own table of flipped turns. */
function asFlipped(step: SolveStep): SolveStep {
  const at = (s: number) => X2[s];
  const rename = (alg: string) => alg.replace(/([A-Za-z])(2'|2|'|)/g, (tok) => formatAlg(flippedTurns(parseAlg(tok, XCUBE)), XCUBE));
  return {
    ...step,
    goal: otherWayUp(step.goal),
    alg: rename(step.alg),
    turns: flippedTurns(step.turns),
    moved: step.moved.map(([from, to]) => [at(from), at(to)]),
    free: step.free.map(at),
    lands: step.lands.map(at),
    regrip: rename(step.regrip),
  };
}

function shapeOperation(st: State): SolveStep {
  const { turns, regrip } = shapeTurns(st);
  // The step is for the core pieces that keep the puzzle out of shape: a corner or
  // single edge whose sticker faces sideways, and any core edge in the wrong layer.
  const sideways = (s: number) => ROT_DIR[st.ori[s] * 6 + (XCUBE.slotPos[XCUBE.pieces[st.occ[s]].home][1] > 0 ? 2 : 3)] >> 1 !== 1;
  const wrong = [...CORNER_SLOTS, ...EDGE_SLOTS].filter((s) => {
    const kind = kindAt(st, s);
    if (kind === "doubleEdge") return XCUBE.slotPos[s][1] !== 0;
    return sideways(s) || (kind === "singleEdge" && XCUBE.slotPos[s][1] === 0);
  });
  const all = [...REGRIP[regrip], ...turns];
  return { stage: "shape", goal: "Bring the puzzle back to the X shape",
    lessons: regrip ? undefined : positioningLessons(turns.length, "Set up the next correction to the X shape", "Finish bringing the puzzle back to the X shape"), alg: formatAlg(all, st.puzzle), turns: all, parts: [...REGRIP[regrip].map(() => ({ name: "regrip" as const, turns: 1 })), { name: "turns", turns: turns.length }], moved: wrong.map((s) => [s, s]), free: others(st, wrong), lands: [], regrip: formatAlg(REGRIP[regrip], st.puzzle) };
}

function coreOperation(st: State): SolveStep | null {
  const core = coreTurns(st);
  if (core.length) {
    const wrong = [...CORNER_SLOTS, ...SINGLE_SLOTS].filter((s) => hasColor(XCUBE.pieces[st.occ[s]], "W") !== XCUBE.slotPos[s][1] > 0);
    return { stage: "core", goal: "Bring the white core pieces up and the yellow ones down",
      lessons: positioningLessons(core.length, "Position the core pieces while keeping the X shape", "Finish bringing the white core pieces up and the yellow ones down"), alg: formatAlg(core, st.puzzle), turns: core, parts: [{ name: "turns", turns: core.length }], moved: wrong.map((s) => [s, s]), free: others(st, wrong), lands: [], regrip: "" };
  }
  return null;
}

function* outerOperations(st: State, mode: Mode): Generator<SolveOperation> {
  yield () => parityStep(st);
  for (const group of GROUPS[mode]) yield () => cycleStep(st, group);
}

export const xcubeMethod: SolveMethod = {
  questions: [{
    id: "order", label: "Order", default: "kinds",
    // Keep the key already used for Order on existing devices.
    storageKey: "xcube.guideMode",
    answers: [
      { id: "kinds", label: "Corners, then edges", title: "Every X-face corner, then every extension edge" },
      { id: "layers", label: "Top to bottom", title: "White X-face edges and corners, the side edges, then the yellow X-face" },
    ],
  }],
  setup: (_st, answers) => ({ mode: answers.order === "layers" ? "layers" : "kinds" }),
  centerName: (st, direction) => COLOR_NAME[xcubeCenter(st, direction)],
  operations: xcubeOperations,
};
