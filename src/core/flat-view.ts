// The flat view's layout: which faces it shows, how each is turned, and where each box goes.

import { DIRS, type Vec3 } from "./geometry.ts";
import { cross, dot } from "./polyhedron.ts";

/** One face as seen straight on, in a box of its own. Boxes may overlap where faces interlock. */
export interface FlatFace {
  /** The label beside the face, in the words the puzzle's other controls use for it. */
  name: string;
  /** Unit direction out of the face, toward the viewer, in the puzzle's frame. */
  normal: Vec3;
  /** The direction that points up on screen; only its part in the face's plane counts. */
  up: Vec3;
  /** The box, in layout units from the top left of the whole view. */
  box: { x: number; y: number; w: number; h: number };
  /** What the box shows, in puzzle units from the puzzle's center, to the same scale both ways. */
  extent: { left: number; right: number; bottom: number; top: number };
  /** Where the label goes in the box, as shares of its size from the top left. */
  label: { x: number; y: number; align: "left" | "center" | "right" };
  /**
   * Lines past which the box draws nothing, so a face turning in its plane stays out of a
   * neighbor's space: puzzle directions in the face's plane, and how far along each it stops.
   */
  stops: readonly { toward: Vec3; at: number }[];
}

export interface FlatView {
  /** The whole view's size in layout units, which are CSS pixels at its largest. */
  width: number;
  height: number;
  faces: readonly FlatFace[];
  /** The right-hand corner every face leaves empty, where the help button goes on a phone. */
  emptyCorner: "top" | "bottom";
  /** Said first in the flat view's help, where the arrangement needs explaining. */
  help?: string;
}

/** The six faces of a puzzle on a cubic grid, as an unfolded cube. `range` is its largest slot coordinate. */
export function cubeFlatView(range: number): FlatView {
  const size = 100, gap = 6;
  const half = range + 1.15; // room for the glow and for a layer's corners as it turns
  const extent = { left: -half, right: half, bottom: -half, top: half };
  // In DIRS order: [name, column, row, up].
  const faces: [string, number, number, Vec3][] = [
    ["R", 2, 1, [0, 1, 0]],
    ["L", 0, 1, [0, 1, 0]],
    ["U", 1, 0, [0, 0, -1]],
    ["D", 1, 2, [0, 0, 1]],
    ["F", 1, 1, [0, 1, 0]],
    ["B", 3, 1, [0, 1, 0]],
  ];
  return {
    width: 4 * size + 3 * gap,
    height: 3 * size + 2 * gap,
    emptyCorner: "top",
    faces: faces.map(([name, col, row, up], i) => ({
      name, normal: DIRS[i], up, extent, stops: [],
      box: { x: col * (size + gap), y: row * (size + gap), w: size, h: size },
      label: { x: 0, y: 0, align: "left" },
    })),
  };
}

/**
 * A tetrahedron unfolded about its front face: the other three are joined to the front's
 * edges, so the whole is one large triangle, point down. `faces` are the outward unit
 * directions of the bottom, front, right and left faces, `vertices` the direction of the
 * vertex opposite each, and `edge` the length of a face's edge.
 */
export function tetrahedronFlatView(faces: readonly Vec3[], vertices: readonly Vec3[], edge: number): FlatView {
  const [BOTTOM, FRONT, RIGHT, LEFT] = [0, 1, 2, 3];
  const inner = edge / (2 * Math.sqrt(3)), outer = 2 * inner; // a face's middle to its edges and corners
  const gap = 0.8; // between two joined faces: each one's glow, and its layers' corners as they turn
  const margin = 0.45;
  const apart = 2 * inner + gap, stop = inner + gap / 2;
  const cos30 = Math.sqrt(3) / 2;
  // A face's middle, in puzzle units, right and up from the front face's middle.
  const middle: Record<number, readonly [number, number]> = {
    [FRONT]: [0, 0],
    [BOTTOM]: [0, -apart],
    [RIGHT]: [cos30 * apart, apart / 2],
    [LEFT]: [-cos30 * apart, apart / 2],
  };
  const side = cos30 * apart + edge / 2 + margin;
  const top = apart / 2 + inner + margin, bottom = apart + outer + margin;
  const scale = 312 / (top + bottom); // as tall as the unfolded cube
  const inPlane = (v: Vec3, n: Vec3): Vec3 => {
    const d = dot(v, n), p: Vec3 = [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]], l = Math.hypot(...p);
    return [p[0] / l, p[1] / l, p[2] / l];
  };
  const face = (i: number, name: string, extent: FlatFace["extent"], label: FlatFace["label"]): FlatFace => {
    const n = faces[i], [x, y] = middle[i];
    let up = inPlane(vertices[0], n);
    if (i !== FRONT) {
      // The corner away from the front face, at the back, points straight away from it on
      // screen. Turn from that direction to the one that is up on screen.
      const back = inPlane(vertices[FRONT], n), across = cross(n, back);
      const sin = y / apart, cos = x / apart;
      up = [0, 1, 2].map((k) => sin * back[k] + cos * across[k]) as unknown as Vec3;
    }
    // Toward an edge is directly away from the corner opposite it.
    const joined = i === FRONT ? [BOTTOM, RIGHT, LEFT] : [FRONT];
    const stops = joined.map((j) => {
      const v = inPlane(vertices[j], n);
      return { toward: [-v[0], -v[1], -v[2]] as Vec3, at: stop };
    });
    return {
      name, normal: n, up, extent, label, stops,
      box: {
        x: (side + x + extent.left) * scale, y: (top - y - extent.top) * scale,
        w: (extent.right - extent.left) * scale, h: (extent.top - extent.bottom) * scale,
      },
    };
  };
  const half = edge / 2 + margin, toMiddle = cos30 * apart;
  const pointUp = { left: -half, right: half, bottom: -stop, top: top };
  const pointDown = { left: -half, right: half, bottom: -outer - margin, top: inner + margin };
  return {
    width: 2 * side * scale,
    height: (top + bottom) * scale,
    emptyCorner: "bottom",
    help: "The faces are unfolded: the front is in the middle, and each of the others is joined to it along the edge they share.",
    faces: [
      face(BOTTOM, "Bottom", { ...pointDown, top: stop }, { x: 0, y: 1, align: "left" }),
      face(FRONT, "Front", pointUp, { x: 0.5, y: 0, align: "center" }),
      face(RIGHT, "Right", { ...pointDown, left: -toMiddle }, { x: 1, y: 1, align: "right" }),
      face(LEFT, "Left", { ...pointDown, right: toMiddle }, { x: 0, y: 1, align: "left" }),
    ],
  };
}

/**
 * A layout for the puzzle held turned over, keeping its front face in front: the whole view
 * turned half way round, with each face under the name it has then.
 */
export function turnFlatViewOver(view: FlatView, names: Readonly<Record<string, string>>): FlatView {
  return {
    ...view,
    emptyCorner: view.emptyCorner === "top" ? "bottom" : "top",
    faces: view.faces.map((f) => ({
      ...f,
      name: names[f.name] ?? f.name,
      up: [-f.up[0], -f.up[1], -f.up[2]] as Vec3,
      box: { ...f.box, x: view.width - f.box.x - f.box.w, y: view.height - f.box.y - f.box.h },
      extent: { left: -f.extent.right, right: -f.extent.left, bottom: -f.extent.top, top: -f.extent.bottom },
      label: { x: 1 - f.label.x, y: 1 - f.label.y, align: ({ left: "right", center: "center", right: "left" } as const)[f.label.align] },
    })),
  };
}

/** Where a point of the puzzle shows on one face of its flat view, in layout units, y down. */
export function placeOnFlat({ normal, up, box, extent }: FlatFace, p: Vec3): [number, number] {
  const d = dot(up, normal), flat: Vec3 = [up[0] - d * normal[0], up[1] - d * normal[1], up[2] - d * normal[2]];
  const l = Math.hypot(...flat), y: Vec3 = [flat[0] / l, flat[1] / l, flat[2] / l], x = cross(y, normal);
  return [
    box.x + ((dot(p, x) - extent.left) / (extent.right - extent.left)) * box.w,
    box.y + ((extent.top - dot(p, y)) / (extent.top - extent.bottom)) * box.h,
  ];
}
