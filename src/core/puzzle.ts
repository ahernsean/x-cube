// Puzzles as data (PuzzleDef: slots, pieces, moves), states, and applying turns.
// The X-Cube and the 3x3x3 are two definitions built the same way (buildPuzzle).

import { VERTICES, PYRAMINX_COLORS, PYRAMINX_EDGE, PYRAMINX_FACES, PYRAMINX_INTERIOR, pyraminxPieceFaces } from "./pyraminx.ts";
import { AXIS_COLORS, axisInShape, axisPieceFaces } from "./axis-cube.ts";
import { DIRS, FACE_NAMES, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS, matVec, type Vec3 } from "./geometry.ts";
import { cubeFlatView, tetrahedronFlatView, turnFlatViewOver, type FlatView } from "./flat-view.ts";
import { gridOf, type PuzzleGrid } from "./grid.ts";
import { buildAppearances, gridPieceFaces, gridStickerColor, gridStickerColors, pieceStickerColors, type ShapeFace } from "./piece-faces.ts";
import { buildFixedCoreRanking, buildXCubeRanking, buildTetrahedronRanking, withTurnedOver, type PositionRanking } from "./state-index.ts";
import { TWIST_COLORS, twistPiece, twistShapeTest, type CurvedPiece } from "./twist-cube.ts";
import { CUBE_VIEWS, faceEdgeLabels, faceView, tetrahedronViews, type EdgeLabel, type PuzzleViews } from "./views.ts";

// ---------------------------------------------------------------- puzzle definitions

export type Color = "W" | "Y" | "G" | "B" | "R" | "O" | "P";

/**
 * Sticker color of each face in the solved puzzle, indexed like FACE_NAMES
 * (R, L, U, D, F, B). Standard Western scheme; adjust if your cube differs.
 */
export const FACE_COLOR: readonly Color[] = ["R", "O", "W", "Y", "G", "B"];

export const COLORS: Record<Color, { name: string; screen: number }> = {
  W: { name: "white", screen: 0xf3f3ee },
  Y: { name: "yellow", screen: 0xf5d00f },
  G: { name: "green", screen: 0x17a34a },
  B: { name: "blue", screen: 0x1d5fd6 },
  R: { name: "red", screen: 0xc8202b },
  O: { name: "orange", screen: 0xf47a12 },
  P: { name: "purple", screen: 0x824ab5 },
};
export const COLOR_NAME = Object.fromEntries(
  Object.entries(COLORS).map(([color, value]) => [color, value.name]),
) as Record<Color, string>;

/** Slot rays depend on the definition, not the state or which pieces occupy its slots. */
const centerRays = new WeakMap<PuzzleDef, number[][]>();

/** Stickers that name the center on a mechanism axis, outermost center first. */
export function centerOnAxis(st: State, direction: number) {
  const { puzzle } = st;
  let rays = centerRays.get(puzzle);
  if (!rays) {
    rays = DIRS.map(([x, y, z], d) => puzzle.slotPos.map(([a, b, c], slot) => ({ slot, k: a * x + b * y + c * z }))
      .filter(({ slot, k }) => k > 0 && puzzle.slotPos[slot].every((v, i) => v === k * DIRS[d][i]))
      .sort((a, b) => b.k - a.k)
      .map(({ slot }) => slot));
    centerRays.set(puzzle, rays);
  }
  for (const slot of rays[direction]) {
    const piece = puzzle.pieces[st.occ[slot]];
    if (!piece) continue;
    const colors = pieceStickerColors(piece);
    if (colors.length) return { slot, piece, colors: colors.sort((a, b) => COLOR_NAME[a].localeCompare(COLOR_NAME[b])) };
  }
  return undefined;
}

/**
 * The X-Cube's piece kinds, by connectivity in the solved puzzle (Baum's grouping):
 * - center: core face center (U/D carry the X-face center sticker; L/R/F/B are
 *   hidden and fused to their extension center)
 * - extCenter: extension center (fused to the core center behind it)
 * - coreCorner: 8, one white/yellow sticker
 * - singleEdge: 8 core edges in the U/D layers, one white/yellow sticker
 * - doubleEdge: 4 core edges in the middle layer, no stickers
 * - outerCorner: 16 ("X-face corners"), 3 stickers
 * - outerEdge: 16, 2 stickers (8 "X-face edges" + 8 "extension side edges")
 */
export type XCubeKind = "center" | "extCenter" | "coreCorner" | "singleEdge" | "doubleEdge" | "outerCorner" | "outerEdge";

/** A 3x3x3's piece kinds. */
export type CubeKind = "corner" | "edge" | "center";

export interface Piece<K extends string = string> {
  /** True curved surfaces, drawn in place of `faces`, which then only stand in for them. */
  curved?: CurvedPiece;
  id: number;
  home: number; // slot index in the solved puzzle
  kind: K;
  /** All faces of the piece in its solved frame, including plastic. */
  faces: readonly ShapeFace[];
  /** Derived direction index for grid puzzles: stickers[d] is the solved color on axis d, or null. */
  stickers: readonly (Color | null)[];
  /** For X-Cube outer pieces: direction (in the piece's own frame) of its outward face. */
  outward: number | null;
  name: string;
}

export type MoveKind = "inner" | "outer" | "wide" | "slice" | "rotation";

/** A turn pad row, displayed when at least one offered move names it. */
export interface TurnPadGroup {
  /** Shared by the moves in one row. */
  id: string;
  label: string;
  /** Give the keys the dashed border used for turns that can be refused. */
  refusable?: boolean;
  /** Mark each key's axis and show which inner turn it turns like. */
  axisMark?: "slice" | "rotation";
}

export interface MoveDef {
  name: string;
  kind: MoveKind;
  /** Row for this move. Groups appear in the order first used by turnButtons. */
  turnPadGroup: TurnPadGroup;
  /** Unit axis with its first nonzero component positive; ccw supplies the turn sense. */
  axis: Vec3;
  order: number;
  /** +1 if clockwise is counterclockwise (right-handed) about axis, -1 if clockwise. */
  ccw: 1 | -1;
  /** Slots in the turning layer(s). */
  slots: readonly number[];
  /** For canonical move ordering in search: moves on the same axis commute. */
  layerOrder: number;
  /** Notation help wording. Moves of the same kind with the same description share a row. */
  description: string;
  /** Order within a kind in notation help (default 0, ties in move order). */
  notationOrder?: number;
  /**
   * Set when the turn is allowed only with every slot of its layer filled (the X-Cube's
   * outer turns): the word for that layer in the message when it isn't ("extension").
   */
  needsFull?: string;
  /** Accepted when typed or pasted, but never offered: no turn button, help line, shuffle or solver step uses it (the 3x3x3's wide turns). */
  typedOnly?: boolean;
  /**
   * A half turn of the whole puzzle that no slot symmetry makes, because the solid doesn't
   * fill the same space afterward (the Pyraminx turned point down). It moves no piece:
   * it turns State.over, the Lab turns the view, and the turns are named as held then
   * (PuzzleDef.turnedOver).
   */
  turnsOver?: boolean;
}

/** How one move is written in a puzzle's spec: its layer is the slots whose coordinate on `axis` passes `layer`. */
export interface MoveSpec {
  name: string;
  kind: MoveKind;
  /** Row for this move. Groups appear in the order first used by turnButtons. */
  turnPadGroup: TurnPadGroup;
  axis: Vec3;
  order: number;
  ccw: 1 | -1;
  /**
   * Is a slot in the layer, given the dot product of its position with the unit axis?
   * On a cube axis that is an integer coordinate. On a diagonal axis it is irrational
   * (about (1,1,1)/√3: 5.196 for a tip at (3,3,3), 1.732 at (1,1,1), ±1.155 at (±2,0,0)),
   * so test it with strict inequalities that leave a margin, never equality.
   */
  layer: (c: number) => boolean;
  layerOrder: number;
  description: string;
  notationOrder?: number;
  needsFull?: string;
  typedOnly?: boolean;
  turnsOver?: boolean;
}

/** One place a piece can be, as a puzzle's spec lists it. */
export interface SlotSpec<K extends string = string> {
  /** Integer coordinates (non-integer ones wait for a puzzle with its own rotation group). */
  pos: Vec3;
  /** Filled in the solved puzzle. */
  home: boolean;
  kind: K;
  /** For an outer piece, the direction (in the piece's own frame) of its outward face; else null. */
  outward: number | null;
  name: string;
}

/** What makes a puzzle: its slots, the faces of the piece at home in each filled one, and its moves. */
export interface PuzzleSpec<K extends string = string> {
  id: string;
  name: string;
  slots: readonly SlotSpec<K>[];
  /** Faces of the piece whose home is this slot (an index into `slots`), in its solved frame, stickers included. */
  pieceFaces: (slot: number) => ShapeFace[];
  /** Pieces are unit-cube cells with axis-aligned faces, so their stickers can be indexed by direction. */
  gridFaces: boolean;
  grid: PuzzleGrid | null;
  /** Fixed solid at the mechanism's center, omitted from the movable pieces; empty if none. */
  interiorFaces: readonly ShapeFace[];
  moves: MoveSpec[];
}

/** A cubic grid of slots, which gridSlots turns into a spec's slot list. */
export interface GridSpec<K extends string = string> {
  /** Slot coordinates are integers in -range..range, spaced `step` apart (2 on even cubes, whose slots are at odd coordinates). */
  range: number;
  step: number;
  isSlot: (p: Vec3) => boolean;
  /** Points inside the puzzle that no piece can occupy (a face there is never seen). */
  isInterior: (p: Vec3) => boolean;
  /** Is this slot filled in the solved puzzle? */
  isHome: (p: Vec3) => boolean;
  kindOf: (p: Vec3) => K;
  outwardOf?: (p: Vec3) => number | null;
  slotName: (p: Vec3) => string;
}

/**
 * The slots of a cubic grid, with unit-cube pieces stickered on every face that isn't
 * against another filled slot or the interior, and the grid's own tables.
 */
export function gridSlots<K extends string>(g: GridSpec<K>): Pick<PuzzleSpec<K>, "slots" | "pieceFaces" | "gridFaces" | "grid" | "interiorFaces"> {
  const { range: R, step } = g;
  const pos: Vec3[] = [];
  for (let x = -R; x <= R; x += step)
    for (let y = -R; y <= R; y += step)
      for (let z = -R; z <= R; z += step) if (g.isSlot([x, y, z])) pos.push([x, y, z]);
  const index = new Map(pos.map((p, i) => [p.join(), i]));
  const step3 = (p: Vec3, d: number): Vec3 => [p[0] + step * DIRS[d][0], p[1] + step * DIRS[d][1], p[2] + step * DIRS[d][2]];
  const slotNeighbor = new Int16Array(pos.length * 6);
  for (let s = 0; s < pos.length; s++)
    for (let d = 0; d < 6; d++) {
      const q = step3(pos[s], d);
      slotNeighbor[s * 6 + d] = g.isInterior(q) ? -2 : index.get(q.join()) ?? -1;
    }
  return {
    slots: pos.map((p) => ({ pos: p, home: g.isHome(p), kind: g.kindOf(p), outward: g.outwardOf?.(p) ?? null, name: g.slotName(p) })),
    pieceFaces: (s) => gridPieceFaces((d) => {
      const q = step3(pos[s], d);
      const inside = g.isInterior(q) || (g.isSlot(q) && g.isHome(q));
      return inside ? null : FACE_COLOR[d];
    }),
    gridFaces: true,
    grid: { range: R, step, slotNeighbor },
    interiorFaces: g.isInterior([0, 0, 0]) ? gridPieceFaces(() => null) : [],
  };
}

interface TurnTable {
  from: Int16Array; // slots in layer
  to: Int16Array; // destination slot for each
  rot: number; // rotation index applied to pieces
}

export interface StateCodeFormat {
  ranking: PositionRanking;
  index: {
    prefix: string;
    letters: number;
    checkPrime: bigint;
    checkRemainder: bigint;
  };
  slots: {
    prefix: string;
    allowEmpty?: boolean;
    allowOrientationMismatch?: boolean;
    legacyCrc32?: boolean;
  };
}

export type ShapeRule = ({ changes: false } | { changes: true; name: string }) & {
  /** Matches the solved shape, optionally held in its home orientation. */
  test(st: State, homeOnly?: boolean): boolean;
};

/**
 * A puzzle as data: everything the engine reads about one kind of puzzle. Every State
 * carries the definition it belongs to, so code that has a state needs nothing else.
 */
export interface PieceLook {
  /** Gap on each side of a cut, and on stickered faces when gapOnStickers is true. */
  gap: number;
  gapOnStickers: boolean;
  radius: number;
  segments: number;
  /** A normal grid preserves the grid puzzles' corner glints; a ring rounds general corners. */
  cornerMesh: "normal-grid" | "ring";
  stickerInset: number;
  /** How far a curved piece's corners are cut back, where that is more than `radius`. */
  cornerRadius?: number;
  /** The same at a corner under 60 degrees, a piece's long point, where that isn't `cornerRadius`. */
  pointRadius?: number;
  /** The rounding between two stickered faces of a curved piece, where that isn't `radius`. */
  ridgeRadius?: number;
  /** Each sticker corner is a circular arc of this radius, smaller where its sides are short. */
  stickerRadius: number;
  /** Optional multiplier on the volume shading for a puzzle's contacts and recesses. */
  volumeShadeStrength?: number;
  /** Multiplies the shading field's cells along each side, for narrow seams (default 1). */
  volumeDetail?: number;
  /** Multiplies how far the shading looks for pieces that block the light (default 1). */
  volumeReach?: number;
}

export interface GripDirection {
  /** Index into the puzzle's landmarkDirs. */
  direction: number;
  word: string;
}

export interface GripQuestion extends GripDirection {
  /** Words after the landmark name or its color in Lost? (for example, "is on top"). */
  question: string;
  /** Where the marked piece sits, in Lost?'s picture question. */
  position: string;
  /** Camera direction for the marked piece. */
  view: Vec3;
}

export interface PuzzleGrip {
  directions: readonly [GripQuestion, GripQuestion, ...GripDirection[]];
  /** Direction pointing up for a sideways tumble, when the first Hold direction points elsewhere. */
  tumbleUp?: Vec3;
}

/** A puzzle held turned over: the same turns, named for where they are then. */
export interface TurnedOver {
  /** Each move's name when held turned over, by move index. */
  names: readonly string[];
  /** The Hold line's directions when held turned over. */
  grip: PuzzleGrip;
  /** View button labels by view id, where turning over changes them. */
  viewLabels: Readonly<Record<string, string>>;
  /**
   * Lost?'s question about whether the puzzle is turned over, asked where center colors
   * can't tell the hold (a Pyraminx face's color shows on no piece until its centers are
   * solved), and the words for each answer: held as `grips[0]`, and turned over.
   */
  lostQuestion: { question: string; held: string; over: string };
  /** The flat view as held turned over, its faces in the same order, or null for a puzzle without one. */
  flatView: FlatView | null;
}

export interface PuzzleDef<K extends string = string> {
  id: string;
  name: string;
  pieceLook: PieceLook;
  stateCode: StateCodeFormat;
  shape: ShapeRule;
  colors: readonly Color[];
  opposites: Partial<Record<Color, Color>>;
  /** The flat view's faces and their arrangement, or null for a puzzle without one. */
  flatView: FlatView | null;
  /** Unit-cube grid cells with axis-aligned faces, for direction-indexed helpers. */
  gridFaces: boolean;
  editableShape: boolean;
  /** Spots where an extension may be absent, mapped to the outward face index in DIRS. */
  extensionFaces?: ReadonlyMap<number, number>;
  views: PuzzleViews;
  /** Whether the 3D view shows the six edge labels for the cube directions. */
  edgeLabels?: readonly EdgeLabel[];
  /** Singular name of a piece that identifies a direction, used in Lost?'s questions. */
  landmarkNoun: string;
  /** How Hold and Lost? present landmarks and whether Lost? asks for their orientation. */
  landmarkColors: "single" | "two-color";
  /** Directions identified by landmarks, indexed by grips and landmark(). */
  landmarkDirs: readonly Vec3[];
  /** Hold labels, with the first two directions used for Lost?'s questions. */
  grips: readonly PuzzleGrip[];
  /** How the puzzle is named and held once a turnsOver move has turned it over (State.over). */
  turnedOver?: TurnedOver;
  /** Look up the landmark at an index into landmarkDirs. */
  landmark(st: State, landmarkIndex: number): ReturnType<typeof centerOnAxis>;
  slotPos: readonly Vec3[];
  numSlots: number;
  /** The cubic grid the slots are on, or null; grid-only code reads it through gridOf (grid.ts). */
  grid: PuzzleGrid | null;
  pieces: readonly Piece<K>[];
  /** Fixed solid at the mechanism's center, omitted from the movable pieces; empty if none. */
  interiorFaces: readonly ShapeFace[];
  /** Draw the fixed interior as well as using it for exposure. */
  visibleInterior?: boolean;
  /** Draw the fixed interior as a ball of this radius at the center (the core of the
   * physical puzzle), in place of the interior's own solid. */
  interiorBall?: number;
  /** Steps in each quarter of the ball's outline, where that isn't 10: fewer do where it only shows through small holes. */
  interiorBallSteps?: number;
  /** How far the farthest corner is from the middle, where curved pieces' `faces`, which only stand in, don't reach it. */
  reach?: number;
  numPieces: number;
  faceColor: readonly Color[];
  moves: readonly MoveDef[];
  /** The note below the notation help rows, such as the puzzle's WCA notation citation. */
  notationNote?: string;
  /**
   * The offered turns by name (every move but the typed-only ones). This order
   * determines where each turn pad group first appears and the order of its buttons.
   */
  turnButtons: readonly string[];
  moveByName: Map<string, number>;
  /** Turn tables in move order, with order - 1 entries for each move. */
  turnOffsets: readonly number[];
  turnTables: readonly TurnTable[];
  /** Slot index at a position, or -1 if the position is not a slot. */
  slotAt(p: Vec3): number;
  /** Slot index at coordinates, or -1 (no allocation; for hot loops). */
  slotAtXYZ(x: number, y: number, z: number): number;
  slotName(s: number): string;
  /** Indices of rotations that map all slots onto slots, in ascending order. */
  symmetries: readonly number[];
  /** Preferred whole-puzzle turn sequence for each slot symmetry. */
  symmetryTurns: readonly { rotation: number; turns: readonly Turn[] }[];
  /** The solved occupancy keys (State.shapeKey) in each orientation, regardless of piece geometry. */
  homeShapes: readonly string[];
  /** orientedAppearance[id * NUM_ROT + r] is shared by all pieces and rotations with coincident faces. */
  orientedAppearance: Uint16Array;
  scratchOcc: Int16Array;
  scratchOri: Uint8Array;
}

/** Find the landmark on this direction, or -1 when the puzzle has none there. */
export function landmarkIndexForDirection(P: PuzzleDef, direction: Vec3): number {
  return P.landmarkDirs.findIndex((v) => v.every((c, i) => c === direction[i]));
}

/** Find the existing cube rotation for a right-handed axis-angle rotation. */
export function rotationAbout(axis: Vec3, angle: number): number {
  const [x, y, z] = axis, c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  const matrix = [t*x*x+c, t*x*y-s*z, t*x*z+s*y, t*x*y+s*z, t*y*y+c, t*y*z-s*x, t*x*z-s*y, t*y*z+s*x, t*z*z+c];
  const index = ROTATIONS.findIndex((r) => r.every((v, i) => Math.abs(v - matrix[i]) < 1e-8));
  if (index < 0) throw new Error(`Rotation about ${axis} by ${angle} is not in ROTATIONS`);
  return index;
}

export function turnTableIndex(puzzle: PuzzleDef, turn: Turn): number {
  const move = puzzle.moves[turn.def];
  if (!move || !Number.isInteger(turn.amount) || turn.amount < 1 || turn.amount >= move.order) throw new Error("Invalid turn");
  return puzzle.turnOffsets[turn.def] + turn.amount - 1;
}

export function turnTable(puzzle: PuzzleDef, turn: Turn): TurnTable {
  return puzzle.turnTables[turnTableIndex(puzzle, turn)];
}

/** Rotation of a sequence of whole-puzzle turns, applied in order. */
export function rotationOf(puzzle: PuzzleDef, turns: readonly Turn[]): number {
  return turns.reduce((rotation, turn) => ROT_MUL[turnTable(puzzle, turn).rot * NUM_ROT + rotation], 0);
}

export function buildPuzzle<K extends string>(spec: PuzzleSpec<K>): Omit<PuzzleDef<K>, "pieceLook" | "stateCode" | "shape" | "colors" | "opposites" | "flatView" | "editableShape" | "edgeLabels" | "landmarkNoun" | "landmarkColors" | "turnButtons" | "views"> {
  const slotPos = spec.slots.map((slot) => slot.pos);
  const numSlots = slotPos.length;
  const slotName = (s: number) => spec.slots[s].name;
  for (const { pos, name } of spec.slots)
    if (!pos.every(Number.isInteger)) throw new Error(`${spec.id}: slot ${name} is at (${pos.join(", ")}), but slots must be at integer coordinates`);

  // A dense table over the slots' bounding box, so slotAtXYZ allocates nothing.
  const lo = [0, 1, 2].map((i) => Math.min(...slotPos.map((p) => p[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...slotPos.map((p) => p[i])));
  const [nx, ny, nz] = [0, 1, 2].map((i) => hi[i] - lo[i] + 1);
  const [x0, y0, z0] = lo;
  const at = new Int16Array(nx * ny * nz).fill(-1);
  slotPos.forEach((p, s) => {
    const k = ((p[0] - x0) * ny + p[1] - y0) * nz + p[2] - z0;
    if (at[k] >= 0) throw new Error(`${spec.id}: slots ${slotName(at[k])} and ${slotName(s)} are both at (${p.join(", ")})`);
    at[k] = s;
  });
  const slotAtXYZ = (x: number, y: number, z: number) => {
    const i = x - x0, j = y - y0, k = z - z0;
    if (!(Number.isInteger(i) && Number.isInteger(j) && Number.isInteger(k) && i >= 0 && i < nx && j >= 0 && j < ny && k >= 0 && k < nz)) return -1;
    return at[(i * ny + j) * nz + k];
  };
  const slotAt = (p: Vec3) => slotAtXYZ(p[0], p[1], p[2]);

  const pieces: Piece<K>[] = [];
  for (let s = 0; s < numSlots; s++) {
    const slot = spec.slots[s];
    if (!slot.home) continue;
    const faces = spec.pieceFaces(s);
    const stickers = spec.gridFaces ? gridStickerColors(faces) : DIRS.map(() => null);
    pieces.push({ id: pieces.length, home: s, kind: slot.kind, faces, stickers, outward: slot.outward, name: slotName(s) });
  }

  const moves: MoveDef[] = spec.moves.map((m) => {
    if (!Number.isInteger(m.order) || m.order < 2 || !m.axis.every(Number.isFinite) || Math.abs(Math.hypot(...m.axis) - 1) > 1e-9) throw new Error(`${spec.id}: invalid move axis or order for ${m.name}`);
    if (m.axis.find((v) => v !== 0)! < 0) throw new Error(`${spec.id}: move ${m.name} axis first nonzero component must be positive`);
    const slots: number[] = [];
    if (!m.turnsOver) for (let s = 0; s < numSlots; s++) if (m.layer(slotPos[s].reduce((sum, x, i) => sum + x * m.axis[i], 0))) slots.push(s);
    const def: MoveDef = { name: m.name, kind: m.kind, turnPadGroup: m.turnPadGroup, axis: m.axis, order: m.order, ccw: m.ccw, slots, layerOrder: m.layerOrder, description: m.description };
    if (m.notationOrder !== undefined) def.notationOrder = m.notationOrder;
    if (m.needsFull) def.needsFull = m.needsFull;
    if (m.typedOnly) def.typedOnly = true;
    if (m.turnsOver) def.turnsOver = true;
    return def;
  });

  const turnTables: TurnTable[] = [];
  const turnOffsets: number[] = [];
  for (const d of moves) {
    turnOffsets.push(turnTables.length);
    for (let a = 1; a < d.order; a++) {
      if (d.turnsOver) { turnTables.push({ from: new Int16Array(0), to: new Int16Array(0), rot: 0 }); continue; }
      const rot = rotationAbout(d.axis, d.ccw * a * 2 * Math.PI / d.order);
      const m = ROTATIONS[rot];
      const from = Int16Array.from(d.slots);
      const to = Int16Array.from(d.slots.map((s) => {
        const q = matVec(m, slotPos[s]);
        const t = slotAt(q);
        if (t < 0) throw new Error(`${spec.id}: move ${d.name} takes slot ${slotName(s)} to (${q.map((v) => v + 0).join(", ")}), which is not a slot`);
        return t;
      }));
      turnTables.push({ from, to, rot });
    }
  }

  const symmetries = ROTATIONS.map((_, r) => r).filter((r) =>
    slotPos.every((p) => slotAt(matVec(ROTATIONS[r], p)) >= 0));
  // The solved occupancy under each slot symmetry.
  const homeShapes = [
    ...new Set(
      symmetries.map((r) => {
        const m = ROTATIONS[r];
        let k = "";
        for (let s = 0; s < numSlots; s++) {
          const t = slotAt(matVec(m, slotPos[s]));
          k += spec.slots[t].home ? "1" : "0";
        }
        return k;
      }),
    ),
  ];

  return {
    id: spec.id,
    name: spec.name,
    slotPos,
    landmarkDirs: DIRS,
    grips: [{ directions: [
      { direction: 2, word: "up", question: "is on top", position: "on top", view: [0.28, 2, 0.7] },
      { direction: 4, word: "front", question: "faces you", position: "in front", view: [0.3, 0.4, 2] },
      { direction: 0, word: "right" },
    ] }],
    landmark: centerOnAxis,
    numSlots,
    grid: spec.grid,
    pieces,
    interiorFaces: spec.interiorFaces,
    numPieces: pieces.length,
    faceColor: FACE_COLOR,
    moves,
    moveByName: new Map(moves.map((d, i) => [d.name, i])),
    turnTables,
    turnOffsets,
    slotAt,
    slotAtXYZ,
    slotName,
    symmetries,
    symmetryTurns: cubeSymmetryTurns(moves, turnOffsets, turnTables, symmetries),
    homeShapes,
    gridFaces: spec.gridFaces,
    orientedAppearance: buildAppearances(pieces),
    scratchOcc: new Int16Array(numSlots),
    scratchOri: new Uint8Array(numSlots),
  };
}

/** First shortest whole-puzzle turns in tilt then spin order. */
function cubeSymmetryTurns(moves: readonly MoveDef[], offsets: readonly number[], tables: readonly TurnTable[], symmetries: readonly number[]) {
  const tilts = ["", "x2", "x", "x'", "z", "z'", "z2"];
  const spins = ["", "y", "y'", "y2"];
  const named = (name: string): Turn[] => {
    if (!name) return [];
    const def = moves.findIndex((m) => m.name === name[0]);
    if (def < 0) return [];
    return [{ def, amount: name.endsWith("2") ? 2 : name.endsWith("'") ? 3 : 1 }];
  };
  const seen = new Set<number>();
  return tilts.flatMap((tilt) => spins.map((spin) => [...named(tilt), ...named(spin)]))
    .filter((turns) => turns.every((t) => moves[t.def]?.kind === "rotation"))
    .map((turns) => ({ turns, rotation: turns.reduce((r, t) => ROT_MUL[tables[offsets[t.def] + t.amount - 1].rot * NUM_ROT + r], 0) }))
    .filter(({ rotation }) => symmetries.includes(rotation))
    .sort((a, b) => a.turns.length - b.turns.length)
    .filter(({ rotation }) => { if (seen.has(rotation)) return false; seen.add(rotation); return true; });
}

/** Name of a cube position by the faces it is on (UFR, UF, U), the standard cubie names. */
function facesName(cx: number, cy: number, cz: number): string {
  let n = "";
  if (cy) n += cy > 0 ? "U" : "D";
  if (cz) n += cz > 0 ? "F" : "B";
  if (cx) n += cx > 0 ? "R" : "L";
  return n;
}

const FACE_AXES: [string, 0 | 1 | 2, 1 | -1][] = [
  ["R", 0, 1],
  ["L", 0, -1],
  ["U", 1, 1],
  ["D", 1, -1],
  ["F", 2, 1],
  ["B", 2, -1],
];
/** Clockwise looking at the face = -90 degrees about its outward normal. */
const faceCcw = (sgn: 1 | -1) => (sgn > 0 ? -1 : 1) as 1 | -1;

/** The slices and rotations every 3-layer puzzle here has. */
const cubeAxis = (axis: number): Vec3 => [+(axis === 0), +(axis === 1), +(axis === 2)];
const CUBE_ROTATION_DESCRIPTION = "The whole puzzle, rotated like R, U and F.";
const CUBE_NOTATION_NOTE = "R L U D F B, x y z, ′ and 2 are the WCA's notation (WCA Regulations, Article 12). M, E and S are not in the Regulations; they are the usual names for the middle slices.";
const FACE_TURNS: TurnPadGroup = { id: "face", label: "Faces" };
const INNER_TURNS: TurnPadGroup = { id: "face", label: "Inner" };
const OUTER_TURNS: TurnPadGroup = { id: "outer", label: "Outer", refusable: true };
const SLICE_TURNS: TurnPadGroup = { id: "slice", label: "Slices", axisMark: "slice" };
const ROTATION_TURNS: TurnPadGroup = { id: "rotation", label: "Rotate", axisMark: "rotation" };
const MIDDLE_AND_ROTATIONS: MoveSpec[] = [
  { name: "M", kind: "slice", turnPadGroup: SLICE_TURNS, axis: cubeAxis(0), order: 4, ccw: 1, layer: (c) => c === 0, layerOrder: 2, description: "The middle slice between L and R, turned like L." },
  { name: "E", kind: "slice", turnPadGroup: SLICE_TURNS, axis: cubeAxis(1), order: 4, ccw: 1, layer: (c) => c === 0, layerOrder: 2, description: "The horizontal middle slice, turned like D.", notationOrder: -1 },
  { name: "S", kind: "slice", turnPadGroup: SLICE_TURNS, axis: cubeAxis(2), order: 4, ccw: -1, layer: (c) => c === 0, layerOrder: 2, description: "The middle slice between F and B, turned like F." },
  { name: "x", kind: "rotation", turnPadGroup: ROTATION_TURNS, axis: cubeAxis(0), order: 4, ccw: -1, layer: () => true, layerOrder: 5, description: CUBE_ROTATION_DESCRIPTION },
  { name: "y", kind: "rotation", turnPadGroup: ROTATION_TURNS, axis: cubeAxis(1), order: 4, ccw: -1, layer: () => true, layerOrder: 5, description: CUBE_ROTATION_DESCRIPTION },
  { name: "z", kind: "rotation", turnPadGroup: ROTATION_TURNS, axis: cubeAxis(2), order: 4, ccw: -1, layer: () => true, layerOrder: 5, description: CUBE_ROTATION_DESCRIPTION },
];

// ---------------------------------------------------------------- the X-Cube

// Model (agreed with the puzzle owner):
// - The puzzle lives in an 80-slot lattice: every integer point in -2..2 with at
//   most one coordinate equal to +/-2, excluding the very center (0,0,0).
// - Solved, it is an X: 3 layers tall (y = -1..1), plus-shaped when viewed from
//   above. The 4 extensions are on L, R, F, B. The U and D extension slots are empty.
// - Inner turns (R L U D F B) turn the 3x3x3 core layer AND everything beyond it
//   (for R: every slot with x >= 1, including the R extension). Always allowed.
// - Outer turns (r l u d f b) turn only the extension layer (for r: x == 2).
//   Allowed only when all 9 of that layer's slots are filled.
// - Slices (M, E, S) turn a middle layer. Always allowed.
// - Each extension center is fused to the core face center behind it. No move
//   ever separates them (verified in tests), so the model needs no special case.

const twos = (p: Vec3) => p.filter((c) => Math.abs(c) === 2).length;
const nonzeros = (p: Vec3) => p.filter((c) => c !== 0).length;
const isOrigin = (p: Vec3) => p[0] === 0 && p[1] === 0 && p[2] === 0;

/** Is this position part of the solved X shape (home orientation)? */
export function inHomeX(p: Vec3): boolean {
  const [x, y, z] = p;
  return Math.abs(y) <= 1 && Math.abs(x) <= 2 && Math.abs(z) <= 2 && (Math.abs(x) <= 1 || Math.abs(z) <= 1);
}

function matchesSolvedOccupancy(st: State, homeOnly = false): boolean {
  const key = st.shapeKey();
  const { homeShapes } = st.puzzle;
  return homeOnly ? key === homeShapes[0] : homeShapes.includes(key);
}

const xCubeGrid = buildPuzzle<XCubeKind>({
  id: "xcube",
  name: "X-Cube",
  ...gridSlots<XCubeKind>({
    range: 2,
    step: 1,
    isSlot: (p) => twos(p) <= 1 && !isOrigin(p) && p.every((c) => Math.abs(c) <= 2),
    isInterior: isOrigin,
    isHome: inHomeX,
    kindOf: (p) => {
      const nz = nonzeros(p);
      if (twos(p) === 1) return nz === 1 ? "extCenter" : nz === 2 ? "outerEdge" : "outerCorner";
      if (nz === 1) return "center";
      if (nz === 3) return "coreCorner";
      return p[1] === 0 ? "doubleEdge" : "singleEdge";
    },
    outwardOf: (p) => {
      const axis = p.findIndex((c) => Math.abs(c) === 2);
      return axis < 0 ? null : axis * 2 + (p[axis] > 0 ? 0 : 1);
    },
    /**
     * Core slots use standard cubie names (UFR, UF, U). Extension slots are named
     * "<face>x.<position within that extension>", e.g. "Fx.UR" is the up-right piece of the
     * front extension, "Fx" its center.
     */
    slotName: ([x, y, z]) => {
      if (Math.abs(x) === 2) return `${x > 0 ? "R" : "L"}x${y || z ? "." + facesName(0, y, z) : ""}`;
      if (Math.abs(y) === 2) return `${y > 0 ? "U" : "D"}x${x || z ? "." + facesName(x, 0, z) : ""}`;
      if (Math.abs(z) === 2) return `${z > 0 ? "F" : "B"}x${x || y ? "." + facesName(x, y, 0) : ""}`;
      return facesName(x, y, z);
    },
  }),
  moves: [
    ...FACE_AXES.flatMap(([n, axis, sgn]): MoveSpec[] => [
      { name: n, kind: "inner", turnPadGroup: INNER_TURNS, axis: cubeAxis(axis), order: 4, ccw: faceCcw(sgn), layer: (c) => c * sgn >= 1, layerOrder: sgn > 0 ? 0 : 4, description: "A side's layer of the 3x3x3 inside, with everything beyond it on that side. Clockwise, looking at that side." },
      {
        name: n.toLowerCase(),
        kind: "outer",
        turnPadGroup: OUTER_TURNS,
        axis: cubeAxis(axis),
        order: 4,
        ccw: faceCcw(sgn),
        layer: (c) => c * sgn === 2,
        layerOrder: sgn > 0 ? 1 : 3,
        description: "An extension alone. Only when it has all 9 pieces.",
        needsFull: "extension",
      },
    ]),
    ...MIDDLE_AND_ROTATIONS,
  ],
});

export const xCubeRanking = buildXCubeRanking(xCubeGrid);
const gridPieceLook: PieceLook = {
  gap: 0.0075, gapOnStickers: true, radius: 0.07, segments: 2, cornerMesh: "normal-grid",
  stickerInset: 0.0125, stickerRadius: 0.07,
};
export const XCUBE: PuzzleDef<XCubeKind> = {
  ...xCubeGrid,
  views: CUBE_VIEWS,
  pieceLook: gridPieceLook,
  shape: { changes: true, name: "X shape", test: matchesSolvedOccupancy },
  colors: ["W", "Y", "G", "B", "R", "O"],
  opposites: { W: "Y", Y: "W", G: "B", B: "G", R: "O", O: "R" },
  flatView: cubeFlatView(2),
  editableShape: true,
  extensionFaces: new Map(xCubeGrid.slotPos.flatMap((p, slot) => {
    const axis = p.findIndex((c) => Math.abs(c) === gridOf(xCubeGrid).range);
    return axis < 0 ? [] : [[slot, axis * 2 + (p[axis] < 0 ? 1 : 0)]];
  })),
  edgeLabels: faceEdgeLabels(CUBE_VIEWS),
  landmarkNoun: "center",
  landmarkColors: "single",
  notationNote: CUBE_NOTATION_NOTE + " No standard covers the X-Cube's extensions, so r l u d f b are the Lab's own.",
  turnButtons: ["U", "D", "F", "B", "L", "R", "f", "b", "l", "r", "u", "d", "M", "E", "S", "x", "y", "z"],
  stateCode: {
    ranking: xCubeRanking,
    index: { prefix: "X2:", letters: 44, checkPrime: 3046917721n, checkRemainder: 1n },
    // X1 holds empty spots and editor positions with pieces in arbitrary spots and orientations.
    slots: { prefix: "X1:", allowEmpty: true, allowOrientationMismatch: true },
  },
};

// ---------------------------------------------------------------- the 3x3x3

/**
 * A traditional 3x3x3, on the same grid as the X-Cube's core: 26 slots, every one filled.
 * Its notation is the WCA's (Regulations, Article 12): face turns, rotations, plus the
 * common slices M, E and S. Wide turns Rw (also written 2Rw, Article 12a2+) are read when
 * typed, so standard algorithms paste as written, but the Lab never offers them. Lowercase r
 * is refused: the WCA has no lowercase wide turns (it reads r as R, Regulation E2c6+), and
 * on the X-Cube r is an outer turn, so here it would mean something else in each place.
 */
const cube3Grid = buildPuzzle<CubeKind>({
  id: "cube3",
  name: "3x3x3",
  ...gridSlots<CubeKind>({
    range: 1,
    step: 1,
    isSlot: (p) => !isOrigin(p) && p.every((c) => Math.abs(c) <= 1),
    isInterior: isOrigin,
    isHome: () => true,
    kindOf: (p) => (["center", "edge", "corner"] as const)[nonzeros(p) - 1],
    slotName: ([x, y, z]) => facesName(x, y, z),
  }),
  moves: [
    ...FACE_AXES.flatMap(([n, axis, sgn]): MoveSpec[] => [
      { name: n, kind: "inner", turnPadGroup: FACE_TURNS, axis: cubeAxis(axis), order: 4, ccw: faceCcw(sgn), layer: (c) => c * sgn === 1, layerOrder: sgn > 0 ? 0 : 4, description: "One side's layer, clockwise, looking at that side." },
      { name: `${n}w`, kind: "wide", turnPadGroup: FACE_TURNS, axis: cubeAxis(axis), order: 4, ccw: faceCcw(sgn), layer: (c) => c * sgn >= 0, layerOrder: sgn > 0 ? 1 : 3, description: `${n} face layer and the middle slice with it (wide turn)`, typedOnly: true },
      { name: `2${n}w`, kind: "wide", turnPadGroup: FACE_TURNS, axis: cubeAxis(axis), order: 4, ccw: faceCcw(sgn), layer: (c) => c * sgn >= 0, layerOrder: sgn > 0 ? 1 : 3, description: `${n}w by its other name: two layers, the face and the middle slice`, typedOnly: true },
    ]),
    ...MIDDLE_AND_ROTATIONS,
  ],
});

export const cube3Ranking = buildFixedCoreRanking(cube3Grid);
export const CUBE3: PuzzleDef<CubeKind> = {
  ...cube3Grid,
  views: CUBE_VIEWS,
  // The shallow seams need a smaller lighting drop than a recess between extensions.
  pieceLook: { ...gridPieceLook, volumeShadeStrength: 0.60 },
  shape: { changes: false, test: matchesSolvedOccupancy },
  colors: ["W", "Y", "G", "B", "R", "O"],
  opposites: { W: "Y", Y: "W", G: "B", B: "G", R: "O", O: "R" },
  flatView: cubeFlatView(1),
  editableShape: false,
  edgeLabels: faceEdgeLabels(CUBE_VIEWS),
  landmarkNoun: "center",
  landmarkColors: "single",
  notationNote: CUBE_NOTATION_NOTE,
  turnButtons: ["U", "D", "F", "B", "L", "R", "M", "E", "S", "x", "y", "z"],
  stateCode: {
    ranking: cube3Ranking,
    index: { prefix: "C2:", letters: 24, checkPrime: 4283639641n, checkRemainder: 2n },
    // Some saved C1 codes include a checksum after the slot pairs.
    slots: { prefix: "C1:", legacyCrc32: true },
  },
};

const axisPieces = CUBE3.pieces.map((piece) => ({
  ...piece,
  faces: axisPieceFaces(CUBE3.slotPos[piece.home]),
  stickers: DIRS.map(() => null), // This piece has no grid direction index.
}));

export const AXIS_CUBE: PuzzleDef<CubeKind> = {
  ...CUBE3,
  id: "axis",
  pieceLook: {
    gap: 0.008, gapOnStickers: false, radius: 0.086, segments: 6, cornerMesh: "ring",
    stickerInset: 0.014, stickerRadius: 0.075,
  },
  name: "Axis Cube",
  shape: { changes: true, name: "Cube shape", test: axisInShape },
  colors: ["W", "Y", "G", "B", "R", "P"],
  opposites: { W: "Y", Y: "W", G: "B", B: "G", R: "P", P: "R" },
  flatView: null,
  gridFaces: false,
  landmarkColors: "two-color",
  stateCode: {
    ranking: cube3Ranking,
    // A different remainder distinguishes A2 from C2 even if the prefix is lost.
    index: { ...CUBE3.stateCode.index, prefix: "A2:", checkRemainder: 3n },
    slots: { prefix: "A1:" },
  },
  moves: CUBE3.moves.map((move) => move.kind === "inner" ? {
    ...move,
    description: "One layer, named for its two-color center. Clockwise, looking along that center's turn axis.",
  } : move),
  faceColor: AXIS_COLORS,
  pieces: axisPieces,
  orientedAppearance: buildAppearances(axisPieces),
  scratchOcc: new Int16Array(CUBE3.numSlots),
  scratchOri: new Uint8Array(CUBE3.numSlots),
};

// ---------------------------------------------------------------- the Twist Cube
const twistPieces = CUBE3.pieces.map((piece) => ({ ...piece, ...twistPiece(CUBE3.slotPos[piece.home]), stickers: DIRS.map(() => null) }));
export const TWIST_CUBE: PuzzleDef<CubeKind> = {
  ...AXIS_CUBE,
  id: "twist",
  name: "Twist Cube",
  // Measured by eye from photos: tight edges, with the tips cut well back.
  pieceLook: { ...AXIS_CUBE.pieceLook, radius: 0.035, stickerInset: 0.012, stickerRadius: 0.073, cornerRadius: 0.085, pointRadius: 0.065, ridgeRadius: 0.06, gap: 0.0005 },
  // Blocks the view through the holes where four pieces meet, and stays inside the pieces as layers turn.
  visibleInterior: true,
  interiorBall: 0.75,
  interiorBallSteps: 3,
  reach: Math.sqrt(3) * 1.5,
  shape: { changes: true, name: "Twist shape", test: twistShapeTest(twistPieces) },
  colors: CUBE3.colors,
  opposites: CUBE3.opposites,
  flatView: {
    ...cubeFlatView(1),
    glow: false,
    help: "Each side shows two colors, which meet along its diagonal. A sticker gets darker as it slopes away from you. Pieces farther back are grayer.",
  },
  // White and yellow have one-color centers, so a turn can't be named for its two colors.
  moves: CUBE3.moves,
  stateCode: {
    ranking: cube3Ranking,
    index: { ...CUBE3.stateCode.index, prefix: "T2:", checkRemainder: 4n },
    slots: { prefix: "T1:" },
  },
  faceColor: TWIST_COLORS,
  pieces: twistPieces,
  orientedAppearance: buildAppearances(twistPieces),
  scratchOcc: new Int16Array(CUBE3.numSlots),
  scratchOri: new Uint8Array(CUBE3.numSlots),
};

// ---------------------------------------------------------------- the Pyraminx
const vertexNames = ["U", "B", "L", "R"];
const tetraSlots: SlotSpec[] = [
  ...VERTICES.map((v, i) => ({pos: v.map(x => x * 3) as unknown as Vec3, home: true, kind: "tip", outward: null, name: `${vertexNames[i]}.tip`})),
  ...VERTICES.map((pos, i) => ({pos, home: true, kind: "axial", outward: null, name: `${vertexNames[i]}.axial`})),
  ...DIRS.map((v) => {
    const pos = v.map(x => x * 2) as unknown as Vec3;
    const names = VERTICES.flatMap((vertex, i) => vertex.reduce((sum, x, j) => sum + x * pos[j], 0) > 0 ? [vertexNames[i]] : []);
    return {pos, home: true, kind: "edge", outward: null, name: names.join("")};
  }),
];
const layerGroup: TurnPadGroup = { id: "layers", label: "Layers" };
const tipGroup: TurnPadGroup = { id: "tips", label: "Tips" };
const tetraMoves = [0, 2, 3, 1].flatMap((i): MoveSpec[] => {
  const v = VERTICES[i], sign = v[0] as 1 | -1;
  const axis = v.map(x => x * sign / Math.sqrt(3)) as unknown as Vec3;
  return [
    {name: vertexNames[i], kind: "inner", turnPadGroup: layerGroup, axis, order: 3, ccw: -sign as 1 | -1, layer: c => c * sign > 0.5, layerOrder: 0, description: "The two layers at a vertex, clockwise looking at that vertex."},
    {name: vertexNames[i].toLowerCase(), kind: "outer", turnPadGroup: tipGroup, axis, order: 3, ccw: -sign as 1 | -1, layer: c => c * sign > 3, layerOrder: 1, description: "A tip alone, clockwise looking at that vertex."},
    {name: `${vertexNames[i]}v`, kind: "rotation", turnPadGroup: {id: "rotation", label: "Rotate"}, axis, order: 3, ccw: -sign as 1 | -1, layer: () => true, layerOrder: 5, description: "The whole puzzle, turned like the named vertex."},
  ];
}).concat([
  // About the level line through the front face: the point on top goes to the bottom and
  // the front face stays in front, upside down. No slot symmetry does that, so it is a
  // turnsOver move, and the Lab turns the view.
  {name: "z2", kind: "rotation", turnPadGroup: {id: "rotation", label: "Rotate"}, axis: [2 / Math.sqrt(6), -1 / Math.sqrt(6), -1 / Math.sqrt(6)], order: 2, ccw: 1,
    layer: () => false, layerOrder: 5, turnsOver: true,
    description: "The whole puzzle turned over, keeping the front face toward you: vertex up becomes vertex down and back."},
]);
/** Held point down, the bottom point is D and the front face's top points swap sides: U↔D, L↔R. */
const overName = (name: string) => name.replace(/^[UuLlRr]/, (c) => ({U: "D", u: "d", L: "R", l: "r", R: "L", r: "l"})[c]!);
const tetra = buildPuzzle({id: "pyraminx", name: "Pyraminx", slots: tetraSlots,
  grid: null, gridFaces: false, interiorFaces: PYRAMINX_INTERIOR, pieceFaces: s => pyraminxPieceFaces(tetraSlots[s].pos), moves: tetraMoves});
const tetraRotations = (() => {
  const entries: {rotation: number; turns: Turn[]}[] = [{rotation: 0, turns: []}];
  const seen = new Set([0]);
  const choices = tetra.moves.flatMap((move, def) => move.kind === "rotation" && !move.turnsOver
    ? Array.from({length: move.order - 1}, (_, i) => ({def, amount: i + 1})) : []);
  for (const entry of entries) for (const turn of choices) {
    const rotation = ROT_MUL[tetra.turnTables[tetra.turnOffsets[turn.def] + turn.amount - 1].rot * NUM_ROT + entry.rotation];
    if (!seen.has(rotation)) { seen.add(rotation); entries.push({rotation, turns: [...entry.turns, turn]}); }
  }
  return entries;
})();
const pyraminxFaceNames = PYRAMINX_COLORS.map(color => COLOR_NAME[color][0].toUpperCase() + COLOR_NAME[color].slice(1));
const pyraminxFlatView = tetrahedronFlatView(PYRAMINX_FACES, VERTICES, PYRAMINX_EDGE, pyraminxFaceNames);
const pyraminxViews = tetrahedronViews(PYRAMINX_FACES, VERTICES[0], pyraminxFaceNames);
/** Adjacent face colors clockwise as seen while looking straight at a point. */
function pointColors(i: number, stickers: readonly {color: Color; normal: Vec3}[]): Color[] {
  const direction = VERTICES[i], up = PYRAMINX_FACES[i === 0 ? 1 : 0];
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a: Vec3, b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const x = cross(up, direction), y = cross(direction, x);
  const angle = (normal: Vec3) => (Math.atan2(dot(normal, x), dot(normal, y)) + Math.PI * 2) % (Math.PI * 2);
  return stickers.slice().sort((a, b) => angle(a.normal) - angle(b.normal))
    .map(({color}) => color);
}
const solvedPointColors = (i: number) => pointColors(i, PYRAMINX_COLORS.flatMap((color, j) => j === i ? [] : [{color, normal: PYRAMINX_FACES[j]}]));
function shownPointColors(st: State, i: number): Color[] {
  const piece = st.puzzle.pieces[st.occ[i]];
  if (!piece) return [];
  return pointColors(i, piece.faces.flatMap(face => face.sticker ? [{color: face.sticker.color,
    normal: matVec(ROTATIONS[st.ori[i]], face.normal)}] : []));
}
const pyraminxEdgeLabels: EdgeLabel[] = [
  ...VERTICES.map((direction, i) => ({
    direction, kind: "point" as const, letter: vertexNames[i],
    word: ["Up", "Back", "Left", "Right"][i], overWord: ["Down", "Back", "Right", "Left"][i],
    colors: solvedPointColors(i), colorsAt: (st: State) => shownPointColors(st, i), colorSlotAt: () => i,
    view: {id: `point-${i}`, label: vertexNames[i],
      orientation: faceView(direction, i === 0 ? PYRAMINX_FACES[1] : VERTICES[0]),
      overOrientation: faceView(direction, i === 0 ? VERTICES[1] : PYRAMINX_FACES[0])},
  })),
  ...faceEdgeLabels(pyraminxViews, "color"),
];
export const PYRAMINX: PuzzleDef = {
  ...tetra,
  visibleInterior: true,
  // Larger than the 0.20 that fits the hollow the four layer cuts enclose, so the ball
  // fills the holes a turn opens at the face centers; tuned by eye.
  interiorBall: 0.415,
  views: pyraminxViews,
  pieceLook: {gap: 0.008, gapOnStickers: false, radius: 0.06, segments: 6, cornerMesh: "ring", stickerInset: 0.014, stickerRadius: 0.07,
    volumeDetail: 3, volumeReach: 0.2},
  shape: {changes: false, test: matchesSolvedOccupancy}, colors: PYRAMINX_COLORS, opposites: {},
  flatView: pyraminxFlatView, editableShape: false, edgeLabels: pyraminxEdgeLabels, landmarkNoun: "face", landmarkColors: "single",
  landmarkDirs: PYRAMINX_FACES,
  landmark(st, i) {
    const slot = 4 + i, piece = st.puzzle.pieces[st.occ[slot]];
    if (!piece) return undefined;
    const found = PYRAMINX_COLORS.find(c => !pieceStickerColors(piece).includes(c));
    return found ? {slot, piece, colors: [found]} : undefined;
  },
  grips: [{tumbleUp: VERTICES[0], directions: [
    {direction: 0, word: "bottom", question: "is on the bottom", position: "on the bottom", view: PYRAMINX_FACES[0]},
    {direction: 1, word: "front", question: "faces you", position: "in front", view: PYRAMINX_FACES[1]},
  ]}],
  turnedOver: {
    names: tetra.moves.map(({ name }) => overName(name)),
    grip: {tumbleUp: VERTICES[0].map(x => -x) as unknown as Vec3, directions: [
      {direction: 0, word: "up", question: "is on top", position: "on top", view: PYRAMINX_FACES[0]},
      {direction: 1, word: "front", question: "faces you", position: "in front", view: PYRAMINX_FACES[1]},
    ]},
    viewLabels: {},
    lostQuestion: {question: "Hold your puzzle with a face toward you, as you have been, without turning anything. Is a vertex on top or a face?", held: "Vertex", over: "Face"},
    flatView: turnFlatViewOver(pyraminxFlatView, {}),
  },
  symmetryTurns: tetraRotations, faceColor: PYRAMINX_COLORS,
  turnButtons: ["U", "L", "R", "B", "u", "l", "r", "b", "Uv", "Lv", "Rv", "Bv", "z2"],
  notationNote: "U L R B and u l r b are the WCA's notation (WCA Regulations 12e2 and 12e3), held vertex up. Held vertex down, after z2, the vertex underneath is D (d its tip), and the top vertices are L R B as before. D, Uv Lv Rv Bv Dv and z2 are not WCA notation for the Pyraminx; z2 is the WCA's rotation letter (12a4).",
  stateCode: {ranking: withTurnedOver(buildTetrahedronRanking(tetra)), index: {prefix: "P2:", letters: 13, checkPrime: 1367791063n, checkRemainder: 4n}, slots: {prefix: "P1:"}},
};

export const PUZZLES: readonly PuzzleDef[] = [XCUBE, CUBE3, AXIS_CUBE, PYRAMINX, TWIST_CUBE];

// ---------------------------------------------------------------- state

/**
 * A puzzle state. occ[slot] is the piece id in that slot (-1 = empty);
 * ori[slot] is the rotation index (into ROTATIONS) of that piece relative to
 * its solved orientation. over is whether a turnsOver move has turned the whole
 * puzzle over (PuzzleDef.turnedOver), which no slot shows.
 */
export class State {
  occ: Int16Array;
  ori: Uint8Array;
  puzzle: PuzzleDef;
  over = false;
  constructor(puzzle: PuzzleDef, occ?: Int16Array, ori?: Uint8Array) {
    this.puzzle = puzzle;
    this.occ = occ ?? new Int16Array(puzzle.numSlots).fill(-1);
    this.ori = ori ?? new Uint8Array(puzzle.numSlots);
  }
  static solved(puzzle: PuzzleDef): State {
    const st = new State(puzzle);
    for (const c of puzzle.pieces) st.occ[c.home] = c.id;
    return st;
  }
  clone(): State {
    const st = new State(this.puzzle, this.occ.slice(), this.ori.slice());
    st.over = this.over;
    return st;
  }
  copyFrom(o: State): void {
    this.occ.set(o.occ);
    this.ori.set(o.ori);
    this.over = o.over;
  }
  equals(o: State): boolean {
    if (this.puzzle !== o.puzzle || this.over !== o.over) return false;
    for (let s = 0; s < this.occ.length; s++) {
      if (this.occ[s] !== o.occ[s]) return false;
      if (this.occ[s] >= 0 && this.ori[s] !== o.ori[s]) return false;
    }
    return true;
  }
  /** Grid-only: sticker color in world direction d, or null for plastic or an empty slot. */
  colorAt(s: number, d: number): Color | null {
    const id = this.occ[s];
    if (id < 0) return null;
    return gridStickerColor(this.puzzle.pieces[id], this.ori[s], d);
  }
  filled(s: number): boolean {
    return this.occ[s] >= 0;
  }
  /** Bitmask-ish occupancy string, one char per slot. */
  shapeKey(): string {
    let k = "";
    for (let s = 0; s < this.occ.length; s++) k += this.occ[s] >= 0 ? "1" : "0";
    return k;
  }
  /** Within this puzzle, equal keys mean the same occupied slots and coincident turned faces. */
  appearanceKey(): string {
    const { orientedAppearance } = this.puzzle;
    const { occ, ori } = this;
    let key = "";
    for (let s = 0; s < occ.length; s++) {
      const id = occ[s];
      key += String.fromCharCode(id < 0 ? 0 : 1 + orientedAppearance[id * NUM_ROT + ori[s]]);
    }
    return key;
  }
}

// ---------------------------------------------------------------- turns

/** A single turn: a move index and an amount from 1 through the move order minus one.
 * Callers must keep the amount in that range; turnTableIndex checks it at runtime. */
export interface Turn {
  def: number;
  amount: number;
}

/** A turn's name, held turned over when `over` (PuzzleDef.turnedOver). */
export function turnName(t: Turn, puzzle: PuzzleDef, over = false): string {
  const move = puzzle.moves[t.def];
  return (over && puzzle.turnedOver ? puzzle.turnedOver.names[t.def] : move.name) + (t.amount === 1 ? "" : t.amount === move.order - 1 ? "'" : String(t.amount));
}

/** Why a turn is not allowed in this state, or null if it is allowed. */
/** Whether some turn the puzzle offers has a double turn that isn't also its prime: one that takes four or more to come round. */
export function offersDoubleTurns(puzzle: PuzzleDef): boolean {
  return puzzle.moves.some((move) => !move.typedOnly && move.order >= 4);
}

export function blockedReason(st: State, t: Turn): string | null {
  const d = st.puzzle.moves[t.def];
  if (!d.needsFull) return null;
  let n = 0;
  for (const s of d.slots) if (st.occ[s] >= 0) n++;
  return n === d.slots.length ? null : `${d.name} blocked: ${d.needsFull} has ${n}/${d.slots.length} pieces`;
}

/** Apply a turn in place. Returns false (and leaves the state unchanged) if the turn is blocked. */
export function applyTurn(st: State, t: Turn): boolean {
  const P = st.puzzle;
  const d = P.moves[t.def];
  if (d.needsFull) {
    for (const s of d.slots) if (st.occ[s] < 0) return false;
  }
  if (d.turnsOver && t.amount % 2) st.over = !st.over;
  const tt = turnTable(P, t);
  const n = tt.from.length;
  const scratchOcc = P.scratchOcc, scratchOri = P.scratchOri;
  for (let i = 0; i < n; i++) {
    scratchOcc[i] = st.occ[tt.from[i]];
    scratchOri[i] = st.ori[tt.from[i]];
  }
  for (let i = 0; i < n; i++) {
    const to = tt.to[i];
    st.occ[to] = scratchOcc[i];
    st.ori[to] = scratchOcc[i] >= 0 ? ROT_MUL[tt.rot * NUM_ROT + scratchOri[i]] : 0;
  }
  return true;
}

export interface ApplyResult {
  ok: boolean;
  /** Number of turns applied before stopping. */
  applied: number;
  error?: string;
}

/** Apply a sequence of turns in place, stopping at the first blocked turn. */
export function applyTurns(st: State, turns: readonly Turn[]): ApplyResult {
  for (let i = 0; i < turns.length; i++) {
    const why = blockedReason(st, turns[i]);
    if (why) return { ok: false, applied: i, error: `turn ${i + 1} (${turnName(turns[i], st.puzzle)}): ${why}` };
    applyTurn(st, turns[i]);
  }
  return { ok: true, applied: turns.length };
}

export function invertTurns(turns: readonly Turn[], puzzle: PuzzleDef): Turn[] {
  return turns
    .slice()
    .reverse()
    .map((t) => ({ def: t.def, amount: puzzle.moves[t.def].order - t.amount }));
}

export { FACE_NAMES, ROT_DIR, ROT_INV };
