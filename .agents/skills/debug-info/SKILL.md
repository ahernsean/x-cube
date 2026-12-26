---
name: debug-info
description: How to read and reproduce the debug info the owner sends from the Lab. Use when the owner says "look at the latest debug info", pastes debug info JSON, or reports something wrong in the Lab that debug info would show.
---

Debug info is the Lab's restart dump as JSON (`debugInfo` in `src/web/main.ts`): the start,
the turns, grouped gesture operations, replaced future turns and the cursor, a paused turn's
displayed progress and remaining playback, the view and
zoom, a solve's steps, Lost?'s answers, an edit in
progress, the changed tunable settings, and the device. The Lab's side
of it, below, says what it holds and how the Lab puts it back.

## Getting it

- **Pasted:** the owner may paste a whole message around it. The JSON is the first span
  from a `{` to the `}` closing it that parses.
- **Saved:** Copy debug info also saves a copy in the Lab artifact's shared database,
  collection `debug` (fields `json`, `savedAt`, `source`; the newest 20). Read it with the
  artifact database tools (list the `debug` collection on the Lab's artifact and take the
  newest `savedAt`). The artifact's link comes from the owner or from listing their
  artifacts. An agent without those tools asks the owner to paste it.

## Reading it

- `device` says what it ran on: an iPad reports a Mac user agent, told apart by
  `device.touch` (`navigator.maxTouchPoints`).
- The position is a state code (`base`, X2, C2 or A2; X1 or C1 when turns can't reach it).
  Check facts about it with the `puzzle-analysis` skill's tool, `--state "CODE"`.
- `shaderWarmup` and the first-draw times say how long loading took on that device.
- `pausedTurn`, present only while playback is paused, holds the displayed turn's
  starting slot-by-slot position, notation, direction, whether it moves the complement,
  and the progress of the last drawn frame. It also holds the remaining queued turns and
  playback direction. Restoring the dump puts that frame back, paused; tapping continues
  the saved playback. The ordinary `current` code is the completed turn's position.

## Reproducing it

Build (`node scripts/build-web.ts`), then open `dist/index.html` with Playwright, wait for
`window.xcubeProbe.idle()`, and call `window.xcubeProbe.restoreDebug(json)`. That puts back
the position, the view, a solve with its steps, Lost? with its answers, and an edit, as
Paste debug info does. Use an iPhone or iPad emulation, or a 390 px width, where layout
matters. A fix gets a browser test that starts the same way.

## In the Lab

- **Copy debug info**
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
  time as the saved copies' list gives it; the `debug-info` skill says how to read and
  reproduce it).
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
