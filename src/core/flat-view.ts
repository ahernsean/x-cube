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
  /** Where the label goes in the box, as shares of its size from the top left, and which side or corner of the label is there. */
  label: { x: number; y: number; align: "left" | "center" | "right"; valign: "top" | "bottom" };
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
  /** False where a face's own shading takes the place of the glow of the stickers around its edges. */
  glow?: false;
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
      label: { x: 0, y: 0, align: "left", valign: "top" },
    })),
  };
}

/**
 * A tetrahedron unfolded about its front face: the other three are joined to the front's
 * edges, so the whole is one large triangle, point down. `faces` are the outward unit
 * directions of the bottom, front, right and left faces, `vertices` the direction of the
 * vertex opposite each, and `edge` the length of a face's edge.
 */
export function tetrahedronFlatView(faces: readonly Vec3[], vertices: readonly Vec3[], edge: number, colors: readonly string[]): FlatView {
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
  const face = (i: number, name: string, extent: FlatFace["extent"], [lx, ly, align, valign]: readonly [number, number, FlatFace["label"]["align"], FlatFace["label"]["valign"]]): FlatFace => {
    // Given in puzzle units, right and up from the face's middle.
    const label = { x: (lx - extent.left) / (extent.right - extent.left), y: (extent.top - ly) / (extent.top - extent.bottom), align, valign };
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
  // Labels go just outside the glow: the front's above its top corner, any other's beside the
  // lower part of an outer edge, its nearest corner there.
  const clear = 0.42, along = 0.7; // from the edge, and how far down it
  const beside = [-(edge / 2) * (1 - along) - cos30 * clear, inner - along * (inner + outer) - clear / 2] as const;
  return {
    width: 2 * side * scale,
    height: (top + bottom) * scale,
    emptyCorner: "bottom",
    help: "The faces are unfolded: the front is in the middle, and each of the others is joined to it along the edge they share.",
    faces: [
      face(BOTTOM, colors[BOTTOM], { ...pointDown, top: stop }, [...beside, "right", "top"]),
      face(FRONT, colors[FRONT], pointUp, [0, outer + 0.3, "center", "bottom"]),
      face(RIGHT, colors[RIGHT], { ...pointDown, left: -toMiddle }, [-beside[0], beside[1], "left", "top"]),
      face(LEFT, colors[LEFT], { ...pointDown, right: toMiddle }, [...beside, "right", "top"]),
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
      label: { x: 1 - f.label.x, y: 1 - f.label.y, align: ({ left: "right", center: "center", right: "left" } as const)[f.label.align], valign: f.label.valign === "top" ? "bottom" : "top" },
    })),
  };
}
