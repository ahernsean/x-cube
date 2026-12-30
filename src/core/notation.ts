// Move notation parser.
//
//   R U R' U2         face turns; ' = counterclockwise (’ and ′ too), 2 = half turn (2' is accepted too)
//   r l f b (u d)     outer turns of an extension alone
//   M E S             slices, turned like L, D and F
//   x y z             whole-puzzle rotations
//   (R U2)5           repeat a group: also (R U2)x5, (R U2)*5, (R U2) x 5
//   (R U)'            inverse of a group
//   [A, B]            commutator  = A B A' B'
//   [A: B]            conjugate   = A B A'
// Commas and periods outside brackets are treated as spaces.
//
// Move names are each puzzle's own (PuzzleDef.moves): on the X-Cube r is an outer turn; the
// 3x3x3 has no r, and writes a wide turn Rw or 2Rw. A name is matched longest first, so Rw
// is one turn. A name may start with a digit (2Rw): a count is read only right after a turn.

import { invertTurns, turnName, type MoveDef, type PuzzleDef, type Turn } from "./puzzle.ts";

export class ParseError extends Error {
  pos: number;
  constructor(msg: string, pos: number) {
    super(`${msg} (at position ${pos + 1})`);
    this.pos = pos;
  }
}

/** Move names longest first, per puzzle, for matching. */
const NAMES_BY_LENGTH = new WeakMap<PuzzleDef, string[]>();
function namesByLength(puzzle: PuzzleDef): string[] {
  let names = NAMES_BY_LENGTH.get(puzzle);
  if (!names) {
    names = [...puzzle.moveByName.keys()].sort((a, b) => b.length - a.length);
    NAMES_BY_LENGTH.set(puzzle, names);
  }
  return names;
}

/**
 * Read turns written from a hold: held turned over when `over` (PuzzleDef.turnedOver).
 * Each name is read as the turn it names where the puzzle is held when that turn is made,
 * so after z2 the names are the turned-over ones; groups are expanded first, as written.
 */
export function parseAlg(src: string, puzzle: PuzzleDef, over = false): Turn[] {
  if (!puzzle.turnedOver) return parseNames(src, puzzle);
  const labels = labelPuzzle(puzzle);
  let held = over;
  return parseNames(src, labels).map(({ def, amount }, at) => {
    const name = labels.moves[def].name;
    const real = held ? puzzle.turnedOver!.names.indexOf(name) : puzzle.moveByName.get(name) ?? -1;
    if (real < 0) throw new ParseError(`${name} is a turn only when held ${held ? "vertex up" : "vertex down"} (turn ${at + 1})`, 0);
    if (puzzle.moves[real].turnsOver && amount % 2) held = !held;
    return { def: real, amount };
  });
}

/** Every name a turned-over puzzle uses in either hold, as moves to parse groups with. */
const LABELS = new WeakMap<PuzzleDef, PuzzleDef>();
function labelPuzzle(puzzle: PuzzleDef): PuzzleDef {
  let labels = LABELS.get(puzzle);
  if (!labels) {
    const moves = [...puzzle.moves];
    puzzle.turnedOver!.names.forEach((name, def) => {
      if (!puzzle.moveByName.has(name) && !moves.some((m) => m.name === name)) moves.push({ ...puzzle.moves[def], name });
    });
    labels = { ...puzzle, moves, moveByName: new Map(moves.map((m, i) => [m.name, i])) };
    LABELS.set(puzzle, labels);
  }
  return labels;
}

function parseNames(src: string, puzzle: PuzzleDef): Turn[] {
  let i = 0;
  const peek = () => src[i];
  const skipWs = (allowSeparators: boolean) => {
    while (i < src.length && (/\s/.test(src[i]) || (allowSeparators && (src[i] === "." || src[i] === ",")))) i++;
  };

  const readCount = (): number | null => {
    const m = /^\d+/.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseInt(m[0], 10);
  };

  // Suffix after a single move: digits then optional prime, or prime.
  const readAmount = (): number => {
    let n = 1;
    const c = readCount();
    if (c !== null) n = c;
    if (peek() === "'" || peek() === "’" || peek() === "′") {
      i++;
      n = -n;
    }
    return n;
  };

  // Suffix after a group: optional prime, optional repeat count.
  const groupSuffix = (seq: Turn[]): Turn[] => {
    let out = seq;
    if (peek() === "'" || peek() === "’" || peek() === "′") {
      i++;
      out = invertTurns(out, puzzle);
    }
    const save = i;
    skipWs(false);
    let marker = false;
    if (peek() === "*" || peek() === "x" || peek() === "×") {
      const save2 = i;
      i++;
      skipWs(false);
      if (/\d/.test(peek() ?? "")) marker = true;
      else i = save2;
    }
    // After a space, digits that begin a turn's name (2Rw) are that turn, not a count; run
    // together, (R U)2Rw is (R U)2 Rw, as R2Rw is R2 Rw.
    const spaced = i > save;
    if (marker || (/\d/.test(peek() ?? "") && !(spaced && namesByLength(puzzle).some((n) => src.startsWith(n, i))))) {
      const n = readCount();
      if (n === null) throw new ParseError("expected repeat count", i);
      const rep: Turn[] = [];
      for (let k = 0; k < n; k++) rep.push(...out);
      out = rep;
    } else {
      i = save;
    }
    return out;
  };

  // sequence := item*   ; stops at one of the terminator characters
  const parseSeq = (terminators: string, separatorsAreSpace: boolean): Turn[] => {
    const out: Turn[] = [];
    for (;;) {
      skipWs(separatorsAreSpace);
      if (i >= src.length || terminators.includes(src[i])) return out;
      const c = src[i];
      if (c === "(") {
        i++;
        const inner = parseSeq(")", true);
        if (peek() !== ")") throw new ParseError("missing ')'", i);
        i++;
        out.push(...groupSuffix(inner));
      } else if (c === "[") {
        const start = i;
        i++;
        const a = parseSeq(",:]", false);
        const sep = peek();
        if (sep !== "," && sep !== ":") throw new ParseError("expected ',' or ':' inside [ ]", i);
        i++;
        const b = parseSeq("]", false);
        if (peek() !== "]") throw new ParseError("missing ']'", start);
        i++;
        const ai = invertTurns(a, puzzle);
        const expanded = sep === "," ? [...a, ...b, ...ai, ...invertTurns(b, puzzle)] : [...a, ...b, ...ai];
        out.push(...groupSuffix(expanded));
      } else {
        const name = namesByLength(puzzle).find((n) => src.startsWith(n, i));
        if (name === undefined) throw new ParseError(/[A-Za-z]/.test(c) ? `unknown move '${c}'` : `unexpected character '${c}'`, i);
        const def = puzzle.moveByName.get(name)!;
        i += name.length;
        const n = readAmount();
        const order = puzzle.moves[def].order;
        const amount = ((n % order) + order) % order;
        if (amount !== 0) out.push({ def, amount });
      }
    }
  };

  const result = parseSeq("", true);
  if (i < src.length) throw new ParseError(`unexpected '${src[i]}'`, i);
  return result;
}

/** Each turn's name where the puzzle is held when it is made, from held turned over when `over`. */
export function heldNames(turns: readonly Turn[], puzzle: PuzzleDef, over = false): string[] {
  let held = over;
  return turns.map((t) => {
    const name = turnName(t, puzzle, held);
    if (puzzle.moves[t.def].turnsOver && t.amount % 2) held = !held;
    return name;
  });
}

export function formatAlg(turns: readonly Turn[], puzzle: PuzzleDef, over = false): string {
  return heldNames(turns, puzzle, over).join(" ");
}

/**
 * Write turns with a run of the same few turns in a row as one group and its count, as a
 * person memorizes them: "R U' (R U)2 R U' R' U' R2". The run saving the most turns is
 * grouped first (the earliest on a tie), then the turns before and after it the same way.
 */
export function formatGrouped(turns: readonly Turn[], puzzle: PuzzleDef, over = false): string {
  const names = heldNames(turns, puzzle, over);
  const write = (from: number, to: number): string[] => {
    let best: { at: number; size: number; count: number } | null = null;
    for (let at = from; at < to; at++) {
      for (let size = 2; at + 2 * size <= to; size++) {
        let count = 1;
        while (at + (count + 1) * size <= to && names.slice(at + count * size, at + (count + 1) * size).every((n, i) => n === names[at + i])) count++;
        if (count > 1 && (!best || size * (count - 1) > best.size * (best.count - 1))) best = { at, size, count };
      }
    }
    if (!best) return names.slice(from, to);
    const { at, size, count } = best;
    return [...write(from, at), `(${names.slice(at, at + size).join(" ")})${count}`, ...write(at + size * count, to)];
  };
  return write(0, names.length).join(" ");
}

/** Merge adjacent turns of the same move and drop the ones that cancel. */
export function simplify(turns: readonly Turn[], puzzle: PuzzleDef): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    const last = out[out.length - 1];
    if (last && last.def === t.def) {
      const a = (last.amount + t.amount) % puzzle.moves[t.def].order;
      out.pop();
      if (a !== 0) out.push({ def: t.def, amount: a });
    } else out.push({ ...t });
  }
  return out;
}

/** One line of a puzzle's notation help: how it is written, and what it does. */
export interface NotationRow {
  notation: string;
  meaning: string;
}

/**
 * For each offered turn in a turn pad group, in the Turn panel's order, the
 * offered inner turn it turns like: the same axis, the same way. Turns with no such inner
 * turn are left out.
 */
export function turnsLike(puzzle: PuzzleDef, group: string): [string, string][] {
  const offered = puzzle.turnButtons.map((name) => puzzle.moves[puzzle.moveByName.get(name)!]);
  const pairs: [string, string][] = [];
  for (const move of offered) {
    if (move.turnPadGroup.id !== group) continue;
    const like = offered.find((m) => m.kind === "inner" && m.axis.every((v, i) => Math.abs(v * m.ccw - move.axis[i] * move.ccw) < 1e-9) && m.order === move.order);
    if (like) pairs.push([move.name, like.name]);
  }
  return pairs;
}

/** The notation the puzzle offers, with examples and its own notation note. */
export function notationHelp(puzzle: PuzzleDef): { rows: NotationRow[]; note: string } {
  const offered = puzzle.moves.filter((move) => !move.typedOnly);
  const byKind = new Map<MoveDef["kind"], MoveDef[]>();
  for (const move of offered) {
    if (!byKind.has(move.kind)) byKind.set(move.kind, []);
    byKind.get(move.kind)!.push(move);
  }
  const rows: NotationRow[] = [];
  for (const moves of byKind.values()) {
    moves.sort((a, b) => (a.notationOrder ?? 0) - (b.notationOrder ?? 0));
    const byDescription = new Map<string, string[]>();
    for (const move of moves) {
      if (!byDescription.has(move.description)) byDescription.set(move.description, []);
      byDescription.get(move.description)!.push(move.name);
    }
    for (const [meaning, names] of byDescription) rows.push({ notation: names.join(" "), meaning });
  }

  const [firstMove, nextMove] = offered;
  const first = firstMove?.name ?? "A";
  const half = offered.find((move) => move.order === 4);
  rows.push(half
    ? { notation: `${first}′  ${half.name}2`, meaning: "′ is counterclockwise, 2 a half turn." }
    : { notation: `${first}′`, meaning: "′ is counterclockwise." });
  const groupSecond = offered.find((move) => move.kind === firstMove.kind &&
    move.axis.some((component, axis) => component !== firstMove.axis[axis]))?.name ?? nextMove?.name ?? first;
  const example = `(${first} ${groupSecond})`;
  rows.push({ notation: `${example}3  ${example}′`, meaning: "A group repeated, or undone: its turns in reverse order, each the other way." });
  rows.push({ notation: "[A, B]  [A: B]", meaning: "A B A′ B′, and A B A′." });
  return { rows, note: puzzle.notationNote ?? "" };
}
