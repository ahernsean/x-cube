// The command-line driver (src/cli/xc.ts), the text views it prints, and the smaller
// engine helpers that the puzzle tests don't reach.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { effect, faceView, isHomeShape, isInShape, isSolved, netView, statusLine } from "../src/core/analyze.ts";
import { all, looksLike, shapeLike } from "../src/core/goals.ts";
import { formatAlg, parseAlg, simplify } from "../src/core/notation.ts";
import { PIECES, NUM_SLOTS, PUZZLES, XCUBE, State, applyTurns } from "../src/core/puzzle.ts";
import { search } from "../src/core/search.ts";
import { decodeState, encodeState, encodeSlots } from "../src/core/serialize.ts";

const after = (alg: string, from = State.solved()) => {
  const st = from.clone();
  assert.ok(applyTurns(st, parseAlg(alg, st.puzzle)).ok);
  return st;
};

/** Runs the CLI; returns its exit status and output. */
const xc = (...args: string[]) => {
  const r = spawnSync(process.execPath, ["src/cli/xc.ts", ...args], { encoding: "utf8" });
  return { status: r.status, out: r.stdout, err: r.stderr };
};

test("cli: show prints the status, flat view and effect of Baum's edge 3-cycle", () => {
  const r = xc("show", "R' S' R b R' S R b'");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^alg: R' S' R b R' S R b' {2}\(8 turns\)$/m);
  assert.match(r.out, /^X shape \| outer turns: r l u\(0\/9\) d\(0\/9\) f b$/m);
  assert.ok(r.out.includes(netView(after("R' S' R b R' S R b'"))), "prints the flat view of the result");
  assert.match(r.out, /^pieces moved: 3$/m);
  assert.equal((r.out.match(/^ {2}cycle: /gm) ?? []).length, 1);
});

test("cli: --puzzle cube3 turns a 3x3x3, reading its own notation", () => {
  const r = xc("show", "Rw U2", "--puzzle", "cube3");
  assert.notEqual(xc("show", "r", "--puzzle", "cube3").status, 0, "the 3x3x3 has no lowercase r");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^alg: Rw U2 {2}\(2 turns\)$/m);
  assert.match(r.out, /^not solved$/m);
  assert.match(r.out, /^ {2}L {6}F {6}R {6}B$/m, "a net of 3 by 3 faces");
  assert.equal(xc("order", "R U", "--puzzle", "cube3").out.trim(), "looks identical to the start after 105 repetitions");
  assert.match(xc("show", "R", "--puzzle", "megaminx").err, /unknown puzzle megaminx/);
});

test("cli: a 3x3x3 code selects the puzzle before reading turns", () => {
  const enc = xc("encode", "Rw E2", "--puzzle", "cube3");
  assert.equal(enc.status, 0);
  const code = enc.out.trim();
  assert.match(code, /^C2:/);
  const restored = xc("show", "2Uw", "--state", code);
  assert.equal(restored.status, 0);
  assert.equal(restored.out, xc("show", "2Uw", "--puzzle", "cube3", "--from", "Rw E2").out);
  assert.match(xc("show", "R", "--state", code, "--puzzle", "xcube").err, /state code is for 3x3x3/);
});

test("cli: steps prints a status line per turn, stopping at a refused turn", () => {
  const r = xc("steps", "R f U");
  assert.equal(r.status, 0, r.err);
  const lines = r.out.trimEnd().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^ {2}1 R {3}not X shape/);
  assert.match(lines[1], /^ {2}2 f {3}BLOCKED: .*6\/9/);
});

test("cli: solve prints steps for the X-Cube and 3x3x3", () => {
  const r = xc("solve", "R2 U r");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^ 1 core +\S/m);
  assert.match(r.out, /\d+ turns in \d+ steps?\n$/);
  assert.match(xc("solve", "").out, /already solved/);

  const cube3 = xc("solve", "R", "--puzzle", "cube3");
  assert.equal(cube3.status, 0, cube3.err);
  assert.match(cube3.out, /cubeTopEdges +R'/);
});

test("cli: solve prints the final center step for the Axis Cube", () => {
  const r = xc("solve", "(U R U R')5", "--puzzle", "axis");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^ 1 cubeFinalCenters /m);
  assert.match(r.out, /Rotate the purple and white center/);
  assert.match(r.out, /20 turns in 1 step/);
});

test("cli: effect says the corner 3-cycle moves 3 pieces and prints no flat view", () => {
  const r = xc("effect", "[R' F' R, b]");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^pieces moved: 3$/m);
  assert.ok(!r.out.includes("    L          F"), "effect has no flat view");
});

test("effect: a center spin counts only when the turned faces look different", () => {
  for (const puzzle of PUZZLES) {
    const solved = State.solved(puzzle);
    const turned = after("U", solved);
    assert.deepEqual(effect(solved, turned).twisted, puzzle.gridFaces ? [] : ["U"], puzzle.name);
    assert.deepEqual(effect(turned, solved).twisted, puzzle.gridFaces ? [] : ["U"], puzzle.name);
  }
});

test("cli: the net and visible face changes use the grid capability", () => {
  for (const puzzle of PUZZLES) {
    const solved = State.solved(puzzle);
    const turned = after("U", solved);
    const report = effect(solved, turned);
    for (const command of ["show", "effect"]) {
      const { status, out, err } = xc(command, "U", "--puzzle", puzzle.id);
      assert.equal(status, 0, err);
      if (puzzle.gridFaces) {
        assert.ok(report.visibleChanges > 0, puzzle.name);
        assert.ok(out.includes(`visible face changes: ${report.visibleChanges}\n`), puzzle.name);
        assert.equal(out.includes(netView(turned)), command === "show", puzzle.name);
      } else {
        assert.equal(report.visibleChanges, 0);
        assert.doesNotMatch(out, /visible face changes|^\s+L\s+F\s+R\s+B$/m);
        assert.match(out, /^  twisted in place: U$/m);
        const pieces = out.match(/^\w+ {2}\w+ {2}orientation \d+ {2}.+$/gm) ?? [];
        assert.equal(pieces.length, command === "show" ? puzzle.numSlots : 0);
        if (command === "show") assert.match(out, /^U {2}U {2}orientation \d+ {2}purple, white$/m);
      }
    }
  }
});

test("cli: order says R U looks like the start again after 105 repetitions, and not before", () => {
  const r = xc("order", "R U");
  assert.equal(r.status, 0, r.err);
  const n = Number(/after (\d+) repetitions/.exec(r.out)?.[1]);
  assert.equal(n, 105);
  const start = State.solved().appearanceKey();
  assert.equal(after(`(R U)${n}`).appearanceKey(), start);
  assert.notEqual(after(`(R U)${n - 1}`).appearanceKey(), start);
});

test("cli: encode, then show --state, matches show --from", () => {
  const enc = xc("encode", "R U");
  assert.equal(enc.status, 0, enc.err);
  const [code, shape] = enc.out.trim().split("\n");
  assert.equal(code, encodeState(after("R U")));
  assert.equal(shape, "(not X shape)");
  const fromState = xc("show", "F", "--state", code);
  const fromSetup = xc("show", "F", "--from", "R U");
  assert.equal(fromState.status, 0, fromState.err);
  assert.equal(fromState.out, fromSetup.out);
});

test("cli: refused setup, unknown command and no command exit with an error", () => {
  const setup = xc("show", "U", "--from", "R f");
  assert.equal(setup.status, 1);
  assert.match(setup.err, /^setup failed: /);
  const unknown = xc("frobnicate", "R");
  assert.equal(unknown.status, 1);
  assert.match(unknown.err, /unknown command frobnicate/);
  const none = xc();
  assert.equal(none.status, 1);
  assert.match(none.err, /^usage: /);
});

test("text views: face rows, the whole net, and the status line", () => {
  const solved = State.solved();
  assert.deepEqual(faceView(solved, 2), [".WWW.", "WWWWW", "WWWWW", "WWWWW", ".WWW."]); // U
  assert.deepEqual(faceView(solved, 4), [".....", "GGGGG", "GGGGG", "GGGGG", "....."]); // F
  const net = netView(solved).split("\n");
  assert.equal(net.length, 18); // U label, 5 rows, L F R B labels, 5 rows, D label, 5 rows
  assert.equal(net.filter((l) => l === "O O O O O  G G G G G  R R R R R  B B B B B").length, 3, "three middle rows of L F R B");
  assert.equal(statusLine(solved), "X shape | SOLVED | outer turns: r l u(0/9) d(0/9) f b");
  assert.equal(statusLine(after("R")), "not X shape | outer turns: r l u(3/9) d(3/9) f(6/9) b(6/9)");
  assert.equal(statusLine(after("x")), "X shape (rotated) | SOLVED | outer turns: r l u d f(0/9) b(0/9)");
});

test("shape: status lines and CLI encoding use the puzzle's shape rule", () => {
  const samples: Record<string, {
    inShape: string;
    code?: string;
    homeLine: string;
    tippedLine: string;
    outLine: string;
    encodeTipped: string;
  }> = {
    xcube: {
      inShape: "U",
      homeLine: "X shape | outer turns: r l u(0/9) d(0/9) f b",
      tippedLine: "X shape (rotated) | outer turns: r l u d f(0/9) b(0/9)",
      outLine: "not X shape | outer turns: r l u(3/9) d(3/9) f(6/9) b(6/9)",
      encodeTipped: "\n(not X shape)",
    },
    cube3: {
      inShape: "U",
      homeLine: "not solved",
      tippedLine: "not solved",
      outLine: "not solved",
      encodeTipped: "",
    },
    axis: {
      inShape: "",
      code: "A2:PXEL HSEZ LDXC EMAC NUAM TJOW", // both opposite corners twisted in place
      homeLine: "Cube shape",
      tippedLine: "Cube shape (rotated)",
      outLine: "not Cube shape",
      encodeTipped: "\n(not Cube shape)",
    },
  };

  for (const puzzle of PUZZLES) {
    const sample = samples[puzzle.id];
    const at = (alg: string, start = State.solved(puzzle)) => {
      const st = start.clone();
      assert.ok(applyTurns(st, parseAlg(alg, puzzle)).ok);
      return st;
    };
    const home = sample.code ? decodeState(sample.code) : at(sample.inShape);
    const tipped = at("x", home);
    const afterR = at("R");
    assert.ok(isHomeShape(home) && isInShape(home) && !isSolved(home), puzzle.name);
    assert.equal(isHomeShape(tipped), !puzzle.shape.changes, puzzle.name);
    assert.ok(isInShape(tipped) && !isSolved(tipped), puzzle.name);
    assert.equal(isInShape(afterR), !puzzle.shape.changes, puzzle.name);
    assert.equal(statusLine(home), sample.homeLine, puzzle.name);
    assert.equal(statusLine(tipped), sample.tippedLine, puzzle.name);
    assert.equal(statusLine(afterR), sample.outLine, puzzle.name);
    const { status, out, err } = xc("encode", "x", "--state", encodeState(home));
    assert.equal(status, 0, err);
    assert.equal(out.trimEnd(), encodeState(tipped) + sample.encodeTipped, puzzle.name);
  }
});

test("notation: simplify merges and cancels neighboring turns of the same move", () => {
  const s = (alg: string) => formatAlg(simplify(parseAlg(alg, XCUBE)), XCUBE);
  assert.equal(s("R R"), "R2");
  assert.equal(s("R R R"), "R'");
  assert.equal(s("R R'"), "");
  assert.equal(s("R U U' R'"), "");
  assert.equal(s("R2 R2 U F"), "U F");
});

test("goals: shapeLike compares only the shape; all needs every goal", () => {
  const solved = State.solved();
  assert.ok(shapeLike(solved)(after("U R2")), "U and R2 keep the X shape");
  assert.ok(!shapeLike(solved)(after("R")));
  assert.ok(all(shapeLike(solved), looksLike(solved))(solved));
  assert.ok(!all(shapeLike(solved), looksLike(solved))(after("U")), "same shape, different look");
});

test("search: every puzzle's default turns are its offered turns without rotations", () => {
  for (const puzzle of PUZZLES) {
    const rotations = puzzle.moves.filter((move) => move.kind === "rotation").map((move) => move.name);
    const offered = puzzle.turnButtons.filter((name) => !rotations.includes(name));
    const actual = new Set<string>();
    // Change the grip so even the X-Cube extensions that start empty can be turned.
    for (const setup of ["", ...rotations]) {
      const start = State.solved(puzzle);
      assert.ok(applyTurns(start, parseAlg(setup, puzzle)).ok);
      const { solutions } = search(start, () => true, {
        maxDepth: 1, extraDepth: 1, maxSolutions: Infinity, amounts: [1],
      });
      const tried = solutions.flat().map((turn) => puzzle.moves[turn.def].name);
      assert.deepEqual(tried, offered.filter((name) => tried.includes(name)), puzzle.name);
      for (const name of tried) actual.add(name);
    }
    assert.deepEqual(actual, new Set(offered), puzzle.name);
  }
});

test("search: stops at its node limit and says the search was incomplete", () => {
  const target = after("R U R' U' F");
  const r = search(State.solved(), looksLike(target), { maxDepth: 6, nodeLimit: 50 });
  assert.equal(r.complete, false);
  assert.deepEqual(r.solutions, []);
  assert.ok(r.nodes <= 51);
});

test("state: appearanceKey makes look-alike twins compare equal, other pieces don't", () => {
  const solved = State.solved();
  const swapped = (kind: string, sameColor: boolean) => {
    const st = solved.clone();
    const [a, b] = PIECES.filter((c) => c.kind === kind && (!sameColor || c.stickers.join() === PIECES.find((x) => x.kind === kind)!.stickers.join()))
      .slice(0, 2)
      .map((c) => st.occ.indexOf(c.id));
    [st.occ[a], st.occ[b]] = [st.occ[b], st.occ[a]];
    return st;
  };
  const twins = swapped("coreCorner", true);
  assert.notEqual(encodeState(twins), encodeState(solved));
  assert.equal(twins.appearanceKey(), solved.appearanceKey());
  assert.notEqual(swapped("outerEdge", false).appearanceKey(), solved.appearanceKey());
});

test("state codes: malformed X1 codes are refused with a reason", () => {
  const good = encodeSlots(State.solved());
  assert.throws(() => decodeState("Y1:" + good.slice(3)), /not an X-Cube state code/);
  assert.throws(() => decodeState(good.slice(0, -2)), /wrong length/);
  assert.throws(() => decodeState(good.slice(0, 3) + "!a" + good.slice(5)), /bad entry at slot 0/);
  assert.throws(() => decodeState(good.slice(0, 3) + good[3] + "z" + good.slice(5)), /bad entry at slot 0/);
  const firstFilled = [...Array(NUM_SLOTS).keys()].find((s) => good[3 + 2 * s] !== ".")!;
  const secondFilled = [...Array(NUM_SLOTS).keys()].find((s) => s > firstFilled && good[3 + 2 * s] !== ".")!;
  const dup = good.slice(0, 3 + 2 * secondFilled) + good.slice(3 + 2 * firstFilled, 5 + 2 * firstFilled) + good.slice(5 + 2 * secondFilled);
  assert.throws(() => decodeState(dup), /appears twice/);
  const missing = good.slice(0, 3 + 2 * firstFilled) + ".." + good.slice(5 + 2 * firstFilled);
  assert.throws(() => decodeState(missing), /state has 61 pieces, expected 62/);
  assert.equal(encodeSlots(decodeState("  " + good + "\n")), good, "surrounding whitespace is ignored");
});
