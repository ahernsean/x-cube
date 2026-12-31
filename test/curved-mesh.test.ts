import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { cross, dot, subtract } from "../src/core/polyhedron.ts";
import { TWIST_CUBE } from "../src/core/puzzle.ts";
import type { Vec3 } from "../src/core/geometry.ts";
import { curvedBacking, curvedBody, curvedSticker, curvedTile, ontoPiece, shapesToStore, useStoredShapes } from "../src/web/curved-mesh.ts";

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

test("curved mesh: every piece's body is closed but for a hole under each sticker, with each triangle facing as its neighbors do", () => {
  for (const { name, triangles } of bodies) {
    const { surfaces } = TWIST_CUBE.pieces.find((p) => p.name === name)!.curved!;
    // An edge is crossed as often one way as the other, unless the body is open or a triangle is turned around.
    const edges = new Map<string, number>(), place = new Map<number, Vec3>();
    for (const { corners, p, n } of triangles) {
      assert.ok([...p, ...n].flat().every(Number.isFinite), `${name}: every point is a number`);
      corners.forEach((a, i) => {
        place.set(a, p[i]);
        const b = corners[(i + 1) % 3], key = [a, b].sort((x, y) => x - y).join();
        edges.set(key, (edges.get(key) ?? 0) + Math.sign(a - b));
      });
    }
    assert.ok(edges.size, name);
    for (const [key, balance] of edges) if (balance !== 0) for (const v of key.split(",")) {
      const p = place.get(+v)!, depth = (stickered: boolean) => Math.min(...surfaces.filter(({ sticker }) => (sticker !== null) === stickered).map(({ at }) => -at(p).d));
      assert.ok(Math.abs(depth(true)) < 1e-6 && depth(false) > TWIST_CUBE.pieceLook.radius + TWIST_CUBE.pieceLook.stickerInset + 0.008, `${name}: open where it shows`);
    }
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
    assert.ok(longest / twice < 15, `${name}: a triangle's longest side is ${(longest / twice).toFixed(1)} times its height`);
  }
  assert.ok(thin < curved / 100, `${thin} of ${curved} are over 4 to 1`);
});

test("curved mesh: pieces meet with no visible gap, and nothing shows through where four corners meet", () => {
  assert.ok(TWIST_CUBE.pieceLook.gap <= 0.001, "the gap at a cut is too thin to see");
  // Each hole runs along the line where two cuts cross, sqrt(1/2) from the middle.
  const ball = TWIST_CUBE.interiorBall!;
  assert.ok(TWIST_CUBE.visibleInterior && ball > Math.SQRT1_2 + 0.02, "the ball inside blocks every hole");
  for (const piece of TWIST_CUBE.pieces) for (const { at, sticker } of piece.curved!.surfaces) {
    if (sticker === null) continue;
    const home = TWIST_CUBE.slotPos[piece.home];
    for (let i = 0; i < 400; i++) {
      // Points spread evenly over the ball.
      const y = 1 - (2 * i + 1) / 400, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      const p = [r * Math.cos(a), y, r * Math.sin(a)].map((v, k) => v * ball - home[k]) as unknown as Vec3;
      assert.ok(at(p).d < -0.1, `${piece.name}: the ball stays well inside the puzzle`);
    }
  }
});

test("curved mesh: only the side edges' two long points are sharper than the other corners", () => {
  const { pointRadius, ...even } = TWIST_CUBE.pieceLook;
  assert.ok(pointRadius! < even.cornerRadius!);
  // How far the plastic stops short of the cell's two corners where the points are.
  const short = (piece: (typeof TWIST_CUBE.pieces)[number], look: typeof even) => {
    const at = curvedBody(THREE, piece.curved!, look).getAttribute("position"), [x, , z] = TWIST_CUBE.slotPos[piece.home];
    const near = (y: number, k: number) => Math.min(...Array.from({ length: at.count }, (_, i) =>
      Math.hypot(at.getX(i) - x * k / 2, at.getY(i) - y / 2, at.getZ(i) + z * k / 2)));
    return Math.min(near(1, 1) + near(-1, -1), near(1, -1) + near(-1, 1));
  };
  for (const name of ["FL", "FR", "BL", "BR"]) {
    const piece = TWIST_CUBE.pieces.find((p) => p.name === name)!;
    assert.ok(short(piece, TWIST_CUBE.pieceLook) < short(piece, even) - 0.02, `${name}'s points reach farther`);
  }
  for (const name of ["F", "UF", "UFR", "UFL", "U"]) {
    const piece = TWIST_CUBE.pieces.find((p) => p.name === name)!;
    // Fresh copies of both looks: a look seen before can give a turned copy of another piece's mesh.
    const points = [{ ...TWIST_CUBE.pieceLook }, { ...even }].map((look) => [...curvedBody(THREE, piece.curved!, look).getAttribute("position").array]);
    assert.deepEqual(points[0], points[1], `${name} is the same without them`);
  }
});

test("curved mesh: a center's rims are shaded smoothly, with no nicks", () => {
  const { surfaces } = TWIST_CUBE.pieces.find((p) => p.name === "F")!.curved!, onto = ontoPiece({ surfaces }, TWIST_CUBE.pieceLook);
  const geometry = curvedBody(THREE, { surfaces }, TWIST_CUBE.pieceLook), index = geometry.index!.array;
  const middle = (name: string, t: number) => [0, 1, 2].map((k) =>
    [0, 1, 2].reduce((sum, j) => sum + geometry.getAttribute(name).getComponent(index[t + j], k) / 3, 0)) as unknown as Vec3;
  let checked = 0;
  for (let t = 0; t < index.length; t += 3) {
    const p = middle("position", t), n = middle("normal", t);
    // Rims only: near two of the piece's surfaces, so not at a corner.
    if (surfaces.filter(({ at }) => at(p).d > -0.15).length !== 2) continue;
    checked++;
    const off = Math.acos(Math.min(1, dot(n, onto(p).n) / Math.hypot(...n))) * 180 / Math.PI;
    assert.ok(off < 3, `the shading at ${p.map((v) => v.toFixed(2))} is off by ${off.toFixed(1)} degrees`);
  }
  assert.ok(checked > 1000);
});

test("curved mesh: triangles are only as small as the curves need", () => {
  let plastic = 0, curved = 0;
  for (const { triangles } of bodies) plastic += triangles.length;
  for (const piece of TWIST_CUBE.pieces) for (const face of piece.faces) if (face.sticker) {
    const geometry = curvedSticker(THREE, piece.curved!, face, TWIST_CUBE.pieceLook), n = geometry.geometry.getAttribute("normal");
    const flat = Array.from({ length: n.count }, (_, i) => n.getX(i) * n.getX(0) + n.getY(i) * n.getY(0) + n.getZ(i) * n.getZ(0)).every((c) => c > 0.99999);
    const count = geometry.geometry.index!.count / 3;
    // Four corners of eight steps make 36 points, and so 34 triangles, and two more each for the lip.
    if (flat) assert.ok(count <= 106, `${piece.name}: a flat sticker has ${count} triangles`);
    else curved += count;
  }
  assert.ok(plastic < 80000 && curved < 14000, `${plastic} plastic and ${curved} curved sticker triangles`);
});

test("curved mesh: the shapes a page is built with give the meshes made from scratch, and nothing is left to make", () => {
  const meshes = (look: typeof TWIST_CUBE.pieceLook) => TWIST_CUBE.pieces.flatMap((piece) => [
    curvedBody(THREE, piece.curved!, look),
    ...piece.faces.filter((face) => face.sticker).map((face) => curvedSticker(THREE, piece.curved!, face, look).geometry),
    // The flat view's.
    curvedBacking(THREE, piece.curved!, look),
    ...piece.faces.filter((face) => face.sticker).map((face) => curvedTile(THREE, piece.curved!, face, look).geometry),
  ]);
  const made = meshes(TWIST_CUBE.pieceLook), shapes = shapesToStore(THREE, [TWIST_CUBE]);
  const asked = new Set<string>();
  // A copy of the look starts afresh, so its shapes come from the stored ones.
  useStoredShapes([TWIST_CUBE], new Proxy(shapes, { get: (all, key) => { asked.add(String(key)); return all[String(key)]; } }));
  const read = meshes({ ...TWIST_CUBE.pieceLook });
  useStoredShapes([], {});
  assert.deepEqual([...asked].sort(), Object.keys(shapes).sort());
  for (const [i, mesh] of made.entries()) {
    assert.deepEqual([...read[i].index!.array], [...mesh.index!.array]);
    for (const [name, most] of [["position", 3e-5], ["normal", 6e-5]] as const) {
      if (!mesh.hasAttribute(name)) continue; // the flat view's backing is one plain color
      const other = read[i].getAttribute(name).array;
      assert.ok(mesh.getAttribute(name).array.every((v, k) => Math.abs(v - other[k]) < most), `mesh ${i}'s ${name}`);
    }
  }
});
