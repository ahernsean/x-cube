import { DIRS, type Vec3 } from "./geometry.ts";

/** A unit quaternion (x, y, z, w) that rotates the puzzle in front of the fixed camera. */
export type ViewOrientation = readonly [number, number, number, number];

export interface ViewButton {
  /** Button id within the view group, where "home" identifies Home. */
  id: string;
  label: string;
  orientation: ViewOrientation;
  /** Unit face direction for which this preset also serves as a look-at view. */
  face?: Vec3;
  /**
   * The view of the same face while the puzzle is held turned over (`PuzzleDef.turnedOver`):
   * still straight at that face, with what is up in that hold up on screen.
   */
  overOrientation?: ViewOrientation;
}

export interface PuzzleViews {
  home: ViewOrientation;
  buttons: readonly ViewButton[];
  /** Unit face directions in the puzzle's frame, along the turn axes for the Axis Cube. */
  faceDirs: readonly Vec3[];
}

export interface EdgeLabels {
  kind: "face" | "vertex";
  items: readonly {
    name: string;
    overName?: string;
    direction: Vec3;
    colorDirection: Vec3;
    orientation: ViewOrientation;
    overOrientation?: ViewOrientation;
  }[];
}

export function axisQuat(ax: number, ay: number, az: number, angle: number): ViewOrientation {
  const s = Math.sin(angle / 2);
  return [ax * s, ay * s, az * s, Math.cos(angle / 2)];
}

function multiply(a: ViewOrientation, b: ViewOrientation): ViewOrientation {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

const QUARTER_TURN = Math.PI / 2;
// Side views tip the top toward you by 16.6 degrees (from the owner's saved Front view).
const tilted = (yaw: number) => multiply(axisQuat(1, 0, 0, 0.29), axisQuat(0, 1, 0, yaw));

export const CUBE_VIEWS: PuzzleViews = {
  home: multiply(axisQuat(1, 0, 0, 0.5), axisQuat(0, 1, 0, -0.62)),
  buttons: [
    { id: "front", label: "Front", face: DIRS[4], orientation: tilted(0) },
    { id: "back", label: "Back", face: DIRS[5], orientation: tilted(Math.PI) },
    { id: "left", label: "Left", face: DIRS[1], orientation: tilted(QUARTER_TURN) },
    { id: "right", label: "Right", face: DIRS[0], orientation: tilted(-QUARTER_TURN) },
    { id: "top", label: "Up", face: DIRS[2], orientation: axisQuat(1, 0, 0, QUARTER_TURN) },
    { id: "bottom", label: "Down", face: DIRS[3], orientation: axisQuat(1, 0, 0, -QUARTER_TURN) },
  ],
  faceDirs: DIRS,
};

export const CUBE_EDGE_LABELS: EdgeLabels = {
  kind: "face",
  items: DIRS.map((direction) => {
    const view = CUBE_VIEWS.buttons.find(({ face }) => face === direction)!;
    return { name: view.label, direction, colorDirection: direction, orientation: view.orientation };
  }),
};

/** Orient a puzzle direction toward the viewer with another direction pointing up. */
function faceView(face: Vec3, up: Vec3): ViewOrientation {
  const unit = (v: Vec3): Vec3 => { const n = Math.hypot(...v); return [v[0]/n, v[1]/n, v[2]/n]; };
  const z = unit(face);
  const x = unit([up[1]*z[2]-up[2]*z[1], up[2]*z[0]-up[0]*z[2], up[0]*z[1]-up[1]*z[0]]);
  const y: Vec3 = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]];
  const m = [x[0],x[1],x[2],y[0],y[1],y[2],z[0],z[1],z[2]];
  const q = [Math.sqrt(Math.max(0,1+m[0]-m[4]-m[8]))/2, Math.sqrt(Math.max(0,1-m[0]+m[4]-m[8]))/2, Math.sqrt(Math.max(0,1-m[0]-m[4]+m[8]))/2, Math.sqrt(Math.max(0,1+m[0]+m[4]+m[8]))/2];
  q[0] *= Math.sign(m[7]-m[5]) || 1; q[1] *= Math.sign(m[2]-m[6]) || 1; q[2] *= Math.sign(m[3]-m[1]) || 1;
  return q as unknown as ViewOrientation;
}

export function tetrahedronViews(faces: readonly Vec3[], vertex: Vec3): PuzzleViews {
  const toward: Vec3 = [0, 1, 2].map(i => faces[1][i] + 0.55 * faces[3][i]) as unknown as Vec3;
  const home = faceView(toward, vertex);
  // Turned over, point down, the bottom face is on top: it is seen from above with the front
  // face toward you (back up on screen), and the sides with it up.
  const back = faces[1].map((x) => -x) as unknown as Vec3;
  return { home, faceDirs: faces, buttons: faces.map((face, i) => ({
    id: ["bottom", "front", "right", "left"][i], label: ["Bottom", "Front", "Right", "Left"][i], face,
    orientation: faceView(face, i === 0 ? faces[1] : vertex),
    overOrientation: faceView(face, i === 0 ? back : faces[0]),
  })) };
}

export function tetrahedronEdgeLabels(
  faces: readonly Vec3[],
  names: readonly string[],
  overNames: readonly string[],
): EdgeLabels {
  const vertices = faces.map(([x, y, z]): Vec3 => [-x, -y, -z]);
  return {
    kind: "vertex",
    items: vertices.map((direction, i) => ({
      name: names[i],
      overName: overNames[i],
      direction,
      colorDirection: faces[i],
      orientation: faceView(direction, i === 0 ? faces[1] : vertices[0]),
      overOrientation: faceView(direction, i === 0 ? vertices[1] : faces[0]),
    })),
  };
}
