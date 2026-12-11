import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { AXIS_CUBE, CUBE3, XCUBE } from "../src/core/puzzle.ts";
import { SHAFT_DEPTH, SHAFT_FLARE, makeShaft } from "../src/web/glow-shaft.ts";

const stickers = [XCUBE, CUBE3, AXIS_CUBE].flatMap((puzzle) => puzzle.pieces.flatMap((piece) => piece.faces.filter((f) => f.sticker).map((face) => ({ puzzle: puzzle.name, face }))));

test("glow light: every sticker's shaft is a closed prism standing on its face, facing out", () => {
  for (const { puzzle, face } of stickers) {
    const shaft = makeShaft(THREE, face);
    const pos = shaft.geometry.getAttribute("position");
    const points = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i));
    for (const p of points) for (const plane of shaft.planes)
      assert.ok(plane.x * p.x + plane.y * p.y + plane.z * p.z <= plane.w + 1e-6, `${puzzle}: every corner is inside every plane`);
    // Outward winding: the signed volume of the closed mesh is positive.
    let volume = 0;
    for (let i = 0; i < points.length; i += 3) volume += points[i].dot(new THREE.Vector3().crossVectors(points[i + 1], points[i + 2])) / 6;
    assert.ok(volume > 0.05, `${puzzle}: the shaft encloses its volume, wound outward (${volume})`);
  }
});

test("glow light: a shaft reaches no farther from its sticker than its height and flare allow, on every puzzle", () => {
  // The edge bands' corner joints reached far past the Axis Cube's sharp corners; a shaft
  // depends only on its own face, so its reach is the same bound on every puzzle.
  for (const { puzzle, face } of stickers) {
    const shaft = makeShaft(THREE, face);
    const pos = shaft.geometry.getAttribute("position");
    const corners = face.vertices.map((v) => new THREE.Vector3(...v));
    const center = corners.reduce((s, v) => s.clone().add(v), new THREE.Vector3()).multiplyScalar(1 / corners.length);
    // Each edge's direction out of the face, in the face's plane.
    const outs = corners.map((c, i) => {
      const out = new THREE.Vector3().crossVectors(corners[(i + 1) % corners.length].clone().sub(c), shaft.normal).normalize();
      return out.dot(c.clone().sub(center)) < 0 ? out.negate() : out;
    });
    for (let i = 0; i < pos.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, i);
      const height = shaft.normal.dot(p) - shaft.base;
      assert.ok(height > -1e-6 && height < SHAFT_DEPTH + 1e-6, `${puzzle}: a corner is ${height} above its face`);
      const beyond = Math.max(...outs.map((out, j) => out.dot(p.clone().sub(corners[j]))));
      assert.ok(beyond <= height * Math.tan(SHAFT_FLARE) + 1e-6, `${puzzle}: a corner ${beyond} past its face's edge at height ${height}`);
    }
  }
});
