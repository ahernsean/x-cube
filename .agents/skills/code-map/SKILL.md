---
name: code-map
description: Where each part of the code lives and what it does, module by module (core, web, CLI, build, test sites). Use when looking for where something is implemented, or before a change that touches more than one module.
---

## Code map

- `src/core/geometry.ts`: rotations, directions. `PuzzleDef.symmetries` in `puzzle.ts` selects
  the rotations that preserve a puzzle's slots; piece orientations use all 24.
- `src/core/puzzle.ts`: puzzles as data (`PuzzleDef`, made by `buildPuzzle` from a list of
  slots, which `gridSlots` makes for a cubic grid, and the moves), states, applying turns. `XCUBE` is the
  X-Cube and `CUBE3` a traditional 3x3x3 on its core grid. `AXIS_CUBE` shares `CUBE3`'s
  slots and turn tables and supplies its own piece faces and colors. `PYRAMINX` uses 14
  tetrahedral slots, order-three vertex turns and whole-puzzle rotations; `pyraminx.ts` cuts its pieces from a
  tetrahedron sized independently of the integer slot coordinates. Every `State` carries its
  `puzzle`, so code reads the slots, pieces and moves from it. Notation takes the puzzle
  too. No table is exported for one puzzle under a general name: code that is the X-Cube's
  own says `XCUBE.pieces`. The Lab reads the selected
  definition from `P` in `main.ts`. The picker, saved positions, algorithms and state
  codes can switch it.
  Each definition supplies its colors, opposite colors, center-label wording, flat
  layout, and whether its shape can be edited. It also supplies
  `landmarkDirs` and `landmark` for naming directions, `grips` for Hold and Lost?, and
  `symmetryTurns` for Lost? and guide regrips. The X-Cube also supplies its
  extension spots and their away-facing directions for Lost? (`extensionFaces`).
  `centerOnAxis` caches each slot ray per puzzle for the cube methods' center lookup.
  `COLORS` holds the
  shared names and screen values. The editor and solve method registries determine
  whether their controls are offered.
  The X-Cube's and 3x3x3's face colors are `FACE_COLOR` there; change them for a physical
  puzzle colored differently.
- `src/core/grid.ts`: the tables only a puzzle on a cubic grid has (`range`, `step`,
  `slotNeighbor`), kept in `PuzzleDef.grid`. Grid-only code reads them
  through `gridOf`, which refuses a puzzle without a grid.
- `src/core/flat-view.ts`: the flat view's layouts, an unfolded cube and an unfolded
  tetrahedron: each face's direction, which way is up, its box and its label.
- `src/core/piece-faces.ts`: faces in each piece's solved frame, unit-cube grid faces,
  and the precomputed appearance of the faces under each rotation.
- `src/core/axis-cube.ts`: colors, the 60° shell tilt, the cuts through the 3x3x3
  mechanism, and the Axis Cube's shape test.
- `src/core/twist-cube.ts`: the Twist Cube's curved shell (each side sweeps a straight
  segment from a top edge to the bottom edge a quarter turn from it), its pieces' surfaces
  (`CurvedPiece`) with flat faces standing in for them, and its shape test.
- `src/core/polyhedron.ts`: intersects half-spaces to generate the ordered polygon faces
  of a convex solid.
- `src/core/notation.ts`: parser and formatter.
- `src/core/analyze.ts`: shape and solved tests, effect (cycles and twists), text face views,
  flat-view rim data (`faceRimView`).
- `src/core/algorithms.ts`: the known algorithms the Lab lists, each with an example position.
- `src/core/edit.ts`: the Lab's editor, the same for every puzzle: fitting sticker colors to
  real pieces (`fitColors`) and checking chosen pieces and orientations (`fitPlacements`).
- `src/core/edit-rules.ts`: `EDITOR_RULES`, the puzzles that can be edited, each with its rules
  from its own file: `edit-xcube.ts` (the outward-color rule and which colors turns can
  reach), `edit-cube3.ts`, `edit-axis.ts` and `edit-pyraminx.ts`. `edit-cube.ts` holds what the
  3x3x3 and the Axis Cube share.
- `src/core/paint-faces.ts`: the directions a painted sticker can face (the grid's six, or a
  puzzle's own, as the Pyraminx's four), the sticker a piece turns toward each, and which faces
  of a spot show; color painting and the Lab's painting use it on every puzzle.
- `src/core/edit-fit.ts`: the form rules take (`EditorRules`), and the color matching and hints
  that they and the editor use. It never looks up a puzzle's rules, so the rules can import it.
- `src/core/edit-shape.ts`: the X-Cube shape editor (`draftTap` and the other shape draft functions).
- `src/core/edit-common.ts`: draft state and helpers shared by the color and shape editors.
- `src/core/edit-reachability.ts` computes the joint permutation parities and orientation
  totals that a fixed-grid puzzle's turns allow. The 3x3x3 editor uses those constraints
  to tell whether turns can reach the fitted colors.
- `src/core/search.ts`, `src/core/goals.ts`: iterative-deepening search with goal masks
  based on appearance (look-alike twins compare equal), so "don't care" regions can be left
  out of the mask. It tries same-axis turns in one order only. It runs at roughly 2 to 3
  million positions a second in Node, practical to about 7 turns; deeper searches would
  need distance tables or meet-in-the-middle.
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
- `src/web/polyhedron-mesh.ts`: rounded convex plastic meshes, a ball's faces for a
  puzzle's core, and inset polygonal stickers with rounded corners.
- `src/web/curved-mesh.ts`: the same for a piece with curved surfaces (`Piece.curved`).
  Each shape is made once, and pieces that are it turned share it. `scripts/build-web.ts`
  makes them all (`shapesToStore`) and puts them in the page.
- `src/web/mesh-quality.ts`: evens out a curved piece's triangles, then merges them
  wherever the surface is flat enough.
- `src/web/tuning.ts`: settings being tuned by eye (`tunable`: sliders, switches and menus), which the Debug panel lists.
- `src/web/volume-occlusion.ts`: ambient occlusion from the puzzle's occupied volume,
  with field bounds sized from the pieces, visible interior and their turn sweeps; it updates as layers turn.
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
