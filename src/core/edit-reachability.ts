// Permutation parity and orientation totals for orbits on a fixed grid.
// Center arrangement and shape-dependent constraints are supplied by the puzzle.

import { matVec, NUM_ROT, ROT_INV, ROT_MUL, ROTATIONS } from "./geometry.ts";
import { applyTurn, State, type PuzzleDef } from "./puzzle.ts";

type Orbit = ReturnType<typeof fixedOrbit>;

function multiply(a: number, b: number): number {
  return ROT_MUL[a * NUM_ROT + b];
}

function fixedOrbit(puzzle: PuzzleDef, kind: string) {
  const pieces = puzzle.pieces.filter((p) => p.kind === kind);
  const slots = pieces.map((p) => p.home);
  const pos = puzzle.slotPos[slots[0]];
  const rotations = ROTATIONS.map((_, r) => r);
  const fits = (r: number, s: number) => puzzle.slotAt(matVec(ROTATIONS[r], pos)) === s;
  // Pick a frame at every slot. In these frames a legal orientation is a rotation
  // about the reference slot. The chosen frames cancel when totals are added over an orbit.
  const frame = slots.map((s) => rotations.find((r) => fits(r, s))!);
  const order = rotations.filter((r) => fits(r, slots[0])).length;
  const cycle = (r: number) => {
    const powers = [0];
    for (let i = 1; i < order; i++) powers.push(multiply(r, powers[i - 1]));
    return powers;
  };
  const powers = rotations.filter((r) => fits(r, slots[0])).map(cycle).find((p) => new Set(p).size === order);
  if (!powers) throw new Error(`The ${kind} orbit must have cyclic orientations`);
  const index = new Map(pieces.map((piece, i) => [piece.id, i]));

  return {
    order,
    measure(st: State): { total: number; parity: number } {
      const perm = slots.map((s) => index.get(st.occ[s])!);
      let parity = 0, total = 0;
      for (let i = 0; i < slots.length; i++) {
        const local = multiply(ROT_INV[frame[i]], multiply(st.ori[slots[i]], frame[perm[i]]));
        total += powers.indexOf(local);
        for (let j = 0; j < i; j++) parity ^= Number(perm[j] > perm[i]);
      }
      return { total: total % order, parity };
    },
  };
}

type Component = { kind: string; value: "total" | "parity" };
type Check = { components: readonly Component[]; message: string };

/**
 * Each turn adds a signature of orientation totals and permutation parities. Generate
 * their joint subgroup so coupled constraints are kept, including for slice turns.
 * Check prefixes in order to report the first failed constraint. Invisible orientations
 * can be tried against the same constraints without changing the sticker colors.
 */
export function fixedOrbitReachability(puzzle: PuzzleDef, checks: readonly Check[]): (st: State) => string | null {
  const orbits = new Map<string, Orbit>();
  const components = checks.flatMap((check) => check.components);
  for (const { kind } of components) if (!orbits.has(kind)) orbits.set(kind, fixedOrbit(puzzle, kind));
  const measure = (st: State) => {
    const values = new Map([...orbits].map(([kind, orbit]) => [kind, orbit.measure(st)]));
    return components.map(({ kind, value }) => values.get(kind)![value]);
  };
  const moduli = components.map(({ kind, value }) => value === "parity" ? 2 : orbits.get(kind)!.order);
  const generators = puzzle.moves.map((_, def) => {
    const st = State.solved(puzzle);
    if (!applyTurn(st, { def, amount: 1 })) throw new Error("Fixed-orbit constraints require unconditional turns");
    return measure(st);
  });
  const signatures = [moduli.map(() => 0)];
  const seen = new Set([signatures[0].join()]);
  for (const sig of signatures) {
    for (const turn of generators) {
      const next = sig.map((n, i) => (n + turn[i]) % moduli[i]);
      const key = next.join();
      if (seen.has(key)) continue;
      seen.add(key);
      signatures.push(next);
    }
  }
  let end = 0;
  const prefixes = checks.map(({ components, message }) => {
    end += components.length;
    const length = end;
    return { length, message, allowed: new Set(signatures.map((sig) => sig.slice(0, length).join())) };
  });
  return (st) => {
    const sig = measure(st);
    return prefixes.find(({ length, allowed }) => !allowed.has(sig.slice(0, length).join()))?.message ?? null;
  };
}
