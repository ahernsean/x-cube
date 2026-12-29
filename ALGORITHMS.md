# X-Cube algorithms

Algorithms found or verified with this project's engine. Notation and terms are in
`README.md`. Hold: white up, and the front is whichever side the Lab's hold line names for
the position. On a solved puzzle that is green, but slice turns (M, E, S) move the side
centers, so on a scrambled puzzle it can be another color. Every entry here is checked by a
test in `test/puzzle.test.ts` or `test/algorithms.test.ts`.

## Shape stage: one flipped single edge

**Situation.** Everything is back in the X shape except one core single edge, which is
flipped: its white or yellow sticker faces sideways. On the cube you see one piece
standing up above the top (or below the bottom) layer, and the extension next to it is
missing a piece (for example "f 8/9"), so that outer turn refuses.

**Why it happens.** On a 3x3x3, edges can only be flipped in pairs. The second flipped
edge is one of the four hidden core double edges. A double edge has outer pieces on both
of its faces, so flipping it doesn't change the shape and you can't see it. It looks like
a lone flip.

**Fix.** Flip the single edge together with a hidden double edge. Only the shape needs to
come out right (colors and positions are solved later), so the algorithm can be much
shorter than a 3x3x3 two-edge flip.

1. Hold the cube so the flipped edge is at **top front (UF)**. Use U turns or turn the whole
   cube about its vertical axis; if the flipped edge is in the bottom layer, turn the cube
   upside down (x2) first.
2. Do **R F D R2 D' R' F'** (7 face turns). The first R can also be R'.

The result is the X shape. Colors are scrambled by it, as by any shape-stage step.

- **Shortest possible:** 7 face turns, found by exhaustive search over shapes (meet in the
  middle, face turns only). There are 8 different 7-turn solutions for this case:
  `R F D R2 D' R' F'`, `R F' D' F2 D R F'`, `R' F D R2 D' R' F'`, `R' F' D' F2 D R F'`,
  `L F D B2 U' R' F'`, `L F' D' L2 D L F'`, `L' F D B2 U' R' F'`, `L' F' D' L2 D L F'`.
- **Works on any cube in this situation:** the shape depends only on which spots are filled,
  never on colors, so a sequence that fixes this shape fixes it for every cube. Checked on
  200 differently scrambled cubes.
- **Same case at bottom right (DR)** without regripping: `F R U F2 U' F' R'` (also 7 turns;
  verified on the owner's saved position "One edge flipped").

## Shape stage: one flipped bottom edge, white top already solved

**Situation.** The white top is solved (all 21 white stickers up), but the puzzle is out of
shape because one core single edge in the bottom layer is flipped: its yellow sticker faces
sideways instead of down, the piece below it sticks out, and the extension beside it is
short one piece (for example "f 8/9"). This is the same lone flip as above (its partner is
a hidden double edge), found after solving the top.

**Fix.** Hold the cube so the flipped edge is at **bottom front (DF)**, its yellow facing you,
white up. Then do **R F E2 F2 E' F R'** (7 turns; E is the horizontal middle slice, turned like D).

The result is the X shape with the white top still all white. The other faces' colors are
rearranged. Found by search on the owner's saved position "Confusing edge"; the shorter
fixes above work too but scramble part of the white top.

**Holding the cube.** The E turns move the side centers, so after a sequence with E in it a
side center no longer marks the side it marked before. Hold the cube as the Lab's hold line
says for the position (its colors come from the centers where they are now), and never
regrip by a center between steps. Holding the cube turned half around (y2) instead turns
the opposite layers: on "Confusing edge" that makes a second flipped edge at bottom back.

The Lab lists this algorithm under Algorithms, with "Confusing edge" as its position. `test/algorithms.test.ts` checks every listed algorithm from its position.

## Outer stages: the solver's 3-cycles

The step-by-step solver places outer pieces three at a time with these four cycles (or
their inverses), each inside setup turns that keep the X shape. Each is a commutator,
written grouped, and keeps the X shape; from solved it moves only the three pieces named.

| Cycle | Turns | Pieces, from solved |
|---|---|---|
| Corners | `(F' L' F) r (F' L F) r'` | Fx.UL -> Rx.UF -> Rx.DF |
| Corners, mirrored | `(F R F') l' (F R' F') l` | Lx.DF -> Fx.UR -> Lx.UF |
| Edges | `(F' M' F) r (F' M F) r'` | Fx.L -> Rx.F -> Rx.D |
| Edges, mirrored | `(F M' F') l' (F M F') l` | Lx.D -> Fx.R -> Lx.F |

The first of each pair is based on Dave Baum's X-Cube solution
(https://sites.google.com/site/davebaumspages/rubik/x-cube), turned a quarter around the
puzzle, which takes out the back turns. The mirrored ones are the owner's: left for right, so a
right-handed person turns R inside the commutator. The solver takes whichever cycle,
with its setup, is easiest. The Lab lists all four under Algorithms, and
`test/algorithms.test.ts` checks each is a 3-cycle that keeps the shape.

**Reading Baum's page.** Baum holds the X-faces front and back, so his letters name
different layers. Translated to the Lab's white-up grip:
- his `F U B D` are the Lab's `U B D F`, and `L R` are unchanged;
- his `u` is the Lab's `b`;
- his `H` is the Lab's `S'`.

So his edge 3-cycle becomes `R' S' R b R' S R b'`, and his corner 3-cycle becomes
`R' F' R b R' F R b'`. `test/puzzle.test.ts` checks that both keep the X shape and move exactly three pieces.

## 3×3×3 guide and practice cases

Choose **3x3x3** and open **Algorithms** to load these practice positions. Each
example starts one algorithm away from solved and uses the hold shown in the Lab.
The guide can rotate, mirror where listed, or invert these sequences for other
positions. The practice cases and their solved results are checked in
`test/algorithms.test.ts`.

| Algorithm | Turns | Look for |
| --- | --- | --- |
| Corner trigger from the back | `R D R'` | Top back-right corner needs work. Keep the top cross. |
| Corner trigger from the front | `R' D R` | Top front-right corner needs work. Keep the top cross. |
| Right middle-layer insertion | `U R U' R' U' F' U F` | The top-front edge belongs between the front and right centers. |
| Left middle-layer insertion | `U' L' U L U F U' F'` | The top-front edge belongs between the front and left centers. |
| Edge orientation | `F R U R' U' F'` | Hold the top cross's line from left to right. The other two top edges need orienting. |
| Corner cycle | `U R U' L' U R' U' L` | The top front-right corner belongs there. Cycle the other three top corners. |
| Corner swap (A-permutation) | `R' F R' B2 R F' R' B2 R2` | Two neighboring top corners need to trade places. Hold them at top front left and top front right; afterward a top-layer turn (`U'`) lines the corners up. On its own it cycles the back-left, back-right and front-right corners, keeping front left. The guide rarely picks it: its two `B2` turns make it cost more than the corner cycle by the turn weights. |
| Sune | `R U R' U R U2 R' U2` | The top cross is oriented and the top corners need turning. Turns three top corners in their own spots (without the last `U2` they also trade places diagonally, which is harder to picture). |
| Inverse Sune | `R U2 R' U' R U' R' U2` | The reverse Sune case: turns three top corners in their own spots the other way. Keep the top cross and the first two layers. |
| U-permutation | `R U' R U R U R U' R' U' R2` | The top corners are solved and three top edges need cycling. |

## Pyraminx first-layer insertions

Hold the yellow face on the bottom and the U vertex at the top. With two yellow
edges solved, an insertion can bring the remaining yellow edge into the bottom
face while moving two last-layer edges. The Lab offers each as a practice case.

| Turns | Situation |
| --- | --- |
| `L U L' U'` | Bring the UR edge into BL; the edges at UL and BL also move. |
| `R' U' R U` | Bring the UL edge into BR; the edges at UR and BR also move. |

The step guide solves the yellow edges held point down, with yellow on top (`z2`).
Held that way the bottom point is D and the front face's top points swap sides, so
the same two insertions are written `R D R' D'` and `L' D' L D`.

`test/algorithms.test.ts` checks the named destinations, the other moved pieces,
and the practice positions.

## Pyraminx last-layer edges

Hold the solved yellow face on the bottom, with the U vertex at the top. These
sequences keep the yellow face and the vertex pieces in place. The Lab offers a
practice position for each one.

| Turns | Situation |
| --- | --- |
| `L U R U' R' L'` | Cycle the three edges around U (UB to UR to UL to UB). |
| `L R U R' U' L'` | Cycle those edges in the opposite direction. |
| `U L U' R U' R' U L'` | Turn the UL and UR edges in their places. |

The two six-turn cycles are alternatives found using the Lab's notation; they
keep the bottom face intact. `test/algorithms.test.ts` checks the exact effects
and that each practice position solves.

## Axis Cube center orientation

After solving the first layer and the side edges, match each center's two stickers
to the pieces around it. Use the same check again after solving the last layer.
These algorithms rotate centers in place and keep all edges and corners as they
were. Clockwise and counterclockwise are as seen looking straight at each center.

| Turns | Top center | Other center |
| --- | --- | --- |
| `M E M' U M E' M' U'` | Quarter rotation counterclockwise | Left, quarter rotation clockwise |
| `M E M' U2 M E' M' U2` | Half rotation | Left, half rotation |
| `M E M' U' M E' M' U` | Quarter rotation clockwise | Left, quarter rotation counterclockwise |
| `M E' M' U M E M' U'` | Quarter rotation counterclockwise | Right, quarter rotation clockwise |
| `(U R U R')5` | Half rotation | |

Put the centers that need rotating on the sides named in the table. For a single
center that needs a half rotation, put it on top. The Algorithms panel supplies a
practice position for each sequence. `test/algorithms.test.ts` checks the exact
rotations, verifies that the other pieces return to their starting poses, and
plays each practice position through to solved.
