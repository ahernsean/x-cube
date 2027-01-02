import { test } from "node:test";
import assert from "node:assert/strict";
import { AXIS_CUBE, CUBE3, PYRAMINX, PUZZLES, TWIST_CUBE, XCUBE, State, applyTurn, type PuzzleDef, type Turn } from "../src/core/puzzle.ts";
import { DIRS, ROTATIONS, matVec } from "../src/core/geometry.ts";
import { parseAlg } from "../src/core/notation.ts";
import { METHODS, solveSteps } from "../src/core/solve.ts";
import { answerOf, answersTo, bestQuestion, canBeEmpty, centerChoices, centerColor, centerOrientationChoices, heldSide, isTiltedQuestion, nearestSide, endCandidates, findAsHeld, heldAs, holdAs, holdByCenters, holdOf, inHeldView, overBefore, narrow, questionDirection, questionSide, shapeChoices, sideCenterColors, slipCandidates, twoSlipCandidates, twoSlips, wayBack } from "../src/core/lost.ts";

const random = (seed: number) => (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >>> 12) % n);
const UP = 2, FRONT = 4;

test("lost: center pictures come from the puzzle even without Edit puzzle", () => {
  for (const [puzzle, top, front] of [[AXIS_CUBE, 4, 4], [TWIST_CUBE, 1, 4]] as const) {
    const st = State.solved(puzzle);
    assert.equal(centerOrientationChoices(st, puzzle.slotAt(DIRS[UP])).length, top);
    assert.equal(centerOrientationChoices(st, puzzle.slotAt(DIRS[FRONT])).length, front);
  }
  const twist = State.solved(TWIST_CUBE);
  assert.equal(centerOrientationChoices(twist, TWIST_CUBE.slotAt(DIRS[3])).length, 1,
    "yellow's turn is unseen too");
});
/** A random turn of any move, by any amount short of a whole turn. */
const randomTurn = (puzzle: PuzzleDef, rnd: (n: number) => number): Turn => {
  const def = rnd(puzzle.moves.length);
  return { def, amount: (1 + rnd(Math.max(1, puzzle.moves[def].order - 1))) as 1 | 2 | 3 };
};
/** Some way of holding the puzzle: on the cubes one of four fixed ones, else one of its symmetries. */
const someHold = (puzzle: PuzzleDef, rnd: (n: number) => number): Turn[] => {
  const k = rnd(4);
  try {
    return parseAlg(["", "y", "x2", "z y'"][k], puzzle);
  } catch {
    return [...puzzle.symmetryTurns[k * Math.floor(puzzle.symmetryTurns.length / 4)].turns];
  }
};

test("lost: landmarks and questions follow the puzzle's faces", () => {
  const cube = { first: "W", all: ["W", "Y", "G", "B", "R", "O"], next: ["G", "B", "R", "O"] };
  const expected = new Map([
    [XCUBE, cube], [CUBE3, cube],
    [AXIS_CUBE, { first: "PW", all: ["GP", "BR", "PW", "RY", "GW", "BY"], next: ["GP", "BR", "GW", "BY"] }],
    [TWIST_CUBE, { first: "W", all: ["GR", "BO", "W", "Y", "GO", "BR"], next: ["GR", "BO", "GO", "BR"] }],
    [PYRAMINX, { first: "Y", all: ["Y", "G", "R", "B"], next: ["G", "R", "B"] }],
  ]);
  for (const puzzle of PUZZLES) {
    const want = expected.get(puzzle);
    assert.ok(want, `${puzzle.name}: add its expected landmark choices`);
    const st = State.solved(puzzle);
    const landmark = puzzle.landmark(st, puzzle.grips[0].directions[0].direction)!;
    const slot = landmark.slot;
    const face = landmark.piece.faces.findIndex(f => f.sticker);
    const f = landmark.piece.faces[face];
    assert.equal(answerOf(st, { kind: "color", slot, face, normal: f.normal }), f.sticker!.color);
    assert.equal(centerColor(st, puzzle.grips[0].directions[0].direction), want.first, puzzle.name);
    assert.deepEqual(centerChoices(puzzle), want.all, puzzle.name);
    assert.deepEqual(centerChoices(puzzle, want.first), want.next, puzzle.name);
    assert.equal(puzzle.slotPos.some((_, s) => canBeEmpty(puzzle, s)), puzzle.moves.some((m) => !!m.needsFull));
  }
  assert.equal(nearestSide(XCUBE, [2 / 3, 2 / 3, -1 / 3]), 0, "equal components use direction order");
});

test("lost: reordering landmarks keeps the interview questions and their center colors", () => {
  const order = [4, 2, 5, 0, 3, 1];
  const reordered: typeof XCUBE = {
    ...XCUBE,
    landmarkDirs: order.map((side) => DIRS[side]),
    landmark: (st, landmarkIndex) => XCUBE.landmark(st, order[landmarkIndex]),
    grips: XCUBE.grips.map(({ directions: [up, front, ...rest] }) => ({
      directions: [
        { ...up, direction: order.indexOf(up.direction) },
        { ...front, direction: order.indexOf(front.direction) },
        ...rest.map((grip) => ({ ...grip, direction: order.indexOf(grip.direction) })),
      ],
    })),
  };

  function interview(puzzle: PuzzleDef) {
    const all = slipCandidates(State.solved(puzzle), parseAlg("R U F", puzzle));
    const truth = all.find((candidate) => candidate.at === 2 && candidate.slip === "skipped")!;
    const [upGrip, frontGrip] = puzzle.grips[0].directions;
    const up = centerColor(truth.state, upGrip.direction)!;
    const front = centerColor(truth.state, frontGrip.direction)!;
    const expected = holdAs([all[0]], up, front)[0].state;
    let candidates = holdAs(all, up, front);
    let previous = null;
    const questions = [];
    while (candidates.length > 1) {
      const question = bestQuestion(candidates, "whole-piece", previous);
      assert.ok(question);
      const side = questionSide(puzzle, question);
      const colors = sideCenterColors(expected, side);
      const answer = answerOf(truth.state, question)!;
      assert.ok(colors.length, "the question names the center on its side");
      questions.push({ question, side: puzzle.landmarkDirs[side], colors, answer });
      candidates = narrow(candidates, question, answer);
      previous = question;
    }
    assert.equal(candidates[0].state.appearanceKey(), truth.state.appearanceKey());
    assert.ok(questions.length > 0);
    return { up, front, choices: [centerChoices(puzzle), centerChoices(puzzle, up)], questions };
  }

  assert.deepEqual(interview(reordered), interview(XCUBE));
});

test("lost: a shape question uses a unit direction even for a non-unit landmark", () => {
  const puzzle: typeof XCUBE = { ...XCUBE, landmarkDirs: [[1, 1, 1], [0, 2, 0]] };
  const diagonal = questionDirection(puzzle, { kind: "shape", slot: 0, direction: puzzle.landmarkDirs[0] });
  assert.ok(diagonal.every((component) => Math.abs(component - 1 / Math.sqrt(3)) < 1e-8));
  assert.deepEqual(questionDirection(puzzle, { kind: "shape", slot: 0, direction: puzzle.landmarkDirs[1] }), DIRS[2]);
});

test("lost: matching a hold uses only the puzzle's symmetries", () => {
  const puzzle = { ...XCUBE, symmetries: [0] };
  const home = State.solved(puzzle);
  assert.deepEqual(centerChoices(puzzle), ["W"]);
  assert.deepEqual(centerChoices(puzzle, "W"), ["G"]);
  const candidate = slipCandidates(home, [])[0];
  const turned = home.clone();
  assert.ok(applyTurn(turned, parseAlg("y", puzzle)[0]));
  assert.ok(findAsHeld([candidate], home));
  assert.equal(findAsHeld([candidate], turned), undefined);
});

test("lost: a turned center with the same colors is a choice of shapes", () => {
  const start = State.solved(AXIS_CUBE);
  const same = slipCandidates(start, [])[0];
  const turned = start.clone();
  const slot = AXIS_CUBE.slotAt([1, 0, 0]);
  const r = parseAlg("R", AXIS_CUBE)[0];
  const after = start.clone();
  assert.ok(applyTurn(after, r));
  turned.ori[slot] = after.ori[slot];
  assert.equal(centerColor(start, 0), centerColor(turned, 0));
  const cands = [same, { ...same, state: turned }];
  const q = bestQuestion(cands);
  assert.ok(q?.kind === "shape");
  assert.equal(q.slot, slot);
  assert.equal(answersTo(cands, q).length, 2);
  assert.equal(shapeChoices(cands, slot).size, 2);
  assert.deepEqual(narrow(cands, q, answerOf(turned, q)!), [cands[1]]);
});

test("lost: a nearby spot wins when its question splits the candidates as well", () => {
  const start = State.solved(AXIS_CUBE);
  const candidate = slipCandidates(start, [])[0];
  const nearby = AXIS_CUBE.slotAt([-1, -1, -1]);
  const far = AXIS_CUBE.slotAt([1, 1, 1]);
  const cornerTwist = (slot: number) => ROTATIONS.findIndex((m, i) =>
    i > 0 && AXIS_CUBE.slotAt(matVec(m, AXIS_CUBE.slotPos[slot])) === slot);
  const cands = [0, cornerTwist(nearby)].flatMap((n) => [0, cornerTwist(far)].map((f) => {
    const state = start.clone();
    state.ori[nearby] = n;
    state.ori[far] = f;
    return { ...candidate, state };
  }));
  assert.equal(bestQuestion(cands)?.slot, far);
  const q = bestQuestion(cands, "whole-piece", { kind: "shape", slot: nearby, direction: DIRS[3] });
  assert.ok(q);
  assert.equal(q.slot, nearby);
  assert.equal(narrow(cands, q, answerOf(start, q)!).length, 2);
});

test("lost: the candidates are the right result and every single slip, each look once", () => {
  const start = State.solved(XCUBE);
  const cands = slipCandidates(start, parseAlg("R U R'", start.puzzle));
  assert.equal(cands[0].slip, "none");
  const keys = cands.map((c) => c.state.appearanceKey());
  assert.equal(new Set(keys).size, keys.length, "no two candidates look the same");
  // R' made as R: R U R.
  const wrongWay = State.solved(XCUBE);
  for (const t of parseAlg("R U R", wrongWay.puzzle)) applyTurn(wrongWay, t);
  assert.ok(keys.includes(wrongWay.appearanceKey()), "a turn made the other way is a candidate");
  // U left out:
  const skipped = State.solved(XCUBE);
  for (const t of parseAlg("R R'", skipped.puzzle)) applyTurn(skipped, t);
  assert.ok(keys.includes(skipped.appearanceKey()), "a turn left out is a candidate");
  const layer = State.solved(XCUBE);
  for (const t of parseAlg("r U R'", layer.puzzle)) applyTurn(layer, t);
  assert.ok(keys.includes(layer.appearanceKey()), "an outer turn for an inner one is a candidate");
});

test("lost: from the centers and a few stickers the interview finds the slip, and its way back returns to the start", () => {
  for (const puzzle of PUZZLES.filter(p => METHODS.has(p) && METHODS.get(p)?.supportsLost !== false)) {
    const rnd = random(31);
    let interviews = 0, total = 0, most = 0;
    for (let k = 0; k < 3; k++) {
      const st = State.solved(puzzle);
      for (let i = 30; i > 0; i--) applyTurn(st, randomTurn(puzzle, rnd));
      const cur = st.clone();
      let prev: { start: State; turns: Turn[] } | null = null;
      for (const step of solveSteps(st, "kinds").slice(0, 12)) {
        // Slips in this step or the one before it.
        const start: State = prev?.start ?? cur;
        const turns = [...(prev?.turns ?? []), ...step.turns];
        const all = slipCandidates(start, turns);
        const truth = all[rnd(all.length)];
        // The person holds the puzzle some way of their own.
        const held = truth.state.clone();
        for (const t of someHold(puzzle, rnd)) applyTurn(held, t);
        const hold = holdOf(held)!;
        let group = heldAs(all, hold);
        const real = heldAs([truth], hold).find((c) => c.state.appearanceKey() === held.appearanceKey())!;
        assert.ok(real, "the person's puzzle, held their way, is among the candidates as told");
        let asked = 0;
        for (let q = bestQuestion(group); q; q = bestQuestion(group)) {
          const a = answerOf(real.state, q);
          assert.ok(a !== null, "every question is about a spot the person can see");
          group = narrow(group, q, a);
          asked++;
        }
        assert.equal(group.length, 1);
        assert.equal(group[0].state.appearanceKey(), real.state.appearanceKey(), "the one left looks like the person's puzzle");
        const back = group[0].state.clone();
        for (const t of wayBack(group[0])) applyTurn(back, t);
        assert.equal(back.appearanceKey(), start.appearanceKey(), "its way back returns to where the turns began");
        interviews++;
        total += asked;
        most = Math.max(most, asked);
        prev = { start: cur.clone(), turns: step.turns };
        for (const t of step.turns) applyTurn(cur, t);
      }
    }
    assert.ok(interviews >= 30 && most <= 8, `${interviews} interviews, at most ${most} questions`);
    console.log(`${puzzle.name} two steps: ${interviews} interviews, ${(total / interviews).toFixed(1)} questions on average, ${most} at most`);
  }
});

test("lost: a slip several turns back, in an earlier step, is found from the whole solve so far", () => {
  for (const puzzle of PUZZLES.filter(p => METHODS.has(p) && METHODS.get(p)?.supportsLost !== false)) {
    const rnd = random(7);
    let interviews = 0, total = 0, most = 0;
    for (let k = 0; k < 4; k++) {
      const st = State.solved(puzzle);
      for (let i = 30; i > 0; i--) applyTurn(st, randomTurn(puzzle, rnd));
      const steps = solveSteps(st, "kinds");
      for (const n of [6, 9, 12]) {
        // The person followed n steps and knows their last turn; the slip was 1 to 5 turns before it.
        const turns = steps.slice(0, n).flatMap((s) => s.turns);
        const all = slipCandidates(st, turns);
        const near = all.filter((c) => c.at >= turns.length - 6 && c.at < turns.length - 1);
        const truth = near[rnd(near.length)];
        const hold = holdOf(truth.state)!;
        let group = heldAs(all, hold);
        const real = heldAs([truth], hold)[0];
        let asked = 0;
        for (let q = bestQuestion(group); q; q = bestQuestion(group)) {
          group = narrow(group, q, answerOf(real.state, q)!);
          asked++;
        }
        assert.equal(group.length, 1);
        assert.equal(group[0].state.appearanceKey(), real.state.appearanceKey());
        interviews++;
        total += asked;
        most = Math.max(most, asked);
      }
    }
    assert.ok(most <= 9, `${interviews} interviews, ${(total / interviews).toFixed(1)} questions on average, ${most} at most`);
    console.log(`${puzzle.name} whole solve: ${interviews} interviews, ${(total / interviews).toFixed(1)} questions on average, ${most} at most`);
  }
});

test("lost: a turn made on the wrong face is a candidate", () => {
  for (const puzzle of PUZZLES) {
    const cands = slipCandidates(State.solved(puzzle), parseAlg("R U R'", puzzle));
    const wrong = State.solved(puzzle);
    for (const t of parseAlg("R U L'", puzzle)) applyTurn(wrong, t);
    assert.ok(cands.some((c) => c.slip === "face" && c.state.appearanceKey() === wrong.appearanceKey()));
    if (!puzzle.moves.some((m) => m.kind === "outer")) {
      assert.ok(cands.every((c) => c.slip !== "layer"), puzzle.name);
    }
  }
});

test("lost: a last turn misremembered by up to two turns either way is still found", () => {
  for (const puzzle of PUZZLES.filter(p => METHODS.has(p) && METHODS.get(p)?.supportsLost !== false)) {
    const rnd = random(11);
    let interviews = 0, total = 0, most = 0;
    for (let k = 0; k < 4; k++) {
      const st = State.solved(puzzle);
      for (let i = 30; i > 0; i--) applyTurn(st, randomTurn(puzzle, rnd));
      const steps = solveSteps(st, "kinds");
      for (const n of [6, 9, 12]) {
        const turns = steps.slice(0, n).flatMap((s) => s.turns);
        const stepStart = steps.slice(0, n - 1).flatMap((s) => s.turns).length;
        // The person says their last turn was the step's last; it was really up to two either side.
        const said = turns.length - 1;
        const real = Math.min(said, said - 2 + rnd(5));
        const made = slipCandidates(st, turns.slice(0, real + 1)).filter((c) => c.at >= real - 5);
        const truth = made[rnd(made.length)];
        const stops = [...turns.keys()].filter((j) => j >= stepStart);
        const all = endCandidates(st, turns, [said, said - 1, said + 1, said - 2, said + 2], stops);
        const hold = holdOf(truth.state)!;
        let group = heldAs(all, hold);
        const held = heldAs([truth], hold)[0];
        let asked = 0;
        for (let q = bestQuestion(group); q; q = bestQuestion(group)) {
          group = narrow(group, q, answerOf(held.state, q)!);
          asked++;
        }
        assert.equal(group.length, 1);
        assert.equal(group[0].state.appearanceKey(), held.state.appearanceKey(), "the one left looks like the person's puzzle");
        interviews++;
        total += asked;
        most = Math.max(most, asked);
      }
    }
    assert.ok(most <= 9, `${interviews} interviews, at most ${most} questions`);
    console.log(`${puzzle.name} misremembered last turn: ${interviews} interviews, ${(total / interviews).toFixed(1)} questions on average, ${most} at most`);
  }
});

test("lost: a candidate's turns and its way back hold only turns the puzzle takes", () => {
  // F2 for the first F': both r turns are then refused, so they are neither made nor undone.
  const cands = slipCandidates(State.solved(XCUBE), parseAlg("F' L' F r F' L F r'", XCUBE));
  let checked = 0;
  for (const c of cands) {
    const st = State.solved(XCUBE);
    for (const t of c.made) assert.ok(applyTurn(st, t), "every turn made is one the puzzle takes");
    for (const t of wayBack(c)) assert.ok(applyTurn(st, t), "every turn of the way back is one the puzzle takes");
    assert.equal(st.appearanceKey(), State.solved(XCUBE).appearanceKey(), "the way back returns to the start");
    checked++;
  }
  const f2 = cands.find((c) => c.at === 0 && c.as[0]?.amount === 2);
  assert.ok(f2 && !f2.made.some((t) => XCUBE.moves[t.def].kind === "outer"), "with F2 first, the refused r turns are left out");
  assert.ok(checked > 10);
});

test("lost: two stacked mistakes in a step's turns are found from a few answers", () => {
  for (const puzzle of PUZZLES.filter(p => METHODS.has(p) && METHODS.get(p)?.supportsLost !== false)) {
    const rnd = random(3);
    let interviews = 0, total = 0, most = 0;
    const scrambles = puzzle === PYRAMINX ? [
      "R U L' B U' R' L B' U R L' B' R U' L B",
      "L B' U R' B L' U' R B' L U R' B' U L' R",
      "U' R B L' U B' R' L U' B R L' U' R' B' L",
      "B L' R U B' U' L R' B U' L' R B' U R' L'",
    ] : [
      "R U F' L2 D B R' U2 F D' L B2 R U' F2 D L' B U R2",
      "M F U2 L' B D R2 B' R F2 E U R' D2 F L",
      "B U' F2 D2 L F R' U B L2 F' U2 D R' B2 L",
      "D' R U2 F' M L' D2 B L U F' R2 B2 D R' F2",
    ];
    for (const scramble of scrambles) {
      const at = State.solved(puzzle);
      for (const t of parseAlg(scramble, puzzle)) assert.ok(applyTurn(at, t));
      const original = solveSteps(at).flatMap((step) => step.turns).slice(0, 14);
      // Back on track undoes the turns the person made after the first slip.
      const retry = slipCandidates(at, original).find((c) => c.slip === "amount" && wayBack(c).length >= 8);
      assert.ok(retry, `${puzzle.name}: ${scramble} gives a Back on track step with at least eight turns`);
      const turns = wayBack(retry);
      const recoverFrom = retry.state;
      const seen = new Set<string>();
      const all = [...slipCandidates(recoverFrom, turns, 0, seen), ...twoSlipCandidates(recoverFrom, turns, 0, seen)];
      const two = all.filter((c) => c.second);
      for (let r = 0; r < 3; r++) {
        const truth = two[rnd(two.length)];
        const hold = holdOf(truth.state)!;
        let group = heldAs(all, hold);
        const held = heldAs([truth], hold)[0];
        let asked = 0;
        for (let q = bestQuestion(group); q; q = bestQuestion(group)) {
          group = narrow(group, q, answerOf(held.state, q)!);
          asked++;
        }
        assert.equal(group.length, 1);
        assert.equal(group[0].state.appearanceKey(), held.state.appearanceKey());
        const back = group[0].state.clone();
        for (const t of wayBack(group[0])) assert.ok(applyTurn(back, t), "the way back takes only turns the puzzle makes");
        assert.equal(back.appearanceKey(), recoverFrom.appearanceKey(), "and it returns to where the step began");
        interviews++;
        total += asked;
        most = Math.max(most, asked);
      }
    }
    // Where the hold is told by stickers (the Pyraminx), the faces in view are asked about
    // first, so the view turns less often at the cost of a question or two at most.
    const limit = holdByCenters(puzzle) ? 10 : 11;
    assert.ok(most <= limit, `${interviews} interviews, at most ${most} questions`);
    console.log(`${puzzle.name} two stacked mistakes: ${interviews} interviews, ${(total / interviews).toFixed(1)} questions on average, ${most} at most`);
  }
});

test("lost: two stacked mistakes are found wherever the person stopped, when the last turn isn't known", () => {
  // Codex's example: a Back on track step's turns, the first two made the other way round,
  // and the person stopping after the third.
  const start = State.solved(XCUBE);
  const turns = parseAlg("R' B' L' F' U2 R' D' U'", XCUBE);
  const truth = State.solved(XCUBE);
  for (const t of parseAlg("R B L'", truth.puzzle)) applyTurn(truth, t);
  const key = truth.appearanceKey();
  const has = (ends?: number[]) => twoSlipCandidates(start, turns, 0, new Set(), ends, 6).some((c) => c.state.appearanceKey() === key && c.last === 2);
  assert.ok(!has(), "stopping at the last turn alone doesn't give it");
  assert.ok(has(turns.map((_, i) => i)), "any turn of the step as the stop does");
  assert.ok(has([2]), "as does the turn named");
});

test("lost: knowing the puzzle exactly, two slips are found wherever the person stopped, however they hold it", () => {
  // Codex's example for Continue search: made as R B' L' F' U2 R' D, two slips seven turns
  // apart, and stopped there; then held turned a quarter about the vertical.
  for (const puzzle of PUZZLES.filter(p => METHODS.has(p) && METHODS.get(p)?.supportsLost !== false)) {
    // On the Pyraminx: the same two slips and stop, held turned a third about its top point.
    const [made, madeAs] = puzzle === PYRAMINX ? ["R' B' L' U' B R' L' U'", "R B' L' U' B R' L Uv"] : ["R' B' L' F' U2 R' D' U'", "R B' L' F' U2 R' D y"];
    const start = State.solved(puzzle);
    const turns = parseAlg(made, puzzle);
    const target = State.solved(puzzle);
    for (const t of parseAlg(madeAs, puzzle)) applyTurn(target, t);
    const found = findAsHeld(twoSlips(start, turns, 0, null, turns.map((_, i) => i)), target);
    assert.ok(found, puzzle.name);
    assert.equal(found.last, 6, "stopped after turn 7");
    assert.equal(found.state.appearanceKey(), target.appearanceKey(), "held as the puzzle is");
  }
  const start = State.solved(XCUBE);
  // A search that finds nothing goes through every stop of a long step in reasonable time.
  const long = parseAlg("l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F'", start.puzzle);
  const t0 = performance.now();
  assert.equal(findAsHeld(twoSlips(start, long, 0, null, long.map((_, i) => i)), parseAlg("R U F D L B R2 U2", start.puzzle).reduce((st, t) => (applyTurn(st, t), st), State.solved(XCUBE))), undefined);
  console.log(`no match over ${long.length} turns: ${Math.round(performance.now() - t0)} ms`);
});

test("lost: a turn is named as the puzzle was held then, a slipped turn-over included", () => {
  const P = PYRAMINX;
  const turns = parseAlg("R z2 R D", P);
  assert.equal(overBefore(P, turns, false, 1), false);
  assert.equal(overBefore(P, turns, false, 3), true, "after z2 the puzzle is held vertex down");
  // Leaving out the turn-over moves no piece, so no candidate of its own shows it; as a slip, it keeps the hold.
  const missed = { ...slipCandidates(State.solved(P), turns)[0], at: 1, slip: "skipped" as const, as: [] };
  assert.equal(overBefore(P, turns, false, 3, missed), false, "with the turn-over left out, it is still held vertex up");
});

test("lost: an edited Pyraminx is found held as edited, turned over or not", () => {
  const P = PYRAMINX;
  const turns = parseAlg("R z2 R'", P);
  // The person left out the turn-over: their puzzle is back where it began, held vertex up.
  const target = State.solved(P);
  const found = findAsHeld(slipCandidates(State.solved(P), turns), target)!;
  assert.ok(found, "a candidate looks like the edited puzzle");
  assert.equal(found.state.appearanceKey(), target.appearanceKey());
  assert.equal(found.state.over, false, "held vertex up, as edited");
});

test("lost: on the Pyraminx, faces in view are asked about first, and the view turns only when none of them tells the rest apart", () => {
  const P = PYRAMINX, rnd = random(31);
  let interviews = 0, asked = 0, outOfView = 0;
  for (let k = 0; k < 3; k++) {
    const st = State.solved(P);
    for (let i = 30; i > 0; i--) applyTurn(st, randomTurn(P, rnd));
    for (const step of solveSteps(st.clone(), "kinds").slice(0, 8)) {
      const all = slipCandidates(st, step.turns);
      const truth = all[rnd(all.length)];
      const hold = holdOf(truth.state)!;
      let group = heldAs(all, hold);
      const real = heldAs([truth], hold)[0];
      for (let q = bestQuestion(group); q; q = bestQuestion(group)) {
        if (!inHeldView(P, q, group[0].state.over)) outOfView++;
        group = narrow(group, q, answerOf(real.state, q)!);
        asked++;
      }
      assert.equal(group[0].state.appearanceKey(), real.state.appearanceKey());
      interviews++;
      for (const t of step.turns) applyTurn(st, t);
    }
  }
  // Asked wherever it splits best, about half the questions were out of view.
  assert.ok(interviews >= 20 && outOfView <= asked / 10, `${interviews} interviews, ${outOfView} of ${asked} questions out of view`);
});

test("lost: a Pyraminx question is about the face its sticker is on, named where that face is held", () => {
  const P = PYRAMINX, st = State.solved(P);
  for (let slot = 0; slot < P.numSlots; slot++) {
    const piece = P.pieces[st.occ[slot]];
    piece.faces.forEach((f, face) => {
      if (!f.sticker) return;
      const q = { kind: "color" as const, slot, face, normal: f.normal };
      const side = questionSide(P, q);
      const along = P.landmarkDirs[side].reduce((sum, c, i) => sum + c * f.normal[i], 0);
      assert.ok(along > 1 - 1e-8, `${P.slotName(slot)} face ${face}: the side is the face it points out of`);
      assert.equal(isTiltedQuestion(P, q), false, "a sticker on a face is not between sides");
      assert.deepEqual(sideCenterColors(st, side), [f.sticker.color], "solved, the face's color is the sticker's");
    });
  }
  // Held yellow bottom, green front: red is on the right and blue on the left.
  const held = Object.fromEntries(P.landmarkDirs.map((_, side) => [sideCenterColors(st, side).join(""), heldSide(P, side)]));
  assert.deepEqual(held, { Y: 3, G: 4, R: 0, B: 1 });
  // Turned over, point down: yellow is on top, and red and blue trade sides.
  const over = Object.fromEntries(P.landmarkDirs.map((_, side) => [sideCenterColors(st, side).join(""), heldSide(P, side, true)]));
  assert.deepEqual(over, { Y: 2, G: 4, R: 1, B: 0 });
  for (const puzzle of [XCUBE, CUBE3, AXIS_CUBE]) {
    assert.deepEqual(puzzle.landmarkDirs.map((_, side) => DIRS[heldSide(puzzle, side)]), puzzle.landmarkDirs, `${puzzle.name}: sides are where they are held`);
  }

  // An interview asks about stickers, each on one face, and finds the slip.
  const all = slipCandidates(st, parseAlg("R U' L B", P));
  const truth = all.find((c) => c.at === 1 && c.slip === "skipped")!;
  let candidates = all, previous = null, asked = 0;
  while (candidates.length > 1) {
    const question = bestQuestion(candidates, "whole-piece", previous);
    assert.ok(question && question.kind === "color", "a color question");
    assert.equal(isTiltedQuestion(P, question), false);
    candidates = narrow(candidates, question, answerOf(truth.state, question)!);
    previous = question;
    asked++;
  }
  assert.ok(asked > 0);
  assert.equal(candidates[0].state.appearanceKey(), truth.state.appearanceKey());
});
