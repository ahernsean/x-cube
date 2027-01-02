import { draftProblems, draftSpots, draftTap, repaint, stickerChoice } from "../core/edit-shape.ts";
import { fitShapedColors, setShape, shapeChoices as solidShapeChoices, shapeKey, shapedDraft, shapedFaceKey, type ShapedDraft } from "../core/edit-shaped-colors.ts";
// X-Cube Lab: browser viewer. Uses the same engine as the CLI.
// three.js r128 is loaded as a global from cdnjs by the page.

import { surfaceTangent, swipeLayers } from "./swipe.ts";
import { gridWidth, isSolved, isExposed, outerAvailability, shapeStatus } from "../core/analyze.ts";
import { gridOf } from "../core/grid.ts";
import { DIRS, axisRotation, cubeAxisIndex, ROT_DIR, ROT_INV, ROTATIONS, dirIndex, matVec, type Vec3 } from "../core/geometry.ts";
import { formatAlg, heldNames, notationHelp, parseAlg, ParseError, turnsLike } from "../core/notation.ts";
import { offersDoubleTurns, COLORS, COLOR_NAME, CUBE3, PUZZLES, XCUBE, State, applyTurn, blockedReason, turnName, type Color, type PuzzleDef, type Turn, type TurnPadGroup, type PieceLook, applyTurns, invertTurns, landmarkIndexForDirection, rotationAbout, rotationOf, turnTable } from "../core/puzzle.ts";
import { decodeState, encodeSlots, encodeState, stateCodePuzzle, unreachableReason } from "../core/serialize.ts";
import { PAINT_FACES, faceToward, paintColor, paintDirIndex, paintDirs } from "../core/paint-faces.ts";
import { EDITOR_RULES, UNPAINTED, draftColors, draftFilled, fitColors, fitPlacements, placementChoices, placementDraft, placementName, setPlacement, visibleColors, type FaceColors, type Fit, type PlacementDraft } from "../core/edit.ts";
import { AXIS_LAYER_ALGORITHMS, CENTER_ALGORITHMS, CUBE3_ALGORITHMS, KNOWN_ALGORITHMS, PYRAMINX_ALGORITHMS, PYRAMINX_INSERTIONS, type KnownAlgorithm } from "../core/algorithms.ts";
import { guideMotion } from "../core/solve-effects.ts";
import { METHODS, nextStep as nextSolveStep, readSolveAnswers, solveContext, solveQuestions, type SolveAnswers, type SolveStep } from "../core/solve.ts";
import { curvedBacking, curvedBody, curvedSticker, curvedTile, FLAT_TILE_INSET, useStoredShapes } from "./curved-mesh.ts";
import { hasColor, pieceStickerColors, type ShapeFace } from "../core/piece-faces.ts";
import { centroid, dot, subtract, type Plane } from "../core/polyhedron.ts";
import { insetFaces, insetPieceFaces, polygonSticker, roundedPolyhedron, ballFaces } from "./polyhedron-mesh.ts";
import { GLOW_EDGE_INSET, glowEdges, glowEdgeSamples } from "../core/glow-geometry.ts";
import { makeStickerGlow } from "./glow-mesh.ts";
import { SHAFT_DEPTH, SHAFT_TUNING_DEFAULTS, makeShaft, makeShaftMaterial, type ShaftTuning } from "./glow-shaft.ts";
import { exposedRanges, exposedRangesBySlot, type ExposureRange, type ExposureSample } from "../core/glow-exposure.ts";
import { PuzzleReflections } from "./puzzle-reflections.ts";
import { VolumeOcclusion } from "./volume-occlusion.ts";
import { ShaderWarmup } from "./shader-warmup.ts";
import { Planner, type Plan, type PlanOptions } from "./planner.ts";
import { GUIDE_PATHS, guidePaths, turnAngle as turnAngleOf, type GuideFace, type Spin, type StickerPath } from "./guide-paths.ts";
import { FrameRate, frameRateLines } from "./frame-rate.ts";
import { frameGaps, spread, type PuzzleAudit, type TimingAudit } from "./timing-audit.ts";
import { randomTurns, seededRandom, shuffleMoveDefs } from "../core/scramble.ts";
import { changedTunables, onTunables, resetTunables, setTunable, tunable, tunableText, tunables, type Tunable } from "./tuning.ts";
import { axisQuat, type ViewButton, type ViewOrientation as Quat } from "../core/views.ts";
import type { FlatFace } from "../core/flat-view.ts";
import { answerOf, answersTo, bestQuestion, canBeEmpty, centerChoices, centerColor, endCandidates, findAsHeld, heldAs, holdByCenters, holdOf, inHeldView, overBefore, type Hold, twoSlipCandidates, twoSlips, holdAs, heldSide, isOffGridQuestion, isTiltedQuestion, narrow, pieceShapeQuestion, questionDirection, questionFace, questionSide, samePieceShape, shapeChoices, sideCenterColors, slipCandidates, wayBack, type Answer, type Candidate, type Question, type ShapeQuestions } from "../core/lost.ts";

declare const THREE: any;

/** The curved pieces' shapes, made and put in by scripts/build-web.ts. */
declare const CURVED_SHAPES: Record<string, string>;
useStoredShapes(PUZZLES, CURVED_SHAPES);

/** The puzzle the Lab shows. Its tables (slots, pieces, moves) are read from here. */
/** The puzzle a first visit opens on. */
const DEFAULT_PUZZLE: PuzzleDef = XCUBE;
let P = DEFAULT_PUZZLE;
const GP = guidePaths(THREE);
const { attached, guideSolids, oriQuaternion, stickerPaths } = GP;
const stickerFace = (piece: number, face: number) => GP.stickerFace(P, piece, face);
/** The sticker index of piece `id`, in pose `ori`, turned toward paint direction d (`paint-faces.ts`), or -1. */
const stickerToward = (id: number, ori: number, d: number) => {
  const f = faceToward(P, id, ori, d);
  return f < 0 ? -1 : P.pieces[id].faces[f].sticker!.index;
};
const guideFace = (slot: number, orientation: number, face: ShapeFace) => GP.guideFace(P, slot, orientation, face);

// ------------------------------------------------------------------ model

// A later turn can share the previous turn's undo step. The notation and state
// remain ordinary turns; the link records the single gesture that produced them.
type LabTurn = Turn & { joined?: boolean; replaced?: Turn[] };
const joined = (turn: Turn | undefined) => !!(turn as LabTurn | undefined)?.joined;
function groupStart(history: readonly Turn[], end: number): number {
  let start = end - 1;
  while (start > 0 && joined(history[start])) start--;
  return start;
}
function groupEnd(history: readonly Turn[], start: number): number {
  let end = start + 1;
  while (end < history.length && joined(history[end])) end++;
  return end;
}
function savedGroups(history: readonly Turn[]) {
  const groups: number[][] = [];
  for (let start = 0; start < history.length;) {
    const end = groupEnd(history, start);
    if (end - start > 1) groups.push([start, end - start]);
    start = end;
  }
  return groups.length ? groups : undefined;
}
function restoreGroups(history: Turn[], data: unknown, puzzle: PuzzleDef) {
  if (!Array.isArray(data)) return;
  for (const group of data) {
    if (!Array.isArray(group) || group.length !== 2 || !group.every(Number.isInteger)) continue;
    const [start, length] = group;
    if (start < 0 || length < 2 || start + length > history.length) continue;
    const turns = history.slice(start, start + length);
    if (puzzle.moves[turns[0].def].kind === "rotation" || turns.slice(1).some(t => puzzle.moves[t.def].kind !== "rotation")) continue;
    if (rotationOf(puzzle, turns.slice(1)) !== ROT_INV[turnTable(puzzle, turns[0]).rot]) continue;
    for (let i = start + 1; i < start + length; i++) (history[i] as LabTurn).joined = true;
  }
}

/** A new turn can replace unplayed turns. Keep them so undo restores the list. */
function savedBranches(history: readonly Turn[], puzzle: PuzzleDef): unknown[] | undefined {
  const branches = history.flatMap((turn, at) => {
    const future = (turn as LabTurn).replaced;
    return future?.length ? [{at, turns: formatAlg(future, puzzle), groups: savedGroups(future), branches: savedBranches(future, puzzle)}] : [];
  });
  return branches.length ? branches : undefined;
}
function restoreBranches(history: Turn[], data: unknown, puzzle: PuzzleDef) {
  if (!Array.isArray(data)) return;
  for (const entry of data) {
    if (!entry || !Number.isInteger(entry.at) || entry.at < 0 || entry.at >= history.length || typeof entry.turns !== "string") continue;
    try {
      const future = parseAlg(entry.turns, puzzle);
      if (!future.length) continue;
      restoreGroups(future, entry.groups, puzzle);
      restoreBranches(future, entry.branches, puzzle);
      (history[entry.at] as LabTurn).replaced = future;
    } catch { /* Ignore malformed optional history; the position is still usable. */ }
  }
}
function replacing(turn: Turn, future: Turn[]): LabTurn {
  return future.length ? {...turn, replaced: future} : {...turn};
}

const app = {
  base: State.solved(P),
  baseLabel: "Solved",
  history: [] as Turn[],
  redo: [] as Turn[][],
  cursor: 0, // number of history turns applied
  current: State.solved(P),
  modifier: 1 as 1 | 2 | 3,
  message: "",
  messageKind: "info" as "info" | "error" | "ok",
};

function recompute() {
  const st = app.base.clone();
  for (let i = 0; i < app.cursor; i++) applyTurn(st, app.history[i]);
  app.current = st;
}

// ------------------------------------------------------------------ three.js scene

const STICKER = Object.fromEntries(
  Object.entries(COLORS).map(([color, value]) => [color, value.screen]),
) as Record<Color, number>;
const colorCss = (color: Color) => `#${COLORS[color].screen.toString(16).padStart(6, "0")}`;

let renderer: any, scene: any, camera: any, pivot: any;
let shaderWarmup: ShaderWarmup | undefined;
let firstFrameStarted = 0;
const firstFrameMs: Record<string, number> = {};
const drawingPointers = new Set<number>();
const meshes: any[] = []; // indexed by piece id
let buildPieceMeshes: () => void;
let volumeOcclusion: VolumeOcclusion;
let puzzleReflections: PuzzleReflections;
/**
 * While anything in the 3D view moves (a turn, the view turning, the guide's flying pieces, the
 * halo's arrow), the reflections leave out what costs most and shows least
 * (`ReflectionQuality`), and once it has been still for REFLECTION_REST_MS the view is drawn
 * again with them. The probe and the timing audit can hold one or the other (`null`: neither).
 */
const REFLECTION_REST_MS = 150;
let reflectionMotionAt = -Infinity;
let reflectionMotionHeld: boolean | null = null;
/** Still, but not yet drawn at rest: the probe's idle() waits for it. */
let reflectionRestPending = false;
/** Whether the 3D view's last frame was drawn as in motion. */
let reflectionsDrawnMoving = false;
function holdReflectionMotion(motion: boolean | null) {
  reflectionMotionHeld = motion;
  if (motion !== null) puzzleReflections?.setQuality({ motion });
  requestDraw();
}
let reflectionBlankFaces: ShapeFace[] = [];
let reflectionBlankRadius = 0;
let volumePiecesReady = false;
/** The visible, fixed part of a puzzle's mechanism, when its definition supplies one. */
let interiorMesh: any = null;
let interiorShown: readonly ShapeFace[] = [];

/** The fixed interior to draw, and the faces that shade it: a ball, where the puzzle has one. */
function shownInterior(): { faces: readonly ShapeFace[]; ball?: number } {
  if (!P.visibleInterior || !P.interiorFaces.length) return { faces: [] };
  if (P.interiorBall !== undefined) return { faces: ballFaces(P.interiorBall), ball: P.interiorBall };
  return { faces: P.interiorFaces };
}

function prepareVolumePieces() {
  const volume = volumeOcclusion;
  if (!volumePiecesReady) {
    volume.reach.value = P.pieceLook.volumeReach ?? 1;
    volume.configure(P);
    for (const piece of P.pieces) {
      volume.addPiece(meshes[piece.id], insetPieceFaces(piece.faces, P.pieceLook, 0.022));
    }
    if (interiorMesh) volume.addPiece(interiorMesh, interiorShown);
    for (const copy of placementCopies) {
      volume.addPiece(copy.mesh, insetPieceFaces(P.pieces[copy.id].faces, P.pieceLook, 0.022));
    }
    volumePiecesReady = true;
  }
  return volume;
}

// The camera stays put; turning the view rotates the puzzle (pivot) instead.
function presetQuaternions() {
  return [heldView(P.views.home), ...P.views.buttons.map(buttonView)].map((q) => new THREE.Quaternion(...q));
}

/**
 * Whether the view shows the puzzle turned over (State.over). Its pieces stay in their
 * slots, so the view turns instead: the puzzle's own half turn about its turn-over
 * move's axis, after the view's.
 */
let shownOver = false;
function overQuaternion(puzzle: PuzzleDef) {
  const move = puzzle.moves.find((m) => m.turnsOver);
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...(move?.axis ?? [0, 1, 0])), move ? Math.PI : 0);
}
/**
 * A view button's view the way the puzzle is held now: turned over, straight at the same face
 * (the one its held label names) with that hold's up on screen, where the puzzle gives one.
 */
function buttonView(view: ViewButton): Quat {
  // overOrientation already turns the model's own face to the viewer, so it isn't turned over again.
  return shownOver && view.overOrientation ? view.overOrientation : heldView(view.orientation);
}
/** A view as seen the way the puzzle is held now. */
function heldView(q: Quat): Quat {
  if (!shownOver) return q;
  const held = new THREE.Quaternion(...q).multiply(overQuaternion(P));
  return [held.x, held.y, held.z, held.w];
}
/** Turns the view over when the state shown is held the other way. */
function showHold(st: State) {
  if (st.over === shownOver) return;
  const turn = overQuaternion(P);
  pivot.quaternion.multiply(turn);
  if (tween) {
    tween.from = tween.from.clone().multiply(turn);
    tween.to = tween.to.clone().multiply(turn);
  }
  shownOver = st.over;
  buildNet();
  renderHeldNames();
}
/** The Hold line's directions as the puzzle is held now. */
function heldGrip(over = shownOver) {
  return over && P.turnedOver ? P.turnedOver.grip : P.grips[0];
}
/** Turn and view button labels as the puzzle is held now. */
/** A turn button's name the way the puzzle is held now (point down, L's button says R). */
function heldButtonName(b: HTMLElement): string {
  const def = P.moveByName.get(b.dataset.move ?? "");
  return def === undefined ? b.dataset.move ?? "" : turnName({ def, amount: 1 }, P, shownOver);
}
function renderHeldNames() {
  // A button takes the place of the one its new name had (point down, R where R was), or keeps its own.
  const place = (button: HTMLElement) => {
    const at = P.turnButtons.indexOf(button.textContent ?? "");
    return at >= 0 ? at : P.turnButtons.indexOf(button.dataset.move ?? "");
  };
  for (const keys of document.querySelectorAll<HTMLElement>("#turn-pad .pad-keys")) {
    const buttons = [...keys.querySelectorAll<HTMLElement>(".mv")];
    for (const button of buttons) {
      const def = P.moveByName.get(button.dataset.move ?? "");
      if (def !== undefined) button.textContent = turnName({ def, amount: 1 }, P, shownOver);
    }
    const note = keys.querySelector(".pad-note");
    keys.prepend(...buttons.sort((x, y) => place(x) - place(y)));
    if (note) keys.append(note);
  }
  for (const button of document.querySelectorAll<HTMLElement>("#views [data-view]")) {
    const view = P.views.buttons.find(({ id }) => id === button.dataset.view);
    if (view) button.textContent = (shownOver && P.turnedOver?.viewLabels[view.id]) || view.label;
  }
  renderColorFaceNames(app.current);
}

/** Faces named by color keep that name when a whole-puzzle turn moves their colors. */
function renderColorFaceNames(st: State) {
  if (!P.edgeLabels?.some(label => label.kind === "color")) return;
  const nameAt = (direction: Vec3) => {
    const i = landmarkIndexForDirection(P, direction);
    const color = i < 0 ? undefined : shownCenterColors(st, i)[0];
    return color ? COLOR_NAME[color][0].toUpperCase() + COLOR_NAME[color].slice(1) : undefined;
  };
  for (const button of document.querySelectorAll<HTMLElement>("#views [data-view]")) {
    const view = P.views.buttons.find(({ id }) => id === button.dataset.view);
    if (view?.face) button.textContent = nameAt(view.face) ?? "?";
  }
  for (const net of netCams) {
    const {flat, box} = net;
    const label = box.querySelector<HTMLElement>(".netlabel");
    net.face = nameAt(flat.normal) ?? "?";
    if (label) label.textContent = net.face;
  }
}

function lookAtLabel(label: HTMLElement) {
  const item = P.edgeLabels?.[Number(label.dataset.labelIndex)];
  if (item) goToView(buttonView(item.view));
}

/** The view turning: to `to`, or, with `spin`, that many radians about the screen's vertical axis and back where it began. */
let tween: { from: any; to: any; start: number; ms: number; spin?: number } | null = null;

// Zoom changes the projection only; the fit distance stays fixed.
const MIN_VIEW_ZOOM = 0.5;
const MAX_VIEW_ZOOM = 6;
let zoomTween: { from: number; start: number; ms: number } | null = null;
function setViewZoom(value: number) {
  camera.zoom = Math.max(MIN_VIEW_ZOOM, Math.min(MAX_VIEW_ZOOM, value));
  camera.updateProjectionMatrix();
  $("zoom-reset").hidden = camera.zoom === 1;
  requestDraw();
  scheduleSession();
}
function resetViewZoom(ms = 350) {
  if (camera.zoom === 1) { zoomTween = null; return; }
  zoomTween = { from: camera.zoom, start: performance.now(), ms: reduceMotionView() ? 0 : ms };
  requestDraw();
}

/** Turns the view to q: in 350 ms, or, given msPerQuarter, at that many milliseconds per quarter turn of the view. */
function goToView(q: Quat, msPerQuarter?: number) {
  const to = new THREE.Quaternion(q[0], q[1], q[2], q[3]);
  const ms = msPerQuarter ? (msPerQuarter * pivot.quaternion.angleTo(to)) / (Math.PI / 2) : 350;
  tween = { from: pivot.quaternion.clone(), to, start: performance.now(), ms: reduceMotionView() ? 0 : ms };
}
function reduceMotionView() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
/** Light levels (tuned by comparing renders; yellow must stay distinct from white). */
const LIGHT = { env: 0.45, key: 0.78, plasticRough: 0.28, plasticSpec: 6, plasticEnv: 0.22, coatRough: 0.1, stickerRough: 0.6, stickerSpec: 0.5, filmCoat: 1, exposure: 1.33, shadowSoft: 12 };
let keyLight: any = null;
let prepareEnvironment: (() => void) | undefined;
/** What the step guide's flying copies are made of: the puzzle's own body and sticker shapes and materials. */
let copyLook: {
  body: any;
  plane: any;
  bodyMat: any;
  sticker: (c: Color) => any;
  place: (m: any, d: number) => void;
  /** The flat view's look, for the editor's own meshes: a piece's dark backing, and a tile on face d, `out` from the piece's middle. */
  flat: { body: (geometry?: any) => any; tile: (mat: any, geometry?: any) => any; place: (m: any, d: number, out?: number) => void };
} | null = null;
const SHADOW_KEY = "xcube-lab-shadows";
let shadowsOn = (() => {
  try {
    return localStorage.getItem(SHADOW_KEY) !== "0";
  } catch {
    return true;
  }
})();
const GLOSS_KEY = "xcube-lab-gloss";
let glossOn = (() => {
  try {
    return localStorage.getItem(GLOSS_KEY) !== "0";
  } catch {
    return true;
  }
})();
const BUMP_MAP_KEY = "xcube-lab-bump-map";
let bumpMapOn = (() => {
  try {
    return localStorage.getItem(BUMP_MAP_KEY) !== "0";
  } catch {
    return true;
  }
})();
const LOCAL_REFLECTIONS_KEY = "xcube-lab-local-reflections";
/** Light, Dark or Auto, kept on the device. Auto follows the device's own setting. */
const APPEARANCE_KEY = "xcube-lab-appearance";
type Appearance = "light" | "dark" | "auto";
function storedAppearance(): Appearance {
  try {
    const value = localStorage.getItem(APPEARANCE_KEY);
    return value === "light" || value === "dark" ? value : "auto";
  } catch {
    return "auto";
  }
}
/** The page's colors switch by the root's data-theme; Auto leaves it to the device's setting. */
function setTheme(value: Appearance) {
  if (value === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value;
}
/** Colors the drawing takes from the page, read again when the appearance changes. */
let refreshPageColors = () => requestDraw();
// Before anything reads the page's colors.
setTheme(storedAppearance());
let localReflectionsOn = (() => {
  try {
    return localStorage.getItem(LOCAL_REFLECTIONS_KEY) !== "0";
  } catch {
    return true;
  }
})();
/** Sticker materials, so the display switches can change them in place. */
const stickerMats: any[] = [];
let filmTex: { normal: any; rough: any } | null = null;
const BUMP_STRENGTH = 0.09;
const BUMP_FREQUENCY = 5;

/**
 * The look of a laminated sticker: a thin clear film over the color, with fine crinkles,
 * tiny nicks and dents, and patches where it is more or less shiny. Returns the film's surface
 * as a normal map and its roughness (green channel, multiplied by the coat roughness,
 * which is 1 while gloss is on). Generated once, tileable, from a fixed seed.
 */
function makeFilmTexture() {
  const N = 256;
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Tileable value noise with `g` cells across.
  const noise = (g: number) => {
    const cells = Float32Array.from({ length: g * g }, rnd);
    const out = new Float32Array(N * N);
    const ease = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * g, fy = (y / N) * g;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = ease(fx - x0), ty = ease(fy - y0);
        const at = (i: number, j: number) => cells[((j % g) * g) + (i % g)];
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
        out[y * N + x] = a + (b - a) * ty;
      }
    return out;
  };
  const crinkle = [noise(5), noise(10), noise(20)];
  const patches = noise(4);
  // Nicks: tiny round dents, a pixel or two across, scattered over the film.
  const nick = new Float32Array(N * N);
  for (let i = 0; i < 30; i++) {
    const cx = rnd() * N, cy = rnd() * N, r = 0.8 + rnd() * 1.4;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const d = Math.hypot(dx + (cx % 1) - 0.5, dy + (cy % 1) - 0.5);
        if (d >= r) continue;
        const k = ((Math.floor(cy) + dy + N) % N) * N + ((Math.floor(cx) + dx + N) % N);
        nick[k] = Math.max(nick[k], 1 - d / r);
      }
  }
  const height = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) height[i] = 0.6 * crinkle[0][i] + 0.3 * crinkle[1][i] + 0.1 * crinkle[2][i] - 0.06 * nick[i];
  const toTexture = (fill: (i: number, x: number, y: number, px: Uint8ClampedArray) => void) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) fill(y * N + x, x, y, img.data);
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  };
  const h = (x: number, y: number) => height[((y + N) % N) * N + ((x + N) % N)];
  const normal = toTexture((i, x, y, px) => {
    const dx = (h(x + 1, y) - h(x - 1, y)) * 6;
    const dy = (h(x, y + 1) - h(x, y - 1)) * 6;
    const len = Math.hypot(dx, dy, 1);
    px[i * 4] = Math.round((-dx / len * 0.5 + 0.5) * 255);
    px[i * 4 + 1] = Math.round((dy / len * 0.5 + 0.5) * 255);
    px[i * 4 + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
    px[i * 4 + 3] = 255;
  });
  // Repeat the surface detail more tightly without rescaling the patches of gloss.
  normal.repeat.setScalar(BUMP_FREQUENCY);
  const rough = toTexture((i, _x, _y, px) => {
    const r = Math.min(1, 0.08 + 0.22 * patches[i] + 0.3 * nick[i]);
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = Math.round(r * 255);
    px[i * 4 + 3] = 255;
  });
  return { normal, rough };
}

/** Apply the display settings for the sticker's clear coat. */
function setStickerGloss(m: any) {
  if (glossOn && !filmTex) filmTex = makeFilmTexture();
  // The color layer stays satin. Only the clear coat carries the film's crinkles.
  m.clearcoat = glossOn ? LIGHT.filmCoat : 0;
  m.clearcoatRoughness = 1;
  m.clearcoatRoughnessMap = glossOn ? filmTex!.rough : null;
  m.clearcoatNormalMap = glossOn && bumpMapOn ? filmTex!.normal : null;
  m.clearcoatNormalScale.setScalar(BUMP_STRENGTH);
  m.needsUpdate = true;
}

function applyGloss() {
  for (const m of stickerMats) setStickerGloss(m);
}

/**
 * Give one sticker its own patch of the film: a random quarter-turn and offset of the
 * texture, so neighboring stickers don't show the same crinkles.
 */
function varyFilm(geo: any, key: number) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  // A fixed pseudo-random choice per sticker, so every load looks the same.
  const hash = (n: number) => {
    let t = Math.imul(key * 0x9e3779b1 + n * 0x85ebca6b, 0xc2b2ae35);
    t ^= t >>> 15;
    return (Math.imul(t, 0x27d4eb2f) >>> 0) / 4294967296;
  };
  const turn = Math.floor(hash(1) * 4);
  const ox = hash(2), oy = hash(3);
  for (let i = 0; i < uv.count; i++) {
    let u = pos.getX(i) / 0.82 * 0.45, v = pos.getY(i) / 0.82 * 0.45;
    for (let k = 0; k < turn; k++) [u, v] = [-v, u];
    uv.setXY(i, u + ox, v + oy);
  }
  uv.needsUpdate = true;
  return geo;
}

/** three.js r155+ changed color and light handling; keep the look tuned under r128. */
function matchR128Look(r: any) {
  r.outputColorSpace = THREE.LinearSRGBColorSpace;
  if ("useLegacyLights" in r) r.useLegacyLights = true;
}

function initScene(canvas: HTMLCanvasElement) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  matchR128Look(renderer);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  // Ambient + key light sum to 1.0 at most, so no face saturates: a fully lit
  // yellow must stay clearly yellow next to white.
  // Newer three.js (r165+) has only physically based light units: the same look needs
  // the old values times pi.
  const L = "useLegacyLights" in renderer ? 1 : Math.PI;
  // Tone mapping: compress bright values smoothly instead of clipping them, so a well-lit
  // yellow stays yellow (not lemon) and white keeps its shading. "Neutral" (Khronos PBR
  // Neutral) is designed to keep material colors faithful.
  if (THREE.NeutralToneMapping !== undefined) {
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = LIGHT.exposure;
  }
  // Lighting: a soft studio room environment (prefiltered for rough reflections) gives
  // most of the light and the reflections in the glossy plastic; one key light gives
  // the corner glints and the (soft) shadows.
  const key = new THREE.DirectionalLight(0xffffff, LIGHT.key * L);
  key.position.set(4, 9, 7);
  // Shadows: the key light's shadow map covers the whole lattice. The lights stay fixed
  // while the puzzle turns, so shadows move correctly as you tumble the view.
  renderer.shadowMap.enabled = true;
  // PCF with a sample radius gives soft shadow edges (the "soft" PCF variant ignores radius).
  renderer.shadowMap.type = THREE.PCFShadowMap;
  key.castShadow = shadowsOn;
  key.shadow.mapSize.set(1024, 1024);
  const sc = key.shadow.camera;
  sc.left = -4.6;
  sc.right = 4.6;
  sc.top = 4.6;
  sc.bottom = -4.6;
  sc.near = 4;
  sc.far = 22;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = LIGHT.shadowSoft;
  key.shadow.blurSamples = 16;
  key.shadow.camera.layers.enable(HALO_ARROW_LAYER); // the halo's arrow casts a shadow too
  scene.add(key);
  keyLight = key;
  pivot = new THREE.Group();
  pivot.quaternion.set(...P.views.home);
  scene.add(pivot);
  camera.position.set(0, 0, 13.5);
  camera.lookAt(0, 0, 0);

  // Filled by buildPieceMeshes from the current grid piece's faces.
  let body: any, plane: any;
  // Glossy plastic: small, tight highlights that slide along the rounded edges and
  // corners as the cube tumbles (the lights stay put while the puzzle turns).
  // Glossy molded plastic. Physically based plastic reflects only ~4% at its surface,
  // which makes the corner glints too faint to see; boosting the specular reflectance
  // (and a smooth clear coat) brings back small bright glints on the rounded corners.
  const plasticCoat = 0.5;
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x575c61,
    roughness: LIGHT.plasticRough,
    metalness: 0,
    specularIntensity: 1,
    specularColor: new THREE.Color(LIGHT.plasticSpec, LIGHT.plasticSpec, LIGHT.plasticSpec),
    clearcoat: plasticCoat,
    clearcoatRoughness: LIGHT.coatRough,
  });
  // Give the plastic its own (dimmer) copy of the room: with the boosted reflectance, the
  // room's bright panels otherwise mirror off whole faces. The key-light glints are unaffected.
  bodyMat.envMapIntensity = LIGHT.plasticEnv;
  const volume = volumeOcclusion = new VolumeOcclusion(THREE);
  const reflections = puzzleReflections = new PuzzleReflections(THREE, localReflectionsOn);
  const gridBodyMat = reflections.material(volume.material(bodyMat.clone()), "plastic");
  const polygonBodyMat = reflections.material(volume.material(bodyMat.clone()), "plastic");
  reflections.material(bodyMat, "plastic");
  polygonBodyMat.color.setHex(0x35363a);
  if (THREE.RoomEnvironment) {
    // Its off-screen passes compile shaders too. Let the busy notice paint first.
    prepareEnvironment = () => {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
      scene.environment = bodyMat.envMap = env;
      scene.environmentIntensity = LIGHT.env;
      gridBodyMat.envMap = polygonBodyMat.envMap = env;
      pmrem.dispose();
      prepareEnvironment = undefined;
    };
  }
  const copyStickerMats = new Map<Color, any>();
  // Stickers sit on the flat part of each face, with rounded corners.
  const mats = new Map<Color, any>();
  const dark = getComputedStyle(document.documentElement).getPropertyValue("--unstickered").trim() || "#2b2f2e";
  glowMap.value = makeFlatLightTexture();
  const glowMats = new Map<Color, any>();
  const glowMatFor = (c: Color) => {
    if (!glowMats.has(c)) glowMats.set(c, makeGlowMaterial(new THREE.Color(STICKER[c])));
    return glowMats.get(c);
  };
  // Flat-view backing: a dark body just inside each piece's cell, so the gaps between
  // tiles read as black plastic, as on the puzzle, rather than as the light background.
  const netBody = new THREE.BoxGeometry(0.98, 0.98, 0.98);
  const netOccluderMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x141617) });
  const netMats = new Map<Color, any>();
  const netMatFor = (c: Color) => {
    if (!netMats.has(c)) netMats.set(c, shadeFlat(new THREE.MeshBasicMaterial({ color: STICKER[c], vertexColors: true })));
    return netMats.get(c);
  };
  const netDarkMat = shadeFlat(new THREE.MeshBasicMaterial({ color: new THREE.Color(dark), vertexColors: true }));
  probeUnstickered = netDarkMat.color.getHex();
  refreshPageColors = () => {
    netDarkMat.color.set(getComputedStyle(document.documentElement).getPropertyValue("--unstickered").trim() || "#2b2f2e");
    probeUnstickered = netDarkMat.color.getHex();
    requestDraw();
  };
  const matFor = (c: Color, shading = true) => {
    const materials = shading ? mats : copyStickerMats;
    if (!materials.has(c)) {
      const m = new THREE.MeshPhysicalMaterial({ color: STICKER[c], roughness: LIGHT.stickerRough, metalness: 0, specularIntensity: LIGHT.stickerSpec });
      if (shading) volume.material(m);
      reflections.material(m);
      materials.set(c, m);
      setStickerGloss(m);
      stickerMats.push(m);
    }
    return materials.get(c);
  };
  // On a curved piece a flat-view tile is shaded by how far each point of it is from the viewer.
  const slopeMats = new Map<Color, any>();
  const slopeMatFor = (c: Color) => {
    if (!slopeMats.has(c)) slopeMats.set(c, makeSlopeMaterial(new THREE.Color(STICKER[c])));
    return slopeMats.get(c);
  };
  paintMaterial = { sticker: (c) => matFor(c), tile: netMatFor, darkTile: netDarkMat, glow: glowMatFor };
  // Grays for the step guide: level 1 for pieces a step leaves alone, level 2 (darker)
  // for those it may leave anywhere, the same for every color.
  const grayMats = new Map<string, { sticker: any; tile: any; glow: any }>();
  grayMaterial = (c: Color, level: 1 | 2) => {
    const key = `${c}/${level}`;
    if (!grayMats.has(key)) {
      // One gray for every color at each level, so a gray white can't be taken for a white.
      // Lit by the room and the key light, a gray facing the light comes out much paler than
      // its value: at 0.55 the owner couldn't tell it from a white sticker in shadow.
      const v = level === 1 ? 0.3 : 0.12;
      const gray = new THREE.Color(v, v, v);
      // Matte, with no film: a gray catching the light, or the film's glints, read as white.
      const sticker = volume.material(new THREE.MeshPhysicalMaterial({ color: gray, roughness: 1, metalness: 0, specularIntensity: 0 }));
      grayMats.set(key, { sticker, tile: shadeFlat(new THREE.MeshBasicMaterial({ color: gray, vertexColors: true })), glow: makeGlowMaterial(gray) });
    }
    return grayMats.get(key)!;
  };
  // local face d -> plane placement
  copyLook = {
    body,
    plane,
    bodyMat,
    sticker: (c) => matFor(c, false),
    place: (m, d) => {
      const [px, py, pz, rx, ry] = faceXform[d];
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, 0);
    },
    flat: {
      body: (geometry = netBody) => {
        const m = new THREE.Mesh(geometry, netOccluderMat);
        m.layers.set(NET_LAYER);
        m.renderOrder = -1;
        return m;
      },
      tile: (mat, geometry = flatTileGeometry(new THREE.PlaneGeometry(FLAT_SQUARE, FLAT_SQUARE, 1, 1))) => {
        const m = new THREE.Mesh(geometry, mat);
        m.layers.set(NET_LAYER);
        return m;
      },
      place: (m, d, out = 0.5) => {
        const [px, py, pz, rx, ry] = faceXform[d];
        m.position.set((px / 0.4945) * out, (py / 0.4945) * out, (pz / 0.4945) * out);
        m.rotation.set(rx, ry, 0);
      },
    },
  };
  const faceXform: [number, number, number, number, number][] = [
    // [px, py, pz, rotX, rotY]
    [0.4945, 0, 0, 0, Math.PI / 2],
    [-0.4945, 0, 0, 0, -Math.PI / 2],
    [0, 0.4945, 0, -Math.PI / 2, 0],
    [0, -0.4945, 0, Math.PI / 2, 0],
    [0, 0, 0.4945, 0, 0],
    [0, 0, -0.4945, 0, Math.PI],
  ];
  for (let d = 0; d < 6; d++) {
    const e = new THREE.Euler(faceXform[d][3], faceXform[d][4], 0);
    const r = (v: any): Vec3 => [Math.round(v.x), Math.round(v.y), Math.round(v.z)];
    FACE_AXES[d] = { ux: r(new THREE.Vector3(1, 0, 0).applyEuler(e)), uy: r(new THREE.Vector3(0, 1, 0).applyEuler(e)) };
  }
  const pieceBody = (geometry: any, grid: boolean) => {
    const mesh = new THREE.Mesh(geometry, grid ? gridBodyMat : polygonBodyMat);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };
  const pieceSticker = (look: PuzzleDef["pieceLook"], face: ShapeFace, piece: number, curvedOf?: (id: number) => PuzzleDef["pieces"][number]["curved"]) => {
    const { color, index } = face.sticker!;
    const curved = curvedOf?.(piece);
    const made = curved ? curvedSticker(THREE, curved, face, look) : polygonSticker(THREE, face, look.radius, look.stickerInset, look.stickerRadius);
    const mesh = new THREE.Mesh(varyFilm(made.geometry, piece * 6 + index), matFor(color));
    mesh.position.copy(made.position);
    mesh.quaternion.copy(made.rotation);
    // The sticker's depth lets WebGL skip shading the plastic directly underneath.
    mesh.renderOrder = -1;
    mesh.receiveShadow = true;
    // There is no plastic under a curved piece's sticker to cast its shadow.
    mesh.castShadow = curved !== undefined;
    return mesh;
  };
  const glowMesh = (material: any, geometry: any) => {
    const m = new THREE.Mesh(geometry, material);
    m.layers.set(GLOWNET_LAYER);
    m.renderOrder = 2;
    m.onBeforeRender = (_r: any, _s: any, _c: any, _g: any, mat: any) => setGlowRanges(m, mat);
    return m;
  };
  buildPieceMeshes = () => {
    volumePiecesReady = false;
    volume.clearPieces();
    reflections.clear();
    for (const g of blanks) delete g.userData.reflectionOwner;
    const discarded = new Set<any>();
    if (interiorMesh) {
      for (const mesh of interiorMesh.children) {
        probeInfo.delete(mesh);
        discarded.add(mesh.geometry);
      }
      interiorMesh.parent?.remove(interiorMesh);
      interiorMesh = null;
    }
    for (const group of meshes) {
      for (const mesh of group.children) {
        probeInfo.delete(mesh);
        const geo = mesh.geometry;
        if (geo !== netBody) discarded.add(geo);
      }
      pivot.remove(group);
    }
    for (const geometry of discarded) geometry.dispose();
    for (const material of shaftMaterials) material.dispose();
    shaftMaterials.length = 0;
    probeSurfaces.length = 0;
    for (const list of [meshes, flatShadeFaces, glows, glowSamples, stickerMesh3d, tileMesh]) list.length = 0;
    const generated = new Map<string, any>();
    const generatedGlow = new Map<string, ReturnType<typeof makeStickerGlow>>();
    for (const c of P.pieces) {
      const g = new THREE.Group();
      pivot.add(g);
      meshes[c.id] = g;
      // The body and sticker outlines come from the piece's faces for every puzzle.
      const look = P.pieceLook;
      const faces = insetPieceFaces(c.faces, look);
      const grid = P.gridFaces;
      const key = JSON.stringify(faces.map(({ normal, vertices }) => [normal, vertices]));
      let geometry = generated.get(key);
      if (!geometry) {
        geometry = c.curved ? curvedBody(THREE, c.curved, look) : roundedPolyhedron(THREE, faces, look.radius, look.segments, look.cornerMesh);
        generated.set(key, geometry);
      }
      if (grid && c.id === 0) {
        body = geometry;
        const front = faces.find((f) => f.normal[2] === 1)!;
        plane = polygonSticker(THREE, front, look.radius, look.stickerInset, look.stickerRadius).geometry;
        reflectionBlankFaces = faces;
        reflectionBlankRadius = look.radius;
        copyLook!.body = body;
        copyLook!.plane = plane;
      }
      // Share the body buffers, with one geometry per piece for its reflection source ID.
      const surface = new THREE.BufferGeometry();
      surface.setIndex(geometry.index);
      for (const [name, attribute] of Object.entries(geometry.attributes)) surface.setAttribute(name, attribute);
      const bodyMesh = pieceBody(surface, grid);
      g.add(bodyMesh);
      registerProbeMesh(bodyMesh, c.id);
      const owner = reflections.add(g, bodyMesh, faces, look.radius);
      g.userData.reflectionOwner = owner;
      for (const [faceIndex, face] of faces.entries()) {
        if (!face.sticker) continue;
        const { index } = face.sticker;
        const sticker = pieceSticker(look, face, c.id, (id) => P.pieces[id].curved);
        registerProbeMesh(sticker, c.id, c.faces.find((f) => f.sticker?.index === index)!);
        g.add(sticker);
        reflections.sticker(owner, faceIndex, sticker);
        (stickerMesh3d[c.id] ??= [])[index] = sticker;
      }
      if (P.flatView) {
        // Flat-view faces: unlit, one per face, seen only by the flat view's cameras (layer 2),
        // in front of the piece's dark backing, which also hides deeper pieces.
        const occluder = copyLook!.flat.body(grid ? undefined : c.curved ? curvedBacking(THREE, c.curved, look) : roundedPolyhedron(THREE, insetFaces(c.faces, FLAT_BODY_INSET), 0, 1));
        registerProbeMesh(occluder, c.id);
        g.add(occluder);
        const tiles: FlatShadeFace[] = [];
        flatShadeFaces[c.id] = tiles;
        c.faces.forEach((face, d) => {
          const col = face.sticker?.color;
          const mat = col ? netMatFor(col) : netDarkMat;
          let m: any;
          if (c.curved) {
            if (!col) return; // the backing shows there
            const made = curvedTile(THREE, c.curved, face, look);
            m = copyLook!.flat.tile(slopeMatFor(col), made.geometry);
            m.position.copy(made.position);
            m.quaternion.copy(made.rotation);
            m.onBeforeRender = (_r: any, _s: any, cam: any, _g: any, drawn: any) => setSlope(c.id, cam, drawn);
          } else if (grid) {
            // Squares are placed by direction, so their edges line up with their shading's.
            m = copyLook!.flat.tile(mat);
            copyLook!.flat.place(m, d);
          } else {
            const made = polygonSticker(THREE, face, 0, FLAT_TILE_INSET, 0);
            m = copyLook!.flat.tile(mat, flatTileGeometry(made.geometry));
            m.position.copy(made.position);
            m.quaternion.copy(made.rotation);
          }
          registerProbeMesh(m, c.id, face);
          if (face.sticker) (tileMesh[c.id] ??= [])[face.sticker.index] = m;
          g.add(m);
          tiles.push({ mesh: m, d, curved: !!c.curved });
        });
      }
      // The flat view's glow: for every pair of adjacent faces (a, b), a soft glow
      // lying in face a's plane, starting at the shared edge and fading outward, in face b's
      // color. It is shown only when both faces are exposed, i.e. where face a steps down
      // to something deeper or to empty space.
      const list: StickerGlow[] = [];
      const samples: ExposureSample[] = [];
      const edges = glowEdges(c.faces);
      const faceKey = JSON.stringify(c.faces.map(({ normal, vertices }) => [normal, vertices]));
      for (const edge of edges) {
        const { a, b } = edge;
        // No glow for unstickered side faces: no glow at an edge means the face is black.
        const col = c.faces[b].sticker?.color;
        if (!col) continue;
        const mat = glowMatFor(col);
        const glowKey = `${faceKey}/${a}/${b}`;
        let geometry = generatedGlow.get(glowKey);
        if (!geometry) {
          geometry = makeStickerGlow(THREE, c.faces, edge, { depthInset: .5 - GLOW_DEPTH, startInset: .5 - GLOW_START, width: GLOW_WIDTH });
          generatedGlow.set(glowKey, geometry);
        }
        const m = glowMesh(mat, geometry);
        m.visible = false;
        g.add(m);
        samples.push(...glowEdgeSamples(c.faces, edge));
        list.push({ mesh: m, a, b, normal: c.faces[a].normal, stickerIndex: c.faces[b].sticker!.index, mat });
      }
      // The 3D view's glow: a light over each sticker, in the color its flat glow shows now,
      // so the step guide's grays and the editor's paint carry over.
      for (const face of faces) {
        if (!face.sticker) continue;
        const shaft = makeShaft(THREE, face, look.radius, look.stickerInset, look.stickerRadius);
        const material = makeShaftMaterial(THREE, shaft, shaftScene, shaftTuning);
        shaftMaterials.push(material);
        const m = new THREE.Mesh(shaft.geometry, material);
        m.layers.set(SHAFT_LAYER);
        m.renderOrder = 2;
        m.userData.stickerIndex = face.sticker.index;
        lightFrom(m, () => list);
        g.add(m);
      }
      glows[c.id] = list;
      glowSamples[c.id] = samples;
    }
    const interior = shownInterior();
    interiorShown = interior.faces;
    if (interiorShown.length) {
      interiorMesh = new THREE.Group();
      // A ball is a point-sized polyhedron expanded by its radius.
      const faces = interior.ball === undefined ? [...interiorShown] : ballFaces(1e-4);
      const radius = interior.ball ?? 0;
      const body = pieceBody(roundedPolyhedron(THREE, faces, radius, interior.ball === undefined ? 1 : P.interiorBallSteps ?? 10), false);
      interiorMesh.add(body);
      pivot.add(interiorMesh);
      registerProbeMesh(body, -1, null, interiorMesh);
      reflections.add(interiorMesh, body, faces, radius);
      if (P.flatView) {
        const backing = copyLook!.flat.body(roundedPolyhedron(THREE, faces, radius, 4));
        interiorMesh.add(backing);
        registerProbeMesh(backing, -1, null, interiorMesh);
      }
    }
  };

  // The piece surfaces share programs across colors and shapes. Use one body and one
  // sticker made by the drawing code so geometry attributes and shader hooks match.
  function* warmPuzzleShaders() {
    const view = camera.clone();
    const flat = new THREE.OrthographicCamera();
    flat.layers.set(NET_LAYER);
    flat.layers.enable(GLOWNET_LAYER);
    const puzzles = PUZZLES.filter((puzzle) => puzzle !== P).concat(P);
    const example = glows.find((list) => list?.length)![0];
    for (const puzzle of puzzles) {
      const grid = puzzle.gridFaces;
      const piece = puzzle.pieces.find((p) => p.faces.some((f) => f.sticker))!;
      const look = puzzle.pieceLook;
      const faces = insetPieceFaces(piece.faces, look);
      const face = faces.find((f) => f.sticker)!;
      const color = face.sticker!.color;
      const geometry = roundedPolyhedron(THREE, faces, look.radius, look.segments, look.cornerMesh);
      const mesh = pieceBody(geometry, grid);
      try {
        yield* compileShaderMesh(renderer, mesh, view, scene);
      } finally {
        geometry.dispose();
      }
      const sticker = pieceSticker(look, face, piece.id);
      try {
        yield* compileShaderMesh(renderer, sticker, view, scene);
      } finally {
        sticker.geometry.dispose();
      }
    }
    // Every sticker's light, on every puzzle, uses one program. Changing the puzzle disposes
    // the lights' materials, which would release it, so a material kept here holds it.
    if (!warmShaft) {
      const look = P.pieceLook;
      const face = insetPieceFaces(P.pieces.find((p) => p.faces.some((f) => f.sticker))!.faces, look).find((f) => f.sticker)!;
      const shaft = makeShaft(THREE, face, look.radius, look.stickerInset, look.stickerRadius);
      warmShaft = new THREE.Mesh(shaft.geometry, makeShaftMaterial(THREE, shaft, shaftScene, shaftTuning));
      warmShaft.layers.set(SHAFT_LAYER);
    }
    view.layers.enable(SHAFT_LAYER);
    yield* compileShaderMesh(renderer, warmShaft, view, scene);
    // The flat cameras share the unlit puzzle materials and glow layer.
    for (const puzzle of puzzles) {
      if (!puzzle.flatView) continue;
      const color = puzzle.pieces.flatMap((piece) => piece.faces).find((face) => face.sticker)!.sticker!.color;
      const r = flatRenderer();
      yield* compileShaderMesh(r, copyLook!.flat.body(), flat, scene);
      const tile = copyLook!.flat.tile(netMatFor(color));
      try {
        yield* compileShaderMesh(r, tile, flat, scene);
      } finally {
        tile.geometry.dispose();
      }
      if (puzzle.pieces.some((piece) => piece.curved)) {
        const slope = copyLook!.flat.tile(slopeMatFor(color));
        try {
          yield* compileShaderMesh(r, slope, flat, scene);
        } finally {
          slope.geometry.dispose();
        }
      }
      yield* compileShaderMesh(r, glowMesh(glowMatFor(color), example.mesh.geometry), flat, scene);
    }
  }

  buildPieceMeshes();
  applyGlowSettings();
  initNetAnimation();
  shaderWarmup = new ShaderWarmup(warmPuzzleShaders, () => drawCount.view > 0 && !drawRequested && !busy && !working && !drawingPointers.size && !renderer.getContext().isContextLost());
  bindOrbit(canvas);
  resize();
  window.addEventListener("resize", resize);
  // The phone layout sizes the view by the screen's height, which changes as Safari's bars come and go.
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => resize()).observe(renderer.domElement);
  syncMeshes(app.current);
  frame();
}

/** Match the lighting, geometry and output target of the pass that uses the program. */
function* compileShaderMesh(r: any, mesh: any, cam: any, targetScene: any, target: any = null) {
  if (!mesh.layers.test(cam.layers) || r.getContext().isContextLost()) return;
  const parallel = r.extensions.has("KHR_parallel_shader_compile");
  let programs: { getUniforms(): unknown }[] = [];
  const finish = () => {
    for (const program of programs) program.getUniforms();
  };
  yield () => {
    const saved = r.getRenderTarget();
    const before = r.info.programs.length;
    r.setRenderTarget(target);
    try {
      if (parallel) {
        const ready = r.compileAsync(mesh, cam, targetScene);
        programs = r.info.programs.slice(before);
        return ready;
      }
      r.compile(mesh, cam, targetScene);
      programs = r.info.programs.slice(before);
      finish();
    } finally {
      r.setRenderTarget(saved);
    }
  };
  // r186 defers link-status and uniform/attribute lookup to first use. Without the
  // extension, finish that work with the compile; otherwise wait for the link and the
  // next quiet slice so even shader setup stays out of turns and gestures.
  if (parallel && programs.length) yield finish;
}

function placeMesh(g: any, slot: number, ori: number) {
  const p = P.slotPos[slot];
  g.position.set(p[0], p[1], p[2]);
  const m = ROTATIONS[ori];
  const mat = new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  g.quaternion.setFromRotationMatrix(mat);
}

function syncMeshes(st: State) {
  requestDraw();
  showHold(st);
  const exposure = exposedRanges(st, glowSamples);
  for (let s = 0; s < P.numSlots; s++) {
    const id = st.occ[s];
    if (id < 0) continue;
    placeMesh(meshes[id], s, st.ori[s]);
    const o = st.ori[s];
    showGlow(glows[id], exposure[id]);
    if (st.puzzle.gridFaces) applyFlatShading(id, aoOn.flat ? DIRS.map((_, d) => gridNeighbors(st, s, o, d)) : null);
  }
}

/** Shows each sticker's glow along an edge where its two faces are exposed beside that edge. */
function showGlow(list: StickerGlow[], exposed: ExposureRange[][]) {
  const open = list.map((_, i) => {
    const ranges: ExposureRange[] = [];
    for (const [a, b] of exposed[i * 2]) for (const [c, d] of exposed[i * 2 + 1])
      if (Math.min(b, d) > Math.max(a, c) + 1e-7) ranges.push([Math.max(a, c), Math.min(b, d)]);
    return ranges;
  });
  for (let i = 0; i < list.length; i++) {
    const gl = list[i];
    gl.mesh.visible = open[i].length > 0;
    const inset = GLOW_EDGE_INSET / 2;
    gl.mesh.userData.glowRanges = limitGlowRanges(open[i].map(([a, b]) => [a <= 0 ? 0 : inset + a * (1 - GLOW_EDGE_INSET), b >= 1 ? 1 : inset + b * (1 - GLOW_EDGE_INSET)]));
    gl.mesh.material = gl.paint ?? gl.mat;
  }
}

/** Smoothstep easing of the blend across a face, so shading meets cleanly at face edges. */
const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Flat-view darkness cast on a face by the grid spots around the spot in front of it:
 * [the four diagonal spots in CORNER_SIGNS order, then the edge spots at -x, +x, -y, +y].
 * A filled edge spot is a neighbor standing nearer than the face along that edge; a
 * filled diagonal spot, one touching only that corner.
 */
function flatNeighbors(fill: (x: number, y: number, z: number) => number, f: readonly number[], ux: readonly number[], uy: readonly number[]): number[] {
  const at = (i: number, j: number) => fill(f[0] + i * ux[0] + j * uy[0], f[1] + i * ux[1] + j * uy[1], f[2] + i * ux[2] + j * uy[2]);
  return [
    ...CORNER_SIGNS.map(([sx, sy]) => FLAT_DIAG_DARK * at(sx, sy)),
    FLAT_EDGE_DARK * at(-1, 0),
    FLAT_EDGE_DARK * at(1, 0),
    FLAT_EDGE_DARK * at(0, -1),
    FLAT_EDGE_DARK * at(0, 1),
  ];
}

/** The front spot and in-plane axes of face d of the piece in `slot`, at rest. */
function restFrame(slot: number, ori: number, d: number) {
  const R = ROTATIONS[ori];
  const p = P.slotPos[slot];
  const n = matVec(R, DIRS[d]);
  return { front: [p[0] + n[0], p[1] + n[1], p[2] + n[2]], ux: matVec(R, FACE_AXES[d].ux), uy: matVec(R, FACE_AXES[d].uy) };
}

/** Flat-view neighbor darkness for face d of the piece in `slot` (see flatNeighbors). */
function gridNeighbors(st: State, slot: number, ori: number, d: number): number[] {
  const { front, ux, uy } = restFrame(slot, ori, d);
  return flatNeighbors((x, y, z) => (filledAt(st, [x, y, z]) ? 1 : 0), front, ux, uy);
}

/** The plane axes of each square face in the piece's frame. */
const FACE_AXES: { ux: Vec3; uy: Vec3 }[] = [];

interface FlatShadeFace {
  mesh: any;
  d: number; // face direction in the piece's own frame
  curved: boolean; // part of it can face a camera that the rest faces away from
  cur?: number[]; // neighbor darkness currently drawn
}
const flatShadeFaces: FlatShadeFace[][] = [];

function applyFlatShading(id: number, perFace: (number[] | null)[] | null) {
  for (const face of flatShadeFaces[id] ?? []) {
    const values = perFace === null ? FLAT_NONE : perFace[face.d];
    if (!values || face.cur?.every((v, i) => v === values[i])) continue;
    const { flatAoA: a, flatAoB: b, flatAoC: c } = face.mesh.geometry.attributes;
    for (let i = 0; i < 4; i++) {
      a.setXYZ(i, values[0], values[1], values[2]);
      b.setXYZ(i, values[3], values[4], values[5]);
      c.setXY(i, values[6], values[7]);
    }
    a.needsUpdate = b.needsUpdate = c.needsUpdate = true;
    face.cur = values;
  }
}

// The flat view shades a tile from its neighbors in the view: each neighbor standing
// nearer casts a band along the shared edge (or, touching only a corner, a patch in that
// corner) that is darkest at the edge and gone within FLAT_AO_RAMP of the tile. Where
// bands overlap the darker one wins, so a recess between two walls shows two bands with
// a clean middle, and two walls meeting at a corner make one even L.
const FLAT_AO_RAMP = 0.3;
const FLAT_EDGE_DARK = 0.45;
const FLAT_DIAG_DARK = 0.25;
const FLAT_NONE = [0, 0, 0, 0, 0, 0, 0, 0];
// The four corners of a face, as (x, y) signs in the plane's own coordinates.
const CORNER_SIGNS: [number, number][] = [
  [-1, 1],
  [1, 1],
  [-1, -1],
  [1, -1],
];
const AO_KEY = "xcube-lab-shading";
const aoOn = (() => {
  try {
    return { "3d": true, flat: true, ...JSON.parse(localStorage.getItem(AO_KEY) || "{}") } as { "3d": boolean; flat: boolean };
  } catch {
    return { "3d": true, flat: true };
  }
})();

function filledAt(st: State, p: Vec3): boolean {
  if (p[0] === 0 && p[1] === 0 && p[2] === 0) return true; // the solid center
  const s = P.slotAt(p);
  return s >= 0 && st.occ[s] >= 0;
}

/** How much of a band's darkness remains at distance t (0..1, fraction of the tile) from its edge. */
const flatFalloff = (t: number) => (t >= FLAT_AO_RAMP ? 0 : 1 - ease(t / FLAT_AO_RAMP));

/** Flat-view brightness at (x, y) (0..1 across the tile) from neighbor darkness `n` (see flatNeighbors). */
function flatBrightness(n: readonly number[], x: number, y: number) {
  const l = flatFalloff(x), r = flatFalloff(1 - x), b = flatFalloff(y), t = flatFalloff(1 - y);
  return 1 - Math.max(n[0] * l * t, n[1] * r * t, n[2] * l * b, n[3] * r * b, n[4] * l, n[5] * r, n[6] * b, n[7] * t);
}

/** A flat-view square's width, in a piece's frame. */
const FLAT_SQUARE = 1 - 2 * FLAT_TILE_INSET;

/** How far a polygon's dark backing in the flat view stops inside the piece's faces. */
const FLAT_BODY_INSET = 0.01;

/**
 * Gives a flat-view tile the attributes its material reads. A square's shading is worked out
 * for each pixel from the eight neighbor darkness values (see flatNeighbors) it carries, the
 * same at every corner, so it needs no vertices inside it (`shadeFlat`). Other tiles keep them
 * at zero: no puzzle with other faces has one standing nearer than another at rest.
 */
function flatTileGeometry(g: any) {
  const n = g.attributes.position.count;
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  g.setAttribute("flatAoA", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("flatAoB", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("flatAoC", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}

/**
 * Makes a material shade flat-view squares as `flatBrightness` does, pixel by pixel. On a
 * geometry without the darkness attributes they read as zero, which leaves it unshaded.
 */
function shadeFlat<T>(mat: T): T {
  const m = mat as any;
  if (m.userData.shadeFlat) return mat;
  m.userData.shadeFlat = true;
  m.customProgramCacheKey = () => "shadeFlat";
  m.onBeforeCompile = (sh: any) => {
    const decl = "varying vec3 vFlatAoA;\nvarying vec3 vFlatAoB;\nvarying vec2 vFlatAoC;\nvarying vec2 vFlatXY;\n";
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec3 flatAoA;\nattribute vec3 flatAoB;\nattribute vec2 flatAoC;\n${decl}`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\nvFlatAoA = flatAoA;\nvFlatAoB = flatAoB;\nvFlatAoC = flatAoC;\nvFlatXY = clamp(position.xy / ${FLAT_SQUARE.toFixed(4)} + 0.5, 0.0, 1.0);`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\n${decl}float flatFall(float t) { if (t >= ${FLAT_AO_RAMP.toFixed(4)}) return 0.0; float u = t / ${FLAT_AO_RAMP.toFixed(4)}; return 1.0 - u * u * (3.0 - 2.0 * u); }\n`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          float l = flatFall(vFlatXY.x), r = flatFall(1.0 - vFlatXY.x), b = flatFall(vFlatXY.y), t = flatFall(1.0 - vFlatXY.y);
          float dark = max(max(max(vFlatAoA.x * l * t, vFlatAoA.y * r * t), max(vFlatAoA.z * l * b, vFlatAoB.x * r * b)),
                           max(max(vFlatAoB.y * l, vFlatAoB.z * r), max(vFlatAoC.x * b, vFlatAoC.y * t)));
          diffuseColor.rgb *= 1.0 - dark;
        }`,
      );
  };
  return mat;
}

// A curved piece's tiles in the flat view. Seen straight on, a slope looks as flat as a face
// square to the view, so each piece gets darker from its nearest point to its farthest: an
// angle alone changes too little on a gentle slope to show, and a depth measured from the
// front of the puzzle leaves whatever is in a deep dip nearly black. A piece in a layer
// behind the front one also fades toward gray.
// The three values were tuned by eye by the owner.
/** Higher keeps a slope bright longer before it gets dark; its brightest and darkest shades stay the same. */
const SLOPE_GAMMA = 1.5;
/** How much darker a slope's far end is than its near end. */
const SLOPE_DARK = 0.52;
/** How far a piece one layer behind the front one fades toward gray; each layer further fades what is left as much again. */
const DEEP_FADE = 0.69;
/** A piece whose tiles go back this far gets the full darkness; one that goes back less gets less. */
const SLOPE_FULL = 0.4;

function makeSlopeMaterial(color: any) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: color }, nearest: { value: 0 }, farthest: { value: 0 }, darkness: { value: 0 }, fade: { value: 0 } },
    vertexShader: `
      varying float vHeight;
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        vHeight = seen.z + ${NET_CAMERA_DISTANCE.toFixed(1)}; // above the puzzle's center, toward the camera
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float nearest, farthest, darkness, fade;
      varying float vHeight;
      void main() {
        float along = clamp((vHeight - farthest) / max(nearest - farthest, 1e-4), 0.0, 1.0);
        float bright = 1.0 - darkness * (1.0 - pow(along, ${(1 / SLOPE_GAMMA).toFixed(4)}));
        gl_FragColor = vec4(mix(color * bright, vec3(0.5), fade), 1.0);
      }`,
  });
}

/**
 * A point counts toward its piece's nearest and farthest in full once its sticker faces the
 * camera by this much (a dot product: about 9 degrees), and less the nearer it is to edge-on,
 * so the shading doesn't jump as a sticker turns into sight, or flicker with rounding while
 * one is exactly edge-on.
 */
const SLOPE_FACING = 0.15;

/** A curved piece as a flat camera sees it: how near and far its tiles go where they face it, and how far toward gray its layer fades. */
function slopeOf(id: number, cam: any) {
  let nearest = -Infinity, farthest = Infinity;
  const m = new THREE.Matrix4();
  for (const { mesh } of flatShadeFaces[id]) {
    const e = m.multiplyMatrices(cam.matrixWorldInverse, mesh.matrixWorld).elements;
    const { position, normal } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const facing = e[2] * normal.getX(i) + e[6] * normal.getY(i) + e[10] * normal.getZ(i);
      if (facing <= 0) continue;
      const height = e[2] * position.getX(i) + e[6] * position.getY(i) + e[10] * position.getZ(i) + e[14] + NET_CAMERA_DISTANCE;
      // Edge-on, a point is moved past the whole piece, where it can't be its nearest or farthest.
      const held = facing < SLOPE_FACING ? 2 * (1 - ease(facing / SLOPE_FACING)) : 0;
      nearest = Math.max(nearest, height - held);
      farthest = Math.min(farthest, height + held);
    }
  }
  const center = new THREE.Vector3().setFromMatrixPosition(meshes[id].matrixWorld).applyMatrix4(cam.matrixWorldInverse).z + NET_CAMERA_DISTANCE;
  const behind = Math.max(0, Math.max(...P.slotPos.map((p) => Math.max(...p))) - center);
  // Evenly up to one layer back, so that rounding in a front piece's place fades nothing.
  return { nearest, farthest, fade: behind < 1 ? DEEP_FADE * behind : 1 - Math.pow(1 - DEEP_FADE, behind) };
}

/** Sets a curved piece's shading for the flat camera about to draw one of its tiles. */
function setSlope(id: number, cam: any, material: any) {
  const u = material.uniforms;
  if (!u?.nearest) return; // the probe draws tiles in plain colors
  const { nearest, farthest, fade } = slopeOf(id, cam);
  u.nearest.value = nearest;
  u.farthest.value = farthest;
  u.darkness.value = aoOn.flat && nearest > farthest ? SLOPE_DARK * Math.min(1, (nearest - farthest) / SLOPE_FULL) : 0;
  u.fade.value = aoOn.flat ? fade : 0;
  material.uniformsNeedUpdate = true;
}

// For Flat during a turn, a grid spot can be partly filled. Measure its distance
// from the nearest piece center in that piece's frame. At rest this matches the
// whole-cell calculation.

/** How "filled" a spot is, from its distance d to a piece center (cube-shaped distance). */
const fillAt = (d: number) => {
  if (d <= 0.35) return 1;
  if (d >= 0.75) return 0;
  const t = (0.75 - d) / 0.4;
  return t * t * (3 - 2 * t);
};

interface TurnPose {
  def: number;
  angle: number; // counterclockwise about the +axis of the move
  before: State; // the position before the turn
  complement?: boolean; // the other side of the cut is turning
}

/** Rotate a vector about a unit axis by an angle (radians, CCW). */
function rotAxis(axis: Vec3, c: number, s: number, v: number[]): number[] {
  const cardinal = cubeAxisIndex(axis);
  const [x, y, z] = v;
  if (cardinal === null) {
    const [a, b, d] = axis, projection = a*x + b*y + d*z;
    return [c*x + s*(b*z-d*y) + (1-c)*projection*a, c*y + s*(d*x-a*z) + (1-c)*projection*b, c*z + s*(a*y-b*x) + (1-c)*projection*d];
  }
  const axisIndex = cardinal;
  if (axisIndex === 0) return [x, c * y - s * z, s * y + c * z];
  if (axisIndex === 1) return [c * x + s * z, y, -s * x + c * z];
  return [c * x - s * y, s * x + c * y, z];
}

/** Recompute shading for the faces near a turning layer, from where pieces actually are. */
function shadeFlatDuringTurn(pose: TurnPose) {
  if (!aoOn.flat || !P.gridFaces) return;
  const d = P.moves[pose.def];
  const axis = d.axis;
  const along = (p: readonly number[]) => p.reduce((sum, v, i) => sum + v * axis[i], 0);
  const padding = axis.reduce((sum, v) => sum + Math.abs(v), 0);
  const c = Math.cos(pose.angle), sn = Math.sin(pose.angle);
  const st = pose.before;
  // Which pieces turn, and where their centers are right now.
  const isMovingId = new Uint8Array(P.pieces.length);
  const mx: number[] = [], my: number[] = [], mz: number[] = [];
  let lo = 9, hi = -9;
  for (let sl = 0; sl < P.numSlots; sl++) {
    if (d.slots.includes(sl) === !!pose.complement) continue;
    const pp = P.slotPos[sl];
    lo = Math.min(lo, along(pp) - padding);
    hi = Math.max(hi, along(pp) + padding);
    const id = st.occ[sl];
    if (id < 0) continue;
    isMovingId[id] = 1;
    const r = rotAxis(axis, c, sn, [pp[0], pp[1], pp[2]]);
    mx.push(r[0]);
    my.push(r[1]);
    mz.push(r[2]);
  }
  const nm = mx.length;
  const REACH2 = 0.75 * 0.75 * 3; // beyond this squared distance a piece can't fill the spot
  const staticAt = (x: number, y: number, z: number) => {
    if (x === 0 && y === 0 && z === 0) return true;
    const slot = P.slotAtXYZ(x, y, z);
    return slot >= 0 && st.occ[slot] >= 0 && !isMovingId[st.occ[slot]];
  };
  // Neighboring faces check many of the same spots: remember each spot's value this frame.
  const memo = new Map<number, number>();
  const filled = (qx: number, qy: number, qz: number) => {
    const key = ((Math.round(qx * 64) + 512) * 1024 + (Math.round(qy * 64) + 512)) * 1024 + (Math.round(qz * 64) + 512);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const v = filledUncached(qx, qy, qz);
    memo.set(key, v);
    return v;
  };
  const filledUncached = (qx: number, qy: number, qz: number) => {
    let best = 0;
    const x0 = Math.floor(qx + 1e-9), y0 = Math.floor(qy + 1e-9), z0 = Math.floor(qz + 1e-9);
    const x1 = Math.abs(qx - Math.round(qx)) < 1e-6 ? x0 : x0 + 1;
    const y1 = Math.abs(qy - Math.round(qy)) < 1e-6 ? y0 : y0 + 1;
    const z1 = Math.abs(qz - Math.round(qz)) < 1e-6 ? z0 : z0 + 1;
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++)
          if (staticAt(x, y, z)) {
            const f = fillAt(Math.max(Math.abs(qx - x), Math.abs(qy - y), Math.abs(qz - z)));
            if (f > best) best = f;
          }
    if (best >= 1) return 1;
    for (let i = 0; i < nm; i++) {
      const dx = qx - mx[i], dy = qy - my[i], dz = qz - mz[i];
      if (dx * dx + dy * dy + dz * dz > REACH2) continue;
      // Distance measured in the turning frame (undo the turn's rotation).
      const [ex, ey, ez] = rotAxis(axis, c, -sn, [dx, dy, dz]);
      const f = fillAt(Math.max(Math.abs(ex), Math.abs(ey), Math.abs(ez)));
      if (f > best) { best = f; if (best >= 1) return 1; }
    }
    return best;
  };
  for (let slot = 0; slot < P.numSlots; slot++) {
    const id = st.occ[slot];
    if (id < 0) continue;
    const p = P.slotPos[slot];
    if (along(p) < lo || along(p) > hi) continue;
    const moving = isMovingId[id] === 1;
    const R = ROTATIONS[st.ori[slot]];
    const center = moving ? rotAxis(axis, c, sn, [p[0], p[1], p[2]]) : [p[0], p[1], p[2]];
    const tf = (v: Vec3) => {
      const g = matVec(R, v);
      return moving ? rotAxis(axis, c, sn, [g[0], g[1], g[2]]) : [g[0], g[1], g[2]];
    };
    const perFlat: (number[] | null)[] = [];
    for (let fd = 0; fd < 6; fd++) {
      const n = tf(DIRS[fd]), ux = tf(FACE_AXES[fd].ux), uy = tf(FACE_AXES[fd].uy);
      const fx = center[0] + n[0], fy = center[1] + n[1], fz = center[2] + n[2];
      // A face covered by a piece that isn't moving can't be seen: leave it.
      if (!moving && staticAt(fx, fy, fz)) {
        perFlat.push(null);
        continue;
      }
      const f = [fx, fy, fz];
      perFlat.push(flatNeighbors(filled, f, ux, uy));
    }
    applyFlatShading(id, perFlat);
  }
}

/** Shading for a layer part-way through a turn. The flat view draws no glow while a layer turns. */
function drawDuringTurn(pose: TurnPose) {
  if (P.flatView) shadeFlatDuringTurn(pose);
}

/** Largest change live shading makes to a puzzle at rest, over every turnable layer (should be ~0). */
function shadeRestError() {
  let worst = 0;
  for (let def = 0; def < P.moves.length; def++) {
    if (P.moves[def].kind === "rotation") continue;
    const before = new Map<FlatShadeFace, number[]>();
    for (const list of flatShadeFaces) for (const f of list ?? []) if (f.cur) before.set(f, f.cur);
    shadeFlatDuringTurn({ def, angle: 0, before: app.current });
    for (const [f, v] of before) for (let i = 0; i < v.length; i++) worst = Math.max(worst, Math.abs(v[i] - f.cur![i]));
    syncMeshes(app.current);
  }
  return worst;
}

function applyShadingSettings() {
  if (edit) drawEdit(); // the edited position, with its paint
  else syncMeshes(app.current);
  try {
    localStorage.setItem(AO_KEY, JSON.stringify(aoOn));
  } catch {
    /* storage unavailable */
  }
}

// ------------------------------------------------------------------ glow

const GLOWNET_LAYER = 4;
const SHAFT_LAYER = 13; // the light, the 3D view's glow
const shaftMaterials: any[] = [];
let warmShaft: any; // holds the lights' program across puzzle changes (warmPuzzleShaders)
// The pieces' depth as the 3D view draws them, drawn just before the shafts that read it.
let shaftDepth: any = null;
let shaftDepthOnly: any = null;
/** The light's settings, shared by every shaft's material as uniforms. */
const shaftTuning = Object.fromEntries(Object.entries(SHAFT_TUNING_DEFAULTS).map(([name, value]) => [name, { value }])) as unknown as ShaftTuning;
const shaftScene: { sceneDepth: { value: any }; sceneSize: { value: any } } = { sceneDepth: { value: null }, sceneSize: { value: null } };
const HALO_LAYER = 5; // the editor's highlight in the 3D view
const FLAT_HALO_LAYER = 6; // ... and in the flat view: 6 + the face's index in PuzzleDef.flatView (a direction on a grid), one layer per face
const HALO_ARROW_LAYER = 12; // the arrow to haloed pieces behind the puzzle, 3D view only
const BODY_RADIUS = 0.07; // rounding of piece edges
// A sticker's glow lies just below the face's surface (GLOW_DEPTH) and starts under the
// piece (GLOW_START), so the piece hides its inner part and the glow appears to
// come from right under the piece's edge from any viewing angle, with no gap.
const GLOW_DEPTH = 0.47;
const GLOW_START = 0.36;
const GLOW_WIDTH = 0.56;
const GLOW_TAPER = 0.22; // fraction of the glow's length over which a closed end fades out
const MAX_GLOW_RANGES = 8;
/**
 * The flat view's glow across an edge, measured from the 3D view's light seen edge-on (the Front view of a solved X-Cube, the
 * right extension's stickers): its opacity, flat to FROM pieces past the sticker's face
 * and gone by TO, in between a smoothstep (a straight line fitted five times worse).
 */
const FLAT_LIGHT = { strength: 0.7, from: 0.1, to: 0.35 };
/** The texture every glow material reads (one uniform, shared): FLAT_LIGHT's ramp. */
const glowMap: { value: any } = { value: null };
const FLAT_GLOW_FADE_MS = 100;
const flatGlowOpacity = { value: 1 };
let flatGlowFade = { from: 1, to: 1, start: 0 };

/** Keep shader uniforms bounded, joining the smallest covered gaps if necessary. */
function limitGlowRanges(ranges: ExposureRange[]): ExposureRange[] {
  if (ranges.length <= MAX_GLOW_RANGES) return ranges;
  const out = ranges.slice().sort((a, b) => a[0] - b[0]);
  while (out.length > MAX_GLOW_RANGES) {
    let best = 0;
    for (let i = 1; i < out.length - 1; i++) if (out[i + 1][0] - out[i][1] < out[best + 1][0] - out[best][1]) best = i;
    out.splice(best, 2, [out[best][0], out[best + 1][1]]);
  }
  return out;
}

/** Materials are shared by color; give each sticker glow its own uncovered ranges at draw time. */
function setGlowRanges(mesh: any, material: any) {
  const uniforms = material.uniforms;
  if (!uniforms?.glowRangeCount) return;
  const ranges: ExposureRange[] = mesh.userData.glowRanges ?? [];
  const full = ranges.length === 1 && ranges[0][0] <= 0 && ranges[0][1] >= 1;
  const count = full ? 0 : ranges.length;
  if (!count && uniforms.glowRangeCount.value === 0) return;
  uniforms.glowRangeCount.value = count;
  if (!full) ranges.forEach(([lo, hi], i) => uniforms.glowRanges.value[i].set(lo, hi));
  material.uniformsNeedUpdate = true;
}
/** A sticker's glow along one edge in the flat view: faces a (its plane) and b (its color), and its material. */
type StickerGlow = { mesh: any; a: number; b: number; normal: Vec3; stickerIndex: number; mat: any; paint?: any };
const glows: StickerGlow[][] = [];
const glowSamples: ExposureSample[][] = [];
const GLOW_KEY = "xcube-lab-glow";
const glowOn = (() => {
  try {
    return { "3d": true, flat: true, ...JSON.parse(localStorage.getItem(GLOW_KEY) || "{}") } as { "3d": boolean; flat: boolean };
  } catch {
    return { "3d": true, flat: true };
  }
})();

/**
 * Glow material. The glow lies in face A's plane and carries face B's normal in
 * glowSide. The edge is a depth discontinuity only when
 * face B points away from the viewer or is edge-on; if you can see face B, the surface
 * just bends there and there is nothing to mark. So the glow fades out as face B turns
 * toward the camera. For the flat view's orthographic cameras, face B is exactly
 * edge-on, so the glow shows fully. It fades out along its length at each end:
 * the flat view sees only one side of a piece's corner.
 */
function makeGlowMaterial(color: any) {
  return new THREE.ShaderMaterial({
    uniforms: { map: glowMap, color: { value: color }, flatGlowOpacity,
      glowRangeCount: { value: 0 }, glowRanges: { value: Array.from({ length: MAX_GLOW_RANGES }, () => new THREE.Vector2()) } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec3 glowSide;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vec3 sideDir = normalize(mat3(modelMatrix) * glowSide);
        // Direction toward the viewer: constant for orthographic cameras.
        vec3 toViewer = projectionMatrix[3][3] == 1.0
          ? normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]))
          : normalize(cameraPosition - world.xyz);
        float facing = dot(sideDir, toViewer); // > 0: the side face is visible
        vFade = 1.0 - smoothstep(0.0, 0.2, facing);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform vec3 color;
      uniform float flatGlowOpacity;
      uniform int glowRangeCount;
      uniform vec2 glowRanges[${MAX_GLOW_RANGES}];
      varying vec2 vUv;
      varying float vFade;
      void main() {
        float lo = smoothstep(0.0, ${GLOW_TAPER}, vUv.x);
        float hi = smoothstep(0.0, ${GLOW_TAPER}, 1.0 - vUv.x);
        float coverage = glowRangeCount == 0 ? 1.0 : 0.0;
        for (int i = 0; i < ${MAX_GLOW_RANGES}; i++) {
          if (i < glowRangeCount) {
            vec2 r = glowRanges[i];
            float enter = r.x <= 0.0001 ? 1.0 : smoothstep(r.x, r.x + 0.025, vUv.x);
            float leave = r.y >= 0.9999 ? 1.0 : 1.0 - smoothstep(r.y - 0.025, r.y, vUv.x);
            coverage = max(coverage, enter * leave);
          }
        }
        float a = texture2D(map, vUv).a * vFade * min(lo, hi) * coverage * flatGlowOpacity;
        if (a < 0.003) discard;
        gl_FragColor = vec4(color, a);
      }`,
  });
}

/** FLAT_LIGHT's ramp across a sticker's glow: opaque at the bottom of the image (its edge under the sticker) to clear at the top. */
function makeFlatLightTexture() {
  const H = 64;
  const c = document.createElement("canvas");
  c.width = 1;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(1, H);
  const { strength, from, to } = FLAT_LIGHT;
  for (let y = 0; y < H; y++) {
    // The glow starts GLOW_START inside the piece's face and is GLOW_WIDTH wide; d is how far
    // past the face of the sticker it shows.
    const d = (1 - y / (H - 1)) * GLOW_WIDTH - (0.5 - GLOW_START);
    const t = Math.min(1, Math.max(0, (d - from) / (to - from)));
    img.data[y * 4] = img.data[y * 4 + 1] = img.data[y * 4 + 2] = 255;
    img.data[y * 4 + 3] = Math.round(strength * (1 - t * t * (3 - 2 * t)) * 255);
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

/** Whether the 3D view draws glow: the placement editor keeps its own switch. */
function glow3dOn() {
  return edit?.placement?.glow ?? glowOn["3d"];
}

/** The lights standing on a piece's stickers: its group's children on the light's layer. */
const lightsOf = (root: any): any[] => root.children.filter((m: any) => m.layers.isEnabled(SHAFT_LAYER));

/**
 * Gives a sticker's light the color its flat glow shows now, so the step guide's grays and
 * the editor's paint carry over: `stickerGlows` gives the glow of the piece the light stands on
 * (a placement copy's own). A material shared by a piece and its copies is set again for
 * each.
 */
function lightFrom(mesh: any, stickerGlows: () => StickerGlow[] | undefined) {
  const material = mesh.material, index = mesh.userData.stickerIndex;
  mesh.onBeforeRender = () => {
    const glow = stickerGlows()?.find((gl) => gl.stickerIndex === index)?.mesh.material;
    const shown = !!glow?.visible && !!glow.uniforms?.color;
    material.uniforms.strength.value = shown ? 1 : 0;
    if (shown) material.uniforms.color.value.copy(glow.uniforms.color.value);
    material.uniformsNeedUpdate = true;
  };
}

function applyGlowSettings() {
  const draft = edit?.placement;
  const enabled3d = glow3dOn();
  ($("glow") as HTMLInputElement).checked = draft ? enabled3d : enabled3d && glowOn.flat;
  camera.layers.set(0);
  camera.layers.enable(HALO_LAYER);
  camera.layers.enable(HALO_ARROW_LAYER);
  if (enabled3d) camera.layers.enable(SHAFT_LAYER);
  for (const nc of netCams) {
    nc.cam.layers.set(NET_LAYER);
    nc.cam.layers.enable(nc.layer);
    if (glowOn.flat && P.flatView?.glow !== false) nc.cam.layers.enable(GLOWNET_LAYER);
  }
  if (draft) return;
  try {
    localStorage.setItem(GLOW_KEY, JSON.stringify(glowOn));
  } catch {
    /* storage unavailable */
  }
}

const SCENE_HEIGHT_KEY = "xcube-lab-scene-height";
const MIN_SCENE_HEIGHT = 140;

/** The height the person dragged the 3D view to, before it is fitted to the screen; null for the layout's own. */
let sceneHeightWanted: number | null = null;

/**
 * Sets the 3D view's height in CSS pixels, or with null puts back the layout's own. It is
 * kept within the screen, with 80 pixels below it for a finger to scroll the page by (the
 * view itself takes every touch), and fitted again when the screen changes size, so a
 * phone turned on its side keeps its grip in reach and turned back gets the height again.
 * While it is set, a phone's page may scroll to the controls it pushes down.
 */
function setSceneHeight(px: number | null) {
  const scene = $("scene");
  sceneHeightWanted = px;
  document.documentElement.classList.toggle("scene-sized", px != null);
  if (px == null) scene.style.removeProperty("height");
  else scene.style.setProperty("height", `${Math.round(Math.max(MIN_SCENE_HEIGHT, Math.min(innerHeight - 80, px)))}px`, "important");
  // Resized now, before the next frame draws: resized after it, by the ResizeObserver, the
  // view's drawing was cleared before it was painted, and it flashed while dragged.
  if (renderer) resize();
}

/**
 * While the 3D view is dragged taller, the panels may run off the bottom of the screen, and
 * a swipe on a panel scrolls only the panel (on an iPad it never went on to scroll the page,
 * so the bottom of the Debug panel couldn't be reached). So a touch on the panels or the
 * tabs (once the finger lifts, so the page doesn't move under it), or a tab picked, scrolls the page to show the panels whole, as far as their top
 * allows.
 */
function revealPanels() {
  if (WIDE.matches || !document.documentElement.classList.contains("scene-sized")) return;
  const r = $("stack-col").getBoundingClientRect();
  const by = Math.min(r.bottom - innerHeight, r.top);
  if (by > 1) window.scrollBy({ top: by, behavior: reduceMotionView() ? "auto" : "smooth" });
}

/**
 * The grip on the 3D view's bottom edge: dragging it sets the view's height, kept on the
 * device; a double tap puts back the layout's own height.
 */
function setupSceneResize() {
  const grip = $("scene-size");
  try {
    const kept = Number(localStorage.getItem(SCENE_HEIGHT_KEY));
    if (kept > 0) setSceneHeight(kept);
  } catch {
    /* storage unavailable */
  }
  const keep = (px: number | null) => {
    try {
      if (px == null) localStorage.removeItem(SCENE_HEIGHT_KEY);
      else localStorage.setItem(SCENE_HEIGHT_KEY, String(px));
    } catch {
      /* storage unavailable */
    }
  };
  let drag: { id: number; y: number; h: number } | null = null;
  let lastTap = 0;
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    // The timing audit draws at the default height throughout.
    if (auditing) return;
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer the browser no longer tracks */
    }
    drag = { id: e.pointerId, y: e.clientY, h: $("scene").getBoundingClientRect().height };
    grip.classList.add("dragging");
  });
  grip.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    setSceneHeight(drag.h + e.clientY - drag.y);
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = Math.abs(e.clientY - drag.y) > 4;
    drag = null;
    grip.classList.remove("dragging");
    if (moved) {
      keep($("scene").getBoundingClientRect().height);
      lastTap = 0;
    } else if (e.type === "pointerup" && e.timeStamp - lastTap < 350) {
      setSceneHeight(null);
      keep(null);
      lastTap = 0;
    } else if (e.type === "pointerup") lastTap = e.timeStamp;
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  window.addEventListener("resize", () => {
    if (sceneHeightWanted != null && !drag) setSceneHeight(sceneHeightWanted);
  });
}

function resize() {
  requestDraw();
  const canvas = renderer.domElement as HTMLCanvasElement;
  const w = canvas.clientWidth || 300;
  const h = canvas.clientHeight || 300;
  // Setting a canvas's size clears it, even to the size it has: done between a frame's
  // drawing and its paint, the view showed empty for a frame.
  const buffer = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (buffer.x !== Math.floor(w * renderer.getPixelRatio()) || buffer.y !== Math.floor(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // A sphere around the solved pieces fits in every orientation. The 20 CSS pixels
  // are the largest glow reach measured across the puzzles at phone size; the glow
  // differs between polygonal and square stickers. Labels have no reserved band.
  const radius = puzzleReach(P);
  const halfHeight = h / 2;
  const focal = halfHeight / Math.tan((camera.fov * Math.PI) / 360);
  const halfAngle = Math.atan((Math.min(w, h) / 2 - 20) / focal);
  camera.position.set(0, 0, radius / Math.sin(halfAngle));
  // Projections used before the next frame need the fitted camera's inverse now.
  camera.updateMatrixWorld();
}

// Edge labels: which face of the puzzle points up, down, left, right and at you.
const COMPASS_FACES = ["R", "L", "U", "D", "F", "B"];

/**
 * The edge labels spell out their faces' names ("Back" for B) once the puzzle has gone
 * untouched for COMPASS_QUIET_MS, and go back to letters only at the next touch on the
 * puzzle (the 3D view): a turn played, a view turned or a tap elsewhere on the page
 * leaves them as they are, so they don't flip back and forth while someone follows a solve.
 */
const COMPASS_QUIET_MS = 2500;
let compassSpelled = false;
/** Until when the labels' words are unfolding or folding (CSS), so the labels are placed each frame meanwhile. */
let compassFoldUntil = 0;
const COMPASS_FOLD_MS = 400;
let compassQuiet: ReturnType<typeof setTimeout> | undefined;
function compassStir() {
  if (compassSpelled) {
    compassSpelled = false;
    document.querySelector(".compass")?.classList.remove("spelled");
    compassFoldUntil = performance.now() + COMPASS_FOLD_MS + 50;
  }
  clearTimeout(compassQuiet);
  compassQuiet = setTimeout(() => {
    compassSpelled = true;
    document.querySelector(".compass")?.classList.add("spelled");
    compassFoldUntil = performance.now() + COMPASS_FOLD_MS + 50;
  }, COMPASS_QUIET_MS);
}
let compassKey = "";
function buildCompass() {
  const compass = $("compass");
  compass.hidden = !P.edgeLabels;
  compass.replaceChildren(...(P.edgeLabels ?? []).map((_, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cmp";
    button.id = `compass-${i}`;
    button.dataset.labelIndex = String(i);
    return button;
  }));
  compassKey = "";
}
/** Label scale for an axis pointing straight away from you and straight at you. */
const COMPASS_MIN = 0.85, COMPASS_MAX = 1.5;
/** An axis whose projection is shorter than this (sine of its angle from the line of sight) shows head-on: a dot or a cross, not an arrow. */
/**
 * An edge label's arrow, drawn as a flat arrow lying along the face's axis and seen in
 * perspective (`COMPASS_EYE` arrow units away), so an axis tipped toward the viewer has
 * its head wider than its tail, and one tipped away the reverse: the in-or-out part of the
 * axis shows, not just its length on screen. (ux, uy): the axis's direction on screen, a
 * unit vector, y down; len: how much of the arrow's length shows on screen; z: the axis's
 * part toward the viewer.
 */
const COMPASS_ARROW: [number, number][] = [[-11, -3.6], [1, -3.6], [1, -8.5], [12, 0], [1, 8.5], [1, 3.6], [-11, 3.6]];
const COMPASS_COLOR_ARROW: [number, number][] = [[-10, -6], [0, -6], [0, -9], [12, 0], [0, 9], [0, 6], [-10, 6]];
const COMPASS_EYE = 30;
function compassArrowPath(ux: number, uy: number, len: number, z: number, points = COMPASS_ARROW): string {
  return (
    points.map(([t, w], i) => {
      const k = COMPASS_EYE / (COMPASS_EYE - z * t);
      const x = (ux * len * t - uy * w) * k, y = (uy * len * t + ux * w) * k;
      return `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(" ") + "Z"
  );
}

/** Equal slices about the indicator's middle, starting with a slice centered on screen up. */
function compassSectorPath(index: number, count: number): string {
  const radius = 40, half = Math.PI / count;
  const at = (angle: number) => `${(radius * Math.sin(angle)).toFixed(2)},${(-radius * Math.cos(angle)).toFixed(2)}`;
  const start = 2 * Math.PI * index / count - half;
  const end = start + 2 * Math.PI / count;
  return `M0,0 L${at(start)} A${radius},${radius} 0 0 1 ${at(end)} Z`;
}

/** Match the sectors to the stickers' screen directions, even when one sticker faces the camera. */
function compassSectorAngle(normals: any[]): number {
  if (normals.length === 2) {
    const first = normals[0].clone().sub(normals[1]);
    return (Math.atan2(first.x, first.y) * 180) / Math.PI;
  }
  let x = 0, y = 0;
  normals.forEach((normal, i) => {
    const angle = 2 * Math.PI * i / normals.length;
    x += normal.x * Math.cos(angle) - normal.y * Math.sin(angle);
    y += normal.x * Math.sin(angle) + normal.y * Math.cos(angle);
  });
  return (Math.atan2(x, y) * 180) / Math.PI;
}
/**
 * The angle on screen (radians, y down) of an edge label's arrow. A line along the face's
 * axis through the middle of the puzzle projects to the line the label sits on, so a label
 * that stays there points along it (`dx`, `dy`). One slid along the edge to clear another
 * label or a corner button is off that line: a line parallel to the axis under it runs
 * toward the same vanishing point from elsewhere, at another angle. The arrow takes the
 * turn between the two, the axis's direction on screen at a point under each spot, in the
 * plane through the puzzle's middle facing the camera (`focal`, the camera's focal length in
 * CSS pixels): (f dx + sx dz, -f dy + sy dz) for a point sx, sy from the middle. Only the
 * turn is used, so an arrow beyond the vanishing point (a face tipped well away) doesn't flip.
 */
function compassArrowAngle(it: { x0: number; y0: number; dir: any; dx: number; dy: number }, x: number, y: number, ox: number, oy: number, focal: number): number {
  const base = Math.atan2(it.dy, it.dx);
  if (Math.abs(x - it.x0) < 0.5 && Math.abs(y - it.y0) < 0.5) return base;
  const at = (x: number, y: number) => [focal * it.dir.x + (x - ox) * it.dir.z, -focal * it.dir.y + (y - oy) * it.dir.z];
  const [ax, ay] = at(it.x0, it.y0), [bx, by] = at(x, y);
  if (Math.hypot(ax, ay) < 0.05 * focal || Math.hypot(bx, by) < 0.05 * focal) return base; // too near the vanishing point to tell
  let turn = Math.atan2(by, bx) - Math.atan2(ay, ax);
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  return base + turn;
}
/**
 * Where a label's arrow sits from the label's middle, in the label's own unscaled pixels:
 * measured from the label as drawn, undoing the scale it is drawn at.
 */
function compassArrowOffset(el: HTMLElement): [number, number] {
  const svg = el.firstElementChild as SVGElement | null;
  if (!svg) return [0, 0];
  const s = Number(/scale\(([\d.]+)\)/.exec(el.style.transform)?.[1] ?? 1) || 1;
  const a = svg.getBoundingClientRect(), b = el.getBoundingClientRect();
  return [(a.left + a.width / 2 - (b.left + b.width / 2)) / s, (a.top + a.height / 2 - (b.top + b.height / 2)) / s];
}
const COMPASS_HEAD_ON = 0.26; // about 15 degrees from straight at you or away
/**
 * Edge labels that move with the cube: each face's label sits where that face's axis
 * (its outward normal from the center), as seen on screen, meets the edge of the 3D
 * view. Axes pointing toward you get a solid label, axes pointing away a dimmer one;
 * an axis pointing almost straight at you (or away) projects to almost nothing, so its
 * label fades out. Each label's arrow points along its axis on screen, shortened as the
 * axis turns toward or away from you. Multi-color slices turn with their point or center;
 * nearly head-on it is a dot in a disc (toward you) or a cross (away), as on a diagram.
 */
function updateCompass() {
  if (!P.edgeLabels) return;
  const labels = P.edgeLabels;
  const canvas = renderer.domElement as HTMLCanvasElement;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  // Center assignments can change in the draft while the turn list is idle.
  const draft = edit?.placement;
  const key = draft
    ? `${P.id}|edit|${P.landmarkDirs.map((_, landmarkIndex) => matchedCenter(draft, landmarkIndex)).join()}|${shownOver}`
    : `${P.id}|${app.cursor}|${app.baseLabel}|${app.history.length}|${shownOver}`;
  const refreshText = key !== compassKey;
  compassKey = key;
  const toScreenXY = (v: any) => {
    const p = v.clone().project(camera);
    return [((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h];
  };
  const [ox, oy] = toScreenXY(new THREE.Vector3(0, 0, 0));
  // Work out each label's spot on the edge, then place the most visible first and slide
  // any label that would cover an already placed one along its edge.
  const items: { el: HTMLElement; x: number; y: number; x0: number; y0: number; dir: any; dx: number; dy: number; inPlane: number; vis: number; away: boolean; vertical: boolean; hw: number; hh: number; scale: number; z: number }[] = [];
  // The camera's focal length in CSS pixels, for the arrows' perspective (compassArrowAngle).
  const focal = camera.zoom * h / 2 / Math.tan((camera.fov * Math.PI) / 360);
  for (const [d, item] of labels.entries()) {
    const el = document.getElementById(`compass-${d}`);
    if (!el) continue;
    const state = draft?.position ?? app.current;
    const axis = P.landmarkColors === "two-color";
    const landmarkIndex = landmarkIndexForDirection(P, item.direction);
    const [a, b] = landmarkIndex < 0 ? [] : shownCenterColors(app.current, landmarkIndex);
    const colors = lostHidesColors() ? undefined : (item.colorsAt?.(state) ?? item.colors) as Color[] | undefined;
    const rawSectors = item.kind === "point" ? colors ?? [] : b ? [a, b] : [];
    const sectorColors = rawSectors.slice() as Color[];
    if (sectorColors.length >= 2) {
      const anchor = sectorColors.reduce((best, color, i) => P.colors.indexOf(color) < P.colors.indexOf(sectorColors[best]) ? i : best, 0);
      sectorColors.push(...sectorColors.splice(0, anchor));
    }
    const multi = sectorColors.length === 2 || sectorColors.length === 3;
    const name = item.kind === "letter" ? item.view.label : item.kind === "point"
      ? (shownOver ? item.overWord : item.word) ?? item.letter ?? "" : "";
    const presentationKey = `${name}|${a ?? ""}|${b ?? ""}|${colors?.join("") ?? ""}|${sectorColors.join("")}|${!!draft}`;
    if (refreshText || el.dataset.presentationKey !== presentationKey) {
      el.dataset.presentationKey = presentationKey;
      const fill = item.kind === "point" ? (colors?.[0] ? colorCss(colors[0]) : "transparent") : a ? colorCss(a) : draft ? "var(--muted)" : "transparent";
      const sectors = multi
        ? `<defs><clipPath id="compass-shape-${d}" clipPathUnits="userSpaceOnUse"><path class="cmp-clip-arrow"/><circle class="cmp-clip-disc" r="8"/></clipPath></defs><g class="cmp-sector-clip" clip-path="url(#compass-shape-${d})"><g class="cmp-sectors">${sectorColors.map((color, i) => `<path d="${compassSectorPath(i, sectorColors.length)}" fill="${colorCss(color)}"/>`).join("")}</g></g>`
        : "";
      const word = item.kind === "color" ? "" : `<span class="cmp-word"><span class="cmp-key">${name[0]}</span><span class="cmp-rest">${name.slice(1)}</span></span>`;
      el.innerHTML = `<svg class="cmp-dir" viewBox="-13 -13 26 26" aria-hidden="true" style="color:${fill}">${sectors}<path class="cmp-arrow"${multi ? ' fill="none"' : ""}/><g class="cmp-toward"><circle r="8"${multi ? ' fill="none"' : ""}/><circle class="cmp-mark" r="2.6"/></g><g class="cmp-away"><circle r="8"${multi ? ' fill="none"' : ""}/><path class="cmp-mark" d="M-4.5,-4.5 L4.5,4.5 M4.5,-4.5 L-4.5,4.5"/></g></svg>${word}`;
      const letter = item.kind === "point" ? name[0] : item.letter;
      if (item.kind === "point") {
        el.querySelector(".cmp-key")!.textContent = letter ?? "";
        el.setAttribute("aria-label", `Look at the ${letter} vertex${colors ? `, ${colors.map(c => COLOR_NAME[c]).join(", ")}` : ""}`);
      } else if (item.kind === "color") el.setAttribute("aria-label", `Look at the ${a ? COLOR_NAME[a] : "unknown"} face`);
      else {
        const look = axis ? `Look along the ${name[0]} axis` : `Look at the ${name[0]} face`;
        const center = axis && a && b ? `, ${COLOR_NAME[a]} and ${COLOR_NAME[b]} ${P.landmarkNoun}`
          : draft && !a ? `, ${P.landmarkNoun} still needs matching` : "";
        el.setAttribute("aria-label", look + center);
      }
    }
    const dir = new THREE.Vector3(...item.direction).normalize().applyQuaternion(pivot.quaternion); // world
    if (multi) {
      const slot = item.colorSlotAt?.(state) ?? (landmarkIndex < 0 ? undefined : state.puzzle.landmark(state, landmarkIndex)?.slot);
      const piece = slot === undefined ? undefined : state.puzzle.pieces[state.occ[slot]];
      const mesh = !draft && piece ? meshes[piece.id] : undefined;
      const meshTurn = turning() ? mesh?.getWorldQuaternion(new THREE.Quaternion()) : undefined;
      const normals = sectorColors.map(color => {
        const normal = piece?.faces.find(face => face.sticker?.color === color)?.normal;
        if (!normal) return null;
        return meshTurn ? new THREE.Vector3(...normal).applyQuaternion(meshTurn)
          : new THREE.Vector3(...matVec(ROTATIONS[state.ori[slot!]], normal)).applyQuaternion(pivot.quaternion);
      }).filter((normal): normal is any => !!normal);
      if (normals.length === sectorColors.length) {
        const angle = compassSectorAngle(normals);
        el.querySelector<SVGElement>(".cmp-sectors")?.setAttribute("transform", `rotate(${angle.toFixed(2)})`);
      }
    }
    const [tx, ty] = toScreenXY(dir.clone().multiplyScalar(3));
    let dx = tx - ox, dy = ty - oy;
    const len = Math.hypot(dx, dy);
    const inPlane = Math.sqrt(Math.max(0, 1 - dir.z * dir.z)); // 1 when the axis lies in the screen plane
    // Every label shows, head-on ones too (their dot or cross says which way the face points).
    // Exactly head-on its direction on screen is undefined; use the left edge when
    // the zoom reset occupies the bottom-left corner.
    // The order labels are placed in, so the first stay where their axes meet the edge and
    // later ones slide clear: faces toward the viewer, then faces away, each the most in the
    // screen's plane first; head-on labels (a dot or a cross, no direction to keep) last.
    const vis = inPlane < COMPASS_HEAD_ON ? inPlane - 2 : dir.z > 0 ? inPlane + 1 : inPlane;
    if (len >= 1e-3) {
      dx /= len;
      dy /= len;
    } else [dx, dy] = $("zoom-reset").hidden ? [-0.8, 0.6] : [-1, 0];
    // On the left or right edge the word goes under the arrow (the label is narrower); on the top or bottom, beside it.
    el.classList.toggle("stack", (dx ? w / 2 / Math.abs(dx) : Infinity) < (dy ? h / 2 / Math.abs(dy) : Infinity));
    const svg = el.firstElementChild as SVGElement | null;
    if (svg) {
      const headOn = inPlane < COMPASS_HEAD_ON;
      const arrow = svg.querySelector<SVGElement>(".cmp-arrow")!;
      arrow.style.display = headOn ? "none" : "";
      const clipArrow = svg.querySelector<SVGElement>(".cmp-clip-arrow");
      if (clipArrow) clipArrow.style.display = headOn ? "none" : "";
      const clipDisc = svg.querySelector<SVGElement>(".cmp-clip-disc");
      if (clipDisc) clipDisc.style.display = headOn ? "" : "none";
      svg.querySelector<SVGElement>(".cmp-toward")!.style.display = headOn && dir.z > 0 ? "" : "none";
      svg.querySelector<SVGElement>(".cmp-away")!.style.display = headOn && dir.z <= 0 ? "" : "none";
    }
    // Foreshortened: a label on an axis toward you is drawn larger, one away from you
    // smaller (no smaller than COMPASS_MIN, so it stays legible).
    const scale = COMPASS_MIN + ((COMPASS_MAX - COMPASS_MIN) * (dir.z + 1)) / 2;
    const hw = (el.offsetWidth * scale) / 2 + 6, hh = (el.offsetHeight * scale) / 2 + 6;
    const t = Math.min(dx ? (w / 2 - hw) / Math.abs(dx) : Infinity, dy ? (h / 2 - hh) / Math.abs(dy) : Infinity);
    const x = w / 2 + dx * (isFinite(t) ? t : 0), y = h / 2 + dy * (isFinite(t) ? t : 0);
    const vertical = Math.abs(Math.abs(x - w / 2) - (w / 2 - hw)) < 1; // on the left or right edge
    items.push({ el, x, y, x0: x, y0: y, dir, dx, dy, inPlane, vis, away: dir.z < 0, vertical, hw: hw - 4, hh: hh - 4, scale, z: dir.z });
  }
  items.sort((a, b) => b.vis - a.vis);
  // The buttons in the view's corners are in place first, so a label slides clear of them.
  const placed: { x: number; y: number; hw: number; hh: number }[] = [];
  const cr = canvas.getBoundingClientRect();
  for (const el of document.querySelectorAll<HTMLElement>(".stage > .corner:not([hidden])")) {
    const r = el.getBoundingClientRect();
    if (r.width) placed.push({ x: r.left - cr.left + r.width / 2, y: r.top - cr.top + r.height / 2, hw: r.width / 2, hh: r.height / 2 });
  }
  for (const it of items) {
    {
      // Slide along this label's edge to the nearest spot clear of every label and corner
      // button placed so far: just before or just after one of them. The nearest keeps it on
      // its own side of a label in its way, which keeps opposite faces' labels apart.
      const clamp = (x: number, y: number): [number, number] => [Math.min(w - it.hw, Math.max(it.hw, x)), Math.min(h - it.hh, Math.max(it.hh, y))];
      const clear = ([x, y]: [number, number]) => !placed.some((o) => Math.abs(o.x - x) < o.hw + it.hw && Math.abs(o.y - y) < o.hh + it.hh);
      const spots: [number, number][] = [clamp(it.x, it.y)];
      for (const o of placed)
        for (const side of [-1, 1])
          spots.push(it.vertical ? clamp(it.x, o.y + side * (o.hh + it.hh + 2)) : clamp(o.x + side * (o.hw + it.hw + 2), it.y));
      let best: [number, number] | null = null;
      for (const p of spots) if (clear(p) && (!best || Math.hypot(p[0] - it.x0, p[1] - it.y0) < Math.hypot(best[0] - it.x0, best[1] - it.y0))) best = p;
      // If this edge fills up, use the nearest clear spot on another edge.
      if (!best) {
        for (let x = it.hw; x <= w - it.hw; x += 2) {
          for (const p of [[x, it.hh], [x, h - it.hh]] as [number, number][])
            if (clear(p) && (!best || Math.hypot(p[0] - it.x0, p[1] - it.y0) < Math.hypot(best[0] - it.x0, best[1] - it.y0))) best = p;
        }
        for (let y = it.hh; y <= h - it.hh; y += 2) {
          for (const p of [[it.hw, y], [w - it.hw, y]] as [number, number][])
            if (clear(p) && (!best || Math.hypot(p[0] - it.x0, p[1] - it.y0) < Math.hypot(best[0] - it.x0, best[1] - it.y0))) best = p;
        }
      }
      [it.x, it.y] = best ?? spots[0];
      placed.push(it);
    }
    // The arrow, drawn now that the label is where it stays: in perspective, a slid label's
    // arrow follows the face's axis as it runs under the label, not as it leaves the middle.
    // Its angle is taken where the arrow itself is, off the label's middle (above the word,
    // or beside it), since near a vanishing point the axis's direction on screen turns fast.
    const arrow = it.el.querySelector<SVGElement>(".cmp-arrow");
    if (arrow && it.inPlane >= COMPASS_HEAD_ON) {
      const [lx, ly] = compassArrowOffset(it.el);
      const a = compassArrowAngle(it, it.x + lx * it.scale, it.y + ly * it.scale, ox, oy, focal);
      const path = compassArrowPath(Math.cos(a), Math.sin(a), Math.max(0.35, it.inPlane), it.dir.z,
        it.el.querySelector(".cmp-clip-arrow") ? COMPASS_COLOR_ARROW : COMPASS_ARROW);
      arrow.setAttribute("d", path);
      it.el.querySelector<SVGElement>(".cmp-clip-arrow")?.setAttribute("d", path);
      arrow.dataset.angle = ((a * 180) / Math.PI).toFixed(1);
    }
    it.el.style.transform = `translate(${it.x}px, ${it.y}px) translate(-50%, -50%) scale(${it.scale.toFixed(3)})`;
    it.el.dataset.axisSpot = `${Math.round(it.x0)},${Math.round(it.y0)}`; // where its axis meets the edge, for the browser tests
    it.el.style.zIndex = String(Math.round((it.z + 1) * 10)); // nearer labels over farther ones
    it.el.style.opacity = it.away ? "0.6" : "1";
    it.el.style.pointerEvents = "auto";
    it.el.classList.toggle("away", it.away);
  }
  // The estimated widths above choose the edge. Check the rendered rectangles as well:
  // font and transform rounding can differ between engines, especially near a corner.
  const occupied = [...document.querySelectorAll<HTMLElement>(".stage > .corner:not([hidden])")]
    .map(el => el.getBoundingClientRect());
  const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  for (const it of items) {
    let box = it.el.getBoundingClientRect();
    if (occupied.some(other => overlaps(box, other))) {
      const at = (x: number, y: number): DOMRect => ({
        left: box.left + x - it.x, right: box.right + x - it.x,
        top: box.top + y - it.y, bottom: box.bottom + y - it.y,
      }) as DOMRect;
      const halfW = box.width / 2 + 3, halfH = box.height / 2 + 3;
      let best: [number, number] | null = null;
      const consider = (x: number, y: number) => {
        const candidate = at(x, y);
        if (occupied.some(other => overlaps(candidate, other))) return;
        if (!best || Math.hypot(x - it.x0, y - it.y0) < Math.hypot(best[0] - it.x0, best[1] - it.y0)) best = [x, y];
      };
      for (let x = halfW; x <= w - halfW; x += 2) { consider(x, halfH); consider(x, h - halfH); }
      for (let y = halfH; y <= h - halfH; y += 2) { consider(halfW, y); consider(w - halfW, y); }
      const chosen = best as [number, number] | null;
      if (chosen) {
        [it.x, it.y] = chosen;
        it.el.style.transform = `translate(${it.x}px, ${it.y}px) translate(-50%, -50%) scale(${it.scale.toFixed(3)})`;
        box = it.el.getBoundingClientRect();
        const arrow = it.el.querySelector<SVGElement>(".cmp-arrow");
        if (arrow && it.inPlane >= COMPASS_HEAD_ON) {
          const [lx, ly] = compassArrowOffset(it.el);
          const angle = compassArrowAngle(it, it.x + lx * it.scale, it.y + ly * it.scale, ox, oy, focal);
          const path = compassArrowPath(Math.cos(angle), Math.sin(angle), Math.max(0.35, it.inPlane), it.dir.z,
            it.el.querySelector(".cmp-clip-arrow") ? COMPASS_COLOR_ARROW : COMPASS_ARROW);
          arrow.setAttribute("d", path);
          it.el.querySelector<SVGElement>(".cmp-clip-arrow")?.setAttribute("d", path);
          arrow.dataset.angle = ((angle * 180) / Math.PI).toFixed(1);
        }
      }
    }
    occupied.push(box);
  }
}

/** The landmark's colors in the order used to name it. */
function centerColors(st: State, landmarkIndex: number): Color[] {
  return st.puzzle.landmark(st, landmarkIndex)?.colors ?? [];
}

function matchedCenter(draft: PlacementDraft, landmarkIndex: number): number | undefined {
  const s = draft.position.puzzle.landmark(draft.position, landmarkIndex)?.slot;
  return s !== undefined && draft.matched.has(s) ? draft.position.occ[s] : undefined;
}

/**
 * Whether the colors of the sides and vertices are kept off the hold line and the pills:
 * during Lost? on a puzzle whose hold the person tells only by stickers (a Pyraminx, whose
 * faces show no color of their own until its centers are solved), until it shows the
 * puzzle found. They would be the colors of Lost?'s best guess so far, which may not be
 * the person's puzzle, or not held as they hold it.
 */
function lostHidesColors(): boolean {
  return !!lost && !holdByCenters(P) && lost.phase !== "confirm" && lost.phase !== "giveup";
}

/** Only confirmed centers can name an axis while choosing placements. */
function shownCenterColors(st: State, landmarkIndex: number): Color[] {
  if (lostHidesColors()) return [];
  const draft = edit?.placement;
  if (draft && matchedCenter(draft, landmarkIndex) === undefined) return [];
  return centerColors(draft?.position ?? st, landmarkIndex);
}

function renderHold(st: State) {
  $("hold").style.visibility = lostHidesColors() ? "hidden" : "";
  const centerName = (landmarkIndex: number) => shownCenterColors(st, landmarkIndex).map((c) => COLOR_NAME[c]).join(" and ") || "?";
  const directions = heldGrip(st.over).directions;
  setHtml($("hold-sides"), directions.map(({ direction, word }, i) => `<span>${centerName(direction)} ${word}${i < directions.length - 1 ? "," : ""}</span>`).join(" "));
}

let view3dSection: HTMLElement | null = null;
/** Wide screens show the panels in a column (and sections collapse); phones, a carousel. */
const WIDE = window.matchMedia("(min-width: 900px)");

/**
 * The views are drawn only when something in them may have changed: while something moves
 * (a turn, a settle, a gesture, a view turning, the guide's flying pieces, the halo's
 * arrow), when the view's orientation or size changes, and after `requestDraw`, which the
 * functions that change what is shown call, as does every input event (a backstop). At
 * rest nothing is drawn, which spares a phone's battery.
 */
let drawRequested = true;
/** What asked for the next frame first (a caller from the stack), for the probe's drawLog. */
let drawRequestedBy = "start";
function requestDraw(event?: unknown) {
  if (!drawRequested)
    drawRequestedBy = event instanceof Event ? `${event.type} event` : typeof event === "string" ? event : (new Error().stack?.split("\n").slice(2, 4).map((l) => l.trim()).join(" < ") || "?");
  drawRequested = true;
  shaderWarmup?.defer();
}
/** Why each of the last frames of the 3D view was drawn, for the drawing test's messages. */
const drawLog: string[] = [];
let drawnViewKey = "";
let arrowWasShown = false;
for (const type of ["pointerdown", "pointerup", "pointercancel", "click", "keydown", "input", "change", "wheel", "touchstart", "touchend"]) {
  document.addEventListener(type, requestDraw, { capture: true, passive: true });
}
document.addEventListener("pointermove", (e) => (e.buttons || e.pointerType === "touch") && requestDraw(), { capture: true, passive: true });
document.addEventListener("pointerdown", (e) => drawingPointers.add(e.pointerId), true);
for (const type of ["pointerup", "pointercancel"] as const) {
  window.addEventListener(type, (e) => drawingPointers.delete(e.pointerId), true);
}
window.addEventListener("blur", () => drawingPointers.clear());
// Pointer activity is tracked in bindOrbit, including pointers captured by the stage.
document.getElementById("scene")?.addEventListener("wheel", compassStir, { passive: true });
// A slow draw can skip the end of the fold window. Place the labels at their final size
// (a frame that places them draws nothing else).
document.querySelector<HTMLElement>(".compass")?.addEventListener("transitionend", (e) => {
  if (e.propertyName === "max-width") compassFoldUntil = Math.max(compassFoldUntil, performance.now() + 50);
});
compassStir(); // the first quiet spell starts with the page
for (const type of ["resize", "pageshow", "focus"]) window.addEventListener(type, requestDraw);
document.addEventListener("visibilitychange", requestDraw);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => refreshPageColors());

/** Draw the occupied volume with the same settings in the view and probe. */
function drawPuzzleView(cam: any) {
  if (aoOn["3d"]) prepareVolumePieces().update(pivot, true);
  else volumeOcclusion.update(pivot, false);
  puzzleReflections.update(pivot, renderer);
  // With Land in place, a piece fading as the step's copies leave or land on it is drawn
  // by its stand-in instead (the flat view still shows it).
  const faded = guideArrows?.visible && guideArrows.userData.fades ? guideArrows.userData.fades.map((f: any) => meshes[f.piece]).filter((m: any) => m?.userData.guideFaded && m.visible) : [];
  for (const m of faded) m.visible = false;
  try {
    if (glow3dOn() && cam.layers.isEnabled(SHAFT_LAYER)) drawShaftDepth(cam);
    renderer.render(scene, cam);
  } finally {
    for (const m of faded) m.visible = true;
  }
}

/**
 * Draws the pieces' depth, as `cam` sees them, at the size of the image being drawn, for
 * the shafts to end each line of sight at the nearest piece. Glass boxes and rings over
 * the puzzle are left out: the light shows through them.
 */
function drawShaftDepth(cam: any) {
  const target = renderer.getRenderTarget();
  const size = target ? new THREE.Vector2(target.width, target.height) : renderer.getDrawingBufferSize(new THREE.Vector2());
  shaftDepth ??= new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1) });
  if (shaftDepth.width !== size.x || shaftDepth.height !== size.y) shaftDepth.setSize(size.x, size.y);
  shaftDepthOnly ??= new THREE.MeshBasicMaterial({ colorWrite: false });
  const mask = cam.layers.mask, shadows = renderer.shadowMap.autoUpdate;
  const shown: [any, boolean][] = [];
  for (const g of [...ghosts, ...hintGhosts, ...markRings.map((r) => r.view)]) if (g) (shown.push([g, g.visible]), (g.visible = false));
  try {
    renderer.shadowMap.autoUpdate = false;
    cam.layers.set(0);
    renderer.setRenderTarget(shaftDepth);
    renderer.clear();
    scene.overrideMaterial = shaftDepthOnly;
    renderer.render(scene, cam);
  } finally {
    scene.overrideMaterial = null;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.setRenderTarget(target);
    cam.layers.mask = mask;
    for (const [o, v] of shown.reverse()) o.visible = v;
  }
  shaftScene.sceneDepth.value = shaftDepth.depthTexture;
  shaftScene.sceneSize.value = size;
}

/**
 * The Debug panel's FPS switch, there for good: a readout over the 3D view of its frame rate
 * while drawing and its longest wait between frames, each colored good, questionable, slow or bad
 * (frame-rate.ts). Counting and the readout run only while it is on.
 */
const frameRate = new FrameRate();
let fpsTimer = 0;
const fpsShown = tunable("debug.fps", { label: "FPS", group: "Drawing", default: false,
  help: "Shows over the 3D view how fast it draws while something moves: frames a second and the longest wait between two. Green is good, yellow questionable, orange slow, red bad. It reads Idle when nothing moves.",
  onChange: (on) => showFps(on) });
function showFps(on: boolean) {
  const out = $("fps");
  out.hidden = !on;
  clearInterval(fpsTimer);
  if (!on) return;
  const update = () => {
    out.replaceChildren(...frameRateLines(frameRate.reading(performance.now())).map(({ text, rating }) => {
      const line = document.createElement("span");
      line.textContent = text;
      if (rating) line.dataset.rating = rating;
      return line;
    }));
  };
  update();
  fpsTimer = window.setInterval(update, 250);
}

// Lower the backing resolution during zoomed-in motion, then restore it at rest.
const fasterMotionSpec = {
  label: "Faster motion", group: "Drawing", default: true,
  help: "Lower the 3D view's resolution while the puzzle moves close up, then restore it at rest.",
  onChange: (enabled: boolean) => setMotionResolution(enabled),
};
const fasterMotion = tunable("debug.fasterMotion", fasterMotionSpec);
let fasterMotionOn = fasterMotion.value;
/** Off by default: with one ray, a reflection's edge is sharp and follows the film's bumps, so it looks blotchy. */
const oneRay = tunable("debug.oneRay", {
  label: "Simpler reflections in motion", group: "Drawing", default: false,
  help: "Reflect other pieces in the stickers with one ray instead of five while anything moves. Faster but blotchy.",
  onChange: (enabled: boolean) => {
    puzzleReflections?.setQuality({ oneRay: enabled });
    requestDraw();
  },
});
let lastViewMotion = -Infinity;
let viewWasMoving = false;

function setMotionResolution(enabled: boolean) {
  fasterMotionOn = enabled;
  lastViewMotion = -Infinity;
  viewWasMoving = false;
  const full = Math.min(window.devicePixelRatio || 1, 2);
  if (!enabled && renderer.getPixelRatio() !== full) renderer.setPixelRatio(full);
  requestDraw();
}

function puzzleIsMoving() {
  return !!(tween || zoomTween || ((anim || queue.length) && pausedAt === null) || settle || live || shapeAnim);
}

/**
 * The Debug panel's timing audit (timing-audit.ts says what it measures): run on a phone or
 * a tablet, it times the drawing there, for a developer to read from its Copy results. Each
 * puzzle is timed from the same position, view and zoom on every device, with the 3D view at
 * the layout's own height, so audits on one device can be compared; afterwards the puzzle, its
 * position and turns, the view and its height, the switches, the resolution and the turn speed
 * are put back as they were.
 */
let lastAudit: TimingAudit | null = null;
/** Times of the frames drawn while the audit's motion plays, or null. */
let auditDrawn: number[] | null = null;
let auditing = false;
/** The Display switches the audit turns off one at a time: the switch's id and its name. */
const AUDIT_EFFECTS: [string, string][] = [
  ["local-reflections", "Reflections"], ["shade", "Shading"], ["glow", "Glow"],
  ["shadows", "Shadows"], ["gloss", "Gloss"], ["bump-map", "Bump map"],
];
/** The effects worth timing in motion each: the costly ones. */
const AUDIT_MOTION_EFFECTS = new Set(["local-reflections", "shade", "glow"]);
/** Inner and face turns only, which every puzzle can make from any position. */
/** Each puzzle starts from the same scramble of its own turns on every run and every device. */
const AUDIT_SEED = 20261226;
const AUDIT_SCRAMBLE_TURNS = 17;
/** About the zoom a person turns the puzzle at on a tablet, where Faster motion lowers the resolution. */
const AUDIT_ZOOM = 1.5;
/** How far the view rocks each way, about its vertical axis. */
const AUDIT_ROCK = 0.5;
const AUDIT_RATIOS = [1.5, 1.25, 1];
interface AuditPlan {
  puzzles: readonly PuzzleDef[];
  /** Whole frames timed for each setting, after AUDIT_WARM_FRAMES not timed. */
  frames: number;
  /** Quarter turns, and sweeps of the view, for each setting timed in motion. */
  turns: number;
  rocks: number;
  /** A quarter turn's time, and a sweep's. */
  ms: number;
}
const AUDIT_PLAN: AuditPlan = { puzzles: PUZZLES, frames: 9, turns: 4, rocks: 4, ms: 400 };
const AUDIT_WARM_FRAMES = 2, AUDIT_BATCH = 3;
/** Reflections in part, to tell their costs apart: what the shader leaves out or does less of. */
const AUDIT_REFLECTION_PARTS: [string, Parameters<typeof puzzleReflections.setVariant>[0]][] = [
  ["Sticker reflections only", { plastic: false }],
  ["Plastic reflections only", { stickers: false }],
];
const auditPixel = new Uint8Array(4);
const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

/** Waits for the GPU to finish what it was given: reading a pixel back waits for the drawing. */
function waitForGpu(r: any) {
  const gl = r.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, auditPixel);
}

/**
 * The renderers auditDraw has given work since auditSync last waited for them. The 3D and flat
 * views draw in separate WebGL contexts, so waiting for one leaves the other's work unfinished.
 */
const auditDrawnBy = new Set<any>();
/** How many times auditSync has waited for each view's renderer, for the tests. */
const auditSyncs = { "3d": 0, flat: 0 };

/** Waits for every renderer auditDraw has drawn with since the last wait. */
function auditSync() {
  for (const r of auditDrawnBy) {
    waitForGpu(r);
    auditSyncs[r === renderer ? "3d" : "flat"]++;
  }
  auditDrawnBy.clear();
}

function auditSwitch(id: string): HTMLInputElement | null {
  const input = document.getElementById(id) as HTMLInputElement | null;
  return input && !input.closest<HTMLElement>("label")?.hidden ? input : null;
}

function setAuditSwitch(id: string, on: boolean) {
  const input = auditSwitch(id);
  if (input && input.checked !== on) input.click();
}

/**
 * Draws one frame as a turning frame is drawn. Given `parts`, it waits for the GPU after each
 * part and adds the part's time in ms to it.
 */
function auditDraw(parts?: Record<string, number[]>) {
  volumeOcclusion.invalidate();
  puzzleReflections.invalidate();
  renderer.shadowMap.needsUpdate = true;
  prepareEnvironment?.();
  let t = performance.now();
  const part = (name: string) => {
    if (!parts) return;
    waitForGpu(renderer);
    const now = performance.now();
    (parts[name] ??= []).push(now - t);
    t = now;
  };
  if (aoOn["3d"]) prepareVolumePieces().update(pivot, true);
  else volumeOcclusion.update(pivot, false);
  part("shadingUpdate");
  puzzleReflections.update(pivot, renderer);
  part("reflectionUpdate");
  if (glow3dOn() && camera.layers.isEnabled(SHAFT_LAYER)) drawShaftDepth(camera);
  part("glowDepth");
  renderer.render(scene, camera);
  auditDrawnBy.add(renderer);
  part("draw");
  if (netOnScreen && P.flatView) {
    renderNetAnimation();
    if (netRenderer) auditDrawnBy.add(netRenderer);
    if (parts && netRenderer) waitForGpu(netRenderer);
    part("flat");
  }
}

/** Draws frames that aren't timed, so materials a switch changed are ready before timing. */
async function auditWarm() {
  for (let i = 0; i < AUDIT_WARM_FRAMES; i++) {
    auditDraw();
    await nextFrame();
  }
}

/** Each part's time, over frames drawn one at a time. */
async function auditParts(plan: AuditPlan) {
  await auditWarm();
  const parts: Record<string, number[]> = {};
  for (let i = 0; i < plan.frames; i++) {
    auditSync();
    auditDraw(parts);
    await nextFrame();
  }
  requestDraw();
  return Object.fromEntries(Object.entries(parts).map(([part, times]) => [part, spread(times)]));
}

/**
 * A whole frame's time: frames drawn AUDIT_BATCH at a time back to back, the GPU waited for
 * once after each batch. A phone's GPU slows its clock while it waits between single frames,
 * which made a light frame time as slow as a heavy one; kept busy, it runs as it does while
 * the puzzle moves.
 */
async function auditFrames(plan: AuditPlan) {
  await auditWarm();
  const times: number[] = [];
  const ratios = new Set<number>();
  for (let i = 0; i < plan.frames; i++) {
    auditSync();
    ratios.add(renderer.getPixelRatio());
    const start = performance.now();
    for (let k = 0; k < AUDIT_BATCH; k++) auditDraw();
    auditSync();
    times.push((performance.now() - start) / AUDIT_BATCH);
    await nextFrame();
  }
  requestDraw();
  // The pixel ratio every batch was drawn at; null if it changed part-way.
  return { frame: spread(times), ratio: ratios.size === 1 ? [...ratios][0] : null };
}

/** The frames frame() draws while `play` sets something moving, until it stops. */
async function auditMotion(play: () => void, moving: () => boolean) {
  await auditWarm();
  requestDraw();
  await nextFrame();
  auditDrawn = [];
  play();
  requestDraw();
  while (moving()) await nextFrame();
  await nextFrame();
  const times = auditDrawn;
  auditDrawn = null;
  // Back to back, with no rest between: every gap is a frame, however long.
  return frameGaps(times, Infinity);
}

/** Quarter turns of R that put each piece back when done, so the turns and the position stay. */
function auditTurns(plan: AuditPlan) {
  return auditMotion(() => {
    const turn = parseAlg("R", app.current.puzzle)[0];
    for (let i = 0; i < plan.turns; i++) queue.push({ turn, forward: true, from: app.current });
  }, () => !!(anim || queue.length));
}

/** Screen-vertical sweeps for the drawing audit, starting and ending at Home. */
function auditRocking(plan: AuditPlan) {
  const home = new THREE.Quaternion(...P.views.home);
  const turned = (angle: number) => new THREE.Quaternion().setFromAxisAngle(SCREEN_UP, angle).multiply(home);
  const sweeps = Array.from({ length: plan.rocks }, (_, i) => turned(i % 2 ? -AUDIT_ROCK : AUDIT_ROCK)).concat(home);
  let next = 0;
  // A sweep that ends starts the next one in the same frame, so the view never rests.
  const sweep = () => {
    tween = { from: pivot.quaternion.clone(), to: sweeps[next++], start: performance.now(), ms: next === 1 || next === sweeps.length ? plan.ms / 2 : plan.ms };
  };
  return auditMotion(sweep, () => {
    if (!tween && next < sweeps.length) sweep();
    return !!tween;
  });
}

/** The steps the audit takes for a puzzle, to say how far along it is. */
function auditSteps(on: string[], full: number) {
  const ratios = AUDIT_RATIOS.filter((r) => r < full).length;
  const motions = 1 + on.filter((id) => AUDIT_MOTION_EFFECTS.has(id)).length + 1 + (full > 1 ? 1 : 0);
  return 1 + on.length + (on.includes("local-reflections") ? AUDIT_REFLECTION_PARTS.length + 2 : 0) + 1 + ratios + 2 * motions;
}

async function runTimingAudit(plan: AuditPlan = AUDIT_PLAN) {
  const status = $("audit-status"), button = $("audit-run") as HTMLButtonElement;
  if (auditing) return;
  if (anim || queue.length || pausedAt !== null) {
    status.textContent = "Wait for the turns to finish, then run it.";
    return;
  }
  if (edit || lost || solving) {
    status.textContent = `${edit ? "Finish editing" : lost ? "Finish Lost?" : "Stop solving"} first, then run it.`;
    return;
  }
  auditing = true;
  button.disabled = true;
  ($("audit-copy") as HTMLButtonElement).disabled = true;
  $("audit-text").hidden = true;
  const began = performance.now();
  const full = Math.min(window.devicePixelRatio || 1, 2);
  const effects = Object.fromEntries(AUDIT_EFFECTS.flatMap(([id]) => {
    const input = auditSwitch(id);
    return input ? [[id, input.checked]] : [];
  })) as Record<string, boolean>;
  const fasterMotionWas = fasterMotion.value, speedWas = speedMs, variantWas = puzzleReflections.currentVariant;
  const motionHeldWas = reflectionMotionHeld, oneRayWas = oneRay.value;
  // The height kept on the device stays, for a reload while it runs.
  const heightWas = sceneHeightWanted, scrollWas = window.scrollY;
  // What to put back: the position, turns and view as debug info has them, the other
  // puzzles' positions, and the start's label (debug info has no label).
  const was = debugInfo(), sessionsWas = new Map(puzzleSessions), labelWas = app.baseLabel;
  // A reload or a republish while it runs picks up from before it, not from its scramble.
  auditSession = { json: sessionWorthKeeping() ? was : null };
  const total = plan.puzzles.reduce((n, p) => n + auditSteps(AUDIT_EFFECTS.map(([id]) => id).filter((id) => effects[id]), full), 0);
  let step = 0;
  const say = async (what: string) => {
    status.textContent = `Timing ${++step} of ${total}: ${what}…`;
    await nextFrame();
  };
  const atRatio = (ratio: number) => {
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  };
  const gl = renderer.getContext();
  const debugInfoExt = gl.getExtension("WEBGL_debug_renderer_info");
  const audit: TimingAudit = {
    lab: "x-cube timing 5",
    at: new Date().toISOString(),
    device: {
      agent: navigator.userAgent, touch: navigator.maxTouchPoints ?? 0, width: window.innerWidth, height: window.innerHeight, ratio: full,
      gpu: debugInfoExt ? String(gl.getParameter(debugInfoExt.UNMASKED_RENDERER_WEBGL)) : null,
    },
    effects, fasterMotion: fasterMotionWas, oneRay: oneRayWas, msPerTurn: plan.ms, puzzles: [], seconds: 0,
  };
  let failed: unknown = null;
  try {
    if (heightWas != null) setSceneHeight(null);
    speedMs = plan.ms;
    for (const puzzle of plan.puzzles) {
      const position = State.solved(puzzle);
      randomTurns(position, AUDIT_SCRAMBLE_TURNS, seededRandom(AUDIT_SEED));
      setBase(position, "Timing audit");
      tween = zoomTween = null;
      pivot.quaternion.set(...P.views.home);
      setViewZoom(AUDIT_ZOOM);
      // The first drawing of a puzzle prepares its materials: frame() draws it, under the busy notice.
      while (busy) await nextFrame();
      // Whole frames are timed at the resolution each row asks for: Faster motion would put
      // full resolution back between them. The motion rows run with it as the person has it.
      setTunable("debug.fasterMotion", false);
      atRatio(full);
      const on = AUDIT_EFFECTS.filter(([id]) => auditSwitch(id)?.checked);
      const setAll = (value: boolean) => { for (const [id] of on) setAuditSwitch(id, value); };
      const name = puzzle.name;
      const result: PuzzleAudit = {
        puzzle: name,
        position: encodeState(position),
        view: { width: renderer.domElement.clientWidth, height: renderer.domElement.clientHeight, ratio: full, zoom: camera.zoom },
        flatShown: netOnScreen && !!puzzle.flatView,
        parts: {}, frames: [], motion: [],
      };
      audit.puzzles.push(result);
      // Frames are timed as drawn at rest, and in motion only where a row says so.
      holdReflectionMotion(false);
      await say(`${name}, each part of a frame`);
      result.parts = await auditParts(plan);
      if (effects["local-reflections"]) result.reflectionLists = Object.fromEntries(Object.entries(puzzleReflections.lists).map(([k, v]) => [k, Math.round(v * 10) / 10])) as PuzzleAudit["reflectionLists"];
      result.frames.push({ label: "As set", ...await auditFrames(plan) });
      if (effects["local-reflections"]) {
        holdReflectionMotion(true);
        for (const one of [false, true]) {
          const label = one ? "In motion, one ray" : "In motion, five rays";
          await say(`${name}, drawn as ${label.toLowerCase()}`);
          setTunable("debug.oneRay", one);
          result.frames.push({ label, ...await auditFrames(plan) });
        }
        setTunable("debug.oneRay", oneRayWas);
        holdReflectionMotion(false);
      }
      for (const [id, effect] of on) {
        await say(`${name}, ${effect} off`);
        setAuditSwitch(id, false);
        result.frames.push({ label: `${effect} off`, ...await auditFrames(plan) });
        setAuditSwitch(id, true);
        if (id !== "local-reflections") continue;
        for (const [label, variant] of AUDIT_REFLECTION_PARTS) {
          await say(`${name}, ${label.toLowerCase()}`);
          puzzleReflections.setVariant(variant);
          result.frames.push({ label, ...await auditFrames(plan) });
          puzzleReflections.setVariant(variantWas);
        }
      }
      await say(`${name}, every effect off`);
      setAll(false);
      result.frames.push({ label: "Every effect off", ...await auditFrames(plan) });
      setAll(true);
      for (const ratio of AUDIT_RATIOS.filter((r) => r < full)) {
        await say(`${name}, drawn at ${ratio}× resolution`);
        atRatio(ratio);
        result.frames.push({ label: `At ${ratio}× resolution`, ...await auditFrames(plan) });
      }
      atRatio(full);
      holdReflectionMotion(null);
      const motion = async (label: string) => {
        await say(`${name}, turning, ${label}`);
        result.motion.push({ label, motion: "turns", gaps: await auditTurns(plan) });
        await say(`${name}, rocking the view, ${label}`);
        result.motion.push({ label, motion: "rocking", gaps: await auditRocking(plan) });
      };
      // As set: with Faster motion as the person has it (on by default).
      setTunable("debug.fasterMotion", fasterMotionWas);
      await motion("as set");
      for (const [id, effect] of on.filter(([id]) => AUDIT_MOTION_EFFECTS.has(id))) {
        setAuditSwitch(id, false);
        await motion(`${effect} off`);
        setAuditSwitch(id, true);
      }
      setAll(false);
      await motion("every effect off");
      setAll(true);
      if (full > 1) {
        // Faster motion would set its own resolution while the puzzle moves.
        setTunable("debug.fasterMotion", false);
        atRatio(1);
        await motion("at 1× resolution");
        atRatio(full);
        setTunable("debug.fasterMotion", fasterMotionWas);
      }
    }
  } catch (e) {
    failed = e;
  } finally {
    flushAnimations();
    tween = null;
    puzzleReflections.setVariant(variantWas);
    holdReflectionMotion(motionHeldWas);
    setTunable("debug.oneRay", oneRayWas);
    atRatio(full);
    if (heightWas != null) {
      setSceneHeight(heightWas);
      window.scrollTo({ top: scrollWas, behavior: "auto" });
    }
    for (const [id, on] of Object.entries(effects)) setAuditSwitch(id, on);
    speedMs = speedWas;
    setTunable("debug.fasterMotion", fasterMotionWas);
    auditSession = null;
    restoreDebug(was);
    app.baseLabel = labelWas;
    puzzleSessions.clear();
    for (const [puzzle, session] of sessionsWas) puzzleSessions.set(puzzle, session);
    render();
    auditing = false;
    button.disabled = false;
    requestDraw();
  }
  audit.seconds = Math.round((performance.now() - began) / 100) / 10;
  if (failed) {
    status.textContent = `The audit stopped: ${failed instanceof Error ? failed.message : String(failed)}`;
    return;
  }
  lastAudit = audit;
  ($("audit-copy") as HTMLButtonElement).disabled = false;
  const kept = await keepDebug(debugInfo());
  status.textContent = `Done in ${Math.round(audit.seconds)} s. Copy results to send them${kept !== null ? `; also saved for Claude at ${keptTime(kept)}` : ""}.`;
}

/** Copies the audit's results as JSON; where the browser won't, shows them selected to copy by hand. */
async function copyAudit() {
  if (!lastAudit) return;
  const text = JSON.stringify(lastAudit);
  const field = $("audit-text") as HTMLTextAreaElement;
  const status = $("audit-status");
  field.hidden = true;
  try {
    // Straight from the tap: Safari writes the clipboard only then.
    await navigator.clipboard.writeText(text);
    status.textContent = "Results copied.";
    return;
  } catch {
    field.value = text;
    field.hidden = false;
    field.select();
  }
  let copied = false;
  try {
    copied = document.execCommand?.("copy") ?? false;
  } catch {
    copied = false;
  }
  if (copied) field.hidden = true;
  status.textContent = copied ? "Results copied." : "The browser won't copy them: they are selected below, to copy by hand.";
}

const SCREEN_UP = new THREE.Vector3(0, 1, 0);
function frame(now?: number) {
  // The busy notice's fade is handed to the browser when a frame is painted, so the first
  // animation frame after showBusy draws nothing and the slow drawing comes one frame later.
  // A direct call (initScene's, with no timestamp) is not an animation frame and draws nothing.
  if (busy === "hold") {
    if (now !== undefined) busy = "draw";
    busyLog.push("skip");
    requestAnimationFrame(frame);
    return;
  }
  if (now !== undefined && busyWork) {
    const work = busyWork;
    busyWork = null;
    work();
  }
  view3dSection ??= document.querySelector<HTMLElement>("[data-sec=view3d]");
  const wasMoving = fasterMotionOn && puzzleIsMoving();
  if (tween) {
    const t = tween.ms ? Math.min(1, (performance.now() - tween.start) / tween.ms) : 1;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    if (tween.spin === undefined) pivot.quaternion.copy(tween.from).slerp(tween.to, e);
    else if (t >= 1) pivot.quaternion.copy(tween.from);
    else pivot.quaternion.setFromAxisAngle(SCREEN_UP, tween.spin * e).multiply(tween.from);
    if (t >= 1) tween = null;
  }
  if (zoomTween) {
    const t = zoomTween.ms ? Math.min(1, (performance.now() - zoomTween.start) / zoomTween.ms) : 1;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    setViewZoom(t >= 1 ? 1 : zoomTween.from + (1 - zoomTween.from) * e);
    if (t >= 1) zoomTween = null;
  }
  tickAnimation();
  tickSettle();
  if (guideArrows?.visible) placeGuideCopies(performance.now());
  const puzzleMoving = puzzleIsMoving();
  const moving = puzzleMoving || guideArrows?.visible;
  stepShapeAnim();
  placeHaloArrow();
  // The arrow's chevrons run along it while it shows, and it fades in and out.
  const arrowShown = !!haloArrow?.visible;
  const arrowMoving = arrowShown ? !reduceMotionView() || haloArrowFade.value !== haloArrowFade.target : arrowWasShown;
  arrowWasShown = arrowShown;
  if (showTarget) updateShowButton();
  const canvas = renderer.domElement as HTMLCanvasElement;
  const q = pivot.quaternion;
  const viewKey = `${q.x},${q.y},${q.z},${q.w}|${camera.zoom}|${canvas.clientWidth}x${canvas.clientHeight}`;
  const folding = performance.now() < compassFoldUntil;
  const viewChanged = viewKey !== drawnViewKey;
  if (fasterMotionOn && now !== undefined) {
    const viewMoving = wasMoving || puzzleMoving || (drawingPointers.size > 0 && viewChanged);
    if (viewMoving || viewWasMoving) lastViewMotion = now;
    viewWasMoving = viewMoving;
    const full = Math.min(window.devicePixelRatio || 1, 2);
    const ratio = camera.zoom > 1.25 && now - lastViewMotion < 120 ? Math.min(full, 1.25) : full;
    if (renderer.getPixelRatio() !== ratio) {
      renderer.setPixelRatio(ratio);
      drawRequested = true;
    }
  }
  // A single change of view (a tap on a label, a resize) is drawn at rest at once; motion goes on
  // from frame to frame, and its last frame is drawn as in motion too, so the rest follows it.
  const t = performance.now();
  const inMotion = !!moving || arrowMoving || !!tween || !!zoomTween || (drawingPointers.size > 0 && viewChanged);
  if (inMotion) reflectionMotionAt = t;
  const settling = t - reflectionMotionAt < REFLECTION_REST_MS && (viewChanged || !!puzzleReflections?.quality.motion);
  const reflectionsMoving = reflectionMotionHeld ?? (inMotion || settling);
  reflectionRestPending = reflectionsMoving && !inMotion && reflectionMotionHeld === null;
  if (puzzleReflections && puzzleReflections.quality.motion !== reflectionsMoving) {
    puzzleReflections.setQuality({ motion: reflectionsMoving });
    if (!reflectionsMoving) requestDraw("reflections at rest");
  }
  let drew = false;
  // The labels are page elements: while they fold, they are placed again, but the views have
  // nothing new to draw.
  const sceneChanged = moving || arrowMoving || drawRequested || viewChanged;
  const active = sceneChanged || folding;
  if (active) {
    if (sceneChanged) {
      const why = [moving && "moving", arrowMoving && "arrow", drawRequested && `asked by ${drawRequestedBy}`, viewChanged && `view ${drawnViewKey} -> ${viewKey}`].filter(Boolean).join("; ");
      drawLog.push(`${Math.round(performance.now())} ms: ${why}`);
      if (drawLog.length > 12) drawLog.shift();
    }
    drawRequested = false;
    drawnViewKey = viewKey;
    placeHidePill();
    showMarks();
    const view3dOpen = !view3dSection?.classList.contains("collapsed") || !WIDE.matches;
    shaderWarmup?.defer();
    if (view3dOpen) {
      updateCompass();
      updateLostLandmark(viewKey);
      drawLostCenterLabel(canvas);
    }
    if (view3dOpen && sceneChanged) {
      prepareEnvironment?.();
      drawPuzzleView(camera);
      drawCount.view++;
      drew = true;
      reflectionsDrawnMoving = !!puzzleReflections?.quality.motion;
      if (firstFrameMs[P.id] === undefined) firstFrameMs[P.id] = performance.now() - firstFrameStarted;
      if (busyLog.length < 20) busyLog.push("draw");
      const selected = edit?.placement?.selected ?? null;
      const highlight = edit?.highlight || lostOutlined();
      if (highlight || selected !== null) {
        const size = renderer.getDrawingBufferSize(new THREE.Vector2());
        if (highlight) drawOutline(camera, null, size.x, size.y, renderer.getPixelRatio());
        if (selected !== null) drawOutline(camera, null, size.x, size.y, renderer.getPixelRatio(), drawnAt(edit!.shown, selected));
      }
    }
    if (sceneChanged) drawPieceCards();
  }
  if (busy === "draw") {
    busy = "";
    $("busy").classList.remove("on");
    $("busy").hidden = true;
  }
  const glowFading = updateFlatGlowFade();
  poseFlat();
  // The glow can still be fading in after the puzzle has settled.
  if ((sceneChanged || glowFading) && flatChanged()) {
    shaderWarmup?.defer();
    renderNetAnimation();
  }
  if (fpsShown.value) frameRate.tick(performance.now(), drew);
  if (drew && auditDrawn) auditDrawn.push(performance.now());
  shaderWarmup?.schedule();
  requestAnimationFrame(frame);
}

// Pointer input on the 3D view.
// - Swipe that starts on the cube: the layer under your finger turns and follows the
//   finger live; on release it settles to the nearest quarter turn (see beginLiveTurn).
// - Hold still on the cube for a moment, then drag: tumbles the view instead.
// - Drag that starts on the background: tumbles the view. Sliding sideways spins the
//   puzzle around its own vertical (U-D) axis like a turntable; up and down tips it.
// - Two fingers: twist around the axis pointing out of the screen and pinch to zoom.
const SWIPE_PX = 10;
const HOLD_TO_TUMBLE_MS = 350;
interface CubeHit {
  point: any; // hit point, puzzle frame
  normal: Vec3; // surface normal in the puzzle frame
  faceDir: number; // nearest grid direction, for sticker editing
  cell: Vec3; // the touched piece's grid position, puzzle frame
  sticker: number | null;
}

function pickCube(el: HTMLElement, clientX: number, clientY: number): CubeHit | null {
  // Meshes moved since the last frame (a tap's own edits, before the next frame is drawn)
  // would otherwise be hit where they were.
  pivot.updateMatrixWorld(true);
  const rect = el.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.layers.set(0); // piece bodies and stickers only, not glow
  ray.setFromCamera(ndc, camera);
  const inv = pivot.quaternion.clone().invert();
  for (const h of ray.intersectObjects(pivot.children, true)) {
    if (!h.face) continue;
    // The fixed interior is visible but is not a movable or editable piece.
    if (h.object.parent === interiorMesh && interiorMesh?.visible) return null;
    let o = h.object;
    while (o.parent && o.parent !== pivot) o = o.parent;
    if ((!isPieceMesh(o) && !blanks.includes(o)) || !o.visible || !o.parent) continue;
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld).applyQuaternion(inv);
    // Snap to the nearest face direction (rounded edges give in-between normals).
    const ax = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    const k = ax.indexOf(Math.max(...ax));
    const sgn = Math.sign([n.x, n.y, n.z][k]);
    const face: Vec3 = [k === 0 ? sgn : 0, k === 1 ? sgn : 0, k === 2 ? sgn : 0];
    return {
      point: pivot.worldToLocal(h.point.clone()),
      normal: [n.x, n.y, n.z],
      faceDir: P.gridFaces ? dirIndex(face) : paintDirIndex(P, [n.x, n.y, n.z]),
      cell: [Math.round(o.position.x), Math.round(o.position.y), Math.round(o.position.z)],
      sticker: probeSurfaces[(probeInfo.get(h.object) ?? 0) - 1]?.face?.sticker?.index ?? null,
    };
  }
  return null;
}

/** Screen position (CSS pixels within the canvas) of a point given in the puzzle frame. */
function toScreen(el: HTMLElement, p: any): [number, number] {
  const v = pivot.localToWorld(p.clone()).project(camera);
  return [((v.x + 1) / 2) * el.clientWidth, ((1 - v.y) / 2) * el.clientHeight];
}

/** A layer being turned by a finger. */
interface Live {
  group: any; // holds the turning pieces
  axisVec: any; // +axis unit vector, puzzle frame
  def: number; // the move whose layer is turning
  complement: boolean; // the other side of its cut is turning
  sign: number; // +1 if moving the finger along the swipe direction turns CCW about +axis
  dirX: number; // on-screen unit direction of the swipe
  dirY: number;
  pxPerRadian: number;
  x0: number;
  y0: number;
  t0: number;
  theta: number; // current angle, CCW about +axis
}
let live: Live | null = null;
let settle: { live: Live; from: number; to: number; start: number; ms: number } | null = null;

interface SwipeTurn {
  def: number;
  complement: boolean;
  sign: number;
  dirX: number;
  dirY: number;
  pxPerRadian: number;
}

/**
 * Match the swipe against how the touched point starts to move along its face, for each
 * turn axis. The layer turns as far as the finger goes along that direction, at the rate
 * of the point's circle seen face-on: a swipe as long as the arc on screen turns the layer
 * by that arc, wherever on the layer it starts and however slanted its face.
 */
function projectedSwipeTurn(el: HTMLElement, hit: CubeHit, dx: number, dy: number): SwipeTurn | null {
  const [sx, sy] = toScreen(el, hit.point);
  const step = 0.01;
  // A point near the turn axis barely moves and must not turn a tiny drag into several quarters.
  const minSpeed = el.clientHeight * 0.1;
  // Screen pixels per unit across the line of sight, at the touched point.
  const across = new THREE.Vector3(1, 0, 0).applyQuaternion(pivot.quaternion.clone().invert());
  const [ax, ay] = toScreen(el, hit.point.clone().addScaledVector(across, step));
  const pxPerUnit = Math.hypot(ax - sx, ay - sy) / step;
  let best: SwipeTurn | null = null;
  let bestScore = 0;
  const slot = P.slotAt(hit.cell);
  const candidates = swipeLayers(P, slot);
  const hasAdjacent = candidates.some(candidate => candidate.complement);
  for (const { def, complement } of candidates) {
    const axis = P.moves[def].axis;
    const tangent = new THREE.Vector3(...surfaceTangent(axis, hit.point.toArray(), hit.normal));
    const [ex, ey] = toScreen(el, hit.point.clone().addScaledVector(tangent, step));
    const vx = ex - sx, vy = ey - sy;
    const distance = Math.hypot(vx, vy);
    if (distance < 1e-6) continue;
    const dragDot = dx * vx + dy * vy;
    // Similar screen directions can turn different layers near a corner or a
    // foreshortened face. Favor axes that lie along the touched surface.
    const alongSurface = Math.sqrt(Math.max(0, 1 - (hit.normal[0] * axis[0] + hit.normal[1] * axis[1] + hit.normal[2] * axis[2]) ** 2));
    // When adjacent layers are candidates, match direction independently of speed.
    // pxPerRadian below still limits the turning rate near an axis.
    if (hasAdjacent && distance / step < minSpeed * 0.02) continue;
    const score = Math.abs(dragDot) / (hasAdjacent ? distance : step * Math.max(minSpeed, distance / step)) * alongSurface;
    if (score <= bestScore) continue;
    bestScore = score;
    const sign = Math.sign(dragDot);
    const radius = new THREE.Vector3(...axis).cross(hit.point).length();
    best = { def, complement, sign, dirX: sign * vx / distance, dirY: sign * vy / distance, pxPerRadian: Math.max(minSpeed, radius * pxPerUnit) };
  }
  return best;
}

function beginLiveTurn(el: HTMLElement, hit: CubeHit, x0: number, y0: number, dx: number, dy: number): Live | null {
  const swipe = projectedSwipeTurn(el, hit, dx, dy);
  if (!swipe) return null;
  const { def, complement, sign, dirX, dirY, pxPerRadian } = swipe;
  const turn: Turn = { def, amount: 1 };
  const why = blockedReason(app.current, turn);
  if (why) {
    showRefusedTurn(turn, why, app.current.puzzle);
    return null;
  }
  tween = null;
  const group = new THREE.Group();
  pivot.add(group);
  for (let s = 0; s < P.numSlots; s++) {
    if (P.moves[def].slots.includes(s) === complement) continue;
    const id = app.current.occ[s];
    if (id >= 0) group.attach(meshes[id]);
  }
  if (interiorMesh && (complement || P.moves[def].kind === "rotation")) group.attach(interiorMesh);
  return {
    group,
    axisVec: new THREE.Vector3(...P.moves[def].axis),
    def,
    complement,
    sign,
    dirX,
    dirY,
    pxPerRadian,
    x0,
    y0,
    t0: performance.now(),
    theta: 0,
  };
}

function updateLiveTurn(l: Live, x: number, y: number) {
  const along = (x - l.x0) * l.dirX + (y - l.y0) * l.dirY; // pixels along the swipe direction
  l.theta = l.sign * along / l.pxPerRadian;
  l.group.quaternion.setFromAxisAngle(l.axisVec, l.theta);
  drawDuringTurn({ def: l.def, angle: l.theta, before: app.current, complement: l.complement });
}

/** Finger lifted: a quarter turn needs 27 degrees, other turns half their angle
 * (60 degrees for an order-3 move); a quick flick can also count. */
function releaseLiveTurn(l: Live) {
  const quarter = 2 * Math.PI / P.moves[l.def].order;
  const turns = l.theta / quarter;
  const threshold = P.moves[l.def].order === 4 ? 0.7 : 0.5;
  let q = Math.sign(turns) * Math.floor(Math.abs(turns) + threshold);
  const quick = performance.now() - l.t0 < 250;
  if (q === 0 && quick && Math.abs(turns) > 0.08) q = Math.sign(turns);
  const ms = reduceMotion ? 0 : Math.min(220, 60 + Math.abs(q * quarter - l.theta) * 160);
  settle = { live: l, from: l.theta, to: q * quarter, start: performance.now(), ms };
}

function tickSettle() {
  if (!settle) return;
  const { live: l, from, to, start, ms } = settle;
  const t = ms ? Math.min(1, (performance.now() - start) / ms) : 1;
  const e = 1 - Math.pow(1 - t, 3);
  l.group.quaternion.setFromAxisAngle(l.axisVec, from + (to - from) * e);
  drawDuringTurn({ def: l.def, angle: from + (to - from) * e, before: app.current, complement: l.complement });
  if (t < 1) return;
  settle = null;
  finishLiveTurn(l, Math.round(to / (2 * Math.PI / P.moves[l.def].order)));
}

/** Put the turned pieces back and record the turn (q = counterclockwise steps about the move axis). */
function finishLiveTurn(l: Live, q: number) {
  for (const child of [...l.group.children]) pivot.attach(child);
  pivot.remove(l.group);
  if (interiorMesh) interiorMesh.quaternion.identity();
  if (live === l) live = null;
  const move = P.moves[l.def];
  const amount = (((l.complement ? -q : q) * move.ccw % move.order) + move.order) % move.order;
  if (amount) {
    const rotation = l.complement ? rotationAbout(move.axis, q * 2 * Math.PI / move.order) : 0;
    const regrip = l.complement ? P.symmetryTurns.find(entry => entry.rotation === rotation)?.turns : [];
    if (!regrip) throw new Error("The complementary turn has no whole-puzzle rotation");
    const turns: Turn[] = [replacing({def: l.def, amount}, app.history.slice(app.cursor)), ...regrip.map(turn => ({...turn, joined: true}))];
    app.redo = [];
    app.history = app.history.slice(0, app.cursor).concat(turns);
    app.cursor += turns.length;
    recompute();
    setMessage("");
  }
  syncMeshes(app.current);
  render();
}

/** Drop a turn in progress without recording it. */
function cancelLiveTurn() {
  if (settle) {
    const l = settle.live;
    settle = null;
    finishLiveTurn(l, Math.round(l.theta / (2 * Math.PI / P.moves[l.def].order)));
  }
  if (live) {
    const l = live;
    live = null;
    finishLiveTurn(l, 0);
  }
}

// ------------------------------------------------------------------ shuffle

const SHUFFLE_TURNS = 30;
const SHUFFLE_MS = 70; // per quarter turn, regardless of the speed slider
let shuffling = false;
let shuffleAlg = "";

/**
 * Mix up the cube: random legal turns (inner turns, slices, and outer turns when that
 * extension is complete), never the same layer twice in a row and no whole-puzzle
 * rotations. Plays quickly, then the result becomes the new start.
 */
function shuffle() {
  flushAnimations();
  const st = app.current.clone();
  const turns = randomTurns(st, SHUFFLE_TURNS);
  shuffleAlg = formatAlg(turns, st.puzzle, app.current.over);
  app.redo = [];
  app.history = app.history.slice(0, app.cursor).concat(turns);
  shuffling = true;
  for (let i = app.cursor; i < app.history.length; i++) enqueue(app.history[i], true);
  playing = queue.length > 0;
  setMessage("Shuffling…", "info");
  render();
}

function finishShuffle() {
  shuffling = false;
  setBase(app.current, "Shuffled");
  setMessage("Shuffled", "ok"); // without the turns, which would give the way back away
}

/** Undo the last turn (Undo button, or a double tap on the 3D view). */
function undoLast() {
  // While Lost? asks, the puzzle shown is its guess at the person's, and in Edit puzzle it is
  // the one being edited: nothing may turn it.
  if (lost || edit) return;
  if (app.cursor <= 0) {
    setMessage("Nothing to undo", "info");
    render();
    return;
  }
  flushAnimations();
  const before = app.current;
  const start = groupStart(app.history, app.cursor);
  const turns = app.history.slice(start, app.cursor), last = turns[0];
  app.redo.push(turns);
  // The history and cursor change now; only the animation waits in the queue.
  app.history = app.history.slice(0, start).concat((last as LabTurn).replaced ?? []);
  app.cursor = start;
  recompute();
  queue.push({ turn: last, group: turns.length > 1 ? turns : undefined, forward: false, from: before });
  setMessage(`Undid ${formatAlg(turns, before.puzzle, before.over)}`, "info");
  render();
}

// A tap is a quick touch that barely moves; two taps close together undo the last turn.
const TAP_MS = 250;
const DOUBLE_TAP_MS = 330;
const DOUBLE_TAP_PX = 40;

function bindOrbit(el: HTMLElement) {
  let tap: { x: number; y: number; t: number; ok: boolean } | null = null;
  let lastTap: { x: number; y: number; t: number } | null = null;
  const stage = el.parentElement!;
  // iOS starts text selection / the callout on a long press unless the touch's default
  // action is cancelled. Pointer events still arrive after this.
  const isOrbitTarget = (target: EventTarget | null) => target === el || (target instanceof Element && !!target.closest(".cmp"));
  for (const type of ["touchstart", "touchmove"]) stage.addEventListener(type, (e) => {
    if (isOrbitTarget(e.target)) e.preventDefault();
  }, { passive: false });
  for (const t of ["contextmenu", "selectstart", "dragstart"]) el.addEventListener(t, (e) => e.preventDefault());
  const pts = new Map<number, { x: number; y: number }>();
  let twist: number | null = null;
  let pinch: number | null = null;
  // A finger that went down on the cube and hasn't yet become a turn or a tumble.
  // Taps and holds are timed by each event's own timestamp (when the finger moved), not by
  // when its handler runs, so a slow frame cannot turn a quick swipe into a hold.
  let pending: { id: number; x: number; y: number; t0: number; hit: CubeHit; timer: ReturnType<typeof setTimeout> } | null = null;
  let liveId: number | null = null;
  let ignore = false; // the gesture was used up (e.g. a refused turn)
  let label: HTMLElement | null = null;
  const spin = (q: Quat) => {
    tween = null;
    const t = new THREE.Quaternion(q[0], q[1], q[2], q[3]);
    pivot.quaternion.premultiply(t).normalize();
  };
  const angleOf = () => {
    const [a, b] = [...pts.values()];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const distanceOf = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const clearPending = () => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  };
  stage.addEventListener("pointerdown", (e) => {
    if (!isOrbitTarget(e.target)) return;
    compassStir();
    if (pts.size === 0) label = e.target instanceof Element ? e.target.closest<HTMLElement>(".cmp") : null;
    else label = null;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* not capturable (e.g. a synthetic event); tracking still works */
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) tap = { x: e.clientX, y: e.clientY, t: e.timeStamp, ok: true };
    else if (tap) tap.ok = false; // two fingers: not a tap
    if (pts.size === 1) {
      ignore = false;
      const busy = anim || queue.length || settle;
      // While editing colors, a drag anywhere tumbles the view and a tap paints (below).
      // While Lost? asks its questions, the puzzle shown can't be turned: a drag tumbles the view.
      // So too during a step of a solve: a turn made on the screen would leave the step.
      const hit = busy || edit || lost || stepUnderway() ? null : pickCube(el, e.clientX, e.clientY);
      if (hit) {
        const id = e.pointerId;
        pending = {
          id,
          x: e.clientX,
          y: e.clientY,
          t0: e.timeStamp,
          hit,
          // Shows that the hold registered; the first move decides (by its timestamp).
          timer: setTimeout(() => stage.classList.add("tumbling"), HOLD_TO_TUMBLE_MS),
        };
      }
    } else {
      // Two fingers spin and zoom together, never a layer turn or a tap.
      clearPending();
      zoomTween = null;
      lastTap = null;
      if (live) {
        cancelLiveTurn();
        liveId = null;
      }
    }
    twist = pts.size === 2 ? angleOf() : null;
    pinch = pts.size === 2 ? distanceOf() : null;
  });
  stage.addEventListener("pointermove", (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    compassStir();
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) >= SWIPE_PX) tap.ok = false;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pending && e.pointerId === pending.id) {
      const tx = e.clientX - pending.x, ty = e.clientY - pending.y;
      const held = e.timeStamp - pending.t0 >= HOLD_TO_TUMBLE_MS;
      if (!held && Math.hypot(tx, ty) < SWIPE_PX) return;
      const p0 = pending;
      clearPending();
      if (held) {
        // Held still before moving: this drag tumbles the view (below).
        stage.classList.add("tumbling");
      } else {
        stage.classList.remove("tumbling");
        flushAnimations();
        live = beginLiveTurn(el, p0.hit, p0.x, p0.y, tx, ty);
        liveId = live ? e.pointerId : null;
        if (!live) ignore = true;
        else updateLiveTurn(live, e.clientX, e.clientY);
        return;
      }
    }
    if (live && e.pointerId === liveId) {
      updateLiveTurn(live, e.clientX, e.clientY);
      return;
    }
    if (ignore || live) return;
    if (pts.size === 1) {
      tween = null;
      const grip = heldGrip();
      const up = grip.tumbleUp ?? P.landmarkDirs[grip.directions[0].direction];
      const axis = new THREE.Vector3(...up).normalize();
      pivot.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis, dx * 0.01));
      spin(axisQuat(1, 0, 0, dy * 0.01));
    } else if (pts.size === 2 && twist !== null) {
      const a = angleOf(), distance = distanceOf();
      if (pinch && distance) setViewZoom(camera.zoom * distance / pinch);
      pinch = distance;
      let d = a - twist;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      twist = a;
      spin(axisQuat(0, 0, 1, -d));
    }
  });
  const up = (e: PointerEvent) => {
    const wasMulti = pts.size > 1;
    pts.delete(e.pointerId);
    if (wasMulti) { ignore = true; lastTap = null; }
    if (pending && pending.id === e.pointerId) {
      // Lifted before any move crossed the threshold. If the finger did travel (a fast
      // flick whose moves the browser batched), treat it as a flick; otherwise a tap.
      const p0 = pending;
      clearPending();
      const tx = e.clientX - p0.x, ty = e.clientY - p0.y;
      if (e.type === "pointerup" && Math.hypot(tx, ty) >= SWIPE_PX && e.timeStamp - p0.t0 < HOLD_TO_TUMBLE_MS) {
        flushAnimations();
        const l = beginLiveTurn(el, p0.hit, p0.x, p0.y, tx, ty);
        if (l) {
          updateLiveTurn(l, e.clientX, e.clientY);
          releaseLiveTurn(l);
        }
      }
    }
    if (live && liveId === e.pointerId) {
      if (e.type === "pointercancel") cancelLiveTurn();
      else {
        releaseLiveTurn(live);
        live = null;
      }
      liveId = null;
    }
    if (pts.size === 0) {
      stage.classList.remove("tumbling");
      ignore = false;
      const now = e.timeStamp;
      const isTap =
        tap && tap.ok && e.type === "pointerup" && now - tap.t < TAP_MS && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < SWIPE_PX;
      if (isTap && label) {
        const d = Number(label.id.replace("compass-", ""));
        if (P.edgeLabels?.[d]) lookAtLabel(label);
        lastTap = null;
      } else if (isTap && edit && hitsHaloArrow(el, e.clientX, e.clientY)) showHiddenHalos();
      else if (isTap && edit) {
        const h = pickCube(el, e.clientX, e.clientY);
        if (edit.placement?.shaped && h && edit.paint !== "shape") {
          const draft = edit.placement.shaped, slot = P.slotAt(h.cell);
          const face = P.pieces[draft.position.occ[slot]].faces.find((f) => f.sticker?.index === h.sticker);
          if (face) {
            const key = shapedFaceKey(face, draft.position.ori[slot]);
            draft.colors[slot][key] = draft.colors[slot][key] === edit.paint ? undefined : edit.paint;
            refitEdit(); renderEdit();
          }
        } else if (edit.placement) {
          if (h) selectPlacementSlot(P.slotAt(h.cell));
        } else if (edit.paint === "shape") tapShape(el, e.clientX, e.clientY, h);
        else if (!shapeFirst(el, e.clientX, e.clientY, h) && h) paintSticker(P.slotAt(h.cell), h.faceDir);
      } else if (isTap && !lost && (pausedAt !== null || ((anim || queue.length) && !shuffling))) {
        // A tap while turns play pauses them, at once; a tap while paused goes on.
        if (pausedAt !== null) resumePlayback();
        else pausePlayback();
        lastTap = null;
      } else if (isTap && !lost && !stepUnderway()) {
        if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_PX) {
          lastTap = null;
          undoLast();
        } else lastTap = { x: e.clientX, y: e.clientY, t: now };
      } else lastTap = null;
      tap = null;
      label = null;
    }
    twist = pts.size === 2 ? angleOf() : null;
    pinch = pts.size === 2 ? distanceOf() : null;
  };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
}

// ------------------------------------------------------------------ turn animation

interface Anim {
  before: State;
  turn: Turn;
  forward: boolean;
  start: number;
  duration: number;
  group: any;
  axis: any;
  angle: number;
  after: State;
  complement?: boolean;
  progress: number;
}
let anim: Anim | null = null;
/**
 * Turns waiting to animate. A job without `from` moves the cursor when it starts. A job
 * with `from` animates a change already made to the history and cursor (an undo), from
 * that earlier state to the current one.
 */
const queue: { turn: Turn; group?: readonly Turn[]; forward: boolean; from?: State }[] = [];
const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
// Each half of the slider is logarithmic, with the default duration at the midpoint.
const SPEED_SLOWEST_MS = 5000, SPEED_DEFAULT_MS = 500, SPEED_FASTEST_MS = 100;
function speedFromSlider(value: number): number {
  if (value <= 50) return SPEED_SLOWEST_MS * Math.pow(SPEED_DEFAULT_MS / SPEED_SLOWEST_MS, value / 50);
  return SPEED_DEFAULT_MS * Math.pow(SPEED_FASTEST_MS / SPEED_DEFAULT_MS, (value - 50) / 50);
}
let speedMs = SPEED_DEFAULT_MS;

/**
 * While the speed slider moves, a tip over its thumb says how long a turn takes ("1.5 s
 * per turn"), and fades a moment after it is let go.
 */
const SPEED_TIP_HIDE_MS = 900;
let speedTipTimer: ReturnType<typeof setTimeout> | undefined;
function speedTipText(ms: number): string {
  const s = ms / 1000;
  return `${s >= 1 ? s.toFixed(1) : s.toFixed(2)} s per turn`;
}
function showSpeedTip() {
  const input = $("speed") as HTMLInputElement, tip = $("speed-tip");
  clearTimeout(speedTipTimer);
  tip.textContent = speedTipText(speedMs);
  // Over the thumb: the track's length less the thumb's width, by the value.
  const r = input.getBoundingClientRect(), host = tip.parentElement!.getBoundingClientRect();
  const thumb = 20, v = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
  // Kept inside the row: at either end of the slider it would hang off the screen.
  const half = tip.offsetWidth / 2, at = r.left - host.left + thumb / 2 + v * (r.width - thumb);
  tip.style.left = `${Math.min(host.width - half, Math.max(half, at))}px`;
  tip.classList.add("on");
}
function hideSpeedTip() {
  clearTimeout(speedTipTimer);
  speedTipTimer = setTimeout(() => $("speed-tip").classList.remove("on"), SPEED_TIP_HIDE_MS);
}
/** True while "play" is running through the remaining turns. */
let playing = false;
/**
 * When the turns playing were paused (a tap on the 3D view), or null: the turn in progress
 * stops where it is, part-way, and nothing more starts until a tap goes on. For someone
 * whose puzzle jams and falls behind the screen.
 */
let pausedAt: number | null = null;
function pausePlayback() {
  if (pausedAt !== null || (!anim && !queue.length) || shuffling) return;
  pausedAt = performance.now();
  // Resume from the last frame actually drawn, even if it preceded this tap.
  if (anim) anim.start = pausedAt - anim.progress * anim.duration;
  $("paused").hidden = false;
  render();
}
function resumePlayback() {
  if (pausedAt === null) return;
  if (anim) anim.start += performance.now() - pausedAt;
  pausedAt = null;
  $("paused").hidden = true;
  render();
}
let playingBack = false; // playing toward the start (◀) rather than the end (▶)

function enqueue(turn: Turn, forward: boolean, group?: readonly Turn[]) {
  if (guideArrows) guideArrows.visible = false; // the arrows describe the position before the step's first turn
  if (dropWorking()) render(); // the position the tapped Next step was for is about to change
  queue.push({ turn, forward, group });
}

/** How far a turn of the puzzle shown goes about its axis (see turnAngleOf). */
function turnAngle(t: Turn): number {
  return turnAngleOf(P, t);
}

function startNext() {
  const job = queue.shift();
  if (!job) return;
  showNetAnimation(true);
  const { turn, forward } = job;
  const before = job.from ?? app.current;
  // Move the cursor and compute the end state first.
  if (!job.from) {
    if (forward) app.cursor += job.group?.length ?? 1;
    else app.cursor -= job.group?.length ?? 1;
    recompute();
  }
  const after = app.current;
  beginTurnAnimation(turn, forward, before, after, !!job.group);
  render();
}

function beginTurnAnimation(turn: Turn, forward: boolean, before: State, after: State, complement: boolean) {
  const d = P.moves[turn.def];
  const amount = forward ? turn.amount : d.order - turn.amount;
  // The timing audit plays its turns whatever the device asks, to time them.
  const duration = reduceMotion && !auditing ? 0 : (shuffling ? SHUFFLE_MS : speedMs) * (amount * 2 === d.order ? 1.4 : 1);
  const group = new THREE.Group();
  pivot.add(group);
  attachTurningPieces(group, turn, before, complement);
  const axis = new THREE.Vector3(...d.axis);
  const angle = (forward === complement ? -1 : 1) * turnAngle(turn);
  anim = { turn, forward, start: performance.now(), duration, group, axis, angle, after, before, complement, progress: 0 };
}

/** Put the meshes a turn moves (or, for `complement`, the rest) into its turning group. */
function attachTurningPieces(group: any, turn: Turn, before: State, complement: boolean) {
  const d = P.moves[turn.def];
  for (let s = 0; s < P.numSlots; s++) {
    // Turning over moves no slot: the whole puzzle turns, and the view takes it from there.
    if (!d.turnsOver && d.slots.includes(s) === complement) continue;
    const id = before.occ[s];
    if (id >= 0) group.attach(meshes[id]);
  }
  if (interiorMesh && (complement || d.kind === "rotation")) group.attach(interiorMesh);
}

function finishAnim() {
  if (!anim) return;
  for (const child of [...anim.group.children]) pivot.attach(child);
  pivot.remove(anim.group);
  if (interiorMesh) interiorMesh.quaternion.identity();
  syncMeshes(anim.after);
  anim = null;
  drawGuide(); // the turn may have ended the step, or brought the position back to its start
  if (!queue.length) showNetAnimation(false);
}

// ------------------------------------------------------------------ flat view animation
//
// The flat view is drawn by orthographic cameras looking at the same scene, one per face of
// the puzzle's flat layout (PuzzleDef.flatView), laid over the flat-view boxes. They see the unlit face planes (layer 2) and,
// when enabled, the glow (layer 4). Because it is the same scene, it animates.

const NET_LAYER = 2;
let netRenderer: any = null;
/**
 * Whether any of the flat view is on screen. Off while another panel shows in the phone's
 * carousel (the Flat panel keeps its size there, scrolled aside), and while it is scrolled
 * out of sight on a wide screen; the flat view is drawn only while it is on.
 */
let netOnScreen = false;
/** Frames drawn, for the tests: the 3D view's, and the flat view's (all its faces as one), with the last flat frame's draw calls. */
const drawCount = { view: 0, flat: 0, flatCalls: 0 };
/** The chosen puzzle's flat-view faces, in its layout's order: each one's camera, the layer only it sees, its page element, and the shields at its stops. */
const netCams: { cam: any; face: string; flat: FlatFace; layer: number; box: HTMLElement; shields: any }[] = [];

function flatRenderer() {
  if (netRenderer) return netRenderer;
  const canvas = $("net-canvas") as HTMLCanvasElement;
  netRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  matchR128Look(netRenderer);
  netRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  netRenderer.setScissorTest(true);
  netRenderer.autoClear = false; // boxes can overlap, so one face's drawing mustn't erase another's
  netRenderer.setClearColor(0x000000, 0);
  return netRenderer;
}

function initNetAnimation() {
  const canvas = $("net-canvas");
  new IntersectionObserver((entries) => {
    for (const e of entries) netOnScreen = e.isIntersecting;
    requestDraw();
  }).observe(canvas);
  buildNet();
}

/** Lays out the chosen puzzle's flat view, the way it is held now: a labeled box per face, and the camera that draws into it. */
function buildNet() {
  for (const { shields } of netCams) {
    pivot.remove(shields);
    disposeTree(shields);
  }
  netCams.length = 0;
  const net = $("net");
  net.replaceChildren();
  flatKey = null; // the cameras changed, which its key doesn't hold
  const layout = shownOver && P.turnedOver ? P.turnedOver.flatView : P.flatView;
  if (layout) {
    $("panel-flat").style.setProperty("--net-width", String(layout.width));
    $("panel-flat").dataset.empty = layout.emptyCorner;
    $("panel-flat").style.setProperty("--net-height", String(layout.height));
    const share = (part: number, whole: number) => `${(100 * part) / whole}%`;
    layout.faces.forEach((flat, i) => {
      const { box: b, label: at } = flat;
      const box = document.createElement("div");
      box.className = "netface";
      Object.assign(box.style, { left: share(b.x, layout.width), top: share(b.y, layout.height), width: share(b.w, layout.width), height: share(b.h, layout.height) });
      const label = document.createElement("span");
      label.className = "netlabel";
      label.setAttribute("aria-hidden", "true");
      label.textContent = flat.name;
      const across = { left: 0, center: 50, right: 100 }[at.align];
      Object.assign(label.style, { left: share(at.x, 1), top: share(at.y, 1), transform: `translate(-${across}%, -${at.valign === "top" ? 0 : 100}%)` });
      box.append(label);
      net.append(box);
      const cam = new THREE.OrthographicCamera(-3, 3, 3, -3, 0.1, 40);
      const layer = FLAT_HALO_LAYER + i;
      const shields = makeShields(flat, layer);
      pivot.add(shields);
      netCams.push({ cam, face: flat.name, flat, layer, box, shields });
    });
  }
  $("flat-help").textContent = layout?.help ?? "";
  $("flat-help").hidden = !layout?.help;
  $("flat-glow-help").hidden = layout?.glow === false;
  applyGlowSettings();
}

/** The animation of the whole puzzle turning over (MoveDef.turnsOver), if one is under way. */
const turningOver = () => (anim && P.moves[anim.turn.def].turnsOver ? anim : null);

/** The frame the flat view's cameras are in: the puzzle's, or while it turns over, the turning pieces', so its picture holds still and turns as a whole (poseFlat). */
const flatFrame = () => turningOver()?.group ?? pivot;
const flatQuaternion = () => flatFrame().getWorldQuaternion(new THREE.Quaternion());

/** How long the flat view's face names take to fade out as the puzzle starts turning over, and back in once it has. */
const FLAT_LABEL_FADE_MS = 150;
let flatPosed = false;
/**
 * While the puzzle turns over, turns the flat view's picture half way round in its plane, in
 * step with the 3D view and the way the front face goes there, to where the layout for the
 * other hold has everything. It keeps its size, so the panel's edges cut off its corners on
 * the way. The face names and the phone's help button stay where they are, hidden until it
 * is done (`turning-over` in page.html); buildNet has given them their new places by then.
 */
function poseFlat() {
  const over = P.flatView ? turningOver() : null;
  if (!over && !flatPosed) return;
  const panel = $("panel-flat");
  let angle = 0;
  if (over) {
    // Clockwise on screen is a negative turn about the direction toward the viewer.
    const along = netCams.map(({ flat }) => over.axis.dot(new THREE.Vector3(...flat.normal))).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
    angle = -Math.sign(along) * over.angle * easeInOut(over.progress);
    // Gone by half way at any speed.
    panel.style.setProperty("--flat-fade", `${Math.min(FLAT_LABEL_FADE_MS, over.duration / 2)}ms`);
  }
  panel.classList.toggle("turning-over", !!over);
  $("net-canvas").style.transform = over ? `rotate(${angle}rad)` : "";
  for (const { shields } of netCams) {
    if (over) shields.quaternion.copy(over.group.quaternion);
    else shields.quaternion.identity();
  }
  flatPosed = !!over;
}

/** Invisible sheets in front of everything past a flat face's stops, seen only by its camera: they fill the depth buffer, so nothing is drawn there. */
function makeShields({ normal, stops }: FlatFace, layer: number) {
  const group = new THREE.Group(), size = 20, n = new THREE.Vector3(...normal);
  for (const { toward, at } of stops) {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ colorWrite: false }));
    const out = new THREE.Vector3(...toward);
    sheet.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(out, n.clone().cross(out), n));
    sheet.position.copy(out).multiplyScalar(at + size / 2).addScaledVector(n, NET_CAMERA_DISTANCE / 2);
    sheet.layers.set(layer);
    sheet.renderOrder = -2;
    group.add(sheet);
  }
  return group;
}

function showNetAnimation(_on: boolean) {
  /* the flat view is always drawn by the cameras now */
}

const NET_CAMERA_DISTANCE = 10;

/** Points a flat-view camera straight at its face, for the puzzle's current orientation q. */
function aimNetCam({ cam, flat: { extent, normal, up } }: (typeof netCams)[number], q: any) {
  Object.assign(cam, extent);
  cam.updateProjectionMatrix();
  cam.position.set(...normal).multiplyScalar(NET_CAMERA_DISTANCE).applyQuaternion(q);
  cam.up.set(...up).applyQuaternion(q);
  cam.lookAt(0, 0, 0);
  return cam;
}

/** The visible Flat meshes and their facing directions in the current pose. */
function flatFacingMeshes() {
  scene.updateMatrixWorld();
  const flat: { mesh: any; n: any }[] = [];
  const consider = (mesh: any) => mesh.visible && flat.push({ mesh, n: mesh.getWorldDirection(new THREE.Vector3()) });
  // A curved tile has no one direction: every camera draws it, and WebGL leaves out what faces away.
  for (const list of flatShadeFaces) for (const f of list ?? []) if (!f.curved) consider(f.mesh);
  for (const list of glows) for (const gl of list ?? []) {
    if (gl.mesh.visible) flat.push({ mesh: gl.mesh, n: new THREE.Vector3(...gl.normal).transformDirection(gl.mesh.matrixWorld) });
  }
  return flat;
}

/** Select what one Flat camera sees; restore the original visibility afterwards. */
function selectFlatFacing(cam: any, flat = flatFacingMeshes()) {
  const toward = cam.position.clone().normalize();
  for (const f of flat) f.mesh.visible = f.n.dot(toward) > 1e-3;
  return () => { for (const f of flat) f.mesh.visible = true; };
}

/** Whether a layer is turning: by a turn played, a finger, a settle, or the shape editor. */
function turning() {
  return !!(anim || queue.length || live || settle || shapeAnim);
}

/** Whether the flat view's glow is hidden: while a layer turns, but not while the puzzle only turns over, which covers no sticker. */
const flatGlowHidden = () => turning() && !(turningOver() && !queue.length);

/** Move every flat glow together, starting from the current opacity if a fade reverses. */
function updateFlatGlowFade(): boolean {
  const to = flatGlowHidden() ? 0 : 1;
  const before = flatGlowOpacity.value;
  if (before === to && flatGlowFade.to === to) return false;
  const now = performance.now();
  if (to !== flatGlowFade.to) flatGlowFade = { from: before, to, start: now };
  const t = reduceMotion ? 1 : Math.min(1, (now - flatGlowFade.start) / FLAT_GLOW_FADE_MS);
  flatGlowOpacity.value = flatGlowFade.from + (to - flatGlowFade.from) * ease(t);
  return glowOn.flat && flatGlowOpacity.value !== before;
}

/** The glow opacity in the flat view's last drawing, for the probe. */
let drawnFlatGlowOpacity = 0;

/**
 * Whether what the flat view shows has changed since it was last drawn. Its drawing isn't
 * tied to the 3D view's: its cameras turn with the puzzle, so tumbling the view, the step
 * guide's flying pieces, the halo's arrow and the edge labels leave it as it is. What it
 * shows is a fingerprint of everything its cameras can see: each mesh on their layers, where
 * it is relative to the puzzle (rounded, so the arithmetic of a turning view doesn't count),
 * its material and color (a glow's is a shader's color, with its uncovered stretches), and its
 * geometry's versions; with its size and whether a layer is
 * turning and the opacity of the glow. A canvas keeps its picture until it is drawn again.
 * It is checked on the frames where something happened (about 0.6 ms in a desktop browser).
 */
let flatKey: number[] | null = null;
const flatToPuzzle = new THREE.Matrix4(), flatRelative = new THREE.Matrix4();
function flatChanged(): boolean {
  if (!P.flatView || !netOnScreen) {
    flatKey = null;
    return false;
  }
  const canvas = $("net-canvas");
  let mask = 0;
  for (const { cam } of netCams) mask |= cam.layers.mask;
  const key = [canvas.clientWidth, canvas.clientHeight, turning() ? 1 : 0, glowOn.flat ? flatGlowOpacity.value : 0, aoOn.flat ? 1 : 0, mask];
  scene.updateMatrixWorld();
  flatToPuzzle.copy(flatFrame().matrixWorld).invert();
  scene.traverseVisible((o: any) => {
    if (!(o.layers.mask & mask) || !o.material) return;
    flatRelative.multiplyMatrices(flatToPuzzle, o.matrixWorld);
    key.push(o.id);
    for (const e of flatRelative.elements) key.push(Math.round(e * 1e4));
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      key.push(m.id, m.version, m.visible ? 1 : 0, m.opacity ?? 1, m.color ? m.color.getHex() : -1);
      const shaderColor = m.uniforms?.color?.value;
      if (shaderColor?.getHex) key.push(shaderColor.getHex());
    }
    // A sticker glow's stretches along its edge that nothing covers, set as it is drawn.
    for (const [a, b] of o.userData.glowRanges ?? []) key.push(a, b);
    const g = o.geometry;
    if (g) {
      key.push(g.id);
      for (const name in g.attributes) key.push(g.attributes[name].version);
    }
  });
  const changed = !flatKey || key.length !== flatKey.length || key.some((v, i) => v !== flatKey![i]);
  flatKey = key;
  return changed;
}

function renderNetAnimation() {
  if (!P.flatView || !netOnScreen) return;
  const net = $("net"), canvas = $("net-canvas");
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  flatRenderer();
  const size = netRenderer.getSize(new THREE.Vector2());
  if (size.x !== w || size.y !== h) netRenderer.setSize(w, h, false);
  netRenderer.setScissor(0, 0, w, h);
  netRenderer.setViewport(0, 0, w, h);
  netRenderer.clear();
  const q = flatQuaternion();
  // Each camera draws only the squares, and the stickers' glow, that face it: the others face
  // away from it, and would only be thrown out after the work of drawing them.
  const flat = flatFacingMeshes();
  drawnFlatGlowOpacity = glowOn.flat ? flatGlowOpacity.value : 0;
  // Its reflections go by its own motion, a layer turning, which its key (flatChanged) holds,
  // so the view turning doesn't draw it again.
  const qualityWas = puzzleReflections?.quality;
  puzzleReflections?.setQuality({ motion: reflectionMotionHeld ?? turning() });
  let calls = 0;
  for (const nc of netCams) {
    const el = nc.box;
    const fw = el.offsetWidth;
    const cam = aimNetCam(nc, q);
    const x = net.offsetLeft + el.offsetLeft, y = h - net.offsetTop - el.offsetTop - el.offsetHeight;
    netRenderer.setViewport(x, y, fw, el.offsetHeight);
    netRenderer.setScissor(x, y, fw, el.offsetHeight);
    netRenderer.clearDepth();
    const restore = selectFlatFacing(cam, flat);
    const mask = cam.layers.mask;
    if (drawnFlatGlowOpacity === 0) cam.layers.disable(GLOWNET_LAYER);
    netRenderer.render(scene, cam);
    cam.layers.mask = mask;
    restore();
    calls += netRenderer.info.render.calls;
  }
  if (qualityWas) puzzleReflections.setQuality(qualityWas);
  drawCount.flat++;
  drawCount.flatCalls = calls;
}

function tickAnimation() {
  if (pausedAt !== null) return;
  if (!anim && queue.length) startNext();
  if (!anim) return;
  const t = anim.duration ? Math.min(1, (performance.now() - anim.start) / anim.duration) : 1;
  drawTurnProgress(t);
  if (t >= 1) {
    finishAnim();
    if (playing && !queue.length) {
      playing = false;
      if (shuffling) finishShuffle();
      render();
    } else if (!queue.length && solving) render(); // a single turn may have finished the solve
  }
}

function drawTurnProgress(t: number) {
  if (!anim) return;
  anim.progress = t;
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  anim.group.quaternion.setFromAxisAngle(anim.axis, anim.angle * e);
  drawDuringTurn({ def: anim.turn.def, angle: anim.angle * e, before: anim.before, complement: anim.complement });
}

function flushAnimations() {
  if (pausedAt !== null) {
    pausedAt = null;
    $("paused").hidden = true;
  }
  shuffling = false;
  cancelLiveTurn();
  queue.length = 0;
  playing = false;
  showNetAnimation(false);
  if (anim) finishAnim();
  syncMeshes(app.current);
}

// ------------------------------------------------------------------ actions

// Messages float over the page or the 3D view without moving the layout. They
// disappear after a few seconds, longer for errors, or when tapped.
/**
 * Where a message floats: over the page (top level, as dialogs are, so no column draws over
 * it), over the 3D view, or beside the control it answers (where the person tapped, given as
 * that control's box on screen when tapped, since the control may close).
 */
type MessagePlace = "page" | "view" | DOMRect;
let messageSeq = 0;
let messageControls: string[] = [];
let messagePlace: MessagePlace = "page";
let messageShown = 0;
let messageTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Shows a message; `controls` are names of buttons in it, drawn as controls (as help text
 * draws them). Every message ends as a sentence does: a period is added unless it ends in
 * punctuation already ("Shuffling…").
 */
function setMessage(text: string, kind: "info" | "error" | "ok" = "info", controls: string[] = [], place: MessagePlace = "page") {
  app.message = text && !/[.!?…:]$/.test(text) ? `${text}.` : text;
  app.messageKind = kind;
  messageControls = controls;
  messagePlace = place;
  messageSeq++;
}
/** Puts a message just below the control's box (above it where there is no room), kept on screen. */
function placeMessageNear(msg: HTMLElement, near: DOMRect | null) {
  msg.classList.toggle("near", !!near);
  if (!near) {
    msg.style.removeProperty("left");
    msg.style.removeProperty("top");
    return;
  }
  const w = msg.offsetWidth, h = msg.offsetHeight, gap = 8, edge = 8;
  const left = Math.min(Math.max(edge, near.left + near.width / 2 - w / 2), innerWidth - w - edge);
  const below = near.bottom + gap, above = near.top - gap - h;
  msg.style.left = `${left}px`;
  msg.style.top = `${below + h <= innerHeight - edge || above < edge ? below : above}px`;
}
function dismissMessage() {
  clearTimeout(messageTimer);
  app.message = "";
  $("message").hidden = true;
}

function showRefusedTurn(turn: Turn, why: string, puzzle: PuzzleDef) {
  setMessage(`${turnName(turn, puzzle, app.current.over)} refused: ${why.replace(/^\w+ blocked: /, "")}`, "error", [], "view");
  render();
}

/** Tap a move button: add the turn at the cursor (discarding any "redo" turns). */
function doTurn(turn: Turn) {
  if (lost) return;
  flushAnimations();
  const why = blockedReason(app.current, turn);
  if (why) {
    showRefusedTurn(turn, why, app.current.puzzle);
    return;
  }
  app.redo = [];
  const recorded = replacing(turn, app.history.slice(app.cursor));
  app.history = app.history.slice(0, app.cursor);
  app.history.push(recorded);
  setMessage("");
  enqueue(recorded, true);
}

/** Typed or edited turns, checked from `from`: how many can be made before one is refused, and why. */
function legalPrefix(from: State, turns: Turn[]): { ok: number; why: string | null } {
  const probe = from.clone();
  for (let i = 0; i < turns.length; i++) {
    const why = blockedReason(probe, turns[i]);
    if (why) return { ok: i, why };
    applyTurn(probe, turns[i]);
  }
  return { ok: turns.length, why: null };
}

const stopsAt = (turns: Turn[], ok: number, why: string, puzzle: PuzzleDef, over = false) => `Stops at turn ${ok + 1} of ${turns.length} (${heldNames(turns, puzzle, over)[ok]}): ${why.replace(/^\w+ blocked: /, "")}`;

/**
 * While true, the turn field holds the whole turn list for editing (after Edit), and Load
 * reads Update: it replaces the list rather than adding at the current step.
 */
let editingTurns = false;
const algField = () => $("alg") as HTMLInputElement;

/** The Load button: adds the typed turns at the current step, or, while editing, replaces the list. */
function loadField() {
  if (editingTurns) updateTurns(algField().value);
  else if (runAlg(algField().value, false)) algField().value = "";
}

/** Starts or cancels editing the turn list in the field. */
function toggleEditTurns() {
  if (editingTurns) {
    editingTurns = false;
    algField().value = "";
  } else if (app.history.length) {
    editingTurns = true;
    algField().value = formatAlg(app.history, app.base.puzzle, app.base.over);
    algField().focus();
  }
  render();
}

/** Replaces the turn list with the edited one. The position stays where the two lists agree. */
function updateTurns(src: string) {
  flushAnimations();
  const puzzle = app.base.puzzle;
  let turns: Turn[];
  try {
    turns = parseAlg(src, puzzle, app.base.over);
  } catch (e) {
    setMessage(e instanceof ParseError ? e.message : String(e), "error");
    return render();
  }
  const { ok, why } = legalPrefix(app.base, turns);
  const next = turns.slice(0, ok);
  let same = 0;
  while (same < Math.min(next.length, app.history.length) && turnName(next[same], puzzle) === turnName(app.history[same], puzzle)) same++;
  app.redo = [];
  const preserved = app.history.slice(0, same);
  // Do not leave a saved gesture half grouped if its rotation was edited away.
  if (same < app.history.length && joined(app.history[same])) while (preserved.length && joined(app.history[preserved.length])) preserved.pop();
  app.history = preserved.concat(next.slice(preserved.length));
  app.cursor = Math.min(app.cursor, preserved.length);
  editingTurns = false;
  algField().value = "";
  recompute();
  syncMeshes(app.current);
  if (why) setMessage(stopsAt(turns, ok, why, puzzle, app.base.over), "error");
  else setMessage(`Turn list updated: ${next.length} turns`, "ok");
  render();
}

/**
 * Adds an algorithm's turns at the current step, replacing any turns after it. Returns
 * whether any turns were added.
 */
function runAlg(src: string, play: boolean): boolean {
  flushAnimations();
  const puzzle = app.current.puzzle;
  let turns: Turn[];
  try {
    turns = parseAlg(src, puzzle, app.current.over);
  } catch (e) {
    setMessage(e instanceof ParseError ? e.message : String(e), "error");
    render();
    return false;
  }
  if (!turns.length) {
    setMessage("Type some moves first, for example (R U2)5", "error");
    render();
    return false;
  }
  // Check legality up front so the stop point is known.
  const { ok, why } = legalPrefix(app.current, turns);
  const startCursor = app.cursor;
  app.redo = [];
  const added = turns.slice(0, ok);
  if (added.length) added[0] = replacing(added[0], app.history.slice(app.cursor));
  app.history = app.history.slice(0, app.cursor).concat(added);
  if (why) setMessage(stopsAt(turns, ok, why, puzzle, app.current.over), "error");
  else setMessage(`${turns.length} ${turns.length === 1 ? "turn" : "turns"} loaded`, "ok");
  if (play) for (let i = startCursor; i < app.history.length; i++) enqueue(app.history[i], true);
  playing = play && queue.length > 0;
  render();
  return ok > 0;
}

function step(dir: 1 | -1) {
  if (anim || queue.length) flushAnimations();
  if (dir > 0 && app.redo.length) {
    const turns = app.redo.pop()!;
    app.history = app.history.slice(0, app.cursor).concat(turns);
    enqueue(turns[0], true, turns.length > 1 ? turns : undefined);
  } else if (dir > 0 && app.cursor < app.history.length) {
    const end = groupEnd(app.history, app.cursor), turns = app.history.slice(app.cursor, end);
    enqueue(turns[0], true, turns.length > 1 ? turns : undefined);
  }
  if (dir < 0 && app.cursor > 0) {
    app.redo = [];
    const start = groupStart(app.history, app.cursor), turns = app.history.slice(start, app.cursor);
    enqueue(turns[0], false, turns.length > 1 ? turns : undefined);
  }
}

function jump(to: number) {
  flushAnimations();
  let target = Math.max(0, Math.min(app.history.length, to));
  if (target !== app.cursor) app.redo = [];
  if (target < app.history.length && joined(app.history[target])) target = target > app.cursor ? groupEnd(app.history, target) : groupStart(app.history, target);
  app.cursor = target;
  recompute();
  syncMeshes(app.current);
  render();
}

// WebKit drops a click when what was pressed is replaced before the finger lifts (a
// button's text, or the list holding it), and a render can come between the two (the
// planner's progress, a turn ending). So renders write text and markup only when it changes.
function setText(el: Element, text: string) {
  if (el.textContent !== text) el.textContent = text;
}
const writtenHtml = new WeakMap<Element, { src: string; html: string }>();
function setHtml(el: Element, src: string) {
  const w = writtenHtml.get(el);
  if (w && w.src === src && w.html === el.innerHTML) return;
  el.innerHTML = src;
  writtenHtml.set(el, { src, html: el.innerHTML });
}

function playToEnd(to = app.history.length) {
  flushAnimations();
  app.redo = [];
  for (let i = app.cursor; i < Math.min(to, app.history.length);) {
    const end = groupEnd(app.history, i), turns = app.history.slice(i, end);
    enqueue(turns[0], true, turns.length > 1 ? turns : undefined);
    i = end;
  }
  playing = queue.length > 0;
  render();
}

/** Stop playing: the turn in progress finishes, the rest wait. */
/** Plays the turns before the cursor backward, undoing each one, back to the start. */
function playToStart() {
  flushAnimations();
  app.redo = [];
  for (let end = app.cursor; end > 0;) {
    const start = groupStart(app.history, end), turns = app.history.slice(start, end);
    enqueue(turns[0], false, turns.length > 1 ? turns : undefined);
    end = start;
  }
  playing = queue.length > 0;
  playingBack = playing;
  render();
}
function stopPlaying() {
  resumePlayback(); // the turn in progress finishes
  queue.length = 0;
  playing = false;
  shuffling = false;
  render();
}

const PUZZLE_KEY = "xcube-lab-puzzle";
const puzzleSessions = new Map<PuzzleDef, Pick<typeof app, "base" | "baseLabel" | "history" | "cursor" | "redo">>();

/**
 * Shows the busy notice over the 3D view until the view has been drawn again (frame()). Call it before
 * work that may keep the page from answering, as a switch to a puzzle whose drawing hasn't
 * been prepared yet: the notice fades in only if the work and the drawing after it take longer
 * than BUSY_DELAY_MS (CSS, .busy-pill.on), so it never flashes for a quick one.
 */
const BUSY_DELAY_MS = 250;
let busy: "" | "hold" | "draw" = "";
let busyWork: (() => void) | null = null;
/** The first notices and 3D view drawings in order ("show", "skip", "draw"), for the tests. */
const busyLog: string[] = [];
function showBusy(text: string, work?: () => void) {
  if (work) busyWork = work;
  if (busyLog.length < 20) busyLog.push("show");
  const pill = $("busy");
  pill.textContent = text;
  pill.style.setProperty("--busy-delay", `${BUSY_DELAY_MS}ms`);
  pill.hidden = false;
  void pill.offsetWidth; // start the fade from transparent
  pill.classList.add("on");
  busy = "hold"; // frame() skips a frame, draws, then takes the notice away
  requestDraw();
}

/** Switch definitions after flushing old motion and before recomputing with the new turns. */
function changePuzzle(next: PuzzleDef) {
  if (P === next) return;
  firstFrameStarted = performance.now();
  // The first drawing of a puzzle prepares its materials, which can take seconds on a phone.
  showBusy(`Loading the ${next.name}…`);
  puzzleSessions.set(P, { base: app.base, baseLabel: app.baseLabel, history: app.history, cursor: app.cursor, redo: app.redo });
  if (shownOver) pivot.quaternion.multiply(overQuaternion(P));
  shownOver = false;
  P = next;
  trail = [];
  codeTyped = codeBlank = editingTurns = false;
  algField().value = "";
  app.modifier = 1;
  buildPieceMeshes();
  buildNet();
  resize();
  updatePuzzleControls();
  try {
    localStorage.setItem(PUZZLE_KEY, P.id);
  } catch {
    // The choice lasts for this visit.
  }
}

function pickPuzzle(next: PuzzleDef) {
  keepPanelInView(() => {
    flushAnimations();
    changePuzzle(next);
    Object.assign(app, puzzleSessions.get(next) ?? { base: State.solved(next), baseLabel: "Solved", history: [], redo: [], cursor: 0 });
    recompute();
    syncMeshes(app.current);
    dismissMessage();
    render();
  });
}

function setBase(st: State, label: string) {
  if (st.puzzle !== P) keepPanelInView(() => startFrom(st, label));
  else startFrom(st, label);
}

function startFrom(st: State, label: string) {
  flushAnimations();
  changePuzzle(st.puzzle);
  app.base = st.clone();
  app.baseLabel = label;
  app.history = [];
  app.redo = [];
  app.cursor = 0;
  if (editingTurns) {
    editingTurns = false;
    algField().value = "";
  }
  recompute();
  syncMeshes(app.current);
  render();
}

// ------------------------------------------------------------------ saved states

interface Saved {
  id: string;
  name: string;
  code: string;
  note?: string;
  savedAt: number;
  source?: string;
}
let saved: Saved[] = [];
let storeKind: "loading" | "shared" | "device" = "loading";
let db: any = null;
const LS_KEY = "xcube-lab-saved";
let pendingDelete: string | null = null;

function readDevice(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "[]");
  } catch {
    return [];
  }
}
/** Store the list on this device. Returns null, or why it could not be stored. */
function writeDevice(list: Saved[]): string | null {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list));
    return null;
  } catch (e: any) {
    return e?.name === "QuotaExceededError" ? "this device's storage is full" : "this browser isn't allowing storage";
  }
}

async function initStore() {
  let ns: any = null;
  try {
    ns = await (window as any).claude?.use?.("db");
  } catch {
    ns = null;
  }
  if (!ns) {
    storeKind = "device";
    saved = readDevice();
    watchAlgorithms();
    render();
    return;
  }
  db = ns;
  storeKind = "shared";
  $("debug-history").hidden = false;
  watchAlgorithms();
  const timer = setTimeout(() => {
    if (!saved.length) setMessage("Saved states can't be reached yet.", "info");
    render();
  }, 10000);
  db.collection("states").onSnapshot(
    (snap: any) => {
      if (!snap.metadata.fromCache) clearTimeout(timer);
      saved = snap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() as object) }) as Saved)
        .sort((a: Saved, b: Saved) => (b.savedAt || 0) - (a.savedAt || 0));
      render();
    },
    (err: any) => {
      clearTimeout(timer);
      setMessage(`Saved states unavailable (${err.code}).`, "error");
      render();
    },
  );
}

async function saveCurrent(name: string, note: string) {
  const entry = {
    name: name || `State ${new Date().toLocaleString()}`,
    code: encodeState(app.current),
    note: note || formatAlgSummary(),
    savedAt: Date.now(),
    source: "page",
  };
  if (storeKind === "shared" && db) {
    try {
      await db.collection("states").add(entry);
      setMessage(`Saved "${entry.name}"`, "ok");
    } catch (e: any) {
      setMessage(`Could not save: ${e?.message ?? e}`, "error");
    }
  } else {
    const list = readDevice();
    list.unshift({ id: String(Date.now()), ...entry });
    const why = writeDevice(list);
    if (why) {
      setMessage(`Could not save: ${why}`, "error");
    } else {
      saved = list;
      setMessage(`Saved "${entry.name}" on this device`, "ok");
    }
  }
  render();
}

async function deleteSaved(id: string) {
  if (storeKind === "shared" && db) {
    try {
      await db.collection("states").doc(id).delete();
    } catch (e: any) {
      setMessage(`Could not delete: ${e?.message ?? e}`, "error");
    }
  } else {
    const list = readDevice().filter((s) => s.id !== id);
    const why = writeDevice(list);
    if (why) setMessage(`Could not delete: ${why}`, "error");
    else saved = list;
  }
  pendingDelete = null;
  render();
}

// Algorithms: named turns with the position they apply to, kept like saved states (the
// shared database's "algorithms" collection, or this device). On a device the list starts
// as the known algorithms (src/core/algorithms.ts); the shared collection is seeded with
// them by Claude. Saved entries can be deleted.
interface SavedAlg {
  id: string;
  name: string;
  alg: string;
  code: string; // the start position, a state code
  note?: string;
  savedAt: number;
  source?: string;
}
let algs: SavedAlg[] = [];
const ALG_LS_KEY = "xcube-lab-algorithms";
let pendingAlgDelete: string | null = null;

const algorithmEntry = (a: KnownAlgorithm, i: number): SavedAlg =>
  ({ id: a.id, name: a.name, alg: a.alg, code: encodeState(a.start()), note: a.situation, savedAt: i + 1, source: "claude" });
// The layer-guide practice cases are part of the Lab, alongside the saved algorithms.
const guidePractice = [...Object.values(CUBE3_ALGORITHMS), ...AXIS_LAYER_ALGORITHMS, ...CENTER_ALGORITHMS, ...PYRAMINX_ALGORITHMS, ...PYRAMINX_INSERTIONS].map(algorithmEntry);

function readDeviceAlgs(): SavedAlg[] {
  try {
    const raw = localStorage.getItem(ALG_LS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* unreadable: start from the known algorithms */
  }
  return KNOWN_ALGORITHMS.map(algorithmEntry);
}
function writeDeviceAlgs(list: SavedAlg[]): string | null {
  try {
    localStorage.setItem(ALG_LS_KEY, JSON.stringify(list));
    return null;
  } catch (e: any) {
    return e?.name === "QuotaExceededError" ? "this device's storage is full" : "this browser isn't allowing storage";
  }
}

function watchAlgorithms() {
  if (!db) {
    algs = readDeviceAlgs();
    return;
  }
  db.collection("algorithms").onSnapshot(
    (snap: any) => {
      algs = snap.docs.map((d: any) => ({ id: d.id, ...(d.data() as object) }) as SavedAlg).sort((a: SavedAlg, b: SavedAlg) => (a.savedAt || 0) - (b.savedAt || 0));
      render();
    },
    (err: any) => {
      setMessage(`Algorithms unavailable (${err.code}).`, "error");
      render();
    },
  );
}

/** Saves the turn list, with the current start position, under `name`. */
/** A solve's step waiting to be saved as an algorithm (its Save… in the step list); Save saves it instead of the turn list. */
let savingStep: Guide | null = null;
async function saveAlgorithm(name: string) {
  const step = savingStep && trail.includes(savingStep) ? savingStep : null;
  savingStep = null;
  const turns = step ? step.step.turns : app.history;
  if (!turns.length) {
    setMessage("Make or load some turns first, then save them.", "error");
    return render();
  }
  const start = step?.from ?? app.base;
  const alg = formatAlg(turns, start.puzzle, start.over);
  const note = step ? `${stageName(step.step)} step of a solve` : `From ${app.baseLabel}`;
  const entry = { name: name || alg, alg, code: encodeState(start), note, savedAt: Date.now(), source: "page" };
  if (db) {
    try {
      await db.collection("algorithms").add(entry);
      setMessage(`Saved "${entry.name}"`, "ok");
    } catch (e: any) {
      setMessage(`Could not save: ${e?.message ?? e}`, "error");
    }
  } else {
    const list = [...algs, { id: String(Date.now()), ...entry }];
    const why = writeDeviceAlgs(list);
    if (why) setMessage(`Could not save: ${why}`, "error");
    else {
      algs = list;
      setMessage(`Saved "${entry.name}" on this device`, "ok");
    }
  }
  render();
}

async function deleteAlgorithm(id: string) {
  if (db) {
    try {
      await db.collection("algorithms").doc(id).delete();
    } catch (e: any) {
      setMessage(`Could not delete: ${e?.message ?? e}`, "error");
    }
  } else {
    const list = algs.filter((a) => a.id !== id);
    const why = writeDeviceAlgs(list);
    if (why) setMessage(`Could not delete: ${why}`, "error");
    else algs = list;
  }
  pendingAlgDelete = null;
  render();
}

function loadAlgorithm(id: string) {
  const a = guidePractice.find((x) => x.id === id) ?? algs.find((x) => x.id === id);
  if (!a) return;
  let start: State;
  try {
    start = decodeState(a.code);
    parseAlg(a.alg, start.puzzle, start.over);
  } catch (e) {
    setMessage(`Couldn't load "${a.name}": ${(e as Error).message}`, "error");
    return render();
  }
  setBase(start, a.name);
  runAlg(a.alg, false);
  setMessage(`Loaded "${a.name}". Play it with ▶ or step with ▶1.`, "ok");
  render();
}

function renderAlgorithms() {
  // One whose code names no puzzle is listed on every puzzle, where Load says what is wrong with it.
  const currentAlgorithms = [...guidePractice, ...algs].filter((a) => (stateCodePuzzle(a.code) ?? P) === P);
  setHtml($("known-list"), currentAlgorithms.length
    ? currentAlgorithms
        .map(
          (a) => `<li><div class="saved-main"><span class="saved-name">${escapeHtml(a.name)}</span><span class="known-alg">${escapeHtml(a.alg)}</span>${a.note ? `<span class="hint">${escapeHtml(a.note)}</span>` : ""}</div>
        <div class="saved-actions"><button class="btn small" data-alg-load="${a.id}">Load</button>
        ${guidePractice.includes(a) ? "" : pendingAlgDelete === a.id ? `<button class="btn small danger" data-alg-del-yes="${a.id}">Delete</button><button class="btn small" data-alg-del-no="1">Keep</button>` : `<button class="btn small ghost" data-alg-del="${a.id}" aria-label="Delete ${escapeHtml(a.name)}">✕</button>`}</div></li>`,
        )
        .join("")
    : `<li class="hint">${storeKind === "loading" ? "Loading algorithms…" : "No algorithms yet. Type turns above, name them, and save them."}</li>`);
}

function bindAlgorithms() {
  $("known-list").addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("button");
    const ds = el?.dataset;
    if (!ds) return;
    if (ds.algLoad) endingSolve(() => loadAlgorithm(ds.algLoad!));
    else if (ds.algDel) {
      pendingAlgDelete = ds.algDel;
      render();
    } else if (ds.algDelYes) deleteAlgorithm(ds.algDelYes);
    else if (ds.algDelNo) {
      pendingAlgDelete = null;
      render();
    }
  });
  $("alg-save").addEventListener("click", () => {
    const n = $("alg-name") as HTMLInputElement;
    saveAlgorithm(n.value.trim());
    n.value = "";
  });
  $("alg-save-cancel").addEventListener("click", () => {
    savingStep = null;
    ($("alg-name") as HTMLInputElement).value = "";
    render();
  });
}

function formatAlgSummary(): string {
  const done = app.history.slice(0, app.cursor);
  return `${app.baseLabel}${done.length ? " + " + formatAlg(done, app.base.puzzle, app.base.over) : ""}`;
}

// ------------------------------------------------------------------ UI

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function chip(text: string, cls: string, title = "") {
  return `<span class="chip ${cls}" title="${title}">${text}</span>`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function puzzleTag(code: string): string {
  const puzzle = stateCodePuzzle(code);
  return !puzzle || puzzle === P ? "" : `<span class="hint">${escapeHtml(puzzle.name)}</span>`;
}

function render() {
  requestDraw();
  scheduleSession();
  const st = app.current;
  refreshGuide();
  renderInfo();
  // status
  const shape = st.puzzle.shape;
  const solvedNow = isSolved(st);
  const orientation = shape.changes ? shapeStatus(st) : null;
  const shapeChip = $("shape-chip");
  shapeChip.hidden = !shape.changes && !solvedNow;
  setText(shapeChip, solvedNow ? "Solved" : shape.changes ? shape.name : "");
  shapeChip.className = `chip ${orientation === "out" ? "off" : "good"}`;
  shapeChip.title = solvedNow ? "Solved" : !shape.changes ? "" :
    orientation === "out" ? "Out of shape" : `In the ${shape.name}${orientation === "tipped" ? ", tipped" : ""}`;
  if (orientation) $("status").dataset.shape = orientation;
  else delete $("status").dataset.shape;
  $("status").dataset.solved = String(solvedNow);
  // A letter for each outer turn, green when it can turn.
  setHtml($("outer-grid"), outerAvailability(st)
    .map(([n, c]) => `<span class="chip ${c === 9 ? "on" : "off-plain"}" data-outer="${n}" title="${c === 9 ? `${n} can turn` : `${n} refuses: ${c} of 9 pieces`}">${n}</span>`)
    .join(""));
  // Undo, over the 3D view's corner, only while there is a turn to undo.
  $("undo").hidden = app.cursor <= 0 || shuffling;

  renderHold(st);
  renderColorFaceNames(st);

  // message
  const msg = $("message");
  const stage = $("scene").parentElement!;
  const messageHost = messagePlace === "view" ? stage : document.body;
  if (msg.parentElement !== messageHost) messageHost.append(msg);
  msg.replaceChildren();
  const names = messageControls.filter((n) => app.message.includes(n));
  const parts = names.length ? app.message.split(new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`)) : [app.message];
  for (const part of parts) {
    if (!names.includes(part)) msg.append(part);
    else {
      const b = document.createElement("span");
      b.className = "ui-name";
      b.textContent = part;
      msg.append(b);
    }
  }
  msg.className = `message ${app.messageKind}`;
  msg.hidden = !app.message;
  placeMessageNear(msg, messagePlace instanceof DOMRect && app.message ? messagePlace : null);
  if (app.message && messageShown !== messageSeq) {
    messageShown = messageSeq;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(dismissMessage, app.messageKind === "error" ? 8000 : 4000);
  }

  // history strip
  const hist = turnListHtml();
  // A shuffle's turns would give the way back away, so they are not shown while it plays.
  const keepScroll = $("history").scrollLeft; // rebuilding the row would reset it
  setHtml($("history"), shuffling ? `<span class="hint">Shuffling…</span>` : hist || `<span class="hint">Turns you make or load appear here; tap one to go to it.</span>`);
  $("history").scrollLeft = keepScroll;
  keepTurnInSight();
  setText($("counter"), `${app.cursor}/${app.history.length}`);
  setText($("load"), editingTurns ? "Update" : "Load");
  setText($("alg-edit"), editingTurns ? "Cancel" : "Edit");
  ($("alg-edit") as HTMLButtonElement).disabled = !editingTurns && !app.history.length;
  if (!playing) playingBack = false;
  const play = $("last");
  setText(play, playing && !playingBack ? "■" : "▶");
  play.setAttribute("aria-label", playing && !playingBack ? "Stop" : "Play to the end");
  play.classList.toggle("stop", playing && !playingBack);
  const back = $("rewind");
  setText(back, playing && playingBack ? "■" : "◀");
  back.setAttribute("aria-label", playing && playingBack ? "Stop" : "Play backward to the start");
  back.classList.toggle("stop", playing && playingBack);
  setText($("base-label"), app.baseLabel);
  // Each button is grayed out when it can't do anything right now.
  const len = app.history.length, at = app.cursor;
  const dis = (id: string, off: boolean) => (($(id) as HTMLButtonElement).disabled = off);
  dis("first", at === 0 && !playing);
  dis("rewind", at === 0 && !(playing && playingBack));
  dis("back", at === 0);
  dis("fwd", at >= len && !app.redo.length);
  $("fwd").setAttribute("aria-label", app.redo.length ? "Redo the last turn" : "Forward one turn");
  $("fwd").title = app.redo.length ? "Redo the last turn" : "Forward one turn";
  dis("last", at >= len && !(playing && !playingBack));
  dis("load", !editingTurns && !algField().value.trim());
  if (savingStep && !trail.includes(savingStep)) savingStep = null;
  dis("alg-save", !len && !savingStep);
  $("alg-save-note").hidden = !savingStep;
  if (savingStep) $("alg-save-what").textContent = `step ${savingStep.index}, ${stageName(savingStep.step)}: its ${savingStep.step.turns.length} turns, from where it starts`;
  dis("clear", !len);
  dis("reset", !len && isSolved(app.current));
  $("list-clear").hidden = !len || shuffling;

  // modifier buttons
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-mod]")) b.classList.toggle("sel", Number(b.dataset.mod) === app.modifier);
  // outer move buttons: show disabled when blocked
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-move]")) {
    const def = P.moveByName.get(b.dataset.move!);
    if (def === undefined) continue;
    const blocked = blockedReason(st, { def, amount: 1 });
    b.classList.toggle("blocked", !!blocked);
    const held = b.classList.contains("inverted");
    const order = P.moves[def].order, amount = modifierAmount(app.modifier, order);
    setText(b, heldButtonName(b) + suffixFor(held ? invertAmount(amount, order) : amount, order));
  }

  // flat view

  // saved list
  const where = storeKind === "shared" ? "Shared with Claude" : storeKind === "device" ? "This device only" : "Loading";
  setText($("store-kind"), where);
  setHtml($("saved-list"), saved.length
    ? saved
        .map(
          (s) => `<li>
        <div class="saved-main"><span class="saved-name">${escapeHtml(s.name)}</span>${puzzleTag(s.code)}
        <span class="saved-note">${escapeHtml(s.note ?? "")}${s.source === "claude" ? " · from Claude" : ""}</span></div>
        <div class="saved-actions">
          <button class="btn small" data-load="${s.id}" title="Make this position the start">Load</button>
          ${pendingDelete === s.id ? `<button class="btn small danger" data-del-yes="${s.id}">Delete</button><button class="btn small" data-del-no="1">Keep</button>` : `<button class="btn small ghost" data-del="${s.id}" aria-label="Delete ${escapeHtml(s.name)}">✕</button>`}
        </div></li>`,
        )
        .join("")
    : `<li class="hint">No saved states yet. Save the current position to come back to it later.</li>`);
  // The field shows this position's code, except while a code is being typed or pasted.
  // Typed text is thrown away when the position changes, and the field says so.
  const code = encodeState(st);
  const codeField = $("code") as HTMLInputElement;
  const codeBox = $("code-field");
  if (codeTyped && code !== codeShown) {
    codeTyped = false;
    codeBox.classList.remove("replaced");
    void codeBox.offsetWidth; // restart the flash
    codeBox.classList.add("replaced");
    setMessage("The puzzle moved, so the code you typed was replaced by the current position's", "info");
  }
  codeShown = code;
  const blankForTyping = !codeTyped && codeBlank;
  if (!codeTyped && !blankForTyping) codeField.value = code;
  setText($("code-readout"), code);
  codeBox.classList.toggle("showing", !codeTyped && !blankForTyping);
  fitCodeReadout();
  const typedOk = codeTyped && codeIsValid(codeField.value);
  codeField.classList.toggle("invalid", codeTyped && !typedOk);
  ($("import") as HTMLButtonElement).disabled = !typedOk;
  // Only a position turns can't reach (from an X1 or C1 code or edited colors) has no
  // letter code. The note keeps its line either way, so the page doesn't shift.
  const why = unreachableReason(st);
  const note = $("code-note");
  const unnamed = codeTyped && codeField.value.trim().length > 3 && !stateCodePuzzle(codeField.value);
  note.textContent = unnamed ? `Start the code with its puzzle: ${PUZZLES.map((p) => p.stateCode.index.prefix).join(" ")}`
    : why === null ? "" : "No letter code: turns can't reach this position.";
  note.title = unnamed ? "" : why ?? "";
  renderAlgorithms();
}

/**
 * The turn list is one row that scrolls sideways: keep the current turn (or, before a
 * step's first turn, its tag) in sight, with a little of what comes next.
 */
let scrollToStep = false;
let slideUntil = 0;
/** Scrolls a row sideways to `to` over about a third of a second, eased at both ends. */
function slideScroll(el: HTMLElement, to: number) {
  const from = el.scrollLeft, ms = 350, t0 = performance.now();
  if (reduceMotion || Math.abs(to - from) < 1) {
    el.scrollLeft = to;
    return;
  }
  slideUntil = t0 + ms + 50;
  // Timed by the clock as each frame runs, from the first frame that does. A frame's own
  // timestamp is when its vsync fired, which can be well before it runs (while the work
  // that started the slide still holds the page), so the next frame's timestamp could be
  // most of the slide later and the slide would jump.
  let start = -1;
  const step = () => {
    const now = performance.now();
    if (start < 0) {
      start = now;
      slideUntil = Math.max(slideUntil, start + ms + 50);
    }
    const t = Math.max(0, Math.min(1, (now - start) / ms));
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    el.scrollLeft = from + (to - from) * e;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function keepTurnInSight() {
  const list = $("history");
  const box = list.querySelector<HTMLElement>(".step-box.on");
  if (scrollToStep && box) {
    scrollToStep = false;
    // The whole step if it fits; if it doesn't, its start, with the current turn just before it.
    const cur = list.querySelector<HTMLElement>(".tok.cur");
    const from = (cur ? offsetIn(cur, list) : offsetIn(box, list)) - 8; // keep this at the left edge or right of it
    const end = offsetIn(box, list) + box.offsetWidth + 8 - list.clientWidth; // scrolled at least this far, all of the box shows
    const left = end <= from ? Math.min(Math.max(list.scrollLeft, end), from) : from;
    slideScroll(list, Math.max(0, left));
    return;
  }
  // While that slide plays, setting the scroll would cut it short.
  if (performance.now() < slideUntil) return;
  // The current turn and the next two things after it (a step's tag and its first turn,
  // say), or the start of the list before the first turn.
  const items = [...list.querySelectorAll<HTMLElement>(".tok, .step-tag")];
  const at = items.findIndex((e) => e.classList.contains("cur"));
  let end = at;
  while (items[end + 1]?.classList.contains("cur")) end++;
  const shown = items.slice(Math.max(0, at), end + 3);
  if (!shown.length) return;
  const left = offsetIn(shown[0], list), last = shown[shown.length - 1];
  const right = Math.min(offsetIn(last, list) + last.offsetWidth, left + list.clientWidth - 8), room = list.clientWidth;
  if (left < list.scrollLeft + 4) list.scrollLeft = Math.max(0, left - 24);
  else if (right > list.scrollLeft + room - 4) list.scrollLeft = right - room + 24;
}
/** An element's left edge in a scrolling container's content. */
function offsetIn(el: HTMLElement, container: HTMLElement): number {
  return el.getBoundingClientRect().left - container.getBoundingClientRect().left + container.scrollLeft;
}

/**
 * The current code is drawn at the largest size up to 13px that fits it on one line,
 * measured, since the width of the code's font differs from one fallback font to another.
 */
function fitCodeReadout() {
  const r = $("code-readout");
  r.style.fontSize = "13px";
  if (!r.clientWidth) return; // not laid out (its disclosure is closed)
  const pad = parseFloat(getComputedStyle(r).paddingLeft) + parseFloat(getComputedStyle(r).paddingRight);
  const room = r.clientWidth - pad;
  const need = r.scrollWidth - pad;
  if (need <= room) return;
  // Text width isn't quite in proportion to its size, so check and step down until it fits.
  let size = Math.floor(((13 * room) / need) * 10) / 10;
  r.style.fontSize = `${size}px`;
  while (size > 7 && r.scrollWidth > r.clientWidth) {
    size = Math.round((size - 0.2) * 10) / 10;
    r.style.fontSize = `${size}px`;
  }
}

/** The state code field holds a code typed or pasted in, not yet loaded. */
let codeTyped = false;
/** The position code the field last showed, to notice the position changing under typed text. */
let codeShown = "";
/** Copy's fallback selects the shown code for copying by hand; that focus doesn't empty it. */
let selectingCode = false;
/** The field was emptied on being tapped into, for a code to be pasted or typed. */
let codeBlank = false;
function codeIsValid(text: string): boolean {
  try {
    decodeState(text);
    return true;
  } catch {
    return false;
  }
}


// This cube-oriented picker maps 2 to the prime on an order-3 move; a puzzle with
// different orders needs a picker that offers its own amounts.
const modifierAmount = (a: 1 | 2 | 3, order: number) => a === 3 ? order - 1 : Math.min(a, order - 1);
const suffixFor = (a: number, order: number) => a === 1 ? "" : a === order - 1 ? "'" : String(a);
const invertAmount = (a: number, order: number) => order - a;

function pressMove(name: string, inverted: boolean) {
  const def = P.moveByName.get(name);
  if (def === undefined) return;
  const order = P.moves[def].order, selected = modifierAmount(app.modifier, order);
  const amount = inverted ? invertAmount(selected, order) : selected;
  doTurn({ def, amount });
  if (app.modifier !== 1 && !($("sticky-mod") as HTMLInputElement).checked) app.modifier = 1;
  render();
}

/**
 * Turn buttons: a tap does the shown turn. Hold for about half a second and the
 * button flips to the opposite direction (U becomes U'); releasing does that turn.
 * Sliding off the button before releasing does nothing.
 */
const LONG_PRESS_MS = 450;
/** Space between the press tip and the top of the button under the finger. */
const PRESS_TIP_GAP = 14;

/**
 * While a finger holds a turn button, the turn a release will make, shown above it (a finger
 * hides the button itself, and so the flip to the inverse); null hides it.
 */
function pressTip(b: HTMLElement | null, text = "", inverted = false) {
  const tip = $("press-tip");
  if (!b) {
    tip.hidden = true;
    return;
  }
  const name = heldButtonName(b);
  const key = document.createElement("span");
  key.className = "tip-key";
  key.textContent = text.startsWith(name) ? name : text;
  const amount = document.createElement("span");
  amount.className = "tip-amount";
  amount.textContent = text.startsWith(name) ? text.slice(name.length) : "";
  tip.replaceChildren(key, amount);
  tip.classList.toggle("inverted", inverted);
  tip.dataset.turn = name;
  tip.dataset.axis = b.dataset.axis ?? "";
  tip.hidden = false;
  // A lowercase letter's ink sits low in its line, so its tip is padded to center the ink on the axis mark.
  const low = inkDrop(tip, b.dataset.move ?? "");
  tip.style.setProperty("--pt", `${6 + Math.max(0, -2 * low)}px`);
  tip.style.setProperty("--pb", `${6 + Math.max(0, 2 * low)}px`);
  const r = b.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(8, r.top - h - PRESS_TIP_GAP)}px`;
}
function bindMoveButtons() {
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-move]")) {
    const name = b.dataset.move!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active: number | null = null;
    let downAt = 0; // event timestamp of the press
    let long = false;
    let touch = false; // a finger, which hides the button: the press tip shows the turn instead
    let refused = false; // the turn can't be made now (an outer turn on an incomplete extension): a press shows nothing
    const show = (inverted: boolean) => {
      if (refused) inverted = false;
      const order = P.moves[P.moveByName.get(name)!].order, selected = modifierAmount(app.modifier, order);
      const amount = inverted ? invertAmount(selected, order) : selected;
      setText(b, heldButtonName(b) + suffixFor(amount, order));
      b.classList.toggle("inverted", inverted);
      // Under a finger the key is highlighted the whole time it is touched, as a phone keyboard's is.
      b.classList.toggle("pressed", touch && active !== null && !refused);
      if (touch && active !== null && !refused) pressTip(b, b.textContent, inverted);
    };
    const reset = () => {
      clearTimeout(timer);
      active = null;
      long = false;
      show(false);
      if (touch) pressTip(null);
      touch = false;
    };
    b.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // Touch pointers are captured by default; release so sliding off is noticed.
      if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
      active = e.pointerId;
      downAt = e.timeStamp;
      long = false;
      touch = e.pointerType !== "mouse";
      refused = b.classList.contains("blocked");
      show(false);
      timer = setTimeout(() => {
        long = true;
        show(true);
      }, LONG_PRESS_MS);
    });
    b.addEventListener("pointerup", (e) => {
      if (e.pointerId !== active) return;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("button") === b;
      // Timed by the events, so a press held long enough counts even if the timer ran late.
      const inverted = long || e.timeStamp - downAt >= LONG_PRESS_MS;
      reset();
      if (over) pressMove(name, inverted);
    });
    b.addEventListener("pointerleave", (e) => {
      if (e.pointerId === active) reset();
    });
    b.addEventListener("pointercancel", reset);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    // Keyboard activation (Enter / Space) arrives as a click with detail 0.
    b.addEventListener("click", (e) => {
      if (e.detail === 0) pressMove(name, false);
    });
  }
}

/** Runs `act` when a finger, pen or the main mouse button goes down on `b`: a picker answers on touch, not on lift. */
function onPress(b: HTMLElement, act: () => void) {
  b.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    act();
  });
}

/** Each section's heading collapses and expands it; the choice is remembered on this device. */
// Panel tabs (phones). The panels sit side by side in a sideways-scrolling row that snaps to
// one panel; a tab scrolls to its panel, and scrolling (a swipe) selects the tab of the panel
// in view. Sliding a finger along the tab row selects each tab it passes. The panel shown
// is kept on the device.
const TAB_KEY = "xcube-lab-tab";
/** Brings a panel into view by its tab's name (set up by setupTabs). */
let showTab: (name: string) => void = () => {};
let refreshTabs = () => {};
/** Hides or shows panels (`change`) without moving the panel being looked at (set up by setupTabs). */
let keepPanelInView = (change: () => void) => change();

function setupTabs() {
  const stack = $("stack-col");
  const tabs = [...document.querySelectorAll<HTMLButtonElement>("#tabs [data-tab]")];
  const visibleTabs = () => tabs.filter((t) => !t.hidden);
  const panelOf = (t: HTMLButtonElement) => document.getElementById(t.getAttribute("aria-controls")!)!;
  const mark = (on: HTMLButtonElement) => {
    for (const t of tabs) {
      t.setAttribute("aria-selected", String(t === on));
      t.tabIndex = t === on ? 0 : -1;
    }
    try {
      localStorage.setItem(TAB_KEY, on.dataset.tab!);
    } catch {
      /* storage unavailable */
    }
  };
  // While a tab's own scroll is under way its tab stays marked, though other panels pass by.
  let heading: HTMLButtonElement | null = null;
  const show = (t: HTMLButtonElement, smooth: boolean) => {
    mark(t);
    if (WIDE.matches) return;
    const left = offsetIn(panelOf(t), stack);
    heading = Math.abs(left - stack.scrollLeft) < 2 ? null : t;
    stack.scrollTo({ left, behavior: smooth && !reduceMotion ? "smooth" : "auto" });
  };
  let saved = "start";
  try {
    saved = localStorage.getItem(TAB_KEY) || "start";
    if (saved === "saved") saved = "start";
  } catch {
    /* storage unavailable */
  }
  show(visibleTabs().find((t) => t.dataset.tab === saved) ?? tabs[0], false);
  showTab = (name: string) => {
    const t = tabs.find((x) => x.dataset.tab === name);
    if (!t || t.hidden) return;
    show(t, true);
    // On a wide screen a panel collapsed from its heading opens again, so what was asked for shows.
    const panel = panelOf(t);
    if (WIDE.matches && panel.classList.contains("collapsed")) panel.querySelector<HTMLElement>(".sec-toggle")?.click();
    if (WIDE.matches) panel.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
  };
  refreshTabs = () => {
    const selected = tabs.find((t) => t.getAttribute("aria-selected") === "true");
    if (selected?.hidden) show(tabs[0], false);
  };
  // A puzzle without a flat view or a solver hides those panels. On a phone the row of
  // panels keeps its scroll offset, which then shows another panel (iOS doesn't snap back
  // to the one it showed), so the selected one is shown again. On a wide screen the page
  // gets shorter or longer above the panel in view, so the page scrolls by as much. A
  // puzzle change also rebuilds other panels (the turn buttons, the algorithms), so the
  // whole change goes through here: measured after only some of it, a page scrolled to the
  // bottom was clamped while shorter, and the panel moved when the rest grew back.
  let keeping = false;
  keepPanelInView = (change) => {
    // Inside another call, the outer one measures after every change.
    if (keeping) return change();
    if (!WIDE.matches) {
      change();
      const selected = tabs.find((t) => t.getAttribute("aria-selected") === "true");
      show(selected && !selected.hidden ? selected : visibleTabs()[0], false);
      return;
    }
    // The panel looked at: of those that stay, the one nearest the middle of the screen, or
    // the last one when the page is scrolled to the bottom (a short last panel scrolled to
    // stops there, below the middle, and panels shown again above it would push it off).
    const middle = innerHeight / 2;
    const atBottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const away = (r: DOMRect) => (r.top > middle ? r.top - middle : r.bottom < middle ? middle - r.bottom : 0);
    const before = [...stack.querySelectorAll<HTMLElement>(".panel")].filter((p) => !p.hidden).map((p) => ({ p, r: p.getBoundingClientRect() }));
    if (atBottom) before.reverse();
    keeping = true;
    try {
      change();
    } finally {
      keeping = false;
    }
    const stay = before.filter(({ p }) => !p.hidden);
    const anchor = atBottom ? stay[0] : stay.sort((a, b) => away(a.r) - away(b.r))[0];
    // To a place on the page, not by a difference: scrolled to the bottom, WebKit gives the
    // panel's place before it clamps the scroll to the shorter page, and then clamps it.
    if (anchor) window.scrollTo(0, anchor.p.getBoundingClientRect().top + scrollY - anchor.r.top);
  };
  for (const t of tabs) t.addEventListener("click", () => {
    show(t, true);
    revealPanels();
  });
  // Only after a tap: after a swipe, which scrolls the panel or the page, the page stays where
  // the swipe left it (scrolled back down at once, the page could never go back up to the top).
  let touchStart: { y: number; scrollY: number } | null = null;
  const startTouch = (e: TouchEvent | PointerEvent) => {
    const y = "touches" in e ? e.touches[0]?.clientY : e.clientY;
    if (y != null) touchStart = { y, scrollY };
  };
  const endTouch = (e: TouchEvent | PointerEvent) => {
    const y = "changedTouches" in e ? e.changedTouches[0]?.clientY : e.clientY;
    const start = touchStart;
    if (!start || y == null || Math.abs(y - start.y) > 10 || Math.abs(scrollY - start.scrollY) > 2) return;
    revealPanels();
  };
  for (const el of [stack, $("tabs")]) {
    for (const type of ["touchstart", "pointerdown"] as const) el.addEventListener(type, startTouch, { passive: true });
    for (const type of ["touchend", "pointerup"] as const) el.addEventListener(type, endTouch, { passive: true });
  }
  // A swipe across the panels: the tab of the panel nearest in view is marked at once, as
  // the panels move, not when they come to rest.
  const nearest = () => visibleTabs().reduce((a, b) => (Math.abs(offsetIn(panelOf(a), stack) - stack.scrollLeft) <= Math.abs(offsetIn(panelOf(b), stack) - stack.scrollLeft) ? a : b));
  stack.addEventListener("scroll", () => {
    if (WIDE.matches) return;
    const near = nearest();
    if (heading) {
      if (near === heading && Math.abs(offsetIn(panelOf(near), stack) - stack.scrollLeft) < 2) heading = null;
      return;
    }
    if (near.getAttribute("aria-selected") !== "true") mark(near);
  });
  // A finger on the panels takes over from a tab's scroll.
  for (const type of ["touchstart", "pointerdown", "wheel"]) stack.addEventListener(type, () => (heading = null), { passive: true });
  stack.addEventListener("scrollend", () => {
    heading = null;
    const near = nearest();
    if (!WIDE.matches && near.getAttribute("aria-selected") !== "true") mark(near);
  });
  // Sliding along the tab row selects each tab under the finger.
  const row = $("tabs");
  let sliding = false;
  const under = (e: PointerEvent) =>
    visibleTabs().find((b) => {
      const r = b.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX < r.right;
    });
  const pick = (e: PointerEvent) => {
    const t = under(e);
    if (t && t.getAttribute("aria-selected") !== "true") show(t, true);
  };
  // The row captures the pointer, so a tap selects on the way down rather than by click.
  row.addEventListener("pointerdown", (e) => {
    sliding = true;
    row.setPointerCapture?.(e.pointerId);
    pick(e);
  });
  row.addEventListener("pointermove", (e) => {
    if (sliding) pick(e);
  });
  const end = () => (sliding = false);
  row.addEventListener("pointerup", end);
  row.addEventListener("pointercancel", end);
  // Arrow keys move between tabs.
  row.addEventListener("keydown", (e) => {
    const shown = visibleTabs();
    const i = shown.findIndex((t) => t.getAttribute("aria-selected") === "true");
    const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -2;
    if (j >= 0 && j < shown.length) {
      e.preventDefault();
      show(shown[j], true);
      shown[j].focus();
    }
  });
  // Turning the phone, or the layout switching, keeps the selected panel in view.
  window.addEventListener("resize", () => {
    const on = tabs.find((t) => t.getAttribute("aria-selected") === "true");
    if (on) show(on, false);
  });
}

/**
 * The Debug panel: every setting declared with `tunable` (tuning.ts), as a slider, for
 * tuning by eye; a peer of the other panels, shown only while the ⓘ panel's Debug panel
 * switch is on (kept on the device). The values themselves are never kept.
 */
const DEBUG_PANEL_KEY = "xcube-lab-debug-panel";
/** The ⓘ the Lab's other info buttons draw. */
const INFO_ICON = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="7.4" r="1.3" fill="currentColor"/><path d="M12 10.6v6.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
function setupDebugPanel() {
  const on = $("debug-panel-on") as HTMLInputElement;
  const tab = document.querySelector<HTMLElement>('[role="tab"][data-tab="debug"]')!;
  const panel = $("panel-debug"), list = $("tune-list");
  const show = (shown: boolean, pick: boolean) => {
    on.checked = shown;
    panel.hidden = tab.hidden = !shown;
    refreshTabs();
    if (shown && pick) showTab("debug");
  };
  let kept = false;
  try {
    kept = localStorage.getItem(DEBUG_PANEL_KEY) === "1";
  } catch {
    /* storage unavailable */
  }
  show(kept, false);
  on.addEventListener("change", () => {
    try {
      localStorage.setItem(DEBUG_PANEL_KEY, on.checked ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
    show(on.checked, true);
  });
  // One row a setting, under its group's name: a slider, a switch or a menu, by its kind.
  // Built again when a setting is declared, and brought up to date when a value changes.
  const rows = new Map<string, { control: HTMLInputElement | HTMLSelectElement; out: HTMLButtonElement }>();
  const controlFor = (t: Tunable) => {
    if (t.kind === "choice") {
      const menu = document.createElement("select");
      for (const o of t.options) menu.add(new Option(o.label, o.value));
      menu.addEventListener("change", () => setTunable(t.key, menu.value));
      return menu;
    }
    const input = document.createElement("input");
    if (t.kind === "switch") {
      input.type = "checkbox";
      input.addEventListener("change", () => setTunable(t.key, input.checked));
    } else {
      input.type = "range";
      Object.assign(input, { min: String(t.min), max: String(t.max), step: String(t.step) });
      input.addEventListener("input", () => setTunable(t.key, Number(input.value)));
    }
    return input;
  };
  // Shows a value in a control, only where it differs, so a slider being dragged isn't set at each step.
  const showIn = (control: HTMLInputElement | HTMLSelectElement, t: Tunable) => {
    if (control instanceof HTMLSelectElement) {
      if (control.value !== t.value) control.value = t.value as string;
    } else if (control.type === "checkbox") control.checked = t.value as boolean;
    else if (control.valueAsNumber !== t.value) control.value = String(t.value);
  };
  // One explanation unfolded at a time, under its row; null folds them all.
  const showTuneHelp = (shown: HTMLElement | null) => {
    for (const help of list.querySelectorAll<HTMLElement>(".tune-help")) {
      help.hidden = help !== shown;
      list.querySelector(`[aria-controls="${help.id}"]`)!.setAttribute("aria-expanded", String(help === shown));
    }
  };
  const sync = () => {
    const all = tunables();
    if (all.some((t) => !rows.has(t.key))) {
      list.replaceChildren();
      rows.clear();
      const groups = [...new Set(all.map((t) => t.group))];
      for (const group of groups) {
        const head = document.createElement("div");
        head.className = "tune-group";
        head.textContent = group;
        const groupRows = document.createElement("div");
        groupRows.className = "tune-rows";
        list.append(head, groupRows);
        for (const t of all.filter((x) => x.group === group)) {
          const row = document.createElement("div");
          row.className = "tune-row";
          row.dataset.tune = t.key;
          row.dataset.kind = t.kind;
          const label = document.createElement("label");
          label.textContent = t.label;
          const control = controlFor(t);
          const id = `tune-${t.key.replace(/\W/g, "-")}`;
          control.id = label.htmlFor = id;
          // The ⓘ sits beside the name, not inside its label, where a tap would also flip a switch.
          const name = document.createElement("div");
          name.className = "tune-name";
          const info = document.createElement("button");
          info.type = "button";
          info.className = "tune-info";
          info.innerHTML = INFO_ICON;
          info.setAttribute("aria-label", `What ${t.label} does`);
          info.setAttribute("aria-expanded", "false");
          info.setAttribute("aria-controls", `${id}-help`);
          name.append(label, info);
          const help = document.createElement("p");
          help.className = "tune-help";
          help.id = `${id}-help`;
          help.textContent = t.help;
          help.hidden = true;
          info.addEventListener("click", () => showTuneHelp(help.hidden ? help : null));
          const out = document.createElement("button");
          out.type = "button";
          out.className = "tune-value";
          out.addEventListener("click", () => setTunable(t.key, t.default));
          row.append(name, control, out, help);
          groupRows.append(row);
          rows.set(t.key, { control, out });
        }
      }
    }
    for (const t of all) {
      const { control, out } = rows.get(t.key)!;
      const changed = t.value !== t.default;
      showIn(control, t);
      // A menu shows its value itself, so its readout is only the way back to the default.
      out.textContent = t.kind === "choice" ? (changed ? "↺" : "") : tunableText(t);
      out.classList.toggle("changed", changed);
      out.disabled = !changed;
      out.title = changed ? `Reset to its default, ${tunableText(t, t.default)}` : "Its default";
    }
    const changed = Object.keys(changedTunables()).length > 0;
    ($("tune-copy") as HTMLButtonElement).disabled = ($("tune-reset") as HTMLButtonElement).disabled = !changed;
    $("tune-empty").hidden = all.length > 0;
  };
  onTunables(() => {
    sync();
    requestDraw();
  });
  sync();
  $("tune-reset").addEventListener("click", () => resetTunables());
  $("tune-copy").addEventListener("click", async () => {
    const text = JSON.stringify(changedTunables(), null, 1);
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Changes copied", "ok");
    } catch {
      setMessage(`Copy these changes by hand: ${text}`, "info");
    }
  });
}

const SEC_KEY = "xcube-lab-collapsed";
function setupCollapsibles() {
  let closed: string[] = [];
  try {
    closed = JSON.parse(localStorage.getItem(SEC_KEY) || "[]");
  } catch {
    closed = [];
  }
  for (const sec of document.querySelectorAll<HTMLElement>("[data-sec]")) {
    const name = sec.dataset.sec!;
    const h = sec.querySelector("h2");
    if (!h) continue;
    // Mark the direct child that holds the heading as the part that stays visible.
    let head: HTMLElement = h;
    while (head.parentElement && head.parentElement !== sec) head = head.parentElement;
    head.classList.add("sec-head");
    h.classList.add("sec-toggle");
    h.setAttribute("role", "button");
    h.tabIndex = 0;
    const apply = (collapsed: boolean) => {
      sec.classList.toggle("collapsed", collapsed);
      h.setAttribute("aria-expanded", String(!collapsed));
      if (!collapsed && name === "view3d") requestAnimationFrame(() => resize());
    };
    apply(closed.includes(name));
    const toggle = () => {
      const collapsed = !sec.classList.contains("collapsed");
      apply(collapsed);
      closed = collapsed ? [...new Set([...closed, name])] : closed.filter((n) => n !== name);
      try {
        localStorage.setItem(SEC_KEY, JSON.stringify(closed));
      } catch {
        /* storage unavailable */
      }
    };
    h.addEventListener("click", toggle);
    h.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
  }
}

/**
 * The 3D view's ⓘ panel: what taps and drags on the view do now, which depends on the
 * mode (turning the puzzle, a solve, or Edit puzzle and its tool), and how to read what is
 * drawn in that mode.
 */
function infoHelp(): string[] {
  if (edit) {
    if (edit.placement?.shaped) return [
      "<strong>Editing the puzzle.</strong> Pick Shape and tap a piece to choose its shape from pictures. Pick a color and tap a sticker to color it. Drag anywhere to tumble the view.",
      'The message says whether the shape and colors make a valid puzzle. Pieces to check are marked in purple. <span class="ui-name">Show</span> rotates the view to them, and <span class="ui-name">Hide</span> takes the purple mark away.',
    ];
    if (edit.placement) return [
      "<strong>Editing the puzzle.</strong> Tap a piece on screen to choose the matching piece and which way it faces. Gray pieces still need matching. Drag anywhere to tumble the view.",
      "Center, edge, and corner tell you where a piece sits in the puzzle.",
      'Pieces to check are marked in purple. <span class="ui-name">Show</span> rotates the view to them, and <span class="ui-name">Hide</span> takes the purple mark away.',
    ];
    const tool =
      edit.paint === "shape"
        ? "Tap a piece to remove it, or tap a gray box to add one."
        : "Tap a sticker to give it the picked color. Tap one that already has that color to clear it.";
    return [
      `<strong>Editing the puzzle.</strong> ${tool} Drag anywhere to tumble the view; two fingers spin and pinch to zoom.`,
      'The message under the colors says whether the puzzle as shown is a valid one. ' + (P.editableShape ? 'The shape or the colors could be invalid. ' : '') + 'Invalid pieces are marked in purple, and a sticker the message calls circled has a purple ring around it. <span class="ui-name">Show</span> rotates the view to them, and <span class="ui-name">Hide</span> takes the purple mark away.',
    ];
  }
  const gestures = solving
    ? "During a step, drag to tumble the view (a turn made on the screen would leave the step). While turns play, a tap pauses them at once, and another tap goes on. Two fingers spin the view and pinch to zoom."
    : "Swipe on the puzzle to turn a layer. Drag the background, or long press the puzzle and drag, to tumble the view. Two fingers spin and pinch to zoom. Double tap undoes the last turn. While turns play, a tap pauses them, and another tap goes on.";
  const labels = P.edgeLabels?.some(label => label.kind === "point")
    ? "The vertex pills show each vertex's letter and three colors in thirds that turn with its tip. The face pills show colors. Tap a pill to look straight at that vertex or face. A dot means its axis points at you; a cross, away."
    : P.landmarkColors === "two-color"
    ? `The labels point along the turn axes and show the two colors of each ${P.landmarkNoun} in halves that turn with it. Tap a label to look along that axis.`
    : "The labels around the edge name the faces, each with an arrow the way that face points. A dot means that face points straight at you; a cross, straight away. Tap a label to turn that face toward you.";
  const height = "Drag the grip on the bottom edge of the 3D view to change its height. Double tap the grip to reset it back to the default.";
  const controls = P.edgeLabels ? [gestures, labels, height] : [gestures, height];
  if (!solving) return controls;
  return [
    ...controls,
    "<strong>During a solve step</strong>, only the pieces the step applies to keep their colors; gray ones end the step just as they started, and dark gray ones may end up anywhere. Each colored piece has a path from one of its stickers, in that sticker's color, to where that sticker will be, and a small copy of the piece flies along it. A solid path that ends in a ring: the piece ends up solved. A dashed path: it is passing through and moves again later. A solid path with no ring: a shape or core step moves it, and it is solved later.",
    `If your puzzle goes another way, tap <span class="ui-name">Lost?</span>. Name the ${P.landmarkNoun}s on top and facing you, then check the stickers marked by the ring. If pictures appear, choose the one that matches the piece marked by the halo. <span class="ui-name">Undo</span> goes back one answer. <span class="ui-name">Yes</span> loads the turns to get back on track when the puzzles match.`,
  ];
}
let infoKey = "";
function renderInfo() {
  const parts = infoHelp();
  const key = parts.join("|");
  if (key === infoKey) return;
  infoKey = key;
  $("info-text").innerHTML = parts.map((t) => `<p class="hint">${t}</p>`).join("");
}

function shaderTimings() {
  const ms = (n: number) => Math.round(n * 10) / 10;
  return {
    parallelCompile: renderer?.extensions.has("KHR_parallel_shader_compile") ?? false,
    finishedMs: shaderWarmup?.finishedMs == null ? null : ms(shaderWarmup.finishedMs),
    longestSliceMs: ms(shaderWarmup?.longestSliceMs ?? 0),
    slices: shaderWarmup?.slices ?? 0,
    firstFrameMs: Object.fromEntries(Object.entries(firstFrameMs).map(([id, time]) => [id, ms(time)])),
  };
}

/**
 * Everything needed to see what the Lab is showing and doing, as JSON, for a developer:
 * the start and the turns, where the view is, the solve, and an edit in progress with
 * its shape and paint (a shape that isn't valid has no state code of its own).
 * restoreDebug (the probe's) puts the position, the view and an edit back.
 */
function debugInfo(): string {
  const q = pivot.quaternion;
  const name = (s: number) => P.slotName(s);
  const answers = activeSolve?.answers ?? getSolveAnswers(P);
  return JSON.stringify(
    {
      lab: "x-cube debug 1",
      at: new Date().toISOString(),
      device: { agent: navigator.userAgent, touch: navigator.maxTouchPoints, width: innerWidth, height: innerHeight, ratio: devicePixelRatio },
      taps,
      earlierTaps,
      shaderWarmup: shaderTimings(),
      base: encodeState(app.base),
      turns: formatAlg(app.history, app.base.puzzle, app.base.over),
      turnGroups: savedGroups(app.history),
      turnBranches: savedBranches(app.history, app.base.puzzle),
      cursor: app.cursor,
      current: encodeState(app.current),
      pausedTurn: pausedAt !== null ? {
        current: anim ? { before: encodeSlots(anim.before), turn: formatAlg([anim.turn], P), forward: anim.forward, complement: !!anim.complement, progress: anim.progress } : null,
        queue: queue.map(job => ({ turn: formatAlg([job.turn], P), group: job.group ? formatAlg(job.group, P) : undefined, forward: job.forward, from: job.from ? encodeSlots(job.from) : undefined })),
        playing, playingBack,
      } : undefined,
      view: [q.x, q.y, q.z, q.w].map((v) => Math.round(v * 1e5) / 1e5),
      zoom: camera.zoom,
      // Settings the Debug panel has changed from their defaults (never put back).
      tuning: Object.keys(changedTunables()).length ? changedTunables() : undefined,
      // The Debug panel's timing audit, when it has run since the page opened.
      timingAudit: lastAudit ?? undefined,
      solving,
      // When the solve began and, once finished, when it ended, so its time survives a restore.
      solveStartedAt: solving ? solveStartedAt ?? undefined : undefined,
      solveEndedAt: solving ? solveEndedAt ?? undefined : undefined,
      solveFrom: solving ? solveFrom : undefined,
      solveAnswers: answers,
      solveTop: activeSolve?.top,
      order: answers.order ?? "kinds",
      // During Lost?, the solve's steps are the ones it set aside (the turn list shown is a guess at the person's).
      steps: ((lost ?? lostEdit)?.saved.trail ?? trail).map((g) => ({ index: g.index, stage: g.step.stage, start: g.start, alg: g.step.alg, shown: g === ((lost ?? lostEdit) ? (lost ?? lostEdit)!.saved.guide : guide) })),
      // Lost? under way: the solve's own turn list and step shown, and the answers given, which replay the interview.
      lost: (() => {
        const l = lost ?? lostEdit;
        return l && { turns: formatAlg(l.saved.history, app.base.puzzle, app.base.over), turnGroups: savedGroups(l.saved.history), turnBranches: savedBranches(l.saved.history, app.base.puzzle), cursor: l.saved.cursor, shown: l.saved.guide?.start ?? null, answers: l.log, editing: !!lostEdit, shapeQuestions: l.shapeQuestions, orientCenters: l.orientCenters };
      })(),
      edit: edit?.placement ? {
        shape: encodeState(edit.shape),
        placement: edit.placement.shaped ? {
          shapes: P.slotPos.map((_, s) => [edit!.placement!.position.occ[s], edit!.placement!.position.ori[s]]),
          colors: edit.placement.shaped.colors, tool: edit.paint,
        } : edit.fit.state ? { position: encodeState(edit.fit.state) } : {
          choices: [...edit.placement.matched].map((s) => [s, edit!.shown.occ[s], edit!.shown.ori[s]]),
        },
        spot: edit.placement.selected,
        problems: edit.fit.problems.map((p) => ({ text: p.text, slots: p.slots.map(name) })),
        selected: edit.selected,
        hidden: edit.hidden,
      } : edit && {
        shape: encodeState(edit.shape),
        removed: [...edit.removed].map(name),
        added: [...edit.added].map(name),
        faces: Object.fromEntries([...edit.faces].map(([c, t]) => [name(c), name(t)])),
        // One character per face, slot by slot: a painted color, or "." for none.
        colors: edit.colors.map((c) => c ?? ".").join(""),
        tool: edit.paint,
        problems: edit.fit.problems.map((p) => ({ text: p.text, slots: p.slots.map(name) })),
        selected: edit.selected,
        hidden: edit.hidden,
      },
    },
    null,
    1,
  );
}

/** How many copies of debug info the shared database keeps, newest first. */
const DEBUG_KEEP = 20;

/**
 * Keeps a copy of debug info in the shared database (collection `debug`: `json`, `savedAt`,
 * `source`), where Claude reads it, so the owner needn't paste it into a message; the
 * newest DEBUG_KEEP are kept. When it was saved, or null where there is no shared database or
 * it refused.
 */
async function keepDebug(text: string): Promise<number | null> {
  if (storeKind !== "shared" || !db) return null;
  try {
    const savedAt = Date.now();
    await db.collection("debug").add({ json: text, savedAt, source: "page" });
    const snap = await db.collection("debug").orderBy("savedAt", "desc").get();
    for (const d of snap.docs.slice(DEBUG_KEEP)) await db.collection("debug").doc(d.id).delete();
    return savedAt;
  } catch {
    return null;
  }
}

/** A saved copy's time, to the second with the date, as the list and the messages give it. */
const keptTime = (savedAt: number) => new Date(savedAt).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });

/** The copies of debug info the shared database keeps, newest first (none without it). */
async function keptDebug(): Promise<{ json: string; savedAt: number }[]> {
  if (storeKind !== "shared" || !db) return [];
  try {
    const snap = await db.collection("debug").orderBy("savedAt", "desc").limit(DEBUG_KEEP).get();
    return snap.docs.map((d: any) => d.data()).filter((d: any) => typeof d?.json === "string").map((d: any) => ({ json: d.json, savedAt: d.savedAt }));
  } catch {
    return [];
  }
}

/** Deletes every copy of debug info the shared database keeps; whether it could. */
async function clearKeptDebug(): Promise<boolean> {
  if (storeKind !== "shared" || !db) return false;
  try {
    const snap = await db.collection("debug").get();
    // All at once: one at a time, the wait grows with the number of copies.
    await Promise.all(snap.docs.map((d: any) => db.collection("debug").doc(d.id).delete()));
    return true;
  } catch {
    return false;
  }
}

/**
 * The kind of device a user agent names. An iPad's Safari, and the apps built on it, name a
 * Mac ("Macintosh; Intel Mac OS X"), asking for sites' desktop pages; it is told apart by its
 * touch points (`navigator.maxTouchPoints`), which a Mac without a touch screen doesn't have.
 * Copies saved before the count was kept say "Mac".
 */
function deviceName(agent: string, touch?: number): string {
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && (touch ?? 0) > 1)) return "iPad";
  if (/Macintosh/.test(agent)) return "Mac";
  return /Android/.test(agent) ? "Android" : "";
}

/** A saved copy's line in the list: when it was saved, to the second with the date, and on what. */
function keptLabel(k: { json: string; savedAt: number }): string {
  const when = keptTime(k.savedAt);
  let on = "";
  try {
    const device = JSON.parse(k.json).device ?? {};
    on = deviceName(device.agent ?? "", device.touch);
  } catch {
    on = "";
  }
  return on ? `${when} · ${on}` : when;
}

/** The clock beside Paste debug info: opens the list of saved copies, one tap to put one back. */
async function toggleKeptDebug() {
  const list = $("debug-list"), b = $("debug-history");
  if (!list.hidden) {
    list.hidden = true;
    disarmDebugClear();
    b.setAttribute("aria-expanded", "false");
    return;
  }
  $("debug-text").hidden = true;
  await fillKeptDebug();
  list.hidden = false;
  disarmDebugClear();
  b.setAttribute("aria-expanded", "true");
}

/** Lists the saved copies, newest first, in the clock's list. */
async function fillKeptDebug() {
  const list = $("debug-list");
  const kept = await keptDebug();
  list.replaceChildren();
  if (!kept.length) {
    const none = document.createElement("div");
    none.className = "muted";
    none.textContent = "No saved debug info yet";
    list.append(none);
  }
  for (const k of kept) {
    const item = document.createElement("button");
    item.setAttribute("role", "menuitem");
    item.textContent = keptLabel(k);
    item.addEventListener("click", () => putBackDebug(k.json));
    list.append(item);
  }
}

/** Puts the clear button back to its resting icon, and the list's rows back in use. */
let debugClearTimer = 0;
function disarmDebugClear() {
  clearTimeout(debugClearTimer);
  const c = $("debug-clear") as HTMLButtonElement;
  c.classList.remove("armed", "clearing", "failed");
  c.disabled = false;
  $("debug-list").classList.remove("clearing");
}

/** Shows the clear button in one of its states, with its words beside the icon. */
function debugClearState(state: "armed" | "clearing" | "failed", words: string) {
  disarmDebugClear();
  const c = $("debug-clear") as HTMLButtonElement;
  c.classList.add(state);
  c.querySelector(".ask")!.textContent = words;
}

/**
 * The first tap asks "Clear?"; a second within 3 seconds deletes every saved copy. While
 * the deletes run it reads "Clearing…" and the list's rows are set aside; the list closing
 * is the confirmation, and if the database refuses, it says so where it was tapped.
 */
async function clearDebugClick() {
  const c = $("debug-clear") as HTMLButtonElement;
  if (!c.classList.contains("armed")) {
    debugClearState("armed", "Clear?");
    debugClearTimer = window.setTimeout(disarmDebugClear, 3000);
    return;
  }
  debugClearState("clearing", "Clearing…");
  c.disabled = true;
  $("debug-list").classList.add("clearing");
  const ok = await clearKeptDebug();
  if (ok) {
    $("debug-list").hidden = true;
    $("debug-history").setAttribute("aria-expanded", "false");
    return;
  }
  await fillKeptDebug();
  debugClearState("failed", "Not cleared");
  debugClearTimer = window.setTimeout(disarmDebugClear, 4000);
}

async function copyDebug() {
  // Once copied, the message answers beside the button tapped; its box is read now, as the
  // panel closes. Not copied, the panel stays open over that spot, so the message goes where
  // a page's message goes.
  const near = $("copy-debug").getBoundingClientRect();
  const text = debugInfo();
  const field = $("debug-text") as HTMLTextAreaElement;
  field.hidden = true;
  field.readOnly = true;
  $("debug-list").hidden = true;
  disarmDebugClear();
  // Copying first: Safari writes the clipboard only straight from the tap.
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    // Without clipboard access, the text is shown selected, to copy by hand if the browser won't.
    field.value = text;
    field.hidden = false;
    field.select();
    try {
      copied = document.execCommand?.("copy") ?? false;
    } catch {
      copied = false;
    }
    if (copied) field.hidden = true;
  }
  const kept = await keepDebug(text);
  const at = kept === null ? "" : keptTime(kept);
  // Once copied, the ⓘ panel closes so the message about it shows; it stays open while
  // its field holds the text to copy by hand.
  if (copied) {
    $("info-pop").hidden = true;
    $("info-btn").setAttribute("aria-expanded", "false");
  }
  if (copied) setMessage(kept !== null ? `Debug info copied and saved for Claude at ${at}` : "Debug info copied", "ok", [], near);
  else setMessage(kept !== null ? `Debug info saved for Claude at ${at}. Select and copy it to paste it too` : "Select and copy the debug info", kept !== null ? "ok" : "info");
  render();
}

/**
 * The JSON in pasted text: from a "{" to the "}" that closes it (braces inside strings
 * don't count), so debug info pasted with words around it, as in a message to a developer,
 * still reads. The first such span that parses as JSON, trying each "{" in turn (the words
 * may hold braces of their own); the whole text when none does.
 */
function jsonIn(text: string): string {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0, quoted = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === "\\") i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        const span = text.slice(start, i + 1);
        try {
          JSON.parse(span);
          return span;
        } catch {
          break;
        }
      }
    }
  }
  return text;
}

/** Whether text is debug info the Lab can put back: its start, its turns and its edit's shape all read. */
function isDebugInfo(text: string): boolean {
  try {
    const d = JSON.parse(jsonIn(text));
    if (d?.lab !== "x-cube debug 1") return false;
    const base = decodeState(d.base);
    parseAlg(d.turns ?? "", base.puzzle, base.over);
    if (d.edit) {
      const shape = decodeState(d.edit.shape, base.puzzle);
      const rules = EDITOR_RULES.get(base.puzzle);
      if (rules?.tool === "placements") return readPlacementEdit(shape, d.edit) !== null;
      if (rules?.tool !== "colors") return false;
      const colors = base.puzzle.colors as readonly string[];
      if ((!base.puzzle.editableShape && (!Array.isArray(d.edit.removed) || d.edit.removed.length ||
          !Array.isArray(d.edit.added) || d.edit.added.length || Object.keys(d.edit.faces ?? {}).length)) ||
          !(colors.includes(d.edit.tool) || (base.puzzle.editableShape && d.edit.tool === "shape")) ||
          typeof d.edit.colors !== "string" ||
          d.edit.colors.length !== base.puzzle.numSlots * PAINT_FACES ||
          [...d.edit.colors].some((c) => c !== "." && !colors.includes(c))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Puts back pasted debug info (during a solve, after asking), and closes the ⓘ panel. */
function putBackDebug(text: string) {
  if (!isDebugInfo(text)) {
    setMessage("That isn't debug info", "error");
    render();
    return;
  }
  endingSolve(() => {
    restoreDebug(jsonIn(text));
    $("debug-text").hidden = true;
    $("debug-list").hidden = true;
    $("info-pop").hidden = true;
    $("info-btn").setAttribute("aria-expanded", "false");
    setMessage("Debug info put back", "ok");
    render();
  });
}

/**
 * Paste debug info: what Copy debug info copied goes back into the Lab, so what it showed can
 * be seen again, even an edit that isn't valid, which has no state code. From the clipboard;
 * where the browser won't read it, the text field takes it, pasted by hand.
 */
async function pasteDebug() {
  try {
    const text = await navigator.clipboard.readText();
    if (isDebugInfo(text)) return putBackDebug(text);
  } catch {
    // No clipboard access: the field below takes it.
  }
  const field = $("debug-text") as HTMLTextAreaElement;
  field.readOnly = false;
  field.value = "";
  field.placeholder = "Paste the debug info here";
  field.hidden = false;
  field.focus();
  $("debug-list").hidden = true;
}

function slotByName(name: string): number {
  for (let s = 0; s < P.numSlots; s++) if (P.slotName(s) === name) return s;
  throw new Error(`no slot named ${name}`);
}

/** Puts back what debugInfo wrote: the start, the turns and the cursor, the view, and an edit in progress. */
function restoreDebug(json: string) {
  const d = JSON.parse(json);
  if (lost) cancelLost();
  if (edit) endEdit(false);
  if (solving) stopGuide();
  // During Lost?, the turn list shown is a guess at the person's; the solve's own is kept with it.
  const L = d.lost && Array.isArray(d.lost.answers) ? d.lost : null;
  const base = decodeState(d.base);
  if (base.puzzle !== P) setBase(base, "Restored");
  app.base = base;
  app.history = parseAlg((L ? L.turns : d.turns) ?? "", base.puzzle, base.over);
  app.redo = [];
  restoreGroups(app.history, L ? L.turnGroups : d.turnGroups, base.puzzle);
  restoreBranches(app.history, L ? L.turnBranches : d.turnBranches, base.puzzle);
  jump((L ? L.cursor : d.cursor) ?? app.history.length);
  if (d.view) pivot.quaternion.set(d.view[0], d.view[1], d.view[2], d.view[3]);
  zoomTween = null;
  setViewZoom(typeof d.zoom === "number" && Number.isFinite(d.zoom) ? d.zoom : 1);
  trail = [];
  // A copy without answers uses the method defaults for this solve.
  const answers = readSolveAnswers(P, d.solveAnswers);
  if (d.solveAnswers != null) keepSolveAnswers(P, answers);
  // A stopped solve's steps stay in the turn list, so they come back too, with the solve still
  // stopped, and then an edit opened since.
  if (METHODS.has(P) && (!d.edit || !d.solving || L) && Array.isArray(d.steps) && d.steps.length) {
    const start = app.base.clone();
    const first = Number.isInteger(d.steps[0]?.start) ? d.steps[0].start : app.cursor;
    applyTurns(start, app.history.slice(0, first));
    const options = solveOptions(start, answers);
    if (d.solveAnswers != null && typeof options.top === typeof d.solveTop) {
      if (typeof d.solveTop === "string" && Object.hasOwn(COLOR_NAME, d.solveTop)) options.top = d.solveTop as Color;
      if (typeof d.solveTop === "number" && P.pieces[d.solveTop]?.kind === "center") options.top = d.solveTop;
    }
    restoreSolve(options, d.steps, L ? () => {
      const step = lostStep();
      const cursor = app.cursor;
      runLostSearch(() => {
        if (app.base === base && app.cursor === cursor && lostStep() === step) restoreLost(d);
      });
    } : d.edit && EDITOR_RULES.has(P) ? () => restoreEdit(d.edit) : undefined, !d.solving);
    if (typeof d.solveStartedAt === "number") solveStartedAt = d.solveStartedAt;
    // A finished solve's time ends at its last turn, not when it is put back.
    if (typeof d.solveEndedAt === "number") solveEndedAt = d.solveEndedAt;
    if (Number.isInteger(d.solveFrom)) solveFrom = d.solveFrom;
  } else if (EDITOR_RULES.has(P) && d.edit) restoreEdit(d.edit);
  if (!d.edit && !L && d.pausedTurn) restorePausedTurn(d.pausedTurn);
  render();
  updateCompass();
}

/** Restore the displayed frame and the remaining playback, without advancing the history. */
function restorePausedTurn(saved: any) {
  try {
    const oneTurn = (s: unknown) => {
      if (typeof s !== "string") throw new Error("missing turn");
      const turns = parseAlg(s, P);
      if (turns.length !== 1) throw new Error("expected one turn");
      return turns[0];
    };
    const position = (s: unknown) => {
      if (typeof s !== "string") throw new Error("missing position");
      return decodeState(s, P);
    };
    if (!Array.isArray(saved.queue) || typeof saved.playing !== "boolean" || typeof saved.playingBack !== "boolean") return;
    const jobs = saved.queue.map((job: any) => {
      if (typeof job.forward !== "boolean") throw new Error("missing direction");
      const turn = oneTurn(job.turn);
      const group = job.group === undefined ? undefined : parseAlg(job.group, P);
      if (group && (group.length !== 2 || group[0].def !== turn.def || group[0].amount !== turn.amount)) throw new Error("invalid group");
      return { turn, group, forward: job.forward, from: job.from === undefined ? undefined : position(job.from) };
    });
    const current = saved.current;
    let turn: Turn | undefined, before: State | undefined;
    if (current !== null) {
      if (!current || typeof current.forward !== "boolean" || typeof current.complement !== "boolean" ||
          typeof current.progress !== "number" || !Number.isFinite(current.progress) || current.progress < 0 || current.progress > 1) return;
      turn = oneTurn(current.turn);
      before = position(current.before);
    }
    if (!current && !jobs.length) return;
    if (turn && before) {
      syncMeshes(before);
      beginTurnAnimation(turn, current.forward, before, app.current, current.complement);
      // A paused frame must also be restorable on a device requesting reduced motion.
      anim!.duration = Math.max(anim!.duration, SPEED_DEFAULT_MS);
      drawTurnProgress(current.progress);
    }
    queue.push(...jobs);
    playing = saved.playing;
    playingBack = saved.playingBack;
    pausedAt = performance.now();
    if (anim) anim.start = pausedAt - anim.progress * anim.duration;
    $("paused").hidden = false;
    showNetAnimation(true);
    requestDraw();
  } catch {
    // A malformed optional animation must not prevent the position from being restored.
  }
}

/**
 * Lost? from debug info, once its solve is back: started again from the step it was asked
 * from, and its answers given again in order, which bring the interview (or its Edit puzzle,
 * then put back as it was) to where it was.
 */
function restoreLost(d: any) {
  const L = d.lost;
  guide = trail.find((g) => g.start === L.shown) ?? null;
  const shapes = L.shapeQuestions;
  startLost(shapes === "whole-piece" ? shapes : shapes === true || shapes === "missing-face" ? "missing-face" : "color-only", L.orientCenters === true);
  if (!lost) return setMessage("The solve is back, but Lost? couldn't be started again from it", "error");
  for (const a of L.answers) {
    if (!lost) break;
    answerLost(String(a));
  }
  if (L.editing && edit && d.edit) restoreEdit(d.edit, false);
  // The view as it was, not where the replayed questions turned it.
  tween = null;
  if (d.view) pivot.quaternion.set(d.view[0], d.view[1], d.view[2], d.view[3]);
  zoomTween = null;
  setViewZoom(typeof d.zoom === "number" && Number.isFinite(d.zoom) ? d.zoom : 1);
  if (lost || lostEdit) setMessage(`Solve and Lost? restored: ${trail.length} ${trail.length === 1 ? "step" : "steps"}, ${L.answers.length} ${L.answers.length === 1 ? "answer" : "answers"}`, "ok");
  render();
}

/** An edit from debug info: Edit puzzle opened (unless it already is) and set as it was. */
function restoreEdit(de: any, open = true) {
  if (open) startEdit();
  const e = edit!;
  e.shape = decodeState(de.shape);
  e.shown = e.shape.clone();
  if (e.placement) {
    const restored = readPlacementEdit(e.shape, de);
    if (restored) {
      e.placement = { ...restored, glow: e.placement.glow };
      if (restored.shaped) e.paint = de.placement.tool ?? "shape";
    }
  } else {
    e.removed = new Set(de.removed.map(slotByName));
    e.added = new Set(de.added.map(slotByName));
    e.faces = new Map(Object.entries(de.faces ?? {}).map(([c, t]) => [slotByName(c), slotByName(t as string)]));
    e.colors = [...de.colors].map((c: string) => (c === "." ? undefined : (c as Color)));
    e.paint = de.tool;
  }
  e.selected = de.selected ?? "";
  e.hidden = de.hidden ?? null;
  refitEdit();
  renderEdit();
  render();
}

function readPlacementEdit(shape: State, saved: any): PlacementEdit | null {
  const entry = saved.placement;
  if (!entry) return null;
  const draft = placementDraft(shape);
  const spot = saved.spot ?? null;
  if (spot !== null && (!Number.isInteger(spot) || !shape.puzzle.slotPos[spot])) return null;
  const rules = EDITOR_RULES.get(shape.puzzle);
  if (rules?.tool === "placements" && rules.shapeColors && Array.isArray(entry.shapes)) {
    if (entry.shapes.length !== shape.puzzle.numSlots || !Array.isArray(entry.colors) || entry.colors.length !== shape.puzzle.numSlots ||
        !(entry.tool === "shape" || shape.puzzle.colors.includes(entry.tool))) return null;
    const shaped = shapedDraft(shape);
    for (let s = 0; s < shape.puzzle.numSlots; s++) {
      const row = entry.shapes[s], colors = entry.colors[s];
      if (!Array.isArray(row) || row.length !== 2 || !row.every(Number.isInteger) ||
          !setShape(shaped, s, { id: row[0], ori: row[1] }) || !colors || typeof colors !== "object") return null;
      const keys = Object.keys(shaped.colors[s]);
      if (Object.keys(colors).some((k) => !keys.includes(k) || (colors[k] != null && !shape.puzzle.colors.includes(colors[k])))) return null;
      shaped.colors[s] = Object.fromEntries(keys.map((k) => [k, colors[k] ?? undefined]));
    }
    return { position: shaped.position, matched: new Set(shape.puzzle.slotPos.keys()), selected: spot, showPlaced: false, glow: false, shaped };
  }
  if (typeof entry.position === "string") {
    const position = decodeState(entry.position);
    if (position.puzzle !== shape.puzzle) return null;
    draft.position = position;
    draft.matched = new Set(shape.puzzle.slotPos.keys());
  } else if (Array.isArray(entry.choices) && entry.choices.length <= shape.puzzle.numSlots) {
    for (const row of entry.choices) {
      if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isInteger)) return null;
      const [slot, id, ori] = row;
      if (draft.matched.has(slot) || !setPlacement(draft, slot, { id, ori })) return null;
    }
  } else return null;
  if (rules?.tool === "placements" && rules.shapeColors) {
    const shaped = shapedDraft(draft.position);
    return { position: shaped.position, matched: new Set(shape.puzzle.slotPos.keys()), selected: spot, showPlaced: false, glow: false, shaped };
  }
  return { ...draft, selected: spot, showPlaced: false, glow: false };
}

/** A solve from debug info, being given back a step at a time as plans reach each step's start (`restoreSolve`). */
type SavedStep = { index: number; stage: string; start: number; alg: string; shown?: boolean };
let restoring: { steps: SavedStep[]; total: number; got: number; shown: Guide | null; planned: Set<string>; then?: () => void; stopped?: boolean } | null = null;

/**
 * Puts a solve from debug info back: the guide's steps, each in its box in the turn list,
 * with the one shown. The solver is deterministic, so each step comes again from a plan made
 * from where it starts, in the order it was solved in; a step that doesn't (one Lost? made
 * to undo a slip, which no plan has) keeps its turns without a box. A solve that was stopped
 * (`stopped`) gets its steps' boxes back and stays stopped, as Stop solving leaves them.
 */
function restoreSolve(options: PlanOptions, steps: SavedStep[], then?: () => void, stopped = false) {
  activeSolve = options;
  solving = true;
  solveStartedAt = solveEndedAt = null;
  solveFrom = 0;
  // A solve restored already finished isn't celebrated again.
  celebrated = nothingToSolve();
  const fit = steps.filter((s) => Number.isInteger(s.start) && s.start >= 0 && s.start <= app.history.length && typeof s.alg === "string");
  restoring = { steps: fit, total: steps.length, got: 0, shown: null, planned: new Set(), then, stopped };
  restoreNext();
}

function restoreNext() {
  const r = restoring;
  const options = activeSolve;
  if (!r || !options) return;
  while (r.steps.length) {
    const s = r.steps[0];
    const from = app.base.clone();
    for (let k = 0; k < s.start; k++) applyTurn(from, app.history[k]);
    if (s.stage === "recover") {
      // A Back on track step no plan has: its turns undo a slip, back to where a step of a plan begins.
      const back = parseAlg(s.alg, from.puzzle, from.over);
      const after = from.clone();
      applyTurns(after, back);
      const goes = encodeState(after);
      const plan = planner.plan;
      const at = planner.indexOf(goes, options);
      const holds = formatAlg(app.history.slice(s.start, s.start + back.length), from.puzzle, from.over) === s.alg;
      if (plan && at >= 0 && holds && back.length) {
        const g: Guide = { step: recoverStep(back, s.index, from.puzzle, from.over), plan, at, extra: { steps: 1, turns: back.length }, index: s.index, start: s.start, from: from.clone(), focus: new Set(), free: new Set(), arrows: [] };
        trail.push(g);
        r.got++;
        if (s.shown) r.shown = g;
        r.steps.shift();
        continue;
      }
      if (holds && back.length && planner.running) return;
      if (holds && back.length && !r.planned.has(goes)) {
        r.planned.add(goes);
        planner.start(after, options);
        return;
      }
      r.steps.shift();
      continue;
    }
    const code = encodeState(from);
    const plan = planner.plan;
    const i = planner.indexOf(code, options);
    if (plan && i >= 0 && i < plan.steps.length) {
      const step = plan.steps[i];
      const turns = formatAlg(app.history.slice(s.start, s.start + step.turns.length), from.puzzle, from.over);
      // The step as saved, however its turns were written (a named algorithm grouped or not).
      const written = (() => { try { return formatAlg(parseAlg(s.alg, from.puzzle, from.over), from.puzzle, from.over); } catch { return null; } })();
      if ((step.alg === s.alg || written === turns) && turns === formatAlg(step.turns, from.puzzle, from.over)) {
        const g: Guide = { step, plan, at: i, index: s.index, start: s.start, from: from.clone(), ...stepColors(from, step), arrows: stickerPaths(from, step) };
        trail.push(g);
        r.got++;
        if (s.shown) r.shown = g;
      }
      r.steps.shift();
      continue;
    }
    // A plan still being made may reach this step; once it is done, plan from the step itself.
    if (planner.running) return;
    if (!r.planned.has(code)) {
      r.planned.add(code);
      planner.start(from, options);
      return;
    }
    r.steps.shift();
  }
  restoring = null;
  if (r.stopped) {
    // As Stop solving does: the rest of a stopped solve isn't planned.
    planner.stop();
    solving = false;
    activeSolve = null;
    // A step shown again from its tag after the stop stays shown.
    guide = r.shown && guideHolds(r.shown) ? r.shown : null;
    scrollToStep = !!guide;
    drawGuide();
    render();
    return r.then?.();
  }
  guide = r.shown && guideHolds(r.shown) ? r.shown : null;
  scrollToStep = !!guide;
  drawGuide();
  setMessage(r.got === r.total ? `Solve restored: ${r.got} ${r.got === 1 ? "step" : "steps"}`
    : `Solve restored: ${r.got} of ${r.total} steps. The solver plans the others differently now, so Next step goes on from here`, "ok");
  render();
  r.then?.();
}

/** The Turn panel's ⓘ: how turns are written on the puzzle shown, and which notation is the WCA's. */
function fillNotationHelp() {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const { rows, note } = notationHelp(P);
  $("turn-info-pop").innerHTML =
    `<p class="hint">How turns are written in the turn list, the turn field and algorithms.</p>` +
    `<dl>${rows.map((r) => `<dt>${esc(r.notation)}</dt><dd>${esc(r.meaning)}</dd>`).join("")}</dl>` +
    (note ? `<p class="hint">${esc(note)}</p>` : "");
}

/**
 * The last taps, for debug info: what each pointer event landed on, where, the page's zoom
 * and scroll then, and whether the 3D view's ⓘ panel was open after it. Kept on the device
 * too (`xcube.taps`), so taps made before a reload (a page that stopped answering) come
 * back in the next page's debug info as `earlierTaps`.
 */
const TAPS_KEY = "xcube.taps";
const TAPS_KEEP = 30;
type Tap = { e: string; t: number; x: number; y: number; on: string; zoom: number; vx: number; vy: number; sy: number; info: boolean };
const taps: Tap[] = [];
let earlierTaps: { savedAt: number; taps: Tap[] } | null = null;
let tapsTimer: ReturnType<typeof setTimeout> | undefined;
function describeElement(el: Element | null): string {
  if (!el) return "";
  const own = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.classList.length ? "." + [...el.classList].join(".") : ""}`;
  const holder = el.id ? null : el.closest("[id]");
  return holder ? `${own} in #${holder.id}` : own;
}
function saveTaps() {
  tapsTimer = undefined;
  try {
    localStorage.setItem(TAPS_KEY, JSON.stringify({ savedAt: Date.now(), taps }));
  } catch {
    // No storage on this device: the taps stay in this page's debug info only.
  }
}
function recordTaps() {
  try {
    earlierTaps = JSON.parse(localStorage.getItem(TAPS_KEY) ?? "null");
  } catch {
    earlierTaps = null;
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  const log = (e: PointerEvent | MouseEvent) => {
    const vv = window.visualViewport;
    taps.push({
      e: e.type.replace("pointer", ""), t: Math.round(performance.now()), x: Math.round(e.clientX), y: Math.round(e.clientY),
      on: describeElement(e.target as Element), zoom: r(vv?.scale ?? 1), vx: Math.round(vv?.offsetLeft ?? 0), vy: Math.round(vv?.offsetTop ?? 0),
      sy: Math.round(scrollY), info: !$("info-pop").hidden,
    });
    if (taps.length > TAPS_KEEP) taps.shift();
    if (tapsTimer === undefined) tapsTimer = setTimeout(saveTaps, 1000);
  };
  for (const type of ["pointerdown", "pointerup", "pointercancel"]) document.addEventListener(type, log as EventListener, true);
  // A click is logged after its handlers ran, so `info` says whether it opened the panel.
  document.addEventListener("click", log);
  addEventListener("pagehide", saveTaps);
}

/** The ⓘ and Display buttons beside the 3D and flat views' headings, and the Turn panel's ⓘ, each open a small panel. */
function bindViewTools() {
  const pairs: [string, string][] = [
    ["info-btn", "info-pop"],
    ["render-btn", "render-pop"],
    ["flat-info-btn", "flat-info-pop"],
    ["turn-info-btn", "turn-info-pop"],
  ];
  const close = (except?: string) => {
    for (const [b, p] of pairs)
      if (p !== except) {
        $(p).hidden = true;
        $(b).setAttribute("aria-expanded", "false");
      }
  };
  for (const [b, p] of pairs)
    $(b).addEventListener("click", () => {
      const open = $(p).hidden;
      close(p);
      $("debug-text").hidden = true;
      $("debug-list").hidden = true;
      $(p).hidden = !open;
      $(b).setAttribute("aria-expanded", String(open));
    });
  // A tap anywhere else, or Escape, closes them.
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest(".pop") && !t.closest(".tool-btn")) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  $("message").addEventListener("click", dismissMessage);
}

/** Build the pad rows in the order their first offered buttons appear. */
function buildMoveButtons() {
  const pad = $("turn-pad");
  pad.replaceChildren();
  const groups = new Map<string, { keys: HTMLElement; style: TurnPadGroup }>();
  for (const name of P.turnButtons) {
    const move = P.moves[P.moveByName.get(name)!];
    const { id, label } = move.turnPadGroup;
    let group = groups.get(id);
    if (!group) {
      const row = document.createElement("div");
      row.className = "pad-group";
      row.id = `${id}-turns`;
      const title = document.createElement("span");
      title.className = "pad-label";
      title.textContent = label;
      const keys = document.createElement("div");
      keys.className = "pad-keys";
      row.append(title, keys);
      pad.append(row);
      group = { keys, style: move.turnPadGroup };
      groups.set(id, group);
    }
    const button = document.createElement("button");
    const { refusable, axisMark } = group.style;
    button.className = refusable ? "mv outer" : "mv";
    button.dataset.move = move.name;
    if (axisMark) {
      const axis = cubeAxisIndex(move.axis);
      if (axis !== null) button.dataset.axis = String(axis);
      button.dataset.kind = axisMark;
    }
    button.textContent = move.name;
    group.keys.append(button);
  }
  // "M turns like L, E like D, S like F": each part kept whole when the note wraps.
  for (const [id, { keys, style: { axisMark } }] of groups) {
    if (!axisMark) continue;
    const pairs = turnsLike(P, id);
    if (!pairs.length) continue;
    const note = document.createElement("span");
    note.className = "pad-note";
    pairs.forEach(([name, like], i) => {
      const part = document.createElement("span");
      const code = (text: string) => Object.assign(document.createElement("code"), { textContent: text });
      part.append(code(name), axisMark === "slice" && i === 0 ? " turns like " : " like ", code(like), i < pairs.length - 1 ? "," : "");
      if (i > 0) note.append(" ");
      note.append(part);
    });
    keys.append(note);
  }
  bindMoveButtons();
  renderHeldNames();
  centerAxisLetters();
}

function buildViewButtons() {
  const makeButton = (id: string, label: string, view: () => Quat) => {
    const button = document.createElement("button");
    button.className = "btn small";
    button.dataset.view = id;
    button.textContent = label;
    button.addEventListener("click", () => goToView(view()));
    return button;
  };
  $("views").replaceChildren(
    makeButton("home", "Home", () => heldView(P.views.home)),
    ...P.views.buttons.map((view) => makeButton(view.id, view.label, () => buttonView(view))),
  );
}

function updatePuzzleControls() {
  buildViewButtons();
  buildCompass();
  buildMoveButtons();
  // A puzzle whose turns all come round in three (the Pyraminx) has no double turn: its 2 would be ′.
  const doubles = offersDoubleTurns(P);
  document.querySelector<HTMLElement>('[data-mod="2"]')!.hidden = !doubles;
  const keep = doubles ? "Keep ′ or 2" : "Keep ′";
  $("sticky-mod-text").textContent = keep;
  $("sticky-mod").parentElement!.title = `${keep} selected after a turn`;
  const outer = P.moves.some((move) => move.needsFull);
  const palette = document.querySelector<HTMLElement>(".palette")!;
  for (const old of palette.querySelectorAll('[data-paint]:not([data-paint="shape"])')) old.remove();
  const shapeTool = $("shape-tool");
  for (const color of P.colors) {
    const button = document.createElement("button");
    button.className = "swatch";
    button.setAttribute("role", "radio");
    button.dataset.paint = color;
    button.setAttribute("aria-label", COLOR_NAME[color][0].toUpperCase() + COLOR_NAME[color].slice(1));
    button.style.background = colorCss(color);
    const pick = () => {
      if (!edit || edit.paint === color) return;
      edit.paint = color;
      if (edit.placement?.shaped) edit.placement.selected = null;
      renderEdit();
    };
    onPress(button, pick);
    button.addEventListener("click", pick);
    palette.insertBefore(button, shapeTool);
  }
  $("hold").classList.toggle("axis-hold", P.landmarkColors === "two-color");
  $("edit-start").hidden = !EDITOR_RULES.has(P);
  keepPanelInView(() => {
    for (const id of ["guide", "panel-flat"]) {
      const hidden = id === "guide" ? !METHODS.has(P) : !P.flatView;
      $(id).hidden = hidden;
      document.querySelector<HTMLElement>(`[aria-controls="${id}"][role="tab"]`)!.hidden = hidden;
    }
  });
  $("render-pop").title = P.flatView ? "Applies to the 3D view and the flat view" : "Applies to the 3D view";
  ($("puzzle-picker") as HTMLSelectElement).value = P.id;
  $("scene").setAttribute("aria-label", `3D view of the ${P.name}`);
  $("outer-grid").hidden = !outer;
  const editor = EDITOR_RULES.get(P);
  $("shape-tool").hidden = !P.editableShape && !(editor?.tool === "placements" && editor.shapeColors);
  $("shape-tool").title = editor?.tool === "placements" && editor.shapeColors ? "Choose each piece's shape" : "Add or remove extension pieces to match the puzzle's shape";
  $("edit-start").title = EDITOR_RULES.get(P)?.tool === "placements"
    ? editor?.tool === "placements" && editor.shapeColors ? "Set the shape and sticker colors to match the real puzzle" : "Match the pieces on your puzzle"
    : P.editableShape ? "Set the shape and sticker colors to match the real puzzle" : "Set the sticker colors to match the real puzzle";
  buildSolveQuestions();
  fillNotationHelp();
}

function bindUI() {
  const picker = $("puzzle-picker") as HTMLSelectElement;
  for (const puzzle of PUZZLES) picker.add(new Option(puzzle.name, puzzle.id));
  picker.addEventListener("change", () => {
    const next = PUZZLES.find((p) => p.id === picker.value);
    picker.value = P.id;
    if (next && next !== P) endingSolve(() => pickPuzzle(next));
  });
  updatePuzzleControls();
  bindAlgorithms();
  $("next-step").addEventListener("click", () => nextStep());
  $("copy-debug").addEventListener("click", () => void copyDebug());
  $("audit-run").addEventListener("click", () => void runTimingAudit());
  $("audit-copy").addEventListener("click", () => void copyAudit());
  $("paste-debug").addEventListener("click", () => void pasteDebug());
  $("debug-history").addEventListener("click", () => void toggleKeptDebug());
  $("debug-clear").addEventListener("click", () => void clearDebugClick());
  // The trash icon beside the clock shows while the list is open and holds copies.
  const syncDebugClear = () => {
    const list = $("debug-list");
    $("debug-clear").hidden = list.hidden || !list.querySelector("[role=menuitem]");
    if ($("debug-clear").hidden) disarmDebugClear();
  };
  new MutationObserver(syncDebugClear).observe($("debug-list"), { attributes: true, attributeFilter: ["hidden"] });
  $("debug-text").addEventListener("input", () => {
    const field = $("debug-text") as HTMLTextAreaElement;
    if (!field.readOnly && field.value.trim()) putBackDebug(field.value);
  });
  $("lost").addEventListener("click", () => {
    const step = lostStep();
    if (step) runLostSearch(() => { if (lostStep() === step) startLost(); });
  });
  $("lost-box").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-lost]");
    if (!b) return;
    const interview = lost;
    const answer = b.dataset.lost!;
    const phase = interview?.phase;
    if (answer !== "cancel" && answer !== "undo" && (phase === "last" || phase === "front" || phase === "front-orientation")) {
      runLostSearch(() => { if (lost === interview) answerLost(answer); });
    } else answerLost(answer);
  });
  $("strip-next").addEventListener("click", () => nextStep());
  bindBigNext();
  $("big-back").addEventListener("click", () => step(-1));
  placeSolveBar();
  WIDE.addEventListener("change", placeSolveBar);
  // Asked first: one tap on Stop solving, near the step list, threw a play-tester out of the solve.
  $("guide-stop").addEventListener("click", () => endingSolve(() => {}));
  $("solve-done-btn").addEventListener("click", () => stopGuide());
  $("guide-colors").addEventListener("click", () => setGuideFullColor(!guideFullColor));
  $("guide-start").addEventListener("click", () => {
    if (guide && app.cursor === guide.start) playToEnd(guide.start + guide.step.turns.length);
    else goToStep(guide ?? undefined);
  });
  centerAxisLetters();
  document.fonts?.ready.then(() => centerAxisLetters());
  document.fonts?.addEventListener?.("loadingdone", () => centerAxisLetters());
  $("zoom-reset").addEventListener("click", () => resetViewZoom());
  $("guide-show").addEventListener("click", () => ($("guide-show").textContent === "Home" ? goToView(heldView(P.views.home)) : showGuide()));
  bindViewTools();
  recordTaps();
  $("edit-start").addEventListener("click", () => endingSolve(() => startEdit()));
  $("edit-done").addEventListener("click", () => {
    const interview = lostEdit;
    if (interview) runLostSearch(() => { if (lostEdit === interview) endEdit(true); });
    else endEdit(true);
  });
  $("edit-cancel").addEventListener("click", () => endEdit(false));
  $("placement-close").addEventListener("click", () => selectPlacementSlot(null));
  $("placement-used").addEventListener("click", () => {
    if (!edit?.placement) return;
    edit.placement.showPlaced = !edit.placement.showPlaced;
    renderPlacementPicker();
    if (edit.placement.showPlaced) {
      const list = $("placement-list");
      const placed = list.querySelector<HTMLElement>("#placed-placements");
      if (placed) list.scrollTop = placed.offsetTop;
    }
  });
  $("placement-next").addEventListener("click", nextPlacementSpot);
  $("placement-list").addEventListener("click", (e) => {
    const card = (e.target as HTMLElement).closest<HTMLButtonElement>(".placement-card");
    const draft = edit?.placement;
    if (!card || !draft || draft.selected === null) return;
    const choice = { id: Number(card.dataset.piece), ori: Number(card.dataset.orientation) };
    if (draft.shaped ? setShape(draft.shaped, draft.selected, choice) : setPlacement(draft, draft.selected, choice)) {
      draft.selected = null;
      refitEdit();
      renderEdit();
    }
  });
  // The halo's own Hide, in the 3D view: the same as Hide in the status line.
  $("halo-hide").addEventListener("click", () => {
    if (!edit) return;
    edit.hidden = shownProblem().slots.join();
    renderEdit();
  });
  $("edit-status").addEventListener("click", (e) => {
    if (!edit || !$("edit-status").classList.contains("tappable")) return;
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-halo]")?.dataset.halo ?? "show";
    if (act === "prev" || act === "next") {
      const n = edit.fit.problems.length;
      const { i } = shownProblem();
      edit.selected = problemKey(edit.fit.problems[(i + (act === "next" ? 1 : n - 1)) % n]);
    } else edit.hidden = act === "hide" ? shownProblem().slots.join() : null;
    renderEdit();
    if (act === "show" && edit.highlight) showHighlighted();
  });
  // Shape is picked on touch, or on click for keyboard activation.
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-paint="shape"]')) {
    const pick = () => {
      if (!edit || b.hidden || edit.paint === b.dataset.paint) return;
      edit.paint = b.dataset.paint as Color | "shape";
      if (edit.paint === "shape") stopShapeFlash();
      renderEdit();
    };
    onPress(b, pick);
    b.addEventListener("click", pick);
  }
  // The turn amount, likewise, is picked on touch.
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-mod]"))
    onPress(b, () => {
      if (app.modifier === Number(b.dataset.mod)) return;
      app.modifier = Number(b.dataset.mod) as 1 | 2 | 3;
      render();
    });
  setupCollapsibles();
  // The Debug tab is shown or hidden first, so the tab kept on the device can be it.
  setupDebugPanel();
  setupTabs();
  document.addEventListener("click", async (e) => {
    const t = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null;
    if (!t) return;
    const ds = t.dataset;
    if (ds.mod) {
      app.modifier = Number(ds.mod) as 1 | 2 | 3;
      render();
    } else if (ds.jump) jump(Number(ds.jump));
    else if (ds.step) goToStep(trail.find((g) => g.start === Number(ds.step)));
    else if (ds.stepSave) {
      const g = trail.find((x) => x.start === Number(ds.stepSave));
      if (!g) return;
      savingStep = g;
      const field = $("alg-name") as HTMLInputElement;
      field.value = `${stageName(g.step)} (step ${g.index})`;
      render();
      showTab("algs");
      // Focus while the tap still counts as the person's own, so iOS brings up the keyboard.
      field.focus({ preventScroll: true });
      field.select();
    }
    else if (ds.load) {
      const s = saved.find((x) => x.id === ds.load);
      // Loaded directly: ending a solve re-renders the list, so this button is gone by then.
      if (s) endingSolve(() => {
        try {
          setBase(decodeState(s.code), s.name);
          setMessage(`Started from "${s.name}"`, "ok");
        } catch (err) {
          setMessage(`That saved state can't be read: ${(err as Error).message}`, "error");
        }
        render();
      });
    } else if (ds.del) {
      pendingDelete = ds.del;
      render();
    } else if (ds.delYes) await deleteSaved(ds.delYes);
    else if (ds.delNo) {
      pendingDelete = null;
      render();
    }
  });
  $("load").addEventListener("click", loadField);
  $("alg-edit").addEventListener("click", toggleEditTurns);
  $("alg").addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter") loadField();
  });
  $("back").addEventListener("click", () => step(-1));
  $("fwd").addEventListener("click", () => step(1));
  $("first").addEventListener("click", () => jump(0));
  $("last").addEventListener("click", () => (playing ? stopPlaying() : playToEnd()));
  $("rewind").addEventListener("click", () => (playing ? stopPlaying() : playToStart()));
  $("undo").addEventListener("click", () => undoLast());
  $("shuffle").addEventListener("click", () => endingSolve(() => shuffle()));
  $("reset").addEventListener("click", () =>
    endingSolve(() => {
      setBase(State.solved(P), "Solved");
      setMessage("Reset to solved", "ok");
      render();
    }),
  );
  const clearTurns = () =>
    endingSolve(() => {
      setBase(app.current, "Current position");
      setMessage("Turns cleared. This position is now the start", "ok");
      render();
    });
  $("clear").addEventListener("click", clearTurns);
  // The turn list's ✕: the first tap arms it, a second tap (within 3 seconds) clears.
  const listClear = $("list-clear");
  let armTimer = 0;
  const disarm = () => {
    clearTimeout(armTimer);
    listClear.classList.remove("armed");
    listClear.textContent = "✕";
  };
  listClear.addEventListener("click", () => {
    if (!listClear.classList.contains("armed")) {
      listClear.classList.add("armed");
      listClear.textContent = "Clear?";
      armTimer = window.setTimeout(disarm, 3000);
      return;
    }
    disarm();
    clearTurns();
  });
  document.addEventListener("pointerdown", (e) => {
    if (e.target !== listClear) disarm();
  });
  $("confirm-yes").addEventListener("click", () => answerConfirm(true));
  $("confirm-no").addEventListener("click", () => answerConfirm(false));
  // A tap on the dimmed rest of the Lab is a No: nothing changes (the restart dump's offer
  // closes on its own pointerdown, as Start fresh).
  // A tap beside a dialog answers nothing (only its buttons do, as Apple's guidelines have it
  // for an alert): the dialog gives a small shake, to show where the answer goes.
  $("modal-backdrop").addEventListener("click", nudgeDialog);
  $("alg").addEventListener("input", () => render());
  // Keyboard activation turns the view; pointer taps and drags are handled by bindOrbit.
  $("compass").addEventListener("click", (e) => {
    if (e.detail !== 0 || !(e.target instanceof Element)) return;
    const label = e.target.closest<HTMLElement>(".cmp");
    if (label) lookAtLabel(label);
  });
  $("speed").addEventListener("input", (e) => {
    speedMs = speedFromSlider(Number((e.target as HTMLInputElement).value));
    showSpeedTip();
  });
  for (const t of ["pointerup", "pointercancel", "change", "blur"]) $("speed").addEventListener(t, () => hideSpeedTip());
  // One switch each for glow and shading; each applies to both the 3D and flat views.
  const shade = $("shade") as HTMLInputElement;
  shade.checked = aoOn["3d"] && aoOn.flat;
  shade.addEventListener("change", () => {
    if (shade.checked && !volumePiecesReady) showBusy("Updating shading…");
    aoOn["3d"] = aoOn.flat = shade.checked;
    if (!anim) applyShadingSettings();
  });
  const shadows = $("shadows") as HTMLInputElement;
  shadows.checked = shadowsOn;
  shadows.addEventListener("change", () => {
    showBusy("Updating shadows…");
    shaderWarmup?.restart();
    shadowsOn = shadows.checked;
    if (keyLight) keyLight.castShadow = shadowsOn;
    try {
      localStorage.setItem(SHADOW_KEY, shadowsOn ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  });
  const gloss = $("gloss") as HTMLInputElement;
  gloss.checked = glossOn;
  gloss.addEventListener("change", () => {
    showBusy("Updating gloss…");
    shaderWarmup?.restart();
    glossOn = gloss.checked;
    applyGloss();
    try {
      localStorage.setItem(GLOSS_KEY, glossOn ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  });
  const bumpMap = $("bump-map") as HTMLInputElement;
  bumpMap.checked = bumpMapOn;
  bumpMap.addEventListener("change", () => {
    bumpMapOn = bumpMap.checked;
    if (glossOn) {
      showBusy("Updating the bump map…");
      shaderWarmup?.restart();
      applyGloss();
    }
    try {
      localStorage.setItem(BUMP_MAP_KEY, bumpMapOn ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  });
  const appearanceButton = $("appearance");
  const APPEARANCE_NAMES: Record<Appearance, string> = { auto: "Auto", light: "Light", dark: "Dark" };
  const showAppearance = (value: Appearance) => {
    appearanceButton.dataset.value = value;
    $("appearance-value").textContent = APPEARANCE_NAMES[value];
    appearanceButton.setAttribute("aria-label", `Appearance: ${APPEARANCE_NAMES[value]}`);
  };
  showAppearance(storedAppearance());
  appearanceButton.addEventListener("click", () => {
    const order: Appearance[] = ["auto", "light", "dark"];
    const value = order[(order.indexOf(appearanceButton.dataset.value as Appearance) + 1) % order.length];
    showAppearance(value);
    setTheme(value);
    refreshPageColors();
    try {
      if (value === "auto") localStorage.removeItem(APPEARANCE_KEY);
      else localStorage.setItem(APPEARANCE_KEY, value);
    } catch {
      /* storage unavailable */
    }
  });
  const reflections = $("local-reflections") as HTMLInputElement;
  reflections.checked = localReflectionsOn;
  reflections.addEventListener("change", () => {
    showBusy("Updating reflections…");
    shaderWarmup?.restart();
    localReflectionsOn = reflections.checked;
    puzzleReflections.setMode(localReflectionsOn ? 1 : 0);
    try {
      localStorage.setItem(LOCAL_REFLECTIONS_KEY, localReflectionsOn ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  });
  const glow = $("glow") as HTMLInputElement;
  glow.addEventListener("change", () => {
    if (glow.checked) showBusy("Updating the glow…");
    if (edit?.placement) {
      edit.placement.glow = glow.checked;
      drawPlacementGlow(edit.placement);
    } else glowOn["3d"] = glowOn.flat = glow.checked;
    applyGlowSettings();
  });
  setupSceneResize();
  $("save").addEventListener("click", () => {
    const n = $("save-name") as HTMLInputElement;
    saveCurrent(n.value.trim(), "");
    n.value = "";
  });
  const codeField = $("code") as HTMLInputElement;
  // Tapping into the field empties it, ready for a code to be pasted or typed; leaving it
  // empty shows this position's code again.
  codeField.addEventListener("focus", () => {
    if (!codeTyped && !selectingCode) {
      codeBlank = true;
      codeField.value = "";
      render();
    }
  });
  codeField.addEventListener("input", () => {
    codeTyped = codeField.value.trim() !== "";
    $("code-field").classList.remove("replaced");
    render();
  });
  codeField.addEventListener("blur", () => {
    codeBlank = false;
    render();
  });
  codeField.addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter" && !($("import") as HTMLButtonElement).disabled) $("import").click();
  });
  document.querySelector(".code-box")!.addEventListener("toggle", () => fitCodeReadout());
  window.addEventListener("resize", () => fitCodeReadout());
  // A web font that finishes loading changes the width.
  document.fonts?.ready.then(() => fitCodeReadout());
  document.fonts?.addEventListener?.("loadingdone", () => fitCodeReadout());
  $("code-clear").addEventListener("click", () => {
    codeTyped = false;
    codeField.blur();
    render();
  });
  // Every other text field's ✕ empties it.
  for (const btn of document.querySelectorAll<HTMLButtonElement>(".field-clear:not(#code-clear)")) {
    btn.addEventListener("click", () => {
      const input = btn.previousElementSibling as HTMLInputElement;
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
  }
  $("copy-code").addEventListener("click", async () => {
    // Copy is always this position's code, so a half-typed one is put back first.
    codeTyped = false;
    codeField.blur();
    render();
    const ta = codeField;
    try {
      await navigator.clipboard.writeText(ta.value);
      setMessage("State code copied", "ok");
    } catch {
      selectingCode = true;
      ta.select();
      selectingCode = false;
      setMessage("Select and copy the code", "info");
    }
    render();
  });
  $("import").addEventListener("click", () => endingSolve(importCode));
  function importCode() {
    const v = codeField.value.trim();
    try {
      const st = decodeState(v);
      codeTyped = false;
      setBase(st, "Imported state");
      setMessage("Imported", "ok");
    } catch (err) {
      setMessage(`Couldn't import: ${(err as Error).message}`, "error");
    }
    render();
  }
}

// ------------------------------------------------------------------ editing the puzzle

// Edit puzzle: the owner sets the shape (the Shape tool, below) and paints the stickers to
// match the real puzzle, in any order: a sticker can be painted while the shape is still wrong.
// Paint stays on its spot; a sticker not painted yet fits any color. Each change refits
// the paint to real pieces (src/core/edit.ts). While it fits, the view shows the fitted
// state; while it doesn't, the last fitted state with the differing stickers repainted on
// top. Done, once every sticker is painted and the whole is valid, makes the fitted state
// the new start; the rest of the controls are inert while editing.

/** Stickers by piece and sticker index. Flat tiles use grid directions. */
const stickerMesh3d: any[][] = [];
const tileMesh: any[][] = [];
let paintMaterial: { sticker: (c: Color) => any; tile: (c: Color) => any; darkTile: any; glow: (c: Color) => any } | null = null;
let grayMaterial: ((c: Color, level: 1 | 2) => { sticker: any; tile: any; glow: any[] }) | null = null;

interface PlacementEdit extends PlacementDraft {
  selected: number | null;
  showPlaced: boolean;
  glow: boolean;
  shaped?: ShapedDraft;
}

interface Edit {
  placement?: PlacementEdit;
  shape: State; // a position with the edited shape: the one editing started from, as the Shape tool has moved its pieces
  colors: (Color | undefined)[]; // the stickers painted, by slot * 6 + direction; paint stays on its spot
  view: FaceColors; // what the shape shows with that paint: a sticker without paint is UNPAINTED
  fit: Fit;
  shown: State; // the last state that fit, drawn underneath the paint
  paint: Color | "shape"; // the color taps paint with, or the Shape tool
  // Shape changes no moves of real pieces account for yet (a Draft, src/core/edit.ts):
  // while there are any, the shape is wrong.
  removed: Set<number>;
  added: Set<number>;
  faces: Map<number, number>; // a core piece's sticker spot, chosen by a tap on a bare face (Draft.faces)
  painted: any[]; // meshes currently drawn in a color other than their own
  highlight: number[] | null; // slots shown with a halo: the first problem's, unless hidden
  marks: { slot: number; face: number }[]; // stickers the shown problem's hint circles
  hidden: string | null; // the slots (joined) whose halo was hidden with Hide
  selected: string; // the problem the line shows (problemKey), kept across paints
}
let edit: Edit | null = null;

function selectPlacementSlot(slot: number | null) {
  if (!edit?.placement) return;
  edit.placement.selected = slot;
  edit.placement.showPlaced = false;
  renderEdit();
}

let thumbnailView = "";
function renderPlacementPicker() {
  const draft = edit?.placement;
  const slot = draft?.selected ?? null;
  $("placement-next").hidden = !draft || !!draft.shaped || draft.matched.size === P.numSlots || slot !== null;
  $("placement-picker").hidden = slot === null;
  if (!draft || slot === null) return;
  const { available, placed } = draft.shaped ? { available: solidShapeChoices(draft.shaped, slot), placed: [] } : placementChoices(draft, slot);
  $("placement-picker").querySelector("strong")!.textContent = draft.shaped ? "Choose the shape here" : "Choose the piece here";
  setText($("placement-count"), `${available.length} ${available.length === 1 ? "way" : "ways"} it can sit here`);
  $("placement-used").hidden = !placed.length;
  setText($("placement-used"), draft.showPlaced ? "Hide used pieces" : "Show used pieces");
  $("placement-used").setAttribute("aria-expanded", String(draft.showPlaced));
  const group = (choices: typeof available, used: boolean) => {
    if (!choices.length) return "";
    const label = used ? "Already placed" : "Available";
    const counts = new Map<number, number>();
    const cards = choices.map(({ id, ori }) => {
      const orientation = (counts.get(id) ?? 0) + 1;
      counts.set(id, orientation);
      const name = placementName(P, id);
      const active = draft.shaped ? shapeKey(P, draft.position.occ[slot], draft.position.ori[slot]) === shapeKey(P, id, ori)
        : draft.matched.has(slot) && draft.position.occ[slot] === id && draft.position.ori[slot] === ori;
      const dots = draft.shaped ? "" : pieceStickerColors(P.pieces[id]).map((color) => `<i style="--sticker:#${STICKER[color].toString(16).padStart(6, "0")}"></i>`).join("");
      return `<button class="placement-card${used ? " used" : ""}" type="button" data-piece="${id}" data-orientation="${ori}"
        aria-label="${draft.shaped ? `Shape ${choices.indexOf(choices.find((c) => c.id === id && c.ori === ori)!) + 1}` : `${name}, orientation ${orientation}${used ? ", already placed" : ""}`}" aria-pressed="${active}">
        <canvas width="160" height="120" aria-hidden="true"></canvas><span class="placement-dots" aria-hidden="true">${dots}</span></button>`;
    }).join("");
    const heading = draft.showPlaced ? `<div class="placement-heading" aria-hidden="true">${label}</div>` : "";
    return `<div class="placement-group"${used ? ' id="placed-placements"' : ""} role="group" aria-label="${label}">${heading}<div class="placement-grid">${cards}</div></div>`;
  };
  const list = $("placement-list");
  const key = `${slot}/${draft.showPlaced}/${draft.matched.size}`;
  if (list.dataset.key !== key) list.scrollTop = 0;
  list.dataset.key = key;
  list.style.setProperty("--placements", String(available.filter(({ id }) => id === available[0]?.id).length ||
    placed.filter(({ id }) => id === placed[0]?.id).length || 3));
  setHtml(list, group(available, false) + (draft.showPlaced ? group(placed, true) : ""));
  thumbnailView = "";
}

function drawPieceCards() {
  const shapeQuestion = lost?.phase === "ask" && lost.question?.kind === "shape";
  const picker = shapeQuestion || (lost && lostCenterLandmarkIndex(lost) !== null) ? $("lost-opts") : edit?.placement?.selected != null ? $("placement-list") : null;
  if (!picker) return;
  const axis = pivot.quaternion;
  const q = [axis.x, axis.y, axis.z, axis.w].map((v) => v.toFixed(3)).join(",");
  if (thumbnailView === q) return;
  thumbnailView = q;
  for (const card of picker.querySelectorAll<HTMLButtonElement>(".placement-card")) {
    const piece = P.pieces[Number(card.dataset.piece)];
    const faces = piece.faces;
    const gray = !!edit?.placement?.shaped || (shapeQuestion && !(P.landmarkColors === "two-color" && piece.kind === "center"));
    const ori = ROTATIONS[Number(card.dataset.orientation)];
    const rotate = (p: Vec3) => new THREE.Vector3(...matVec(ori, p)).applyQuaternion(axis);
    const image = card.querySelector("canvas")!;
    const ctx = image.getContext("2d")!;
    const points = faces.map((f) => f.vertices.map(rotate));
    const all = points.flat();
    const minX = Math.min(...all.map((p) => p.x)), maxX = Math.max(...all.map((p) => p.x));
    const minY = Math.min(...all.map((p) => p.y)), maxY = Math.max(...all.map((p) => p.y));
    const scale = Math.min(56, (image.width - 12) / (maxX - minX), (image.height - 12) / (maxY - minY));
    const x = image.width / 2 - scale * (minX + maxX) / 2;
    const y = image.height / 2 + scale * (minY + maxY) / 2;
    const fill = (poly: any[], color: string, inset = 0) => {
      const center = poly.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(1 / poly.length);
      ctx.beginPath();
      poly.forEach((p, i) => {
        const v = p.clone().lerp(center, inset);
        if (i) ctx.lineTo(x + v.x * scale, y - v.y * scale);
        else ctx.moveTo(x + v.x * scale, y - v.y * scale);
      });
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    ctx.clearRect(0, 0, image.width, image.height);
    faces.forEach((face, i) => {
      const n = rotate(face.normal);
      if (n.z <= 0) return;
      fill(points[i], n.y > 0.15 ? "#465054" : "#22292c");
      if (face.sticker) {
        const color = new THREE.Color(gray ? 0xb6b6b6 : STICKER[face.sticker.color]);
        color.multiplyScalar(0.72 + 0.28 * Math.max(0, 0.65 * n.y + 0.75 * n.z));
        fill(points[i], `#${color.getHexString()}`, 0.11);
      }
    });
  }
}

// The unconfirmed shape stays in place as a reference. A draft can use a piece in
// several spots at once, so those spots share geometry but each needs its own mesh pose.
const placementRoots: any[] = [];
const placementGlows: StickerGlow[][] = [];
const placementCopies: { id: number; mesh: any }[] = [];
let placementProbeStart = 0;
const isPieceMesh = (mesh: any) => meshes.includes(mesh) || placementRoots.includes(mesh);

function clearPlacementCopies() {
  if (placementCopies.length) {
    puzzleReflections.clearPlacementCopies();
    for (const { mesh } of placementCopies) {
      pivot.remove(mesh);
      for (const child of mesh.children) {
        if (probeInfo.delete(child)) child.geometry.dispose();
      }
    }
    probeSurfaces.length = placementProbeStart;
    placementCopies.length = 0;
    volumeOcclusion.clearPieces();
    volumePiecesReady = false;
  }
  for (const mesh of meshes) if (mesh) for (const light of lightsOf(mesh)) light.visible = true;
  placementRoots.length = 0;
  placementGlows.length = 0;
}

interface PlacedFace extends Plane {
  center: Vec3;
  radius: number;
  sticker: ShapeFace["sticker"];
}
let placedFaces: PlacedFace[][] = [];

function drawPlacements(draft: PlacementEdit) {
  clearPlacementCopies();
  placementProbeStart = probeSurfaces.length;
  for (const mesh of meshes) mesh.visible = false;
  for (const list of glows) for (const gl of list) gl.mesh.visible = false;
  // Keep the usual mesh in the confirmed spot when it also serves as a gray reference.
  const unmatched = [...P.slotPos.keys()].filter((s) => !draft.matched.has(s));
  const slots = [...draft.matched, ...unmatched];
  for (const s of slots) {
    const id = draft.position.occ[s], ori = draft.position.ori[s];
    const matched = draft.matched.has(s);
    let root = meshes[id];
    if (root.visible) {
      const copy = new THREE.Group();
      const surfaces = new Map();
      for (const child of root.children) if (child.isMesh && probeInfo.has(child)) {
        const mesh = child.clone(false);
        // A duplicate placement needs receiver IDs separate from the original piece.
        mesh.geometry = child.geometry.clone();
        surfaces.set(child, mesh);
        const surface = probeSurfaces[probeInfo.get(child)! - 1];
        registerProbeMesh(mesh, id, surface?.face, copy);
        copy.add(mesh);
      }
      puzzleReflections.addPlacementCopy(root.userData.reflectionOwner, copy, surfaces);
      if (matched) {
        const clone = (source: any) => {
          const mesh = source.clone(false);
          mesh.onBeforeRender = (_r: any, _s: any, _c: any, _g: any, mat: any) => setGlowRanges(mesh, mat);
          copy.add(mesh);
          return mesh;
        };
        placementGlows[s] = glows[id].map((gl) => ({ ...gl, mesh: clone(gl.mesh) }));
        for (const light of lightsOf(root)) {
          const mesh = light.clone(false);
          lightFrom(mesh, () => placementGlows[s]);
          copy.add(mesh);
        }
      }
      placementCopies.push({ id, mesh: copy });
      pivot.add(copy);
      root = copy;
    } else if (matched) placementGlows[s] = glows[id];
    root.visible = true;
    placementRoots[s] = root;
    placeMesh(root, s, ori);
    for (const child of root.children) {
      const code = probeInfo.get(child);
      const face = code ? probeSurfaces[code - 1]?.face : null;
      const sticker = face?.sticker;
      if (draft.shaped && sticker && face) {
        const color = draft.shaped.colors[s][shapedFaceKey(face, ori)];
        child.userData.ownMaterial ??= child.material;
        const gray = color ? null : grayMaterial!(sticker.color, 2);
        child.material = child.layers.isEnabled(NET_LAYER) ? (color ? paintMaterial!.tile(color) : gray!.tile)
          : (color ? paintMaterial!.sticker(color) : gray!.sticker);
        edit!.painted.push(child);
        continue;
      }
      if (!sticker || matched) continue;
      child.userData.ownMaterial ??= child.material;
      const gray = grayMaterial!(sticker.color, 2);
      child.material = child.layers.isEnabled(NET_LAYER) ? gray.tile : gray.sticker;
      edit!.painted.push(child);
    }
  }
  drawPlacementGlow(draft);
  if (placementCopies.length) {
    volumeOcclusion.clearPieces();
    volumePiecesReady = false;
  }
  placedFaces = placedFacesIn(draft.position);
}

function placedFacesIn(st: State): PlacedFace[][] {
  return st.puzzle.slotPos.map((p, s) => {
    const rotation = ROTATIONS[st.ori[s]];
    return (st.puzzle.pieces[st.occ[s]]?.faces ?? []).map(({ normal, vertices, sticker }) => {
      const n = matVec(rotation, normal);
      const local = centroid(vertices);
      const middle = matVec(rotation, local);
      const center: Vec3 = [p[0] + middle[0], p[1] + middle[1], p[2] + middle[2]];
      return { center, normal: n, offset: dot(n, center), radius: faceRingRadius(vertices, local), sticker };
    });
  });
}

/** A ring around the middle of a polygon, inside its edges. */
function faceRingRadius(vertices: readonly Vec3[], middle = centroid(vertices)): number {
  return 0.67 * Math.min(...vertices.map((a, i) => {
    const b = vertices[(i + 1) % vertices.length];
    const edge = new THREE.Vector3(...subtract(b, a));
    return edge.clone().cross(new THREE.Vector3(...subtract(middle, a))).length() / edge.length();
  }));
}

function drawPlacementGlow(draft: PlacementEdit) {
  // A gray piece is only a reference, so it has no light.
  for (const [s, root] of placementRoots.entries()) if (root) for (const light of lightsOf(root)) light.visible = draft.glow && draft.matched.has(s);
  if (!draft.glow) {
    for (const list of placementGlows) for (const gl of list ?? []) gl.mesh.visible = false;
    return;
  }
  const exposed = exposedRangesBySlot(draft.position, glowSamples, draft.matched);
  for (const s of draft.matched) showGlow(placementGlows[s], exposed[s]);
}

/** Tests whether the segment to the face center enters another piece's solid. */
function placedFaceView(slot: number, face: PlacedFace, eye: Vec3, minCos: number, solids = placedFaces): number {
  const ray = subtract(face.center, eye);
  const cosine = -dot(ray, face.normal) / Math.hypot(...ray);
  if (cosine < minCos) return -1;
  for (const [s, solid] of solids.entries()) {
    if (s === slot) continue;
    let low = 0, high = 1 - 1e-5;
    for (const { normal, offset } of solid) {
      const side = dot(normal, ray), distance = offset - dot(normal, eye);
      if (Math.abs(side) < 1e-8) {
        if (distance < 0) high = -1;
      } else if (side < 0) low = Math.max(low, distance / side);
      else high = Math.min(high, distance / side);
      if (low > high) break;
    }
    if (low <= high) return -1;
  }
  return cosine;
}

const NEXT_SPOT_MS_PER_QUARTER = 750;

function nextPlacementSpot() {
  const draft = edit?.placement;
  if (!draft || draft.selected !== null) return;
  const remaining = P.slotPos.map((_, s) => s).filter((s) => !draft.matched.has(s));
  if (!remaining.length) return;
  const centers = remaining.filter((s) => P.pieces[draft.position.occ[s]].kind === "center");
  const unmatched = centers.length ? centers : remaining;

  // Start from the view on screen, even if the last look is still moving.
  tween = zoomTween = null;
  const current = pivot.quaternion.clone();
  const eyeAt = (q: any) => camera.position.clone().applyQuaternion(q.clone().invert());
  const eye = eyeAt(current);
  const last = [...draft.matched].at(-1);
  const distance = (s: number) => last === undefined ? 0 : Math.hypot(...subtract(P.slotPos[s], P.slotPos[last]));
  const visibility = (s: number, q: any, from: Vec3, zoom: number) => {
    let best = 0;
    for (const face of placedFaces[s]) {
      if (!face.sticker) continue;
      // The sticker must be inside the view even when the puzzle is zoomed.
      const p = new THREE.Vector3(...face.center).applyQuaternion(q).project(camera);
      if (Math.max(Math.abs(p.x), Math.abs(p.y)) * zoom / camera.zoom > 0.92) continue;
      best = Math.max(best, placedFaceView(s, face, from, 0.35));
    }
    return best;
  };
  const from: Vec3 = [eye.x, eye.y, eye.z];
  const visible = unmatched.map((s) => ({ s, cos: visibility(s, current, from, camera.zoom) })).filter(({ cos }) => cos > 0);
  if (visible.length) {
    visible.sort((a, b) => distance(a.s) - distance(b.s) || b.cos - a.cos);
    selectPlacementSlot(visible[0].s);
    return;
  }

  // Sweep partway toward adjacent views when that already reveals a piece. The
  // shortest rotation toward each direction carries the screen's up along with it.
  const zoom = Math.min(camera.zoom, 1);
  const keepLast = last !== undefined && visibility(last, current, from, camera.zoom) > 0;
  const toward = (dir: Vec3) => current.clone().multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...dir).normalize(), eye.clone().normalize()));
  let next = unmatched[0], view = toward(P.slotPos[next]), cost = Infinity;
  for (const s of unmatched) {
    const aim = [P.slotPos[s], ...placedFaces[s].filter((f) => f.sticker).map((f) => f.normal)];
    const views = [current, ...aim.flatMap((dir) => {
      const q = toward(dir);
      return [0.25, 0.5, 0.75, 1].map((part) => current.clone().slerp(q, part));
    })];
    for (const q of views) {
      const angle = current.angleTo(q);
      const base = angle + distance(s) * 0.16;
      if (base >= cost) continue;
      const e = eyeAt(q);
      const from: Vec3 = [e.x, e.y, e.z];
      if (!visibility(s, q, from, zoom)) continue;
      const score = base + (keepLast && !visibility(last!, q, from, zoom) ? Math.PI / 8 : 0);
      if (score < cost) (next = s), (view = q), (cost = score);
    }
  }
  selectPlacementSlot(next);
  const duration = current.angleTo(view) * NEXT_SPOT_MS_PER_QUARTER / (Math.PI / 2);
  if (zoom < camera.zoom) resetViewZoom(Math.max(350, duration));
  if (duration > 0.1) goToView([view.x, view.y, view.z, view.w], NEXT_SPOT_MS_PER_QUARTER);
}

function bestPlacementView(slots: number[], marks: readonly { slot: number; face: number }[] = [], solids = placedFaces, look = lookFrom): any {
  const faces = slots.flatMap((s) => solids[s].filter((f, i) => f.sticker &&
    (!marks.length || marks.some((m) => m.slot === s && m.face === i))).map((f) => [s, f] as const));
  const views = [pivot.quaternion.clone(), ...presetQuaternions()];
  for (const s of slots) views.push(look(new THREE.Vector3(...P.slotPos[s])));
  for (const [, f] of faces) views.push(look(new THREE.Vector3(...f.normal)));
  let best = views[0], highest = -1;
  for (const q of views) {
    const eye = eyeFrom(q);
    const score = faces.reduce((sum, [s, face]) => {
      // As turned toward the viewer as slotSeen asks, so the view Show picks never brings the arrow.
      const cos = placedFaceView(s, face, eye, 0.4, solids);
      return cos > 0 ? sum + 10 + cos : sum;
    }, 0);
    if (score > highest) (best = q), (highest = score);
  }
  return best;
}

function showPlacementSpots(slots: number[]) {
  if (!slots.length) return;
  resetViewZoom();
  const q = bestPlacementView(slots);
  goToView([q.x, q.y, q.z, q.w]);
}


function startEdit() {
  if (edit || !EDITOR_RULES.has(P)) return;
  // Lost?'s gray puzzle and its locks belong to the interview, not to the editor.
  if (lost) cancelLost();
  flushAnimations();
  clearGuide();
  const st = app.current.clone();
  const placement = EDITOR_RULES.get(P)?.tool === "placements"
    ? { ...placementDraft(st), selected: null, showPlaced: false, glow: false }
    : undefined;
  const rules = EDITOR_RULES.get(P);
  const shaped = placement && rules?.tool === "placements" && rules.shapeColors ? shapedDraft(st) : undefined;
  if (placement && shaped) Object.assign(placement, { shaped, position: shaped.position, matched: new Set(P.slotPos.keys()) });
  const view = placement ? [] : visibleColors(st);
  const colors = view.map((c) => (c && c !== UNPAINTED ? c : undefined));
  edit = { placement, shape: st, colors, view, fit: shaped ? fitShapedColors(shaped) : placement ? fitPlacements(placement) : fitColors(st, view), shown: st.clone(), paint: shaped ? "shape" : P.colors[0], removed: new Set(), added: new Set(), faces: new Map(), painted: [], highlight: null, marks: [], hidden: null, selected: "" };
  if (placement) applyGlowSettings();
  else if (solidSpots()) placedFaces = placedFacesIn(edit.shown);
  document.body.classList.add("editing");
  for (const id of ["stack-col", "dock", "tabs", "undo", "puzzle-picker"]) ($(id) as HTMLElement & { inert: boolean }).inert = true;
  renderEdit();
}

/** Paints the sticker on the face of `slot` facing world direction `dir`, if one is visible there. */
function paintSticker(slot: number, dir: number) {
  if (!edit || edit.placement || edit.paint === "shape") return;
  const i = slot * 6 + dir;
  // Plastic on a core piece with more bare faces than its one sticker: the tap puts the
  // sticker on this face (the other goes back to plastic), then colors it.
  if (edit.view[i] === null) {
    const spot = stickerChoice(edit, slot, dir);
    if (spot < 0) return;
    edit.faces.set(slot, spot);
    edit.view = draftColors(edit, edit.colors);
  }
  if (!edit.view[i]) return; // hidden, or bare plastic
  // A tap with the color a sticker already has takes its color off.
  edit.colors[i] = edit.view[i] === edit.paint ? undefined : edit.paint;
  refitEdit();
  renderEdit();
}

/**
 * Fits the paint to the shape. While the shape is wrong, only that is reported. A
 * sticker without paint fits any color, so the fit says what is wrong with the paint so
 * far, and the stickers still to paint are one more problem.
 */
function refitEdit() {
  if (!edit) return;
  if (edit.placement) {
    edit.fit = edit.placement.shaped ? fitShapedColors(edit.placement.shaped) : fitPlacements(edit.placement);
    edit.shown = edit.placement.position;
    return;
  }
  edit.view = draftColors(edit, edit.colors);
  if (edit.removed.size || edit.added.size) {
    edit.fit = { level: null, state: null, problems: draftProblems(edit) };
    edit.shown = edit.shape.clone();
    return;
  }
  const fit = fitColors(edit.shape, edit.view);
  const blank = [...Array(P.numSlots).keys()].filter((t) => edit!.view.slice(t * PAINT_FACES, (t + 1) * PAINT_FACES).includes(UNPAINTED));
  if (blank.length) {
    const n = edit.view.filter((c) => c === UNPAINTED).length;
    // Until every center is painted, how the centers are arranged isn't known.
    const centers = blank.some((t) => P.slotPos[t].filter((c) => c !== 0).length === 1);
    const problems = fit.level === "reachable" || (fit.level === "possible" && centers) ? [] : fit.problems;
    problems.push({ text: n === 1 ? "One sticker has no color yet" : `${n} stickers have no color yet`, slots: blank });
    edit.fit = { level: fit.level === "reachable" ? "possible" : fit.level, state: fit.state, problems };
  } else edit.fit = fit;
  edit.shown = edit.fit.state ?? (edit.shown.shapeKey() === edit.shape.shapeKey() ? edit.shown : edit.shape.clone());
  if (solidSpots()) placedFaces = placedFacesIn(edit.shown);
}

// The Shape tool changes only what is tapped (draftTap in src/core/edit.ts): an extension
// piece that isn't there on the real puzzle swings to its core piece's bare side or
// goes away, and an empty spot where one is missing gets one. The shape may be wrong
// meanwhile: a piece put in is a blank body until the shape is one the puzzle can have,
// when real pieces take the blanks' places. Ghosts mark the empty spots: a small glass
// box, gray with white edges and unlit, so it shows against white, against dark and in
// shadow, and each spot reads as its own box. The stickers
// a tap moves lose their paint: paint stays on its spot, and the piece now there is
// another one. A piece that only comes or goes leaves the others on its unit painted,
// and takes or leaves the color of the core sticker it covers or bares (repaint).
const ghosts: any[] = [];
const blanks: any[] = [];
let ghostMaterial: any = null;

/** Shows the first n of a pool of markers, one per slot, making more as needed. */
function placeMarkers(pool: any[], slots: number[], make: () => any) {
  for (const g of pool) g.parent?.remove(g);
  slots.forEach((t, n) => {
    if (n === pool.length) pool.push(make());
    const g = pool[n];
    g.position.set(P.slotPos[t][0], P.slotPos[t][1], P.slotPos[t][2]);
    g.userData.slot = t;
    g.userData.fit?.(t);
    pivot.add(g);
  });
}

/** The glass box that marks an empty spot where an extension can go (the Shape tool's, and a shape hint's). */
const GHOST_SIZE = 0.62;
function ghostBox() {
  ghostMaterial ??= new THREE.MeshBasicMaterial({ map: borderedFill(), transparent: true, depthWrite: false });
  const g = new THREE.Mesh(new THREE.BoxGeometry(GHOST_SIZE, GHOST_SIZE, GHOST_SIZE), ghostMaterial);
  g.layers.set(HALO_LAYER);
  g.renderOrder = 2;
  return g;
}

/** How much fainter the Shape tool's other glass boxes are drawn while the halo marks some of them. */
const GHOST_DIM = 0.35;
let ghostDimMaterial: any = null;

function placeGhosts() {
  placeMarkers(ghosts, edit?.paint === "shape" ? draftSpots(edit) : [], ghostBox);
  // While the halo marks a box, the others are fainter, so the marked one stands out from
  // the empty spots around it; they can still be tapped.
  const placed = ghosts.filter((g) => g.parent);
  const marked = new Set(placed.filter((g) => edit?.highlight?.includes(g.userData.slot) && !draftFilled(edit, g.userData.slot)));
  if (ghostMaterial) {
    ghostDimMaterial ??= Object.assign(ghostMaterial.clone(), { opacity: GHOST_DIM });
    for (const g of placed) g.material = marked.size && !marked.has(g) ? ghostDimMaterial : ghostMaterial;
  }
  placeMarkers(blanks, edit ? [...edit.added] : [], () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(copyLook!.body.clone(), copyLook!.bodyMat);
    body.castShadow = body.receiveShadow = true;
    g.add(body, copyLook!.flat.body());
    for (let d = 0; d < 6; d++) {
      const tile = copyLook!.flat.tile(paintMaterial!.darkTile);
      copyLook!.flat.place(tile, d);
      g.add(tile);
    }
    return g;
  });
}

/** A translucent gray square with a white border, as a texture. */
function borderedFill() {
  const N = 128, c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(95, 103, 107, 0.4)";
  g.fillRect(0, 0, N, N);
  g.strokeStyle = "#f2f5f6";
  g.lineWidth = 12;
  g.strokeRect(0, 0, N, N);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/** A pale dashed outline of a rounded square on nothing, as a texture; `round` is the corner radius as a share of the side. */
function dashedOutline(round: number) {
  const N = 128, c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  g.strokeStyle = "#f2f5f6";
  g.lineWidth = 7;
  g.setLineDash([15, 11]);
  g.beginPath();
  g.roundRect(8, 8, N - 16, N - 16, round * N);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/**
 * Stickers drawn over the puzzle, in the 3D view and the flat view, [slot, direction,
 * color]: a painted one that no real piece's mesh is there to show, or (UNPAINTED) one
 * not painted yet, drawn as a dashed outline on the plastic where the sticker belongs.
 */
const overlays: any[] = [];
let outlineMaterial: any = null;
let flatOutlineMaterial: any = null;
/**
 * A dashed outline just inside a sticker's own outline, for one not painted yet on a puzzle
 * whose stickers aren't squares (the Pyraminx's triangles): flat dashes in the sticker's
 * plane, in the square outline's light gray, where the sticker would be.
 */
const polygonOutlines: any[] = [];
let polygonOutlineMaterial: any = null;
function dashedPolygon(corners: any[], normal: any) {
  const DASH = 0.13, GAP = 0.09, WIDTH = 0.05;
  const positions: number[] = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length];
    const length = a.distanceTo(b), along = b.clone().sub(a).normalize();
    const across = new THREE.Vector3().crossVectors(normal, along).multiplyScalar(WIDTH / 2);
    for (let t = GAP / 2; t < length - GAP / 2; t += DASH + GAP) {
      const p = a.clone().addScaledVector(along, t), q = a.clone().addScaledVector(along, Math.min(t + DASH, length - GAP / 2));
      const quad = [p.clone().sub(across), q.clone().sub(across), q.clone().add(across), p.clone().add(across)];
      for (const k of [0, 1, 2, 0, 2, 3]) positions.push(quad[k].x, quad[k].y, quad[k].z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}
function placePolygonOutlines(list: [number, number, Color | typeof UNPAINTED][], drawn: State) {
  for (const m of polygonOutlines.splice(0)) { m.parent?.remove(m); m.geometry.dispose(); }
  polygonOutlineMaterial ??= new THREE.MeshBasicMaterial({ color: 0xf2f5f6, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  for (const [t, d, color] of list) {
    const id = drawn.occ[t];
    const f = color === UNPAINTED && id >= 0 ? faceToward(P, id, drawn.ori[t], d) : -1;
    if (f < 0) continue;
    const { vertices, normal } = P.pieces[id].faces[f];
    const rotation = ROTATIONS[drawn.ori[t]];
    const n = new THREE.Vector3(...matVec(rotation, normal));
    const corners = vertices.map((v) => new THREE.Vector3(...matVec(rotation, v)).add(new THREE.Vector3(...P.slotPos[t])));
    const middle = corners.reduce((sum, c) => sum.add(c), new THREE.Vector3()).divideScalar(corners.length);
    for (const c of corners) c.lerp(middle, 0.18).addScaledVector(n, 0.012);
    const mesh = new THREE.Mesh(dashedPolygon(corners, n), polygonOutlineMaterial);
    // On the sticker itself, so the flat view's camera facing that face sees it too.
    mesh.layers.enable(NET_LAYER);
    mesh.userData.slot = t;
    polygonOutlines.push(mesh);
    pivot.add(mesh);
  }
}
function placeOverlays(list: [number, number, Color | typeof UNPAINTED][], drawn?: State) {
  for (const g of overlays) g.parent?.remove(g);
  puzzleReflections.clearOverlays();
  if (!P.gridFaces) {
    // Every Pyraminx spot always has its piece, so only the stickers with no color yet are drawn.
    placePolygonOutlines(drawn ? list : [], drawn ?? app.current);
    return;
  }
  for (const m of polygonOutlines.splice(0)) { m.parent?.remove(m); m.geometry.dispose(); }
  outlineMaterial ??= new THREE.MeshBasicMaterial({ map: dashedOutline(0.1), transparent: true, depthWrite: false });
  flatOutlineMaterial ??= new THREE.MeshBasicMaterial({ map: dashedOutline(0.06), transparent: true, depthWrite: false });
  list.forEach(([t, d, color], n) => {
    if (n === overlays.length) {
      const g = new THREE.Group();
      const flat = copyLook!.flat;
      g.add(new THREE.Mesh(copyLook!.plane.clone(), outlineMaterial), new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.82), outlineMaterial));
      g.add(flat.tile(paintMaterial!.darkTile), flat.tile(flatOutlineMaterial));
      overlays.push(g);
    }
    const g = overlays[n];
    g.userData.slot = t;
    const [sticker, outline, tile, flatOutline] = g.children;
    const painted = color !== UNPAINTED;
    g.position.set(P.slotPos[t][0], P.slotPos[t][1], P.slotPos[t][2]);
    sticker.visible = painted;
    outline.visible = flatOutline.visible = !painted;
    if (painted) sticker.material = copyLook!.sticker(color);
    tile.material = painted ? paintMaterial!.tile(color) : paintMaterial!.darkTile;
    copyLook!.place(sticker, d);
    copyLook!.place(outline, d);
    copyLook!.flat.place(tile, d, 0.502);
    copyLook!.flat.place(flatOutline, d, 0.504);
    pivot.add(g);
  });
}

/** The ghost under a point of the 3D view, unless a piece (hit `h`) is in front of it. */
function pickMarker(el: HTMLElement, clientX: number, clientY: number, h: CubeHit | null, pool = ghosts): number | null {
  pivot.updateMatrixWorld(true); // markers placed since the last frame are where they are now
  const rect = el.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.layers.set(HALO_LAYER);
  ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), camera);
  const [g] = ray.intersectObjects(pool.filter((x) => x.parent), false);
  if (!g) return null;
  if (h && pivot.localToWorld(h.point.clone()).distanceTo(camera.position) < g.distance) return null;
  return g.object.userData.slot;
}

/**
 * With a color picked, a tap on what a shape hint says to tap (a glass box in a spot to
 * fill, or an extension to take away) means a shape edit, which only the Shape tool makes:
 * the tap colors nothing, a message says to pick Shape, and the Shape button pulses until
 * Shape is picked or for `SHAPE_FLASH_MS`, long enough to read the message and look for it.
 */
const SHAPE_FLASH_MS = 8000;
let shapeFlashTimer: ReturnType<typeof setTimeout> | undefined;
function stopShapeFlash() {
  clearTimeout(shapeFlashTimer);
  document.querySelector('[data-paint="shape"]')?.classList.remove("flash");
}
function shapeFirst(el: HTMLElement, clientX: number, clientY: number, h: CubeHit | null): boolean {
  if (!edit?.highlight) return false;
  const taps = edit.fit.problems[shownProblem().i]?.taps;
  if (!taps?.length) return false;
  const slot = pickMarker(el, clientX, clientY, h, hintGhosts) ?? (h ? P.slotAtXYZ(h.cell[0], h.cell[1], h.cell[2]) : -1);
  if (!taps.includes(slot)) return false;
  setMessage("To add or remove an extension, pick Shape first", "info", ["Shape"]);
  render();
  const b = document.querySelector('[data-paint="shape"]') as HTMLElement;
  stopShapeFlash();
  void b.offsetWidth; // restart the pulse
  b.classList.add("flash");
  shapeFlashTimer = setTimeout(stopShapeFlash, SHAPE_FLASH_MS);
  return true;
}

function tapShape(el: HTMLElement, clientX: number, clientY: number, h: CubeHit | null) {
  if (!edit) return;
  if (shapeAnim) {
    // The tap was aimed at the puzzle as it is mid-move: finish the move and take the tap from there.
    endShapeAnim();
    h = pickCube(el, clientX, clientY);
  }
  const slot = pickMarker(el, clientX, clientY, h) ?? (h ? P.slotAtXYZ(h.cell[0], h.cell[1], h.cell[2]) : -1);
  const tap = draftTap(edit, slot);
  if (!tap) return;
  edit.colors = repaint(edit.colors, tap);
  refitEdit();
  renderEdit();
  if (tap.carries.length) animateShape(tap.carries);
}

// A shape edit is shown as a move: the meshes are already where they end up, and until
// the move is over each frame puts the moved ones part-way there. Every edit carries its
// pieces as rotations about the puzzle's center, so part-way is part of that rotation,
// - a core corner or core single edge turns where it is, with the pieces on it;
// - a piece that changes places (the centers, or one going from a core double edge to
//   a core single edge) swings around the outside of the puzzle, clear of the others.
const SHAPE_MOVE = { turnMs: 450, arcMs: 600, bulge: 0.55 };
interface ShapeAnim {
  start: number;
  ms: number;
  bulge: number; // how far out the pieces swing mid-move, as a share of their distance from the center
  items: { mesh: any; p0: any; q0: any; turn: any }[];
}
let shapeAnim: ShapeAnim | null = null;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function rotationQuat(r: number) {
  const m = ROTATIONS[r];
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1));
}

function animateShape(carries: { from: number; to: number; rot: number }[]) {
  if (!edit || reduceMotionView()) return;
  const core = (s: number) => P.slotPos[s].every((c) => Math.abs(c) < 2);
  // A core piece that stays in its slot and turns, with the pieces on it.
  const hub = carries.find((c) => c.from === c.to && core(c.from));
  // A piece from a core double edge: only it is seen to move (the two core edges behind trade places unseen).
  const moved = hub || carries.every((c) => c.rot === carries[0].rot) ? carries : carries.filter((c) => !core(c.from));
  shapeAnim = {
    start: performance.now(),
    ms: hub ? SHAPE_MOVE.turnMs : SHAPE_MOVE.arcMs,
    bulge: hub ? 0 : SHAPE_MOVE.bulge,
    items: moved.map((c) => {
      const turn = rotationQuat(c.rot);
      const mesh = meshes[edit!.shown.occ[c.to]];
      return { mesh, p0: new THREE.Vector3(...P.slotPos[c.from]), q0: turn.clone().invert().multiply(mesh.quaternion), turn };
    }),
  };
  stepShapeAnim();
}

/** Puts the pieces of a shape edit where they are now in their move; ends it when it is over. */
function stepShapeAnim() {
  if (!shapeAnim) return;
  const t = Math.min(1, (performance.now() - shapeAnim.start) / shapeAnim.ms);
  const e = easeInOut(t);
  for (const it of shapeAnim.items) {
    const q = new THREE.Quaternion().slerp(it.turn, e);
    it.mesh.quaternion.copy(q).multiply(it.q0);
    it.mesh.position.copy(it.p0).applyQuaternion(q).multiplyScalar(1 + shapeAnim.bulge * Math.sin(Math.PI * e));
  }
  if (t >= 1) shapeAnim = null;
}

/** Ends a shape edit's move at once, the pieces where they end up. */
function endShapeAnim() {
  if (!shapeAnim) return;
  shapeAnim.start = -Infinity;
  stepShapeAnim();
}

/** Draws the shown state, with every face that differs from the paint repainted on top. */
function drawEdit() {
  requestDraw();
  if (!edit || !paintMaterial) return;
  for (const m of edit.painted) (m.material = m.userData.ownMaterial), (m.visible = true);
  edit.painted = [];
  clearGlowPaint();
  if (edit.placement) {
    drawPlacements(edit.placement);
    placeHalos();
    return;
  }
  // A piece taken away is not drawn, and what it covered is drawn as open.
  const drawn = edit.shown.clone();
  for (const m of meshes) if (m) m.visible = true;
  for (const t of edit.removed) {
    meshes[drawn.occ[t]].visible = false;
    drawn.occ[t] = -1;
  }
  // A sticker not painted yet is an outline (placeOverlays) with nothing under it and no glow.
  noGlow ??= new THREE.MeshBasicMaterial({ visible: false });
  const blank = { sticker: noGlow, tile: paintMaterial.darkTile, glow: noGlow };
  const over: [number, number, Color | typeof UNPAINTED][] = [];
  for (let i = 0; i < edit.view.length; i++) {
    const want = edit.view[i];
    if (want === undefined) continue;
    const s = Math.floor(i / PAINT_FACES), dir = i % PAINT_FACES;
    const id = drawn.occ[s];
    const local = id < 0 ? -1 : stickerToward(id, drawn.ori[s], dir);
    // Plastic where the piece drawn has a sticker (a core piece's sticker moved to another
    // bare face): its sticker, tile and glow are hidden.
    if (want === null) {
      if (id < 0 || !stickerMesh3d[id]?.[local]) continue;
      for (const mesh of [stickerMesh3d[id]?.[local], tileMesh[id]?.[local]]) {
        if (!mesh) continue;
        mesh.userData.ownMaterial ??= mesh.material;
        mesh.visible = false;
        edit.painted.push(mesh);
      }
      paintGlowSticker(id, local, noGlow);
      continue;
    }
    const look = want === UNPAINTED ? blank : { sticker: paintMaterial.sticker(want), tile: paintMaterial.tile(want), glow: paintMaterial.glow(want) };
    if (id < 0 || !stickerMesh3d[id]?.[local]) {
      over.push([s, dir, want]);
      continue;
    }
    if (want === UNPAINTED) over.push([s, dir, want]);
    if (paintColor(P, id, drawn.ori[s], dir) === want) continue;
    for (const [mesh, mat] of [[stickerMesh3d[id]?.[local], look.sticker], [tileMesh[id]?.[local], look.tile]]) {
      if (!mesh) continue;
      mesh.userData.ownMaterial ??= mesh.material;
      mesh.material = mat;
      edit.painted.push(mesh);
    }
    // The sticker's glow shows its color too.
    paintGlowSticker(id, local, look.glow);
  }
  placeOverlays(over, drawn);
  syncMeshes(drawn);
  placeGhosts();
  const blankAt = new Map<number, any>();
  for (const g of blanks) {
    if (!g.parent) continue;
    g.userData.reflectionOwner ??= puzzleReflections.add(g, g.children[0], reflectionBlankFaces, reflectionBlankRadius);
    blankAt.set(g.userData.slot, g);
  }
  over.forEach(([slot, dir, color], i) => {
    if (color === UNPAINTED) return;
    const id = drawn.occ[slot];
    const group = id < 0 ? blankAt.get(slot) : meshes[id];
    if (!group) return;
    // The face's direction in the piece's own frame, whether or not the piece has a sticker there.
    const local = new THREE.Vector3(...paintDirs(P)[dir]).normalize();
    if (id >= 0) local.applyQuaternion(oriQuaternion(drawn.ori[slot]).invert());
    const overlay = overlays[i];
    overlay.updateMatrix();
    puzzleReflections.overlay(group.userData.reflectionOwner, local, overlay.children[0]);
  });
  placeHalos();
}

// ------------------------------------------------------------------ step guide
//
// Next step asks the solver (src/core/solve.ts) for one step from the position shown,
// puts its turns in the turn list, unplayed, and says what the step is for. Until the
// step has been played through, the pieces it applies to keep their colors, the pieces it
// leaves alone are gray, and the ones it may leave anywhere are darker gray; before its
// first turn, arrows show where the pieces it moves will go. Each step stays boxed in the
// turn list behind a tag; the tag, or Step start, goes back to where the step begins.

// Stages are named by color, not by place: the puzzle may be held either way up.
const STAGE_NAME: Partial<Record<SolveStep["stage"], string>> = {
  recover: "Back on track", hold: "Regrip", regrip: "Regrip", shape: "Shape", core: "Core", parity: "Parity", corners: "Corners", edges: "Edges",
  coreTop: "White core edges", coreTopC: "White core corners", coreMiddle: "Middle core edges", coreBottom: "Yellow core edges", coreBottomC: "Yellow core corners",
  topEdges: "White edges", topCorners: "White corners", sideEdges: "Side edges", bottomCorners: "Yellow corners", bottomEdges: "Yellow edges",
};
const stageName = (step: SolveStep) => step.label ?? STAGE_NAME[step.stage] ?? "Solve step";
/** A step that only turns the whole puzzle: it grays nothing and has no paths to show. */
const turnsWhole = (step: SolveStep) => step.stage === "hold" || step.stage === "regrip";
/** A step with nothing to gray and no paths: one that turns the whole puzzle, or one that undoes a slip. */
const plainStep = (step: SolveStep) => turnsWhole(step) || step.stage === "recover";

interface Guide {
  step: SolveStep;
  /** The plan the step came from, and which of its steps it is. */
  plan: Plan;
  at: number;
  /** This step's number since the guide was last started. */
  index: number;
  /** Where in the turn list the step's turns begin, and the position there. */
  start: number;
  from: State;
  /** Piece ids: the ones the step is for, and the ones it may leave anywhere. */
  focus: Set<number>;
  free: Set<number>;
  /** A path for each piece the step moves to another spot. */
  arrows: StickerPath[];
  /** For a step not in its plan (Lost?'s step undoing a slip, before plan step `at`): the steps and turns it adds. */
  extra?: { steps: number; turns: number };
}
/** Every step the guide has put in the turn list that is still there, in order; `guide` is the one being shown, if any. */
let trail: Guide[] = [];
let guide: Guide | null = null;
let guideLine = "";
const solveAnswersByPuzzle = new Map<PuzzleDef, SolveAnswers>();

function getSolveAnswers(puzzle: PuzzleDef): SolveAnswers {
  const kept = solveAnswersByPuzzle.get(puzzle);
  if (kept) return kept;
  const values = Object.fromEntries(solveQuestions(puzzle).map(({ id, storageKey }) => {
    try {
      return [id, storageKey ? localStorage.getItem(storageKey) : null];
    } catch {
      return [id, null];
    }
  }));
  const answers = readSolveAnswers(puzzle, values);
  solveAnswersByPuzzle.set(puzzle, answers);
  return answers;
}

function keepSolveAnswers(puzzle: PuzzleDef, answers: SolveAnswers) {
  solveAnswersByPuzzle.set(puzzle, answers);
  try {
    for (const { id, storageKey } of solveQuestions(puzzle)) {
      if (storageKey && answers[id] !== undefined) localStorage.setItem(storageKey, answers[id]);
    }
  } catch {
    // The answers then last only for this visit.
  }
}

function buildSolveQuestions() {
  $("guide-questions").replaceChildren(...solveQuestions(P).map((question) => {
    const row = document.createElement("div");
    row.className = "row";
    const label = document.createElement("span");
    label.className = "pad-label";
    label.textContent = question.label;
    const group = document.createElement("div");
    group.className = "mods guide-answers";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", question.label);
    for (const answer of question.answers) {
      const button = document.createElement("button");
      button.textContent = answer.label;
      if (answer.title) button.title = answer.title;
      button.dataset.guideQuestion = question.id;
      button.dataset.guideAnswer = answer.id;
      button.onclick = () => {
        if (solving) return;
        keepSolveAnswers(P, { ...getSolveAnswers(P), [question.id]: answer.id });
        render();
      };
      group.append(button);
    }
    row.append(label, group);
    return row;
  }));
}

function solveOptions(st: State, answers = getSolveAnswers(st.puzzle)): PlanOptions {
  return { ...solveContext(st, answers), answers };
}

const GUIDE_COLOR_KEY = "xcube.guideFullColor";
/** Full color: a step grays nothing, and every piece keeps its glow. Kept on this device. */
let guideFullColor = (() => {
  try {
    return localStorage.getItem(GUIDE_COLOR_KEY) === "1";
  } catch {
    return false;
  }
})();
function setGuideFullColor(on: boolean) {
  guideFullColor = on;
  try {
    localStorage.setItem(GUIDE_COLOR_KEY, on ? "1" : "0");
  } catch {
    // The choice then lasts only for this visit.
  }
  render();
}
let guideDimmed: any[] = []; // meshes drawn gray
let guideArrows: any = null;

/**
 * Runs an action that sets a new start (Shuffle, Reset, Edit puzzle, a code, a saved position,
 * an algorithm, clearing the turn list). During a solve it asks first, and ends the solve.
 */
let confirmAction: (() => void) | null = null;
/** The gray backdrop shows while a dialog is open (a question waiting, or the restart dump's offer). */
function syncBackdrop() {
  $("modal-backdrop").hidden = $("confirm").hidden && $("resume").hidden;
}

/** Shakes the open dialog (or, where the device asks for reduced motion, flashes its outline). */
function nudgeDialog() {
  const box = [$("confirm"), $("resume")].find((d) => !d.hidden);
  if (!box) return;
  box.classList.remove("nudge");
  void box.offsetWidth; // restarts the animation on a second tap
  box.classList.add("nudge");
}
function endingSolve(action: () => void) {
  if (!solving) return action();
  // A finished solve has nothing left to lose: it ends without asking.
  if (solveFinished()) {
    stopGuide();
    return action();
  }
  confirmAction = () => {
    stopGuide();
    action();
  };
  $("confirm").hidden = false;
  syncBackdrop();
  ($("confirm-yes") as HTMLButtonElement).focus();
}
function answerConfirm(yes: boolean) {
  $("confirm").hidden = true;
  syncBackdrop();
  const act = confirmAction;
  confirmAction = null;
  if (yes && act) act();
}

/**
 * The solver has no step to give: solved and held as the solver wants it (a solved puzzle
 * held some other way still gets a Regrip step). Only a solved puzzle is asked, once per position.
 */
let nothingKey = "", nothingVal = false;
function nothingToSolve(): boolean {
  if (!isSolved(app.current)) return false;
  const { mode, top } = activeSolve ?? solveOptions(app.current);
  const key = JSON.stringify([encodeState(app.current), mode, top]);
  if (key !== nothingKey) {
    nothingKey = key;
    try {
      nothingVal = nextSolveStep(app.current, mode, top) === null;
    } catch {
      nothingVal = false;
    }
  }
  return nothingVal;
}

/** A solve is under way: from Start solving until Stop. Answers are set between solves. */
let solving = false;
/** When the solve's first step was asked for (null for a solve restored from before this was kept). */
let solveStartedAt: number | null = null;
/**
 * Where in the turn list the solve's first step starts. Steps of an earlier solve stay in the
 * list (Done keeps them), so the finished solve's numbers count only the steps from here on.
 */
let solveFrom = 0;
/** The solve's celebration has played: once a solve, when its last turn leaves the puzzle solved. */
let celebrated = false;
/**
 * The solve is finished: its turns have all played and left the puzzle solved and held as the
 * solver wants it. The solve stays (its steps can still be gone back through) until Done, or
 * until something sets a new start, which then doesn't ask.
 */
/** "14 steps, 108 turns, 6 min 20 s": the finished solve's steps, their turns, and the time from its first step. */
function solveStats(): string {
  const mine = trail.filter((g) => g.start >= solveFrom);
  const last = mine[mine.length - 1];
  const steps = last?.index ?? mine.length;
  const turns = mine.reduce((n, g) => n + g.step.turns.length, 0);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [plural(steps, "step"), plural(turns, "turn")];
  if (solveStartedAt !== null) {
    solveEndedAt ??= Date.now();
    parts.push(solveTime(solveEndedAt - solveStartedAt));
  }
  return parts.join(", ");
}
/**
 * A finished solve's celebration: the whole puzzle makes one slow turn, showing off its solved
 * faces, under a burst of confetti in the puzzle's own colors. Neither plays where the device
 * asks for reduced motion.
 */
const CELEBRATE_SPIN_MS = 3200;
let confettiBursts = 0;
function celebrate() {
  if (reduceMotionView()) return;
  resetViewZoom();
  tween = { from: pivot.quaternion.clone(), to: pivot.quaternion.clone(), start: performance.now(), ms: CELEBRATE_SPIN_MS, spin: 2 * Math.PI };
  requestDraw();
  confetti(P.colors.map((c) => "#" + COLORS[c].screen.toString(16).padStart(6, "0")));
}
/** A burst of confetti from the middle of the 3D view, falling over the page, drawn on a canvas of its own that goes when the last piece has. */
function confetti(colors: string[]) {
  const rect = renderer.domElement.getBoundingClientRect();
  const canvas = document.createElement("canvas");
  canvas.className = "confetti";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  confettiBursts++;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  const ox = rect.left + rect.width / 2, oy = rect.top + rect.height * 0.45;
  const scale = Math.min(innerWidth, innerHeight) / 400;
  const bits = Array.from({ length: 140 }, (_, i) => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
    const v = (4 + Math.random() * 7) * scale;
    return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: (5 + Math.random() * 5) * scale, h: (3 + Math.random() * 3) * scale,
      spin: Math.random() * Math.PI, dspin: (Math.random() - 0.5) * 0.3, flip: Math.random() * Math.PI, color: colors[i % colors.length] };
  });
  const start = performance.now();
  let last = start;
  const LIFE = 3200;
  const step = (now: number) => {
    const dt = Math.min(3, (now - last) / 16.7);
    last = now;
    const age = now - start;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalAlpha = Math.max(0, Math.min(1, (LIFE - age) / 600));
    for (const b of bits) {
      b.vx *= Math.pow(0.985, dt);
      b.vy = b.vy * Math.pow(0.985, dt) + 0.22 * scale * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.spin += b.dspin * dt;
      b.flip += 0.12 * dt;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.spin);
      ctx.scale(1, Math.cos(b.flip)); // turning over as it falls
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.restore();
    }
    if (age < LIFE) requestAnimationFrame(step);
    else canvas.remove();
  };
  requestAnimationFrame(step);
}
/** A solve's time, as a person says it: "45 s", "6 min 20 s", "1 h 5 min". */
function solveTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  const m = Math.floor(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
/** When the finished solve's last turn was made, so stepping back through it doesn't change its time. */
let solveEndedAt: number | null = null;
function solveFinished(): boolean {
  return solving && !working && !lost && !edit && trail.length > 0 && !playing && !anim && !queue.length &&
    app.cursor >= app.history.length && nothingToSolve();
}
let activeSolve: PlanOptions | null = null;
const SOLVED_LINE = "Solved. Nothing left to do.";
/**
 * Next step was tapped and its step is being worked out, from this position. Until it
 * loads, the line and the button say so, and a second tap does nothing; after a moment a
 * message says so too, for whichever panel is showing.
 */
let working: State | null = null;
let workingTimer: ReturnType<typeof setTimeout> | undefined;
const WORKING_LINE = "Working out the next step…";
const WORKING_MESSAGE_MS = 250;
function stopWorking() {
  working = null;
  clearTimeout(workingTimer);
  if (app.message === WORKING_LINE) dismissMessage();
}
/** A turn, queued or made, leaves the step a tapped Next step is waiting for behind. */
function dropWorking(): boolean {
  if (!working) return false;
  stopWorking();
  if (guideLine === WORKING_LINE) guideLine = "";
  return true;
}
/** The whole solve, planned off the page's main thread, which Next step takes its steps from. */
const planner = new Planner();
planner.onChange = () => {
  if (restoring) restoreNext();
  if (working) takeStep();
  if (solving) render();
};
function nextStep() {
  if (!METHODS.has(P)) return;
  if (edit || working) return;
  flushAnimations();
  const options = activeSolve ??= solveOptions(app.current);
  if (!solving) {
    solveStartedAt = Date.now();
    solveEndedAt = null;
    solveFrom = app.cursor;
    celebrated = false;
  }
  solving = true;
  working = app.current.clone();
  if (takeStep()) return;
  clearGuide();
  guideLine = WORKING_LINE;
  workingTimer = setTimeout(() => {
    if (!working) return;
    setMessage(WORKING_LINE);
    render();
  }, WORKING_MESSAGE_MS);
  // Unless the plan reaches this position and is still working toward its step, plan from here.
  if (planner.indexOf(encodeState(app.current), options) < 0) planner.start(app.current, options);
  render();
}

/** Loads the step the plan has for the position Next step was tapped at, once it has one. Whether it is done with the tap. */
function takeStep(): boolean {
  const plan = planner.plan;
  // A turn swiped or still to be made changes the position: the step would be for the old one.
  if (working && (live || settle || queue.length)) {
    dropWorking();
    render();
    return true;
  }
  if (!working || !plan || !activeSolve || !app.current.equals(working)) return false;
  const i = planner.indexOf(encodeState(working), activeSolve);
  if (i < 0 || (i === plan.steps.length && !plan.done && !plan.error)) return false;
  stopWorking();
  guideLine = "";
  clearGuide();
  if (i === plan.steps.length && plan.error) {
    setMessage(`Can't solve from here: ${plan.error}`, "error");
    render();
    return true;
  }
  // Carrying on from the end of a step, the count carries on too.
  trail = trail.filter((g) => guideHolds(g) && g.start + g.step.turns.length <= app.cursor);
  const prev = trail.find((g) => g.start + g.step.turns.length === app.cursor);
  // After a step that undid a slip, the step it went back to comes again, with its number.
  const index = prev ? prev.index + (prev.step.stage === "recover" ? 0 : 1) : 1;
  if (i === plan.steps.length) {
    guideLine = SOLVED_LINE;
    render();
    return true;
  }
  const step = plan.steps[i];
  const st = app.current;
  guide = { step, plan, at: i, index, start: app.cursor, from: st.clone(), ...stepColors(st, step), arrows: stickerPaths(st, step) };
  trail.push(guide);
  scrollToStep = true;
  // The step's turns are the future now: a turn undone before it is no longer one to redo.
  app.redo = [];
  app.history = app.history.slice(0, app.cursor).concat(step.turns);
  setMessage(`${step.turns.length} ${step.turns.length === 1 ? "turn" : "turns"} loaded`, "ok");
  render();
  return true;
}

/** The steps the plan has after a guide's step, and the turns of it and them: once the plan is done. */
function guideRest(g: Guide): { after: number; planned: number } | null {
  if (!g.plan.done) return null;
  const rest = g.plan.steps.slice(g.at);
  return { after: rest.length - 1 + (g.extra?.steps ?? 0), planned: rest.reduce((n, s) => n + s.turns.length, 0) + (g.extra?.turns ?? 0) };
}

/** While the plan a guide's step came from is still being made, what it is up to: "Planning: Yellow core corners…". */
function planningText(g: Guide): string {
  if (planner.plan !== g.plan || !planner.running) return "";
  const stage = [...g.plan.steps].reverse().find((s) => !turnsWhole(s));
  return `Planning${stage ? `: ${stageName(stage)}` : ""}…`;
}

// ------------------------------------------------------------------ Lost?

/**
 * Lost?: someone following a step on their own puzzle made a slip, and the screen no
 * longer matches it. The Lab asks which center colors are up and in front, then about a
 * few spots of their puzzle (src/core/lost.ts) until one slip in this step or the one
 * before it explains what they have. Meanwhile the puzzle shown is the one the step
 * should give, grayed, so it can't be read for theirs, with the spot asked about marked.
 * Found, it shows that position in full color and asks whether theirs looks like it. Yes:
 * the turn list takes the turns they made, and a step that undoes them back to where the
 * slip's step began, after which Next step gives that step again. No, or none of the
 * answers fit: Edit puzzle, starting from the nearest position found.
 */
interface Lost {
  /** Where in the turn list the turns followed begin, the position there, and the turns, up to the one the person made last. */
  start: number;
  from: State;
  turns: Turn[];
  /** Every turn of the steps, the person's last or not, and the one they said they made last. */
  all: Turn[];
  last: number;
  /** The steps those turns are: every step back to back before the one Lost? was asked from, and that one. */
  steps: Guide[];
  phase: "last" | "up" | "front" | "orient" | "up-orientation" | "front-orientation" | "ask" | "confirm" | "giveup";
  up: string | null;
  front: string | null;
  /** Where no piece shows a side's color (`holdByCenters`), whether the person said the puzzle is turned over, in place of up and front. */
  over: boolean | null;
  orientCenters: boolean;
  upOrientation: number | null;
  frontOrientation: number | null;
  /** The last spot answered, used to keep the next questions near it. */
  near: Question | null;
  undo: LostAnswerSnapshot[];
  /** What the person told about their puzzle, as held: each answered sticker's color. */
  known: { question: Extract<Question, { kind: "color" }>; color: Color }[];
  /** The placements confirmed by center shape answers after the grip questions. */
  centers: { slot: number; id: number; ori: number }[];
  /** The question policy that was used to record the answers. */
  shapeQuestions: ShapeQuestions;
  /** The turns followed with no slip, held as the person holds the puzzle (once known): the puzzle shown while asking. */
  expected: Candidate;
  /** Why it gave up, in words (phase "giveup"). */
  why: string;
  /** Every answer given, in order: Lost? is deterministic, so replaying them from the same start gives the same interview (debug info). */
  log: string[];
  /** The candidates still left, held as the person holds the puzzle once the grip is known. */
  cands: Candidate[];
  question: Question | null;
  asked: number;
  /** The turn list, the cursor, the steps so far and the step shown, as they were: Cancel and No go back to them. */
  saved: { history: Turn[]; cursor: number; trail: Guide[]; guide: Guide | null; guideLine: string };
}
interface LostAnswerSnapshot {
  interview: Omit<Lost, "undo">;
  history: Turn[];
  cursor: number;
  view: Quat;
}

let lost: Lost | null = null;
/** The probe's pick of the person's puzzle, by the turns made. */
let lostTruth: Candidate | null = null;
let lostMarker: any = null;

/** The step Lost? asks about: the one shown, or else the newest of the solve. */
function lostStep(): Guide | null {
  if (!solving || edit || lost) return null;
  const g = guide ?? trail[trail.length - 1] ?? null;
  return g && guideHolds(g) && g.step.turns.length ? g : null;
}

/** Give the delayed notice a frame before a search that may block the page. */
function runLostSearch(work: () => void) {
  if (!busyWork) showBusy("Looking for your puzzle…", work);
}

function startLost(shapeQuestions: ShapeQuestions = "whole-piece", orientCenters = P.landmarkColors === "two-color") {
  const g = lostStep();
  if (!g) return;
  resetViewZoom();
  // A question still waiting from before ("End the solve in progress?") is about something else now.
  answerConfirm(false);
  flushAnimations();
  // The steps back to back before it, as far as the solve goes: a slip may be several turns back.
  const steps = [g];
  for (let i = trail.indexOf(g) - 1; i >= 0; i--) {
    const p = trail[i];
    if (p.start + p.step.turns.length !== steps[0].start || !guideHolds(p)) break;
    steps.unshift(p);
  }
  const turns = steps.flatMap((s) => s.step.turns);
  lost = {
    start: steps[0].start,
    from: steps[0].from.clone(),
    turns,
    all: turns,
    last: turns.length - 1,
    steps,
    phase: g.step.turns.length > 1 ? "last" : lostHoldPhase(),
    up: null,
    front: null,
    over: null,
    orientCenters,
    upOrientation: null,
    frontOrientation: null,
    near: null,
    undo: [],
    known: [],
    centers: [],
    shapeQuestions,
    log: [],
    expected: slipCandidates(steps[0].from, turns)[0],
    why: "",
    cands: [],
    question: null,
    asked: 0,
    saved: { history: [...app.history], cursor: app.cursor, trail: [...trail], guide, guideLine },
  };
  // Lost? puts its own turns in the list, and ending it puts the saved ones back: neither is a redo's future.
  app.redo = [];
  setLostLast(lost, turns.length - 1);
  // The puzzle shown is where the step should leave it, the nearest guess at the person's.
  jump(g.start + g.step.turns.length);
  setLostLock(true);
  render();
}

/** While Lost? asks, the turn list, the tabs, the other panels' controls and Undo are set aside (the view still tumbles). */
function setLostLock(on: boolean) {
  for (const id of ["dock", "tabs", "undo", "puzzle-picker"]) $(id).inert = on;
  // The disclosure headings still let the person arrange the panels on a wide screen.
  for (const id of ["panel-start", "panel-turn", "panel-algs"]) {
    for (const child of $(id).querySelectorAll<HTMLElement>(":scope > :not(.sec-head), :scope > .sec-head > :not(h2)")) child.inert = on;
  }
  $("guide").classList.toggle("lost-on", on);
}

/** Ends Lost?, putting the turn list and the steps back as they were. */
function cancelLost() {
  if (!lost) return;
  const { saved } = lost;
  lost = null;
  app.history = saved.history;
  trail = saved.trail;
  guide = saved.guide;
  guideLine = saved.guideLine;
  jump(saved.cursor);
  placeLostMarker();
  setLostLock(false);
  render();
}

/** Shows a candidate as the current position: the turns before the slip's step, then the turns the person made, held as they hold it. */
function showCandidate(c: Candidate) {
  const l = lost!;
  app.history = [...l.saved.history.slice(0, l.start), ...c.made, ...c.grip];
  jump(app.history.length);
}

const LOST_ANSWER_NAME: Record<string, string> = { ...Object.fromEntries(Object.entries(COLORS).map(([c, v]) => [c, v.name[0].toUpperCase() + v.name.slice(1)])), black: "No sticker", yes: "Yes", no: "No, it's empty" };

function lostCenterLandmarkIndex(l: Lost): number | null {
  if (l.phase === "up-orientation") return P.grips[0].directions[0].direction;
  if (l.phase === "front-orientation") return P.grips[0].directions[1].direction;
  return null;
}

/** The placements the named center can take in this spot, as the puzzle is held. */
function lostCenterChoices(slot: number) {
  const id = app.current.occ[slot];
  const { available } = placementChoices(placementDraft(app.current), slot);
  return new Map(available.filter((p) => p.id === id).map((p) => [`o:${p.ori}`, p]));
}

function askLostCenter(l: Lost, landmarkIndex: number) {
  const center = P.landmark(app.current, landmarkIndex)!;
  l.phase = landmarkIndex === P.grips[0].directions[0].direction ? "up-orientation" : "front-orientation";
  l.question = { kind: "shape", slot: center.slot, direction: P.landmarkDirs[landmarkIndex] };
  const label = P.grips[0].directions.find((entry) => entry.direction === landmarkIndex);
  if (!label || !("view" in label)) throw new Error(`No Lost? view for landmark ${landmarkIndex}`);
  const view = lookFrom(new THREE.Vector3(...label.view));
  goToView([view.x, view.y, view.z, view.w], LOST_VIEW_MS_PER_QUARTER);
  placeLostMarker();
}

function undoLost(l: Lost) {
  const previous = l.undo.pop();
  if (!previous) return;
  lost = { ...previous.interview, undo: l.undo };
  app.history = previous.history;
  jump(previous.cursor);
  goToView(previous.view, LOST_VIEW_MS_PER_QUARTER);
  placeLostMarker();
  lostKey = "";
  render();
}

function answerLost(a: string) {
  const l = lost;
  if (!l) return;
  if (a === "cancel") return cancelLost();
  if (a === "undo") return undoLost(l);
  const { undo, ...interview } = l;
  const view = tween?.to ?? pivot.quaternion;
  undo.push({ interview, history: app.history, cursor: app.cursor, view: [view.x, view.y, view.z, view.w] });
  l.log = [...l.log, a];
  if (a === "color") return lostToEdit(l.cands[0] ?? null);
  if (a === "different-shape" && l.phase === "ask" && l.question?.kind === "color") {
    const q = l.question;
    if (shapeChoices(l.cands, q.slot).size < 2) return giveUpLost("The piece on your puzzle has a different shape there.");
    showLostQuestion(l, pieceShapeQuestion(P, q));
    return render();
  }
  if (a === "empty") return giveUpLost("Your puzzle has no piece there, and every way I looked at has one.");
  if (a === "none") return giveUpLost(l.question?.kind === "shape"
    ? "None of the ways I looked at gives your puzzle that shape there."
    : "None of the ways I looked at gives your puzzle that color there.");
  if (l.phase === "last") {
    const k = a === "unknown" ? -1 : Number(a.slice(2));
    if (a !== "unknown" && (!a.startsWith("t:") || !(k >= 0 && k < l.all.length))) return;
    setLostLast(l, k);
    showCandidate(l.expected);
    l.phase = lostHoldPhase();
  } else if (l.phase === "orient") {
    if (a !== "held" && a !== "over") return;
    l.over = a === "over";
    holdLost(l, { over: l.over });
  } else if (l.phase === "up") {
    l.up = a;
    l.phase = "front";
  } else if (l.phase === "front") {
    l.front = a;
    holdLost(l, { up: l.up!, front: l.front });
  } else if (lostCenterLandmarkIndex(l) !== null && l.question) {
    const slot = l.question.slot;
    const placement = lostCenterChoices(slot).get(a);
    if (!placement) return;
    const matching = l.cands.filter(({ state }) => state.ori[slot] === placement.ori);
    if (!matching.length) return giveUpLost(`The marked ${P.landmarkNoun} sits differently in every position I found.`);
    l.cands = matching;
    showCandidate(matching[0]);
    if (l.phase === "up-orientation") {
      l.upOrientation = placement.ori;
      askLostCenter(l, P.grips[0].directions[1].direction);
    } else {
      l.frontOrientation = placement.ori;
      l.near = l.question;
      nextLostQuestion();
    }
  } else if (l.phase === "ask" && l.question) {
    const q = l.question;
    if (q.kind === "shape" && !app.current.equals(l.cands[0].state)) showCandidate(l.cands[0]);
    if (q.kind === "color" && a in COLORS) l.known = [...l.known, { question: q, color: a as Color }];
    if (l.orientCenters) l.near = q;
    l.cands = narrow(l.cands, q, a as Answer);
    if (q.kind === "shape" && l.cands.length) {
      if (!app.current.equals(l.cands[0].state)) showCandidate(l.cands[0]);
      const { slot } = q;
      const id = app.current.occ[slot], ori = app.current.ori[slot];
      if (P.landmarkColors === "two-color" && P.pieces[id]?.kind === "center" &&
          l.cands.every(({ state }) => state.occ[slot] === id && state.ori[slot] === ori)) {
        l.centers = [...l.centers, { slot, id, ori }];
      }
    }
    l.asked++;
    nextLostQuestion();
  } else if (l.phase === "confirm") {
    if (a === "yes") return acceptLost(l.cands[0]);
    return giveUpLost("So it isn't the way I found, and that was the only one left that fits your answers.");
  }
  render();
}

/**
 * The first question about the hold: which center is up, or, where no piece shows a
 * side's color (a Pyraminx face), whether the puzzle is turned over.
 */
function lostHoldPhase(): Lost["phase"] {
  return holdByCenters(P) ? "up" : "orient";
}

/** Holds every candidate as the person told, shows the step's position held so, and goes on to the questions. */
function holdLost(l: Lost, hold: Hold) {
  l.cands = heldAs(l.cands, hold);
  // The puzzle shown is the step's, held as the person holds theirs, so the spots asked about are where theirs are.
  const held = heldAs([l.expected], hold)[0];
  if (held) {
    l.expected = held;
    showCandidate(held);
  }
  if (l.orientCenters && l.cands.length) {
    askLostCenter(l, P.grips[0].directions[0].direction);
  } else nextLostQuestion();
}

/** Asks the next question, or, with one candidate left (or none to tell the rest apart), shows it. */
function nextLostQuestion() {
  const l = lost!;
  const q = bestQuestion(l.cands, l.shapeQuestions, l.near);
  if (q) return showLostQuestion(l, q);
  l.question = null;
  if (!l.cands.length) {
    return giveUpLost("None of the ways I looked at fits your answers.");
  } else {
    l.phase = "confirm";
    showCandidate(l.cands[0]);
    resetViewZoom();
    goToView(heldView(P.views.home)); // the whole puzzle, to compare with theirs
  }
  placeLostMarker();
}

function showLostQuestion(l: Lost, q: Question) {
  l.phase = "ask";
  l.question = q;
  const reference = l.cands[0];
  if (q.kind === "shape" || isTiltedQuestion(P, q) && l.shapeQuestions === "whole-piece") {
    if (!samePieceShape(app.current, reference.state, q.slot)) showCandidate(reference);
  } else if (q.kind === "color" && isTiltedQuestion(P, q) && questionFace(app.current, q) === undefined) {
    // Replays can point to a face that the puzzle shown lacks.
    showCandidate(reference);
  }
  lookAtSpot(q);
  placeLostMarker();
}

/** The step turn k of Lost?'s turns belongs to, and which of the step's turns it is. */
function lostTurnStep(l: Lost, k: number): [Guide, number] {
  for (const g of l.steps) {
    const off = g.start - l.start;
    if (k < off + g.step.turns.length) return [g, k - off];
  }
  const g = l.steps[l.steps.length - 1];
  return [g, k - (g.start - l.start)];
}

/** Lost?'s turns of the view to each spot asked about: the slowest turn speed (the speed slider's slow end). */
const LOST_VIEW_MS_PER_QUARTER = 1600;
/** Where a side is as the puzzle is held, in DIRS order (`heldSide`). */
const LOST_SIDES = ["Over on the right side", "Over on the left side", "Up on the top", "Down on the bottom", "On the side facing you", "Around on the back"];
/**
 * Where a face is, for a puzzle whose sides are named by their own color (a Pyraminx face),
 * which may show no sticker of that color yet: "On the face toward you".
 */
const LOST_FACE_PLACES = ["On the face on the right", "On the face on the left", "On the face on top", "On the face on the bottom", "On the face toward you", "On the face around on the back"];

/** The closest colored landmark to the mark in the view used for this question. */
function lostCenterLandmark(q: Question, view: any): string {
  const known = lostKnown();
  const solids = placedFacesIn(app.current);
  const eye = eyeFrom(view);
  const visibleStickers = (slot: number) => solids[slot].filter((face) =>
    face.sticker && placedFaceView(slot, face, eye, 0.1, solids) > 0);
  const project = (point: Vec3) => {
    const screen = new THREE.Vector3(...point).applyQuaternion(view).add(pivot.position).project(camera);
    return [screen.x * camera.aspect, screen.y];
  };
  const face = q.kind === "color" ? questionFace(app.current, q) : undefined;
  const mark = face === undefined ? undefined : solids[q.slot][face];
  if (mark && placedFaceView(q.slot, mark, eye, 0.1, solids) <= 0) return "";
  const visible = mark ? [mark] : visibleStickers(q.slot);
  if (!visible.length) return "";
  const spot = project(centroid(visible.map((f) => f.center)));

  let best: { name: string; dx: number; dy: number; distance: number } | null = null;
  for (let landmarkIndex = 0; landmarkIndex < P.landmarkDirs.length; landmarkIndex++) {
    const center = P.landmark(app.current, landmarkIndex);
    if (!center || center.slot === q.slot || known.get(center.piece.id)?.size !== center.colors.length) continue;
    const faces = visibleStickers(center.slot);
    if (!faces.length) continue;
    const [x, y] = project(centroid(faces.map((f) => f.center)));
    const dx = spot[0] - x, dy = spot[1] - y;
    const distance = dx * dx + dy * dy;
    if (!best || distance < best.distance) {
      best = { name: center.colors.map((c) => COLOR_NAME[c]).join(" and "), dx, dy, distance };
    }
  }
  if (!best) return "";
  const { dx, dy, name } = best;
  const horizontal = Math.abs(dx), vertical = Math.abs(dy);
  const sideways = dx < 0 ? "to the left of" : "to the right of";
  const height = dy < 0 ? "below" : "above";
  const where = Math.max(horizontal, vertical) < 0.03 ? "near"
    : horizontal < 0.65 * vertical ? height
    : vertical < 0.65 * horizontal ? sideways
    : `${height} and ${sideways}`;
  return `${where} the ${name} ${P.landmarkNoun}`;
}

function lostQuestionWords(q: Question): string {
  if (q.kind === "shape" || P.landmarkColors === "two-color" && q.kind === "color") {
    const piece = P.pieces[app.current.occ[q.slot]];
    const name = piece?.kind === "center" ? pieceStickerColors(piece).map((c) => COLOR_NAME[c]).sort().join(" and ") : "";
    const landmark = name ? "" : lostCenterLandmark(q, tween?.to ?? pivot.quaternion);
    if (q.kind === "shape") {
      if (name) return `Which picture shows how the ${name} ${P.landmarkNoun} sits on your puzzle?`;
      const ask = "Which picture shows how the marked piece sits on your puzzle?";
      return landmark ? `In this view, the halo is ${landmark}. ${ask}` : ask;
    }
    if (name) return `On your ${name} ${P.landmarkNoun}, what color is the sticker shown in the ring?`;
    const ask = "What color is the sticker at the circled spot on your puzzle?";
    return landmark ? `In this view, the ring is ${landmark}. ${ask}` : ask;
  }
  const side = questionSide(P, q);
  const ask = q.kind === "color" ? "what color is the sticker shown in the ring?" : "is there a piece here?";
  // Where the landmark is the side itself, its color may show nowhere yet: the side is named only by where it is.
  if (P.landmarkNoun === "face") return `Look at your puzzle, not the screen. ${LOST_FACE_PLACES[heldSide(P, side, shownOver)]}, ${ask}`;
  const colors = sideCenterColors(app.current, side);
  const name = colors.map((c) => COLOR_NAME[c]).join(" and ");
  if (!name) return `Look at your puzzle, not the screen. ${ask[0].toUpperCase()}${ask.slice(1)}`;
  const article = colors.length > 1 ? "the" : "a";
  return `Look at your puzzle, not the screen. ${LOST_SIDES[heldSide(P, side, shownOver)]}, the one with ${article} ${name} ${P.landmarkNoun}, ${ask}`;
}

/** What a candidate's slip was, in words. */
function slipWords(c: Candidate): string {
  const l = lost!;
  if (c.slip === "none") {
    const [step, at] = lostTurnStep(l, c.made.length - 1);
    return at === step.step.turns.length - 1 ? "Your puzzle is where the step leaves it: no slip." : `Your puzzle is where turn ${at + 1} of step ${step.index} leaves it: no slip.`;
  }
  // Which step and which of its turns.
  const [step, at] = lostTurnStep(l, c.at);
  const puzzle = l.from.puzzle;
  // Each turn is named as the puzzle was held then (a Pyraminx may be held vertex down), as the person made the turns.
  const held = (k: number) => overBefore(puzzle, l.all, l.from.over, k, c);
  const want = turnName(l.all[c.at], puzzle, held(c.at));
  const which = `Turn ${at + 1} of step ${step.index}, ${want},`;
  // A last turn other than the one named: say which it was.
  const [lastStep, lastAt] = lostTurnStep(l, c.last);
  const also = c.last === l.last ? "" : ` The last turn you made was turn ${lastAt + 1} of step ${lastStep.index}, ${turnName(l.all[c.last], puzzle, held(c.last))}.`;
  const madeAs = c.as[0];
  if (c.second) {
    const [step2, at2] = lostTurnStep(l, c.second.at);
    const how2 = c.second.slip === "skipped" ? "was left out" : c.second.slip === "twice" ? "was made twice" : `was made as ${turnName(c.second.as[0], puzzle, held(c.second.at))}`;
    const how1 = c.slip === "skipped" ? "was left out" : c.slip === "twice" ? "was made twice" : `was made as ${turnName(madeAs, puzzle, held(c.at))}`;
    return `Two turns went another way: turn ${at + 1} of step ${step.index}, ${want}, ${how1}, and turn ${at2 + 1}${step2 === step ? "" : ` of step ${step2.index}`}, ${turnName(l.all[c.second.at], puzzle, held(c.second.at))}, ${how2}.${also}`;
  }
  switch (c.slip) {
    case "amount":
    case "layer":
    case "face":
      return `${which} was made as ${turnName(madeAs, puzzle, held(c.at))}.${also}`;
    case "skipped":
      return `${which} was left out.${also}`;
    case "twice":
      return `${which} was made twice.${also}`;
  }
}

/** Yes: the turn list takes the turns the person made, and a step that undoes them. */
function acceptLost(c: Candidate) {
  const l = lost!;
  // The step the slip was in: the turns are undone back to where it began.
  const base = c.slip === "none" ? l.steps[0] : lostTurnStep(l, c.at)[0];
  const words = slipWords(c);
  lost = null;
  placeLostMarker();
  setLostLock(false);
  if (c.slip === "none") {
    guide = null;
    guideLine = "";
    if (!c.grip.length) {
      // Nothing to undo, held as the screen is: carry on from the turn the person made last.
      app.history = l.saved.history;
      trail = l.saved.trail;
      jump(l.start + c.made.length);
      setMessage(c.made.length === l.all.length ? "Your puzzle matches the step. Carry on with Next step." : `${words} Carry on from there.`, "ok");
      return render();
    }
    // Only the way the puzzle is held differs.
    trail = l.saved.trail.filter((g) => g.start + g.step.turns.length <= l.start);
    app.history = [...l.saved.history.slice(0, l.start), ...c.made, ...c.grip];
    jump(app.history.length);
    setMessage(`${words} Carry on with Next step.`, "ok");
    return render();
  }
  trail = l.saved.trail.filter((g) => g.start + g.step.turns.length <= base.start);
  const back = wayBack(c, base.start - l.start);
  const at = l.start + c.made.length + c.grip.length;
  if (!back.length) {
    // Nothing to undo (the step's only turn left out): the puzzle is already where the step begins.
    app.history = [...l.saved.history.slice(0, l.start), ...c.made, ...c.grip];
    jump(app.history.length);
    guide = null;
    guideLine = "";
    setMessage(`${words} There is nothing to undo: Next step gives step ${base.index} again.`, "info");
    return render();
  }
  const step = recoverStep(back, base.index, base.from.puzzle, c.state.over);
  app.history = [...l.saved.history.slice(0, l.start), ...c.made, ...c.grip, ...back];
  jump(at);
  // It isn't one of the plan's steps: it stands before the first step of the slip's, which
  // comes again after it, so it counts as one more step, with its own turns.
  guide = {
    step,
    plan: base.plan,
    at: base.at,
    extra: { steps: 1, turns: back.length },
    index: base.index,
    start: at,
    from: app.current.clone(),
    focus: new Set(),
    free: new Set(),
    arrows: [],
  };
  trail.push(guide);
  scrollToStep = true;
  setMessage(words, "info");
  render();
}

/** How many turns, up to the last one named, the interview looks in for two stacked mistakes (about 1,700 candidates, 0.1 s). */
const LOST_TWO_SLIP_TURNS = 14;
/**
 * The same when the last turn isn't known, for each turn of the step it may have been: both
 * slips within this many turns of it (a 29-turn step: about 9,500 candidates, 0.4 s, where
 * 14 gave 44,000 and 2.2 s).
 */
const LOST_TWO_SLIP_UNKNOWN = 6;

/**
 * The turn the person says they made last. They may misremember it, so the candidates take
 * one slip up to it or up to a turn or two either side, and no slip up to any turn of the step.
 */
function setLostLast(l: Lost, k: number) {
  // Not known (-1): any turn of the step may have been the last, the step's own last first.
  const unknown = k < 0;
  if (unknown) k = l.all.length - 1;
  l.last = k;
  l.turns = l.all.slice(0, k + 1);
  const ends = unknown ? [...lostStepTurns(l)].reverse() : [k, k - 1, k + 1, k - 2, k + 2];
  l.cands = endCandidates(l.from, l.all, ends, lostStepTurns(l));
  // Asked from a Back on track step: a slip putting a slip right is two stacked mistakes.
  const g = l.steps[l.steps.length - 1];
  // Within its last LOST_TWO_SLIP_TURNS turns up to the one named, which keeps the interview
  // short; not knowing the last turn, up to each turn of the step, within LOST_TWO_SLIP_UNKNOWN.
  if (g.step.stage === "recover")
    l.cands.push(...twoSlipCandidates(l.from, l.all, g.start - l.start, new Set(l.cands.map((c) => c.state.appearanceKey())), unknown ? lostStepTurns(l) : [k], unknown ? LOST_TWO_SLIP_UNKNOWN : LOST_TWO_SLIP_TURNS));
  l.expected = l.cands[0];
}

/** The turns of the step Lost? was asked from, as indices into its turns. */
function lostStepTurns(l: Lost): number[] {
  const g = l.steps[l.steps.length - 1];
  return g.step.turns.map((_, i) => g.start - l.start + i);
}

/** A Back on track step: the turns that undo a slip, back to where step `index` began. */
/** A Back on track step: `back` written as the puzzle is held where it starts (`over`: turned over). */
function recoverStep(back: Turn[], index: number, puzzle: PuzzleDef, over: boolean): SolveStep {
  return {
    stage: "recover",
    goal: `Undo the turns you made, back to where step ${index} began. Then Next step gives step ${index} again`,
    alg: formatAlg(back, puzzle, over),
    turns: back,
    moved: [],
    free: [],
    parts: [{ name: "turns", turns: back.length }],
    lands: [],
    regrip: "",
  };
}

/** Lost? found no way that fits: it says so, and offers to have the person color the puzzle to match theirs. */
function giveUpLost(why: string) {
  const l = lost!;
  l.phase = "giveup";
  l.why = why;
  l.question = null;
  placeLostMarker();
  render();
}

/**
 * Lost? while the puzzle is edited to match the person's: the interview, set aside. The
 * solve goes on: Continue search looks for the way the edited puzzle was reached (`lostFromEdit`),
 * Cancel puts the turn list and the steps back.
 */
let lostEdit: Lost | null = null;

/** Edit puzzle: Edit puzzle, from the nearest position found, so only what differs needs changing. The solve stays. */
function lostToEdit(c: Candidate | null) {
  const l = lost!;
  lost = null;
  placeLostMarker();
  setLostLock(false);
  if (c) {
    app.history = [...l.saved.history.slice(0, l.start), ...c.made, ...c.grip];
    jump(app.history.length);
  }
  lostEdit = l;
  startEdit();
  $("edit-done").textContent = "Continue search";
  $("edit-cancel").textContent = "Cancel edit";
  render();
}

/** Done in Edit puzzle from Lost?: the person's puzzle is known exactly, so look for the way that gives it. */
function lostFromEdit(l: Lost, target: State) {
  lostEdit = null;
  const hold = holdOf(target);
  const key = target.appearanceKey();
  // Known exactly, every last turn from a few before the one named to the end is cheap to try.
  const ends = [...l.all.keys()].filter((j) => j >= l.last - 6).sort((a, b) => Math.abs(a - l.last) - Math.abs(b - l.last));
  // Held as the edited puzzle is, turned over or not as well (which no appearance shows).
  let found = hold ? heldAs(endCandidates(l.from, l.all, ends, lostStepTurns(l)), hold).find((c) => c.state.appearanceKey() === key && c.state.over === target.over) : undefined;
  // Two stacked mistakes in the step asked from, stopping after any of its turns (the turn
  // named may be wrong, or not known): the first that looks like the puzzle edited.
  const g = l.steps[l.steps.length - 1];
  found ??= findAsHeld(twoSlips(l.from, l.all, g.start - l.start, null, lostStepTurns(l)), target);
  if (found) {
    lost = l;
    return acceptLost(found);
  }
  // No way Lost? knows gives it: solve on from the puzzle as it is.
  trail = [];
  guide = null;
  guideLine = "";
  stopGuide();
  setBase(target, "Edited");
  setMessage("I couldn't find how your puzzle got this way, so the solve starts again from it.", "info");
  nextStep();
}

/** Cancel in Edit puzzle from Lost?: the turn list, the steps and the step shown, as they were. */
function lostEditCancel(l: Lost) {
  lostEdit = null;
  app.history = l.saved.history;
  trail = l.saved.trail;
  guide = l.saved.guide;
  guideLine = l.saved.guideLine;
  jump(l.saved.cursor);
}

/** Turns the 3D view so the spot asked about faces the viewer, tipped a little toward the top and the right, with the puzzle up as it is held. */
function lookAtSpot(q: Question) {
  resetViewZoom();
  if (!holdByCenters(P) && inHeldView(P, q, shownOver)) {
    // Nothing on the puzzle says which face a question means but where it is as held, so
    // a face in view is asked about with the puzzle shown as the person holds it: from the
    // front, a little above and to the right, the same view for every such question.
    const { up, front } = heldAxes();
    const right = new THREE.Vector3().crossVectors(up, front);
    const v = front.multiplyScalar(2).addScaledVector(up, 0.9).addScaledVector(right, 0.35);
    const held = lookFromHeld(v);
    goToView([held.x, held.y, held.z, held.w], LOST_VIEW_MS_PER_QUARTER);
    return;
  }
  const out = questionDirection(P, q);
  const v = new THREE.Vector3(...out).multiplyScalar(2).add(new THREE.Vector3(0.35, 0.45, 0.35));
  if (Math.abs(out[1]) === 1) v.set(out[0] * 2 + 0.3, out[1] * 2, out[2] * 2 + 0.6);
  let q4 = lookFromHeld(v);
  if (q.kind === "shape") {
    q4 = bestPlacementView([q.slot], [], placedFacesIn(app.current), lookFromHeld);
  }
  if (q.kind === "color" && isOffGridQuestion(q)) {
    const index = questionFace(app.current, q);
    if (index !== undefined) {
      const solids = placedFacesIn(app.current);
      if (placedFaceView(q.slot, solids[q.slot][index], eyeFrom(q4), 0.2, solids) < 0) {
        q4 = bestPlacementView([q.slot], [{ slot: q.slot, face: index }], solids, lookFromHeld);
      }
    }
  }
  // As slowly as the slowest turn, so the person can follow which way the puzzle goes.
  goToView([q4.x, q4.y, q4.z, q4.w], LOST_VIEW_MS_PER_QUARTER);
}

/**
 * The mark on the spot asked about: a ring on a face (drawn over everything), or for
 * "Is there a piece here?" the halo's outline around the piece there, or around a glass
 * box in it when it is empty (`lostOutlined`), which the puzzle in front hides as it
 * hides any halo.
 */
const LOST_GHOST_SCALE = 1.4;
function placeLostMarker() {
  if (lostMarker) {
    pivot.remove(lostMarker);
    disposeTree(lostMarker);
    lostMarker = null;
  }
  const q = lost && (lost.phase === "ask" || lostCenterLandmarkIndex(lost) !== null) ? lost.question : null;
  if (!q) return;
  const group = new THREE.Group();
  const p = new THREE.Vector3(...P.slotPos[q.slot]);
  if (q.kind === "color") {
    const n = new THREE.Vector3(...q.normal);
    const index = questionFace(app.current, q);
    const face = index === undefined ? undefined : P.pieces[app.current.occ[q.slot]].faces[index];
    const tilted = isOffGridQuestion(q);
    const shape = tilted && face ? guideFace(q.slot, app.current.ori[q.slot], face) : null;
    const radius = shape && face ? faceRingRadius(face.vertices) : 0.42;
    for (const [w, c] of [[0.075, 0x111111], [0.045, 0xffffff]] as const) {
      const material = new THREE.MeshBasicMaterial({ color: c, depthTest: tilted, depthWrite: false, transparent: true });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, w * radius / 0.42, 10, 48), material);
      ring.renderOrder = 10 + (c === 0xffffff ? 1 : 0);
      group.add(ring);
    }
    if (shape) group.position.set(...shape.point).addScaledVector(n, 0.012);
    else group.position.copy(p.addScaledVector(n, 0.53));
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  } else if (app.current.occ[q.slot] < 0) {
    // An empty spot: the Shape tool's glass box, larger, which the halo then outlines (`lostOutlined`).
    const g = ghostBox();
    g.scale.setScalar(LOST_GHOST_SCALE);
    group.add(g);
    group.position.copy(p);
  }
  group.userData.question = q;
  if (q.kind === "shape" && P.landmarkColors === "two-color" && P.pieces[app.current.occ[q.slot]]?.kind === "center") {
    group.userData.centerSolids = placedFacesIn(app.current);
  }
  lostMarker = group;
  pivot.add(group);
}

let lostLandmarkView = "";

function lostSwatches(colors: readonly Color[]) {
  return colors.map((color) => `<i aria-hidden="true" style="background:${colorCss(color)}"></i>`).join("");
}

/** Labels the marked center without guessing how its two stickers sit. */
function drawLostCenterLabel(canvas: HTMLCanvasElement) {
  const label = $("lost-center-label");
  const q = lost?.question;
  const solids: PlacedFace[][] | undefined = lostMarker?.userData.centerSolids;
  if (!q || !solids) return void (label.hidden = true);
  const piece = P.pieces[app.current.occ[q.slot]];
  const colors = pieceStickerColors(piece);
  if (lostKnown().get(piece.id)?.size === colors.length) return void (label.hidden = true);
  const eye = eyeFrom(pivot.quaternion);
  const faces = solids[q.slot].filter((face) => face.sticker && placedFaceView(q.slot, face, eye, 0.1, solids) > 0);
  if (!faces.length) return void (label.hidden = true);
  const [x, y] = toScreen(canvas, new THREE.Vector3(...centroid(faces.map((face) => face.center))));
  setHtml(label, lostSwatches(colors));
  label.style.left = `${Math.max(24, Math.min(canvas.clientWidth - 24, x))}px`;
  label.style.top = `${Math.max(40, Math.min(canvas.clientHeight, y))}px`;
  label.hidden = false;
}

/** Keep the landmark tied to the view once the person has finished moving it. */
function updateLostLandmark(view: string) {
  if (P.landmarkColors !== "two-color" || lost?.phase !== "ask" || !lost.question ||
      tween || drawingPointers.size || lostLandmarkView === view) return;
  lostLandmarkView = view;
  setText($("lost-q"), lostQuestionWords(lost.question));
}

/** The interview in the Solve panel: the question and an answer button for each answer some candidate gives. */
let lostKey = "";
function renderLost() {
  const box = $("lost-box");
  box.hidden = !lost;
  if (!lost) return void (lostKey = "");
  const l = lost;
  ($("lost-undo") as HTMLButtonElement).disabled = !l.undo.length;
  const key = `${l.phase}|${l.up}|${l.over}|${l.asked}|${l.cands.length}|${l.why}|${l.question?.kind}`;
  if (key === lostKey) return;
  lostKey = key;
  lostLandmarkView = "";
  let text = "";
  let answers: string[] = [];
  const paired = P.landmarkColors === "two-color";
  const centerLandmarkIndex = lostCenterLandmarkIndex(l);
  const centerPictures = centerLandmarkIndex !== null && l.question ? lostCenterChoices(l.question.slot) : null;
  if (l.phase === "last") {
    const g = l.steps[l.steps.length - 1];
    text = `Let's find where your puzzle went another way. Which turn of step ${g.index} did you make last? If you made them all, it's the last one.`;
    const off = g.start - l.start;
    answers = [...g.step.turns.map((_, k) => `t:${off + k}`), "unknown"];
  } else if (l.phase === "orient") {
    const intro = l.steps[l.steps.length - 1].step.turns.length > 1 ? "" : "Let's find where your puzzle went another way. ";
    text = `${intro}${P.turnedOver!.lostQuestion.question}`;
    answers = ["held", "over"];
  } else if (l.phase === "up") {
    const intro = l.steps[l.steps.length - 1].step.turns.length > 1 ? "" : "Let's find where your puzzle went another way. ";
    text = `${intro}Hold your puzzle as you have been, without turning anything. Which ${P.landmarkNoun}${paired ? "" : " color"} ${heldGrip().directions[0].question}?`;
    answers = centerChoices(P);
  } else if (l.phase === "front") {
    text = `Which ${P.landmarkNoun}${paired ? "" : " color"} ${heldGrip().directions[1].question}?`;
    answers = centerChoices(P, l.up);
  } else if (centerPictures && l.question) {
    const name = (centerLandmarkIndex === P.grips[0].directions[0].direction ? l.up : l.front)!.split("").map((color) => COLOR_NAME[color as Color]).join(" and ");
    const side = centerLandmarkIndex === P.grips[0].directions[0].direction ? heldGrip().directions[0].position : heldGrip().directions[1].position;
    text = `Keep holding your puzzle the same way. Which picture matches how the ${name} ${P.landmarkNoun} sits ${side}?`;
    answers = [...centerPictures.keys()];
  } else if (l.phase === "ask") {
    const q = l.question!;
    text = lostQuestionWords(q);
    const options = answersTo(l.cands, q);
    const tilted = isTiltedQuestion(P, q);
    answers = [
      ...options.filter((a) => !tilted || a !== "black"),
      ...(tilted ? ["different-shape"] : []),
      ...(q.kind === "filled" ? [] : [...(canBeEmpty(P, q.slot) ? ["empty"] : []), "none"]),
    ];
  } else if (l.phase === "giveup") {
    text = `I can't find how your puzzle got this way. ${l.why} Edit the puzzle on this screen to match yours, then tap Continue search, and I'll look again from there.`;
    answers = ["color"];
  } else {
    text = `${slipWords(l.cands[0])} Does your puzzle look like this one now?`;
    answers = ["yes", "no"];
  }
  setText($("lost-q"), text);
  setText($("lost-count"), l.phase === "ask" ? `Question ${l.asked + 1}` : l.phase === "giveup" ? "Not found" : "");
  const question = l.question;
  const shapes: ReadonlyMap<string, { id: number; ori: number }> | null =
    centerPictures ?? (question?.kind === "shape" && l.phase === "ask" ? shapeChoices(l.cands, question.slot) : null);
  const tilted = isTiltedQuestion(P, question);
  const twoChoices = answers.filter((a) => a !== "different-shape").length === 3;
  $("lost-opts").classList.toggle("lost-shapes", !!shapes);
  setHtml($("lost-opts"), answers
    .map((a, i) => {
      const shape = shapes?.get(a);
      if (shape) return `<button class="placement-card lost-shape" type="button" data-lost="${a}"
        data-piece="${shape.id}" data-orientation="${shape.ori}" aria-label="${centerPictures ? "Orientation" : "Shape"} ${i + 1} of ${shapes!.size}">
        <canvas width="160" height="120" aria-hidden="true"></canvas></button>`;
      if (a.startsWith("t:")) {
        const k = Number(a.slice(2));
        return `<button class="btn small lost-text lost-turn${k === l.all.length - 1 ? " primary" : ""}" data-lost="${a}">${turnName(l.all[k], l.from.puzzle, overBefore(l.from.puzzle, l.all, l.from.over, k))}</button>`;
      }
      if (a === "unknown") return `<span class="lost-break"></span><button class="btn small lost-text" data-lost="unknown">I don't know</button>`;
      if (a === "empty") return `<button class="btn small lost-text" data-lost="empty">No piece here</button>`;
      if (a === "different-shape") return `<button class="btn small lost-text" data-lost="different-shape">Different shape</button>`;
      if (a === "none") return `<button class="btn small lost-text" data-lost="none">${(shapes || tilted) && twoChoices ? "Neither one" : "None of these"}</button>`;
      if (a === "color") return `<button class="btn small lost-text primary" data-lost="color">Edit puzzle</button>`;
      if (paired && (l.phase === "up" || l.phase === "front")) {
        const colors = [...a] as Color[];
        const name = colors.map((c) => COLOR_NAME[c]).join(" and ");
        return `<button class="lost-swatch" data-lost="${a}">${lostSwatches(colors)}${name[0].toUpperCase()}${name.slice(1)}</button>`;
      }
      if (a in COLORS) return `<button class="lost-swatch" data-lost="${a}" aria-label="${LOST_ANSWER_NAME[a as Answer]}"><i style="background:${colorCss(a as Color)}"></i>${LOST_ANSWER_NAME[a as Answer]}</button>`;
      if (a === "black") return `<button class="lost-swatch" data-lost="black" aria-label="No sticker"><i class="bare"></i>No sticker</button>`;
      if (l.phase === "orient") return `<button class="btn small lost-text" data-lost="${a}">${P.turnedOver!.lostQuestion[a as "held" | "over"]}</button>`;
      const label = l.phase === "confirm" ? (a === "yes" ? "Yes" : "No") : LOST_ANSWER_NAME[a as Answer];
      return `<button class="btn small lost-text${l.phase === "confirm" && a === "yes" ? " primary" : ""}" data-lost="${a}">${label}</button>`;
    })
    .join(""));
  if (shapes) thumbnailView = "";
}

/**
 * Which pieces a step colors and which it grays darker, by what its turns do (as the
 * puzzle is held before it, the regrip undone), so the colors picture what the turns do.
 * Colored: each piece the step is for that it moves or turns, with the extension
 * pieces that move with it as a unit. Darker gray: every other piece it moves or
 * turns, left for later steps. Everything it leaves as it was is the lighter gray, even a
 * piece the step is for (one not yet where it belongs, left for a later step).
 */
function stepColors(st: State, step: SolveStep): { focus: Set<number>; free: Set<number> } {
  const after = st.clone();
  applyTurns(after, step.turns);
  applyTurns(after, invertTurns(parseAlg(step.regrip, st.puzzle, st.over), st.puzzle));
  const changed = (s: number) => st.occ[s] >= 0 && (after.occ[s] !== st.occ[s] || after.ori[s] !== st.ori[s]);
  const focus = new Set(step.moved.filter(([from]) => changed(from)).flatMap(([from]) => [from, ...attached(st, from)]).map((s) => st.occ[s]));
  // Reference pieces keep their colors even when they stay in place.
  for (const id of step.referencePieces ?? []) focus.add(id);
  for (let landmarkIndex = 0; landmarkIndex < st.puzzle.landmarkDirs.length; landmarkIndex++) {
    const center = st.puzzle.landmark(st, landmarkIndex);
    if (center?.colors.some((color) => step.referenceCenters?.includes(color))) focus.add(center.piece.id);
  }
  const free = new Set([...Array(P.numSlots).keys()].filter(changed).map((s) => st.occ[s]).filter((id) => !focus.has(id)));
  return { focus, free };
}

/** Whether the guide's step is still in the turn list where it was put, starting from the position it was worked out for. */
/** A step of a solve is shown with turns of it still to make: the puzzle on the screen isn't turned by hand then. */
function stepUnderway(): boolean {
  const g = guide;
  return !!(solving && g && app.cursor >= g.start && app.cursor < g.start + g.step.turns.length && guideHolds(g));
}

function guideHolds(g: Guide): boolean {
  const there = app.history.slice(g.start, g.start + g.step.turns.length);
  if (there.length !== g.step.turns.length || !there.every((t, i) => turnName(t, app.base.puzzle) === turnName(g.step.turns[i], g.from.puzzle))) return false;
  const st = app.base.clone();
  for (let i = 0; i < g.start; i++) applyTurn(st, app.history[i]);
  return st.equals(g.from);
}

function clearGuide() {
  requestDraw();
  guide = null;
  drawGuide();
}

/** Stop, or closing the disclosure: drops the shown step's grays, arrows and line. The turn list keeps its turns and its step boxes. */
function stopGuide() {
  if (!solving && !guide && !guideLine) return;
  stopWorking();
  planner.stop();
  restoring = null;
  solving = false;
  activeSolve = null;
  solveStartedAt = solveEndedAt = null;
  clearGuide();
  guideLine = "";
  render();
}

/** Show: turns the 3D view to where the shown step's paths begin and end. */
function guideFaces(g: Guide): GuideFace[] {
  if (g.arrows.length) return g.arrows.flatMap((p) => [p.startFace, p.endFace]);
  return [...g.focus].flatMap((id) => {
    const slot = app.current.occ.indexOf(id);
    if (slot < 0) return [];
    return P.pieces[id].faces.flatMap((face) => face.sticker ? [guideFace(slot, app.current.ori[slot], face)] : []);
  });
}

function showGuide() {
  resetViewZoom();
  requestDraw();
  if (!guide) return;
  if (app.cursor !== guide.start) jump(guide.start);
  const best = guideView(app.current, guideFaces(guide));
  goToView([best.x, best.y, best.z, best.w]);
}
/** The view Show step turns to, for the step shown at its start (null otherwise); Show step is grayed out once the view is there. */
let showTarget: any = null;
let showTargetKey = "";
function updateShowTarget() {
  const g = guide;
  const key = g && app.cursor === g.start && !plainStep(g.step) ? `${g.start}|${encodeState(app.current)}` : "";
  if (key === showTargetKey) return;
  showTargetKey = key;
  showTarget = key ? guideView(app.current, guideFaces(g!)) : null;
}
/**
 * Once the view shows the step, Show step becomes Home, so the two views are a tap apart.
 * (If the step's view is Home itself, there is nowhere else to go: it is grayed out.)
 */
function updateShowButton() {
  const btn = $("guide-show") as HTMLButtonElement;
  const there = showStepIdle();
  const homeIsIt = !!showTarget && Math.abs(showTarget.dot(new THREE.Quaternion(...heldView(P.views.home)))) > 0.9999;
  const label = there && !homeIsIt ? "Home" : "Show step";
  if (btn.textContent !== label) btn.textContent = label;
  btn.title = label === "Home" ? "Rotate the view back to Home" : "Rotate the view to where this step's paths begin and end";
  btn.disabled = !guide || plainStep(guide.step) || app.cursor !== guide.start || (there && homeIsIt);
}
function showStepIdle(): boolean {
  if (!showTarget || camera.zoom !== 1) return false;
  const q = tween ? tween.to : pivot.quaternion;
  return Math.abs(q.dot(showTarget)) > 0.9999;
}

/**
 * Moves the x and z letters so their ink, not their line box, sits at the middle of the
 * button, where the axis line and the ring are drawn. A lowercase letter's ink sits below
 * its line box's middle by an amount that depends on the font, so it is measured from the
 * font the button is drawn in.
 */
/** How far below the middle of its line box a letter's ink's middle is, in el's font (0 where the font's metrics aren't known). */
function inkDrop(el: HTMLElement, letter: string): number {
  if (!letter) return 0;
  const g = document.createElement("canvas").getContext("2d");
  if (!g) return 0;
  const cs = getComputedStyle(el);
  g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const t = g.measureText(letter);
  if (!t.fontBoundingBoxAscent) return 0;
  return (t.fontBoundingBoxAscent - t.fontBoundingBoxDescent) / 2 - (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
}

function centerAxisLetters() {
  for (const b of document.querySelectorAll<HTMLElement>('.mv[data-axis="0"], .mv[data-axis="2"]')) {
    const low = inkDrop(b, b.dataset.move ?? "");
    b.style.paddingBottom = low > 0 ? `${(2 * low).toFixed(2)}px` : "";
    b.style.paddingTop = low < 0 ? `${(-2 * low).toFixed(2)}px` : "";
  }
}

/** The solve's steps so far, newest at the top, with the running count of turns. */
let stepsKey = "";
function renderSteps() {
  const list = $("steps-list");
  const turns = trail.reduce((n, g) => n + g.step.turns.length, 0);
  // "5 / 17 steps, 30 / 122 total turns": the newest step's number of all the steps the solver
  // planned then, and the turns so far of those the steps so far and the planned rest add up to.
  // Until the plan is done, the totals aren't known: "5 / … steps, 30 / … total turns. Planning: Yellow corners…".
  const last = trail[trail.length - 1];
  const rest = last && guideRest(last);
  const planning = last ? planningText(last) : "";
  const head = !last
    ? "No steps yet"
    : rest
      ? `${last.index} / ${last.index + rest.after} steps, ${turns} / ${turns - last.step.turns.length + rest.planned} total turns`
      : `${last.index} / … steps, ${turns} / … total turns${planning ? `. ${planning}` : ""}`;
  const key = head + "|" + trail.map((g) => `${g.start}:${g === guide}:${app.cursor >= g.start + g.step.turns.length}`).join();
  if (key === stepsKey) return;
  const grew = trail.length > list.children.length && list.children.length > 0;
  stepsKey = key;
  setText($("steps-head"), head);
  // Where each row was, so the older ones can slide down from there to make room for a new one.
  const before = new Map([...list.querySelectorAll<HTMLElement>(".step-row")].map((r) => [r.dataset.step, r.getBoundingClientRect().top]));
  setHtml(list, [...trail]
    .reverse()
    .map((g) => {
      const done = app.cursor >= g.start + g.step.turns.length;
      const n = g.step.turns.length;
      return `<li><button class="step-row ${g === guide ? "on" : ""}" data-step="${g.start}" title="Go to the start of this step"><span>${g.index}. ${stageName(g.step)}${done ? " ✓" : ""}</span><span class="n">${n} ${n === 1 ? "turn" : "turns"}</span></button><button class="btn small step-save" data-step-save="${g.start}" title="Save this step as an algorithm">Save…</button></li>`;
    })
    .join(""));
  if (!grew || reduceMotion) return;
  for (const li of list.children as HTMLCollectionOf<HTMLElement>) {
    const row = li.querySelector<HTMLElement>(".step-row")!;
    const was = before.get(row.dataset.step);
    const dy = was === undefined ? null : was - row.getBoundingClientRect().top;
    li.style.transition = "none";
    if (dy === null) {
      li.style.opacity = "0";
      li.style.transform = "translateY(-12px)";
    } else li.style.transform = `translateY(${dy}px)`;
    li.getBoundingClientRect();
    li.style.transition = "transform 0.28s ease, opacity 0.28s ease";
    li.style.transform = "";
    li.style.opacity = "";
  }
}

/** Step start, or a step's tag in the turn list: shows that step again, at the position it starts from. */
function goToStep(g: Guide | undefined) {
  if (!g || edit) return;
  guide = g;
  scrollToStep = true; // the turn list slides there, so it shows where in the turns the step is
  jump(g.start);
}

const PART_TITLE = { regrip: "Regrip: rotate the whole puzzle", setup: "Setup", algorithm: "Standard algorithm", cycle: "The cycle", undo: "The setup, undone", turns: "" };

/** The turn list's chips, with each step the guide put there in a box behind a tag that goes to its start. */
function turnListHtml(): string {
  const puzzle = app.base.puzzle;
  // The turns of one gesture (U Uv' for a Pyraminx's bottom layer) touch, and are current together.
  const curStart = app.cursor > 0 ? groupStart(app.history, app.cursor) : app.cursor;
  const names = heldNames(app.history, puzzle, app.base.over);
  const chip = (t: Turn, i: number) => {
    const join = [joined(app.history[i + 1]) ? "join-next" : "", joined(t) ? "join-prev" : ""].join(" ");
    return `<button class="tok ${i < app.cursor ? "done" : ""} ${i >= curStart && i < app.cursor ? "cur" : ""} ${join}" data-jump="${i + 1}">${names[i]}</button>`;
  };
  let out = "";
  for (let i = 0; i < app.history.length; ) {
    const g = trail.find((x) => x.start === i);
    if (!g) {
      out += chip(app.history[i], i++);
      continue;
    }
    out += `<span class="step-box ${g === guide ? "on" : ""}"><button class="step-tag" data-step="${i}" title="Go to the start of this step">${g.index}. ${stageName(g.step)}</button>`;
    // A cycle step's parts are told apart: the setup, the cycle, and the setup undone.
    for (const part of g.step.parts) for (let k = 0; k < part.turns; k++, i++) out += chip(app.history[i], i).replace('class="tok ', `title="${PART_TITLE[part.name]}" class="tok part-${part.name} `);
    out += "</span>";
  }
  return out;
}

/**
 * During a solve, a row of big buttons under the playback strip, for following a step a
 * turn at a time on a puzzle in hand: ◀₁ backs up one turn, and the wide one makes the next
 * turn, written large on it ("R'"), and then waits, so a puzzle that jams never falls
 * behind. While turns play it pauses them (as a tap on the 3D view does), and while they
 * are paused it goes on; once the turns have all played it loads the next step.
 */
function updateSolveBar(showNext: boolean, solvedNow: boolean) {
  const bar = $("solve-bar");
  bar.hidden = !solving || !!lost || !!edit;
  if (bar.hidden) return;
  const next = $("big-next") as HTMLButtonElement, back = $("big-back") as HTMLButtonElement;
  back.disabled = app.cursor === 0 || shuffling;
  const busy = playing || pausedAt !== null;
  let kind: string, label: string, nextTurn = "";
  if (busy && pausedAt !== null) [kind, label] = ["resume", `<span class="big-icon">▶</span><span class="big-word">Go on</span>`];
  else if (busy) [kind, label] = ["pause", `<span class="big-icon">❚❚</span><span class="big-word">Pause</span>`];
  else if (app.cursor < app.history.length) {
    nextTurn = heldNames(app.history, app.base.puzzle, app.base.over)[app.cursor];
    [kind, label] = bigHeld
      ? ["turn", `<span class="big-icon">▶</span><span class="big-word">Play step</span>`]
      : ["turn", `<span class="big-icon">▶<sub>1</sub></span><span class="big-turn">${nextTurn}</span>`];
  } else if (solveFinished()) [kind, label] = ["solved", `<span class="big-icon">✓</span><span class="big-word">Solved</span>`];
  else [kind, label] = ["step", `<span class="big-word">${working ? "Working…" : "Next step"}</span>`];
  if (next.dataset.kind !== kind || next.innerHTML !== label) {
    next.dataset.kind = kind;
    next.innerHTML = label;
  }
  next.classList.toggle("held", kind === "turn" && bigHeld);
  next.setAttribute("aria-label", kind === "turn" ? (bigHeld ? "Play the rest of the step" : `Next turn, ${nextTurn}`) : kind === "step" ? "Next step" : kind === "solved" ? "Solved: show the solve's summary" : kind === "pause" ? "Pause" : "Go on");
  next.disabled = shuffling || (kind === "step" && (!!working || !showNext || solvedNow));
}

/**
 * Where the big buttons sit: on a phone, in the playback dock, under the strip; on a wide
 * screen (an iPad), straight under the 3D view and larger, as near the puzzle as they can be
 * without covering it (over the view they would hide the step's paths).
 */
function placeSolveBar() {
  const bar = $("solve-bar"), stage = document.querySelector(".stage")!;
  if (WIDE.matches) {
    if (bar.previousElementSibling !== stage) stage.after(bar);
  } else if (bar.parentElement !== $("dock")) $("dock").insertBefore(bar, $("dock").querySelector(".speed"));
  bar.classList.toggle("by-view", WIDE.matches);
}

/**
 * Held (as long as a turn button takes to flip, `LONG_PRESS_MS`) while it would make the next
 * turn, the big button flips to Play step, and a release over it plays the rest of the step's
 * turns at once, rather than one a tap. Sliding off before releasing does nothing.
 */
let bigHeld = false;
/** The end of the turns of the step the cursor is in: the shown step's, else the one in the turn list holding the cursor. */
function stepEndAt(cursor: number) {
  const holding = [guide, ...trail].find((g) => g && g.start <= cursor && cursor < g.start + g.step.turns.length);
  return holding ? holding.start + holding.step.turns.length : app.history.length;
}
function bindBigNext() {
  const b = $("big-next") as HTMLButtonElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: number | null = null;
  let downAt = 0;
  let swallowClick = false;
  const release = () => {
    clearTimeout(timer);
    active = null;
    if (bigHeld) {
      bigHeld = false;
      render();
    }
  };
  b.addEventListener("pointerdown", (e) => {
    swallowClick = false;
    if ((e.pointerType === "mouse" && e.button !== 0) || b.dataset.kind !== "turn" || b.disabled) return;
    // Touch pointers are captured by default; release so sliding off is noticed.
    if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
    active = e.pointerId;
    downAt = e.timeStamp;
    timer = setTimeout(() => {
      bigHeld = true;
      render();
    }, LONG_PRESS_MS);
  });
  b.addEventListener("pointerup", (e) => {
    if (e.pointerId !== active) return;
    // Timed by the events, so a press held long enough counts even if the timer ran late.
    const held = bigHeld || e.timeStamp - downAt >= LONG_PRESS_MS;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("button") === b;
    release();
    if (!held) return;
    swallowClick = true;
    if (over && app.cursor < app.history.length) playToEnd(stepEndAt(app.cursor));
  });
  // Sliding off cancels the press, even if the finger comes back before it lifts: the click
  // the browser still sends then makes no turn.
  const cancel = (e: PointerEvent) => {
    if (e.pointerId !== active) return;
    swallowClick = true;
    release();
  };
  b.addEventListener("pointerleave", cancel);
  b.addEventListener("pointercancel", cancel);
  b.addEventListener("contextmenu", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    if (swallowClick) swallowClick = false;
    else bigNext();
  });
}

/** The big wide button under the strip during a solve (updateSolveBar says what it does now). */
function bigNext() {
  const kind = $("big-next").dataset.kind;
  if (kind === "resume") resumePlayback();
  else if (kind === "pause") pausePlayback();
  else if (kind === "turn") step(1);
  else if (kind === "step") nextStep();
  else if (kind === "solved") showTab("solve");
}

/** Drops the guide when its turns are gone from the list, redraws its grays and arrows, and writes its line. */
function refreshGuide() {
  trail = trail.filter(guideHolds);
  if (working && !app.current.equals(working)) dropWorking();
  if (guide && !trail.includes(guide)) {
    guide = null;
    guideLine = "";
  }
  drawGuide();
  const answers = getSolveAnswers(P);
  for (const b of $("guide-questions").querySelectorAll<HTMLButtonElement>("[data-guide-question]")) {
    const selected = answers[b.dataset.guideQuestion!] === b.dataset.guideAnswer;
    b.classList.toggle("sel", selected);
    b.setAttribute("aria-pressed", String(selected));
  }
  $("guide-colors").classList.toggle("sel", guideFullColor);
  $("guide-colors").setAttribute("aria-pressed", String(guideFullColor));
  ($("guide-stop") as HTMLButtonElement).disabled = !solving;
  $("guide").classList.toggle("solving", solving);
  setText($("next-step"), working ? "Working…" : solving ? "Next step" : "Start solving");
  for (const id of ["next-step", "strip-next"]) $(id).classList.toggle("working", !!working);
  // In the playback strip, once a solve's turns have all played, ▶ gives way to Next step.
  const atEnd = app.cursor >= app.history.length;
  const solvedNow = nothingToSolve();
  const showNext = solving && atEnd && !playing && !shuffling && guideLine !== SOLVED_LINE && !solvedNow;
  // Next step loads the step after the one played; with a step's turns still to play, play
  // them first. Turns after the cursor that no loaded step holds (a restored solve whose
  // steps the solver no longer plans) don't count: Next step replaces them.
  // Not during a shuffle either: a step loaded partway through one would cut it short.
  const stepTurnsLeft = trail.some((g) => guideHolds(g) && g.start + g.step.turns.length > app.cursor);
  ($("next-step") as HTMLButtonElement).disabled = !!working || shuffling || solvedNow || (solving && !atEnd && stepTurnsLeft);
  ($("strip-next") as HTMLButtonElement).disabled = !!working;
  $("strip-next").hidden = !showNext;
  $("last").hidden = showNext;
  updateSolveBar(showNext, solvedNow);
  // At the step's start the button plays the step; anywhere else it goes back to the start.
  const atStepStart = !!guide && app.cursor === guide.start;
  setText($("guide-start"), atStepStart ? "Play step" : "Step start");
  $("guide-start").classList.toggle("primary", atStepStart); // the next thing to press
  $("guide-start").title = atStepStart ? "Play this step's turns" : "Go back to where this step begins";
  ($("guide-start") as HTMLButtonElement).disabled = !guide || (atStepStart && playing);
  // The paths show only before the step's first turn, so Show step applies only there.
  updateShowTarget();
  ($("guide-show") as HTMLButtonElement).disabled = !guide || plainStep(guide.step) || app.cursor !== guide.start;
  $("lost").hidden = METHODS.get(P)?.supportsLost === false;
  ($("lost") as HTMLButtonElement).disabled = !lostStep() || playing || shuffling;
  renderLost();
  updateShowButton();
  renderSteps();
  const line = $("guide-line");
  line.textContent = "";
  const instructions = $("guide-instructions");
  instructions.hidden = true;
  // Finished: a card says so, with the solve's numbers, in the place of the step's line.
  const finished = solveFinished();
  $("solve-done").hidden = !finished;
  $("guide-stop").hidden = finished; // Done does what it does
  line.hidden = finished;
  if (finished) {
    setText($("solve-stats"), solveStats());
    if (!celebrated) {
      celebrated = true;
      celebrate();
    }
  }
  if (finished) {
    /* the card says it all */
  } else if (guide) {
    const { step, index } = guide;
    const rest = guideRest(guide);
    const of = rest ? ` of ${index + rest.after}` : planningText(guide) ? " of …" : "";
    const head = document.createElement("strong");
    head.textContent = `Step ${index}${of} — ${stageName(step)}: `;
    const alg = document.createElement("span");
    alg.className = "known-alg";
    alg.textContent = step.alg;
    const setup = step.parts.find((part) => part.name === "setup");
    if (setup && step.parts.some((part) => part.name === "cycle")) {
      instructions.textContent = "Use the setup turns to position the highlighted pieces. Do the 3-cycle, then undo the setup.";
      instructions.hidden = false;
    }
    // Two parts: how far along, the stage and what the step does; then its turns.
    line.append(head, `${step.goal}. `, document.createElement("br"), Object.assign(document.createElement("b"), { textContent: "Turns:" }), " ", alg);
  } else line.textContent = guideLine;
}

/**
 * Stickers whose colors Lost? has been told, keyed by piece and its face.
 */
function lostKnown() {
  const out = new Map<number, Map<number, Color>>();
  const l = lost;
  if (!l) return out;
  const st = app.current;
  const put = (piece: number, face: number, color: Color) => {
    let faces = out.get(piece);
    if (!faces) out.set(piece, faces = new Map());
    faces.set(face, color);
  };
  for (const [landmarkIndex, label, orientation] of [[P.grips[0].directions[0].direction, l.up, l.upOrientation], [P.grips[0].directions[1].direction, l.front, l.frontOrientation]] as const) {
    if (!label || l.orientCenters && orientation === null) continue;
    const center = st.puzzle.landmark(st, landmarkIndex);
    if (!center || l.orientCenters && st.ori[center.slot] !== orientation) continue;
    const order = [...label] as Color[];
    center.piece.faces.forEach(({ sticker }, face) => {
      if (sticker) put(center.piece.id, face, order[center.colors.indexOf(sticker.color)]);
    });
  }
  for (const { slot, id, ori } of l.centers) {
    if (st.occ[slot] !== id || st.ori[slot] !== ori) continue;
    P.pieces[id].faces.forEach(({ sticker }, face) => {
      if (sticker) put(id, face, sticker.color);
    });
  }
  for (const { question, color } of l.known) {
    const face = questionFace(st, question);
    const id = st.occ[question.slot];
    if (face !== undefined && P.pieces[id].faces[face].sticker) put(id, face, color);
  }
  return out;
}

function drawGuide() {
  if (!grayMaterial) return;
  const g = guide;
  // During a turn the cursor is already past it; the grays go by the position the turn started from.
  const at = anim ? app.cursor + (anim.forward ? -1 : 1) : app.cursor;
  // A hold step only turns the whole puzzle, and the center colors are what it goes by: no grays.
  const within = !lost && !!g && !plainStep(g.step) && at >= g.start && at < g.start + g.step.turns.length;
  // While Lost? asks about the person's puzzle, the screen's is gray, so it can't be read for theirs.
  const grayAll = !!lost && lost.phase !== "confirm";
  const known = grayAll ? lostKnown() : null;
  const key = known ? `lost|${JSON.stringify(Array.from(known, ([id, faces]) => [id, [...faces]]))}` : within ? `${g!.start}/${g!.step.alg}/${guideFullColor}` : "";
  if (guideArrows) guideArrows.visible = !lost && !!g && app.cursor === g.start && !anim && !queue.length;
  if (drawGuide.key === key) return;
  drawGuide.key = key;
  for (const m of guideDimmed) m.material = m.userData.ownMaterial;
  guideDimmed = [];
  clearGlowPaint();
  if (guideArrows) {
    pivot.remove(guideArrows);
    disposeTree(guideArrows);
    guideArrows = null;
  }
  if (within || grayAll) {
    for (const c of P.pieces) {
      if (within && (guideFullColor || g!.focus.has(c.id))) continue;
      const level = within && g!.free.has(c.id) ? 2 : 1;
      c.faces.forEach(({ sticker }, face) => {
        if (!sticker) return;
        const { color, index: d } = sticker;
        // What the person told about their puzzle shows in its color.
        const told = known?.get(c.id)?.get(face);
        if (told && paintMaterial) {
          const look = { sticker: paintMaterial.sticker(told), tile: paintMaterial.tile(told) };
          for (const [mesh, mat] of [[stickerMesh3d[c.id]?.[d], look.sticker], [tileMesh[c.id]?.[d], look.tile]]) {
            if (!mesh) continue;
            mesh.userData.ownMaterial ??= mesh.material;
            mesh.material = mat;
            guideDimmed.push(mesh);
          }
          paintGlowSticker(c.id, d, paintMaterial.glow(told));
          return;
        }
        const gray = grayMaterial!(color, level);
        for (const [mesh, mat] of [[stickerMesh3d[c.id]?.[d], gray.sticker], [tileMesh[c.id]?.[d], gray.tile]]) {
          if (!mesh) continue;
          mesh.userData.ownMaterial ??= mesh.material;
          mesh.material = mat;
          guideDimmed.push(mesh);
        }
        // Only the pieces the step applies to glow.
        paintGlowSticker(c.id, d, noGlow ??= new THREE.MeshBasicMaterial({ visible: false }));
      });
    }
    if (within) {
      guideArrows = makeArrows(g!.arrows, g!.from);
      guideArrows.visible = app.cursor === g!.start && !anim && !queue.length;
      pivot.add(guideArrows);
    }
  }
  if (!anim) syncMeshes(app.current);
}
drawGuide.key = "";

/**
 * The paths of a step, in the 3D view only. Each follows one
 * sticker of a moved piece, in that sticker's color: it rises straight out of the
 * sticker, arches over, and comes straight down onto the face the sticker will be on. So a
 * path shows where the piece goes and how it is turned when it gets there. Where the
 * puzzle is in the way, a path (and the copy flying along it) is drawn faintly, so one on
 * the far side can't be taken for one on the near side. A piece
 * that ends solved has a full path and a ring where its sticker lands; one only
 * passing through has a dashed path. In a shape or core step, which solves no piece,
 * each piece it is for that moves or turns has a full path without a ring; one with
 * no sticker (a core double edge) has none.
 */
/**
 * How a flying copy is turned at RUNNER_STEPS + 1 places evenly along its path. It turns
 * the way the path goes: the sticker the path follows faces out of the sticker's face at
 * the start, away from the puzzle's center along the way, and out of its new face at the
 * end, turning no more than that needs. Whatever spin about that sticker is then left to
 * reach how the piece will be turned is spread evenly along the path.
 */
const RUNNER_STEPS = 48;
function runnerTurns(curve: any, n0: any, n1: any, from: any, to: any): any[] {
  // A short hop has no "along the way", and a sticker that faces the same way at both
  // ends keeps facing that way throughout.
  const reach = Math.min(1, curve.getLength() / 3) * Math.min(1, 1 - n0.dot(n1));
  // A sticker turning between two faces turns about the axis square to both, and leans out
  // only in that turn's plane: whatever faces along the axis keeps facing that way. (Between
  // opposite faces any plane would do, and the path's own is taken.)
  const square = new THREE.Vector3().crossVectors(n0, n1);
  const plane = square.lengthSq() > 1e-6 ? square.normalize() : null;
  const facing = (e: number) => {
    const out = curve.getPointAt(e);
    if (plane) out.projectOnPlane(plane);
    out.normalize().multiplyScalar(reach * Math.sin(Math.PI * e) ** 2);
    const n = n0.clone().lerp(n1, e * e * (3 - 2 * e)).multiplyScalar(1 - out.length()).add(out);
    return n.lengthSq() > 1e-8 ? n.normalize() : null;
  };
  const carried = [new THREE.Quaternion()];
  const normals = [n0.clone()];
  for (let k = 1; k <= RUNNER_STEPS; k++) {
    const n = k === RUNNER_STEPS ? n1.clone() : facing(k / RUNNER_STEPS) ?? normals[k - 1].clone();
    carried.push(new THREE.Quaternion().setFromUnitVectors(normals[k - 1], n).multiply(carried[k - 1]));
    normals.push(n);
  }
  const left = to.clone().multiply(carried[RUNNER_STEPS].clone().multiply(from).invert());
  let spin = 2 * Math.atan2(left.x * n1.x + left.y * n1.y + left.z * n1.z, left.w);
  if (spin > Math.PI) spin -= 2 * Math.PI;
  if (spin < -Math.PI) spin += 2 * Math.PI;
  return carried.map((q, k) => new THREE.Quaternion().setFromAxisAngle(normals[k], (spin * k) / RUNNER_STEPS).multiply(q).multiply(from));
}

/**
 * How a flying copy on a path along one turn of its layer is turned at RUNNER_STEPS + 1
 * places evenly along it: by that turn, as far around the axis as the path has gone there,
 * as a hand turning the layer turns it. (Spread as a spin about the followed sticker, a
 * half turn with that sticker facing along the axis went whichever way was nearer, which
 * could be against the path.)
 */
function spinTurns(curve: any, spin: Spin, from: any): any[] {
  const axis = new THREE.Vector3(...spin.axis);
  const flat = (e: number) => curve.getPointAt(e).projectOnPlane(axis);
  const start = flat(0);
  let around = 0, before = start;
  const angles = [0];
  for (let k = 1; k <= RUNNER_STEPS; k++) {
    const p = flat(k / RUNNER_STEPS);
    if (p.lengthSq() > 1e-8 && before.lengthSq() > 1e-8) around += Math.atan2(new THREE.Vector3().crossVectors(before, p).dot(axis), before.dot(p));
    // Never back against the turn: a sticker tipped toward the turn's axis (the Axis
    // Cube's) first moves back around it as it rises straight out.
    angles.push(Math.sign(spin.angle) * Math.max(Math.sign(spin.angle) * around, Math.sign(spin.angle) * angles[k - 1]));
    before = p;
  }
  // Exactly the turn by the end, whatever rounding the path's sampling left. A path that
  // goes around the axis the other way, or not at all, turns the copy evenly along it
  // instead: never against the layer's own turn.
  const last = angles[RUNNER_STEPS];
  const scale = last * spin.angle > 1e-6 ? spin.angle / last : 0;
  return angles.map((a, k) => new THREE.Quaternion().setFromAxisAngle(axis, scale ? a * scale : (spin.angle * k) / RUNNER_STEPS).multiply(from));
}


/** Where a flying copy is when it has gone the share e of its way: by distance along its path, so it neither lingers nor rushes. */
const runnerPoint = (r: { curve: any }, e: number) => r.curve.getPointAt(e);

function makeArrows(paths: StickerPath[], st?: State) {
  const group = new THREE.Group();
  group.userData.count = paths.length;
  group.userData.runners = [];
  group.userData.drawn = 0; // meshes making up the paths themselves
  group.userData.through = 0; // sampled points of the paths that are inside the puzzle
  group.userData.headGap = 0; // the worst miss between a shaft and its head
  group.userData.bend = 0; // the sharpest bend of any path: radians over one piece's width
  group.userData.turning = 0; // the most any path turns in all, in radians
  group.userData.out = 0; // the farthest any path goes outside the room the 3D view shows
  // Everything here is drawn twice: plainly where it is in front of the puzzle, and as a
  // faint ghost where the puzzle is in the way (the same shape, passing only where
  // something nearer has already been drawn). Neither writes depth, so the parts of a
  // path never hide each other, and all of it is marked transparent so that it is drawn
  // after the puzzle, in the order given. The paths are drawn after the flying copies
  // (PATH_ORDER), which write depth, so a path is faint where a copy is in front of it too.
  const PATH_ORDER = 6;
  const GHOST = 0.22;
  const pair = (color: number, opacity: number, side: number) =>
    [false, true].map((ghost) => new THREE.MeshBasicMaterial({ color, depthWrite: false, transparent: true, opacity: ghost ? opacity * GHOST : opacity, side, depthFunc: ghost ? THREE.GreaterDepth : THREE.LessEqualDepth }));
  const flat = (color: number, opacity: number) => pair(color, opacity, THREE.DoubleSide);
  const solid = (color: number) => pair(color, 1, THREE.FrontSide);
  /** Adds a mesh to `to` in both drawings; `place` positions each. */
  const both = (to: any, geo: any, mats: any[], order: number, place?: (m: any) => void) => {
    for (const mat of mats) {
      const m = new THREE.Mesh(geo, mat);
      place?.(m);
      m.renderOrder = order + PATH_ORDER;
      m.layers.set(HALO_LAYER);
      to.add(m);
    }
  };
  /**
   * A small copy of a path's piece, with the rest of its unit placed and turned as it is
   * beside it: made like the puzzle's own pieces (the same rounded plastic and stickers,
   * lit by the same room and key light, casting and taking shadows), at COPY of their size.
   * It is drawn twice, as the paths are: faintly where the puzzle is in the way, then
   * plainly in front, where its pieces hide each other as solid ones do.
   */
  const COPY = 0.47;
  const unitCopy = (p: StickerPath) => {
    const look = copyLook!;
    const copy = new THREE.Group();
    copy.userData.piece = p.piece;
    copy.scale.setScalar(COPY);
    const twice = (to: any, geo: any, mat: any, place?: (m: any) => void) => {
      for (const ghost of [true, false]) {
        const m = new THREE.Mesh(geo, mat.clone());
        Object.assign(m.material, { transparent: true, depthWrite: !ghost, opacity: ghost ? GHOST : 1, depthFunc: ghost ? THREE.GreaterDepth : THREE.LessEqualDepth });
        m.material.userData.full = m.material.opacity;
        m.material.userData.ghost = ghost;
        if (ghost) m.material.side = THREE.FrontSide;
        else m.castShadow = m.receiveShadow = true;
        place?.(m);
        m.renderOrder = ghost ? 7 : 8;
        m.layers.set(HALO_LAYER);
        to.add(m);
      }
    };
    const one = (to: any, piece: number) => {
      const body = meshes[piece].children[0];
      twice(to, body.geometry.clone(), look.bodyMat);
      for (const { sticker } of P.pieces[piece].faces) {
        if (!sticker) continue;
        const face = stickerMesh3d[piece][sticker.index];
        twice(to, face.geometry.clone(), look.sticker(sticker.color), (m) => {
          m.position.copy(face.position);
          m.quaternion.copy(face.quaternion);
        });
      }
    };
    one(copy, p.piece);
    const undo = oriQuaternion(p.fromOri).invert();
    for (const other of p.unit ?? []) {
      const part = new THREE.Group();
      part.position.set(...other.offset).applyQuaternion(undo);
      part.quaternion.copy(undo).multiply(oriQuaternion(other.ori));
      one(part, other.piece);
      copy.add(part);
    }
    group.add(copy);
    return copy;
  };
  // Discs drawn one after another, each whole before the next, the farthest from the
  // puzzle's middle last: where two stack along one axis (a center and its tip), the outer
  // one covers the inner, as it is nearer whenever the discs face you.
  const twists = paths.filter((p) => p.twist).sort((a, b) => a.curve.getPoint(1).length() - b.curve.getPoint(1).length());
  // How far each copy rises along its axis: its nearest point (with any attached pieces; the
  // slot reference may lie well outside the piece) to just past its disc. Copies turning about
  // one axis (a center and its tip) rise together, by the most any of them needs, so they stay
  // stacked as they sit on the puzzle rather than one rising into the other.
  const ownLift = (p: StickerPath) => {
    const axis = new THREE.Vector3(...p.twist!.axis);
    const unit = [{ piece: p.piece, ori: p.fromOri, offset: [0, 0, 0] as Vec3 }, ...(p.unit ?? [])];
    const near = Math.min(...unit.flatMap(({ piece, ori, offset }) =>
      P.pieces[piece].faces.flatMap(({ vertices }) => vertices.map((vertex) =>
        new THREE.Vector3(...vertex).applyQuaternion(oriQuaternion(ori)).add(new THREE.Vector3(...offset)).dot(axis)))));
    return p.curve.getPoint(1).dot(axis) + 0.05 - near - new THREE.Vector3(...P.slotPos[p.from]).dot(axis);
  };
  const axisKey = (p: StickerPath) => p.twist!.axis.map((x) => Math.round(x * 1e4)).join();
  const lifts = new Map<string, number>();
  for (const p of twists) lifts.set(axisKey(p), Math.max(lifts.get(axisKey(p)) ?? -Infinity, ownLift(p)));
  for (const p of paths) {
    if (p.twist) {
      twistGlyph(p, twists.indexOf(p), lifts.get(axisKey(p))!);
      continue;
    }
    const n1 = new THREE.Vector3(...p.endFace.normal);
    const { curve } = p;
    const a = curve.getPoint(0), b = curve.getPoint(1);
    group.userData.through += p.hits;
    group.userData.out = Math.max(group.userData.out, p.out);
    group.userData.turning = Math.max(group.userData.turning, p.turning);
    group.userData.bend = Math.max(group.userData.bend, p.bend);
    // The head is a cone whose tip is on the sticker's new face. The shaft runs, by arc
    // length, to a little inside the head's base, so the two always join; and the head
    // points along the line from there to the tip.
    const HEAD = 0.44;
    const length = curve.getLength();
    const headAt = Math.max(0.5, 1 - HEAD / length);
    const shaftEnd = Math.min(1, headAt + 0.06 / length);
    const base = curve.getPointAt(headAt);
    const pointing = b.clone().sub(base).normalize();
    const shaftCurve = new THREE.CatmullRomCurve3([...Array(25).keys()].map((k) => curve.getPointAt((k / 24) * shaftEnd)));
    // How far the shaft's end is from the axis of the head, inside its base (0 when they join).
    const end = shaftCurve.getPoint(1), headBase = b.clone().addScaledVector(pointing, -HEAD);
    const along = end.clone().sub(headBase).dot(pointing);
    const offAxis = end.clone().sub(headBase).addScaledVector(pointing, -along).length();
    group.userData.headGap = Math.max(group.userData.headGap, along < -0.01 || along > HEAD ? 1 : offAxis);
    const radius = p.dashed ? 0.055 : 0.075, opacity = p.dashed ? 0.75 : 1;
    // The dark casing is left out of the faint drawing: behind the puzzle it would only
    // outline where the path goes in.
    const ink = flat(0x101214, opacity).slice(0, 1), paint = flat(p.color ? STICKER[p.color] : NEUTRAL_PATH, opacity);
    // A piece only passing through gets a dashed path: the shaft in short segments.
    const segments = !p.dashed ? [[0, 1]] : [...Array(9).keys()].map((k) => [k / 9, k / 9 + 0.6 / 9]);
    const shafts = segments.map(([t0, t1]) => new THREE.CatmullRomCurve3([...Array(9).keys()].map((k) => shaftCurve.getPoint(t0 + ((t1 - t0) * k) / 8))));
    const parts: [any, any, number][] = [
      // A dark casing under the color keeps a white or yellow path readable on any background.
      ...shafts.flatMap((c) => [[new THREE.TubeGeometry(c, p.dashed ? 6 : 32, radius + 0.035, 8), ink, 4], [new THREE.TubeGeometry(c, p.dashed ? 6 : 32, radius, 8), paint, 5]] as [any, any, number][]),
      [new THREE.SphereGeometry(radius + 0.075, 12, 8), ink, 4],
      [new THREE.SphereGeometry(radius + 0.04, 12, 8), paint, 5],
      [new THREE.ConeGeometry(radius * 2.6 + 0.04, HEAD + 0.06, 14), ink, 4],
      [new THREE.ConeGeometry(radius * 2.6, HEAD, 14), paint, 5],
    ];
    if (p.lands) parts.push([new THREE.RingGeometry(0.3, 0.42, 24), ink, 4], [new THREE.RingGeometry(0.33, 0.39, 24), paint, 5]);
    parts.forEach(([geo, mats, order], index) => {
      const k = index - 2 * shafts.length + 2; // 2, 3: the start; 4, 5: the head; 6, 7: the ring
      both(group, geo, mats, order, (m) => {
        if (k === 2 || k === 3) m.position.copy(a);
        if (k === 4 || k === 5) {
          // Each cone (the casing a little longer than the color) is placed with its tip at b.
          const h = k === 4 ? HEAD + 0.06 : HEAD;
          m.position.copy(b).addScaledVector(pointing, -h / 2);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pointing);
        }
        if (k >= 6) {
          m.position.copy(b);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n1);
        }
      });
      group.userData.drawn++;
    });
    // A small copy of the piece flies along the path, over and over, turning as the
    // piece will turn: it leaves showing its stickers as they are and arrives showing
    // them as they will be. Each face is drawn only from its front, so the copy looks
    // solid although, like the path, it is drawn over everything.
    if (!reduceMotion && !p.layer) {
      const copy = unitCopy(p);
      const followed = p.outward ?? stickerFace(p.piece, p.face)!.normal;
      const turns = p.turn ? spinTurns(curve, p.turn, oriQuaternion(p.fromOri)) : runnerTurns(curve, new THREE.Vector3(...p.startFace.normal), n1, oriQuaternion(p.fromOri), oriQuaternion(p.toOri));
      const startAt = new THREE.Vector3(...P.slotPos[p.from]), landAt = new THREE.Vector3(...P.slotPos[p.to]);
      // Where the path's start is on the piece, in the piece's own frame.
      const sticker = curve.getPointAt(0).sub(startAt).applyQuaternion(turns[0].clone().invert());
      const endError = landAt.clone().sub(curve.getPointAt(1).sub(sticker.clone().applyQuaternion(turns[turns.length - 1])));
      group.userData.runners.push({ copy, curve, followed, turns, turn: p.turn, path: p, startAt, landAt, sticker, endError });
    }
  }
  /**
   * A piece that stays in its spot and only turns: a hairline stem straight out of it
   * along the axis it turns about, and on the stem's end a white disc square to that axis,
   * outlined in the paths' dark casing, with the share of a whole turn the piece turns
   * filled in. Its copy (with the rest of its unit) rises along the stem to just past the
   * disc, turns there, and drops back in, easing into and out of each of the three.
   */
  function twistGlyph(p: StickerPath, rank: number, lift: number) {
    const axis = new THREE.Vector3(...p.twist!.axis), angle = p.twist!.angle;
    const tip = p.curve.getPoint(0), center = p.curve.getPoint(1);
    group.userData.out = Math.max(group.userData.out, p.out);
    const ink = flat(0x101214, 1).slice(0, 1), paint = flat(p.color ? STICKER[p.color] : NEUTRAL_PATH, 1);
    const stem = new THREE.LineCurve3(tip, center);
    const DISC = 0.5, RIM = 0.05;
    // The filled share starts at the disc's top as the Home view holds the puzzle, and goes the way the piece turns.
    const up = new THREE.Vector3(0, 1, 0).projectOnPlane(axis);
    if (up.lengthSq() < 1e-6) up.set(0, 0, -1).projectOnPlane(axis);
    up.normalize();
    const face = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
    // The disc's own +y, turned onto `up`: circle geometry's angles start at its +x.
    const yNow = new THREE.Vector3(0, 1, 0).applyQuaternion(face);
    const spin = Math.atan2(new THREE.Vector3().crossVectors(yNow, up).dot(axis), yNow.dot(up));
    face.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, spin));
    const share = Math.abs(angle);
    const onDisc = (lift: number) => (m: any) => {
      m.position.copy(center).addScaledVector(axis, lift);
      m.quaternion.copy(face);
    };
    const parts: [any, any, number, ((m: any) => void)?][] = [
      [new THREE.TubeGeometry(stem, 4, 0.045, 6), ink, 4],
      [new THREE.TubeGeometry(stem, 4, 0.022, 6), paint, 5],
      [new THREE.CircleGeometry(DISC + RIM, 48), ink, 4, onDisc(-0.002)],
      [new THREE.CircleGeometry(DISC, 48), flat(0xf4f4f2, 1), 5, onDisc(0)],
      // Angles go counterclockwise about the disc's normal (the axis), as a right-handed turn
      // does. The share to turn is in the page's highlight blue.
      [new THREE.CircleGeometry(DISC - 0.02, 48, Math.PI / 2 - (angle > 0 ? 0 : share), share), flat(TWIST_BLUE, 1), 6, onDisc(0.002)],
    ];
    // An arrow just outside the disc's rim, from where the blue share starts to where it
    // ends, the way the piece turns.
    const ARROW = DISC + RIM + 0.11, TIP = 0.26;
    const onRim = (a: number) => new THREE.Vector3(Math.cos(a) * ARROW, Math.sin(a) * ARROW, 0.004).applyQuaternion(face).add(center);
    const reach = share - TIP / ARROW;
    const rim = new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, k) => onRim(Math.PI / 2 + Math.sign(angle) * (reach * k) / 24)));
    const point = onRim(Math.PI / 2 + angle), heading = point.clone().sub(rim.getPoint(1)).normalize();
    const blue = flat(TWIST_BLUE, 1), r = 0.05;
    parts.push(
      [new THREE.TubeGeometry(rim, 32, r + 0.03, 8), ink, 4],
      [new THREE.TubeGeometry(rim, 32, r, 8), blue, 5],
      ...[[TIP + 0.06, r * 2.8 + 0.035, ink, 4], [TIP, r * 2.8, blue, 5]].map(([h, w, mats, order]: any) => [new THREE.ConeGeometry(w, h, 14), mats, order, (m: any) => {
        m.position.copy(point).addScaledVector(heading, -h / 2);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), heading);
      }] as [any, any, number, (m: any) => void]),
    );
    // After every path (orders 4 and 5), a block of its own per disc, its parts in their order within it.
    for (const [geo, mats, order, place] of parts) {
      both(group, geo, mats, 6 + Math.min(rank, 9) * 0.1 + (order - 4) * 0.01, place);
      group.userData.drawn++;
    }
    if (reduceMotion) return;
    const copy = unitCopy(p);
    const home = new THREE.Vector3(...P.slotPos[p.from]);
    const above = home.clone().addScaledVector(axis, lift);
    const from = oriQuaternion(p.fromOri);
    // Out to past the disc, turn, and back, each eased at both its ends, by the loop's own time.
    const OUT = 0.3, BACK = 0.7, GAP = 0.04;
    const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
    const turned = (t: number) => ease((t - OUT - GAP) / (BACK - OUT - 2 * GAP));
    const turns = Array.from({ length: RUNNER_STEPS + 1 }, (_, k) => new THREE.Quaternion().setFromAxisAngle(axis, angle * turned(k / RUNNER_STEPS)).multiply(from));
    const place = (t: number) => home.clone().lerp(above, t < OUT ? ease(t / OUT) : t > BACK ? ease((1 - t) / (1 - BACK)) : 1);
    const followed = stickerFace(p.piece, p.face)?.normal ?? DIRS[0];
    group.userData.runners.push({ copy, curve: p.curve, followed, turns, place, raw: true, twist: { axis, angle, home }, path: p, startAt: home.clone(), landAt: home.clone() });
  }
  if (st && group.userData.runners.length) group.userData.fades = landingFades(st, group);
  return group;
}

/**
 * With Land in place, the pieces that fade while the copies fly: each piece a copy leaves
 * (`departs`, fading as its copy lifts off) and each piece in a spot a copy lands in
 * (fading as it lands), whatever moves it. Each has a stand-in, a full-size copy of it as it
 * is drawn, which fades in its place while the piece itself is left out of the 3D view.
 */
function landingFades(st: State, group: any) {
  const nearest = (v: any) => {
    let best = -1, d = 0.3;
    P.slotPos.forEach((q, s) => {
      const dq = v.distanceTo(new THREE.Vector3(...q));
      if (dq < d) (best = s), (d = dq);
    });
    return best;
  };
  const departs = new Map<number, boolean>();
  for (const r of group.userData.runners) {
    const p: StickerPath = r.path;
    const undo = oriQuaternion(p.fromOri).invert(), to = oriQuaternion(p.toOri);
    const parts = [{ from: p.from, to: p.to }, ...(p.unit ?? []).map((o) => {
      const off = new THREE.Vector3(...o.offset);
      return { from: nearest(off.clone().add(new THREE.Vector3(...P.slotPos[p.from]))), to: nearest(off.applyQuaternion(undo).applyQuaternion(to).add(new THREE.Vector3(...P.slotPos[p.to]))) };
    })];
    for (const { from, to } of parts) {
      if (from >= 0 && st.occ[from] >= 0) departs.set(st.occ[from], true);
      if (to >= 0 && st.occ[to] >= 0 && !departs.has(st.occ[to])) departs.set(st.occ[to], false);
    }
  }
  // A piece left by one copy and landed on by another fades as it is left.
  for (const r of group.userData.runners) if (st.occ[r.path.from] >= 0) departs.set(st.occ[r.path.from], true);
  return [...departs].map(([piece, leaves]) => {
    const real = meshes[piece];
    const stand = new THREE.Group();
    stand.position.copy(real.position);
    stand.quaternion.copy(real.quaternion);
    stand.scale.copy(real.scale);
    for (const c of real.children) {
      if (!c.isMesh || c.layers.mask !== 1 || !c.material?.isMeshPhysicalMaterial) continue;
      const mat = c.material.clone();
      mat.onBeforeCompile = c.material.onBeforeCompile;
      mat.customProgramCacheKey = c.material.customProgramCacheKey;
      Object.assign(mat, { transparent: true, depthWrite: true });
      const m = new THREE.Mesh(c.geometry.clone(), mat);
      m.position.copy(c.position);
      m.quaternion.copy(c.quaternion);
      m.scale.copy(c.scale);
      m.renderOrder = 6;
      m.layers.set(HALO_LAYER);
      stand.add(m);
    }
    stand.visible = false;
    group.add(stand);
    return { piece, departs: leaves, stand, shown: 1 };
  });
}

/** The share of a whole turn a piece turns in place, on its disc: the page's highlight blue (--accent). */
const TWIST_BLUE = 0x1d5fd6;

/** The color of a path that follows no sticker: a core double edge's unit. */
const NEUTRAL_PATH = 0x8f979b;

/**
 * Frees the graphics memory of everything in a group that nothing else uses: each
 * geometry and material once (a geometry is shared by a mesh's two drawings). Only for
 * groups that make their own, as the guide's paths and flying copies do.
 */
function disposeTree(group: any) {
  const owned = new Set<any>();
  group.traverse((o: any) => {
    if (o.geometry) owned.add(o.geometry);
    for (const m of [o.material].flat()) if (m) owned.add(m);
  });
  for (const x of owned) x.dispose();
}

/** Glow materials that draw nothing, for pieces a step doesn't apply to (made on first use, once THREE is loaded). */
let noGlow: any = null;

/** The flying copies' loop, in milliseconds. */
const GUIDE_LOOP = { TRAVEL: 2000, REST: 700, GAP: 300 };
/**
 * The loop of a step's flying pieces (landing in place): each piece is taken away at once,
 * its full-size copy flies to where it lands, the piece in that spot fading out meanwhile
 * (from LAND_FADE of the way until the last LAND of the travel), the step's result holds
 * (HOLD), and the puzzle fades back to where the step starts (BACK) before the gap.
 */
const LANDED_LOOP = { TRAVEL: 2000, LAND: 450, HOLD: 900, BACK: 450, GAP: 300, LAND_FADE: 0.4 };

/** Where the flying copies are at time `now`, and how far the pieces they leave and land on have faded. */
function placeGuideCopies(now: number) {
  const arrows = guideArrows!;
  const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const landing = !!arrows.userData.fades;
  const { TRAVEL, GAP } = GUIDE_LOOP;
  const L = LANDED_LOOP;
  const length = landing ? L.TRAVEL + L.HOLD + L.BACK + L.GAP : TRAVEL + GUIDE_LOOP.REST + GAP;
  const at = now % length;
  const t = Math.min(1, at / TRAVEL);
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const shown = at < length - (landing ? L.GAP : GAP);
  // Landing: 0 to 1 as the copies grow into their spots, while they arrive (no pause before
  // it); back: 0 to 1 as the puzzle fades back.
  const land = landing ? ease((at - (L.TRAVEL - L.LAND)) / L.LAND) : 0;
  const back = landing ? ease((at - L.TRAVEL - L.HOLD) / L.BACK) : 0;
  // The pieces in the spots the copies land in fade from LAND_FADE of the way until the last LAND of it.
  const fadeFrom = L.LAND_FADE * L.TRAVEL, fadeTo = Math.max(fadeFrom + 150, L.TRAVEL - L.LAND);
  const landed = landing ? ease((at - fadeFrom) / (fadeTo - fadeFrom)) : 0;
  for (const r of arrows.userData.runners) {
    r.copy.visible = shown;
    // A twist in place eases each of its parts itself, so it goes by the loop's plain time.
    const u = r.raw ? t : e;
    r.copy.position.copy(r.place ? r.place(u) : runnerPoint(r, u));
    const k0 = Math.min(RUNNER_STEPS - 1e-9, u * RUNNER_STEPS), k = Math.floor(k0);
    r.copy.quaternion.copy(r.turns[k]).slerp(r.turns[k + 1], k0 - k);
    if (landing) {
      // Full size, the piece's middle goes where the followed sticker's path puts it,
      // corrected evenly along the way so that it starts and ends in its spots exactly.
      const rigid = r.path.spin && r.curve.points[0].out !== undefined;
      if (rigid) {
        // A piece one turn moves turns with its layer as one rigid piece, lifted off along
        // its sticker's facing as its path is: its middle goes around a plain circle.
        const pts = r.curve.points, f = r.curve.getUtoTmapping(u) * (pts.length - 1);
        const i = Math.min(pts.length - 2, Math.floor(f)), w = f - i;
        const share = pts[i].share + (pts[i + 1].share - pts[i].share) * w;
        const lift = pts[i].copyLift + (pts[i + 1].copyLift - pts[i].copyLift) * w;
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...r.path.spin.axis), r.path.spin.angle * share);
        r.copy.position.copy(r.startAt).addScaledVector(pts[0].out, lift).applyQuaternion(q);
        r.copy.quaternion.copy(q).multiply(r.turns[0]);
      } else if (!r.place) {
        // The piece rides the arrow depth farther out than its sticker's path, along that
        // sticker's facing, so the path runs inside it as it flies; easing in and out over
        // the first and last fifth of the way, it starts and ends in its spots exactly.
        const ride = GUIDE_PATHS.arrowDepth * ease(Math.min(u, 1 - u) / 0.2);
        const held = r.sticker.clone().addScaledVector(new THREE.Vector3(...r.followed), -ride);
        r.copy.position.sub(held.applyQuaternion(r.copy.quaternion)).addScaledVector(r.endError, u);
      }
      r.copy.scale.setScalar(1);
    }
    if (!landing) continue;
    // Landed, a copy is a piece of the puzzle: its faint drawing through what is in front goes.
    r.copy.traverse((o: any) => o.isMesh && (o.material.opacity = o.material.userData.full * (1 - back) * (o.material.userData.ghost ? 1 - land : 1)));
  }
  if (!landing) return;
  for (const f of arrows.userData.fades) {
    // Full size, a piece is taken away at once: its copy is there in its place.
    const gone = shown ? (f.departs ? 1 : landed) * (1 - back) : 0;
    f.shown = 1 - gone;
    meshes[f.piece].userData.guideFaded = gone > 0;
    f.stand.visible = gone > 0 && gone < 1;
    f.stand.traverse((o: any) => o.isMesh && (o.material.opacity = 1 - gone));
  }
}

/** Draws every step's paths again, after a change to GUIDE_PATHS. */
const redoGuidePaths = () => {
  for (const g of trail) if (g.arrows.length) g.arrows = stickerPaths(g.from, g.step);
  drawGuide.key = "\0"; // matches no key, so the paths are drawn again
  render();
};
// ------------------------------------------------------------------ highlight halo

// Purple around a whole piece, outside it, to point out the spot a color-editing problem
// names.
// In the 3D view it is an outline (HALO.outline): a band a few pixels wide on screen, just
// outside the part of the piece the view shows, the same width whatever is around it. A
// mask holds the pixels where a haloed piece is the nearest thing drawn, and the band is
// drawn over the view where the mask is empty but near it. A piece hidden behind the
// puzzle has no outline; the arrow points to it instead (placeHaloArrow).
// In the flat view it is a soft glow (HALO.glow), one for each face the piece shows, each
// seen only by that face's camera (layer FLAT_HALO_LAYER + direction), so it never marks a
// face where the piece is buried. It is drawn on a box shell around the piece: each
// pixel finds how close its view ray passes to the piece's rounded body (the distance
// along the ray is convex, so a ternary search finds the closest point) and is purple by
// how near that is. Glows sit in the piece's group, so they follow turns, and on their
// own layers, so the probe's passes don't see them.
const HALO = { color: 0xa63dff, glow: { reach: 0.5, shape: 1.5 }, outline: { width: 5, soft: 2 } }; // outline in CSS pixels
const haloMaterials: Record<string, any> = {};
const halos: any[] = [];

function haloMesh(kind: "glow") {
  const { reach, shape } = HALO[kind];
  haloMaterials[kind] ??= new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(HALO.color) }, size: { value: 0.985 / 2 }, round: { value: BODY_RADIUS }, reach: { value: reach }, shape: { value: shape } },
    transparent: true,
    depthWrite: false,
    // Against the haloed pieces only (placeHalos clears the rest first).
    depthTest: true,
    vertexShader: `
      varying vec3 vOrigin;
      varying vec3 vDir;
      void main() {
        // The view ray in the piece's own frame: from the camera (perspective), or
        // straight along the view direction from this point (orthographic).
        mat4 inv = inverse(modelViewMatrix);
        bool ortho = projectionMatrix[3][3] == 1.0;
        vec3 cam = (inv * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vOrigin = ortho ? position : cam;
        vDir = ortho ? (inv * vec4(0.0, 0.0, -1.0, 0.0)).xyz : position - cam;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float size;
      uniform float round;
      uniform float reach;
      uniform float shape;
      uniform mat4 modelViewMatrix;
      uniform mat4 projectionMatrix;
      varying vec3 vOrigin;
      varying vec3 vDir;
      float body(vec3 p) {
        vec3 q = abs(p) - vec3(size - round);
        return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - round;
      }
      void main() {
        vec3 d = normalize(vDir);
        d = mix(d, vec3(1e-5), lessThan(abs(d), vec3(1e-5)));
        vec3 o = vOrigin;
        vec3 s = vec3(size + reach);
        vec3 t0 = (-s - o) / d, t1 = (s - o) / d;
        vec3 tn = min(t0, t1), tf = max(t0, t1);
        float a = max(max(tn.x, tn.y), max(tn.z, 0.0));
        float b = min(tf.x, min(tf.y, tf.z));
        if (b <= a) discard;
        for (int i = 0; i < 24; i++) {
          float m1 = a + (b - a) / 3.0, m2 = b - (b - a) / 3.0;
          if (body(o + d * m1) < body(o + d * m2)) b = m2; else a = m1;
        }
        vec3 near = o + d * (0.5 * (a + b));
        float dist = body(near);
        if (dist <= 0.0) discard;
        // Tested at the depth of the purple itself, beside the piece, not at the shell's face.
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(near, 1.0);
        gl_FragDepth = 0.5 + 0.5 * clip.z / clip.w;
        float k = 1.0 - clamp(dist / reach, 0.0, 1.0);
        gl_FragColor = vec4(color, pow(k, shape));
      }`,
  });
  const size = 0.985 + 2 * reach;
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), haloMaterials[kind]);
  m.renderOrder = 3;
  m.userData.kind = kind;
  return m;
}

/** What Lost?'s "Is there a piece here?" outlines: the piece in that spot, or the glass box in it. */
function lostOutlined(): any {
  const q = lost && (lost.phase === "ask" || lostCenterLandmarkIndex(lost) !== null) ? lost.question : null;
  if (!q || q.kind === "color" || !lostMarker) return null;
  const id = app.current.occ[q.slot];
  return id >= 0 ? meshes[id] : (lostMarker.children[0] ?? null);
}

/** The drawn pieces (or blanks) the 3D view outlines now. */
function outlined(): any[] {
  const l = lostOutlined();
  if (l) return [l];
  if (!edit?.highlight) return [];
  return haloSlots().map((s) => drawnAt(edit!.shown, s)).filter((o) => o);
}

const outlineMask = { black: null as any, white: null as any };
/**
 * Draws into `target` the mask of the haloed pieces as `cam` sees them: white where one
 * is the nearest thing drawn, black or clear elsewhere. The puzzle (and any blanks) goes
 * into the depth first, then the haloed pieces where they are frontmost.
 */
function drawOutlineMask(target: any, cam: any, roots: any[]) {
  outlineMask.black ??= new THREE.MeshBasicMaterial({ color: 0x000000 });
  outlineMask.white ??= new THREE.MeshBasicMaterial({ color: 0xffffff, depthWrite: false, depthFunc: THREE.LessEqualDepth });
  const mask = cam.layers.mask, auto = renderer.autoClear, shadows = renderer.shadowMap.autoUpdate;
  const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  const shown: [any, boolean][] = [];
  const hide = (o: any, v: boolean) => { shown.push([o, o.visible]); o.visible = v; };
  for (const g of [...ghosts.filter((g) => !roots.includes(g)), ...markRings.map((r) => r.view)]) hide(g, false);
  try {
    renderer.shadowMap.autoUpdate = false;
    cam.layers.set(0);
    cam.layers.enable(HALO_LAYER);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    scene.overrideMaterial = outlineMask.black;
    renderer.render(scene, cam);
    const inRoot = (o: any) => { for (let p = o; p; p = p.parent) if (roots.includes(p)) return true; return false; };
    pivot.traverse((o: any) => { if (o.isMesh && o.visible) hide(o, inRoot(o)); });
    renderer.autoClear = false;
    scene.overrideMaterial = outlineMask.white;
    renderer.render(scene, cam);
  } finally {
    scene.overrideMaterial = null;
    renderer.autoClear = auto;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, alpha);
    cam.layers.mask = mask;
    for (const [o, v] of shown.reverse()) o.visible = v;
  }
}

/** The band drawn over the view around the mask: a full-screen triangle that reads the mask. */
let outlineQuad: { scene: any; cam: any; mat: any; mask: any } | null = null;
const OUTLINE_REACH = 8; // the most mask pixels the band reaches, for the shader's loop
function outlinePass() {
  if (outlineQuad) return outlineQuad;
  const mat = new THREE.ShaderMaterial({
    uniforms: { mask: { value: null }, texel: { value: new THREE.Vector2() }, width: { value: 4 }, soft: { value: 1 }, color: { value: new THREE.Color(HALO.color) } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D mask;
      uniform vec2 texel;
      uniform float width;
      uniform float soft;
      uniform vec3 color;
      varying vec2 vUv;
      void main() {
        if (texture2D(mask, vUv).r > 0.5) discard;
        float best = 1e9;
        for (int i = -${OUTLINE_REACH}; i <= ${OUTLINE_REACH}; i++)
          for (int j = -${OUTLINE_REACH}; j <= ${OUTLINE_REACH}; j++) {
            vec2 o = vec2(float(i), float(j));
            float d = length(o);
            if (d > width || d >= best) continue;
            if (texture2D(mask, vUv + o * texel).r > 0.5) best = d;
          }
        if (best > width) discard;
        gl_FragColor = vec4(color, 1.0 - smoothstep(width - soft, width, best));
      }`,
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const tri = new THREE.Mesh(geo, mat);
  tri.frustumCulled = false;
  const scene2 = new THREE.Scene();
  scene2.add(tri);
  const mask = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  outlineQuad = { scene: scene2, cam: new THREE.Camera(), mat, mask };
  return outlineQuad;
}

/**
 * Draws the halo's outline over what `cam` has drawn into `target` (null: the screen), at
 * w by h pixels, `scale` of them to a CSS pixel. The mask is half that size, read with
 * smoothing, which keeps the band's work small on a phone.
 */
function drawOutline(cam: any, target: any, w: number, h: number, scale: number, selection?: any) {
  const drawn = selection ? [selection] : outlined();
  if (!drawn.length) return;
  // A sticker drawn over a piece (a color it doesn't have, or a dashed outline for none)
  // is part of it: else the mask has a hole there, and the band rings the sticker too.
  const lit = new Set(selection ? [] : haloSlots());
  const roots = [...drawn, ...overlays.filter((g) => g.parent && lit.has(g.userData.slot))];
  const q = outlinePass();
  const mw = Math.max(1, Math.round(w / 2)), mh = Math.max(1, Math.round(h / 2));
  if (q.mask.width !== mw || q.mask.height !== mh) q.mask.setSize(mw, mh);
  drawOutlineMask(q.mask, cam, roots);
  const u = q.mat.uniforms;
  u.mask.value = q.mask.texture;
  u.color.value.setHex(selection ? 0x2472e8 : HALO.color);
  u.texel.value.set(1 / mw, 1 / mh);
  // In mask pixels: half the screen's.
  u.width.value = Math.min(OUTLINE_REACH, Math.max(1.5, (HALO.outline.width * scale) / 2));
  u.soft.value = Math.min(u.width.value, (HALO.outline.soft * scale) / 2);
  const auto = renderer.autoClear;
  renderer.autoClear = false;
  renderer.setRenderTarget(target);
  renderer.render(q.scene, q.cam);
  renderer.setRenderTarget(null);
  renderer.autoClear = auto;
}

/**
 * What the 3D view draws in slot s of the shown position: its piece, or while editing the
 * blank put in there, or a shape hint's glass box (first: a piece taken off is only hidden,
 * so its own piece is still in the slot); null if nothing.
 */
function drawnAt(st: State, s: number): any {
  const ghost = markedGhost(s);
  if (ghost) return ghost;
  if (st.occ[s] >= 0) return st === edit?.placement?.position ? placementRoots[s] : meshes[st.occ[s]];
  return (edit && blanks.find((b) => b.parent && b.userData.slot === s)) ?? null;
}

/**
 * An empty spot a shape hint says to fill gets the halo on the Shape tool's glass box there,
 * the control a tap fills it with; with another tool picked, the hint draws that one box
 * itself (`hintGhosts`). So the halo marks where the piece should go (3D, as a halo always
 * is; a ring marks a sticker). The arrow, Show and the view's checks treat the box as what
 * is in that spot.
 */
const hintGhosts: any[] = [];
function markedGhost(s: number): any {
  if (!edit?.highlight) return undefined;
  const own = hintGhosts.find((g) => g.parent && g.userData.slot === s);
  if (own) return own;
  return !draftFilled(edit, s) && edit.highlight.includes(s) ? ghosts.find((g) => g.parent && g.userData.slot === s) : undefined;
}
const hintGhostAt = (s: number) => !!markedGhost(s);

/**
 * Whether the editor sees spots as solid pieces (`placedFaces`) rather than as cells of the
 * grid: when placing pieces, and when painting a puzzle whose stickers don't face the six
 * grid directions (the Pyraminx).
 */
const solidSpots = () => !!edit && (!!edit.placement || !P.gridFaces);
/** The face (in `placedFaces`) a circled sticker is on: placements name the face, painting the direction it faces. */
const markFace = (m: { slot: number; face: number }) => edit?.placement || m.face < 0 ? m.face : faceToward(P, edit!.shown.occ[m.slot], edit!.shown.ori[m.slot], m.face);

/** Whether the 3D view shows any face of the piece in slot s now: one turned at all toward the viewer, its middle unblocked. */
function slotSeen(st: State, s: number): boolean {
  // Turned well toward the viewer, not just glimpsed at the edge.
  if (solidSpots()) {
    const eye = eyeFrom(pivot.quaternion);
    return (placedFaces[s] ?? []).some((face) => face.sticker && placedFaceView(s, face, eye, 0.4) > 0);
  }
  for (let d = 0; d < 6; d++) if (faceView(st, s, d, 0.4) > 0) return true;
  return false;
}

/**
 * The pieces the halo marks for the problem shown: the ones it names, except that one
 * enclosed on every side (a core edge with extension pieces on both sides, which nothing
 * shows) is marked by the extension pieces that enclose it, which can be seen.
 */
function haloSlots(): number[] {
  if (!edit?.highlight) return [];
  if (solidSpots()) return edit.highlight;
  const e = edit;
  const out = new Set<number>();
  for (const s of e.highlight!) {
    const near = [0, 1, 2, 3, 4, 5].map((d) => gridOf(P).slotNeighbor[s * 6 + d]);
    const enclosed = draftFilled(e, s) && near.every((n) => n === -2 || (n >= 0 && draftFilled(e, n)));
    if (!enclosed) out.add(s);
    else for (const n of near) if (n >= 0 && P.slotPos[n].some((c) => Math.abs(c) === 2)) out.add(n);
  }
  return [...out];
}

/** The haloed slots whose pieces the 3D view doesn't show now (they are behind the puzzle as it is turned). */
let hiddenKey = "", hiddenVal: number[] = [];
function hiddenHalos(): number[] {
  if (!edit?.highlight) return [];
  const q = pivot.quaternion;
  const slots = haloSlots();
  const key = `${slots.join()}|${[q.x, q.y, q.z, q.w].map((v) => v.toFixed(4)).join()}|${haloStamp}`;
  if (key !== hiddenKey) {
    hiddenKey = key;
    const st = edit.shown;
    hiddenVal = slots.filter((s) => drawnAt(st, s) && !slotSeen(st, s));
  }
  return hiddenVal;
}
/** Goes up whenever the haloed pieces may have changed (placeHalos), so hiddenHalos looks again. */
let haloStamp = 0;

/**
 * The arrow to haloed pieces the 3D view doesn't show well: a lit purple tube in the
 * scene, as one would draw on a whiteboard to say "look here". It starts thin on the side
 * of the puzzle facing the viewer, off to one side, runs around the puzzle just inside the
 * edge of the view, then turns in and ends in a head pointing straight at those pieces.
 * It thickens toward the head and lighter chevrons run along it toward the head, so which
 * way to follow it is plain even when its head is behind the puzzle (where it is drawn
 * faintly). It casts a shadow, which shows how far it is from the puzzle. It is rebuilt as
 * the view turns, so it always starts on the near side; it fades out once every haloed
 * piece is turned well toward the viewer, and back in when one isn't. A tap on it turns
 * the view to them.
 */
/** Sizes as on the X-Cube, whose reach is `reach`; on another puzzle all scale with its reach, so the arrow looks the same in the view, but for `clear`, the least space between the head's point and the piece it points at. */
const HALO_ARROW = { reach: 3.28, radius: 3.65, clear: 0.6, tube: 0.085, tubeStart: 0.03, head: 0.55, headWidth: 0.26, gap: 0.62, fadeMs: 300, chevrons: 5, chevronMs: 1600 };
let haloArrow: any = null;
let haloArrowKey = "";
let haloArrowFade = { value: 0, target: 0, t: 0 };
/**
 * The middle of the piece drawn in spot s, in the puzzle's frame: its spot, on a puzzle of
 * cells; a solid piece's own middle, since its spot may lie well outside it (a Pyraminx
 * tip's is 5.2 from the middle, the whole puzzle 1.84). An empty spot is its spot.
 */
/** How far the puzzle reaches from its middle, solved: its farthest corner, or its own `reach`. The view fits a sphere this big. */
const reaches = new WeakMap<PuzzleDef, number>();
function puzzleReach(puzzle: PuzzleDef): number {
  let r = reaches.get(puzzle);
  if (r === undefined) {
    r = puzzle.reach ?? 0;
    if (!r) for (const piece of puzzle.pieces) {
      const home = puzzle.slotPos[piece.home];
      for (const face of piece.faces) for (const v of face.vertices)
        r = Math.max(r, Math.hypot(home[0] + v[0], home[1] + v[1], home[2] + v[2]));
    }
    reaches.set(puzzle, r);
  }
  return r;
}
/** The corners of the piece drawn in spot s, in the puzzle's frame; an empty spot's, a unit box about it. */
function spotCorners(s: number): any[] {
  const st = edit?.shown ?? app.current, id = st.occ[s];
  const at = new THREE.Vector3(...P.slotPos[s]);
  if (id < 0) return [-0.5, 0.5].flatMap((x) => [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].map((z) => at.clone().add(new THREE.Vector3(x, y, z)))));
  return P.pieces[id].faces.flatMap((f) => f.vertices).map((v) => at.clone().add(new THREE.Vector3(...matVec(ROTATIONS[st.ori[s]], v))));
}
function spotMiddle(s: number): any {
  const st = edit?.shown ?? app.current, id = st.occ[s];
  const at = new THREE.Vector3(...P.slotPos[s]);
  if (id < 0) return at;
  const corners = P.pieces[id].faces.flatMap((f) => f.vertices);
  return at.add(new THREE.Vector3(...matVec(ROTATIONS[st.ori[s]], centroid(corners))));
}

function placeHaloArrow() {
  const hidden = edit && !shapeAnim ? hiddenHalos() : [];
  const now = performance.now();
  const dt = Math.min(1, (now - (haloArrowFade.t || now)) / HALO_ARROW.fadeMs);
  haloArrowFade.t = now;
  haloArrowFade.target = hidden.length ? 1 : 0;
  haloArrowFade.value += Math.sign(haloArrowFade.target - haloArrowFade.value) * Math.min(Math.abs(haloArrowFade.target - haloArrowFade.value), reduceMotionView() ? 1 : dt);
  if (!edit || (!hidden.length && haloArrowFade.value <= 0)) {
    if (haloArrow) haloArrow.visible = false;
    return;
  }
  const eye = pivot.worldToLocal(camera.position.clone()).normalize();
  // One piece at a time, the one nearest to coming into view: an arrow aimed between
  // several points at none of them. Once it is in view, the arrow goes on to the next.
  const nearest = [...hidden].sort((a, b) => spotMiddle(b).normalize().dot(eye) - spotMiddle(a).normalize().dot(eye))[0];
  const aim: number[] = nearest !== undefined ? [nearest] : (haloArrow?.userData.slots ?? []);
  if (!aim.length) return;
  const key = `${aim.join()}|${camera.zoom.toFixed(2)}|${eye.toArray().map((v: number) => v.toFixed(2)).join()}`;
  if (key !== haloArrowKey || !haloArrow) {
    haloArrowKey = key;
    buildHaloArrow(eye, aim);
  }
  haloArrow.visible = true;
  const shown = haloArrowFade.value;
  for (const m of haloArrow.userData.mats) m.opacity = m.userData.full * shown;
  for (const m of haloArrow.userData.casters) m.castShadow = shown > 0.5;
  // The chevrons run toward the head, each fading in at the start and out at the head.
  const { chevrons, curve } = haloArrow.userData;
  const phase = reduceMotionView() ? 0 : (now % HALO_ARROW.chevronMs) / HALO_ARROW.chevronMs;
  const viewer = pivot.worldToLocal(camera.position.clone());
  chevrons.forEach((c: any, i: number) => {
    const u = (i + phase) / chevrons.length;
    const at = curve.getPointAt(u), toViewer = viewer.clone().sub(at).normalize();
    // On the tube's surface facing the viewer, pointing along the tube as seen.
    const along = curve.getTangentAt(u).projectOnPlane(toViewer);
    if (along.lengthSq() < 1e-8) along.copy(new THREE.Vector3(0, 1, 0).projectOnPlane(toViewer));
    along.normalize();
    c.position.copy(at).addScaledVector(toViewer, tubeRadius(u) * haloArrow.userData.k * 1.15);
    c.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(along, toViewer), along, toViewer));
    c.scale.setScalar(0.6 + 0.6 * u);
    c.material.opacity = shown * Math.min(1, u * 6, (1 - u) * 6);
  });
  // Where it is on screen, so the Hide pill can keep off it.
  const el = renderer.domElement as HTMLElement;
  haloArrow.userData.screen = haloArrow.userData.pts.filter((_: any, i: number) => i % 3 === 0).map((p: any) => toScreen(el, p));
}

/**
 * Where the arrow's head points and from which way: at the pieces' middle, straight in from
 * outside it, unless another piece is in the way on that line (a Pyraminx center lies
 * under its tip, and the arrow pointed at the tip); then square to the piece's sticker that
 * faces the viewer most, at its middle, or the next one that nothing covers. tipAt is how
 * far from that point along the line the head's point is: as far as on the X-Cube, and
 * clear of the pieces themselves (a Pyraminx's are big for the view).
 */
function haloArrowAim(eye: any, slots: number[], k: number): { center: any; out: any; tipAt: number; clear: boolean } {
  const middle = new THREE.Vector3();
  for (const t of slots) middle.add(spotMiddle(t));
  middle.multiplyScalar(1 / slots.length);
  const ways: { center: any; out: any }[] = [{ center: middle, out: middle.lengthSq() > 1e-6 ? middle.clone().normalize() : new THREE.Vector3(0, 1, 0) }];
  const st = edit?.shown ?? app.current;
  if (slots.length === 1 && st.occ[slots[0]] >= 0) {
    const s = slots[0], at = new THREE.Vector3(...P.slotPos[s]), turn = ROTATIONS[st.ori[s]];
    ways.push(...P.pieces[st.occ[s]].faces.filter((f) => f.sticker)
      .map((f) => ({ center: at.clone().add(new THREE.Vector3(...matVec(turn, centroid(f.vertices)))), out: new THREE.Vector3(...matVec(turn, f.normal)).normalize() }))
      .sort((a, b) => b.out.dot(eye) - a.out.dot(eye)));
  }
  // Each other piece, by its faces' planes in the puzzle's frame: a point is inside it when behind all of them.
  const others: { n: any; d: number }[][] = [];
  for (let s = 0; s < P.numSlots; s++) {
    const id = st.occ[s];
    if (id < 0 || slots.includes(s)) continue;
    const at = new THREE.Vector3(...P.slotPos[s]), turn = ROTATIONS[st.ori[s]];
    others.push(P.pieces[id].faces.map((f) => {
      const n = new THREE.Vector3(...matVec(turn, f.normal));
      return { n, d: n.dot(at.clone().add(new THREE.Vector3(...matVec(turn, f.vertices[0])))) };
    }));
  }
  const inside = (p: any) => others.some((planes) => planes.every(({ n, d }) => n.dot(p) < d - 1e-3));
  const corners = slots.flatMap(spotCorners);
  const tipFor = ({ center, out }: { center: any; out: any }) =>
    Math.max(k * (HALO_ARROW.gap + (center.length() > 0 ? 0.25 : 0.5)), Math.max(...corners.map((v) => v.clone().sub(center).dot(out))) + HALO_ARROW.clear);
  for (const way of ways) {
    const tipAt = tipFor(way);
    if (![...Array(24).keys()].some((i) => inside(way.center.clone().addScaledVector(way.out, (tipAt * (i + 1)) / 24)))) return { ...way, tipAt, clear: true };
  }
  return { ...ways[0], tipAt: tipFor(ways[0]), clear: false };
}

/** The arrow tube's radius at u along it (0 at its start, 1 at the head), as on the X-Cube: thin at the start, thickening toward the head. */
function tubeRadius(u: number): number {
  return (HALO_ARROW.tubeStart + (HALO_ARROW.tube - HALO_ARROW.tubeStart) * Math.min(1, u * 1.6)) / camera.zoom;
}

/** Builds the arrow from the side facing the viewer (eye, a unit vector in the puzzle's frame) to the pieces in slots. */
function buildHaloArrow(eye: any, slots: number[]) {
  if (haloArrow) {
    pivot.remove(haloArrow);
    disposeTree(haloArrow);
  }
  const k = puzzleReach(P) / HALO_ARROW.reach;
  const { center, out, tipAt, clear } = haloArrowAim(eye, slots, k);
  let tip = center.clone().addScaledVector(out, tipAt);
  let base = tip.clone().addScaledVector(out, k * HALO_ARROW.head);
  const R = HALO_ARROW.radius * k;
  // Straight in along the head's line for its last stretch, so the tube meets the head's base:
  // from where that line leaves the circle (R), or a head's length past the base.
  const co = center.dot(out), disc = co * co - center.lengthSq() + R * R;
  const above = center.clone().addScaledVector(out, Math.max(disc > 0 ? -co + Math.sqrt(disc) : 0, tipAt + 2 * k * HALO_ARROW.head));
  // The run around the puzzle, by angle from the viewer (polar) and around the line of
  // sight (azimuth, 0 toward the target): it starts off to one side and swings round as it
  // goes, so it reads as curving around the puzzle, not as a line straight away from the viewer.
  const toward = above.clone().normalize();
  let u = toward.clone().sub(eye.clone().multiplyScalar(toward.dot(eye)));
  if (u.lengthSq() < 1e-4) u = new THREE.Vector3(0, 1, 0).applyQuaternion(pivot.quaternion.clone().invert()).projectOnPlane(eye);
  u.normalize();
  const w = new THREE.Vector3().crossVectors(eye, u);
  const total = eye.angleTo(above);
  const th0 = 0.95, ps0 = -1.2;
  const around = (t: number) => {
    const th = th0 + (total - th0) * t, ps = ps0 * (1 - t) * (1 - t);
    return eye.clone().multiplyScalar(Math.cos(th)).add(u.clone().multiplyScalar(Math.cos(ps) * Math.sin(th))).add(w.clone().multiplyScalar(Math.sin(ps) * Math.sin(th))).multiplyScalar(R);
  };
  // Around, then in toward the pieces: the last stretch drops from the sphere to the head's base.
  const lead = Array.from({ length: 24 }, (_, i) => around(i / 26));
  const turnIn = above.clone().lerp(base, 0.55);
  // Keep the arrow within the viewport even when zoom crops the puzzle.
  const insideView = (p: any) => {
    if (camera.zoom <= 1) return p;
    const projected = pivot.localToWorld(p.clone()).project(camera);
    projected.x = Math.max(-0.65, Math.min(0.65, projected.x));
    projected.y = Math.max(-0.65, Math.min(0.65, projected.y));
    return pivot.worldToLocal(projected.unproject(camera));
  };
  const source = new THREE.CatmullRomCurve3([...lead, above, turnIn, base], false, "centripetal");
  let curve: any = source;
  if (camera.zoom > 1) {
    const points = source.getSpacedPoints(80).map(insideView);
    const clipped = new THREE.CurvePath();
    for (let i = 1; i < points.length; i++)
      if (points[i].distanceToSquared(points[i - 1]) > 1e-12) clipped.add(new THREE.LineCurve3(points[i - 1], points[i]));
    curve = clipped;
  }
  tip = insideView(tip); base = curve.getPointAt(1);
  const pts = curve.getSpacedPoints(80);

  const group = new THREE.Group();
  const mats: any[] = [];
  const casters: any[] = [];
  const add = (m: any, order: number) => {
    m.renderOrder = order;
    m.layers.set(HALO_ARROW_LAYER);
    group.add(m);
  };
  // The tube, thickening from its start to the head.
  const tubeGeo = new THREE.TubeGeometry(curve, 96, 1, 12, false);
  {
    const pos = tubeGeo.attributes.position;
    const rings = 97, perRing = 13;
    for (let i = 0; i < rings; i++) {
      const c = curve.getPointAt(i / 96);
      const r = tubeRadius(i / 96) * k;
      for (let j = 0; j < perRing; j++) {
        const k = i * perRing + j;
        const v = new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)).sub(c).multiplyScalar(r).add(c);
        pos.setXYZ(k, v.x, v.y, v.z);
      }
    }
    tubeGeo.computeVertexNormals();
  }
  const headGeo = new THREE.ConeGeometry(k * HALO_ARROW.headWidth / camera.zoom, Math.max(0.01, tip.distanceTo(base)), 24);
  const placeHead = (m: any) => {
    m.position.copy(base.clone().add(tip).multiplyScalar(0.5));
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.clone().sub(base).normalize());
  };
  // Lit, where nothing is in front of it.
  const lit = new THREE.MeshStandardMaterial({ color: HALO.color, roughness: 0.35, metalness: 0, transparent: true, depthWrite: true });
  lit.userData.full = 1;
  mats.push(lit);
  const tube = new THREE.Mesh(tubeGeo, lit), head = new THREE.Mesh(headGeo, lit);
  placeHead(head);
  for (const m of [tube, head]) {
    add(m, 12);
    casters.push(m);
  }
  // Faintly, where the puzzle is in front of it.
  const faint = new THREE.MeshBasicMaterial({ color: HALO.color, transparent: true, depthWrite: false, depthFunc: THREE.GreaterDepth });
  faint.userData.full = 0.35;
  mats.push(faint);
  const tube2 = new THREE.Mesh(tubeGeo, faint), head2 = new THREE.Mesh(headGeo, faint);
  placeHead(head2);
  add(tube2, 11);
  add(head2, 11);
  // Chevrons running along it toward the head: flat triangles laid on the tube's near side,
  // turned to the viewer (cones centered on the tube had their points buried in it).
  const cw = k * HALO_ARROW.tube * 1.9 / camera.zoom, ch = k * HALO_ARROW.tube * 2.2 / camera.zoom;
  const chevronGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-cw, -ch / 2, 0), new THREE.Vector3(cw, -ch / 2, 0), new THREE.Vector3(0, ch / 2, 0)]);
  const chevrons = Array.from({ length: HALO_ARROW.chevrons }, () => {
    const m = new THREE.Mesh(chevronGeo, new THREE.MeshBasicMaterial({ color: 0xe2c4ff, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    add(m, 13);
    return m;
  });
  // A fatter, unseen tube along the arrow: what a tap has to hit.
  const hit = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.42 * k, 8, false), new THREE.MeshBasicMaterial({ visible: false }));
  hit.layers.set(HALO_ARROW_LAYER);
  group.add(hit);
  group.userData = { mats, casters, hit, slots, curve, chevrons, pts, k, tip, base, clear, screen: [], zoom: camera.zoom, start: curve.getPointAt(0.04), mid: curve.getPointAt(0.3) };
  haloArrow = group;
  pivot.add(group);
}

/** Whether a tap at (clientX, clientY) lands on the arrow. */
function hitsHaloArrow(el: HTMLElement, clientX: number, clientY: number): boolean {
  if (!haloArrow?.visible || haloArrowFade.value < 0.5) return false;
  const r = el.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.layers.set(HALO_ARROW_LAYER);
  ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
  if (ray.intersectObject(haloArrow.userData.hit, false).length > 0) return true;
  if (camera.zoom <= 1) return false;
  // A zoomed arrow can collapse against the view edge in projection; use its drawn
  // screen path as a touch target even where its 3D tube points toward the eye.
  const x = clientX - r.left, y = clientY - r.top;
  const points: [number, number][] = haloArrow.userData.screen;
  return points.some(([px, py], i) => {
    const [qx, qy] = points[Math.min(i + 1, points.length - 1)];
    const dx = qx - px, dy = qy - py, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / length)) : 0;
    return Math.hypot(x - px - t * dx, y - py - t * dy) <= 14;
  });
}

/**
 * The arrow's tap: the view Show turns to, so the two agree. Where that view still leaves a
 * haloed piece out of sight (a halo spread around the puzzle), the arrow would stay and a
 * second tap do nothing new, so then it turns to the pieces it can't show now instead.
 */
function showHiddenHalos() {
  if (!edit) return;
  resetViewZoom();
  const shown = highlightView();
  if (shown) {
    const own = pivot.quaternion.clone();
    pivot.quaternion.copy(shown);
    pivot.updateMatrixWorld(true);
    const left = haloSlots().filter((s) => drawnAt(edit!.shown, s) && !slotSeen(edit!.shown, s));
    pivot.quaternion.copy(own);
    pivot.updateMatrixWorld(true);
    if (!left.length) return goToView([shown.x, shown.y, shown.z, shown.w]);
  }
  const st = edit.shown, hidden = hiddenHalos();
  if (solidSpots()) return showPlacementSpots(hidden);
  const faces: [number, number][] = [];
  for (const s of hidden) for (let d = 0; d < 6; d++) if (bareFace(st, s, d) && edit.view[s * 6 + d]) faces.push([s, d]);
  if (!faces.length) for (const s of hidden) for (let d = 0; d < 6; d++) if (bareFace(st, s, d)) faces.push([s, d]);
  showFaces(st, faces);
}

/**
 * Puts the halo's Hide pill beside the haloed pieces: just past them on the side away
 * from the middle of the puzzle as drawn (above, if they are at the middle), inside the view.
 */
function placeHidePill() {
  const pill = $("halo-hide");
  if (!edit?.highlight || pill.hidden) return;
  const el = renderer.domElement as HTMLElement;
  const at = (v: any) => toScreen(el, v);
  const pts = haloSlots().map((t) => at(spotMiddle(t)));
  const mid = [0, 1].map((k) => pts.reduce((a, q) => a + q[k], 0) / pts.length);
  const center = at(new THREE.Vector3());
  // How big a piece is on screen, from a step across the view at the puzzle's center.
  const across = new THREE.Vector3(1, 0, 0).applyQuaternion(pivot.quaternion.clone().invert());
  const unit = Math.hypot(at(across)[0] - center[0], at(across)[1] - center[1]);
  let dx = mid[0] - center[0], dy = mid[1] - center[1];
  const len = Math.hypot(dx, dy);
  if (len < unit * 0.4) (dx = 0), (dy = -1);
  else (dx /= len), (dy /= len);
  const hw = pill.offsetWidth / 2, hh = pill.offsetHeight / 2;
  // Clear of the whole puzzle as drawn, out past its edge on the haloed pieces' side: the
  // halo and the arrow mark the pieces, so the pill needn't sit beside them.
  const drawn: [number, number][] = [];
  // A cell is a unit box about its spot; a solid piece (a Pyraminx's) is measured by its own corners, since its spot may lie well outside it.
  const solid = solidSpots();
  for (let s = 0; s < P.numSlots; s++) {
    if (!draftFilled(edit, s)) continue;
    if (!solid) drawn.push(at(new THREE.Vector3(...P.slotPos[s])));
    else for (const v of P.pieces[edit.shown.occ[s]].faces.flatMap((f) => f.vertices))
      drawn.push(at(new THREE.Vector3(...matVec(ROTATIONS[edit.shown.ori[s]], v)).add(new THREE.Vector3(...P.slotPos[s]))));
  }
  const haloPts: [number, number][] = haloSlots().flatMap((t) => !solid ? [at(new THREE.Vector3(...P.slotPos[t]))]
    : P.pieces[edit!.shown.occ[t]].faces.flatMap((f) => f.vertices).map((v) => at(new THREE.Vector3(...matVec(ROTATIONS[edit!.shown.ori[t]], v)).add(new THREE.Vector3(...P.slotPos[t])))));
  const edge = (cx: number, cy: number) => Math.max(...drawn.map(([px, py]) => (px - center[0]) * cx + (py - center[1]) * cy)) + unit * (solid ? 0.25 : 0.75);
  // Off the halo's arrow: the first of the ways round (straight out, then turning further each try) that clears it.
  const arrowPts: [number, number][] = haloArrow?.visible && haloArrowFade.value > 0 ? haloArrow.userData.screen : [];
  let x = 0, y = 0;
  for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, Math.PI]) {
    const cx = dx * Math.cos(turn) - dy * Math.sin(turn), cy = dx * Math.sin(turn) + dy * Math.cos(turn);
    const far = edge(cx, cy) + Math.abs(cx) * hw + Math.abs(cy) * hh;
    x = Math.min(el.clientWidth - hw - 4, Math.max(hw + 4, center[0] + cx * far));
    y = Math.min(el.clientHeight - hh - 4, Math.max(hh + 4, center[1] + cy * far));
    // Kept inside the view, it may be pushed back over the puzzle: then not over a haloed piece either.
    const over = (pts: [number, number][], pad: number) => pts.some(([px, py]) => Math.abs(px - x) < hw + pad && Math.abs(py - y) < hh + pad);
    if (!over(arrowPts, 10) && !over(haloPts, 4)) break;
  }
  pill.style.left = `${x}px`;
  pill.style.top = `${y}px`;
}

// In the flat view, halos hide each other but nothing else does: a haloed piece hides
// the halos behind it, so its stickers aren't buried under the glow of every haloed
// piece behind it. Drawn after everything else: one mesh clears the depth buffer
// (haloClearer), each haloed piece's body is drawn into it alone, with no color
// (haloBodies), then the halos test against it.
const haloBodies: any[] = [];
let haloClearer: any = null;
const HALO_VIEWS = [0, 1, 2, 3, 4, 5].map((d) => FLAT_HALO_LAYER + d);

/**
 * What a hint circles: a ring in the halo's purple with a dark casing, as Lost? marks the
 * sticker it asks about, drawn over everything so neighbors don't cut it.
 * - A sticker (one its colors can't tell from another of the same color on its piece):
 *   the ring lies on it. In the 3D view it shows only while the sticker faces the viewer, so
 *   it never shows through the puzzle; the flat view has its own copy on the sticker's face.
 * - A whole piece (face -1; one the halo can't tell from others it marks): in the 3D view
 *   the ring stands at the piece's middle, turned to the viewer every frame, as big as the
 *   largest circle around the piece's middle inside its outline on screen (the convex hull
 *   of its eight corners as drawn); it shows while some face of the piece is seen. The flat
 *   view rings each of the piece's faces it shows.
 */
const markRings: { view: any; flats: any[] }[] = [];
/** The ring's size: its outer edge (radius plus tube) is the inscribed sphere of a piece. */
const MARK_RADIUS = 0.42, MARK_TUBE = 0.075;
function markRing() {
  const group = new THREE.Group();
  for (const [w, c] of [[MARK_TUBE, 0x111111], [0.045, HALO.color]] as const) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(MARK_RADIUS, w, 10, 48), new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, toneMapped: false }));
    ring.renderOrder = 10 + (c === HALO.color ? 1 : 0);
    group.add(ring);
  }
  return group;
}
/**
 * The radius, in world units at the piece's middle, of the largest circle around its
 * middle that fits inside its outline as the 3D view draws it: its eight corners projected,
 * their convex hull, and the nearest of the hull's sides to the projected middle.
 */
function insetRadius(slot: number): number {
  const w = renderer.domElement.clientWidth || 1, h = renderer.domElement.clientHeight || 1;
  const px = (p: readonly number[]) => {
    const v = pivot.localToWorld(new THREE.Vector3(p[0], p[1], p[2])).project(camera);
    return [(v.x * w) / 2, (v.y * h) / 2];
  };
  const c = P.slotPos[slot], a = 0.985 / 2;
  const pts = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => px([c[0] + x * a, c[1] + y * a, c[2] + z * a])))).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  // Andrew's monotone chain.
  const cross = (o: number[], p: number[], q: number[]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (list: number[][]) => {
    const out: number[][] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  const hull = [...half(pts), ...half([...pts].reverse())];
  const m = px(c);
  let r = Infinity;
  hull.forEach((p, i) => {
    const q = hull[(i + 1) % hull.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    r = Math.min(r, Math.abs(cross(p, q, m)) / len);
  });
  // Pixels to world units at the middle's depth.
  const depth = pivot.localToWorld(new THREE.Vector3(...c)).applyMatrix4(camera.matrixWorldInverse).z;
  const perPx = (2 * Math.abs(depth) * Math.tan((camera.fov * Math.PI) / 360)) / (h * camera.zoom);
  return Number.isFinite(r) ? r * perPx : MARK_RADIUS + MARK_TUBE;
}

/** Shows each 3D-view ring only while what it marks faces the viewer, a piece's turned to the viewer and sized. */
function showMarks() {
  if (!edit) return;
  edit.marks.forEach((m, i) => {
    const r = markRings[i];
    if (!r?.view.parent) return;
    if (solidSpots()) {
      const face = placedFaces[m.slot]?.[markFace(m)];
      r.view.visible = !!face && placedFaceView(m.slot, face, eyeFrom(pivot.quaternion), 0.2) > 0;
      return;
    }
    if (m.face >= 0) {
      r.view.visible = faceView(edit!.shown, m.slot, m.face, 0.2) > 0;
      return;
    }
    r.view.visible = [0, 1, 2, 3, 4, 5].some((d) => faceView(edit!.shown, m.slot, d, 0.2) > 0);
    pivot.updateMatrixWorld(true);
    r.view.quaternion.copy(pivot.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(camera.quaternion));
    r.view.scale.setScalar(insetRadius(m.slot) / (MARK_RADIUS + MARK_TUBE));
  });
}


/** Puts halos on the piece in each highlighted slot of the shown state, and removes the rest. */
function placeHalos() {
  for (const h of [...halos, ...faceHaloCache.values(), ...haloBodies, ...hintGhosts, ...markRings.flatMap((r) => [r.view, ...r.flats])]) h.parent?.remove(h);
  haloClearer?.parent?.remove(haloClearer);
  haloStamp++;
  const marked = edit?.highlight ? haloSlots() : null;
  if (!edit || !marked) return;
  marked.filter((t) => !draftFilled(edit!, t) && !ghosts.some((g) => g.parent && g.userData.slot === t)).forEach((t, i) => {
    const g = (hintGhosts[i] ??= ghostBox());
    g.userData.slot = t;
    g.position.set(...P.slotPos[t]);
    pivot.add(g);
  });
  edit.marks.forEach((m, i) => {
    const r = (markRings[i] ??= { view: markRing(), flats: [] });
    const face = solidSpots() ? placedFaces[m.slot]?.[markFace(m)] : undefined;
    if (face) {
      const n = new THREE.Vector3(...face.normal);
      const ring = (g: any, layer: number) => {
        g.position.set(...face.center).addScaledVector(n, 0.018);
        g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        g.scale.setScalar(face.radius / (MARK_RADIUS + MARK_TUBE));
        g.traverse((o: any) => o.layers.set(layer));
        pivot.add(g);
      };
      ring(r.view, HALO_LAYER);
      const seenBy = netCams.find(({ flat }) => dot(flat.normal, face.normal) > 1 - 1e-6);
      if (seenBy) ring((r.flats[0] ??= markRing()), seenBy.layer);
      return;
    }
    // A sticker's face, or each face a whole piece shows.
    const faces = m.face >= 0 ? [m.face] : [0, 1, 2, 3, 4, 5].filter((d) => bareFace(edit!.shown, m.slot, d));
    while (r.flats.length < faces.length) r.flats.push(markRing());
    const place = (g: any, layer: number, face: number) => {
      const n = new THREE.Vector3(...DIRS[face]);
      g.position.set(...P.slotPos[m.slot]).addScaledVector(n, 0.53);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      g.scale.setScalar(1);
      g.traverse((o: any) => o.layers.set(layer));
      pivot.add(g);
    };
    faces.forEach((f, k) => place(r.flats[k], FLAT_HALO_LAYER + f, f));
    if (m.face >= 0) place(r.view, HALO_LAYER, m.face);
    else {
      r.view.position.set(...P.slotPos[m.slot]);
      r.view.traverse((o: any) => o.layers.set(HALO_LAYER));
      pivot.add(r.view);
    }
  });
  showMarks();
  // The rest is the flat view's. A solid piece's halo is a glow around each of its faces
  // there (faceHalos); a cell's, a glow around its box.
  if (!haloClearer) {
    haloClearer = new THREE.Mesh(new THREE.PlaneGeometry(1e-3, 1e-3), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true }));
    haloClearer.frustumCulled = false;
    haloClearer.renderOrder = 2.9;
    haloClearer.onBeforeRender = (r: any) => r.clearDepth();
    for (const l of HALO_VIEWS) haloClearer.layers.enable(l);
    haloClearer.layers.disable(0);
  }
  pivot.add(haloClearer);
  let b = 0;
  const free = halos.filter((h) => !h.parent);
  const add = (on: any, layer: number) => {
    const h = free.length ? free.pop() : haloMesh("glow");
    if (!halos.includes(h)) halos.push(h);
    h.layers.set(layer);
    on.add(h);
  };
  for (const s of marked) {
    // A piece put in is drawn as a blank until the shape is one the puzzle can have.
    const on = drawnAt(edit.shown, s);
    if (!on) continue;
    if (solidSpots()) {
      faceHalos(on, s);
      continue;
    }
    if (b === haloBodies.length) {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.985, 0.985, 0.985), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, transparent: true }));
      body.renderOrder = 2.95;
      for (const l of HALO_VIEWS) body.layers.enable(l);
      body.layers.disable(0);
      haloBodies.push(body);
    }
    on.add(haloBodies[b++]);
    for (let d = 0; d < 6; d++) if (bareFace(edit.shown, s, d)) add(on, FLAT_HALO_LAYER + d);
  }
}

/**
 * The flat-view halo of a solid piece (a Pyraminx's, which no box fits): on each of its faces
 * with a sticker that a flat-view face looks straight at, a soft purple glow around the
 * face's outline, as the box halo is around a cell, seen only by that face's camera. It lies
 * in the face's own plane: each pixel is purple by how near it is to the outline (inside it,
 * nothing), so it needs no body to hide it. Drawn over everything, after the depth is cleared.
 */
const faceHaloCache = new Map<string, any>();
function faceHalos(on: any, s: number) {
  const st = edit!.shown, id = st.occ[s];
  if (id < 0) return;
  const turn = ROTATIONS[st.ori[s]];
  const reach = HALO.glow.reach * puzzleReach(P) / HALO_ARROW.reach * 1.6;
  P.pieces[id].faces.forEach((f, i) => {
    if (!f.sticker) return;
    const n = matVec(turn, f.normal);
    const nc = netCams.find(({ flat }) => dot(flat.normal, n) > 1 - 1e-6);
    if (!nc) return;
    const key = `${id}:${i}`;
    let m = faceHaloCache.get(key);
    if (!m) {
      m = faceHaloMesh(f.vertices, f.normal, reach);
      faceHaloCache.set(key, m);
    }
    m.layers.set(nc.layer);
    on.add(m);
  });
}

/** A glow around a convex polygon (vertices counterclockwise from outside), in its plane, reaching `reach` out from its edges. */
function faceHaloMesh(vertices: readonly Vec3[], normal: Vec3, reach: number): any {
  const n = new THREE.Vector3(...normal).normalize();
  const mid = new THREE.Vector3(...centroid(vertices));
  const u = new THREE.Vector3(...vertices[0]).sub(mid).normalize(), v = new THREE.Vector3().crossVectors(n, u);
  const flat = vertices.map((p) => { const d = new THREE.Vector3(...p).sub(mid); return new THREE.Vector2(d.dot(u), d.dot(v)); });
  const lo = new THREE.Vector2(Infinity, Infinity), hi = new THREE.Vector2(-Infinity, -Infinity);
  for (const q of flat) lo.min(q), hi.max(q);
  lo.subScalar(reach), hi.addScalar(reach);
  const corners = [[lo.x, lo.y], [hi.x, lo.y], [hi.x, hi.y], [lo.x, hi.y]];
  const at = (x: number, y: number) => mid.clone().addScaledVector(u, x).addScaledVector(v, y).addScaledVector(n, 0.004);
  const geo = new THREE.BufferGeometry().setFromPoints([0, 1, 2, 0, 2, 3].map((k) => at(corners[k][0], corners[k][1])));
  geo.setAttribute("inPlane", new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((k) => corners[k]), 2));
  const edges = flat.map((a, k) => { const b = flat[(k + 1) % flat.length]; return new THREE.Vector4(a.x, a.y, b.x, b.y); });
  while (edges.length < 8) edges.push(edges[edges.length - 1].clone());
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(HALO.color) }, edges: { value: edges.slice(0, 8) }, count: { value: Math.min(8, flat.length) }, reach: { value: reach }, shape: { value: HALO.glow.shape } },
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    vertexShader: `
      attribute vec2 inPlane;
      varying vec2 vFlat;
      void main() { vFlat = inPlane; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 color;
      uniform vec4 edges[8];
      uniform int count;
      uniform float reach;
      uniform float shape;
      varying vec2 vFlat;
      void main() {
        float dist = 1e9;
        bool inside = true;
        for (int i = 0; i < 8; i++) {
          if (i >= count) break;
          vec2 a = edges[i].xy, b = edges[i].zw, e = b - a, w = vFlat - a;
          if (e.x * w.y - e.y * w.x < 0.0) inside = false;
          dist = min(dist, length(w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0)));
        }
        if (inside) discard;
        float k = 1.0 - clamp(dist / reach, 0.0, 1.0);
        if (k <= 0.0) discard;
        gl_FragColor = vec4(color, pow(k, shape));
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 3;
  m.frustumCulled = false;
  return m;
}

/** How well the 3D view shows face d of slot s now: the cosine toward the camera, or -1 if it faces away, is edge-on or is blocked. */
/** Whether face d of slot s is bare: by the shape being edited while editing, else by st. */
function bareFace(st: State, s: number, d: number): boolean {
  if (!edit) return isExposed(st, s, d);
  const n = gridOf(P).slotNeighbor[s * 6 + d];
  return (draftFilled(edit, s) || hintGhostAt(s)) && n !== -2 && !(n >= 0 && draftFilled(edit, n));
}

function faceView(st: State, s: number, d: number, minCos = 0.2): number {
  const drawn = drawnAt(st, s);
  // While editing, the shape being edited decides what is there: a piece taken off is
  // not, and one put in is (as a blank).
  // A glass box stands for what is in its own spot; it doesn't cover the face behind it.
  const there = (t: number) => (edit ? draftFilled(edit, t) || (t === s && hintGhostAt(t)) : st.occ[t] >= 0);
  const n = gridOf(P).slotNeighbor[s * 6 + d];
  if (!drawn || !there(s) || n === -2 || (n >= 0 && there(n))) return -1;
  pivot.updateMatrixWorld(true);
  const p = P.slotPos[s], v = DIRS[d];
  // A glass box is smaller than a piece: look at its own face.
  const out = drawn.geometry?.parameters?.width === GHOST_SIZE ? GHOST_SIZE / 2 - 0.02 : 0.45;
  const target = pivot.localToWorld(new THREE.Vector3(p[0] + v[0] * out, p[1] + v[1] * out, p[2] + v[2] * out));
  const cos = new THREE.Vector3(...v).applyQuaternion(pivot.quaternion).dot(camera.position.clone().sub(target).normalize());
  if (cos < minCos) return -1;
  const ray = new THREE.Raycaster(camera.position, target.clone().sub(camera.position).normalize());
  ray.layers.set(0);
  ray.layers.enable(HALO_LAYER); // where a shape hint's glass box is
  // The first piece the ray meets that is drawn: one taken off in the editor is hidden, not gone.
  for (const h of ray.intersectObjects(pivot.children, true)) {
    if (h.object.parent === interiorMesh && interiorMesh?.visible) return -1;
    let o = h.object;
    while (o.parent && o.parent !== pivot) o = o.parent;
    if ((!meshes.includes(o) && !blanks.includes(o) && o !== drawn) || !o.visible) continue;
    return o === drawn ? cos : -1;
  }
  return -1;
}

/** How many of slot s's exposed faces the 3D view shows now, unblocked. */
function facesSeen(st: State, s: number): number {
  let n = 0;
  for (let d = 0; d < 6; d++) if (faceView(st, s, d) > 0) n++;
  return n;
}

/** The pivot rotation that looks at the puzzle from direction v (puzzle frame), keeping up up (or front or back, looking from above or below). */
function lookFrom(v: any): any {
  const z = v.clone().normalize();
  const up = Math.abs(z.y) > 0.9 ? new THREE.Vector3(0, 0, z.y > 0 ? -1 : 1) : new THREE.Vector3(0, 1, 0);
  const x = new THREE.Vector3().crossVectors(up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).invert();
}

/**
 * Looks from v with the direction the person holds up kept up on screen (or, looking along
 * it, their front kept toward the top or bottom), in the puzzle's own coordinates, by the
 * hold shown (turned over or not). On the cubes, held white up and green front, this is
 * lookFrom; a Pyraminx is held point up.
 */
function lookFromHeld(v: any): any {
  const { up, front } = heldAxes();
  const z = v.clone().normalize(), along = z.dot(up);
  const top = Math.abs(along) > 0.9 ? front.multiplyScalar(along > 0 ? -1 : 1) : up;
  const x = new THREE.Vector3().crossVectors(top, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).invert();
}

/** Up and front as the person holds the puzzle (the hold shown, turned over or not), in the puzzle's own coordinates. */
function heldAxes(): { up: any; front: any } {
  const grip = heldGrip();
  const up = new THREE.Vector3(...(grip.tumbleUp ?? P.landmarkDirs[grip.directions[0].direction])).normalize();
  const front = new THREE.Vector3(...P.landmarkDirs[grip.directions[1].direction]);
  front.addScaledVector(up, -front.dot(up)).normalize();
  return { up, front };
}

/**
 * Turns the 3D view to show the highlighted pieces' stickers best (for a shape problem,
 * all their faces): the most of them unblocked, then each as squarely as possible. Tries the preset views and looking from
 * between the stickers' directions. Only on the owner's tap: a halo appearing never moves the view.
 */
function showHighlighted() {
  resetViewZoom();
  const q = highlightView();
  if (q) goToView([q.x, q.y, q.z, q.w]);
}

/** The view Show turns to (see showHighlighted), or null with nothing haloed. A turn of the view under way ends first. */
function highlightView(): any {
  if (!edit?.highlight) return null;
  if (tween) (pivot.quaternion.copy(tween.to), (tween = null));
  if (solidSpots()) return bestPlacementView(haloSlots(), edit.marks.map((m) => ({ slot: m.slot, face: markFace(m) })));
  const st = edit.shown;
  const faces: [number, number][] = [];
  const slots = haloSlots();
  // A shape problem is about how a core piece and the extensions or spots on it fit
  // together, so every face of them counts: seeing the most of them takes a view from an
  // angle, not one straight at the core piece's own sticker.
  const shape = edit.removed.size > 0 || edit.added.size > 0;
  // A problem about one core piece: a view of it at the angle that suits it.
  const cores = edit.highlight.filter((s) => P.slotPos[s].every((c) => Math.abs(c) <= 1) && P.slotPos[s].filter((c) => c !== 0).length >= 2);
  if (shape && cores.length === 1) return lookFrom(coreView(st, cores[0], slots));
  // The stickers the hint circles are the ones it is about.
  for (const m of edit.marks) for (let d = 0; d < 6; d++) if ((m.face < 0 || d === m.face) && bareFace(st, m.slot, d)) faces.push([m.slot, d]);
  if (!faces.length) for (const s of slots) for (let d = 0; d < 6; d++) if (bareFace(st, s, d) && (shape || edit.view[s * 6 + d])) faces.push([s, d]);
  if (!faces.length) for (const s of slots) for (let d = 0; d < 6; d++) if (bareFace(st, s, d)) faces.push([s, d]);
  return faces.length ? bestView(st, faces, shape) : null;
}

/** Half the width of a piece, as a box for `haloShare`. */
const PIECE_HALF = 0.49;

/**
 * The share of the haloed pieces and spots the view from direction v shows: of points
 * spread over each (its corners and face middles, drawn in a little), those where the first
 * thing a ray from the camera meets is one of them. Everything is taken as a box: each
 * filled spot a piece's width, each glass box its own size. A glass box in front counts
 * as covering, though it is see-through: other boxes in the way are what make a view hard
 * to read. Boxes, not the drawn pieces (about 62,000 triangles), keep Show quick: a
 * corner's 25 views took most of a second with the drawn ones, and froze the page.
 */
function haloShare(st: State, slots: number[], v: any): number {
  const eye = eyeFrom(v);
  const boxes = sceneBoxes(st);
  const half = new Map(boxes.map((b) => [b.slot, b.half]));
  const lit = new Set(slots);
  let seen = 0, n = 0;
  for (const s of slots) {
    const h = half.get(s);
    if (h === undefined) continue;
    const r = h * 2 * 0.42 * (h === PIECE_HALF ? 0.9 / 0.98 : 1);
    for (const o of [...[-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z]))), ...DIRS]) {
      n++;
      const first = firstBox(eye, [P.slotPos[s][0] + o[0] * r, P.slotPos[s][1] + o[1] * r, P.slotPos[s][2] + o[2] * r], boxes);
      if (first < 0 || lit.has(first)) seen++;
    }
  }
  return n ? seen / n : 0;
}

/** Where the camera is, in the puzzle's frame, when the view looks from direction v. */
function eyeFrom(v: any): [number, number, number] {
  const own = pivot.quaternion.clone();
  pivot.quaternion.copy(v.isQuaternion ? v : lookFrom(v));
  pivot.updateMatrixWorld(true);
  const local = pivot.worldToLocal(camera.position.clone());
  pivot.quaternion.copy(own);
  pivot.updateMatrixWorld(true);
  return [local.x, local.y, local.z];
}

/** What the puzzle is as drawn, as boxes: each filled spot a piece's width, each glass box its own size. */
function sceneBoxes(st: State): { slot: number; half: number }[] {
  const ghostAt = new Set([...ghosts, ...hintGhosts].filter((g) => g.parent).map((g) => g.userData.slot as number));
  const boxes: { slot: number; half: number }[] = [];
  for (let t = 0; t < P.numSlots; t++) {
    if (edit ? draftFilled(edit, t) : st.occ[t] >= 0) boxes.push({ slot: t, half: PIECE_HALF });
    else if (ghostAt.has(t)) boxes.push({ slot: t, half: GHOST_SIZE / 2 });
  }
  return boxes;
}

/** The slot of the first box a ray from the eye meets before it reaches point p, or -1. */
function firstBox(eye: number[], p: readonly number[], boxes: { slot: number; half: number }[]): number {
  const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
  let first = -1, nearest = 1 - 1e-4;
  for (const b of boxes) {
    const c = P.slotPos[b.slot];
    let t0 = 0, t1 = nearest;
    for (let a = 0; a < 3 && t0 <= t1; a++) {
      if (Math.abs(d[a]) < 1e-9) {
        if (Math.abs(eye[a] - c[a]) > b.half) t0 = Infinity;
        continue;
      }
      let lo = (c[a] - b.half - eye[a]) / d[a], hi = (c[a] + b.half - eye[a]) / d[a];
      if (lo > hi) [lo, hi] = [hi, lo];
      t0 = Math.max(t0, lo);
      t1 = Math.min(t1, hi);
    }
    if (t0 <= t1 && t0 < nearest) (nearest = t0), (first = b.slot);
  }
  return first;
}

/**
 * faceView taken on boxes (sceneBoxes), for weighing many views at once: how squarely the
 * view from `eye` sees face d of slot s, or -1 if it faces away or something is in front of
 * its middle.
 */
function boxFaceView(st: State, eye: number[], boxes: { slot: number; half: number }[], half: Map<number, number>, s: number, d: number): number {
  const h = half.get(s);
  if (h === undefined || !bareFace(st, s, d)) return -1;
  const v = DIRS[d], out = h - 0.02;
  const p = [P.slotPos[s][0] + v[0] * out, P.slotPos[s][1] + v[1] * out, P.slotPos[s][2] + v[2] * out];
  const to = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]], len = Math.hypot(to[0], to[1], to[2]);
  const cos = (to[0] * v[0] + to[1] * v[1] + to[2] * v[2]) / len;
  if (cos < 0.2) return -1;
  return firstBox(eye, p, boxes) === s ? cos : -1;
}

/** Degrees from straight at a core edge that Show aims for: enough to show the spots on it in depth. */
const EDGE_TILT = 20;

/**
 * The direction Show looks at a core piece from, for a problem about it alone. A view
 * straight at an edge shows the spots on it edge-on, and a tilt along it shows how they sit
 * on it, but too far and other pieces and glass boxes crowd in; a play-tester liked a slight
 * angle best. So of the views `coreViews` gives, the one aiming for `EDGE_TILT` (none for a
 * corner, whose own view shows its three sides) that shows the most of the halo, each degree
 * away from the aim costing 1% of it; then from above, then nearest the view now.
 */
function coreView(st: State, core: number, slots: number[]): any {
  const aim = P.slotPos[core].includes(0) ? EDGE_TILT : 0;
  const now = new THREE.Vector3(0, 0, 1).applyQuaternion(pivot.quaternion.clone().invert());
  let best: any = null, bestScore = -Infinity;
  for (const { v, tilt } of coreViews(core)) {
    const score = haloShare(st, slots, v) - Math.abs(tilt - aim) * 0.01 + v.y * 0.005 + v.dot(now) * 0.002;
    if (score > bestScore) (best = v), (bestScore = score);
  }
  return best;
}

/**
 * Views of a core piece for Show: from its own direction (straight at an edge, the corner
 * view for a corner), and tilted from it by up to 40 degrees: along an edge's length, or
 * toward and away from each of a corner's sides.
 */
function coreViews(core: number): { v: any; tilt: number }[] {
  const p = P.slotPos[core], c = new THREE.Vector3(...p).normalize();
  const axes = p.some((x) => x === 0) ? [0, 1, 2].filter((a) => p[a] === 0).flatMap((a) => [1, -1].map((g) => DIRS[2 * a].map((x) => x * g))) : DIRS;
  const out = [{ v: c.clone(), tilt: 0 }];
  for (const e of axes) {
    const t = new THREE.Vector3(...e);
    t.sub(c.clone().multiplyScalar(t.dot(c)));
    if (t.lengthSq() < 1e-6) continue;
    t.normalize();
    for (const deg of [10, 20, 30, 40]) {
      const a = (deg * Math.PI) / 180;
      out.push({ v: c.clone().multiplyScalar(Math.cos(a)).add(t.clone().multiplyScalar(Math.sin(a))), tilt: deg });
    }
  }
  return out;
}

/** Tumbles the 3D view to the direction that shows these faces (slot, direction) of st best: the most unblocked, then each as squarely as possible. */
function showFaces(st: State, faces: [number, number][], sides = false) {
  if (!faces.length) return;
  if (tween) (pivot.quaternion.copy(tween.to), (tween = null));
  const best = bestView(st, faces, sides);
  goToView([best.x, best.y, best.z, best.w]);
}
/** Guide targets carry the normal and center of the same sticker in both poses. */
function guideView(st: State, faces: GuideFace[]) {
  if (!faces.length) return pivot.quaternion.clone();
  // For box-shaped pieces, use the same inexpensive ray tests as the editor.
  if (P.gridFaces) {
    const boxes = sceneBoxes(st), half = new Map(boxes.map((box) => [box.slot, box.half]));
    return bestFaceView(faces.map(({ normal }) => normal), () => {
      const eye = eyeFrom(pivot.quaternion);
      let seen = 0, total = 0;
      for (const { slot, normal } of faces) {
        const h = half.get(slot);
        if (h === undefined) continue;
        const [x, y, z] = P.slotPos[slot];
        const [dx, dy, dz] = normal;
        const neighbor = P.slotAtXYZ(x + dx, y + dy, z + dz);
        if ((x + dx === 0 && y + dy === 0 && z + dz === 0) || (neighbor >= 0 && st.occ[neighbor] >= 0)) continue;
        const out = h - 0.02;
        const p = [x + dx * out, y + dy * out, z + dz * out];
        const to = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]];
        const cos = (to[0] * dx + to[1] * dy + to[2] * dz) / Math.hypot(to[0], to[1], to[2]);
        if (cos >= 0.2 && firstBox(eye, p, boxes) === slot) {
          seen++;
          total += cos;
        }
      }
      return seen * 10 + total / faces.length;
    });
  }
  const solids = guideSolids(st);
  const blocked = (eye: number[], point: Vec3) => solids.some(({ planes }) => {
    let lo = 0, hi = 1 - 1e-4;
    for (const { n, bound } of planes) {
      const at = dot(n, eye as unknown as Vec3);
      const slope = dot(n, point) - at;
      if (Math.abs(slope) < 1e-9) {
        if (at > bound) return false;
        continue;
      }
      const t = (bound - at) / slope;
      if (slope > 0) hi = Math.min(hi, t);
      else lo = Math.max(lo, t);
      if (lo > hi) return false;
    }
    return true;
  });
  return bestFaceView(faces.map(({ normal }) => normal), () => {
    const eye = eyeFrom(pivot.quaternion);
    return faces.reduce((sum, { point, normal }) => {
      const to = new THREE.Vector3(eye[0] - point[0], eye[1] - point[1], eye[2] - point[2]).normalize();
      const cos = to.dot(new THREE.Vector3(...normal));
      return sum + (cos >= 0.2 && !blocked(eye, point) ? 10 + cos / faces.length : 0);
    }, 0);
  });
}

/**
 * The view that shows the given faces best (see showFaces). With `sides`, first the one
 * showing faces on the most sides of the puzzle, so the pieces show in depth (a view
 * straight at a core edge shows the spots on it edge-on); then, of views alike, the one
 * nearest the view now.
 */
function bestView(st: State, faces: [number, number][], sides = false): any {
  if (!faces.length) return pivot.quaternion.clone();
  const now = new THREE.Vector3(0, 0, 1).applyQuaternion(pivot.quaternion.clone().invert());
  // Faces are weighed on boxes (boxFaceView): rays against the drawn pieces, about 62,000
  // triangles, took over a second for a halo on many pieces.
  const boxes = sceneBoxes(st), half = new Map(boxes.map((b) => [b.slot, b.half]));
  const score = () => {
    const eye = eyeFrom(pivot.quaternion);
    const views = faces.map(([s, d]) => boxFaceView(st, eye, boxes, half, s, d));
    const seen = faces.filter((_, i) => views[i] > 0);
    const cos = views.reduce((a, c) => a + Math.max(0, c), 0) / faces.length;
    if (!sides) return seen.length * 10 + cos;
    const from = new THREE.Vector3(0, 0, 1).applyQuaternion(pivot.quaternion.clone().invert());
    return new Set(seen.map(([, d]) => d)).size * 1000 + seen.length * 10 + cos + from.dot(now) * 0.01;
  };
  return bestFaceView(faces.map(([, d]) => DIRS[d]), score);
}

function bestFaceView(normals: Vec3[], score: () => number) {
  const dirs = [...new Map(normals.map((v) => [v.map((n) => Math.round(n * 1e8)).join(), v])).values()];
  const candidates = presetQuaternions();
  const add = (v: any) => { if (v.lengthSq() > 1e-6) candidates.push(lookFrom(v)); };
  // Try all combinations for a small set of sides. For more directions try pairs
  // and the overall direction, so the work stays bounded.
  if (dirs.length <= 6) {
    for (let m = 1; m < 1 << dirs.length; m++) {
      const v = new THREE.Vector3();
      dirs.forEach((d, i) => { if (m & (1 << i)) v.add(new THREE.Vector3(...d)); });
      add(v);
    }
  } else {
    const sum = new THREE.Vector3();
    dirs.forEach((d, i) => {
      const v = new THREE.Vector3(...d);
      sum.add(v);
      add(v);
      for (const other of dirs.slice(0, i)) add(v.clone().add(new THREE.Vector3(...other)));
    });
    add(sum);
  }
  const own = pivot.quaternion.clone();
  let best = own, bestScore = -1;
  for (const q of candidates) {
    pivot.quaternion.copy(q);
    const sc = score();
    if (sc > bestScore + 1e-6) (best = q), (bestScore = sc);
  }
  pivot.quaternion.copy(own);
  pivot.updateMatrixWorld(true);
  return best.clone();
}

/** What the line remembers of the problem it shows: its words and the slots it names. */
const problemKey = (p: { text: string; slots: number[] }) => `${p.text}|${p.slots.join()}`;

/**
 * The problem the line shows: the one picked with ‹ and › if it is still there, else one
 * naming the same slots (its words may change, as a count does), else the first. Several
 * problems may name no slots, so the words tell them apart.
 */
function shownProblem(): { i: number; slots: number[] } {
  const problems = edit && edit.fit.level !== "reachable" ? edit.fit.problems : [];
  const slots = edit?.selected.slice(edit.selected.lastIndexOf("|") + 1) ?? "";
  let i = problems.findIndex((p) => problemKey(p) === edit!.selected);
  if (i < 0 && slots) i = problems.findIndex((p) => p.slots.join() === slots);
  i = Math.max(0, i);
  return { i, slots: problems[i]?.slots ?? [] };
}

function updateHighlight() {
  if (!edit) return;
  const { i, slots } = shownProblem();
  const problem = edit.fit.level !== "reachable" ? edit.fit.problems[i] : undefined;
  edit.selected = problem ? problemKey(problem) : "";
  if (edit.hidden !== slots.join()) edit.hidden = null; // Hide lasts until other pieces are named
  // No halo while the Shape tool is in hand: it would cover the pieces and spots to tap.
  edit.highlight = slots.length && edit.hidden === null ? [...slots] : null;
  edit.marks = edit.highlight ? (problem?.marks ?? []) : [];
}

/** Returns every sticker's glow to its own sticker's color. */
function clearGlowPaint() {
  for (const list of glows) for (const gl of list ?? []) gl.paint = undefined;
}

function paintGlowSticker(id: number, index: number, material: any) {
  for (const gl of glows[id] ?? []) if (gl.stickerIndex === index) gl.paint = material;
}

function renderEdit() {
  requestDraw();
  scheduleSession(); // the editor's changes are kept on the device too (render() isn't called for them)
  endShapeAnim();
  renderInfo();
  $("edit-bar").hidden = !edit;
  $("edit-start").hidden = !!edit;
  if (!edit) $("halo-hide").hidden = true;
  if (!edit) return;
  if (edit.placement) renderHold(app.current);
  $("edit-palette").hidden = !!edit.placement && !edit.placement.shaped;
  renderPlacementPicker();
  updateHighlight();
  drawEdit();
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-paint]")) b.setAttribute("aria-checked", String(b.dataset.paint === edit.paint));
  const st = $("edit-status");
  const { level, problems } = edit.fit;
  const { i } = shownProblem();
  $("edit-hint").textContent =
    edit.placement?.shaped
      ? edit.paint === "shape" ? "Tap a piece, then choose its shape." : "Pick a color, then tap stickers to color them; tap one again to clear it."
      : edit.placement
      ? edit.placement.selected === null && edit.placement.matched.size < P.numSlots
        ? "Tap a piece on screen to choose the matching piece and which way it faces. Gray pieces still need matching."
        : ""
      : edit.paint === "shape"
      ? "Tap an extension piece to remove it or a gray box to add one. Drag to tumble the view."
      : "Pick a color, then tap stickers to color them; tap one again to clear it. Drag to tumble the view.";
  $("edit-hint").hidden = !($("edit-hint").textContent);
  if (level === "reachable") {
    st.className = "edit-status good";
    st.textContent = "Valid";
  } else if (edit.placement && !problems.length) {
    st.className = "edit-status";
    st.textContent = `${edit.placement.matched.size} of ${P.numSlots} spots matched.`;
  } else {
    st.className = "edit-status bad";
    st.textContent = `Not valid: ${problems[i].text}.`;
  }
  // With several problems, ‹ and › step through them, and the halo moves with the line. A
  // problem about particular spots shows them with a halo by itself; Show (or tapping the
  // line) also tumbles the view to them; Hide removes the halo until the spots change.
  if (level !== "reachable" && problems.length > 1) {
    const nav = document.createElement("span");
    nav.className = "edit-nav";
    const step = (act: string, label: string, name: string) => {
      const b = document.createElement("button");
      b.className = "edit-step";
      b.dataset.halo = act;
      b.textContent = label;
      b.setAttribute("aria-label", name);
      return b;
    };
    nav.append(step("prev", "‹", "Previous problem"), `${i + 1}/${problems.length}`, step("next", "›", "Next problem"));
    st.append(" ", nav);
  }
  const tappable = level !== "reachable" && (problems[i]?.slots.length ?? 0) > 0;
  st.classList.toggle("tappable", tappable || (level !== "reachable" && problems.length > 1));
  if (tappable) {
    const actions: [string, string][] = edit.highlight ? [["show", "Show"], ["hide", "Hide"]] : [["show", "Show"]];
    for (const [act, label] of actions) {
      const b = document.createElement("button");
      b.className = "edit-show";
      b.dataset.halo = act;
      b.textContent = label;
      st.append(" ", b);
    }
  }
  ($("edit-done") as HTMLButtonElement).disabled = level !== "reachable";
  $("halo-hide").hidden = !edit.highlight;
  placeHidePill();
  placeHaloArrow();
}

function endEdit(apply: boolean) {
  if (!edit) return;
  const e = edit;
  shapeAnim = null;
  clearPlacementCopies();
  for (const m of meshes) if (m) m.visible = true;
  for (const m of e.painted) (m.material = m.userData.ownMaterial), (m.visible = true);
  clearGlowPaint();
  edit = null;
  if (e.placement) applyGlowSettings();
  placeGhosts();
  placeHalos();
  placeOverlays([]);
  document.body.classList.remove("editing");
  for (const id of ["stack-col", "dock", "tabs", "undo", "puzzle-picker"]) ($(id) as HTMLElement & { inert: boolean }).inert = false;
  const fromLost = lostEdit;
  $("edit-done").textContent = "Done";
  $("edit-cancel").textContent = "Cancel";
  if (fromLost) {
    if (apply && e.fit.level === "reachable" && e.fit.state) lostFromEdit(fromLost, e.fit.state);
    else lostEditCancel(fromLost);
  } else if (apply && e.fit.level === "reachable" && e.fit.state) {
    const changed = !e.fit.state.equals(app.current);
    if (changed || e.placement) setBase(e.fit.state, "Edited");
    setMessage(changed || e.placement ? "The edited position is now the start" : "Nothing changed", "ok");
  } else syncMeshes(app.current);
  renderEdit();
  render();
}

// ------------------------------------------------------------------ probe for browser tests

// window.xcubeProbe answers "what is drawn where" for scripts/browser-tests.mjs. Apart
// from the fault methods (which the tests use to check that a misdrawn piece is caught),
// it only reads: it draws into its own offscreen buffer, so the visible views don't change.
// - model(slot, face): the color the puzzle model says is there.
// - sticker(slot, face): where the center of the sticker appears on screen (client
//   coordinates), including while its piece moves. Use a sticker index in the piece,
//   or a world direction for grid cells.
// - at3d(x, y), scan3d() and flatFace(face): what is drawn there. One offscreen pass draws
//   each sticker in a color that encodes its piece and face (an ID buffer); the slot
//   and direction it is drawn at come from that piece's mesh transform (not from the
//   model), along with the piece the model has in that slot; a second pass draws each sticker in the plain
//   color of the material it is drawn with (no lighting, shading, shadows, glow or
//   gloss), which gives the color.
// Drawing comparisons against the model are meaningful while nothing is moving (idle()).

const probeInfo = new Map<any, number>();
const probeSurfaces: { piece: number; face: ShapeFace | null; root?: any }[] = [];

function registerProbeMesh(mesh: any, piece: number, face: ShapeFace | null = null, root?: any) {
  // Code zero is reserved for the editor's meshes, which belong to no piece.
  probeInfo.set(mesh, probeSurfaces.push({ piece, face, root }));
}
const PROBE_PLASTIC = 0x404040;
let probeUnstickered = 0x808080; // set to the flat view's unstickered tile color
const probeMats = new Map<string, any>();
let probeTarget: any = null;
let probeLinearTarget: any = null;

/** The stand-in material for a mesh: its ID code, or the color of the material it is drawn with. */
function probeMaterial(code: number, mode: "id" | "color", drawn: any) {
  let hex: number;
  if (mode === "id") {
    hex = ((code & 255) << 16) | (((code >> 8) & 255) << 8) | (code >> 16);
  } else {
    const color = drawn?.color ?? drawn?.uniforms?.color?.value;
    hex = probeSurfaces[code - 1]?.face && color ? color.getHex() : PROBE_PLASTIC;
  }
  const key = mode + hex;
  if (!probeMats.has(key)) {
    const c = new THREE.Color();
    c.setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, THREE.LinearSRGBColorSpace);
    probeMats.set(key, new THREE.MeshBasicMaterial({ color: c, toneMapped: false }));
  }
  return probeMats.get(key);
}

/** The scene drawn by cam into a w x h offscreen buffer, as RGBA rows from the bottom ("drawn": with the meshes' own materials). */
function probeImage(cam: any, layer: number, w: number, h: number, mode: "id" | "color" | "drawn", also?: number): Uint8Array;
function probeImage(cam: any, layer: number, w: number, h: number, mode: "drawn", also: number | undefined, linear: true): Float32Array;
/**
 * The view drawn offscreen at w by h. A render target is drawn without tone mapping or
 * exposure; `linear` draws into floats, so light past 1 reads as it is instead of clipping.
 */
function probeImage(cam: any, layer: number, w: number, h: number, mode: "id" | "color" | "drawn", also?: number, linear = false): Uint8Array | Float32Array {
  const target = linear ? (probeLinearTarget ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType })) : (probeTarget ??= new THREE.WebGLRenderTarget(1, 1));
  if (target.width !== w || target.height !== h) target.setSize(w, h);
  const swapped: [any, any][] = [];
  pivot.traverse((o: any) => {
    if (!o.isMesh || mode === "drawn") return;
    swapped.push([o, o.material]);
    o.material = probeMaterial(probeInfo.get(o) ?? 0, mode, o.material);
  });
  const mask = cam.layers.mask;
  cam.layers.set(layer);
  if (also !== undefined) cam.layers.enable(also);
  const clear = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  const out = linear ? new Float32Array(w * h * 4) : new Uint8Array(w * h * 4);
  const flatLayer = layer === NET_LAYER || layer === GLOWNET_LAYER || (layer >= FLAT_HALO_LAYER && layer < FLAT_HALO_LAYER + 6);
  const restoreFlat = flatLayer ? selectFlatFacing(cam) : undefined;
  // What the view shows at rest, unless the probe holds the reflections as in motion.
  const qualityWas = puzzleReflections?.quality;
  puzzleReflections?.setQuality({ motion: reflectionMotionHeld ?? false });
  try {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    if (mode === "drawn" && layer === 0) drawPuzzleView(cam);
    else renderer.render(scene, cam);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, out);
  } finally {
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, alpha);
    cam.layers.mask = mask;
    restoreFlat?.();
    for (const [o, m] of swapped) o.material = m;
    if (qualityWas) puzzleReflections.setQuality(qualityWas);
  }
  return out;
}

/**
 * The light the 3D view draws, 192 by 192, each pixel the sum of its red, green and blue,
 * 255 to a channel at full light: before tone mapping and exposure, which only the screen
 * applies, and without clipping, so light past full still reads brighter or darker.
 */
function probeDrawnLight(includeGlow: boolean) {
  const size = 192;
  const pixels = probeImage(camera, 0, size, size, "drawn", includeGlow && camera.layers.isEnabled(SHAFT_LAYER) ? SHAFT_LAYER : undefined, true);
  return Array.from({ length: size * size }, (_, i) => (pixels[i * 4] + pixels[i * 4 + 1] + pixels[i * 4 + 2]) * 255);
}

/** The 3D view drawn at w by h without and with the halo's outline, as probeImage gives them. */
function outlineImages(w: number, h: number): [Uint8Array, Uint8Array] {
  const plain = probeImage(camera, 0, w, h, "drawn");
  const ringed = probeImage(camera, 0, w, h, "drawn");
  const cssWidth = (renderer.domElement as HTMLCanvasElement).getBoundingClientRect().width || w;
  drawOutline(camera, probeTarget, w, h, w / cssWidth);
  renderer.readRenderTargetPixels(probeTarget, 0, 0, w, h, ringed);
  renderer.setRenderTarget(null);
  return [plain, ringed];
}

type ProbeHit = { slot: string; face: string | number; sticker?: number; color: string; piece: number; modelPiece: number } | { plastic: true; slot: string; piece: number } | null;


/** What the two passes show at pixel (px, py) from the top left. */
function probeDecode(ids: Uint8Array, colors: Uint8Array, w: number, h: number, px: number, py: number): ProbeHit {
  if (px < 0 || px >= w || py < 0 || py >= h) return null;
  const i = ((h - 1 - Math.floor(py)) * w + Math.floor(px)) * 4;
  if (ids[i + 3] === 0) return null; // background
  const code = ids[i] + ids[i + 1] * 256 + ids[i + 2] * 65536;
  // The editor's own meshes (a blank piece, a sticker drawn over the puzzle) belong to no piece.
  if (code === 0) return { plastic: true, slot: "editor", piece: -1 };
  const { piece, face: surface, root } = probeSurfaces[code - 1];
  // Where it was drawn: from the mesh's own transform in the puzzle frame, not from the
  // model, so a piece drawn in the wrong place or turned the wrong way shows up.
  const g = root ?? meshes[piece];
  const slot = P.slotAtXYZ(Math.round(g.position.x), Math.round(g.position.y), Math.round(g.position.z));
  if (!surface) return { plastic: true, slot: slot < 0 ? "?" : P.slotName(slot), piece };
  // A flat view tile for a face without a sticker is drawn dark, with no sticker index.
  const sticker = surface.sticker?.index;
  const normal = new THREE.Vector3(...surface.normal).applyQuaternion(g.quaternion).toArray() as Vec3;
  const face = probeFaceName(normal, sticker);
  let color = "?", best = Infinity;
  const named: [string, number][] = [...(Object.entries(STICKER) as [string, number][]), ["unstickered", probeUnstickered], ["plastic", PROBE_PLASTIC]];
  for (const [name, hex] of named) {
    const dist = Math.abs(colors[i] - ((hex >> 16) & 255)) + Math.abs(colors[i + 1] - ((hex >> 8) & 255)) + Math.abs(colors[i + 2] - (hex & 255));
    if (dist < best) [best, color] = [dist, name];
  }
  if (best > 12) color = "?";
  return { slot: slot < 0 ? "?" : P.slotName(slot), face, sticker, color, piece, modelPiece: slot < 0 ? -1 : (edit?.placement?.position ?? app.current).occ[slot] };
}

/** Both passes of the 3D view, with a lookup by client coordinates. */
function probe3d() {
  const r = (renderer.domElement as HTMLCanvasElement).getBoundingClientRect();
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const ids = probeImage(camera, 0, size.x, size.y, "id");
  const colors = probeImage(camera, 0, size.x, size.y, "color");
  return { r, at: (x: number, y: number) => probeDecode(ids, colors, size.x, size.y, ((x - r.left) / r.width) * size.x, ((y - r.top) / r.height) * size.y) };
}

/** Compass labels are kept for faces that line up with a compass direction. */
function probeFaceName(normal: Vec3, index: number | undefined): string | number {
  const direction = DIRS.findIndex((v) => dot(v, normal) > 1 - 1e-6);
  return direction >= 0 ? COMPASS_FACES[direction] : index ?? "?";
}

/** Faces can be addressed by each piece's sticker index. Grid callers may name a world direction. */
function probeFaceAt(st: State, s: number, face: string | number): ShapeFace | undefined {
  const piece = st.puzzle.pieces[st.occ[s]];
  if (!piece) return undefined;
  if (typeof face === "number") return piece.faces.find(({ sticker }) => sticker?.index === face);
  const d = COMPASS_FACES.indexOf(face);
  if (d < 0) return undefined;
  return piece.faces.find((surface) => dot(matVec(ROTATIONS[st.ori[s]], surface.normal), DIRS[d]) > 1 - 1e-6);
}

function probeFacePose(st: State, s: number, face: ShapeFace) {
  const rotation = ROTATIONS[st.ori[s]];
  let middle = centroid(face.vertices), facing = face.normal;
  // A curved piece's face only stands in for its surface: go to the surface nearest its middle.
  const surface = P.pieces[st.occ[s]]?.curved?.surfaces.find(({ sticker }) => sticker !== null && sticker === face.sticker?.index);
  if (surface) for (let i = 0; i < 4; i++) {
    const { d, n } = surface.at(middle);
    middle = [middle[0] - d * n[0], middle[1] - d * n[1], middle[2] - d * n[2]];
    facing = n;
  }
  const normal = new THREE.Vector3(...matVec(rotation, facing));
  const point = new THREE.Vector3(...matVec(rotation, middle))
    .add(new THREE.Vector3(...st.puzzle.slotPos[s]));
  return { point: pivot.localToWorld(point), normal: normal.applyQuaternion(pivot.quaternion) };
}

/** Whether a curved piece comes between the camera and a point of its own surface, as a piece with flat faces can't. */
function hidesItself(st: State, s: number, point: any): boolean {
  const curved = P.pieces[st.occ[s]].curved;
  if (!curved) return false;
  const local = (world: any) => matVec(ROTATIONS[ROT_INV[st.ori[s]]], subtract(pivot.worldToLocal(world.clone()).toArray(), P.slotPos[s]));
  const from = local(point), eye = subtract(local(camera.position), from), length = Math.hypot(...eye);
  // Two units reach past the far side of any piece.
  for (let far = 0.01; far < 2; far += 0.01) {
    const at: Vec3 = [from[0] + eye[0] / length * far, from[1] + eye[1] / length * far, from[2] + eye[2] / length * far];
    if (curved.surfaces.every((surface) => surface.at(at).d < -0.001)) return true;
  }
  return false;
}

function probeScreen(point: any, r: DOMRect) {
  const p = point.project(camera);
  return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
}

function installProbe() {
  const canvas = () => renderer.domElement as HTMLCanvasElement;
  (window as any).xcubeProbe = {
    /** The view's turn in progress: its length, and how far it turns, in quarter turns. */
    viewTurn: () => tween && { ms: tween.ms, quarters: tween.from.angleTo(tween.to) / (Math.PI / 2) },
    idle: () => !anim && !queue.length && !settle && !live && !tween && !zoomTween && !shapeAnim && !working && !planner.running && !reflectionRestPending && !busyWork,
    viewZoom: () => camera.zoom,
    /** A finished solve's celebration: confetti bursts so far, and whether the view is making its slow turn. */
    celebration: () => ({ bursts: confettiBursts, spinning: tween?.spin !== undefined }),
    /** Project the guide paths to count samples clipped by the 3D viewport. */
    guidePathViewport: () => {
      let inside = 0, outside = 0;
      for (const path of guide?.arrows ?? []) for (let i = 0; i <= 24; i++) {
        const point = pivot.localToWorld(runnerPoint(path, i / 24)).project(camera);
        if (Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1) inside++;
        else outside++;
      }
      return { inside, outside };
    },
    /** Change presentation data on the selected definition for browser tests. */
    setLandmarkPresentation: (data: Partial<Pick<PuzzleDef, "edgeLabels" | "landmarkNoun">>) => {
      Object.assign(P, data);
      buildCompass();
      updateCompass();
      lostKey = "";
      renderLost();
    },
    /** Where the step guide's plan is made ("worker" or "page"), and making it on the page from now on. */
    planWhere: () => planner.where,
    planRunning: () => planner.running,
    planInPage: () => void (planner.inPage = true),
    /** Model sticker and measured curve at each end of a path. */
    guideEndpoints: () => (guide?.arrows ?? []).filter((p) => (p.face >= 0 || p.outward) && !p.twist).map((p) => {
      const end = (face: GuideFace, t: number) => {
        const tip = p.curve.getPointAt(t);
        const leg = p.curve.getPointAt(t === 0 ? 1 / 24 : 23 / 24).sub(tip).normalize();
        // For a path from the whole piece, a point a little inside it behind its outward
        // point, where a hit test finds the piece (the ridge itself is the piece's outline).
        const onPiece = p.outward ? new THREE.Vector3(...face.point).addScaledVector(new THREE.Vector3(...face.normal), -0.12) : tip;
        return { slot: P.slotName(face.slot), point: face.point, tip: tip.toArray(), normal: face.normal,
          client: probeScreen(pivot.localToWorld(tip.clone()), canvas().getBoundingClientRect()),
          onPiece: probeScreen(pivot.localToWorld(onPiece.clone()), canvas().getBoundingClientRect()),
          cosine: leg.dot(new THREE.Vector3(...face.normal)) };
      };
      return { piece: p.piece, face: p.face, from: end(p.startFace, 0), to: end(p.endFace, 1) };
    }),
    /** The debug info Copy debug info copies, and putting it back (for reproducing what a person saw). */
    debugInfo: () => debugInfo(),
    restoreDebug: (json: string) => restoreDebug(json),
    /** For each view Show weighs for a core piece (slot name): its direction, tilt and the share of the halo it shows. */
    coreViewShares: (name: string) => coreViews(slotByName(name)).map(({ v, tilt }) => ({ v: v.toArray().map((x: number) => +x.toFixed(2)), tilt, share: +haloShare(edit!.shown, haloSlots(), v).toFixed(2) })),
    state: () => encodeState(app.current),
    turns: () => formatAlg(app.history.slice(0, app.cursor), app.base.puzzle, app.base.over),
    /** The first busy notices and 3D view drawings, in order. */
    busyLog: () => [...busyLog],
    shaderTimings,
    shaderPrograms: () => ({
      view: renderer.info.programs.map((p: any) => p.id),
      flat: netRenderer?.info.programs.map((p: any) => p.id) ?? [],
    }),
    /** The turns of the last shuffle (the page doesn't show them). */
    shuffleTurns: () => shuffleAlg,
    // The probe exposes the cube-only axis mark, as used by the turn buttons.
    moveDefinitions: () => P.moves.map(({ name, kind, axis, typedOnly, needsFull }) => ({ name, kind, axis: cubeAxisIndex(axis), typedOnly: !!typedOnly, needsFull: !!needsFull })),
    /** Assign a turn to another group to exercise the generated turn pad. */
    setTurnPadGroup: (name: string, group: TurnPadGroup) => {
      P.moves[P.moveByName.get(name)!].turnPadGroup = group;
      buildMoveButtons();
    },
    shuffleChoices: () => shuffleMoveDefs(P).map((def) => P.moves[def].name),
    turnButtons: () => [...P.turnButtons],
    notationRows: () => notationHelp(P).rows.map((row) => row.notation),
    /** The step guide: its step, the slots (now) of the pieces it applies to, how many stickers are drawn gray at each level, and the arrows showing. */
    /** Triangles in a piece's plastic. */
    /** Meshes drawn under the puzzle's pivot, including any turning layer's. */
    bodyTriangles: () => { const g = meshes[0].children[0].geometry; return (g.index?.count ?? g.attributes.position.count) / 3; },
    /** Frames drawn so far: the 3D view's and the flat view's. */
    drawCount: () => ({ ...drawCount }),
    drawLog: () => drawLog.slice(),
    // Declares a setting for the Debug panel (spec as tunable takes it, without onChange), so a test can show each kind.
    declareTunable: (key: string, spec: any) => void tunable(key, spec),
    /** Sets a Debug panel setting, as its control does. */
    setTunable: (key: string, value: any) => setTunable(key, value),
    /**
     * Places the step guide's flying copies as at `ms` into their loop, and reports each
     * copy's scale and how far it is from the spot it lands in, and what the probe's guide
     * reports as `fades`.
     */
    guideAt: (ms: number) => {
      if (!guideArrows?.visible) return null;
      placeGuideCopies(ms);
      requestDraw("probe");
      return {
        copies: guideArrows.userData.runners.map((r: any) => ({ scale: Math.round(r.copy.scale.x * 100) / 100, off: Math.round(r.copy.position.distanceTo(r.landAt) * 100) / 100, fromStart: Math.round(r.copy.position.distanceTo(r.startAt) * 100) / 100, shown: r.copy.visible,
          // How near its path passes to the copy's middle (half a piece: on its outer face).
          toPath: r.curve ? Math.round(Math.min(...r.curve.getSpacedPoints(200).map((q: any) => q.distanceTo(r.copy.position))) * 100) / 100 : null, ...(r.path.spin ? (() => {
          // For a piece one turn moves: whether the copy has turned only about that turn's
          // axis, and how far its middle is along the axis from where it started.
          const axis = new THREE.Vector3(...r.path.spin.axis);
          const d = r.copy.quaternion.clone().multiply(r.turns[0].clone().invert());
          const v = new THREE.Vector3(d.x, d.y, d.z);
          return { aboutAxis: v.length() < 1e-4 || Math.abs(v.normalize().dot(axis)) > 0.999, along: Math.round(r.copy.position.clone().sub(r.startAt).dot(axis) * 100) / 100 };
        })() : {}) })),
        /** Whether every part of the paths is drawn after every flying copy (so a copy in front of a path ghosts it). */
        pathsAfterCopies: (() => {
          const copies = new Set<any>();
          for (const r of guideArrows.userData.runners) r.copy.traverse((o: any) => copies.add(o));
          for (const f of guideArrows.userData.fades ?? []) f.stand.traverse((o: any) => copies.add(o));
          let copyMax = -Infinity, pathMin = Infinity;
          guideArrows.traverse((o: any) => {
            if (!o.isMesh) return;
            if (copies.has(o)) copyMax = Math.max(copyMax, o.renderOrder);
            else pathMin = Math.min(pathMin, o.renderOrder);
          });
          return pathMin > copyMax;
        })(),
        fades: (guideArrows.userData.fades ?? []).map((f: any) => ({ slot: P.slotName(guide!.from.occ.indexOf(f.piece)), departs: f.departs, shown: Math.round(f.shown * 100) / 100 })),
      };
    },
    /** Axis Cube pieces whose plastic has normals between its flat faces, plus the stickers attached. */
    axisMeshes: () => {
      // This probe checks the rounded normals of polygonal pieces (#63, item 1).
      if (P.gridFaces) return null;
      let rounded = 0, stickers = 0;
      for (const [id, group] of meshes.entries()) {
        const body = group.children.find((mesh: any) => probeSurfaces[(probeInfo.get(mesh) ?? 0) - 1]?.face === null);
        const normal = body.geometry.attributes.normal;
        const faces = P.pieces[id].faces;
        for (let i = 0; i < normal.count; i++) {
          const x = normal.getX(i), y = normal.getY(i), z = normal.getZ(i);
          if (faces.every(({ normal: [a, b, c] }) => x * a + y * b + z * c < 0.999)) {
            rounded++;
            break;
          }
        }
        stickers += group.children.filter((mesh: any) => probeSurfaces[(probeInfo.get(mesh) ?? 0) - 1]?.face?.sticker).length;
      }
      return { rounded, stickers };
    },
    /** Pixel brightness of the 3D view and the glow mask's premultiplied colors. */
    drawnLight: probeDrawnLight,
    /** The 3D view's exposure and its two lights' strengths, as the Debug panel's Lighting settings set them. */
    axisDrawnFrame: probeDrawnLight,
    /** Draws the flat view afresh at the next frame, whether or not what it shows has changed. */
    redrawFlat: () => {
      flatKey = null;
      requestDraw();
    },
    reflectionTiming: () => ({ ...puzzleReflections.timing }),
    /** The Debug panel's timing audit, shortened for a test: the puzzles by id, and fewer frames, turns and sweeps. */
    runTimingAudit: (puzzles: string[], frames = 2, turns = 1, rocks = 1, ms = 60) =>
      runTimingAudit({ puzzles: PUZZLES.filter((p) => puzzles.includes(p.id)), frames, turns, rocks, ms }),
    timingAudit: () => lastAudit,
    auditSyncs: () => ({ ...auditSyncs }),
    /** The variant of the reflections' shader drawn ("" for the whole of it), and the programs that failed to compile. */
    reflectionVariant: (variant?: Parameters<typeof puzzleReflections.setVariant>[0]) => {
      if (variant) {
        puzzleReflections.setVariant(variant);
        requestDraw();
      }
      return puzzleReflections.variantKey;
    },
    /** Holds the reflections as drawn in motion (true) or at rest (false), or lets the view decide (null); returns how the view draws them now, and how its last frame drew them. */
    reflectionMotion: (motion?: boolean | null) => {
      if (motion !== undefined) holdReflectionMotion(motion);
      return { ...puzzleReflections.quality, drawnMoving: reflectionsDrawnMoving };
    },
    failedPrograms: () => (renderer.info.programs ?? []).filter((program: any) => program.diagnostics && !program.diagnostics.runnable).length,
    reflectionEnabled(enabled: boolean) {
      puzzleReflections.setMode(enabled ? 1 : 0);
      requestDraw();
    },
    oneRayInMotion(enabled: boolean) {
      setTunable("debug.oneRay", enabled);
    },
    motionResolutionEnabled(enabled: boolean) {
      setTunable("debug.fasterMotion", enabled);
    },
    /** Sample the clear coat at one pose, with an optional source sticker shown in guide gray. */
    reflectionFrame(mode: 0 | 1 | 2 | null, w: number, h: number, gray?: [string, number]) {
      const source = gray && stickerMesh3d[app.current.occ[slotByName(gray[0])]]?.[gray[1]];
      const original = source?.material;
      const previous = puzzleReflections.mode;
      if (source) source.material = grayMaterial!("W", 1).sticker;
      puzzleReflections.setMode(mode ?? previous);
      try {
        return Array.from(probeImage(camera, 0, w, h, "drawn"));
      } finally {
        if (source) source.material = original;
        puzzleReflections.setMode(previous);
        requestDraw();
      }
    },
    /** Sets one of the step guide's path settings (GUIDE_PATHS) until the page reloads, and draws the paths again. */
    setGuideSetting(name: keyof typeof GUIDE_PATHS, value: number) {
      GUIDE_PATHS[name] = value;
      redoGuidePaths();
    },
    /** Sets one of the light's settings (SHAFT_TUNING_DEFAULTS names them) until the page reloads. */
    setShaftSetting(name: keyof ShaftTuning, value: number) {
      shaftTuning[name].value = value;
      requestDraw();
    },
    /** Pixels of the 3D view the light shafts change, and how many of those take a sticker's hue (not a gray). */
    glowLightPixels: () => {
      const n = 160, plain = probeImage(camera, 0, n, n, "drawn"), lit = probeImage(camera, 0, n, n, "drawn", SHAFT_LAYER);
      const depth = shaftDepth ? [shaftDepth.width, shaftDepth.height] : null;
      let changed = 0, colored = 0;
      for (let i = 0; i < plain.length; i += 4) {
        const d = Math.abs(lit[i] - plain[i]) + Math.abs(lit[i + 1] - plain[i + 1]) + Math.abs(lit[i + 2] - plain[i + 2]);
        if (d < 30) continue;
        changed++;
        if (Math.max(lit[i], lit[i + 1], lit[i + 2]) - Math.min(lit[i], lit[i + 1], lit[i + 2]) > 60) colored++;
      }
      return { changed, colored, depth };
    },
    /** The size of the pieces' depth image the glow's light last read, and of the 3D view's drawing buffer. */
    /** Milliseconds one drawing of the light alone takes at the 3D view's size, the median of n, each waited out by reading back a pixel. */
    shaftDrawMs: (n = 9) => {
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      const target = new THREE.WebGLRenderTarget(size.x, size.y), mask = camera.layers.mask, pixel = new Uint8Array(4);
      const times: number[] = [];
      try {
        renderer.setRenderTarget(target);
        drawShaftDepth(camera);
        camera.layers.set(SHAFT_LAYER);
        for (let i = 0; i < n; i++) {
          renderer.clear();
          renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
          const t = performance.now();
          renderer.render(scene, camera);
          renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
          times.push(performance.now() - t);
        }
      } finally {
        camera.layers.mask = mask;
        renderer.setRenderTarget(null);
        target.dispose();
      }
      return times.sort((a, b) => a - b)[n >> 1];
    },
    /** Draws the light with its stickers' corners square (true) or rounded as the stickers' (false), for a test to compare. */
    squareShaftCorners: (on: boolean) => {
      for (const m of shaftMaterials) {
        m.userData.corners ??= m.uniforms.cornerCount.value;
        m.uniforms.cornerCount.value = on ? 0 : m.userData.corners;
      }
      requestDraw();
    },
    shaftDepthSize: () => ({ depth: shaftDepth ? [shaftDepth.width, shaftDepth.height] : null, view: [renderer.domElement.width, renderer.domElement.height] }),
    /** The placement editor's spots whose piece has a light. */
    placementGlowSlots: () => {
      if (!camera.layers.isEnabled(SHAFT_LAYER)) return [];
      return placementRoots.flatMap((root, slot) => lightsOf(root).some((mesh: any) => mesh.visible) ? [P.slotName(slot)] : []);
    },
    glowStats: () => {
      const all = glows.flatMap((list) => list ?? []);
      return { total: all.length, shown: all.filter((g) => g.mesh.visible).length };
    },
    /** Sample one sticker glow's rendered opacity along its edge. */
    stickerGlowOpacity(slot: string, a: number, b: number, positions: number[]) {
      const id = app.current.occ[slotByName(slot)], glow = glows[id].find((g) => g.a === a && g.b === b);
      if (!glow?.mesh.visible) return null;
      scene.updateMatrixWorld(true);
      const hidden: any[] = [];
      for (const list of glows) for (const gl of list ?? [])
        if (gl.mesh !== glow.mesh && gl.mesh.visible) { hidden.push(gl.mesh); gl.mesh.visible = false; }
      const attr = glow.mesh.geometry.getAttribute("position");
      // Two vertices to a row, at either end of the edge (makeStickerGlow).
      const localPoint = (t: number, row: number) =>
        new THREE.Vector3().fromBufferAttribute(attr, row * 2).lerp(new THREE.Vector3().fromBufferAttribute(attr, row * 2 + 1), t);
      const point = (t: number) => glow.mesh.localToWorld(localPoint(t, 0).lerp(localPoint(t, 1), .4));
      const center = point(.5), q = glow.mesh.getWorldQuaternion(new THREE.Quaternion());
      const normal = new THREE.Vector3(...P.pieces[id].faces[a].normal).applyQuaternion(q);
      const side = new THREE.Vector3(...P.pieces[id].faces[b].normal).applyQuaternion(q);
      const dir = normal.clone().addScaledVector(side, -normal.dot(side)).normalize().addScaledVector(side, -.4).normalize();
      const cam = camera.clone(); cam.position.copy(center).addScaledVector(dir, 3); cam.lookAt(center); cam.updateMatrixWorld(true);
      try {
        const n = 400, pixels = probeImage(cam, GLOWNET_LAYER, n, n, "drawn");
        return positions.map((t) => {
          const p = point(t).project(cam), x = Math.max(0, Math.min(n - 1, Math.floor((p.x + 1) * n / 2))), y = Math.max(0, Math.min(n - 1, Math.floor((p.y + 1) * n / 2)));
          return pixels[(y * n + x) * 4 + 3] / 255;
        });
      } finally { for (const mesh of hidden) mesh.visible = true; }
    },
    glowPaintTrial(color: Color) {
      const id = glows.findIndex((list) => list?.length);
      const index = glows[id][0].stickerIndex;
      const own = () => glows[id].filter((g) => g.stickerIndex === index);
      const invisible = noGlow ??= new THREE.MeshBasicMaterial({ visible: false });
      try {
        paintGlowSticker(id, index, paintMaterial!.glow(color));
        syncMeshes(app.current);
        const painted = own().every((g) => g.mesh.material.uniforms.color.value.getHex() === STICKER[color]);
        paintGlowSticker(id, index, invisible);
        syncMeshes(app.current);
        const blank = own().every((g) => !g.mesh.material.visible);
        clearGlowPaint();
        for (const piece of P.pieces) if (piece.id !== id)
          for (const face of piece.faces) if (face.sticker) paintGlowSticker(piece.id, face.sticker.index, invisible);
        syncMeshes(app.current);
        const focus = glows[id].every((g) => g.mesh.material.visible);
        const other = glows.flatMap((list, piece) => piece === id ? [] : list ?? []).every((g) => !g.mesh.material.visible);
        return { painted, blank, focus, other };
      } finally { clearGlowPaint(); syncMeshes(app.current); }
    },
    /** Sample light on specific points of exposed surfaces, in the puzzle's frame. */
    drawnLightAt(points: Vec3[]) {
      const size = 192;
      const frame = probeDrawnLight(false);
      return points.map((point) => {
        const p = pivot.localToWorld(new THREE.Vector3(...point)).project(camera);
        return frame[Math.floor((p.y + 1) * size / 2) * size + Math.floor((p.x + 1) * size / 2)];
      });
    },
    /** Geometries the renderer holds right now, to check that the guide frees its own. */
    geometries: () => renderer.info.memory.geometries,
    guide: () => {
      if (!guide) return null;
      const grays = [1, 2].map((level) => guideDimmed.filter((m) => stickerMesh3d.some((faces) => faces.includes(m)) && P.pieces.some((c) => c.faces.some(({ sticker }) => sticker && grayMaterial!(sticker.color, level as 1 | 2).sticker === m.material))).length);
      return {
        stage: guide.step.stage,
        alg: guide.step.alg,
        turns: guide.step.turns.length,
        after: guideRest(guide)?.after ?? null,
        index: guide.index,
        start: guide.start,
        focus: [...guide.focus].map((id) => P.slotName(app.current.occ.indexOf(id))).sort(),
        gray: grays[0],
        darkGray: grays[1],
        /** How light each level's gray is drawn, from the stickers in it: [left alone, left for later]. */
        grayValues: [1, 2].map((level) => [...new Set(guideDimmed.filter((m) => P.pieces.some((c) => c.faces.some(({ sticker }) => sticker && grayMaterial!(sticker.color, level as 1 | 2).sticker === m.material))).map((m) => +m.material.color.r.toFixed(3)))]),
        arrows: guideArrows?.visible ? guideArrows.userData.count : 0,
        /** Each path: the sticker it follows, from where and facing which way, to where and facing which way. */
        paths: guide.arrows.map((p) => p.outward ? `piece ${P.slotName(p.from)} > ${P.slotName(p.to)}${p.dashed ? " dashed" : ""}` : `${p.color} ${P.slotName(p.from)}/${probeFaceName(p.startFace.normal, p.face)} > ${P.slotName(p.to)}/${probeFaceName(p.endFace.normal, p.face)}${p.lands ? " lands" : ""}${p.dashed ? " dashed" : ""}${p.twist ? " twist" : ""}`),
        /** How many pieces fly together on each path (a core piece with the extension pieces against it is three, two or three). */
        units: guide.arrows.filter((p) => !p.layer).map((p) => 1 + (p.unit?.length ?? 0)),
        /** For each path, whether it is an arc along the one turn that moves its piece. */
        arcs: guide.arrows.map((p) => !!p.spin),
        /**
         * Each piece that turns in place: its slot, how far the disc says it turns (degrees,
         * right-handed about the axis out through it), how far its flying piece has turned
         * halfway through its flight, and how far out along the axis the flying piece is
         * at 25 even times of its flight.
         */
        /**
         * Each flying piece one turn of a layer moves: that turn (degrees, right-handed about
         * its axis), and whether the piece only ever turns that way along its flight.
         */
        /** With Land in place, each piece that fades: its slot, whether its copy leaves it, and how much of it shows now (1 whole, 0 gone). */
        fades: guideArrows?.userData.fades ? guideArrows.userData.fades.map((f: any) => ({ slot: P.slotName(guide!.from.occ.indexOf(f.piece)), departs: f.departs, shown: Math.round(f.shown * 100) / 100 })) : [],
        turnsWith: guideArrows?.visible
          ? guideArrows.userData.runners.filter((r: any) => r.turn).map((r: any) => {
              const axis = new THREE.Vector3(...r.turn.axis);
              const about = (q: any) => {
                const d = q.clone().multiply(r.turns[0].clone().invert());
                return 2 * Math.atan2(new THREE.Vector3(d.x, d.y, d.z).dot(axis), d.w);
              };
              const angles = r.turns.map(about);
              const way = Math.sign(r.turn.angle);
              return { angle: Math.round((r.turn.angle * 180) / Math.PI), withTurn: angles.every((x: number, k: number) => !k || way * (x - angles[k - 1]) > -1e-3) };
            })
          : [],
        twists: guideArrows?.visible
          ? guideArrows.userData.runners.filter((r: any) => r.twist).map((r: any) => {
              const q = r.turns[RUNNER_STEPS / 2].clone().multiply(r.turns[0].clone().invert());
              const half = 2 * Math.atan2(new THREE.Vector3(q.x, q.y, q.z).dot(r.twist.axis), q.w);
              return {
                slot: P.slotName(app.current.occ.indexOf(r.copy.userData.piece)),
                angle: Math.round((r.twist.angle * 180) / Math.PI),
                half: Math.round((half * 180) / Math.PI),
                lift: Array.from({ length: 25 }, (_, k) => Math.round(r.place(k / 24).sub(r.twist.home).dot(r.twist.axis) * 1000) / 1000),
              };
            })
          : [],
        /** Whether every flying piece is made of the puzzle's own lit materials, and casts and takes shadows where it is drawn plainly. */
        flyersLit: guideArrows?.visible
          ? guideArrows.userData.runners.every((r: any) => {
              const meshes: any[] = [];
              r.copy.traverse((o: any) => o.isMesh && meshes.push(o));
              return meshes.length > 0 && meshes.every((m) => m.material.isMeshPhysicalMaterial) && meshes.filter((m) => m.material.depthWrite).every((m) => m.castShadow && m.receiveShadow);
            })
          : false,
        mode: activeSolve?.mode ?? solveOptions(app.current).mode,
        fullColor: guideFullColor,
        runners: guideArrows?.visible ? guideArrows.userData.runners.length : 0,
        /** Sticker glows of the pieces the step doesn't apply to that are drawn, and that are not; and of those it does apply to that are drawn. */
        otherGlow: P.pieces.filter((c) => !guide!.focus.has(c.id)).flatMap((c) => glows[c.id] ?? []).reduce((n, gl) => n + (gl.paint && gl.paint === noGlow ? 0 : 1), 0),
        otherNoGlow: P.pieces.filter((c) => !guide!.focus.has(c.id)).flatMap((c) => glows[c.id] ?? []).reduce((n, gl) => n + (gl.paint && gl.paint === noGlow ? 1 : 0), 0),
        focusGlow: [...guide.focus].flatMap((id) => glows[id] ?? []).reduce((n, gl) => n + (gl.paint ? 0 : 1), 0),
        /** How many meshes the paths are drawn with (a shaft, a start and a head, each cased; and a ring for a piece reaching home). */
        pathMeshes: guideArrows?.visible ? guideArrows.userData.drawn : 0,
        /** The worst miss between a path's shaft and its head: how far off the head's axis the shaft ends, inside the head's base (1 if outside it). */
        headGap: guideArrows?.visible ? guideArrows.userData.headGap : -1,
        /** How many sampled points of the paths, away from their ends, are inside the puzzle. */
        pathsThrough: guideArrows?.visible ? guideArrows.userData.through : -1,
        /** How far, in pieces, the farthest path goes outside the room the 3D view shows. */
        pathsOut: guideArrows?.visible ? guideArrows.userData.out : -1,
        pathsTurning: guideArrows?.visible ? guideArrows.userData.turning : -1,
        pathsBend: guideArrows?.visible ? guideArrows.userData.bend : -1,
        pathPoints: guideArrows?.visible ? guide.arrows.map((p) => Array.from({ length: 25 }, (_, k) => runnerPoint(p, k / 24).toArray().map((v: number) => Math.round(v * 100) / 100))) : [],
        // Which way each flying copy's followed sticker faces at 13 even places along its flight.
        /** How each flying copy (a twist's included) is turned at 13 places evenly along its path, from how it starts, as quaternions [x, y, z, w]. */
        runnerTurned: guideArrows?.visible ? guideArrows.userData.runners.map((r: any) => Array.from({ length: 13 }, (_, k) => r.turns[(k * RUNNER_STEPS) / 12].clone().multiply(r.turns[0].clone().invert()).toArray().map((v: number) => Math.round(v * 100) / 100))) : [],
        runnerFacing: guideArrows?.visible ? guideArrows.userData.runners.map((r: any) => Array.from({ length: 13 }, (_, k) => new THREE.Vector3(...r.followed).applyQuaternion(r.turns[(k * RUNNER_STEPS) / 12]).toArray().map((v: number) => Math.round(v * 100) / 100))) : [],
      };
    },
    view: () => pivot.quaternion.toArray(),
    /** Put the 3D view at an exact angle for browser checks of its indicators. */
    setView: (q: Quat) => {
      pivot.quaternion.set(q[0], q[1], q[2], q[3]).normalize();
      pivot.updateMatrixWorld(true);
      updateCompass();
      requestDraw();
    },
    /** Client coordinates of a point in the puzzle's frame. */
    screenPoint: (point: Vec3) => toScreen(canvas(), new THREE.Vector3(...point)),
    cameraDistance: () => camera.position.z,
    /** Whether the 3D piece or glow pass reaches the edge of its viewport. */
    pieceAtViewportEdge(includeGlow = false) {
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      const width = size.x, height = size.y;
      const pixels = includeGlow ? probeImage(camera, 0, width, height, "drawn", SHAFT_LAYER) : probeImage(camera, 0, width, height, "id");
      // The light's haze fades out gradually rather than ending: a trace too faint to see
      // (under 3%) may reach the edge.
      const min = includeGlow ? 8 : 1;
      for (let x = 0; x < width; x++)
        if (pixels[x * 4 + 3] >= min || pixels[((height - 1) * width + x) * 4 + 3] >= min) return true;
      for (let y = 0; y < height; y++)
        if (pixels[y * width * 4 + 3] >= min || pixels[(y * width + width - 1) * 4 + 3] >= min) return true;
      return false;
    },
    /** Height in CSS pixels of the visible pieces, excluding glow. */
    pieceScreenHeight() {
      const w = Math.round(renderer.domElement.clientWidth), h = Math.round(renderer.domElement.clientHeight);
      const pixels = probeImage(camera, 0, w, h, "id");
      let bottom = h, top = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
        if (pixels[(y * w + x) * 4 + 3] >= 128) { bottom = Math.min(bottom, y); top = Math.max(top, y); }
      return top < 0 ? 0 : top - bottom + 1;
    },
    /** A point both on a label and on a piece behind it, for gesture tests. */
    pointUnderLabel() {
      const c = canvas();
      for (const label of document.querySelectorAll<HTMLElement>(".cmp")) {
        const r = label.getBoundingClientRect();
        for (let y = Math.ceil(r.top + 2); y < r.bottom - 2; y += 2)
          for (let x = Math.ceil(r.left + 2); x < r.right - 2; x += 2)
            if (document.elementFromPoint(x, y)?.closest(".cmp") === label && pickCube(c, x, y)) return { id: label.id, x, y };
      }
      return null;
    },
    // Deliberate faults, for testing the tests: draw two pieces in each other's places,
    // or turn one piece's mesh a quarter turn about a face's axis. resync() redraws
    // every piece where the model puts it.
    faultSwap(a: string, b: string) {
      const ga = meshes[app.current.occ[slotByName(a)]], gb = meshes[app.current.occ[slotByName(b)]];
      const [pa, qa] = [ga.position.clone(), ga.quaternion.clone()];
      ga.position.copy(gb.position);
      ga.quaternion.copy(gb.quaternion);
      gb.position.copy(pa);
      gb.quaternion.copy(qa);
    },
    faultTwist(slot: string, face: string) {
      const g = meshes[app.current.occ[slotByName(slot)]];
      const a = DIRS[COMPASS_FACES.indexOf(face)];
      g.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(a[0], a[1], a[2]), Math.PI / 2));
    },
    resync: () => syncMeshes(app.current),
    /** Milliseconds per quarter turn, as the speed slider sets it. */
    speed: () => speedMs,
    /**
     * The angle on screen (degrees, y down) of a line along face `face`'s axis through the
     * world point under client point (x, y) in the plane through the puzzle's middle facing
     * the camera: by three.js's own projection, to check the edge labels' arrows against.
     */
    axisAt: (face: string, x: number, y: number) => {
      const r = canvas().getBoundingClientRect();
      const ndc = new THREE.Vector3(((x - r.left) / r.width) * 2 - 1, -(((y - r.top) / r.height) * 2 - 1), 0.5);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
      if (!hit) return null;
      const d = COMPASS_FACES.indexOf(face);
      const dir = new THREE.Vector3(DIRS[d][0], DIRS[d][1], DIRS[d][2]).applyQuaternion(pivot.quaternion);
      const a = hit.clone().project(camera), b = hit.clone().addScaledVector(dir, 0.01).project(camera);
      return (Math.atan2(-(b.y - a.y) * r.height, (b.x - a.x) * r.width) * 180) / Math.PI;
    },
    /** The turn in progress, how far along (0 to 1), and whether the turns are paused. */
    turning: () => ({ angle: anim ? anim.angle : null, done: anim ? Math.min(1, ((pausedAt ?? performance.now()) - anim.start) / (anim.duration || 1)) : null, paused: pausedAt !== null, queued: queue.length }),
    /** Piece transforms in the puzzle frame, including a partly turned layer. */
    turnPose: () => {
      pivot.updateMatrixWorld(true);
      const inverse = pivot.matrixWorld.clone().invert();
      return meshes.map((mesh: any) => inverse.clone().multiply(mesh.matrixWorld).elements.map((n: number) => Math.round(n * 1e6) / 1e6));
    },
    /** The fixed interior's orientation in the puzzle frame. */
    interiorPose: () => {
      if (!interiorMesh) return null;
      pivot.updateMatrixWorld(true);
      const matrix = pivot.matrixWorld.clone().invert().multiply(interiorMesh.matrixWorld);
      return new THREE.Quaternion().setFromRotationMatrix(matrix).toArray();
    },
    /** While editing colors: how the painted colors fit, and the color of a painted face. */
    editing: () => edit && { level: edit.fit.level, problems: edit.fit.problems.map((p) => p.text), paint: edit.paint },
    // The slots with a halo, how many of a slot's faces the 3D view shows unblocked, and
    // how much halo a view draws. A flat-view face letter: the glow alone (its pixels'
    // summed opacity, in whole pixels). "3d": how many pixels of the puzzle as drawn the
    // rims change, so a rim hidden behind the puzzle counts nothing.
    highlighted: () => (edit?.highlight ?? []).map(P.slotName),
    /** The pieces the halo marks: those named, or for one nothing shows, those around it. */
    haloed: () => haloSlots().map(P.slotName).sort(),
    /**
     * The pixels of the 3D view the halo's outline changes ("changed"), how many of them
     * it turns the halo's own purple ("purple"), and how many are on each sticker
     * ("slot/face") of each piece the halo doesn't mark.
     */
    outlineOver: () => {
      const w = 192, h = 192;
      const [plain, ringed] = outlineImages(w, h);
      const ids = probeImage(camera, 0, w, h, "id"), colors = probeImage(camera, 0, w, h, "color");
      const marked = new Set(haloSlots().map(P.slotName));
      const over: Record<string, number> = {};
      const c = new THREE.Color(HALO.color);
      const [pr, pg, pb] = [c.r, c.g, c.b].map((v) => v * 255);
      let changed = 0, purple = 0, inside = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = ((h - 1 - y) * w + x) * 4;
          if (Math.abs(plain[i] - ringed[i]) + Math.abs(plain[i + 1] - ringed[i + 1]) + Math.abs(plain[i + 2] - ringed[i + 2]) <= 24) continue;
          changed++;
          if (Math.abs(ringed[i] - pr) + Math.abs(ringed[i + 1] - pg) + Math.abs(ringed[i + 2] - pb) < 90) purple++;
          const hit = probeDecode(ids, colors, w, h, x, y);
          if (hit && !("plastic" in hit) && !marked.has(hit.slot)) over[`${hit.slot}/${hit.face}`] = (over[`${hit.slot}/${hit.face}`] ?? 0) + 1;
          if (hit && marked.has(hit.slot)) inside++; // the band over a haloed piece itself
        }
      return { changed, purple, over, inside };
    },
    /** The stickers the shown problem's hint circles, and how many pixels of the 3D view their rings cover. */
    marks: () => {
      const list = (edit?.marks ?? []).map((m) => ({ slot: P.slotName(m.slot), face: m.face < 0 ? "piece" : COMPASS_FACES[m.face] }));
      const plain = probeImage(camera, 0, 192, 192, "drawn"), framed = probeImage(camera, 0, 192, 192, "drawn", HALO_LAYER);
      let px = 0;
      for (let i = 0; i < plain.length; i += 4) if (Math.abs(plain[i] - framed[i]) + Math.abs(plain[i + 1] - framed[i + 1]) + Math.abs(plain[i + 2] - framed[i + 2]) > 24) px++;
      return { list, px };
    },
    /** The glass boxes a shape hint draws itself (none while the Shape tool's own boxes show). */
    hintBoxes: () => hintGhosts.filter((g) => g.parent).length,
    /** The Shape tool's glass boxes now: each one's spot (slot name) and whether it is drawn fainter. */
    ghostBoxes: () => ghosts.filter((g) => g.parent).map((g) => ({ slot: P.slotName(g.userData.slot), dim: g.material === ghostDimMaterial })),
    /** The slots whose drawn piece (or blank) the 3D view outlines now. */
    outlined: () => (edit?.highlight ? haloSlots().filter((s) => drawnAt(edit!.shown, s)).map(P.slotName).sort() : []),
    facesSeen: (slot: string) => solidSpots() ? Number(slotSeen(edit!.shown, slotByName(slot))) : facesSeen(edit?.shown ?? app.current, slotByName(slot)),
    /** Tap coordinates for each visible face of a piece, including plastic faces. */
    placementSpot(slot: string) {
      const s = slotByName(slot);
      if (!edit?.placement) return null;
      const el = canvas();
      for (const face of placedFaces[s] ?? []) {
        const rect = el.getBoundingClientRect();
        const { x, y } = probeScreen(pivot.localToWorld(new THREE.Vector3(...face.center)), rect);
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
        const hit = pickCube(el, x, y);
        if (hit && P.slotAt(hit.cell) === s) return { x, y };
      }
      return null;
    },
    // `hiding` false draws them as if no haloed piece hid the halos behind it, to compare.
    /** Pixels near white that flat-view face `view` draws (the dashed outline of a sticker with no color yet, on a puzzle without white). */
    flatPalePixels: (view: string) => {
      const nc = netCams.find((c) => c.face === view);
      if (!nc) return null;
      const img = probeImage(aimNetCam(nc, flatQuaternion()), NET_LAYER, 160, 160, "drawn");
      let n = 0;
      for (let i = 0; i < img.length; i += 4) if (img[i + 3] > 0 && img[i] > 200 && img[i + 1] > 200 && img[i + 2] > 200) n++;
      return n;
    },
    haloPixels: (view: string, hiding = true) => {
      const nc = netCams.find((c) => c.face === view);
      if (!nc) {
        const [plain, ringed] = outlineImages(192, 192);
        let px = 0;
        for (let i = 0; i < plain.length; i += 4) if (Math.abs(plain[i] - ringed[i]) + Math.abs(plain[i + 1] - ringed[i + 1]) + Math.abs(plain[i + 2] - ringed[i + 2]) > 24) px++;
        return px;
      }
      const bodies = haloBodies.filter((b) => b.parent);
      if (!hiding) for (const b of bodies) b.visible = false;
      const img = probeImage(nc ? aimNetCam(nc, flatQuaternion()) : camera, nc ? nc.layer : HALO_LAYER, 96, 96, "drawn");
      for (const b of bodies) b.visible = true;
      let n = 0;
      for (let i = 3; i < img.length; i += 4) n += img[i];
      return Math.round(n / 255);
    },
    /** The haloed slots the 3D view can't show now, and where their arrow is (client coordinates; null while hidden). */
    haloArrowHit: (x: number, y: number) => hitsHaloArrow(canvas(), x, y),
    haloArrow: () => {
      // Where on screen its start and its middle are, and how far it has faded in.
      const shown = haloArrow?.visible && haloArrowFade.value > 0;
      const el = renderer.domElement as HTMLElement;
      const r = el.getBoundingClientRect();
      const scr = (p: any) => {
        const [x, y] = toScreen(el, p);
        return { x: r.left + x, y: r.top + y };
      };
      const inside = shown && haloArrow.userData.pts.every((p: any) => { const at = scr(p); return at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom; });
      // The angle, in degrees, between the tube's end and the head's line: 0 where it runs straight in.
      const u = haloArrow?.userData;
      const joins = shown ? Math.round(u.curve.getTangentAt(1).angleTo(u.tip.clone().sub(u.base)) * 180 / Math.PI) : null;
      // Whether nothing but the pieces pointed at lies between the head and them.
      return { joins, clear: shown ? u.clear : null, behind: hiddenHalos().map(P.slotName).sort(), opacity: Math.round(haloArrowFade.value * 100) / 100, zoom: shown ? haloArrow.userData.zoom : null, inside, at: shown ? scr(haloArrow.userData.start) : null, mid: shown ? scr(haloArrow.userData.mid) : null };
    },
    /**
     * Lost?: its phase, the candidates left, the question (its spot) and the answers
     * offered, whether the spot is marked, and how many stickers are drawn gray.
     */
    /** How many stickers are drawn gray (a step's or Lost?'s). */
    grayStickers: () => guideDimmed.filter((m) => stickerMesh3d.some((faces) => faces.includes(m))).length,
    lostEdit: () => !!lostEdit,
    /** Makes the person's puzzle the turns followed with turn i made the other way and turn j left out (indices into the step asked from). */
    lostTruthTwo: (i: number, j: number) => {
      const l = lost;
      if (!l) return null;
      const off = l.steps[l.steps.length - 1].start - l.start;
      const turns = l.all.map((t, k) => (k === off + i ? { def: t.def, amount: P.moves[t.def].order - t.amount } : t)).filter((_, k) => k !== off + j);
      const state = l.from.clone();
      const made = turns.filter((t) => applyTurn(state, t));
      lostTruth = { made, as: [], at: off + i, slip: "amount", state, grip: [], last: l.all.length - 1 };
      return made.length;
    },
    saveSession: () => saveSession(true),
    lost: () =>
      lost && {
        phase: lost.phase,
        cands: lost.cands.length,
        question: lost.question && (lost.question.kind === "color" ? `${P.slotName(lost.question.slot)}/${COMPASS_FACES[heldSide(P, questionSide(P, lost.question), shownOver)]}` : `${P.slotName(lost.question.slot)}?`),
        answers: [...document.querySelectorAll<HTMLElement>("#lost-opts [data-lost]")].map((b) => b.dataset.lost),
        marked: !!lostMarker,
        outlined: !!lostOutlined(),
        known: [...lostKnown().values()].reduce((total, faces) => total + faces.size, 0),
        text: $("lost-q").textContent,
        gray: P.pieces.reduce((total, piece) => total + piece.faces.filter(({ sticker }) =>
          sticker && stickerMesh3d[piece.id]?.[sticker.index]?.material === grayMaterial?.(sticker.color, 1).sticker,
        ).length, 0),
      },
    /** The Lost? ring's center on screen and the sticker it marks. */
    lostRing: () => {
      const q = lost?.question;
      if (!lostMarker || q?.kind !== "color") return null;
      const face = questionFace(app.current, q);
      if (face === undefined) return null;
      const slot = P.slotName(q.slot);
      const sticker = P.pieces[app.current.occ[q.slot]].faces[face].sticker;
      if (!sticker) return null;
      const point = pivot.localToWorld(lostMarker.position.clone());
      return { ...probeScreen(point, canvas().getBoundingClientRect()), slot, face: sticker.index, normal: q.normal };
    },
    /** Picks candidate i of those left as the person's puzzle (by the turns made), for lostAnswer to answer as. */
    lostPick: (i: number) => {
      lostTruth = lost?.phase === "up" || lost?.phase === "orient" || lost?.phase === "last" ? (lost.cands[i] ?? null) : null;
      return lostTruth && lostTruth.slip;
    },
    /** The answer the picked candidate's puzzle gives to the question asked now. */
    lostAnswer: () => {
      const l = lost;
      if (!l || !lostTruth) return null;
      if (l.phase === "last") return `t:${l.all.length - 1}`;
      if (l.phase === "up") return centerColor(lostTruth.state, P.grips[0].directions[0].direction);
      if (l.phase === "front") return centerColor(lostTruth.state, P.grips[0].directions[1].direction);
      if (l.phase === "orient") return lostTruth.state.over ? "over" : "held";
      const held = heldAs([lostTruth], l.over === null ? { up: l.up!, front: l.front! } : { over: l.over })[0].state;
      if (lostCenterLandmarkIndex(l) !== null && l.question) return `o:${held.ori[l.question.slot]}`;
      if (l.phase === "ask") {
        const answer = answerOf(held, l.question!);
        if (answer === "black" && isTiltedQuestion(P, l.question)) return "different-shape";
        return answer ?? (held.occ[l.question!.slot] < 0 ? "empty" : "none");
      }
      return held.appearanceKey() === l.cands[0].state.appearanceKey() ? "yes" : "no";
    },
    painted: (slot: string, face: string) => edit?.colors[slotByName(slot) * 6 + COMPASS_FACES.indexOf(face)] ?? null,
    /**
     * While editing: the shape as tapped so far (spots emptied and filled that no real
     * pieces account for yet, and the empty spots marked for the Shape tool), how many
     * stickers show as not painted yet and how many dashed outlines are drawn, and where
     * the halo's Hide pill is (client coordinates; null while hidden).
     */
    /** While editing: what face `face` of slot `slot` shows: a color, "unpainted" (a sticker not colored yet), "plastic", or null where nothing shows. */
    editFace: (slot: string, face: string) => {
      const c = edit?.view[slotByName(slot) * 6 + COMPASS_FACES.indexOf(face)];
      return c === UNPAINTED ? "unpainted" : c === null ? "plastic" : (c ?? null);
    },
    shapeEdit: () => {
      if (!edit) return null;
      const pill = $("halo-hide");
      const r = pill.getBoundingClientRect();
      return {
        removed: [...edit.removed].map(P.slotName).sort(),
        added: [...edit.added].map(P.slotName).sort(),
        spots: ghosts.filter((g) => g.parent).map((g) => P.slotName(g.userData.slot)).sort(),
        unpainted: edit.view.filter((c) => c === UNPAINTED).length,
        outlines: overlays.filter((g) => g.parent && g.children[1].visible).length,
        pill: pill.hidden ? null : { x: r.left + r.width / 2, y: r.top + r.height / 2 },
      };
    },
    /** Whether a slot is filled in the shape being edited (or in the position, when not editing). */
    filled: (slot: string) => (edit ? draftFilled(edit, slotByName(slot)) : app.current.occ[slotByName(slot)] >= 0),
    /** Where the middle of a slot appears on screen (client coordinates), filled or not. */
    spot(slot: string) {
      const p = P.slotPos[slotByName(slot)];
      const v = pivot.localToWorld(new THREE.Vector3(p[0], p[1], p[2])).project(camera);
      const r = canvas().getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    /**
     * The glow of the piece in slot alone, as drawn by a face's flat-view camera
     * (view "U", "F", ...): its opacity (0-1) at the point offset from the slot's center
     * by each [face, distance], in the puzzle's frame.
     */
    /** The colors of the glow around a sticker. */
    glowColors(slot: string, face: string) {
      const s = slotByName(slot);
      const byHex = new Map(Object.entries(STICKER).map(([c, h]) => [h, c]));
      const st = edit?.shown ?? app.current;
      const local = ROT_DIR[ROT_INV[st.ori[s]] * 6 + COMPASS_FACES.indexOf(face)];
      return [...new Set((glows[st.occ[s]] ?? []).filter((g) => g.b === local && g.mesh.material.visible)
        .map((g) => byHex.get(g.mesh.material.uniforms.color.value.getHex())))].sort();
    },
    glowAt(slot: string, view: string, points: [string, number][][]) {
      const s = slotByName(slot);
      const st = edit?.shown ?? app.current;
      const id = st.occ[s];
      const nc = netCams.find((c) => c.face === view)!;
      const cam = aimNetCam(nc, flatQuaternion());
      const n = 400;
      const own = new Set((glows[id] ?? []).map((g) => g.mesh));
      const hidden: any[] = [];
      for (const list of glows) for (const g of list ?? []) if (g.mesh.visible && !own.has(g.mesh)) (hidden.push(g.mesh), (g.mesh.visible = false));
      let img: Uint8Array;
      try {
        img = probeImage(cam, GLOWNET_LAYER, n, n, "drawn");
      } finally {
        for (const m of hidden) m.visible = true;
      }
      cam.updateMatrixWorld();
      return points.map((offs) => {
        const local = new THREE.Vector3(...P.slotPos[s]);
        for (const [f, k] of offs) local.add(new THREE.Vector3(...DIRS[COMPASS_FACES.indexOf(f)]).multiplyScalar(k));
        const p = pivot.localToWorld(local).project(cam);
        const px = Math.min(n - 1, Math.max(0, Math.floor(((p.x + 1) / 2) * n)));
        const py = Math.min(n - 1, Math.max(0, Math.floor(((p.y + 1) / 2) * n)));
        return img[(py * n + px) * 4 + 3] / 255;
      });
    },
    shadeRestError,
    /**
     * Whether the glow lying in the plane of one face of the piece in slot, showing the
     * sticker of another, is drawn now; faces as they are in the position shown at rest.
     */
    stickerGlow(slot: string, plane: string | number, sticker: string | number) {
      const s = slotByName(slot);
      const st = app.current;
      const local = (f: string | number) => typeof f === "number" ? f : ROT_DIR[ROT_INV[st.ori[s]] * 6 + COMPASS_FACES.indexOf(f)];
      const g = glows[st.occ[s]].find((g) => g.a === local(plane) && g.b === local(sticker));
      return g ? { shown: g.mesh.visible } : null;
    },
    /**
     * Flat-view shading over every flat tile: how many tiles are shaded and how many have
     * bands on two opposite edges (a recess between two walls); the largest gap between
     * the drawn value at an edge's midpoint and that edge's band (should be ~0); the
     * darkest value drawn past the ramp from every edge (should be 1, a clean middle); and
     * the darkest value drawn anywhere, with the darkness of one band.
     */
    flatShadeProfile() {
      let shaded = 0, channels = 0, edgeErr = 0, middle = 1, darkest = 1;
      for (const list of flatShadeFaces)
        for (const f of list ?? []) {
          if (!f.cur) continue;
          const n = f.cur;
          if (n.some((v) => v > 0)) shaded++;
          if ((n[4] > 0 && n[5] > 0) || (n[6] > 0 && n[7] > 0)) channels++;
          // The shading the square's material draws, at points 1/16 of the square apart.
          for (let i = 0; i < 17 * 17; i++) {
            const x = (i % 17) / 16, y = Math.floor(i / 17) / 16, v = flatBrightness(n, x, y);
            darkest = Math.min(darkest, v);
            const mid = (t: number) => Math.abs(t - 0.5) < 1e-6, at0 = (t: number) => Math.abs(t) < 1e-6, at1 = (t: number) => Math.abs(t - 1) < 1e-6;
            if (mid(y) && at0(x)) edgeErr = Math.max(edgeErr, Math.abs(v - (1 - n[4])));
            if (mid(y) && at1(x)) edgeErr = Math.max(edgeErr, Math.abs(v - (1 - n[5])));
            if (mid(x) && at0(y)) edgeErr = Math.max(edgeErr, Math.abs(v - (1 - n[6])));
            if (mid(x) && at1(y)) edgeErr = Math.max(edgeErr, Math.abs(v - (1 - n[7])));
            if (Math.min(x, 1 - x) >= FLAT_AO_RAMP && Math.min(y, 1 - y) >= FLAT_AO_RAMP) middle = Math.min(middle, v);
          }
        }
      return { shaded, channels, edgeErr, middle, darkest, oneBand: 1 - FLAT_EDGE_DARK };
    },
    /** What the effect switches currently control: glow layers, the key light's shadows, and shading. */
    effects: () => ({
      glow3d: camera.layers.isEnabled(SHAFT_LAYER),
      glowFlat: netCams.length ? netCams.every((c) => c.cam.layers.isEnabled(GLOWNET_LAYER)) : glowOn.flat,
      flatGlowOpacity: drawnFlatGlowOpacity,
      shadows: !!keyLight?.castShadow,
      shading: aoOn["3d"] && aoOn.flat,
      gloss: stickerMats.some((m) => m.clearcoat > 0 && m.clearcoatRoughnessMap),
      bumpMap: stickerMats.some((m) => m.clearcoatNormalMap !== null),
    }),
    /** The color on the specified model face (null for plastic or empty). */
    model(slot: string, face: string | number) {
      return probeFaceAt(app.current, slotByName(slot), face)?.sticker?.color ?? null;
    },
    sticker(slot: string, face: string | number, anyFace = false) {
      const st = edit?.shown ?? app.current;
      const s = slotByName(slot);
      const surface = probeFaceAt(st, s, face);
      if (!surface || (!surface.sticker && !anyFace)) return null;
      const center = new THREE.Vector3(...centroid(surface.vertices));
      // The mesh follows the finger before the state records a turn.
      const point = drawnAt(st, s).localToWorld(center);
      return probeScreen(point, canvas().getBoundingClientRect());
    },
    at3d: (x: number, y: number) => probe3d().at(x, y),
    /** The movable piece a touch would pick, if any. */
    pick3d: (x: number, y: number) => {
      const hit = pickCube(canvas(), x, y);
      const slot = hit ? P.slotAt(hit.cell) : -1;
      return slot < 0 ? null : P.slotName(slot);
    },
    /** Every distinct (slot, face, color) drawn in the 3D view, sampled every step CSS pixels. */
    scan3d(step = 6) {
      const { r, at } = probe3d();
      const seen = new Map<string, ProbeHit>();
      for (let y = r.top + step / 2; y < r.bottom; y += step)
        for (let x = r.left + step / 2; x < r.right; x += step) {
          const h = at(x, y);
          if (h && !("plastic" in h)) seen.set(`${h.slot}/${h.face}/${h.color}`, h);
        }
      return [...seen.values()];
    },
    /**
     * Stickers the model says face the 3D view's camera that are not drawn: at the center
     * of each, the drawing shows that slot's piece without that sticker, or nothing.
     * (Where another piece is drawn in front, the sticker is hidden, not missing.)
     */
    missing3d() {
      const { r, at } = probe3d();
      const st = app.current;
      const out: string[] = [];
      for (let s = 0; s < P.numSlots; s++) {
        const id = st.occ[s];
        if (id < 0) continue;
        for (const face of P.pieces[id].faces) {
          if (!face.sticker) continue;
          const address = face.sticker.index;
          const { point, normal } = probeFacePose(st, s, face);
          if (normal.dot(camera.position.clone().sub(point)) <= 0 || hidesItself(st, s, point)) continue; // faces away
          const p = probeScreen(point, r);
          const h = at(p.x, p.y);
          const slot = P.slotName(s), name = `${slot}/${address}`;
          if (!h) out.push(`${name}: nothing drawn`);
          else if (h.slot !== slot) continue; // hidden behind another piece
          else if ("plastic" in h) out.push(`${name}: piece ${h.piece} drawn without it`);
          else if (h.sticker !== address || h.piece !== id) out.push(`${name}: ${h.slot}/${h.face} of piece ${h.piece} drawn there`);
        }
      }
      return out;
    },
    /**
     * Every sticker the model turns toward one face of the flat view: where its middle is in
     * the whole view, in layout units from the top left, the color the model has there, and
     * what is drawn there. For any puzzle, where flatFace reads a grid.
     */
    flatStickers(face: string) {
      const nc = netCams.find((c) => c.face === face);
      if (!nc) return null;
      const st = app.current, { box, normal } = nc.flat;
      const cam = aimNetCam(nc, flatQuaternion());
      const w = 300, h = Math.round((w * box.h) / box.w);
      const ids = probeImage(cam, NET_LAYER, w, h, "id");
      const colors = probeImage(cam, NET_LAYER, w, h, "color");
      cam.updateMatrixWorld();
      return P.slotPos.flatMap((_, s) => (P.pieces[st.occ[s]]?.faces ?? []).flatMap((f) => {
        if (!f.sticker || dot(matVec(ROTATIONS[st.ori[s]], f.normal), normal) < 1 - 1e-6) return [];
        const p = probeFacePose(st, s, f).point.project(cam);
        const x = (p.x + 1) / 2, y = (1 - p.y) / 2;
        return [{ slot: P.slotName(s), piece: st.occ[s], color: f.sticker.color, x: box.x + x * box.w, y: box.y + y * box.h, drawn: probeDecode(ids, colors, w, h, x * w, y * h) }];
      }));
    },
    /** What one face of the flat view shows at points across it, in puzzle units right and up from its middle: the piece and color there (null for the background), and the color as drawn. */
    flatAt(face: string, points: [number, number][]) {
      const nc = netCams.find((c) => c.face === face);
      if (!nc) return null;
      const cam = aimNetCam(nc, flatQuaternion()), n = 420, { left, right, top } = nc.flat.extent;
      const [ids, colors, drawn] = (["id", "color", "drawn"] as const).map((mode) => probeImage(cam, NET_LAYER, n, n, mode) as Uint8Array);
      return points.map(([x, y]) => {
        const px = ((x - left) / (right - left)) * n, py = ((top - y) / (right - left)) * n, i = ((n - 1 - Math.floor(py)) * n + Math.floor(px)) * 4;
        return { hit: probeDecode(ids, colors, n, n, px, py), rgb: [...drawn.slice(i, i + 3)] };
      });
    },
    /** How each curved piece is shaded in one face of the flat view, by the spot it is in, or started the turn from. */
    flatSlopes(face: string) {
      const nc = netCams.find((c) => c.face === face);
      if (!nc) return null;
      const cam = aimNetCam(nc, flatQuaternion());
      scene.updateMatrixWorld();
      cam.updateMatrixWorld();
      const st = anim ? anim.before : app.current;
      return Object.fromEntries(P.slotPos.map((_, s) => [P.slotName(s), slopeOf(st.occ[s], cam)]));
    },
    /** One face of the flat view as a grid of cells, top row first, as that face is seen. */
    flatFace(face: string) {
      const nc = netCams.find((c) => c.face === face);
      if (!nc) return null;
      const cam = aimNetCam(nc, flatQuaternion());
      const n = 210;
      const ids = probeImage(cam, NET_LAYER, n, n, "id");
      const colors = probeImage(cam, NET_LAYER, n, n, "color");
      const { left, right } = nc.flat.extent;
      const toPx = (u: number) => ((u - left) / (right - left)) * n;
      const { range, step } = gridOf(P);
      const cells = Array.from({ length: gridWidth(app.current) }, (_, i) => i * step - range);
      return cells.map((row) => cells.map((col) => probeDecode(ids, colors, n, n, toPx(col), toPx(row))));
    },
  };
  // Tests can change the view through the probe without input. Polling drawing and
  // warm-up progress must leave the frame and idle scheduler alone.
  const probe = (window as any).xcubeProbe;
  const readOnly = new Set(["idle", "drawCount", "shaderTimings", "shaderPrograms", "reflectionTiming"]);
  for (const [k, f] of Object.entries(probe))
    if (typeof f === "function" && !readOnly.has(k))
      probe[k] = function (this: any, ...a: any[]) {
        requestDraw();
        return (f as any).apply(this, a);
      };
}

// ------------------------------------------------------------------ the hidden restart dump

/**
 * The Lab's restart dump (debug info: the start, the turns, a solve with its steps, Lost?
 * and an edit in progress), kept on this device so a reload (iOS drops a page in the
 * background when short of memory) doesn't lose a solve: after one, the Lab offers to pick
 * up where it left off. Saved a moment after things settle, only when it has changed, and at
 * once when the page is hidden; never while something turns.
 */
const SESSION_KEY = "xcube.session";
const SESSION_DELAY_MS = 1500;
const SESSION_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
let sessionTimer: ReturnType<typeof setTimeout> | undefined;
let sessionLast = "";
/** While the offer to pick up is open, nothing is saved over the dump it would restore. */
let sessionOffered = false;
/**
 * While the timing audit runs, the dump from before it, kept in place of the positions it
 * times (`json` null when there was nothing worth keeping).
 */
let auditSession: { json: string | null } | null = null;

function scheduleSession() {
  if (sessionTimer !== undefined || sessionOffered) return;
  sessionTimer = setTimeout(() => {
    sessionTimer = undefined;
    saveSession();
  }, SESSION_DELAY_MS);
}

/** Whether there is anything worth picking up: zoom, holding, turns, a changed start, a solve, Lost? or an edit. */
function sessionWorthKeeping(): boolean {
  return !!(camera.zoom !== 1 || app.history.length || solving || lost || lostEdit || edit || !isSolved(app.base));
}

function saveSession(now = false) {
  if (sessionOffered || restoring) return;
  if (!now && (anim || queue.length || live || settle || working || zoomTween)) return scheduleSession();
  try {
    const json = auditSession ? auditSession.json : sessionWorthKeeping() ? debugInfo() : null;
    if (json === null) {
      if (sessionLast !== "none") localStorage.removeItem(SESSION_KEY);
      sessionLast = "none";
      return;
    }
    const key = json.replace(/"at": "[^"]*",?/, "");
    if (key === sessionLast) return;
    sessionLast = key;
    localStorage.setItem(SESSION_KEY, JSON.stringify({ savedAt: Date.now(), json }));
  } catch {
    // No storage on this device (a private window): nothing to keep.
  }
}

/** After a reload, offers the dump kept from before it, if there is a recent one. */
function offerSession() {
  let saved: { savedAt: number; json: string } | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null");
  } catch {
    saved = null;
  }
  if (!saved?.json || !(Date.now() - saved.savedAt < SESSION_MAX_AGE_MS)) return;
  let what = "";
  try {
    const d = JSON.parse(saved.json);
    if (!isDebugInfo(saved.json)) return;
    const base = decodeState(d.base);
    const step = Array.isArray(d.steps) && d.steps.length ? d.steps[d.steps.length - 1].index : 0;
    // Turns are named as held from the start (point down, the bottom point is D).
    what = d.lost ? `Lost? during step ${step}` : d.edit ? "Edit puzzle" : d.solving && step ? `Solving, step ${step}` : `${parseAlg(d.turns ?? "", base.puzzle, base.over).length} turns`;
  } catch {
    return;
  }
  sessionOffered = true;
  $("resume-what").textContent = `${what} · ${keptTime(saved.savedAt)}`;
  $("resume").hidden = false;
  syncBackdrop();
  const close = (pick: boolean) => {
    if (!sessionOffered) return;
    sessionOffered = false;
    $("resume").hidden = true;
    syncBackdrop();
    if (pick) restoreDebug(saved!.json);
    else saveSession(true);
  };
  $("resume-yes").onclick = () => close(true);
  $("resume-no").onclick = () => close(false);
}

function hotBoot() {
  const hot = (window as any).claude?.hot;
  const start = (data: any) => {
    try {
      if (data?.base) {
        const base = decodeState(data.base);
        const history = parseAlg(data.history ?? "", base.puzzle, base.over);
        P = base.puzzle;
        app.base = base;
        app.baseLabel = data.baseLabel ?? "Restored";
        app.history = history;
        app.cursor = Math.min(history.length, data.cursor ?? 0);
      } else {
        const choice = localStorage.getItem(PUZZLE_KEY);
        P = PUZZLES.find((p) => p.id === choice) ?? DEFAULT_PUZZLE;
        app.base = State.solved(P);
      }
    } catch {
      /* fall back to solved */
    }
    recompute();
    bindUI();
    // The first drawing prepares the puzzle's materials, as a change of puzzle does, so the
    // notice goes up before initScene draws.
    firstFrameStarted = performance.now();
    showBusy(`Loading the ${P.name}…`);
    initScene($("scene") as HTMLCanvasElement);
    installProbe();
    render();
    initStore();
    // A republish while the page is open hands over everything debug info holds (the solve,
    // Lost?, an edit), put back as Paste debug info does. Where that fails, or a page from
    // before handed over only the position, the copy kept on the device is offered.
    let resumed = false;
    if (typeof data?.debug === "string") {
      try {
        restoreDebug(data.debug);
        resumed = true;
      } catch {
        /* offered below */
      }
    }
    if (!resumed) offerSession();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveSession(true);
    });
    addEventListener("pagehide", () => saveSession(true));
  };
  hot?.snapshot?.(() => auditSession
    ? (auditSession.json ? { debug: auditSession.json } : {})
    : { debug: debugInfo(), base: encodeState(app.base), baseLabel: app.baseLabel, history: formatAlg(app.history, app.base.puzzle, app.base.over), cursor: app.cursor });
  if (hot?.ready) hot.ready(start);
  else start(hot?.data ?? {});
}

hotBoot();
