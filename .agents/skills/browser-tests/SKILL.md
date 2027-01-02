---
name: browser-tests
description: How to run the Lab's tests locally and read them in CI. Use before running scripts/browser-tests.mjs, adding a browser test, setting up a container for them, or when a CI test check fails or the shards' times drift apart.
---

## Run only what you changed

The full browser run takes 8 to 11 minutes per engine on one machine. Run the narrowest set
that covers your change and let CI run the rest.

```sh
npx tsc --noEmit                                   # always, it is fast
node --test test/edit.test.ts                      # one unit test file
node --test --test-name-pattern="^edit:" test/*.test.ts
node scripts/build-web.ts                          # before any browser test
EXPECT_RENDERER=llvmpipe node --test --test-name-pattern="^playback:" scripts/browser-tests.mjs
BROWSER=webkit node --test --test-name-pattern="^playback:" scripts/browser-tests.mjs
```

Don't run the full `npm test` or `scripts/browser-tests.mjs` as a matter of course, never for
code you didn't change, and not after a merge from `main` with no conflicts. For a behavior
no test covers yet, a short Playwright script in your scratch space will do, at phone width
(390 px) where layout is involved. Measure width with `scrollWidth` against `clientWidth`,
not a screenshot.

## The container

- Without a GPU, install Mesa's EGL and llvmpipe first, as CI does, or Chromium quietly
  draws with SwiftShader and every test runs about ten times slower. Claude Code cloud
  sessions get them from `.claude/hooks/session-start.sh`; any other agent runs
  `apt-get install -y --no-install-recommends libegl1 libegl-mesa0 libgl1-mesa-dri`.
  `EXPECT_RENDERER=llvmpipe` makes the startup test fail if Chromium fell back anyway.
- WebKit, the owner's engine, is checked by CI on every push. Install it locally
  (`npx playwright install --with-deps webkit`) only to reproduce a WebKit failure or to
  check something engines differ on: layout, gestures, WebGL.

## Writing a browser test

- Name it `<topic>: <what it checks>`, with the topic its area shares.
- `labTest` opens the Lab in its own browser context, so the test sets up everything it
  needs and can run alone.
- The Lab opens on the X-Cube whatever the default puzzle is; pass `puzzle: "cube3"` for
  another, or `puzzle: null` to test a first visit. Never assume which puzzle is the default.
- A test that reloads the page passes `url: hostedUrl`; a file URL can lose what was just stored.
- The page asks for reduced motion, so turns and the view turning take no time. A test that
  checks something while it moves (a turn part-way, a flying piece, a pause) passes
  `motion: true`.
- Check what is drawn through the probe (`window.xcubeProbe`, end of `src/web/main.ts`).
- Add the new test's time, in seconds, for each engine to `scripts/browser-test-times.json`,
  inserted where its name sorts, so the shards stay even. A test missing there is guessed.

## CI

`.github/workflows/ci.yml` runs the unit tests, the typecheck, the build and the browser
tests in Chromium and WebKit, on Node 24. Each engine's tests are spread over five runners
(`SHARD=i/n`), about equal in time by `scripts/browser-test-times.json`. CI joins the Chromium
shards' coverage (`scripts/merge-browser-coverage.mjs`) and reports it, with the unit tests',
on each run's summary page; no minimum is enforced. On a pull request the browser tests wait
for its test page to be published ("Test page first", three minutes at most), so that they
don't take the runners the page needs; until then they show as not started. When the shards'
times drift apart, refresh it from several runs' logs:

```sh
node scripts/browser-test-times.mjs chromium shard1.log shard2.log ...
node scripts/browser-test-times.mjs webkit shard1.log ...
```

Read check results with `gh api repos/ahernsean/x-cube/commits/<sha>/check-runs` and a job's
log with `gh api repos/ahernsean/x-cube/actions/jobs/<id>/logs`. Reproduce a failure with
the narrowest local run that shows it, fix it, and show the same run passing. The
`all checks` job is the one `main`'s branch rule requires; a cancelled run skips it, which
is not a failure.
