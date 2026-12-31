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

export function centerStages(motion: SolveMotion, algorithms: readonly { alg: string }[], name: (st: State, dir: number) => string, visibleGoals = false) {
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
  const rotationNames = visibleGoals ? ["", ...["x", "x'", "x2", "y", "y'", "y2", "z", "z'", "z2"].flatMap((a) => [a, ...["x", "x'", "x2", "y", "y'", "y2", "z", "z'", "z2"].map((b) => `${a} ${b}`)])] : ["y", "y'", "y2", "x", "x'", "x2", "z", "z'"];
  const rotationsSeen = new Set<number>();
  for (const alg of rotationNames) {
    const turns = parseAlg(alg, puzzle);
    const rotation = turns.reduce((pose, turn) => ROT_MUL[spin(turn) * NUM_ROT + pose], 0);
    if (rotationsSeen.has(rotation)) continue;
    rotationsSeen.add(rotation);
    if (!puzzle.symmetries.includes(rotation)) continue;
    if (visibleGoals) {
      for (const algorithm of algorithms) {
        const all = [...turns, ...parseAlg(algorithm.alg, puzzle), ...invertTurns(turns, puzzle)];
        const after = State.solved(puzzle);
        applyTurns(after, all);
        const delta = read(after, 0);
        actions.push({ turns: all, alg: `${alg} ${algorithm.alg} ${formatAlg(invertTurns(turns, puzzle), puzzle)}`, grip: false,
          cost: motion.cost(all), previous: (key) => pack(delta.map((n, d) => digit(key, d) - n)) });
      }
      continue;
    }
    actions.push({ turns, alg, grip: true, cost: motion.cost(turns) + (alg === "x2" ? 16 : 0),
      previous: (key) => pack(slots.map((_, d) => digit(key, ROT_DIR[rotation * 6 + d]))) });
  }

  // Work backward once from upright. The table is built only when a center needs
  // turning, in the solve worker when the Lab asks for a plan.
  const routesByLast = new Map<number, Map<number, { cost: number; move: number; next: number }>>();
  const hidden = slots.map((slot, d) => puzzle.pieces[slot].faces.filter((face) => face.sticker).length === 1 ? d : -1).filter((d) => d >= 0);
  const shown = slots.filter((_, d) => !visibleGoals || !hidden.includes(d));
  function buildRoutes(lastDirection?: number) {
    const result = new Map<number, { cost: number; move: number; next: number }>();
    const free = visibleGoals ? [...new Set([...hidden, ...(lastDirection === undefined ? [] : [lastDirection])])] : [];
    const goals = [0];
    for (const d of free) for (const key of [...goals]) for (let n = 1; n < 4; n++) goals.push(key | (n << (2 * d)));
    for (const { state, cost, via } of easiestFirst(goals[0], actions.map((a) => a.cost), (key) => key, (key, i) => actions[i].previous(key), goals.slice(1))) {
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
    const deficits = visibleGoals ? [pack(spins)] : goals.map((n) => pack(spins.map((value, d) => value - (d === lastDirection ? n : 0))));
    if (visibleGoals ? spins.every((value, d) => hidden.includes(d) || d === lastDirection || value === 0) : deficits.includes(0)) return null;
    const routeKey = visibleGoals ? lastDirection ?? -1 : -2;
    if (!routesByLast.has(routeKey)) routesByLast.set(routeKey, buildRoutes(visibleGoals ? lastDirection : undefined));
    const routes = routesByLast.get(routeKey)!;
    const route = deficits.map((key) => routes.get(key)).reduce((best, candidate) =>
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
        const changed = slots.flatMap((slot, d) => (visibleGoals && hidden.includes(d)) || before.ori[slot] === after.ori[slot] ? [] : [name(before, d)]);
        lessons.push({ turns: action.turns.length, goal: changed.length ? `Rotate ${changed.join(" and ")}` : "Set up the next center turn", alg: action.alg, part: "algorithm", lands: shown.filter((slot) => after.ori[slot] === upright).map((slot) => after.occ[slot]) });
      }
    }
    const held = after.clone();
    applyTurns(after, invertTurns(grips, puzzle));
    const effects = describeChanges(st, after, shown, () => true, (_, slot) => after.ori[slot] === hold);
    const stage: SolveStep["stage"] = lastDirection === undefined ? "cubeFinalCenters" : "cubeCenters";
    return { stage, label: lastDirection === undefined ? "Final centers" : "Centers",
      goal: "Orient the centers", alg: formatAlg(turns, puzzle), turns, lessons,
      lessonFocus: shown.map((slot) => st.occ[slot]),
      lessonSolved: shown.filter((slot) => after.ori[slot] === hold).map((slot) => st.occ[slot]),
      ...describeChanges(st, held, shown, () => true, (id) => effects.lands.some((slot) => st.occ[slot] === id)),
      parts: [{ name: "turns" as const, turns: turns.length }], regrip: "" };
  };
}
