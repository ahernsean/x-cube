import assert from "node:assert/strict";
import { test } from "node:test";
import { isHomeShape, isInShape, isSolved } from "../src/core/analyze.ts";
import { NUM_ROT, axisRotation } from "../src/core/geometry.ts";
import { parseAlg } from "../src/core/notation.ts";
import { CUBE3, State, TWIST_CUBE, applyTurns, invertTurns } from "../src/core/puzzle.ts";
import { decodeState, encodeState, stateCodePuzzle } from "../src/core/serialize.ts";

const at = (alg: string, puzzle = TWIST_CUBE) => {
  const st = State.solved(puzzle);
  assert.ok(applyTurns(st, parseAlg(alg, puzzle)).ok);
  return st;
};
const colors = (name: string) => TWIST_CUBE.pieces.find((piece) => piece.name === name)!.faces
  .flatMap(({ sticker }) => sticker ? [sticker.color] : []).sort().join("");

test("twist: 26 pieces, with one-color white and yellow centers, two-color side centers and one-color side edges", () => {
  assert.equal(TWIST_CUBE.pieces.length, 26);
  assert.deepEqual(["U", "D", "F", "R", "B", "L"].map(colors), ["W", "Y", "GO", "GR", "BR", "BO"]);
  assert.deepEqual(["FL", "FR", "BR", "BL"].map(colors), ["O", "G", "R", "B"]);
  for (const { name, kind } of TWIST_CUBE.pieces) if (kind === "corner") assert.equal(colors(name).length, 3, name);
});

test("twist: only the side edges' flips and the white and yellow centers' spins can't be seen", () => {
  const looks = new Set<number>();
  let total = 0;
  for (const { id, name } of TWIST_CUBE.pieces) {
    const own = new Set(TWIST_CUBE.orientedAppearance.slice(id * NUM_ROT, (id + 1) * NUM_ROT));
    assert.equal(own.size, /^[FB][LR]$/.test(name) ? 12 : /^[UD]$/.test(name) ? 6 : 24, name);
    for (const look of own) looks.add(look);
    total += own.size;
  }
  assert.equal(looks.size, total, "no two pieces look alike");
});

test("twist: turns match the 3x3x3, and undo exactly", () => {
  const alg = "R U M' F2 S x 2Lw' E D";
  const twist = at(alg), cube3 = at(alg, CUBE3);
  assert.deepEqual(twist.occ, cube3.occ);
  assert.deepEqual(twist.ori, cube3.ori);
  assert.ok(applyTurns(twist, invertTurns(parseAlg(alg, TWIST_CUBE), TWIST_CUBE)).ok);
  assert.ok(twist.equals(at("")));
});

test("twist: a turn of the top, bottom or horizontal middle layer keeps the shape, as a half turn of a side does; a quarter turn of a side doesn't", () => {
  for (const turn of ["", "U", "U2", "D'", "E", "R2", "S2"]) {
    const st = at(turn);
    assert.ok(isInShape(st) && isHomeShape(st), turn);
    assert.equal(isSolved(st), turn === "", turn);
  }
  for (const turn of ["R", "L'", "F", "B", "M", "S"]) assert.ok(!isInShape(at(turn)), turn);
  assert.ok(isInShape(at("y x")) && !isHomeShape(at("x")) && isSolved(at("y x")));
});

test("twist: a turned top center looks solved, and its state code keeps the turn", () => {
  const st = at("(R U R' U)5"); // turns only the top center, a half turn
  const solved = at("");
  assert.deepEqual(st.occ, solved.occ);
  assert.ok(!st.equals(solved));
  assert.equal(st.appearanceKey(), solved.appearanceKey());
  assert.ok(isSolved(st));
  assert.ok(decodeState(encodeState(st)).equals(st));
});

test("twist: state codes select the puzzle, and a typo is refused", () => {
  for (const pos of [at(""), at("R M' U2 z S' B")]) {
    const code = encodeState(pos);
    assert.match(code, /^T2:[A-Z]{4}( [A-Z]{4}){5}$/);
    assert.equal(stateCodePuzzle(code), TWIST_CUBE);
    assert.ok(decodeState(code.toLowerCase().replaceAll(" ", "-")).equals(pos));
    assert.throws(() => decodeState("C2:" + code.slice(3)), /typo/);
    assert.throws(() => decodeState("A2:" + code.slice(3)), /typo/);
    assert.throws(() => decodeState(code.slice(0, -1) + (code.endsWith("A") ? "B" : "A")), /typo/);
  }
  const unturnable = at("");
  unturnable.ori[TWIST_CUBE.slotAt([0, 1, 0])] = axisRotation(1, 1);
  assert.match(encodeState(unturnable), /^T1:/);
  assert.ok(decodeState(encodeState(unturnable)).equals(unturnable));
});
