// A layer-by-layer solve anchored on the starting top color. Each search follows only
// the four pieces of its stage, using turn sequences that preserve earlier goals.
import { axisRotation, DIRS, matVec, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { formatAlg, parseAlg, simplify } from "./notation.ts";
import { CUBE3, COLOR_NAME, applyTurns, invertTurns, type Color, type State, type Turn } from "./puzzle.ts";
import { unreachableReason } from "./serialize.ts";
import { EASE, FLIP_COST, LAYER_DOWN, UNSEEN_BACK, UNSEEN_DOWN } from "./solve-ease.ts";
import type { SolveStep } from "./solve.ts";

const FACES = "RLUDFB";
const SLOTS = CUBE3.slotPos;
const POSE_SLOT = CUBE3.pieces.map(({ home }) => ROTATIONS.map((r) => CUBE3.slotAt(matVec(r, SLOTS[home]))));
const QUARTERS = ["", "2", "'"];

const GRIPS = ["", "y", "y2", "y'", "x2", "x2 y", "x2 y2", "x2 y'"].map((alg) => {
  const turns = parseAlg(alg, CUBE3);
  const rotation = turns.reduce((r, turn) =>
    ROT_MUL[CUBE3.turnTables[turn.def * 3 + turn.amount - 1].rot * NUM_ROT + r], 0);
  return { turns, rotation, cost: turns.length * EASE.y + (turns.length && CUBE3.moves[turns[0].def].axis !== 1 ? FLIP_COST : 0) };
});

const UP = 2, DOWN = 3, FRONT = 4;
export const cube3TopColor = (st: State) => st.colorAt(CUBE3.slotAt(DIRS[UP]), UP)!;
const visibility = ([, y, z]: readonly number[]) => (y < 0 ? UNSEEN_DOWN : 0) + (z < 0 ? UNSEEN_BACK : 0);
const turnCost = (t: Turn) => EASE[CUBE3.moves[t.def].name];

function turnAsHeld(t: Turn, rotation: number): Turn {
  const d = FACES.indexOf(CUBE3.moves[t.def].name);
  return { def: CUBE3.moveByName.get(FACES[ROT_DIR[rotation * 6 + d]])!, amount: t.amount };
}

function variants(algorithm: string, upsideDown = false): Turn[][] {
  const flip = upsideDown ? axisRotation(0, 2) : 0;
  return [0, 1, 2, 3].flatMap((n) => {
    const rotation = ROT_MUL[axisRotation(1, n) * NUM_ROT + flip];
    const turns = parseAlg(algorithm.replace(/[RLUDFB]/g, (face) =>
      FACES[ROT_DIR[rotation * 6 + FACES.indexOf(face)]],
    ), CUBE3);
    return [turns, invertTurns(turns)];
  });
}

const bottom = QUARTERS.map((suffix) => parseAlg("D" + suffix, CUBE3));
const cornerPositions = variants("U R U' L' U R' U' L", true);

type Criterion = "solved" | "down" | "position";
interface LayerStage {
  stage: SolveStep["stage"];
  goal: string;
  kind: "edge" | "corner";
  level: number;
  criterion: Criterion;
  moves: Turn[][];
}

// The last-layer algorithms are written with the working layer on top. The
// inverted variants express them in the starting layer order before the search
// prices each route in the hold a person would actually use.
const STAGES: LayerStage[] = [
  { stage: "cubeTopEdges", goal: "Make the top cross and line it up with the side centers", kind: "edge", level: 1, criterion: "solved",
    moves: [...FACES].flatMap((face) => QUARTERS.map((suffix) => parseAlg(face + suffix, CUBE3))) },
  { stage: "cubeTopCorners", goal: "Place and orient the top corners", kind: "corner", level: 1, criterion: "solved",
    moves: [...bottom, ...variants("R D R'"), ...variants("R' D R")] },
  { stage: "cubeSideEdges", goal: "Solve the edges in the middle layer", kind: "edge", level: 0, criterion: "solved",
    moves: [...bottom, ...variants("U R U' R' U' F' U F", true), ...variants("U' L' U L U F U' F'", true)] },
  { stage: "cubeBottomEdgeOrientation", goal: "Make the bottom cross", kind: "edge", level: -1, criterion: "down",
    moves: [...bottom, ...variants("F R U R' U' F'", true)] },
  { stage: "cubeBottomCornerPositions", goal: "Put the bottom corners in their positions", kind: "corner", level: -1, criterion: "position",
    moves: [...bottom, ...cornerPositions] },
  { stage: "cubeBottomCornerOrientation", goal: "Turn the bottom corners so the bottom color faces down", kind: "corner", level: -1, criterion: "solved",
    moves: [...bottom, ...cornerPositions, ...variants("R U R' U R U2 R'", true)] },
  { stage: "cubeBottomEdgePositions", goal: "Line up the bottom edges with the side centers", kind: "edge", level: -1, criterion: "solved",
    moves: variants("R U' R U R U R U' R' U' R2", true) },
];

const POWERS = [1, NUM_ROT, NUM_ROT ** 2, NUM_ROT ** 3];
const CAPACITY = NUM_ROT ** POWERS.length;
const pack = (poses: readonly number[]) => poses.reduce((key, pose, i) => key + pose * POWERS[i], 0);
const poseAt = (key: number, i: number) => Math.floor(key / POWERS[i]) % NUM_ROT;

/** Transform the four poses and count how visible each piece stays through an algorithm. */
function transitions(ids: number[], turns: Turn[], rotation: number) {
  const layers = turns.map((turn) => {
    const table = CUBE3.turnTables[turn.def * 3 + turn.amount - 1];
    return { slots: new Set(table.from), rot: table.rot };
  });
  return ids.map((id, i) => ROTATIONS.map((_, pose) => {
    let cost = 0;
    for (const { slots, rot } of layers) {
      if (slots.has(POSE_SLOT[id][pose])) pose = ROT_MUL[rot * NUM_ROT + pose];
      const held = ROT_MUL[rotation * NUM_ROT + pose];
      cost += visibility(SLOTS[POSE_SLOT[id][held]]);
    }
    return { key: pose * POWERS[i], cost };
  }));
}

/** Compare every route at the first successful depth and keep the easiest one. */
function findTurns(stage: LayerStage, ids: number[], start: number, goal: (key: number) => boolean, rotation: number) {
  const workingBelow = stage.level !== 0 && ROT_DIR[rotation * 6 + (stage.level > 0 ? UP : DOWN)] === DOWN;
  const actions = stage.moves.map((turns) => ({
    pieces: transitions(ids, turns, rotation),
    cost: turns.reduce((sum, turn) => sum + turnCost(turnAsHeld(turn, rotation)) + (workingBelow ? LAYER_DOWN : 0), 0),
  }));
  const queue = new Int32Array(CAPACITY);
  const parent = new Int32Array(CAPACITY);
  const depth = new Uint8Array(CAPACITY);
  const costs = new Int32Array(CAPACITY);
  const actionAt = new Uint8Array(CAPACITY);
  queue[0] = start;
  depth[start] = 1;
  costs[start] = ids.reduce((sum, id, i) => sum + visibility(SLOTS[POSE_SLOT[id][ROT_MUL[rotation * NUM_ROT + poseAt(start, i)]]]), 0);
  let end = 1, best = -1;
  for (let head = 0; head < end; head++) {
    const key = queue[head];
    if (best >= 0 && depth[key] === depth[best]) break;
    const a = poseAt(key, 0), b = poseAt(key, 1), c = poseAt(key, 2), d = poseAt(key, 3);
    for (let i = 0; i < actions.length; i++) {
      const { pieces: [p, q, r, s], cost } = actions[i];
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
  if (best < 0) throw new Error(`Could not finish this step. ${stage.goal}`);
  const steps: Turn[][] = [];
  for (let at = best; at !== start; at = parent[at]) steps.push(stage.moves[actionAt[at]]);
  return { turns: simplify(steps.reverse().flat()), cost: costs[best] };
}

function regripStep(state: State, turns: Turn[]): SolveStep {
  const held = state.clone();
  applyTurns(held, turns);
  const up = COLOR_NAME[cube3TopColor(held)];
  const front = COLOR_NAME[held.colorAt(CUBE3.slotAt(DIRS[FRONT]), FRONT)!];
  const alg = formatAlg(turns, CUBE3);
  const move = CUBE3.moves[turns[0].def];
  const goal = turns.length > 1
    ? `Reorient the puzzle in your hand so that ${up} is up and ${front} is in front`
    : move.axis === 1
      ? `Rotate the puzzle, so ${front} is in front`
      : `${turns[0].amount === 2 ? "Flip the puzzle over" : "Rotate the puzzle"}, so ${up} is up`;
  return { stage: "regrip", goal, alg, turns, moved: [], free: [], lands: [],
    parts: [{ name: "regrip", turns: turns.length }], regrip: alg };
}

export function nextCube3Step(state: State, top: Color): SolveStep | null {
  const invalid = unreachableReason(state);
  if (invalid) throw new Error(invalid);

  // One proper rotation carries every center to its current slot. This defines
  // both the top color and the position each piece must finish in.
  const actual = state;
  const flipped = cube3TopColor(actual) !== top;
  const normalize = flipped ? GRIPS[4] : GRIPS[0];
  if (flipped) {
    state = actual.clone();
    applyTurns(state, normalize.turns);
    if (cube3TopColor(state) !== top) {
      const side = DIRS.findIndex((pos, d) => actual.colorAt(CUBE3.slotAt(pos), d) === top);
      const turn = ["z'", "z", "", "", "x", "x'"][side];
      return regripStep(actual, parseAlg(turn, CUBE3));
    }
  }
  const slotOf = CUBE3.pieces.map(({ id }) => state.occ.indexOf(id));
  const hold = ROTATIONS.findIndex((_, pose) => CUBE3.pieces.every(({ id, kind }) =>
    kind !== "center" || POSE_SLOT[id][pose] === slotOf[id],
  ));
  const localDown = ROT_DIR[ROT_INV[hold] * 6 + 3];
  for (const stage of STAGES) {
    const ids = CUBE3.pieces.filter(({ id, kind }) => kind === stage.kind && SLOTS[POSE_SLOT[id][hold]][1] === stage.level).map(({ id }) => id);
    const accepts = (id: number, pose: number) => {
      if (stage.criterion === "down") return ROT_DIR[pose * 6 + localDown] === 3;
      if (stage.criterion === "position") return POSE_SLOT[id][pose] === POSE_SLOT[id][hold];
      return pose === hold;
    };
    const goal = (key: number) => ids.every((id, i) => accepts(id, poseAt(key, i)));
    const start = pack(ids.map((id) => state.ori[slotOf[id]]));
    if (goal(start)) continue;
    let best: { grip: typeof GRIPS[number]; turns: Turn[]; cost: number } | undefined;
    for (const grip of GRIPS) {
      const rotation = ROT_MUL[grip.rotation * NUM_ROT + normalize.rotation];
      const option = findTurns(stage, ids, start, goal, rotation);
      const cost = option.cost + grip.cost;
      if (!best || cost < best.cost)
        best = { grip, cost, turns: option.turns.map((turn) => turnAsHeld(turn, rotation)) };
    }
    const { grip, turns } = best!;
    if (grip.turns.length) return regripStep(actual, grip.turns);
    const after = actual.clone();
    applyTurns(after, turns);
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
    // Name the working layer by color if a regrip moved it across the puzzle.
    let goalText = stage.goal;
    if (flipped && stage.level !== 0) {
      if (stage.level < 0) {
        const color = COLOR_NAME[cube3TopColor(actual)];
        goalText = goalText.replace("bottom corners", `${color} corners`).replace("bottom edges", `${color} edges`)
          .replace("bottom cross", `${color} cross`).replace("bottom color faces down", `${color} faces up`);
      } else {
        goalText = goalText.replace(/the top/g, `the ${COLOR_NAME[top]}`);
      }
    }
    return { stage: stage.stage, goal: goalText, alg: formatAlg(turns, CUBE3), turns,
      moved, free, parts: [{ name: "turns", turns: turns.length }], lands, regrip: "" };
  }
  return null;
}
