import assert from "node:assert/strict";
import { test } from "node:test";
import { isExposed, isInShape, isSolved } from "../src/core/analyze.ts";
import { DIRS, NUM_ROT, ROT_DIR, ROT_INV, ROTATIONS, axisRotation, matVec } from "../src/core/geometry.ts";
import { looksLike } from "../src/core/goals.ts";
import { buildAppearances } from "../src/core/piece-faces.ts";
import { AXIS_CUBE, FACE_COLOR, PUZZLES, State, applyTurn, type Color, type Piece, type PuzzleDef, type Turn } from "../src/core/puzzle.ts";

/** Reconstruct the grid colors from the original solved occupancy rule. */
function legacyGridColors(puzzle: PuzzleDef): (Color | null)[][] {
  const solved = State.solved(puzzle);
  return puzzle.pieces.map(({ home }) => DIRS.map((_, d) => isExposed(solved, home, d) ? FACE_COLOR[d] : null));
}

test("faces: grid face colors, look-alike classes and canonical orientations agree with the direction index", () => {
  for (const puzzle of PUZZLES.filter((p) => p.gridFaces)) {
    const colors = legacyGridColors(puzzle);
    const classes = new Map<string, number>();
    for (const piece of puzzle.pieces) {
      const { id, faces } = piece;
      assert.equal(faces.length, 6, puzzle.name);
      assert.deepEqual(piece.stickers, colors[id], puzzle.name);
      const key = colors[id].map((c) => c ?? "-").join("");
      if (!classes.has(key)) classes.set(key, classes.size);
      assert.equal(puzzle.appearanceClass[id], classes.get(key), puzzle.name);

      const signatures = ROTATIONS.map((_, r) =>
        colors[id].map((color, d) => color ? `${color}${ROT_DIR[r * 6 + d]}` : "").join(""));
      for (let r = 0; r < NUM_ROT; r++) {
        assert.equal(puzzle.canonOri[id * NUM_ROT + r], signatures.indexOf(signatures[r]), puzzle.name);
      }
    }
  }
});

function wholeRotation(puzzle: PuzzleDef, r: number): State {
  const state = new State(undefined, undefined, puzzle);
  for (const piece of puzzle.pieces) {
    const slot = puzzle.slotAt(matVec(ROTATIONS[r], puzzle.slotPos[piece.home]));
    state.occ[slot] = piece.id;
    state.ori[slot] = r;
  }
  return state;
}

function legacyAppearanceAndSolved(puzzle: PuzzleDef) {
  if (puzzle === AXIS_CUBE) {
    return {
      appearance: (st: State) => Array.from(st.occ, (id, s) => id * NUM_ROT + st.ori[s]).join(","),
      solved: (st: State) => puzzle.pieces.every(({ id, home }) => {
        const r = st.ori[0];
        const slot = puzzle.slotAt(matVec(ROTATIONS[r], puzzle.slotPos[home]));
        return st.occ[slot] === id && st.ori[slot] === r;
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

    // Exercise every old appearance on the same slot, including twins and spins.
    const single = new State(undefined, undefined, puzzle);
    for (const { id } of puzzle.pieces) {
      single.occ[0] = id;
      for (let r = 0; r < NUM_ROT; r++) {
        single.ori[0] = r;
        compareKeys(single);
      }
    }

    for (let r = 0; r < NUM_ROT; r++) {
      const rotated = wholeRotation(puzzle, r);
      assert.ok(isSolved(rotated), puzzle.name);
      check(rotated);
      for (let def = 0; def < puzzle.moves.length; def++) {
        for (const amount of amounts) {
          const turned = rotated.clone();
          if (applyTurn(turned, { def, amount })) check(turned);
        }
      }
    }
    const sample = State.solved(puzzle);
    for (let i = 0; i < 1000; i++) {
      const turn: Turn = { def: pick(puzzle.moves.length), amount: amounts[pick(amounts.length)] };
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
  const { orientedAppearance, canonOri } = buildAppearances([piece, twin]);
  const spun = axisRotation(1, 1);
  assert.equal(orientedAppearance[0], orientedAppearance[NUM_ROT]);
  assert.notEqual(orientedAppearance[spun], orientedAppearance[0]);
  assert.notEqual(canonOri[spun], canonOri[0]);
});
