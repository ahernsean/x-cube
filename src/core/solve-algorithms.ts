// Taught algorithms, regrips to play them, and short positioning checkpoints.

import { axisRotation, NUM_ROT, ROT_MUL } from "./geometry.ts";
import { formatAlg, parseAlg, simplify } from "./notation.ts";
import { invertTurns, type Turn } from "./puzzle.ts";
import type { SolveMotion } from "./solve-ease.ts";
import type { SolveLesson } from "./solve.ts";

export type SolveAction =
  | { turns: Turn[]; name?: undefined }
  | { turns: Turn[]; name: string; taught: ReadonlySet<string> };

interface LessonAction {
  turns: Turn[];
  name?: string;
  /** The effect on the pieces in the original hold, without any regrips. */
  effect: Turn[];
  regrip?: boolean;
}

export function taughtAlgorithms(motion: SolveMotion) {
  const { puzzle, grips, asHeld } = motion;
  const rotate = (turns: Turn[], rotation: number) => turns.map((turn) => asHeld(turn, rotation));
  const combine = (a: number, b: number) => ROT_MUL[a * NUM_ROT + b];
  const upright = grips.slice(0, 4);
  const flip = grips[4].rotation;

  function variants(algorithm: string, name: string, upsideDown = false, inverseName = name): SolveAction[] {
    const original = parseAlg(algorithm, puzzle);
    const taught = new Set([0, flip].flatMap((rotation) => {
      const turns = rotate(original, rotation);
      return [formatAlg(turns, puzzle), formatAlg(invertTurns(turns, puzzle), puzzle)];
    }));
    return [0, 1, 2, 3].flatMap((n) => {
      const turns = rotate(original, combine(axisRotation(1, n), upsideDown ? flip : 0));
      return [{ turns, name, taught }, { turns: invertTurns(turns, puzzle), name: inverseName, taught }];
    });
  }

  /** Equivalent forms under the puzzle's own symmetries. Each form stays intact. */
  function symmetric(algorithm: string, name: string, rotations: readonly number[]): SolveAction[] {
    const original = parseAlg(algorithm, puzzle);
    const forms = rotations.map((rotation) => rotate(original, rotation));
    const taught = new Set(forms.map((turns) => formatAlg(turns, puzzle)));
    return forms.map((turns) => ({ turns, name, taught }));
  }

  /** Find the vertical rotation that presents this algorithm as taught, if there is one. */
  function taughtGrip(action: Extract<SolveAction, { name: string }>, rotation: number): number {
    return upright.findIndex((grip) => {
      const turns = rotate(action.turns, combine(grip.rotation, rotation));
      return action.taught.has(formatAlg(turns, puzzle));
    });
  }

  function price(action: SolveAction, rotation: number, perTurn: number) {
    const k = action.name === undefined ? 0 : taughtGrip(action, rotation);
    const held = k > 0 ? combine(grips[k].rotation, rotation) : rotation;
    const cost = k < 0 ? Infinity : (k > 0 ? grips[k].cost : 0) +
      action.turns.reduce((sum, turn) => sum + motion.turnCost(asHeld(turn, held)) + perTurn, 0);
    return { turns: action.turns, watch: action.name === undefined, cost };
  }

  /**
   * Keep a taught algorithm intact. Before it, turn the whole puzzle as its own
   * lesson, and name the remaining turns as the person holds the puzzle.
   */
  function lessons(
    route: SolveAction[], rotation: number, setupLimit: number, achieved: (turns: Turn[]) => boolean,
  ): LessonAction[] {
    const out: LessonAction[] = [];
    let held = rotation, setup: Turn[] = [];
    const flush = () => {
      const turns = simplify(rotate(setup, held), puzzle);
      if (turns.length) out.push({ turns, effect: rotate(setup, rotation) });
      setup = [];
    };
    for (const action of route) {
      const effect = rotate(action.turns, rotation);
      if (action.name !== undefined) {
        const k = taughtGrip(action, held);
        if (k > 0) {
          out.push({ turns: grips[k].turns, effect: [], regrip: true });
          held = combine(grips[k].rotation, held);
        }
        flush();
        achieved(effect);
        out.push({ turns: rotate(action.turns, held), effect, name: action.name });
      } else {
        setup.push(...action.turns);
        if (achieved(effect) || setup.length >= setupLimit) flush();
      }
    }
    flush();
    return out;
  }

  return { variants, symmetric, price, lessons };
}

/** An algorithm and its inverse, keeping the commutator's parts as taught. */
export function commutatorForms(motion: SolveMotion, setup: string, turn: string) {
  const { puzzle } = motion;
  const a = parseAlg(setup, puzzle), b = parseAlg(turn, puzzle);
  const undoA = invertTurns(a, puzzle), undoB = invertTurns(b, puzzle);
  const [A, B, Au, Bu] = [a, b, undoA, undoB].map((turns) => formatAlg(turns, puzzle));
  return [
    { alg: `(${A}) ${B} (${Au}) ${Bu}`, turns: [...a, ...b, ...undoA, ...undoB] },
    { alg: `${B} (${A}) ${Bu} (${Au})`, turns: [...b, ...a, ...undoB, ...undoA] },
  ] as const;
}

/** Present a long positioning route in short groups. */
export function positioningLessons(turns: number, setupGoal: string, finishGoal: string): SolveLesson[] | undefined {
  if (turns <= 3) return undefined;
  const lessons: SolveLesson[] = [];
  for (let left = turns; left > 0; left -= 3) {
    lessons.push({ turns: Math.min(left, 3), goal: left > 3 ? setupGoal : finishGoal });
  }
  return lessons;
}
