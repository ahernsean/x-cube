// Agents' command-line tool. Output is JSON; see .agents/skills/puzzle-analysis/SKILL.md.
import { effect, isHomeShape, isInShape, isSolved, netView, outerAvailability } from "../core/analyze.ts";
import { formatAlg, parseAlg } from "../core/notation.ts";
import { pieceStickerColors } from "../core/piece-faces.ts";
import { COLOR_NAME, PUZZLES, State, applyTurns, turnName } from "../core/puzzle.ts";
import { decodeState, encodeState } from "../core/serialize.ts";
import { METHODS, planLessons } from "../core/solve.ts";

function fail(message: string): never { throw new Error(message); }
function status(st: State) {
  const outer = outerAvailability(st).map(([name, pieces]) => {
    const of = st.puzzle.moves.find(move => move.name === name)!.slots.length;
    return [name, { pieces, of, allowed: pieces === of }] as const;
  });
  return { ...(st.puzzle.shape.changes ? { shape: st.puzzle.shape.name } : {}), inShape: isInShape(st), homeShape: isHomeShape(st), tipped: !isHomeShape(st) && isInShape(st), solved: isSolved(st),
    ...(outer.length ? { outerTurns: Object.fromEntries(outer) } : {}) };
}
function main(argv: string[]) {
  const [command, alg = "", ...rest] = argv;
  const args = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) args.set(rest[i], rest[i + 1]);
  if (!command) fail("usage: xc <show|steps|effect|order|encode|solve> <alg> (--puzzle <id> | --state <code>)");
  const coded = args.has("--state") ? decodeState(args.get("--state")!) : null;
  const puzzle = args.has("--puzzle")
    ? PUZZLES.find(p => p.id === args.get("--puzzle")) ?? fail(`unknown puzzle ${args.get("--puzzle")}`)
    : coded?.puzzle ?? fail(`name the puzzle with --puzzle ${PUZZLES.map(p => p.id).join("|")}, or start from a state code with --state`);
  if (coded && coded.puzzle !== puzzle) fail(`the state code is for ${coded.puzzle.name}`);
  const start = coded ?? State.solved(puzzle);
  // Turns are named as the puzzle is held where they start (point down, the bottom point is D).
  if (args.has("--from")) {
    const setup = applyTurns(start, parseAlg(args.get("--from")!, puzzle, start.over));
    if (!setup.ok) fail(`setup failed: ${setup.error}`);
  }
  const turns = parseAlg(alg, puzzle, start.over);
  const base = { ok: true, command, puzzle: puzzle.id, start: encodeState(start), alg: formatAlg(turns, puzzle, start.over), turns: turns.length };
  const st = start.clone();
  switch (command) {
    case "show": case "effect": {
      const r = applyTurns(st, turns);
      const e = effect(start, st);
      return { ...base, state: encodeState(st), stopped: r.ok ? null : { at: r.applied + 1, error: r.error }, status: status(st),
        moved: e.moved, cycles: e.structuredCycles, twisted: e.twisted,
        ...(puzzle.gridFaces ? { shapeSame: e.shapeSame, visibleChanges: e.visibleChanges } : {}),
        ...(command === "show" ? { pieces: Array.from(st.occ, (id, slot) => {
          const piece = puzzle.pieces[id];
          return piece ? { slot: puzzle.slotName(slot), piece: piece.name, kind: piece.kind, orientation: st.ori[slot], colors: pieceStickerColors(piece).map(c => COLOR_NAME[c]) } : { slot: puzzle.slotName(slot), empty: true };
        }), ...(puzzle.gridFaces ? { net: netView(st).split("\n") } : {}) } : {}) };
    }
    case "steps": {
      const steps = [];
      for (let i = 0; i < turns.length; i++) {
        const name = turnName(turns[i], puzzle, st.over);
        const r = applyTurns(st, [turns[i]]);
        steps.push(r.ok ? { turn: i + 1, name, ok: true, status: status(st) } : { turn: i + 1, name, ok: false, error: r.error?.replace(/^turn 1 /, `turn ${i + 1} `) });
        if (!r.ok) break;
      }
      return { ...base, steps };
    }
    case "order": {
      let repetitions: number | null = null;
      for (let n = 1; n <= 5000; n++) {
        const r = applyTurns(st, turns);
        if (!r.ok) fail(`repeat ${n}: ${r.error}`);
        if (st.appearanceKey() === start.appearanceKey()) { repetitions = n; break; }
      }
      return { ...base, repetitions };
    }
    case "encode": case "solve": {
      if (command === "solve" && !METHODS.has(puzzle)) fail("There is no solve guide for this puzzle.");
      const r = applyTurns(st, turns);
      if (!r.ok) fail(r.error!);
      if (command === "encode") return { ...base, code: encodeState(st), ...(puzzle.shape.changes ? { homeShape: isHomeShape(st) } : {}) };
      const mode = args.get("--mode") ?? "kinds";
      if (mode !== "kinds" && mode !== "layers") fail(`unknown mode ${mode} (use kinds or layers)`);
      const plan = [...planLessons(st, mode)];
      return { ...base, mode, solved: plan.length === 0, steps: plan.map(s => ({ stage: s.stage, goal: s.goal, alg: s.alg, turns: s.turns.length, regrip: s.regrip, moved: s.moved.map(([a,b]) => [puzzle.slotName(a), puzzle.slotName(b)]), free: s.free.map(puzzle.slotName), lands: s.lands.map(puzzle.slotName) })), totalTurns: plan.reduce((n, s) => n + s.turns.length, 0) };
    }
    default: return fail(`unknown command ${command}`);
  }
}
try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
catch (e) { console.log(JSON.stringify({ ok: false, error: (e as Error).message }, null, 2)); process.exitCode = 1; }
