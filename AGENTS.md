# X-Cube project: orientation for agents

Read this, and `README.md`, before working in this repository. `README.md` is for anyone
using the puzzle: how to hold it, the notation, slot names, where the Lab runs and the
commands. This file holds what every task needs: the owner's vocabulary for the puzzle,
the design rule for all puzzles, and the working rules. Everything else is in skills
(the list at the end), each loaded when a task needs it. When a term here conflicts with
your general Rubik's-cube knowledge, this file wins for this project.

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
pieces here. There are 62 in the model; 52 matter for solving. Kinds by connectivity (`XCubeKind` in `src/core/puzzle.ts`):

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
colors are **not** interchangeable, because of the outward-color rule (the `puzzle-model` skill).

## Moves and notation

The notation and which of it is the WCA's standard are in `README.md`, "Notation";
Baum's grip, translated to ours, is in `ALGORITHMS.md`. What working on the code adds:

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

## Wording

`WORDING.md` says which words the Lab uses in anything a user sees or hears (color, never
paint; puzzle, never cube; no "outward"), and how to phrase messages and help. Follow it
for every user-facing string.

## One system for every puzzle

The Lab is meant to hold a dozen or more puzzles. To the greatest reasonable degree, they
share code, behavior and appearance: a separate implementation for each puzzle would be
wasteful, and confusing to work in. Design toward shared systems and abstractions. The `new-puzzle` skill
says how to add one.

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

## Where things are

- `src/core/`: the model, notation, state codes, editor, solver and Lost?, with no browser code.
- `src/web/`: X-Cube Lab, the browser viewer, built by `scripts/build-web.ts` into `dist/`.
- `src/cli/xc.ts`: the agent tool (the `puzzle-analysis` skill).
- `test/` (Node) and `scripts/browser-tests.mjs` (the Lab, in Chromium and WebKit).

The `code-map` skill describes each module.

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

### Write for someone who doesn't read the code

The owner has never read the code and doesn't intend to, so a name from the code (a file,
function, constant, type, field or setting key) means nothing to them. In everything
written for the owner (messages, questions, pull request summaries, issues, review
replies), say what the Lab does, shows or decides, in the words of `WORDING.md`, so it
reads completely without the code names. Add a code name only after that plain
description, in parentheses, as a pointer for another agent.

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
- **Keep `README.md` current in the same pull request.** When a change adds, removes or
  changes something a person using the Lab would notice (a puzzle, a feature, how Edit
  puzzle or the step guide works on a puzzle, the notation, a state code), update the
  README's puzzle table, its feature list and that puzzle's section to match. A pull
  request whose summary describes such a change and whose diff leaves the README alone
  is not finished.
- Name every test `<topic>: <what it checks>`, with a short lowercase topic shared by the
  tests of one area (`edit:`, `notation:`, `playback:`), so `--test-name-pattern="^topic:"`
  selects that area.
- **Test locally only what you changed; let CI test the rest.** Before committing, run
  `npx tsc --noEmit` and the tests that cover the code you changed, never the full run as a
  matter of course; push, and use CI as the test runner. The `browser-tests` skill has the
  commands, the container setup, how to write a browser test and how CI splits the work.
- A push to a pull request cancels CI still running on its previous commit, and that run's
  `all checks` is skipped, not failed. When a check result or any other CI notice is for a
  commit that is no longer the pull request's head, say nothing about it to the owner: no
  report, no "nothing to act on", no mention in a later summary. Only results on the
  current head are worth a message.
- CI (`.github/workflows/ci.yml`) runs the unit tests, the typecheck, and the build and
  browser tests in Chromium and WebKit. Keep it green. When you add a Lab behavior, test it
  in `scripts/browser-tests.mjs`, through the probe if it draws.
- **Publish the Lab early**, when your work includes publishing it: as soon as the change
  builds and its focused check passes, unless the owner has said to hold off. The
  `publish-lab` skill says how.
- Library versions must be at least two weeks old.

### Safari is the main browser

The owner uses the Lab mostly on an iPhone and iPad, where every browser is WebKit. A run
that covers only Chromium has not tested the main engine; CI's WebKit check covers it on
every push. Check locally in WebKit what engines differ on (layout, gestures, WebGL); the
`browser-tests` skill says how, and how to set up a container without a GPU.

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
- Follow it through review and CI to the end; the `pull-requests` skill says how, and
  treats every review finding as a claim to check before acting on it.

## Skills

Procedures live in skills, in `.agents/skills` (`.claude/skills` is a symlink to it, for
Claude Code); an agent loads one when its description matches the task. This file keeps
what every task needs; a skill, how to do one kind of task.

- `puzzle-analysis`: check any fact about a position, turns or an algorithm with `xc`.
- `browser-tests`: run the tests locally, set up a container for them, write a browser
  test, read and fix CI, keep the shards even.
- `pull-requests`: open a pull request and follow it through CI and review threads.
- `debug-info`: read the debug info the owner sends, from the shared database or pasted,
  and reproduce it in a browser.
- `add-algorithm`: add an algorithm to the Lab's list and `ALGORITHMS.md`.
- `tune-by-eye`: let the owner tune a setting in the Debug panel; read a timing audit.
- `publish-lab`: update the Lab artifact for the owner to try.
- `new-puzzle`: add a puzzle to the Lab, or plan one the model doesn't fit yet.
- `puzzle-model`: the facts the engine relies on, and the state code formats.
- `solver`: the X-Cube's solving method, its stages, ease weights and cycles.
- `code-map`: where each part of the code lives.
- `lab-drawing`: how the Lab draws: views, edge labels, lighting, glow, shading, reflections, the probe.
- `lab-controls`: the Lab's layout, panels, playback, gestures, buttons and messages, and never looking frozen.
- `lab-editor`: Edit puzzle: colors, the Shape tool, placements, problems and hints.
- `lab-solve-guide`: the step guide and Lost?.

`test/skills.test.ts` checks each skill's name and description, and that the files it names exist.
