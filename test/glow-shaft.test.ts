import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { AXIS_CUBE, CUBE3, XCUBE } from "../src/core/puzzle.ts";
import { insetPieceFaces, polygonSticker } from "../src/web/polyhedron-mesh.ts";
import { SHAFT_DEPTH, makeShaft, shaftInside } from "../src/web/glow-shaft.ts";

// Each sticker's face as the Lab draws it, set in by the piece's rounding.
const stickers = [XCUBE, CUBE3, AXIS_CUBE].flatMap((puzzle) => puzzle.pieces.flatMap((piece) =>
  insetPieceFaces(piece.faces, puzzle.pieceLook).filter((f) => f.sticker).map((face) => ({ puzzle: puzzle.name, look: puzzle.pieceLook, face }))));

test("glow light: every sticker's shaft is a closed prism standing on its face, facing out", () => {
  for (const { puzzle, look, face } of stickers) {
    const shaft = makeShaft(THREE, face, look.radius, look.stickerInset, look.stickerRadius, look.stickerCurve);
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

test("glow light: a shaft stands straight out of its sticker, no wider than the sticker, on every puzzle", () => {
  // Straight sides keep the gaps between neighboring stickers dark: every corner of the
  // shaft is over the sticker, the face's edges set in by the sticker's inset.
  for (const { puzzle, look, face } of stickers) {
    const shaft = makeShaft(THREE, face, look.radius, look.stickerInset, look.stickerRadius, look.stickerCurve);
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
      const onFace = p.clone().addScaledVector(shaft.normal, -(height + look.radius));
      assert.ok(height > -1e-6 && height < SHAFT_DEPTH + 1e-6, `${puzzle}: a corner is ${height} above its face`);
      const beyond = Math.max(...outs.map((out, j) => out.dot(onFace.clone().sub(corners[j]))));
      assert.ok(Math.abs(beyond + look.stickerInset) < 1e-5, `${puzzle}: a corner is ${beyond} from its face's edge, not ${-look.stickerInset}`);
    }
  }
});

test("glow light: a shaft's outline is its sticker's, rounded corners included, on every puzzle", () => {
  for (const { puzzle, look, face } of stickers) {
    const shaft = makeShaft(THREE, face, look.radius, look.stickerInset, look.stickerRadius, look.stickerCurve);
    const sticker = polygonSticker(THREE, face, look.radius, look.stickerInset, look.stickerRadius, look.stickerCurve);
    // The sticker's shape is drawn without points inside it: each is on its outline.
    const pos = sticker.geometry.getAttribute("position");
    const outline = Array.from({ length: pos.count }, (_, i) =>
      new THREE.Vector3().fromBufferAttribute(pos, i).applyQuaternion(sticker.rotation).add(sticker.position));
    const worst = Math.max(...outline.map((p) => Math.abs(shaftInside(shaft, p, look.stickerCurve))));
    assert.ok(worst < 1e-5, `${puzzle}: the sticker's outline is ${worst} from the light's`);
    // The mesh's own corners at its foot, as sharp as the face's, are outside the light.
    const mesh = shaft.geometry.getAttribute("position");
    for (let i = 0; i < mesh.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(mesh, i);
      if (shaft.normal.dot(p) - shaft.base > 1e-6) continue;
      const at = shaftInside(shaft, p, look.stickerCurve);
      assert.ok(at < -0.005, `${puzzle}: a sharp corner is ${at} inside the light`);
    }
  }
});
