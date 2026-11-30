// Shared solve guide. Puzzle methods supply stage operations; this engine selects
// the next applicable operation and presents changes of hold as separate steps.
import { isSolved } from "./analyze.ts";
import { formatAlg, parseAlg } from "./notation.ts";
import { COLOR_NAME, CUBE3, XCUBE, applyTurn, applyTurns, type Color, type PuzzleDef, type State, type Turn } from "./puzzle.ts";
import { unreachableReason } from "./serialize.ts";
import { cube3Center, cube3Operations } from "./solve-cube3.ts";
import { xcubeCenter, xcubeOperations } from "./solve-xcube.ts";

/** "recover" is the Lab's own: a step that undoes turns a person made by mistake (see src/core/lost.ts). The solver never gives one. */
export type Stage = "recover" | "hold" | "regrip" | "shape" | "core" | "coreTop" | "coreTopC" | "coreMiddle" | "coreBottom" | "coreBottomC" | "parity" | "corners" | "edges" | "topEdges" | "topCorners" | "sideEdges" | "bottomCorners" | "bottomEdges"
  | "cubeTopEdges" | "cubeTopCorners" | "cubeSideEdges" | "cubeBottomEdgeOrientation"
  | "cubeBottomCornerPositions" | "cubeBottomCornerOrientation" | "cubeBottomEdgePositions";

/**
 * The order the outer pieces are solved in. Both orders use the same two 3-cycles.
 * - "kinds": every X-face corner, then every extension edge.
 * - "layers": the white X-face's edges, then its corners, then the extension side edges,
 *   then the yellow X-face's corners, then its edges: top to bottom, as a 3x3x3 is often
 *   solved. Pieces of later layers are moved about freely until their turn comes.
 */
export type Mode = "kinds" | "layers";

export interface SolveLesson {
  turns: number;
  goal: string;
  /** "regrip": a turn of the whole puzzle, so the next algorithm is held as taught. */
  part?: "setup" | "algorithm" | "regrip";
  /** Piece IDs solved after this checkpoint that stay solved through the operation; by default, those it leaves as the operation ends them. */
  lands?: number[];
}

export interface SolveStep {
  stage: Stage;
  /** Presentation name when it depends on the plan, such as its target color. */
  label?: string;
  /** Center colors a person uses as references in this step. */
  referenceCenters?: Color[];
  /** The color of the layer the step builds: a path follows a piece's sticker of this color where it has one. */
  followColor?: Color;
  /** Short checkpoints within one stage operation, in turn order. */
  lessons?: SolveLesson[];
  /** Piece IDs that the checkpoints teach the person to follow. */
  lessonFocus?: number[];
  /**
   * Of lessonFocus, the pieces solved when the operation ends, including any it moves only
   * to put back. A checkpoint marks a piece as landing when it leaves it as it ends the
   * operation. Without this, the operation's `lands`.
   */
  lessonSolved?: number[];
  /** What the step achieves, in the owner's terms. */
  goal: string;
  /** The turns in notation, as [setup: cycle] where the step is one. */
  alg: string;
  turns: Turn[];
  /**
   * The pieces the step is for, by the slot each is in before the step. In the parity,
   * corners and edges stages, where each goes; in the shape and core stages the pair is
   * the same slot twice, marking a spot that is wrong before the step and right after.
   */
  moved: [from: number, to: number][];
  /** Slots, before the step, of pieces the step may leave anywhere: nothing depends on them yet. */
  free: number[];
  /**
   * The step's turns in parts, in order, with how many turns each has: a cycle step is an
   * optional regrip, the setup, the cycle, and the setup undone; any other step is one part.
   */
  parts: { name: "regrip" | "setup" | "cycle" | "undo" | "turns" | "algorithm"; turns: number }[];
  /** In a cycle step: the slots, before the step, of the moved pieces that end up solved. The others are only passing through. */
  lands: number[];
  /**
   * The turns of the whole puzzle the step begins with, in notation ("" for none): y, y2
   * or y', and in an outer step also x2 (the puzzle flipped over) alone or before one of
   * them. `moved` gives places as the puzzle is held before the step: after it, each is
   * turned with the regrip.
   */
  regrip: string;
}

export interface SolveContext {
  mode: Mode;
  top?: Color;
}

/** A step, a change of hold before a step, or an already satisfied operation. */
export type SolveOperation = () => SolveStep | { grip: Turn[] } | null;

interface SolveMethod {
  center(st: State, direction: number): Color;
  operations(st: State, ctx: SolveContext): Iterable<SolveOperation>;
  initialTop?(st: State): Color;
}

const METHODS = new Map<PuzzleDef, SolveMethod>([
  [XCUBE, { center: xcubeCenter, operations: xcubeOperations }],
  [CUBE3, { center: cube3Center, operations: cube3Operations, initialTop: (st) => cube3Center(st, 2) }],
]);

function firstOperation(method: SolveMethod, st: State, context: SolveContext) {
  for (const run of method.operations(st, context)) {
    const result = run();
    if (result) return result;
  }
  return null;
}

/** The X-Cube's stages that build the white or the yellow layer. */
const LAYER_COLOR: Partial<Record<Stage, Color>> = {
  coreTop: "W", coreTopC: "W", topEdges: "W", topCorners: "W",
  coreBottom: "Y", coreBottomC: "Y", bottomCorners: "Y", bottomEdges: "Y",
};

function regripStep(st: State, method: SolveMethod, grip: Turn[]): SolveStep {
  const after = st.clone();
  applyTurns(after, grip);
  const up = COLOR_NAME[method.center(after, 2)], front = COLOR_NAME[method.center(after, 4)];
  const tilt = grip.find((t) => st.puzzle.moves[t.def].axis !== 1);
  const spin = grip.find((t) => st.puzzle.moves[t.def].axis === 1);
  const goal = tilt && spin?.amount === 2
    ? `reorient the puzzle in your hand so that ${up} is up and ${front} is in front`
    : [
        tilt && `${tilt.amount === 2 ? "flip the puzzle over" : "rotate the puzzle"}, so ${up} is up`,
        spin && `${spin.amount === 2 ? "flip" : "rotate"} ${tilt ? "it" : "the puzzle"}${spin.amount === 2 ? " around" : ""}, so ${front} is in front`,
      ].filter(Boolean).join(", and ");
  const alg = formatAlg(grip, st.puzzle);
  return { stage: "regrip", goal: `${goal[0].toUpperCase()}${goal.slice(1)}. Nothing else moves`,
    alg, turns: grip, moved: [], free: [], lands: [], regrip: alg,
    parts: [{ name: "regrip", turns: grip.length }] };
}

/** The next step toward solved. The plan keeps the starting layer through regrips. */
export function nextStep(st: State, mode: Mode = "kinds", top?: Color): SolveStep | null {
  const method = METHODS.get(st.puzzle);
  if (!method) throw new Error(`No solve guide for ${st.puzzle.name}`);
  const why = unreachableReason(st);
  if (why) throw new Error(`turns can't reach this position (${why})`);
  const context = { mode, top: top ?? method.initialTop?.(st) };
  const found = firstOperation(method, st, context);
  if (!found) return null;
  if ("grip" in found) return regripStep(st, method, found.grip);
  const step: SolveStep = found.followColor || !LAYER_COLOR[found.stage] ? found : { ...found, followColor: LAYER_COLOR[found.stage] };
  if (!step.regrip) return step;

  // Operations with a combined setup and cycle can be split when replanning
  // after the rotation gives a step that starts in the new hold.
  const grip = parseAlg(step.regrip, st.puzzle);
  const held = st.clone();
  applyTurns(held, grip);
  const following = firstOperation(method, held, context);
  if (following && ("grip" in following || following.regrip)) return step;
  return regripStep(st, method, grip);
}

/** Every step from st to solved, in order. Throws if turns can't reach st. */
export function solveSteps(start: State, mode: Mode = "kinds"): SolveStep[] {
  return [...planSteps(start, mode)];
}

/**
 * The steps from st to solved, one at a time, each found when it is asked for, so a caller
 * can show the plan growing. Throws, when the step it can't give is asked for, if turns
 * can't reach st or the method goes wrong.
 */
export function* planSteps(start: State, mode: Mode = "kinds", top = METHODS.get(start.puzzle)?.initialTop?.(start)): Generator<SolveStep, void, void> {
  const st = start.clone();
  let n = 0;
  for (let step = nextStep(st, mode, top); step; step = nextStep(st, mode, top)) {
    if (n++ > 60) throw new Error("the method did not finish");
    for (const t of step.turns) if (!applyTurn(st, t)) throw new Error(`a step's turn was refused (${step.alg})`);
    yield step;
  }
  if (!isSolved(st)) throw new Error("the method finished without solving the puzzle");
}

/** Present one algorithm or short positioning sequence at a time. */
export function* planLessons(start: State, mode: Mode = "kinds", top?: Color): Generator<SolveStep, void, void> {
  const st = start.clone();
  for (const operation of planSteps(start, mode, top)) {
    const { lessons, lessonFocus, lessonSolved, ...step } = operation;
    if (!lessons?.length) {
      applyTurns(st, step.turns);
      yield step;
      continue;
    }
    if (lessons.some((lesson) => lesson.turns <= 0) ||
        lessons.reduce((sum, lesson) => sum + lesson.turns, 0) !== step.turns.length)
      throw new Error("the lesson checkpoints do not match the operation");
    const focus = new Set(lessonFocus ?? step.moved.map(([slot]) => st.occ[slot]));
    const ending = st.clone();
    applyTurns(ending, step.turns);
    const solvedIds = new Set(lessonSolved ?? step.lands.map((slot) => st.occ[slot]));
    let at = 0;
    for (const lesson of lessons) {
      const turns = step.turns.slice(at, at + lesson.turns);
      at += lesson.turns;
      if (lesson.part === "regrip") {
        yield regripStep(st, METHODS.get(st.puzzle)!, turns);
        applyTurns(st, turns);
        continue;
      }
      const before = st.clone();
      applyTurns(st, turns);
      const moved: SolveStep["moved"] = [], free: number[] = [], lands: number[] = [];
      for (let from = 0; from < before.occ.length; from++) {
        const id = before.occ[from];
        if (id < 0) continue;
        const to = st.occ.indexOf(id);
        if (to === from && before.ori[from] === st.ori[to]) continue;
        if (focus.has(id)) {
          moved.push([from, to]);
          if (lesson.lands ? lesson.lands.includes(id) : solvedIds.has(id) && ending.occ[to] === id && ending.ori[to] === st.ori[to]) lands.push(from);
        } else free.push(from);
      }
      yield { ...step, goal: lesson.goal, alg: formatAlg(turns, st.puzzle), turns,
        parts: [{ name: lesson.part ?? "turns", turns: turns.length }], moved, free, lands };
    }
  }
}
