import assert from "node:assert/strict";
import { test } from "node:test";
import { isExposed, isInShape, isSolved } from "../src/core/analyze.ts";
import { DIRS, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS, axisRotation, matVec } from "../src/core/geometry.ts";
import { looksLike } from "../src/core/goals.ts";
import { buildAppearances } from "../src/core/piece-faces.ts";
import { AXIS_CUBE, FACE_COLOR, PUZZLES, TWIST_CUBE, State, applyTurn, type Color, type Piece, type PuzzleDef, type Turn } from "../src/core/puzzle.ts";

/** Reconstruct the grid colors from the original solved occupancy rule. */
function legacyGridColors(puzzle: PuzzleDef): (Color | null)[][] {
  const solved = State.solved(puzzle);
  return puzzle.pieces.map(({ home }) => DIRS.map((_, d) => isExposed(solved, home, d) ? FACE_COLOR[d] : null));
}

test("faces: grid face colors agree with the direction index", () => {
  for (const puzzle of PUZZLES.filter((p) => p.gridFaces)) {
    const colors = legacyGridColors(puzzle);
    for (const piece of puzzle.pieces) {
      const { id, faces } = piece;
      assert.equal(faces.length, 6, puzzle.name);
      assert.deepEqual(piece.stickers, colors[id], puzzle.name);
    }
  }
});

function wholeRotation(puzzle: PuzzleDef, r: number): State {
  const state = new State(puzzle);
  for (const piece of puzzle.pieces) {
    const slot = puzzle.slotAt(matVec(ROTATIONS[r], puzzle.slotPos[piece.home]));
    state.occ[slot] = piece.id;
    state.ori[slot] = r;
  }
  return state;
}

/** The turns of a piece in its solved spot that can't be seen: on the Twist Cube, a white or yellow center's spin and a side edge's flip. */
function unseenTurns(puzzle: PuzzleDef, id: number): number[] {
  const home = puzzle.slotPos[puzzle.pieces[id].home], { kind } = puzzle.pieces[id];
  const unseen = puzzle === TWIST_CUBE && (kind === "center" ? home[1] !== 0 : kind === "edge" && home[1] === 0);
  return ROTATIONS.flatMap((r, i) => i === 0 || unseen && matVec(r, home).every((x, k) => x === home[k]) ? [i] : []);
}

function legacyAppearanceAndSolved(puzzle: PuzzleDef) {
  if (!puzzle.gridFaces) {
    const unseen = puzzle.pieces.map(({ id }) => unseenTurns(puzzle, id));
    const seen = (id: number, r: number) => id < 0 ? -1 : Math.min(...unseen[id].map((turn) => ROT_MUL[r * NUM_ROT + turn]));
    return {
      appearance: (st: State) => Array.from(st.occ, (id, s) => id * NUM_ROT + seen(id, st.ori[s])).join(","),
      solved: (st: State) => puzzle.pieces.every(({ id, home }) => {
        const r = st.ori[0];
        const slot = puzzle.slotAt(matVec(ROTATIONS[r], puzzle.slotPos[home]));
        return st.occ[slot] === id && seen(id, st.ori[slot]) === seen(id, r);
      }),
    };
  }
  const colors = legacyGridColors(puzzle);
  const colorAt = (st: State, s: number, d: number) => colors[st.occ[s]][ROT_DIR[ROT_INV[st.ori[s]] * 6 + d]];
  return {
    appearance: (st: State) => Array.from(st.occ, (id, s) =>
      id < 0 ? "_" : DIRS.map((_, d) => colorAt(st, s, d) ?? "-").join("")).join(""),
    solved: (st: State) => {
      if (!isInShape(st)) return false;
      const allColors: (Color | undefined)[] = [];
      for (let s = 0; s < puzzle.numSlots; s++) {
        if (!st.filled(s)) continue;
        for (let d = 0; d < 6; d++) {
          if (!isExposed(st, s, d)) continue;
          const color = colorAt(st, s, d);
          if (!color || (allColors[d] && allColors[d] !== color)) return false;
          allColors[d] = color;
        }
      }
      return true;
    },
  };
}

test("faces: oriented appearance codes preserve which rotated pieces look alike", () => {
  for (const puzzle of PUZZLES) {
    const { appearance } = legacyAppearanceAndSolved(puzzle);
    const single = new State(puzzle);
    const oldToNew = new Map<string, number>();
    const newToOld = new Map<number, string>();
    for (const { id, name } of puzzle.pieces) {
      single.occ[0] = id;
      for (let r = 0; r < NUM_ROT; r++) {
        single.ori[0] = r;
        const old = appearance(single);
        const code = puzzle.orientedAppearance[id * NUM_ROT + r];
        const label = `${puzzle.name} ${name}, rotation ${r}`;
        assert.equal(oldToNew.get(old) ?? code, code, label);
        assert.equal(newToOld.get(code) ?? old, old, label);
        oldToNew.set(old, code);
        newToOld.set(code, old);
      }
    }
  }
});

test("faces: shared appearance and solved checks agree with the previous checks on every puzzle", () => {
  let seed = 2391;
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * n / 2 ** 32);
  };
  const amounts = [1, 2, 3] as const;
  for (const puzzle of PUZZLES) {
    const legacy = legacyAppearanceAndSolved(puzzle);
    const oldToNew = new Map<string, string>();
    const newToOld = new Map<string, string>();
    const compareKeys = (st: State) => {
      const before = legacy.appearance(st);
      const after = st.appearanceKey();
      assert.equal(oldToNew.get(before) ?? after, after, puzzle.name);
      assert.equal(newToOld.get(after) ?? before, before, puzzle.name);
      oldToNew.set(before, after);
      newToOld.set(after, before);
    };
    const check = (st: State) => {
      compareKeys(st);
      assert.equal(isSolved(st), legacy.solved(st), puzzle.name);
    };

    for (const r of puzzle.symmetries) {
      const rotated = wholeRotation(puzzle, r);
      assert.ok(isSolved(rotated), puzzle.name);
      check(rotated);
      for (let def = 0; def < puzzle.moves.length; def++) {
        for (const amount of amounts.filter(a => a < puzzle.moves[def].order)) {
          const turned = rotated.clone();
          if (applyTurn(turned, { def, amount })) check(turned);
        }
      }
    }
    const sample = State.solved(puzzle);
    for (let i = 0; i < 1000; i++) {
      const def = pick(puzzle.moves.length);
      const turn: Turn = { def, amount: 1 + pick(puzzle.moves[def].order - 1) };
      if (applyTurn(sample, turn)) check(sample);
    }
  }
});

test("faces: turning an Axis Cube center in place changes the key and the search goal", () => {
  const home = State.solved(AXIS_CUBE);
  const spun = home.clone();
  const center = AXIS_CUBE.slotAt([0, 1, 0]);
  spun.ori[center] = axisRotation(1, 1);
  assert.notEqual(spun.appearanceKey(), home.appearanceKey());
  assert.ok(!looksLike(home, [center])(spun));
  assert.ok(!isSolved(spun));
});

test("faces: an asymmetric outline distinguishes spins about an unchanged face normal", () => {
  const face = { normal: DIRS[2], vertices: [[0, 1, 0], [0, 1, 1], [1, 1, 0]], sticker: { index: 0, color: "W" } } as const;
  const piece: Piece = { id: 0, home: 0, name: "U", kind: "center", outward: null, stickers: [], faces: [face] };
  const [a, b, c] = face.vertices;
  const sameFace = { ...face, vertices: [b, c, a] };
  const twin = { ...piece, id: 1, faces: [sameFace] };
  const orientedAppearance = buildAppearances([piece, twin]);
  const spun = axisRotation(1, 1);
  assert.equal(orientedAppearance[0], orientedAppearance[NUM_ROT]);
  assert.notEqual(orientedAppearance[spun], orientedAppearance[0]);
});
