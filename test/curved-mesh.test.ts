import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { TWIST_CUBE } from "../src/core/puzzle.ts";
import { curvedBody } from "../src/web/curved-mesh.ts";

test("curved mesh: every piece's body is closed, with no triangle folded over", () => {
  for (const piece of TWIST_CUBE.pieces) {
    const { array } = curvedBody(THREE, piece.curved!, TWIST_CUBE.pieceLook).index!;
    // Neighboring triangles cross their shared edge in opposite directions, unless one is folded over.
    const edges = new Map<string, number[]>();
    for (let i = 0; i < array.length; i += 3) for (const [j, k] of [[0, 1], [1, 2], [2, 0]]) {
      const a = array[i + j], b = array[i + k], key = [a, b].sort((x, y) => x - y).join();
      edges.set(key, [...(edges.get(key) ?? []), Math.sign(a - b)]);
    }
    assert.ok(edges.size && [...edges.values()].every((ways) => ways.length === 2 && ways[0] === -ways[1]), piece.name);
  }
});
