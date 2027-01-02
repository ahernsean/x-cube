---
name: solver
description: How the X-Cube's solving method works, with its stages, modes (corners then edges, top to bottom), regrips, ease weights and the owner's turn priorities, seeing the pieces, the commutator cycles and parity. Use before changing src/core/solve*.ts or explaining why a solve step chose its turns.
---

## Algorithms

`ALGORITHMS.md` collects algorithms found or verified with the engine, each with the
situation it solves, how to recognize it, and the test that checks it; `src/core/algorithms.ts`
lists them in the Lab, each with an example position. The `add-algorithm` skill says how to
add one.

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

**Twist Cube.** The same layer method starts with white. Its white and yellow centers
look the same however they turn, and a side edge's flip in place does not show. Stage
goals use `orientedAppearance` so those unseen turns do not get steps of their own.
The first white edges line up with the side centers, as on the 3x3x3; the four side
centers use the center algorithms, with the unseen white or yellow center allowed to
balance a lone visible quarter turn. A last-layer edge that looks flipped alone can
be corrected using an unseen middle-edge flip. Center algorithms regrip around the
vertical axis to reach each side, and `planLessons` gives those regrips as separate
steps. The center route table is built for the visible goals only when needed.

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
