import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { DIRS, type Vec3 } from "../src/core/geometry.ts";
import { AXIS_CUBE, CUBE3, PUZZLES, PYRAMINX, XCUBE, State, applyTurns, type PuzzleDef } from "../src/core/puzzle.ts";
import { axisQuat } from "../src/core/views.ts";
import { decodeState } from "../src/core/serialize.ts";
import { parseAlg } from "../src/core/notation.ts";
import { planLessons, readSolveAnswers, solveContext, type SolveStep } from "../src/core/solve.ts";
import { STEM_PER_SIZE, guidePaths, pieceSize, type StickerPath } from "../src/web/guide-paths.ts";

// The step guide's routes, checked without a browser: the curves the Lab draws for a step
// (stickerPaths), from the same steps the Lab's plan gives (planLessons). The browser tests
// check that they are drawn, and the flying pieces on them.

const { homeFacingFaces, stickerPaths } = guidePaths(THREE);
const FACE_NAMES = ["R", "L", "U", "D", "F", "B"];

test("guide paths: Home favors the faces toward the camera", () => {
  for (const puzzle of PUZZLES) {
    const q = new THREE.Quaternion(...puzzle.views.home);
    const visible = puzzle.views.faceDirs.filter(v => new THREE.Vector3(...v).applyQuaternion(q).z > 0);
    assert.deepEqual(new Set(homeFacingFaces(puzzle)), new Set(visible), puzzle.name);
  }
});

test("guide paths: the preferred faces follow the Home orientation and face normals", () => {
  const diagonal = Math.SQRT1_2;
  const normal: Vec3 = [diagonal, 0, -diagonal];
  const puzzle = {
    ...CUBE3,
    views: { ...CUBE3.views, home: axisQuat(0, 1, 0, Math.PI), faceDirs: [normal, DIRS[0], DIRS[4]] },
  };
  assert.deepEqual(homeFacingFaces(puzzle), [normal]);
});

/** The Lab's steps from st, in order, with the position each starts from. */
function* lessons(st: State, answers: Record<string, string> = {}): Generator<{ from: State; step: SolveStep }> {
  const at = st.clone();
  const { mode, top } = solveContext(at, readSolveAnswers(at.puzzle, answers));
  for (const step of planLessons(st, mode, top)) {
    yield { from: at.clone(), step };
    applyTurns(at, step.turns);
  }
}

/** A path as the probe names it: the sticker's color, from slot/face to slot/face. */
function label(P: PuzzleDef, p: StickerPath): string {
  const face = (n: Vec3) => FACE_NAMES[DIRS.findIndex((v) => v[0] * n[0] + v[1] * n[1] + v[2] * n[2] > 1 - 1e-6)] ?? p.face;
  if (p.outward) return `piece ${P.slotName(p.from)} > ${P.slotName(p.to)}${p.dashed ? " dashed" : ""}`;
  return `${p.color} ${P.slotName(p.from)}/${face(p.startFace.normal)} > ${P.slotName(p.to)}/${face(p.endFace.normal)}${p.lands ? " lands" : ""}${p.dashed ? " dashed" : ""}${p.twist ? " twist" : ""}`;
}

/** 25 points evenly along a path, as a flying piece passes them. */
const points = (p: StickerPath): Vec3[] => Array.from({ length: 25 }, (_, k) => p.curve.getPointAt(k / 24).toArray());
const angle = (u: readonly number[], v: readonly number[]) => (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180) / Math.PI;
const sub = (a: readonly number[], b: readonly number[]) => a.map((x, k) => x - b[k]);

/** The most a path turns between one stride and the next, in degrees. */
function sharpest(paths: StickerPath[]): number {
  let worst = 0;
  for (const pts of paths.map(points)) {
    const strides = pts.slice(1).map((q, i) => sub(q, pts[i]));
    for (let i = 1; i < strides.length; i++) worst = Math.max(worst, angle(strides[i - 1], strides[i]));
  }
  return worst;
}

/** The most any path is off straight out of its sticker at its start, or straight onto its face at its end, in degrees. */
const lean = (paths: StickerPath[]) =>
  Math.max(0, ...paths.filter((p) => !p.twist).map((p) => {
    const pts = points(p);
    return Math.max(angle(sub(pts[1], pts[0]), p.startFace.normal), angle(sub(pts[23], pts[24]), p.endFace.normal));
  }));

/** How far any path bows in toward the puzzle: a point nearer the center than the middle of its neighbors, away from its ends. */
const bowIn = (paths: StickerPath[]) =>
  Math.max(0, ...paths.map(points).flatMap((pts) => pts.slice(4, -4).map((p, k) => {
    const mid = pts[k + 3].map((x, j) => (x + pts[k + 5][j]) / 2);
    return Math.hypot(...mid) - Math.hypot(...p);
  })));

// Out of shape; top to bottom, the first step is R2, which takes a white core edge from the
// bottom of the right side to its top.
const OWNER = "X2:QDUL LPPC IPNH GUJH BHFQ ITOS NYEX YSZU JMWD ZIHV DGEL";

test("guide paths: a path goes the short way around the puzzle, at an even speed", () => {
  const st = decodeState(OWNER);
  const { from, step } = lessons(st, { order: "layers" }).next().value!;
  const paths = stickerPaths(from, step);
  const names = paths.map((p) => label(st.puzzle, p));
  const k = names.findIndex((t) => /DR\/D > UR\/U/.test(t));
  // A plain circle about the x axis, in the right layer, by the front, the way R2 turns.
  const pts = k >= 0 ? points(paths[k]) : [];
  const fromAxis = pts.map(([, y, z]) => Math.hypot(y, z));
  const around = fromAxis.slice(4, 21);
  assert.equal(step.alg, "R2");
  assert.ok(k >= 0 && pts.every(([x]) => Math.abs(x - 1) < 0.05) && pts[12][2] > 1.8 && Math.max(...around) - Math.min(...around) < 0.05 && fromAxis[12] > fromAxis[0] + 0.3,
    `the path from the bottom of the right side to its top is a plain circle about the x axis, in the right layer, by the front (${names.join("; ")}; ${JSON.stringify(pts)})`);
  // Equal times are equal distances along every path (a chord across a bend is a little
  // shorter than the path), and no path leaves the view by much.
  const gaps = paths.map(points).map((path) => path.slice(1).map((q, i) => Math.hypot(...sub(q, path[i]))));
  const uneven = Math.max(...gaps.map((d) => Math.max(...d) / Math.min(...d)));
  assert.ok(uneven < 1.35, `a flying copy neither lingers nor rushes (its longest stride is ${uneven.toFixed(2)} of its shortest)`);
  assert.ok(Math.max(...paths.map((p) => p.out)) < 0.45, "it leaves the view by little if at all");
  assert.ok(sharpest(paths) < 50, `no path bends sharply (${sharpest(paths).toFixed(0)} degrees)`);
});

test("guide paths: a corner hopping across the front face is followed by its front sticker", () => {
  // Its side sticker's path would have to turn back on itself.
  const st = decodeState(OWNER);
  const corners = [...lessons(st, { order: "kinds" })].find(({ step }) => step.stage === "corners")!;
  const paths = stickerPaths(corners.from, corners.step);
  const hop = paths.map((p) => label(st.puzzle, p)).find((t) => /Fx\.UR\/. > Fx\.DL\//.test(t));
  assert.match(hop ?? "", /Fx\.UR\/F > Fx\.DL\/F/, corners.step.alg);
  assert.ok(sharpest(paths) < 50, `no hairpin (${sharpest(paths).toFixed(0)} degrees)`);
});

test("guide paths: paths leave and arrive nearly straight out, and never bow in", () => {
  // The first seven steps that turn layers, top to bottom (a regrip only turns the whole puzzle).
  const st = decodeState(OWNER);
  const steps = [...lessons(st, { order: "layers" })].filter(({ step }) => step.stage !== "regrip").slice(0, 7);
  assert.equal(steps.length, 7);
  for (const { from, step } of steps) {
    const paths = stickerPaths(from, step);
    assert.ok(lean(paths) < 47, `${step.alg}: within 45 degrees of straight out at both ends, sampled a twenty-fourth of the way in (${lean(paths).toFixed(0)})`);
    assert.ok(bowIn(paths) < 0.03, `${step.alg}: never bows in toward the puzzle (${bowIn(paths).toFixed(3)})`);
  }
  // A core double edge has no sticker: it moves as a unit with the extension pieces against
  // it, on a path that follows one of their stickers, in its color.
  const unit = steps[6];
  const paths = stickerPaths(unit.from, unit.step);
  assert.equal(unit.step.stage, "coreMiddle");
  assert.ok(paths.length >= 1 && paths.every((p) => p.color && (p.unit?.length ?? 0) >= 2), paths.map((p) => label(st.puzzle, p)).join("; "));
});

test("guide paths: a corner cycle from solved hops a white corner along the top, white up at both ends", () => {
  const st = State.solved(XCUBE);
  applyTurns(st, parseAlg("(F' L' F) r (F' L F) r'", st.puzzle));
  const { from, step } = lessons(st).next().value!;
  const paths = stickerPaths(from, step);
  assert.equal(step.stage, "corners");
  assert.ok(paths.some((p) => /^W [\w.]+\/U > [\w.]+\/U/.test(label(st.puzzle, p))), paths.map((p) => label(st.puzzle, p)).join("; "));
  assert.ok(lean(paths) < 47);
});

test("guide paths: a 3x3x3 step that builds a layer follows each piece's sticker of that layer's color", () => {
  const st = State.solved(CUBE3);
  applyTurns(st, parseAlg("F B2 D' R2 R2 B' D B2 F' U2 D U D R2 D B' F2 R F' F", st.puzzle));
  const seen = { W: 0, Y: 0 }, wrong: string[] = [];
  for (const { from, step } of lessons(st)) {
    const layer: "W" | "Y" | null = /^cubeTop/.test(step.stage) ? "W" : /^cubeBottom/.test(step.stage) ? "Y" : null;
    for (const p of layer ? stickerPaths(from, step) : []) {
      if (p.color === layer) seen[layer!]++;
      else wrong.push(`${step.stage} ${step.alg}: ${label(st.puzzle, p)}`);
    }
  }
  assert.ok(seen.W > 0 && seen.Y > 0 && wrong.length === 0, `every path in a layer step follows that layer's color (${JSON.stringify(seen)}; ${wrong.slice(0, 3).join("; ")})`);
});

test("guide paths: the Axis Cube's top center rotates with its aligning layer", () => {
  const st = decodeState("A2:MBMK EDJM YEKC JHIC KPLE BPGH");
  const { from, step } = lessons(st).next().value!;
  assert.equal(step.stage, "cubeTopAlign");
  assert.equal(step.alg, "U");

  const after = from.clone();
  applyTurns(after, step.turns);
  const up = st.puzzle.slotAt([0, 1, 0]);
  const paths = stickerPaths(from, step);
  assert.equal(paths.length, 9, "the guide follows the whole top layer");
  const center = paths.find(({ from: slot }) => slot === up);
  assert.ok(center?.twist, "the center rotates in its own spot");
  assert.equal(center.to, up);
  assert.equal(center.fromOri, from.ori[up]);
  assert.equal(center.toOri, after.ori[up]);
  assert.deepEqual(center.twist.axis, [0, 1, 0]);
  assert.ok(Math.abs(center.twist.angle + Math.PI / 2) < 1e-9);
  assert.equal(center.lands, false, "the alignment step only marks edges and corners as solved");
});

test("guide paths: the Axis Cube's tilted stickers leave and arrive nearly straight out, and its centers turn in place", () => {
  const st = State.solved(AXIS_CUBE);
  applyTurns(st, parseAlg("R U F' L2 D B R' U2 F D' L B2 R U' F2 D L' B U R2", st.puzzle));
  const stages = new Set<string>();
  for (const { from, step } of lessons(st)) {
    if (step.stage === "regrip") continue;
    stages.add(step.stage);
    const paths = stickerPaths(from, step);
    const names = paths.map((p) => label(st.puzzle, p)).join("; ");
    assert.ok(paths.length > 0, `${step.stage} ${step.alg}: has paths`);
    assert.ok(lean(paths) < 47, `${step.stage} ${step.alg}: within 45 degrees of straight out at both ends (${lean(paths).toFixed(0)}; ${names})`);
    assert.ok(bowIn(paths) < 0.03, `${step.stage} ${step.alg}: never bows in toward the puzzle (${bowIn(paths).toFixed(3)})`);
    assert.ok(Math.max(...paths.map((p) => p.out)) < 0.45, `${step.stage} ${step.alg}: leaves the view by little if at all`);
    // A center turned upright stays in its spot: a twist disc each, never a path that moves.
    if (/Centers$/.test(step.stage)) assert.ok(paths.length === 2 && paths.every((p) => p.twist && p.from === p.to), `${step.stage} ${step.alg}: two centers turn in place (${names})`);
  }
  assert.ok(["cubeTopEdges", "cubeTopCorners", "cubeSideEdges", "cubeCenters", "cubeFinalCenters"].every((s) => stages.has(s)), [...stages].join(", "));
});

test("guide paths: single-turn axes use the puzzle's exact move axes", () => {
  const st = State.solved(CUBE3);
  applyTurns(st, parseAlg("R U F' L2 D B R' U2 F D' L B2", st.puzzle));
  let checked = 0;
  for (const { from, step } of lessons(st)) {
    if (step.stage === "regrip") continue;
    for (const path of stickerPaths(from, step)) for (const spin of [path.spin, path.turn]) {
      if (!spin) continue;
      checked++;
      assert.ok(st.puzzle.moves.some((move) => [1, -1].some((sign) => move.axis.every((v, i) => sign * v === spin.axis[i]))),
        `${step.alg}: ${spin.axis} must exactly match a move axis`);
    }
  }
  assert.ok(checked > 0, "the guide exposes single-turn spins");
});

test("guide paths: a disc's stem is as long as its piece is big, so a Pyraminx tip's is short", () => {
  assert.ok(CUBE3.pieces.every((piece) => Math.abs(pieceSize(piece.faces) - 1) < 1e-9), "a 3x3x3 piece is one piece length");
  const st = State.solved(PYRAMINX);
  applyTurns(st, parseAlg("l", PYRAMINX));
  const step = planLessons(st).next().value!;
  assert.equal(step.alg, "l'");
  const tip = stickerPaths(st, step).find((p) => p.twist)!;
  const stem = tip.curve.getPoint(0).distanceTo(tip.curve.getPoint(1));
  assert.ok(Math.abs(stem - STEM_PER_SIZE * pieceSize(PYRAMINX.pieces[st.occ[tip.from]].faces)) < 1e-9);
  assert.ok(stem < 0.5, `a tip's stem is about half a piece length (${stem.toFixed(2)})`);
});
