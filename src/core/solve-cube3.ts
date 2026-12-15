// A layer-by-layer solve anchored on the starting top color. Each search follows only
// the four pieces of its stage, using turn sequences that preserve earlier goals.
import { CUBE3_ALGORITHMS } from "./algorithms.ts";
import { pieceStickerColors } from "./piece-faces.ts";
import { isSolved } from "./analyze.ts";
import { DIRS, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { formatAlg, parseAlg } from "./notation.ts";
import { CUBE3, COLOR_NAME, FACE_COLOR, applyTurns, type Color, type State } from "./puzzle.ts";
import { taughtAlgorithms, type SolveAction } from "./solve-algorithms.ts";
import { bestSolveGrip, FACE_EASE, solveMotion, workingLayerCost } from "./solve-ease.ts";
import { describeChanges } from "./solve-effects.ts";
import { shortestPoseRoute } from "./solve-search.ts";
import type { SolveContext, SolveLesson, SolveMethod, SolveOperation, SolveStep } from "./solve.ts";

const FACES = "RLUDFB";
const SLOTS = CUBE3.slotPos;
const motion = solveMotion(CUBE3, FACE_EASE);
const { grips: GRIPS, poseSlots: POSE_SLOT } = motion;
const algorithms = taughtAlgorithms(motion);
const QUARTERS = ["", "2", "'"];

const UP = 2, DOWN = 3;
// The 3x3x3 guide names each grid layer by its single outward-facing center sticker.
const cube3Center = (st: State, direction: number): Color => st.colorAt(CUBE3.slotAt(DIRS[direction]), direction)!;

const bottom = QUARTERS.map((suffix) => ({ turns: parseAlg("D" + suffix, CUBE3) }));
const cornerPositions = [
  ...algorithms.variants(CUBE3_ALGORITHMS.cornerCycle.alg, "corner cycle", true),
  ...algorithms.variants(CUBE3_ALGORITHMS.cornerSwap.alg, "corner swap", true),
];

type Criterion = "solved" | "down" | "position";
interface LayerStage {
  stage: SolveStep["stage"];
  name: string;
  goal: (color: string, facing: "up" | "down") => string;
  kind: "edge" | "corner";
  level: number;
  criterion: Criterion;
  moves: SolveAction[];
}

// The last-layer algorithms are written with the working layer on top. The
// inverted variants express them in the starting layer order before the search
// prices each route in the hold a person would actually use.
const STAGES: LayerStage[] = [
  { stage: "cubeTopEdges", name: "edges", goal: (color) => `Make the ${color} cross with every edge solved`, kind: "edge", level: 1, criterion: "solved",
    moves: [...FACES].flatMap((face) => QUARTERS.map((suffix) => ({ turns: parseAlg(face + suffix, CUBE3) }))) },
  { stage: "cubeTopCorners", name: "corners", goal: (color) => `Place and orient the ${color} corners`, kind: "corner", level: 1, criterion: "solved",
    moves: [...bottom, ...algorithms.variants(CUBE3_ALGORITHMS.cornerTrigger.alg, "corner trigger"), ...algorithms.variants(CUBE3_ALGORITHMS.cornerTriggerFront.alg, "corner trigger")] },
  { stage: "cubeSideEdges", name: "Side edges", goal: () => "Solve the edges in the middle layer", kind: "edge", level: 0, criterion: "solved",
    moves: [...bottom, ...algorithms.variants(CUBE3_ALGORITHMS.insertRight.alg, "middle-layer insertion", true), ...algorithms.variants(CUBE3_ALGORITHMS.insertLeft.alg, "middle-layer insertion", true)] },
  { stage: "cubeBottomEdgeOrientation", name: "edge orientation", goal: (color) => `Make the ${color} cross`, kind: "edge", level: -1, criterion: "down",
    moves: [...bottom, ...algorithms.variants(CUBE3_ALGORITHMS.edgeOrientation.alg, "edge-orientation algorithm", true)] },
  { stage: "cubeBottomCornerPositions", name: "corner positions", goal: (color) => `Put the ${color} corners in their positions`, kind: "corner", level: -1, criterion: "position",
    moves: [...bottom, ...cornerPositions] },
  { stage: "cubeBottomCornerOrientation", name: "corner orientations", goal: (color, facing) => `Turn the ${color} corners so ${color} faces ${facing}`, kind: "corner", level: -1, criterion: "solved",
    moves: [...bottom, ...cornerPositions, ...algorithms.variants(CUBE3_ALGORITHMS.sune.alg, "Sune", true, "inverse Sune")] },
  { stage: "cubeBottomEdgePositions", name: "edge positions", goal: (color) => `Solve the ${color} edges`, kind: "edge", level: -1, criterion: "solved",
    moves: algorithms.variants(CUBE3_ALGORITHMS.uPermutation.alg, "U-permutation", true) },
];

function* cube3Operations(state: State, { top = cube3Center(state, UP) }: SolveContext): Generator<SolveOperation> {
  if (isSolved(state)) return;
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
    const start = ids.map((id) => state.ori[slotOf[id]]);
    if (ids.every((id, i) => accepts(id, start[i]))) return null;
    const best = bestSolveGrip(GRIPS, ({ rotation }) => {
      const held = ROT_MUL[rotation * NUM_ROT + normalize.rotation];
      const direction = stage.level > 0 ? UP : DOWN;
      const below = stage.level !== 0 && ROT_DIR[held * 6 + direction] === DOWN;
      const actions = stage.moves.map((action) => algorithms.price(action, held, workingLayerCost(below, 1)));
      const route = shortestPoseRoute(motion, ids, start, accepts, actions, held);
      if (!route) throw new Error(`Could not finish the ${stage.name.toLowerCase()} step`);
      return route;
    })!;
    if (best.regrip) return { grip: GRIPS[best.regrip].turns };
    const route = best.candidate.moves.map((i) => stage.moves[i]);
    const setupLimit = stage.stage === "cubeTopEdges" ? 2 : 3;
    const progress = actual.clone();
    const isComplete = (st: State, id: number) =>
      accepts(id, ROT_MUL[normalize.rotation * NUM_ROT + st.ori[st.occ.indexOf(id)]]);
    const actions = algorithms.lessons(route, normalize.rotation, setupLimit, (turns) => {
      const unfinished = ids.filter((id) => !isComplete(progress, id));
      applyTurns(progress, turns);
      return unfinished.some((id) => isComplete(progress, id));
    });
    const turns = actions.flatMap((action) => action.turns);
    // Where the pieces go, as the puzzle was held when the operation began.
    const after = actual.clone();
    applyTurns(after, actions.flatMap((action) => action.effect));
    const solved = (st: State, slot: number) => ROT_MUL[normalize.rotation * NUM_ROT + st.ori[slot]] === hold;
    const visible = CUBE3.pieces.filter(({ kind }) => kind !== "center").map(({ id }) => actual.occ.indexOf(id));
    const effects = describeChanges(actual, after, visible, (id) => ids.includes(id), (_, slot) => solved(after, slot));
    const layerColor: Color = stage.level < 0 ? FACE_COLOR[FACE_COLOR.indexOf(top) ^ 1] : top;
    const color = COLOR_NAME[layerColor];
    const label = stage.level === 0 ? stage.name : `${color[0].toUpperCase()}${color.slice(1)} ${stage.name}`;
    const facing = (flipped ? -stage.level : stage.level) < 0 ? "down" : "up";
    const goalText = stage.goal(color, facing);
    const stageDone = ids.every((id) => isComplete(progress, id));
    const lessonState = actual.clone();
    const complete = (id: number) => accepts(id, ROT_MUL[normalize.rotation * NUM_ROT + lessonState.ori[lessonState.occ.indexOf(id)]]);
    const lessonSolved = ids.filter((id) => solved(after, after.occ.indexOf(id)));
    const lessons: SolveLesson[] = actions.map((action, index) => {
      if (action.regrip) return { turns: action.turns.length, goal: "", part: "regrip" };
      const unfinished = ids.filter((id) => !complete(id));
      applyTurns(lessonState, action.effect);
      // Landing means solved, in place and turned, not only meeting the stage's goal (an
      // edge oriented, a corner in position), and staying so through the operation.
      const lands = lessonSolved.filter((id) => solved(lessonState, lessonState.occ.indexOf(id)));
      // A piece is named only when it is the one piece this checkpoint finishes.
      const finished = stage.criterion === "solved" ? unfinished.filter(complete) : [];
      const placed = finished.length === 1 ? finished[0] : undefined;
      const piece = placed === undefined ? "" : pieceStickerColors(CUBE3.pieces[placed]).map((c) => COLOR_NAME[c]).join("-");
      const last = index === actions.length - 1 && stageDone;
      const result = piece ? ` to solve the ${piece} ${stage.kind}`
        : last ? ` to ${goalText[0].toLowerCase()}${goalText.slice(1)}` : "";
      const next = actions.slice(index + 1).find((a) => a.name)?.name;
      const goal = action.name ? `Use the ${action.name}${result}`
        : piece ? `Solve the ${piece} ${stage.kind}`
        : last ? goalText
        : next ? `Turn the working layer to set up the ${next}`
        : "Position the highlighted edges for the next turns";
      return { turns: action.turns.length, goal, lands, part: action.name ? "algorithm" : index < actions.length - 1 ? "setup" : undefined };
    });
    // Edges are placed by matching their stickers to the face centers.
    const referenceCenters = stage.criterion === "solved" && stage.kind === "edge"
      ? [...new Set(ids.flatMap((id) => pieceStickerColors(CUBE3.pieces[id])))]
      : [];
    return { stage: stage.stage, label, referenceCenters, followColor: stage.level === 0 ? undefined : layerColor, goal: goalText, alg: formatAlg(turns, CUBE3), turns, lessons, lessonFocus: ids, lessonSolved,
      ...effects, parts: [{ name: "turns", turns: turns.length }], regrip: "" };
  };
}

export const cube3Method: SolveMethod = {
  questions: [{
    id: "startFrom", label: "First layer", default: "white", storageKey: "xcube.solve.cube3.startFrom",
    answers: [{ id: "white", label: "White" }, { id: "top", label: "The color on top now" }],
  }],
  setup: (_st, answers) => ({ top: answers.startFrom === "white" ? "W" : undefined }),
  center: cube3Center,
  operations: cube3Operations,
  initialTop: (st) => cube3Center(st, UP),
};
