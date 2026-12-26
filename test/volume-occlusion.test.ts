import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { PUZZLES, PYRAMINX, XCUBE, CUBE3, AXIS_CUBE } from "../src/core/puzzle.ts";
import { ROTATIONS, matVec } from "../src/core/geometry.ts";
import { VolumeOcclusion, volumeSpec } from "../src/web/volume-occlusion.ts";

test("shading: the volume contains piece vertices during every offered turn", () => {
  const enlarged = { ...PYRAMINX, pieces: PYRAMINX.pieces.map(piece => ({
    ...piece,
    faces: piece.faces.map(face => ({...face, vertices: face.vertices.map(vertex => vertex.map((v, i) =>
      (v + PYRAMINX.slotPos[piece.home][i]) * 4 - PYRAMINX.slotPos[piece.home][i]) as [number, number, number])})),
  })) };
  assert.ok(volumeSpec(enlarged).half > volumeSpec(PYRAMINX).half, "the field grows when the solid grows");
  for (const puzzle of [...PUZZLES, enlarged]) {
    const {half} = volumeSpec(puzzle);
    for (const piece of puzzle.pieces) for (const rotation of ROTATIONS) {
      const slot = puzzle.slotAt(matVec(rotation, puzzle.slotPos[piece.home]));
      if (slot < 0) continue;
      for (const move of puzzle.moves.filter(m => m.slots.includes(slot))) {
        for (const face of piece.faces) for (const vertex of face.vertices) {
          const rotated = matVec(rotation, vertex), origin = puzzle.slotPos[slot];
          const v = rotated.map((x, i) => x + origin[i]);
          for (let step=0;step<12;step++) {
            const angle = 2 * Math.PI * step / 12, c = Math.cos(angle), s = Math.sin(angle), a = move.axis;
            const dot = a.reduce((sum, x, i) => sum + x * v[i], 0);
            const cross = [a[1]*v[2]-a[2]*v[1], a[2]*v[0]-a[0]*v[2], a[0]*v[1]-a[1]*v[0]];
            assert.ok(v.every((x, i) => Math.abs(x*c + cross[i]*s + a[i]*dot*(1-c)) < half), `${puzzle.id} ${piece.name} ${move.name}`);
          }
        }
      }
    }
  }
});


test("shading: established fields stay unchanged when the puzzle fits", () => {
  assert.deepEqual(volumeSpec(XCUBE), {size: 80, half: 3.2});
  assert.deepEqual(volumeSpec(AXIS_CUBE), {size: 56, half: 2.72});
});

test("shading: the volume contains a visible interior during rotations", () => {
  const enlarged = { ...PYRAMINX, interiorFaces: PYRAMINX.interiorFaces.map(face => ({
    ...face, vertices: face.vertices.map(vertex => vertex.map(v => v * 20) as [number, number, number]),
  })) };
  const { half } = volumeSpec(enlarged);
  assert.ok(half > volumeSpec(PYRAMINX).half);
  for (const face of enlarged.interiorFaces) for (const vertex of face.vertices) for (const rotation of ROTATIONS)
    assert.ok(matVec(rotation, vertex).every(v => Math.abs(v) < half));
});

test("shading: interior solids occupy the volume and follow their parent", () => {
  for (const puzzle of [CUBE3, PYRAMINX]) {
    const volume = new VolumeOcclusion(THREE), pivot = new THREE.Group(), parent = new THREE.Group(), interior = new THREE.Group();
    pivot.add(parent); parent.add(interior);
    volume.configure(puzzle);
    volume.addPiece(interior, puzzle.interiorFaces);
    volume.update(pivot, true);
    const image = volume.uniforms().pieceVolume.value.image;
    const field = image.data as Uint8Array, size = image.width, mid = Math.floor(size / 2);
    assert.equal(field[mid + size * (mid + size * mid)], 255, `${puzzle.id} occupies the center`);
    const before = field.slice();
    parent.rotation.set(0, Math.PI / 3, 0);
    volume.update(pivot, true);
    assert.ok(field.some((value, i) => value !== before[i]), `${puzzle.id} moves with its parent`);
  }
});

test("shading: detail multiplies the field's cells and keeps the space it covers", () => {
  for (const puzzle of [PYRAMINX, CUBE3]) {
    const base = volumeSpec(puzzle);
    assert.deepEqual(volumeSpec(puzzle, 1), base, puzzle.name);
    const fine = volumeSpec(puzzle, 2);
    assert.equal(fine.half, base.half, puzzle.name);
    assert.equal(fine.size, base.size * 2, puzzle.name);
    assert.equal(fine.size % 8, 0, puzzle.name);
  }
  const volume = new VolumeOcclusion(THREE);
  volume.setDetail(2);
  volume.configure(PYRAMINX);
  assert.equal(volume.uniforms().volumeWidth.value, 2 * volumeSpec(PYRAMINX).half);
});

test("shading: a puzzle's own detail multiplies its field's cells", () => {
  assert.equal(PYRAMINX.pieceLook.volumeDetail, 3);
  const { volumeDetail: _, ...look } = PYRAMINX.pieceLook;
  const plain = volumeSpec({ ...PYRAMINX, pieceLook: look });
  assert.deepEqual(volumeSpec(PYRAMINX), { size: plain.size * 3, half: plain.half });
  assert.deepEqual(volumeSpec(PYRAMINX, 0.5), volumeSpec({ ...PYRAMINX, pieceLook: { ...look, volumeDetail: 1.5 } }));
});
