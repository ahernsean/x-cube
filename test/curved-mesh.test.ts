import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { cross, dot, subtract } from "../src/core/polyhedron.ts";
import { TWIST_CUBE } from "../src/core/puzzle.ts";
import type { Vec3 } from "../src/core/geometry.ts";
import { curvedBody } from "../src/web/curved-mesh.ts";

const bodies = TWIST_CUBE.pieces.map((piece) => {
  const geometry = curvedBody(THREE, piece.curved!, TWIST_CUBE.pieceLook);
  const read = (name: string, i: number): Vec3 => {
    const a = geometry.getAttribute(name);
    return [a.getX(i), a.getY(i), a.getZ(i)];
  };
  const index = [...geometry.index!.array];
  const triangles = Array.from({ length: index.length / 3 }, (_, t) => index.slice(3 * t, 3 * t + 3))
    .map((corners) => ({ corners, p: corners.map((i) => read("position", i)), n: corners.map((i) => read("normal", i)) }));
  return { name: piece.name, triangles };
});

test("curved mesh: every piece's body is closed, with each triangle facing as its neighbors do", () => {
  for (const { name, triangles } of bodies) {
    // An edge is crossed as often one way as the other, unless the body is open or a triangle is turned around.
    const edges = new Map<string, number>();
    for (const { corners, p, n } of triangles) {
      assert.ok([...p, ...n].flat().every(Number.isFinite), `${name}: every point is a number`);
      corners.forEach((a, i) => {
        const b = corners[(i + 1) % 3], key = [a, b].sort((x, y) => x - y).join();
        edges.set(key, (edges.get(key) ?? 0) + Math.sign(a - b));
      });
    }
    assert.ok(edges.size && [...edges.values()].every((balance) => balance === 0), name);
  }
});

test("curved mesh: rounded and curved parts have almost no thin triangles, and none turned away from its shading", () => {
  let curved = 0, thin = 0;
  for (const { name, triangles } of bodies) for (const { p: [a, b, c], n } of triangles) {
    if (dot(n[0], n[1]) > 0.99999 && dot(n[0], n[2]) > 0.99999) continue;
    curved++;
    const normal = cross(subtract(b, a), subtract(c, a)), twice = Math.hypot(...normal);
    const longest = Math.max(...[subtract(b, a), subtract(c, b), subtract(a, c)].map((side) => dot(side, side)));
    const shading: Vec3 = [n[0][0] + n[1][0] + n[2][0], n[0][1] + n[1][1] + n[2][1], n[0][2] + n[1][2] + n[2][2]];
    assert.ok(dot(normal, shading) > 0, `${name}: a triangle faces the way it is shaded`);
    if (longest / twice > 4.01) thin++;
    assert.ok(longest / twice < 10, `${name}: a triangle's longest side is ${(longest / twice).toFixed(1)} times its height`);
  }
  assert.ok(thin < curved / 500, `${thin} of ${curved} are over 4 to 1`);
});
