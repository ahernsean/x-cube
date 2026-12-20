---
name: tune-by-eye
description: How to let the owner tune a setting by eye in the Lab's Debug panel, and how to read a timing audit. Use when a change needs a value judged on a device (a color, a size, a strength, a speed), or the owner sends Copy changes or timing audit results.
---

## Tuning a setting

1. Declare it with `tunable` where the code that uses it runs (`src/web/tuning.ts` shows a
   slider, a switch and a menu). Give it a `help` sentence in the Lab's words; the
   typecheck refuses one without it.
2. Read `.value` each time it is used, hand the setting to three.js as a uniform, or give
   `onChange` for what must be rebuilt.
3. Update the Lab artifact (the `publish-lab` skill) and tell the owner which settings to
   try. They turn on the Debug panel switch under the 3D view's ⓘ and tap **Copy changes**.
4. Make the values they send the defaults. Values are never kept by the Lab, so the
   default is where a settled value belongs.
5. Take out the settings that are settled before the pull request merges, leaving the
   values as constants. Don't build a panel of your own.

## Timing audit

The owner taps **Run timing audit** at the top of the Debug panel on an iPad or iPhone, then
**Copy results** (also saved with the debug info as `timingAudit`). It times each puzzle from
`AUDIT_SCRAMBLE` frame by frame and part by part, then whole frames with each Display effect
off in turn and at lower resolutions, then turns and view motion. `src/web/timing-audit.ts`
has its statistics. Compare like with like: the same puzzle, part and resolution, on the
same device.
