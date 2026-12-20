---
name: add-algorithm
description: How to add an algorithm to the Lab's list and to ALGORITHMS.md. Use when an algorithm is found or verified with the engine, or the owner asks for one to be listed.
---

1. Check what it does with the `puzzle-analysis` skill's tool (`effect`, `steps`, `order`),
   from a position it applies to. State only what the tool shows.
2. Add it to `src/core/algorithms.ts`: an entry in `KNOWN_ALGORITHMS` (or the 3x3x3's or
   centers' list) with an `id`, a `name`, its `situation` in the owner's terms, the `alg`,
   a `start` position it applies to (often `after("(alg)'")`) and the `result` it must
   reach from there.
3. Describe it in `ALGORITHMS.md`: the situation, how to recognize it on the puzzle in hand,
   how to hold the puzzle, the turns, and the test that checks it. Use the Lab's words
   (`WORDING.md`) and its notation (`README.md`).
4. Run `node --test test/algorithms.test.ts`, which checks every listed algorithm from its
   position. Add a test there for anything the `result` kinds don't cover.

The owner's priorities for turns (avoid the back, then the bottom; `R` before `F`) are in
`AGENTS.md`, "Solving method"; an algorithm meant for a person should follow them.
