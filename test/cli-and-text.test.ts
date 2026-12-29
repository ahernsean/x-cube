// The command-line driver (src/cli/xc.ts), the text views it prints, and the smaller
// engine helpers that the puzzle tests don't reach.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { effect, faceView, isHomeShape, isInShape, isSolved, netView, statusLine } from "../src/core/analyze.ts";
import { all, looksLike, shapeLike } from "../src/core/goals.ts";
import { formatAlg, parseAlg, simplify } from "../src/core/notation.ts";
import { PUZZLES, XCUBE, CUBE3, AXIS_CUBE, TWIST_CUBE, PYRAMINX, State, applyTurns } from "../src/core/puzzle.ts";
import { METHODS } from "../src/core/solve.ts";
import { search } from "../src/core/search.ts";
import { decodeState, encodeState, encodeSlots } from "../src/core/serialize.ts";

const after = (alg: string, from = State.solved(XCUBE)) => {
  const st = from.clone();
  assert.ok(applyTurns(st, parseAlg(alg, st.puzzle)).ok);
  return st;
};

/** Runs the CLI; returns its exit status and output. */
const xc = (...args: string[]) => {
  const r = spawnSync(process.execPath, ["src/cli/xc.ts", ...args], { encoding: "utf8" });
  return { status: r.status, out: r.stdout, err: r.stderr };
};

test("effect: a center spin counts only when the turned faces look different", () => {
  const expected = new Map([[XCUBE, []], [CUBE3, []], [AXIS_CUBE, ["U"]], [TWIST_CUBE, []], [PYRAMINX, ["U.tip", "U.axial"]]]);
  for (const puzzle of PUZZLES) {
    assert.ok(expected.has(puzzle), `${puzzle.name}: add its expected twists`);
    const solved = State.solved(puzzle);
    const turned = after("U", solved);
    assert.deepEqual(effect(solved, turned).twisted, expected.get(puzzle), puzzle.name);
    assert.deepEqual(effect(turned, solved).twisted, expected.get(puzzle), puzzle.name);
  }
});

test("cli: all commands return JSON for all puzzles", () => {
  for (const puzzle of PUZZLES) for (const command of ["show", "steps", "effect", "order", "encode", "solve"]) {
    const r = xc(command, "U", "--puzzle", puzzle.id);
    if (command === "solve" && !METHODS.has(puzzle)) { assert.equal(r.status, 1); assert.equal(JSON.parse(r.out).ok, false); continue; }
    assert.equal(r.status, 0, r.err);
    const v = JSON.parse(r.out);
    assert.equal(v.ok, true); assert.equal(v.puzzle, puzzle.id); assert.equal(v.command, command);
    if (command === "show" || command === "effect") {
      assert.equal("visibleChanges" in v, !!puzzle.gridFaces);
      assert.equal("shapeSame" in v, !!puzzle.gridFaces);
      assert.equal("net" in v, !!puzzle.gridFaces && command === "show");
      if (command === "show") assert.equal(v.pieces.length, puzzle.numSlots);
    }
  }
});

test("cli: status identifies the shape and whether it is present", () => {
  const show = (alg: string, puzzle = "xcube") => JSON.parse(xc("show", alg, "--puzzle", puzzle).out).status;
  assert.equal(show("R").shape, "X shape");
  assert.equal(show("R").inShape, false);
  assert.equal(show("U").inShape, true);
  assert.equal(show("x").inShape, true);
  assert.equal(show("x").tipped, true);
  assert.equal("shape" in show("R", "cube3"), false);
  assert.equal(show("R", "axis").shape, "Cube shape");
  assert.equal(show("R", "axis").inShape, false);
});

test("cli: outer turn availability includes filled and total slots", () => {
  const status = JSON.parse(xc("show", "R", "--puzzle", "xcube").out).status;
  assert.deepEqual(status.outerTurns, {
    r: { pieces: 9, of: 9, allowed: true }, l: { pieces: 9, of: 9, allowed: true },
    u: { pieces: 3, of: 9, allowed: false }, d: { pieces: 3, of: 9, allowed: false },
    f: { pieces: 6, of: 9, allowed: false }, b: { pieces: 6, of: 9, allowed: false },
  });
  assert.equal("outerTurns" in JSON.parse(xc("show", "R", "--puzzle", "cube3").out).status, false);
});

test("cli: cycles, notation, steps, order and solve", () => {
  const show = JSON.parse(xc("show", "R' S' R b R' S R b'", "--puzzle", "xcube").out);
  assert.equal(show.moved.length, 3); assert.equal(show.cycles.length, 1);
  assert.equal(JSON.parse(xc("effect", "[R' F' R, b]", "--puzzle", "xcube").out).moved.length, 3);
  assert.equal(JSON.parse(xc("show", "Rw U2", "--puzzle", "cube3").out).alg, "Rw U2");
  assert.equal(JSON.parse(xc("order", "R U", "--puzzle", "cube3").out).repetitions, 105);
  const steps = JSON.parse(xc("steps", "R f U", "--puzzle", "xcube").out).steps;
  assert.equal(steps.length, 2); assert.equal(steps[1].ok, false);
  assert.match(steps[1].error, /^turn 2 \(f\): .*6\/9/);
  for (const puzzle of METHODS.keys()) {
    assert.ok(JSON.parse(xc("solve", "R", "--puzzle", puzzle.id).out).steps.length);
    assert.equal(JSON.parse(xc("solve", "", "--puzzle", puzzle.id).out).solved, true, puzzle.name);
  }
});

test("cli: codes select puzzles and invalid inputs fail on stdout", () => {
  const code = JSON.parse(xc("encode", "Rw E2", "--puzzle", "cube3").out).code;
  assert.equal(JSON.parse(xc("show", "2Uw", "--state", code).out).puzzle, "cube3");
  for (const args of [["show", "R", "--puzzle", "bad"], ["show", "bad", "--puzzle", "xcube"], ["show", "R", "--state", code, "--puzzle", "axis"], ["show", "U", "--from", "R f", "--puzzle", "xcube"]]) {
    const r = xc(...args); assert.equal(r.status, 1); assert.equal(r.err, ""); assert.equal(JSON.parse(r.out).ok, false);
  }
});

test("cli: turns are read and named in the hold they start in, point down included", () => {
  const over = State.solved(PYRAMINX);
  applyTurns(over, parseAlg("z2", PYRAMINX));
  const code = encodeState(over);
  // Point down, D turns the bottom point, the one U turns point up.
  const expected = over.clone();
  applyTurns(expected, parseAlg("D", PYRAMINX, true));
  const shown = JSON.parse(xc("show", "D", "--state", code).out);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.alg, "D");
  const turned = JSON.parse(xc("encode", "D", "--state", code).out);
  assert.equal(turned.code, encodeState(expected));
  // A setup that turns the puzzle over leaves the turns after it point down.
  const fromSolved = JSON.parse(xc("encode", "D", "--from", "z2", "--puzzle", "pyraminx").out);
  assert.equal(fromSolved.code, encodeState(expected));
  assert.deepEqual(JSON.parse(xc("steps", "D z2 U", "--state", code).out).steps.map((s: { name: string }) => s.name), ["D", "z2", "U"]);
});

test("cli: a command without a puzzle or a state code is refused, not guessed", () => {
  for (const command of ["show", "steps", "effect", "order", "encode", "solve"]) {
    const r = xc(command, "R"); assert.equal(r.status, 1);
    assert.match(JSON.parse(r.out).error, /name the puzzle with --puzzle xcube\|cube3\|axis/);
  }
});

test("cli: skill examples and shared symlink work", () => {
  const path = ".agents/skills/puzzle-analysis/SKILL.md";
  const skill = readFileSync(path, "utf8");
  assert.match(skill, /^---\nname: puzzle-analysis\ndescription: .+\n---/);
  assert.ok(lstatSync(".claude/skills").isSymbolicLink());
  assert.equal(realpathSync(".claude/skills"), realpathSync(".agents/skills"));
  const commands = [...skill.matchAll(/^node src\/cli\/xc\.ts (.+)$/gm)];
  assert.ok(commands.length);
  for (const [, args] of commands) {
    const r = spawnSync("sh", ["-c", `node src/cli/xc.ts ${args}`], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).ok, true);
  }
  const script = /```ts\n([\s\S]*?)```/.exec(skill)![1];
  const r = spawnSync(process.execPath, ["--input-type=module-typescript", "-e", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("text views: face rows, the whole net, and the status line", () => {
  const solved = State.solved(XCUBE);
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
    pyraminx: {inShape: "U", homeLine: "not solved", tippedLine: "not solved", outLine: "not solved", encodeTipped: ""},
    axis: {
      inShape: "",
      code: "A2:PXEL HSEZ LDXC EMAC NUAM TJOW", // both opposite corners twisted in place
      homeLine: "Cube shape",
      tippedLine: "Cube shape (rotated)",
      outLine: "not Cube shape",
      encodeTipped: "\n(not Cube shape)",
    },
    twist: {
      inShape: "U2", // a half turn of the top layer keeps the outline
      homeLine: "Twist shape",
      tippedLine: "Twist shape (rotated)",
      outLine: "not Twist shape",
      encodeTipped: "\n(not Twist shape)",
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
    const rotation = puzzle.moves.find(m => m.kind === "rotation")?.name ?? "";
    const tipped = at(rotation, home);
    const afterR = at("R");
    assert.ok(isHomeShape(home) && isInShape(home) && !isSolved(home), puzzle.name);
    assert.equal(isHomeShape(tipped), !puzzle.shape.changes, puzzle.name);
    assert.ok(isInShape(tipped) && !isSolved(tipped), puzzle.name);
    assert.equal(isInShape(afterR), !puzzle.shape.changes, puzzle.name);
    assert.equal(statusLine(home), sample.homeLine, puzzle.name);
    assert.equal(statusLine(tipped), sample.tippedLine, puzzle.name);
    assert.equal(statusLine(afterR), sample.outLine, puzzle.name);
    const { status, out, err } = xc("encode", rotation, "--state", encodeState(home));
    assert.equal(status, 0, err);
    assert.equal(JSON.parse(out).code, encodeState(tipped), puzzle.name);
    if (puzzle.shape.changes) assert.equal(JSON.parse(out).homeShape, isHomeShape(tipped));
  }
});

test("notation: simplify merges and cancels neighboring turns of the same move", () => {
  const s = (alg: string) => formatAlg(simplify(parseAlg(alg, XCUBE), XCUBE), XCUBE);
  assert.equal(s("R R"), "R2");
  assert.equal(s("R R R"), "R'");
  assert.equal(s("R R'"), "");
  assert.equal(s("R U U' R'"), "");
  assert.equal(s("R2 R2 U F"), "U F");
});

test("goals: shapeLike compares only the shape; all needs every goal", () => {
  const solved = State.solved(XCUBE);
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
  const r = search(State.solved(XCUBE), looksLike(target), { maxDepth: 6, nodeLimit: 50 });
  assert.equal(r.complete, false);
  assert.deepEqual(r.solutions, []);
  assert.ok(r.nodes <= 51);
});

test("state: appearanceKey makes look-alike twins compare equal, other pieces don't", () => {
  const solved = State.solved(XCUBE);
  const swapped = (kind: string, sameColor: boolean) => {
    const st = solved.clone();
    const [a, b] = XCUBE.pieces.filter((c) => c.kind === kind && (!sameColor || c.stickers.join() === XCUBE.pieces.find((x) => x.kind === kind)!.stickers.join()))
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
  const good = encodeSlots(State.solved(XCUBE));
  assert.throws(() => decodeState("Y1:" + good.slice(3)), /starts with its puzzle/);
  assert.throws(() => decodeState(good.slice(0, -2)), /wrong length/);
  assert.throws(() => decodeState(good.slice(0, 3) + "!a" + good.slice(5)), /bad entry at slot 0/);
  assert.throws(() => decodeState(good.slice(0, 3) + good[3] + "z" + good.slice(5)), /bad entry at slot 0/);
  const firstFilled = [...Array(XCUBE.numSlots).keys()].find((s) => good[3 + 2 * s] !== ".")!;
  const secondFilled = [...Array(XCUBE.numSlots).keys()].find((s) => s > firstFilled && good[3 + 2 * s] !== ".")!;
  const dup = good.slice(0, 3 + 2 * secondFilled) + good.slice(3 + 2 * firstFilled, 5 + 2 * firstFilled) + good.slice(5 + 2 * secondFilled);
  assert.throws(() => decodeState(dup), /appears twice/);
  const missing = good.slice(0, 3 + 2 * firstFilled) + ".." + good.slice(5 + 2 * firstFilled);
  assert.throws(() => decodeState(missing), /state has 61 pieces, expected 62/);
  assert.equal(encodeSlots(decodeState("  " + good + "\n")), good, "surrounding whitespace is ignored");
});
