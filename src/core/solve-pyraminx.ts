// The Pyraminx layer method. The vertex pieces determine a
// fixed frame even when the whole puzzle has been turned in the person's hands.
import { formatAlg, parseAlg } from "./notation.ts";
import { isSolved } from "./analyze.ts";
import { NUM_ROT, ROT_MUL } from "./geometry.ts";
import { COLOR_NAME, applyTurns, rotationOf, type State, type Turn } from "./puzzle.ts";
import { PYRAMINX_ALGORITHMS, PYRAMINX_INSERTIONS } from "./algorithms.ts";
import { pieceStickerColors } from "./piece-faces.ts";
import { describeChanges } from "./solve-effects.ts";
import { CLASH_COST, solveMotion } from "./solve-ease.ts";
import { shortestPoseRoute } from "./solve-search.ts";
import { taughtAlgorithms } from "./solve-algorithms.ts";
import type { SolveMethod, SolveStep } from "./solve.ts";

const EASE: Readonly<Record<string, number>> = { U: 4, L: 5, R: 4, B: 16, u: 1, l: 1, r: 1, b: 4, Uv: 4, Lv: 4, Rv: 4, Bv: 4 };

function position(st: State) {
  const P = st.puzzle;
  const grips = P.symmetryTurns.map(({ turns }) => ({ turns }));
  const motion = solveMotion(P, EASE, grips);
  const slotOf = P.pieces.map(({ id }) => st.occ.indexOf(id));
  const frame = P.symmetries.find((rotation) => P.pieces.every(({ id, kind }) =>
    kind !== "axial" || motion.poseSlots[id][rotation] === slotOf[id]));
  if (frame === undefined) throw new Error("The vertex pieces do not match a puzzle hold");
  const appearance = (id: number, pose: number) => P.orientedAppearance[id * NUM_ROT + pose];
  const done = (id: number, pose: number) =>
    motion.poseSlots[id][pose] === motion.poseSlots[id][frame] && appearance(id, pose) === appearance(id, frame);
  return { P, motion, slotOf, frame, appearance, done };
}

/** One tip or vertex step, or null when both stages are complete. */
export function pyraminxEarlyStep(st: State): SolveStep | null {
  const { P, frame, appearance } = position(st);
  const names = ["U", "B", "L", "R"];
  const places = ["top", "back", "front-left", "front-right"];
  for (const phase of ["tip", "axial"] as const) {
    for (let slot = 0; slot < 4; slot++) {
      const pieceSlot = slot + (phase === "axial" ? 4 : 0);
      const id = st.occ[pieceSlot];
      const target = phase === "tip" ? st.ori[slot + 4] : frame;
      if (appearance(id, st.ori[pieceSlot]) === appearance(id, target)) continue;
      const name = phase === "tip" ? names[slot].toLowerCase() : names[slot];
      for (const suffix of ["", "'"]) {
        const turns = parseAlg(name + suffix, P);
        const after = st.clone();
        applyTurns(after, turns);
        if (appearance(id, after.ori[pieceSlot]) !== appearance(id, target)) continue;
        const tip = st.occ[slot];
        const changes = describeChanges(st, after, st.occ.keys(), (piece) => piece === id || (phase === "axial" && piece === tip), () => true);
        return { stage: phase === "tip" ? "pyraminxTips" : "pyraminxCenters", label: phase === "tip" ? "Tips" : "Centers",
          goal: phase === "tip" ? `Turn the ${places[slot]} tip to match the vertex below it` : `Turn the ${places[slot]} vertex to match the faces around it`,
          ...(phase === "tip" ? { referencePieces: [st.occ[slot + 4]] } : {}),
          alg: formatAlg(turns, P), turns, ...changes, regrip: "", parts: [{ name: "turns", turns: turns.length }] };
      }
      throw new Error("Could not align a vertex piece");
    }
  }
  return null;
}

/** Place one more yellow edge while keeping the vertex pieces and earlier edges. */
export function pyraminxFirstLayerStep(st: State): SolveStep | null {
  const { P, motion, slotOf, frame, done } = position(st);
  const edges = P.pieces.filter((piece) => piece.kind === "edge" && pieceStickerColors(piece).includes("Y")).map(({ id }) => id);
  const placed = edges.filter((id) => done(id, st.ori[slotOf[id]]));
  if (placed.length === edges.length) return null;
  const centers = P.pieces.filter(({ kind }) => kind === "axial").map(({ id }) => id);
  const actions = ["U", "L", "R", "B"].flatMap((name) => ["", "'"].map((suffix) => {
    const turns = parseAlg(name + suffix, P);
    return { turns, cost: motion.cost(turns), watch: true, insertion: false };
  }));
  if (placed.length === 2) {
    const rotations = ["", "Uv", "Uv'"].map((grip) => ROT_MUL[frame * NUM_ROT + rotationOf(P, parseAlg(grip, P))]);
    for (const insertion of PYRAMINX_INSERTIONS) {
      for (const { turns } of taughtAlgorithms(motion).symmetric(insertion.alg, insertion.name, rotations))
        actions.push({ turns, cost: motion.cost(turns), watch: true, insertion: true });
    }
  }
  let best: { id: number; moves: number[]; cost: number } | undefined;
  for (const id of edges.filter((piece) => !placed.includes(piece))) {
    const ids = [...centers, ...placed, id];
    const route = shortestPoseRoute(motion, ids, ids.map((piece) => st.ori[slotOf[piece]]), done, actions, 0,
      (before, after) => (actions[before].insertion || actions[after].insertion) &&
        actions[before].turns.at(-1)!.def === actions[after].turns[0].def ? CLASH_COST : 0);
    if (route && (!best || route.moves.length < best.moves.length ||
      (route.moves.length === best.moves.length && route.cost < best.cost))) best = { id, ...route };
  }
  if (!best) throw new Error("Could not place a first-layer edge");
  const turns = best.moves.flatMap((i) => actions[i].turns);
  const after = st.clone();
  applyTurns(after, turns);
  const changes = describeChanges(st, after, st.occ.keys(), (id) => id === best!.id,
    (id, to) => done(id, after.ori[to]));
  const colors = pieceStickerColors(P.pieces[best.id]).map((color) => COLOR_NAME[color]).join("-");
  const parts = best.moves.map((i) => actions[i]);
  return { stage: "pyraminxFirstLayer", label: "First layer", goal: `Solve the ${colors} edge`,
    alg: formatAlg(turns, P), turns, ...changes, regrip: "",
    parts: parts.map((action) => ({ name: action.insertion ? "algorithm" : "turns", turns: action.turns.length })) };
}

/** Use one complete last-layer algorithm, leaving the yellow face in place. */
export function pyraminxLastLayerStep(st: State): SolveStep | null {
  const { P, motion, slotOf, frame, done } = position(st);
  const edges = P.pieces.filter(({ kind }) => kind === "edge").map(({ id }) => id);
  if (edges.every((id) => done(id, st.ori[slotOf[id]]))) return null;
  const rotations = ["", "Uv", "Uv'"].map((grip) => ROT_MUL[frame * NUM_ROT + rotationOf(P, parseAlg(grip, P))]);
  const actions = PYRAMINX_ALGORITHMS.flatMap((algorithm, i) =>
    taughtAlgorithms(motion).symmetric(algorithm.alg, algorithm.name, rotations).map(({ turns }) =>
      ({ turns, cost: motion.cost(turns), watch: true, goal: i === 2 ? "Turn two last-layer edges in place" :
        `Use the ${i === 0 ? "clockwise" : "counterclockwise"} cycle to move the last three edges` })));
  const route = shortestPoseRoute(motion, edges, edges.map((id) => st.ori[slotOf[id]]), done, actions, 0);
  if (!route?.moves.length) throw new Error("Could not solve the last-layer edges");
  const action = actions[route.moves[0]], after = st.clone();
  applyTurns(after, action.turns);
  const changes = describeChanges(st, after, st.occ.keys(), (id) => edges.includes(id),
    (id, to) => done(id, after.ori[to]));
  return { stage: "pyraminxLastLayer", label: "Last layer", goal: action.goal,
    alg: formatAlg(action.turns, P), turns: action.turns, ...changes, regrip: "",
    parts: [{ name: "algorithm", turns: action.turns.length }] };
}

export const pyraminxMethod: SolveMethod = {
  questions: [],
  supportsLost: false,
  setup: () => ({}),
  centerName: (st, direction) => st.puzzle.landmark(st, direction)?.colors.map((color) => COLOR_NAME[color]).join(" and ") ?? "the face",
  regripGoal: (_before, after) => {
    const name = (direction: number) => after.puzzle.landmark(after, direction)?.colors.map((color) => COLOR_NAME[color]).join(" and ") ?? "the face";
    return `Rotate the puzzle so ${name(0)} is on the bottom and ${name(1)} is in front`;
  },
  *operations(st) {
    yield () => {
      const early = pyraminxEarlyStep(st);
      if (early) return early;
      if (isSolved(st)) return null;
      const cost = (turns: readonly Turn[]) => turns.reduce((sum, turn) => sum + EASE[st.puzzle.moves[turn.def].name], 0);
      // Work the first and last layers with yellow on the bottom, as the
      // algorithm instructions describe. This remains true when replanning.
      if (!st.puzzle.landmark(st, 0)?.colors.includes("Y")) {
        const holds = st.puzzle.symmetryTurns.filter(({ turns }) => {
          const held = st.clone();
          applyTurns(held, turns);
          return held.puzzle.landmark(held, 0)?.colors.includes("Y");
        });
        holds.sort((a, b) => cost(a.turns) - cost(b.turns));
        if (!holds.length) throw new Error("Could not hold yellow on the bottom");
        return { grip: [...holds[0].turns] };
      }
      const find = (state: State) => pyraminxFirstLayerStep(state) ?? pyraminxLastLayerStep(state);
      const step = find(st);
      if (!step || step.turns.length <= 1 || !step.turns.some((turn) => st.puzzle.moves[turn.def].name === "B")) return step;
      let best = cost(step.turns), selected: typeof step.turns | undefined;
      for (const alg of ["Uv", "Uv'"]) {
        const turns = parseAlg(alg, st.puzzle);
        const held = st.clone();
        applyTurns(held, turns);
        const next = find(held);
        const effort = next ? cost(turns) + 8 + cost(next.turns) : Infinity;
        if (effort < best) {
          best = effort;
          selected = [...turns];
        }
      }
      return selected ? { grip: selected } : step;
    };
  },
};
