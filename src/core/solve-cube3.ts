// A layer-by-layer solve in the puzzle's current hold. Each search follows only
// the four pieces of its stage, using turn sequences that preserve earlier goals.
import { axisRotation, matVec, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { formatAlg, parseAlg, simplify } from "./notation.ts";
import { CUBE3, applyTurns, invertTurns, type State, type Turn } from "./puzzle.ts";
import { unreachableReason } from "./serialize.ts";
import type { SolveStep } from "./solve.ts";

const FACES = "RLUDFB";
const SLOTS = CUBE3.slotPos;
const POSE_SLOT = CUBE3.pieces.map(({ home }) => ROTATIONS.map((r) => CUBE3.slotAt(matVec(r, SLOTS[home]))));
const QUARTERS = ["", "2", "'"];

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
// inverted variants keep it on the bottom in the guide's current hold.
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

/** The action of one algorithm on every possible pose of the four tracked pieces. */
function transitions(ids: number[], turns: Turn[]) {
  const layers = turns.map((turn) => {
    const table = CUBE3.turnTables[turn.def * 3 + turn.amount - 1];
    return { slots: new Set(table.from), rot: table.rot };
  });
  return ids.map((id, i) => ROTATIONS.map((_, pose) => {
    for (const { slots, rot } of layers) {
      if (slots.has(POSE_SLOT[id][pose])) pose = ROT_MUL[rot * NUM_ROT + pose];
    }
    return pose * POWERS[i];
  }));
}

function findTurns(stage: LayerStage, ids: number[], start: number, goal: (key: number) => boolean): Turn[] {
  const actions = stage.moves.map((turns) => transitions(ids, turns));
  const queue = new Int32Array(CAPACITY);
  const parent = new Int32Array(CAPACITY).fill(-1);
  const actionAt = new Uint8Array(CAPACITY);
  queue[0] = start;
  parent[start] = start;
  let end = 1;
  for (let head = 0; head < end; head++) {
    const key = queue[head];
    const a = poseAt(key, 0), b = poseAt(key, 1), c = poseAt(key, 2), d = poseAt(key, 3);
    for (let i = 0; i < actions.length; i++) {
      const [p, q, r, s] = actions[i];
      const next = p[a] + q[b] + r[c] + s[d];
      if (parent[next] >= 0) continue;
      parent[next] = key;
      actionAt[next] = i;
      if (goal(next)) {
        const steps: Turn[][] = [];
        for (let at = next; at !== start; at = parent[at]) steps.push(stage.moves[actionAt[at]]);
        return simplify(steps.reverse().flat());
      }
      queue[end++] = next;
    }
  }
  throw new Error(`Could not finish this step. ${stage.goal}`);
}

export function nextCube3Step(state: State): SolveStep | null {
  const invalid = unreachableReason(state);
  if (invalid) throw new Error(invalid);

  // One proper rotation carries every center to its current slot. This defines
  // both the top color and the position each piece must finish in.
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
    const turns = findTurns(stage, ids, start, goal);
    const after = state.clone();
    applyTurns(after, turns);
    const moved: SolveStep["moved"] = [];
    const free: number[] = [];
    const lands: number[] = [];
    for (const { id, kind } of CUBE3.pieces) {
      if (kind === "center") continue; // center spins do not change their stickers
      const from = slotOf[id], to = after.occ.indexOf(id);
      if (from === to && state.ori[from] === after.ori[to]) continue;
      if (ids.includes(id)) {
        moved.push([from, to]);
        if (after.ori[to] === hold) lands.push(from);
      } else free.push(from);
    }
    return { stage: stage.stage, goal: stage.goal, alg: formatAlg(turns, CUBE3), turns,
      moved, free, parts: [{ name: "turns", turns: turns.length }], lands, regrip: "" };
  }
  return null;
}
