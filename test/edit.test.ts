import { draftProblems, draftSpots, draftTap, repaint, stickerChoice } from "../src/core/edit-shape.ts";
import { fitShapedColors, setShape, shapeChoices, shapeKey, shapedDraft } from "../src/core/edit-shaped-colors.ts";
// The editor (src/core/edit.ts): fitting painted sticker colors to real pieces, and
// editing the shape.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EDITOR_RULES, UNPAINTED, draftColors, draftFilled, fitColors, fitPlacements, placementChoices, placementDraft, placementName, setPlacement, visibleColors, type Draft } from "../src/core/edit.ts";
import { NUM_ROT, ROT_INV } from "../src/core/geometry.ts";
import { parseAlg } from "../src/core/notation.ts";
import { AXIS_CUBE, CUBE3, FACE_COLOR, PUZZLES, TWIST_CUBE, XCUBE, State, applyTurn, applyTurns, type Color, type XCubeKind, xCubeRanking } from "../src/core/puzzle.ts";
import { decodeState, encodeState, unreachableReason } from "../src/core/serialize.ts";

const [R, L, U, F, B] = [0, 1, 2, 4, 5];
const after = (alg: string) => {
  const st = State.solved(XCUBE);
  assert.ok(applyTurns(st, parseAlg(alg, st.puzzle)).ok);
  return st;
};
const at = (x: number, y: number, z: number) => XCUBE.slotAt([x, y, z]);

test("edit: Twist Cube fits shapes and sticker colors separately", () => {
  for (const alg of ["", "R U F' L2 D", "F2 R U2 B' M E"]) {
    const st = State.solved(TWIST_CUBE);
    assert.ok(applyTurns(st, parseAlg(alg, TWIST_CUBE)).ok);
    const draft = shapedDraft(st), fit = fitShapedColors(draft);
    assert.equal(fit.level, "reachable", alg);
    assert.equal(fit.state!.appearanceKey(), st.appearanceKey());
    for (const s of [TWIST_CUBE.slotAt([0, 1, 0]), TWIST_CUBE.slotAt([1, 0, 1]), TWIST_CUBE.slotAt([1, 1, 1])]) {
      const choices = shapeChoices(draft, s);
      assert.equal(choices.length, 3);
      assert.equal(new Set(choices.map(({ id, ori }) => shapeKey(TWIST_CUBE, id, ori))).size, 3);
    }
    const s = TWIST_CUBE.slotAt([0, 1, 0]), old = structuredClone(draft.colors[s]);
    const other = shapeChoices(draft, s).find(({ id, ori }) => shapeKey(TWIST_CUBE, id, ori) !== shapeKey(TWIST_CUBE, st.occ[s], st.ori[s]))!;
    assert.ok(setShape(draft, s, other));
    assert.notEqual(fitShapedColors(draft).level, "reachable");
    assert.ok(setShape(draft, s, { id: st.occ[s], ori: st.ori[s] }));
    draft.colors[s] = old;
    assert.equal(fitShapedColors(draft).level, "reachable");
    const key = Object.keys(draft.colors[s])[0];
    draft.colors[s][key] = undefined;
    assert.notEqual(fitShapedColors(draft).level, "reachable");
  }
});

test("edit: Twist Cube accepts invisible rotations but rejects a visibly twisted corner", () => {
  const solved = State.solved(TWIST_CUBE), center = TWIST_CUBE.slotAt([0, 1, 0]);
  const rules = EDITOR_RULES.get(TWIST_CUBE)!;
  assert.equal(rules.tool, "placements");
  if (rules.tool !== "placements") throw new Error("Expected placement rules");
  const invisible = solved.clone();
  const hiddenTurn = Array.from({ length: NUM_ROT }, (_, i) => i).find((ori) => ori !== 0 &&
    TWIST_CUBE.orientedAppearance[invisible.occ[center] * NUM_ROT + ori] === TWIST_CUBE.orientedAppearance[invisible.occ[center] * NUM_ROT] &&
    rules.pose(TWIST_CUBE, center, invisible.occ[center], ori) && !!rules.reachable(Object.assign(solved.clone(), { ori: Uint8Array.from(solved.ori, (v, i) => i === center ? ori : v) })));
  assert.notEqual(hiddenTurn, undefined);
  invisible.ori[center] = hiddenTurn!;
  const fit = fitShapedColors(shapedDraft(invisible));
  assert.equal(fit.level, "reachable");
  assert.equal(fit.state!.appearanceKey(), invisible.appearanceKey());
  const corner = TWIST_CUBE.slotAt([1, 1, 1]);
  const turned = solved.clone();
  turned.ori[corner] = Array.from({ length: NUM_ROT }, (_, i) => i).find((ori) => ori !== 0 && rules.pose(TWIST_CUBE, corner, turned.occ[corner], ori))!;
  const bad = fitShapedColors(shapedDraft(turned));
  assert.notEqual(bad.level, "reachable");
  assert.ok(bad.problems.length);
});

test("edit: Twist Cube can enter a scrambled position by setting shapes and colors", () => {
  const target = State.solved(TWIST_CUBE);
  assert.ok(applyTurns(target, parseAlg("R U F' L2 D B R'", TWIST_CUBE)).ok);
  const draft = shapedDraft(State.solved(TWIST_CUBE));
  const wanted = shapedDraft(target);
  for (const s of TWIST_CUBE.slotPos.keys()) {
    const id = target.occ[s], ori = target.ori[s], key = shapeKey(TWIST_CUBE, id, ori);
    const choice = shapeChoices(draft, s).find((c) => shapeKey(TWIST_CUBE, c.id, c.ori) === key);
    assert.ok(choice);
    assert.ok(setShape(draft, s, choice));
    draft.colors[s] = { ...wanted.colors[s] };
  }
  const fit = fitShapedColors(draft);
  assert.equal(fit.level, "reachable");
  assert.equal(fit.state!.appearanceKey(), target.appearanceKey());
});

test("edit: Twist Cube offers each visible placement once and fits a reachable position", () => {
  const target = State.solved(TWIST_CUBE);
  assert.ok(applyTurns(target, parseAlg("R U F' L2 D", TWIST_CUBE)).ok);
  const draft = placementDraft(State.solved(TWIST_CUBE));
  assert.equal(EDITOR_RULES.get(TWIST_CUBE)?.tool, "placements");
  assert.equal(fitPlacements(draft).level, null);
  for (let s = 0; s < TWIST_CUBE.numSlots; s++) {
    const options = placementChoices(draft, s).available;
    const id = target.occ[s], look = TWIST_CUBE.orientedAppearance[id * NUM_ROT + target.ori[s]];
    const matches = options.filter((p) => p.id === id && TWIST_CUBE.orientedAppearance[id * NUM_ROT + p.ori] === look);
    assert.equal(matches.length, 1);
    assert.ok(setPlacement(draft, s, matches[0]));
  }
  assert.equal(fitPlacements(draft).level, "reachable");
  assert.equal(fitPlacements(draft).state!.appearanceKey(), target.appearanceKey());
  const center = TWIST_CUBE.slotAt([0, 1, 0]);
  const solved = State.solved(TWIST_CUBE), scratch = placementDraft(solved);
  const options = placementChoices(scratch, center).available;
  for (const name of ["U", "D"]) {
    const piece = TWIST_CUBE.pieces.find((p) => p.name === name)!;
    assert.equal(options.filter((p) => p.id === piece.id).length, 1, name);
  }
  const edge = TWIST_CUBE.slotAt([1, 0, 1]);
  const edgeOptions = placementChoices(scratch, edge).available;
  for (const name of ["FL", "FR", "BL", "BR"]) {
    const piece = TWIST_CUBE.pieces.find((p) => p.name === name)!;
    assert.equal(edgeOptions.filter((p) => p.id === piece.id).length, 1, name);
  }
  const other = TWIST_CUBE.slotAt([0, -1, 0]);
  const duplicate = placementChoices(draft, center).placed.find(({ id }) => id === target.occ[other]);
  assert.ok(duplicate);
  assert.ok(setPlacement(draft, center, duplicate));
  assert.equal(fitPlacements(draft).level, null);
  assert.match(fitPlacements(draft).problems[0].text, /Two spots show/);
});

test("edit: center placement checks only slot symmetries", () => {
  const puzzle = { ...AXIS_CUBE, symmetries: [0] };
  const rules = EDITOR_RULES.get(AXIS_CUBE)!;
  assert.equal(rules.tool, "placements");
  if (rules.tool !== "placements") throw new Error("Expected placement rules");
  const st = State.solved(puzzle);
  assert.equal(rules.reachable(st), null);
  assert.ok(applyTurn(st, parseAlg("y", puzzle)[0]));
  assert.ok(rules.reachable(st));
});

test("edit: unedited colors fit back to the same state, in and out of shape", () => {
  for (const st of [State.solved(XCUBE), after("F f R U r"), after("R' S' R b R' S R b'"), after("(R U F' L D)3"), after("M R S' x")]) {
    const fit = fitColors(st, visibleColors(st));
    assert.equal(fit.level, "reachable");
    assert.deepEqual(fit.problems, []);
    assert.ok(fit.state!.equals(st), "keeps every piece where it was");
  }
});

test("edit: only puzzles painted by color expose visible colors by direction, the Pyraminx's four included", () => {
  for (const puzzle of PUZZLES) {
    const st = State.solved(puzzle);
    const colors = visibleColors(st);
    if (EDITOR_RULES.get(puzzle)?.tool === "colors") {
      const fit = fitColors(st, colors);
      assert.equal(fit.level, "reachable", puzzle.name);
      assert.ok(fit.state?.equals(st), puzzle.name);
    } else {
      assert.ok(colors.every((color) => color === undefined), puzzle.name);
      assert.throws(() => fitColors(st, colors), /No editor rules/);
    }
  }
});

test("edit: Axis Cube piece and orientation choices reproduce a scramble from either starting shape", () => {
  const puzzle = AXIS_CUBE;
  const solved = State.solved(puzzle);
  let seed = 26381;
  const next = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const scrambles = Array.from({ length: 24 }, () => {
    const st = solved.clone();
    for (let i = 0; i < 22; i++) {
      assert.ok(applyTurn(st, { def: next(puzzle.moves.length), amount: (1 + next(3)) as 1 | 2 | 3 }));
    }
    assert.notEqual(st.appearanceKey(), solved.appearanceKey());
    return st;
  });
  assert.equal(new Set(scrambles.map(encodeState)).size, 24);
  for (const [i, target] of scrambles.entries()) {
    for (const start of [solved, scrambles[(i + 1) % scrambles.length]]) {
      const draft = placementDraft(start);
      assert.equal(fitPlacements(draft).state, null);
      for (const slot of puzzle.slotPos.keys()) {
        const { available, placed } = placementChoices(draft, slot);
        assert.equal(available.length + placed.length, 24);
        // Select by what the oriented piece looks like, as in the thumbnail picker.
        const key = (id: number, ori: number) => puzzle.orientedAppearance[id * NUM_ROT + ori];
        const looks = available.filter(({ id, ori }) => key(id, ori) === key(target.occ[slot], target.ori[slot]));
        assert.equal(looks.length, 1);
        assert.ok(setPlacement(draft, slot, looks[0]));
      }
      const fit = fitPlacements(draft);
      assert.equal(fit.level, "reachable");
      assert.ok(fit.state?.equals(target));
      const code = encodeState(fit.state!);
      assert.match(code, /^A2:/);
      assert.ok(decodeState(code).equals(target));
    }
  }
});

test("edit: Axis Cube reports duplicate and missing pieces by name", () => {
  const puzzle = AXIS_CUBE;
  const draft = placementDraft(State.solved(puzzle));
  const a = puzzle.slotAt([-1, -1, 1]), b = puzzle.slotAt([-1, 1, -1]);
  const id = draft.position.occ[a];
  assert.equal(placementName(puzzle, puzzle.slotAt([-1, 0, -1])), "blue trapezoid edge");
  assert.equal(placementName(puzzle, puzzle.slotAt([0, 1, 0])), "purple and white center");
  assert.equal(placementName(puzzle, puzzle.slotAt([-1, -1, -1])), "red, yellow, and blue corner");
  const choice = placementChoices(draft, b).available.find((p) => p.id === id)!;
  assert.ok(setPlacement(draft, b, choice));
  assert.deepEqual(fitPlacements(draft).problems, [], "the gray reference doesn't count");
  assert.ok(setPlacement(draft, a, { id, ori: 0 }));
  assert.deepEqual(placementChoices(draft, b).placed.filter((p) => p.id === id).length, 3);
  const duplicate = fitPlacements(draft).problems;
  assert.equal(duplicate.length, 1);
  assert.match(duplicate[0].text, /Two spots show the red triangle corner/);
  assert.deepEqual(new Set(duplicate[0].slots), new Set([a, b]));
  assert.deepEqual(duplicate[0].marks?.map((m) => m.slot), [b, a]);
  draft.matched = new Set(puzzle.slotPos.keys());
  assert.match(fitPlacements(draft).problems[1].text, /The blue triangle corner isn't anywhere/);
});

test("edit: Axis Cube reports each turn constraint and keeps the bad position in A1", () => {
  const puzzle = AXIS_CUBE;
  const solved = State.solved(puzzle);
  const corner = puzzle.slotAt([1, 1, 1]);
  const edge = puzzle.slotAt([0, 1, 1]);
  const center = puzzle.slotAt([0, 1, 0]);
  const turned = (slot: number, message: RegExp) => {
    const draft = placementDraft(solved);
    draft.matched = new Set(puzzle.slotPos.keys());
    const moved = placementChoices(draft, slot).available.find(({ id, ori }) => id === solved.occ[slot] && ori !== 0)!;
    assert.ok(setPlacement(draft, slot, moved));
    check(draft, message);
  };
  function check(draft: ReturnType<typeof placementDraft>, message: RegExp) {
    const fit = fitPlacements(draft);
    assert.equal(fit.level, "possible");
    assert.equal(fit.problems.length, 1);
    assert.match(fit.problems[0].text, message);
    const code = encodeState(fit.state!);
    assert.match(code, /^A1:/);
    assert.ok(decodeState(code).equals(draft.position));
  }
  turned(corner, /corner.*needs to be rotated/);
  turned(edge, /An edge is flipped/);
  turned(center, /A center needs to be rotated/);

  const other = puzzle.slotAt([1, 1, -1]);
  const draft = placementDraft(solved);
  const trade = placementChoices(draft, corner).available.find(({ id }) => id === solved.occ[other])!;
  assert.ok(setPlacement(draft, corner, trade));
  assert.ok(setPlacement(draft, other, { id: solved.occ[corner], ori: ROT_INV[trade.ori] }));
  draft.matched = new Set(puzzle.slotPos.keys());
  check(draft, /Two pieces are swapped/);

  const front = puzzle.slotAt([0, 0, 1]);
  const centers = placementDraft(solved);
  for (const [slot, from] of [[center, front], [front, center]]) {
    const placement = placementChoices(centers, slot).available.find(({ id }) => id === solved.occ[from])!;
    assert.ok(setPlacement(centers, slot, placement));
  }
  centers.matched = new Set(puzzle.slotPos.keys());
  check(centers, /center must be opposite the .* center/);
});

test("edit: duplicate 3x3x3 edges get a correction from the whole edge orbit", () => {
  const st = State.solved(CUBE3);
  const uf = CUBE3.slotAt([0, 1, 1]), df = CUBE3.slotAt([0, -1, 1]);
  const colors = visibleColors(st);
  colors[uf * 6 + U] = "Y";

  const fit = fitColors(st, colors);
  assert.equal(fit.level, null);
  assert.equal(fit.problems.length, 1);
  // Of the two, only recoloring the one repainted leaves a position turns can reach (the
  // other would leave an edge flipped), so the hint and its halo are about that one alone.
  assert.match(fit.problems[0].text, /^Two edges are yellow and green.*Its yellow sticker should probably be white$/);
  assert.deepEqual(fit.problems[0].slots, [uf]);
  assert.notEqual(uf, df);

  // A blank corner doesn't affect the edge count. A blank edge suppresses the hint
  // while the duplicate finished edges are still reported.
  colors[CUBE3.slotAt([1, 1, 1]) * 6 + U] = UNPAINTED;
  assert.match(fitColors(st, colors).problems[0].text, /should probably be white/);
  colors[CUBE3.slotAt([0, 1, -1]) * 6 + U] = UNPAINTED;
  const partial = fitColors(st, colors);
  assert.equal(partial.level, null);
  assert.match(partial.problems[0].text, /^Two edges are yellow and green/);
  assert.doesNotMatch(partial.problems[0].text, /should probably/);
});

test("edit: a 3x3x3 hint circles a repeated color when the legal poses, or turns, identify its face", () => {
  const st = State.solved(CUBE3);
  const corner = CUBE3.slotAt([1, 1, 1]), edge = CUBE3.slotAt([0, 1, 1]);
  const colors = visibleColors(st);
  colors[corner * 6 + U] = "G";
  const [certain] = fitColors(st, colors).problems;
  assert.match(certain.text, /Its circled green sticker should probably be white/);
  assert.deepEqual(certain.marks, [{ slot: corner, face: U }]);

  colors[corner * 6 + U] = "W";
  colors[edge * 6 + U] = "G";
  // Either green looks alike to the counts, but recoloring the side one would leave the edge
  // flipped, which no turns reach; so the hint is sure of the top one, and circles it.
  const [edgeHint] = fitColors(st, colors).problems;
  assert.match(edgeHint.text, /Its circled green sticker should probably be white/);
  assert.deepEqual(edgeHint.marks, [{ slot: edge, face: U }]);
});

test("edit: repainting two outer edges as each other moves those pieces", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  colors[at(0, 1, 2) * 6 + F] = "R"; // Fx.U shows white and red
  colors[at(2, 1, 0) * 6 + R] = "G"; // Rx.U shows white and green
  const fit = fitColors(st, colors);
  assert.equal(fit.level, "reachable");
  assert.equal(fit.state!.occ[at(0, 1, 2)], st.occ[at(2, 1, 0)]);
  assert.equal(fit.state!.occ[at(2, 1, 0)], st.occ[at(0, 1, 2)]);
  assert.equal(fit.state!.colorAt(at(0, 1, 2), F), "R");
  assert.deepEqual(visibleColors(fit.state!), colors, "shows exactly the painted colors");
});

test("edit: colors no piece has are refused, naming the spot", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  // White and yellow on one X-face corner, neither facing away from the core. (On an
  // extension edge one of them always would, which is told first.)
  colors[at(1, 1, 2) * 6 + R] = "Y";
  const fit = fitColors(st, colors);
  assert.equal(fit.level, null);
  assert.equal(fit.state, null);
  assert.deepEqual(fit.problems, [{ text: "White and yellow can never be on the same piece. Its yellow sticker should probably be red", slots: [at(1, 1, 2)] }]);
});

test("edit: one piece needed in two places is refused", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  colors[at(0, 0, 2) * 6 + F] = "R"; // the front extension center painted red, like the right one
  const fit = fitColors(st, colors);
  assert.equal(fit.level, null);
  assert.equal(fit.problems.length, 1);
  assert.equal(fit.problems[0].text, "Two centers are red, but there can be only one like that. One of these should be green");
  assert.deepEqual([...fit.problems[0].slots].sort(), [at(0, 0, 2), at(2, 0, 0)].sort());
});

test("edit: once every sticker of a kind has a color, the counts say what an extra one should probably be", () => {
  const st = State.solved(XCUBE);
  const corner = visibleColors(st);
  corner[at(1, 1, 1) * 6 + U] = "Y"; // five yellow core corners, three white
  assert.equal(fitColors(st, corner).problems[0].text, "Five core corners are yellow, but there can be only four like that. One of these should be white");
  // Other extension edges show yellow too, so the hint is about all of their yellow stickers.
  const edge = visibleColors(st);
  edge[at(0, 1, 2) * 6 + U] = "Y";
  assert.equal(fitColors(st, edge).problems[0].text, "Two extension edges are yellow and green, but there can be only one like that. On one of these, the yellow sticker should probably be white");
  // A sticker of that kind with no color yet: no hint.
  corner[at(-1, 1, 1) * 6 + U] = UNPAINTED;
  assert.ok(fitColors(st, corner).problems.every((p) => !/probably/.test(p.text)));
});

test("edit: each problem in a play-tester's edit names what a wrong spot should probably be", () => {
  // From the Lab's Copy debug info: one character per face, "." for none.
  const st = decodeState("X2:MBFV RRHB EEWZ YJGF IQHJ IJGI MRLQ JDLT DNOI PDYD AEZZ");
  const colors = [...".G.W.R.Y.G...............B.....B..O........RW....OW.G........R.G...W.BO..G.W.R...W.........Y.....Y.BR..Y...O.Y.................B..Y..YR..G.Y......W.....Y....OW.G..YR..G...............R.Y.........BR............Y...Y...........RB......O................R...W..O..W.....Y.....W.....R.B...................Y..G.OW..B..B..RW.Y..G.OY.....W.........W..................W..........Y..................W......Y.....W.R.B.W.R..GO.G...Y.O.B.............B..OY.G....WO.....G...O.O.B..WO.G........."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  assert.deepEqual(fitColors(st, colors).problems.map((p) => p.text), [
    "This piece's yellow sticker has the wrong color. Its yellow sticker should probably be red",
    "This piece's yellow sticker has the wrong color. Its yellow sticker should probably be orange",
    "Two centers are yellow, but there can be only one like that. One of these should be white",
    "Three extension edges are blue and red, but there can be only two like that. On one of these, the red sticker should maybe be yellow. Or the blue and red stickers should trade places",
    "Five core single edges are white, but there can be only four like that. One of these should be yellow",
    "Five core corners are yellow, but there can be only four like that. One of these should be white",
    "Three X-face corners are white, green, and red, but there can be only two like that",
    "Two centers are orange, but there can be only one like that. One of these should be green",
    "Three extension edges are green and orange, but there can be only two like that. On one of these, the orange sticker should probably be yellow",
  ]);
});

test("edit: spots competing for too few pieces are found among finished spots", () => {
  const st = State.solved(XCUBE);
  // Two extension edges white and blue, a third with white and a sticker with no color yet:
  // only the two finished ones are reported.
  // Three extension edges green and red, and a fourth with green and a sticker with no
  // color yet: only the three finished ones are reported.
  const shared = visibleColors(st);
  shared[at(-1, 0, 2) * 6 + 1] = "R"; // Fx.L, green and orange, now green and red
  shared[at(-2, 0, 1) * 6 + 1] = UNPAINTED; // Lx.F's orange
  const problems = fitColors(st, shared).problems;
  assert.deepEqual(problems.map((p) => p.text), ["Three extension edges are green and red, but there can be only two like that"]);
  assert.ok(!problems[0].slots.includes(at(-2, 0, 1)));
  // From a play-tester's edit: two unfinished X-face corners, one red so far and one white,
  // can each be only the last red, white, and blue one. Proving that took 13 corners for 12
  // pieces, all haloed; nothing is said until those corners are finished.
  const edited = decodeState("X1:JgBaCaDa..FaGaHa..Ag......KgLaMaNaOaPajdRaSaTaUaVaWiIi....Xi..EdvjYaZaQdujcaddedfdgdhaiatdkq....5dlq..2s..manaospaqarasaadbw..waxayaza0a......1a..3a4a..6a7a8a9a");
  const paint = [...".O.Y.B.O.Y...O.YG..O...B.......OW.G..OW..B.OW.G..........R.........................Y...Y.....Y...O.YG..O.Y.B.......W...........O..G..OW..B..W.....W....W.....OW.G...............W............R.....Y...O.Y.B...Y.................YG......B............R.W.G...W..B..W.............Y...............O.....W.....................R..Y.B...Y...........Y..R..YG.R....B......Y.........Y.......R.W..B..W.....W.....W...R.W.G...................R..Y.B......R..YG.R...........R...GBO.W..GR.W...R.W.G."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  const colors = draftColors({ shape: edited, removed: new Set(), added: new Set() }, paint);
  assert.ok(colors.includes(UNPAINTED));
  assert.ok(fitColors(edited, colors).problems.every((p) => !/X-face corners/.test(p.text)));
});

test("edit: a white or yellow sticker facing away from the core is told first", () => {
  // From a play-tester's edit: an extension edge in the down extension's back spot with
  // yellow facing down. Every color on its other sticker was refused for the pair or a
  // count; the yellow one is the wrong one.
  const st = decodeState("X1:JgBaCaDaEaFaGaHaIaAg......KgLaMaNaOaPaQaRaSaTaUaVaWaXa......vf..4sYaufaasscadaeafaga..iojakq..ho..lq......manaoapaqarabstaZu..waxayaza0a......1a2a3a..5a6a7a8a9a");
  const paint = [...".O.Y.B.O.Y...O.YG..O...B.O.....O..G..OW..B.OW....OW.G....Y.........................W...Y.....Y...O.YG..O.Y.B...................O..G..OW..B..W.....W.....Y....OW.G......................Y.W.........Y...O.Y.B.........Y...........YG...W..B............R.W.G............Y..W.......Y.........W...........W.....................R..Y.B...Y.....Y.....Y..R..YG.R....BW...............W.......R.W..B..W.....W.....W...R.W.G...................R..Y.BR..Y..R..YG.......R....BR...G.R.W..BR.W...R.W.G."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  const spot = at(0, -2, -1); // Dx.B
  for (const c of ["W", "Y", "G", "B", "R", "O"] as Color[]) {
    paint[spot * 6 + 5] = c;
    const problems = fitColors(st, draftColors({ shape: st, removed: new Set(), added: new Set() }, paint)).problems;
    const mine = problems.filter((p) => p.slots.includes(spot));
    assert.equal(mine.length, 1, c);
    // With its other sticker yellow too, the one meant is the circled one.
    const which = c === "Y" ? "circled yellow" : "yellow";
    assert.match(mine[0].text, new RegExp(`^This piece's ${which} sticker has the wrong color\\. Its ${which} sticker (must|should)`), c);
    // The sticker it means is circled: the piece's other one may be all the view shows.
    assert.deepEqual(mine[0].marks, [{ slot: spot, face: 3 }], c);
  }
  // With its other sticker without a color, any side color will do, and the hint says so.
  paint[spot * 6 + 5] = undefined;
  const blank = fitColors(st, draftColors({ shape: st, removed: new Set(), added: new Set() }, paint)).problems.find((p) => p.slots.includes(spot))!;
  assert.equal(blank.text, "This piece's yellow sticker has the wrong color. Its yellow sticker must be green, blue, red, or orange");
});

test("edit: a white or yellow sticker facing away from the core, beside another of its color, is called the circled one", () => {
  // From a play-tester's edit: an extension edge in the down extension's back spot with
  // both stickers white. "Its white sticker" could have been either.
  const st = decodeState("X2:TGRG UQCB UYCK WHKG FGYC CXWP AIIE ZVZG HHHM QVNA TWUJ");
  const paint = [...".O.Y.B.......O.YG..G...O.B.....B..R..GW..O.......GW.R........W.G.........O.Y.B...Y...W.......Y...O.YG..G...O...................G..R..GW..O..W....W......W....GW.R........WB............W.W.................B...Y.W...W.....Y.....YG....Y.O................R............W..Y.....Y.Y...R.G......W........R.....................R..Y.B...Y.....W.....Y..R..YG.B....O..................B...R.B.W..O..W.....Y.....W...B.W.R...................R..Y.BR..W..R..YG.B....OG.........O.B.W..OO.Y...B.W.R."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  const spot = at(0, -2, -1); // Dx.B
  const p = fitColors(st, draftColors({ shape: st, removed: new Set(), added: new Set() }, paint)).problems.find((q) => q.slots.includes(spot))!;
  assert.equal(p.text, "This piece's circled white sticker has the wrong color. Its circled white sticker must be green, blue, red, or orange");
  assert.deepEqual(p.marks, [{ slot: spot, face: 3 }]);
});

test("edit: a one-sticker piece's wrong color names its sticker, circled", () => {
  // The halo outlines the whole piece; its one sticker is what is wrong, so it is circled.
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  colors[at(1, 1, 1) * 6 + U] = "R"; // the UFR core corner's white, now red
  const p = fitColors(st, colors).problems.find((q) => q.slots.includes(at(1, 1, 1)))!;
  assert.match(p.text, /^This core corner's sticker must be white or yellow, never red/);
  assert.deepEqual(p.marks, [{ slot: at(1, 1, 1), face: U }]);
});

test("edit: where no color fits a sticker, or a corner's colors go around it the wrong way, two stickers trade places, or another is named", () => {
  // From a play-tester's edit: an X-face corner with yellow facing away from the core and
  // orange and blue on its sides. No color there fits beside orange and blue: the yellow
  // belongs on a side. Trading it with either is a real piece, and the counts can't choose
  // yet (stickers without a color), so both are offered.
  const st = decodeState("X1:Aa..CaDaEa....Ha....Bn..JaKaLnMaNa..ZgQaViSaGjUjRlWiIiTjFxXiOv..Yl..bbaaPncadaeafagahasdjakq..4d..lq..2s3wmanaospw..raittauava..xuyazv9v7u..0v1a..qw..5a6awu8a..");
  const paint = [...".O.Y.B.......G.WO..RW..B.B..G..O.....O.....OW....O.............G.........O.B.Y...Y...........W...O.YG......B.............Y.....O..G..YG..O.YW.....W.....Y.....W.G..RG..Y.YB....YG......R...........OG......B...Y.....W.....Y.....GO..O.Y.O................G...W..B..W.....Y.....W.......G...O..Y..R.....R.G..........O..R..OG.R..Y.B...W............Y.......R....B..................R...G......B..R.....W...Y.W...W.O.G.O.B..W......G.R.W.R..Y.B......G..RY.R.....R....BR.W.Y.B.W..OR.W.G.R....."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  const corner = at(-1, -1, -2); // Bx.DL
  const p = fitColors(st, draftColors({ shape: st, removed: new Set(), added: new Set() }, paint)).problems.find((q) => q.slots.includes(corner))!;
  assert.equal(p.text, "This piece's yellow sticker has the wrong color. Its yellow and orange stickers should probably trade places. Or its yellow and blue stickers should");
  // A corner whose colors go around it the wrong way: a trade, not a mystery. With another
  // X-face corner's sticker not colored yet, both trades that make a real piece are offered.
  const solved = State.solved(XCUBE);
  const c = visibleColors(solved);
  const s = at(1, 1, 2); // Fx.UR
  [c[s * 6 + R], c[s * 6 + U]] = [c[s * 6 + U], c[s * 6 + R]];
  c[at(-1, 1, 2) * 6 + U] = UNPAINTED;
  const mirrored = fitColors(solved, c).problems.find((q) => q.slots.includes(s))!;
  assert.equal(mirrored.text, "No piece has white, green, and red arranged this way. Its white and red stickers should probably trade places. Or its green and red stickers should");
  // Where no trade fixes it either, another sticker is wrong too: the fixes that recolor it
  // as well are each said whole, naming the stickers and their colors.
  const two = visibleColors(solved);
  two[s * 6 + F] = "Y"; // yellow facing away from the core
  two[s * 6 + U] = "B";
  two[s * 6 + R] = "O"; // blue and orange beside it: neither a color nor a trade fits
  two[at(-1, 1, 2) * 6 + U] = UNPAINTED;
  assert.equal(
    fitColors(solved, two).problems.find((q) => q.slots.includes(s))!.text,
    "This piece's yellow sticker has the wrong color, and so does either its orange or blue sticker",
  );
});

test("edit: two corners painted alike are named as looking the same, without saying which sticker is wrong", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  const s = at(1, 1, 2); // twist Fx.UR in place, so it shows as Rx.UF does
  colors[s * 6 + F] = "R";
  colors[s * 6 + U] = "G";
  colors[s * 6 + R] = "W";
  const fit = fitColors(st, colors);
  assert.equal(fit.problems[0].text, "Two X-face corners look the same, but the puzzle has only one like that. One of them has a sticker with the wrong color");
  assert.deepEqual([...fit.problems[0].slots].sort(), [s, at(2, 1, 1)].sort());
});

test("edit: an outer piece turned against the outward-color rule is real pieces, but not possible", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  colors[at(0, 1, 2) * 6 + F] = "W"; // flip Fx.U in place: white out front, green on top
  colors[at(0, 1, 2) * 6 + U] = "G";
  const fit = fitColors(st, colors);
  assert.equal(fit.level, "pieces");
  assert.deepEqual(fit.problems, [{ text: "This piece's white sticker has the wrong color. Its white and green stickers should probably trade places", slots: [at(0, 1, 2)] }]);
});

test("edit: problems say what's wrong, and which slots they are about", () => {
  const st = State.solved(XCUBE);
  const say = (x: number, y: number, z: number, d: number, c: "W" | "Y" | "G" | "B" | "R" | "O") => {
    const colors = visibleColors(st);
    colors[at(x, y, z) * 6 + d] = c;
    return fitColors(st, colors).problems[0];
  };
  assert.deepEqual(say(1, -1, -2, 5, "O"), { text: "Red and orange can never be on the same piece. Its orange sticker should probably be blue", slots: [at(1, -1, -2)] });
  // Two orange stickers can't be told apart by color, so the hint marks the one it means:
  // the one painted over the green.
  const twoOrange = say(-1, 1, 2, F, "O");
  assert.equal(twoOrange.text, "No piece has two orange stickers. Its circled orange sticker should probably be green");
  assert.deepEqual(twoOrange.marks, [{ slot: at(-1, 1, 2), face: F }]);
  // A color no piece of that kind has: core corners are only white or yellow.
  assert.equal(say(1, -1, 1, 3, "B").text, "This core corner's sticker must be white or yellow, never blue. This sticker should be yellow");
  // Two stickers of a corner swapped: its colors exist, but go around it the other way.
  const swapped = visibleColors(st);
  swapped[at(-1, -1, -2) * 6 + 5] = "O";
  swapped[at(-1, -1, -2) * 6 + 1] = "B";
  assert.equal(fitColors(st, swapped).problems[0].text, "No piece has yellow, blue, and orange arranged this way. Its blue and orange stickers should probably trade places");
  // Look-alike core pieces: more painted than the puzzle has.
  const lookAlike = say(1, 1, 1, U, "Y");
  assert.equal(lookAlike.text, "Five core corners are yellow, but there can be only four like that. One of these should be white");
  assert.deepEqual([...lookAlike.slots].sort(), [at(1, 1, 1), at(1, -1, 1), at(-1, -1, 1), at(1, -1, -1), at(-1, -1, -1)].sort(), "names every spot competing for them");
  // Outer pieces with the same colors are not look-alikes, but the count works the same.
  const threeGreenOrange = say(-1, 0, -2, 5, "G");
  assert.equal(threeGreenOrange.text, "Three extension edges are green and orange, but there can be only two like that. On one of these, the green sticker should probably be blue");
  // The halo marks only the spots the hint can mean: on the third, blue would point out
  // where green must.
  assert.deepEqual([...threeGreenOrange.slots].sort(), [at(-1, 0, 2), at(-1, 0, -2)].sort());
});

test("edit: two spots wanting the one piece with a color pointing out are named together", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  colors[at(1, 0, 2) * 6 + F] = "R"; // flip the green-red side edge of the green extension
  colors[at(1, 0, 2) * 6 + R] = "G";
  const fit = fitColors(st, colors);
  assert.equal(fit.level, "pieces");
  assert.equal(fit.problems[0].text, "Two extension edges look the same, but the puzzle has only one like that. On one of these, the green and red stickers should probably trade places");
  assert.deepEqual([...fit.problems[0].slots].sort(), [at(1, 0, 2), at(2, 0, 1)].sort());
});

test("edit: no piece has opposite colors or two of one color (the reasons problems give)", () => {
  for (const c of XCUBE.pieces) {
    const cs = c.stickers.filter((x) => x);
    assert.equal(new Set(cs).size, cs.length);
    for (let k = 0; k < 6; k += 2) assert.ok(!(cs.includes(FACE_COLOR[k]) && cs.includes(FACE_COLOR[k + 1])), `${c.name} has opposite colors`);
  }
});

// ---- Reachable: whether turns can make some state that shows the painted colors.

/** Trades the pieces in two slots as taking them out and putting them back would, each turned the one way turns allow there. */
const tradeOuter = (st: State, a: number, b: number) => {
  const [ia, ib] = [st.occ[a], st.occ[b]];
  [st.occ[a], st.ori[a], st.occ[b], st.ori[b]] = [ib, xCubeRanking.rotsTo(ib, a)[0], ia, xCubeRanking.rotsTo(ia, b)[0]];
};

test("edit: when the first fit can't be reached but another can, the colors are valid", () => {
  // Two outer corners traded: with every other piece left alone no turns make this, but
  // trading look-alike core pieces that show the same makes it reachable.
  const st = after("U F2 r U'");
  tradeOuter(st, at(2, 1, 1), at(-1, 1, -2));
  assert.match(unreachableReason(st)!, /two outer pieces are swapped/);
  const colors = visibleColors(st);
  const fit = fitColors(st, colors);
  assert.equal(fit.level, "reachable");
  assert.deepEqual(fit.problems, []);
  assert.equal(unreachableReason(fit.state!), null);
  assert.deepEqual(visibleColors(fit.state!), colors, "shows exactly the painted colors");
  assert.ok(!fit.state!.equals(st), "by a state other than the first fit");
  const moved = [...Array(XCUBE.numSlots).keys()].filter((s) => fit.state!.occ[s] !== st.occ[s] || fit.state!.ori[s] !== st.ori[s]);
  assert.ok(moved.every((s) => !["outerCorner", "outerEdge"].includes(XCUBE.pieces[st.occ[s]].kind)), "leaving every outer corner and edge where it was painted");
});

test("edit: any outer pieces traded, in or out of shape, leave colors turns can reach", () => {
  // The paint can't force a swap or flip parity: look-alike and unseen core pieces
  // absorb every one (the argument is at the top of src/core/edit.ts).
  let seed = 20261110;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >>> 12) % n);
  let unreachableFirst = 0;
  for (let trial = 0; trial < 200; trial++) {
    const st = State.solved(XCUBE);
    for (let i = rnd(25); i > 0; i--) applyTurn(st, { def: rnd(XCUBE.moves.length), amount: (1 + rnd(3)) as 1 | 2 | 3 });
    for (const kind of ["outerCorner", "outerEdge"] as XCubeKind[]) {
      const slots = [...Array(XCUBE.numSlots).keys()].filter((s) => st.occ[s] >= 0 && XCUBE.pieces[st.occ[s]].kind === kind);
      for (let i = rnd(4); i > 0; i--) {
        const [a, b] = [slots[rnd(slots.length)], slots[rnd(slots.length)]];
        if (a !== b) tradeOuter(st, a, b);
      }
    }
    if (unreachableReason(st)) unreachableFirst++;
    const colors = visibleColors(st);
    const fit = fitColors(st, colors);
    assert.equal(fit.level, "reachable", `trial ${trial}`);
    assert.equal(unreachableReason(fit.state!), null, `trial ${trial}`);
    assert.deepEqual(visibleColors(fit.state!), colors, `trial ${trial}`);
  }
  assert.ok(unreachableFirst > 50, `the sample includes first fits turns can't reach (${unreachableFirst})`);
});

test("edit: center colors arranged as no turns arrange them can't be reached", () => {
  const st = State.solved(XCUBE);
  const [fx, bx, rx, lx] = [at(0, 0, 2), at(0, 0, -2), at(2, 0, 0), at(-2, 0, 0)];
  // Red and orange traded: each color is still opposite its partner, but they go around the other way.
  const mirrored = visibleColors(st);
  mirrored[rx * 6 + R] = "O";
  mirrored[lx * 6 + L] = "R";
  let fit = fitColors(st, mirrored);
  assert.equal(fit.level, "possible");
  assert.deepEqual(visibleColors(fit.state!), mirrored, "still shows a state with the paint");
  assert.equal(fit.problems.length, 1);
  // Any two opposite centers trading places turns the order back, so the hint offers each.
  assert.equal(fit.problems[0].text, "Wrong center color order. The white and yellow centers should maybe trade places. Or the green and blue centers should trade places. Or the red and orange centers should trade places");
  assert.deepEqual([...fit.problems[0].slots].sort(), [fx, bx, rx, lx, at(0, 1, 0), at(0, -1, 0)].sort(), "names every center that shows");
  // Red and green traded: red ends up opposite blue.
  const apart = visibleColors(st);
  apart[rx * 6 + R] = "G";
  apart[fx * 6 + F] = "R";
  fit = fitColors(st, apart);
  assert.equal(fit.level, "possible");
  // Of every arrangement turns can make, one trade puts them back: the halo marks those two.
  assert.equal(fit.problems[0].text, "Opposite centers must be red and orange, green and blue, or white and yellow. The green and red centers should probably trade places");
  assert.deepEqual([...fit.problems[0].slots].sort(), [fx, rx].sort());
  // Slices move the centers, and that arrangement is fine.
  const sliced = after("M S' E2 R");
  assert.equal(fitColors(sliced, visibleColors(sliced)).level, "reachable");
  // Out of shape, a center without an extension shows its own color.
  const turned = after("M");
  const colors = visibleColors(turned);
  const [up, down] = [at(0, 2, 0), at(0, -2, 0)];
  [colors[up * 6 + U], colors[down * 6 + 3]] = [colors[down * 6 + 3], colors[up * 6 + U]];
  fit = fitColors(turned, colors);
  assert.equal(fit.level, "possible");
  assert.match(fit.problems[0].text, /^Wrong center color order\. The white and yellow centers should maybe trade places\./);
});

test("edit: core corners twisted as no turns twist them are refused, naming none", () => {
  const st = State.solved(XCUBE);
  const corner = at(1, 1, 1);
  st.ori[corner] = xCubeRanking.rotsTo(st.occ[corner], corner).find((o) => o !== st.ori[corner])!; // a core corner twisted in place
  const fit = fitColors(st, visibleColors(st));
  assert.equal(fit.level, "possible");
  assert.deepEqual(fit.problems, [{ text: "The core corners can't all be oriented as they are now. One of them needs to be rotated", slots: [] }]);
});

// ---------------------------------------------------------------- shape editing

const draft = (st = State.solved(XCUBE)): Draft => ({ shape: st.clone(), removed: new Set(), added: new Set() });
const OUTER = [...Array(XCUBE.numSlots).keys()].filter((s) => XCUBE.slotPos[s].some((c) => Math.abs(c) === 2));
/** The bare outer spots against core slot c. */
const bareOf = (d: Draft, c: number) => OUTER.filter((n) => !draftFilled(d, n) && XCUBE.slotPos[n].every((v, i) => v === XCUBE.slotPos[c][i] || (Math.abs(v) === 2 && XCUBE.slotPos[c][i] === Math.sign(v))));
const texts = (d: Draft) => draftProblems(d).map((p) => p.text);
/** The paint a draft's shape shows, every sticker of it as on a solved puzzle. */
const solvedPaint = (d: Draft): (Color | undefined)[] => draftColors(d, []).map((c, i) => (c === UNPAINTED ? (FACE_COLOR[i % 6] as Color) : undefined));

test("edit: an extension piece on a core corner comes and goes alone, and the line names the corner", () => {
  const d = draft();
  const tap = draftTap(d, at(2, 1, 1))!; // Rx.UF
  assert.deepEqual(tap.carries, [], "nothing turns");
  const paint = repaint(visibleColors(State.solved(XCUBE)) as (Color | undefined)[], tap);
  assert.equal(paint[at(1, 1, 1) * 6 + U], "W", "the corner's own sticker keeps its paint");
  assert.equal(paint[at(1, 1, 1) * 6 + R], undefined, "the side it bares shows its own color, none here: its red, away from the core, is no core piece's");
  assert.equal(paint[at(2, 1, 1) * 6 + R], "R", "the red stays with its spot");
  assert.equal(paint[at(2, 0, 1) * 6 + U], "W", "its top's white falls onto the piece below it");
  assert.equal(paint[at(2, 1, 0) * 6 + F], "G", "its front's green onto the piece behind it");
  assert.ok(!draftFilled(d, at(2, 1, 1)) && draftFilled(d, at(1, 1, 2)), "only the tapped piece goes");
  // Either bare spot gives the corner two again, but only the one it came from keeps the
  // corners' twists whole, so only that one is haloed.
  assert.deepEqual(draftProblems(d).map((p) => p.text), ["This core corner has only one extension, but it has to have two. Add an extension to this corner, probably here"]);
  assert.deepEqual([...draftProblems(d)[0].slots].sort(), [at(1, 1, 1), at(2, 1, 1)].sort(), "the halo marks the corner and the spot it came from");
  draftTap(d, at(1, 2, 1)); // its top gets one: two again, but not where they were
  assert.deepEqual(draftProblems(d), [], "two extensions on every core corner");
  assert.equal(d.removed.size + d.added.size, 0, "made of real pieces at once");
  assert.deepEqual(bareOf(d, at(1, 1, 1)), [at(2, 1, 1)], "the right side is the bare one now");
  // One corner turned alone: no turns leave the corners so.
  const fit = fitColors(d.shape, visibleColors(d.shape));
  assert.equal(fit.level, "possible");
  assert.deepEqual(fit.problems.map((p) => p.text), ["The core corners can't all be oriented as they are now. One of them needs to be rotated"]);
  assert.deepEqual(fit.problems[0].slots, [], "any corner may be the wrong one, so none is named");
  // Three on one corner, and none on a core edge, each named.
  const e = draft();
  draftTap(e, at(1, 2, 1)); // UFR's bare top
  draftTap(e, at(0, 1, 2)); // UF's one extension
  // The corner is hidden on every side, so its halo is on all three extensions: the one to
  // take away is circled as a whole piece.
  const three = draftProblems(e)[0];
  assert.deepEqual(three.marks, three.taps!.map((slot) => ({ slot, face: -1 })));
  assert.deepEqual(draftProblems(e).map((p) => p.text).slice(0, 2), ["This core corner has three extensions, but it can have only two. Remove an extension from this corner, probably the circled one", "This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots"]);
  const f = draft();
  draftTap(f, at(2, 1, 1));
  draftTap(f, at(-2, 1, 1)); // UFR and UFL down to one each
  // Each corner is fixed on its own, so each is a problem of its own, its halo on its own spots.
  const [one, other] = draftProblems(f);
  assert.equal(one.text.split(". ")[0], "This core corner has only one extension, but it has to have two");
  assert.equal(other.text.split(". ")[0], "This core corner has only one extension, but it has to have two");
  const right = [at(2, 1, 1), at(1, 2, 1)], left = [at(-2, 1, 1), at(-1, 2, 1)];
  // Each halo is on its corner and that corner's spots.
  const side = (p: { slots: number[] }) => {
    const spots = p.slots.filter((t) => t !== at(1, 1, 1) && t !== at(-1, 1, 1));
    return spots.every((t) => right.includes(t)) && p.slots.includes(at(1, 1, 1)) ? "right" : spots.every((t) => left.includes(t)) && p.slots.includes(at(-1, 1, 1)) ? "left" : "both";
  };
  assert.deepEqual([side(one), side(other)].sort(), ["left", "right"], `each halo is on its own corner's spots (${one.slots}; ${other.slots})`);
});

test("edit: tapping a core corner turns it through its three ways, and a core single edge over", () => {
  const d = draft();
  const UFR = at(1, 1, 1);
  const ways = [bareOf(d, UFR)];
  for (let i = 0; i < 3; i++) {
    assert.ok(draftTap(d, UFR), "the tap turns the corner");
    ways.push(bareOf(d, UFR));
  }
  assert.deepEqual(ways, [[at(1, 2, 1)], [at(2, 1, 1)], [at(1, 1, 2)], [at(1, 2, 1)]], "clockwise as seen from outside: up, right, front, and back up");
  const UF = at(0, 1, 1);
  draftTap(d, UF);
  assert.deepEqual(bareOf(d, UF), [at(0, 1, 2)], "the edge's bare side goes from up to front");
  assert.equal(draftTap(d, at(1, 0, 1)), null, "a core edge with two extension pieces has nothing to turn to");
  assert.equal(draftTap(d, at(0, 0, 1)), null, "a tap on a center does nothing");
});

test("edit: an extension taken off and put back shows its colors again, and the core face it covered its own", () => {
  const d = draft();
  const start = visibleColors(d.shape) as (Color | undefined)[];
  const spot = at(2, 0, 1); // Rx.F
  let paint = repaint(start, draftTap(d, spot)!); // off
  paint = repaint(paint, draftTap(d, spot)!); // and back
  assert.deepEqual(paint.slice(spot * 6, spot * 6 + 6), start.slice(spot * 6, spot * 6 + 6));
  assert.equal(fitColors(d.shape, draftColors(d, paint)).level, "reachable");
  // A core face's color comes back when the extension put on it is taken off again.
  const e = draft();
  let p2 = visibleColors(e.shape) as (Color | undefined)[];
  const top = at(0, 2, 1); // the bare top of the UF core edge, white
  p2 = repaint(p2, draftTap(e, top)!); // an extension on it
  assert.equal(p2[top * 6 + U], undefined, "the extension doesn't take the white");
  p2 = repaint(p2, draftTap(e, top)!); // and off again
  assert.equal(draftColors(e, p2)[at(0, 1, 1) * 6 + U], "W", "the core edge shows its white again");
});

test("edit: a piece comes or goes alone, and the shape may be wrong meanwhile", () => {
  const d = draft();
  let paint = visibleColors(d.shape) as (Color | undefined)[];
  const tap = draftTap(d, at(2, 0, 1))!; // Rx.F, one of two on the FR double edge
  assert.deepEqual(tap.carries, [], "nothing moves");
  assert.deepEqual(tap.unpaint.filter((f) => Math.floor(f / 6) === at(1, 0, 1)), [], "the core edge keeps its own colors, the face it bares too");
  paint = repaint(paint, tap);
  assert.equal(paint[at(1, 0, 1) * 6 + R], undefined, "the core edge it bared shows its own color, none here: no core piece shows red");
  assert.equal(paint[at(2, 0, 0) * 6 + F], "G", "and its front's green onto the extension center behind it");
  assert.equal(paint[at(2, 0, 1) * 6 + R], "R", "its red stays with its spot, unseen");
  assert.equal(paint[at(0, 1, 2) * 6 + F], "G", "the others keep their paint");
  assert.equal(draftColors(d, paint)[at(1, 0, 1) * 6 + R], UNPAINTED, "and the core edge shows a sticker to color");
  assert.deepEqual([...d.removed], [at(2, 0, 1)]);
  assert.deepEqual(texts(d), ["Only three core edges have two extensions, but there must be four. An extension should probably be added in one of these spots"]);
  assert.ok(draftSpots(d).includes(at(2, 0, 1)), "its spot is one a tap can fill again");
  paint = repaint(paint, draftTap(d, at(0, 2, 1))!); // the bare top of the UF single edge gets a piece
  assert.equal(paint[at(0, 2, 1) * 6 + U], undefined, "a piece that comes doesn't take the white it covers: none shows white facing up there");
  assert.equal(paint[at(0, 1, 1) * 6 + U], "W", "the core edge keeps its white, unseen");
  assert.equal(paint[at(0, 2, 1) * 6 + F], undefined, "its other stickers are not painted yet");
  assert.deepEqual(texts(d), [], "four double edges again");
  assert.equal(d.removed.size + d.added.size, 0, "a shape the puzzle can have is made of real pieces at once");
  assert.ok(draftFilled(d, at(0, 2, 1)) && !draftFilled(d, at(2, 0, 1)));
  assert.equal(fitColors(d.shape, visibleColors(d.shape)).level, "reachable", "what it shows can be reached");
  // One too many double edges names them all.
  draftTap(d, at(0, 2, -1));
  const [five] = draftProblems(d);
  assert.equal(five.text, "Five core edges have two extensions, but there can be only four. One of these extensions should probably be removed");
  assert.ok(five.slots.includes(at(0, 2, -1)), `the one just put on is among those to take off (${five.slots})`);
});

test("edit: extension centers come and go alone, and the two faces without one must be opposite", () => {
  const d = draft();
  draftTap(d, at(2, 0, 0)); // Rx
  assert.deepEqual(texts(d), ["Only three centers have an extension center, but there must be four. An extension center should probably be added here"]);
  assert.deepEqual(draftProblems(d)[0].slots, [at(2, 0, 0)], "the halo marks the spot it came from (the problem names no center)");
  draftTap(d, at(0, 2, 0)); // one over the up center
  assert.deepEqual(texts(d), ["The two centers without an extension center must be opposite each other. An extension center should probably be added in one of these spots"]);
  assert.ok([at(1, 0, 0), at(0, -1, 0)].every((c) => draftProblems(d)[0].slots.includes(c)), "the two centers it names are haloed, with the spots to fill");
  draftTap(d, at(0, 2, 0));
  draftTap(d, at(-2, 0, 0)); // Lx: now up, down, left and right are bare, and front and back have theirs
  draftTap(d, at(0, 2, 0));
  draftTap(d, at(0, -2, 0));
  assert.deepEqual(texts(d), []);
  assert.equal(d.removed.size + d.added.size, 0);
  assert.equal(XCUBE.pieces[d.shape.occ[at(0, 2, 0)]].kind, "extCenter", "a real extension center is there");
});

test("edit: the stickers a shape shows follow from each piece's own spot, right or wrong", () => {
  for (const st of [State.solved(XCUBE), after("F f R U"), after("M R S' x")]) {
    const d = draft(st);
    assert.deepEqual(draftColors(d, visibleColors(st) as (Color | undefined)[]), visibleColors(st), "a real shape shows what the position shows");
  }
  const d = draft();
  draftTap(d, at(0, 2, 1)); // a piece over the UF single edge: the shape is wrong
  const shows = draftColors(d, []);
  assert.equal(shows[at(0, 2, 1) * 6 + U], UNPAINTED, "the piece put in shows a sticker on top, not painted yet");
  assert.equal(shows[at(0, 2, 1) * 6 + F], UNPAINTED);
  assert.equal(shows[at(0, 1, 1) * 6 + U], undefined, "the core edge under it is covered");
  assert.equal(shows[at(0, 1, 1) * 6 + F], undefined, "a core edge with pieces on both sides has no sticker showing");
  const paint: (Color | undefined)[] = [];
  paint[at(0, 2, 1) * 6 + U] = "W";
  assert.equal(draftColors(d, paint)[at(0, 2, 1) * 6 + U], "W", "a sticker can be painted while the shape is wrong");
});

test("edit: a core piece's sticker can be painted where it is drawn, whatever the shape", () => {
  // A core corner left with one extension has two bare sides; its sticker is drawn on top, so it is on top.
  const d = draft();
  draftTap(d, at(1, 1, 2)); // the front extension's up-right piece taken off the UFR core corner
  const shows = draftColors(d, []);
  assert.equal(shows[at(1, 1, 1) * 6 + U], UNPAINTED, "the core corner's sticker, on top as drawn, can be painted");
  assert.equal(shows[at(1, 1, 1) * 6 + F], null, "its other bare side is plastic");
  const paint: (Color | undefined)[] = [];
  paint[at(1, 1, 1) * 6 + U] = "Y";
  assert.equal(draftColors(d, paint)[at(1, 1, 1) * 6 + U], "Y", "and takes the paint");
});

test("edit: a sticker not painted yet fits any color", () => {
  const st = after("R U");
  const colors = visibleColors(st);
  const some = colors.map((c, i) => (c && i % 5 === 0 ? UNPAINTED : c));
  const fit = fitColors(st, some);
  assert.equal(fit.level, "reachable");
  assert.ok(fit.state!.equals(st), "the unpainted stickers take the colors of the position");
  const wrong = some.slice();
  const i = wrong.findIndex((c, k) => c === "W" && k % 5 !== 0);
  wrong[i] = "Y";
  const j = wrong.findIndex((c, k) => c && c !== UNPAINTED && k !== i && Math.floor(k / 6) === Math.floor(i / 6));
  if (j >= 0) assert.notEqual(fitColors(st, wrong).level, "reachable", "a wrong color still shows up beside unpainted ones");
});

test("edit: any shape is reached by tapping only what differs, and then fits what it shows", () => {
  const rnd = (() => {
    let seed = 11;
    return (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >>> 8) % n);
  })();
  const scramble = () => {
    const st = State.solved(XCUBE);
    for (let i = 0; i < 25; i++) applyTurn(st, { def: rnd(XCUBE.moves.length), amount: (1 + rnd(3)) as 1 | 2 | 3 });
    return st;
  };
  for (let n = 0; n < 30; n++) {
    const [from, to] = [scramble(), scramble()];
    const d = draft(from);
    for (let guard = 0; guard < 200; guard++) {
      const wrong = OUTER.filter((s) => draftFilled(d, s) !== to.occ[s] >= 0 && (draftFilled(d, s) || draftSpots(d).includes(s)));
      if (!wrong.length) break;
      assert.ok(draftTap(d, wrong[rnd(wrong.length)]), "every tap on a spot that differs does something");
    }
    assert.equal(d.removed.size + d.added.size, 0, `scramble ${n}: the shape is right, made of real pieces`);
    assert.equal(d.shape.shapeKey(), to.shapeKey(), `scramble ${n}: the shape is the one wanted`);
    const fit = fitColors(d.shape, visibleColors(to));
    assert.equal(fit.level, "reachable", `scramble ${n}: the real colors fit (${fit.problems[0]?.text})`);
  }
  assert.ok(solvedPaint(draft()).filter(Boolean).length > 0);
});

test("edit: a one-sticker hint is said plainly, and left out when it names every color the kind can have", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  // Two core corners colored wrong, one from each color: the counts leave both white and
  // yellow, which the problem already says.
  colors[at(1, -1, 1) * 6 + 3] = "B";
  colors[at(1, 1, 1) * 6 + 2] = "G";
  assert.deepEqual(fitColors(st, colors).problems.map((p) => p.text).sort(), ["This core corner's sticker must be white or yellow, never blue", "This core corner's sticker must be white or yellow, never green"]);
});

test("edit: a hint offers only the fixes that fit the likeliest fix of every spot of its kind", () => {
  // From a play-tester's edit. Alone, each of these spots could be fixed four ways, each
  // recoloring all three stickers; counting every X-face corner together leaves one way,
  // recoloring one sticker, or two trading places.
  const st = decodeState("X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF");
  const colors = [...".O.W.G.......R.WG..G...R.......O..Y........GY....OB.W........Y.O.........R.Y.G...Y...W.......Y...Y.OB..G...O.......Y...........B..R..YG..O.Y......W.......W........YR..B.......BR.W..........Y.....OY....Y.G...O.................WR......G................B............Y........G.....R.R...G..O..G.........G..W.YG..R........W..R.BY..............O..Y..GR.W....RW.....W.........Y.......O.Y..B..W.....R.....Y...O.Y.G.........................W..G..B..YR.............O...W.Y.W..OB.O...G.W.R."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  const texts = fitColors(st, colors).problems.map((p) => p.text);
  assert.ok(texts.includes("No piece has yellow, blue, and red arranged this way. Its red sticker should probably be orange"), texts.join("\n"));
  assert.ok(texts.includes("No piece has white, green, and red arranged this way. Its white and red stickers should probably trade places"), texts.join("\n"));
  assert.ok(texts.includes("This piece's white sticker has the wrong color. Its green sticker should probably be blue, and its white sticker should be red"), texts.join("\n"));
  for (const t of texts) assert.ok((t.match(/\. Or /g) ?? []).length <= 2, t);
});

test("edit: one sticker's colors merge, up to three", () => {
  const st = State.solved(XCUBE);
  const colors = visibleColors(st);
  const paint = (x: number, y: number, z: number, d: number, c: Color) => (colors[at(x, y, z) * 6 + d] = c);
  paint(-1, 0, 2, 1, "W");
  paint(0, -1, 0, 3, "G");
  paint(0, -1, 2, 3, "G");
  paint(2, -1, 0, 0, "G");
  assert.ok(fitColors(st, colors).problems.some((p) => p.text === "No piece has two green stickers. One of its green stickers should maybe be yellow, red, or orange"));
});

test("edit: a center's hint names only a color its kind of center can have", () => {
  // From a play-tester's edit: no center shows blue, but the core center painted red can
  // only be white or yellow, and the other core center is white.
  const st = decodeState("X2:ENXT MPGI RKFS LMAK NOZS GBQQ CXFR GDCZ LLFV QQCA IFKP");
  const colors = [...".R.B.Y.O.G...R.BW........G.....O..Y..GW..O.OG....BO.Y....................Y.O.G...Y.....W.....Y...W.BO..B...O.Y.................R..B..YG..O..W...........Y....RW.B........WB............O.Y...R...................Y.........W.....YO............R....W..................Y..............G.W...R..B..Y.....O.W.W..B.RR..G........G..W.YO..............W..O..WB.O....BW...............W..................R..Y...Y.....B.Y.O.Y.G..R......W.B.O.......O..W..G..BR.......O.....R...W.O.Y..BB.B........."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  const texts = fitColors(st, colors).problems.map((p) => p.text);
  assert.ok(texts.includes("This core center's sticker must be white or yellow, never red. This sticker should be yellow"), texts.join("\n"));
  assert.ok(texts.includes("This extension center's sticker must be green, blue, red, or orange, never yellow. This sticker should be blue"), texts.join("\n"));
});

test("edit: several wrong centers are each given a different missing color", () => {
  // From a play-tester's edit: every extension center painted red. Three must change, to
  // the three colors no center shows, not all to the one opposite their red neighbors.
  const st = decodeState("X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS");
  const colors = [...".R.Y.G.B.R...O.YG..G...Y.R.....O..G..OW..B.GW....OW.G....................O.Y.B...Y.....Y.....W...O.YG..O...W...................B..O..OW..B..Y.....Y.....W....OW.G........................................G.R...W.....Y.....W.....YR......R................R...R..Y..W.....W.....W.....W.B.....................................R..Y.B...W.....Y.....W..R..YG.R....B..................R...G.G.W..R..Y.....Y.....Y...R.W.G...................R..Y.BB..O..O..YB.B....YR.....G...O.R.W..BO.Y...B.W.R."].map((c) => (c === "." ? undefined : c)) as (Color | undefined)[];
  assert.ok(fitColors(st, colors).problems.some((p) => p.text === "Four centers are red, but there can be only one like that. Three of these should be green, blue, and orange, one each"));
});

test("edit: a core corner with no extensions is said to have none, not one", () => {
  const d = draft();
  draftTap(d, at(2, 1, 1)); // Rx.UF
  draftTap(d, at(1, 1, 2)); // Fx.UR: the UFR corner has none left
  assert.equal(draftProblems(d)[0].text.split(". ")[0], "This core corner has no extensions, but it has to have two");
  // It needs two, and the hint says so; the twists keep only the spots they came from.
  assert.equal(draftProblems(d)[0].text, "This core corner has no extensions, but it has to have two. Add two extensions to this corner, probably in these spots");
  assert.deepEqual([...draftProblems(d)[0].taps!].sort(), [at(2, 1, 1), at(1, 1, 2)].sort());
});

test("edit: a core piece with two bare faces has its sticker where the shape hint leaves bare, or where a tap puts it", () => {
  // The owner's edit: a core corner with one extension, its old sticker face where the hint
  // says to add the second. The sticker was drawn there, under the hint's glass box, and
  // the face it will end up on was plastic that no color could be put on.
  const byName = (n: string) => [...Array(XCUBE.numSlots).keys()].find((t) => XCUBE.slotName(t) === n)!;
  const d: Draft = {
    shape: decodeState("X2:ILTM DXAJ WSWD CZQG RYFO FCYC WCCH HOKS BJYM HRFZ KKUS"),
    removed: new Set(["Bx.UL", "Bx.UR", "Fx.L", "Fx.DL", "Fx.D", "Fx.DR", "Fx.R"].map(byName)),
    added: new Set(["Ux.L", "Ux.BL", "Ux.B", "Ux.BR", "Ux.F", "Dx.F", "Dx.FR"].map(byName)),
  };
  const corner = byName("DFL"), D = 3;
  const hint = draftProblems(d).find((p) => p.slots.includes(corner))!;
  assert.match(hint.text, /^This core corner has only one extension, but it has to have two\. Add an extension to this corner, probably here$/);
  assert.deepEqual(hint.taps, [byName("Dx.FL")], "the hint fills the spot below it");
  const shows = draftColors(d, []);
  assert.equal(shows[corner * 6 + F], UNPAINTED, "so its sticker is on the front, to be colored");
  assert.equal(shows[corner * 6 + D], null, "and the face the hint covers is plastic");
  // A tap with a color on the plastic face puts the sticker there instead.
  assert.equal(stickerChoice(d, corner, D), byName("Dx.FL"));
  assert.equal(stickerChoice(d, corner, F), byName("Fx.DL"));
  d.faces = new Map([[corner, byName("Dx.FL")]]);
  const moved = draftColors(d, []);
  assert.equal(moved[corner * 6 + D], UNPAINTED);
  assert.equal(moved[corner * 6 + F], null);
  // A piece with only one bare face has nothing to choose.
  const edge = byName("DL");
  assert.equal([0, 1, 2, 3, 4, 5].map((dir) => stickerChoice(d, edge, dir)).filter((n) => n >= 0).length, 0);
});
