import assert from "node:assert/strict";
import { test } from "node:test";
import { isHomeShape, isInShape, isSolved } from "../src/core/analyze.ts";
import { AXIS_SHELL_NORMALS, axisPieceFaces } from "../src/core/axis-cube.ts";
import { axisRotation } from "../src/core/geometry.ts";
import { parseAlg } from "../src/core/notation.ts";
import { cross, dot, subtract } from "../src/core/polyhedron.ts";
import { AXIS_CUBE, CUBE3, State, applyTurns, invertTurns } from "../src/core/puzzle.ts";
import { decodeState, encodeState, stateCodePuzzle } from "../src/core/serialize.ts";

const at = (alg: string, puzzle = AXIS_CUBE) => {
  const st = State.solved(puzzle);
  assert.ok(applyTurns(st, parseAlg(alg, puzzle)).ok);
  return st;
};

test("puzzle: shape comparisons use slot symmetries", () => {
  const restricted = { ...AXIS_CUBE, symmetries: [0] };
  assert.ok(isInShape(at("", restricted)));
  assert.ok(isInShape(at("x", AXIS_CUBE)));
  assert.equal(isInShape(at("x", restricted)), false);
});

test("axis: the shell and cuts make 26 pieces with 42 stickers", () => {
  const counts = { corner: [] as number[], edge: [] as number[], center: [] as number[] };
  const faceAreas: number[][] = Array.from({ length: 6 }, () => []);
  const threeColorCorners: { slot: readonly number[]; colors: string }[] = [];
  const centers: string[] = [];
  for (const { kind, home, faces } of AXIS_CUBE.pieces) {
    const slot = AXIS_CUBE.slotPos[home];
    const colored = faces.flatMap(({ sticker }) => sticker ? [sticker.color] : []);
    counts[kind].push(colored.length);
    if (kind === "center") centers.push(colored.sort().join(""));
    const threeColorCorner = kind === "corner" && colored.length === 3;
    if (threeColorCorner) threeColorCorners.push({ slot, colors: colored.sort().join("") });
    const inset = 0.086;
    const shellGap = 0.008;
    const plastic = axisPieceFaces(slot, shellGap, inset);
    assert.deepEqual(plastic.flatMap(({ sticker }) => sticker ? [sticker.color] : []).sort(), colored.sort());
    for (const face of plastic) for (const v of face.vertices) {
      const p = [v[0] + slot[0], v[1] + slot[1], v[2] + slot[2]] as const;
      assert.ok(AXIS_SHELL_NORMALS.every((n) => dot(n, p) + inset <= 1.5 + 1e-8));
      assert.ok(v.every((x, d) => (slot[d] > 0 || x + inset <= 0.5 - shellGap + 1e-8) &&
        (slot[d] < 0 || x - inset >= -0.5 + shellGap - 1e-8)));
    }
    for (const { normal, vertices, sticker } of faces) {
      for (const v of vertices) {
        const p = [v[0] + slot[0], v[1] + slot[1], v[2] + slot[2]] as const;
        assert.ok(AXIS_SHELL_NORMALS.every((n) => dot(n, p) <= 1.5 + 1e-8));
        assert.ok(v.every((axis, d) => (slot[d] > 0 || axis <= 0.5 + 1e-8) && (slot[d] < 0 || axis >= -0.5 - 1e-8)));
      }
      let faceArea = 0;
      for (let i = 1; i < vertices.length - 1; i++) {
        const area = dot(cross(subtract(vertices[i], vertices[0]), subtract(vertices[i + 1], vertices[0])), normal) / 2;
        assert.ok(area > 1e-8);
        faceArea += area;
      }
      if (sticker) {
        faceAreas[sticker.index].push(faceArea);
        if (threeColorCorner) assert.ok(Math.abs(faceArea - (3 * 9) / 24) < 1e-8);
      }
    }
  }
  assert.deepEqual(counts.corner.sort(), [1, 1, 1, 1, 1, 1, 3, 3]);
  assert.deepEqual(counts.edge.sort(), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual(counts.center, [2, 2, 2, 2, 2, 2]);
  assert.deepEqual(centers.sort(), ["BR", "BY", "GP", "GW", "PW", "RY"]);
  assert.deepEqual(threeColorCorners, [
    { slot: [-1, -1, -1], colors: "BRY" },
    { slot: [1, 1, 1], colors: "GPW" },
  ]);
  // Each face has area 9. Its seven stickers divide it in these proportions.
  const twentyFourths = [2, 2, 3, 4, 4, 4, 5];
  for (const [face, areas] of faceAreas.entries()) {
    assert.equal(areas.length, twentyFourths.length, `shell face ${face}`);
    areas.sort((a, b) => a - b);
    for (const [i, share] of twentyFourths.entries()) {
      const expected = (share * 9) / 24;
      assert.ok(Math.abs(areas[i] - expected) < 1e-8, `shell face ${face}, sticker ${i}: ${areas[i]}, expected ${expected}`);
    }
  }
});

test("axis: turns match the 3x3x3, change the shape and undo exactly", () => {
  const home = at("");
  assert.ok(isHomeShape(home) && isSolved(home));
  assert.ok(isInShape(at("x y")) && isSolved(at("x y")));
  assert.ok(!isHomeShape(at("x")));
  for (const turn of ["R", "L", "U", "D", "F", "B", "M", "E", "S"]) {
    const st = at(turn);
    assert.ok(!isInShape(st) && !isSolved(st), turn);
  }
  const alg = "R U M' F2 S x 2Lw' E D";
  const axis = at(alg), cube3 = at(alg, CUBE3);
  assert.deepEqual(axis.occ, cube3.occ);
  assert.deepEqual(axis.ori, cube3.ori);
  assert.ok(applyTurns(axis, invertTurns(parseAlg(alg, AXIS_CUBE), AXIS_CUBE)).ok);
  assert.ok(axis.equals(home));
});

test("axis: state codes select the puzzle and keep center orientation", () => {
  const st = at("M E M' U2 M E' M' U2"); // both centers turn in place
  const solved = at("");
  assert.deepEqual(st.occ, solved.occ);
  assert.notEqual(st.appearanceKey(), solved.appearanceKey());
  assert.ok(!isSolved(st));
  for (const pos of [solved, st, at("R M' U2 z S' B")]) {
    const code = encodeState(pos);
    assert.match(code, /^A2:[A-Z]{4}( [A-Z]{4}){5}$/);
    assert.equal(stateCodePuzzle(code), AXIS_CUBE);
    assert.ok(decodeState(code.toLowerCase().replaceAll(" ", "-")).equals(pos));
    assert.throws(() => decodeState("C2:" + code.slice(3)), /typo/);
    assert.throws(() => decodeState(code.slice(0, -1) + (code.endsWith("A") ? "B" : "A")), /typo/);
  }
  const unturnable = solved.clone();
  unturnable.ori[AXIS_CUBE.slotAt([0, 1, 0])] = axisRotation(1, 1);
  assert.match(encodeState(unturnable), /^A1:/);
  assert.ok(decodeState(encodeState(unturnable)).equals(unturnable));
});
