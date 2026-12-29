---
name: puzzle-model
description: The facts the X-Cube engine relies on and the state code formats (X2, X1, C2, C1, A2, A1, T2, T1, P2, P1) with the principles for a new puzzle's codes. Use before changing src/core/puzzle.ts, serialize.ts or state-index.ts, designing a state code, or reasoning about shape, legality or the outward-color rule.
---

## Facts the engine relies on (all tested in `test/puzzle.test.ts`)

`PuzzleDef.symmetries` lists, in ascending order, the indices of cube rotations that map
every slot onto a slot. `buildPuzzle` derives it; whole-puzzle comparisons use those
symmetries. Piece orientations remain indices into all 24 rotations, even when a puzzle
has fewer symmetries. Products and inverses of symmetries are symmetries.
`PuzzleDef.symmetryTurns` names every slot symmetry once with whole-puzzle moves in
preference order. `landmarkDirs` and `landmark(st, i)` name directions by pieces and
their ordered colors. `landmarkNoun` names the reference piece in Lost?, and
`landmarkColors` distinguishes single-color landmarks from landmarks that use a pair of
colors. `edgeLabels` enables the six cube-direction labels. `grips` lists every Hold line
direction and word, with Lost?'s
question wording, picture position and view for the first two, and optional `tumbleUp` for
the sideways view-spin axis when the first landmark points elsewhere. The three
cube puzzles use centers on slot rays and the up/front grip. A puzzle without a grid supplies
its own landmarks and grip. Rotation moves are optional; the Pyraminx supplies `Uv Lv Rv Bv`
and one sequence for each of its 12 holds. Each move's `turnPadGroup` gives
its row in the Lab, with its own label and styling.
`interiorFaces` describes a fixed solid outside the movable-piece state. It blocks glow;
`visibleInterior` also draws it and includes it in shading and reflections. The Pyraminx
uses the tetrahedron enclosed by its four layer cuts.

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
are in `src/core/state-index.ts`. The 3x3x3, Axis Cube and Twist Cube use the same ranker.
Every code starts with a prefix that names its puzzle and format; one without is refused,
even where the puzzle is known.

- **X2** (written for every position turns can reach): 44 letters A-Z in 11 groups of 4,
  e.g. solved is `X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS`. Case, spaces
  and dashes are ignored. Lossless: twins and center spins are kept. It is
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
  index of the core alone (the X-Cube's core and the 3x3x3 share
  that numbering, center spins and the whole puzzle's rotation included). Its check prime is
  about 4.3 billion, with X2's guarantees.
- **C1** (the 3x3x3's, written only for positions turns can't reach): `C1:` and X1's pairs
  for its 26 slots. An older C1 code's CRC-32, after a hyphen, is checked when present.
  An invalid editor draft is kept in debug info as sticker colors alongside a state code for
  its starting position.
- **A2** (the Axis Cube's, for every position turns can reach): `A2:` and 24 letters in
  6 groups of 4. It shares C2's rank and check prime and uses remainder 3 where C2 uses
  2, with the same typo guarantees. Its letters after `C2:` fail the 3x3x3 check. The rank includes all six centers' orientations.
- **A1** (the Axis Cube's, written only for positions turns can't reach): `A1:` followed
  by the slot pairs for its 26 slots. C1 and A1 require every slot to hold a piece in
  an orientation that fits that slot.

- **T2**, **T1** (the Twist Cube's): as A2 and A1, with remainder 4. T2 keeps the turns
  that can't be seen (a white or yellow center's spin, a side edge's flip), so positions
  that look the same can have different codes.

- **P2**: 13 letters after `P2:`, ranking the 1,813,985,280 Pyraminx positions, including
  its 24 holds (75,582,720 positions per hold): the 12 its rotations reach point up, and
  each of them turned over point down (`z2`, `State.over`, the index's lowest digit;
  `withTurnedOver`). Its check prime is 1,367,791,063, catching errors within six adjacent
  letters, any swap of two letters, and all but about one in 1.37 billion other errors.
  P1 holds 14 slot pairs for positions turns cannot reach, with a trailing `*` when
  turned over.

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
  version (`X2:`), and is required.
- **Unreachable positions get a separate, slot-by-slot format** (as X1), written only when
  the index can't hold the position, so an editor's draft can still be saved and shared.

A slot-by-slot list with a hash appended (case-sensitive pairs of characters and a CRC) is
the X1 kind of format, not the X2 kind: for a 3x3x3 with its center spins kept, 64
characters, where an index needs about 17 letters before the check; harder to type; and it
holds positions turns can't reach.
