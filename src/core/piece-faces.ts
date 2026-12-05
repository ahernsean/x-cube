import { DIRS, NUM_ROT, ROTATIONS, dirIndex, matVec, type Mat3, type Vec3 } from "./geometry.ts";
import { convexFaces } from "./polyhedron.ts";
import type { Color, Piece } from "./puzzle.ts";

export interface ShapeFace {
  readonly normal: Vec3;
  /** Counterclockwise as seen from outside, relative to the solved slot center. */
  readonly vertices: readonly Vec3[];
  readonly sticker: { readonly index: number; readonly color: Color } | null;
}

const unitCubeFaces = convexFaces(DIRS.map((normal) => ({ normal, offset: 0.5 })));

export function gridPieceFaces(colorAt: (direction: number) => Color | null): ShapeFace[] {
  return unitCubeFaces.map(({ plane, vertices }) => {
    const color = colorAt(plane);
    return { normal: DIRS[plane], vertices, sticker: color ? { index: plane, color } : null };
  });
}

/** Direction index for the helpers that work with unit-cube grid cells. */
export function gridStickerColors(faces: readonly ShapeFace[]): (Color | null)[] {
  const colors: (Color | null)[] = DIRS.map(() => null);
  for (const { normal, sticker } of faces) if (sticker) colors[dirIndex(normal)] = sticker.color;
  return colors;
}

function rotatedVectorKey(rotation: Mat3, v: Vec3): string {
  // The polygon intersections use floating point, even for coincident vertices.
  return matVec(rotation, v).map((x) => Math.round(x * 1e8)).join(",");
}

function rotatedOutlineKey(rotation: Mat3, vertices: readonly Vec3[]): string {
  const points = vertices.map((v) => rotatedVectorKey(rotation, v));
  // Start at the same vertex regardless of where the face's counterclockwise list starts.
  const first = points.reduce((min, point, i) => point < points[min] ? i : min, 0);
  return [...points.slice(first), ...points.slice(0, first)].join(";");
}

/** Precompute local symmetries and an appearance code shared by all coincident oriented pieces. */
export function buildAppearances(pieces: readonly Piece[]) {
  const appearanceClass = new Int16Array(pieces.length);
  const canonOri = new Uint8Array(pieces.length * NUM_ROT);
  const orientedAppearance = new Uint16Array(pieces.length * NUM_ROT);
  const classes = new Map<number, number>();
  const orientations = new Map<string, number>();
  const outlines = new Map<readonly Vec3[], string[]>();

  for (const { id, faces } of pieces) {
    const faceKeys = faces.map(({ normal, vertices, sticker }) => {
      let outline = outlines.get(vertices);
      if (!outline) {
        outline = ROTATIONS.map((m) => rotatedOutlineKey(m, vertices));
        outlines.set(vertices, outline);
      }
      return ROTATIONS.map((m, r) => `${sticker?.color ?? "-"}:${rotatedVectorKey(m, normal)}:${outline[r]}`);
    });
    const first = new Map<number, number>();
    for (let r = 0; r < NUM_ROT; r++) {
      const signature = faceKeys.map((keys) => keys[r]).sort().join("|");
      let code = orientations.get(signature);
      if (code === undefined) {
        code = orientations.size;
        // The appearance key reserves one code unit for an empty slot.
        if (code >= 0xffff) throw new Error("too many piece appearances");
        orientations.set(signature, code);
      }
      const index = id * NUM_ROT + r;
      orientedAppearance[index] = code;
      if (!first.has(code)) first.set(code, r);
      canonOri[index] = first.get(code)!;
    }
    const homeCode = orientedAppearance[id * NUM_ROT];
    if (!classes.has(homeCode)) classes.set(homeCode, classes.size);
    appearanceClass[id] = classes.get(homeCode)!;
  }
  return { appearanceClass, canonOri, orientedAppearance };
}
