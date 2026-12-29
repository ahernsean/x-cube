// Every algorithm the Lab lists (src/core/algorithms.ts) does what it says from its position.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CENTER_ALGORITHMS, CUBE3_ALGORITHMS, KNOWN_ALGORITHMS, PYRAMINX_ALGORITHMS, PYRAMINX_INSERTIONS } from "../src/core/algorithms.ts";
import { effect, faceView, isHomeX, isSolved } from "../src/core/analyze.ts";
import { parseAlg } from "../src/core/notation.ts";
import { XCUBE, AXIS_CUBE, PYRAMINX, State, applyTurns } from "../src/core/puzzle.ts";

const WHITE_TOP = [".WWW.", "WWWWW", "WWWWW", "WWWWW", ".WWW."];

test("pyraminx solve: last-layer algorithms cycle three edges or turn two in place", () => {
  for (const [i, a] of PYRAMINX_ALGORITHMS.entries()) {
    const solved = State.solved(PYRAMINX), end = solved.clone();
    assert.ok(applyTurns(end, parseAlg(a.alg, PYRAMINX)).ok);
    const change = effect(solved, end);
    if (i < 2) {
      assert.deepEqual(change.structuredCycles.map((cycle) => cycle.slots),
        [i === 0 ? ["UB", "UR", "UL"] : ["UB", "UL", "UR"]]);
      assert.deepEqual(change.twisted, []);
    } else {
      assert.deepEqual(change.moved, []);
      assert.deepEqual([...change.twisted].sort(), ["UL", "UR"]);
    }
    const practice = a.start();
    assert.ok(applyTurns(practice, parseAlg(a.alg, PYRAMINX)).ok);
    assert.ok(isSolved(practice));
  }
});

test("pyraminx solve: insertion algorithms put the named edge in the first layer", () => {
  for (const [i, a] of PYRAMINX_INSERTIONS.entries()) {
    const start = State.solved(PYRAMINX), end = start.clone();
    applyTurns(end, parseAlg(a.alg, PYRAMINX));
    const changes = effect(start, end);
    assert.deepEqual(changes.structuredCycles.map(({ slots }) => [...slots].sort()),
      [i === 0 ? ["BL", "UL", "UR"] : ["BR", "UL", "UR"]]);
    assert.ok(changes.moved.some(({ from, to }) => from === (i === 0 ? "UR" : "UL") && to === (i === 0 ? "BL" : "BR")));
    assert.deepEqual(changes.twisted, []);
    const practice = a.start();
    applyTurns(practice, parseAlg(a.alg, PYRAMINX));
    assert.ok(isSolved(practice));
  }
});

for (const a of KNOWN_ALGORITHMS) {
  test(`algorithms: "${a.name}", ${a.alg}, gives ${a.result}`, () => {
    const start = a.start();
    const st = start.clone();
    const r = applyTurns(st, parseAlg(a.alg, st.puzzle));
    assert.ok(r.ok, r.error ?? "");
    assert.ok(isHomeX(st), "ends in the X shape, white up");
    if (a.result === "x-shape") assert.ok(!isHomeX(start), "starts out of shape");
    if (a.result === "x-shape, white top kept") {
      assert.ok(!isHomeX(start), "starts out of shape");
      assert.deepEqual(faceView(start, 2), WHITE_TOP, "starts with the white top solved");
      assert.deepEqual(faceView(st, 2), WHITE_TOP, "keeps it");
    }
    if (a.result === "3-cycle") {
      const e = effect(start, st);
      assert.equal(e.moved.length, 3);
      assert.equal(e.cycles.length, 1);
    }
  });
}

test("algorithms: the corner 3-cycle moves X-face corners, the edge 3-cycle outer edges", () => {
  const kinds = (id: string) => {
    const a = KNOWN_ALGORITHMS.find((k) => k.id === id)!;
    const st = a.start().clone();
    applyTurns(st, parseAlg(a.alg, st.puzzle));
    return [...new Set(effect(a.start(), st).moved.map((m) => XCUBE.pieces[m.id].kind))];
  };
  assert.deepEqual(kinds("baum-corner"), ["outerCorner"]);
  assert.deepEqual(kinds("baum-edge"), ["outerEdge"]);
});

for (const a of Object.values(CUBE3_ALGORITHMS)) {
  test(`algorithms: the 3x3x3 ${a.name} solves its practice position`, () => {
    const st = a.start();
    assert.ok(!isSolved(st));
    assert.ok(applyTurns(st, parseAlg(a.alg, st.puzzle)).ok);
    assert.ok(isSolved(st));
  });
}

// These face turns specify the exact center rotations from solved.
const centerTurns = ["U' L", "U2 L2", "U L'", "U' R", "U2"];
for (const [i, a] of CENTER_ALGORITHMS.entries()) {
  test(`algorithms: Axis Cube ${a.alg} turns just the named centers`, () => {
    const solved = State.solved(AXIS_CUBE);
    const spun = solved.clone();
    const target = solved.clone();
    const faceTurns = solved.clone();
    assert.ok(applyTurns(faceTurns, parseAlg(centerTurns[i], AXIS_CUBE)).ok);
    for (const { home, kind } of AXIS_CUBE.pieces) if (kind === "center") target.ori[home] = faceTurns.ori[home];
    assert.ok(applyTurns(spun, parseAlg(a.alg, AXIS_CUBE)).ok);
    assert.ok(spun.equals(target));
    assert.ok(!isSolved(spun));
    const practice = a.start();
    assert.ok(!isSolved(practice));
    assert.ok(applyTurns(practice, parseAlg(a.alg, AXIS_CUBE)).ok);
    assert.ok(practice.equals(solved), "every center is upright after the practice algorithm");
  });
}
