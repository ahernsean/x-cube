import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { gridOf } from "../src/core/grid.ts";
import { parseAlg } from "../src/core/notation.ts";
import type { Vec3 } from "../src/core/geometry.ts";
import { AXIS_CUBE, CUBE3, PUZZLES, XCUBE, State, applyTurns, buildPuzzle, type MoveSpec, type PuzzleDef } from "../src/core/puzzle.ts";
import { encodeState } from "../src/core/serialize.ts";

/** The grid-only tables, wherever the definition keeps them. */
const gridData = (P: PuzzleDef) => gridOf(P);

/** Everything buildPuzzle makes for a puzzle, as one hash. */
function fingerprint(P: PuzzleDef): string {
  const grid = gridData(P);
  const data = {
    slotPos: P.slotPos,
    names: P.slotPos.map((_, s) => P.slotName(s)),
    pieces: P.pieces.map((c) => ({ id: c.id, home: c.home, kind: c.kind, outward: c.outward, name: c.name, faces: c.faces, stickers: c.stickers })),
    moves: P.moves,
    turnTables: P.turnTables.map((t) => ({ from: [...t.from], to: [...t.to], rot: t.rot })),
    turnOffsets: P.turnOffsets,
    moveByName: [...P.moveByName],
    range: grid.range,
    step: grid.step,
    slotNeighbor: [...grid.slotNeighbor],
    interiorFaces: grid.interiorFaces,
    homeShapes: P.homeShapes,
    orientedAppearance: [...P.orientedAppearance],
    slotAt: P.slotPos.map((p) => P.slotAt(p)),
    gridFaces: P.gridFaces,
  };
  return createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16);
}

test("puzzle: slots, pieces, turn tables and grid tables are unchanged for every puzzle", () => {
  assert.deepEqual(
    { xcube: fingerprint(XCUBE), cube3: fingerprint(CUBE3), axis: fingerprint(AXIS_CUBE) },
    { xcube: "998ea3d3cb5dd5d4", cube3: "cdb073e3ade160a4", axis: "729b33b81f86aac7" },
  );
});

test("puzzle: state codes for fixed scrambles are unchanged", () => {
  const code = (P: PuzzleDef, alg: string) => {
    const st = State.solved(P);
    assert.ok(applyTurns(st, parseAlg(alg, P)).ok);
    return encodeState(st);
  };
  assert.deepEqual(
    [
      code(XCUBE, "r U f2 D b' L2 l U' R2 f R U"),
      code(XCUBE, "U2 R2 l b' D F2 r x y' F R' E"),
      code(CUBE3, "R U R' U' F2 D L' B2 M E S'"),
      code(CUBE3, "Rw U2 x' D' L2 z"),
      code(AXIS_CUBE, "R U F' D2 B L"),
      code(AXIS_CUBE, "U2 R2 M E' y"),
    ],
    [
      "FSRN MPQK ADLM WRDN XGXY PJGP EUJA TUAR PGBY BOCI DGSJ",
      "MQFI CSBU SJWE YBQM VLMY LOLI FIOR JAZU THGG MQIN PBBH",
      "C2:WQOB XKIL PYDM JCUN NVZW LWDS",
      "C2:PGRZ WQOF NCAP VBND ALET UZKL",
      "A2:KHVB LHVI HKKL CLTT THBC XZDC",
      "A2:WOKY UJSC QEIR FHUW CIWX QIBG",
    ],
  );
});

test("puzzle: grid-only code refuses a puzzle without a grid, and such a puzzle offers no grid-only feature", () => {
  assert.throws(() => gridOf({ ...CUBE3, name: "Test puzzle", grid: null }), /Test puzzle has no grid/);
  for (const P of PUZZLES)
    assert.ok(P.grid || (!P.flatView && !P.gridFaces && !P.editableShape), `${P.name} has grid-only features without a grid`);
});

/** A puzzle spec from bare positions, every slot filled, with placeholder faces. */
const fromPositions = (id: string, positions: Vec3[], moves: MoveSpec[]) => buildPuzzle({
  id, name: id,
  slots: positions.map((pos) => ({ pos, home: true, kind: "piece", outward: null, name: pos.join(",") })),
  pieceFaces: () => [],
  gridFaces: false,
  grid: null,
  moves,
});

test("puzzle: a slot list builds with slotAt over its bounding box, and refuses a position that isn't an integer", () => {
  const P = fromPositions("line", [[3, 0, 0], [-3, 0, 0], [0, 5, -1]], []);
  assert.deepEqual([P.slotAt([3, 0, 0]), P.slotAtXYZ(-3, 0, 0), P.slotAt([0, 5, -1])], [0, 1, 2]);
  assert.deepEqual([P.slotAtXYZ(0, 0, 0), P.slotAtXYZ(4, 0, 0), P.slotAtXYZ(0, 6, -1), P.slotAtXYZ(2.5, 0, 0), P.slotAtXYZ(-2.5, 0.5, 0)], [-1, -1, -1, -1, -1]);
  assert.equal(P.grid, null);
  assert.throws(() => fromPositions("half", [[0.5, 0, 0]], []), /half: slot 0.5,0,0 is at \(0.5, 0, 0\), but slots must be at integer coordinates/);
  assert.throws(() => fromPositions("twice", [[1, 0, 0], [1, 0, 0]], []), /both at \(1, 0, 0\)/);
});

test("puzzle: a turn that takes a slot where there is none names the move and the position", () => {
  const turn: MoveSpec = { name: "T", kind: "inner", axis: [0, 0, 1], order: 4, ccw: 1, layer: () => true, layerOrder: 0, description: "test" };
  assert.throws(() => fromPositions("lopsided", [[1, 0, 0], [0, 1, 0], [-1, 0, 0]], [turn]), /lopsided: move T takes slot -1,0,0 to \(0, -1, 0\), which is not a slot/);
});
