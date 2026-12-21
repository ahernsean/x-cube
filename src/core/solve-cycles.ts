// Permutation stages that use parity corrections and taught three-piece cycles.

import { formatAlg } from "./notation.ts";
import { applyTurns, invertTurns, type State, type Turn } from "./puzzle.ts";
import { commutatorForms } from "./solve-algorithms.ts";
import { bestSolveGrip, CLASH_COST, type SolveMotion } from "./solve-ease.ts";
import { easiestFirst } from "./solve-search.ts";
import type { SolveStep } from "./solve.ts";

type Homes = ReadonlyMap<number, number>;

/** True when the permutation needs an odd number of swaps. */
function odd(home: Homes): boolean {
  let swaps = 0;
  const seen = new Set<number>();
  for (const start of home.keys()) {
    for (let slot = start, n = 0; !seen.has(slot); slot = home.get(slot)!, n++) {
      seen.add(slot);
      if (n) swaps++;
    }
  }
  return swaps % 2 === 1;
}

export function parityCorrection(
  st: State, orbits: readonly ((state: State) => Homes)[], algorithms: readonly Turn[][],
): { turns: Turn[]; after: State; parities: boolean[] } | null {
  const parities = orbits.map((home) => odd(home(st)));
  if (!parities.some(Boolean)) return null;
  for (const turns of algorithms) {
    const after = st.clone();
    if (applyTurns(after, turns).ok && orbits.every((home) => !odd(home(after)))) return { turns, after, parities };
  }
  throw new Error("No parity correction fits this position");
}

interface Cycle {
  /** The two groups of a taught commutator. */
  a: string;
  o: string;
}

interface Setup {
  turns: Turn[];
  inverse: boolean;
  cost: number;
  /** Whether its last turn is of a layer the cycle starts or ends with, which can't be merged. */
  clash: boolean;
}

function cycleSetups(
  motion: SolveMotion, reference: State, forms: ReturnType<typeof commutatorForms>, moves: readonly Turn[],
) {
  const after = reference.clone();
  if (!applyTurns(after, forms[0].turns).ok) throw new Error("The taught cycle was refused");
  const to = (slot: number) => after.occ.indexOf(reference.occ[slot]);
  const moved = [...reference.occ.keys()].filter((slot) => reference.occ[slot] >= 0 && to(slot) !== slot);
  const [first] = moved;
  if (moved.length !== 3 || to(to(to(first))) !== first) throw new Error("The taught move must cycle three pieces");
  const second = to(first), third = to(second);
  const perms = moves.map(motion.perm);
  const costs = moves.map(motion.turnCost);
  // For each three spots, the easiest setup, and the easiest whose last turn doesn't meet
  // the cycle on one layer (keyed with "!" and without).
  const setups = new Map<string, Setup>();
  const key = (slots: number[]) => slots.join();
  // Search from the algorithm's own three spots. A route away from them, undone,
  // is the setup that brings the chosen pieces to those spots: its first move is the
  // setup's last turn, undone.
  for (const inverse of [false, true]) {
    const start = inverse ? [first, third, second] : [first, second, third];
    const form = forms[+inverse].turns;
    const clashing = new Set([form[0].def, form[form.length - 1].def]);
    type Node = { slots: number[]; clash: boolean | null };
    const next = (at: Node, move: number): Node =>
      ({ slots: at.slots.map((slot) => perms[move][slot]), clash: at.clash ?? clashing.has(moves[move].def) });
    for (const visit of easiestFirst<Node, string>({ slots: start, clash: null }, costs, (n) => key(n.slots) + (n.clash ? "!" : ""), next)) {
      const clash = !!visit.state.clash;
      const at = key(visit.state.slots) + (clash ? "!" : "");
      const known = setups.get(at);
      if (known && known.cost <= visit.cost) continue;
      const path: Turn[] = [];
      for (let node = visit.via; node; node = node.from.via) path.push(moves[node.move]);
      setups.set(at, { turns: invertTurns(path.reverse(), motion.puzzle), cost: visit.cost, inverse, clash });
    }
  }
  return { setups, forms, perms: forms.map(({ turns }) => turns.map(motion.perm)), cost: motion.cost(forms[0].turns) };
}

/** Setups and ranked routes for an orbit whose pieces have one orientation per slot. */
export function cycleSearch(motion: SolveMotion, reference: State, setupTurns: readonly Turn[]) {
  const catalog = new Map<Cycle, ReturnType<typeof cycleSetups>>();
  const table = (cycle: Cycle) => {
    let known = catalog.get(cycle);
    if (!known) {
      known = cycleSetups(motion, reference, commutatorForms(motion, cycle.a, cycle.o), setupTurns);
      catalog.set(cycle, known);
    }
    return known;
  };

  return (home: Homes, has: (slot: number) => boolean, cycles: readonly Cycle[], layerCost: (grip: number, turns: number) => number) => {
    const unsolved = [...home.keys()].filter((slot) => home.get(slot) !== slot);
    if (!unsolved.some((slot) => has(home.get(slot)!))) return null;
    const variants = cycles.map(table);
    type Route = { setup: Turn[]; form: ReturnType<typeof commutatorForms>[number]; moved: SolveStep["moved"]; lands: number[]; cost: number };
    let best: ReturnType<typeof bestSolveGrip<Route>>;
    for (const a of unsolved) {
      const b = home.get(a)!;
      for (const c of unsolved) {
        if (c === a || c === b) continue;
        const moved: SolveStep["moved"] = [[a, b], [b, c], [c, a]];
        const landed = moved.filter(([from, to]) => home.get(from) === to);
        if (!landed.some(([, to]) => has(to))) continue;
        const lands = landed.map(([from]) => from);
        if (best && lands.length < best.candidate.lands.length) continue;
        for (const variant of variants) {
          const incumbent = best?.candidate.lands.length === lands.length ? best : undefined;
          const choice = bestSolveGrip(motion.grips, (grip, index) => {
            let route: Route | null = null;
            for (const triple of [[a, b, c], [b, c, a], [c, a, b]]) {
              const at = triple.map((slot) => grip.slots[slot]);
              for (const found of [variant.setups.get(at.join()), variant.setups.get(at.join() + "!")]) {
              if (!found) continue;
              const { turns: setup, inverse } = found;
              const form = variant.forms[+inverse];
              let cost = variant.cost + 2 * found.cost + layerCost(index, 2 * setup.length + form.turns.length) + (found.clash ? CLASH_COST : 0);
              if ((incumbent && cost + grip.cost >= incumbent.cost) || (route && cost >= route.cost)) continue;
              cost += motion.visibilityAlong(at, [
                ...setup.map(motion.perm), ...variant.perms[+inverse], ...invertTurns(setup, motion.puzzle).map(motion.perm),
              ]);
              if (!route || cost < route.cost) route = { setup, form, moved, lands, cost };
              }
            }
            return route;
          }, incumbent);
          if (choice) best = choice;
        }
      }
    }
    if (!best) throw new Error("No setup reaches the next three pieces");
    const { setup, form, moved, lands } = best.candidate;
    const { turns: grip } = motion.grips[best.regrip];
    const regrip = formatAlg(grip, motion.puzzle);
    const alg = `${regrip} ${setup.length ? `[${formatAlg(setup, motion.puzzle)}: ${form.alg}]` : form.alg}`.trim();
    const turns = [...grip, ...setup, ...form.turns, ...invertTurns(setup, motion.puzzle)];
    const parts = ([["regrip", grip.length], ["setup", setup.length], ["cycle", form.turns.length], ["undo", setup.length]] as const)
      .filter(([, n]) => n).map(([name, turns]) => ({ name, turns }));
    return { alg, turns, parts, moved, lands, regrip };
  };
}
