---
name: debug-info
description: How to read and reproduce the debug info the owner sends from the Lab. Use when the owner says "look at the latest debug info", pastes debug info JSON, or reports something wrong in the Lab that debug info would show.
---

Debug info is the Lab's restart dump as JSON (`debugInfo` in `src/web/main.ts`): the start,
the turns and the cursor, the view and zoom, a solve's steps, Lost?'s answers, an edit in
progress, the changed tunable settings, and the device. `AGENTS.md` ("X-Cube Lab
vocabulary", Corner buttons) describes what it holds and how the Lab puts it back.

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

## Reproducing it

Build (`node scripts/build-web.ts`), then open `dist/index.html` with Playwright, wait for
`window.xcubeProbe.idle()`, and call `window.xcubeProbe.restoreDebug(json)`. That puts back
the position, the view, a solve with its steps, Lost? with its answers, and an edit, as
Paste debug info does. Use an iPhone or iPad emulation, or a 390 px width, where layout
matters. A fix gets a browser test that starts the same way.
