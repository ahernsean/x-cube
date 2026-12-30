import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { PYRAMINX as P, XCUBE, CUBE3, AXIS_CUBE, State, applyTurn, applyTurns, offersDoubleTurns } from "../src/core/puzzle.ts";
import { parseAlg, formatAlg, notationHelp } from "../src/core/notation.ts";
import { decodeState, encodeState, encodeSlots } from "../src/core/serialize.ts";
import { ROTATIONS, ROT_INV, matVec } from "../src/core/geometry.ts";
import { swipeLayers } from "../src/web/swipe.ts";
import { fitColors, visibleColors } from "../src/core/edit.ts";
import { PAINT_FACES } from "../src/core/paint-faces.ts";

test("pyraminx names: points own letters and opposite faces own colors", () => {
  assert.deepEqual(P.views.buttons.map(view => view.label), ["Yellow", "Green", "Red", "Blue"]);
  assert.deepEqual(P.flatView!.faces.map(face => face.name), ["Yellow", "Green", "Red", "Blue"]);
  assert.deepEqual(P.turnedOver!.flatView!.faces.map(face => face.name), ["Yellow", "Green", "Red", "Blue"]);
  assert.deepEqual(P.edgeLabels!.map(label => label.kind), [...Array(4).fill("point"), ...Array(4).fill("color")]);
  assert.deepEqual(P.edgeLabels!.slice(0, 4).map(label => label.letter), ["U", "B", "L", "R"]);
  assert.deepEqual(P.edgeLabels!.slice(0, 4).map(label => label.word), ["Up", "Back", "Left", "Right"]);
  assert.deepEqual(P.edgeLabels!.slice(0, 4).map(label => label.overWord), ["Down", "Back", "Right", "Left"]);
  for (let i = 0; i < 4; i++) {
    const point = P.edgeLabels![i], face = P.edgeLabels![i + 4];
    assert.equal(point.colorSlotAt!(State.solved(P)), i);
    assert.deepEqual(point.colors!.slice().sort(), P.colors.filter((_, j) => j !== i).sort());
    assert.ok(point.direction.every((v, j) => Math.abs(v + face.direction[j] * Math.sqrt(3)) < 1e-8));
    for (const label of [point, face]) {
      const aimed = new THREE.Vector3(...label.direction).normalize().applyQuaternion(new THREE.Quaternion(...label.view.orientation));
      assert.ok(aimed.z > 1 - 1e-8 && Math.abs(aimed.x) < 1e-8 && Math.abs(aimed.y) < 1e-8);
    }
  }
  assert.deepEqual(P.turnedOver!.viewLabels, {});
});

test("pyraminx names: point views put the held top above each point", () => {
  const screen = (view: readonly [number, number, number, number], direction: readonly number[]) =>
    new THREE.Vector3(...direction).applyQuaternion(new THREE.Quaternion(...view));
  for (let i = 0; i < 4; i++) {
    const point = P.edgeLabels![i];
    const up = i === 0 ? P.landmarkDirs[1] : P.edgeLabels![0].direction;
    const overUp = i === 0 ? P.edgeLabels![1].direction : P.landmarkDirs[0];
    for (const [view, top] of [[point.view.orientation, up], [point.view.overOrientation!, overUp]] as const) {
      assert.ok(screen(view, point.direction).normalize().z > 0.99, `${point.letter} faces the viewer`);
      assert.ok(screen(view, top).y > 0.5, `${point.letter} keeps the held top above it`);
    }
  }
});

test("pyraminx names: a tip turn rotates the three colors in its point pill", () => {
  const st = State.solved(P), point = P.edgeLabels![0];
  const before = point.colorsAt!(st);
  applyTurns(st, parseAlg("u", P));
  const after = point.colorsAt!(st);
  assert.deepEqual(after.slice().sort(), before.slice().sort());
  assert.notDeepEqual(after, before);
});

test("pyraminx: the tetrahedron has twelve symmetries and thirty-six stickers", () => {
  assert.equal(P.symmetries.length, 12);
  assert.equal(P.numSlots, 14);
  assert.equal(P.pieces.reduce((n,p) => n + p.faces.filter(f => f.sticker).length, 0), 36);
  for (const p of P.pieces) {
    const stickers = p.faces.filter(f => f.sticker);
    assert.equal(stickers.length, p.kind === "edge" ? 2 : 3);
    assert.ok(stickers.every(f => f.vertices.length === 3));
    assert.ok(stickers.every(f => Math.abs(Math.hypot(...f.vertices[0].map((x, i) => x - f.vertices[1][i])) - 1) < 1e-8));
  }
  for (const color of P.colors) assert.equal(P.pieces.flatMap(p => p.faces).filter(f => f.sticker?.color === color).length, 9);
});

test("pyraminx: each turn but z2 has order three and tips turn alone", () => {
  for (const [def, move] of P.moves.entries()) {
    const st = State.solved(P), before = st.clone();
    assert.equal(move.order, move.turnsOver ? 2 : 3, move.name);
    for (let i=0;i<move.order;i++) assert.ok(applyTurn(st,{def,amount:1}));
    assert.ok(st.equals(before), move.name);
    if (move.kind === "outer") assert.deepEqual(move.slots.map(s => P.pieces[s].kind), ["tip"]);
  }
  const st = State.solved(P); applyTurns(st, parseAlg("U3", P)); assert.ok(st.equals(State.solved(P)));
});

test("pyraminx: U L follows the checked five-edge cycle", () => {
  const st = State.solved(P); applyTurns(st, parseAlg("U L", P));
  const cycle = ["UB", "UR", "LR", "BL", "UL"];
  for (let i=0;i<cycle.length;i++) {
    const from = P.pieces.find(p => p.name === cycle[i])!;
    const dest = P.pieces.find(p => p.name === cycle[(i+1)%cycle.length])!.home;
    assert.equal(st.occ[dest], from.id);
  }
});

test("pyraminx: landmarks stay fixed through axial twists", () => {
  const st = State.solved(P);
  const before = P.landmarkDirs.map((_,i) => P.landmark(st,i)!.colors[0]);
  applyTurns(st, parseAlg("U L R B u l r b", P));
  assert.deepEqual(P.landmarkDirs.map((_,i) => P.landmark(st,i)!.colors[0]), before);
  assert.deepEqual(before.slice(0,2), ["Y", "G"]);
});

test("pyraminx: state indexes and codes round trip sampled positions", () => {
  const ranking = P.stateCode.ranking; assert.equal(ranking.positions, 2n * 906992640n);
  for (let i=0n;i<1000n;i++) {
    const index: bigint = i * 906997n % ranking.positions, st = new State(P);
    ranking.unrank(index,st); assert.equal(ranking.rank(st), index);
    assert.ok(decodeState(encodeState(st)).equals(st)); assert.ok(decodeState(encodeSlots(st)).equals(st));
  }
  const mixed = State.solved(P);
  let seed = 19;
  for (let i = 0; i < 300; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const def = seed % P.moves.length, amount = 1 + ((seed >>> 16) % (P.moves[def].order - 1));
    assert.ok(applyTurn(mixed, {def, amount}));
    const code = encodeState(mixed);
    assert.match(code, /^P2:/, `turn ${i} remains reachable`);
    assert.ok(decodeState(code).equals(mixed), `turn ${i} round trips`);
  }
});


test("state codes: the Pyraminx check fits thirteen letters and catches local errors", () => {
  const {positions} = P.stateCode.ranking, {checkPrime: prime, checkRemainder: remainder, letters} = P.stateCode.index;
  const isPrime = (n: bigint) => { if (n < 2n) return false; for (let d = 2n; d * d <= n; d++) if (n % d === 0n) return false; return true; };
  const limit = (26n ** BigInt(letters) - 1n - remainder) / (positions - 1n);
  assert.equal(letters, 13);
  assert.ok(isPrime(prime));
  for (let p = prime + 1n; p <= limit; p++) assert.ok(!isPrime(p), `${p} is a larger check prime that fits`);
  assert.ok((positions - 1n) * prime + remainder < 26n ** BigInt(letters));
  assert.ok(prime > 26n ** 6n);
  for (let d = 1n; d < BigInt(letters); d++) assert.notEqual((26n ** d - 1n) % prime, 0n);
});

test("pyraminx: rotation notation and the twelve holding orientations round trip", () => {
  assert.equal(P.symmetryTurns.length, 12);
  assert.equal(new Set(P.symmetryTurns.map(s => s.rotation)).size, 12);
  assert.match(notationHelp(P).note, /not WCA notation/);
  for (const {rotation, turns} of P.symmetryTurns) {
    const st = State.solved(P);
    assert.ok(applyTurns(st, turns).ok);
    assert.equal(formatAlg(parseAlg(formatAlg(turns, P), P), P), formatAlg(turns, P));
    assert.ok(decodeState(encodeState(st)).equals(st));
    assert.ok(decodeState(encodeSlots(st)).equals(st));
    for (let i = 0; i < P.landmarkDirs.length; i++) {
      const direction = matVec(ROTATIONS[ROT_INV[rotation]], P.landmarkDirs[i]);
      const home = P.landmarkDirs.findIndex(v => v.every((x, k) => Math.abs(x - direction[k]) < 1e-9));
      assert.deepEqual(P.landmark(st, i)?.colors, P.landmark(State.solved(P), home)?.colors);
    }
    const fit = fitColors(State.solved(P), visibleColors(st));
    assert.equal(fit.level, "reachable", "the editor takes the colors of every hold");
    assert.ok(fit.state!.equals(st));
  }
  for (const name of ["Uv", "Lv", "Rv", "Bv"]) {
    const alg = `${name} ${name}' ${name}2`;
    assert.equal(formatAlg(parseAlg(alg, P), P), `${name} ${name}' ${name}'`);
    const vertex = name.slice(0, -1), layer = State.solved(P), whole = State.solved(P);
    assert.ok(applyTurns(layer, parseAlg(vertex, P)).ok && applyTurns(whole, parseAlg(name, P)).ok);
    for (const slot of P.moves[P.moveByName.get(vertex)!].slots) {
      assert.equal(whole.occ[slot], layer.occ[slot], `${name} moves ${P.slotName(slot)} like ${vertex}`);
      assert.equal(whole.ori[slot], layer.ori[slot], `${name} turns ${P.slotName(slot)} like ${vertex}`);
    }
  }
});

test("pyraminx: swipe layers choose tips and vertex layers", () => {
  const slot = (name: string) => P.pieces.find(p => p.name === name)!.home;
  assert.deepEqual(new Set(swipeLayers(P,slot("U.tip")).map(({def})=>P.moves[def].name)), new Set(["u", "L", "R", "B"]));
  assert.deepEqual(new Set(swipeLayers(P,slot("U.axial")).map(({def})=>P.moves[def].name)), new Set(["U", "L", "R", "B"]));
  assert.deepEqual(new Set(swipeLayers(P,slot("UL")).map(({def})=>P.moves[def].name)), new Set(["U", "L", "R", "B"]));
  const bottom = swipeLayers(P,slot("L.axial")).find(({def}) => P.moves[def].name === "U");
  assert.deepEqual(bottom, {def: P.moveByName.get("U"), complement: true});
});

test("pyraminx: the editor paints colors, and a turned position's colors fit back to it", () => {
  const st = State.solved(P);
  assert.ok(applyTurns(st, parseAlg("U l' R b B' L u r'", P)).ok);
  const colors = visibleColors(st);
  assert.equal(colors.filter((c) => c !== undefined).length, 36, "every sticker of the four faces is painted");
  const fit = fitColors(State.solved(P), colors);
  assert.equal(fit.level, "reachable");
  assert.ok(fit.state!.equals(st), "the colors say which piece is in each spot and how it is turned");
});

test("pyraminx: the editor's color problems name the Pyraminx's pieces and never opposite colors", () => {
  const colors = visibleColors(State.solved(P));
  const tip = P.pieces.find((piece) => piece.name === "U.tip")!.home;
  const faces = [...Array(PAINT_FACES).keys()].filter((d) => colors[tip * PAINT_FACES + d]);
  const [a, b] = faces.map((d) => colors[tip * PAINT_FACES + d]);
  const twice = [...colors];
  twice[tip * PAINT_FACES + faces[1]] = a;
  assert.match(fitColors(State.solved(P), twice).problems[0].text, /^No piece has two \w+ stickers/);
  // Any two Pyraminx colors meet on an edge, so painting two on one piece is never "can never be on the same piece".
  for (const problem of fitColors(State.solved(P), twice).problems) assert.doesNotMatch(problem.text, /can never be on the same piece/);
  assert.notEqual(a, b);
});

test("pyraminx: the editor reports odd edge flips and permutations", () => {
  const all = (st: State) => fitColors(State.solved(P), visibleColors(st));
  const edges = P.pieces.filter(p => p.kind === "edge");
  const a = edges[0].home, b = edges[1].home;
  const flipped = State.solved(P);
  flipped.ori[a] = P.symmetries.find(r => r !== 0 && matVec(ROTATIONS[r],P.slotPos[a]).every((x,i) => x === P.slotPos[a][i]))!;
  assert.match(all(flipped).problems[0].text, /edge is flipped/i);
  const swapped = State.solved(P);
  swapped.occ[a] = edges[1].id; swapped.occ[b] = edges[0].id;
  for (const [dest, home] of [[a,b],[b,a]]) swapped.ori[dest] = P.symmetries.find(r => matVec(ROTATIONS[r],P.slotPos[home]).every((x,i) => x === P.slotPos[dest][i]))!;
  assert.match(all(swapped).problems[0].text, /edges are swapped/i);
  for (const [position, message] of [[flipped, /edge is flipped/i], [swapped, /edges are swapped/i]] as const) {
    const held = position.clone();
    assert.ok(applyTurns(held, parseAlg("Uv", P)).ok);
    assert.match(all(held).problems[0].text, message, "the constraint is checked in the rotated hold");
  }
  for (const kind of ["tip", "axial"]) {
    const pieces = P.pieces.filter(piece => piece.kind === kind), [first, second] = pieces;
    const invalid = State.solved(P);
    for (const [dest, from] of [[first.home, second], [second.home, first]] as const) {
      invalid.occ[dest] = from.id;
      invalid.ori[dest] = P.symmetries.find(r => matVec(ROTATIONS[r], P.slotPos[from.home]).every((x, i) => x === P.slotPos[dest][i]))!;
    }
    assert.notEqual(all(invalid).level, "reachable", `${kind}s cannot move independently of the hold`);
  }
});


test("pyraminx: Home keeps the vertex vertical and shows two sides", () => {
  const q = new THREE.Quaternion(...P.views.home);
  const tip = new THREE.Vector3(...P.slotPos[0]).applyQuaternion(q);
  assert.ok(Math.abs(tip.x) < 1e-8 && tip.y > 0 && tip.z > 0);
  const facing = P.views.faceDirs.filter(v => new THREE.Vector3(...v).applyQuaternion(q).z > 1e-8);
  assert.equal(facing.length, 2);
});


test("pyraminx: the solid uses the same model scale as the cube puzzles", () => {
  const extent = (puzzle: typeof P) => Math.max(...puzzle.pieces.flatMap(piece => piece.faces.flatMap(face =>
    face.vertices.flatMap(vertex => vertex.map((x, i) => Math.abs(x + puzzle.slotPos[piece.home][i]))))));
  assert.ok(extent(P) < extent(XCUBE));
});

test("pyraminx: no turn it offers has a double turn, unlike the cubes'", () => {
  assert.equal(offersDoubleTurns(P), false);
  for (const cube of [XCUBE, CUBE3, AXIS_CUBE]) assert.equal(offersDoubleTurns(cube), true, cube.name);
});

test("pyraminx: z2 turns the puzzle over without moving a piece, and turns are named as held", () => {
  const st = State.solved(P);
  assert.ok(applyTurns(st, parseAlg("z2", P)).ok);
  assert.ok(st.over);
  assert.ok(State.solved(P).occ.every((id, s) => st.occ[s] === id && st.ori[s] === 0));
  const name = (n: string) => P.moveByName.get(n)!;
  // Point down, the bottom point is D and the front face's top points swap sides.
  assert.deepEqual(parseAlg("z2 D L R B d Dv", P).map((t) => P.moves[t.def].name), ["z2", "U", "R", "L", "B", "u", "Uv"]);
  assert.deepEqual(parseAlg("D'", P, true), [{ def: name("U"), amount: 2 }]);
  assert.throws(() => parseAlg("D", P), /only when held vertex down/);
  assert.throws(() => parseAlg("z2 U", P), /only when held vertex up/);
  assert.equal(formatAlg(parseAlg("R z2 D L' z2 U", P), P), "R z2 D L' z2 U");
  assert.equal(formatAlg(parseAlg("D L'", P, true), P, true), "D L'");
  assert.equal(formatAlg(parseAlg("D L'", P, true), P), "U R'");
  // The hold is part of the position: codes keep it, and z2 again turns it back.
  applyTurns(st, parseAlg("D L", P, true));
  assert.ok(decodeState(encodeState(st)).equals(st));
  assert.ok(decodeState(encodeSlots(st)).equals(st));
  const back = st.clone();
  assert.ok(applyTurns(back, parseAlg("z2", P)).ok);
  assert.ok(!back.over && !back.equals(st));
  assert.notEqual(encodeState(back), encodeState(st));
});

test("pyraminx: a tip whose colors aren't its center's is named, with what each shows", () => {
  // The owner's edit (its code rewritten in the format that keeps the hold): the four centers
  // repainted, so at each point the tip and its center disagree.
  const shape = decodeState("P2:AJXZ KWQV JKES A");
  const paint = [...".RBG..Y.RB..YG.B..RYG....BYG..R.YG..GR.B..BYR.....GB..YB.....R.B..Y.R....RG...G..Y.."].map((c) => c === "." ? undefined : c);
  const fit = fitColors(shape, paint as any);
  assert.equal(fit.level, "possible");
  assert.deepEqual(fit.problems.map((p) => p.slots), [[0, 4], [1, 5], [2, 6], [3, 7]], "one problem for each point, the halo on its tip and center");
  assert.equal(fit.problems[0].text, "This tip and its center must show the same three colors. The tip shows red, blue, and green, and the center blue, yellow, and green");
  assert.ok(!fit.problems.some((p) => /vertex|wrong spot/.test(p.text)), "nothing in the state code's own words");
  // Repainting the centers as they were gives back a position turns reach.
  const fixed = visibleColors(shape).map((c, i) => paint[i] === undefined ? undefined : c);
  assert.equal(fitColors(shape, fixed as any).level, "reachable");
});

test("pyraminx: of an edge's two like stickers, the hint names the one whose fix turns can reach", () => {
  // The owner's edit: an edge shows red twice. The counts say one red should be green, and
  // either looked alike to them, but one of the two leaves an edge flipped.
  const shape = decodeState("P2:PKSI BZGT RBLI G");
  const paint = [...".RBG..Y.RB..GB.Y..GRY....GRB..B.YR..YG.B..YGR.....YG..RY.....G.B..Y.B....RB...R..R.."].map((c) => c === "." ? undefined : c);
  const fit = fitColors(shape, paint as any);
  const p = fit.problems[0];
  assert.match(p.text, /^No piece has two red stickers\. Its circled red sticker should probably be green$/);
  assert.equal(p.marks?.length, 1, "the sticker meant is circled");
  const { slot, face } = p.marks![0];
  const fixed = paint.slice(); fixed[slot * PAINT_FACES + face] = "G";
  assert.equal(fitColors(shape, fixed as any).level, "reachable", "recolored as the hint says, turns can reach it");
});

test("pyraminx: a color fit keeps the puzzle held point down", () => {
  const st = State.solved(P);
  applyTurns(st, parseAlg("R u' z2 L", P));
  assert.equal(st.over, true);
  const fit = fitColors(st, visibleColors(st));
  assert.equal(fit.level, "reachable");
  assert.equal(fit.state!.over, true);
  assert.equal(encodeState(fit.state!), encodeState(st));
});
