import { turnTable } from "./puzzle.ts";
// A center-only step keeps every piece in its slot. A center's spin is measured
// clockwise from upright in the current hold, so a regrip just permutes the spins.
import { DIRS, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL } from "./geometry.ts";
import { formatAlg, parseAlg } from "./notation.ts";
import { State, applyTurns, invertTurns, type Turn } from "./puzzle.ts";
import { describeChanges } from "./solve-effects.ts";
import type { SolveMotion } from "./solve-ease.ts";
import { easiestFirst } from "./solve-search.ts";
import type { SolveLesson, SolveStep } from "./solve.ts";

export function centerStages(motion: SolveMotion, algorithms: readonly { alg: string }[], name: (st: State, dir: number) => string) {
  const { puzzle } = motion;
  const slots = DIRS.map((dir) => puzzle.slotAt(dir));
  const spin = (turn: Turn) => turnTable(puzzle, turn).rot;
  const rotations = [..."RLUDFB"].map((f) => ["", "2", "'"].map((suffix) => spin(parseAlg(f + suffix, puzzle)[0])));
  const read = (st: State, hold: number) => slots.map((slot, d) => {
    const turn = ROT_MUL[st.ori[slot] * NUM_ROT + ROT_INV[hold]];
    return turn === 0 ? 0 : rotations[d].indexOf(turn) + 1;
  });
  const digit = (key: number, d: number) => (key >> (2 * d)) & 3;
  const pack = (digits: number[]) => digits.reduce((key, value, d) => key | ((value & 3) << (2 * d)), 0);
  const actions = algorithms.map(({ alg }) => {
    const turns = parseAlg(alg, puzzle);
    const after = State.solved(puzzle);
    applyTurns(after, turns);
    const delta = read(after, 0);
    return { turns, alg, grip: false, cost: motion.cost(turns), previous: (key: number) => pack(delta.map((n, d) => digit(key, d) - n)) };
  });
  for (const alg of ["y", "y'", "y2", "x", "x'", "x2", "z", "z'"]) {
    const turns = parseAlg(alg, puzzle);
    const rotation = spin(turns[0]);
    if (!puzzle.symmetries.includes(rotation)) continue;
    actions.push({ turns, alg, grip: true, cost: motion.cost(turns) + (alg === "x2" ? 16 : 0),
      previous: (key) => pack(slots.map((_, d) => digit(key, ROT_DIR[rotation * 6 + d]))) });
  }

  // Work backward once from upright. The table is built only when a center needs
  // turning, in the solve worker when the Lab asks for a plan.
  let routes: Map<number, { cost: number; move: number; next: number }> | undefined;
  function buildRoutes() {
    const result = new Map<number, { cost: number; move: number; next: number }>();
    for (const { state, cost, via } of easiestFirst(0, actions.map((a) => a.cost), (key) => key, (key, i) => actions[i].previous(key))) {
      if (via) result.set(state, { cost, move: via.move, next: via.from.state });
    }
    return result;
  }

  return (st: State, hold: number, lastDirection?: number) => {
    const spins = read(st, hold);
    // Before the last layer, its center is left as it is: the last layer's turns rotate it
    // again, and the final step puts it upright. Its spin only has to keep the parity an
    // odd corner permutation requires (an odd sum of center spins).
    const odd = spins.reduce((sum, n) => sum + n, 0) % 2;
    const goals = lastDirection === undefined ? [0] : odd ? [1, 3] : [0, 2];
    const deficits = goals.map((n) => pack(spins.map((value, d) => value - (d === lastDirection ? n : 0))));
    if (deficits.includes(0)) return null;
    routes ??= buildRoutes();
    const route = deficits.map((key) => routes!.get(key)).reduce((best, candidate) =>
      candidate && (!best || candidate.cost < best.cost) ? candidate : best);
    if (!route) throw new Error("Could not orient the centers");
    const after = st.clone();
    const turns: Turn[] = [], grips: Turn[] = [], lessons: SolveLesson[] = [];
    for (let leg: typeof route | undefined = route; leg; leg = routes.get(leg.next)) {
      const action = actions[leg.move];
      const before = after.clone();
      applyTurns(after, action.turns);
      turns.push(...action.turns);
      if (action.grip) {
        grips.push(...action.turns);
        lessons.push({ turns: action.turns.length, goal: "", part: "regrip" });
      } else {
        const upright = ROT_MUL[grips.reduce((pose, turn) => ROT_MUL[spin(turn) * NUM_ROT + pose], 0) * NUM_ROT + hold];
        const changed = slots.flatMap((slot, d) => before.ori[slot] === after.ori[slot] ? [] : [name(before, d)]);
        lessons.push({ turns: action.turns.length, goal: `Rotate ${changed.join(" and ")}`, alg: action.alg, part: "algorithm", lands: slots.filter((slot) => after.ori[slot] === upright).map((slot) => after.occ[slot]) });
      }
    }
    const held = after.clone();
    applyTurns(after, invertTurns(grips, puzzle));
    const effects = describeChanges(st, after, slots, () => true, (_, slot) => after.ori[slot] === hold);
    const stage: SolveStep["stage"] = lastDirection === undefined ? "cubeFinalCenters" : "cubeCenters";
    return { stage, label: lastDirection === undefined ? "Final centers" : "Centers",
      goal: "Orient the centers", alg: formatAlg(turns, puzzle), turns, lessons,
      lessonFocus: slots.map((slot) => st.occ[slot]),
      lessonSolved: slots.filter((slot) => after.ori[slot] === hold).map((slot) => st.occ[slot]),
      ...describeChanges(st, held, slots, () => true, (id) => effects.lands.some((slot) => st.occ[slot] === id)),
      parts: [{ name: "turns" as const, turns: turns.length }], regrip: "" };
  };
}
