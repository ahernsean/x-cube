// A layer-by-layer solve anchored on the starting center. Each search follows only
// the four pieces of its stage, using turn sequences that preserve earlier goals.
import { CUBE3_ALGORITHMS } from "./algorithms.ts";
import { centerStages } from "./solve-centers.ts";
import { pieceStickerColors } from "./piece-faces.ts";
import { isSolved } from "./analyze.ts";
import { DIRS, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL } from "./geometry.ts";
import { formatAlg, parseAlg } from "./notation.ts";
import { COLOR_NAME, applyTurns, centerOnAxis, turnTable, type Color, type PuzzleDef, type State } from "./puzzle.ts";
import { taughtAlgorithms, type SolveAction } from "./solve-algorithms.ts";
import { bestSolveGrip, CLASH_COST, FACE_EASE, solveMotion, workingLayerCost } from "./solve-ease.ts";
import { describeChanges } from "./solve-effects.ts";
import { shortestPoseRoute } from "./solve-search.ts";
import type { SolveAnchor, SolveContext, SolveLesson, SolveMethod, SolveOperation, SolveStep } from "./solve.ts";

const FACES = "RLUDFB";
const QUARTERS = ["", "2", "'"];
const UP = 2, DOWN = 3;

interface LayerWords {
  label: (name: string, center: string) => string;
  goals: Record<"edges" | "corners" | "align" | "edge orientation" | "corner positions" | "corner orientations" | "edge positions", LayerStage["goal"]>;
}

interface LayerMethodOptions extends Pick<SolveMethod, "questions" | "setup"> {
  initialTop?(st: State): SolveAnchor;
  anchor(st: State, direction: number): SolveAnchor;
  centerName(st: State, direction: number): string;
  layerName?(st: State, direction: number): string;
  followColor?(st: State, direction: number): Color;
  words: LayerWords;
  centerAlgorithms?: readonly { alg: string }[];
  centerStepName?: (st: State, direction: number) => string;
  visibleGoals?: boolean;
}

export const colorLayerWords: LayerWords = {
  label: (name, center) => `${center[0].toUpperCase()}${center.slice(1)} ${name}`,
  goals: {
    edges: (color) => `Make the ${color} cross with every edge solved`,
    corners: (color) => `Place and orient the ${color} corners`,
    align: (color) => `Turn the ${color} layer to line it up with the side centers`,
    "edge orientation": (color) => `Make the ${color} cross`,
    "corner positions": (color) => `Put the ${color} corners in their positions`,
    "corner orientations": (color, facing) => `Turn the ${color} corners so ${color} faces ${facing}`,
    "edge positions": (color) => `Solve the ${color} edges`,
  },
};

export const centerLayerWords: LayerWords = {
  label: (name, center) => `${name[0].toUpperCase()}${name.slice(1)} around ${center}`,
  goals: {
    edges: (center) => `Solve the edges around ${center}`,
    corners: (center) => `Solve the corners around ${center}`,
    align: (center) => `Turn the layer around ${center} to line it up with the side centers`,
    "edge orientation": (center) => `Orient the edges around ${center}`,
    "corner positions": (center) => `Place the corners around ${center}`,
    "corner orientations": (center) => `Orient the corners around ${center}`,
    "edge positions": (center) => `Solve the edges around ${center}`,
  },
};

type Criterion = "solved" | "down" | "position";
interface LayerStage {
  stage: SolveStep["stage"];
  name: string;
  goal: (color: string, facing: "up" | "down") => string;
  kind: "edge" | "corner";
  level: number;
  criterion: Criterion;
  moves: SolveAction[];
  /** Where a center's turn shows, the layer's center is turned into place with its pieces:
   * a person starts from the center and brings the pieces into line with it. */
  withCenter?: boolean;
  /** Where the layer's center shows which way it is turned, the first layer is built around
   * that center alone, whatever the side centers: its pieces may be solved with the whole
   * layer turned any way about its axis, and are lined up with the side centers once the
   * layer is done (`cubeTopAlign`). A center that looks the same however it is turned can't
   * tell where a piece goes (one edge on top would always count as solved), so there the
   * side centers are what the pieces are solved against, and the layer is never turned away. */
  turnable?: boolean;
  /** The whole layer, every piece, turned to line up with the side centers. */
  align?: boolean;
  /** Each step solves one more piece and keeps those already solved, as a person builds the
   * cross an edge at a time: of the pieces left, the one its fewest and easiest turns reach. */
  oneAtATime?: boolean;
}

export function layerMethod(puzzle: PuzzleDef, options: LayerMethodOptions): SolveMethod {
  const SLOTS = puzzle.slotPos;
  const motion = solveMotion(puzzle, FACE_EASE);
  const { grips: GRIPS, poseSlots: POSE_SLOT } = motion;
  const algorithms = taughtAlgorithms(motion);
  const { anchor, centerName, words } = options;
  // A center with algorithms of its own shows which way it is turned.
  const aroundCenter = options.centerAlgorithms !== undefined && !options.visibleGoals;
  let centers: ReturnType<typeof centerStages> | undefined;
  const bottom = QUARTERS.map((suffix) => ({ turns: parseAlg("D" + suffix, puzzle) }));
  const cornerPositions = [
    ...algorithms.variants(CUBE3_ALGORITHMS.cornerCycle.alg, "corner cycle", true),
    ...algorithms.variants(CUBE3_ALGORITHMS.cornerSwap.alg, "corner swap", true),
  ];

  // The last-layer algorithms are written with the working layer on top. The
  // inverted variants express them in the starting layer order before the search
  // prices each route in the hold a person would actually use.
  const STAGES: LayerStage[] = [
    { stage: "cubeTopEdges", name: "edges", goal: words.goals["edges"], kind: "edge", level: 1, criterion: "solved", withCenter: true, turnable: aroundCenter, oneAtATime: true,
      moves: [...FACES].flatMap((face) => QUARTERS.map((suffix) => ({ turns: parseAlg(face + suffix, puzzle) }))) },
    { stage: "cubeTopCorners", name: "corners", goal: words.goals["corners"], kind: "corner", level: 1, criterion: "solved", turnable: aroundCenter,
      moves: [...bottom, ...algorithms.variants(CUBE3_ALGORITHMS.cornerTrigger.alg, "corner trigger"), ...algorithms.variants(CUBE3_ALGORITHMS.cornerTriggerFront.alg, "corner trigger")] },
    { stage: "cubeTopAlign", name: "layer", goal: words.goals["align"], kind: "edge", level: 1, criterion: "solved", align: true,
      moves: QUARTERS.map((suffix) => ({ turns: parseAlg("U" + suffix, puzzle) })) },
    { stage: "cubeSideEdges", name: "Side edges", goal: () => "Solve the edges in the middle layer", kind: "edge", level: 0, criterion: "solved",
      moves: [...bottom, ...algorithms.variants(CUBE3_ALGORITHMS.insertRight.alg, "middle-layer insertion", true), ...algorithms.variants(CUBE3_ALGORITHMS.insertLeft.alg, "middle-layer insertion", true)] },
    { stage: "cubeBottomEdgeOrientation", name: "edge orientation", goal: words.goals["edge orientation"], kind: "edge", level: -1, criterion: "down",
      moves: [...bottom, ...algorithms.variants(CUBE3_ALGORITHMS.edgeOrientation.alg, "edge-orientation algorithm", true),
        ...(options.visibleGoals ? [...algorithms.variants(CUBE3_ALGORITHMS.insertRight.alg, "middle-layer insertion", true), ...algorithms.variants(CUBE3_ALGORITHMS.insertLeft.alg, "middle-layer insertion", true)] : [])] },
    { stage: "cubeBottomCornerPositions", name: "corner positions", goal: words.goals["corner positions"], kind: "corner", level: -1, criterion: "position",
      moves: [...bottom, ...cornerPositions] },
    { stage: "cubeBottomCornerOrientation", name: "corner orientations", goal: words.goals["corner orientations"], kind: "corner", level: -1, criterion: "solved",
      moves: [...bottom, ...cornerPositions, ...algorithms.variants(CUBE3_ALGORITHMS.sune.alg, "Sune", true, "inverse Sune")] },
    { stage: "cubeBottomEdgePositions", name: "edge positions", goal: words.goals["edge positions"], kind: "edge", level: -1, criterion: "solved",
      moves: algorithms.variants(CUBE3_ALGORITHMS.uPermutation.alg, "U-permutation", true) },
  ];

  function* operations(state: State, { top = anchor(state, UP) }: SolveContext): Generator<SolveOperation> {
    if (isSolved(state)) return;
    // One proper rotation carries every center to its current slot. This defines
    // both the top color and the position each piece must finish in.
    const actual = state;
    const flipped = anchor(actual, UP) !== top;
    const normalize = flipped ? GRIPS[4] : GRIPS[0];
    if (flipped) {
      state = actual.clone();
      applyTurns(state, normalize.turns);
      if (anchor(state, UP) !== top) {
        const side = DIRS.findIndex((_, d) => anchor(actual, d) === top);
        const turn = ["z'", "z", "", "", "x", "x'"][side];
        yield () => ({ grip: parseAlg(turn, puzzle) });
        return;
      }
    }
    const slotOf = puzzle.pieces.map(({ id }) => state.occ.indexOf(id));
    const hold = puzzle.symmetries.find((pose) => puzzle.pieces.every(({ id, kind }) =>
      kind !== "center" || POSE_SLOT[id][pose] === slotOf[id],
    ));
    if (hold === undefined) throw new Error("The centers do not match a slot symmetry");
    const localDown = ROT_DIR[ROT_INV[hold] * 6 + 3];
    const orientCenters = (lastDirection?: number) => {
      if (!options.centerAlgorithms) return null;
      centers ??= centerStages(motion, options.centerAlgorithms, options.centerStepName ?? centerName, options.visibleGoals);
      const actualHold = ROT_MUL[ROT_INV[normalize.rotation] * NUM_ROT + hold];
      return centers(actual, actualHold, lastDirection);
    };
    // The first layer's frames: as solved, and with the whole layer turned a quarter, a half
    // and three quarters about its axis.
    const uTurn = turnTable(puzzle, parseAlg("U", puzzle)[0]).rot;
    const frames = [hold];
    for (let k = 1; k < 4; k++) frames.push(ROT_MUL[uTurn * NUM_ROT + frames[k - 1]]);
    const goal = (stage: LayerStage) => {
      const inLayer = (want: string) => puzzle.pieces.filter(({ id, kind }) => kind === want && SLOTS[POSE_SLOT[id][hold]][1] === stage.level).map(({ id }) => id);
      const pose = (id: number) => state.ori[slotOf[id]];
      const layerIn = (frame: number) => puzzle.pieces.every(({ id, kind }) =>
        kind === "center" || SLOTS[POSE_SLOT[id][hold]][1] !== stage.level || pose(id) === frame);
      // The frames the stage may finish in. The corners go where the edges already are.
      const edges = inLayer("edge");
      const placed = frames.filter((frame) => edges.every((id) => pose(id) === frame));
      const choices = !stage.turnable ? [hold] : stage.kind === "corner" && placed.length ? placed : frames;
      const pieces = stage.align ? [...inLayer("edge"), ...inLayer("corner")] :
        stage.stage === "cubeBottomEdgeOrientation" && options.visibleGoals ? [...inLayer("edge"), ...puzzle.pieces.filter(({ id, kind }) => kind === "edge" && SLOTS[POSE_SLOT[id][hold]][1] === 0).map(({ id }) => id)] : inLayer(stage.kind);
      // The layer's center joins its pieces unless the whole layer is solved already. Until
      // then turning it into place costs a few turns at most (the layer's edges taken down,
      // the top turned, and the edges brought back); once the layer is solved, that would
      // undo it and everything after, so the center is left to a center algorithm. Lining the
      // layer up turns the center with it, so it never changes how the center sits against the
      // layer and leaves the center out.
      const center = options.centerAlgorithms && !stage.align && stage.withCenter && !frames.some(layerIn);
      const ids = center ? [...pieces, ...inLayer("center")] : pieces;
      const start = ids.map(pose);
      const accepts = (frame: number) => (id: number, p: number) => {
        if (stage.criterion === "down") return options.visibleGoals && SLOTS[POSE_SLOT[id][hold]][1] === 0
          ? puzzle.orientedAppearance[id * NUM_ROT + p] === puzzle.orientedAppearance[id * NUM_ROT + hold]
          : ROT_DIR[p * 6 + localDown] === 3;
        if (stage.criterion === "position") return POSE_SLOT[id][p] === POSE_SLOT[id][hold];
        return options.visibleGoals
          ? puzzle.orientedAppearance[id * NUM_ROT + p] === puzzle.orientedAppearance[id * NUM_ROT + frame]
          : p === frame;
      };
      const done = choices.some((frame) => ids.every((id, i) => accepts(frame)(id, start[i])));
      return { ids, accepts, choices, start, done };
    };
    for (const stage of STAGES) {
      // The centers are oriented once the side edges are solved, before the last layer is
      // begun: its algorithms rotate the side centers again, so once its edges are oriented
      // the final step puts every center upright instead.
      if (stage.stage === "cubeBottomEdgeOrientation" && !goal(stage).done) yield () => orientCenters(flipped ? UP : DOWN);
      yield () => {
        const whole = goal(stage);
        const { accepts: acceptsIn, done } = whole;
        if (done) return null;
        // What a step may aim for: the whole stage, or, one piece at a time, each piece left
        // with those already solved in a frame (and the center turned into place with them).
        const targets: { ids: number[]; start: number[]; choices: number[]; piece?: number }[] = [];
        if (!stage.oneAtATime) targets.push(whole);
        else {
          const startOf = (id: number) => whole.start[whole.ids.indexOf(id)];
          const pieces = whole.ids.filter((id) => puzzle.pieces[id].kind === stage.kind);
          const centerIds = whole.ids.filter((id) => puzzle.pieces[id].kind !== stage.kind);
          const keptIn = (frame: number) => pieces.filter((id) => acceptsIn(frame)(id, startOf(id)));
          // The frames the step may finish in: where pieces are already solved with the center
          // (if it joins them), that one, so a step keeps them rather than solving them again
          // elsewhere; with every piece solved together and only the center out (the Axis
          // Cube), that one, to turn the center into place with them; else any.
          const centered = (frame: number) => centerIds.every((id) => acceptsIn(frame)(id, startOf(id)));
          const allIn = whole.choices.filter((frame) => keptIn(frame).length === pieces.length);
          const most = Math.max(0, ...whole.choices.filter(centered).map((frame) => keptIn(frame).length));
          const started = whole.choices.filter((frame) => centered(frame) && keptIn(frame).length === most);
          const frames = allIn.length ? allIn : most > 0 ? started : whole.choices;
          for (const frame of frames) {
            const kept = keptIn(frame);
            const left = pieces.filter((id) => !kept.includes(id));
            const aims = left.length ? left.map((piece) => ({ piece, ids: [...kept, piece, ...centerIds] })) : [{ piece: undefined, ids: [...kept, ...centerIds] }];
            for (const { piece, ids } of aims) targets.push({ ids, start: ids.map(startOf), choices: [frame], piece });
          }
        }
        // A named algorithm meeting another action on the same layer can't be merged with it.
        const isNamed = stage.moves.map((action) => action.name !== undefined);
        const clash = (a: number, b: number) => (isNamed[a] || isNamed[b]) &&
          stage.moves[a].turns.at(-1)!.def === stage.moves[b].turns[0].def ? CLASH_COST : 0;
        const best = bestSolveGrip(GRIPS, ({ rotation }) => {
          const held = ROT_MUL[rotation * NUM_ROT + normalize.rotation];
          const direction = stage.level > 0 ? UP : DOWN;
          const below = stage.level !== 0 && ROT_DIR[held * 6 + direction] === DOWN;
          const actions = stage.moves.map((action) => algorithms.price(action, held, workingLayerCost(below, 1)));
          // Of the frames the layer may finish in (and the pieces it may solve next), the fewest
          // turns, then the easiest.
          let route: { moves: number[]; cost: number; frame: number; target: number } | null = null;
          for (const [target, { ids, start, choices }] of targets.entries()) {
            for (const frame of choices) {
              const found = shortestPoseRoute(motion, ids, start, acceptsIn(frame), actions, held, clash);
              if (found && (!route || found.moves.length < route.moves.length || (found.moves.length === route.moves.length && found.cost < route.cost))) route = { ...found, frame, target };
            }
          }
          if (!route) throw new Error(`Could not finish the ${stage.name.toLowerCase()} step`);
          return route;
        })!;
        if (best.regrip) return { grip: GRIPS[best.regrip].turns };
        const frame = best.candidate.frame;
        const accepts = acceptsIn(frame);
        const { ids, piece: aim } = targets[best.candidate.target];
        const route = best.candidate.moves.map((i) => stage.moves[i]);
        // A step for one piece is short and ends with it solved, so it is cut only where a piece
        // is solved; otherwise turns that solve nothing are cut every few.
        const setupLimit = stage.oneAtATime ? Infinity : 3;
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
        // Solved as a person sees it: in the frame the step finishes its layer in.
        const solved = (st: State, slot: number) => options.visibleGoals
          ? puzzle.orientedAppearance[st.occ[slot] * NUM_ROT + ROT_MUL[normalize.rotation * NUM_ROT + st.ori[slot]]] === puzzle.orientedAppearance[st.occ[slot] * NUM_ROT + frame]
          : ROT_MUL[normalize.rotation * NUM_ROT + st.ori[slot]] === frame;
        const layer = stage.level < 0 ? DOWN : UP;
        const layerCenter = stage.level === 0 ? undefined : centerOnAxis(state, layer)?.piece.id;
        // The alignment turn carries the center too. Its rotation is visible in the guide.
        const lessonFocus = stage.align && aroundCenter && layerCenter !== undefined ? [...ids, layerCenter] : ids;
        const visible = puzzle.pieces.filter(({ kind }) => options.centerAlgorithms || kind !== "center").map(({ id }) => actual.occ.indexOf(id));
        const effects = describeChanges(actual, after, visible, (id) => lessonFocus.includes(id),
          (id, slot) => ids.includes(id) && solved(after, slot));
        const layerColor = options.followColor?.(state, layer);
        const color = options.layerName?.(state, layer) ?? centerName(state, layer);
        const label = stage.level === 0 ? stage.name : words.label(stage.name, color);
        const facing = (flipped ? -stage.level : stage.level) < 0 ? "down" : "up";
        const place = facing === "up" ? "top" : "bottom";
        const layerWords = stage.level === 0 ? "the middle layer" : `the ${place} layer`;
        const pieceName = (id: number) => pieceStickerColors(puzzle.pieces[id]).map((c) => COLOR_NAME[c]).join("-");
        const goalText = aim !== undefined ? `Solve the ${pieceName(aim)} ${stage.kind}` : stage.goal(color, facing);
        const stageDone = ids.every((id) => isComplete(progress, id));
        const lessonState = actual.clone();
        const complete = (id: number) => accepts(id, ROT_MUL[normalize.rotation * NUM_ROT + lessonState.ori[lessonState.occ.indexOf(id)]]);
        const lessonSolved = ids.filter((id) => solved(after, after.occ.indexOf(id)));
        // A center the step turns into place with its pieces (the Axis Cube's first layer):
        // until it is turned, nothing around it looks solved.
        const centers = ids.filter((id) => puzzle.pieces[id].kind === "center");
        const solvedIn = (f: number) => (st: State, slot: number) => options.visibleGoals
          ? puzzle.orientedAppearance[st.occ[slot] * NUM_ROT + ROT_MUL[normalize.rotation * NUM_ROT + st.ori[slot]]] === puzzle.orientedAppearance[st.occ[slot] * NUM_ROT + f]
          : ROT_MUL[normalize.rotation * NUM_ROT + st.ori[slot]] === f;
        // The first layer is built around its own center, whichever way the layer is turned, so
        // a checkpoint's pieces are solved as the layer is turned where it ends, not where the
        // step ends: as the center there is turned (the Axis Cube, whose center shows its turn),
        // or else as the most of the layer's edges and corners are (the step's own on a tie).
        const layerPieces = stage.turnable ? STAGES.filter((s) => s.turnable && s.level === stage.level)
          .flatMap((s) => goal(s).ids.filter((id) => puzzle.pieces[id].kind === s.kind)) : [];
        const topCenter = stage.turnable ? layerCenter : undefined;
        const lessonFrame = () => {
          if (!stage.turnable) return frame;
          const count = (f: number) => topCenter !== undefined
            ? +solvedIn(f)(lessonState, lessonState.occ.indexOf(topCenter))
            : layerPieces.filter((id) => solvedIn(f)(lessonState, lessonState.occ.indexOf(id))).length;
          return frames.reduce((best, f) => (count(f) > count(best) ? f : best), frame);
        };
        const listWords = (words: string[]) => words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}`;
        const lessons: SolveLesson[] = actions.map((action, index) => {
          if (action.regrip) return { turns: action.turns.length, goal: "", part: "regrip" };
          // Done as a person sees it: with the center it rings turned into place too.
          const seenIn = (f: number) => (id: number) => (stage.turnable
            ? solvedIn(f)(lessonState, lessonState.occ.indexOf(id)) || (stage.criterion !== "solved" && complete(id))
            : complete(id)) && centers.every((c) => stage.turnable ? solvedIn(f)(lessonState, lessonState.occ.indexOf(c)) : complete(c));
          const seenBefore = seenIn(lessonFrame());
          const unfinished = ids.filter((id) => !seenBefore(id));
          const layerOf = (st: State, id: number) => SLOTS[st.occ.indexOf(id)][1];
          const inLayer = ids.filter((id) => puzzle.pieces[id].kind === stage.kind && layerOf(lessonState, id) === stage.level);
          applyTurns(lessonState, action.effect);
          // Landing means solved where the checkpoint ends, as a person sees it: in place and
          // turned, not only meeting the stage's goal (an edge oriented, a corner in position),
          // and with the center it is placed against turned into place too. Only the start and
          // the end count: a piece moved out on the way and put back lands.
          const endFrame = lessonFrame(), seen = seenIn(endFrame);
          const looksSolved = (id: number) => solvedIn(endFrame)(lessonState, lessonState.occ.indexOf(id));
          const lands = centers.every(looksSolved) ? ids.filter(looksSolved) : [];
          // A piece is named only when it is the one edge or corner this checkpoint finishes
          // (a center turned into place with them isn't named).
          const finished = stage.criterion === "solved" ? unfinished.filter((id) => seen(id) && puzzle.pieces[id].kind === stage.kind) : [];
          const name = (id: number) => pieceStickerColors(puzzle.pieces[id]).map((c) => COLOR_NAME[c]).join("-");
          const placed = finished.length === 1 ? finished[0] : undefined;
          const piece = placed === undefined ? "" : name(placed);
          const last = index === actions.length - 1 && stageDone;
          // A named algorithm that finishes nothing takes a piece out of the layer, to bring
          // it back turned or to make room.
          const out = !piece && !last ? inLayer.filter((id) => layerOf(lessonState, id) !== stage.level) : [];
          const result = piece ? ` to solve the ${piece} ${stage.kind}`
            : out.length === 1 ? ` to take the ${name(out[0])} ${stage.kind} out of ${layerWords}`
            : last ? ` to ${goalText[0].toLowerCase()}${goalText.slice(1)}` : "";
          // A turn of the layer alone, its solved pieces carried with it (they stay solved around
          // its center), to bring a spot to the turns that follow.
          const layerFace = place === "top" ? "U" : "D";
          const count = ["", "", "two", "three", "four"][finished.length] ?? String(finished.length);
          const next = actions.slice(index + 1).find((a) => a.name)?.name;
          const goal = stage.align ? goalText
            : action.name ? `Use the ${action.name}${result}`
            : piece ? `Solve the ${piece} ${stage.kind}`
            : last && finished.length > 1 ? `Solve the last ${count} ${stage.kind}s together`
            : finished.length > 1 ? `Solve the ${listWords(finished.map(name))} ${stage.kind}s`
            : last ? goalText
            : action.turns.length === 1 && formatAlg(action.turns, puzzle)[0] === layerFace && lands.length
              ? `Turn the ${place} layer to set up the next turns`
            : next ? `Turn the working layer to set up the ${next}`
            : "Position the highlighted edges for the next turns";
          return { turns: action.turns.length, goal, lands, part: action.name ? "algorithm" : index < actions.length - 1 ? "setup" : undefined };
        });
        // The centers a step's pieces are placed against keep their colors in the step guide.
        // On a puzzle whose layers follow a color (the 3x3x3), an edge or a corner matches its
        // stickers to the centers around its spot. Otherwise (the Axis Cube) only the center
        // the goal names, the one in the layer being solved: the side centers have nothing to
        // do with the step, and colored, they were taken for part of it.
        const matchCenters = stage.criterion === "solved" && (stage.kind === "edge" || stage.kind === "corner");
        const referenceCenters = layerColor && matchCenters ? [...new Set(ids.flatMap((id) => pieceStickerColors(puzzle.pieces[id])))] : [];
        const referencePieces = !layerColor && matchCenters && layerCenter !== undefined ? [layerCenter] : [];
        return { stage: stage.stage, label, referenceCenters, ...(referencePieces.length ? { referencePieces } : {}),
          followColor: stage.level === 0 ? undefined : layerColor, goal: goalText, alg: formatAlg(turns, puzzle), turns, lessons, lessonFocus, lessonSolved,
          ...effects, parts: [{ name: "turns", turns: turns.length }], regrip: "" };
      };
    }
    yield () => orientCenters();
  }

  return { questions: options.questions, setup: options.setup, centerName, operations, initialTop: options.initialTop ?? ((st) => anchor(st, UP)) };
}
