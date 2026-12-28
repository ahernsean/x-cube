---
name: puzzle-analysis
description: Before stating any fact about an X-Cube, 3x3x3 or Axis Cube position, turn sequence or algorithm (moves, twists, order, refused turns, X shape, state code or solve), check it with this tool rather than reasoning it out.
---

Run from the repository root. Commands return one JSON object: `ok`, `command`, `puzzle`, `start`, `alg`, `turns`, and command-specific fields. Errors have `ok: false` and `error`.

```sh
node src/cli/xc.ts show "R U" --puzzle xcube
node src/cli/xc.ts steps "R f U" --puzzle xcube
node src/cli/xc.ts effect "[R' F' R, b]" --puzzle xcube
node src/cli/xc.ts order "R U" --puzzle cube3
node src/cli/xc.ts encode "Rw U" --puzzle cube3
node src/cli/xc.ts solve "R" --puzzle axis
```

`show` and `effect` give `state`, `status`, `stopped`, `moved`, `cycles` and `twisted`; `show` adds `pieces`, and grid puzzles also have `net`, `shapeSame` and `visibleChanges`. `steps` gives a status or refusal per turn; `order` gives `repetitions`; `encode` gives `code`; `solve` gives a plan and `totalTurns`.

Every command needs the puzzle: name it with `--puzzle xcube|cube3|axis`, or start from a Lab state code with `--state "CODE"`, which says which puzzle it is for. `--from "R U"` starts from a setup, and `--mode kinds|layers` selects a solve mode.

For loops over many positions, searches, or operations the commands do not cover, import the core directly:

```ts
import { State, XCUBE, applyTurns } from './src/core/puzzle.ts';
import { parseAlg } from './src/core/notation.ts';
import { effect } from './src/core/analyze.ts';
import { encodeState } from './src/core/serialize.ts';
const start = State.solved(XCUBE);
const end = start.clone();
applyTurns(end, parseAlg('R U', start.puzzle));
console.log(effect(start, end), encodeState(end));
```

See `ALGORITHMS.md` when adding an algorithm found this way.
