import { DIRS, NUM_ROT, ROTATIONS, ROT_DIR, ROT_INV, dirIndex, matVec, type Mat3, type Vec3 } from "./geometry.ts";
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

/** Color inventory in solved face order, including repeated colors. */
export function pieceStickerColors(piece: Piece): Color[] {
  return piece.faces.flatMap(({ sticker }) => sticker ? [sticker.color] : []);
}

export function hasColor(piece: Piece, color: Color): boolean {
  return piece.faces.some(({ sticker }) => sticker?.color === color);
}

/** Grid-only: read the cached color of the cell face turned toward direction d. */
export function gridStickerColor(piece: Piece, ori: number, d: number): Color | null {
  return piece.stickers[ROT_DIR[ROT_INV[ori] * 6 + d]];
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

/** Precompute an appearance code shared by all coincident oriented pieces. */
export function buildAppearances(pieces: readonly Piece[], includeColors = true): Uint16Array {
  const orientedAppearance = new Uint16Array(pieces.length * NUM_ROT);
  const orientations = new Map<string, number>();
  const outlines = new Map<readonly Vec3[], string[]>();

  for (const { id, faces } of pieces) {
    const faceKeys = faces.map(({ normal, vertices, sticker }) => {
      let outline = outlines.get(vertices);
      if (!outline) {
        outline = ROTATIONS.map((m) => rotatedOutlineKey(m, vertices));
        outlines.set(vertices, outline);
      }
      return ROTATIONS.map((m, r) => `${includeColors ? sticker?.color ?? "-" : ""}:${rotatedVectorKey(m, normal)}:${outline[r]}`);
    });
    for (let r = 0; r < NUM_ROT; r++) {
      const signature = faceKeys.map((keys) => keys[r]).sort().join("|");
      let code = orientations.get(signature);
      if (code === undefined) {
        code = orientations.size;
        // The appearance key reserves one code unit for an empty slot.
        if (code >= 0xffff) throw new Error("too many piece appearances");
        orientations.set(signature, code);
      }
      orientedAppearance[id * NUM_ROT + r] = code;
    }
  }
  return orientedAppearance;
}
