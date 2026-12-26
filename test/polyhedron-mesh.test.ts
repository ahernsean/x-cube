import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { AXIS_CUBE, CUBE3, XCUBE, PYRAMINX } from "../src/core/puzzle.ts";
import { axisPieceFaces } from "../src/core/axis-cube.ts";
import { backingPieceFaces, insetPieceFaces, polygonSticker, roundedPolyhedron, trimmedInterior, ballFaces } from "../src/web/polyhedron-mesh.ts";
import { dot } from "../src/core/polyhedron.ts";
import { PYRAMINX_FACES } from "../src/core/pyraminx.ts";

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

test("piece mesh: the fixed interior closes a gap through a turning puzzle", () => {
  const puzzle = PYRAMINX, turn = puzzle.moves.find(move => move.name === "U")!;
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...turn.axis), turn.ccw * Math.PI / turn.order);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const pieces = puzzle.pieces.map(piece => {
    const look = puzzle.pieceLook;
    const mesh = new THREE.Mesh(roundedPolyhedron(THREE, insetPieceFaces(piece.faces, look), look.radius, look.segments, look.cornerMesh), material);
    mesh.position.set(...puzzle.slotPos[piece.home]);
    if (turn.slots.includes(piece.home)) { mesh.position.applyQuaternion(rotation); mesh.quaternion.copy(rotation); }
    mesh.updateMatrixWorld();
    return mesh;
  });
  const direction = new THREE.Vector3(-.7593, .65, .0314).normalize();
  const offset = new THREE.Vector3(.0072, -.0061, .2999);
  const ray = new THREE.Raycaster(direction.clone().multiplyScalar(6).add(offset), direction.clone().negate());
  assert.equal(ray.intersectObjects(pieces).length, 0, "the movable pieces alone leave this sightline open");
  const interior = new THREE.Mesh(roundedPolyhedron(THREE, puzzle.interiorFaces, 0, 1), material);
  interior.updateMatrixWorld();
  assert.ok(ray.intersectObject(interior).length, "the fixed interior covers the opening");
});

test("piece mesh: the fixed interior stays clear of every vertex layer", () => {
  const puzzle = PYRAMINX;
  for (const turn of puzzle.moves.filter(move => move.kind !== "rotation")) {
    const project = (point: readonly number[]) => point.reduce((sum, value, i) => sum + value * turn.axis[i], 0);
    const core = puzzle.interiorFaces.flatMap(face => face.vertices.map(project));
    for (const slot of turn.slots) {
      const piece = puzzle.pieces.find(piece => piece.home === slot)!;
      const points = piece.faces.flatMap(face => face.vertices.map(vertex => project(vertex.map((v, i) => v + puzzle.slotPos[slot][i]))));
      assert.ok(Math.min(...points) >= Math.max(...core) - 1e-8 || Math.max(...points) <= Math.min(...core) + 1e-8,
        `${turn.name}: ${piece.name} stays on its side of a plane normal to the turn axis`);
    }
  }
});

test("piece mesh: backing stays beneath stickers and closes a cut-edge sightline", () => {
  const puzzle = PYRAMINX, turn = puzzle.moves.find(move => move.name === "U")!;
  for (const shape of [CUBE3, PYRAMINX]) {
    const look = { ...shape.pieceLook, hiddenEdges: undefined, backingInset: .08 };
    for (const piece of shape.pieces) {
      const backing = backingPieceFaces(piece.faces, look);
      assert.ok(backing.length > 0, `${shape.id} ${piece.name}`);
      for (const outer of piece.faces) for (const face of backing) for (const vertex of face.vertices)
        assert.ok(dot(outer.normal, vertex) <= dot(outer.normal, outer.vertices[0]) - (outer.sticker ? look.backingInset : 0) + 1e-7,
          `${shape.id} ${piece.name}: backing stays within the piece and beneath its stickers`);
    }
  }
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...turn.axis), turn.ccw * Math.PI / turn.order);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const pieces: THREE.Mesh[] = [], backings: THREE.Mesh[] = [];
  for (const piece of puzzle.pieces) {
    const look = { ...puzzle.pieceLook, hiddenEdges: undefined };
    const backing = backingPieceFaces(piece.faces, look);
    for (const [faces, result, radius, segments] of [[insetPieceFaces(piece.faces, look), pieces, look.radius, look.segments], [backing, backings, 0, 1]] as const) {
      const mesh = new THREE.Mesh(roundedPolyhedron(THREE, faces, radius, segments, look.cornerMesh), material);
      mesh.position.set(...puzzle.slotPos[piece.home]);
      if (turn.slots.includes(piece.home)) { mesh.position.applyQuaternion(rotation); mesh.quaternion.copy(rotation); }
      mesh.updateMatrixWorld();
      result.push(mesh);
    }
  }
  const i = 9, y = 1 - 2 * (i + .5) / 80, r = Math.sqrt(1 - y * y), angle = Math.PI * (3 - Math.sqrt(5)) * i;
  const direction = new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);
  const u = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0, 0, 1)).normalize();
  const v = new THREE.Vector3().crossVectors(direction, u);
  const offset = u.multiplyScalar(-9 * .06).addScaledVector(v, 7 * .06);
  const eye = direction.multiplyScalar(7.207);
  const ray = new THREE.Raycaster(eye, offset.clone().sub(eye).normalize());
  const interior = new THREE.Mesh(roundedPolyhedron(THREE, puzzle.interiorFaces, 0, 1), material);
  interior.updateMatrixWorld();
  assert.equal(ray.intersectObjects([...pieces, interior]).length, 0, "the rounded pieces leave this edge gap open");
  assert.ok(ray.intersectObjects(backings).length, "the backing covers it");
});

test("piece mesh: a trimmed interior stops the given depth below the puzzle's colored faces", () => {
  const reach = (faces: readonly { vertices: readonly (readonly number[])[] }[], n: readonly number[]) =>
    Math.max(...faces.flatMap(f => f.vertices.map(v => v[0] * n[0] + v[1] * n[1] + v[2] * n[2])));
  const surface = reach(PYRAMINX.interiorFaces, PYRAMINX_FACES[0]);
  for (const depth of [0.08, 0.2]) {
    const trimmed = trimmedInterior(PYRAMINX.interiorFaces, PYRAMINX.pieces, PYRAMINX.slotPos, depth);
    for (const n of PYRAMINX_FACES) assert.ok(Math.abs(reach(trimmed, n) - (surface - depth)) < 1e-9, `depth ${depth}`);
  }
  assert.ok(Math.abs(reach(trimmedInterior(PYRAMINX.interiorFaces, PYRAMINX.pieces, PYRAMINX.slotPos, 0), PYRAMINX_FACES[0]) - surface) < 1e-9,
    "at depth 0 its tips reach the surface");
});

test("piece mesh: sharp hidden edges keep a piece's solid flush with its cut faces and under its rounding", () => {
  const look = PYRAMINX.pieceLook;
  assert.equal(look.hiddenEdges, "sharp");
  for (const piece of PYRAMINX.pieces) {
    const solid = backingPieceFaces(piece.faces, look);
    assert.ok(solid.length > 0, piece.name);
    for (const outer of piece.faces) {
      const offset = dot(outer.normal, outer.vertices[0]) - (outer.sticker ? look.radius : look.gap);
      for (const face of solid) for (const vertex of face.vertices)
        assert.ok(dot(outer.normal, vertex) <= offset + 1e-7, `${piece.name}: the solid stays under the rounded shell`);
      if (outer.sticker) continue;
      const flush = solid.find(face => face.normal.every((n, i) => Math.abs(n - outer.normal[i]) < 1e-9));
      assert.ok(flush && Math.abs(dot(outer.normal, flush.vertices[0]) - offset) < 1e-9, `${piece.name}: each cut face is flush with the shell's flat cut face`);
    }
  }
});

test("piece mesh: a ball's shading faces all touch the ball", () => {
  const faces = ballFaces(0.13);
  assert.equal(faces.length, 26);
  for (const face of faces) assert.ok(Math.abs(dot(face.normal, face.vertices[0]) - 0.13) < 1e-9);
});

test("piece mesh: with sharp hidden edges and a ball at the center, a turn opens only hairline sightlines", () => {
  const puzzle = PYRAMINX, look = puzzle.pieceLook, turn = puzzle.moves.find(move => move.name === "U")!;
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...turn.axis), turn.ccw * Math.PI / turn.order);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const meshes: THREE.Mesh[] = [];
  for (const piece of puzzle.pieces) {
    for (const [faces, radius, segments] of [[insetPieceFaces(piece.faces, look), look.radius, look.segments], [backingPieceFaces(piece.faces, look), 0, 1]] as const) {
      const mesh = new THREE.Mesh(roundedPolyhedron(THREE, faces, radius, segments, look.cornerMesh), material);
      mesh.position.set(...puzzle.slotPos[piece.home]);
      if (turn.slots.includes(piece.home)) { mesh.position.applyQuaternion(rotation); mesh.quaternion.copy(rotation); }
      mesh.updateMatrixWorld();
      meshes.push(mesh);
    }
  }
  const ball = new THREE.Mesh(roundedPolyhedron(THREE, ballFaces(1e-4), puzzle.interiorBall!, 10), material);
  ball.updateMatrixWorld();
  meshes.push(ball);
  let open = 0, total = 0;
  for (let i = 0; i < 20; i++) {
    const y = 1 - 2 * (i + .5) / 20, r = Math.sqrt(1 - y * y), angle = Math.PI * (3 - Math.sqrt(5)) * i;
    const direction = new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);
    const u = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0, 0, 1)).normalize();
    const v = new THREE.Vector3().crossVectors(direction, u);
    for (let a = -9; a <= 9; a++) for (let b = -9; b <= 9; b++) {
      const offset = u.clone().multiplyScalar(a * .06).addScaledVector(v, b * .06);
      if (offset.length() > .55) continue;
      total++;
      const ray = new THREE.Raycaster(direction.clone().multiplyScalar(7.2).add(offset), direction.clone().negate());
      if (!ray.intersectObjects(meshes).length) open++;
    }
  }
  assert.ok(total > 1000 && open / total < .002, `${open} of ${total} sightlines pass through the puzzle half way through U`);
});
