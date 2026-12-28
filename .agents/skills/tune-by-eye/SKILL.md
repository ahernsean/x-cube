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
the same scramble of its own turns (`AUDIT_SEED`) frame by frame and part by part, then whole frames with each Display effect
off in turn and at lower resolutions, then turns and view motion. `src/web/timing-audit.ts`
has its statistics. Compare like with like: the same puzzle, part and resolution, on the
same device.

## The Debug panel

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
  building a panel of its own (the `tune-by-eye` skill), and take out the ones settled before it merges (the lighting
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
  **Simpler reflections in motion** (`debug.oneRay`, off by default) is there for good too (the `lab-drawing` skill, Reflections).
  The comment at the top of `src/web/tuning.ts` shows how to declare each kind (a slider,
  a switch, a menu).
  At the top of the panel, **Run timing audit** times the drawing on the device it runs
  on, for a developer to read: the owner runs it on an iPad or an iPhone and taps **Copy
  results**, which copies them as JSON (where the browser won't, they show selected to
  copy by hand); with the shared database they are also kept with the debug info
  (`timingAudit`). It drives the Lab by itself, so nothing depends on a finger: for each
  puzzle, from the same scramble of its own turns (`AUDIT_SEED`), the Home view, zoom 1.5 and the
  3D view's default height (a dragged one is put back after), it draws
  frames one at a time, waiting for the GPU after each part (`parts`: the CPU's shading and
  reflection updates, the glow light's depth pass, the drawing, the flat view); then whole
  frames, three at a time back to back with one wait (an iPhone's GPU slows its clock
  between single frames, and a light frame timed as slow as a heavy one), as set (drawn
  at rest), drawn as in motion with five rays for a sticker's reflections and with one (below, Reflections), with each Display effect that is on
  switched off in turn, with the reflections on stickers only and on plastic only
  (`PuzzleReflections.setVariant`), with every effect off, and at lower resolutions. It
  also gives how many pieces the reflections' shader checks for a pixel, on average
  (`reflectionLists`). Then it plays quarter turns and rocks the view back and forth, as
  set (Faster motion as the person has it), with each costly effect off (Reflections,
  Shading, Glow), with all off and at a resolution of 1 (Faster motion off), timed by the gaps between frames drawn as the FPS
  readout counts them (turns play even where the device asks for reduced motion). It
  then puts back the puzzle, every puzzle's position and turns, the view, the zoom, the
  switches, Faster motion, Simpler reflections in motion and the turn speed. It takes a couple of minutes on a phone. It
  won't start during turns, a solve, an edit or Lost?. The panel shows only how far it has
  got and when it is done; the results are what Copy results gives. `src/web/timing-audit.ts`
  has its statistics; the probe's `runTimingAudit` runs a short one for
  the tests.
