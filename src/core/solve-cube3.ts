// A layer-by-layer solve anchored on the starting top color. Each search follows only
// the four pieces of its stage, using turn sequences that preserve earlier goals.
import { CUBE3_ALGORITHMS } from "./algorithms.ts";
import { axisRotation, DIRS, matVec, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { formatAlg, parseAlg, simplify } from "./notation.ts";
import { CUBE3, COLOR_NAME, FACE_COLOR, applyTurns, invertTurns, type Color, type State, type Turn } from "./puzzle.ts";
import { bestSolveGrip, pieceVisibilityCost, solveGrips, turnEase, workingLayerCost } from "./solve-ease.ts";
import type { SolveContext, SolveLesson, SolveOperation, SolveStep } from "./solve.ts";

const FACES = "RLUDFB";
const SLOTS = CUBE3.slotPos;
const POSE_SLOT = CUBE3.pieces.map(({ home }) => ROTATIONS.map((r) => CUBE3.slotAt(matVec(r, SLOTS[home]))));
const QUARTERS = ["", "2", "'"];

const GRIPS = solveGrips(CUBE3);
const UP = 2, DOWN = 3;
export const cube3Center = (st: State, direction: number): Color => st.colorAt(CUBE3.slotAt(DIRS[direction]), direction)!;

function turnAsHeld(t: Turn, rotation: number): Turn {
  const d = FACES.indexOf(CUBE3.moves[t.def].name);
  return { def: CUBE3.moveByName.get(FACES[ROT_DIR[rotation * 6 + d]])!, amount: t.amount };
}

interface Action {
  turns: Turn[];
  name?: string;
  /** A named algorithm's forms as taught, as held: as written or inverted, either way up. */
  taught?: Set<string>;
}
/** The algorithm with its faces carried by a rotation. */
const turned = (algorithm: string, rotation: number) => parseAlg(algorithm.replace(/[RLUDFB]/g, (face) =>
  FACES[ROT_DIR[rotation * 6 + FACES.indexOf(face)]],
), CUBE3);
function variants(algorithm: string, name: string, upsideDown = false): Action[] {
  const flip = upsideDown ? axisRotation(0, 2) : 0;
  const taught = new Set([0, axisRotation(0, 2)].flatMap((r) => {
    const turns = turned(algorithm, r);
    return [formatAlg(turns, CUBE3), formatAlg(invertTurns(turns), CUBE3)];
  }));
  return [0, 1, 2, 3].flatMap((n) => {
    const turns = turned(algorithm, ROT_MUL[axisRotation(1, n) * NUM_ROT + flip]);
    return [{ turns, name, taught }, { turns: invertTurns(turns), name: name === "Sune" ? "inverse Sune" : name, taught }];
  });
}

/**
 * Which turn of the whole puzzle about its vertical axis (an index into GRIPS: none, y, y2,
 * y') shows a named algorithm as it is taught, held this way; -1 if none does (it needs the
 * puzzle flipped over). A person turns the puzzle so the pieces are where the algorithm
 * expects them, then plays it.
 */
function taughtTurn(action: Action, rotation: number): number {
  for (let k = 0; k < 4; k++) {
    const r = ROT_MUL[GRIPS[k].rotation * NUM_ROT + rotation];
    if (action.taught!.has(formatAlg(action.turns.map((t) => turnAsHeld(t, r)), CUBE3))) return k;
  }
  return -1;
}

const bottom = QUARTERS.map((suffix) => ({ turns: parseAlg("D" + suffix, CUBE3) }));
const cornerPositions = [
  ...variants(CUBE3_ALGORITHMS.cornerCycle.alg, "corner cycle", true),
  ...variants(CUBE3_ALGORITHMS.cornerSwap.alg, "corner swap", true),
];

type Criterion = "solved" | "down" | "position";
interface LayerStage {
  stage: SolveStep["stage"];
  name: string;
  goal: (color: string, facing: "up" | "down") => string;
  kind: "edge" | "corner";
  level: number;
  criterion: Criterion;
  moves: Action[];
}

// The last-layer algorithms are written with the working layer on top. The
// inverted variants express them in the starting layer order before the search
// prices each route in the hold a person would actually use.
const STAGES: LayerStage[] = [
  { stage: "cubeTopEdges", name: "edges", goal: (color) => `Make the ${color} cross and line it up with the side centers`, kind: "edge", level: 1, criterion: "solved",
    moves: [...FACES].flatMap((face) => QUARTERS.map((suffix) => ({ turns: parseAlg(face + suffix, CUBE3) }))) },
  { stage: "cubeTopCorners", name: "corners", goal: (color) => `Place and orient the ${color} corners`, kind: "corner", level: 1, criterion: "solved",
    moves: [...bottom, ...variants(CUBE3_ALGORITHMS.cornerTrigger.alg, "corner trigger"), ...variants(CUBE3_ALGORITHMS.cornerTriggerFront.alg, "corner trigger")] },
  { stage: "cubeSideEdges", name: "Side edges", goal: () => "Solve the edges in the middle layer", kind: "edge", level: 0, criterion: "solved",
    moves: [...bottom, ...variants(CUBE3_ALGORITHMS.insertRight.alg, "middle-layer insertion", true), ...variants(CUBE3_ALGORITHMS.insertLeft.alg, "middle-layer insertion", true)] },
  { stage: "cubeBottomEdgeOrientation", name: "edge orientation", goal: (color) => `Make the ${color} cross`, kind: "edge", level: -1, criterion: "down",
    moves: [...bottom, ...variants(CUBE3_ALGORITHMS.edgeOrientation.alg, "edge-orientation algorithm", true)] },
  { stage: "cubeBottomCornerPositions", name: "corner positions", goal: (color) => `Put the ${color} corners in their positions`, kind: "corner", level: -1, criterion: "position",
    moves: [...bottom, ...cornerPositions] },
  { stage: "cubeBottomCornerOrientation", name: "corner orientations", goal: (color, facing) => `Turn the ${color} corners so ${color} faces ${facing}`, kind: "corner", level: -1, criterion: "solved",
    moves: [...bottom, ...cornerPositions, ...variants(CUBE3_ALGORITHMS.sune.alg, "Sune", true)] },
  { stage: "cubeBottomEdgePositions", name: "edge positions", goal: (color) => `Line up the ${color} edges with the side centers`, kind: "edge", level: -1, criterion: "solved",
    moves: variants(CUBE3_ALGORITHMS.uPermutation.alg, "U-permutation", true) },
];

const POWERS = [1, NUM_ROT, NUM_ROT ** 2, NUM_ROT ** 3];
const CAPACITY = NUM_ROT ** POWERS.length;
const pack = (poses: readonly number[]) => poses.reduce((key, pose, i) => key + pose * POWERS[i], 0);
const poseAt = (key: number, i: number) => Math.floor(key / POWERS[i]) % NUM_ROT;

/**
 * Transform the four poses and count how visible each piece stays through an action. A named
 * algorithm is played from memory, not by watching the pieces, so only unnamed turns count.
 */
function transitions(ids: number[], turns: Turn[], rotation: number, watched: boolean) {
  const layers = turns.map((turn) => {
    const table = CUBE3.turnTables[turn.def * 3 + turn.amount - 1];
    return { slots: new Set(table.from), rot: table.rot };
  });
  return ids.map((id, i) => ROTATIONS.map((_, pose) => {
    let cost = 0;
    for (const { slots, rot } of layers) {
      if (slots.has(POSE_SLOT[id][pose])) pose = ROT_MUL[rot * NUM_ROT + pose];
      if (!watched) continue;
      const held = ROT_MUL[rotation * NUM_ROT + pose];
      cost += pieceVisibilityCost(SLOTS[POSE_SLOT[id][held]]);
    }
    return { key: pose * POWERS[i], cost };
  }));
}

/** Compare every route at the first successful depth and keep the easiest one. */
function findTurns(stage: LayerStage, ids: number[], start: number, goal: (key: number) => boolean, rotation: number) {
  const workingBelow = stage.level !== 0 && ROT_DIR[rotation * 6 + (stage.level > 0 ? UP : DOWN)] === DOWN;
  // A named algorithm held otherwise than as taught costs the turn of the puzzle that shows
  // it as taught, and is then played in that form (the ease is the same in every hold).
  const actions = stage.moves.map((action) => {
    const k = action.name ? taughtTurn(action, rotation) : 0;
    const r = k > 0 ? ROT_MUL[GRIPS[k].rotation * NUM_ROT + rotation] : rotation;
    const cost = k < 0 ? Infinity : (k > 0 ? GRIPS[k].cost : 0) +
      action.turns.reduce((sum, turn) => sum + turnEase(CUBE3, turnAsHeld(turn, r)) + workingLayerCost(workingBelow, 1), 0);
    return { pieces: transitions(ids, action.turns, rotation, !action.name), cost };
  });
  const queue = new Int32Array(CAPACITY);
  const parent = new Int32Array(CAPACITY);
  const depth = new Uint8Array(CAPACITY);
  const costs = new Int32Array(CAPACITY);
  const actionAt = new Uint8Array(CAPACITY);
  queue[0] = start;
  depth[start] = 1;
  costs[start] = ids.reduce((sum, id, i) => sum + pieceVisibilityCost(SLOTS[POSE_SLOT[id][ROT_MUL[rotation * NUM_ROT + poseAt(start, i)]]]), 0);
  let end = 1, best = -1;
  for (let head = 0; head < end; head++) {
    const key = queue[head];
    if (best >= 0 && depth[key] === depth[best]) break;
    const a = poseAt(key, 0), b = poseAt(key, 1), c = poseAt(key, 2), d = poseAt(key, 3);
    for (let i = 0; i < actions.length; i++) {
      const { pieces: [p, q, r, s], cost } = actions[i];
      if (cost === Infinity) continue;
      const next = p[a].key + q[b].key + r[c].key + s[d].key;
      const total = costs[key] + cost + p[a].cost + q[b].cost + r[c].cost + s[d].cost;
      if (depth[next] && (depth[next] <= depth[key] || costs[next] <= total)) continue;
      if (!depth[next]) queue[end++] = next;
      depth[next] = depth[key] + 1;
      parent[next] = key;
      costs[next] = total;
      actionAt[next] = i;
      if (goal(next) && (best < 0 || total < costs[best])) best = next;
    }
  }
  if (best < 0) throw new Error(`Could not finish the ${stage.name.toLowerCase()} step`);
  const steps: Action[] = [];
  for (let at = best; at !== start; at = parent[at]) steps.push(stage.moves[actionAt[at]]);
  return { actions: steps.reverse(), cost: costs[best] };
}

interface Lesson extends Action {
  /** The lesson's effect on the pieces as the operation began held (no turn of the whole puzzle). */
  effect: Turn[];
  /** A turn of the whole puzzle, so the next algorithm is held as taught. */
  regrip?: boolean;
}

/**
 * Keep known algorithms intact and group only the short positioning turns. Before a named
 * algorithm the puzzle is turned, as its own lesson, to the hold it is taught in, and the
 * turns after it are named as the puzzle is then held.
 */
function lessonActions(route: Action[], rotation: number, cross: boolean, achieved: (turns: Turn[]) => boolean): Lesson[] {
  const out: Lesson[] = [];
  let held = rotation;
  let setup: Turn[] = [];
  const flush = () => {
    const turns = simplify(setup.map((t) => turnAsHeld(t, held)));
    if (turns.length) out.push({ turns, effect: setup.map((t) => turnAsHeld(t, rotation)) });
    setup = [];
  };
  for (const action of route) {
    const effect = action.turns.map((t) => turnAsHeld(t, rotation));
    if (action.name) {
      const k = taughtTurn(action, held);
      if (k > 0) {
        out.push({ turns: GRIPS[k].turns, effect: [], regrip: true });
        held = ROT_MUL[GRIPS[k].rotation * NUM_ROT + held];
      }
      flush();
      achieved(effect);
      out.push({ turns: action.turns.map((t) => turnAsHeld(t, held)), effect, name: action.name });
    } else {
      setup.push(...action.turns);
      if (achieved(effect) || setup.length >= (cross ? 2 : 3)) flush();
    }
  }
  flush();
  return out;
}

export function* cube3Operations(state: State, { top = cube3Center(state, UP) }: SolveContext): Generator<SolveOperation> {
  // One proper rotation carries every center to its current slot. This defines
  // both the top color and the position each piece must finish in.
  const actual = state;
  const flipped = cube3Center(actual, UP) !== top;
  const normalize = flipped ? GRIPS[4] : GRIPS[0];
  if (flipped) {
    state = actual.clone();
    applyTurns(state, normalize.turns);
    if (cube3Center(state, UP) !== top) {
      const side = DIRS.findIndex((pos, d) => actual.colorAt(CUBE3.slotAt(pos), d) === top);
      const turn = ["z'", "z", "", "", "x", "x'"][side];
      yield () => ({ grip: parseAlg(turn, CUBE3) });
      return;
    }
  }
  const slotOf = CUBE3.pieces.map(({ id }) => state.occ.indexOf(id));
  const hold = ROTATIONS.findIndex((_, pose) => CUBE3.pieces.every(({ id, kind }) =>
    kind !== "center" || POSE_SLOT[id][pose] === slotOf[id],
  ));
  const localDown = ROT_DIR[ROT_INV[hold] * 6 + 3];
  for (const stage of STAGES) yield () => {
    const ids = CUBE3.pieces.filter(({ id, kind }) => kind === stage.kind && SLOTS[POSE_SLOT[id][hold]][1] === stage.level).map(({ id }) => id);
    const accepts = (id: number, pose: number) => {
      if (stage.criterion === "down") return ROT_DIR[pose * 6 + localDown] === 3;
      if (stage.criterion === "position") return POSE_SLOT[id][pose] === POSE_SLOT[id][hold];
      return pose === hold;
    };
    const goal = (key: number) => ids.every((id, i) => accepts(id, poseAt(key, i)));
    const start = pack(ids.map((id) => state.ori[slotOf[id]]));
    if (goal(start)) return null;
    const best = bestSolveGrip(GRIPS, ({ rotation }) =>
      findTurns(stage, ids, start, goal, ROT_MUL[rotation * NUM_ROT + normalize.rotation]),
    )!;
    if (best.regrip) return { grip: GRIPS[best.regrip].turns };
    const route = best.candidate.actions;
    const cross = stage.stage === "cubeTopEdges";
    const progress = actual.clone();
    const isComplete = (st: State, id: number) =>
      accepts(id, ROT_MUL[normalize.rotation * NUM_ROT + st.ori[st.occ.indexOf(id)]]);
    const actions = lessonActions(route, normalize.rotation, cross, (turns) => {
      const unfinished = ids.filter((id) => !isComplete(progress, id));
      applyTurns(progress, turns);
      return unfinished.some((id) => isComplete(progress, id));
    });
    const turns = actions.flatMap((action) => action.turns);
    // Where the pieces go, as the puzzle was held when the operation began.
    const after = actual.clone();
    applyTurns(after, actions.flatMap((action) => action.effect));
    const moved: SolveStep["moved"] = [];
    const free: number[] = [];
    const lands: number[] = [];
    for (const { id, kind } of CUBE3.pieces) {
      if (kind === "center") continue; // center spins do not change their stickers
      const from = actual.occ.indexOf(id), to = after.occ.indexOf(id);
      if (from === to && actual.ori[from] === after.ori[to]) continue;
      if (ids.includes(id)) {
        moved.push([from, to]);
        if (ROT_MUL[normalize.rotation * NUM_ROT + after.ori[to]] === hold) lands.push(from);
      } else free.push(from);
    }
    const layerColor: Color = stage.level < 0 ? FACE_COLOR[FACE_COLOR.indexOf(top) ^ 1] : top;
    const color = COLOR_NAME[layerColor];
    const label = stage.level === 0 ? stage.name : `${color[0].toUpperCase()}${color.slice(1)} ${stage.name}`;
    const facing = (flipped ? -stage.level : stage.level) < 0 ? "down" : "up";
    const goalText = stage.goal(color, facing);
    const stageDone = ids.every((id) => isComplete(progress, id));
    const lessonState = actual.clone();
    const complete = (id: number) => accepts(id, ROT_MUL[normalize.rotation * NUM_ROT + lessonState.ori[lessonState.occ.indexOf(id)]]);
    const lessonSolved = ids.filter((id) => ROT_MUL[normalize.rotation * NUM_ROT + after.ori[after.occ.indexOf(id)]] === hold);
    const lessons: SolveLesson[] = actions.map((action, index) => {
      if (action.regrip) return { turns: action.turns.length, goal: "", part: "regrip" };
      const unfinished = ids.filter((id) => !complete(id));
      applyTurns(lessonState, action.effect);
      // Landing means solved, in place and turned, not only meeting the stage's goal (an
      // edge oriented, a corner in position), and staying so through the operation.
      const lands = lessonSolved.filter((id) => ROT_MUL[normalize.rotation * NUM_ROT + lessonState.ori[lessonState.occ.indexOf(id)]] === hold);
      // A piece is named only when it is the one piece this checkpoint finishes.
      const finished = stage.criterion === "solved" ? unfinished.filter(complete) : [];
      const placed = finished.length === 1 ? finished[0] : undefined;
      const piece = placed === undefined ? "" : CUBE3.pieces[placed].stickers.filter((c) => c !== null).map((c) => COLOR_NAME[c]).join("-");
      const last = index === actions.length - 1 && stageDone;
      const result = piece ? ` to line up the ${piece} ${stage.kind}`
        : last ? ` to ${goalText[0].toLowerCase()}${goalText.slice(1)}` : "";
      const next = actions.slice(index + 1).find((a) => a.name)?.name;
      const goal = action.name ? `Use the ${action.name}${result}`
        : piece ? `Line up the ${piece} ${stage.kind} with its centers`
        : last ? goalText
        : next ? `Turn the working layer to set up the ${next}`
        : "Position the highlighted edges for the next turns";
      return { turns: action.turns.length, goal, lands, part: action.name ? "algorithm" : index < actions.length - 1 ? "setup" : undefined };
    });
    // Edges are placed by matching their stickers to the face centers.
    const referenceCenters = stage.criterion === "solved" && stage.kind === "edge"
      ? [...new Set(ids.flatMap((id) => CUBE3.pieces[id].stickers.filter((c): c is Color => c !== null)))]
      : [];
    return { stage: stage.stage, label, referenceCenters, followColor: stage.level === 0 ? undefined : layerColor, goal: goalText, alg: formatAlg(turns, CUBE3), turns, lessons, lessonFocus: ids, lessonSolved,
      moved, free, parts: [{ name: "turns", turns: turns.length }], lands, regrip: "" };
  };
}
