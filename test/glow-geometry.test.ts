import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DIRS } from "../src/core/geometry.ts";
import { cross, dot, subtract } from "../src/core/polyhedron.ts";
import { AXIS_CUBE, CUBE3, XCUBE } from "../src/core/puzzle.ts";
import { GLOW_EDGE_INSET, glowEdges, glowEdgeSamples } from "../src/core/glow-geometry.ts";
import { exposedFaces, exposedRanges, exposedSamples } from "../src/core/glow-exposure.ts";
import { isExposed } from "../src/core/analyze.ts";
import { ROT_DIR } from "../src/core/geometry.ts";
import { State, applyTurn } from "../src/core/puzzle.ts";
import * as THREE from "three";
import { makeGlowBand } from "../src/web/glow-mesh.ts";

test("glow: cube sticker edges reproduce the original band frames", () => {
  for (const puzzle of [XCUBE, CUBE3]) for (const piece of puzzle.pieces) {
    const edges = glowEdges(piece.faces);
    const expected = piece.faces.reduce((n, face) => n + (face.sticker ? 4 : 0), 0);
    assert.equal(edges.length, expected);
    for (const { a, b, start, end } of edges) {
      const x = cross(DIRS[b], DIRS[a]);
      assert.ok(Math.abs(dot(subtract(end, start), x) - 1) < 1e-8);
      for (const p of [start, end]) {
        assert.ok(Math.abs(dot(p, DIRS[a]) - .5) < 1e-8);
        assert.ok(Math.abs(dot(p, DIRS[b]) - .5) < 1e-8);
      }
    }
  }
});

test("glow: geometric face exposure agrees with cube neighbors at rest", () => {
  for (const puzzle of [XCUBE, CUBE3]) {
    const st = State.solved(puzzle);
    for (let step = 0; step < 8; step++) {
      const exposure = exposedFaces(st);
      for (let slot = 0; slot < puzzle.numSlots; slot++) {
        const id = st.occ[slot];
        if (id < 0) continue;
        for (let face = 0; face < 6; face++)
          assert.equal(exposure[id][face], isExposed(st, slot, ROT_DIR[st.ori[slot] * 6 + face]), `${puzzle.name}, step ${step}, slot ${slot}, face ${face}`);
      }
      const def = puzzle.moveByName.get(["R", "U", "F", "L", "D", "B", "R", "U"][step])!;
      applyTurn(st, { def, amount: 1 });
    }
  }
});

test("glow: axis sticker edges have adjacent faces, and their samples sit just inside them", () => {
  for (const piece of AXIS_CUBE.pieces) {
    const edges = glowEdges(piece.faces);
    assert.equal(edges.length, piece.faces.reduce((n, f) => n + (f.sticker ? f.vertices.length : 0), 0));
    for (const edge of edges) {
      assert.ok(edge.a >= 0 && edge.a !== edge.b);
      const axis = subtract(edge.end, edge.start), length2 = dot(axis, axis);
      for (const sample of glowEdgeSamples(piece.faces, edge)) {
        assert.ok(Math.abs(dot(subtract(sample.point, edge.start), axis) / length2 - GLOW_EDGE_INSET / 2) < 1e-8);
        assert.ok(Math.abs(dot(subtract(sample.end!, edge.start), axis) / length2 - (1 - GLOW_EDGE_INSET / 2)) < 1e-8);
      }
    }
  }
});

test("glow: a partially covered axis face remains exposed beside its sticker edge", () => {
  const st = State.solved(AXIS_CUBE);
  applyTurn(st, { def: AXIS_CUBE.moveByName.get("R")!, amount: 1 });
  const id = 12, faces = AXIS_CUBE.pieces[id].faces;
  const edge = glowEdges(faces).find((e) => e.a === 2 && e.b === 0)!;
  const samples = AXIS_CUBE.pieces.map(() => [] as ReturnType<typeof glowEdgeSamples>[number][]);
  samples[id] = glowEdgeSamples(faces, edge);
  assert.equal(exposedFaces(st)[id][2], false);
  assert.deepEqual(exposedSamples(st, samples)[id], [true, true]);
  assert.deepEqual(exposedSamples(st, samples, { def: AXIS_CUBE.moveByName.get("U")!, angle: 0 })[id], [true, true]);
  const covered = glowEdges(faces).find((e) => e.a === 5 && e.b === 0)!;
  samples[id] = glowEdgeSamples(faces, covered);
  assert.deepEqual(exposedSamples(st, samples)[id], [false, true]);
});

test("glow: an exposed end is found even when the edge midpoint is covered", () => {
  const st = State.solved(AXIS_CUBE);
  applyTurn(st, { def: AXIS_CUBE.moveByName.get("R")!, amount: 1 });
  const id = 14, faces = AXIS_CUBE.pieces[id].faces;
  const edge = glowEdges(faces).find((e) => e.a === 2 && e.b === 0)!;
  const samples = AXIS_CUBE.pieces.map(() => [] as ReturnType<typeof glowEdgeSamples>[number][]);
  samples[id] = glowEdgeSamples(faces, edge);
  const ranges = exposedRanges(st, samples)[id];
  assert.ok(ranges[0].some(([start, end]) => start > .5 && end === 1));
  assert.deepEqual(ranges[1], [[0, 1]]);
  assert.deepEqual(exposedRanges(st, samples, { def: AXIS_CUBE.moveByName.get("R")!, angle: .2 })[id][0], [[0, 1]]);
  const sameLayer = exposedRanges(st, samples, { def: AXIS_CUBE.moveByName.get("U")!, angle: .2 })[id][0];
  assert.equal(sameLayer.length, 1);
  assert.ok(Math.abs(sameLayer[0][0] - ranges[0][0][0]) < 1e-8 && sameLayer[0][1] === 1);
  const midpoint = samples[id][0];
  samples[id] = [{ face: midpoint.face, point: midpoint.point.map((v, i) => (v + midpoint.end![i]) / 2) as [number, number, number] }];
  assert.equal(exposedSamples(st, samples)[id][0], false);
});

test("glow: a piece without colored stickers has no bands", () => {
  for (const puzzle of [XCUBE, CUBE3, AXIS_CUBE]) for (const piece of puzzle.pieces)
    assert.deepEqual(glowEdges(piece.faces.map((face) => ({ ...face, sticker: null }))), []);
});

test("glow: geometric exposure at turn start agrees with rest", () => {
  for (const puzzle of [XCUBE, CUBE3, AXIS_CUBE]) {
    const st = State.solved(puzzle);
    const rest = exposedFaces(st);
    for (let def = 0; def < puzzle.moves.length; def++)
      assert.deepEqual(exposedFaces(st, { def, angle: 0 }), rest, `${puzzle.name}, ${puzzle.moves[def].name}`);
  }
});

test("glow: geometric exposure matches the cube turn rule", () => {
  for (const puzzle of [XCUBE, CUBE3]) {
    const st = State.solved(puzzle);
    const samples = puzzle.pieces.map((piece) => glowEdges(piece.faces).flatMap((edge) => glowEdgeSamples(piece.faces, edge)));
    for (let state = 0; state < 3; state++) {
      for (let def = 0; def < puzzle.moves.length; def++) {
        const move = puzzle.moves[def], moving = new Set(move.slots);
        for (const angle of [-1.56, -.8, -.2, -.05, -.01, .01, .05, .1, .2, .4, .8, 1.47, 1.56]) {
          const c = Math.cos(angle), sn = Math.sin(angle);
          const rotate = ([x, y, z]: readonly number[], sign: number) => move.axis === 0 ? [x, c * y - sign * sn * z, sign * sn * y + c * z] : move.axis === 1 ? [c * x + sign * sn * z, y, -sign * sn * x + c * z] : [c * x - sign * sn * y, sign * sn * x + c * y, z];
          const has = (p: number[], group: boolean) => {
            const rounded = p.map(Math.round);
            if (Math.hypot(...p.map((v, i) => v - rounded[i])) > .1) return false;
            if (rounded.every((v) => v === 0)) return true;
            const slot = puzzle.slotAtXYZ(rounded[0], rounded[1], rounded[2]);
            return slot >= 0 && st.occ[slot] >= 0 && moving.has(slot) === group;
          };
          const ranges = exposedRanges(st, samples, { def, angle });
          for (let slot = 0; slot < puzzle.numSlots; slot++) {
            const id = st.occ[slot];
            if (id < 0) continue;
            const mine = moving.has(slot), p = puzzle.slotPos[slot];
            for (let sampleIndex = 0; sampleIndex < samples[id].length; sampleIndex++) {
              const face = samples[id][sampleIndex].face;
              const n = DIRS[ROT_DIR[st.ori[slot] * 6 + face]], own = p.map((v, i) => v + n[i]);
              const expected = !has(own, mine) && !has(rotate(own, mine ? 1 : -1), !mine);
              assert.deepEqual(ranges[id][sampleIndex], expected ? [[0, 1]] : [], `${puzzle.name}, ${move.name}, angle ${angle}, slot ${slot}, face ${face}`);
            }
          }
        }
      }
      applyTurn(st, { def: puzzle.moveByName.get(state === 0 ? "R" : "U")!, amount: 1 });
    }
  }
});

test("glow: a band lies in the plane beside its sticker, along the whole edge, from under the sticker to past it", () => {
  const look = { depthInset: .03, startInset: .14, width: .56 };
  for (const piece of CUBE3.pieces) for (const edge of glowEdges(piece.faces)) {
    const band = makeGlowBand(THREE, piece.faces, edge, look);
    const a = new THREE.Vector3(...DIRS[edge.a]), b = new THREE.Vector3(...DIRS[edge.b]);
    const x = new THREE.Vector3().crossVectors(b, a);
    const pos = band.getAttribute("position"), uv = band.getAttribute("uv");
    for (let i = 0; i < 4; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, i);
      assert.ok(Math.abs(p.dot(a) - .47) < 1e-6);
      assert.ok(Math.abs(p.dot(b) - (i < 2 ? .36 : .92)) < 1e-6);
      assert.ok(Math.abs(p.dot(x) - (i % 2 ? .5 : -.5)) < 1e-6);
      assert.deepEqual([uv.getX(i), uv.getY(i)], [i % 2, i >> 1]);
    }
    band.dispose();
  }
  for (const piece of AXIS_CUBE.pieces) for (const edge of glowEdges(piece.faces)) {
    const band = makeGlowBand(THREE, piece.faces, edge, look), pos = band.getAttribute("position");
    const a = new THREE.Vector3(...piece.faces[edge.a].normal), along = new THREE.Vector3(...subtract(edge.end, edge.start));
    for (let i = 0; i < 4; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, i), end = new THREE.Vector3(...(i % 2 ? edge.end : edge.start));
      assert.ok(Math.abs(p.dot(a) - (end.dot(a) - .03)) < 1e-6, "in face a's plane, inset");
      assert.ok(Math.abs(p.clone().sub(end).dot(along)) < 1e-6, "level with its end of the edge");
    }
    band.dispose();
  }
});
