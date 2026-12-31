import { test } from "node:test";
import assert from "node:assert/strict";
import { PUZZLES, PYRAMINX, State } from "../src/core/puzzle.ts";
import type { FlatFace } from "../src/core/flat-view.ts";
import type { Vec3 } from "../src/core/geometry.ts";
import { cross, dot } from "../src/core/polyhedron.ts";

/** Where a point of the puzzle shows on its flat view, in layout units, y down. */
function placeOn({ normal, up, box, extent }: FlatFace, p: Vec3): [number, number] {
  const d = dot(up, normal), flat: Vec3 = [up[0] - d * normal[0], up[1] - d * normal[1], up[2] - d * normal[2]];
  const l = Math.hypot(...flat), y: Vec3 = [flat[0] / l, flat[1] / l, flat[2] / l], x = cross(y, normal);
  return [
    box.x + ((dot(p, x) - extent.left) / (extent.right - extent.left)) * box.w,
    box.y + ((extent.top - dot(p, y)) / (extent.top - extent.bottom)) * box.h,
  ];
}

const withFlat = PUZZLES.filter((P) => P.flatView);

test("flat: every sticker of a puzzle with a flat view shows in exactly one face's box (a sloped one in each face it leans toward), inside the view", () => {
  assert.deepEqual(withFlat.map((P) => P.id), ["xcube", "cube3", "pyraminx", "twist"]);
  for (const P of withFlat) {
    const view = P.flatView!, seen = new Map<string, number>();
    const st = State.solved(P);
    const sloped = P.pieces.some((piece) => piece.curved);
    let stickers = 0;
    for (let s = 0; s < P.numSlots; s++) for (const face of P.pieces[st.occ[s]]?.faces ?? []) {
      if (!face.sticker) continue;
      stickers++;
      const shown = view.faces.filter((f) => dot(f.normal, face.normal) > (sloped ? 1e-6 : 1 - 1e-6));
      assert.ok(sloped ? shown.length >= 1 : shown.length === 1, `${P.id}: ${shown.length} faces show it`);
      seen.set(shown[0].name, (seen.get(shown[0].name) ?? 0) + 1);
      for (const on of shown) for (const v of face.vertices) {
        const { box } = on, [x, y] = placeOn(on, [0, 1, 2].map((i) => v[i] + P.slotPos[s][i]) as unknown as Vec3);
        assert.ok(x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h, `${P.id} ${on.name}: a corner at ${x}, ${y} is inside its box`);
      }
    }
    assert.equal([...seen.values()].reduce((a, b) => a + b), stickers);
    for (const { name, box, extent } of view.faces) {
      assert.ok(box.x > -1e-6 && box.y > -1e-6 && box.x + box.w < view.width + 1e-6 && box.y + box.h < view.height + 1e-6, `${P.id} ${name} is inside the view`);
      assert.ok(Math.abs(box.w / (extent.right - extent.left) - box.h / (extent.top - extent.bottom)) < 1e-6, `${P.id} ${name} isn't stretched`);
    }
  }
});

test("flat: the Pyraminx unfolds, each face joined to the front along the edge they share", () => {
  const faces = new Map(PYRAMINX.flatView!.faces.map((f) => [f.name, f]));
  // A tip's outermost corner, where its three stickers meet.
  const corner = (name: string): Vec3 => {
    const slot = PYRAMINX.slotPos.findIndex((_, s) => PYRAMINX.slotName(s) === `${name}.tip`);
    const from = PYRAMINX.slotPos[slot];
    const points = PYRAMINX.pieces[slot].faces.flatMap((f) => f.vertices).map((v) => [v[0] + from[0], v[1] + from[1], v[2] + from[2]] as Vec3);
    return points.reduce((a, b) => (dot(b, from) > dot(a, from) ? b : a));
  };
  const at = (face: string, vertex: string) => placeOn(faces.get(face)!, corner(vertex));
  const front = { U: at("Green", "U"), L: at("Green", "L"), R: at("Green", "R") };
  assert.ok(front.U[1] < front.L[1] && Math.abs(front.L[1] - front.R[1]) < 1e-6 && front.L[0] < front.R[0], "the front has U on top, L left and R right");
  for (const [face, a, b] of [["Blue", "U", "L"], ["Red", "U", "R"], ["Yellow", "L", "R"]] as const) {
    const move = (v: "U" | "L" | "R") => { const p = at(face, v); return [p[0] - front[v][0], p[1] - front[v][1]]; };
    const da = move(a), db = move(b), edge = [front[a][0] - front[b][0], front[a][1] - front[b][1]];
    assert.ok(Math.hypot(da[0] - db[0], da[1] - db[1]) < 1e-6, `${face}: both ends of the shared edge are the same step from the front's`);
    assert.ok(Math.abs(da[0] * edge[0] + da[1] * edge[1]) < 1e-6 && Math.hypot(...da) > 1, `${face}: straight across the gap`);
  }
  assert.ok(at("Blue", "B")[0] < front.L[0] && at("Red", "B")[0] > front.R[0] && at("Yellow", "B")[1] > front.L[1]);
});

test("flat: held point down, the Pyraminx's flat view turns half way round and keeps color names", () => {
  const up = PYRAMINX.flatView!, over = PYRAMINX.turnedOver!.flatView!;
  assert.deepEqual(up.faces.map((f, i) => [f.name, over.faces[i].name]), [["Yellow", "Yellow"], ["Green", "Green"], ["Red", "Red"], ["Blue", "Blue"]]);
  const near = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  up.faces.forEach((f, i) => {
    for (const p of PYRAMINX.slotPos) {
      const [x, y] = placeOn(f, p);
      assert.ok(near(placeOn(over.faces[i], p), [up.width - x, up.height - y]), f.name);
    }
  });
  // The view buttons use the same names for the same faces.
  for (const { id, label, face } of PYRAMINX.views.buttons) {
    const i = up.faces.findIndex((f) => near(f.normal, face!));
    assert.equal(up.faces[i].name, label);
    assert.equal(over.faces[i].name, PYRAMINX.turnedOver!.viewLabels[id] ?? label);
  }
});
