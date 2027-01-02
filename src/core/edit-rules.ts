// The puzzles the Lab can edit, each with its own rules. A puzzle missing here isn't offered Edit puzzle.

import { axisRules } from "./edit-axis.ts";
import { cube3Rules } from "./edit-cube3.ts";
import type { EditorRules } from "./edit-fit.ts";
import { pyraminxRules } from "./edit-pyraminx.ts";
import { twistRules } from "./edit-twist.ts";
import { xcubeRules } from "./edit-xcube.ts";
import { AXIS_CUBE, CUBE3, PYRAMINX, TWIST_CUBE, XCUBE, type PuzzleDef } from "./puzzle.ts";

export const EDITOR_RULES = new Map<PuzzleDef, EditorRules>([
  [XCUBE, xcubeRules],
  [CUBE3, cube3Rules],
  [AXIS_CUBE, axisRules],
  [TWIST_CUBE, twistRules],
  [PYRAMINX, pyraminxRules],
]);
