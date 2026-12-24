import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { AXIS_CUBE, CUBE3, XCUBE, PYRAMINX } from "../src/core/puzzle.ts";
import { axisPieceFaces } from "../src/core/axis-cube.ts";
import { insetPieceFaces, polygonSticker, roundedPolyhedron } from "../src/web/polyhedron-mesh.ts";

test("piece mesh: grid settings keep 300 triangles and flat face corners", () => {
  for (const puzzle of [XCUBE, CUBE3]) {
    const look = puzzle.pieceLook;
    const faces = insetPieceFaces(puzzle.pieces[0].faces, look);
    const geometry = roundedPolyhedron(THREE, faces, look.radius, look.segments, look.cornerMesh);
    assert.ok(geometry.index, "the body shares coincident vertices");
    assert.equal(geometry.index.count / 3, 300);
    assert.equal(geometry.attributes.position.count, 152);
    const pos = geometry.attributes.position, normals = geometry.attributes.normal;
    for (const face of faces) for (const vertex of face.vertices) {
      assert.ok(Array.from({ length: pos.count }, (_, i) => i).some((i) =>
        Math.hypot(...vertex.map((v, d) => pos.getComponent(i, d) - v - face.normal[d] * look.radius)) < 1e-6 &&
        Math.hypot(...face.normal.map((v, d) => normals.getComponent(i, d) - v)) < 1e-6));
    }
    for (const expected of [[1, 0.5, 0], [1, 0.5, 0.5]]) {
      const length = Math.hypot(...expected);
      assert.ok(Array.from({ length: normals.count }, (_, i) => i).some((i) =>
        Math.hypot(...expected.map((v, d) => normals.getComponent(i, d) - v / length)) < 1e-6));
    }
    const front = faces.find(({ normal }) => normal[2] === 1)!;
    const sticker = polygonSticker(THREE, front, look.radius, look.stickerInset, look.stickerRadius);
    sticker.geometry.computeBoundingBox();
    assert.ok(Math.abs(sticker.geometry.boundingBox!.max.x - 0.41) < 1e-6);
    assert.ok(Math.abs(sticker.position.z - 0.4945) < 1e-6);
  }
});

test("piece mesh: face insets preserve the Axis Cube cut geometry", () => {
  const look = AXIS_CUBE.pieceLook;
  for (const piece of AXIS_CUBE.pieces) {
    const actual = insetPieceFaces(piece.faces, look);
    const expected = axisPieceFaces(AXIS_CUBE.slotPos[piece.home], look.gap, look.radius);
    assert.equal(actual.length, expected.length);
    for (const face of expected) for (const vertex of face.vertices) {
      assert.ok(actual.some((candidate) => candidate.vertices.some((v) => Math.hypot(...v.map((x, i) => x - vertex[i])) < 1e-7)));
    }
  }
});

test("piece mesh: stickers lie on tilted faces", () => {
  const front = XCUBE.pieces[0].faces.find(({ normal }) => normal[2] === 1)!;
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4);
  const rotate = (p: readonly [number, number, number]) => new THREE.Vector3(...p).applyQuaternion(tilt).toArray() as [number, number, number];
  const face = { ...front, normal: rotate(front.normal), vertices: front.vertices.map(rotate) };
  const sticker = polygonSticker(THREE, face, 0.07, 0.0125, 0.07);
  const drawnNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(sticker.rotation);
  assert.ok(drawnNormal.distanceTo(new THREE.Vector3(...face.normal)) < 1e-6);
});


test("piece mesh: the tetrahedron sticker size keeps the film scale comparable", () => {
  const spans = (puzzle: typeof PYRAMINX) => puzzle.pieces.flatMap(piece =>
    insetPieceFaces(piece.faces, puzzle.pieceLook).filter(face => face.sticker).map(face => {
      const g = polygonSticker(THREE, face, puzzle.pieceLook.radius, puzzle.pieceLook.stickerInset, puzzle.pieceLook.stickerRadius).geometry;
      g.computeBoundingBox();
      return Math.max(g.boundingBox!.max.x - g.boundingBox!.min.x, g.boundingBox!.max.y - g.boundingBox!.min.y);
    }));
  assert.ok(Math.max(...spans(PYRAMINX)) <= Math.max(...spans(CUBE3)));
});
