# X-Cube project: orientation for agents

Read this, and `README.md`, before working in this repository. `README.md` is for anyone
using the puzzle: how to hold it, the notation, slot names, where the Lab runs and the
commands. This file adds what working on the code needs: the vocabulary the owner and
previous agents use, the model, and how the code is organized. When a term here conflicts with your general Rubik's-cube knowledge, this file
wins for this project.

## The puzzle

The **X-Cube** (Moving Parts, 2013) is a 3x3x3 with a 3x3 **extension** attached to four
of its six faces. Solved, it is an **X shape**: 3 layers tall, and seen from above a 5x5
grid without its corners (21 cells). Turning layers moves extension pieces onto other
faces, so the puzzle changes shape.

- **Hold:** white up, green front (`README.md`, "Holding the puzzle").
- **X-faces:** the white (up) and yellow (down) faces, each shaped like a 5x5 grid minus corners.
- **Side faces:** front, back, left and right, each 5 wide and 3 tall when solved. A side
  color covers its extension's outer face and the matching sides of the two neighboring extensions.
- **Extensions:** the 3x3x1 slabs on the front, back, left and right of the core. Solved,
  the up and down extension spots are empty.
- **Core:** the inner 3x3x3.
- **In shape / out of shape:** whether the puzzle is currently an X shape (in any orientation).
- **Solved:** X shape, and every visible face in each direction shows one color.

## Coordinates and slots

- Right-handed, same as three.js: **+x = R**, **+y = U**, **+z = F**. Integer coordinates -2..2.
- **Slot:** a place a piece can be. There are 80: every lattice point with at most one
  coordinate equal to +/-2, minus the solid center (0,0,0).
- **Slot names** (`slotName` in `src/core/puzzle.ts`) and how to read cycle output:
  `README.md`, "Slot names".

## Pieces

The owner says **piece**, the twisty-puzzle community's word for one of the movable parts
(not "cubelet" or "cubie", which fit only cubes). A piece is the unit the model tracks:
an extension center and the core center behind it are fused, one part in the hand, but two
pieces here. There are 62 in the model; 52 matter for solving. Kinds by connectivity (`Kind` in `src/core/puzzle.ts`):

| Code name | Count | Owner's name / description | Stickers |
|---|---|---|---|
| `coreCorner` | 8 | Core corner | 1 (white or yellow) |
| `singleEdge` | 8 | Core single edge: core edge in the up or down layer | 1 (white or yellow) |
| `doubleEdge` | 4 | Core double edge: vertical core edge between two extensions; always hidden when solved | 0 |
| `outerCorner` | 16 | X-face corner (Baum: outer corner): corner of an extension | 3 |
| `outerEdge` | 16 | Edge of an extension: 8 **X-face edges** (white/yellow + a side color) and 8 **extension side edges** (two side colors) | 2 |
| `center` | 6 | Core face centers. U/D carry the X-face center sticker; L/R/F/B are hidden | 0 or 1 |
| `extCenter` | 4 | Extension centers, **fused** to the core center behind them | 1 |

"X-face edge" and "extension side edge" name **positions** in the X shape, not
pieces: an outer turn moves an outer edge between the two kinds of spot. Code uses the
kinds above for pieces and the owner's names for spots.

**Look-alike pieces:** only core pieces have identical twins (4 white core corners, 4
yellow, 4 white single edges, 4 yellow, 4 double edges). Outer pieces with the same
colors are **not** interchangeable, because of the outward-color rule below.

## Moves and notation

The notation, which of it is the WCA's standard, and Baum's grip are in `README.md`,
"Notation". What working on the code adds:

- **Inner turn** `R L U D F B`: the 3x3x3 layer plus everything beyond it (for R: every
  slot with x >= 1). **Outer turn** `r l u d f b`: the extension layer alone (for r:
  x == 2), allowed only when all 9 of its slots are filled ("complete"). One that isn't
  allowed is **blocked** or **refused** (UI wording: "f refused: extension has 6/9 pieces").
- Each puzzle has its own move names (`PuzzleDef.moves`), and the parser
  (`src/core/notation.ts`) takes the puzzle. Names are matched longest first and may start
  with a digit (`2Rw`); a count is read only right after a turn, so `R2Rw` is `R2 Rw`. A
  group's count may follow a space, unless a turn's name begins there: `(R U) 2Rw` is
  `R U 2Rw`, and `(R U)2Rw` is `(R U)2 Rw`.
- **Standard notation wherever it exists:** the Lab writes no name of its own for a turn
  the standard names. The horizontal middle slice is `E` (turned like `D`); the Lab has
  no `H`.
- **Typed only** (`typedOnly`): the 3x3x3's wide turns are read when typed but never
  offered: no turn button, help line, shuffle or solver step uses them.
- `notationHelp` gives the turns a puzzle offers in words, for the Turn panel's ⓘ, with
  which of them are the WCA's (Regulations 12a1 face turns, 12a2 and 12a2+ outer block
  turns, 12a4 rotations; E2c6+ reads a lowercase `r` as `R`).
- Baum's edge and corner 3-cycles, translated to our grip, are verified by tests.

## Facts the engine relies on (all tested in `test/puzzle.test.ts`)

- **Outer turns never change the shape.**
- **Outward-color rule:** an outer piece always shows the same color facing outward
  (away from the core). Inner turns carry it rigidly with the core piece it touches;
  outer turns spin it about its outward axis.
- **Fused centers** never separate.
- **No sticker is ever covered.** In every position, in or out of shape, the spot a
  sticker faces is empty or outside the puzzle. (The spot a sticker *will* face after some
  turns may be filled now.)
- **The shape depends only on the core.** Each core piece always has the same number of
  outer pieces against it (2 per corner, 1 per single edge, 2 per double edge). The X
  shape returns exactly when the core corners have white/yellow facing up or down, the
  single edges are oriented, and the double edges are in the middle layer. That is phase 1
  of Kociemba's two-phase method (at most 12 moves).
- **Shape-preserving inner turns:** U, D, R2, L2, F2, B2.
- **Legality depends only on the shape**, never on colors: a sequence legal from solved is
  legal from any state with the X shape.
- Owner-confirmed physical checks: after R, f and b refuse (6/9) and u and d have 3; after
  F, f and b turn and l and r refuse; U and R2 keep the X shape.

## State codes

`src/core/serialize.ts` reads the prefixes, ranking, check prime and remainder,
and slot validation rules from each puzzle's `PuzzleDef.stateCode`. The rankers
are in `src/core/state-index.ts`. The 3x3x3 and Axis Cube use the same ranker.
For codes already saved without a prefix, 24 letters select the 3x3x3 and X2
codes select the X-Cube.

- **X2** (written for every position turns can reach): 44 letters A-Z in 11 groups of 4,
  e.g. solved is `VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS`. Case, spaces,
  dashes and an `X2:` prefix are ignored. Lossless: twins and center spins are kept. It is
  an index of the position (`positionIndex`, `positionAt`) times a check prime, so a typo
  is refused: any error within 6 neighboring letters, any swap of two letters, and all but
  about 1 in 3 billion others.
- **X1** (written only for positions turns can't reach, which X2 can't hold;
  `unreachableReason` says why): `X1:` followed by 80 pairs of characters, one pair per
  slot in slot order: piece id (`A-Z a-z 0-9 - _`) or `.` for empty, then orientation
  `a..x` (index into the 24 cube rotations). X1 can hold a full set of pieces in
  spots and orientations that turns cannot reach. Older saved states and test files hold X1 codes.
- **C2** (the 3x3x3's, for every position turns can reach): `C2:` and 24 letters in 6
  groups of 4, e.g. solved is `C2:NKID DJIB PENZ YRJU IMTM WLXQ`. Made as X2 is, from the
  index of the core alone (`cube3Index`, `cube3At`; the X-Cube's core and the 3x3x3 share
  that numbering, center spins and the whole puzzle's rotation included). Its check prime is
  about 4.3 billion, with X2's guarantees. The prefix may be left out: 24 letters alone are
  read as C2.
- **C1** (the 3x3x3's, written only for positions turns can't reach): `C1:` and X1's pairs
  for its 26 slots. An older C1 code's CRC-32, after a hyphen, is checked when present.
  An invalid editor draft is kept in debug info as sticker colors alongside a state code for
  its starting position.
- **A2** (the Axis Cube's, for every position turns can reach): `A2:` and 24 letters in
  6 groups of 4. It shares C2's rank and check prime and uses remainder 3 where C2 uses
  2, with the same typo guarantees. The prefix is required. A payload with its prefix
  removed fails the 3x3x3 check. The rank includes all six centers' orientations.
- **A1** (the Axis Cube's, written only for positions turns can't reach): `A1:` followed
  by the slot pairs for its 26 slots. C1 and A1 require every slot to hold a piece in
  an orientation that fits that slot.

**A state code for another puzzle** follows the same principles as X2:

- **An index, as short as it can be.** The code is the position's rank among the positions
  turns can reach: its pieces' arrangement and turns, counted with the puzzle's own
  invariants (parities, twist and flip sums), so no unreachable position has a number and
  the code has the fewest letters that hold them all. Look-alike pieces and center spins
  that the model keeps count too, so a decoded position equals the one encoded, not only
  looks like it.
- **A typo is refused, never read as another position.** The index is multiplied by a check
  prime before it is written, chosen so that any error within a few neighboring letters and
  any swap of two letters leaves a number that isn't a multiple of it, and nearly every other
  change does too. Say how strong the check is, as the X2 bullet does.
- **Easy to read aloud, type and paste on a phone.** Letters A to Z only, in groups of 4;
  case, spaces and dashes are ignored. A short prefix names the puzzle and its format
  version (`X2:`); for the X-Cube it may be left out.
- **Unreachable positions get a separate, slot-by-slot format** (as X1), written only when
  the index can't hold the position, so an editor's draft can still be saved and shared.

A slot-by-slot list with a hash appended (case-sensitive pairs of characters and a CRC) is
the X1 kind of format, not the X2 kind: for a 3x3x3 with its center spins kept, 64
characters, where an index needs about 17 letters before the check; harder to type; and it
holds positions turns can't reach.

## Wording

`WORDING.md` says which words the Lab uses in anything a user sees or hears (color, never
paint; puzzle, never cube; no "outward"), and how to phrase messages and help. Follow it
for every user-facing string.

## Never look frozen

Anything that may keep the person waiting long enough to notice (about a quarter of a
second) tells them it is working, so the Lab never seems to have frozen. This holds for
every operation, on every puzzle and device, including work that blocks the page's script
(compiling the 3D view's materials, a long search) as well as work done in a Worker.

- Say what is happening, in the Lab's words (`WORDING.md`): "Loading the Axis Cube…",
  "Working out the next step…", "Shuffling…".
- Show it only once the wait is long enough to notice, so a quick operation doesn't flash
  it, and take it away as soon as the work is done.
- Where the work blocks the page's script, nothing the script does meanwhile can show, so
  show the notice before the work starts, as something the browser animates by itself (a CSS
  transition with a delay, as the busy notice does), and let a frame be painted before the
  slow part begins.
- Measure the slow case on an iPhone where you can: a wait of a second in a desktop browser
  can be several on a phone.
- Test that the notice appears and goes (`busy:` in `scripts/browser-tests.mjs`).

## Algorithms

`ALGORITHMS.md` collects algorithms found or verified with the engine, each with the
situation it solves, how to recognize it, and the test that checks it. Add new ones there,
and to `src/core/algorithms.ts` (with an example position) so the Lab lists them.

## Solving method

`src/core/solve.ts` solves any position turns can reach as a list of steps a person could
follow (`nextStep`, `solveSteps`; `xc solve` prints them). It is not the shortest solution
(about 175 turns on average, 242 at most in 200 sampled positions). Each step has a stage,
a goal in words, its turns, the pieces it applies to (`moved`: slot before, slot after) and
the pieces it may leave anywhere (`free`); every other piece looks the same after the
step. Stages, in order:

1. **hold**: turn the whole puzzle so white is up (outer steps may later flip it, below).
2. **shape**: back to the X shape with face turns. Free: every outer piece.
3. **core**: white core pieces up, yellow down, with the shape-keeping turns. Free: every
   outer piece.
4. **parity**: when the outer corners or the outer edges need an odd number of swaps, `r`
   (both odd), `U` (edges only: it moves the four edges in one ring and the eight corners
   in two) or `U r` (corners only) makes both even.
5. **corners**, 6. **edges**: three at a time. Each step is one of two fixed 3-cycles per kind (`CYCLES`,
   or its inverse) inside setup turns that keep the shape, written `[setup: cycle]`. An
   outer piece is turned one way in each spot, so placing it is all there is to do.

**Modes** (`Mode`). `kinds` is as above. `layers` goes top to bottom, as a 3x3x3 is often
solved. Its core comes first, a piece at a time, in place of the shape and core stages:
the white core single edges into the top layer, white up (`coreTop`), then the white core
corners (`coreTopC`), the double edges into the middle layer (`coreMiddle`), the yellow
single edges into the bottom layer, yellow down (`coreBottom`), and the yellow corners
(`coreBottomC`). Each step brings at least one more of its kind where it belongs and keeps
the earlier kinds; look-alikes are interchangeable, so each kind is tracked as a set of
four (slot, sticker axis) codes, with a table per kind and count of the fewest face
turns, and a step is the easiest of the shortest ways an iterative deepening search finds
(about 4.5 turns, 9 at most, over 60 sampled positions). When the five are done the
puzzle is in the X shape with its core solved. Then the outer pieces, with the same two
cycles as `kinds`, top to bottom: the white
X-face's edges (`topEdges`), its corners (`topCorners`), the extension side edges
(`sideEdges`), then the yellow X-face's corners and edges (`bottomCorners`,
`bottomEdges`). A cycle never moves a piece that is already home, in either mode; it
brings at least one piece of the current group home, and its third piece may be any
unsolved one. A step's `lands` says which of the three end up solved (in place and turned as solved; the goal says "Two end up solved", since "home" is the Home view). Sampled over 200
positions, the two modes come out about the same length (177 and 180 turns on average).

**Ease, the owner's priorities for turns** (`FACE_EASE` in `solve-ease.ts`, plus the X-Cube's outer-turn weights), most important first:
avoid the back (`B`, `b`); then the bottom (`D`); then `E` and `S`; `M` is fine (a person
does it as `L' R x'`); `R` is preferred to `F` (F costs 7 to R's 4, so `y' R U R' U R U2 R'`
beats `F U F' U F U2 F'`); the owner is right-handed, so `L` is a little harder than `R`;
an outer turn is as hard as its face's inner turn (`r` like `R`, `f` like `F`); and
regular, repeating patterns are easier to memorize. The weights are whole numbers (the
tables sort by them): `U R M r` 4, `L l` 5, `F f` 7, `D d u` 8, a rotation 8, `E S` 12,
`B b` 16. So:

- Turns are chosen by ease, not by number: setups and the core stage take the easiest
  way, and the shape stage weighs every way with the fewest turns, and with one more.
  In 200 sampled solves `B` was 0.1% of turns and `D` 1.1%, with no `b`, `S` or `E`.
- **Regrips.** A step may begin with a turn of the whole puzzle about its vertical axis
  (`y`, `y'`, `y2`) when that makes the rest easier; a regrip is never in the middle of a
  step. A cycle step or a layer core step (`layers`) may also begin by flipping the puzzle
  over, `x2`, alone or before a `y` turn (the owner flips with `x2` more often than `z2`),
  so the bottom comes on top; the steps after it go on from there, and the puzzle is
  turned back only if a later step is better off that way. So the **grip** is which of
  these eight holds the puzzle is in, from white up and green front (`GRIPS`), and each
  outer piece's home turns with it. A regrip is chosen with the step it is for, but
  `nextStep` gives it as a **regrip step** of its own first (stage `regrip`, its goal
  naming the center that ends up up or in front: "Flip the puzzle over, so yellow is up";
  "Rotate the puzzle, so blue is in front"), and the step after it is found again
  from the regripped position. Regrips in a row (a regrip step, then a step's own turn of
  the whole puzzle) are given as one, in the fewest turns that hold the puzzle the same way,
  a tilt then a `y` at most (`y' y'` is `y2`, `x' x2` is `x`, `x2 y2` is `z2`; `planLessons`,
  on every puzzle). So every other step's goal, turns and paths are for one
  way of holding the puzzle, and its `regrip` is "" (should that fresh step want a regrip
  of its own, where two ways of holding the puzzle score the same, that regrip joins the
  first, as `x2 y'`). About
  11 regrip steps a solve top to bottom, 7 corners then edges, in 25 sampled shuffles;
  the turns are the same. With yellow
  up, a layer core step is found with the puzzle turned back white up and then named as
  it is held (`asFlipped`; ease by the names as held, and its goal says "top layer,
  yellow up"); a cycle step works with yellow up as it is, so its cycle keeps its front
  turns. A position held neither white nor yellow up, or yellow up before the shape and
  core are done in `kinds` (its shape and core steps need white up), starts with a hold step.
- **Seeing the pieces.** A cycle step's cost, and a layer core step's, also counts where
  the pieces it is for are while a person turns: after the regrip and after each turn,
  each one on the bottom (y below 0) costs `UNSEEN_DOWN` (4) and each on the back (z below
  0) `UNSEEN_BACK` (2), in ease units. In `layers`, a step that builds the white or the
  yellow layer (`coreTop`, `coreTopC`, `coreBottom`, `coreBottomC`, `topEdges`,
  `topCorners`, `bottomCorners`, `bottomEdges`) also costs `LAYER_DOWN` (6) for each of
  its turns while that layer is on the bottom: the owner flips the puzzle to work the layer
  being built on top. A flip costs `FLIP_COST` (16) on top of the `x2` turn's ease, so a
  solve doesn't flip back and forth for little gain. Each cycle reaches into the bottom
  layer (corners Fx.UL, Rx.UF, Rx.DF; edges Fx.L, Rx.F, Rx.D), so some time there is
  unavoidable. Over 40 Lab shuffles solved top to bottom: the steps' pieces spent 21%
  of their turns on the bottom (28% with no flips), 28 of 750 white or yellow layer steps
  were worked with that layer on the bottom (159 of 736 with no flips), about 3 flips per
  solve (typically at the yellow core, and back for the white X-face), and 227 turns
  instead of 222 (230 once `F` cost more than `R`; most `F` turns left are the cycles' own). Over 100 sampled `kinds` solves, the outer steps' pieces' share of
  turns on the bottom fell from 27% to 22%, with about 1.5 flips and the same turns.
- **The cycles are commutators, written grouped:** corners `(F' L' F) r (F' L F) r'`,
  edges `(F' M' F) r (F' M F) r'` (inverses: `r (F' L' F) r' (F' L F)` and likewise).
  They are Baum's two turned a quarter around the puzzle, which takes out `b` and `S`.
  Each has a mirror image, left for right, the owner's: corners `(F R F') l' (F R' F') l`
  (Lx.DF, Fx.UR, Lx.UF), edges `(F M' F') l' (F M F') l` (Lx.D, Fx.R, Lx.F). A step takes
  whichever of the two, with its setup and the rest of its cost, is easiest (the mirror on
  a tie); with two to choose from, setups are shorter (183 turns a solve in `kinds` instead
  of 191). The edge cycle's two `M` turns undo each other, but between them the side centers are moved.
  `ALGORITHMS.md` and the Lab's Algorithms list have all four.
- **Taught forms are never merged.** A named algorithm or a commutator is played as
  taught, so a turn of the same layer next to it (a setup ending in `r'` before a cycle
  starting with `r`; a setup `U2` before an insertion starting with `U`) can't be merged
  into it, as other turns of one layer are (`U U` is `U2`, the owner's axioms). Within a
  step, the solver gives such a meeting `CLASH_COST` (8) more, so it prefers a choice
  where they don't meet: the X-Cube's setup search keeps, for each three spots, the
  easiest setup whose last turn isn't of a layer the cycle starts or ends with as well as
  the easiest of all, and the 3x3x3's and Axis Cube's route search adds it between two
  actions that meet. Over 100 shuffles, meetings within a step fell from 1.7 to 0.6 a
  solve on the 3x3x3 (1.5 to 0.6 on the Axis Cube) for about one more turn; over 20 on
  the X-Cube, from 4.9 to 0.7 (corners then edges; 4.6 to 0.6 top to bottom), with about
  5 fewer turns. Between steps they still meet (about 0.6 a solve on the 3x3x3, 3 top to
  bottom on the X-Cube), since each step is found from its position alone.
- Setups reach every one of the 3,360 ordered triples of spots for each kind, which with
  the parity fixes makes the outer stages complete; `test/solve.test.ts` solves scrambled
  positions and positions from the editor, and checks each step changes only what
  it says.

**3x3x3 and Axis Cube.** The layer method in `solve-cube3.ts` takes the puzzle's
mechanism and the method's wording and questions. It solves the starting layer's
edges and corners, then the side edges. On the last layer it orients the edges,
places and orients the corners, then places the edges. It works with each piece's
identity and orientation. The Axis Cube starts with whichever two-color center
is on top and names layers and holds by both colors. Where the top center shows which way
it is turned (the Axis Cube, whose centers have algorithms of their own), the first layer
is built around that center alone (`turnable`): its edges in order around that center,
then its corners, with the whole layer at any of the four turns about its axis, since the
side centers don't matter until the layer is done (the owner's words). Then one step
(`cubeTopAlign`, `align`) turns the layer to line it up with the side centers. The guide
shows the top center rotating in its spot with the other pieces in the layer. The 3x3x3's
top center looks the same however it is turned, so it can't say where an edge goes (one
edge on top would always count as solved, which the owner didn't accept): there each piece
is solved against the side centers, as the usual cross is, and the layer is never turned
away from them. On the Axis
Cube the top center is turned into place with the edges (`withCenter`), as a person starts
from the center and brings the edges into line with it: the edges left a quarter turn out
from the center they ring looked not solved at all to the owner. With the edges done and
the center out, that takes a few turns (the owner's way: `L2 R2 F2 B2` takes the edges
down, `U` turns the center, and the half turns bring the edges back). Only with the whole
first layer done already is the center left to the center steps, since turning it would
undo the layer and everything after (two centers a quarter turn out is one 8-turn
algorithm). No later step turns that center. On both puzzles the first layer's edges are
solved one a step (`oneAtATime`), as a person builds the cross: each step solves one more
edge and keeps those solved, the one its fewest and easiest turns reach, and is named for it
("Solve the white-blue edge"). On the Axis Cube the center turns into place with the first
of them, and from then on every step keeps the layer turned as that center is, so no edge
is solved twice (a step solving one in another frame took apart the one before it, and the
same edge was named again); with every edge solved and only the center out, one step turns
it in with them. Over 40 shuffles: 108.6 turns a 3x3x3 solve against 108.3, 146.9 an Axis
Cube solve against 144.1 (the edges' steps 7.9 turns against 5.5, and 8.2 against 6.0). The edges' search (`shortestPoseRoute`) counts each piece only in the poses
it can reach (a center, 4) and passes over states that a pair of the pieces alone
couldn't finish within the fewest moves, which finds the same routes in a fraction of
the time. It orients the centers after
the side edges using the owner's neighboring-center algorithms and top-center
half rotation (`solve-centers.ts`, `ALGORITHMS.md`), while the last layer's edges are
not yet oriented. That step leaves the last layer's center as it is (its spin need
only keep the parity an odd corner permutation requires, an odd sum of center spins).
Last-layer algorithms rotate the side centers again (the U-permutation turns `R` five
quarters), so a final stage puts every center upright. Each step depends only on the
position and the starting center, so planning again partway through gives the rest of
the same plan. The center route table is built on demand in the worker when the Lab
plans a solve.

A layer step marks a piece as landing (a ring in the guide) where the step ends with it
solved as a person sees it: in place and turned, with the center it is placed against
turned into place too. In the first layer that is against the layer's own center as the
layer is turned where the checkpoint ends, not where the whole step ends (`lessonFrame`):
on the Axis Cube, as its center is turned then; on the 3x3x3, whose center shows no turn,
as the most of the layer's edges and corners are (the owner saw an edge solved against
its center left without a ring, half a turn from where the step's later `U2` turned the
layer). Only a step's start and end count (the end justifies the means, the owner's words):
a piece moved out on the way and put back lands, and one in its final spot beside a
center still a quarter turn out doesn't.

A layer step's line says what its turns do, never only the stage again (its heading
names the stage): the pieces it solves ("Solve the yellow-green edge", "Solve the
orange-yellow and orange-green edges"); "Solve the last two edges together"; a turn of the
layer alone that carries its solved pieces along, "Turn the top layer to set up the next
turns"; and a named algorithm that solves nothing but takes
a piece out of the layer, to bring it back turned, says which ("Use the middle-layer
insertion to take the green edge out of the middle layer").

## One system for every puzzle

The Lab is meant to hold a dozen or more puzzles. To the greatest reasonable degree, they
share code, behavior and appearance: a separate implementation for each puzzle would be
wasteful, and confusing to work in. Design toward shared systems and abstractions.

- **Shared by default.** The model, notation, state codes, editor, solver, drawing,
  gestures, views, playback, messages, help and tests are each one system that every
  puzzle uses. A change to one of them, a fix included, is made for every puzzle and
  tested on more than one.
- **Differences are data.** Where a puzzle really differs, the difference is a property
  of its definition (`PuzzleDef`; as `needsFull` marks the turns that can be refused) or a
  part it supplies to a shared engine (as each puzzle supplies its `EditorRules` and its
  `SolveMethod`), not a check for which puzzle it is (`P === AXIS_CUBE`). A check by name
  is a sign that the behavior should be shared, or that the difference needs a name.
- **Generalize, don't fork.** When a puzzle needs something the shared code can't do,
  extend the shared code so the new case is one more instance of it (the Axis Cube's
  pieces come from a solid and its cuts, as the Pyraminx's and the Megaminx's will),
  rather than adding a separate path beside it.
- **Exceptions are named.** Some things will always be one puzzle's own (the X-Cube's
  Shape tool). Keep them apart from the shared code, and say in a comment why they can't
  be shared.
- **Pull requests say so.** A pull request that changes shared code or behavior says so
  in its summary, and names any puzzle it leaves out and why.

## Code map

- `src/core/geometry.ts`: rotations, directions.
- `src/core/puzzle.ts`: puzzles as data (`PuzzleDef`, made by `buildPuzzle` from a grid,
  the slots filled when solved, and the moves), states, applying turns. `XCUBE` is the
  X-Cube and `CUBE3` a traditional 3x3x3 on its core grid. `AXIS_CUBE` shares `CUBE3`'s
  slots and turn tables and supplies its own piece faces and colors. Every `State` carries its
  `puzzle`, so code reads the slots, pieces and moves from it. Notation takes the puzzle
  too. The module's `PIECES`, `SLOT_POS` and `MOVE_DEFS` aliases belong to the X-Cube,
  whose codes, shape editor and solve operations use them. The Lab reads the selected
  definition from `P` in `main.ts`. The picker, saved positions, algorithms and state
  codes can switch it.
  Each definition supplies its colors, opposite colors, center-label wording, flat
  view availability, and whether its shape can be edited. The X-Cube also supplies its
  extension spots and their away-facing directions for Lost? (`extensionFaces`).
  `COLORS` holds the
  shared names and screen values. The editor and solve method registries determine
  whether their controls are offered.
- `src/core/piece-faces.ts`: faces in each piece's solved frame, unit-cube grid faces,
  and the precomputed appearance of the faces under each rotation.
- `src/core/axis-cube.ts`: colors, the 60° shell tilt, the cuts through the 3x3x3
  mechanism, and the Axis Cube's shape test.
- `src/core/polyhedron.ts`: intersects half-spaces to generate the ordered polygon faces
  of a convex solid.
- `src/core/notation.ts`: parser and formatter.
- `src/core/analyze.ts`: shape and solved tests, effect (cycles and twists), text face views,
  flat-view rim data (`faceRimView`).
- `src/core/algorithms.ts`: the known algorithms the Lab lists, each with an example position.
- `src/core/edit.ts`: the Lab's editor: fitting sticker colors to real pieces
  (`fitColors`) for the X-Cube and 3x3x3, and checking the Axis Cube's chosen pieces
  and orientations (`fitPlacements`).
- `src/core/edit-shape.ts`: the X-Cube shape editor (`draftTap` and the other shape draft functions).
- `src/core/edit-common.ts`: draft state and helpers shared by the color and shape editors.
- `src/core/edit-reachability.ts` computes the joint permutation parities and orientation
  totals that a fixed-grid puzzle's turns allow. The 3x3x3 editor uses those constraints
  to tell whether turns can reach the fitted colors.
- `src/core/search.ts`, `src/core/goals.ts`: iterative-deepening search with goal masks
  based on appearance (look-alike twins compare equal).
- `src/core/solve.ts` selects the next stage operation and builds a plan of regrips and
  checkpoints. The X-Cube method in `solve-xcube.ts` supplies its shape, core and outer
  stages, turn sets, and commutators. The layer method in `solve-cube3.ts` supplies
  shared layer goals and algorithms for the 3x3x3 and Axis Cube, anchored on the
  starting center.
- `src/core/solve-search.ts` searches stage coordinates by iterative deepening, builds
  distance tables, and finds routes by breadth-first or easiest-first search. The stage
  chooses the goal and the representation of the pieces it tracks.
- `src/core/solve-ease.ts` applies the puzzle's turn weights, grip changes and visibility
  costs. `solve-algorithms.ts` matches taught forms and builds checkpoints, and
  `solve-cycles.ts` finds commutator setups and parity corrections.
- `src/core/solve-effects.ts` reports where the guide's pieces go, which land solved, and
  which stickers the paths can follow.
- `src/web/guide-paths.ts`: the step guide's paths as curves in the puzzle's frame (`stickerPaths`:
  which sticker each path follows, its route around the puzzle, an arc for one turn, a stem for
  a piece that turns in place), made with three.js's math but no scene, so
  `test/guide-paths.test.ts` checks the routes in Node; `main.ts` draws them.
- `src/web/planner.ts`, `src/web/plan-worker.ts`: the step guide's plan of the whole solve, made
  in a Web Worker.
- `src/core/lost.ts`: the turns that could have led to a different position, the hold
  that matches the person's centers, and the piece face questions that tell the positions
  apart on every puzzle.
- `src/cli/xc.ts`: agents’ tool with JSON output; see `.agents/skills/puzzle-analysis/SKILL.md`.
- `src/web/polyhedron-mesh.ts`: rounded convex plastic meshes and inset polygonal
  stickers with rounded corners.
- `src/web/tuning.ts`: settings being tuned by eye (`tunable`: sliders, switches and menus), which the Debug panel lists.
- `src/web/volume-occlusion.ts`: ambient occlusion from the puzzle's occupied volume,
  updated as its layers turn.
- `src/core/glow-geometry.ts`, `glow-exposure.ts`: sticker edges and geometric exposure
  at rest; `src/web/glow-mesh.ts`: the flat view's sticker glow in three.js.
- `src/web/`: **X-Cube Lab**, the browser viewer, built by `scripts/build-web.ts` into
  `dist/x-cube-lab.html` (published as a claude.ai artifact, which supplies the document
  skeleton) and `dist/index.html` (a complete page, published to GitHub Pages at
  https://ahernsean.github.io/x-cube/ by `.github/workflows/pages.yml` on every change to
  `main`).
- **Test site for each pull request:** `cloudflare-preview.yml` builds `dist/index.html` on
  the pull request, with no secrets, and `cloudflare-publish.yml` (run from `main`)
  publishes it to Cloudflare Pages on branch `pr-<number>`, at
  `https://pr-<number>.ahernsean-x-cube-test.pages.dev`. The link shows on the pull request
  as a "Test site" status in its checks, a comment updated on each push, and an annotation
  on the build's check. `cloudflare-cleanup.yml` deletes the branch's deployments when the
  pull request closes.

## X-Cube Lab vocabulary

- **3D view background:** in light mode a gray gradient (`--stage`), a step darker than
  white so a white sticker's glow shows against it.
- **3D view:** three.js r186, loaded as ES modules through an import map and a shim that
  exposes a global `THREE`. Color management is off and output is linear, to keep the
  original look; light intensities are scaled by pi for newer three.js light units.
- **Drawing on demand:** the views are drawn only when something in them may have changed
  (`requestDraw`): while something moves (a turn, a settle, a gesture, the view turning,
  the guide's flying pieces, the halo's arrow), once more when motion stops (its
  reflections drawn at rest, below), when the view's orientation or size changes, after
  any input event, and when a function that changes what is shown asks
  (`render`, `syncMeshes`, `renderEdit`, `drawEdit`, the guide's, `applyShading`, any probe
  call that affects drawing). At rest nothing is drawn, which spares a phone's battery.
  After the first frame and a quiet spell, shader warm-up prepares one material per idle
  slice using the same mesh factories and output targets as the views. Input and motion
  postpone the next slice. Flat opens its WebGL renderer on demand or during warm-up.
- **Views:** Home (three-quarter), Front, Back, Left, Right, Up, Down. The side views tip
  the top 16.6 degrees toward the viewer (from the owner's saved view). On the Axis Cube,
  Home aligns with the turn axes, so the purple and white center is up when solved.
  Camera distance fits a sphere around the solved pieces in every view, leaving 20 CSS
  pixels for glow. Labels and corner controls can overlap the puzzle. Pinch changes
  `camera.zoom` from 0.5 to 6 without moving the camera (6 so the owner can look closely at the drawing); Home and edge labels keep it.
  Show and Lost? return to the fit. Debug info and the restart dump save the zoom.
- **Edge labels:** the six face letters, each placed where that face's axis, as projected on
  screen, meets the edge of the 3D view; tapping one turns the view to that face, and
  dragging from one follows the same swipe and tumble gestures as the view. Their
  translucent pills blur the backdrop where supported; labels pointing away are fainter. Beside
  each letter, an arrow in the color of that face's center points the way the face's axis
  points on screen, shorter as the axis turns toward or away from the viewer, and drawn in
  perspective (`compassArrowPath`, `COMPASS_EYE`): a flat arrow lying along the axis, seen
  from 30 arrow units away, so one tipped toward the viewer widens toward its head and one
  tipped away narrows (the owner saw Up, tipped 28 degrees toward him, as pointing straight
  up when only its length showed the tip); nearly
  head-on (its projection under `COMPASS_HEAD_ON`, 0.26: within about 15 degrees; at 27 a dot
  surprised the owner, and read as a record button) it is a disc with a dot (toward the
  viewer) or a cross (away), as on a diagram, which the 3D view's ⓘ help explains. Every
  label shows, head-on ones too (one pointing away at 60% opacity); exactly head-on, where
  its direction on screen is undefined, it goes toward the bottom left, or the left edge
  while the zoom reset occupies that corner (head-on labels once faded out entirely, from
  before they had a dot or a cross). The arrows have no dark outline, only the
  faint `--tile-edge` hairline, without which a white arrow vanished on the pale pill (a
  play-tester turning a tipped-over puzzle asked for arrows to tell which way each face
  points; arrows standing out of the puzzle itself were mocked up too, and set aside
  because they covered pieces). They are
  foreshortened: a label on an axis toward the viewer is drawn larger, one pointing away
  smaller (scale 0.85 to 1.5, `COMPASS_MIN`/`COMPASS_MAX`), nearer ones on top. A label
  slides along its edge only to clear another label or a corner button, so it stays near
  where its axis meets the edge: to the nearest spot clear of everything placed before it,
  just before or just after one of them, so it stays on its own side of a label in its way
  (always sliding toward the middle of the edge sent Right over Down and Left over Up, both
  onto the same half of the view, which the owner noticed). Labels are placed faces toward
  the viewer first, then faces away, each the most in the screen's plane first, and head-on
  ones (a dot or a cross) last, so a label pointing at you keeps its spot and one pointing
  away slides (the owner's priority). Its arrow is drawn once it is placed (`compassArrowAngle`):
  a slid label is off the line its axis makes through the middle, and in perspective a line
  parallel to the axis under it runs at another angle (the owner noticed Left, slid clear
  of Undo, 3.4 degrees off), so the arrow takes the turn between the axis's direction on
  screen under the two spots (only the turn, so an arrow beyond its vanishing point, a face
  tipped well away, doesn't flip; the probe's `axisAt` checks it with three.js's projection).
  The angle is taken where the arrow itself is (`compassArrowOffset`, measured from the
  label as drawn), not at the label's middle: the arrow sits above the word or beside the
  letter, and near a vanishing point the direction turns fast (the owner saw Left, its axis
  well away, 3 degrees off parallel with the puzzle's edges once spelled out). Once the puzzle has gone untouched for 2.5 seconds
  (`COMPASS_QUIET_MS`), each label spells out its face ("Right", "Up", "Back"), the rest of
  the word unfolding from the letter, and only the next touch on the puzzle (the 3D view)
  folds it back (`COMPASS_FOLD_MS`, 0.4 s; a play-tester's idea: words for someone
  looking, letters out of the way while turning). A turn played, the view turning or a tap
  elsewhere on the page leaves the labels as they are: the owner found them flipping back
  and forth too often while following a solve. The letter is bolder and darker than the rest of the word,
  since it is the face's letter in turn notation. On the left and right edges the word sits
  under the arrow, which keeps the label narrow; on the top and bottom, beside it.
  The Axis Cube's labels point along the turn axes and show both colors of each center.
- **Corner buttons** of the 3D view, round icons with no button edge (drawn as SVG, so the
  ⓘ and ◐ circles match): ⓘ (help) top right, ◐ (Display) bottom right, and ↶ (Undo, the
  last turn however it was made) top left, shown only while there is a turn to undo, and
  Reset zoom bottom left whenever the zoom differs from the fit; it animates back to the fitted view.
- **Color rule** for the page's controls: the accent blue (the highlight) marks a selected
  or active control (the turn amount, Order, an inverted turn button, the playing transport
  button), green a good state, and gray one that is off or doesn't apply. This file states
  the rule, not each element's color (the CSS has those); `scripts/browser-tests.mjs` checks
  the rule (`controls: the color rule`).
- **Disclosure triangles:** one shape for section headings and `details` summaries, drawn
  in CSS (the browser's own marker is hidden).
- **Gestures:** swipe on the cube turns the layer under the finger, live, settling to the
  nearest quarter turn on release. On every puzzle, starting a layer turn stops any view
  rotation in progress. If the system cancels the touch, the layer returns to where it
  started and no turn is recorded. Long press then drag, or drag the background, to
  tumble the view. Two fingers spin and pinch to zoom together; lifting one cannot make
  a layer turn or a tap. A double tap on the cube or background
  undoes the last turn. The Lab compares the swipe with the on-screen motion of the
  touched point around each turn axis, favoring axes that lie along the touched
  surface. The touched piece's current spot along the chosen axis determines the
  layer, including X-Cube extensions and their usual checks for a complete layer.
  While turns play, a tap pauses them at once, the turn in progress stopped part-way
  (`pausedAt`, shown by a "Paused · tap to go on" pill over the view), and another tap
  goes on from there. While paused, ■ lets the current turn finish and then stops playback.
  This helps if the physical puzzle jams during a step. While a solve step still has
  turns to make (`stepUnderway`), a swipe tumbles the view and a double tap undoes
  nothing, since a turn made there would leave the step. The ⓘ in the
  3D view's corner shows help for the mode the Lab is in (`infoHelp`), since taps and drags
  do different things in each: turning the puzzle (the gestures above), a solve (those,
  and how to read a step's grays and paths), and Edit puzzle (what a tap does with the
  color or the Shape tool picked; drags only tumble). Under the help, **Copy debug info**
  copies, as JSON, what the Lab is showing and doing (`debugInfo`): the start, the turns
  and the cursor, the view, the solve's steps, the device (user agent, touch points, size), the last 30 pointer events and clicks (`taps`: what each landed on, where, the page's zoom, scroll and visual viewport offset, and whether the ⓘ panel was open after it; kept on the device as `xcube.taps`, so the next page's debug info has those from before a reload as `earlierTaps`, for a control that stopped answering),
  and an edit in progress with
  its shape (a state code, X1 when turns can't reach it), pieces taken off and put in,
  paint and problems; once copied, the ⓘ panel closes so the message shows; where the browser won't let it write the clipboard, the text shows selected under the link, to copy by hand, and the panel stays open. It is for the owner to hand to a developer when something looks
  wrong, including an edit whose shape isn't valid, which has no state code of its own.
  With the shared database it also keeps a copy there, in the `debug` collection (`json`,
  `savedAt`, `source`; the newest 20, `DEBUG_KEEP`), where an agent reads it with the
  artifact's database tools: the owner can say "look at the latest debug info" instead of
  pasting it ("Debug info copied, and saved for Claude at Nov 20, 2026, 1:19:52 AM", the
  time as the saved copies' list gives it).
  **Paste debug info**, beside it, puts the position, the view and the edit back, and a
  solve in progress with its steps (`restoreSolve`: the solver is deterministic, so each
  step comes again from a plan made from where it starts, in the order it was solved in;
  a Back on track step, which no plan has, comes back from its own turns, going back to
  the plan step its turns end at (planned from there if need be); the
  message says "Solve restored: 10 steps", or how many of them came back, and that the solver
plans the others differently now; turns after the cursor that no restored step holds don't
hold Next step back, which replaces them), so Next step and
  Lost? go on from there. A stopped solve's steps, still boxed in the turn list, come back
  too (and the one shown again from its tag, if any), and the solve stays stopped. Copied, put back and copied again, debug info is the same,
  but for what changes by itself (the time, the device, the taps, the shaders' timings); a
  browser test checks it on every puzzle. Debug info is a restart dump: saved during Lost?, it also holds
  the solve's own turn list, cursor and shown step (the list shown then is a guess at the
  person's) and every answer given, in order (`Lost.log`, the last turn named included),
  and whether Lost?'s Edit puzzle was open; Lost? is deterministic, so once the solve is
  back, `restoreLost` starts it again from the same step and replays the answers, which
  brings the interview to the same question with the same colors told, or opens its Edit
  puzzle, then set as it was, with Continue search ("Solve and Lost? restored: 10 steps,
  5 answers") (the probe's `restoreDebug` does the same for tests): from the clipboard, or where the browser
  won't read it, from text pasted into the field that opens. Beside it, a clock (shown
  with the shared database) opens a list of the saved copies, newest first, each by the
  date and time it was saved, to the second, in small type, and the device ("Nov 20, 2026,
  12:31:05 AM · iPhone"; an iPad's user agent names a Mac, so the debug info keeps
  `navigator.maxTouchPoints` as `device.touch`, and a Mac with touch points is listed as an
  iPad, `deviceName`); a
  tap on one puts it back, as an agent can with the database tools. While the list is open, a trash icon beside the clock turns red with "Clear?" (3 seconds); a second tap reads "Clearing…" (in the icon's place, as "Not cleared" is, so the row stays one line), sets the list aside and deletes every copy at once. The list closing is the confirmation; if the database refuses, "Not cleared" shows beside the clock and the list stays. Words around the debug info
  are left out (the first span from a "{" to the "}" closing it that parses), so a whole
  message holding it can be pasted; text that isn't debug info is
  refused ("That isn't debug info"), and during a solve it asks first, as setting a new
  start does. So the owner can come back to an invalid edit after the Lab is republished.
- **Hidden restart dump:** the same JSON as Copy debug info is kept on the device
  (`localStorage`, `xcube.session`) a moment after things settle (`SESSION_DELAY_MS`, 1.5 s),
  only when it has changed, at once when the page is hidden, and never while something
  turns; about 0.2 ms a save. iOS drops a page in the background when short of memory, and
  a play-tester's solve, Lost? and edit were lost that way. After a reload, a small dialog
  over the top of the 3D view offers it ("Pick up where you left off?", what it was and
  when: "Solving, step 10 · Nov 26, 2026, 3:46:46 AM"); **Pick up** restores it as Paste
  debug info does, **Start fresh** drops it. Nothing worth keeping
  (no zoom, no turns, a solved start, no solve, Lost? or edit) keeps nothing; kept for 7 days.
  A republish while the page is open (the artifact host's hot reload, `claude.hot`) hands
  the new version the same JSON, put back as Paste debug info does, so a solve goes on from
  the same step without asking; where that fails, or a page from before handed over only the
  position (which lost a solve in progress), the copy kept on the device is offered.
- **Dialogs** (the "End the solve in progress?" question and the restart dump's "Pick up where
  you left off?"): drawn over everything in the Lab, at the page's top level, outside every
  column (inside the 3D view's column, sticky on a wide screen, the panels drew over one), with a
  gray backdrop (`modal-backdrop`) over the rest, which pulls the eye to the dialog and takes
  every tap meanwhile. A tap on it answers nothing (only a dialog's buttons do, as Apple's
  guidelines have it for an alert): the dialog gives a small shake (`nudgeDialog`; with reduced
  motion, its outline flashes), to show where the answer goes.
- **Busy notice:** a dark pill in the middle of the 3D view saying what the Lab is doing
  ("Loading the Axis Cube…"), for work that may block the page ("Never look frozen" above).
  `showBusy` puts it up and asks for the view to be drawn; it fades in only after
  `BUSY_DELAY_MS` (250 ms), as a CSS transition the browser runs while the script is busy,
  so a quick operation never shows it. The next frame draws nothing, so the notice is handed
  to the browser before the slow drawing, and it goes once the frame after that has drawn.
  A puzzle change shows it, and so does the page opening (on the puzzle it remembers): the
  first drawing of a puzzle prepares its materials, which for
  the Axis Cube took about a second in a desktop browser and a few on an iPhone.
  Shadows, Gloss, Reflections and turning Glow on also use the notice for first-use work.
  Copy debug info includes the time from navigation to warm-up completion, its longest
  blocking slice and the time from starting the load or selection to each puzzle's first draw.
- **Display panel:** the ◐ in the 3D view's corner opens the Glow, Shading, Shadows,
  Gloss, Bump map and Reflections switches in a single column, over the view and over the edge labels. Keep
  panels over the 3D view compact. Use shorter labels or icons when space is tight so
  the puzzle stays visible. Shading controls the 3D and flat views together. The field
  for 3D shading is built when it is first used.
- **Layout** (narrower than 900 px, a phone): one screen, and the page never scrolls
  (unless the 3D view's height has been dragged, below). The
  root is padded by the safe-area insets (as the artifact host's skeleton also pads it; in
  the Claude app the top inset covers the app's own bar too) and the body fills the rest,
  so each inset is counted once. Vertical space is the scarce thing: an
  element earns a row only if it is used while solving. At the
  top, the 3D view (32% of the screen's height, with only the edge labels and the corner
  buttons over it; a grip on its bottom edge, `#scene-size`, drags its height on any
  screen, kept on the device as `xcube-lab-scene-height`, and a double tap on the grip
  puts back the layout's own height; it stops 80 pixels short of the screen's height, room
  for a finger to scroll the page, since the view takes every touch, and is fitted again
  when the screen changes size, so a phone turned on its side keeps the grip in reach and
  turned back gets the dragged height again; while it is set (`scene-sized` on the root),
  the page scrolls to whatever it pushes off the bottom, the owner's choice (a swipe on a panel that has reached its end goes on to scroll the page, which may still hold the rest of the panel below the screen; an iPad doesn't pass it on, so a tab picked or a tap on the panels or the tabs also scrolls the page to show the panels whole, `revealPanels`; not a swipe, which leaves the page where it put it: scrolled back down after every swipe, the page couldn't get back to the top on an iPhone), and the panels
  keep at least 40% of the screen's height), one row with Home (the other view buttons are left out: a tap on an
  edge label does the same) and the hold line, and the
  **playback strip**: the turn list on one row that scrolls sideways (kept so the current
  turn and the next two things after it show), the playback buttons with the counter beside
  them and the status chips at the right end, and the speed slider. Below, a row of **tabs** (Start, Turn, Algorithms, Solve, Flat) and the
  **panels**, side by side in a carousel that shows one at a time: a tap on a tab, a
  sideways swipe across the panels, or a finger slid along the tabs picks one (the tab
  marked follows a swipe as the panels move; during a tab's own scroll its tab stays marked); each panel
  scrolls up and down by itself, and the one shown is kept on the device. The panels' own
  headings are hidden (the tabs name them). On an iPhone every turn button shows without
  scrolling, and the flat view is sized to show whole, its ⓘ over its empty corner. Help and switches open in panels over the views; messages float
  over the top of the screen (on wide screens, near the bottom) and fade after
  4 seconds (8 for errors) or a tap. When a swipe or turn button is refused, the message
  appears at the top of the 3D viewport on every screen size. **Wide** (900 px and up,
  an iPad in landscape): the 3D view and the strip on the left, staying put, and the
  panels stacked in a column on the right, each collapsing from its heading; no tabs.
- **Debug panel:** a peer of the other panels (tab **Debug**, last), shown only while the
  **Debug panel** switch under the 3D view's ⓘ help is on (kept on the device,
  `xcube-lab-debug-panel`). It lists every setting the code declares with `tunable`
  (`src/web/tuning.ts`: a key, a label, a group and a default, declared where the setting
  is used), by group, and changes it live. Its kind follows from how it is declared: a
  number with a range is a slider, a boolean default a switch (a checkbox, its value shown
  as on or off), and a list of options a menu (each option a value, with words to show if
  they differ; the menu shows the value, so its readout is only a ↺ while it is changed).
  Code reads the setting's
  `value`, or hands the setting itself to three.js as a uniform, or gives an `onChange`
  for what must be redone. Every setting says what it does (`help`, required: the typecheck
  and `tunable` refuse one without it), and an ⓘ beside its name unfolds that under its row,
  one at a time (the owner forgot what some settings did; an unfolding line suits a phone
  better than a floating panel). Under the group heading Tunable settings, "Tap ⓘ for what
  one does, and a changed value to reset it to its default."
  A changed value shows in the highlight, and a tap on it resets it to its default; **Reset all** puts every one back, and **Copy changes** copies the changed ones
  as JSON, to hand to an agent to make them the defaults. The values are never kept: the
  Lab opens at the defaults, which is where a value settled on belongs. Debug info reports
  the changed ones (`tuning`) but Paste debug info doesn't set them. For a pull request
  that needs something tuned by eye, declare its settings with `tunable` rather than
  building a panel of its own, and take out the ones settled before it merges (the lighting
  and the step guide's paths were tuned there and are fixed now: `LIGHT`, and `GUIDE_PATHS`,
  which the probe's `setGuideSetting` changes for a test). The **FPS** switch (group Drawing,
  `debug.fps`) is there for good: a readout over the 3D view, beside Undo, over the edge
  labels, of the last second's frames drawn back to back (`src/web/frame-rate.ts`): the
  rate while drawing and the longest wait between two ("58 FPS" over "max 24 ms"), or
  "Idle" when none were. The Lab draws only when something changes, so a quarter turn is
  about 200 ms of drawing: counted over the whole second, a smooth turn read as 12 FPS, and
  a rest isn't a slow frame either. The two numbers differ where a hitch hides in a good
  average (55 frames at 16 ms and one of 100 ms). Each is green, yellow, orange or red: at
  least 50 FPS, 30 to 50, 20 to 30 (the owner found 25 usable on an iPad), under 20
  (`FPS_RATING`); at most 20 ms, to 33, to 50, over 50 (`FRAME_MS_RATING`). It counts only while it is on.
  **Faster motion** (group Drawing, `debug.fasterMotion`, there for good as the FPS switch
  is, so it can be turned off; on by default: on an iPad it took
  the X-Cube from 20 to 40 or more frames a second) draws the 3D view at a pixel ratio of at
  most 1.25 while the puzzle or the view moves with the zoom past 1.25, and at full
  resolution again 120 ms after it stops.
  The comment at the top of `src/web/tuning.ts` shows how to declare each kind (a slider,
  a switch, a menu).
  At the top of the panel, **Run timing audit** times the drawing on the device it runs
  on, for a developer to read: the owner runs it on an iPad or an iPhone and taps **Copy
  results**, which copies them as JSON (where the browser won't, they show selected to
  copy by hand); with the shared database they are also kept with the debug info
  (`timingAudit`). It drives the Lab by itself, so nothing depends on a finger: for each
  puzzle, from the same position (`AUDIT_SCRAMBLE`), the Home view and zoom 1.5, it draws
  frames one at a time, waiting for the GPU after each part (`parts`: the CPU's shading and
  reflection updates, the glow light's depth pass, the drawing, the flat view); then whole
  frames, three at a time back to back with one wait (an iPhone's GPU slows its clock
  between single frames, and a light frame timed as slow as a heavy one), as set (drawn
  at rest), drawn as in motion (below, Reflections), with each Display effect that is on
  switched off in turn, with the reflections on stickers only and on plastic only
  (`PuzzleReflections.setVariant`), with every effect off, and at lower resolutions. It
  also gives how many pieces the reflections' shader checks for a pixel, on average
  (`reflectionLists`). Then it plays quarter turns and rocks the view back and forth, as
  set (Faster motion as the person has it), with each costly effect off (Reflections,
  Shading, Glow), with all off and at a resolution of 1 (Faster motion off), timed by the gaps between frames drawn as the FPS
  readout counts them (turns play even where the device asks for reduced motion). It
  then puts back the puzzle, every puzzle's position and turns, the view, the zoom, the
  switches, Faster motion and the turn speed. It takes a couple of minutes on a phone. It
  won't start during turns, a solve, an edit or Lost?. The panel shows only how far it has
  got and when it is done; the results are what Copy results gives. `src/web/timing-audit.ts`
  has its statistics; the probe's `runTimingAudit` runs a short one for
  the tests.
- **Panels:** **Start** (everything that sets the start: Shuffle, Reset to solved, Edit
  colors and Start from here, then saved positions and the state code), **Turn** (the turn
  amount, the turn buttons, and the turn field), **Algorithms**, **Solve** (the step
  guide), **Flat** (the flat view). The Lab opens on Start. The Axis Cube has the Solve
  panel and tab, including **Lost?** during a solve. The Flat panel and tab are hidden for it.
- **Playback:** the buttons form one strip (one rounded outline, faint lines between the
  buttons), and the counter ("7/9") sits right after it. **Every button is grayed out
  (disabled) when it can't do anything** right now: the backward buttons at the start, the
  forward ones at the end (▶ stays live as ■ while playing), Load with an empty turn field,
  Start from here and Save (algorithm) with no turns, Reset with the puzzle solved and no
  turns, Next step (and Start solving) while the step's turns are still to play or when the solver
  has nothing to do (solved and held as it wants; a solved puzzle tipped over still gets a
  Regrip step), Show step after
  the step's first turn (while the view already shows what it would show, it reads **Home**
  instead and turns the view home, so the two views can be toggled). When a step is
  loaded, or one is tapped in the step list, the turn list slides (animated) to show as much of it as fits, with the current
  turn just before it; only if the step is too long does its right end go off the edge. The turn list ends in a ✕ (while there are turns): one tap turns
  it into "Clear?", a second within 3 seconds clears the list as Start from here does. ⏮ back to the start (drawn as a bar and the same ◀ as its neighbors, since iOS
  draws the ⏮ character as an emoji), ◀ play backward to the start, ◀1 back one turn, ▶1
  forward one, ▶ play to the end (a half turn is animated the way its face's quarter turn goes, R2 as R twice, and backward the other way, `turnAngle`, as the step's arrows draw it); the slider sets 5000 to 30 ms per quarter turn (about
  200 by default; play-testers whose puzzle jams fell behind even at 1600), and while it
  moves a tip over its thumb says how long a turn takes ("0.20 s per turn"), fading a
  moment after it is let go.
- **Start from here** (`#clear`, in the Start panel): empties the turn list; the position
  shown becomes the start ("Current position").
- **Shuffle:** 30 random legal turns (inner, slices, outer when complete; never the same
  layer twice in a row; no rotations) played at 70 ms per quarter turn; the result becomes
  the new start ("Shuffled"). Neither the message nor the turn list shows the turns (the
  list says "Shuffling…" while they play), which would give the way back away (the probe's
  `shuffleTurns` has them for the tests).
- **Turn buttons:** built from the selected puzzle's `turnButtons` (its offered turns, in
  the order shown), grouped into face or inner, outer, slices and rotations, and rebuilt when
  the puzzle changes. Slice and rotation marks use each turn's axis, and the notes beside
  them ("M turns like L") name the inner turn with the same axis and direction (`turnsLike`). Tap for the shown turn; long press flips it to the inverse (U to U');
  slide off to cancel. A finger hides the button it holds, so while a finger (not a mouse)
  holds one, a **press tip** above it shows the turn a release will make, in the highlight
  once flipped (`pressTip`), as a phone keyboard shows the key under the thumb (the owner
  couldn't see the flip on a phone). As on that keyboard, the key itself is highlighted
  (`pressed`, darker) for the whole time the finger is on it, until it lifts or slides off;
  once flipped it is in the highlight blue. A refused key (an outer turn on an
  incomplete extension) shows none of this: no highlight, no tip, no flip. A rotation's tip carries its key's axis mark,
  through the letter rather than its ′ or 2. The rotations show their axes faintly behind the letter: a line
  across x, a line up and down y, and a ring around z (its axis points at you). The slices
  show the axis they turn about the same way: M x's line, E y's, S z's ring (the mark is the
  axis, so a slice and the rotation about its axis look alike). Letters on horizontal
  and end-on axes are moved so their ink sits at the button's middle (`centerAxisLetters`): a
  lowercase letter's ink sits below its line box's middle by an amount that depends on
  the font, so it is measured, by canvas text metrics, from the font the button draws with.
- **Pickers answer on touch:** the turn amount and Edit puzzle's colors and Shape tool are
  picked the moment a finger touches them (`onPress`), not when it lifts, as picking changes
  nothing until a turn or a tap on a sticker. The turn buttons, the tabs, the turn amount and
  the swatches have no browser tap flash (`-webkit-tap-highlight-color`): they show their
  own state, and Safari's gray, drawn as the finger lifts, read as a second press. Other
  buttons keep it, as the only sign a tap registered.
- **No double tap to zoom:** every element has `touch-action: manipulation` (set on `*`, since
  a panel that scrolls starts its own count of what touches its contents allow), so rapid taps on
  a button never zoom the page (the owner's iPhone zoomed in while ▶₁ was tapped quickly); pinch
  zoom and scrolling stay. An element's own touch-action wins: the 3D view, the edge labels and
  the tabs keep `none`, as they handle every touch themselves.
- **Flat view:** the six faces as seen straight on, drawn from the same scene by
  orthographic cameras, so it animates, centered in its panel. Its ⓘ button explains how to read it.
  It is drawn only while some of it is on screen (`netOnScreen`, an IntersectionObserver):
  on a phone the Flat panel keeps its size beside the others in the carousel, and drawing it
  there was nine tenths of the Lab's drawing. Each of its six cameras draws only the
  squares and sticker glow that face it. Its drawing isn't tied to the 3D view's: it is
  drawn again only when what it shows changes (`flatChanged`), a fingerprint of everything
  its cameras see (each mesh's place relative to the puzzle, rounded, its material, colors
  and geometry's versions, a glow's uncovered stretches) with its size, glow opacity and
  whether a layer is turning, checked on the frames where something happened (about 0.6 ms in a desktop
  browser). Its cameras turn with the puzzle, so tumbling the view, the step guide's flying
  pieces, the halo's arrow and the edge labels leave it alone; the canvas keeps its picture.
  A test compares it on screen with a fresh drawing after each kind of change (the probe's
  `redrawFlat`).
- **State code** (a disclosure in Saved states): one single-line field, with Copy and Load
  beside the heading. It shows the current position's code as a read-out (no fill), drawn
  over the field at the size that fits it on one line, measured (13px at most, about 9.5px on an iPhone);
  tapping into it empties it for a code to be pasted or typed, and leaving it empty shows
  the code again. Typed text that isn't a code is outlined as an error and Load stays
  off. Copy copies the current position's code (putting it back in the field). If the
  position changes while typed text waits, the text is replaced by the new code, the field
  flashes and a message says so. Its ✕ puts the current code back.
- **Text fields** each have a ✕ at the right end while they hold text; it empties the field.
  Their text is 16px: iOS zooms the page into a focused field with smaller text.
- **Status chips**, in the playback row: the shape chip reads "Solved" for any solved
  puzzle. For an unsolved puzzle that changes shape it shows the name from the puzzle
  definition ("X shape" or "Cube shape"), green in shape and gray out of shape.
  The tooltip and `status.dataset.shape` distinguish the home orientation (`in`),
  the same shape tipped (`tipped`), and `out`. A fixed-shape puzzle such as the 3x3x3
  shows the chip only when solved. The X-Cube also has a 3 by 2 grid of one-letter
  chips for the outer turns (r l u / d f b), green when that turn can be made.
- **Shape tests and status line:** `PuzzleDef.shape` gives the shape name and test.
  The X-Cube compares occupied slots, while the Axis Cube checks that every piece
  fits inside the solved shell. The CLI status line reports the shape name,
  adds "(rotated)" when tipped, and uses "not" before the name when out of shape.
  The CLI's `encode` command reports whether the puzzle is in its home shape.
- **Glow:** the Display panel's switch for the glow of stickers that face away. In
  the 3D view it is the light from each hidden sticker (below). In the flat view it is
  each sticker's glow along its edges (`StickerGlow`), soft, at a depth discontinuity, in
  the sticker's color, with the light's profile (below). No glow means that side has no
  sticker. A sticker's glow along an edge shows only where the side face points away from
  the viewer or is edge-on, and fades out at its ends, since the flat view sees only one
  side of a corner. It is built from each piece's faces and edges for every puzzle.
- **Light** (`src/web/glow-shaft.ts`), the 3D view's glow: light from each hidden sticker,
  a shaft standing on the sticker's outline with
  sides straight out from it (no widening: the owner wants the gaps between stickers to
  show in the haze), whose shader steps along the line of sight adding up a haze's glow.
  Its corners are rounded as the sticker's are, circular arcs of the same radius on every
  puzzle (past each corner's chord, a point's distance from the arc's middle in the face's
  plane; `shaftInside` is the same test in script): square, they drew a spike of light past
  the point of an Axis Cube sticker turned away from the viewer. Each line of sight finds the
  corners it passes (at most two) once, with their terms along it, so a sample costs a
  few multiplications and a square root more; the probe's `shaftDrawMs` measured the light's
  pass 8 to 13% slower than with square corners, in a software renderer.
  The line of sight ends at the nearest piece, read from a depth image of the pieces drawn
  just before (`drawShaftDepth`, at the size of the image being drawn): the occupied
  volume, a tenth of a piece to a cell, cut the haze into blocks along the Axis Cube's
  thin pieces. The light reads no occupied volume: between a point of it and its
  sticker lies mostly the spot the sticker faces, which is always empty (no sticker is
  ever covered), and darkening the light where the volume had a piece there changed no
  pixel in 56 positions and views, nor part-way through turns. Haze in front of a piece is as
  bright as anywhere else (dimming it hid a red glow beside the piece it came from, the
  owner saw). Its settings (`SHAFT_TUNING_DEFAULTS`, uniforms shared by every shaft as
  `shaftTuning`; tuned by eye in the Debug panel, then made fixed, and the probe's
  `setShaftSetting` changes one for a test): the light's
  height (the shafts' meshes are `SHAFT_DEPTH`, 1.5, tall and the shader cuts them to it),
  its density at the sticker, its overall strength, and the
  range over which it fades as the sticker turns toward the camera (`fadeStart`, `fadeEnd`: the
  dot product of the sticker's normal and the direction from its middle to the camera,
  taken once per sticker: taken at each point, the far parts of a nearly edge-on sticker's
  light faced the camera less than the near ones, and a cutoff there left floating
  dashes, as the owner saw on an iPad; -0.3 and 0.3). A light h tall seen at an
  angle stands out about sqrt(1 - facing^2) h past the puzzle's edge, so the
  shader makes each light `shaftHeight / sqrt(1 - facing^2)` tall (`inversesqrt`, at most
  `SHAFT_DEPTH`) and every light shows about Height wide, as the edge glow it replaced did; with a
  fixed height, the back's blue light from in front and above, seen nearly end-on, was a sliver
  unless the sides' lights grew 1.5 times as wide as that edge glow. The defaults, Height 0.38,
  At the sticker 17, Overall 0.76, are the owner's, set by eye on an iPad from several views,
  starting from the closest of 245 settings to that edge glow from in front and above (Height 0.25,
  At the sticker 25, Overall 0.9, fading from -0.05 to 0.25). It takes each sticker's color from its flat glow's
  material, so the step guide's grays and the editor's paint carry over. The flat view's
  glow has the light's profile across it (`FLAT_LIGHT`; every glow
  material reads one shared texture, `glowMap`): measured from the 3D view's light at
  the defaults, seen edge-on (Front view, solved X-Cube, the right extension's stickers), it
  is 0.7 opaque to 0.1 of a piece past the sticker's face, then a smoothstep to nothing at
  0.35 (a straight line fitted five times worse). Seen straight on, every hidden sticker in
  the flat view is edge-on, so a single ramp is all the light would show there, and it
  needs no rounded corners at that size. The flat glow fades out together in 100 ms when
  a layer starts turning and fades back in as soon as the pieces settle. In the Axis Cube's
  placement editor only confirmed pieces have a light, a copy of a piece used in two spots
  its own (`lightFrom`), and gray pieces none.
- **Shading:** the 3D view samples the puzzle's occupied volume above each surface point.
  The volume follows the pieces during turns and scales the diffuse light on plastic and
  stickers, including the key light. Shallow rays and wider samples let a wall's shadow
  fade across a neighboring face. The 3x3x3 takes a smaller lighting drop in its shallow
  seams. The flat view shades each tile from its neighbors in the view: each neighbor standing
  nearer casts a band along the shared edge (a patch, if it touches only a corner), dark
  at the edge and gone within 30% of the tile; where bands overlap the darker wins. Each
  square is two triangles carrying its eight darkness values, and its material works out the
  bands pixel by pixel (`shadeFlat`), so it needs no vertices inside it. A
  visible face at depth 0 or below has always been unstickered in sampled positions, so
  every drop seen on a sticker is one step.
- **Plastic:** every piece is a rounded polyhedron built from its faces. The puzzle's
  `pieceLook` supplies its gaps, rounding and sticker shape. On the X-Cube and 3x3x3,
  two segments on either half of each rounded edge give 300 triangles per piece and
  retain the smooth corner glints. The Axis Cube's pieces use six segments and curved
  corners joined to their flat faces.
- **Shadows:** soft shadows from the single key light.
- **Lighting:** a studio-room environment map supplies most of the light; one key light gives
  corner glints and shadows. The plastic has boosted specular reflectance plus a clear coat,
  and its own dimmer copy of the environment so faces don't mirror the room. The clear
  coat also reflects nearby pieces in the plastic and stickers. Neutral tone
  mapping (exposure 1.33) compresses bright values instead of clipping them, which keeps
  well-lit yellow distinct from white; stickers have a reduced sheen for the same reason.
- **Gloss:** the stickers' laminated film, as a clear coat over the color. Its surface
  comes from a small texture generated in code (broad soft crinkles, tiny nicks and
  dents, patches of more and less shine), turned and offset differently on each sticker
  from a frame along its face's first edge (`polygonSticker`, the same on every puzzle). Only the
  coat carries the crinkles, so they show in reflections while the color stays smooth.
  Turning off Gloss removes the film. Turning off Bump map gives the sticker a smooth
  surface with sharp local reflections. With Bump map on, distant reflections soften.
  Reflections controls reflections between pieces on stickers and plastic. The studio
  reflections remain available with the switch off. For each pixel, the reflections'
  shader checks only the pieces a ray from it can reach (`src/web/puzzle-reflections.ts`):
  a sticker's, those in front of its face; the plastic's, those in front of the face its
  pixel is on, or for a pixel on a rounded edge or corner, those in front of the planes of
  its faces set in by the rounding radius (`localPlasticFaces`). Each face keeps both as
  sets of pieces, one bit a piece, and an edge or a corner checks the union of its faces'
  sets, so no piece is checked twice (checking each face's list in turn checked a piece on
  two of them twice, and on an iPad that drew slower than checking every piece). A browser
  test checks that the near reflections drawn are the same, value for value, as checking
  every piece. **In motion** (a turn, the view turning, the guide's flying pieces, the
  halo's arrow; not the edge labels folding, which are page elements and draw nothing), a sticker's blurred trace takes one ray instead of
  five and the plastic's rounded edges and corners reflect only the room (the owner saw
  their reflections of pieces as very subtle; on an iPad they were a third of a frame);
  once the view has been still for `REFLECTION_REST_MS` (150 ms) it is drawn again with
  them (`ReflectionQuality`, uniforms, so the change costs no shader). The flat view goes
  by its own motion, a layer turning, so the 3D view turning doesn't draw it again.
- **Editing the puzzle.** **Edit puzzle** in the Start panel uses a six-color palette on
  the X-Cube and 3x3x3. The editor engine matches colors to pieces by kind, reports
  problems, and offers correction hints. The Axis Cube offers a choice of pieces and
  orientations for each spot. The Lab shares the problem line, halos, rings for circled
  stickers, and Show control. Each puzzle supplies its editor rules. The X-Cube also
  offers a **Shape** tool, so the shape and sticker colors can be set in either order.
  Drags tumble the view, and the turn controls are set aside.
  - **Axis Cube placements.** Edit opens from the position shown, with every piece gray.
    Follow the cuts on the puzzle in hand, tap the corresponding spot, then choose the
    piece as it sits there. The 24 possible choices for a spot use real piece geometry,
    and their thumbnails follow the view as it tumbles. A choice redraws the spot in
    color. A gray piece is only a reference, so it takes none of the choices away.
    **Show used pieces** offers pieces confirmed elsewhere in their own labeled group,
    so a person can enter and correct a duplicate. **Next spot** offers unmatched
    centers first. Within the remaining spots it starts with the nearest one already
    in view, or favors a short rotation that keeps the last matched piece visible.
    It uses 750 ms per quarter rotation and respects reduced motion. The axis pills
    and Hold line name confirmed centers. Unmatched axes have neutral pills that
    still turn the view. Edit switches **Glow** off temporarily. The Display switch
    can turn it on for confirmed pieces, and Done and Cancel restore the person's
    saved setting. Gray pieces have no glow.
    Piece names use the colors and where the piece sits in the mechanism (center, edge,
    or corner). A single sticker adds its shape, as in “the blue trapezoid edge” or
    “the blue triangle corner.” Two matched spots with the same piece are marked as
    soon as both are matched. Missing pieces are named once all spots are matched.
    The editor then checks the center arrangement, corner twist, edge flip, swap
    parity, and center rotation. Done takes the exact A2 position. Debug info and the
    restart dump keep every confirmed choice, using A1 for a complete set of pieces
    that turns cannot reach. Edit puzzle from **Lost?** starts placements from the nearest
    candidate. **Continue search** uses the completed placements and their orientations.
  - **Shape tool:** a tap changes only what it taps (`draftTap`), as the owner thinks of
    a stack of pieces rather than of the rules behind it: an extension piece goes away,
    and an empty spot gets a piece. Every empty spot next to the core is marked while
    Shape is selected: small gray glass boxes with white edges, unlit, so they show over
    white, over black and in shadow. While the halo marks some of them, the others are
    drawn fainter (`GHOST_DIM`), so the marked ones stand out; they can still be tapped. Nothing turns or swings: a tap only takes an
    extension piece away or puts one in.
  - **A wrong shape for a while:** as paint may be wrong, so may the shape. The line names
    what keeps it from being one the puzzle can have ("This core corner has only one
    extension, but it has to have two" or "has no extensions", "This core corner has three
    extensions, but it can have only two", "This core edge has no extensions, but it has to
    have one or two": one problem for each core piece, since each is fixed on its own; "Only three core edges have
    two extensions, but there must be four", "Five ... but there can be only four",
    "Only three centers have an extension center", "The two centers without an extension
    center must be opposite each other"). Each says what to tap (`shapeTaps`, `shapeHint`):
    the nearest shape the puzzle can have, by fewest taps, with the core corners' twists
    adding up to whole turns (so of a corner's two bare spots, the one that keeps them whole
    is the one to fill), and of the spots some such fewest taps change, those on the core
    pieces the problem names (or of its kind, when it names none), taking one away before
    putting one in, the halo on the core piece the problem names as well as on what the
    hint names ("this" always points at something marked; `WORDING.md`). A problem about one core
    corner or edge is fixed on that piece and nowhere else, so its hint says what to do
    plainly, with "probably" only for which of its spots, and only when the halo marks
    fewer than all the spots that could be ("Add an extension to this corner, probably
    here", "Remove an extension from this corner, probably the circled one": a corner with three
    extensions is hidden on every side, so its halo is on all three, and the one meant is
    circled as a whole piece, a ring standing at its middle, turned to the viewer, as big as
    the largest circle around its middle inside its outline on screen (`insetRadius`; the flat
    view rings each face of it that shows), "Add an extension to
    this edge in one of these spots", "Add two extensions to this corner, probably in these
    spots"); the count
    problems, where which piece to change is a guess, say "This extension should probably
    be removed" (the halo on it), "An
    extension should probably be added here" (the halo on the Shape tool's glass box in the
    empty spot, the control a tap fills it with; with another tool picked, the hint draws
    that one box itself, the same size: `hintGhosts`, `ghostBox`; the arrow, Show and the
    view's checks take the box for what is in that spot), or "One of these extensions ..." / "in
    one of these spots" when the taps tie; a core corner with none must get two ("Add two
    extensions to this corner"). With a
    color picked, a tap on what the hint says to tap (`Problem.taps`: a glass box, or an
    extension to take away) colors nothing: "To add or remove an extension, pick Shape
    first", and the Shape button pulses until Shape is picked or for 8 seconds (`shapeFirst`,
    `SHAPE_FLASH_MS`; a play-tester missed a one-second flash while reading the message). A halo marks a piece or a spot for one (3D); a
    ring marks a sticker (2D), so shape hints have no rings. In the shape messages an
    extension piece is "an extension", as in "This core corner has only one extension". One tap at a time; the next problem goes on from there. Over 200 simulated
    edits of 2 to 6 random taps followed hint by hint, every one reached a valid shape in at
    most 6 taps (49 before), never back to a shape seen before (240 times before), and "needs
    to be rotated" came up 12 times (171). A piece put in is a blank body meanwhile (drawn
    in the flat view too, with its stickers, as is every dashed outline). Once
    the shape is one the puzzle can have, real pieces take the blanks' places at once.
    The core corners' twists can still be wrong, as no turns leave them: "The core corners
    can't all be oriented as they are now. One of them needs to be rotated" (no halo: any
    of them may be the one).
  - **Paint stays on its spot**, not on a piece: what a tap turns (a core piece with
    the extension pieces on it) loses its paint. A piece that only comes or goes changes only its own spot
    and the faces it covers or bares: one put in takes, on each of its faces, the color of
    the face it covers behind it, seen from that side (a neighbor's), and one taken away
    leaves each of its colors on the face it bares behind it (`repaint`); a face with
    nothing behind it starts unpainted. Not between its face away from the core and the
    core piece's face behind it: the core's sticker there is white or yellow, which an
    extension piece never shows facing out, and its own is a side color, which a core
    piece never shows. Each keeps its own color, unseen while covered or empty, so a
    core face bared again shows the color it had, and a piece put back the color it had
    (the owner's choice, after the white and yellow carried out made a play-tester's edit
    unfixable). A sticker not painted yet (`UNPAINTED`) fits any color
    and is drawn as a dashed outline on the plastic, with no glow; the line counts
    them ("6 stickers have no color yet", with a halo on their pieces), and Done waits
    for them. Where a piece's stickers are follows from the shape around it alone
    (`draftColors`), so a sticker can be painted while the shape is still wrong. A core
    piece with more bare faces than its one sticker (a corner with one extension) has its
    sticker on the face the shape hint leaves bare, not one the hint's glass box covers
    (`hintedSpots`; it was drawn where the piece had it before the edit, under the box, and
    the owner couldn't color the face it would end up on); a tap with a color on one of its
    plastic bare faces moves the sticker there and colors it (`stickerChoice`,
    `Draft.faces`, kept in debug info). Until
    every center is painted, the center arrangement isn't checked.
  - **Painting:** pick a color, then tap stickers; a tap on a sticker that already shows the
    picked color clears it (no color yet). A painted sticker's glow takes the
    paint too. Each paint is refit to pieces
  (`fitColors` in `src/core/edit.ts`), and a line says "Valid", or "Not valid:" with what's
  wrong: no piece of that kind can have a color ("An X-face corner must be ...", or, on a
  piece with one sticker, about that sticker, circled, which Show turns to: "This core
  corner's sticker must be white or yellow, never blue"; a play-tester expected the
  sticker meant to be circled), two stickers of one color or opposite colors, a corner's colors going around it
  in mirrored order ("No piece has white, green, and red arranged this way", followed, where
  the counts can't say, by the trades of two of its stickers that make a real piece,
  `swapHint`: "Its white and red stickers should probably trade places"), more spots of a kind showing some colors than the puzzle has pieces for ("Three extension edges are green and orange, but there can be only two like that"; found among the spots whose stickers all have a color, since a spot still being colored fits many pieces and a group that takes one in can spread over most of a kind: a play-tester saw 13 X-face corners haloed, where two unfinished corners each needed the last red, white, and blue one; the halo marks every competing spot), or an outer
  piece turned against the X-Cube's outward-color rule (a sign of a sticker painted wrong; the
  physical cube can't do that). Outward-rule problems name only what the owner can check on
  the cube: "This piece's white sticker has the wrong color", or "This piece's circled
  white sticker ..." where another of its stickers is white too, always circled then (no
  extension piece's outward sticker is white or yellow; that needs no counting and says
  for certain which sticker is wrong, so it is told first, before any other problem, and
  other problems on that piece wait for it: a play-tester recolored the other sticker of
  an edge with yellow facing down through all six colors, told each time about the pair or
  a count; where the counts can't say what it should be, the hint names the side colors
  some piece could show there beside its other stickers, "Its yellow sticker must be
  green, blue, red, or orange" when that is all of them (`sideHint`); where none fits beside
  them, the white or yellow belongs on another side, and the hint offers the trades that make
  a real piece ("Its yellow and orange stickers should probably trade places. Or its yellow
  and blue stickers should", `swapHint`; a play-tester tried every color on the sticker), and
  where no trade fits either, another sticker is certainly wrong too, and the problem names
  the ones some fix recolors ("This piece's yellow sticker has the wrong color, and so does
  either its orange or blue sticker", `twoHint`; a sentence naming no sticker was no help,
  and spelling out each fix's colors, four sentences, was overwhelming); and circles the
  sticker, which Show turns to: the halo outlines the whole piece, and a play-tester
  saw only its uncolored other sticker), "No piece has green and red
  arranged this way. One of its stickers has the wrong color", or "Two X-face corners
  look the same, but the puzzle has only one like that. One of them has a sticker with the
  wrong color"; none of them says "outward" or which color points out, which the owner
  can't act on. Every problem that colors cause also says, where counting can tell, what a wrong spot should probably be (`missingColors`): once every sticker on the pieces of that kind has a color, the colors they show, piece by piece, must be exactly the puzzle's pieces of that kind, so a piece no spot shows is what a wrong one should be. The hint says which stickers to recolor to make a spot one of those pieces, turned as the puzzle's rules allow (`fitAt`). Every spot of the kind must be a different piece of the kind, so the likeliest fixes are those that recolor the fewest stickers over all those spots together (two stickers trading places counts as one change), found as a least-cost assignment of spots to pieces (`assignCost`); a fix for the problem's spot is offered only if some such assignment uses it, so one that suits the spot alone but leaves another spot without the piece it needs is not: "Its red sticker should probably be orange", "Its blue and orange stickers should probably trade places", "Its white sticker should probably be yellow, and the green sticker should be blue". Options for one sticker merge ("should maybe be white or yellow"); other options get a sentence each, starting "Or". The halo marks only the spots the hint's options are for (`Hint.slots`): a fix that works on one look-alike spot may not on another, and a play-tester sim that picked any haloed spot went in circles. With one such spot it is "Its ..."; with several, "On one of these, ..." or, where they differ, "On the one that is blue and red, ...". Stickers of one color can't be told apart by color, so when the hint is sure which one it means it is "its circled yellow sticker", and the Lab circles that sticker as Lost? marks the sticker it asks about: a ring in the halo's purple with a dark casing (white was a color the puzzle has), drawn over everything, in the 3D view only while the sticker faces the viewer (so it never shows through the puzzle) and on its face in the flat view (`Problem.marks`, `markRing`); else "one of its yellow stickers" (or "its yellow stickers should be white and blue, one each"). A piece with one sticker (a core piece or a center) gets its color named, plainly when the counts leave one ("This sticker should be white", "One of these should be green"), and no hint when they leave every color its kind can have, which the problem already says ("must be white or yellow"). With nothing missing, a spot's own colors are right and only a swap is offered. A hint stays short: at most two stickers to recolor, and at most two ways, or three when each recolors one sticker (`HINT_STICKERS`, `HINT_OPTIONS`, `HINT_ONE_STICKER_OPTIONS`); a fix past that is more a guess than help, and the problem goes without one. Centers count by kind, each color on exactly one center: of the colors the spot's kind can have (white or yellow on a core center, a side color on an extension center), the ones no center of that kind shows, narrowed, when one center is wrong, to the one opposite the color across from a haloed center; when several are, each needs a different one, so all are named ("Three of these should be green, blue, and orange, one each") if the counts leave exactly that many ("This core center's sticker must be white or yellow, never red. This sticker should be yellow"; a play-tester was once told blue, a color only an extension center has). "Probably": the counts give the fewest stickers to change, and more may be wrong. No hint while a sticker of that kind has no color yet. Each names the problem
  itself ("Red and orange can never be on the same piece"), not "a piece" (the halo
  marks it), and says what, not where: words for a spot proved unreliable (center colors move with
  slices, extensions leave their sides, left depends on the viewpoint), so the Lab points
  the spot out instead. Lists of three colors use the serial comma. The line shows one
  problem at a time; with several, tiny ‹ and › buttons step through them ("‹2/4›"), and the
  choice is kept across paints while that problem remains. The shown problem's
  pieces get a **halo** by themselves, in purple. In the 3D view it is an outline: a band
  5 CSS pixels wide on screen, just outside the part of the piece the view shows, off its
  stickers (a mask of the pixels where a haloed piece is the nearest thing drawn, and
  the band drawn over the view around it). A sticker drawn over a piece (a color it
  doesn't have, or the dashed outline of one with no color yet) counts as part of it, or
  the band would ring that sticker too, as a play-tester saw. It is as bold beside a piece flush with its
  neighbors or set back among them as beside one standing out: a rim in the space around
  the piece was only a hairline in the seams there. A piece hidden behind the puzzle
  has none: a play-tester found a glow drawn through the puzzle covered the piece he
  was painting in front. In every frame in which a haloed piece isn't turned well toward the
  viewer (no face at least 0.4 toward the viewer with its middle unblocked; `hiddenHalos`),
  a purple **arrow** in the scene points to it, even while other haloed pieces can be
  seen, drawn as one would on a whiteboard to say "look here" (`HALO_ARROW`): a lit tube that
  starts thin on the side facing the viewer, off to one side, runs around the puzzle just
  inside the edge of the view, then turns in and ends in a head pointing straight at those
  pieces. When zoomed, its projected path is kept inside the view and it remains tappable
  even where the path points toward the viewer. It thickens toward the head and lighter chevrons run along it toward the head,
  so the way to follow it is plain even when the head is behind the puzzle (drawn faintly
  there); it casts a shadow, which shows its depth. It is rebuilt as the view turns, so it
  always starts on the near side; it fades out once every haloed piece is turned well
  toward the viewer and back in when one isn't; a tap on it turns the view to the one
  Show turns to (`highlightView`), so the two agree, unless that view still leaves a haloed
  piece out of sight (a halo spread around the puzzle), when it turns to those instead. The
  Hide pill keeps off it. The halo, Show, Hide and the arrow are there whichever tool is
  selected, Shape included (the outline doesn't cover what to tap). A named piece enclosed on every side (a
  core edge with extension pieces on both sides, which nothing shows) is haloed through
  the extension pieces around it (`haloSlots`), which can be seen, turned to with Show
  and pointed at; a piece put in that is still a blank carries the halo, and is pointed at and shown, like any other (`drawnAt`). The arrow points at one hidden piece at a time, the one nearest to
  coming into view, and goes on to the next once that one is turned toward the viewer. On each flat-view face where the piece shows, the halo is a
  soft glow around it, hidden only by a haloed piece in front (so many halos don't pile
  up over each other's stickers). A halo appearing never moves the view. **Show**
  (or tapping the line) tumbles the 3D view to show those pieces' stickers best (the
  most unblocked, then each as squarely as possible, from the preset views and the
  directions between the stickers; weighed on a box for each spot, `boxFaceView`, since
  rays against the drawn pieces took over a second for a halo on many pieces), again each time it is tapped. For a shape problem about
  one core piece it looks at that piece from its own direction, tilted along an edge
  by about 20 degrees (`EDGE_TILT`; a corner's own view shows its three sides): straight
  at its sticker showed the spots on it edge-on, and a corner view from below crowded them
  with other glass boxes, where a play-tester liked a slight angle best. Of the tilts up to
  40 degrees (`coreViews`), it takes the one showing the most of the halo (`haloShare`: of
  points over each haloed piece and spot, those a ray from the camera reaches first, a
  glass box in front counting as covering; each filled spot and glass box taken as a box,
  which weighs a corner's 25 views in a few milliseconds, where the drawn pieces, about
  62,000 triangles, froze the page for most of a second), each degree from the aim costing 1% of it; then
  from above, then nearest the view now. For other shape problems it counts every face of
  the pieces and spots, and first takes the view showing faces on the most sides. **Hide** removes the
  halo until the shown problem names other pieces; while the halo shows, a **Hide** pill in
  the halo's color in the 3D view does the same, placed clear of the puzzle as drawn, just past
  its edge on the haloed pieces' side (above it if they are at the middle; a play-tester
  found it too much beside them, and the halo and the arrow already mark them), following
  the view and kept inside it. Done, available only when valid, makes the fitted position the start
  ("Edited"). **Valid means turns can reach it:** some position showing the paint can
  be reached by turning, and Done gives that position (X2 on the X-Cube, C2 on the 3x3x3).
  On the X-Cube, many positions show the same paint because look-alike core pieces can trade
  places and core double edges are never seen. Those choices absorb every swap and flip
  parity (the argument is at the top of `src/core/edit.ts`, and `test/edit.test.ts` samples it).
  So two outer pieces
  painted as each other are valid, and beyond the problems above the paint can be
  unreachable in only one way: the center colors arranged as no turns arrange them, either
  "Opposite centers must be red and orange, green and blue, or white and yellow" (halo on
  the centers that should be opposite) or "Wrong center color order"
  (halo on all six centers that show). Each has a hint (`centerHint`): a real puzzle's
  center colors are some rotation of solved's, with white and yellow on the two core centers
  that show, so the hint names the centers to change for the rotations that change fewest,
  each center by its color, which is its own ("The green and red centers should probably
  trade places", "The red center should probably be blue"), up to three ways, and the halo
  narrows to those centers.
  On the 3x3x3, the editor checks the center order first, with the same center hints.
  It then checks corner twists, edge flips, and whether two pieces are swapped. If the
  first fit fails the turn constraints, the editor tries other orientations of one
  center before reporting the problem. A center's spin is invisible, and changing it
  can make the fitted position reachable with the same colors. Twist, flip, and swap
  problems show without a halo because the colors alone cannot identify which piece
  was changed.
- **Step guide:** before **Start solving**, the Solve panel shows the questions supplied by
  the puzzle's method. The X-Cube asks for the **Order**. The 3x3x3 asks for the **First
  layer**, with **White** selected by default and **The color on top now** using the center
  facing up when the solve starts. The Axis Cube starts from the center on top and has
  no solve questions. The Lab keeps each puzzle's answers in the device's
  `localStorage`, using `xcube.guideMode` for the X-Cube and `xcube.solve.cube3.startFrom`
  for the 3x3x3. Debug info and the restart dump carry the answers and the original starting
  center of a layer solve. A copy without `solveAnswers` restores the solve with each
  question's default answer, including **White** for the 3x3x3's first layer.
  During a solve the questions are hidden. Select **Stop solving** to change an answer.
  The panel shows Next step, Step start and Show step, the step's line, and the
  **steps so far**, newest at the top, each with its turn count (tap one to go to its
  start, or its **Save…** to save it as an algorithm: that goes to the Algorithms panel with
  a suggested name, selected and focused, and its Save then saves the step's turns from
  where the step starts), under the counts ("3 / 17 steps, 18 / 183 total turns": the newest step's number of
  the steps the solver planned when it was loaded, and the turns so far of the turns those
  steps add up to; until the plan is done the totals read … and the counts say what is
  being planned, "Planning: Yellow core corners…", named by the last step planned, as the
  step's line reads "Step 2 of …"); the list is top-aligned, the newest step always at its top, and when a
  step is added the older ones slide down to make room; on phones the list scrolls between
  the step's line and Stop solving. Anything that
  sets a new start (Shuffle, Reset, Edit puzzle, a code, a saved position, an algorithm,
  clearing the turn list) asks "End the solve in progress?" first, and ends it; so does
  Stop solving itself (a play-tester tapped it by mistake and was thrown out of the solve),
  unless the solve is finished (below), when it ends without asking. In the
  playback strip, once a solve's turns have all played, ▶ gives way to a **Next step**
  button (two dots with an arrow from one to the other), which
  loads the next step; ▶ comes back with it. **Next
  step** asks the solver (`src/core/solve.ts`, "Solving method" above) for one step from
  the position shown, adds its turns at the current step, unplayed. The whole solve is
  planned at the first tap, a step at a time, in a Web Worker (`src/web/planner.ts`, the
  worker's script bundled into the page as a string; where no worker starts, on the page,
  a step per task), and a tap at a position the plan has loads its step at once; a tap
  anywhere else plans afresh from there (until the step loads, the button
  reads Working… and pulses, the line says "Working out the next step…", a second tap does
  nothing, and after 250 ms a message says so too; a turn made meanwhile drops it), and a line under the
  button gives "Step 2 of 9 —" (no "(done)" once played: the step list's ✓ says that; counted from when the guide was started; a step taken
  from anywhere but the end of the one before starts the count again), the stage and the goal,
  then on its own line "Turns:" with the turns as the solver writes them (`[setup: cycle]`; a named algorithm with its repeats grouped, as it is memorized: `R U' (R U)2 R U' R' U' R2`, `formatGrouped`). Until the step has
  been played through, its colors picture what its turns do (`stepColors`): the pieces it applies to that it moves or
  turns keep their colors (with the extension pieces moving with them as a unit), every other piece it moves or turns is
  darker gray (left for later steps), and every piece it leaves as it was is gray, even one it applies to that is not yet
  where it belongs (stickers and flat-view tiles; one gray for every color at each
  level, so a gray white can't be taken for a white). In a layer step that places edges or corners, the centers they are placed against keep their colors too, though they don't move: on the 3x3x3 the centers around their spots, whose colors they match; on the Axis Cube only the center the step's goal names, in the layer being solved (the side centers have nothing to do with the step, and colored, the owner took them for part of it). **Full color**, a small switch beside
  the counts and kept on the device, turns the grays off: every piece keeps its colors
  and its glow, for someone who wants to match the screen to the puzzle in hand
  rather than see what a step is for; the paths stay.
  **What the paths are for** (the owner's rule): a step's paths and flying pieces give a
  mental image of what the step does to the puzzle as a whole: "it cycles these three
  pieces like this", "it flips this piece around", "it makes a simple turn about this
  face". A clear, simple image is the goal. Keeping a path clear of other pieces helps
  that image, but it isn't the goal: where clearance and a simple image conflict, the simple
  image wins. So a piece one turn moves follows a plain circle about the turn's axis even
  where it passes behind other pieces. Don't add rules that make a path avoid pieces at
  the cost of that image (earlier sessions did, more than once, and the owner had to ask
  for the plain circle again each time).
  Before the step's first turn, **paths** in the 3D view
  show where each piece it moves will go and how it will be turned: a path follows one of
  the piece's stickers, in that sticker's color with a dark casing, leaving the sticker and
  coming onto the same piece face in its new pose within 45 degrees of that face's
  normal. Paths, flying pieces, grays and the probe use the sticker's face on the piece. A
  piece that ends up solved has a full path and a ring where its sticker lands;
  one only passing through has a dashed path. **Sticker or piece** (the owner's rule): a path
  follows a sticker where a sticker matters, and the piece where only its place does. Where
  the step names a color to follow, or the piece lands solved (one sticker's path and ring
  then fix the whole piece), it follows a sticker. A piece the step only moves aside or
  passes through (dashed, no color named) follows the piece instead (`pieceOutward`): a
  neutral dashed path from its outward point, where a line from its middle along the mean
  of its stickers' facings leaves it (an edge's ridge between its stickers, a corner's tip),
  with no end mark. Drawn in one of its sticker colors, it said that sticker mattered, and
  which sticker it took changed with as little as the circle's lift (the owner saw an
  Axis Cube edge's path go purple, yellow, purple as the lift slid). In a shape or core step, which solves no
  piece, each piece it applies to that moves or turns has a plain path (no ring), read
  from where it ends. Shape and core steps have only inner turns, which carry each core
  corner, single edge and double edge rigidly with the extension pieces against it (two,
  one and two; `attached`), so each moves as a unit: those pieces keep their colors and
  fly with it. A corner's or single edge's path may follow any sticker of its unit, its
  own or one of the extension pieces' against it (where the step names a color to follow,
  as a white layer step does, only a sticker of that color, if the unit shows one), so a
  top-layer edge whose own sticker faces into a notch can follow the sticker on top of the
  extension above it, straight up and over (the owner's idea). A core double edge
  has no sticker and is never seen, so its unit's path follows a sticker of one of the
  others, by the same rule, in that sticker's color: the only gray arrows are a parity
  step's. A piece that stays in its spot and only turns
  gets no path, which would show a move that isn't there (`twistPath`): a hairline stem
  runs straight out of its outermost corner or edge along the axis it turns about (always
  clear: nothing is beyond it), and on the stem's end a white disc, outlined dark, has the
  share of a whole turn it turns filled in the page's highlight blue, with a blue arrow
  just outside the rim from one end of that share to the other, the way it turns (a half
  turn the way the step's turn makes it, `U2` as `U` twice, as the arcs do). Its
  flying piece (with its unit) rises along the stem to just past the disc, turns there
  the same way the disc shows, and drops back in, each of the three eased at both ends.
  A path goes
  around the puzzle's piece shapes (`route`). A piece whose move through the step is one quarter or half
  turn about the x, y or z axis (however many turns the step makes) has its path along
  that turn instead, as a hand turning its layer moves it: an arc about the axis, in its
  layer. The arc is a plain circle about the axis, whatever is around it (the
  owner's "think of their movement like this"): it leaves the sticker square to the turn's
  axis (`circleLift`; a tipped Axis Cube sticker's own facing bent it toward the next
  layer first, which the owner saw as no plain circle), so the whole circle stays in one
  plane across the axis, in its layer, and it rounds
  into the circle along a quarter circle as wide as its lift (0.4 of a piece; lower, a
  long path's bend jumped more than 50 degrees between one stride of its flying piece and
  the next), and comes onto the new face the same way; where it passes behind pieces it
  is drawn faintly (`singleTurnSpins` finds these moves). A half turn goes the way the step's
  first turn that moves the piece goes (in `D F U2`, a top piece goes the way `U2` turns,
  not `D`). Its flying piece
  turns only the way the layer turns, never back (a sticker tipped toward the axis, as the
  Axis Cube's are, first moves back around it as it rises). Any other path starts as an arc well outside the
  puzzle (the short way around; for opposite sides, also by way of each of the six
  directions) and is pulled tight like an elastic band: each point moves toward the
  middle of its neighbors and back out of whatever it is pulled into, keeping a margin
  from every piece, so the path is straight where nothing is near and rounded where it
  bends around a piece. Near its ends it stays inside a 45 degree cone around straight
  out of the sticker and straight onto the new face. It is then let spring like a stiff rod, which spreads each bend
  over about a piece's width and keeps it convex (away from its ends it never bows in
  toward the puzzle). No sticker is ever covered, so the start is clear; the spot the
  new face looks into may be filled until the step takes that piece away, so that one
  piece doesn't count (the path is drawn faintly through it). Of the routes, the one
  costing least is taken: the length of it inside the puzzle costs most, then its length,
  how much it turns, and how far it leaves the room the 3D view shows (a sphere around
  the puzzle, whatever the view's angle). Paths stay attached to their stickers when
  zoomed and portions outside the canvas are clipped. A route may leave that room by up to 0.4 of a
  piece, to round a piece near the edge of the view without a tight bend. A flying copy moves by distance along its path, so
  its speed is even (eased at the ends). It turns the way its path goes: the followed
  sticker faces out of its face at the start, away from the puzzle's center along the
  way (leaning out only within the plane of its turn, so whatever faces along the turn's
  axis keeps facing that way), and out of its new face at the end (a sticker facing the same way at both ends
  keeps facing that way), and any spin about that sticker still needed
  is spread evenly along the path. A copy on a path along one turn of its layer instead
  turns by that turn, as far around the axis as the path has gone (`spinTurns`): spread as
  a spin, a half turn with the followed sticker facing along the axis went whichever way
  was nearer, and the owner saw a copy spin against its path. The sticker
  followed is the one whose route costs least, so a hop to a neighboring spot stays a
  short hop and the sticker facing the way the piece goes is preferred to one whose
  path would turn back on itself; one on the faces the Home view shows is favored a little. Each loop:
  a full-size copy of each piece (a **flying piece**, made like the
  puzzle's own: the same rounded plastic and stickers, lit by the same room and key light,
  casting and taking shadows, its pieces hiding each other as solid ones do) flies along its path, turning as the piece will turn (it leaves showing its
  stickers as they are and arrives showing them as they will be), and after a short gap
  the loop starts again; none of this moves
  where the device asks for reduced motion. The loop shows the step's result on the
  puzzle itself (**landing in place**, `LANDED_LOOP`, the owner's choice): each copy lands in
  its spot, the piece there having faded out while the copies were still in flight (from
  0.4 of the way until the last 450 ms; whatever moves that piece: only in a cycle has it
  already left); the result holds a moment, then the puzzle fades back to where the step starts.
  A fading piece is drawn by a stand-in, a full-size copy of it as drawn, while the piece
  itself is left out of the 3D view (`landingFades`); the flat view keeps it. A piece that
  turns in place lands in its own spot. Each copy is full size the whole way (the owner's
  choice; small copies growing as they landed were tried first): at the start of each loop the pieces
  it moves are taken away at once and the copy is there in their place, its middle kept
  where the followed sticker's path puts it, corrected evenly along the way so it starts
  and ends exactly in its spots; a piece one turn moves instead turns with its layer as one
  rigid piece, lifted off as its path is, so its middle goes around a plain circle
  (following the sticker, a tipped Axis Cube sticker's lift moved the middle off it).
  **The path runs inside the flying piece** (`GUIDE_PATHS.arrowDepth`, 0.2; a piece rises `circleLift`, 0.4, on its plain circle): run along its outer face, a
  path read as drawn over the piece whatever the lift, and the owner found the two hard to
  place in depth. On a circle the piece rises the depth more than its path (each point keeps
  `lift` for the path and `copyLift` for the piece; a path lowered instead rose too little
  to round into its circle); on any other path the piece rides the depth farther out than its sticker's path, along that
  sticker's facing, easing in and out over the first and last fifth of the way, so both
  start and end exactly on the sticker as before. Where the piece is in front of the path,
  the path is drawn faintly. A landed copy is a flying piece, not a piece of
  the puzzle: it keeps its colors whatever the step's grays, and has no glow. Only the pieces the step applies to have
  glow. The ⓘ beside the 3D view explains how to read the paths.
  Where the puzzle is in the way, a path and its flying copy are drawn faintly (a second
  drawing that passes only behind what is already drawn, without the path's dark
  casing), so a path on the far side can't be taken for one on the near side. A path is
  drawn after the flying copies, so it is faint where a copy is in front of it too.
  **Show** turns the 3D view to where the paths begin and end (as the editor's Show
  does for a problem). A parity step, which turns whole layers, has one neutral arrow for each turn instead:
  an arc around the outside of the layer, where a finger would swipe to turn it, as far
  around as the turn goes (`layerArrow`). **Order** switches between the solver's modes, "Corners,
  then edges" and "Top to bottom", and is kept on the device. A hold step and a regrip step
  gray nothing and have nothing for Show to show: they only turn the whole puzzle, by the
  center colors. The guide calls both **Regrip**; a hold step names the center that is up
  now ("now blue is up"). A regrip step may flip the puzzle over (`x2`); the Hold line then
  says yellow is up. Stages are named by color, not place ("Yellow core edges", "White
  corners"), since the puzzle may be held either way up.
  **A finished solve** (`solveFinished`: its turns have all played and left the puzzle solved
  and held as the solver wants it) says so: a green card in the Solve panel, in the place of
  the step's line and Stop solving, reads "Solved! 14 steps, 108 turns, 6 min 20 s" (the time
  from the first Next step to the last turn, kept in debug info as `solveStartedAt`; left out
  for a solve restored from before it was kept; the steps and turns are the solve's own, from where its first step starts, `solveFrom`, since Done leaves an earlier solve's steps in the turn list) with one button, **Done**, which ends the
  solve as Stop solving does. The solve stays until then, so its steps can be gone back
  through: a turn back takes the card away and the turn made again brings it back, with the
  same numbers. The big button reads **✓ Solved**, in green, and a tap on it shows the Solve
  panel. Once a solve, as its last turn lands, the whole puzzle makes one slow turn about the
  screen's vertical axis (3.2 s, `celebrate`) under a burst of confetti in the puzzle's own
  colors, on a canvas of its own over the page that takes no taps; neither plays where the
  device asks for reduced motion (the owner: something should happen when a solve is done,
  rather than a grayed Next step and an "End the solve?" question for whatever came next).
  **Big buttons:** during a solve a row of them sits under the playback strip
  (`updateSolveBar`), for following a step a turn at a time on a puzzle in hand: ◀₁ backs
  up one turn, and the wide one makes the next turn, written large on it ("▶₁ R'"), and
  waits, so a puzzle that jams never falls behind (play-testers fell behind a step playing
  on its own, not having found ▶₁). While turns play it reads Pause (as a tap on the 3D view
  does) and while paused Go on; once the turns have all played it loads the next step, or reads Solved once there is none.
  Held while it would make the next turn (as long as a turn button takes to flip, `LONG_PRESS_MS`),
  it flips to **Play step**, darker as a key held down, and a release over it plays the rest of the
  step's turns at once (`bindBigNext`; the owner's wish, for a step one wants to see whole, on a phone
  above all); sliding off first does nothing. Hidden outside a solve, during Lost? and while editing. On a wide screen (an iPad) they
  sit straight under the 3D view, as wide as it, and larger (`placeSolveBar`): as near the
  puzzle as they can be without covering it (over the view they would hide the step's paths).
  Each step the guide has loaded stays in the turn list in a rounded box behind a tag
  ("3. Corners"), the shown step's box outlined, a cycle step's setup turns underlined, their
  undoing underlined in italics, and a regrip ringed (the solver's `parts`); tapping a tag, or **Step start**, shows
  that step again at the position it begins from. At the step's start that button reads
  **Play step** and plays the step's turns (only its own, if later steps follow).
  **Stop** drops the step, its grays and its line and leaves
  the turn list alone; Next step starts again from the position shown. Playing the step returns the colors and the line reads "(done)". Any change that
  takes the step's turns out of the turn list (a turn by hand, Clear, Edit) drops the step,
  its grays and its line; so does Edit puzzle. Going to another panel keeps the step. With
  no step, the line says what Next step does (drawn by CSS, so it isn't in the line's text).
- **Lost?** (`#lost`, the fourth button of the Solve panel's row during a solve) helps
  someone following a step on any puzzle whose puzzle no longer matches the screen
  (a play-tester read a turn's ' wrong and couldn't get back). It asks about their puzzle
  instead of having them repaint it (`src/core/lost.ts`). It first asks which turn of the
  step shown (or the newest step) they made last, one button a turn, the last one
  highlighted (not asked for a step of one turn), and **I don't know** under them, which
  takes any turn of the step as the last (sampled: found every time, 6.5 questions on
  average and 10 at most against 5.3 and 9 with the turn named, 12 cases; about 0.25 s to
  build). The person may misremember it, so the
  candidates (`endCandidates`) are what one slip in the turns up to that one, or up to a
  turn or two either side of it, gives, and no slip up to any turn of the step; the slip
  anywhere in the step and in every step back to back before it, as far back as the solve
  goes: a turn made by another amount, left out, made twice,
  as the other layer's turn (r for R, and the reverse), or as another face's inner turn by
  the same amount (L for R). The moves in the definition determine which slips are possible.
  On the Axis Cube this includes a turn on another face and has no outer-layer replacement.
  A refused turn is left out, as the person couldn't make it either. No slip at all is a
  candidate too, and candidates that look alike are one. Sampled with slips 1 to 5 turns before the last, over 6 to 12 steps, the
  right one is found every time in 5.2 questions on average and 6 at most (12 cases),
  besides the centers; 941 candidates for 20 steps take under 0.1 s. With the last turn
  really up to two either side of the one named, 5.3 on average and 9 at most (12 cases);
  a slip's words then also say which turn was made last. It asks which center is on top
  and which faces the person, using the names from the Hold line, and rotates every
  candidate and the puzzle shown so those centers are there. The Axis Cube names both
  colors of each center. After both names, it asks how the top center sits and then
  how the front center sits, showing all four legal orientations in color. Each answer
  narrows the candidates and colors that center on the puzzle in the selected orientation.
  Earlier saved interviews replay with their original questions.
  Then it asks, one at a time, the question whose answers split the candidates left most evenly (then the spot easiest to
  look at: top, front and right before bottom and back), each saying where to look on the
  puzzle as the person holds it, by the side and its center, with no colon (`lostQuestionWords`:
  "Look at your puzzle, not the screen. Over on the right side, the one with a red center,
  what color is the sticker shown in the ring?"; the centers' colors are the same in every
  candidate held that way; a play-tester lost track of which way was up as the view turned
  to each spot, so the view also turns there as slowly as the slowest turn,
  `LOST_VIEW_MS_PER_QUARTER`, 1600 ms a quarter turn): the color in a ring on one face
  (answers: the colors some candidate shows there, "No sticker", **No piece here** where
  the spot can be empty, which is an extension spot and never a core one (`canBeEmpty`),
  and **None of these**). The question names a spot and the piece's face in that spot.
  Its held normal matches the corresponding face across candidate positions. For a tilted
  sticker, the nearest mechanism axis supplies the ease cost. Equal components use
  direction order (right, left, up, down, front, back). The Axis Cube's questions tell
  where the ring or halo sits relative to the closest visible center still shown in color,
  for example below the blue and yellow center. If the view has no colored center, the
  ring or halo alone points to the piece. The words follow the view when it
  settles after a drag or a view change. The ring
  fits the sticker's polygon. If another piece hides the sticker in the first view,
  Lost? uses the placement editor's visibility check to find a clearer angle.
  If candidates show different shapes at a tilted sticker's spot, Lost? compares the
  whole piece there, even when a face points the same way in those shapes. The halo
  marks the piece, and the pictures follow the view, like the placement editor's
  thumbnails. When the marked piece is a center, the question names its two colors,
  the halo carries two color swatches while the orientation is unclear, and each picture
  shows its stickers in color. The center itself gains both colors once its shape answer
  establishes its orientation.
  **Neither one** is offered with two choices on tilted faces or in shape questions.
  A tilted sticker's color question also offers **Different shape**. It shows the
  candidate shapes for that spot, or offers **Edit puzzle** if every candidate shows
  the same shape. Older saved answers replay with the question rules that recorded them
  and use the new answer option for the question still waiting. Every Axis Cube spot
  holds a piece, so **No piece here** and questions about empty spots are only offered
  where the definition supplies extension spots.
  "Is there a piece here?" marks an extension spot with the halo's outline around the
  piece there or around a glass box in the spot when it is empty (the Shape tool's,
  1.4 times as large, `LOST_GHOST_SCALE`), hidden where the puzzle is in front of it (a box
  drawn over everything confused a play-tester where it marked a piece already there). Meanwhile
  the puzzle shown starts where the step should leave it, all gray (matte, as the step guide's
  grays are: the stickers' film made a gray seen face-on look white; so it can't be read for
  theirs) except what the person has told: the two centers in the colors named, and each
  sticker answered in its color, keyed by piece and face so it keeps its color as the view
  turns (`lostKnown`). **Undo** goes back one answer in the interview, restoring
  its question, candidates, colors and view. It also works from an interview restored
  from debug info. After the front center's orientation is known, nearby questions win
  when they leave at most a tenth of the candidates more than the best split would.
  Distance counts both the spot and how far around the puzzle the person must look.
  The turn list, the tabs, and the other panels' controls are set aside. On wide
  screens the disclosure headings still collapse those panels. Swipes on the puzzle
  tumble the view instead of turning. Sampled over 476 steps (two steps' slips), the
  right position is found every time, after 3.3 questions about spots on average and 6
  at most, besides the two about centers. In the shared unit samples, the Axis Cube found
  every position. Spot questions averaged 3.3 and reached 6 in 36 two-step interviews.
  They averaged 4.5 and reached 5 in 12 interviews over 6 to 12 steps, and averaged 5.0
  and reached 7 in 12 interviews with the last turn misremembered. Found, it shows that
  position in full color,
  says what the slip was ("Turn 4 of step 5, R', was made as R.") and asks whether their
  puzzle looks like this. **Yes**: the turn list takes the turns they made (and the
  regrip to how they hold it), then a **Back on track** step (stage `recover`, numbered
  as the step it goes back to, graying nothing, with no paths) that undoes them, back to
  where the step the slip was in began; Next step after it gives that step again with
  the same number. When there is nothing to undo (a step's only turn left out), no step
  is loaded: the message says so, and Next step gives the step again (an empty step in the
  turn list froze the page). With no slip, nothing is undone: held as the screen is, the turn list
  stays and the position goes to the turn they made last ("Your puzzle is where turn 6
  of step 10 leaves it"). **No**, No piece here or None of these:
  it **gives up** and says so, in the first person, as Lost? speaks to the person ("I can't
  find how your puzzle got this way", why, and what to do), with **Edit puzzle** (not "color": the editor changes the shape too), which opens Edit
  puzzle, starting from the position found nearest, while the solve stays (no "End the
  solve?"; `lostEdit`). There Done reads **Continue search** and Cancel **Cancel edit**; Continue search looks
  again from the puzzle edited, now known exactly, with every last turn from six before
  the one named to the end of the turns: a way Lost? knows that gives it loads
  the Back on track step as Yes does; with none, the message says so and the solve starts
  again from it. **Cancel** there, as in the interview, puts the turn list, the steps and
  the shown step back as they were. Each candidate's answers come from the model, so None
  of these means a slip it doesn't list (two slips, for one). Starting Lost? drops a
  question still waiting ("End the solve in progress?"), and Edit puzzle ends an
  interview: answered under one, it left the editor gray.
  **Two stacked mistakes:** asked from a Back on track step (a slip, then another while
  putting it right), the candidates also take two slips in that step's last 14 turns up to
  the one named (`twoSlipCandidates`, `LOST_TWO_SLIP_TURNS`; about 1,700 candidates, 0.1 s;
  sampled, found every time in 7.1 questions on average and 9 at most, 12 cases), or with
  **I don't know**, up to each turn of that step as the one they stopped at, both slips
  within the 6 turns before it (`LOST_TWO_SLIP_UNKNOWN`; a 29-turn step gives about 9,500
  candidates in 0.4 s, where 14 turns gave 44,000 in 2.2 s), and the
  words name both ("Two turns went another way: turn 26 of step 1, F', was made as F, and
  turn 28, R', was left out."). Continue search, knowing the puzzle exactly, tries two slips
  anywhere in the step asked from, stopping after any of its turns, once one slip finds
  nothing: it stops at the first that looks like the puzzle edited, held any way
  (`twoSlips`, `findAsHeld`, which compares the colors facing away on the extension spots
  before the whole look when the definition supplies extension spots; otherwise it
  compares the whole look). In the sampled Axis Cube Back on track steps, 12 interviews
  found every position after 6.3 spot questions on average and 7 at most. Starting a
  search, changing the last turn, matching the hold, continuing from the editor, and
  replaying a saved interview let a frame paint before the search. **Looking for your puzzle…** appears after
  250 ms if the search is still running. Elsewhere the interview takes one mistake,
  which keeps it short.
- **Hold line:** under the view buttons, "Hold: white up, blue front, orange right": the
  center colors up, toward you and on your right as they are now (slice turns move the side
  centers). Tell the owner how to hold the cube from it, never from the solved colors.
  The Axis Cube names both colors of each center, as in "Hold: purple and white up,
  green and white front, green and purple right". These names can wrap on narrow screens.
- **Notation help:** the Turn panel's ⓘ, beside its heading, opens a panel over the turn
  buttons with how turns are written on the puzzle shown (`notationHelp`), and which of it
  is the WCA's standard notation and which isn't.
- **Turn field:** in the Turn panel, under the turn buttons. Load adds the typed turns at
  the current step (replacing any after it) and empties the field, so the turn list is the
  one record of the turns. Edit puts the whole turn list in the field and Load reads Update:
  it replaces the list, keeping the position where the old and new lists agree; Cancel
  leaves the list as it was.
- **Algorithms list:** the Algorithms panel. Load makes an algorithm's position
  the start, with its turns loaded and unplayed; Save keeps the turn list with the
  current start position; ✕ deletes (after Delete or Keep). Kept like saved states: the shared
  database's `algorithms` collection (`name`, `alg`, `code` for the start position, `note`,
  `savedAt`, `source`), seeded by Claude from the known algorithms, or this device, where it
  starts as them. The known algorithms (`src/core/algorithms.ts`) are each checked from their
  position by `test/algorithms.test.ts` and described in `ALGORITHMS.md`.
- **Saved states:** stored in the artifact's shared database, collection `states`, with
  fields `name`, `code` (a state code), `note`, `savedAt`, `source` (`page` or `claude`).

- **Probe:** `window.xcubeProbe` (end of `src/web/main.ts`) tells the browser tests what
  is drawn where: the screen position of a sticker's center, and, for a point of the 3D
  view or a cell of the flat view, the slot, face and color drawn there (the slot and face
  from the piece's mesh, so a misdrawn piece shows up), and the stickers the model
  turns toward the camera that are not drawn, and how strong one piece's glow is at
  a point in either view. It draws into its own offscreen buffer (an
  ID pass and a plain-color pass), so the views don't change. The light it reads for
  the `shading:` tests (`drawnLight`, `drawnLightAt`) is drawn into floats, before tone
  mapping and exposure (a render target gets neither; only the screen does), so the
  tests measure the shading itself and light past full reads as it is: drawn into bytes,
  the brightest part of a white sticker clipped to 255 where the screen showed a gradient. Its fault methods misdraw
  pieces on purpose, so a test can check that the drawing checks catch them. It also
  reports what the effect switches control, how far the shading computed during a turn
  is, at its start, from the shading at rest, and whether one sticker's glow along an edge is drawn right now.
  Gestures read event timestamps, not handler time, so a slow frame can't change what a
  gesture means.

Tried and removed: screen-space ambient occlusion (SAO, then GTAO). Both showed artifacts
on this scene.

## Working conventions

These apply to every agent (Claude Code, Codex, or another), and most are adapted from
`ahernsean/wordle`.

### Respond to what's being asked

- A question ("what do you think", "what should I do", "how would I") gets an answer in
  words, not code. Stop there and wait for a decision.
- A bug report is not by itself permission to edit. Diagnose and propose a fix first,
  unless the wording already asks for the fix.
- An explicit request for a change is permission to make it. In a cloud session the owner
  can't see the container, so a change is done only when it is pushed to a pull request.

### Look at the repository before you start

Run `git status` and `git branch --show-current` first. Another agent may be working in the
same checkout. If the branch isn't `main`, the tree has changes you didn't make, or
`git log origin/main..HEAD` lists commits that aren't yours, work in your own worktree
(`git worktree add -b <branch> <path> origin/main`) instead of on top of theirs.

### Ask first, always

Never do any of these without an explicit instruction from the owner:

- merge a pull request ("CI is green" or "looks good" is not an instruction to merge);
- delete a branch;
- rewrite history (rebase, amend) or force push;
- commit to `main`. Work goes on a branch with a pull request for the owner to merge, with
  no exceptions.

### Commits and checks

- One commit per change, so the owner can back out any single step.
- Write or extend a test for every new or changed behavior.
- Name every test `<topic>: <what it checks>`, with a short lowercase topic shared by the
  tests of one area (`edit:`, `notation:`, `playback:`), so `--test-name-pattern="^topic:"`
  selects that area.
- **Test locally only what you changed; let CI test the rest.** The full browser run takes
  8 to 11 minutes per engine on one machine (CI splits it over five), which stalls
  iterating with the owner. So:
  - Before committing, run `npx tsc --noEmit` (fast) and only the tests that cover the code
    you changed: one unit test file (`node --test test/edit.test.ts`), or one test by name
    (`node --test --test-name-pattern="^edit:" test/*.test.ts`). For a Lab change, build
    (`node scripts/build-web.ts`) and run the browser tests of the area you changed
    (`node --test --test-name-pattern="^playback:" scripts/browser-tests.mjs`, with
    `BROWSER=webkit` for WebKit), or check a behavior they don't cover yet with a short
    Playwright script in your scratch space, at phone width (390 px) where layout is involved.
  - Don't run the full `npm test` or `scripts/browser-tests.mjs` locally as a matter of
    course, and never for code you didn't change, or after a merge from `main` with no
    conflicts. Push, and let CI run everything.
  - Use CI as your test runner: after pushing, read the check results (the GitHub tools give
    the check runs and job logs) and fix what fails. Reproduce a CI failure locally with the
    narrowest run that shows it, then show that same run passing.
  - A push to a pull request cancels CI still running on its previous commit; that run's
    `all checks` is then skipped (it runs only if the run wasn't cancelled), not failed.
    A replaced run is part of the normal process, not a failure. When
    a check result or any other CI notice is for a commit that is no longer the pull
    request's head, say nothing about it to the owner: no report, no "nothing to act on",
    no mention in a later summary. Check which commit it is for, and if it is superseded,
    end the turn without comment. Only results on the current head are worth a message.
- CI (`.github/workflows/ci.yml`) runs the unit tests, the typecheck, and the build and
  browser tests in Chromium and WebKit, each as its own check, all on Node 24 (the version
  `package.json` requires). Keep it green. It reports coverage (unit tests, and browser
  tests in Chromium) on each run's summary page; no minimum is enforced. When you add
  a Lab behavior, test it in `scripts/browser-tests.mjs`, through the probe if it draws.
  Each browser test (`labTest`) opens the Lab in its own browser context, so it must set
  up everything it needs itself and can run alone. It runs with the device asking for
  reduced motion, so turns and the view turning take no time; a test that checks something
  while it moves (a turn part-way, a flying piece, a pause) passes `motion: true`. CI spreads
  each engine's tests over five runners (`SHARD=i/n` runs the ith of n shares, about equal
  in time by `scripts/browser-test-times.json`; refresh it from CI logs with
  `scripts/browser-test-times.mjs` when the shards' times drift apart), and joins the Chromium shards' coverage (`scripts/merge-browser-coverage.mjs`). The `all checks` job is the
  one a branch rule on `main` requires; renaming it means changing the rule.
- **Publish the Lab early.** When your work includes publishing the Lab, publish as soon
  as the change builds and its focused check passes. Don't wait for a commit, a pull
  request or CI: the owner tries changes in the Lab before they are shared with others,
  and rapid feedback is the point. If CI then fails, fix it and publish again. This says
  when to publish, not that every change must be published: if the owner has said to hold
  off (for example while another agent is publishing), wait until they say go.
- Library versions must be at least two weeks old.

### Safari is the main browser

The owner uses the Lab mostly on an iPhone and iPad, where every browser is WebKit. A run
that covers only Chromium has not tested the main engine; CI's WebKit check covers it on
every push. Run WebKit locally only to reproduce a WebKit failure or to check a change
that touches something engines differ on (layout, gestures, WebGL): install it with
`npx playwright install --with-deps webkit`, then point your focused check at `webkit`.

In a container without a GPU, Mesa's EGL and llvmpipe must be installed before you run
the browser tests, as CI installs them: without them Chromium quietly draws with
SwiftShader, and every test runs about ten times slower. In Claude Code cloud sessions
`.claude/hooks/session-start.sh` installs them at the start of each session. Any other
agent installs them when its container is created:
`apt-get install -y --no-install-recommends libegl1 libegl-mesa0 libgl1-mesa-dri`.
Run Chromium tests with `EXPECT_RENDERER=llvmpipe`, so the startup test fails if Chromium
fell back anyway.

### A screenshot is not evidence about width

A full-page screenshot is as wide as the page, so a page that scrolls sideways looks fine
in it. Measure instead: `document.documentElement.scrollWidth` must not exceed
`clientWidth` at 390 px. The browser tests check this.

### Comments

Describe what the code is and its non-obvious rules, not how it got that way ("was renamed
from", "replaces the old"). Don't restate what the names already say, and don't refer to
context a cold reader doesn't have.

### Pull requests

- Open every pull request as a **draft**, and leave it a draft until the owner says it is
  ready. Only then mark it ready for review (which also starts the Codex review).
- The description has a **Summary** section only, describing what changed and why.
- Keep the title and description current with every push; never leave them describing
  only some of the commits.
- When the environment supports GitHub event subscriptions, subscribe to pull request
  activity and use those events to follow reviews and CI. Subscribe to each pull request's
  GitHub notifications when available.
- Respond directly in each pull request comment thread when considering its feedback.
  Explain the fix or the evidence behind a different conclusion. Mark a thread resolved
  once its feedback has been addressed, and handle CI failures.
- Codex and Claude may both review pull requests. Treat a review finding as a claim to
  check: reproduce it, then fix it with a test or reply with the evidence that it's wrong.

## Skills

Skills live in `.agents/skills`; `.claude/skills` is a symlink to it.
