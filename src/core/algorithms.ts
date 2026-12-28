// Algorithms found or verified with this engine, each with a position it applies to.
// The Lab lists them so one can be loaded (its position becomes the start, its turns are
// ready to play); ALGORITHMS.md describes them in full; test/algorithms.test.ts checks
// that each one, from its position, gives the stated result.

import { parseAlg } from "./notation.ts";
import { AXIS_CUBE, CUBE3, PYRAMINX, XCUBE, State, applyTurns, invertTurns } from "./puzzle.ts";
import { decodeState } from "./serialize.ts";
import type { PuzzleDef } from "./puzzle.ts";

export interface KnownAlgorithm {
  id: string;
  name: string;
  /** When to use it, in the owner's terms. */
  situation: string;
  alg: string;
  /** A position it applies to. */
  start: () => State;
  /** What it must achieve from `start` (checked by the tests). */
  result: "x-shape" | "x-shape, white top kept" | "3-cycle" | "solved";
}

const after = (setup: string) => () => {
  const st = State.solved(XCUBE);
  applyTurns(st, parseAlg(setup, st.puzzle));
  return st;
};

export const KNOWN_ALGORITHMS: readonly KnownAlgorithm[] = [
  {
    id: "flip-uf",
    name: "Flipped edge at top front",
    situation: "In shape except one core edge at top front (UF), flipped: it stands up above the top.",
    alg: "R F D R2 D' R' F'",
    start: after("(R F D R2 D' R' F')'"),
    result: "x-shape",
  },
  {
    id: "flip-dr",
    name: "Flipped edge at bottom right",
    situation: "In shape except one core edge at bottom right (DR), flipped.",
    alg: "F R U F2 U' F' R'",
    // The owner's saved position "One edge flipped" (first version).
    start: () =>
      decodeState(
        "X1:7k4qIb6h5hYwwc2kTc......qhphZcMaNalsskthukFm0hzhkrWaXa............chbhaaor8pgefeendsDjVrjcihhh........vb..GvnaLdKh1rOkPkQqRcHfAjUryaxr3p......9e..CoBqEhScmmruJm",
      ),
    result: "x-shape",
  },
  {
    id: "flip-df-white-top",
    name: "Flipped bottom edge, white top solved",
    situation:
      "The white top is solved and one core edge at bottom front (DF) is flipped: its yellow faces you. Keeps the white top. Hold as the hold line says, and don't regrip by a center mid-way: the E turns move the side centers.",
    alg: "R F E2 F2 E' F R'",
    // The owner's saved position "Confusing edge", reached on the real cube.
    start: () => decodeState("X2:DSJA IIRV YOOL JKWR JHSF JKCF UPIK VOSU AIVY ZFOB UFZC"),
    result: "x-shape, white top kept",
  },
  {
    id: "baum-edge",
    name: "Edge 3-cycle (Baum)",
    situation: "Cycles three outer edges and keeps the X shape.",
    alg: "R' S' R b R' S R b'",
    start: () => State.solved(XCUBE),
    result: "3-cycle",
  },
  {
    id: "baum-corner",
    name: "Corner 3-cycle (Baum)",
    situation: "Cycles three X-face corners and keeps the X shape.",
    alg: "R' F' R b R' F R b'",
    start: () => State.solved(XCUBE),
    result: "3-cycle",
  },
  {
    id: "corner-cycle",
    name: "Corner 3-cycle",
    situation: "Cycles three X-face corners (Fx.UL, Rx.UF, Rx.DF) and keeps the X shape. Baum's, turned a quarter around: no back turns.",
    alg: "(F' L' F) r (F' L F) r'",
    start: () => State.solved(XCUBE),
    result: "3-cycle",
  },
  {
    id: "corner-cycle-mirror",
    name: "Corner 3-cycle, mirrored",
    situation: "Cycles three X-face corners (Lx.DF, Fx.UR, Lx.UF) and keeps the X shape. The one above, left for right: R inside, for a right hand.",
    alg: "(F R F') l' (F R' F') l",
    start: () => State.solved(XCUBE),
    result: "3-cycle",
  },
  {
    id: "edge-cycle",
    name: "Edge 3-cycle",
    situation: "Cycles three extension edges (Fx.L, Rx.F, Rx.D) and keeps the X shape. Baum's, turned a quarter around: no back or S turns.",
    alg: "(F' M' F) r (F' M F) r'",
    start: () => State.solved(XCUBE),
    result: "3-cycle",
  },
  {
    id: "edge-cycle-mirror",
    name: "Edge 3-cycle, mirrored",
    situation: "Cycles three extension edges (Lx.D, Fx.R, Lx.F) and keeps the X shape. The one above, left for right.",
    alg: "(F M' F') l' (F M F') l",
    start: () => State.solved(XCUBE),
    result: "3-cycle",
  },
];


function practiceAlgorithm(puzzle: PuzzleDef, id: string, name: string, situation: string, alg: string): KnownAlgorithm {
  return {
    id: `${puzzle.id}-${id}`, name, situation, alg, result: "solved",
    start: () => {
      const st = State.solved(puzzle);
      applyTurns(st, invertTurns(parseAlg(alg, puzzle), puzzle));
      return st;
    },
  };
}

const pyraminxAlgorithm = practiceAlgorithm.bind(null, PYRAMINX);

/** First-layer insertions with the yellow face on the bottom. */
export const PYRAMINX_INSERTIONS = [
  pyraminxAlgorithm("insert-left", "First-layer insertion", "With yellow on the bottom, bring the edge at UR into BL while cycling the other two edges at UL and UR.", "L U L' U'"),
  pyraminxAlgorithm("insert-right", "First-layer insertion, mirrored", "With yellow on the bottom, bring the edge at UL into BR while cycling the other two edges at UL and UR.", "R' U' R U"),
];

/** Last-layer practice cases with the yellow face on the bottom. */
export const PYRAMINX_ALGORITHMS = [
  pyraminxAlgorithm("edge-cycle", "Clockwise last-edge cycle", "With the yellow face solved on the bottom, cycle the three edges clockwise looking at the top vertex.", "L U R U' R' L'"),
  pyraminxAlgorithm("edge-cycle-inverse", "Counterclockwise last-edge cycle", "With the yellow face solved on the bottom, cycle the three edges counterclockwise looking at the top vertex.", "L R U R' U' L'"),
  pyraminxAlgorithm("edge-flip", "Turn two last edges", "With the yellow face solved on the bottom, turn the top-left and top-right edges in place.", "U L U' R U' R' U L'"),
];

const cube3Algorithm = practiceAlgorithm.bind(null, CUBE3);

/** Standard sequences used by the layer guide, with practice cases in the Lab. */
export const CUBE3_ALGORITHMS = {
  cornerTrigger: cube3Algorithm("corner-trigger", "Corner trigger from the back", "Work the top corner at the back right while keeping the top cross.", "R D R'"),
  cornerTriggerFront: cube3Algorithm("corner-trigger-front", "Corner trigger from the front", "Work the top corner at the front right while keeping the top cross.", "R' D R"),
  insertRight: cube3Algorithm("insert-right", "Right middle-layer insertion", "Line up the top-front edge with the front center, then insert it into the middle layer on the right.", "U R U' R' U' F' U F"),
  insertLeft: cube3Algorithm("insert-left", "Left middle-layer insertion", "Line up the top-front edge with the front center, then insert it into the middle layer on the left.", "U' L' U L U F U' F'"),
  edgeOrientation: cube3Algorithm("edge-orientation", "Edge orientation", "Hold the top cross's line from left to right, then orient the other two top edges.", "F R U R' U' F'"),
  cornerCycle: cube3Algorithm("corner-cycle", "Corner cycle", "Keep the correctly positioned corner at top front right and cycle the other three top corners.", "U R U' L' U R' U' L"),
  cornerSwap: cube3Algorithm("corner-swap", "Corner swap (A-permutation)", "Two neighboring top corners need to trade places: hold them at top front left and top front right, play it, then turn the top layer to line the corners up (U').", "R' F R' B2 R F' R' B2 R2"),
  // Each ends with U2, so the three corners it turns end up back in their own spots (without
  // it, the corners trade places diagonally), which is easier to picture and to learn.
  sune: cube3Algorithm("sune", "Sune", "Turn three top corners in place while keeping the top cross and the first two layers.", "R U R' U R U2 R' U2"),
  inverseSune: cube3Algorithm("inverse-sune", "Inverse Sune", "Turn three top corners in place the other way, while keeping the top cross and the first two layers.", "R U2 R' U' R U' R' U2"),
  uPermutation: cube3Algorithm("u-permutation", "U-permutation", "Cycle three top edges while keeping all four corners in place.", "R U' R U R U R U' R' U' R2"),
};

const axisAlgorithm = practiceAlgorithm.bind(null, AXIS_CUBE);

/** The layer guide's sequences on the Axis Cube, whose solve uses them too, with practice cases in the Lab. */
export const AXIS_LAYER_ALGORITHMS = Object.values(CUBE3_ALGORITHMS).map((a) => axisAlgorithm(a.id.slice(CUBE3.id.length + 1), a.name, a.situation, a.alg));

/** Center turns from the owner's Axis Cube method. */
export const CENTER_ALGORITHMS = [
  axisAlgorithm("centers-left", "Turn two centers", "Turn the top center a quarter rotation counterclockwise and the left center a quarter rotation clockwise.", "M E M' U M E' M' U'"),
  axisAlgorithm("centers-left-half", "Turn two centers halfway", "Turn the top and left centers a half rotation each.", "M E M' U2 M E' M' U2"),
  axisAlgorithm("centers-left-inverse", "Turn two centers the other way", "Turn the top center a quarter rotation clockwise and the left center a quarter rotation counterclockwise.", "M E M' U' M E' M' U"),
  axisAlgorithm("centers-right", "Turn the top and right centers", "Turn the top center a quarter rotation counterclockwise and the right center a quarter rotation clockwise.", "M E' M' U M E M' U'"),
  axisAlgorithm("center-half", "Turn one center halfway", "Turn the top center a half rotation.", "(U R U R')5"),
];
