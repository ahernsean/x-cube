import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { TWIST_CUBE } from "../src/core/puzzle.ts";
import { curvedBody } from "../src/web/curved-mesh.ts";

test("curved mesh: every piece's body is closed, so a finger can't fall through it", () => {
  for (const piece of TWIST_CUBE.pieces) {
    const { array } = curvedBody(THREE, piece.curved!, TWIST_CUBE.pieceLook).index!;
    const edges = new Map<string, number>();
    for (let i = 0; i < array.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const key = [array[i + a], array[i + b]].sort((x, y) => x - y).join();
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    assert.ok(edges.size && [...edges.values()].every((n) => n % 2 === 0), piece.name);
  }
});
