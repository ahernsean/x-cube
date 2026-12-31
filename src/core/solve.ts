// Shared solve guide. Puzzle methods supply their stages and how to hold the puzzle.
// The guide plans the steps, regrips and checkpoints the person follows.
import { isSolved } from "./analyze.ts";
import { formatAlg, formatGrouped, parseAlg, simplify } from "./notation.ts";
import { AXIS_CUBE, COLOR_NAME, CUBE3, PYRAMINX, TWIST_CUBE, XCUBE, applyTurn, applyTurns, centerOnAxis, rotationOf, type Color, type PuzzleDef, type State, type Turn } from "./puzzle.ts";
import { unreachableReason } from "./serialize.ts";
import { describeChanges } from "./solve-effects.ts";
import { centerLayerWords, colorLayerWords, layerMethod } from "./solve-cube3.ts";
import { CENTER_ALGORITHMS } from "./algorithms.ts";
import { xcubeMethod } from "./solve-xcube.ts";
import { pyraminxMethod } from "./solve-pyraminx.ts";

/** "recover" is the Lab's own: a step that undoes turns a person made by mistake (see src/core/lost.ts). The solver never gives one. */
export type Stage = "recover" | "hold" | "regrip" | "shape" | "core" | "coreTop" | "coreTopC" | "coreMiddle" | "coreBottom" | "coreBottomC" | "parity" | "corners" | "edges" | "topEdges" | "topCorners" | "sideEdges" | "bottomCorners" | "bottomEdges"
  | "pyraminxTips" | "pyraminxCenters" | "pyraminxFirstLayer" | "pyraminxLastLayer" | "cubeTopEdges" | "cubeTopCorners" | "cubeTopAlign" | "cubeSideEdges" | "cubeBottomEdgeOrientation"
  | "cubeCenters" | "cubeFinalCenters" | "cubeBottomCornerPositions" | "cubeBottomCornerOrientation" | "cubeBottomEdgePositions";

/**
 * The order the outer pieces are solved in. Both orders use the same two 3-cycles.
 * - "kinds": every X-face corner, then every extension edge.
 * - "layers": the white X-face's edges, then its corners, then the extension side edges,
 *   then the yellow X-face's corners, then its edges: top to bottom, as a 3x3x3 is often
 *   solved. Pieces of later layers are moved about freely until their turn comes.
 */
export type Mode = "kinds" | "layers";

export interface SolveQuestion {
  id: string;
  label: string;
  answers: readonly { id: string; label: string; title?: string }[];
  default: string;
  /** Device storage key for answers remembered across visits. */
  storageKey?: string;
}

export type SolveAnswers = Readonly<Partial<Record<string, string>>>;

export interface SolveLesson {
  turns: number;
  /** Notation for an algorithm written as a group. */
  alg?: string;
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
  /** Piece IDs a person compares against, kept in color even when they do not move. */
  referencePieces?: number[];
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

/** The starting center, identified by a color or a piece ID. */
export type SolveAnchor = Color | number;

export interface SolveContext {
  mode: Mode;
  top?: SolveAnchor;
}

/** A step, a change of hold before a step, or an already satisfied operation. */
export type SolveOperation = () => SolveStep | { grip: Turn[] } | null;

export interface SolveMethod {
  /** Whether Lost? can interview someone using this puzzle's landmarks. */
  supportsLost?: boolean;
  /** Words for a whole-puzzle turn where the puzzle's landmarks aren't cube axes. */
  regripGoal?(before: State, after: State): string;
  questions: readonly SolveQuestion[];
  setup(st: State, answers: SolveAnswers): Partial<SolveContext>;
  centerName(st: State, direction: number): string;
  operations(st: State, ctx: SolveContext): Iterable<SolveOperation>;
  initialTop?(st: State): SolveAnchor;
}

const centerColor = (st: State, direction: number) => centerOnAxis(st, direction)!.colors[0];

export const METHODS = new Map<PuzzleDef, SolveMethod>([
  [XCUBE, xcubeMethod],
  [PYRAMINX, pyraminxMethod],
  [CUBE3, layerMethod(CUBE3, {
    questions: [{
      id: "startFrom", label: "First layer", default: "white", storageKey: "xcube.solve.cube3.startFrom",
      answers: [{ id: "white", label: "White" }, { id: "top", label: "The color on top now" }],
    }],
    setup: (_st, answers) => ({ top: answers.startFrom === "white" ? "W" : undefined }),
    anchor: centerColor,
    centerName: (st, direction) => COLOR_NAME[centerColor(st, direction)],
    followColor: centerColor,
    words: colorLayerWords,
  })],
  [AXIS_CUBE, layerMethod(AXIS_CUBE, {
    questions: [],
    setup: () => ({}),
    anchor: (st, direction) => centerOnAxis(st, direction)!.piece.id,
    centerName: (st, direction) => `the ${centerOnAxis(st, direction)!.colors.map((c) => COLOR_NAME[c]).join(" and ")} center`,
    words: centerLayerWords,
    centerAlgorithms: CENTER_ALGORITHMS,
  })],
  [TWIST_CUBE, layerMethod(TWIST_CUBE, {
    questions: [],
    setup: () => ({ top: "W" }),
    initialTop: () => "W",
    anchor: centerColor,
    centerName: (st, direction) => COLOR_NAME[centerColor(st, direction)],
    centerStepName: (st, direction) => `the ${centerOnAxis(st, direction)!.colors.map((c) => COLOR_NAME[c]).join(" and ")} center`,
    followColor: centerColor,
    words: colorLayerWords,
    centerAlgorithms: CENTER_ALGORITHMS,
    visibleGoals: true,
  })],
]);

export function solveQuestions(puzzle: PuzzleDef): readonly SolveQuestion[] {
  return METHODS.get(puzzle)?.questions ?? [];
}

/** Read only answers this puzzle's method recognizes, filling in its defaults. */
export function readSolveAnswers(puzzle: PuzzleDef, values: unknown): SolveAnswers {
  const source = values as Record<string, unknown> | null | undefined;
  return Object.fromEntries(solveQuestions(puzzle).map((question) => {
    const value = source?.[question.id];
    return [question.id, question.answers.find((answer) => answer.id === value)?.id ?? question.default];
  }));
}

/** Resolve the answers once, against the position where the solve begins. */
export function solveContext(st: State, answers: SolveAnswers): SolveContext {
  const method = METHODS.get(st.puzzle);
  const setup = method?.setup(st, answers);
  return { mode: setup?.mode ?? "kinds", top: setup?.top ?? method?.initialTop?.(st) };
}

function firstOperation(method: SolveMethod, st: State, context: SolveContext) {
  for (const run of method.operations(st, context)) {
    const result = run();
    if (result) return result;
  }
  return null;
}

function regripStep(st: State, method: SolveMethod, grip: Turn[]): SolveStep {
  const after = st.clone();
  applyTurns(after, grip);
  if (method.regripGoal) {
    const alg = formatAlg(grip, st.puzzle, st.over);
    return { stage: "regrip", goal: method.regripGoal(st, after), alg, turns: grip,
      moved: [], free: [], lands: [], regrip: alg, parts: [{ name: "regrip", turns: grip.length }] };
  }
  const up = method.centerName(after, 2), front = method.centerName(after, 4);
  const tilt = grip.find((t) => Math.abs(st.puzzle.moves[t.def].axis[1]) < 1 - 1e-9);
  const spin = grip.find((t) => Math.abs(st.puzzle.moves[t.def].axis[1]) > 1 - 1e-9);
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
export function nextStep(st: State, mode: Mode = "kinds", top?: SolveAnchor): SolveStep | null {
  const method = METHODS.get(st.puzzle);
  if (!method) throw new Error(`No solve guide for ${st.puzzle.name}`);
  const why = unreachableReason(st);
  if (why) throw new Error(`turns can't reach this position (${why})`);
  const context = { mode, top: top ?? method.initialTop?.(st) };
  const step = firstOperation(method, st, context);
  if (!step) return null;
  if ("grip" in step) return regripStep(st, method, step.grip);
  if (!step.regrip) return step;

  // Operations with a combined setup and cycle can be split when replanning
  // after the rotation gives a step that starts in the new hold.
  // Should the step found again want a regrip of its own (another way of holding the
  // puzzle scores the same there), that regrip joins this one, so the step after it needs
  // none.
  let grip = parseAlg(step.regrip, st.puzzle, st.over);
  for (let tries = 0; tries < 4; tries++) {
    const held = st.clone();
    applyTurns(held, grip);
    const following = firstOperation(method, held, context);
    const more = !following ? [] : "grip" in following ? following.grip :
      following.regrip ? parseAlg(following.regrip, st.puzzle, held.over) : [];
    if (!more.length) return regripStep(st, method, grip);
    grip = shortestGrip(st, [...grip, ...more]);
    if (!grip.length) break;
  }
  return step;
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

/**
 * Present one algorithm or short positioning sequence at a time. Regrips in a row are one
 * regrip, in the fewest turns that hold the puzzle the same way (y' y' is y2, x' x2 is x),
 * and one that comes to nothing is left out.
 */
export function* planLessons(start: State, mode: Mode = "kinds", top?: SolveAnchor): Generator<SolveStep, void, void> {
  const st = start.clone();
  let grip: Turn[] = [];
  for (const lesson of lessonsApart(start, mode, top)) {
    if (lesson.stage === "regrip") {
      grip.push(...lesson.turns);
      continue;
    }
    grip = shortestGrip(st, grip);
    if (grip.length) {
      yield regripStep(st, METHODS.get(st.puzzle)!, grip);
      applyTurns(st, grip);
      grip = [];
    }
    applyTurns(st, lesson.turns);
    yield lesson;
  }
  grip = shortestGrip(st, grip);
  if (grip.length) yield regripStep(st, METHODS.get(st.puzzle)!, grip);
}

/**
 * The preferred shortest whole-puzzle turns with the same effect as grip.
 */
function shortestGrip(st: State, grip: readonly Turn[]): Turn[] {
  const target = st.clone();
  applyTurns(target, grip);
  const same = (s: State) => s.over === target.over && s.occ.every((id, i) => id === target.occ[i] && s.ori[i] === target.ori[i]);
  const rotations = st.puzzle.symmetryTurns.filter(({ rotation }) => st.puzzle.symmetries.includes(rotation)).map(({ turns }) => turns);
  // A puzzle that can be turned over (the Pyraminx) may need that too, first.
  const turnOver = st.puzzle.moves.flatMap((move, def) => move.turnsOver ? [{ def, amount: 1 }] : []);
  const ways = [...rotations, ...turnOver.flatMap((turn) => rotations.map((turns) => [turn, ...turns]))];
  for (const way of ways) {
    const held = st.clone();
    applyTurns(held, way);
    if (same(held)) return [...way];
  }
  return simplify(grip, st.puzzle);
}

function* lessonsApart(start: State, mode: Mode, top?: SolveAnchor): Generator<SolveStep, void, void> {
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
      const lessonLands = lesson.lands ? new Set(lesson.lands) : null;
      const effects = describeChanges(before, st, before.occ.keys(), (id) => focus.has(id), (id, to) =>
        lessonLands ? lessonLands.has(id) : solvedIds.has(id) && ending.occ[to] === id && ending.ori[to] === st.ori[to]);
      // A named algorithm is written with its repeats grouped, as it is memorized.
      const alg = lesson.alg ?? (lesson.part === "algorithm" ? formatGrouped(turns, st.puzzle) : formatAlg(turns, st.puzzle));
      yield { ...step, ...effects, goal: lesson.goal, alg, turns,
        parts: [{ name: lesson.part ?? "turns", turns: turns.length }] };
    }
  }
}
