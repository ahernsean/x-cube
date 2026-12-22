import { DIRS, IDENTITY, matVec, ROTATIONS, type Mat3, type Vec3 } from "./geometry.ts";
import { convexFaces, dot, type Plane } from "./polyhedron.ts";
import type { ShapeFace } from "./piece-faces.ts";
import type { Color, State } from "./puzzle.ts";

// The shell is a cube of side 3 rotated +60° about (1, 1, 1), in the turn mechanism's frame.
export const AXIS_SHELL_ROTATION: Mat3 = [
  2 / 3, -1 / 3, 2 / 3,
  2 / 3, 2 / 3, -1 / 3,
  -1 / 3, 2 / 3, 2 / 3,
];
// The +++ corner has purple, white and green. Seen square with white up and
// blue facing you, red is on the right.
export const AXIS_COLORS: readonly Color[] = ["P", "R", "W", "Y", "G", "B"];
export const AXIS_SHELL_NORMALS = DIRS.map((dir) => matVec(AXIS_SHELL_ROTATION, dir));
const shell = AXIS_SHELL_NORMALS.map((normal): Plane => ({ normal, offset: 1.5 }));

/** Intersect the shell with the slot's three slabs. The inset moves every plane inward. */
export function axisPieceFaces(home: Vec3, cutGap = 0, inset = 0): ShapeFace[] {
  const cuts = DIRS.flatMap((normal) => {
    return dot(normal, home) > 0 ? [] : [{ normal, offset: 0.5 - cutGap - inset }];
  });
  const planes = [...shell.map(({ normal, offset }) => ({ normal, offset: offset - dot(normal, home) - inset })), ...cuts];
  return convexFaces(planes).map(({ plane, vertices }) => ({
    normal: planes[plane].normal,
    vertices,
    sticker: plane < shell.length ? { index: plane, color: AXIS_COLORS[plane] } : null,
  }));
}

/** Test whether the pieces fit inside a cube of the original size in any reachable shell orientation. */
export function axisInShape(st: State, homeOnly = false): boolean {
  const { slotPos, pieces } = st.puzzle;
  return (homeOnly ? [IDENTITY] : st.puzzle.symmetries.map((r) => ROTATIONS[r])).some((frame) => {
    const normals = [0, 2, 4].map((d) => matVec(frame, AXIS_SHELL_NORMALS[d]));
    return slotPos.every((slot, s) => {
      const ori = ROTATIONS[st.ori[s]];
      return pieces[st.occ[s]]?.faces.every(({ vertices }) => vertices.every((vertex) => {
        const v = matVec(ori, vertex);
        const p: Vec3 = [slot[0] + v[0], slot[1] + v[1], slot[2] + v[2]];
        return normals.every((n) => Math.abs(dot(n, p)) <= 1.5 + 1e-8);
      }));
    });
  });
}
