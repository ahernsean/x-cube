// The X-Cube's rules for painting colors in the editor (edit.ts): how its pieces can sit,
// which color can face away from the core, and which colors turns can reach.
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

import { UNPAINTED, problem } from "./edit-common.ts";
import { CENTER_SLOTS, outwardDir } from "./edit-shape.ts";
import {
  COLOR_ORDER, attempt, candidates, centerProblem, hinted, listColors, missingColors, swapHint, turnedPose,
  type ColorRules, type FaceColors, type Hint, type Problem, type ReachableFit,
} from "./edit.ts";
import { axisRotation, NUM_ROT, ROT_DIR, ROT_MUL } from "./geometry.ts";
import { gridOf } from "./grid.ts";
import { hasColor } from "./piece-faces.ts";
import { COLOR_NAME, State, XCUBE, xCubeRanking, type Color, type PuzzleDef, type XCubeKind } from "./puzzle.ts";
import { unreachableReason } from "./serialize.ts";

/**
 * A function, so that this module and edit.ts can import each other: edit.ts calls it as
 * it loads, when this module's own constants may not be set yet.
 */
export function xcubeRules(): ColorRules {
  return {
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
  };
}

function outwardPose(puzzle: PuzzleDef, s: number, id: number, ori: number): boolean {
  const outward = puzzle.pieces[id].outward;
  return outward === null || ROT_DIR[ori * 6 + outward] === outwardDir(s);
}

const SOLVED = State.solved(XCUBE);
/** The core center each extension center is fused to. */
const FUSED_TO = new Map(XCUBE.pieces.filter((c) => c.kind === "extCenter").map((c) => [c.id, SOLVED.occ[gridOf(XCUBE).slotNeighbor[c.home * 6 + (c.outward! ^ 1)]]]));

/** Slots of `st` holding pieces of this kind, optionally only those with this sticker color. */
const slotsOf = (st: State, kind: XCubeKind, color?: Color) =>
  [...Array(XCUBE.numSlots).keys()].filter((s) => st.occ[s] >= 0 && XCUBE.pieces[st.occ[s]].kind === kind && (!color || hasColor(XCUBE.pieces[st.occ[s]], color)));

/** Trades the pieces in slots a and b, each turned to show what the other showed. False if they can't. */
function trade(st: State, a: number, b: number): boolean {
  const look = (s: number) => [0, 1, 2, 3, 4, 5].map((d) => st.colorAt(s, d)).join();
  const [la, lb, ia, ib] = [look(a), look(b), st.occ[a], st.occ[b]];
  const put = (s: number, id: number, want: string) => {
    st.occ[s] = id;
    for (const o of xCubeRanking.rotsTo(id, s)) {
      st.ori[s] = o;
      if (look(s) === want) return true;
    }
    return false;
  };
  return put(a, ib, la) && put(b, ia, lb);
}

/** Gives the piece in slot s a quarter turn about the axis its slot is on (a center's spin). */
function spin(st: State, s: number) {
  const axis = XCUBE.slotPos[s].findIndex((c) => c !== 0);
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
    const other = xCubeRanking.rotsTo(st.occ[s], s).find((o) => o !== st.ori[s]);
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
    const s = slotsOf(st, kind).find((s) => XCUBE.pieces[st.occ[s]].faces.some(({ sticker }) => sticker));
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

function xCenterProblem(st: State): Problem | null {
  const ids = CENTER_SLOTS.map((s) => st.occ[s]);
  if (ids.some((id) => id < 0 || XCUBE.pieces[id].kind !== "center")) return null;
  const home = ids.map((id) => CENTER_SLOTS.indexOf(XCUBE.pieces[id].home));
  // An extension center shows the color for the fused core center behind it.
  const spot = (d: number) => {
    const out = gridOf(XCUBE).slotNeighbor[CENTER_SLOTS[d] * 6 + d];
    return out >= 0 && st.occ[out] >= 0 ? out : CENTER_SLOTS[d];
  };
  return centerProblem(st.puzzle, home, spot, (h, d) => (h === 2 || h === 3) === (spot(d) === CENTER_SLOTS[d]));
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
    const behind = gridOf(XCUBE).slotNeighbor[s * 6 + (outwardDir(s) ^ 1)];
    const own = FUSED_TO.get(st.occ[s])!;
    const at = st.occ.indexOf(own);
    if (behind < 0 || st.occ[behind] < 0 || XCUBE.pieces[st.occ[behind]].kind !== "center") return { state: null, problem: problem(start, []) };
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
 * An extension piece's sticker facing away from
 * the core is never white or yellow, which needs no counting and says for certain which
 * sticker is wrong, so it is told first, and other problems on that piece wait for it:
 * a play-tester recolored the other sticker of an extension edge with yellow facing down
 * through all six colors, told each time about the pair or a count.
 */
function outwardProblems(shape: State, colors: FaceColors): Problem[] {
  const facing: Problem[] = [];
  for (let s = 0; s < XCUBE.numSlots; s++) {
    const id = shape.occ[s], out = outwardDir(s);
    if (id < 0 || out < 0 || !["outerCorner", "outerEdge"].includes(XCUBE.pieces[id].kind)) continue;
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
