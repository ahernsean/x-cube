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
// Ease. Turns are chosen for a person's hands, not for their number (EASE): the back
// face and back extension are the hardest to turn, then the bottom, then the E and S
// slices; M is fine. A step may begin with a regrip, a turn of the whole puzzle about its
// vertical axis, when that makes the rest easier; a regrip is never in the middle of a
// step. A cycle step or a layer core step may also flip the puzzle over (x2) first, when
// that keeps the pieces it is for off the bottom and the back while the person turns
// (see unseen), and the steps after it go on with yellow up. So the centers are not fixed
// in space: the "grip" is which of eight holds the puzzle is in, and each outer piece's
// home turns with it.

import { isHomeX } from "./analyze.ts";
import { DIRS, ROT_DIR, ROTATIONS, axisRotation, matVec, type Vec3 } from "./geometry.ts";
import { formatAlg, parseAlg } from "./notation.ts";
import { COLOR_NAME, XCUBE, PIECES, FACE_COLOR, MOVE_DEFS, NUM_SLOTS, SLOT_POS, State, applyTurn, applyTurns, invertTurns, slotAt, type Color, type Kind, type Turn } from "./puzzle.ts";
import { bestSolveGrip, pieceVisibilityCost, solveGrips, turnEase, workingLayerCost } from "./solve-ease.ts";
import type { Mode, SolveContext, SolveLesson, SolveOperation, SolveStep, Stage } from "./solve.ts";

// ---------------------------------------------------------------- shared tables

const turn = (name: string): Turn => parseAlg(name)[0];
const SLOTS = [...Array(NUM_SLOTS).keys()];
const isCore = (s: number) => SLOT_POS[s].every((c) => Math.abs(c) < 2);
const nonzero = (s: number) => SLOT_POS[s].filter((c) => c !== 0).length;
const CORNER_SLOTS = SLOTS.filter((s) => isCore(s) && nonzero(s) === 3);
const EDGE_SLOTS = SLOTS.filter((s) => isCore(s) && nonzero(s) === 2);
const SOLVED = State.solved();
const homeSlots = (kind: Kind) => PIECES.filter((c) => c.kind === kind).map((c) => c.home);
const kindAt = (st: State, s: number) => PIECES[st.occ[s]].kind;

/** Where a turn sends each slot's piece (the same for every position the turn is allowed in). */
function slotPerm(t: Turn): Int16Array {
  const d = MOVE_DEFS[t.def];
  const m = ROTATIONS[axisRotation(d.axis, d.ccw * t.amount)];
  const p = Int16Array.from(SLOTS);
  for (const s of d.slots) p[s] = slotAt(matVec(m, SLOT_POS[s]));
  return p;
}

// ---------------------------------------------------------------- ease and grip

const ease = (turns: readonly Turn[]) => turns.reduce((sum, t) => sum + turnEase(XCUBE, t), 0);
const ALL_TURNS: Turn[] = MOVE_DEFS.flatMap((_, def) => ([1, 2, 3] as const).map((amount) => ({ def, amount })));

const compose = (first: Int16Array, then: Int16Array) => first.map((s) => then[s]);
const Y = slotPerm(turn("y"));
/** Y_POWER[m][s]: where the piece in slot s is after m regrips (y turns). */
const Y_POWER = [Int16Array.from(SLOTS), Y, compose(Y, Y), compose(compose(Y, Y), Y)];
const HOLDS = solveGrips(XCUBE);
const REGRIP = HOLDS.slice(0, 4).map(({ turns }) => turns);
const X2 = slotPerm(turn("x2"));
/**
 * The ways a cycle step or a layer core step may begin, as the puzzle is held before it: a regrip about the
 * vertical axis, and each of them after flipping the puzzle over (x2), which puts the
 * bottom on top. GRIP_PERM[k][s]: where the piece in slot s is after GRIPS[k].
 */
const GRIPS = HOLDS.map(({ turns }) => turns);
const GRIP_PERM = [...Y_POWER, ...Y_POWER.map((p) => compose(X2, p))];
/** The turn that does, after one regrip, what t did before it: the same layer by its new name. */
const AFTER_Y = new Map(
  ALL_TURNS.map((t) => {
    const want = compose(slotPerm(t), Y).join();
    return [t, ALL_TURNS.find((u) => MOVE_DEFS[u.def].kind === MOVE_DEFS[t.def].kind && compose(Y, slotPerm(u)).join() === want)!] as const;
  }),
);
const sameTurn = (t: Turn) => ALL_TURNS[t.def * 3 + t.amount - 1];
/** The turns as named after m regrips. */
const regripped = (turns: readonly Turn[], m: number): Turn[] => (m ? regripped(turns.map((t) => AFTER_Y.get(sameTurn(t))!), m - 1) : [...turns]);
/** The same layer's name with the puzzle flipped over (x2): U and D trade names, F and B, y and y'. Flipping twice gives the name back. */
const AFTER_X2 = new Map(
  ALL_TURNS.map((t) => {
    const x2 = slotPerm(turn("x2"));
    const want = compose(slotPerm(t), x2).join();
    return [t, ALL_TURNS.find((u) => MOVE_DEFS[u.def].kind === MOVE_DEFS[t.def].kind && compose(x2, slotPerm(u)).join() === want)!] as const;
  }),
);
const flippedTurns = (turns: readonly Turn[]): Turn[] => turns.map((t) => AFTER_X2.get(sameTurn(t))!);
/** The turns as named after GRIPS[k]. */
const gripped = (turns: readonly Turn[], k: number): Turn[] => regripped(k >= 4 ? flippedTurns(turns) : turns, k % 4);

// ---------------------------------------------------------------- 1. hold

const ROTATION_TURNS = ["x", "x'", "z", "z'", "x2"].map(turn);
const centerAt = (st: State, home: number) => st.occ.indexOf(SOLVED.occ[home]);
const UP = slotAt([0, 1, 0]);
const FRONT = slotAt([0, 0, 1]);
const DOWN = slotAt([0, -1, 0]);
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
const N_TWIST = 3 ** 8, N_FLIP = 1 << 12;
/** The axis an edge slot's marker is on when its bit is 0: up-down in the top and bottom layers, front-back in the middle. */
const mainAxis = (s: number) => (SLOT_POS[s][1] ? 1 : 2);
const otherAxis = (s: number) => [0, 1, 2].find((a) => SLOT_POS[s][a] !== 0 && a !== mainAxis(s))!;
const MIDDLE_MASK = EDGE_SLOTS.reduce((m, s, i) => m | (SLOT_POS[s][1] === 0 ? 1 << i : 0), 0);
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
    const c = PIECES[st.occ[s]];
    const h = SLOT_POS[c.home];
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
  const twist = new Uint16Array(N_TWIST * 18), flip = new Uint16Array(N_FLIP * 18), place = new Uint16Array(N_PLACE * 18);
  FACE_TURNS.forEach((t, m) => {
    const d = MOVE_DEFS[t.def];
    const rot = axisRotation(d.axis, d.ccw * t.amount);
    const perm = slotPerm(t);
    const axisTo = [0, 1, 2].map((a) => ROT_DIR[rot * 6 + a * 2] >> 1);
    const cTo = CORNER_SLOTS.map((s) => CORNER_SLOTS.indexOf(perm[s]));
    const eTo = EDGE_SLOTS.map((s) => EDGE_SLOTS.indexOf(perm[s]));
    for (let c = 0; c < N_TWIST; c++) {
      let out = 0;
      for (let i = 0, rest = c; i < 8; i++, rest = (rest / 3) | 0) out += (cTo[i] === i ? rest % 3 : axisTo[rest % 3]) * 3 ** cTo[i];
      twist[c * 18 + m] = out;
    }
    for (let c = 0; c < N_FLIP; c++) {
      let out = 0;
      EDGE_SLOTS.forEach((s, i) => {
        const before = c & (1 << i) ? otherAxis(s) : mainAxis(s);
        const axis = eTo[i] === i ? before : axisTo[before]; // only the turned layer's pieces turn
        if (axis !== mainAxis(EDGE_SLOTS[eTo[i]])) out |= 1 << eTo[i];
      });
      flip[c * 18 + m] = out;
    }
    PLACE_MASKS.forEach((mask, c) => {
      let out = 0;
      for (let i = 0; i < 12; i++) if (mask & (1 << i)) out |= 1 << eTo[i];
      place[c * 18 + m] = PLACE_INDEX[out];
    });
  });
  // The X shape: every corner's marker up or down, the double edges in the middle layer,
  // and every single edge's marker up or down. A double edge may face either way.
  const goalPlace = PLACE_INDEX[MIDDLE_MASK];
  const distances = (n: number, moves: Uint16Array, goals: number[]) => {
    const dist = new Uint8Array(n * N_PLACE).fill(255);
    let frontier = goals.map((g) => g * N_PLACE + goalPlace);
    for (const g of frontier) dist[g] = 0;
    for (let depth = 1; frontier.length; depth++) {
      const next: number[] = [];
      for (const at of frontier) {
        const a = (at / N_PLACE) | 0, p = at % N_PLACE;
        for (let m = 0; m < 18; m++) {
          const to = moves[a * 18 + m] * N_PLACE + place[p * 18 + m];
          if (dist[to] === 255) {
            dist[to] = depth;
            next.push(to);
          }
        }
      }
      frontier = next;
    }
    return dist;
  };
  const upright = [...Array(8).keys()].reduce((sum, i) => sum + 3 ** i, 0);
  const flipGoals = [...Array(N_FLIP).keys()].filter((f) => (f & ~MIDDLE_MASK) === 0);
  return { twist, flip, place, twistDist: distances(N_TWIST, twist, [upright]), flipDist: distances(N_FLIP, flip, flipGoals) };
}

/**
 * The easiest turns found that bring the held position st to the X shape, and the regrip
 * to begin with: every way with the fewest face turns, and (while the search stays small)
 * with one more, is weighed by ease under each of the four grips.
 */
function shapeTurns(st: State): { turns: Turn[]; regrip: number } {
  const T = (shapeTables ??= buildShapeTables());
  const [twist0, flip0, place0] = shapeCoords(st);
  const left = (tw: number, fl: number, pl: number) => Math.max(T.twistDist[tw * N_PLACE + pl], T.flipDist[fl * N_PLACE + pl]);
  const fewest = left(twist0, flip0, place0);
  if (fewest === 255) throw new Error("no face turns bring this core to the X shape");
  const path: number[] = [];
  const found: number[][] = [];
  let nodes = 0;
  const dfs = (tw: number, fl: number, pl: number, budget: number, lastFace: number) => {
    const h = left(tw, fl, pl);
    if (h === 0) {
      if (budget === 0) found.push([...path]);
      return;
    }
    if (h > budget || found.length >= 4000 || nodes++ > 400000) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      // One turn per face in a row, and opposite faces (which commute) in one order only.
      if (face === lastFace || (face === (lastFace ^ 1) && face < lastFace)) continue;
      path.push(m);
      dfs(T.twist[tw * 18 + m], T.flip[fl * 18 + m], T.place[pl * 18 + m], budget - 1, face);
      path.pop();
    }
  };
  let budget = fewest;
  for (; !found.length && budget <= 14; budget++) dfs(twist0, flip0, place0, budget, -1);
  if (!found.length) throw new Error("no face turns bring this core to the X shape");
  nodes = 0;
  dfs(twist0, flip0, place0, budget, -1); // one turn more than the fewest
  const grips = HOLDS.slice(0, REGRIP.length);
  let best: ReturnType<typeof bestSolveGrip<{ turns: Turn[]; cost: number }>> | undefined;
  for (const way of found) {
    const pathTurns = way.map((i) => FACE_TURNS[i]);
    best = bestSolveGrip(grips, (_, m) => {
      const turns = regripped(pathTurns, m);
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
const SINGLE_SLOTS = EDGE_SLOTS.filter((s) => SLOT_POS[s][1] !== 0);
const upMask = (slots: number[]) => slots.reduce((m, s, i) => m | (SLOT_POS[s][1] > 0 ? 1 << i : 0), 0);
let coreTable: Int8Array | null = null; // [corner mask * 256 + edge mask] -> the next turn of the easiest way to white up, -1 at the goal, -2 unreachable
const KEEP_PERMS = KEEP_TURNS.map((t) => {
  const p = slotPerm(t);
  return { corners: CORNER_SLOTS.map((s) => CORNER_SLOTS.indexOf(p[s])), edges: SINGLE_SLOTS.map((s) => SINGLE_SLOTS.indexOf(p[s])) };
});
const moveMask = (mask: number, to: number[]) => to.reduce((out, t, i) => out | (mask & (1 << i) ? 1 << t : 0), 0);

function buildCoreTable(): Int8Array {
  const table = new Int8Array(256 * 256).fill(-2);
  const goal = upMask(CORNER_SLOTS) * 256 + upMask(SINGLE_SLOTS);
  const inverse = KEEP_TURNS.map((t) => KEEP_TURNS.findIndex((u) => u.def === t.def && u.amount === 4 - t.amount));
  // Easiest first (Dijkstra, with the states waiting at each cost in its own list).
  const cost = new Int32Array(256 * 256).fill(1 << 30);
  const waiting: number[][] = [[goal]];
  cost[goal] = 0;
  table[goal] = -1;
  for (let c = 0; c < waiting.length; c++)
    for (const at of waiting[c] ?? []) {
      if (cost[at] !== c) continue;
      KEEP_PERMS.forEach((p, m) => {
        const from = moveMask(at >> 8, p.corners) * 256 + moveMask(at & 255, p.edges);
        const to = c + ease([KEEP_TURNS[m]]);
        if (cost[from] <= to) return;
        cost[from] = to;
        table[from] = inverse[m]; // turn m led away from `at`, so its inverse leads back
        (waiting[to] ??= []).push(from);
      });
    }
  return table;
}

const whiteMask = (st: State, slots: number[]) => slots.reduce((m, s, i) => m | (PIECES[st.occ[s]].stickers.includes("W") ? 1 << i : 0), 0);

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
  const of = (kind: Kind, color: "W" | "Y" | null) => PIECES.filter((c) => c.kind === kind && (!color || c.stickers.includes(color))).map((c) => c.id);
  const kinds = [
    { stage: "coreTop", target: 1, ids: of("singleEdge", "W"), slots: EDGE_SLOTS, good: (s: number, axis: number) => SLOT_POS[s][1] === 1 && axis === 1 },
    { stage: "coreTopC", target: 1, ids: of("coreCorner", "W"), slots: CORNER_SLOTS, good: (s: number, axis: number) => SLOT_POS[s][1] === 1 && axis === 1 },
    { stage: "coreMiddle", target: 0, ids: of("doubleEdge", null), slots: EDGE_SLOTS, good: (s: number) => SLOT_POS[s][1] === 0 },
    { stage: "coreBottom", target: -1, ids: of("singleEdge", "Y"), slots: EDGE_SLOTS, good: (s: number, axis: number) => SLOT_POS[s][1] === -1 && axis === 1 },
    { stage: "coreBottomC", target: -1, ids: of("coreCorner", "Y"), slots: CORNER_SLOTS, good: (s: number, axis: number) => SLOT_POS[s][1] === -1 && axis === 1 },
  ] as const;
  return kinds.map((k) => ({ ...k, marker: (id: number) => marker(SLOT_POS[PIECES[id].home]) }));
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
    const step = new Uint8Array(18 * B);
    FACE_TURNS.forEach((turnDef, m) => {
      const d = MOVE_DEFS[turnDef.def];
      const rot = axisRotation(d.axis, d.ccw * turnDef.amount);
      const perm = slotPerm(turnDef);
      const axisTo = [0, 1, 2].map((a) => ROT_DIR[rot * 6 + a * 2] >> 1);
      t.slots.forEach((s, i) => {
        const moves = d.slots.includes(s);
        for (let axis = 0; axis < 3; axis++) step[m * B + i * 3 + axis] = moves ? t.slots.indexOf(perm[s]) * 3 + axisTo[axis] : i * 3 + axis;
      });
    });
    // Every arrangement reachable from solved, numbered as found, and its moves.
    const id = new Map<number, number>();
    const all: number[][] = [];
    const add = (codes: number[]) => {
      const i = tupleIndex(k, codes);
      if (!id.has(i)) (id.set(i, all.length), all.push(codes));
      return id.get(i)!;
    };
    add(codesOf(State.solved(), k));
    const moves: number[] = [];
    for (let n = 0; n < all.length; n++) for (let m = 0; m < 18; m++) moves.push(add(all[n].map((c) => step[m * B + c])));
    const table = Uint16Array.from(moves);
    const good = all.map((codes) => countGood(k, codes));
    const perCount: Uint8Array[] = [];
    for (let j = 0; j <= 4; j++) {
      const dj = new Uint8Array(all.length).fill(255);
      let frontier: number[] = [];
      good.forEach((g, n) => g >= j && (dj[n] = 0, frontier.push(n)));
      for (let depth = 1; frontier.length; depth++) {
        const more: number[] = [];
        for (const n of frontier)
          for (let m = 0; m < 18; m++) {
            const to = table[n * 18 + m];
            if (dj[to] === 255) (dj[to] = depth, more.push(to));
          }
        frontier = more;
      }
      perCount.push(dj);
    }
    ids.push(id);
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
  const bound = (cs: number[]) => {
    let h = 0;
    for (let n = 0; n < cs.length; n++) h = Math.max(h, tables[n][cs[n]]);
    return h;
  };
  const found: number[][] = [];
  const path: number[] = [];
  const dfs = (cs: number[], budget: number, lastFace: number) => {
    const h = bound(cs);
    if (h === 0) {
      if (budget === 0) found.push([...path]);
      return;
    }
    if (h > budget || found.length >= 200) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace || (face === (lastFace ^ 1) && face < lastFace)) continue;
      path.push(m);
      dfs(cs.map((c, n) => nexts[n][c * 18 + m]), budget - 1, face);
      path.pop();
    }
  };
  let depth = bound(at);
  for (; !found.length && depth <= 16; depth++) dfs(at, depth, -1);
  if (!found.length) throw new Error("no face turns place the next core piece");
  if (depth <= 8) dfs(at, depth, -1); // and the ways one turn longer, which may be easier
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
      return { turns, cost: cost + unseen(wrong.map((s) => GRIP_PERM[m][s]), turns.map(turnPerm), flipped) };
    }, best);
  }
  const { candidate: { turns }, regrip } = best!;
  const all = [...GRIPS[regrip], ...turns];
  const result = st.clone();
  applyTurns(result, all);
  // The goal is as the puzzle is held after the regrip: after a flip, upside down.
  if (regrip >= 4) applyTurns(result, parseAlg("x2"));
  const goal = LAYER_GOAL[k](countGood(k, codesOf(result, k)));
  return {
    stage: t.stage,
    goal: regrip >= 4 ? otherWayUp(goal) : goal,
    alg: formatAlg(all),
    turns: all,
    parts: [...(regrip ? [{ name: "regrip" as const, turns: GRIPS[regrip].length }] : []), { name: "turns", turns: turns.length }],
    moved: wrong.map((s) => [s, s]),
    free: SLOTS.filter((s) => st.occ[s] >= 0 && !wrong.includes(s) && !done.includes(s) && !["center", "extCenter"].includes(kindAt(st, s))),
    lands: [],
    regrip: formatAlg(GRIPS[regrip]),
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
export const CYCLES: Record<"outerCorner" | "outerEdge", { a: string; o: string }[]> = {
  outerCorner: [{ a: "F R F'", o: "l'" }, { a: "F' L' F", o: "r" }],
  outerEdge: [{ a: "F M' F'", o: "l'" }, { a: "F' M' F", o: "r" }],
};
/** A cycle, or its inverse, in notation. */
function cycleAlg(kind: "outerCorner" | "outerEdge", v: number, inverse: boolean): string {
  const a = parseAlg(CYCLES[kind][v].a), o = parseAlg(CYCLES[kind][v].o);
  const [A, Au, O, Ou] = [a, invertTurns(a), o, invertTurns(o)].map((t) => formatAlg(t));
  return inverse ? `${O} (${A}) ${Ou} (${Au})` : `(${A}) ${O} (${Au}) ${Ou}`;
}

/** Turns allowed in a setup: they keep the X shape, so the cycle that follows does what it does from solved. */
const SETUP_TURNS = [...KEEP_TURNS, ...["r", "l", "f", "b"].flatMap((f) => [f, f + "2", f + "'"]).map(turn)];

interface CycleTable {
  /** For a triple of slots a, b, c (key a,b,c): the easiest setup after which the cycle, or its inverse, sends a to b, b to c and c to a. */
  setups: Map<string, { setup: Turn[]; inverse: boolean; cost: number }>;
}
const cycleTables = new Map<string, CycleTable>();

function cycleTable(kind: "outerCorner" | "outerEdge", v: number): CycleTable {
  const known = cycleTables.get(kind + v);
  if (known) return known;
  const after = SOLVED.clone();
  applyTurns(after, parseAlg(cycleAlg(kind, v, false)));
  const to = (s: number) => after.occ.indexOf(SOLVED.occ[s]);
  const first = SLOTS.find((s) => SOLVED.occ[s] >= 0 && to(s) !== s)!;
  const triple = [first, to(first), to(to(first))];
  const perms = SETUP_TURNS.map(slotPerm);
  const setups: CycleTable["setups"] = new Map();
  // Easiest first over where a run of setup turns, undone, would take the cycle's three
  // spots: the run that takes them to a, b, c is the inverse of the setup for a, b, c.
  for (const inverse of [false, true]) {
    const start = inverse ? [triple[0], triple[2], triple[1]] : triple;
    const best = new Map([[start.join(), 0]]);
    const waiting: { at: number[]; path: Turn[] }[][] = [[{ at: start, path: [] }]];
    for (let c = 0; c < waiting.length; c++)
      for (const { at, path } of waiting[c] ?? []) {
        if (best.get(at.join()) !== c) continue;
        const known = setups.get(at.join());
        if (!known || known.cost > c) setups.set(at.join(), { setup: invertTurns(path), inverse, cost: c });
        perms.forEach((p, m) => {
          const moved = at.map((s) => p[s]);
          const cost = c + ease([SETUP_TURNS[m]]);
          if ((best.get(moved.join()) ?? 1 << 30) <= cost) return;
          best.set(moved.join(), cost);
          (waiting[cost] ??= []).push({ at: moved, path: [...path, SETUP_TURNS[m]] });
        });
      }
  }
  const table = { setups };
  cycleTables.set(kind + v, table);
  return table;
}

const OUTER_NAME = { outerCorner: ["X-face corners", "corners"], outerEdge: ["extension edges", "edges"] } as const;

/** For each slot of this kind, the slot its piece belongs in, as the puzzle is gripped. */
const homes = (st: State, kind: Kind) => {
  const turned = GRIP_PERM[gripOf(st)];
  return new Map(homeSlots(kind).map((s) => [s, turned[PIECES[st.occ[s]].home]]));
};

function isOdd(home: Map<number, number>): boolean {
  let swaps = 0;
  const seen = new Set<number>();
  for (const start of home.keys())
    for (let s = start, n = 0; !seen.has(s); s = home.get(s)!, n++) {
      seen.add(s);
      if (n) swaps++;
    }
  return swaps % 2 === 1;
}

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
const layer = (y: number) => (slot: number) => SLOT_POS[slot][1] === y;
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

/** The cost of a step of `turns` turns for a target layer (1 white, -1 yellow, 0 none), with yellow up after the regrip or not. */
const layerDown = (target: number, yellowUp: boolean, turns: number) => workingLayerCost(target !== 0 && target > 0 === yellowUp, turns);
const UNSEEN_HELD = Float32Array.from(SLOTS, (s) => pieceVisibilityCost(SLOT_POS[s]));
/**
 * By slot, as the solver sees the puzzle (always white up): for a puzzle held white up,
 * and for one held yellow up, whose bottom and back are the solver's top and front.
 */
const UNSEEN = [UNSEEN_HELD, UNSEEN_HELD.map((_, s) => UNSEEN_HELD[X2[s]])];
const TURN_PERMS = new Map(ALL_TURNS.map((t) => [t.def * 3 + t.amount - 1, slotPerm(t)]));
const turnPerm = (t: Turn) => TURN_PERMS.get(t.def * 3 + t.amount - 1)!;
/** What it costs that the pieces in slots `at` are hard to see before and after each turn; `flipped` when the puzzle is held yellow up. */
function unseen(at: number[], perms: Int16Array[], flipped: boolean): number {
  const cost1 = UNSEEN[+flipped];
  let cost = 0;
  for (let s of at) {
    cost += cost1[s];
    for (const p of perms) cost += cost1[(s = p[s])];
  }
  return cost;
}

/** The next 3-cycle step for this group, or null when all of it is home. */
function cycleStep(st: State, group: Group): SolveStep | null {
  const { kind } = group;
  const home = homes(st, kind);
  const toRef = GRIP_PERM[gripOf(st)];
  const has = (slot: number) => group.has(toRef.indexOf(slot));
  const unsolved = [...home.keys()].filter((s) => home.get(s) !== s);
  if (!unsolved.some((s) => has(home.get(s)!))) return null;
  const variants = CYCLES[kind].map((_, v) => ({
    table: cycleTable(kind, v),
    perms: [false, true].map((inverse) => parseAlg(cycleAlg(kind, v, inverse)).map(turnPerm)),
    ease: ease(parseAlg(cycleAlg(kind, v, false))),
  }));
  const yellowUp = centerAt(st, DOWN) === UP;
  // Each candidate sends the piece in a home (to b), the one in b on to c, and the one in
  // c back to a, for any other unsolved spot c: a piece already home is never moved. It
  // must bring a piece of this group home. Prefer the step that sends the most pieces
  // home, then the easiest: its setup, done and undone, the regrip it begins with, and how
  // much of the step its three pieces spend where they are hard to see (unseen).
  type Cycle = { triple: number[]; setup: Turn[]; inverse: boolean; v: number; landing: number; cost: number };
  let best: ReturnType<typeof bestSolveGrip<Cycle>>;
  for (const a of unsolved) {
    const b = home.get(a)!;
    for (const c of unsolved) {
      if (c === a || c === b) continue;
      const lands = [b, c, a].filter((to, i) => home.get([a, b, c][i]) === to);
      if (!lands.some((to) => has(to))) continue;
      const landing = lands.length;
      if (best && landing < best.candidate.landing) continue;
      for (const [v, variant] of variants.entries()) {
        const incumbent = best?.candidate.landing === landing ? best : undefined;
        const choice = bestSolveGrip(HOLDS, (grip, m) => {
          let route: Cycle | null = null;
          for (const t of [[a, b, c], [b, c, a], [c, a, b]]) {
            const at = t.map((s) => GRIP_PERM[m][s]);
            const found = variant.table.setups.get(at.join());
            if (!found) continue;
            let cost = variant.ease + 2 * found.cost + layerDown(group.target, yellowUp !== m >= 4, 2 * found.setup.length + 8);
            if ((incumbent && cost + grip.cost >= incumbent.cost) || (route && cost >= route.cost)) continue;
            const setup = found.setup.map(turnPerm);
            cost += unseen(at, [...setup, ...variant.perms[+found.inverse], ...invertTurns(found.setup).map(turnPerm)], false);
            if (!route || cost < route.cost)
              route = { triple: [a, b, c], setup: found.setup, inverse: found.inverse, v, landing, cost };
          }
          return route;
        }, incumbent);
        if (choice) best = choice;
      }
    }
  }
  if (!best) throw new Error(`no setup reaches the next three ${OUTER_NAME[kind][1]}`);
  const { candidate, regrip } = best;
  const cycle = cycleAlg(kind, candidate.v, candidate.inverse);
  const [a, b, c] = candidate.triple;
  const { landing } = candidate;
  const moved: [number, number][] = [[a, b], [b, c], [c, a]];
  const alg = `${formatAlg(GRIPS[regrip])} ${candidate.setup.length ? `[${formatAlg(candidate.setup)}: ${cycle}]` : cycle}`.trim();
  return {
    stage: group.stage,
    goal: `${group.name ? `For ${group.name}: cycle` : "Cycle"} three ${OUTER_NAME[kind][0]}. ${landing === 3 ? "All three end up solved" : landing === 2 ? "Two end up solved" : "One ends up solved"}`,
    alg,
    turns: parseAlg(alg),
    parts: ([["regrip", GRIPS[regrip].length], ["setup", candidate.setup.length], ["cycle", 8], ["undo", candidate.setup.length]] as const).filter(([, n]) => n).map(([name, turns]) => ({ name, turns })),
    moved,
    free: [],
    lands: moved.filter(([from, to]) => home.get(from) === to).map(([from]) => from),
    regrip: formatAlg(GRIPS[regrip]),
  };
}

function parityStep(st: State): SolveStep | null {
  const corners = isOdd(homes(st, "outerCorner")), edges = isOdd(homes(st, "outerEdge"));
  if (!corners && !edges) return null;
  // U moves eight outer corners in two rings of four (an even change) and four outer
  // edges in one ring (an odd one); an outer turn moves four of each in a ring.
  const alg = corners && edges ? "r" : edges ? "U" : "U r";
  const turns = parseAlg(alg);
  const after = st.clone();
  applyTurns(after, turns);
  const what = corners && edges ? "The X-face corners and the extension edges each need" : `The ${OUTER_NAME[corners ? "outerCorner" : "outerEdge"][0]} need`;
  return {
    stage: "parity",
    goal: `${what} an odd number of swaps, which 3-cycles can't do. ${corners && edges ? "One outer turn makes" : edges ? "A U turn makes" : "A U turn and an outer turn make"} both even`,
    alg,
    turns,
    parts: [{ name: "turns", turns: turns.length }],
    moved: SLOTS.filter((s) => st.occ[s] >= 0 && !isCore(s) && after.occ[s] !== st.occ[s]).map((s) => [s, after.occ.indexOf(st.occ[s])]),
    free: [],
    lands: [],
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
export function* xcubeOperations(st: State, { mode }: SolveContext): Generator<SolveOperation> {
  if (centerAt(st, DOWN) === UP) {
    const upright = st.clone();
    applyTurns(upright, parseAlg("x2"));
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
      return { stage: "hold", goal: `Rotate the whole puzzle so the white center is up (now ${COLOR_NAME[xcubeCenter(st, 2)]} is up). Nothing else moves`, alg: formatAlg(turns), turns, parts: [{ name: "turns", turns: turns.length }], moved: [], free: [], lands: [], regrip: "" };
    };
    return;
  }
  if (mode === "layers") yield () => layerCoreStep(st, false);
  if (!isHomeX(st)) yield () => shapeOperation(st);
  yield () => coreOperation(st);
  yield* outerOperations(st, mode);
}

export function xcubeCenter(st: State, direction: number): Color {
  const home = PIECES[st.occ[slotAt(DIRS[direction])]].home;
  return FACE_COLOR[DIRS.findIndex((d) => slotAt(d) === home)];
}

/** A core step's goal for the puzzle held the other way up. */
const otherWayUp = (goal: string) => goal.replace(/\b(up|down|top|bottom)\b/g, (w) => ({ up: "down", down: "up", top: "bottom", bottom: "top" })[w]!);

/** A layer core step found with the puzzle turned white up, for the puzzle as it is held: flipped over from that. */
function asFlipped(step: SolveStep): SolveStep {
  const at = (s: number) => X2[s];
  const rename = (alg: string) => alg.replace(/([A-Za-z])(2'|2|'|)/g, (tok) => formatAlg(flippedTurns(parseAlg(tok))));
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

/** Keep a long positioning route in short groups, after any whole-puzzle regrip. */
function positioningLessons(turns: number, setupGoal: string, finishGoal: string): SolveLesson[] | undefined {
  if (turns <= 3) return undefined;
  const lessons: SolveLesson[] = [];
  for (let left = turns; left > 0; left -= 3)
    lessons.push({ turns: Math.min(left, 3), goal: left > 3 ? setupGoal : finishGoal });
  return lessons;
}

function shapeOperation(st: State): SolveStep {
  const { turns, regrip } = shapeTurns(st);
  // The step is for the core pieces that keep the puzzle out of shape: a corner or
  // single edge whose sticker faces sideways, and any core edge in the wrong layer.
  const sideways = (s: number) => ROT_DIR[st.ori[s] * 6 + (SLOT_POS[PIECES[st.occ[s]].home][1] > 0 ? 2 : 3)] >> 1 !== 1;
  const wrong = [...CORNER_SLOTS, ...EDGE_SLOTS].filter((s) => {
    const kind = kindAt(st, s);
    if (kind === "doubleEdge") return SLOT_POS[s][1] !== 0;
    return sideways(s) || (kind === "singleEdge" && SLOT_POS[s][1] === 0);
  });
  const all = [...REGRIP[regrip], ...turns];
  return { stage: "shape", goal: "Bring the puzzle back to the X shape",
    lessons: regrip ? undefined : positioningLessons(turns.length, "Set up the next correction to the X shape", "Finish bringing the puzzle back to the X shape"), alg: formatAlg(all), turns: all, parts: [...REGRIP[regrip].map(() => ({ name: "regrip" as const, turns: 1 })), { name: "turns", turns: turns.length }], moved: wrong.map((s) => [s, s]), free: others(st, wrong), lands: [], regrip: formatAlg(REGRIP[regrip]) };
}

function coreOperation(st: State): SolveStep | null {
  const core = coreTurns(st);
  if (core.length) {
    const wrong = [...CORNER_SLOTS, ...SINGLE_SLOTS].filter((s) => PIECES[st.occ[s]].stickers.includes("W") !== SLOT_POS[s][1] > 0);
    return { stage: "core", goal: "Bring the white core pieces up and the yellow ones down",
      lessons: positioningLessons(core.length, "Position the core pieces while keeping the X shape", "Finish bringing the white core pieces up and the yellow ones down"), alg: formatAlg(core), turns: core, parts: [{ name: "turns", turns: core.length }], moved: wrong.map((s) => [s, s]), free: others(st, wrong), lands: [], regrip: "" };
  }
  return null;
}

function* outerOperations(st: State, mode: Mode): Generator<SolveOperation> {
  yield () => parityStep(st);
  for (const group of GROUPS[mode]) yield () => cycleStep(st, group);
}
