---
name: new-puzzle
description: How to add a new puzzle to the Lab, or plan one. Use when asked to add, design or estimate a new puzzle (a shape mod, a bigger cube, a Pyraminx, a Megaminx), or to give an existing feature to a puzzle that lacks it.
---

Read `AGENTS.md`, "One system for every puzzle", first. A new puzzle is new data (its
`PuzzleDef`) and new parts handed to shared engines (its editor rules and its solving
method). It is never a parallel path beside the existing puzzles. Look at how the Axis Cube
was added (`AXIS_CUBE` in `src/core/puzzle.ts`, `src/core/axis-cube.ts`), since it is the
closest example: its own shape and colors on the 3x3x3's mechanism.

## First, does the model already fit?

`buildPuzzle` takes a list of slots at integer coordinates and turns them with the 24
rotations of a cube (`ROTATIONS` and `DIRS` in `src/core/geometry.ts`). Every puzzle today
makes that list with `gridSlots`, from a cubic grid, which also gives it unit-cube piece
faces and a `grid` record. A puzzle without a grid sets `grid` to null and
`gridFaces` and `editableShape` to false, and uses a placement editor.
Shared holding, Lost? and guide regrips read puzzle data without a grid. The grid-only
callers and their limits are listed at `gridOf` in `src/core/grid.ts`.

- **It fits** when the mechanism turns like a cube's: a shape mod or another sticker pattern
  of a 3x3x3 (as the Axis Cube is), or a bigger cube on the same kind of grid. Go on below.
- `buildPuzzle` derives `symmetries` from the rotations mapping every slot onto a slot. A
  puzzle may have fewer than 24 symmetries, as on the Pyraminx's slots. Piece orientations
  still use all 24. Slots can be any integer positions and moves can use arbitrary unit axes
  and orders, but their rotations must be among the cube's 24. A Megaminx needs its own rotation group. Generalize the
  shared model for those differences before adding the puzzle; don't fork it for one puzzle.

## The definition (`src/core/puzzle.ts`)

1. Build it with `buildPuzzle` (slots, pieces, moves and turn tables) from a slot list,
   `gridSlots` for a cubic grid, or reuse another puzzle's slots and tables, as
   `AXIS_CUBE` spreads `CUBE3`.
2. Fill in what is the puzzle's own: `id`, `name`, `colors`, `opposites`, `faceColor`,
   `pieceLook`, `shape` (does it change shape, its name, and its test), `flatView` (its flat layout, from `src/core/flat-view.ts`, or null),
   `editableShape`, `edgeLabels` and `turnButtons`. Set `landmarkNoun` to the word used in
   Lost? and `landmarkColors` to the landmark color style. Supply `landmarkDirs` and
   `landmark(st, i)` for the parts naming each direction, `grips` for every Hold line
   direction and its word (the first two also give Lost?'s question and camera view),
   and `symmetryTurns` for one preferred sequence of its
   own rotation moves per slot symmetry, or empty when no rotation moves are offered. Slot
   coordinates are turn references; size the solid independently where needed. Pieces cut from a solid get their
   faces from `src/core/polyhedron.ts`, as the Axis Cube's come from `axisPieceFaces`.
   Supply `interiorFaces` for a fixed center used by exposure; set `visibleInterior`
   when it must also be drawn and included in shading and reflections, as on the Pyraminx;
   `interiorBall` draws it as a ball of that radius instead, divided as `interiorBallSteps`
   says. A piece with curved faces also gives its true surfaces in `curved`, as the Twist
   Cube's do (`twistPiece`); its flat `faces` stand in for them everywhere else.
   Where those don't reach the farthest corner, `reach` gives its distance, to fit the view.
   Give each move a `turnPadGroup` with a shared id and label for the moves in one row.
   The pad follows first appearance in `turnButtons`; the group supplies any dashed border
   or axis marks.
3. Add it to `PUZZLES`. The picker, the CLI's `--puzzle`, the state-code reader, the timing
   audit and the tests that loop over every puzzle pick it up from there.
4. Add any new color to `COLORS` (`COLOR_NAME` follows from it).

## Its state codes

Follow the `puzzle-model` skill's "State codes": an index of the reachable positions times a check
prime, with letters A to Z in groups of 4 and its own prefix (`X2:`, `C2:`, `A2:`), plus a
slot-by-slot format for positions turns can't reach (`X1:`, `C1:`, `A1:`). Give it a ranking
in `src/core/state-index.ts` (a fixed-core puzzle can share `buildFixedCoreRanking`) and a
`stateCode` in the definition. Pick a check prime and remainder that keep its codes apart
from every other puzzle's, and state how strong the check is.

## The parts it hands to shared engines

Each is optional. The Lab offers the matching control only when the registry has the
puzzle, so a puzzle can arrive before all of them.

- **Solving:** a `SolveMethod` in `METHODS` (`src/core/solve.ts`). `layerMethod`
  (`src/core/solve-cube3.ts`) solves anything layer by layer from goals and allowed turns, as
  the 3x3x3 and Axis Cube use it. Without one, the Solve panel and tab are hidden.
- **Editing:** color rules or placement rules in a file of its own (as `src/core/edit-pyraminx.ts`), listed in
  `EDITOR_RULES` (`src/core/edit-rules.ts`), with
  reachability from `fixedOrbitReachability` (`src/core/edit-reachability.ts`) for a
  fixed-orbit puzzle. Color painting works on any puzzle whose stickers face the six grid
  directions or its own face directions (`src/core/paint-faces.ts`, at most `PAINT_FACES`), so
  a puzzle whose colors alone say which piece is where and how it is turned is painted, as the
  Pyraminx is (its four faces; its tetrahedral symmetries as the poses). Placements are for a
  puzzle whose shape is what tells pieces apart (the Axis Cube).
- **Notation help:** `notationHelp` in `src/core/notation.ts` chooses its rows from the
  offered moves. Give moves of the same kind a shared `description` when they belong on
  one row. Write the standards note in `notationNote`, in WCA terms where the WCA has them: Article 12 of the [WCA Regulations](https://www.worldcubeassociation.org/regulations/full)
  gives the notation for each event's puzzle (12e for the Pyraminx), and Article 4 how each
  is held to scramble. The website is hard for a fetching tool to read; the same text is in
  the [regulations' source](https://raw.githubusercontent.com/thewca/wca-regulations/official/wca-regulations.md).
- **Algorithms:** practice algorithms in `src/core/algorithms.ts` (the `add-algorithm`
  skill).

## Words and docs

- Name its parts and colors as `WORDING.md` says ("puzzle", never "cube"), and add it to
  `README.md`: a row in the table under "The puzzles" (what it has and its state code),
  and a section of its own on holding it, its turns and its slot names, in the Lab's words.
- Add it where the skills describe the shared systems: the `code-map`, the state codes in
  `puzzle-model`, and every entry in the `lab-*` skills whose behavior differs for it. Name any shared feature it leaves out and why.

## Tests

- Unit tests that loop over `PUZZLES` (`test/puzzle.test.ts`, `test/lost.test.ts`) now cover
  it. Run them, and add checks of its own turns, shape test and codes, physically confirmed
  facts first.
- Browser tests that list puzzle ids (`for (const id of ["axis", "cube3", "xcube"])` and
  the like in `scripts/browser-tests.mjs`) need the new id wherever the feature applies to
  it. Search for each list and decide case by case. The `browser-tests` skill says how to
  run them.
- Run `node src/cli/xc.ts show "R U" --puzzle <id>` to check the CLI.

## Pull request

Say in its summary which shared code it changes, which shared features the puzzle has, and
which it leaves out and why. Publish the Lab early (the `publish-lab` skill) so the owner
can try it on the puzzle in hand.
