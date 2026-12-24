import assert from "node:assert/strict";
import { test } from "node:test";
import { PUZZLES, PYRAMINX, XCUBE, AXIS_CUBE } from "../src/core/puzzle.ts";
import { ROTATIONS, matVec } from "../src/core/geometry.ts";
import { volumeSpec } from "../src/web/volume-occlusion.ts";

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
