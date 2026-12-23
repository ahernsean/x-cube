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
}

export interface PuzzleViews {
  home: ViewOrientation;
  buttons: readonly ViewButton[];
  /** Unit face directions in the puzzle's frame, along the turn axes for the Axis Cube. */
  faceDirs: readonly Vec3[];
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
