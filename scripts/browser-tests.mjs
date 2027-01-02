// Browser tests for the built X-Cube Lab (dist/x-cube-lab.html).
// Opens it in a headless browser and checks that it loads without errors, that the core
// interactions and gestures work, and that the 3D and flat views draw each sticker where
// the puzzle model puts it, in its color (through window.xcubeProbe, defined at the end of
// src/web/main.ts). Run after `node scripts/build-web.ts`.
//
//   node --test scripts/browser-tests.mjs                     # Chromium
//   BROWSER=webkit node --test scripts/browser-tests.mjs      # WebKit, the engine of Safari
//   node --test --test-name-pattern="^playback:" scripts/browser-tests.mjs
//                                                             # only the playback tests
//   SHARD=2/5 node --test scripts/browser-tests.mjs           # the second of five shares
//   COVERAGE_DIR=coverage/browser node --test scripts/browser-tests.mjs
//                                           # Chromium, with a coverage report (build with
//                                           # --sourcemap; needs monocart-coverage-reports)
//
// Each test opens the Lab in a new browser context (empty storage, nothing left over from
// another test), so any test can run alone. Within a test, every check prints an ok/FAIL
// line, and the test fails at its end if any check did.
//
// Needs the `playwright` package and the browser for it (CI installs both). WebKit runs
// with touch because the Lab is used mostly on an iPhone and iPad, and both engines draw at
// device pixel ratio 1: every pixel is drawn on the CPU here, and nothing the tests check
// depends on the density (the standalone page's layout test alone runs as an iPhone, at
// ratio 3). WebKit is not given `isMobile`: the built page has no viewport meta tag
// (claude.ai adds one when it publishes the artifact), so a mobile layout would be 980 px wide.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, dirname } from "node:path";
import { EDITOR_RULES, placementChoices, placementDraft } from "../src/core/edit.ts";
import { parseAlg, turnsLike } from "../src/core/notation.ts";
import { AXIS_CUBE, COLORS, COLOR_NAME, PYRAMINX, PUZZLES, TWIST_CUBE, State, applyTurns } from "../src/core/puzzle.ts";
import { decodeState, encodeState } from "../src/core/serialize.ts";
import { matVec, ROTATIONS } from "../src/core/geometry.ts";

// require() also finds a globally installed Playwright (as in some dev containers);
// in CI it is installed into node_modules.
const playwright = createRequire(import.meta.url)("playwright");

if (process.argv[2]) throw new Error(`choose the browser with BROWSER=${process.argv[2]}, not an argument`);
const engine = process.env.BROWSER || "chromium";
if (!["chromium", "webkit"].includes(engine)) throw new Error(`unknown BROWSER "${engine}" (use chromium or webkit)`);

const here = dirname(fileURLToPath(import.meta.url));
const pageUrl = pathToFileURL(resolve(here, "../dist/x-cube-lab.html")).href;
const standaloneUrl = pathToFileURL(resolve(here, "../dist/index.html")).href;
// A test that reloads the page opens this one: at a file URL, what the page stored just before
// a reload is sometimes missing after it.
const hostedUrl = "https://x-cube.test/";

// Coverage, Chromium only: with COVERAGE_DIR set, V8 records which code each page ran,
// and monocart-coverage-reports maps it to the TypeScript sources through the inline
// source map of a `node scripts/build-web.ts --sourcemap` build.
const coverageDir = engine === "chromium" ? process.env.COVERAGE_DIR : undefined;
if (process.env.COVERAGE_DIR && !coverageDir) console.log(`(coverage is recorded only in Chromium; ${engine} runs without it)`);
const coverage = [];
// What the report covers; scripts/merge-browser-coverage.mjs uses the same.
const coverageFilters = {
  entryFilter: (entry) => entry.url === hostedUrl || (entry.url.startsWith("file:") && entry.url.endsWith(".html")),
  sourceFilter: (path) => path.includes("src/"),
};

// Without a GPU, headless Chromium draws WebGL with SwiftShader, which here is about four
// times slower than Mesa's llvmpipe. These flags
// send Chromium's ANGLE to Mesa through EGL instead. Where Mesa's EGL is missing, Chromium
// quietly keeps SwiftShader, so the startup test reports the renderer in use (in either
// engine), and with EXPECT_RENDERER set (CI sets it to llvmpipe) a different one fails it
// in Chromium.
const launchArgs = engine === "chromium" && process.platform === "linux" ? ["--ignore-gpu-blocklist", "--use-angle=gl-egl"] : [];
// Where the network is reached through a proxy (HTTPS_PROXY, as in some cloud sandboxes),
// the browser and the CDN downloads below (route.fetch, made by Playwright, not the page)
// use it too; without this those downloads try to reach the CDN directly and fail.
const proxyServer = process.env.HTTPS_PROXY || process.env.https_proxy;
const proxy = proxyServer ? { server: proxyServer, bypass: process.env.NO_PROXY || process.env.no_proxy } : undefined;
let browser;
before(async () => {
  browser = await playwright[engine].launch({ args: launchArgs, proxy,
    ...(engine === "chromium" && process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  });
  console.log(`${engine} ${browser.version()}`);
});

after(async () => {
  await browser?.close();
  if (!coverageDir) return;
  const MCR = createRequire(import.meta.url)("monocart-coverage-reports");
  const report = MCR({
    name: "X-Cube Lab: browser test coverage (Chromium)",
    outputDir: coverageDir,
    // "raw" keeps the data, so scripts/merge-browser-coverage.mjs can join the shards' reports.
    reports: ["v8", "console-details", "markdown-summary", "raw"],
    ...coverageFilters,
  });
  await report.add(coverage);
  await report.generate();
});

// The page loads three.js and its fonts from CDNs. A new context starts with an empty
// HTTP cache, so these are fetched once per run and served to every context from memory.
// Most of a page's start is the WebGL work of its first frames, which this doesn't touch;
// it saves the repeated downloads, and a slow or failing CDN can only affect the first.
const cdnFiles = new Map();
const serveCdnFromMemory = (context) =>
  context.route(/^https:\/\/(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)\//, async (route) => {
    const url = route.request().url();
    if (!cdnFiles.has(url))
      cdnFiles.set(
        url,
        route.fetch().then(async (r) => {
          const headers = { ...r.headers() };
          // The body comes back decoded, so it no longer matches these.
          delete headers["content-encoding"];
          delete headers["content-length"];
          return { status: r.status(), headers, body: await r.body() };
        }),
      );
    let file;
    try {
      file = await cdnFiles.get(url);
    } catch (e) {
      cdnFiles.delete(url); // let a later test try the download again
      throw e;
    }
    await route.fulfill(file);
  });

const labContext = () =>
  engine === "webkit"
    ? { viewport: { width: 390, height: 900 }, hasTouch: true }
    : { viewport: { width: 390, height: 900 } };

// Opens a page in a new context, ready to use: the Lab has drawn and is idle. `expand`
// opens every collapsed section and brings the 3D view into sight, as most tests need.
//
// Unless `motion` is set, the page is told the device asks for reduced motion, so turns,
// the view turning and the guide's flying pieces take no time, which roughly halves the
// run. A test that checks something while it moves (a turn part-way, a flying piece, a
// pause) sets `motion: true`.
//
// The Lab opens on `puzzle` (an id), as if it had been picked on an earlier visit, so no test
// depends on which puzzle a first visit opens on. A test of that first visit sets `puzzle: null`.
async function openLab({ url = pageUrl, context: contextOptions = labContext(), expand = true, initScript, puzzle = "xcube", motion = false, ready = () => window.xcubeProbe?.idle() } = {}) {
  const context = await browser.newContext({ reducedMotion: motion ? "no-preference" : "reduce", ...contextOptions });
  await serveCdnFromMemory(context);
  if (url === hostedUrl) await context.route(hostedUrl, (route) => route.fulfill({ path: fileURLToPath(standaloneUrl), contentType: "text/html" }));
  const page = await context.newPage();
  if (coverageDir) await page.coverage.startJSCoverage({ resetOnNavigation: false });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    // Software-rendering GPU chatter is not a page error.
    if (m.type() === "error" && !/GPU stall|GL Driver|WebGL/.test(m.text())) errors.push(m.text());
  });
  // Runs on every load, so it leaves alone a puzzle picked during the test, for a reload.
  if (puzzle) await page.addInitScript((id) => {
    if (localStorage.getItem("xcube-lab-puzzle") === null) localStorage.setItem("xcube-lab-puzzle", id);
  }, puzzle);
  if (initScript) await page.addInitScript(initScript);
  await page.goto(url);
  await page.waitForFunction(ready, null, { timeout: 60000 });
  await page.waitForTimeout(100);
  if (puzzle) assert.equal(await page.inputValue("#puzzle-picker"), puzzle, "the Lab opens on the test's puzzle");
  const h = helpers(page);
  if (expand) {
    await page.evaluate(() => document.querySelectorAll("[data-sec].collapsed").forEach((s) => s.classList.remove("collapsed")));
    await page.locator("#scene").scrollIntoViewIfNeeded();
    await h.settle();
  }
  const close = async () => {
    if (coverageDir) coverage.push(...(await page.coverage.stopJSCoverage()));
    await context.close();
  };
  return { page, context, errors, close, ...h };
}

/** Reset to solved, if it applies (it is grayed out when solved with no turns), ending a solve if one is under way. */
async function resetToSolved(page) {
  if (await page.$eval("#reset", (b) => b.disabled)) return;
  await page.evaluate(() => document.getElementById("reset").click());
  if (!(await page.$eval("#confirm", (d) => d.hidden))) await page.click("#confirm-yes");
}

/** Picks the solve's order, stopping a solve under way first (the order is chosen between solves). */
async function setOrder(page, mode) {
  if (!(await page.$eval("#guide-stop", (b) => b.disabled))) {
    await page.click("#guide-stop");
    await page.click("#confirm-yes");
  }
  await page.click(`[data-guide-answer="${mode}"]`);
}

/** The step guide's line, and Next step (opening the guide first if it is closed). */
function guideHelpers(page, settle) {
  const line = () => page.$eval("#guide-line", (e) => e.textContent);
  const next = async () => {
    await page.evaluate(() => (document.getElementById("guide").open = true));
    await page.click("#next-step");
    await settle();
  };
  return { line, next };
}

// With SHARD=i/n (1 <= i <= n), only the ith of n shares of the tests is run, so CI can spread
// them over n runners. Node's own --test-shard splits by file, and this is one file. The
// shares are about equal in time: each test, in the order the file declares them, goes to
// the share with the least time so far, by the times in browser-test-times.json (a test not
// listed there counts as the median). Every shard works this out the same way, so each test
// runs in exactly one. `node scripts/browser-test-times.mjs` refreshes the times.
const shard = (() => {
  if (!process.env.SHARD) return null;
  const m = /^(\d+)\/(\d+)$/.exec(process.env.SHARD);
  if (!m || +m[1] < 1 || +m[1] > +m[2]) throw new Error(`SHARD must be i/n with 1 <= i <= n, not "${process.env.SHARD}"`);
  let times = {};
  try {
    times = JSON.parse(readFileSync(new URL("./browser-test-times.json", import.meta.url), "utf8"))[engine] ?? {};
  } catch {}
  const known = Object.values(times).sort((a, b) => a - b);
  const median = known.length ? known[known.length >> 1] : 1;
  const load = new Array(+m[2]).fill(0);
  return {
    index: +m[1] - 1,
    /** The share a test goes to, given in the order the tests are declared. */
    take(name) {
      const i = load.indexOf(Math.min(...load));
      load[i] += Math.max(times[name] ?? median, 1);
      return i;
    },
  };
})();

// A test of the Lab: `body` gets the open page, its helpers and `check`. Every test also
// checks that the page reported no errors.
// A reload that goes on as a fresh page: the restart dump's "Pick up where you left off?" takes
// every tap while it shows, so a test that doesn't ask about it answers it first, Start fresh.
async function reloadFresh(page) {
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe);
  if (await page.locator("#resume").isVisible()) await page.click("#resume-no");
}

function labTest(name, body, options = {}) {
  if (shard && shard.take(name) !== shard.index) return;
  test(name, { timeout: 240000 }, async () => {
    const failures = [];
    const check = (ok, what) => {
      console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
      if (!ok) failures.push(what);
    };
    const lab = await openLab(options);
    try {
      await body({ ...lab, check });
      check(lab.errors.length === 0, `no page errors${lab.errors.length ? ": " + lab.errors.join(" | ") : ""}`);
    } finally {
      await lab.close();
    }
    assert.equal(failures.length, 0, `${failures.length} check(s) failed:\n${failures.join("\n")}`);
  });
}

// A legal sequence with inner and outer turns that leaves the puzzle out of shape. The
// checks that use it confirm all of it played (a refused turn would stop it short).
const MIXED = "F f R U r";
const moved = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 0.02);
const drag = (from, dx, dy) => [["pointerdown", from.x, from.y], ...[1, 2, 3, 4, 5, 6].map((i) => ["pointermove", from.x + (dx * i) / 6, from.y + (dy * i) / 6]), ["pointerup", from.x + dx, from.y + dy]];
const fmt = (v) => v.map((x) => x.toFixed(2)).join(" ");
const messageAtViewTop = (page) => page.$eval("#message", (message) => {
  const view = document.getElementById("scene").getBoundingClientRect();
  const box = message.getBoundingClientRect();
  return !message.hidden && box.height > 0 && box.top >= view.top && box.top <= view.top + 12 &&
    box.left >= view.left && box.right <= view.right && Math.abs(box.left + box.right - view.left - view.right) < 2;
});

function helpers(page) {
  const probe = (fn, ...args) => page.evaluate(([f, a]) => window.xcubeProbe[f](...a), [fn, args]);
  const settle = async (timeout = 30000) => {
    await page.waitForFunction(() => window.xcubeProbe.idle(), null, { timeout });
    await page.waitForTimeout(100);
  };
  // Clicking a button scrolls the page to it, so bring the 3D view back before aiming at it.
  const startFresh = async () => {
    await resetToSolved(page);
    await page.evaluate(() => document.querySelector('[data-view="home"]').click());
    await page.locator("#scene").scrollIntoViewIfNeeded();
    await settle();
  };
  // The status chips in words: "Solved", "X shape" or "Out of shape", and the outer turns that can turn.
  const status = () =>
    page.$eval("#status", (s) => {
      const shape = s.dataset.solved === "true" ? "Solved X shape" : s.dataset.shape === "out" ? "Out of shape" : "X shape";
      const outer = [...s.querySelectorAll("[data-outer]")].filter((c) => c.classList.contains("on")).map((c) => c.dataset.outer).join("");
      return `${shape}; outer ${outer}`;
    });
  const counter = () => page.$eval("#counter", (c) => c.textContent.replace(/\s/g, ""));
  const hold = () => page.$eval("#hold", (e) => e.textContent);
  const turnList = () => page.$$eval("#history .tok", (els) => els.map((e) => e.textContent).join(" "));
  const waitForCounter = (text, timeout = 60000) =>
    page.waitForFunction((t) => document.getElementById("counter")?.textContent?.replace(/\s/g, "") === t, text, { timeout });
  // Types turns into the field, loads them and plays them to the end.
  const play = async (alg) => {
    await page.fill("#alg", alg);
    await page.click("#load");
    await page.click("#last");
    await settle();
  };

  // Every sticker visible in the 3D view is drawn where the model puts it, in its color:
  // sample a grid of points; for each one that lands on a sticker, the ID pass names its
  // piece, whose mesh gives the slot and facing it is drawn at. The model must have
  // that piece in that slot, and the flat-color pass must match the model's color. And
  // the other way round: every sticker the model turns toward the camera must be drawn.
  const sweep3d = () =>
    page.evaluate(() => {
      const P = window.xcubeProbe;
      const hits = P.scan3d(6);
      const wrong = hits
        .filter((h) => h.slot === "?" || h.piece !== h.modelPiece || h.color !== P.model(h.slot, h.face))
        .map((h) => `${h.slot}/${h.face}: drawn piece ${h.piece} in ${h.color}, model has piece ${h.modelPiece} in ${h.slot === "?" ? "?" : P.model(h.slot, h.face)}`);
      return { stickers: new Set(hits.map((h) => h.slot + "/" + h.face)).size, wrong: [...wrong, ...P.missing3d().map((m) => "missing " + m)] };
    });
  // The flat view: each face shows exactly the cells of that face, each in the model's color.
  const sweepFlat = () =>
    page.evaluate(() => {
      const P = window.xcubeProbe;
      const counts = {};
      const wrong = [];
      for (const face of ["U", "D", "F", "B", "R", "L"]) {
        counts[face] = 0;
        P.flatFace(face).forEach((cells, row) =>
          cells.forEach((h, col) => {
            if (!h || h.plastic) return;
            counts[face]++;
            const want = h.slot === "?" ? "?" : P.model(h.slot, h.face) ?? "unstickered";
            if (h.face !== face || h.piece !== h.modelPiece || h.color !== want) wrong.push(`${face}[${row},${col}] = piece ${h.piece} at ${h.slot}/${h.face} in ${h.color}; model has piece ${h.modelPiece} in ${want}`);
          }),
        );
      }
      return { counts, wrong };
    });

  // The pointer events are sent from inside the page, so a gesture keeps its pace however
  // slowly the browser draws: without a GPU a frame can take most of a second, and
  // Playwright's mouse waits for a frame after each event, which would make every swipe a
  // hold. A step is [type, x, y] or a pause in milliseconds.
  const gesture = async (steps, waitForIdle = true) => {
    await page.evaluate(async (steps) => {
      const c = document.getElementById("scene");
      for (const st of steps) {
        if (typeof st === "number") {
          await new Promise((r) => setTimeout(r, st));
          continue;
        }
        const [type, x, y] = st;
        c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
      }
    }, steps);
    if (waitForIdle) await settle();
  };
  const swipe = (from, dx, dy) => gesture(drag(from, dx, dy));
  // Sets an effect switch the way a tap would.
  const flip = (id, on) =>
    page.evaluate(([id, on]) => {
      const el = document.getElementById(id);
      el.checked = on;
      el.dispatchEvent(new Event("change"));
    }, [id, on]);

  return { probe, settle, startFresh, status, counter, hold, turnList, waitForCounter, play, sweep3d, sweepFlat, gesture, swipe, flip };
}

// ---- Startup and layout.

labTest("startup: the X-Cube uses volume shading on its first frame", async ({ page, check, probe }) => {
  await page.waitForFunction(() => window.xcubeProbe.drawCount().view > 0);
  const starts = await page.evaluate(() => window.__volumeShaderFrames);
  check(starts.includes(0), "the first frame submits a volume shader");
  const debug = JSON.parse(await probe("debugInfo"));
  check(debug.shaderWarmup.firstFrameMs.xcube > 0 && !("drawingTrial" in debug) && !("frameTimes" in debug),
    "Copy debug info keeps first-frame timing and drops the trial data");
}, {
  url: hostedUrl,
  expand: false,
  initScript: () => {
    localStorage.setItem("xcube-lab-new-shading", "0");
    window.__volumeShaderFrames = [];
    const shaderSource = WebGL2RenderingContext.prototype.shaderSource;
    WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
      if (source.includes("volumeAmbientLight")) window.__volumeShaderFrames.push(window.xcubeProbe?.drawCount().view ?? 0);
      shaderSource.call(this, shader, source);
    };
  },
});

labTest(
  "startup: three.js loads, the 3D view draws the cube, and the page fits 390 px",
  async ({ page, check }) => {
    check(true, `three.js r${await page.evaluate(() => window.THREE.REVISION)} loaded`);
    const renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      return gl ? gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : "no WebGL 2";
    });
    check(true, `${engine} draws WebGL with: ${renderer}`);
    const expected = engine === "chromium" ? process.env.EXPECT_RENDERER : undefined;
    if (expected) check(renderer.includes(expected), `Chromium draws with ${expected}`);

    // The probe is installed before the startup notice lets the first frame draw.
    await page.waitForFunction(() => window.xcubeProbe.drawCount().view > 0);
    // The 3D view really draws: sample the canvas right after a frame renders (the
    // drawing buffer is not preserved, so it must be read in the same frame). At rest no
    // frame is drawn, so one is asked for (any probe call asks), and the Lab's own frame
    // callback, asked for first, runs before this one.
    const drawn = await page.evaluate(
      () =>
        new Promise((done) =>
          window.xcubeProbe.state() &&
          requestAnimationFrame(() => {
            const src = document.querySelector("canvas");
            const c = document.createElement("canvas");
            c.width = c.height = 64;
            const g = c.getContext("2d");
            g.drawImage(src, 0, 0, 64, 64);
            const d = g.getImageData(0, 0, 64, 64).data;
            const colors = new Set();
            for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) colors.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
            done(colors.size);
          }),
        ),
    );
    check(drawn >= 20, `3D view draws the cube (${drawn} distinct colors sampled)`);

    const [scrollW, clientW] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    check(scrollW <= clientW, `no sideways scrolling at 390 px (page ${scrollW} px wide)`);
  },
  { expand: false },
);

labTest("appearance: Light, Dark and Auto set the page's colors, and the choice is kept", async ({ page, check }) => {
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const chosen = () => page.evaluate(() => document.getElementById("appearance").dataset.value);
  const choose = async (value) => {
    if (await page.locator("#render-pop").isHidden()) await page.click("#render-btn");
    for (let i = 0; i < 3 && await chosen() !== value; i++) await page.click("#appearance");
  };
  await page.emulateMedia({ colorScheme: "light" });
  const light = await bg();
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await bg();
  check(light !== dark && await chosen() === "auto", `Auto is the default and follows the device (${light} light, ${dark} dark)`);
  await choose("light");
  check(await bg() === light, "Light keeps the light colors on a device set to dark");
  check(await page.locator("#render-pop").isVisible(), "the Display panel stays open while choosing");
  check(await page.textContent("#appearance") === "Light" && await page.getAttribute("#appearance", "aria-label") === "Appearance: Light", "the switch says which it is");
  const rows = await page.$$eval("#render-pop > label, #appearance", (els) => els.map((e) => e.getBoundingClientRect().left));
  check(rows.every((left) => left === rows[0]), "Appearance is a row in the switches' column");
  const aligned = await page.evaluate(() => {
    const textLeft = (node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().left; };
    const box = document.querySelector(".tri-box").getBoundingClientRect(), check = document.getElementById("glow").getBoundingClientRect();
    const glowText = [...document.getElementById("glow").parentElement.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    return { box: [box.left, box.width, box.top + box.height / 2], check: [check.left, check.width], text: [textLeft(document.getElementById("appearance-value")), textLeft(glowText)],
      middle: (() => { const t = document.getElementById("appearance-value").getBoundingClientRect(); return t.top + t.height / 2; })() };
  });
  check(Math.abs(aligned.box[0] - aligned.check[0]) < 0.5 && Math.abs(aligned.box[1] - aligned.check[1]) < 0.5 && Math.abs(aligned.text[0] - aligned.text[1]) < 0.5 && Math.abs(aligned.box[2] - aligned.middle) < 1.5,
    `its box and words line up with the switches' (${JSON.stringify(aligned)})`);
  const widths = await page.$$eval("#render-pop > label, #appearance", (els) => els.map((e) => e.getBoundingClientRect().width));
  check(widths[widths.length - 1] <= Math.max(...widths.slice(0, -1)), "Appearance does not widen the panel");
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe);
  check(await chosen() === "light" && await bg() === light, "Light is kept on the device");
  await page.emulateMedia({ colorScheme: "light" });
  await choose("dark");
  check(await bg() === dark, "Dark keeps the dark colors on a device set to light");
  await choose("auto");
  check(await bg() === light && await page.evaluate(() => localStorage.getItem("xcube-lab-appearance")) === null,
    "Auto follows the device again and keeps no choice");
  await page.emulateMedia({ colorScheme: "dark" });
  check(await bg() === dark, "Auto follows a change in the device's setting");
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  check(scrollWidth <= clientWidth, `the page does not scroll sideways (${scrollWidth} > ${clientWidth})`);
}, { url: hostedUrl });

labTest(
  "layout: panels and messages open over the page without moving it",
  async ({ page, check }) => {
    // The ⓘ and Display buttons open panels over the view, and messages float over the page:
    // none of them changes the layout. A tap elsewhere closes a panel; a tap dismisses a message.
    const pageHeight = () => page.evaluate(() => document.documentElement.scrollHeight);
    const isShown = (id) => page.$eval(`#${id}`, (e) => !e.hidden && getComputedStyle(e).display !== "none");
    const h0 = await pageHeight();
    await page.click("#render-btn");
    // Where an edge label lies under the Display panel, the panel is what shows.
    const covered = await page.evaluate(() => {
      const pop = document.getElementById("render-pop").getBoundingClientRect();
      return [...document.querySelectorAll(".cmp")].flatMap((c) => {
        const r = c.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (x < pop.left || x > pop.right || y < pop.top || y > pop.bottom || getComputedStyle(c).opacity === "0") return [];
        return [document.elementFromPoint(x, y)?.closest("#render-pop") ? "pop" : c.textContent];
      });
    });
    check(covered.every((c) => c === "pop"), `the Display panel draws over the edge labels (${covered.join() || "none under it"})`);
    const renderOpen = { shown: await isShown("render-pop"), boxes: await page.$$eval("#render-pop input[type=checkbox]", (els) => els.length), height: await pageHeight() };
    await page.click("#info-btn");
    const infoOpen = { shown: await isShown("info-pop"), renderClosed: !(await isShown("render-pop")), height: await pageHeight() };
    await page.mouse.click(5, 600); // a tap elsewhere closes the open panel
    await page.click(`[data-tab="flat"]`);
    await page.waitForTimeout(800);
    await page.click("#flat-info-btn");
    const flatOpen = { shown: await isShown("flat-info-pop"), infoClosed: !(await isShown("info-pop")), height: await pageHeight(), text: await page.$eval("#flat-info-pop", (e) => e.textContent) };
    await page.mouse.click(5, h0 - 5 > 600 ? 600 : 300);
    const allClosed = !(await isShown("info-pop")) && !(await isShown("render-pop")) && !(await isShown("flat-info-pop"));
    const flatLegendInFlow = await page.$$eval("[data-sec=flat] .legend", (els) => els.length);
    check(
      renderOpen.shown && renderOpen.boxes === 6 && infoOpen.shown && infoOpen.renderClosed && flatOpen.shown && flatOpen.infoClosed && /no sticker/.test(flatOpen.text) && flatLegendInFlow === 0 && allClosed && renderOpen.height === h0 && infoOpen.height === h0 && flatOpen.height === h0,
      `the Display panel and both ⓘ panels (3D and flat view) open over the views without moving the page (height ${h0} px), one at a time, and close on a tap elsewhere`,
    );
    // A message that shows at once (copying waits on the clipboard, which may never answer here).
    await page.evaluate(() => document.getElementById("shuffle").click());
    await page.waitForFunction(() => !document.getElementById("message").hidden, null, { timeout: 5000 }).catch(() => {});
    const floating = { shown: await isShown("message"), fixed: await page.$eval("#message", (e) => getComputedStyle(e).position), height: await pageHeight() };
    await page.click("#message");
    const msgGone = !(await isShown("message"));
    check(floating.shown && floating.fixed === "fixed" && floating.height === h0 && msgGone, `a message floats over the page (${floating.fixed}) without moving it, and a tap dismisses it`);
  },
  { expand: false },
);

labTest(
  "layout: the playback strip, the panels' order, notes and buttons",
  async ({ page, check }) => {
    // The strip under the 3D view holds the turn list, the playback buttons and the speed,
    // outside the panels. The tabs name the panels in their order.
    const strip = await page.evaluate(() => {
      const dock = document.getElementById("dock");
      const els = ["#history", ".transport", "#speed"].map((q) => dock.querySelector(q));
      const inOrder = els.every(Boolean) && els.every((el, i) => i === 0 || els[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      return inOrder && !document.getElementById("stack-col").contains(dock);
    });
    check(strip, "the strip holds the turn list, the playback buttons and the speed, outside the panels");
    const tabs = await page.$$eval("#tabs [data-tab]", (els) => els.map((t) => `${t.textContent}>${document.getElementById(t.getAttribute("aria-controls"))?.dataset.sec}`).join());
    const panels = await page.$$eval("#stack-col > .panel", (els) => els.map((e) => e.dataset.sec).join());
    check(tabs === "Start>start,Turn>turn,Algorithms>algs,Solve>solve,Flat>flat,Debug>debug" && panels === "start,turn,algs,solve,flat,debug", `the tabs name the panels in order (${tabs}; ${panels})`);
    // The Start panel: the ways to set the start, then saved positions and the state code. The
    // Solve panel: the order and Start solving, then the step's buttons and its text.
    const inOrder = (secId, qs) =>
      page.evaluate(([id, list]) => {
        const sec = document.getElementById(id);
        const els = list.map((q) => sec.querySelector(q));
        return els.every(Boolean) && els.every((el, i) => i === 0 || els[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      }, [secId, qs]);
    check(await inOrder("panel-start", ["#shuffle", "#reset", "#edit-start", "#clear", "#saved-list", "details.code-box"]), "the Start panel has Shuffle, Solved, Edit puzzle and Start from here, then saved positions and the state code");
    check(await inOrder("guide", [".guide-answers", "#next-step", "#guide-line"]), "the Solve panel has the order, Start solving, then the step's text");
    check(await page.$eval("#next-step", (b) => b.disabled), "with the puzzle solved, Start solving is grayed out");
    await page.fill("#alg", "R U");
    await page.click("#load");
    await page.click("#fwd");
    await page.click("#fwd");
    await page.click("#clear");
    await page.click("#next-step");
    await page.waitForFunction(() => window.xcubeProbe.idle(), null, { timeout: 30000 });
    const btnRows = await page.$$eval(".guide-btns .btn", (els) => new Set(els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => Math.round(e.getBoundingClientRect().top))).size);
    check(btnRows === 1, "while solving, the four step buttons share one row at phone width");
    // iOS zooms into a focused text field whose text is under 16px.
    const small = await page.$$eval('input[type="text"]', (els) => els.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id));
    check(small.length === 0, `every text field's text is at least 16px, so iOS doesn't zoom in (${small.join() || "none smaller"})`);
    // The turn list is one row that scrolls sideways, keeping the current turn in sight.
    await page.fill("#alg", "(R U R' U')6");
    await page.click("#load");
    await page.click("#fwd");
    for (let i = 0; i < 20; i++) await page.click("#fwd");
    await page.waitForFunction(() => window.xcubeProbe.idle(), null, { timeout: 30000 });
    const row = await page.evaluate(() => {
      const h = document.getElementById("history"), cur = h.querySelector(".tok.cur");
      const hr = h.getBoundingClientRect(), cr = cur.getBoundingClientRect();
      return { oneRow: h.scrollHeight <= h.clientHeight + 1 && hr.height < 44, scrolls: h.scrollWidth > h.clientWidth, curShown: cr.left >= hr.left - 1 && cr.right <= hr.right + 1 };
    });
    check(row.oneRow && row.scrolls && row.curShown, `the turn list is one row, scrolled to keep the current turn in sight (${JSON.stringify(row)})`);
    check((await page.$eval("[data-sec=turn] h2", (h) => h.textContent)) === "Turn the puzzle", 'the turn buttons\' panel is "Turn the puzzle"');
    // The slice and rotate notes sit to the right of their buttons, on the same row, no taller than it.
    const notes = await page.evaluate(() =>
      ["#slice-turns .pad-note", "#rotation-turns .pad-note"].map((selector) => {
        const element = document.querySelector(selector);
        const note = element.getBoundingClientRect();
        const keys = [...element.parentElement.querySelectorAll(".mv")].map((b) => b.getBoundingClientRect());
        const last = keys.at(-1);
        return note.left >= last.right && note.top >= last.top - 1 && note.bottom <= last.bottom + 1;
      }),
    );
    const unitsWhole = await page.$$eval(".pad-note > span", (els) => els.length === 6 && els.every((e) => e.getClientRects().length === 1));
    const infoLook = await page.$$eval(".tool-btn.info", (els) =>
      els.map((e) => { const cs = getComputedStyle(e); return [cs.borderTopColor, cs.backgroundColor].join("/"); }),
    );
    check(infoLook.length === 6 && infoLook.every((v) => v === "rgba(0, 0, 0, 0)/rgba(0, 0, 0, 0)"), "the ⓘ buttons, Display, Undo and Reset zoom show just their icons, with no button edge or fill");
    check(unitsWhole, "the notes break lines only between units like \"M like L,\", never inside one");
    check(notes.every(Boolean) && (await page.$$eval("[data-sec=turn] .legend", (els) => els.length)) === 0, `the M/E/S and x/y/z notes sit beside their buttons (${notes})`);
    // The turn field's example text fits inside it at phone width.
    const hintFit = await page.evaluate(() => {
      const el = document.getElementById("alg");
      const cs = getComputedStyle(el);
      const g = document.createElement("canvas").getContext("2d");
      g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return [Math.ceil(g.measureText(el.placeholder).width), Math.floor(room)];
    });
    check(hintFit[0] <= hintFit[1], `the turn field's example fits (${hintFit[0]} of ${hintFit[1]} px)`);
  },
  { expand: false },
);

for (const [layout, viewport] of [["a phone", { width: 390, height: 844 }], ["a wide screen", { width: 1366, height: 972 }]]) {
  labTest(`layout: on ${layout}, a puzzle that hides panels before the one in view leaves that one in view`, async ({ page, check }) => {
    await page.click("#info-btn");
    await page.click("#debug-panel-on");
    await page.keyboard.press("Escape");
    if (viewport.width < 900) await page.click('[data-tab="debug"]');
    else await page.$eval("#panel-debug", (e) => e.scrollIntoView());
    await page.waitForTimeout(300);
    // The Debug panel's place: on a phone, its left against the row's; on a wide screen, its top.
    const where = () => page.evaluate(() => {
      const panel = document.getElementById("panel-debug").getBoundingClientRect();
      const stack = document.getElementById("stack-col").getBoundingClientRect();
      return { left: Math.round(panel.left - stack.left), top: Math.round(panel.top), tab: document.querySelector('#tabs [aria-selected="true"]')?.dataset.tab };
    });
    const before = await where();
    for (const id of ["axis", "xcube"]) {
      await page.selectOption("#puzzle-picker", id);
      await page.waitForFunction(() => window.xcubeProbe.idle(), null, { timeout: 60000 });
      await page.waitForTimeout(300);
      const now = await where();
      // On a phone the panels' row may move down as the hold line wraps: only its sideways scroll counts.
      check(now.tab === before.tab && Math.abs(now.left - before.left) < 3 && (viewport.width < 900 || Math.abs(now.top - before.top) < 3),
        `after the ${id === "axis" ? "Axis Cube, without the Solve and Flat panels" : "X-Cube, with them back"}, the Debug panel is where it was (${JSON.stringify(before)} → ${JSON.stringify(now)})`);
    }
  }, { context: { viewport } });
}

labTest(
  "layout: on a phone the page doesn't scroll; tabs, swipes and a slide along the tabs pick the panel; the 3D view stays put",
  async ({ page, check }) => {
    const fits = await page.evaluate(() => [document.documentElement.scrollHeight, innerHeight]);
    check(fits[0] <= fits[1], `the page is one screen tall (${fits[0]} of ${fits[1]} px)`);
    const scene0 = await page.$eval("#scene", (e) => JSON.stringify(e.getBoundingClientRect()));
    const state = () =>
      page.evaluate(() => {
        const stack = document.getElementById("stack-col").getBoundingClientRect();
        const sel = document.querySelector('#tabs [aria-selected="true"]')?.dataset.tab;
        const inView = [...document.querySelectorAll("#stack-col > .panel")].filter((p) => Math.abs(p.getBoundingClientRect().left - stack.left) < 3).map((p) => p.dataset.sec);
        return { sel, inView: inView.join() };
      });
    // Waits until the panel in view stops moving (a smooth scroll can take a while here).
    const landed = (tab) =>
      page
        .waitForFunction(
          (t) => {
            const stack = document.getElementById("stack-col");
            const p = document.querySelector(`#stack-col > [data-sec="${t}"]`);
            return Math.abs(p.getBoundingClientRect().left - stack.getBoundingClientRect().left) < 3 && document.querySelector('#tabs [aria-selected="true"]')?.dataset.tab === t;
          },
          tab,
          { timeout: 5000 },
        )
        .catch(() => {});
    const seen = [];
    for (const tab of ["turn", "algs", "solve", "flat", "start"]) {
      await page.click(`[data-tab="${tab}"]`);
      await landed(tab);
      const st = await state();
      seen.push(st.sel === tab && st.inView === tab);
    }
    const scene1 = await page.$eval("#scene", (e) => JSON.stringify(e.getBoundingClientRect()));
    check(seen.every(Boolean) && scene0 === scene1, `each tab brings its panel into view, and the 3D view stays put (${seen})`);
    // A swipe across the panels selects the tab of the panel it lands on.
    await page.evaluate(() => {
      const stack = document.getElementById("stack-col");
      stack.scrollLeft = document.getElementById("panel-flat").getBoundingClientRect().left - stack.getBoundingClientRect().left + stack.scrollLeft;
    });
    await landed("flat");
    const swiped = await state();
    check(swiped.sel === "flat" && swiped.inView === "flat", `scrolling the panels selects the tab of the one in view (${JSON.stringify(swiped)})`);
    // Sliding a finger along the tab row selects each tab it passes.
    const at = (tab) => page.$eval(`[data-tab="${tab}"]`, (b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const a = await at("start"), b = await at("algs");
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 6, a.y);
    await page.mouse.up();
    await landed("algs");
    const slid = await state();
    check(slid.sel === "algs" && slid.inView === "algs", `a slide along the tabs selects the tab it ends on (${JSON.stringify(slid)})`);
    // The panel shown is kept on the device.
    await reloadFresh(page);
    await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
    await landed("algs");
    const reloaded = await state();
    check(reloaded.sel === "algs" && reloaded.inView === "algs", `the panel shown is kept after a reload (${JSON.stringify(reloaded)})`);
  },
  { url: hostedUrl, expand: false },
);

labTest(
  "layout: on an iPhone-sized screen the tab follows a swipe as it moves, every turn button shows, and the flat view shows whole",
  async ({ page, check, settle }) => {
    // An iPhone in the Claude app: 844 px tall, less the app's bar and the home indicator.
    await page.addStyleTag({ content: ":root { padding-top: 100px !important; padding-bottom: 34px !important; }" });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.waitForTimeout(300);
    const views = await page.$$eval(".views .btn", (els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent).join());
    check(views === "Home", `of the view buttons only Home shows; the edge labels give the rest (${views})`);
    // Over the 3D view: the edge labels, and the corner buttons. Undo shows once there
    // is a turn to undo; Reset zoom shows only away from the fitted view.
    const corners = await page.$$eval(".stage > .corner", (els) => els.map((e) => `${e.id}:${e.hidden ? "hidden" : "shown"}`).join());
    check(corners === "info-btn:shown,render-btn:shown,undo:hidden,zoom-reset:hidden", `ⓘ and Display show; Undo and Reset zoom stay hidden until needed (${corners})`);
    // Part-way through a swipe to the next panel, its tab is already the marked one.
    const mid = await page.evaluate(async () => {
      const stack = document.getElementById("stack-col");
      stack.style.scrollSnapType = "none";
      const to = document.getElementById("panel-turn").getBoundingClientRect().left - stack.getBoundingClientRect().left + stack.scrollLeft;
      stack.dispatchEvent(new Event("touchstart"));
      stack.scrollLeft = to * 0.6;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const out = { sel: document.querySelector('#tabs [aria-selected="true"]').dataset.tab, at: Math.round((stack.scrollLeft / to) * 100) };
      stack.style.scrollSnapType = "";
      return out;
    });
    check(mid.sel === "turn" && mid.at > 50 && mid.at < 70, `60% of the way to the next panel its tab is marked (${JSON.stringify(mid)})`);
    await page.click(`[data-tab="turn"]`);
    await page.waitForTimeout(800);
    const turn = await page.evaluate(() => {
      const box = document.getElementById("stack-col").getBoundingClientRect();
      const keys = [...document.querySelectorAll("#panel-turn .mv, [data-mod]")].map((b) => b.getBoundingClientRect());
      return { n: keys.length, shown: keys.every((r) => r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left - 1 && r.right <= box.right + 1) };
    });
    check(turn.n === 21 && turn.shown, `the turn amount and all ${turn.n - 3} turn buttons show without scrolling`);
    await page.click(`[data-tab="flat"]`);
    await page.waitForTimeout(800);
    for (const id of PUZZLES.filter((p) => p.flatView).map((p) => p.id)) {
      await page.selectOption("#puzzle-picker", id);
      await settle();
      const flat = await page.evaluate(() => {
        const panel = document.getElementById("panel-flat"), pr = panel.getBoundingClientRect();
        const faces = [...document.querySelectorAll("#net .netface")].map((f) => f.getBoundingClientRect());
        const info = document.getElementById("flat-info-btn").getBoundingClientRect(), wrap = document.querySelector(".net-wrap").getBoundingClientRect();
        return {
          whole: panel.scrollHeight <= panel.clientHeight + 1 && faces.every((r) => r.top >= pr.top && r.bottom <= pr.bottom),
          infoInside: info.top >= wrap.top && info.bottom <= wrap.bottom && info.right <= wrap.right,
          clear: faces.every((r) => r.right <= info.left || r.top >= info.bottom || r.bottom <= info.top),
        };
      });
      check(flat.whole && flat.infoInside && flat.clear, `${id}: the flat view shows whole, with its ⓘ inside it and clear of the faces (${JSON.stringify(flat)})`);
    }
  },
  { expand: false, context: { viewport: { width: 390, height: 844 } } },
);

labTest(
  "turn buttons: the Turn panel's ⓘ explains the notation, with what is the WCA's, and fits a phone",
  async ({ page, check }) => {
    await page.click(`[data-tab="turn"]`);
    await page.waitForTimeout(800);
    const before = await page.$$eval(".mv", (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)).join());
    await page.click("#turn-info-btn");
    const pop = await page.evaluate(() => {
      const p = document.getElementById("turn-info-pop");
      const r = p.getBoundingClientRect();
      return {
        shown: !p.hidden && r.height > 0,
        rows: [...p.querySelectorAll("dt")].map((e) => e.textContent),
        text: p.textContent,
        inside: r.left >= 0 && r.right <= innerWidth,
        scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        expanded: document.getElementById("turn-info-btn").getAttribute("aria-expanded"),
      };
    });
    check(pop.shown && pop.expanded === "true", "a tap on the Turn panel's ⓘ opens the notation help");
    check(["R L U D F B", "r l u d f b", "E", "M", "S", "x y z"].every((n) => pop.rows.includes(n)) && !pop.rows.includes("H"), `it lists the X-Cube's turns (${pop.rows.join(" | ")})`);
    check(/WCA/.test(pop.text) && /r l u d f b are the Lab's own/.test(pop.text), "it says which notation is the WCA's standard and which isn't");
    check(pop.inside && pop.scroll, "it fits the phone's width, with no sideways scrolling");
    const after = await page.$$eval(".mv", (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)).join());
    check(after === before, "the ⓘ's panel opens over the turn buttons without moving them");
    await page.mouse.click(5, 5);
    check(await page.$eval("#turn-info-pop", (e) => e.hidden), "a tap elsewhere closes it");
  },
  { expand: false, context: { viewport: { width: 390, height: 844 } } },
);

labTest(
  "layout: on a phone the safe areas are kept clear once, and the page still fits one screen",
  async ({ page, check }) => {
    // Stand-ins for an iPhone's safe-area insets, as the artifact host's skeleton pads the
    // root by them (in the Claude app the top one also covers the app's own bar).
    await page.addStyleTag({ content: ":root { padding-top: 100px !important; padding-bottom: 34px !important; }" });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const stage = document.querySelector(".stage").getBoundingClientRect();
      const stack = document.getElementById("stack-col").getBoundingClientRect();
      return { stageTop: Math.round(stage.top), stackBottom: Math.round(stack.bottom), h: innerHeight, scroll: document.documentElement.scrollHeight };
    });
    check(m.stageTop >= 100 && m.stageTop <= 112, `the 3D view starts just below the top inset, not two insets down (${m.stageTop} px)`);
    check(m.stackBottom <= m.h - 34 && m.scroll <= m.h, `the panels end above the bottom inset and the page is one screen tall (${m.stackBottom} of ${m.h} px; page ${m.scroll} px)`);
  },
  { expand: false },
);

labTest(
  "layout: on a wide screen the panels stack beside the 3D view, with no tabs, and each collapses from its heading",
  async ({ page, check }) => {
    const wide = await page.evaluate(() => {
      const scene = document.getElementById("scene").getBoundingClientRect();
      const stack = document.getElementById("stack-col").getBoundingClientRect();
      const tabs = getComputedStyle(document.getElementById("tabs")).display;
      const panels = [...document.querySelectorAll("#stack-col > .panel:not([hidden])")].map((p) => p.getBoundingClientRect());
      const stacked = panels.every((r, i) => i === 0 || r.top >= panels[i - 1].bottom - 1);
      return { beside: stack.left >= scene.right, tabs, stacked };
    });
    check(wide.beside && wide.tabs === "none" && wide.stacked, `the panels stack in a column right of the 3D view, and the tabs are hidden (${JSON.stringify(wide)})`);
    const sections = await page.$$eval("[data-sec]:not([hidden])", (els) => els.map((e) => e.getAttribute("data-sec")));
    for (const s of sections) await page.click(`[data-sec=${s}] h2`);
    const collapsed = await page.$$eval("[data-sec].collapsed", (els) => els.length);
    check(collapsed === sections.length && sections.length > 0, `all ${sections.length} sections collapse`);
  },
  { expand: false, context: { viewport: { width: 1200, height: 900 } } },
);

// ---- Turns and undo.

labTest("turns: an algorithm plays and is listed; a blocked outer turn is refused; the edge 3-cycle keeps the X shape", async ({ page, check, status }) => {
  check((await status()).includes("Solved"), "starts solved and in X shape");

  // Run an algorithm and wait for it to finish playing.
  await page.fill("#alg", "R U");
  await page.click("#load");
  await page.click("#last"); // play
  await page.waitForFunction(() => document.getElementById("counter")?.textContent?.replace(/\s/g, "") === "2/2", null, { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById("last")?.textContent === "▶", null, { timeout: 30000 });
  const tokens = await page.$$eval("#history .tok", (els) => els.map((e) => e.textContent).join(" "));
  check(tokens === "R U", `turn list shows "R U" (got "${tokens}")`);
  check((await status()).includes("Out of shape"), "R U leaves the puzzle out of shape");
  const cur = await page.$eval("#history .tok.cur", (e) => {
    const c = getComputedStyle(e), h = document.getElementById("history").getBoundingClientRect(), r = e.getBoundingClientRect();
    return { outline: c.outlineStyle, shadow: c.boxShadow, inside: r.left >= h.left && r.right <= h.right && r.top >= h.top };
  });
  check(cur.outline === "none" && cur.shadow.includes("inset") && cur.inside, `current turn is marked inside its chip, so the list can't clip it (outline ${cur.outline}, shadow "${cur.shadow}")`);

  // A blocked outer turn is refused with a reason.
  await resetToSolved(page);
  await page.fill("#alg", "R f");
  await page.click("#load");
  const msg = await page.$eval("#message", (m) => m.textContent ?? "");
  check(/f\)?: extension has 6\/9 pieces/.test(msg), `outer turn after R is refused (message: "${msg}")`);

  // Baum's edge 3-cycle (white-up grip) returns to the X shape.
  await resetToSolved(page);
  await page.fill("#alg", "R' S' R b R' S R b'");
  await page.click("#load");
  await page.click("#last");
  await page.waitForFunction(() => document.getElementById("last")?.textContent === "▶", null, { timeout: 60000 });
  check((await status()).includes("X shape"), "edge 3-cycle keeps the X shape");
});

labTest("undo: takes back the last turn, and a turn pressed while an undo waits also takes effect", async ({ page, check, status, waitForCounter }) => {
  check(await page.$eval("#undo", (b) => b.hidden), "with no turn to undo, there is no Undo button");
  await page.evaluate(() => document.querySelector('[data-move="R"]').click());
  await waitForCounter("1/1", 30000);
  check(!(await page.$eval("#undo", (b) => b.hidden)), "after a turn, Undo shows in the 3D view's corner");
  await page.click("#undo");
  await waitForCounter("0/0", 30000);
  await page.waitForTimeout(1000);
  check((await status()).includes("Solved"), "undo takes back the last turn");

  // A turn pressed while an undo is still waiting to animate: both take effect.
  await page.evaluate(() => document.querySelector('[data-move="R"]').click());
  await waitForCounter("1/1", 30000);
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    document.getElementById("undo").click();
    document.querySelector('[data-move="F"]').click();
  });
  await page.waitForTimeout(1500);
  const afterRace = await page.$$eval("#history .tok", (els) => els.map((e) => e.textContent).join(" "));
  const raceStatus = await page.$$eval("#status [data-outer]", (els) => els.map((e) => e.title).join("; ")); // which outer turns are allowed
  check(afterRace === "F" && /l refuses: 6 of 9/.test(raceStatus) && /r refuses: 6 of 9/.test(raceStatus), `undo then an immediate F leaves just F (turns "${afterRace}"; ${raceStatus})`);
}, { motion: true });

// ---- What is drawn where (window.xcubeProbe, see the end of src/web/main.ts).

labTest("drawing: the 3D view draws every sticker in place and in the model's color, and sticker positions point at their stickers", async ({ page, check, probe, settle, startFresh, sweep3d }) => {
  let sw = await sweep3d();
  check(sw.stickers >= 45 && sw.wrong.length === 0, `3D view, solved: ${sw.stickers} stickers each drawn in place and in the model's color${sw.wrong.length ? ": " + sw.wrong.slice(0, 4).join("; ") : ""}`);
  await page.fill("#alg", MIXED);
  await page.click("#load");
  await page.click("#last"); // play
  await settle();
  sw = await sweep3d();
  const mixedTurns = await probe("turns");
  check(mixedTurns === MIXED && sw.stickers >= 30 && sw.wrong.length === 0, `3D view after ${mixedTurns}: ${sw.stickers} stickers in place and in the model's color${sw.wrong.length ? ": " + sw.wrong.slice(0, 4).join("; ") : ""}`);

  // Aiming at a named sticker finds that sticker.
  await startFresh();
  const aimed = await page.evaluate(() => {
    const P = window.xcubeProbe;
    const out = [];
    for (const [slot, face] of [["Fx", "F"], ["UFR", "U"], ["Rx", "R"], ["Fx.UR", "U"], ["Rx.F", "F"]]) {
      const p = P.sticker(slot, face);
      const h = p && P.at3d(p.x, p.y);
      if (!h || h.slot !== slot || h.face !== face) out.push(`${slot}/${face} -> ${JSON.stringify(h)}`);
    }
    return out;
  });
  check(aimed.length === 0, `sticker positions point at their stickers${aimed.length ? ": " + aimed.join("; ") : ""}`);
});

labTest("drawing: a resized view projects stickers with the fitted camera before rendering", async ({ page, check }) => {
  const result = await page.evaluate(() => {
    const p = window.xcubeProbe;
    const distanceBefore = p.cameraDistance();
    document.querySelector("#scene").style.setProperty("height", "300px", "important");
    window.dispatchEvent(new Event("resize"));
    const distanceAfter = p.cameraDistance();
    const before = p.sticker("Lx.UF", "U");
    p.reflectionFrame(2, 64, 64);
    const after = p.sticker("Lx.UF", "U");
    return { distanceBefore, distanceAfter, before, after };
  });
  check(Math.abs(result.distanceAfter - result.distanceBefore) > 0.1,
    `resizing fits the camera again (${result.distanceBefore} → ${result.distanceAfter})`);
  check(Math.hypot(result.after.x - result.before.x, result.after.y - result.before.y) < 0.1,
    `the sticker projects to the same spot before and after the next draw (${JSON.stringify(result.before)} → ${JSON.stringify(result.after)})`);
}, { context: { ...labContext(), viewport: { width: 1366, height: 886 } } });

labTest("drawing: every puzzle in the picker draws its pieces in place", async ({ page, check, settle, sweep3d, play }) => {
  const puzzles = await page.locator("#puzzle-picker option").evaluateAll((options) => options.map((o) => o.value));
  for (const id of puzzles) {
    await page.selectOption("#puzzle-picker", id);
    await settle();
    let drawn = await sweep3d();
    check(drawn.stickers > 0 && drawn.wrong.length === 0, `${id}: solved pieces match the model (${drawn.wrong.slice(0, 3).join("; ")})`);
    await page.evaluate(() => document.querySelector('[data-tab="turn"]').click());
    await play("R");
    drawn = await sweep3d();
    check(drawn.stickers > 0 && drawn.wrong.length === 0, `${id}: turned pieces match the model (${drawn.wrong.slice(0, 3).join("; ")})`);
    const visible = await page.evaluate(() => [...new Set(window.xcubeProbe.scan3d(6).map(hit => hit.slot))]);
    assert.ok(visible.length >= 2, `${id}: at least two visible pieces can be swapped`);
    await page.evaluate(([a, b]) => window.xcubeProbe.faultSwap(a, b), visible.slice(0, 2));
    const faulty = await sweep3d();
    check(faulty.wrong.length > 0, `${id}: the probe catches swapped pieces`);
    await page.evaluate(() => window.xcubeProbe.resync());
  }
});

labTest("drawing: the views are drawn only when something in them changes", async ({ page, check, probe, settle }) => {
  // At rest nothing is drawn; a turn draws until it settles, and the last frame shows it.
  // The edge labels unfold once, 2.5 s after the page opens, drawn while they unfold and
  // once more when their transition ends; let that pass first, so it can't fall in a window
  // measured below. Wait for the transition itself, not a fixed time: a slow runner ends it late.
  await page.waitForFunction(() => document.querySelector(".compass.spelled"), null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".compass").getAnimations({ subtree: true }).length === 0, null, { timeout: 10000 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settle();
  const frames = async (ms) => {
    const a = await probe("drawCount");
    await page.waitForTimeout(ms);
    const b = await probe("drawCount");
    return { view: b.view - a.view, flat: b.flat - a.flat };
  };
  const rest = await frames(600);
  check(rest.view === 0 && rest.flat === 0, `at rest nothing is drawn (${JSON.stringify(rest)} frames in 0.6 s${rest.view ? `; why: ${(await probe("drawLog")).slice(-rest.view).join(" | ")}` : ""})`);
  await page.click(`[data-tab="turn"]`);
  await page.waitForTimeout(500);
  const before = (await probe("drawCount")).view;
  await page.click(`.mv[data-move="R"]`);
  await settle();
  const turned = (await probe("drawCount")).view - before;
  check(turned > 0, `a turn is drawn (${turned} frames)`);
  const after = await frames(600);
  check(after.view === 0, `once it has settled, nothing more is drawn (${after.view} frames in 0.6 s)`);
  // What was last drawn is what a fresh frame draws: nothing was left out of date.
  const shot = async () => (await page.locator("#scene").screenshot()).toString("base64");
  const last = await shot();
  await probe("state"); // any probe call asks for a frame
  await page.waitForTimeout(300);
  const fresh = await shot();
  // Compositing the labels over the view can differ by a level or two from one screenshot
  // to the next; a frame left out of date differs by far more.
  const differ = await page.evaluate(async ([a, b]) => {
    const pixels = async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const [p, q] = [await pixels(a), await pixels(b)];
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 30) n++;
    return n;
  }, [last, fresh]);
  check(differ === 0, `the last frame drawn after the turn is the same as a fresh one (${differ} pixels differ)`);
});

labTest("tuning: the Debug panel, shown by a switch under the 3D view's help, sets a slider live and keeps no value", async ({ page, check, probe }) => {
  await probe("declareTunable", "test.a", { label: "Slider A", group: "Sliders", help: "A test setting.", default: 1.33, min: 0.5, max: 2, step: 0.01 });
  await probe("declareTunable", "test.b", { label: "Slider B", group: "Sliders", help: "A test setting.", default: 0.78, min: 0, max: 1.5, step: 0.01 });
  const shown = () => page.evaluate(() => ({ tab: !document.querySelector('[data-tab="debug"]').hidden, panel: !document.getElementById("panel-debug").hidden }));
  const s0 = await shown();
  check(!s0.tab && !s0.panel, `hidden until asked for (${JSON.stringify(s0)})`);
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  const s1 = await shown();
  check(s1.tab && s1.panel, `the switch shows its tab and panel (${JSON.stringify(s1)})`);
  const rows = await page.$$eval("#tune-list .tune-row", (els) => els.map((e) => e.dataset.tune));
  check(["test.a", "test.b", "debug.fps"].every((k) => rows.includes(k)), `it lists the settings declared (${rows.join(", ")})`);
  const slide = (key, v) => page.$eval(`[data-tune="${key}"] input`, (el, v) => { el.value = String(v); el.dispatchEvent(new Event("input", { bubbles: true })); }, v);
  const readout = (key) => page.$eval(`[data-tune="${key}"] .tune-value`, (el) => ({ text: el.textContent, changed: el.classList.contains("changed") }));
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const tuning = async () => JSON.parse(await page.evaluate(() => window.xcubeProbe.debugInfo())).tuning ?? {};
  await slide("test.a", 1.5);
  await slide("test.b", 0.8);
  let t = await tuning();
  check(near(t["test.a"], 1.5) && near(t["test.b"], 0.8), `its sliders set the values, and debug info names the settings changed (${JSON.stringify(t)})`);
  const r = await readout("test.a");
  check(r.text === "1.50" && r.changed, `a changed value shows in the highlight (${JSON.stringify(r)})`);
  const fonts = await page.$eval('[data-tune="test.a"]', (row) => [row, row.querySelector(".tune-value")].map((e) => {
    const { fontFamily, fontVariantNumeric } = getComputedStyle(e);
    return { fontFamily, fontVariantNumeric };
  }));
  check(fonts[1].fontFamily === fonts[0].fontFamily && fonts[1].fontVariantNumeric === "tabular-nums",
    `its values are in the panel's own font, with digits of one width (${fonts[1].fontFamily}; ${fonts[1].fontVariantNumeric})`);
  const focusedReset = await page.$eval('[data-tune="test.a"]', (row) => {
    const input = row.querySelector("input");
    input.focus();
    row.querySelector(".tune-value").click();
    return { focused: document.activeElement === input, value: input.valueAsNumber };
  });
  t = await tuning();
  check(focusedReset.focused && near(focusedReset.value, 1.33) && !("test.a" in t) && near(t["test.b"], 0.8),
    `reset moves the slider thumb and restores the value while the slider has focus (${JSON.stringify(focusedReset)}; ${JSON.stringify(t)})`);
  await page.$eval("#tune-reset", (el) => el.click());
  t = await tuning();
  check(Object.keys(t).length === 0 && await page.$eval("#tune-reset", (el) => el.disabled), `Reset all puts every one back (${JSON.stringify(t)})`);
  await page.click('[data-tab="debug"]');
  await page.$eval("#tune-debug-fps", (el) => el.click());
  check("debug.fps" in await tuning(), "a real setting changed");
  await reloadFresh(page);
  await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
  const s2 = await shown();
  check(s2.tab && s2.panel && await page.$eval("#debug-panel-on", (e) => e.checked), "the switch is kept on the device");
  const sel = await page.$eval('#tabs [aria-selected="true"]', (t) => t.dataset.tab);
  check(sel === "debug", `its tab, selected, is the one shown after a reload, as any panel's is (${sel})`);
  check(!(await page.$eval("#tune-debug-fps", (e) => e.checked)), "a value is not kept: the Lab opens at the defaults");
  check(!(await page.evaluate(() => "tuning" in JSON.parse(window.xcubeProbe.debugInfo()))), "with nothing changed, debug info has no tuning");
}, { url: hostedUrl });

labTest("tuning: the Debug panel shows a switch as a checkbox and a menu as a menu, each reset by a tap", async ({ page, check, probe }) => {
  await probe("declareTunable", "test.switch", { label: "A switch", group: "Kinds", help: "A test setting.", default: true });
  await probe("declareTunable", "test.menu", { label: "A menu", group: "Kinds", help: "A test setting.", default: "neutral", options: ["neutral", { value: "aces", label: "ACES filmic" }] });
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  await page.keyboard.press("Escape");
  const row = (key) => page.$eval(`[data-tune="${key}"]`, (r) => {
    const c = r.querySelector("input, select"), out = r.querySelector(".tune-value");
    return { kind: r.dataset.kind, tag: c.tagName, type: c.type, checked: c.checked, value: c.value, options: c.tagName === "SELECT" ? [...c.options].map((o) => o.text).join() : "", font: getComputedStyle(c).fontSize, out: out.textContent, changed: out.classList.contains("changed") };
  });
  let sw = await row("test.switch"), menu = await row("test.menu");
  check(sw.kind === "switch" && sw.type === "checkbox" && sw.checked && sw.out === "on" && !sw.changed, `a switch is a checkbox, on by its default (${JSON.stringify(sw)})`);
  check(menu.kind === "choice" && menu.tag === "SELECT" && menu.value === "neutral" && menu.options === "neutral,ACES filmic" && menu.out === "" && menu.font === "16px", `a menu lists its options in words, its text 16px (${JSON.stringify(menu)})`);
  await page.click("#tune-test-switch");
  await page.selectOption("#tune-test-menu", "aces");
  sw = await row("test.switch");
  menu = await row("test.menu");
  check(!sw.checked && sw.out === "off" && sw.changed && menu.value === "aces" && menu.out === "↺" && menu.changed, `changed, each shows in the highlight (${JSON.stringify({ sw, menu })})`);
  const tuning = JSON.parse(await probe("debugInfo")).tuning;
  check(tuning?.["test.switch"] === false && tuning["test.menu"] === "aces", `debug info reports them (${JSON.stringify(tuning)})`);
  await page.click('[data-tune="test.switch"] .tune-value');
  await page.click('[data-tune="test.menu"] .tune-value');
  sw = await row("test.switch");
  menu = await row("test.menu");
  check(sw.checked && !sw.changed && menu.value === "neutral" && !menu.changed, `a tap on a changed value puts it back (${JSON.stringify({ sw, menu })})`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the panel fits the phone's width");
}, { context: { viewport: { width: 390, height: 844 } } });

labTest("timing: while the audit runs, the copy kept on the device for a reload is the position from before it", async ({ page, probe, check, settle }) => {
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS", turns: "R U F", cursor: 2 }));
  await settle();
  const kept = () => page.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem("xcube.session") ?? "null")?.json ?? "null"));
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  const before = await kept();
  check(before?.turns === "R U F" && before?.cursor === 2, `before the audit, the copy holds the turns (${before?.turns}, ${before?.cursor})`);
  await page.evaluate(() => { window.__audit = window.xcubeProbe.runTimingAudit(["cube3"]); });
  await page.waitForFunction(() => /^Timing \d/.test(document.querySelector("#audit-status").textContent) && window.xcubeProbe.state().startsWith("C2"));
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  const during = await kept();
  check(during?.base === before.base && during?.turns === "R U F" && during?.cursor === 2, `while it runs on another puzzle, the page hidden keeps the position from before it (${during?.base}, ${during?.turns})`);
  await page.evaluate(() => window.__audit);
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  const after = await kept();
  check(after?.base === before.base && after?.turns === "R U F", `after it, the position is kept as before (${after?.base}, ${after?.turns})`);
}, { context: { viewport: { width: 390, height: 844 } } });

labTest("timing: the audit draws at the 3D view's default height, and puts a dragged height back", async ({ page, probe, check, settle }) => {
  const height = () => page.$eval("#scene", (e) => e.clientHeight);
  const usual = await height();
  const drag = async (by) => {
    const grip = await page.locator("#scene-size").boundingBox();
    const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x, y + by, { steps: 4 }); await page.mouse.up();
  };
  const kept = () => page.evaluate(() => localStorage.getItem("xcube-lab-scene-height"));
  await drag(120);
  await settle();
  const dragged = await height(), keptBefore = await kept();
  check(Math.abs(dragged - usual - 120) < 2, `the view is dragged taller (${usual} to ${dragged})`);
  await page.evaluate(() => { window.__audit = window.xcubeProbe.runTimingAudit(["cube3"]); });
  await page.waitForFunction(() => /^Timing \d/.test(document.querySelector("#audit-status").textContent));
  await drag(60);
  check(await height() === usual && await kept() === keptBefore, `while it runs the view has its default height, which a drag doesn't change, and the dragged one stays on the device (${await height()}, ${await kept()})`);
  await page.evaluate(() => window.__audit);
  const { view } = (await probe("timingAudit")).puzzles[0];
  check(view.height === usual, `it timed the view at its default height (${view.height})`);
  await settle();
  check(await height() === dragged && await kept() === keptBefore, `the dragged height is back after it (${await height()}, ${await kept()})`);
});

labTest("timing: the audit scrambles each puzzle with its own turns, the Pyraminx included", async ({ page, probe, check }) => {
  await probe("runTimingAudit", ["pyraminx"]);
  const audit = await probe("timingAudit");
  check(audit?.puzzles?.length === 1 && audit.puzzles[0].puzzle === "Pyraminx" && audit.puzzles[0].frames.every((f) => f.frame.ms > 0),
    `the Pyraminx is timed (${JSON.stringify(audit?.puzzles?.map((p) => p.puzzle) ?? audit)})`);
  const status = await page.$eval("#audit-status", (e) => e.textContent);
  check(!status.startsWith("The audit stopped"), `the audit finishes without stopping (${status})`);
});

labTest("timing: with the flat view shown, the audit waits for its drawing too before it reads the time", async ({ page, probe, check }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  const drawn = await page.evaluate(() => window.xcubeProbe.drawCount().flat);
  await page.click('[data-tab="flat"]');
  await page.waitForFunction((n) => window.xcubeProbe.drawCount().flat > n, drawn);
  const before = await probe("auditSyncs");
  await probe("runTimingAudit", ["cube3"]);
  const audit = await probe("timingAudit");
  const after = await probe("auditSyncs");
  const waits = { "3d": after["3d"] - before["3d"], flat: after.flat - before.flat };
  check(audit?.puzzles[0]?.flatShown === true, `the flat view was drawn during the audit (${audit?.puzzles[0]?.flatShown})`);
  check(waits["3d"] > 0 && waits.flat === waits["3d"], `each time the audit waits for the 3D view's drawing, it waits for the flat view's too (${JSON.stringify(waits)})`);
}, { context: { viewport: { width: 390, height: 844 } } });

labTest("timing: on a high-resolution screen, with Faster motion on, each whole-frame row is drawn at the resolution it names", async ({ probe, check }) => {
  await probe("runTimingAudit", ["cube3"]);
  const audit = await probe("timingAudit");
  const rows = Object.fromEntries(audit.puzzles[0].frames.map((f) => [f.label, f.ratio]));
  check(audit.fasterMotion === true && audit.device.ratio === 2, `Faster motion is on, as by default, on a screen of ratio 2 (${audit.fasterMotion}, ${audit.device.ratio})`);
  check(rows["As set"] === 2 && rows["Every effect off"] === 2 && rows["At 1.5× resolution"] === 1.5 && rows["At 1.25× resolution"] === 1.25 && rows["At 1× resolution"] === 1,
    `the rows' resolutions (${JSON.stringify(rows)})`);
}, { context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } });

labTest("timing: the audit times each puzzle's frames and motion, puts everything back, and copies its results", async ({ page, check, probe }) => {
  // Something to put back on the 3x3x3 and on the X-Cube shown: turns, a view, a zoom, Glow off.
  await page.selectOption("#puzzle-picker", "cube3");
  await page.fill("#alg", "R U");
  await page.click("#load");
  await page.click("#last");
  await page.selectOption("#puzzle-picker", "xcube");
  await page.fill("#alg", "F R'");
  await page.click("#load");
  await page.click("#fwd");
  await page.evaluate(() => window.xcubeProbe.restoreDebug(JSON.stringify({ ...JSON.parse(window.xcubeProbe.debugInfo()), view: [0.2, 0.3, 0.05, 0.93], zoom: 1.2 })));
  await page.click("#render-btn");
  await page.click("#glow");
  await page.keyboard.press("Escape");
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  await page.keyboard.press("Escape");
  const state = () => page.evaluate(() => {
    const d = JSON.parse(window.xcubeProbe.debugInfo());
    return { puzzle: document.getElementById("puzzle-picker").value, base: d.base, turns: d.turns, cursor: d.cursor, view: d.view.map((v) => v.toFixed(4)).join(), zoom: d.zoom, glow: document.getElementById("glow").checked, speed: window.xcubeProbe.speed(), label: document.getElementById("base-label")?.textContent ?? "" };
  });
  const before = await state();
  await probe("runTimingAudit", ["cube3", "axis"]);
  const audit = await probe("timingAudit");
  const names = audit?.puzzles.map((p) => p.puzzle).join();
  check(names === "3x3x3,Axis Cube", `it times each puzzle asked for (${names})`);
  for (const p of audit?.puzzles ?? []) {
    const frames = p.frames.map((f) => f.label);
    check(frames[0] === "As set" && frames.includes("Reflections off") && frames.includes("Every effect off") && !frames.includes("Glow off") && p.frames.every((f) => f.frame.ms > 0),
      `${p.puzzle}: whole frames as set and with each effect that is on switched off (${frames.join(", ")})`);
    check(["shadingUpdate", "reflectionUpdate", "draw"].every((part) => p.parts[part]?.ms >= 0), `${p.puzzle}: each part of a frame (${Object.keys(p.parts).join(", ")})`);
    check(["In motion, five rays", "In motion, one ray", "Sticker reflections only", "Plastic reflections only"].every((label) => frames.includes(label)),
      `${p.puzzle}: the reflections in part, to tell their costs apart`);
    const lists = p.reflectionLists;
    check(lists && lists.plastic > 0 && lists.stickerNear >= 0 && lists.stickerAll >= lists.stickerNear, `${p.puzzle}: how many pieces the reflections check for a pixel (${JSON.stringify(lists)})`);
    const motion = p.motion.map((m) => `${m.motion} ${m.label}: ${m.gaps.frames}`);
    check(p.motion.length >= 8 && p.motion.every((m) => m.gaps.frames >= 2 && m.gaps.fps > 0) && p.motion.some((m) => m.motion === "rocking"),
      `${p.puzzle}: turns and the view rocking, played though the device asks for reduced motion, frame by frame (${motion.join("; ")})`);
    check(p.view.zoom === 1.5 && /^[A-Z]/.test(p.position), `${p.puzzle}: from the same position and zoom on every device (${p.view.zoom}, ${p.position})`);
  }
  check(await probe("failedPrograms") === 0 && await probe("reflectionVariant") === "", "every variant of the reflections compiled, and the whole of them is drawn again after");
  const after = await state();
  check(JSON.stringify(after) === JSON.stringify(before), `everything is put back: the puzzle, its turns, the view, the zoom, the switches and the speed (${JSON.stringify(before)} → ${JSON.stringify(after)})`);
  const status = await page.$eval("#audit-status", (e) => e.textContent);
  check(/^Done in \d+ s\. Copy results/.test(status) && !(await page.$("#audit-result")), `the panel says it is done and lists no results, which Copy results gives (${status})`);
  await page.selectOption("#puzzle-picker", "cube3");
  const cube3 = await page.evaluate(() => JSON.parse(window.xcubeProbe.debugInfo()).turns);
  check(cube3 === "R U", `the other puzzle's turns are kept too (${cube3})`);
  // Copy results: to the clipboard, or where the browser refuses, selected to copy by hand.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.copied = t; } }, configurable: true }));
  await page.click("#audit-copy");
  await page.waitForFunction(() => window.copied);
  const copied = JSON.parse(await page.evaluate(() => window.copied));
  check(copied.lab === "x-cube timing 5" && copied.puzzles.length === 2 && await page.$eval("#audit-status", (e) => e.textContent) === "Results copied.", "Copy results copies them as JSON");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true }));
  await page.click("#audit-copy");
  await page.waitForFunction(() => !document.getElementById("audit-text").hidden || /copied/.test(document.getElementById("audit-status").textContent));
  const field = await page.$eval("#audit-text", (e) => ({ hidden: e.hidden, text: e.value }));
  check(field.hidden || JSON.parse(field.text).puzzles.length === 2, `without the clipboard, the results are selected to copy by hand (${field.hidden ? "copied by the page" : "shown"})`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the panel fits the phone's width");
}, { context: { viewport: { width: 390, height: 844 } } });

labTest("tuning: each setting's ⓘ unfolds what it does under its row, one at a time", async ({ page, check, probe }) => {
  await probe("declareTunable", "test.a", { label: "Slider A", group: "Sliders", help: "A test setting with a longer explanation.", default: 1, min: 0, max: 2 });
  await probe("declareTunable", "test.b", { label: "A slider with a much longer name", group: "Sliders", help: "A test setting with a longer explanation.", default: 1, min: 0, max: 2 });
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  await page.keyboard.press("Escape");
  const rows = await page.$$eval("#tune-list .tune-row", (els) => els.map((r) => ({ key: r.dataset.tune, info: !!r.querySelector(".tune-info"), help: r.querySelector(".tune-help")?.textContent ?? "", hidden: r.querySelector(".tune-help")?.hidden })));
  check(rows.length >= 3 && rows.every((r) => r.info && r.help.length > 20 && r.hidden), `every setting has an ⓘ and an explanation, folded (${JSON.stringify(rows.map((r) => [r.key, r.help.length]))})`);
  const state = () => page.$$eval("#tune-list .tune-row", (els) => Object.fromEntries(els.map((r) => [r.dataset.tune, { open: !r.querySelector(".tune-help").hidden, expanded: r.querySelector(".tune-info").getAttribute("aria-expanded") }])));
  await page.click('[data-tune="test.a"] .tune-info');
  let s = await state();
  check(s["test.a"].open && s["test.a"].expanded === "true" && Object.values(s).filter((x) => x.open).length === 1, `a tap on a slider's ⓘ unfolds its explanation alone (${JSON.stringify(s)})`);
  const box = await page.$eval('[data-tune="test.a"] .tune-help', (e) => { const h = e.getBoundingClientRect(), r = e.closest(".tune-row").querySelector("input").getBoundingClientRect(); return { below: h.top >= r.bottom - 1, width: h.width }; });
  check(box.below && box.width > 200, `it unfolds under the row, across it (${JSON.stringify(box)})`);
  await page.click('[data-tune="debug.fps"] .tune-info');
  s = await state();
  check(s["debug.fps"].open && !s["test.a"].open && s["test.a"].expanded === "false", `opening another folds the first (${JSON.stringify(s)})`);
  check(!(await page.$eval("#tune-debug-fps", (e) => e.checked)), "the ⓘ beside a switch doesn't flip it");
  await page.click('[data-tune="debug.fps"] .tune-info');
  s = await state();
  check(Object.values(s).every((x) => !x.open), "a second tap folds it");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the panel fits the phone's width");
  const starts = await page.$$eval('#tune-list [data-tune^="test."] input[type="range"]', (els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  check(starts.length === 2 && new Set(starts).size === 1, `within a group the sliders line up, whatever the length of each name (${starts.join(", ")})`);
}, { context: { viewport: { width: 390, height: 844 } } });

labTest("tuning: the Debug panel always has an FPS switch, which shows the 3D view's frame rate over it", async ({ page, check, probe, settle }) => {
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  await page.keyboard.press("Escape");
  const row = await page.$eval('[data-tune="debug.fps"]', (r) => ({ kind: r.dataset.kind, checked: r.querySelector("input").checked, label: r.textContent }));
  check(row.kind === "switch" && !row.checked && row.label.includes("FPS"), `the panel has an FPS switch, off to begin with (${JSON.stringify(row)})`);
  check(await page.$eval("#fps", (e) => e.hidden), "with it off there is no readout");
  await page.click("#tune-debug-fps");
  await page.locator('[data-tab="turn"]').click();
  // Turns queued back to back keep the view drawing long enough for a slow software renderer.
  await page.evaluate(() => { for (let i = 0; i < 8; i++) document.querySelector('.mv[data-move="R"]').click(); });
  await page.waitForFunction(() => document.getElementById("fps").children.length === 2, null, { timeout: 5000 }).catch(() => {});
  const moving = await page.$eval("#fps", (e) => ({ shown: !e.hidden, lines: [...e.children].map((l) => [l.textContent, l.dataset.rating]) }));
  const ratings = ["good", "fair", "slow", "poor"];
  check(moving.shown && moving.lines.length === 2 && /^\d+ FPS$/.test(moving.lines[0][0]) && /^max \d+ ms$/.test(moving.lines[1][0]) && moving.lines.every(([, r]) => ratings.includes(r)),
    `while the puzzle turns it reads the rate and the longest wait, each rated for its color (${JSON.stringify(moving)})`);
  const colors = await page.evaluate(() => ["good", "fair", "slow", "poor"].map((r) => {
    const line = document.createElement("span");
    line.dataset.rating = r;
    document.getElementById("fps").append(line);
    const color = getComputedStyle(line).color;
    line.remove();
    return color;
  }));
  check(new Set(colors).size === 4, `good, questionable, slow and bad each have their own color (${colors.join("; ")})`);
  await settle();
  await page.waitForFunction(() => document.getElementById("fps").textContent === "Idle", null, { timeout: 3000 });
  check(true, "at rest, with nothing drawn for a second, it reads Idle");
  await page.locator('[data-tab="debug"]').click();
  await page.click("#tune-debug-fps");
  check(await page.$eval("#fps", (e) => e.hidden), "switched off, the readout goes");
}, { motion: true, context: { viewport: { width: 390, height: 844 } } });

labTest("drawing: the flat view is redrawn when what it shows changes, not when the 3D view turns", async ({ page, check, probe, settle }) => {
  await page.click(`[data-tab="flat"]`);
  await page.waitForFunction(() => window.xcubeProbe.drawCount().flat > 0);
  // Drag the background to tumble the view, a frame of the 3D view at each step.
  await settle();
  const before = await probe("drawCount");
  const box = await page.locator("#scene").boundingBox();
  const x = box.x + box.width * 0.12, y = box.y + box.height * 0.2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    const drawn = (await probe("drawCount")).view;
    await page.mouse.move(x + 12 * i, y + 4 * i);
    await page.waitForFunction((drawn) => window.xcubeProbe.drawCount().view > drawn, drawn);
  }
  await page.mouse.up();
  await settle();
  const tumbled = await probe("drawCount");
  check(tumbled.view - before.view >= 6, `the 3D view is drawn as it tumbles (${tumbled.view - before.view} frames)`);
  check(tumbled.flat === before.flat, `the flat view isn't drawn again (${tumbled.flat - before.flat} frames)`);
  await page.locator('[data-tab="turn"]').click();
  await page.locator('[data-tab="flat"]').click();
  const shown = (await probe("drawCount")).flat;
  await page.evaluate(() => window.xcubeProbe.restoreDebug(JSON.stringify({ lab: "x-cube debug 1", base: "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS", turns: "R", cursor: 0 })));
  await page.locator("#last").click();
  await settle();
  const turned = (await probe("drawCount")).flat - shown;
  check(turned > 1, `a turn redraws it as the layer moves (${turned} frames)`);
}, { motion: true, context: { viewport: { width: 390, height: 844 } } });

labTest("drawing: the flat view on screen is what a fresh drawing shows, after each change to it", async ({ page, check, probe, settle, flip }) => {
  // Tall enough that the flat view stays on screen beside the 3D view throughout: a panel
  // coming into view is drawn afresh anyway, which would hide a picture gone stale.
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "X2:WDXH IIEI BDIN JQDE LBPE AJHL FXPQ MKXP LQAS AFET RHWO", turns: "", cursor: 0 }));
  await page.locator("#net-canvas").scrollIntoViewIfNeeded();
  await settle();
  const net = page.locator("#net-canvas");
  // A floating message ("Working out the next step…") near the bottom of a wide screen casts
  // a shadow that shows past the flat view's rounded corners, and fades between screenshots.
  await page.addStyleTag({ content: ".message { visibility: hidden !important; }" });
  // What the page shows around and over the flat view (the step's line, transitions) can
  // still be moving once the puzzle is idle: wait for two screenshots in a row to agree.
  const steady = async () => {
    let last = await net.screenshot();
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(150);
      const next = await net.screenshot();
      if (next.equals(last)) return next;
      last = next;
    }
    return last;
  };
  const same = async (what) => {
    await settle();
    const flatsBefore = (await probe("drawCount")).flat;
    const shown = await steady();
    check((await probe("drawCount")).flat === flatsBefore, `(the flat view wasn't drawn while the page settled after ${what})`);
    const flats = (await probe("drawCount")).flat;
    await probe("redrawFlat");
    await page.waitForFunction((flats) => window.xcubeProbe.drawCount().flat > flats, flats);
    const fresh = await steady();
    check(shown.equals(fresh), `after ${what}, the flat view shows what a fresh drawing does`);
  };
  await page.locator("#next-step").click();
  await page.waitForFunction(() => window.xcubeProbe.guide()?.stage, null, { timeout: 60000 });
  await same("a solve step loads its grays");
  await page.locator("#last").click();
  await same("the step's turns, the glow back at rest");
  await flip("glow", false);
  await same("Glow off");
  await flip("shade", false);
  await same("Shading off");
}, { context: { viewport: { width: 1366, height: 1800 } } });

labTest("drawing: the flat view is drawn only while it is on screen", async ({ page, check, probe, settle }) => {
  // On a phone the Flat panel sits beside the others in the carousel, keeping its size, so
  // only whether it is in sight can tell it is hidden. A turn draws the views, so it is
  // made with the Start panel showing.
  await settle();
  await page.evaluate(() => document.querySelector(`.mv[data-move="U"]`).click());
  await page.waitForTimeout(150);
  const flatFrames = async () => {
    const a = (await probe("drawCount")).flat;
    await page.waitForTimeout(500);
    return (await probe("drawCount")).flat - a;
  };
  const hidden = await flatFrames();
  check(hidden === 0, `with the Start panel showing, the flat view isn't drawn (${hidden} frames in half a second)`);
  const before = (await probe("drawCount")).flat;
  await page.click(`[data-tab="flat"]`);
  await page.waitForFunction((before) => window.xcubeProbe.drawCount().flat > before, before);
  const shown = (await probe("drawCount")).flat - before;
  check(shown > 0, `once the Flat panel shows, it is drawn (${shown} frames)`);
  // Each of the six cameras draws only the squares and stickers' glow facing it. Drawing all
  // 372 squares (62 pieces, six faces each) for each camera took 2,232 calls by itself.
  // A piece's plastic has two segments across each rounded edge: 5 by 5 on each side.
  const tris = await probe("bodyTriangles");
  check(tris === 300, `a piece's plastic is 300 triangles (${tris})`);
  const { flatCalls } = await probe("drawCount");
  check(flatCalls > 0 && flatCalls < 1200, `each camera draws only what faces it (${flatCalls} draw calls a frame)`);
});

labTest("view: dragging the grip under the 3D view changes its height, kept on the device; a double tap puts it back", async ({ page, check, settle }) => {
  const height = () => page.$eval("#scene", (e) => e.getBoundingClientRect().height);
  const before = await height();
  const grip = await page.locator("#scene-size").boundingBox();
  const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x, y - 60, { steps: 4 }); await page.mouse.up();
  await settle();
  const dragged = await height();
  check(Math.abs(dragged - (before - 60)) < 2, `the view is 60 pixels shorter (${before} to ${dragged})`);
  const canvas = await page.$eval("#scene", (e) => e.height / devicePixelRatio);
  check(Math.abs(canvas - dragged) < 2, `the drawing follows the new height (${canvas})`);
  // Setting a canvas's size clears its drawing, so it is set once per move, at once (the
  // next frame then draws at the new size), and never again after that frame has drawn,
  // which showed the view empty: it flashed while dragged quickly.
  const sizes = await page.evaluate(async () => {
    const grip = document.getElementById("scene-size"), canvas = document.getElementById("scene");
    const r = grip.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    let sets = 0;
    new MutationObserver((m) => (sets += m.length)).observe(canvas, { attributes: true, attributeFilter: ["width", "height"] });
    const fire = (type, dy) => grip.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y + dy, bubbles: true, isPrimary: true, buttons: type === "pointerup" ? 0 : 1 }));
    fire("pointerdown", 0);
    const now = [];
    for (const dy of [10, 25, 45]) {
      fire("pointermove", dy);
      now.push(canvas.height === Math.floor(canvas.clientHeight * devicePixelRatio));
    }
    fire("pointerup", 45);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50))));
    return { now, sets };
  });
  check(sizes.now.every(Boolean), `the drawing takes the new size during the move itself (${sizes.now})`);
  check(sizes.sets <= 6, `the canvas size is set only by the moves, not again after a frame has drawn (${sizes.sets} sets for 3 moves)`);
  const dragged2 = await height();
  await reloadFresh(page);
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  check(Math.abs(await height() - dragged2) < 2, "the height is kept after a reload");
  const g = await page.locator("#scene-size").boundingBox();
  await page.mouse.dblclick(g.x + g.width / 2, g.y + g.height / 2);
  await settle();
  check(Math.abs(await height() - before) < 2, `a double tap puts back the usual height (${await height()})`);
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 } } });

labTest("view: a 3D view dragged tall lets the page scroll to the controls under it, even from a panel, and fits the screen again when it turns", async ({ page, check, settle }) => {
  const height = () => page.$eval("#scene", (e) => e.getBoundingClientRect().height);
  const layout = () => page.evaluate(() => {
    const tabs = document.querySelector(".tabs").getBoundingClientRect(), stack = document.getElementById("stack-col").getBoundingClientRect();
    const panel = document.getElementById("panel-start");
    return { scroll: document.documentElement.scrollHeight, h: innerHeight, tabsBottom: tabs.bottom, stackTop: stack.top, stackBottom: stack.bottom, stackH: stack.height, panelH: panel.clientHeight };
  });
  const overscroll = () => page.$eval("#panel-start", (e) => getComputedStyle(e).overscrollBehaviorY);
  const usual = await layout();
  check(await overscroll() === "contain", `at the usual height a panel's scroll stops at its end (${await overscroll()})`);
  check(usual.scroll <= usual.h, `the page doesn't scroll at the usual height (${usual.scroll} for ${usual.h})`);
  const labels = () => page.$$eval(".compass .cmp", (els) => els.map((e) => Math.round(e.offsetHeight)));
  const labelsBefore = await labels();
  const grip = await page.locator("#scene-size").boundingBox();
  const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x, y + 30, { steps: 3 }); await page.mouse.up();
  await settle();
  const little = await layout();
  check(little.scroll <= little.h && Math.abs(little.stackBottom - usual.stackBottom) < 2, `a little taller, everything still fits and the panels fill the rest (${little.scroll} for ${little.h}, panels end at ${little.stackBottom}, ${usual.stackBottom} before)`);
  await page.mouse.move(x, y + 30); await page.mouse.down();
  await page.mouse.move(x, y + 600, { steps: 6 }); await page.mouse.up();
  await settle();
  const tall = await height();
  check(tall > 700 && tall <= 844 - 80 + 1, `the view is as tall as the screen allows, 80 pixels short of it (${tall})`);
  const below = await layout();
  check(below.tabsBottom > below.h && below.scroll > below.h, `the tabs are pushed below the screen and the page can scroll (${below.tabsBottom}, ${below.scroll} for ${below.h})`);
  check(JSON.stringify(await labels()) === JSON.stringify(labelsBefore), `the edge labels keep their size (${await labels()}, ${labelsBefore} before)`);
  check(await overscroll() === "auto", `dragged tall, a swipe on a panel at its end goes on to scroll the page, so the bottom of a panel can be reached (${await overscroll()})`);
  check(below.stackH >= 0.4 * 844 - 1 && Math.abs(below.panelH - below.stackH) < 12, `the panels keep room to be used (${below.stackH}, panel ${below.panelH})`);
  // A tab picked, or a finger lifted from the panels, brings the panels on screen whole,
  // since on an iPad a swipe on a panel never scrolled the page.
  for (const [what, act] of [
    ["a tab picked", () => page.locator('[data-tab="turn"]').dispatchEvent("click")],
    ["a tap on a panel", () => page.$eval("#panel-turn", (el) => {
      for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 100, clientY: 600 }));
    })],
  ]) {
    await page.evaluate(() => scrollTo(0, 0));
    await act();
    await page.waitForFunction(() => document.getElementById("stack-col").getBoundingClientRect().bottom <= innerHeight + 1, null, { timeout: 3000 }).catch(() => {});
    const shown = await layout();
    check(shown.stackBottom <= shown.h + 1 && shown.stackTop >= 0, `${what} scrolls the page to show the panels whole (${shown.stackTop} to ${shown.stackBottom} of ${shown.h})`);
  }
  // A swipe on a panel that scrolls the page back up leaves it there: scrolled back down
  // once the finger lifted, the page could never get back to the top.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const swipedUp = await page.$eval("#panel-turn", async (el) => {
    const bottom = scrollY;
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 500 }));
    scrollTo(0, 0);
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 700 }));
    await new Promise((done) => setTimeout(done, 600));
    return { bottom, now: scrollY };
  });
  check(swipedUp.bottom > 0 && swipedUp.now === 0, `a swipe that scrolls the page to the top leaves it there (${JSON.stringify(swipedUp)})`);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const scrolled = await layout();
  check(scrolled.stackBottom <= scrolled.h + 1 && scrolled.stackTop >= 0, `scrolled down, the panels show whole (${scrolled.stackTop} to ${scrolled.stackBottom} of ${scrolled.h})`);
  await page.evaluate(() => scrollTo(0, 0));
  // The browser sends its resize event at its next frame, which a busy machine may draw late.
  const fitted = (most) => page.waitForFunction((most) => document.getElementById("scene").getBoundingClientRect().height <= most, most, { timeout: 5000 }).catch(() => {});
  await page.setViewportSize({ width: 844, height: 390 });
  await fitted(390 - 80 + 1);
  await settle();
  const side = await height();
  const gripSide = await page.locator("#scene-size").boundingBox();
  check(side <= 390 - 80 + 1 && gripSide.y + gripSide.height <= 390, `turned on its side, the view fits again, its grip in reach (${side}, grip at ${gripSide.y})`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction((tall) => Math.abs(document.getElementById("scene").getBoundingClientRect().height - tall) < 2, tall, { timeout: 5000 }).catch(() => {});
  await settle();
  check(Math.abs(await height() - tall) < 2, `turned back, the view has the height it was dragged to (${await height()})`);
  const g = await page.locator("#scene-size").boundingBox();
  await page.mouse.dblclick(g.x + g.width / 2, g.y + g.height / 2);
  await settle();
  const back = await layout();
  check(back.scroll <= back.h, `with the usual height back, the page doesn't scroll (${back.scroll} for ${back.h})`);
}, { context: { viewport: { width: 390, height: 844 } } });

labTest("drawing: a misdrawn piece is caught in both views", async ({ page, check, sweep3d, sweepFlat }) => {
  // Draw two pieces in each other's places, and turn another a quarter turn, and both
  // views must report exactly those pieces.
  await page.evaluate(() => {
    window.xcubeProbe.faultSwap("Fx.UR", "Rx.UF");
    window.xcubeProbe.faultTwist("Fx.UL", "F");
  });
  const faulty3d = await sweep3d();
  const faultyFlat = await sweepFlat();
  await page.evaluate(() => window.xcubeProbe.resync());
  const faulted = ["Fx.UR", "Rx.UF", "Fx.UL"];
  const named = (list) => faulted.filter((slot) => list.some((w) => w.includes(slot)));
  const only = (list) => list.every((w) => faulted.some((slot) => w.includes(slot)));
  check(named(faulty3d.wrong).length === 3 && only(faulty3d.wrong), `a swapped pair and a twisted piece are caught in the 3D view, and nothing else (${named(faulty3d.wrong).join(", ") || "none"})`);
  check(named(faultyFlat.wrong).length === 3 && only(faultyFlat.wrong), `...and in the flat view (${named(faultyFlat.wrong).join(", ") || "none"})`);
  const healed = await sweep3d();
  check(healed.wrong.length === 0, "after redrawing from the model, the 3D view is clean again");
});

labTest("drawing: each puzzle's flat view draws every sticker where the model has it", async ({ page, check, probe, play, settle }) => {
  // The Twist Cube's stickers slope, so more than one face can show part of one: its own test compares it with its pieces.
  for (const { id, flatView, pieces } of PUZZLES.filter((p) => p.flatView && !p.pieces.some((piece) => piece.curved))) {
    await page.selectOption("#puzzle-picker", id);
    await settle();
    for (const alg of ["", "R U", id === "pyraminx" ? "b Lv" : "x"]) {
      if (alg) await play(alg);
      const faces = await page.evaluate((names) => names.map((name) => window.xcubeProbe.flatStickers(name)), flatView.faces.map((f) => f.name));
      const wrong = faces.flatMap((list, i) => list.filter((s) => s.drawn?.slot !== s.slot || s.drawn.piece !== s.piece || s.drawn.color !== s.color)
        .map((s) => `${flatView.faces[i].name} ${s.slot}: ${JSON.stringify(s.drawn)}, want piece ${s.piece} in ${s.color}`));
      const shown = faces.map((list) => list.length);
      // The X-Cube out of shape can cover stickers' faces with none: count where the shape never changes.
      const all = pieces.flatMap((p) => p.faces).filter((f) => f.sticker).length;
      check(!wrong.length && (id === "xcube" || shown.reduce((a, b) => a + b) === all), `${id} after "${alg}": ${shown.join(", ")} stickers by face, each as the model has it${wrong.length ? ": " + wrong.slice(0, 4).join("; ") : ""}`);
    }
  }
  // On screen, as the page draws it: each Pyraminx face's stickers under the boxes that overlap.
  await page.evaluate(() => document.getElementById("first").click());
  await settle();
  await page.locator("#net-canvas").scrollIntoViewIfNeeded();
  await settle();
  const png = (await page.locator("#net-canvas").screenshot()).toString("base64");
  const read = await page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const box = document.querySelector("#net-canvas").getBoundingClientRect(), net = document.querySelector("#net").getBoundingClientRect();
    const width = Number(document.getElementById("panel-flat").style.getPropertyValue("--net-width"));
    return [...document.querySelectorAll(".netlabel")].map((label) => {
      const colors = window.xcubeProbe.flatStickers(label.textContent).map((s) => {
        const x = net.left - box.left + (s.x * net.width) / width, y = net.top - box.top + (s.y * net.width) / width;
        return [...g.getImageData(Math.round((x * img.width) / box.width), Math.round((y * img.height) / box.height), 1, 1).data.slice(0, 3)].join();
      });
      return [label.textContent, colors.length, new Set(colors).size, colors[0]];
    });
  }, png);
  check(read.length === 4 && read.every(([, n, kinds]) => n === 9 && kinds === 1) && new Set(read.map((r) => r[3])).size === 4,
    `solved, the page shows nine stickers of one color on each of the Pyraminx's faces (${JSON.stringify(read)})`);
});

/**
 * What a straight look at one face of the flat view meets first, found from the shapes of the
 * pieces themselves: the piece, the color there (none on a cut) and its height toward the viewer.
 */
function lookAtFace(st, { normal, up }, x, y) {
  const P = st.puzzle, right = [up[1] * normal[2] - up[2] * normal[1], up[2] * normal[0] - up[0] * normal[2], up[0] * normal[1] - up[1] * normal[0]];
  for (let height = 1.55; height > -1.55; height -= 0.01) {
    const p = [0, 1, 2].map((i) => x * right[i] + y * up[i] + height * normal[i]);
    for (let s = 0; s < P.numSlots; s++) {
      const m = ROTATIONS[st.ori[s]], from = p.map((v, i) => v - P.slotPos[s][i]);
      if (from.some((v) => Math.abs(v) > 0.51)) continue;
      const own = [0, 1, 2].map((i) => m[i] * from[0] + m[i + 3] * from[1] + m[i + 6] * from[2]); // turned back to the piece's own frame
      const piece = P.pieces[st.occ[s]], depths = piece.curved.surfaces.map((surface) => surface.at(own).d);
      const nearest = Math.max(...depths);
      if (nearest > 0) continue;
      const { sticker } = piece.curved.surfaces[depths.indexOf(nearest)];
      return { piece: st.occ[s], sticker, color: sticker === null ? null : piece.faces.find((f) => f.sticker?.index === sticker).sticker.color, height, slot: s };
    }
  }
  return null;
}

labTest("drawing: the Twist Cube's flat view shows what a straight look at its curved pieces does, shaded by depth", async ({ page, check, probe, play, settle, flip }) => {
  const P = PUZZLES.find((p) => p.id === "twist"), { faces } = P.flatView;
  const steps = [-0.36, -0.18, 0, 0.18, 0.36], across = [-1, 0, 1].flatMap((cell) => steps.map((d) => cell + d));
  const st = State.solved(P);
  let deepest = null; // a point in a deeper layer
  const gray = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  for (const alg of ["", "R U F' L2 D B' R", "x"]) {
    if (alg) await play(alg);
    applyTurns(st, parseAlg(alg, P));
    let compared = 0, dark = 0, deep = 0;
    const wrong = [], bySticker = new Map();
    for (const face of faces) {
      // Leave out points near an edge, where the picture has its dark lines.
      const points = across.flatMap((x) => across.map((y) => [x, y])).flatMap(([x, y]) => {
        const want = lookAtFace(st, face, x, y);
        const around = [[0.07, 0], [-0.07, 0], [0, 0.07], [0, -0.07], [0.05, 0.05], [-0.05, 0.05], [0.05, -0.05], [-0.05, -0.05]].map(([dx, dy]) => lookAtFace(st, face, x + dx, y + dy));
        return want && around.every((a) => a && a.piece === want.piece && a.sticker === want.sticker) ? [{ x, y, want }] : [];
      });
      const drawn = await probe("flatAt", face.name, points.map(({ x, y }) => [x, y]));
      points.forEach(({ x, y, want }, i) => {
        const { hit, rgb } = drawn[i];
        compared++;
        if (want.color === null) dark++;
        if (hit?.piece !== want.piece || (want.color === null ? !hit.plastic : hit.color !== want.color)) wrong.push(`${face.name} ${x.toFixed(2)},${y.toFixed(2)}: ${JSON.stringify(hit)}, want ${want.piece} ${want.color}`);
        if (want.color === null) return;
        const layer = Math.round(1 - P.slotPos[want.slot].reduce((sum, v, k) => sum + v * face.normal[k], 0));
        if (layer) {
          deep++;
          deepest ??= { alg, face: face.name, at: [x, y], color: want.color, rgb };
        } else {
          const key = `${face.name} ${want.piece}`;
          bySticker.set(key, [...(bySticker.get(key) ?? []), { height: want.height, light: Math.max(...rgb), color: want.color }]);
        }
      });
    }
    check(!wrong.length && compared > 400 && deep > 5 && (alg === "" || dark > 5), `after "${alg}": ${compared} points show the piece and color there, ${dark} of them dark cuts and ${deep} in deeper layers${wrong.length ? `; ${wrong.length} wrong: ${wrong.slice(0, 4).join("; ")}` : ""}`);
    let sloped = 0, rising = 0;
    for (const list of bySticker.values()) for (const color of new Set(list.map((p) => p.color))) {
      const own = list.filter((p) => p.color === color).sort((a, b) => a.height - b.height), low = own[0], high = own.at(-1);
      if (high.height - low.height < 0.1) continue;
      sloped++;
      if (high.light > low.light) rising++;
    }
    check(sloped > 5 && rising === sloped, `after "${alg}": every sloped sticker in front gets darker toward its far end (${rising} of ${sloped})`);
  }
  // The Shading switch turns off the fade of a deeper layer.
  await page.click("#first"); await settle(); // solved, where the first deeper point was found
  const at = async () => (await probe("flatAt", deepest.face, [deepest.at]))[0].rgb;
  const faded = await at();
  await flip("shade", false); await settle();
  const plain = await at();
  check(gray(faded) < gray(plain) / 2, `a deeper sticker fades toward gray (color left: ${gray(plain)} without shading, ${gray(faded)} with it)`);
  await flip("shade", true);
  await page.click("#flat-info-btn");
  check(await page.locator("#flat-help").isVisible() && !(await page.locator("#flat-glow-help").isVisible()), "the flat view's ⓘ explains slopes and gray, and leaves out the glow this view doesn't draw");
}, { puzzle: "twist" });

labTest("drawing: the Twist Cube's flat view shades steadily as a layer turns, and fades no front piece", async ({ page, check, probe, settle }) => {
  // The position and view of the owner's reports.
  const P = PUZZLES.find((p) => p.id === "twist"), solved = State.solved(P), turned = State.solved(P);
  applyTurns(turned, parseAlg("F", P));
  const [before, current] = [encodeState(solved), encodeState(turned)];
  const saved = JSON.parse(await probe("debugInfo"));
  const turnFrames = (view, count) => page.evaluate(({ saved, before, current, view, count }) => Array.from({ length: count + 1 }, (_, i) => {
    const pausedTurn = { current: { before, turn: "F", forward: true, complement: false, progress: i / count }, queue: [], playing: false, playingBack: false };
    window.xcubeProbe.restoreDebug(JSON.stringify({ ...saved, base: before, turns: "F", cursor: 1, current, view, pausedTurn }));
    return { paused: window.xcubeProbe.turning().paused, F: window.xcubeProbe.flatSlopes("F"), D: window.xcubeProbe.flatSlopes("D") };
  }), { saved, before, current, view: view.map((v) => v / Math.hypot(...view)), count });
  const layer = P.slotPos.flatMap((p, s) => p[2] === 1 ? [P.slotName(s)] : []);
  const most = (slopes, face, slot) => Math.max(...slopes.slice(1).map((s, i) => Math.max(...["nearest", "farthest"].map((k) => Math.abs(s[face][slot][k] - slopes[i][face][slot][k])))));
  // Stickers edge-on to the front face are where rounding, which goes by the view, could count them in or out.
  for (const view of [[0.19292, -0.28943, -0.05968, 0.93566], [0.6664, -0.54277, -0.26459, 0.43738], [0.65542, 0.47699, -0.58523, 0.02026]]) {
    const slopes = await turnFrames(view, 60);
    const uneven = layer.map((slot) => [slot, most(slopes, "F", slot)]).filter(([, d]) => !(d < 1e-3));
    check(slopes.every((s) => s.paused) && !uneven.length, `seen from ${view.join(", ")}, turning F changes no piece's shading in the front face (${JSON.stringify(uneven)})`);
  }
  const slopes = await turnFrames([0.19292, -0.28943, -0.05968, 0.93566], 180);
  // From below the pieces do turn: DFL's next sticker comes into sight part-way.
  check(most(slopes, "D", "DFL") < 0.25, `from below, DFL's shading changes gradually (at most ${most(slopes, "D", "DFL").toFixed(2)} between frames)`);

  const messy = State.solved(P);
  const turns = "F F' R' U' F D U' D' S U' U R S' S S' F L B F' B' B L' F'";
  applyTurns(messy, parseAlg(turns, P));
  await probe("restoreDebug", JSON.stringify({ ...saved, base: before, turns, cursor: 23, current: encodeState(messy), view: [0.69496, -0.08316, -0.08145, 0.70957] }));
  await settle();
  const wrong = [];
  for (const { name, normal } of P.flatView.faces) {
    const seen = await probe("flatSlopes", name);
    P.slotPos.forEach((p, s) => {
      const behind = 1 - p.reduce((sum, v, k) => sum + v * normal[k], 0), { fade } = seen[P.slotName(s)];
      if (behind ? fade < (behind === 1 ? 0.5 : 0.8) : fade > 1e-3) wrong.push(`${name} ${P.slotName(s)}: ${fade}`);
    });
  }
  check(!wrong.length, `front pieces keep their color, and deeper ones fade toward gray (${wrong.join(", ") || "all"})`);
}, { puzzle: "twist" });

labTest("drawing: the Pyraminx's flat view turns over with the puzzle, and back", async ({ page, check, probe, play, settle }) => {
  const read = () => page.evaluate(() => {
    const rect = (e) => e.getBoundingClientRect(), panel = rect(document.getElementById("panel-flat")), info = rect(document.getElementById("flat-info-btn"));
    const faces = [...document.querySelectorAll("#net .netface")].map(rect);
    const names = [...document.querySelectorAll("#net .netlabel")].map((e) => e.textContent);
    const middle = (list) => list.reduce((sum, s) => sum + s.y / list.length, 0);
    const shown = Object.fromEntries(names.map((name) => [name, window.xcubeProbe.flatStickers(name)]));
    return {
      names: [...names].sort().join(),
      right: names.every((name) => shown[name].length === 9 && shown[name].every((s) => s.drawn?.slot === s.slot && s.drawn.color === s.color)),
      yellow: names.find((name) => shown[name].every((s) => s.color === "Y")),
      frontAbove: middle(shown.Green) < middle(shown.Yellow),
      whole: faces.every((r) => r.top >= panel.top && r.bottom <= panel.bottom && r.left >= panel.left && r.right <= panel.right),
      clear: faces.every((r) => r.right <= info.left || r.top >= info.bottom || r.bottom <= info.top),
    };
  });
  const flat = async () => { await page.click('[data-tab="flat"]'); await settle(); return read(); };
  const up = await flat();
  check(up.names === "Blue,Green,Red,Yellow" && up.right && up.yellow === "Yellow" && up.frontAbove && up.whole && up.clear, `point up, yellow is the bottom face, below the front (${JSON.stringify(up)})`);
  await play("z2");
  const over = await flat();
  check(over.names === "Blue,Green,Red,Yellow" && over.right && over.yellow === "Yellow" && !over.frontAbove && over.whole && over.clear, `after z2, point down, yellow is the top face, above the front, and the ⓘ is clear of the faces (${JSON.stringify(over)})`);
  await play("R");
  check((await flat()).right, "a turn point down shows where the model has it");
  await page.selectOption("#puzzle-picker", "cube3"); await settle();
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  check((await flat()).names === over.names, "it is still point down after another puzzle was shown");
  await play("z2");
  check((await flat()).names === up.names, "a second z2 turns it back");
}, { puzzle: "pyraminx", expand: false, context: { viewport: { width: 390, height: 844 } } });

for (const [size, context] of [["phone", { viewport: { width: 390, height: 844 } }], ["wide screen", { viewport: { width: 1200, height: 900 } }]]) labTest(`drawing: on a ${size}, each name in the Pyraminx's flat view is beside its own face, clear of the glow`, async ({ page, check, play, settle }) => {
  if (size === "phone") await page.click('[data-tab="flat"]');
  const pyraminx = PUZZLES.find((p) => p.id === "pyraminx");
  for (const [view, pointUp] of [[pyraminx.flatView, "Green"], [pyraminx.turnedOver.flatView, null]]) {
    await settle();
    const { labels, px } = await page.evaluate(() => {
      const net = document.getElementById("net").getBoundingClientRect();
      return { px: net.width, labels: [...document.querySelectorAll("#net .netlabel")].map((e) => { const r = e.getBoundingClientRect(); return { name: e.textContent, left: r.left - net.left, right: r.right - net.left, top: r.top - net.top, bottom: r.bottom - net.top }; }) };
    });
    // How far a label's box is from a face's triangle, in puzzle units: three stickers to an edge.
    const apart = (label, face) => {
      const { box, extent } = view.faces.find((f) => f.name === face), unit = box.w / (extent.right - extent.left), toPage = px / view.width;
      const up = (face === "Green") === (pointUp === "Green") ? 1 : -1;
      const corner = [[0, up * Math.sqrt(3)], [-1.5, -up * Math.sqrt(3) / 2], [1.5, -up * Math.sqrt(3) / 2]].map(([x, y]) => [(box.x + (x - extent.left) * unit) * toPage, (box.y + (extent.top - y) * unit) * toPage]);
      let least = Infinity;
      corner.forEach(([ax, ay], i) => {
        const [bx, by] = corner[(i + 1) % 3];
        for (let t = 0; t <= 1; t += 0.01) {
          const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
          least = Math.min(least, Math.hypot(Math.max(label.left - x, 0, x - label.right), Math.max(label.top - y, 0, y - label.bottom)));
        }
      });
      return least / unit / toPage;
    };
    const found = Object.fromEntries(labels.map((l) => [l.name, Object.fromEntries(labels.map((f) => [f.name, +apart(l, f.name).toFixed(2)]))]));
    check(labels.length === 4 && labels.every((l) => found[l.name][l.name] < 0.5 && Object.values(found[l.name]).every((d) => d > 0.24)), `each name is close to its own face and off every face (${JSON.stringify(found)})`);
    await play("z2");
    if (size === "phone") await page.click('[data-tab="flat"]');
  }
}, { puzzle: "pyraminx", expand: size !== "phone", context });

labTest("drawing: the Pyraminx's flat view turns smoothly to its other hold, and back", async ({ page, check, probe, settle }) => {
  await page.click('[data-tab="flat"]');
  await settle();
  // The flat view draws once the panel has scrolled in; a stopped clock would hold that up.
  await page.waitForFunction(() => window.xcubeProbe.drawCount().flat > 0);
  const start = Date.now();
  await page.clock.install({ time: start });
  const drawn = (await probe("drawCount")).view;
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForFunction((n) => window.xcubeProbe.drawCount().view > n, drawn);
  await page.clock.pauseAt(start + 10000);
  await page.$eval("#speed", (el) => { el.value = "20"; el.dispatchEvent(new Event("input")); });
  // Where the yellow face is on screen, from the pixels, and whether the page can scroll sideways.
  const look = async () => {
    const png = (await page.locator(".net-wrap").screenshot()).toString("base64");
    return page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, image.width, image.height);
      let n = 0, x = 0, y = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 225 && data[i + 1] > 180 && data[i + 2] < 60) { n++; x += (i / 4) % image.width; y += Math.floor(i / 4 / image.width); }
      return { n, x: x / n / image.width, y: y / n / image.height, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth };
    }, png);
  };
  const turning = () => probe("turning");
  // The face names: whether they show, once any fade is over, and where they are.
  const labels = async () => {
    await page.waitForTimeout(400);
    return page.evaluate(() => ({
      shown: +getComputedStyle(document.getElementById("net")).opacity,
      button: +getComputedStyle(document.querySelector("#panel-flat .view-head")).opacity,
      at: [...document.querySelectorAll("#net .netlabel")].map((e) => { const r = e.getBoundingClientRect(), net = document.getElementById("net").getBoundingClientRect(); return `${e.textContent} ${Math.round(r.x - net.x)},${Math.round(r.y - net.y)}`; }).join("; "),
      size: (({ a, b }) => Math.hypot(a, b))(new DOMMatrix(getComputedStyle(document.getElementById("net-canvas")).transform)),
    }));
  };
  let half;
  const atRest = await labels();
  const follow = async (press) => {
    const seen = [await look()];
    await page.evaluate(press);
    for (const at of [0.05, 0.25, 0.4, 0.5, 0.6, 0.75, 0.98]) {
      for (let i = 0; i < 400; i++) { const { done } = await turning(); if (done === null ? i > 5 : done >= at) break; await page.clock.fastForward(16); }
      check((await turning()).done !== null, `the turn is still under way at ${at}`);
      seen.push(await look());
      if (at === 0.5) half = await labels();
    }
    for (let i = 0; i < 50 && (await turning()).done !== null; i++) await page.clock.fastForward(16);
    await page.clock.fastForward(500);
    seen.push(await look());
    return seen;
  };
  const where = (seen) => JSON.stringify(seen.map(({ x, y }) => [+x.toFixed(2), +y.toFixed(2)]));
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const steady = (seen) => seen.every((s) => s.n > 500 && !s.wide) && apart(seen[0], seen[1]) < 0.03 && apart(seen.at(-1), seen.at(-2)) < 0.03 && seen.slice(1).every((s, i) => apart(s, seen[i]) < 0.35);
  const over = await follow(() => document.querySelector('[data-move="z2"]').click());
  check(over[0].y > 0.6 && over.at(-1).y < 0.4 && steady(over), `z2 carries yellow from the bottom to the top without a jump, and the page never scrolls sideways (${where(over)})`);
  check(atRest.shown === 1 && atRest.button === 1 && half.shown === 0 && half.button === 0 && half.at === atRest.at, `half way, the face names and the ⓘ are hidden, and haven't moved (${JSON.stringify([atRest, half])})`);
  check(Math.abs(half.size - 1) < 1e-6, `half way, the flat view is its full size (${half.size})`);
  const after = await labels();
  check(after.shown === 1 && after.button === 1 && after.at.includes("Yellow"), `when it is done they show again, named by color (${JSON.stringify(after)})`);
  const middle = over[4];
  check(middle.x < 0.45, `clockwise, as the front face goes in the 3D view: yellow passes on the left (${where([middle])})`);
  const back = await follow(() => document.getElementById("undo").click());
  check(back[0].y < 0.4 && back.at(-1).y > 0.6 && steady(back), `Undo carries it back (${where(back)})`);
  check(back[4].x < 0.45, "by the same path");
  check(await page.evaluate(() => !document.getElementById("net-canvas").style.transform), "at rest the flat view isn't turned");
}, { puzzle: "pyraminx", expand: false, motion: true, context: { viewport: { width: 390, height: 844 } } });

labTest("drawing: a Pyraminx face turning in its plane stops halfway to its neighbors in the flat view", async ({ page, check, probe, settle }) => {
  await page.locator("#net-canvas").scrollIntoViewIfNeeded();
  await settle();
  const start = Date.now();
  await page.clock.install({ time: start });
  const drawn = (await probe("drawCount")).view;
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForFunction((n) => window.xcubeProbe.drawCount().view > n, drawn);
  await page.clock.pauseAt(start + 10000);
  await page.$eval("#speed", (el) => { el.value = "0"; el.dispatchEvent(new Event("input")); });
  // Bv turns the front face in its plane, carrying its corners toward the other faces.
  await page.evaluate(() => document.querySelector('[data-move="Bv"]').click());
  const done = async () => (await probe("turning")).done;
  for (let i = 0; i < 200 && !((await done()) >= 0.45); i++) await page.clock.fastForward(16);
  const at = await done();
  const png = (await page.locator("#net-canvas").screenshot()).toString("base64");
  const front = PUZZLES.find((p) => p.id === "pyraminx").flatView.faces.find((f) => f.name === "Green");
  const green = await page.evaluate(async ({ png, box, extent, stop }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const canvas = document.querySelector("#net-canvas").getBoundingClientRect(), net = document.querySelector("#net").getBoundingClientRect();
    const px = net.width / Number(document.getElementById("panel-flat").style.getPropertyValue("--net-width")); // CSS pixels per layout unit
    const unit = ((extent.right - extent.left) / box.w) / px;
    const { data } = g.getImageData(0, 0, img.width, img.height);
    let inside = 0, past = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (!(data[i + 1] > 110 && data[i] < 70 && data[i + 2] < 110)) continue;
      const x = (((i / 4) % img.width) * canvas.width) / img.width + canvas.left - net.left, y = (Math.floor(i / 4 / img.width) * canvas.height) / img.height + canvas.top - net.top;
      const u = extent.left + (x - box.x * px) * unit, v = extent.top - (y - box.y * px) * unit;
      // The lines toward the right, left and bottom faces, a pixel or two of slack.
      const out = Math.max(Math.abs(u) * Math.sqrt(3) / 2 + v / 2, -v);
      if (out > stop + 0.06) past++;
      else inside++;
    }
    return { inside, past };
  }, { png, box: front.box, extent: front.extent, stop: front.stops[0].at });
  check(at >= 0.45 && at < 0.7 && green.inside > 1000 && green.past === 0, `${Math.round(at * 100)}% through Bv, the green front face draws in its own space alone (${JSON.stringify(green)} pixels)`);
}, { puzzle: "pyraminx", motion: true });

labTest("drawing: the flat view shows each face's cells in the model's colors, laid out as the face is seen", async ({ page, check, probe, settle, sweepFlat }) => {
  let fl = await sweepFlat();
  const shapeOk = ["U", "D"].every((f) => fl.counts[f] === 21) && ["F", "B", "R", "L"].every((f) => fl.counts[f] === 15);
  check(shapeOk && fl.wrong.length === 0, `flat view, solved: X-faces show 21 cells, side faces 15, each in the model's color (${JSON.stringify(fl.counts)})${fl.wrong.length ? ": " + fl.wrong.slice(0, 4).join("; ") : ""}`);
  // Rows run top to bottom as the face is seen.
  const layout = await page.evaluate(() => {
    const P = window.xcubeProbe;
    const at = (f, r, c) => {
      const h = P.flatFace(f)[r][c];
      return h && !h.plastic ? h.slot : String(h && "plastic");
    };
    return [at("F", 1, 1), at("F", 2, 4), at("U", 0, 1), at("U", 4, 2), at("R", 1, 4), at("D", 0, 2)].join(" ");
  });
  check(layout === "Fx.UL Rx.F Bx.UL Fx.U Bx.UR Fx.D", `flat view layout (F up-left, F right edge, U top row from the back, U bottom edge, R right edge, D top edge: ${layout})`);
  await page.fill("#alg", MIXED);
  await page.click("#load");
  await page.click("#last"); // play
  await settle();
  fl = await sweepFlat();
  check((await probe("turns")) === MIXED && fl.wrong.length === 0, `flat view after ${MIXED}: every cell in the model's color (${JSON.stringify(fl.counts)})${fl.wrong.length ? ": " + fl.wrong.slice(0, 4).join("; ") : ""}`);
});

labTest("multi-puzzle: the selector fits beside Home and Hold on a phone", async ({ page, check, probe, settle }) => {
  const layout = () => page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const scene = box("#scene"), home = box('[data-view="home"]'), hold = box("#hold"), picker = box(".puzzle-choice");
    return { sceneHeight: scene.height, home: [home.left, home.right, home.top], hold: [hold.left, hold.right, hold.top],
      picker: [picker.left, picker.right, picker.top], viewport: document.documentElement.clientWidth,
      width: document.documentElement.scrollWidth, holdFits: document.querySelector("#hold").scrollWidth <= Math.ceil(hold.width), holdScroll: document.querySelector("#hold").scrollWidth };
  });
  const initial = await layout();
  check(initial.width <= initial.viewport && initial.picker[1] <= initial.viewport &&
    initial.home[1] <= initial.hold[0] && initial.hold[1] <= initial.picker[0] &&
    Math.abs(initial.home[2] - initial.picker[2]) < 5, `Home, Hold and the puzzle selector fit on one row (${JSON.stringify(initial)})`);
  check(initial.holdFits, "the Hold line is fully visible");
  await page.selectOption("#puzzle-picker", "cube3");
  await settle();
  check(/^C2:/.test(await probe("state")), "the selector switches to the 3x3x3");
  check(Math.abs((await layout()).sceneHeight - initial.sceneHeight) < 1, "switching puzzles keeps the 3D view height");
  await page.click("#edit-start");
  check(await page.locator("#puzzle-picker").evaluate((e) => e.inert), "the selector is unavailable during an edit");
  await page.click("#edit-cancel");
  check(!(await page.locator("#puzzle-picker").evaluate((e) => e.inert)), "the selector is available after editing");
}, { url: standaloneUrl, context: { viewport: { width: 320, height: 700 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } });

labTest("axis: arrow keys keep the selected tab among visible panels", async ({ page, check }) => {
  await page.selectOption("#puzzle-picker", "axis");
  const start = page.locator('[data-tab="start"]');
  const turn = page.locator('[data-tab="turn"]');
  const algorithms = page.locator('[data-tab="algs"]');
  const solve = page.locator('[data-tab="solve"]');
  await start.focus();
  await page.keyboard.press("ArrowRight");
  check(await turn.getAttribute("aria-selected") === "true" && await turn.evaluate((t) => t === document.activeElement),
    "ArrowRight selects and focuses Turn");
  await page.keyboard.press("ArrowRight");
  check(await algorithms.getAttribute("aria-selected") === "true" && await algorithms.evaluate((t) => t === document.activeElement),
    "ArrowRight selects and focuses Algorithms");
  await page.keyboard.press("ArrowRight");
  check(await solve.getAttribute("aria-selected") === "true" && await solve.evaluate((t) => t === document.activeElement),
    "ArrowRight selects and focuses Solve");

  // Flat is hidden on the Axis Cube, so Solve is the last tab.
  await page.evaluate(() => document.addEventListener("keydown", () => {
    const tab = document.querySelector('#tabs [aria-selected="true"]');
    document.getElementById("tabs").dataset.keySelection = `${tab?.dataset.tab} ${tab?.tabIndex}`;
  }, { once: true }));
  await page.keyboard.press("ArrowRight");
  check(await page.locator("#tabs").getAttribute("data-key-selection") === "solve 0" &&
    await solve.evaluate((t) => t === document.activeElement),
    "ArrowRight at Solve keeps it selected and in the tab order");

  await page.keyboard.press("ArrowLeft");
  check(await algorithms.getAttribute("aria-selected") === "true" && await algorithms.evaluate((t) => t === document.activeElement),
    "ArrowLeft moves back to Algorithms");
}, { url: hostedUrl });

// Local sticker indices on the Axis Cube's solved shell.
const AXIS_GREEN = 4, AXIS_PURPLE = 0;

labTest("views: each puzzle's named buttons and Home select the defined views", async ({ page, check, probe, settle }) => {
  const sameView = (actual, expected) =>
    Math.abs(actual.reduce((dot, v, i) => dot + v * expected[i], 0)) > 1 - 1e-8;
  const firstId = await page.inputValue("#puzzle-picker");
  check(sameView(await probe("view"), PUZZLES.find((p) => p.id === firstId).views.home), `the default puzzle (${firstId}) starts in Home`);
  for (const puzzle of PUZZLES) {
    await page.selectOption("#puzzle-picker", puzzle.id);
    await settle();
    const buttons = [{ id: "home", label: "Home", orientation: puzzle.views.home }, ...puzzle.views.buttons];
    const visible = await page.locator("#views button:visible").evaluateAll((els) =>
      els.map((el) => [el.dataset.view, el.textContent, el.scrollWidth <= el.clientWidth]));
    check(JSON.stringify(visible) === JSON.stringify(buttons.map(({ id, label }) => [id, label, true])),
      `${puzzle.id}: the defined buttons appear in order with room for their labels`);
    for (const { id, orientation } of [...puzzle.views.buttons, buttons[0]]) {
      await page.locator(`#views [data-view="${id}"]`).click();
      await settle();
      check(sameView(await probe("view"), orientation), `${puzzle.id}: ${id} selects its defined orientation`);
    }
  }
}, { puzzle: null, context: { viewport: { width: 900, height: 900 } } });

labTest("axis: the Lab draws, turns, shuffles and restores the Axis Cube", async ({ page, check, probe, play, settle, hold, counter, gesture }) => {
  const pick = (id) => page.selectOption("#puzzle-picker", id);
  const tab = (name) => page.locator(`[data-tab="${name}"]`).click();
  const xcube = await probe("state");
  const sharedHome = await probe("view");
  await tab("flat");
  await pick("axis");
  await settle();
  const solved = await probe("state");
  check(/^A2:/.test(solved) && await page.locator("#shape-chip").isVisible(), "the picker opens a solved Axis Cube");
  check(await page.locator("#edit-start").isVisible() && await page.locator('[data-tab="solve"]').isVisible() &&
    await page.locator('[data-tab="flat"]').isHidden() && await page.locator('[data-tab="start"]').getAttribute("aria-selected") === "true",
  "the picker brings Start and Edit puzzle into view from Flat, shows Solve and leaves Flat out");
  const layout = await page.locator("#hold").evaluate((e) => ({
    fits: e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    words: e.innerText.replace(/\s+/g, " "),
  }));
  check(layout.fits && layout.words === "Hold: purple and white up, green and white front, green and purple right",
    `the Hold line has its label, a space and both colors of each center ("${layout.words}")`);
  const verifyStickers = () => page.evaluate(() => {
    const p = window.xcubeProbe;
    const hits = p.scan3d(2);
    const wrong = [];
    for (const { slot, face, color, piece, modelPiece } of hits) {
      if (slot === "?" || color !== p.model(slot, face) || piece !== modelPiece) wrong.push(`${slot}/${face}`);
    }
    return {
      wrong: [...wrong, ...p.missing3d()],
      stickers: hits.map(({ slot, face }) => `${slot}/${face}`).sort(),
      up: hits.filter(({ slot }) => slot === "U").map(({ color }) => color).sort().join(""),
    };
  });
  const home = await verifyStickers();
  check(!home.wrong.length && home.up === "PW" && home.stickers.length > 10 && JSON.stringify(await probe("view")) === JSON.stringify(sharedHome),
    `the default view shares Home's turn axes and shows the purple and white center up (${JSON.stringify(home)})`);
  await tab("turn");
  await page.locator('[data-move="U"]').click();
  await settle();
  const afterU = await probe("state");
  check(afterU !== solved && await probe("turns") === "U" && await page.locator("#history .tok").textContent() === "U",
    "the turn button changes the position and lists the Axis Cube's turn");
  const turned = await verifyStickers();
  check(!turned.wrong.length && turned.stickers.join() !== home.stickers.join(),
    `the turned pieces draw their stickers in the right slots and colors (${JSON.stringify(turned)})`);
  await page.locator("#undo").click();
  await settle();
  check(await probe("state") === solved && await page.locator("#message").textContent() === "Undid U.",
    "Undo puts the Axis Cube back and names its turn");
  const from = await probe("sticker", "F", AXIS_GREEN);
  const [down, ...dragAfterHold] = drag(from, 55, 25);
  await gesture([down, 500, ...dragAfterHold]);
  await settle();
  check(await probe("state") === solved && JSON.stringify(await probe("view")) !== JSON.stringify(sharedHome),
    "holding a piece before dragging changes the view");
  await page.locator('[data-view="home"]').click();
  await settle();
  const sameHome = await verifyStickers();
  check(JSON.stringify(await probe("view")) === JSON.stringify(sharedHome) && JSON.stringify(sameHome) === JSON.stringify(home),
    "Home restores the view with the purple and white center up");

  const holdBefore = await hold();
  await play("R M 2Uw'");
  const played = await probe("state");
  check(played !== afterU && await counter() === "3/3" && await hold() !== holdBefore, "typed turns play and update the centers");
  await page.locator("#rewind").click();
  await settle();
  check(await probe("state") === solved && await counter() === "0/3", "backward playback returns to the start");
  await page.locator("#last").click();
  await settle();
  check(await probe("state") === played, "playing again repeats the position");

  await tab("start");
  await page.fill("#save-name", "Axis position");
  await page.locator("#save").click();
  await page.locator("#shuffle").click();
  await settle();
  check((await probe("shuffleTurns")).split(" ").length === 30 && await probe("state") !== played &&
    await counter() === "0/0", "Shuffle plays 30 turns and makes the result the new start");
  await pick("xcube");
  check(await probe("state") === xcube && await page.locator("#edit-start").isVisible() &&
    await page.locator('[data-tab="solve"]').isVisible() && await page.locator('[data-tab="flat"]').isVisible(), "the X-Cube keeps its position and controls");
  await page.locator("#saved-list li").filter({ hasText: "Axis position" }).getByRole("button", { name: "Load" }).click();
  check(await probe("state") === played && await page.inputValue("#puzzle-picker") === "axis", "loading a saved position selects the Axis Cube");
  await pick("cube3");
  check(/^C2:/.test(await probe("state")) && await page.locator("#edit-start").isVisible(), "the 3x3x3 keeps its own position and controls");
  await page.locator(".code-box summary").click();
  await page.fill("#code", played);
  await page.locator("#import").click();
  check(await probe("state") === played && await page.inputValue("#puzzle-picker") === "axis", "importing A2 selects and restores the Axis Cube");
}, { url: hostedUrl });

labTest("axis swipes: tilted stickers turn in the direction of a drag using their current layers", async ({ page, check, probe, startFresh, swipe, gesture, play, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await startFresh();
  const solved = await probe("state");
  const home = await probe("view");
  const from = await probe("sticker", "F", AXIS_GREEN);
  const hit = await probe("at3d", from.x, from.y);
  check(hit?.slot === "F" && hit.color === "G", "the swipe starts on the front center's green sticker");

  // The center can turn either middle slice. A diagonal across the corner turns the front layer.
  const corner = await probe("sticker", "UFR", AXIS_PURPLE);
  for (const [at, dx, dy, move] of [[from, 5, 32, "M"], [from, 32, 12, "E"], [corner, 19, 26, "F"]]) {
    await swipe(at, dx, dy);
    const turns = await probe("turns");
    check(turns === move && await probe("state") !== solved &&
      JSON.stringify(await probe("view")) === JSON.stringify(home), `the swipe turns ${move} without tumbling (played "${turns}")`);
    const swiped = await probe("state");
    await startFresh();
    await play(move);
    check(await probe("state") === swiped, `swiping and typing ${move} give the same position`);
    await startFresh();
  }

  await gesture([["pointerdown", from.x, from.y], ["pointerup", from.x - 32, from.y - 12]]);
  check(await probe("turns") === "E'", "a flick in the opposite direction turns E′ even without intermediate events");

  await startFresh();
  await play("R");
  await page.evaluate(() => document.querySelector('[data-view="front"]').click());
  await settle();
  const moved = await probe("sticker", "UBR", AXIS_GREEN);
  const afterR = await probe("at3d", moved.x, moved.y);
  check(afterR?.slot === "UBR" && afterR.color === "G", "the swipe hits the green sticker moved from UFR to UBR");
  await swipe(moved, -23, -24);
  const turns = await probe("turns");
  check(turns === "R B", `the moved sticker turns its current back layer in the Front view (played "${turns}")`);
}, { url: hostedUrl });

labTest("axis: rounded pieces carry all their stickers and shading darkens recesses", async ({ page, check, probe, play, settle, flip }) => {
  await page.selectOption("#puzzle-picker", "axis");
  const meshes = await probe("axisMeshes");
  check(meshes.rounded === 26 && meshes.stickers === 42, "all 26 pieces have curved plastic and carry all 42 stickers");
  await page.locator("#render-btn").click();
  check(await page.locator("#shade").isVisible() && await page.locator("#shade").isChecked(), "the display panel offers Shading");
  await page.locator("#render-btn").click();

  await page.locator('[data-tab="turn"]').click();
  await play("R U F' M2");
  const on = await probe("axisDrawnFrame");
  await flip("shade", false);
  await settle();
  const off = await probe("axisDrawnFrame");
  const darker = on.filter((p, i) => off[i] - p > 12).length;
  const lighter = on.filter((p, i) => p - off[i] > 12).length;
  check(darker > 100 && lighter < 15,
    `Shading darkens contact areas in the scrambled drawing (${darker} pixels darker, ${lighter} lighter)`);

  await flip("shade", true);
  await settle();
  const restored = await probe("axisDrawnFrame");
  check(on.every((p, i) => Math.abs(p - restored[i]) < 3), "re-enabling Shading restores the same contact shadows");
}, { url: hostedUrl });

labTest("axis: the glow follows angled faces and turns", async ({ page, check, probe, play, settle, flip }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  const changed = (a, b) => a.filter((p, i) => Math.abs(p - b[i]) > 16).length;
  const solved = await probe("axisDrawnFrame");
  const solvedGlow = await probe("axisDrawnFrame", true);
  const initial = await probe("glowStats");
  check(initial.total === 132 && initial.shown > 0, `angled sticker edges have glow (${JSON.stringify(initial)})`);
  const paint = await probe("glowPaintTrial", "P");
  check(paint.painted && paint.blank && paint.focus && paint.other, `paint, unpainted stickers and the step focus use the piece's sticker index (${JSON.stringify(paint)})`);
  check(changed(solved, solvedGlow) > 20, `the solved puzzle shows its glow (${changed(solved, solvedGlow)} pixels)`);
  await page.locator('[data-tab="turn"]').click();
  await play("R");
  const partial = await probe("stickerGlow", "B", 2, 0);
  check(partial?.shown, `the exposed sticker glows beside a partially covered face (${JSON.stringify(partial)})`);
  const exposedEnd = await probe("stickerGlow", "UB", 2, 0);
  check(exposedEnd?.shown, `an exposed edge end glows even when its midpoint is covered (${JSON.stringify(exposedEnd)})`);
  const partialOpacity = await probe("stickerGlowOpacity", "D", 2, 1, [.25, .57]);
  check(partialOpacity && partialOpacity[0] < .05 && partialOpacity[1] > .1, `the covered part of the edge has no glow, while its exposed end glows (${JSON.stringify(partialOpacity)})`);
  await play("R U F' M2");
  const turned = await probe("axisDrawnFrame");
  const turnedGlow = await probe("axisDrawnFrame", true);
  check(changed(turned, turnedGlow) > 20 && changed(solvedGlow, turnedGlow) > 500, "the turned position draws glow beside its pieces");
  await play("R");
  const afterTurn = await probe("axisDrawnFrame");
  const afterTurnGlow = await probe("axisDrawnFrame", true);
  await flip("glow", false);
  await settle();
  const hidden = await probe("axisDrawnFrame", true);
  check(changed(afterTurn, hidden) === 0 && changed(afterTurnGlow, hidden) > 20, "turning Glow off clears the light");
}, { url: hostedUrl });

labTest("multi-puzzle: the 3x3x3 plays, draws and restores its own turns and positions", async ({ page, check, probe, play, settle, sweep3d, sweepFlat }) => {
  const pick = (id) => page.selectOption("#puzzle-picker", id);
  const original = await probe("state");
  await pick("cube3");
  const solved = await probe("state");
  check(/^C2:/.test(solved), "the puzzle picker starts a solved 3x3x3");
  check(await page.locator("#outer-turns").isHidden() && await page.locator("#shape-tool").isHidden(), "X-Cube extension controls are hidden");

  await page.locator('[data-tab="turn"]').click();
  await play("R M 2Uw'");
  const turned = await probe("state");
  check(turned !== solved && await probe("turns") === "R M 2Uw'", "face, slice and typed wide turns play");
  const flat = await sweepFlat();
  const view = await sweep3d();
  check(Object.values(flat.counts).every((count) => count === 9) && !flat.wrong.length, `flat view draws the model's nine stickers per face (${JSON.stringify(flat)})`);
  check(view.stickers > 0 && !view.wrong.length, `3D stickers match the model (${JSON.stringify(view)})`);

  await page.locator('[data-tab="algs"]').click();
  check(await page.locator("#known-list .saved-name").filter({ hasText: /^Sune$/ }).count() === 1 &&
    await page.locator("#known-list .saved-name").filter({ hasText: /Baum/ }).count() === 0,
  "the 3x3x3 list offers practice algorithms and excludes X-Cube algorithms");
  await page.fill("#alg-name", "Wide turns");
  await page.click("#alg-save");
  await page.locator('[data-tab="start"]').click();
  await page.fill("#save-name", "Turned 3x3x3");
  await page.click("#save");
  await pick("xcube");
  check(await probe("state") === original, "the picker returns to the X-Cube position");
  await pick("cube3");
  check(await probe("state") === turned && await probe("turns") === "R M 2Uw'", "switching back restores the 3x3x3 position and turns");

  await pick("xcube");
  await page.locator(".code-box summary").click();
  await page.fill("#code", turned);
  await page.click("#import");
  check(await probe("state") === turned && await page.inputValue("#puzzle-picker") === "cube3", "loading a 3x3x3 code switches puzzles automatically");
  await pick("xcube");
  await page.locator("#saved-list li").filter({ hasText: "Turned 3x3x3" }).getByRole("button", { name: "Load" }).click();
  check(await probe("state") === turned, "loading a saved position selects its puzzle");
  await pick("xcube");
  await page.locator('[data-tab="algs"]').click();
  check(await page.locator("#known-list .saved-name").filter({ hasText: "Wide turns" }).count() === 0, "the X-Cube list excludes saved 3x3x3 algorithms");
  await page.locator('[data-tab="start"]').click();
  await pick("cube3");
  await page.locator('[data-tab="algs"]').click();
  await page.locator("#known-list li").filter({ hasText: "Wide turns" }).getByRole("button", { name: "Load" }).click();
  check(await probe("state") === solved && JSON.parse(await probe("debugInfo")).turns === "R M 2Uw'", "a saved algorithm loads with its puzzle and notation");
  await page.click("#last");
  await settle();
  await page.reload();
  await page.locator("#resume-yes").click();
  await settle();
  check(await probe("state") === turned && await probe("turns") === "R M 2Uw'", "the restart offer restores the 3x3x3 position and turns");

  await page.locator('[data-tab="start"]').click();
  await page.click("#shuffle");
  await settle();
  const shuffle = await probe("shuffleTurns");
  check(shuffle.split(" ").length === 30 && shuffle.split(" ").every((turn) => /^[RLUDFBMES][2']?$/.test(turn)), "shuffle uses the offered 3x3x3 layers");
  await page.locator('[data-tab="algs"]').click();
  await page.locator("#known-list li").filter({ has: page.locator(".saved-name").filter({ hasText: /^Sune$/ }) }).getByRole("button", { name: "Load" }).click();
  check(await page.locator("#status").getAttribute("data-solved") === "false", "Sune loads an unsolved practice position");
  await page.click("#last");
  await settle();
  check(await page.locator("#status").getAttribute("data-solved") === "true", "playing the built-in Sune solves the example");
}, { url: hostedUrl });

/** Next step during a solve, or a failure that says why it stayed grayed out (the cursor against the turns, the step's line, whether the Lab is idle). */
async function nextStepOrSay(page) {
  // Every press and click anywhere (capture, so nothing can swallow it first), with what it
  // landed on and the position and step just before and after it.
  await page.evaluate(() => {
    if (window.__playTaps) return;
    window.__playTaps = [];
    const at = () => {
      try {
        const d = JSON.parse(window.xcubeProbe.debugInfo());
        return `${d.cursor}/${d.turns.split(" ").filter(Boolean).length} step ${window.xcubeProbe.guide()?.index ?? "-"}`;
      } catch (e) {
        return `probe failed: ${e}`;
      }
    };
    for (const type of ["pointerdown", "click"])
      document.addEventListener(type, (e) => {
        const t = e.target instanceof Element ? e.target.closest("[id]") : null;
        const last = document.getElementById("last");
        const tap = { type, on: t?.id ?? String(e.target), lastDisabled: last.disabled, lastHidden: last.hidden, before: at(), after: "" };
        window.__playTaps.push(tap);
        if (window.__playTaps.length > 8) window.__playTaps.shift();
        setTimeout(() => (tap.after = at()), 0);
      }, true);
  });
  try {
    await page.click("#next-step", { timeout: 15000 });
  } catch (e) {
    const state = await page.evaluate(() => {
      const d = JSON.parse(window.xcubeProbe.debugInfo());
      return { cursor: d.cursor, turns: d.turns.split(" ").filter(Boolean).length, steps: d.steps.slice(-3), line: document.getElementById("guide-line").textContent, button: document.getElementById("next-step").textContent, idle: window.xcubeProbe.idle(), solved: document.getElementById("status").dataset.solved, playTaps: window.__playTaps };
    });
    throw new Error(`Next step stayed grayed out: ${JSON.stringify(state)}`, { cause: e });
  }
}

labTest("guide: a solved 3x3x3 needs no step in any hold", async ({ page, check, play }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  const guide = page.locator("#guide");
  const white = guide.getByRole("button", { name: "White", exact: true });
  const top = guide.getByRole("button", { name: "The color on top now" });
  const start = guide.getByRole("button", { name: "Start solving" });
  for (const hold of ["x", "x2", "z'"]) {
    await page.click('[data-tab="turn"]');
    await play(hold);
    await page.click('[data-tab="solve"]');
    await white.click();
    check(await start.isDisabled(), `White leaves Start solving disabled after ${hold}`);
    await top.click();
    check(await start.isDisabled(), `the color on top leaves Start solving disabled after ${hold}`);
  }
});

// A finished solve: its numbers, Done, and no "End the solve?" question, on two puzzles.
async function finishSolve(page, settle, limit) {
  for (let i = 0; i < limit && await page.locator("#big-next").getAttribute("data-kind") !== "solved"; i++) {
    const kind = await page.locator("#big-next").getAttribute("data-kind");
    if (kind !== "step" && await page.locator("#guide-start").innerText() === "Play step") await page.click("#guide-start");
    else await page.click("#big-next");
    await settle();
  }
}
labTest("guide: a finished solve says so with its numbers, stays to be gone back through, and Done ends it", async ({ page, check, probe, play, settle }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await page.click('[data-tab="turn"]');
  await play("R U' R U R U R U' R' U' R2 x2"); // yellow up, a U-permutation away from solved: a regrip and the U-permutation
  await page.click('[data-tab="solve"]');
  await page.getByRole("button", { name: "The color on top now" }).click();
  await page.click("#next-step");
  await settle();
  check(await page.locator("#solve-done").isHidden(), "no card before the solve's turns have played");
  await finishSolve(page, settle, 100);
  const card = { shown: await page.locator("#solve-done").isVisible(), text: await page.locator("#solve-done").innerText(),
    big: await page.locator("#big-next").innerText(), stop: await page.locator("#guide-stop").isVisible(), line: await page.locator("#guide-line").isVisible() };
  check(card.shown && /Solved!/.test(card.text) && /\b2 steps, 12 turns, \d+ s\b/.test(card.text), `the card says it is solved, in 2 steps and 12 turns (x2, then a U-permutation), with the time (${JSON.stringify(card)})`);
  check(/Solved/.test(card.big) && !card.stop && !card.line, `the big button reads Solved, and the card takes the step's line and Stop solving's places (${JSON.stringify(card)})`);
  check((await probe("celebration")).bursts === 0, "no confetti where the device asks for reduced motion");
  await page.click("#big-back");
  await settle();
  check(await page.locator("#solve-done").isHidden() && JSON.parse(await probe("debugInfo")).solving, "going back a turn takes the card away and keeps the solve");
  await page.click("#big-next");
  await settle();
  check(await page.locator("#solve-done").isVisible() && /\b2 steps, 12 turns\b/.test(await page.locator("#solve-stats").innerText()), `the turn made again brings the card back with the same numbers (${await page.locator("#solve-done").isVisible()} ${await page.locator("#solve-stats").innerText()} ${await page.locator("#big-next").innerText()})`);
  // Put back an hour after it finished, its time still ends at its last turn.
  const saved = JSON.parse(await probe("debugInfo"));
  check(typeof saved.solveStartedAt === "number" && typeof saved.solveEndedAt === "number", "debug info keeps when the solve began and ended");
  const now = Date.now();
  await probe("restoreDebug", JSON.stringify({ ...saved, solveStartedAt: now - 3_900_000, solveEndedAt: now - 3_600_000 }));
  await page.waitForFunction(() => !document.getElementById("solve-done").hidden, null, { timeout: 30000 });
  const restored = await page.locator("#solve-stats").innerText();
  check(/, 5 min$/.test(restored), `restored an hour later, the finished solve still took 5 minutes (${restored})`);
  await page.click('[data-tab="start"]');
  await page.click("#shuffle");
  check(await page.locator("#confirm").isHidden(), "a finished solve isn't asked about before a shuffle");
  await settle();
  check(!JSON.parse(await probe("debugInfo")).solving, "the shuffle ends the finished solve");
});

labTest("guide: Done ends a finished X-Cube solve without asking, and the answers come back", async ({ page, check, probe, play, settle }) => {
  await page.click('[data-tab="turn"]');
  await play("z"); // tipped over: one Regrip step solves it
  await page.click('[data-tab="solve"]');
  await page.click("#next-step");
  await settle();
  await finishSolve(page, settle, 10);
  const stats = await page.locator("#solve-stats").innerText();
  check(await page.locator("#solve-done").isVisible() && /^1 step, 1 turn\b/.test(stats), `the X-Cube's finished solve shows the card (${stats})`);
  await page.click("#solve-done-btn");
  await settle();
  const after = JSON.parse(await probe("debugInfo"));
  check(!after.solving && await page.locator("#confirm").isHidden() && await page.locator("#guide-questions").isVisible() && after.cursor > 0,
    `Done ends the solve without asking, shows the questions again and keeps the turn list (${JSON.stringify({ solving: after.solving, cursor: after.cursor })})`);
});

labTest("guide: a second solve's numbers count only its own steps, though the first solve's stay in the turn list", async ({ page, check, probe, play, settle }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await page.click('[data-tab="turn"]');
  await play("R U' R U R U R U' R' U' R2 x2");
  await page.click('[data-tab="solve"]');
  await page.getByRole("button", { name: "The color on top now" }).click();
  await page.click("#next-step");
  await settle();
  await finishSolve(page, settle, 100);
  await page.click("#solve-done-btn");
  await settle();
  // A turn by hand, then a second solve from there: the first solve's 12 turns aren't counted.
  await page.click('[data-tab="turn"]');
  await play("U");
  await page.click('[data-tab="solve"]');
  await page.getByRole("button", { name: "The color on top now" }).click();
  await page.click("#next-step");
  await settle();
  await finishSolve(page, settle, 30);
  const text = await page.locator("#solve-stats").innerText();
  const d = JSON.parse(await probe("debugInfo"));
  const m = /(\d+) steps?, (\d+) turns?/.exec(text);
  check(d.steps.length >= 3 && m && Number(m[2]) >= 1 && Number(m[2]) <= 3, `the first solve's steps stay in the list, and the second counts its own turns only, about undoing the U (${JSON.stringify({ text, steps: d.steps.length })})`);
  // Put back from debug info, it still counts only its own.
  await probe("restoreDebug", JSON.stringify(d));
  await settle();
  const again = await page.locator("#solve-stats").innerText();
  check(again.replace(/, \d+ (s|min).*$/, "") === text.replace(/, \d+ (s|min).*$/, ""), `restored, the numbers are the same (${again} vs ${text})`);
});

labTest("guide: on a wide screen, Solved opens the Solve panel when it was collapsed", async ({ page, check, play, settle }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await play("R U' R U R U R U' R' U' R2 x2");
  await page.getByRole("button", { name: "The color on top now" }).click();
  await page.click("#next-step");
  await settle();
  await finishSolve(page, settle, 30);
  await page.click('#guide .sec-toggle');
  check(await page.locator("#solve-done").isHidden(), "collapsed, the panel hides the card");
  await page.click("#big-next");
  await settle();
  check(await page.locator("#solve-done").isVisible(), "a tap on Solved opens the panel, and the card shows");
}, { context: { viewport: { width: 1024, height: 768 } } });

labTest("guide: a finished solve turns the whole puzzle once under a burst of confetti", async ({ page, check, probe, play, settle }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await page.click('[data-tab="turn"]');
  await play("R U' R U R U R U' R' U' R2 x2");
  await page.click('[data-tab="solve"]');
  await page.getByRole("button", { name: "The color on top now" }).click();
  await page.click("#next-step"); // the regrip, x2
  await settle();
  await page.click("#guide-start");
  await settle();
  await page.click("#big-next"); // the U-permutation, the last step
  await settle();
  const view = await probe("debugInfo").then((d) => JSON.parse(d).view);
  await page.click("#guide-start");
  await page.waitForFunction(() => window.xcubeProbe.celebration().bursts > 0, null, { timeout: 30000 });
  const during = await page.evaluate(() => ({ ...window.xcubeProbe.celebration(), canvas: !!document.querySelector("canvas.confetti"),
    tap: document.querySelector("canvas.confetti") && getComputedStyle(document.querySelector("canvas.confetti")).pointerEvents }));
  check(during.spinning && during.canvas && during.tap === "none", `the puzzle turns and confetti falls, never in the way of a tap (${JSON.stringify(during)})`);
  await page.waitForFunction(() => !window.xcubeProbe.celebration().spinning && !document.querySelector("canvas.confetti"), null, { timeout: 10000 });
  const back = JSON.parse(await probe("debugInfo")).view;
  const dot = Math.abs(back.reduce((n, v, i) => n + v * view[i], 0));
  check(dot > 0.9999, `the turn ends where the view began, and the confetti goes (${dot})`);
  await page.click("#big-back");
  await page.click("#big-next");
  await settle();
  check((await probe("celebration")).bursts === 1, "once a solve: finishing it again after a step back doesn't celebrate again");
}, { motion: true });

labTest("guide: start-of-solve answers apply to the chosen puzzle and survive debug restore and reload", async ({ page, check, probe, play, settle }) => {
  const showSolve = () => page.click('[data-tab="solve"]');
  const firstLayer = page.getByRole("group", { name: "First layer", exact: true });
  const white = firstLayer.getByRole("button", { name: "White", exact: true });
  const top = firstLayer.getByRole("button", { name: "The color on top now" });
  const order = page.getByRole("button", { name: "Top to bottom" });
  const debug = async () => JSON.parse(await probe("debugInfo"));
  const stop = async () => {
    await page.click("#guide-stop");
    await page.click("#confirm-yes");
  };

  await showSolve();
  check(await order.getAttribute("aria-pressed") === "true", "the Order toggle reads the existing X-Cube preference");
  await page.selectOption("#puzzle-picker", "cube3");
  await showSolve();
  check(await white.getAttribute("aria-pressed") === "true" && await order.count() === 0, "the 3x3x3 asks for the First layer and defaults to White");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the Solve panel fits the phone width");
  await page.click('[data-tab="turn"]');
  await play("R U F x");
  await showSolve();
  const idle = await probe("debugInfo");
  await page.click("#next-step");
  await settle();
  check(await firstLayer.isHidden() && (await debug()).solveTop === "W" && /white is up/.test(await page.locator("#guide-line").innerText()),
    "White starts with a regrip and the answer controls are hidden during the solve");

  await probe("restoreDebug", idle);
  await top.click();
  await page.click("#next-step");
  await settle();
  const saved = await debug();
  check(saved.solveAnswers.startFrom === "top" && saved.solveTop === "G", "starting from the color on top uses green in the same position");
  await stop();
  await white.click();
  await probe("restoreDebug", JSON.stringify(saved));
  await settle();
  const restored = await debug();
  check(restored.solving && restored.solveAnswers.startFrom === "top" && restored.solveTop === "G" && (await probe("guide"))?.alg === saved.steps[0].alg,
    "debug restore brings back the choice, layer and shown step");
  await stop();
  check(await top.getAttribute("aria-pressed") === "true", "stopping shows the restored answer");
  await page.selectOption("#puzzle-picker", "xcube");
  await showSolve();
  check(await order.getAttribute("aria-pressed") === "true", "restoring the 3x3x3 answer leaves the X-Cube order intact");
  await page.selectOption("#puzzle-picker", "cube3");
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  if (await page.locator("#resume").isVisible()) await page.click("#resume-no");
  await showSolve();
  check(await top.getAttribute("aria-pressed") === "true", "the last answer is remembered after a reload without resuming the solve");

  await page.click('[data-tab="turn"]');
  await play("R U F");
  await showSolve();
  await page.click("#next-step");
  await settle();
  const fromWhiteTop = await debug();
  await stop();
  await white.click();
  await page.click("#next-step");
  await settle();
  const byChoice = await debug();
  check(fromWhiteTop.current === byChoice.current && fromWhiteTop.solveTop === "W" && byChoice.solveTop === "W" && !!await probe("planWhere"),
    "changing the answer starts a new plan even at the same position with the same starting layer");
}, { url: hostedUrl, initScript: () => localStorage.setItem("xcube.guideMode", "layers") });

labTest("multi-puzzle: the 3x3x3 guide plays all seven stages", async ({ page, check, probe, play, settle }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await page.click('[data-tab="turn"]');
  // A shuffle whose solve needs every stage and flips the puzzle over.
  await play("F B2 D' R2 R2 B' D B2 F' U2 D U D R2 D B' F2 R F' F");
  await page.click('[data-tab="solve"]');
  await page.getByRole("button", { name: "The color on top now" }).click();
  const stages = ["cubeTopEdges", "cubeTopCorners", "cubeSideEdges", "cubeBottomEdgeOrientation",
    "cubeBottomCornerPositions", "cubeBottomCornerOrientation", "cubeBottomEdgePositions"];
  const labels = ["White edges", "White corners", "Side edges", "Yellow edge orientation",
    "Yellow corner positions", "Yellow corner orientations", "Yellow edge positions"];
  const seen = [];
  let flips = 0, resumed = false, namedAlgorithms = 0, setups = 0;
  for (let i = 0; i < 80 && await page.locator("#status").getAttribute("data-solved") === "false"; i++) {
    await nextStepOrSay(page);
    await page.waitForFunction((index) => window.xcubeProbe.guide()?.index === index, i + 1);
    const guide = await probe("guide");
    if (guide.stage === "regrip") {
      if (guide.alg.includes("x2")) flips++;
      check(guide.paths.length === 0, "a regrip appears as a separate whole-puzzle step");
    } else {
      const label = labels[stages.indexOf(guide.stage)];
      check((await page.locator("#guide-line").innerText()).includes(label) &&
        (await page.locator("#history .step-tag").last().innerText()).includes(label),
      `step ${i + 1} names its target color in the heading and turn list (${label})`);
      if (["cubeTopEdges", "cubeSideEdges", "cubeBottomEdgePositions"].includes(guide.stage)) {
        const centers = ["U", "D", "R", "L", "F", "B"];
        const focused = centers.filter((center) => guide.focus.includes(center));
        // The cross is built an edge at a step: the top center and the side centers of the
        // edges it keeps or solves.
        check(guide.stage === "cubeTopEdges" ? focused.includes("U") && focused.length >= 2 && focused.length <= 5
          : focused.length === (guide.stage === "cubeSideEdges" ? 4 : 5), `the ${guide.stage} step keeps its reference centers colored (${focused})`);
        if (guide.stage === "cubeTopEdges" && seen.length === 0) {
          // A side center the step places its edge against, its color by the hold line (a
          // regrip may come first).
          const hold = await page.$eval("#hold-sides", (e) => e.textContent);
          const letter = { green: "G", blue: "B", red: "R", orange: "O" };
          const opposite = { G: "B", B: "G", R: "O", O: "R" };
          const front = letter[hold.match(/(\w+) front/)[1]], right = letter[hold.match(/(\w+) right/)[1]];
          const colors = { F: front, R: right, B: opposite[front], L: opposite[right] };
          const side = ["F", "R", "B", "L"].find((face) => focused.includes(face));
          const view = { F: "front", R: "right", B: "back", L: "left" }[side];
          await page.evaluate((v) => document.querySelector(`[data-view="${v}"]`).click(), view);
          await settle();
          const at = await probe("sticker", side, side);
          check((await probe("at3d", at.x, at.y))?.color === colors[side], `the ${side} center is drawn in its color during the first step (${colors[side]})`);
          await page.evaluate(() => document.querySelector('[data-view="home"]').click());
          await settle();
          await page.click("#guide-start");
          await settle();
          await page.click("#guide-start");
          await settle();
          check((await probe("guide")).focus.includes(side), "going back to the step keeps the center colored");
        }
      }
      if (seen.at(-1) !== guide.stage) seen.push(guide.stage);
      if (await page.locator("#history .step-box.on .part-algorithm").count()) namedAlgorithms++;
      if (await page.locator("#history .step-box.on .part-setup").count()) setups++;
      check(guide.paths.length > 0, `step ${i + 1} shows ${guide.stage} and its piece paths`);
    }
    await page.click("#guide-start");
    await settle();
    if (flips && !resumed) {
      await page.evaluate(() => localStorage.setItem("xcube.solve.cube3.startFrom", "white"));
      await page.reload();
      await page.click("#resume-yes");
      await page.waitForFunction(() => window.xcubeProbe.guide()?.stage === "regrip" && window.xcubeProbe.idle());
      const restored = JSON.parse(await probe("debugInfo"));
      check(restored.solveTop === "W" && restored.solveAnswers.startFrom === "top", "restoring after a flip keeps the answer and original top color");
      resumed = true;
    }
  }
  check(namedAlgorithms > 1 && setups > 0, "the guide presents setup turns and named algorithms as separate steps");
  check(flips > 0 && seen.join() === stages.join(), `the guide flips the puzzle and keeps stage order (${seen.join(", ")})`);
  check(await page.locator("#status").getAttribute("data-solved") === "true", "the final step solves the puzzle");
}, { url: hostedUrl });

labTest("multi-puzzle: the 3x3x3 fits the phone view from tilted angles", async ({ page, check, probe }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  const info = JSON.parse(await probe("debugInfo"));
  const angles = [
    [1, 0, 0, 45], [0, 1, 0, 45], [0, 0, 1, 45],
    [1, 1, 1, 55], [1, -1, 0, 70], [-1, 0, 1, 100],
  ];
  for (const [x, y, z, degrees] of angles) {
    const half = degrees * Math.PI / 360;
    const scale = Math.sin(half) / Math.hypot(x, y, z);
    info.view = [x * scale, y * scale, z * scale, Math.cos(half)];
    await probe("restoreDebug", JSON.stringify(info));
    const missing = await probe("missing3d");
    check(!missing.length, `tilt ${[x, y, z, degrees].join("/")} keeps visible stickers in the viewport (${missing.join(", ")})`);
  }
}, { url: standaloneUrl, context: { viewport: { width: 320, height: 568 }, hasTouch: true, ...(engine === "chromium" ? { isMobile: true } : {}) } });

// ---- Gestures on the 3D view, and the turn buttons.

// Visible stickers and swipes in each puzzle's solved Home view.
const homeSwipes = {
  xcube: [
    ["Fx.R", "F", 0, -70, "R"],
    ["Fx.UL", "F", 70, 0, "U'"],
    ["Fx", "F", -70, 0, "E'"],
  ],
  cube3: [
    ["FR", "F", 0, -40, "R"],
    ["UFL", "F", 40, 0, "U'"],
    ["F", "F", -40, 0, "E'"],
  ],
  pyraminx: [["UL", 1, 60, 0, "U'"]],
  axis: [
    ["F", AXIS_GREEN, 5, 32, "M"],
    ["UFR", AXIS_PURPLE, 19, 26, "F"],
    ["F", AXIS_GREEN, -32, -12, "E'"],
  ],
  twist: [
    ["UFR", 2, 0, -30, "R"],
    ["UF", 4, 40, 10, "U'"],
    ["F", 4, -40, -10, "E'"],
  ],
};
const puzzleIds = (page) => page.locator("#puzzle-picker").evaluate((picker) => [...picker.options].map((option) => option.value));

labTest("puzzle controls: the turn amount offers 2 only on a puzzle with double turns", async ({ page, check, settle }) => {
  const amounts = () => page.evaluate(() => ({
    // By amount, not by text: WebKit in CI read the page's ↻ and ′ in another encoding.
    shown: [...document.querySelectorAll(".mods [data-mod]")].filter((b) => getComputedStyle(b).display !== "none").map((b) => b.dataset.mod).join(" "),
    selected: document.querySelector(".mods .sel")?.dataset.mod,
    keep: document.getElementById("sticky-mod-text").textContent,
  }));
  await page.selectOption("#puzzle-picker", "cube3"); await settle();
  let now = await amounts();
  check(now.shown === "1 3 2" && now.keep === "Keep ′ or 2", `the 3x3x3 offers ↻, ′ and 2 (${JSON.stringify(now)})`);
  await page.click('.mods [data-mod="2"]');
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  now = await amounts();
  check(now.shown === "1 3" && now.keep === "Keep ′", `the Pyraminx offers only ↻ and ′ (${JSON.stringify(now)})`);
  check(now.selected === "1", `a 2 picked on the 3x3x3 becomes ↻ on the Pyraminx (${now.selected})`);
});

labTest("puzzle controls: capabilities, palette and camera match the chosen puzzle", async ({ page, check, probe, settle }) => {
  const expected = {
    xcube: { palette: "W Y G B R O", edit: true, solve: true, flat: true, outer: true, shape: true },
    cube3: { palette: "W Y G B R O", edit: true, solve: true, flat: true, outer: false, shape: false },
    axis: { palette: "W Y G B R P", edit: true, solve: true, flat: false, outer: false, shape: false },
    twist: { palette: "W Y G B R O", edit: true, solve: false, flat: true, outer: false, shape: true },
    pyraminx: { palette: "Y G R B", edit: true, solve: true, flat: true, outer: false, shape: false },
  };
  for (const id of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", id);
    await settle();
    const actual = await page.evaluate(() => {
      const visible = (id) => !document.getElementById(id).hidden;
      return {
        palette: [...document.querySelectorAll('.palette [data-paint]:not([data-paint="shape"])')].map((button) => button.dataset.paint).join(" "),
        edit: visible("edit-start"),
        solve: visible("guide"),
        flat: visible("panel-flat"),
        outer: !!document.getElementById("outer-turns") && visible("outer-grid"),
        shape: visible("shape-tool"),
        fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      };
    });
    check(Object.entries(expected[id]).every(([key, value]) => actual[key] === value) && actual.fits,
      `${id}: controls and palette match the puzzle and fit the viewport (${JSON.stringify(actual)})`);
    const size = await page.locator("#scene").evaluate((canvas) => ({ width: canvas.clientWidth, height: canvas.clientHeight }));
    const halfFov = 35 * Math.PI / 360;
    const halfAngle = Math.min(halfFov, Math.atan(Math.tan(halfFov) * size.width / size.height));
    const priorRadius = id === "xcube" ? 3.35 : Math.sqrt(3) * 1.5 + 0.65;
    const previous = id === "xcube" ? Math.max(12.5, priorRadius / Math.sin(halfAngle)) : priorRadius / Math.sin(halfAngle);
    const distance = await probe("cameraDistance");
    check(Number.isFinite(distance) && distance > 0, `${id}: camera distance ${distance.toFixed(2)}, previously ${previous.toFixed(2)}`);
    for (const view of ["home", ...PUZZLES.find(p => p.id === id).views.buttons.map(button => button.id)]) {
      await page.evaluate((name) => document.querySelector(`[data-view="${name}"]`).click(), view);
      await settle();
      check(!(await probe("pieceAtViewportEdge")), `${id}: the ${view} view fits inside the viewport`);
    }
  }
}, { url: hostedUrl });

labTest("framing: corner-on pieces and glow fit at phone and wide sizes", async ({ page, check, probe, settle }) => {
  const pitch = Math.atan(1 / Math.sqrt(2)) / 2, yaw = -Math.PI / 8;
  const corner = [Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch) * Math.cos(yaw)];
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    for (const id of await puzzleIds(page)) {
      await page.selectOption("#puzzle-picker", id);
      await settle();
      await page.evaluate(() => document.querySelector('[data-view="home"]').click());
      await settle();
      console.log(`${id}: Home distance ${(await probe("cameraDistance")).toFixed(2)}, height ${await probe("pieceScreenHeight")}px at ${viewport.width}px`);
      const saved = JSON.parse(await probe("debugInfo"));
      await probe("restoreDebug", JSON.stringify({ ...saved, view: corner }));
      await settle();
      check(!(await probe("pieceAtViewportEdge")), `${id}: corner-on pieces fit at ${viewport.width}px`);
      check(!(await probe("pieceAtViewportEdge", true)), `${id}: corner-on glow fits at ${viewport.width}px`);
      const size = await page.locator("#scene").evaluate((c) => ({ w: c.clientWidth, h: c.clientHeight }));
      const definition = PUZZLES.find(p => p.id === id);
      const radius = definition.reach ?? Math.max(...definition.pieces.flatMap(piece => piece.faces.flatMap(face => face.vertices.map(v => Math.hypot(...v.map((x,i) => x + definition.slotPos[piece.home][i]))))));
      const focal = size.h / 2 / Math.tan(35 * Math.PI / 360);
      const expected = radius / Math.sin(Math.atan((Math.min(size.w, size.h) / 2 - 20) / focal));
      const actual = await probe("cameraDistance");
      check(Math.abs(actual - expected) < 0.001, `${id}: sphere distance at ${viewport.width}px is ${actual.toFixed(2)}`);
    }
  }
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("gestures: edge labels tap to look and pass drags to the puzzle", async ({ page, check, probe, settle, startFresh, gesture }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await startFresh();
  const initial = await probe("view");
  const target = await page.locator("#compass-4").boundingBox();
  await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);
  await settle();
  const tapped = await probe("view");
  await page.evaluate(() => document.querySelector('[data-view="front"]').click());
  await settle();
  check(moved(initial, tapped) && !moved(tapped, await probe("view")), "a touch tap on a label looks at its face");
  const pitch = Math.atan(1 / Math.sqrt(2)) / 2, yaw = -Math.PI / 8;
  const corner = [Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch) * Math.cos(yaw)];
  const restoreCorner = async () => {
    const saved = JSON.parse(await probe("debugInfo"));
    await probe("restoreDebug", JSON.stringify({ ...saved, view: corner }));
    await settle();
  };
  await restoreCorner();
  const at = await probe("pointUnderLabel");
  check(!!at, "a corner-on label overlaps a piece for the swipe test");
  if (at) {
    const steps = drag(at, 0, -90);
    await gesture(steps);
    const expected = await probe("turns");
    check(!!expected, `a swipe on the piece turns a layer (${expected})`);
    await startFresh();
    await restoreCorner();
    await page.evaluate(async ({ id, steps }) => {
      const label = document.getElementById(id);
      for (const [type, x, y] of steps)
        label.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
    }, { id: at.id, steps });
    await settle();
    check(await probe("turns") === expected, `a swipe starting on the label makes the same turn (${expected})`);
    await startFresh();
    await restoreCorner();
    const before = await probe("view");
    await page.evaluate(async ({ id, at }) => {
      const label = document.getElementById(id);
      const fire = (type, x, y) => label.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
      fire("pointerdown", at.x, at.y);
      await new Promise(r => setTimeout(r, 400));
      fire("pointermove", at.x + 70, at.y + 20);
      fire("pointerup", at.x + 70, at.y + 20);
    }, { id: at.id, at });
    await settle();
    check(moved(before, await probe("view")) && await probe("turns") === "", "holding on the label and dragging tumbles the view without a turn");
  }
  await restoreCorner();
  const labelBox = await page.locator("#compass-4").boundingBox();
  const beforeDrag = await probe("view");
  await page.mouse.move(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(labelBox.x + labelBox.width / 2 + 60, labelBox.y + labelBox.height / 2 + 30, { steps: 3 });
  await page.mouse.up();
  await settle();
  check(moved(beforeDrag, await probe("view")) || !!(await probe("turns")), "a native drag from a label reaches the 3D gesture");
  const style = await page.locator("#compass-4").evaluate((e) => ({ background: getComputedStyle(e).backgroundColor, blur: getComputedStyle(e).backdropFilter || getComputedStyle(e).webkitBackdropFilter }));
  check(style.blur.includes("blur"), `label pills blur the backdrop (${JSON.stringify(style)})`);
  const opacities = await page.locator(".cmp").evaluateAll((labels) => labels.map((e) => Number(getComputedStyle(e).opacity)));
  check(Math.min(...opacities) < 0.7 && Math.max(...opacities) > 0.9, "labels pointing away remain visibly fainter");
  await startFresh();
  const keyboardStart = await probe("view");
  await page.locator("#compass-4").focus();
  await page.keyboard.press("Enter");
  await settle();
  check(moved(keyboardStart, await probe("view")) && !moved(tapped, await probe("view")), "keyboard activation still looks at the label's face");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("busy: a puzzle switch shows a notice that waits before showing and goes once drawn", async ({ page, check, settle }) => {
  for (const id of ["axis", "cube3", "xcube", "twist", "pyraminx"]) {
    const at = await page.evaluate((id) => {
      const picker = document.getElementById("puzzle-picker");
      picker.value = id;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      const pill = document.getElementById("busy");
      const style = getComputedStyle(pill);
      return { on: pill.classList.contains("on") && !pill.hidden, text: pill.textContent, opacity: style.opacity, delay: style.transitionDelay };
    }, id);
    const name = { axis: "Axis Cube", cube3: "3x3x3", xcube: "X-Cube", twist: "Twist Cube", pyraminx: "Pyraminx" }[id];
    check(at.on && at.text === `Loading the ${name}…`, `${id}: the notice is on while the switch is drawn ("${at.text}")`);
    check(at.opacity === "0" && at.delay === "0.25s", `${id}: it starts transparent and fades in only after 250 ms (opacity ${at.opacity}, delay ${at.delay})`);
    await settle();
    // Two frames after the switch: the one that draws the new puzzle, and the next.
    const gone = await page.waitForFunction(() => { const e = document.getElementById("busy"); return e.hidden && !e.classList.contains("on"); }, null, { timeout: 5000 }).then(() => true, () => false);
    check(gone, `${id}: it goes once the view has been drawn`);
  }
});

labTest("busy: opening the page on a remembered puzzle shows the notice until it is drawn", async ({ page, check, probe }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await page.waitForFunction(() => document.getElementById("busy").hidden);
  // Record what the notice says while it is up, from the first moment of the reload.
  await page.addInitScript(() => {
    window.__busySeen = [];
    new MutationObserver(() => {
      const pill = document.getElementById("busy");
      if (pill && !pill.hidden && pill.classList.contains("on")) window.__busySeen.push(pill.textContent);
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
  });
  await reloadFresh(page);
  await page.waitForFunction(() => window.xcubeProbe?.idle?.() && document.getElementById("busy").hidden, null, { timeout: 30000 });
  const seen = await page.evaluate(() => window.__busySeen);
  check(seen.includes("Loading the Axis Cube…"), `the notice named the Axis Cube while it loaded (${JSON.stringify(seen)})`);
  // The notice goes up before anything is drawn, and an animation frame passes (so it is
  // painted) before the first drawing: initScene's direct call skips, and so does the first
  // animation frame.
  const log = await probe("busyLog");
  check(log.slice(0, 4).join(" ") === "show skip skip draw", `the notice is up, and painted, before the first drawing (${log.slice(0, 6).join(" ")})`);
}, { url: hostedUrl });

labTest("busy: Shadows and Gloss show the notice before drawing the new variant", async ({ page, check }) => {
  for (const id of ["shadows", "gloss"]) {
    const notice = await page.evaluate((id) => {
      const input = document.getElementById(id);
      input.checked = false;
      input.dispatchEvent(new Event("change"));
      const pill = document.getElementById("busy");
      return pill.hidden ? "" : pill.textContent;
    }, id);
    check(notice === `Updating ${id}…`, `${id}: the notice is up before drawing`);
    await page.waitForFunction(() => document.getElementById("busy").hidden);
  }
});

labTest("busy: enabling Shading after loading with it off gives the first draw a notice", async ({ page, check, flip }) => {
  await page.waitForFunction(() => document.getElementById("busy").hidden);
  check(!(await page.locator("#shade").isChecked()), "the saved Shading setting is used at startup");
  const notice = await page.evaluate(() => {
    const input = document.getElementById("shade");
    input.checked = true;
    input.dispatchEvent(new Event("change"));
    const pill = document.getElementById("busy");
    return pill.hidden ? "" : pill.textContent;
  });
  check(notice === "Updating shading…", "the notice is up before the field is built");
  await page.waitForFunction(() => document.getElementById("busy").hidden);
  await flip("shade", false);
  await flip("shade", true);
  check(await page.locator("#busy").isHidden(), "the occupied field is already prepared on the next enable");
}, {
  url: hostedUrl,
  expand: false,
  // With Glow off too: the light reads the occupied field, so with it on the field is built at load.
  initScript: `localStorage.setItem("xcube-lab-shading", '{"3d":false,"flat":false}'); localStorage.setItem("xcube-lab-glow", '{"3d":false,"flat":false}')`,
});

for (const startup of ["xcube", "axis"]) {
  labTest(`shaders: after warming from ${startup}, the picker, Flat and Shading reuse their programs`, async ({ page, check, probe, flip }) => {
    await page.waitForFunction(() => window.xcubeProbe.shaderTimings().finishedMs !== null, null, { polling: 100, timeout: 60000 });
    const programs = await probe("shaderPrograms");
    const unchanged = async () => JSON.stringify(await probe("shaderPrograms")) === JSON.stringify(programs);
    check(programs.view.length > 0 && programs.flat.length > 0, "both renderers have programs ready");
    check((await probe("drawCount")).flat === 0, "Flat has stayed off screen while its shaders warmed");
    for (const id of (await puzzleIds(page)).filter((id) => id !== startup)) {
      await page.selectOption("#puzzle-picker", id);
      await page.waitForFunction(() => document.getElementById("busy").hidden);
      check(await unchanged(), `${id}: the first view adds or replaces no programs`);
    }
    const flatTab = page.locator('[data-tab="flat"]');
    if (!(await flatTab.isVisible())) {
      await page.selectOption("#puzzle-picker", "xcube");
      await page.waitForFunction(() => document.getElementById("busy").hidden);
    }
    await flatTab.click();
    await page.waitForFunction(() => window.xcubeProbe.drawCount().flat > 0);
    check(await unchanged(), "every flat camera uses the warmed programs");
    for (const enabled of [false, true]) {
      const draws = (await probe("drawCount")).view;
      await flip("shade", enabled);
      await page.waitForFunction((draws) => window.xcubeProbe.drawCount().view > draws, draws);
      check(await unchanged(), `Shading ${enabled ? "on" : "off"} uses the warmed programs`);
    }
    await flip("glow", true);
    check(await unchanged(), "enabling Glow uses the warmed programs");
    const debug = JSON.parse(await probe("debugInfo")).shaderWarmup;
    check(debug.finishedMs > 0 && debug.longestSliceMs >= 0 && debug.firstFrameMs[startup] > 0, "Copy debug info includes warm-up and first-frame times");
  }, {
    url: hostedUrl,
    expand: false,
    puzzle: startup,
    initScript: `localStorage.setItem("xcube-lab-glow", '{"3d":false,"flat":false}')`,
  });
}

labTest("shaders: a turn plays between warm-up slices without parallel compilation", async ({ page, check, probe }) => {
  await page.waitForFunction(() => window.__warmTurn?.finished, null, { timeout: 60000 });
  const turn = await page.evaluate(() => window.__warmTurn);
  check(turn.started > 0 && turn.drewWhileMoving && turn.turns === "R", "a turn started and drew in progress before the warm-up finished");
  check(turn.ended === turn.started, "no warm-up slices ran during the turn");
  await page.waitForFunction(() => window.xcubeProbe.shaderTimings().finishedMs !== null, null, { polling: 100, timeout: 60000 });
  const timing = await probe("shaderTimings");
  check(!timing.parallelCompile && timing.slices > turn.ended, "the non-parallel warm-up resumed after the turn");
  const programs = await probe("shaderPrograms");
  await page.selectOption("#puzzle-picker", "axis");
  await page.waitForFunction(() => document.getElementById("busy").hidden);
  check(JSON.stringify(await probe("shaderPrograms")) === JSON.stringify(programs), "the fallback warmed the programs used by the picker");
}, {
  url: hostedUrl, expand: false, motion: true,
  initScript: () => {
    const gl = WebGL2RenderingContext.prototype;
    const getExtension = gl.getExtension;
    gl.getExtension = function (name) {
      return name.toLowerCase() === "khr_parallel_shader_compile" ? null : getExtension.call(this, name);
    };
    const supported = gl.getSupportedExtensions;
    gl.getSupportedExtensions = function () {
      return supported.call(this).filter((name) => name !== "KHR_parallel_shader_compile");
    };
    const idle = window.requestIdleCallback?.bind(window) ?? ((run) => setTimeout(() => run({ timeRemaining: () => 10 }), 0));
    window.requestIdleCallback = (run, options) => idle((deadline) => {
      run(deadline);
      const probe = window.xcubeProbe;
      const timing = probe?.shaderTimings();
      if (!timing?.slices || timing.finishedMs !== null || window.__warmTurn) return;
      const initialDraws = probe.drawCount().view;
      const turn = window.__warmTurn = { started: timing.slices, drewWhileMoving: false };
      document.querySelector('[data-move="R"]').click();
      function track() {
        if (!probe.idle()) {
          turn.drewWhileMoving ||= probe.drawCount().view > initialDraws;
          requestAnimationFrame(track);
          return;
        }
        turn.ended = probe.shaderTimings().slices;
        turn.turns = probe.turns();
        turn.finished = true;
      }
      requestAnimationFrame(track);
    }, options);
  },
});

labTest("edge labels: a captured label drag keeps the words folded", async ({ page, check }) => {
  await page.waitForFunction(() => document.querySelector(".compass").classList.contains("spelled"), null, { timeout: 10000 });
  const box = await page.locator("#compass-4").boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  check(!(await page.locator(".compass").evaluate((e) => e.classList.contains("spelled"))), "pressing a label folds the words");
  await page.waitForTimeout(1600);
  await page.mouse.move(x + 25, y + 10);
  await page.waitForTimeout(1200);
  check(!(await page.locator(".compass").evaluate((e) => e.classList.contains("spelled"))), "moving a captured pointer keeps the words folded");
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".compass").classList.contains("spelled"), null, { timeout: 10000 });
  check(true, "the words unfold again when the drag rests");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

// Two touch pointers keep their identities as their distance and angle change.
async function zoomGesture(page, start, end, afterLift = false) {
  await page.evaluate(({ start, end, afterLift }) => {
    const canvas = document.getElementById("scene"), r = canvas.getBoundingClientRect();
    const fire = (type, id, p) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: id === 11, clientX: r.left + r.width / 2 + p[0], clientY: r.top + r.height / 2 + p[1], buttons: type === "pointerup" ? 0 : 1 }));
    fire("pointerdown", 11, start[0]); fire("pointerdown", 12, start[1]);
    fire("pointermove", 11, end[0]); fire("pointermove", 12, end[1]);
    fire("pointerup", 11, end[0]);
    if (afterLift) fire("pointermove", 12, [end[1][0] + 30, end[1][1]]);
    fire("pointerup", 12, afterLift ? [end[1][0] + 30, end[1][1]] : end[1]);
  }, { start, end, afterLift });
}

labTest("zoom: pinch and spin together, clamp, preserve views and restore debug info", async ({ page, check, probe, settle }) => {
  for (const id of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", id); await settle();
    const distance = await probe("cameraDistance"), startView = await probe("view"), state = await probe("state");
    const hasFlat = PUZZLES.find(p => p.id === id).flatView;
    const flat = hasFlat ? await probe("flatFace", "U") : null;
    await zoomGesture(page, [[-20, 0], [20, 0]], [[0, -40], [0, 40]], true); await settle();
    check(Math.abs(await probe("viewZoom") - 2) < 0.02 && moved(startView, await probe("view")), `${id}: one gesture spins and zooms`);
    check(await probe("turns") === "" && await probe("state") === state && await probe("cameraDistance") === distance, `${id}: lifting one finger makes no turn and leaves camera distance alone`);
    if (hasFlat) check(JSON.stringify(await probe("flatFace", "U")) === JSON.stringify(flat), `${id}: zoom leaves the flat view unchanged`);
    check(!(await page.$eval("#zoom-reset", e => e.hidden)), `${id}: reset appears when zoomed`);
    await page.evaluate(() => document.querySelector('[data-view="home"]').click()); await settle();
    check(Math.abs(await probe("viewZoom") - 2) < 0.02, `${id}: Home keeps zoom`);
    if (PUZZLES.find(p => p.id === id).edgeLabels) {
      await page.evaluate(() => document.getElementById("compass-4").click()); await settle();
      check(Math.abs(await probe("viewZoom") - 2) < 0.02, `${id}: an edge label keeps zoom`);
    }
    const saved = await probe("debugInfo");
    await page.click("#zoom-reset"); await settle();
    check(await probe("viewZoom") === 1 && await page.$eval("#zoom-reset", e => e.hidden), `${id}: reset returns to the fit and hides`);
    if (id === "xcube") {
      await page.evaluate((json) => Object.defineProperty(navigator, "clipboard", { value: { readText: () => Promise.resolve(json) }, configurable: true }), saved);
      await page.click("#info-btn"); await page.click("#paste-debug"); await settle();
    } else { await probe("restoreDebug", saved); await settle(); }
    check(Math.abs(await probe("viewZoom") - 2) < 0.02, `${id}: debug info restores zoom`);
    await zoomGesture(page, [[-10, 0], [10, 0]], [[-100, 0], [100, 0]]); await settle();
    check(await probe("viewZoom") === 6, `${id}: zoom in is capped at six times the fit`);
    const headOn = JSON.parse(await probe("debugInfo"));
    headOn.view = [0, 0, 0, 1];
    await probe("restoreDebug", JSON.stringify(headOn)); await settle();
    const labelsClear = () => page.evaluate(() => {
      const b = document.getElementById("zoom-reset").getBoundingClientRect();
      return [...document.querySelectorAll(".cmp")].every((e) => { const a = e.getBoundingClientRect(); return a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom; });
    });
    check(await labelsClear(), `${id}: labels including the head-on pair clear the zoom reset`);
    await page.waitForFunction(() => document.querySelector(".compass").classList.contains("spelled"), null, { timeout: 10000 });
    await page.waitForTimeout(500);
    check(await labelsClear(), `${id}: spelled-out labels also clear the zoom reset`);
    await zoomGesture(page, [[-100, 0], [100, 0]], [[-1, 0], [1, 0]]); await settle();
    check(await probe("viewZoom") === 0.5 && !(await page.$eval("#zoom-reset", e => e.hidden)), `${id}: zoom out clamps at half the fit and reset remains available`);
    check(await labelsClear(), `${id}: labels clear the reset while zoomed out`);
    const zoomedOut = await probe("debugInfo");
    await page.click("#zoom-reset"); await settle();
    check(await probe("viewZoom") === 1 && await page.$eval("#zoom-reset", e => e.hidden), `${id}: reset also returns from zoomed out`);
    await probe("restoreDebug", zoomedOut); await settle();
    check(await probe("viewZoom") === 0.5, `${id}: debug info restores a zoomed-out view`);
    await page.click("#zoom-reset"); await settle();
  }
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("zoom: Show and Lost return the view to its fit", async ({ page, check, probe, settle, play, gesture }) => {
  await play("R U F");
  await page.click('[data-tab="solve"]');
  await page.click("#next-step"); await settle();
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-40, 0], [40, 0]]); await settle();
  await page.evaluate(() => document.getElementById("guide-show").click()); await settle();
  check(await probe("viewZoom") === 1, "Show step resets zoom");
  await zoomGesture(page, [[-80, 0], [80, 0]], [[-20, 0], [20, 0]]); await settle();
  await page.click("#guide-show"); await settle();
  check(await probe("viewZoom") === 1, "Show step also resets a zoomed-out view");
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-40, 0], [40, 0]]); await settle();
  await page.click("#lost"); await settle();
  check(await probe("viewZoom") === 1 && !!(await probe("lost")), "Lost resets zoom");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("zoom: editor Show and its halo arrow return to the fit", async ({ page, check, probe, settle, gesture }) => {
  await page.click("#edit-start");
  await page.click('[data-paint="R"]');
  const point = await probe("sticker", "Fx.U", "F");
  await gesture([["pointerdown", point.x, point.y], ["pointerup", point.x, point.y]]);
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click()); await settle();
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-60, 0], [60, 0]]); await settle();
  await page.waitForFunction(() => window.xcubeProbe.haloArrow().opacity === 1 && Math.abs(window.xcubeProbe.haloArrow().zoom - window.xcubeProbe.viewZoom()) < 0.01);
  const arrow = await probe("haloArrow"), view = await page.locator("#scene").boundingBox();
  check(arrow.inside && arrow.mid && arrow.mid.x > view.x && arrow.mid.x < view.x + view.width && arrow.mid.y > view.y && arrow.mid.y < view.y + view.height, `the halo arrow stays inside the 3D view at maximum zoom (${JSON.stringify(arrow.mid)})`);
  const pill = await page.locator("#halo-hide").boundingBox();
  check(pill && pill.x >= view.x && pill.y >= view.y && pill.x + pill.width <= view.x + view.width && pill.y + pill.height <= view.y + view.height, "the Hide pill stays inside the view at maximum zoom");
  check(arrow.mid && await probe("haloArrowHit", arrow.mid.x, arrow.mid.y), "the arrow midpoint is tappable at maximum zoom");
  if (arrow.mid) await gesture([["pointerdown", arrow.mid.x, arrow.mid.y], ["pointerup", arrow.mid.x, arrow.mid.y]]);
  await settle();
  check(await probe("viewZoom") === 1, "tapping the halo arrow resets zoom");
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click()); await settle();
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-40, 0], [40, 0]]); await settle();
  await page.click('[data-halo="show"]'); await settle();
  check(await probe("viewZoom") === 1, "editor Show resets zoom");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("zoom: guide paths remain attached and clip at the viewport", async ({ page, check, probe, settle, play }) => {
  await play("(F' L' F) r (F' L F) r'");
  await page.click('[data-tab="solve"]'); await page.click("#next-step"); await settle();
  const paths = (await probe("guide")).paths;
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-60, 0], [60, 0]]); await settle();
  const viewport = await probe("guidePathViewport");
  check(Math.abs(await probe("viewZoom") - 3) < 0.02 && JSON.stringify((await probe("guide")).paths) === JSON.stringify(paths), "zoom keeps the guide paths attached to the same pieces");
  check(viewport.inside > 0 && viewport.outside > 0, `paths extending beyond the 3D canvas are clipped by its viewport (${JSON.stringify(viewport)})`);
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("zoom: reset animates when motion is allowed", async ({ page, check, probe, settle }) => {
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-40, 0], [40, 0]]); await settle();
  const start = await page.evaluate(() => { document.getElementById("zoom-reset").click(); return window.xcubeProbe.viewZoom(); });
  check(start > 1, "reset begins at the current zoom instead of jumping to the fit");
  await settle();
  check(await probe("viewZoom") === 1 && await page.$eval("#zoom-reset", e => e.hidden), "the animation finishes at the fit and hides reset");
}, { url: hostedUrl, motion: true, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("zoom: restart dump restores a zoom-only view", async ({ page, check, probe, settle }) => {
  await zoomGesture(page, [[-20, 0], [20, 0]], [[-40, 0], [40, 0]]); await settle();
  await probe("saveSession");
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  check(!(await page.$eval("#resume", e => e.hidden)), "the restart dump offers a zoomed view");
  await page.click("#resume-yes"); await settle();
  check(Math.abs(await probe("viewZoom") - 2) < 0.02, "Pick up restores the zoom");
  await zoomGesture(page, [[-80, 0], [80, 0]], [[-20, 0], [20, 0]]); await settle();
  await probe("saveSession");
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  await page.click("#resume-yes"); await settle();
  check(await probe("viewZoom") === 0.5, "Pick up also restores a zoomed-out view");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("gestures: swipes turn the layer under the finger, and a double tap undoes", async ({ page, check, probe, startFresh, gesture, swipe }) => {
  for (const puzzle of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", puzzle);
    await startFresh();
    const before = await probe("state");
    for (const [slot, face, dx, dy, move] of homeSwipes[puzzle]) {
      const at = await probe("sticker", slot, face);
      await swipe(at, dx, dy);
      const turns = await probe("turns"), actual = decodeState(await probe("state"));
      const expected = decodeState(before);
      applyTurns(expected, parseAlg(move, expected.puzzle));
      check(turns === move && actual.equals(expected), `${puzzle}: the swipe turns exactly ${move} (got "${turns}")`);
      const tap = [["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]];
      await gesture([...tap, ...tap]);
      check(await probe("state") === before && await probe("turns") === "", `${puzzle}: double tap undoes ${move}`);
    }
  }
});

labTest("gestures: three directions from one tip turn its tip or adjacent layers", async ({ page, check, probe, startFresh, swipe }) => {
  await page.selectOption("#puzzle-picker", "pyraminx");
  for (const [dx, dy, move] of [[-60, 16, "u"], [60, 31, "L' Lv"], [-32, 54, "R Rv'"]]) {
    await startFresh();
    const before = decodeState(await probe("state"));
    const at = await probe("sticker", "U.tip", 1);
    const hit = await probe("at3d", at.x, at.y);
    check(hit?.slot === "U.tip" && hit.sticker === 1, `${move}: the swipe starts on the same tip sticker`);
    await swipe(at, dx, dy);
    const actual = decodeState(await probe("state"));
    applyTurns(before, parseAlg(move, before.puzzle));
    const turns = await probe("turns");
    check(turns === move && actual.equals(before), `the tip swipe turns exactly ${move} (got "${turns}")`);
    if (move !== "u") {
      const tip = await probe("spot", "U.tip");
      check(Math.hypot(tip.x - at.x, tip.y - at.y) > 5, `${move}: the touched tip moves with the larger side`);
    }
  }
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

// The owner's 3x3x3 position, seen from the two views their iPad (27° above) and iPhone
// (45° above) were on when swipes from the back of the top face went wrong.
labTest("gestures: a swipe down from the back of the top face turns that layer toward the viewer, at the front's rate", async ({ page, check, probe, settle, swipe }) => {
  for (const [device, view] of [["iPad", [0.23607, -0.00891, -0.00216, 0.97169]], ["iPhone", [0.38324, -0.01078, -0.00447, 0.92357]]]) {
    for (const [slot, move] of [["UBR", "R'"], ["UB", "M"], ["UFR", "R'"]]) {
      for (const dy of [40, 160]) {
        await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "C2:NKID DJIB PENZ YRJU IMTM WLXQ", turns: "", cursor: 0, view, zoom: 1 }));
        await settle();
        await swipe(await probe("sticker", slot, "U"), 0, dy);
        const turns = await probe("turns");
        check(turns === move, `${device} view: swiping ${dy} px down from ${slot}'s top sticker turns ${move} (got "${turns}")`);
      }
    }
  }
}, { context: { viewport: { width: 1024, height: 1228 }, hasTouch: true } });

labTest("gestures: X-Cube swipes distinguish inner turns, outer turns, and refused turns", async ({ page, check, probe, swipe }) => {
  await swipe(await probe("sticker", "Fx.R", "F"), 0, -70);
  await swipe(await probe("sticker", "Rx.F", "F"), 0, -70);
  check(await probe("turns") === "R r", `swiping up on the extension's column turns r after the inner R (got "${await probe("turns")}")`);
  const state = await probe("state");
  const upperFront = await probe("sticker", "Fx.U", "U");
  const hit = await probe("at3d", upperFront.x, upperFront.y);
  check(hit?.slot === "Fx.U" && hit.face === "U", "the swipe starts on the top sticker of the incomplete front extension");
  await swipe(upperFront, -50, 0);
  check(await probe("state") === state && await probe("turns") === "R r" &&
    /f refused: extension has 6\/9 pieces/.test(await page.locator("#message").textContent()) &&
    await messageAtViewTop(page), "the refused swipe shows the reason at the top of the 3D view");
});

labTest("gestures: a refused turn button shows the reason over the 3D view on a wide screen", async ({ page, check, probe, play, settle }) => {
  await play("R");
  const state = await probe("state");
  const message = page.locator("#message");
  await page.locator('[data-move="f"]').click();
  check(await messageAtViewTop(page) && await message.textContent() === "f refused: extension has 6/9 pieces." &&
    await probe("state") === state, "the refused turn shows over the canvas and leaves the position alone");
  await message.click();
  check(await message.isHidden(), "tapping the refusal dismisses it");

  await page.locator("#undo").click();
  await settle();
  check(await message.textContent() === "Undid R." && await message.evaluate((e) => getComputedStyle(e).position) === "fixed",
    "the next ordinary message uses the page position");
}, { context: { viewport: { width: 1200, height: 900 }, hasTouch: true } });

labTest("gestures: a steep view still picks the layer along the touched face", async ({ check, probe, settle, swipe }) => {
  const debug = JSON.parse(await probe("debugInfo"));
  const halfYaw = -75 * Math.PI / 360;
  debug.view = [0, Math.sin(halfYaw), 0, Math.cos(halfYaw)];
  await probe("restoreDebug", JSON.stringify(debug));
  await settle();
  const at = await probe("sticker", "Fx.UR", "F");
  const hit = await probe("at3d", at.x, at.y);
  check(hit?.slot === "Fx.UR" && hit.face === "F", "the swipe hits the front sticker at a 75-degree view angle");
  await swipe(at, 0, -40);
  const turns = await probe("turns");
  check(turns === "R", `swiping up the front right column turns R (got "${turns}")`);
});

labTest("gestures: cancelling a swipe restores the layer and keeps turn history", async ({ page, check, probe, startFresh, gesture, swipe }) => {
  for (const puzzle of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", puzzle);
    await startFresh();
    const [slot, face, dx, dy, move] = homeSwipes[puzzle][0];
    const state = await probe("state");
    const from = await probe("sticker", slot, face);
    const [down, ...steps] = drag(from, dx, dy);
    const cancel = ["pointercancel", from.x + dx, from.y + dy];

    await gesture([down, cancel]);
    check(await probe("state") === state && await probe("turns") === "", `${puzzle}: a cancelled flick records no turn`);

    await gesture([down, ...steps.slice(0, -1)], false);
    const during = await probe("sticker", slot, face);
    const along = ((during.x - from.x) * dx + (during.y - from.y) * dy) / Math.hypot(dx, dy);
    check(along > 10 && await probe("turns") === "", `${puzzle}: the layer follows the drag before it is recorded`);
    await gesture([cancel]);
    const after = await probe("sticker", slot, face);
    check(await probe("state") === state && await probe("turns") === "" &&
      Math.hypot(after.x - from.x, after.y - from.y) < 0.5, `${puzzle}: cancellation restores the position and history`);

    await swipe(from, dx, dy);
    const turns = await probe("turns");
    check(turns === move, `${puzzle}: lifting at the end of the same swipe records ${move} (got "${turns}")`);
  }
});

labTest("gestures: a layer swipe stops a view turn and turns the intended layer", async ({ page, check, probe, startFresh, settle }) => {
  for (const puzzle of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", puzzle);
    await startFresh();
    // Start the view turn and swipe in one task so animation frames cannot change
    // the sticker under the touch before the pointer events reach it.
    const { turning, stopped, view } = await page.evaluate(([slot, face, dx, dy]) => {
      const p = window.xcubeProbe;
      document.querySelector('[data-view="front"]').click();
      const turning = p.viewTurn();
      const view = p.view();
      const at = p.sticker(slot, face);
      const canvas = document.getElementById("scene");
      for (const [type, progress] of [["pointerdown", 0], ["pointermove", 1], ["pointerup", 1]]) {
        canvas.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: at.x + dx * progress, clientY: at.y + dy * progress, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
      }
      return { turning, stopped: p.viewTurn() === null, view };
    }, homeSwipes[puzzle][0]);
    check(turning?.ms > 0 && turning.quarters > 0 && stopped, `${puzzle}: a swipe stops the running view turn`);
    await settle();
    const move = homeSwipes[puzzle][0][4];
    check(await probe("turns") === move && !moved(view, await probe("view")), `${puzzle}: ${move} completes at the view where the swipe began`);
  }
}, { motion: true });

// A point on the 3D view with nothing drawn and no edge label over it.
const backgroundPoint = (page) => page.evaluate(() => {
  const c = document.getElementById("scene");
  const r = c.getBoundingClientRect();
  for (let y = r.top + 20; y < r.bottom - 60; y += 10)
    for (let x = r.left + 20; x < r.left + r.width / 3; x += 10)
      if (!window.xcubeProbe.at3d(x, y) && document.elementFromPoint(x, y) === c) return { x, y };
  return null;
});

labTest("gestures: dragging the background, or holding on the cube and then dragging, tumbles the view", async ({ page, check, probe, startFresh, gesture, swipe }) => {
  for (const puzzle of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", puzzle);
    await startFresh();
    const empty = await backgroundPoint(page);
    const before = await probe("view");
    await swipe(empty, 60, 30);
    check(moved(before, await probe("view")) && await probe("turns") === "", `${puzzle}: dragging the background tumbles the view without turning`);
    await startFresh();
    const [slot, face] = homeSwipes[puzzle][0];
    const holdAt = await probe("sticker", slot, face);
    const [down, ...rest] = drag(holdAt, 60, 0);
    await gesture([down, 600, ...rest]);
    check(moved(before, await probe("view")) && await probe("turns") === "", `${puzzle}: holding on a sticker, then dragging, tumbles the view without turning`);
  }
});

labTest("gestures: a sideways background drag spins around up in the same direction", async ({ page, check, probe, startFresh, swipe }) => {
  for (const puzzle of PUZZLES) {
    await page.selectOption("#puzzle-picker", puzzle.id);
    await startFresh();
    const grip = puzzle.grips[0];
    const up = grip.tumbleUp ?? puzzle.landmarkDirs[grip.directions[0].direction];
    const before = await probe("screenPoint", up);
    const view = await probe("view");
    await swipe(await backgroundPoint(page), 60, 0);
    const after = await probe("screenPoint", up), turned = await probe("view");
    const alignment = await page.evaluate(({view, turned, up}) => {
      const before = new THREE.Quaternion(...view), after = new THREE.Quaternion(...turned);
      const relative = before.invert().multiply(after);
      return new THREE.Vector3(relative.x, relative.y, relative.z).dot(new THREE.Vector3(...up).normalize());
    }, {view, turned, up});
    check(moved(view, turned), `${puzzle.id}: the sideways drag changes the view`);
    check(Math.hypot(after[0] - before[0], after[1] - before[1]) < 0.01, `${puzzle.id}: the up axis stays fixed on screen`);
    check(alignment > 0.01, `${puzzle.id}: the drag spins in the same direction around up (${alignment})`);
  }
});

async function readTurnPad(page) {
  return page.locator("#turn-pad .pad-group").evaluateAll((rows) => rows.map((row) => [
    row.querySelector(".pad-label").textContent,
    [...row.querySelectorAll("[data-move]")].map((button) => button.dataset.move).join(" "),
    [...row.querySelectorAll(".mv.outer")].map((button) => button.dataset.move).join(" "),
  ]));
}

// A test for each puzzle, as a slow machine takes minutes over them all.
for (const { id, name } of PUZZLES) labTest(`turn buttons: the ${name} offers and turns exactly its defined moves`, async ({ page, check, probe, settle }) => {
  const sort = (items) => [...items].sort().join(" ");
  await page.selectOption("#puzzle-picker", id);
  await settle();
  await page.click('[data-tab="turn"]');
  await page.waitForTimeout(400);
  const definitions = await probe("moveDefinitions");
  const offered = definitions.filter((move) => !move.typedOnly);
  const expected = offered.map((move) => move.name);
  const actual = await page.$$eval("[data-move]", (buttons) => buttons.map((button) => button.dataset.move));
  const help = (await probe("notationRows")).flatMap((row) => row.split(/\s+/)).filter((name) => expected.includes(name));
  const shuffle = await probe("shuffleChoices");
  check(sort(actual) === sort(expected), `${id}: buttons are exactly the offered turns (${actual.join(" ")})`);
  check(actual.join(" ") === (await probe("turnButtons")).join(" "), `${id}: buttons are in the definition's order (${actual.join(" ")})`);
  const groups = await readTurnPad(page);
  const definition = PUZZLES.find(p => p.id === id);
  const expectedGroups = [];
  for (const name of definition.turnButtons) {
    const move = definition.moves.find(m => m.name === name), group = move.turnPadGroup;
    let row = expectedGroups.find(r => r.id === group.id);
    if (!row) expectedGroups.push(row = {id: group.id, label: group.label, names: [], dashed: []});
    row.names.push(name); if (group.refusable) row.dashed.push(name);
  }
  const expectedRows = expectedGroups.map(r => [r.label, r.names.join(" "), r.dashed.join(" ")]);
  assert.deepEqual(groups, expectedRows, `${id}: rows, buttons and dashed borders`);
  const notes = await page.$$eval("#turn-pad .pad-note", (els) => els.map((e) => e.textContent));
  const expectedNotes = expectedGroups.flatMap(({id: group}) => {
    const style = definition.moves.find(m => m.turnPadGroup.id === group).turnPadGroup;
    if (!style.axisMark) return [];
    const pairs = turnsLike(definition, group);
    return pairs.length ? [pairs.map(([name, like], i) => `${name} ${style.axisMark === "slice" && i === 0 ? "turns like" : "like"} ${like}`).join(", ")] : [];
  });
  check(JSON.stringify(notes) === JSON.stringify(expectedNotes), `${id}: the notes say what the marked turns turn like (${notes.join(" / ")})`);
  check(sort(new Set(help)) === sort(expected), `${id}: notation help names the same offered turns`);
  check(sort(shuffle) === sort(offered.filter((move) => move.kind !== "rotation").map((move) => move.name)), `${id}: shuffle chooses the same offered layers, excluding rotations`);
  const marks = await page.$$eval("[data-move]", (buttons) => buttons.map((b) => ({ name: b.dataset.move, axis: b.dataset.axis, kind: b.dataset.kind })));
  check(offered.every((move) => {
    const mark = marks.find((entry) => entry.name === move.name);
    const style = definition.moves.find(m => m.name === move.name).turnPadGroup;
    return style.axisMark ? mark?.axis === String(move.axis) && mark.kind === style.axisMark : mark?.axis === undefined;
  }), `${id}: every slice and rotation mark follows its defined axis`);
  const saved = await probe("debugInfo");
  for (const move of offered) {
    // Turns follow one another; only a turn the position refuses starts again from the start.
    const button = page.locator(`[data-move="${move.name}"]`);
    if (await button.evaluate((b) => b.classList.contains("blocked"))) {
      await probe("restoreDebug", saved);
      await settle();
    }
    if (await button.evaluate((b) => b.classList.contains("blocked"))) {
      await page.locator('[data-move="x"]').click();
      await settle();
    }
    const ready = !(await button.evaluate((b) => b.classList.contains("blocked")));
    const before = await probe("turns");
    await button.click();
    await settle();
    const after = await probe("turns");
    check(ready && after === [before, move.name].filter(Boolean).join(" "), `${id}: tapping ${move.name} makes that turn (${after})`);
  }
  await page.evaluate(() => document.getElementById("shuffle").click());
  // Thirty turns of curved pieces take most of a minute to draw where there is no GPU.
  await settle(120000);
  const shuffled = (await probe("shuffleTurns")).split(" ");
  // Turned over (the Pyraminx after z2), a shuffle's turns are named as held.
  const over = decodeState(await probe("state")).over;
  const named = shuffle.map((name) => over ? definition.turnedOver.names[definition.moveByName.get(name)] : name);
  check(shuffled.length === 30 && shuffled.every((turn) => named.includes(turn.replace(/[2']$/, ""))), `${id}: a shuffle uses only the offered layers`);
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("turn buttons: the Pyraminx rotations turn and fit on a phone", async ({page, check, probe, settle}) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  await page.click('[data-tab="turn"]');
  const rows = await readTurnPad(page), help = (await probe("notationRows")).join(" ");
  check(JSON.stringify(rows) === JSON.stringify([["Layers","U L R B",""],["Tips","u l r b",""],["Rotate","Uv Lv Rv Bv z2",""]]), "the three rows contain the offered turns");
  check(["Uv", "Lv", "Rv", "Bv"].every(name => help.split(/\s+/).includes(name)), "notation help lists the rotations");
  check(await page.locator("#turn-pad .pad-note").count() === 0, "diagonal rotation axes are not labeled as cube axes");
  for (const move of ["Uv", "Lv", "Rv", "Bv"]) {
    const before = decodeState(await probe("state"));
    applyTurns(before, parseAlg(move, before.puzzle));
    await page.locator(`[data-move="${move}"]`).click(); await settle();
    check(decodeState(await probe("state")).equals(before), `${move} rotates the whole puzzle`);
  }
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the rotation buttons fit at 390 px");
}, {url:hostedUrl, context:{viewport:{width:390,height:844},hasTouch:true}});

labTest("turn buttons: z2 turns the Pyraminx over, and turns are named point down", async ({page, check, probe, settle}) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  await page.click('[data-tab="turn"]');
  // Where the view puts the point that was on top: up on the screen, then down.
  const topPoint = async () => {
    const [x, y, z, w] = await probe("view"), v = [1, 1, 1].map((c) => c / Math.sqrt(3));
    const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
    return v[1] + w * t[1] + (z * t[0] - x * t[2]);
  };
  check(await topPoint() > 0, "held point up, the U point is up on the screen");
  check((await page.textContent("#hold-sides")).includes("bottom"), "the Hold line names the bottom face");
  await page.locator('[data-move="z2"]').click(); await settle();
  const over = decodeState(await probe("state"));
  check(over.over, "z2 turns the puzzle over");
  check(await topPoint() < 0, `the view shows the U point at the bottom (${await topPoint()})`);
  check((await page.textContent("#hold-sides")).includes("up"), `the Hold line names the face on top (${await page.textContent("#hold-sides")})`);
  const labels = () => page.locator("#turn-pad .pad-group").evaluateAll((rows) => rows.map((row) => [
    row.querySelector(".pad-label").textContent, [...row.querySelectorAll("[data-move]")].map((button) => button.textContent).join(" "), ""]));
  const rows = await labels();
  check(JSON.stringify(rows) === JSON.stringify([["Layers","D L R B",""],["Tips","d l r b",""],["Rotate","Dv Lv Rv Bv z2",""]]), `point down, the buttons are named as held (${JSON.stringify(rows)})`);
  await page.locator('[data-move="U"]').click(); await settle();
  const turned = over.clone();
  applyTurns(turned, parseAlg("D", turned.puzzle, true));
  check(decodeState(await probe("state")).equals(turned), "the button named D turns the bottom point");
  check((await page.locator("#history .tok").allTextContents()).join(" ") === "z2 D", "the turn list names the turn D");
  check(JSON.stringify(await labels()) === JSON.stringify(rows), `the buttons keep their held names after a turn redraws them (${JSON.stringify(await labels())})`);
  // A view button faces the face named by its color, whichever way the puzzle is held.
  const top = page.locator('#views [data-view="bottom"]');
  check(await top.textContent() === "Yellow", "the yellow face's button is labeled Yellow");
  await top.evaluate((button) => button.click()); await settle(); await page.waitForTimeout(1200);
  const facing = async (n) => {
    const [x, y, z, w] = await probe("view");
    const t = [2 * (y * n[2] - z * n[1]), 2 * (z * n[0] - x * n[2]), 2 * (x * n[1] - y * n[0])];
    return n[2] + w * t[2] + (x * t[1] - y * t[0]);
  };
  const bottomFace = [-1, -1, -1].map((c) => c / Math.sqrt(3));
  check(await facing(bottomFace) > 0.99, `Yellow looks straight at the yellow face (${await facing(bottomFace)})`);
  // Reopened, the Lab offers to pick up a session whose turns are named point down.
  await probe("saveSession"); await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  check(!(await page.locator("#resume").isHidden()) && /2 turns/.test(await page.textContent("#resume-what")), `the restore offer reads the turns (${await page.textContent("#resume-what")})`);
  await page.click("#resume-yes"); await settle();
  await page.locator('#views [data-view="home"]').evaluate((button) => button.click()); await settle(); await page.waitForTimeout(1200);
  await page.click('[data-tab="turn"]');
  await page.locator('[data-move="z2"]').click(); await settle();
  check(await topPoint() > 0 && !decodeState(await probe("state")).over, "z2 again turns it back");
  check(JSON.stringify((await labels())[0]) === JSON.stringify(["Layers","U L R B",""]), "and the names with it");
}, {url:hostedUrl, context:{viewport:{width:390,height:844},hasTouch:true}});

labTest("turn buttons: named groups appear in order with their own styling", async ({ page, probe, settle }) => {
  await page.click('[data-tab="turn"]');
  const extra = { id: "extra", label: "Extra" };
  await probe("setTurnPadGroup", "U", extra);
  await probe("setTurnPadGroup", "M", extra);
  await probe("setTurnPadGroup", "f", extra);
  assert.deepEqual(await readTurnPad(page), [
    ["Extra", "U f M", ""],
    ["Inner", "D F B L R", ""],
    ["Outer", "b l r u d", "b l r u d"],
    ["Slices", "E S", ""],
    ["Rotate", "x y z", ""],
  ]);
  assert.equal(await page.locator("#extra-turns [data-axis]").count(), 0);
  assert.equal(await page.locator('#slice-turns [data-move="E"]').getAttribute("data-axis"), "1");
  await page.locator('#extra-turns [data-move="U"]').click();
  await settle();
  assert.equal(await probe("turns"), "U");
});

labTest("turn buttons: a tap turns, a long press turns the inverse", async ({ page, check, probe, settle }) => {
  const uButton = page.locator('[data-move="U"]');
  await uButton.scrollIntoViewIfNeeded();
  let ub = await uButton.boundingBox();
  await page.mouse.click(ub.x + ub.width / 2, ub.y + ub.height / 2);
  await settle();
  await uButton.scrollIntoViewIfNeeded();
  ub = await uButton.boundingBox(); // the page can reflow after a turn (the message line)
  await page.mouse.move(ub.x + ub.width / 2, ub.y + ub.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await settle();
  check((await probe("turns")) === "U U'", `tap on U turns U, a long press turns U' (turns "${await probe("turns")}")`);
});

labTest(
  "turn buttons: a finger's press shows the turn above it, and the inverse once held",
  async ({ page, check, probe, settle }) => {
    await page.click(`[data-tab="turn"]`);
    await page.waitForTimeout(800);
    // A finger on U: pointer events as a touch screen sends them.
    const press = (type) =>
      page.evaluate((type) => {
        const b = document.querySelector('[data-move="U"]');
        const r = b.getBoundingClientRect();
        b.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      }, type);
    const tip = () =>
      page.evaluate(() => {
        const t = document.getElementById("press-tip"), r = t.getBoundingClientRect();
        const b = document.querySelector('[data-move="U"]').getBoundingClientRect();
        const key = document.querySelector('[data-move="U"]');
        return { shown: !t.hidden, text: t.textContent, inverted: t.classList.contains("inverted"), above: r.bottom <= b.top, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0, centered: Math.abs((r.left + r.right) / 2 - (b.left + b.right) / 2) < 2, keyLit: key.classList.contains("pressed"), keyBg: getComputedStyle(key).backgroundColor };
      });
    const restBg = (await tip()).keyBg;
    await press("pointerdown");
    const first = await tip();
    check(first.keyLit && first.keyBg !== restBg, `the key itself is highlighted from the moment the finger touches it (${restBg} → ${first.keyBg})`);
    check(first.shown && first.text === "U" && !first.inverted && first.above && first.inside && first.centered, `a finger on U shows U above the button (${JSON.stringify(first)})`);
    await page.waitForFunction(() => document.getElementById("press-tip").classList.contains("inverted"), null, { timeout: 5000 });
    const held = await tip();
    check(held.shown && held.text === "U'" && held.inverted, `held, it shows U' in the highlight (${JSON.stringify(held)})`);
    await press("pointerup");
    const after = await tip();
    await settle(); // the turn plays before it is in the turn list
    check(!after.shown && !after.keyLit && after.keyBg === restBg && (await probe("turns")) === "U'", `letting go turns U', hides the tip and unlights the key (turns "${await probe("turns")}")`);
    // Sliding off the key ends the press the same way, and makes no turn.
    await press("pointerdown");
    await page.waitForTimeout(700);
    const sliding = await tip();
    await press("pointerleave");
    const slid = await tip();
    check(sliding.keyLit && !slid.shown && !slid.keyLit && slid.keyBg === restBg && (await probe("turns")) === "U'", `sliding off unlights the key and hides the tip, with no turn (turns "${await probe("turns")}")`);
    // A rotation's tip carries its key's axis mark: a line across for x, up and down for y, a ring for z;
    // a slice has the mark of the axis it turns about (M x's, E y's, S z's), on its key and its tip.
    const marks = [];
    for (const m of ["x", "y", "z", "M", "E", "S"]) {
      marks.push(
        await page.evaluate((m) => {
          const b = document.querySelector(`[data-move="${m}"]`), r = b.getBoundingClientRect();
          const at = { bubbles: true, pointerId: 8, pointerType: "touch", clientX: r.left + 5, clientY: r.top + 5 };
          b.dispatchEvent(new PointerEvent("pointerdown", at));
          const t = document.getElementById("press-tip"), k = t.querySelector(".tip-key");
          const across = m === "x" || m === "M";
          const tipMark = across ? getComputedStyle(t).backgroundImage : getComputedStyle(k).backgroundImage;
          const keySize = getComputedStyle(b).backgroundSize, tipSize = across ? getComputedStyle(t).backgroundSize : getComputedStyle(k).backgroundSize;
          const name = (img, size) => (/radial/.test(img) ? "ring" : !/linear/.test(img) ? "none" : size.startsWith("100%") ? "across" : "updown");
          b.dispatchEvent(new PointerEvent("pointerleave", at));
          return `${m}:${name(getComputedStyle(b).backgroundImage, keySize)}/${name(tipMark, tipSize)}`;
        }, m),
      );
    }
    check(marks.join() === "x:across/across,y:updown/updown,z:ring/ring,M:across/across,E:updown/updown,S:ring/ring", `rotations and slices carry the mark of the axis they turn about, on the key and its tip (${marks.join(" ")})`);
    // A refused key (an outer turn on an extension without all 9 pieces: u, on the empty up
    // extension) shows nothing while pressed: no highlight, no tip and no flip.
    const refused = await page.evaluate(async () => {
      const b = document.querySelector('[data-move="u"]'), r = b.getBoundingClientRect();
      const at = { bubbles: true, pointerId: 9, pointerType: "touch", clientX: r.left + 5, clientY: r.top + 5 };
      const blocked = b.classList.contains("blocked");
      b.dispatchEvent(new PointerEvent("pointerdown", at));
      await new Promise((res) => setTimeout(res, 700));
      const t = document.getElementById("press-tip");
      const seen = { blocked, tip: !t.hidden, lit: b.classList.contains("pressed"), flipped: b.classList.contains("inverted"), text: b.textContent, tapFlash: getComputedStyle(b).webkitTapHighlightColor ?? "rgba(0, 0, 0, 0)" };
      b.dispatchEvent(new PointerEvent("pointerup", at));
      return seen;
    });
    check(refused.blocked && !refused.tip && !refused.lit && !refused.flipped && refused.text === "u" && /rgba\(0, 0, 0, 0\)|transparent/.test(refused.tapFlash), `a refused key shows no highlight, tip or flip while held (${JSON.stringify(refused)})`);
    // A mouse doesn't hide the button, so a mouse press shows no tip.
    const ub = await page.locator('[data-move="U"]').boundingBox();
    await page.mouse.move(ub.x + ub.width / 2, ub.y + ub.height / 2);
    await page.mouse.down();
    const mouse = await tip();
    await page.mouse.up();
    check(!mouse.shown, "a mouse press shows no tip");
  },
  { expand: false, context: { viewport: { width: 390, height: 844 } } },
);

labTest(
  "controls: the turn amount and a color are picked as a finger touches them, without the browser's tap flash",
  async ({ page, check }) => {
    const down = (sel) =>
      page.evaluate((sel) => {
        const b = document.querySelector(sel), r = b.getBoundingClientRect();
        b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 11, pointerType: "touch", isPrimary: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      }, sel);
    const noFlash = (sel) => page.$$eval(sel, (els) => els.length > 0 && els.every((e) => /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(e).webkitTapHighlightColor ?? "rgba(0, 0, 0, 0)")));
    await page.click(`[data-tab="turn"]`);
    await page.waitForTimeout(800);
    await down('[data-mod="2"]');
    const amount = await page.$eval('[data-mod="2"]', (e) => e.classList.contains("sel"));
    check(amount, "a finger's touch on 2 picks it before the finger lifts");
    await page.click(`[data-tab="start"]`);
    await page.waitForTimeout(800);
    await page.click("#edit-start");
    await page.waitForTimeout(500);
    await down('[data-paint="G"]');
    const color = await page.$eval('[data-paint="G"]', (e) => e.getAttribute("aria-checked"));
    check(color === "true", `a finger's touch on green picks it before the finger lifts (aria-checked ${color})`);
    check((await noFlash(".tabs button")) && (await noFlash(".mods button")) && (await noFlash(".swatch")), "the tabs, the turn amount and the swatches have no browser tap flash");
  },
  { expand: false, context: { viewport: { width: 390, height: 844 } } },
);

labTest("edge labels: each arrow, in its center's color, points out along its face's axis; head-on, a dot or a cross", async ({ page, check, probe, settle }) => {
  await page.waitForTimeout(200);
  // From Home, every label's arrow points from the middle of the view toward the label (the
  // label sits where the face's axis meets the edge), in the color of that face's center.
  const arrows = await page.evaluate(() => {
    const r = document.getElementById("scene").getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return [...document.querySelectorAll(".cmp")].map((el) => {
      const b = el.getBoundingClientRect();
      const svg = el.querySelector("svg");
      const arrow = svg.children[0];
      const m = /^([-\d.]+)$/.exec(arrow.getAttribute("data-angle") ?? "");
      return { face: el.textContent[0], color: getComputedStyle(svg).color, shown: arrow.style.display !== "none", stroke: getComputedStyle(arrow).stroke, angle: m ? Number(m[1]) : null, toward: (Math.atan2(b.top + b.height / 2 - cy, b.left + b.width / 2 - cx) * 180) / Math.PI };
    });
  });
  const off = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const bad = arrows.filter((a) => a.shown && off(a.angle, a.toward) > 25);
  check(arrows.filter((a) => a.shown).length >= 4 && !bad.length, `each arrow points from the middle toward its label (${JSON.stringify(arrows.map((a) => [a.face, a.angle, Math.round(a.toward)]))})`);
  // No dark outline: only the faint edge today's squares had (so white shows on the pale pill).
  const faint = (c) => { const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(c); return !!m && Number(m[4] ?? 1) <= 0.3; };
  check(arrows.every((a) => faint(a.stroke)), `the arrows have only a faint edge, no dark outline (${arrows.map((a) => a.stroke)})`);
  const u = arrows.find((a) => a.face === "U");
  check(u && /243, 243, 238|f3f3ee/i.test(u.color), `U's arrow is white, as the up center (${u?.color})`);
  // Straight down at the top: U points at you (a dot), D away (a cross).
  await page.evaluate(() => document.querySelector('[data-view="top"]').click());
  await settle();
  const marks = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".cmp")].map((el) => {
    const g = el.querySelector("svg").children;
    return [el.textContent[0], g[0].style.display !== "none" ? "arrow" : g[1].style.display !== "none" ? "toward" : "away"];
  })));
  check(marks.U === "toward" && marks.D === "away" && marks.F === "arrow", `from the top, U shows a dot, D a cross, F an arrow (${JSON.stringify(marks)})`);
  // And they can be seen: shown, inside the view, apart from each other.
  const seen = await page.evaluate(() => {
    const r = document.getElementById("scene").getBoundingClientRect();
    return Object.fromEntries([...document.querySelectorAll(".cmp")].filter((el) => "UD".includes(el.textContent[0])).map((el) => {
      const b = el.getBoundingClientRect();
      return [el.textContent[0], { opacity: Number(getComputedStyle(el).opacity), inside: b.left >= r.left - 1 && b.right <= r.right + 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1, box: [b.left, b.top, b.right, b.bottom] }];
    }));
  });
  const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  check(seen.U.opacity === 1 && seen.D.opacity >= 0.5 && seen.U.inside && seen.D.inside && !overlap(seen.U.box, seen.D.box), `the head-on labels show, inside the view and apart (${JSON.stringify(seen)})`);
});

labTest("edge labels: a face 26 degrees from head-on still has an arrow; the help says what a dot and a cross mean", async ({ page, check, settle }) => {
  // The owner's view, with the right face 26 degrees from pointing straight at the viewer:
  // a red disc with a dot there read as a record button, not as a direction.
  const view = [-0.07815, 0.81378, 0.11261, -0.56478];
  const solved = "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS";
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({ lab: "x-cube debug 1", base: solved, turns: "", cursor: 0, current: solved, view, solving: false, order: "kinds", steps: [], lost: null, edit: null }));
  await settle();
  const marks = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".cmp")].map((el) => {
    const g = el.querySelector("svg").children;
    return [el.textContent[0], g[0].style.display !== "none" ? "arrow" : g[1].style.display !== "none" ? "toward" : "away"];
  })));
  check(marks.R === "arrow" && marks.L === "arrow", `Right and Left, 26 degrees from head-on, have arrows (${JSON.stringify(marks)})`);
  await page.click("#info-btn");
  const help = await page.$eval("#info-text", (e) => e.textContent);
  check(/A dot means that face points straight at you; a cross, straight away\./.test(help), `the help says what a dot and a cross mean (${help})`);
});

labTest("edge labels: an arrow is drawn in perspective, its head wider than its tail when its face tips toward you", async ({ page, check, settle }) => {
  // The owner's view: Up tips 28 degrees toward the viewer, which a flat arrow showed only as
  // a little shorter, as if it pointed straight up. Each arrow's widths: across its head's
  // barbs and across its tail.
  const solved = "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS";
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({ lab: "x-cube debug 1", base: solved, turns: "", cursor: 0, current: solved, view: [0.21975, -0.39139, -0.09682, 0.88834], solving: false, order: "kinds", steps: [], lost: null, edit: null }));
  await settle();
  const taper = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".cmp")].map((el) => {
    const pts = [...(el.querySelector(".cmp-arrow").getAttribute("d") ?? "").matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    return [el.textContent[0], pts.length === 7 ? +(dist(pts[2], pts[4]) / (dist(pts[0], pts[6]) / 3.6 * 8.5)).toFixed(2) : null];
  })));
  // 1 is a flat arrow; above 1 the head is nearer the viewer than the tail, below 1 farther.
  check(taper.U > 1.15 && taper.D < 0.87, `Up, tipped toward you, widens toward its head; Down narrows (${JSON.stringify(taper)})`);
});

labTest("edge labels: each arrow runs along its face's axis where the arrow is, slid or not, letters or words", async ({ page, check }) => {
  // The owner's views at an iPhone's size: Left slides down clear of Undo, Right up clear of
  // Display. In the second, Left's axis points well away, so its vanishing point is near the
  // label and the arrow, above the word once it is spelled out, needs its own angle.
  await page.setViewportSize({ width: 440, height: 956 });
  const solved = "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS";
  const off = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const views = [
    { turns: "R R'", cursor: 2, current: solved, view: [-0.24385, 0.41303, 0.11579, -0.86979], slid: "LR" },
    { turns: "R' S' R b R' S R b' y r F' M' F r' F' M F", cursor: 17, current: "X2:NWPD MOED TCWD UTUM IXBH LIEA SVBG RWHC YIQX QCDI ICUS", view: [-0.19057, 0.52563, 0.12215, -0.82005], slid: null },
  ];
  for (const v of views) {
    const before = await page.evaluate((j) => {
      const probe = window.xcubeProbe;
      const draws = probe.drawCount().view;
      document.getElementById("scene").dispatchEvent(new WheelEvent("wheel"));
      probe.restoreDebug(j);
      return draws;
    }, JSON.stringify({ lab: "x-cube debug 1", base: solved, turns: v.turns, cursor: v.cursor, current: v.current, view: v.view, solving: false, order: "kinds", steps: [], lost: null, edit: null }));
    await page.waitForFunction((before) => window.xcubeProbe.drawCount().view > before, before);
    for (const spelled of [false, true]) {
      await waitForCompassWords(page, spelled);
      const rows = await page.evaluate(() => {
        const r = document.getElementById("scene").getBoundingClientRect();
        return [...document.querySelectorAll(".cmp")].flatMap((el) => {
          const a = el.querySelector(".cmp-arrow");
          if (a.style.display === "none") return [];
          const b = el.getBoundingClientRect(), s = el.querySelector(".cmp-dir").getBoundingClientRect();
          const face = el.textContent[0], arrow = Number(a.dataset.angle);
          const axis = window.xcubeProbe.axisAt(face, s.left + s.width / 2, s.top + s.height / 2);
          const fromMiddle = Math.atan2(b.top + b.height / 2 - (r.top + r.height / 2), b.left + b.width / 2 - (r.left + r.width / 2)) * 180 / Math.PI;
          return [{ face, arrow, axis: +axis.toFixed(1), slid: Math.abs(((fromMiddle - arrow + 540) % 360) - 180) > 2 }];
        });
      });
      const tag = `${v.turns ? "view " + (views.indexOf(v) + 1) : ""}, ${spelled ? "words" : "letters"}`;
      if (v.slid && !spelled) {
        const slid = rows.filter((r) => r.slid).map((r) => r.face).sort().join("");
        check(slid === v.slid, `Left and Right slid clear of the corner buttons (${slid})`);
      }
      check(rows.every((r) => off(r.arrow, r.axis) < 1), `${tag}: every arrow runs along its face's axis where the arrow is (${JSON.stringify(rows)})`);
    }
  }
});

labTest("edge labels: a label sliding clear of another stays on its own side of it, faces toward the viewer placed first", async ({ page, check, settle }) => {
  // The owner's iPhone views. In the third, Right's spot is just right of Down and Left's just
  // left of Up: each once slid over that label to the other half of the view.
  await page.setViewportSize({ width: 440, height: 956 });
  const solved = "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS", scrambled = "X2:NWPD MOED TCWD UTUM IXBH LIEA SVBG RWHC YIQX QCDI ICUS";
  const turns = "R' S' R b R' S R b' y r F' M' F r' F' M F";
  const views = [
    { turns: "R R'", cursor: 2, current: solved, view: [-0.24385, 0.41303, 0.11579, -0.86979] },
    { turns, cursor: 17, current: scrambled, view: [-0.19057, 0.52563, 0.12215, -0.82005] },
    { turns, cursor: 17, current: scrambled, view: [0.12292, -0.64595, -0.10645, 0.74586] },
  ];
  for (const [i, v] of views.entries()) {
    await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({ lab: "x-cube debug 1", base: solved, turns: v.turns, cursor: v.cursor, current: v.current, view: v.view, solving: false, order: "kinds", steps: [], lost: null, edit: null }));
    await settle();
    for (const spelled of [false, true]) {
      if (spelled) {
        await page.waitForSelector(".compass.spelled", { timeout: 8000 });
        await page.waitForTimeout(600);
      }
      const labels = await page.evaluate(() => {
        const r = document.getElementById("scene").getBoundingClientRect();
        return [...document.querySelectorAll(".cmp")].map((el) => {
          const b = el.getBoundingClientRect(), [x0, y0] = el.dataset.axisSpot.split(",").map(Number);
          const shown = el.querySelector(".cmp-arrow").style.display !== "none";
          return { face: el.textContent[0], x: b.left + b.width / 2 - r.left, y: b.top + b.height / 2 - r.top, x0, y0, hw: b.width / 2, hh: b.height / 2, cx: r.width / 2, cy: r.height / 2, first: shown && !el.classList.contains("away"),
            corners: [...document.querySelectorAll(".stage > .corner:not([hidden])")].map((c) => c.getBoundingClientRect()).filter((c) => c.width).map((c) => ({ x: c.left + c.width / 2 - r.left, y: c.top + c.height / 2 - r.top, hw: c.width / 2, hh: c.height / 2 })) };
        });
      });
      // A label for a face toward the viewer (with an arrow) slides only to clear a corner
      // button or another such label, never for one pointing away or head-on.
      const pushed = [];
      for (const a of labels) {
        if (!a.first || Math.hypot(a.x - a.x0, a.y - a.y0) < 1.5) continue;
        const inWay = [...a.corners, ...labels.filter((o) => o !== a && o.first)].some((o) => Math.abs(o.x - a.x0) < o.hw + a.hw - 4 && Math.abs(o.y - a.y0) < o.hh + a.hh - 4);
        if (!inWay) pushed.push(a.face);
      }
      check(pushed.length === 0, `view ${i + 1}, ${spelled ? "words" : "letters"}: faces toward the viewer keep their spots against faces away (${pushed.join("") || "none pushed"}; ${labels.map((l) => l.face + (l.first ? "+" : "-") + Math.round(Math.hypot(l.x - l.x0, l.y - l.y0))).join(" ")})`);
      // Along a shared edge, a label is on the same side of each other label as its axis's spot.
      const crossed = [];
      for (const a of labels)
        for (const o of labels) {
          if (a === o) continue;
          const sameRow = Math.abs(a.y - o.y) < a.hh + o.hh, sameColumn = Math.abs(a.x - o.x) < a.hw + o.hw;
          if (sameRow && Math.abs(a.x0 - o.x) > 2 && Math.sign(a.x - o.x) !== Math.sign(a.x0 - o.x)) crossed.push(a.face + " over " + o.face);
          if (sameColumn && Math.abs(a.y0 - o.y) > 2 && Math.sign(a.y - o.y) !== Math.sign(a.y0 - o.y)) crossed.push(a.face + " over " + o.face);
        }
      check(crossed.length === 0, `view ${i + 1}, ${spelled ? "words" : "letters"}: no label slid over another (${crossed.join(", ") || "none"})`);
      const at = Object.fromEntries(labels.map((l) => [l.face, [l.x - l.cx, l.y - l.cy]]));
      const apart = ["RL", "UD", "FB"].filter(([a, b]) => at[a][0] * at[b][0] + at[a][1] * at[b][1] < 0).join(" ");
      check(apart === "RL UD FB", `view ${i + 1}, ${spelled ? "words" : "letters"}: each pair of opposite faces' labels on opposite sides of the middle (${apart})`);
    }
  }
});

labTest("edge labels: one per face, inside the 3D view; tapping one turns that face to you", async ({ page, check, probe, settle }) => {
  await page.waitForTimeout(200);
  const labels = await page.evaluate(() => {
    const r = document.getElementById("scene").getBoundingClientRect();
    return [...document.querySelectorAll(".cmp")].map((el) => {
      const b = el.getBoundingClientRect();
      return { text: el.textContent[0], height: Number(/scale\(([\d.]+)\)/.exec(el.style.transform)?.[1] ?? 0), shown: Number(getComputedStyle(el).opacity) > 0.05, inside: b.left >= r.left - 1 && b.right <= r.right + 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1 };
    });
  });
  const letters = labels.map((l) => l.text).sort().join("");
  check(letters === "BDFLRU" && labels.filter((l) => l.shown).every((l) => l.inside) && labels.filter((l) => l.shown).length >= 3, `edge labels: ${letters}, ${labels.filter((l) => l.shown).length} shown, all inside the view`);
  // Foreshortened: from Home, F, R and U point toward you and are drawn larger than B, L and D.
  const size = Object.fromEntries(labels.map((l) => [l.text, l.height]));
  check(["F", "R", "U"].every((n) => ["B", "L", "D"].every((m) => size[n] > size[m] * 1.1)), `labels toward you are larger than those away (${JSON.stringify(size)})`);
  await page.evaluate(() => document.querySelector('[data-view="front"]').click());
  await settle();
  const frontView = await probe("view");
  await page.evaluate(() => document.querySelector('[data-view="home"]').click());
  await page.locator("#scene").scrollIntoViewIfNeeded();
  await settle();
  await page.evaluate(() => document.getElementById("compass-4").click()); // the F label
  await settle();
  const labelView = await probe("view");
  const fx = await probe("sticker", "Fx", "F");
  const fxHit = await probe("at3d", fx.x, fx.y);
  check(!moved(frontView, labelView) && fxHit?.slot === "Fx", "tapping the F label turns to the Front view, front center in sight");
});

labTest("edge labels: each listed puzzle keeps its labels and a definition can hide them", async ({ page, probe }) => {
  const labels = page.locator(".compass .cmp:visible");
  for (const id of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", id);
    // The first draw for the selected puzzle updates the labels and clears the busy notice.
    await page.locator("#busy").waitFor({ state: "hidden" });
    if (id === "pyraminx") {
      assert.equal(await labels.count(), 8);
      assert.deepEqual(await labels.locator(".cmp-key").allTextContents(), ["U", "B", "L", "R"]);
      continue;
    }
    assert.deepEqual(await labels.locator(".cmp-word").allTextContents(), ["Right", "Left", "Up", "Down", "Front", "Back"]);
    const names = await labels.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
    for (const [i, face] of [..."RLUDFB"].entries()) {
      // The Twist Cube's white and yellow centers have one color, so their labels name none.
      if (id === "twist" && "UD".includes(face)) assert.equal(names[i], `Look along the ${face} axis`);
      else if (id === "axis" || id === "twist") assert.match(names[i], new RegExp(`^Look along the ${face} axis, \\w+ and \\w+ center$`));
      else assert.equal(names[i], `Look at the ${face} face`);
    }
  }
  const selected = await page.locator("#puzzle-picker").inputValue();
  const original = PUZZLES.find(p => p.id === selected).edgeLabels;
  await probe("setLandmarkPresentation", { edgeLabels: undefined });
  assert.equal(await labels.count(), 0);
  await probe("setLandmarkPresentation", { edgeLabels: original });
  assert.equal(await labels.count(), original.length);
});

labTest("edge labels: every direction keeps an outlined pill", async ({ page, settle }) => {
  for (const id of ["xcube", "pyraminx"]) {
    await page.selectOption("#puzzle-picker", id);
    await page.locator("#busy").waitFor({ state: "hidden" });
    await settle();
    const pills = await page.locator(".compass .cmp").evaluateAll(els => els.map(el => {
      const style = getComputedStyle(el);
      return { away: el.classList.contains("away"), outline: style.boxShadow, background: style.backgroundColor };
    }));
    assert.ok(pills.some(pill => pill.away) && pills.some(pill => !pill.away), `${id} has axes pointing both ways`);
    assert.notEqual(pills[0].outline, "none", `${id} pills have an outline`);
    assert.ok(pills.every(pill => pill.outline === pills[0].outline && pill.background === pills[0].background),
      `${id} keeps the same capsule toward and away from the viewer`);
  }
}, { context: { viewport: { width: 440, height: 764 }, hasTouch: true } });

labTest("edge labels: two and three color sectors turn with their pieces", async ({ page, play, settle }) => {
  for (const [id, turn, count, degrees] of [["axis", "R", 2, 90], ["twist", "R", 2, 90], ["pyraminx", "u", 3, 120]]) {
    await page.selectOption("#puzzle-picker", id);
    await page.locator("#busy").waitFor({ state: "hidden" });
    await settle();
    await page.locator("#compass-0").evaluate(el => el.click());
    await settle();
    const indicator = page.locator("#compass-0 .cmp-dir");
    const wedges = () => indicator.locator(".cmp-sectors path").evaluateAll(paths => paths.map(path => ({
      color: path.getAttribute("fill"), path: path.getAttribute("d"),
    })));
    const phase = async () => Number(/rotate\(([-\d.]+)\)/.exec(await indicator.locator(".cmp-sectors").getAttribute("transform"))?.[1]);
    const before = await wedges();
    assert.equal(before.length, count, `${id} has ${count} color sectors`);
    assert.equal(await indicator.locator(".cmp-sector-clip > .cmp-sectors").count(), 1, `${id} clips rotating sectors to a stationary outline`);
    const visibleColors = async colors => page.evaluate(async ({ png, colors }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
      const rgb = colors.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
      return rgb.map(color => {
        let hits = 0;
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i + 3] > 200 && color.reduce((d, c, j) => d + Math.abs(c - pixels[i + j]), 0) < 75) hits++;
        return hits;
      });
    }, { png: (await indicator.screenshot()).toString("base64"), colors });
    const visible = await visibleColors(before.map(wedge => wedge.color));
    assert.ok(visible.every(hits => hits >= 4), `${id} renders every color in the indicator (${visible.join(", ")} pixels)`);
    for (const wedge of before) {
      const m = /^M0,0 L(-?[\d.]+),(-?[\d.]+) A40,40 0 0 1 (-?[\d.]+),(-?[\d.]+) Z$/.exec(wedge.path);
      assert.ok(m, `${id} sector has a circular edge`);
      const direction = (x, y) => Math.atan2(Number(x), -Number(y));
      const span = (direction(m[3], m[4]) - direction(m[1], m[2]) + 2 * Math.PI) % (2 * Math.PI);
      assert.ok(Math.abs(span * 180 / Math.PI - 360 / count) < 0.1, `${id} sector spans ${360 / count}°`);
    }
    const first = await phase();
    assert.ok(Number.isFinite(first), `${id} has a piece angle`);
    await play(turn);
    assert.deepEqual(await wedges(), before, `${id} keeps the color order as the piece turns`);
    const last = await phase();
    const change = Math.abs(((last - first + 540) % 360) - 180);
    assert.ok(Math.abs(change - degrees) < 5, `${id} indicator turns about ${degrees}° with its piece (${change.toFixed(1)}°)`);
    if (id === "pyraminx") {
      await page.locator("#compass-0").evaluate(el => el.click());
      await settle();
      assert.equal(await indicator.locator(".cmp-arrow").evaluate(el => getComputedStyle(el).display), "none");
      const headOn = await visibleColors(before.map(wedge => wedge.color));
      assert.ok(headOn.every(hits => hits >= 4), `the head-on point still shows all three colors (${headOn.join(", ")} pixels)`);
    }
  }
}, { context: { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 } });

labTest("edge labels: two-color sectors stay stable across vertical and a view loop", async ({ page, probe, settle }) => {
  for (const [puzzle, index] of [["axis", 2], ["twist", 0]]) {
    if (puzzle !== "axis") {
      await page.selectOption("#puzzle-picker", puzzle);
      await page.locator("#busy").waitFor({ state: "hidden" });
      await settle();
    }
    const phases = [];
    for (const degrees of [-6, -4, -2, -1, 0, 1, 2, 4, 6]) {
      const angle = degrees * Math.PI / 180;
      const s = Math.sin(angle / 2), c = Math.cos(angle / 2);
      const view = index === 2 ? [s, 0, 0, c]
        : [s * Math.SQRT1_2, -s * Math.SQRT1_2, c * Math.SQRT1_2, c * Math.SQRT1_2];
      await probe("setView", view);
      const phase = Number(/rotate\(([-\d.]+)\)/.exec(await page.locator(`#compass-${index} .cmp-sectors`).getAttribute("transform"))?.[1]);
      assert.ok(Number.isFinite(phase), `${puzzle} center has a two-color sector angle`);
      phases.push(phase);
    }
    const shifts = phases.slice(1).map((phase, i) => Math.abs(((phase - phases[i] + 540) % 360) - 180));
    assert.ok(shifts.every(shift => shift < 30), `${puzzle} center halves stay continuous across vertical (${phases.join(", ")}°)`);
    const start = await probe("view"), first = phases.at(-1);
    for (let step = 1; step <= 24; step++) {
      const angle = Math.PI * step / 12, s = Math.sin(angle / 2), c = Math.cos(angle / 2);
      const [x, y, z, w] = start;
      await probe("setView", [c * x - s * y, c * y + s * x, c * z + s * w, c * w - s * z]);
    }
    const last = Number(/rotate\(([-\d.]+)\)/.exec(await page.locator(`#compass-${index} .cmp-sectors`).getAttribute("transform"))?.[1]);
    assert.ok(Math.abs(((last - first + 540) % 360) - 180) < 3, `${puzzle} center returns to the same angle after a view loop`);
  }
}, { puzzle: "axis" });

labTest("edge labels: point sectors match sticker directions after a closed view loop", async ({ page, probe, settle }) => {
  const debug = { lab: "x-cube debug 1", base: "P2:WPJX EZWT NIUN J", turns: "", cursor: 0,
    current: "P2:WPJX EZWT NIUN J", view: [0.54063, 0.70456, -0.06, -0.45577], zoom: 1 };
  await probe("restoreDebug", JSON.stringify(debug));
  await settle();
  const state = decodeState(debug.base, PYRAMINX);
  const css = color => `#${COLORS[color].screen.toString(16).padStart(6, "0")}`;
  const rotate = (v, q) => {
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const t = cross(q, v).map(x => 2 * x);
    const c = cross(q, t);
    return v.map((x, i) => x + q[3] * t[i] + c[i]);
  };
  const phase = async index => Number(/rotate\(([-\d.]+)\)/.exec(await page.locator(`#compass-${index} .cmp-sectors`).getAttribute("transform"))?.[1]);
  const delta = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const expected = async index => {
    const piece = PYRAMINX.pieces[state.occ[index]];
    const fills = await page.locator(`#compass-${index} .cmp-sectors path`).evaluateAll(paths => paths.map(p => p.getAttribute("fill")));
    const directions = fills.map(fill => {
      const color = PYRAMINX.colors.find(c => css(c) === fill);
      const normal = piece.faces.find(face => face.sticker?.color === color)?.normal;
      assert.ok(normal, `point ${index} has a ${color} sticker`);
      return rotate(matVec(ROTATIONS[state.ori[index]], normal), debug.view);
    });
    const aligned = directions.map(([x, y], i) => {
      const angle = 2 * Math.PI * i / directions.length;
      return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
    });
    return Math.atan2(aligned.reduce((sum, [x]) => sum + x, 0), aligned.reduce((sum, [, y]) => sum + y, 0)) * 180 / Math.PI;
  };
  const initial = await Promise.all([0, 1, 2, 3].map(phase));
  assert.ok(delta(initial[0], 0) < 5, `Up puts green behind, red left, and blue right (${initial[0]}°)`);
  assert.ok(delta(initial[1], 180) < 5, `Back puts yellow below, red left, and blue right (${initial[1]}°)`);
  for (const index of [0, 1, 2, 3]) {
    const wanted = await expected(index);
    assert.ok(delta(initial[index], wanted) < 3,
      `point ${index} sector faces its sticker in the supplied view (${initial[index]}° versus ${wanted.toFixed(1)}°)`);
  }
  // A full circle of screen-space view rotations returns to the same physical view.
  const mul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  for (let step = 1; step <= 24; step++) {
    const angle = Math.PI * step / 12;
    await probe("setView", mul([0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], debug.view));
  }
  for (const index of [0, 1, 2, 3]) {
    assert.ok(delta(await phase(index), initial[index]) < 3, `point ${index} returns to the same sector angle`);
    assert.ok(delta(await phase(index), await expected(index)) < 3, `point ${index} still faces its sticker`);
  }
}, { puzzle: "pyraminx" });

labTest("edge labels: a point's color sectors follow a tip during its turn", async ({ page, probe, settle }) => {
  const phase = async () => Number(/rotate\(([-\d.]+)\)/.exec(await page.locator("#compass-0 .cmp-sectors").getAttribute("transform"))?.[1]);
  const shift = (a, b) => Math.abs(((b - a + 540) % 360) - 180);
  await page.locator("#compass-0").evaluate(el => el.click());
  await settle();
  const before = await phase();
  await page.$eval("#speed", el => { el.value = "0"; el.dispatchEvent(new Event("input")); });
  await page.evaluate(() => document.querySelector('[data-move="u"]').click());
  await page.waitForFunction(() => { const t = window.xcubeProbe.turning(); return t.done > 0.35 && t.done < 0.65; }, null, { timeout: 15000 });
  const middle = await phase();
  assert.ok(shift(before, middle) > 25 && shift(before, middle) < 95, `the sectors turn partway with the tip (${shift(before, middle).toFixed(1)}°)`);
  await settle();
  assert.ok(Math.abs(shift(before, await phase()) - 120) < 2, "the sectors finish the tip's 120° turn");
}, { puzzle: "pyraminx", motion: true, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("edge labels: rotating color slices stay inside their arrow", async ({ page, play, settle }) => {
  for (const [puzzle, index, turn] of [["axis", 1, "L"], ["pyraminx", 2, "l"]]) {
    await page.selectOption("#puzzle-picker", puzzle);
    await page.locator("#busy").waitFor({ state: "hidden" });
    await settle();
    await play(turn);
    await page.locator("#scene").scrollIntoViewIfNeeded();
    await settle();
    await page.waitForTimeout(700); // the word unfolds and the pill settles at the edge
    const icon = page.locator(`#compass-${index} .cmp-dir`);
    const shape = await icon.evaluate(svg => {
      const arrow = svg.querySelector(".cmp-arrow");
      const clip = svg.querySelector(".cmp-clip-arrow");
      const sectors = svg.querySelector(".cmp-sectors");
      return {
        arrow: arrow.getAttribute("d"), clip: clip.getAttribute("d"),
        clipOnParent: sectors.parentElement.getAttribute("clip-path"),
        parentTransform: sectors.parentElement.getAttribute("transform"),
        discHidden: getComputedStyle(svg.querySelector(".cmp-clip-disc")).display === "none",
        colors: [...sectors.querySelectorAll("path")].map(path => path.getAttribute("fill")),
      };
    });
    assert.equal(shape.arrow, shape.clip, `${puzzle} colors use the visible arrow's exact outline`);
    assert.match(shape.clipOnParent, /^url\(#compass-shape-/);
    assert.equal(shape.parentTransform, null, `${puzzle} clipping does not rotate with the colors`);
    assert.ok(shape.discHidden, `${puzzle} does not draw a second shape under the arrow`);
    await icon.evaluate(svg => {
      document.getElementById("test-sector-icon")?.remove();
      const copy = svg.cloneNode(true);
      copy.id = "test-sector-icon";
      copy.querySelector("clipPath").id = "test-sector-clip";
      copy.querySelector(".cmp-sector-clip").setAttribute("clip-path", "url(#test-sector-clip)");
      Object.assign(copy.style, { position: "fixed", left: "0", top: "0", width: "96px", height: "96px",
        backgroundColor: "#202020", opacity: "1", zIndex: "99999" });
      document.body.append(copy);
    });
    const png = (await page.locator("#test-sector-icon").screenshot()).toString("base64");
    const { colored, outside } = await page.evaluate(async ({ png, colors, outline }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
      const shape = new Path2D(outline);
      const rgb = colors.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
      let colored = 0, outside = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 200 || !rgb.some(color => color.reduce((d, c, j) => d + Math.abs(c - pixels[i + j]), 0) < 55)) continue;
        colored++;
        const x = (((i / 4) % image.width + 0.5) / image.width) * 26 - 13;
        const y = ((Math.floor(i / 4 / image.width) + 0.5) / image.height) * 26 - 13;
        if (![[-1, 0], [0, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => ctx.isPointInPath(shape, x + dx, y + dy))) outside++;
      }
      return { colored, outside };
    }, { png, colors: shape.colors, outline: shape.arrow });
    assert.ok(colored > 8, `${puzzle} renders its color slices (${colored} colored pixels)`);
    assert.equal(outside, 0, `${puzzle} paints no color outside its arrow (${outside} pixels)`);
  }
}, { context: { viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 3 } });

labTest("pyraminx pills: points and faces show distinct names and open their axes", async ({ page, probe, settle, play }) => {
  await settle();
  const pills = page.locator(".compass .cmp");
  assert.equal(await pills.count(), 8);
  assert.deepEqual(await pills.locator(".cmp-key").allTextContents(), ["U", "B", "L", "R"]);
  assert.deepEqual(await pills.locator(".cmp-word").allTextContents(), ["Up", "Back", "Left", "Right"]);
  await waitForCompassWords(page, true);
  assert.equal(await pills.locator(".cmp-dir clipPath[id^='compass-shape-']").count(), 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(await pills.nth(i).locator("svg").count(), 1, "one graphical indicator beside the point name");
    assert.equal(await pills.nth(i).locator(".cmp-sector-clip > .cmp-sectors").count(), 1);
    assert.equal(await pills.nth(i).locator(".cmp-clip-arrow").count(), 1);
    const actual = await pills.nth(i).locator(".cmp-dir .cmp-sectors path").evaluateAll(paths => paths.map(path => path.getAttribute("fill")).sort());
    const expected = PYRAMINX.colors.filter((_, j) => j !== i).map(color => `#${COLORS[color].screen.toString(16).padStart(6, "0")}`).sort();
    assert.deepEqual(actual, expected);
  }
  assert.deepEqual(await pills.evaluateAll(els => els.slice(4).map(el => el.getAttribute("aria-label"))),
    ["Look at the yellow face", "Look at the green face", "Look at the red face", "Look at the blue face"]);
  assert.deepEqual(await page.locator("#views button").allTextContents(), ["Home", "Yellow", "Green", "Red", "Blue"]);
  const measureBounds = () => pills.evaluateAll(els => {
    const scene = document.getElementById("scene").getBoundingClientRect();
    const boxes = els.map(el => el.getBoundingClientRect());
    const controls = [...document.querySelectorAll(".stage > .corner:not([hidden])")].map(el => el.getBoundingClientRect());
    const clear = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    return {inside: boxes.every(b => b.left >= scene.left && b.right <= scene.right && b.top >= scene.top && b.bottom <= scene.bottom),
      separate: boxes.every((b, i) => boxes.slice(i + 1).every(other => clear(b, other)) && controls.every(other => clear(b, other))),
      width: document.documentElement.scrollWidth <= document.documentElement.clientWidth};
  });
  assert.deepEqual(await measureBounds(), {inside: true, separate: true, width: true});
  await zoomGesture(page, [[-20, 0], [20, 0]], [[0, -40], [0, 40]]);
  await settle();
  const zoom = await probe("viewZoom");
  assert.ok(zoom > 1);
  assert.deepEqual(await measureBounds(), {inside: true, separate: true, width: true});
  for (let i = 0; i < 4; i++) {
    await pills.nth(i + 4).evaluate(el => el.click()); await settle();
    assert.ok(Math.abs((await probe("viewZoom")) - zoom) < 0.02);
    const fromPill = await probe("view");
    await page.locator("#views button").nth(i + 1).evaluate(el => el.click()); await settle();
    assert.equal(moved(fromPill, await probe("view")), false);
  }
  for (let i = 0; i < 4; i++) {
    await pills.nth(i).evaluate(el => el.click()); await settle();
    assert.ok(Math.abs((await probe("viewZoom")) - zoom) < 0.02);
    const [x, y, z, w] = await probe("view");
    const direction = PYRAMINX.edgeLabels[i].direction.map(v => v / Math.sqrt(3));
    const t = [2 * (y * direction[2] - z * direction[1]), 2 * (z * direction[0] - x * direction[2]), 2 * (x * direction[1] - y * direction[0])];
    const facing = direction[2] + w * t[2] + x * t[1] - y * t[0];
    assert.ok(facing > 0.99, `point ${i} faces the viewer (${facing})`);
  }
  await play("Uv");
  const rotated = State.solved(PYRAMINX);
  applyTurns(rotated, parseAlg("Uv", PYRAMINX));
  const faceNames = PYRAMINX.landmarkDirs.map((_, i) => {
    const name = COLOR_NAME[PYRAMINX.landmark(rotated, i).colors[0]];
    return name[0].toUpperCase() + name.slice(1);
  });
  assert.deepEqual(await page.locator("#views button").allTextContents(), ["Home", ...faceNames]);
  assert.deepEqual(await pills.evaluateAll(els => els.slice(4).map(el => el.getAttribute("aria-label"))),
    faceNames.map(name => `Look at the ${name.toLowerCase()} face`));
  await play("z2");
  assert.deepEqual(await pills.locator(".cmp-key").allTextContents(), ["D", "B", "R", "L"]);
  assert.deepEqual(await pills.locator(".cmp-word").allTextContents(), ["Down", "Back", "Right", "Left"]);
  assert.deepEqual(await page.locator("#views button").allTextContents(), ["Home", ...faceNames]);
  await page.click('[data-tab="flat"]');
  assert.deepEqual((await page.locator("#net .netlabel").allTextContents()).sort(), ["Blue", "Green", "Red", "Yellow"]);
}, { puzzle: "pyraminx", context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("pyraminx pills: point views keep the held top above each point", async ({ page, probe, play, settle }) => {
  const screenY = (q, v) => {
    const [x, y, z, w] = q;
    const [vx, vy, vz] = v;
    const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
    return vy + w * ty + z * tx - x * tz;
  };
  for (const over of [false, true]) {
    if (over) await play("z2");
    for (let i = 0; i < 4; i++) {
      await page.locator(`#compass-${i}`).evaluate(el => el.click());
      await settle();
      const top = over
        ? i === 0 ? PYRAMINX.edgeLabels[1].direction : PYRAMINX.landmarkDirs[0]
        : i === 0 ? PYRAMINX.landmarkDirs[1] : PYRAMINX.edgeLabels[0].direction;
      assert.ok(screenY(await probe("view"), top) > 0.5, `${over ? "point down" : "point up"}: ${PYRAMINX.edgeLabels[i].letter} has its held top above it`);
    }
  }
}, { puzzle: "pyraminx", context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

/** Wait for the final width and the draw that places the labels at that width. */
async function waitForCompassWords(page, spelled) {
  await page.waitForFunction((spelled) => {
    const compass = document.querySelector(".compass");
    if (compass.classList.contains("spelled") !== spelled) return false;
    return [...compass.querySelectorAll(".cmp-rest")].every((rest) => {
      const width = rest.getBoundingClientRect().width;
      return (spelled ? width > 5 : width < 1) && rest.getAnimations().every((animation) => animation.playState === "finished");
    });
  }, spelled, { timeout: 8000 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

labTest("edge labels: spelled out once the view rests, back to letters only at a touch on the puzzle, the letter bolder", async ({ page, check, settle }) => {
  // Each shown label: its text, how wide the rest of the word is drawn, its layout, and the letter's weight against the rest's.
  const labels = () =>
    page.$$eval(".cmp", (els) =>
      els
        .filter((e) => Number(getComputedStyle(e).opacity) > 0.05)
        .map((e) => {
          const key = e.querySelector(".cmp-key"), rest = e.querySelector(".cmp-rest");
          return { text: e.textContent, rest: rest.getBoundingClientRect().width, column: getComputedStyle(e).flexDirection === "column", keyWeight: Number(getComputedStyle(key).fontWeight), restWeight: Number(getComputedStyle(rest).fontWeight), keyColor: getComputedStyle(key).color, restColor: getComputedStyle(rest).color };
        }),
    );
  const scene = page.locator("#scene");
  const waitForLetters = () => page.waitForFunction(() => {
    const rests = document.querySelectorAll(".cmp-rest");
    return rests.length > 0 && [...rests].every((rest) => rest.getBoundingClientRect().width < 1);
  }, null, { timeout: 5000 });
  await page.click('[data-view="home"]');
  await settle();
  await scene.click();
  await waitForLetters();
  const busy = await labels();
  check(busy.every((l) => l.rest < 1), `right after a tap the labels are letters (${busy.map((l) => l.text[0])})`);
  await waitForCompassWords(page, true);
  const rested = await labels();
  check(rested.length >= 3 && rested.every((l) => ["Right", "Left", "Up", "Down", "Front", "Back"].includes(l.text) && l.rest > 5), `after a rest they spell out their faces (${rested.map((l) => `${l.text} ${Math.round(l.rest)}px`)})`);
  check(rested.every((l) => l.keyWeight > l.restWeight && l.keyColor !== l.restColor), `the first letter, the turn's letter, is bolder and darker than the rest (${JSON.stringify(rested[0])})`);
  // From Home, Right and Left sit on the sides of the view, the word under the arrow; Up and Down on the top and bottom, beside it.
  const by = Object.fromEntries(rested.map((l) => [l.text, l.column]));
  check(by.Right === true && by.Up === false, `on the left and right edges the word is under the arrow, on the top and bottom beside it (${JSON.stringify(by)})`);
  const inside = await page.evaluate(() => {
    const r = document.getElementById("scene").getBoundingClientRect();
    return [...document.querySelectorAll(".cmp")].filter((e) => Number(getComputedStyle(e).opacity) > 0.05).every((e) => { const b = e.getBoundingClientRect(); return b.left >= r.left - 1 && b.right <= r.right + 1; });
  });
  check(inside, "the spelled-out labels stay inside the view");
  // Turns played and taps elsewhere on the page leave the words spelled out.
  await page.fill("#alg", "R U");
  await page.click("#load");
  await page.click("#last");
  await settle();
  await page.click('[data-view="home"]');
  await settle();
  const stayed = await labels();
  check(stayed.length >= 3 && stayed.every((l) => l.rest > 5), `turns played and taps off the puzzle leave the words (${stayed.map((l) => l.text)})`);
  // Capture the CSS transition even if WebKit draws its first frame late.
  const compass = page.locator(".compass");
  await compass.evaluate((el) => {
    el.addEventListener("transitionrun", (e) => {
      if (e.propertyName === "max-width" && !el.classList.contains("spelled")) el.dataset.foldStarted = "true";
    });
  });
  await scene.click();
  await waitForLetters();
  check(await compass.getAttribute("data-fold-started") === "true", "the word folds back gradually");
  const again = await labels();
  check(again.every((l) => l.rest < 1), `a touch brings back the letters (${again.map((l) => Math.round(l.rest))})`);
});

// ---- Shuffle, playback and the hold line.

labTest("shuffle: plays 30 legal turns, and the result becomes the new start", async ({ page, check, settle, startFresh }) => {
  await page.click("#shuffle");
  const during = await page.evaluate(() => ({ list: document.getElementById("history").textContent, toks: document.querySelectorAll("#history .tok").length, solve: document.getElementById("next-step").disabled }));
  check(during.solve, "while the shuffle plays, Start solving is grayed out (a step loaded then would cut the shuffle short)");
  check(during.list === "Shuffling…" && during.toks === 0, `while the shuffle plays, the turn list doesn't show its turns ("${during.list}")`);
  await page.waitForFunction(() => /^Shuffled/.test(document.getElementById("message")?.textContent ?? ""), null, { timeout: 60000 });
  await settle();
  const shuffled = await page.evaluate(() => ({ msg: document.getElementById("message").textContent, state: window.xcubeProbe.state(), turns: window.xcubeProbe.turns() }));
  check(shuffled.msg === "Shuffled.", `the message doesn't give the turns away ("${shuffled.msg}")`);
  const scramble = await page.evaluate(() => window.xcubeProbe.shuffleTurns());
  await startFresh();
  // The replay checks only where the turns end, so it plays them at the fastest speed.
  await page.$eval("#speed", (el) => {
    el.value = "100";
    el.dispatchEvent(new Event("input"));
  });
  await page.fill("#alg", scramble);
  await page.click("#load");
  await page.click("#last");
  await page.waitForFunction(() => document.getElementById("last")?.textContent === "▶", null, { timeout: 60000 });
  await settle();
  const replay = await page.evaluate(() => ({ state: window.xcubeProbe.state(), count: window.xcubeProbe.turns().split(" ").length, msg: document.getElementById("message").textContent }));
  check(scramble.split(" ").length === 30 && shuffled.turns === "" && replay.count === 30 && replay.state === shuffled.state, `Shuffle plays 30 legal turns and starts from the result (replayed: ${replay.count} turns, same state: ${replay.state === shuffled.state})`);
}, { motion: true });

labTest("playback: load, step forward and back, and jump to the start", async ({ page, check, probe, settle, status, counter }) => {
  await page.fill("#alg", "R U F");
  await page.click("#load");
  const loaded = { counter: await counter(), turns: await probe("turns") };
  await page.click("#fwd");
  await settle();
  const afterOne = await probe("state");
  await page.click("#fwd");
  await settle();
  await page.click("#back");
  await settle();
  const stepped = { counter: await counter(), turns: await probe("turns"), same: (await probe("state")) === afterOne };
  await page.click("#first");
  await settle();
  const atStart = { counter: await counter(), solved: (await status()).includes("Solved") };
  check(
    loaded.counter === "0/3" && loaded.turns === "" && stepped.counter === "1/3" && stepped.turns === "R" && stepped.same && atStart.counter === "0/3" && atStart.solved,
    `load, forward, back and back to the start (${loaded.counter} -> ${stepped.counter} "${stepped.turns}" -> ${atStart.counter})`,
  );
});

labTest("playback: a tap on ▶ or a turn in the list still counts when the Lab redraws between press and release", async ({ page, check, settle, counter }) => {
  // WebKit drops a click when the pressed button's text, or the list holding it, is
  // replaced before release; the planner's progress can redraw at any moment.
  await page.fill("#alg", "R U F");
  await page.click("#load");
  const tap = async (selector) => {
    const box = await page.locator(selector).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => document.getElementById("alg").dispatchEvent(new Event("input"))); // a render
    await page.mouse.up();
    await settle();
  };
  await tap("#last");
  const played = await counter();
  await tap('#history [data-jump="1"]');
  const jumped = await counter();
  check(played === "3/3" && jumped === "1/3", `▶ played to the end (${played}), and the first turn in the list went to it (${jumped})`);
});

labTest("playback: a half turn turns the way its face's quarter turn does, and back the other way", async ({ page, check, probe, settle }) => {
  // R2 is R twice: clockwise seen from the right, about -x. L2 as L, about +x. Undoing
  // one turns the other way. (The step's arrows take the same direction.)
  await page.$eval("#speed", (el) => {
    el.value = "0"; // 5 s a turn
    el.dispatchEvent(new Event("input"));
  });
  const angleOf = async (alg, button) => {
    await page.fill("#alg", alg);
    await page.click("#load");
    await page.click(button);
    await page.waitForFunction(() => window.xcubeProbe.turning().angle !== null);
    const { angle } = await probe("turning");
    await settle();
    return angle;
  };
  const r2 = await angleOf("R2", "#fwd");
  const l2 = await angleOf("L2", "#fwd");
  await page.click("#clear");
  await page.fill("#alg", "R2");
  await page.click("#load");
  await page.click("#last");
  await settle();
  await page.click("#back");
  await page.waitForFunction(() => window.xcubeProbe.turning().angle !== null);
  const back = (await probe("turning")).angle;
  const half = Math.PI;
  check(Math.abs(r2 + half) < 1e-6 && Math.abs(l2 - half) < 1e-6 && Math.abs(back - half) < 1e-6, `R2 turns about -x as R does, L2 about +x as L does, and R2 undone turns back (${[r2, l2, back].map((a) => a?.toFixed(2)).join(", ")})`);
}, { motion: true });

labTest("playback: play then stop plays no queued turn; the speed slider's range", async ({ page, check, probe, settle, counter }) => {
  const initial = await probe("speed");
  await page.fill("#alg", "R U F");
  await page.click("#load");
  // Play, then stop at once (both from inside the page, so slow frames can't separate
  // them): no queued turn may play afterward. The slowest speed gives a broken stop
  // plenty of time to show.
  await page.$eval("#speed", (el) => {
    el.value = "0"; // 5000 ms a turn
    el.dispatchEvent(new Event("input"));
  });
  const slowest = await probe("speed");
  await page.evaluate(() => {
    document.getElementById("last").click(); // play
    document.getElementById("last").click(); // the same button stops
  });
  await page.waitForTimeout(3000);
  await settle();
  const stoppedAt = await counter();
  check(stoppedAt === "0/3", `play, then stop, plays none of the queued turns (${stoppedAt})`);
  await page.$eval("#speed", (el) => {
    el.value = el.defaultValue;
    el.dispatchEvent(new Event("input"));
  });
  const usual = await probe("speed");
  const sliderWidth = await page.$eval("#speed", (el) => el.getBoundingClientRect().width);
  check(slowest === 5000 && initial === 500 && usual === initial, `the slider starts at 500 ms per turn and runs as slowly as 5000 ms (${initial}, ${usual}, ${slowest})`);
  check(sliderWidth >= 150, `the speed slider is ${Math.round(sliderWidth)} px wide`);
  // While it moves, a tip over the thumb says how long a turn takes; it fades once let go.
  const tip = () => page.$eval("#speed-tip", (el) => ({ text: el.textContent, on: el.classList.contains("on"), opacity: Number(getComputedStyle(el).opacity) }));
  const moving = await tip();
  await page.$eval("#speed", (el) => el.dispatchEvent(new Event("change")));
  // It hides after a delay and then fades: wait for the fade, not a fixed time, which a busy machine's timers outrun.
  await page.waitForFunction(() => Number(getComputedStyle(document.getElementById("speed-tip")).opacity) < 0.05, null, { timeout: 5000 }).catch(() => {});
  const after = await tip();
  await page.$eval("#speed", (el) => {
    el.value = "100";
    el.dispatchEvent(new Event("input"));
  });
  const edge = await page.$eval("#speed-tip", (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth }; });
  const fastest = await probe("speed");
  const fastestTip = await tip();
  check(fastest === 100 && fastestTip.text === "0.10 s per turn", `the fastest setting takes 100 ms per turn (${fastest}, ${fastestTip.text})`);
  check(edge.left >= 0 && edge.right <= edge.width, `at the slider's end the tip stays on the screen (${JSON.stringify(edge)})`);
  check(moving.text === "0.50 s per turn" && moving.on && !after.on && after.opacity < 0.05, `the tip shows the seconds a turn takes while it moves, and fades after (${JSON.stringify({ moving, after })})`);
}, { motion: true });

labTest("playback: ◀ plays the turns backward to the start and keeps them listed", async ({ page, check, probe, settle, status, waitForCounter }) => {
  await page.fill("#alg", "R U F");
  await page.click("#load");
  await page.click("#last");
  await waitForCounter("3/3");
  await settle();
  const playedState = await probe("state");
  await page.click("#rewind");
  const rewindLabel = await page.$eval("#rewind", (b) => b.textContent);
  await waitForCounter("0/3");
  await settle();
  const rewound = { solved: (await status()).includes("Solved"), label: await page.$eval("#rewind", (b) => b.textContent), turns: await page.$$eval("#history .tok", (els) => els.length) };
  await page.click("#last");
  await waitForCounter("3/3");
  await settle();
  check(
    rewindLabel === "■" && rewound.solved && rewound.label === "◀" && rewound.turns === 3 && (await probe("state")) === playedState,
    `◀ plays back to the start (shows ■ while playing), keeps the 3 turns, and ▶ plays them again`,
  );
}, { motion: true });

labTest("hold line: names the centers up, toward you and on your right, as they are now", async ({ page, check, hold, play, settle }) => {
  // The E slice carries the side centers around.
  const holdSolved = await hold();
  await play("E'");
  const holdAfterH = await hold();
  check(holdSolved === "Hold: white up, green front, red right" && holdAfterH === "Hold: white up, red front, blue right", `the hold line follows the centers ("${holdSolved}", then after E' "${holdAfterH}")`);
  await page.selectOption("#puzzle-picker", "cube3");
  await settle();
  check(await hold() === "Hold: white up, green front, red right", "the 3x3x3's Hold line keeps all three directions");
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  check(await hold() === "Hold: purple and white up, green and white front, green and purple right", "the Axis Cube's Hold line keeps all three directions");
});

// ---- Algorithms, the turn field, Clear and state codes.

labTest("algorithms: a known algorithm loads its position and turns, and playing them does what it says", async ({ page, check, settle, status, counter, hold, turnList, waitForCounter }) => {
  await page.click(`[data-tab="algs"]`);
  await page.click('[data-alg-load="flip-df-white-top"]');
  const baseLine = await page.$eval(".base-line", (e) => [e.scrollHeight, e.clientHeight, Math.round(e.getBoundingClientRect().height)]);
  check(baseLine[2] <= 24 && baseLine[0] <= baseLine[1] + 1, `a long start name stays on one line (${baseLine[2]} px tall)`);
  const known = { base: await page.$eval("#base-label", (e) => e.textContent), alg: await turnList(), field: await page.$eval("#alg", (e) => e.value), counter: await counter(), hold: await hold(), shape: await status() };
  await page.click("#last");
  await waitForCounter("7/7");
  await settle();
  // This one ends back in shape with the white top kept.
  const played = { shape: await status(), top: (await page.evaluate(() => window.xcubeProbe.flatFace("U").flat().filter((h) => h && h.color === "W").length)) };
  check(
    known.base === "Flipped bottom edge, white top solved" && known.alg === "R F E2 F2 E' F R'" && known.field === "" && known.counter === "0/7" && known.hold === "Hold: white up, blue front, orange right" && /Out of shape/.test(known.shape) && /X shape/.test(played.shape) && played.top === 21,
    `a known algorithm loads its position and turns, and playing them works (start "${known.base}", ${known.hold}; then ${played.top} white on top)`,
  );
});

labTest("algorithms: the Axis Cube lists the layer guide's algorithms, and Sune turns three corners in their own spots", async ({ page, check, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await page.locator('[data-tab="algs"]').click();
  const sune = page.locator("#known-list li").filter({ has: page.locator(".saved-name").filter({ hasText: /^Sune$/ }) });
  check(await sune.count() === 1 && /R U R' U R U2 R' U2/.test(await sune.textContent()) && await page.locator("#known-list .saved-name").filter({ hasText: /^Inverse Sune$/ }).count() === 1,
    "the Axis Cube's list has Sune, ending with U2, and the rest of the layer guide's algorithms");
  await sune.getByRole("button", { name: "Load" }).click();
  await settle();
  check(await page.locator("#status").getAttribute("data-solved") === "false", "Sune loads an unsolved Axis Cube practice position");
  await page.click("#last");
  await settle();
  check(await page.locator("#status").getAttribute("data-solved") === "true", "playing Sune solves the example");
});

labTest("pyraminx solve: a last-layer algorithm loads and solves its practice position", async ({ page, check, settle }) => {
  await page.selectOption("#puzzle-picker", "pyraminx");
  await settle();
  await page.locator('[data-tab="algs"]').click();
  const entry = page.locator('#known-list [data-alg-load="pyraminx-edge-flip"]');
  check(await entry.count() === 1, "the two-edge turn is listed for the Pyraminx");
  await entry.click();
  await settle();
  check(await page.locator("#status").getAttribute("data-solved") === "false", "the practice position starts unsolved");
  await page.click("#last");
  await settle();
  check(await page.locator("#status").getAttribute("data-solved") === "true", "the turns solve the practice position");
});

labTest("algorithms: one can be deleted, and the turn list saved as one and loaded back", async ({ page, check, startFresh, counter, turnList }) => {
  // Saved like saved states; on this device the list starts as the known algorithms.
  await page.click(`[data-tab="algs"]`);
  const algNames = () => page.$$eval("#known-list .saved-name", (els) => els.map((e) => e.textContent));
  const algsBefore = await algNames();
  await page.click('[data-alg-del="baum-corner"]');
  await page.click("[data-alg-del-yes]");
  const afterDelete = await algNames();
  await startFresh();
  await page.fill("#alg", "R U R' U'");
  await page.click("#load");
  const fieldAfterLoad = await page.$eval("#alg", (e) => e.value);
  await page.fill("#alg-name", "Sexy move");
  await page.click("#alg-save");
  const afterSave = await algNames();
  await resetToSolved(page);
  const mine = await page.evaluate(() => [...document.querySelectorAll("#known-list li")].find((li) => li.textContent.includes("Sexy move"))?.querySelector("[data-alg-load]")?.dataset.algLoad);
  await page.click(`[data-alg-load="${mine}"]`);
  const loadedMine = { base: await page.$eval("#base-label", (e) => e.textContent), alg: await turnList(), counter: await counter() };
  check(
    algsBefore.length === 9 && algsBefore.includes("Corner 3-cycle (Baum)") && !afterDelete.includes("Corner 3-cycle (Baum)") && afterDelete.length === 8 && fieldAfterLoad === "" && afterSave.at(-1) === "Sexy move" && loadedMine.base === "Sexy move" && loadedMine.alg === "R U R' U'" && loadedMine.counter === "0/4",
    `algorithms: delete one (${algsBefore.length} -> ${afterDelete.length}), save one ("${afterSave.at(-1)}"), and load it back ("${loadedMine.alg}", ${loadedMine.counter})`,
  );
});

labTest("turn field: Edit puts the turn list in the field, Update replaces it, Cancel keeps it", async ({ page, check, settle, counter, turnList }) => {
  // The position stays where the old and new lists agree.
  await page.fill("#alg", "R U F");
  await page.click("#load");
  await page.click("#fwd");
  await page.click("#fwd");
  await settle();
  const editIdle = await page.$eval("#alg-edit", (b) => [b.textContent, b.disabled]);
  await page.click("#alg-edit");
  const editing = { field: await page.$eval("#alg", (e) => e.value), load: await page.$eval("#load", (b) => b.textContent), edit: await page.$eval("#alg-edit", (b) => b.textContent) };
  await page.fill("#alg", "R U2 F");
  await page.click("#load");
  await settle();
  const updated = { list: await turnList(), counter: await counter(), field: await page.$eval("#alg", (e) => e.value), load: await page.$eval("#load", (b) => b.textContent) };
  const atR = await page.evaluate(() => window.xcubeProbe.turns());
  await page.click("#alg-edit");
  await page.fill("#alg", "L");
  await page.click("#alg-edit"); // Cancel
  const cancelled = { list: await turnList(), field: await page.$eval("#alg", (e) => e.value), load: await page.$eval("#load", (b) => b.textContent) };
  await page.click("#clear");
  const editEmpty = await page.$eval("#alg-edit", (b) => b.disabled);
  check(
    editIdle[0] === "Edit" && !editIdle[1] && editing.field === "R U F" && editing.load === "Update" && editing.edit === "Cancel" &&
      updated.list === "R U2 F" && updated.counter === "1/3" && atR === "R" && updated.field === "" && updated.load === "Load" &&
      cancelled.list === "R U2 F" && cancelled.field === "" && cancelled.load === "Load" && editEmpty,
    `Edit: the list goes in the field ("${editing.field}"), Update replaces it ("${updated.list}", at ${updated.counter} where the lists agree), Cancel keeps it, and Edit needs turns`,
  );
});

labTest("clear: empties the turn list, and the position shown becomes the start", async ({ page, check, probe, counter, play }) => {
  await play("R U");
  const ruState = await probe("state");
  await page.click("#clear");
  const cleared = { counter: await counter(), state: await probe("state"), msg: await page.$eval("#message", (m) => m.textContent) };
  check(cleared.counter === "0/0" && cleared.state === ruState && /^Turns cleared/.test(cleared.msg) && (await page.$eval("#clear", (b) => b.textContent)) === "Start from here", `Clear empties the turn list and keeps the position shown as the start (${cleared.counter})`);
});

labTest("state codes: one field shows the current position's code and takes a code to import as the start", async ({ page, check, probe, startFresh, counter, play, sweep3d }) => {
  await play("R U");
  const ruState = await probe("state");
  await page.locator("summary", { hasText: "State code" }).click(); // the codes sit in a closed disclosure
  const shown = await page.$eval("#code", (t) => t.value);
  check(shown === ruState, "the state code shown is the current position's");
  check(/^X2:[A-Z]{4}( [A-Z]{4}){10}$/.test(shown) && (await page.$eval("#code-note", (n) => n.textContent === "")), `the code is X2: and 44 letters in groups of 4, with no note (${shown})`);
  const fit = await page.$eval("#code-readout", (r) => ({ text: r.textContent, fits: r.scrollWidth <= r.clientWidth + 1, px: parseFloat(getComputedStyle(r).fontSize), sw: r.scrollWidth, cw: r.clientWidth }));
  check(fit.text === shown && fit.fits && fit.px >= 8, `the code shows whole on one line at phone width (${fit.px.toFixed(1)}px, ${fit.sw} of ${fit.cw} px)`);
  await page.click("#copy-code");
  // Copying is asynchronous (the clipboard may ask for permission); wait for its message.
  const copyMsg = await page
    .waitForFunction(() => /State code copied|Select and copy the code/.test(document.getElementById("message").textContent), null, { timeout: 10000 })
    .then(() => page.$eval("#message", (m) => m.textContent))
    .catch(() => page.$eval("#message", (m) => m.textContent));
  check(/State code copied|Select and copy the code/.test(copyMsg), `Copy confirms, or asks to copy by hand where the clipboard is not allowed ("${copyMsg}")`);
  await startFresh();
  await page.fill("#code", "  " + ruState + "\n");
  await page.click("#import");
  const imported = { state: await probe("state"), msg: await page.$eval("#message", (m) => m.textContent), counter: await counter() };
  check(imported.state === ruState && imported.msg === "Imported." && imported.counter === "0/0", `importing a state code makes it the start (${imported.msg})`);
  await page.fill("#code", "X1:not a code");
  await page.keyboard.press("Enter");
  const refused = { state: await probe("state"), off: await page.$eval("#import", (b) => b.disabled), bad: await page.$eval("#code", (t) => t.classList.contains("invalid")) };
  check(refused.state === ruState && refused.off && refused.bad, "a malformed code is outlined, can't be loaded, and changes nothing");
  check((await page.$eval("#code", (t) => t.value)) === "X1:not a code", "a refused code stays in the field to be fixed");
  await page.click("#copy-code");
  check((await page.$eval("#code", (t) => t.value)) === ruState, "Copy puts this position's code back in the field");
  await startFresh();
  await page.fill("#code", ruState.toLowerCase().replace(/ /g, "-"));
  await page.click("#import");
  check((await probe("state")) === ruState, "a code typed in lower case with dashes imports the same position");
  const typo = ruState.slice(0, 3) + (ruState[3] === "A" ? "B" : "A") + ruState.slice(4);
  await page.fill("#code", typo);
  const typoOff = await page.$eval("#import", (b) => b.disabled);
  check((await probe("state")) === ruState && typoOff, "a code with a typo can't be loaded and changes nothing");
  await page.fill("#code", ruState.slice(3));
  const bare = await page.evaluate(() => {
    const note = document.getElementById("code-note");
    return { off: document.getElementById("import").disabled, note: note.textContent, fits: note.scrollWidth <= note.clientWidth };
  });
  check(bare.off && /^Start the code with its puzzle: X2: C2: A2: P2:/.test(bare.note) && bare.fits, `a code without its puzzle's letters can't be loaded, and the note says why (${JSON.stringify(bare)})`);
  // A position turns can't reach (solved, with the right extension center turned a quarter
  // by hand) has no letter code: it keeps its X1 code, with a note saying why.
  const turnedCenter =
    "X1:AaBaCaDaEaFaGaHaIa......JaKaLaMaNaOaPaQaRaSaTaUaVaWaXa............YaZaaabacadaeafagahaiajakala............manaoapaqarasatauavawaxayaza0a......1a2a3a4a5b6a7a8a9a";
  await page.fill("#code", turnedCenter);
  await page.click("#import");
  const kept = { code: await page.$eval("#code", (t) => t.value), note: await page.$eval("#code-note", (n) => n.textContent + " (" + n.title + ")") };
  check(kept.code === turnedCenter && /extension center is turned/.test(kept.note), `a position turns can't reach keeps its X1 code, with a note ("${kept.note}")`);
  await page.fill("#code", ruState);
  await page.click("#import");
  const sw = await sweep3d();
  check(sw.wrong.length === 0, `the imported position is drawn as the model has it${sw.wrong.length ? ": " + sw.wrong.slice(0, 3).join("; ") : ""}`);
});

labTest("state codes: a saved position or algorithm whose code can't be read is still listed, and Load says why", async ({ page, check, probe }) => {
  const code = "VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS"; // no puzzle named
  await page.evaluate((code) => {
    const entry = { code, note: "", savedAt: 1, source: "page" };
    localStorage.setItem("xcube-lab-saved", JSON.stringify([{ id: "old-state", name: "Old position", ...entry }]));
    localStorage.setItem("xcube-lab-algorithms", JSON.stringify([{ id: "old-alg", name: "Old algorithm", alg: "R U", ...entry }]));
  }, code);
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  const before = await probe("state");
  for (const button of ['[data-load="old-state"]', '[data-alg-load="old-alg"]']) {
    await page.waitForSelector(button, { state: "attached" });
    await page.$eval(button, (b) => b.click());
    const msg = await page.$eval("#message", (m) => m.textContent);
    check(/a state code starts with its puzzle, one of X2: C2: A2: P2:/.test(msg) && (await probe("state")) === before, `${button} changes nothing and says why ("${msg}")`);
  }
}, { url: hostedUrl });

labTest("state codes: tapping in empties the field; bad text is marked and can't load; turning replaces typed text; ✕ clears", async ({ page, check, probe, play }) => {
  await page.locator("summary", { hasText: "State code" }).click();
  const current = await probe("state");
  const look = () =>
    page.evaluate(() => ({
      value: document.getElementById("code").value,
      invalid: document.getElementById("code").classList.contains("invalid"),
      loadOff: document.getElementById("import").disabled,
      showing: document.getElementById("code-field").classList.contains("showing"),
    }));
  const shown = await look();
  check(shown.value === current && shown.showing && shown.loadOff, `the field shows this position's code, and Load is off (${JSON.stringify(shown)})`);
  await page.click("#code");
  const tapped = await look();
  check(tapped.value === "" && !tapped.showing && tapped.loadOff, `tapping in empties the field for a code (${JSON.stringify(tapped)})`);
  await page.keyboard.type("ABCD");
  const bad = await look();
  check(bad.invalid && bad.loadOff, `text that isn't a code is outlined and Load is off (${JSON.stringify(bad)})`);
  await page.click("#code-clear");
  const cleared = await look();
  check(cleared.value === current && cleared.showing && !cleared.invalid, `the field's ✕ puts this position's code back (${JSON.stringify(cleared)})`);
  // Typed text, then a turn: the text is replaced by the new position's code, and the page says so.
  await page.fill("#code", "ABCD");
  await page.locator("#scene").scrollIntoViewIfNeeded();
  await play("R");
  const moved = { ...(await look()), state: await probe("state"), msg: await page.$eval("#message", (m) => m.textContent), flash: await page.$eval("#code-field", (f) => f.classList.contains("replaced")) };
  check(moved.value === moved.state && moved.value !== current && moved.flash && /replaced/.test(moved.msg), `turning replaces typed text with the new code, flashes the field and says so ("${moved.msg}")`);
  // The other text fields' ✕ empties them.
  await page.fill("#alg", "R U");
  const algX = await page.isVisible("#alg + .field-clear");
  await page.click("#alg + .field-clear");
  check(algX && (await page.$eval("#alg", (i) => i.value)) === "" && !(await page.isVisible("#alg + .field-clear")), "the turn field's ✕ shows with text and empties it");
});

for (const [width, height] of [[440, 748], [390, 844]]) {
  labTest(`layout: the Display switches fit in one column at ${width} × ${height}`, async ({ page, check }) => {
    await page.click("#render-btn");
    const layout = await page.evaluate(() => {
      const panel = document.getElementById("render-pop");
      const box = panel.getBoundingClientRect();
      const view = document.getElementById("scene").getBoundingClientRect();
      const labels = [...panel.querySelectorAll(":scope > label")];
      const rows = labels.map((label) => label.getBoundingClientRect());
      return {
        fits: box.top >= view.top && box.bottom <= view.bottom && box.left >= view.left && box.right <= view.right,
        switches: labels.map((label) => label.htmlFor).join(" "),
        oneColumn: rows.every((row, i) => row.left === rows[0].left && (i === 0 || row.top >= rows[i - 1].bottom)),
        reachable: rows.every((row, i) => document.elementFromPoint(row.x + row.width / 2, row.y + row.height / 2)?.closest("label") === labels[i]),
      };
    });
    check(layout.fits, "the full Display panel, with Appearance, stays inside the 3D view");
    check(layout.switches === "glow shade shadows gloss bump-map local-reflections" && layout.oneColumn && layout.reachable,
      `all six switches are reachable and stacked in one column (${layout.switches})`);
  }, { url: hostedUrl, context: { ...labContext(), viewport: { width, height } }, expand: false });
}

// ---- Volume shading.

labTest("shading: a paused turn shades obstructed plastic more than exposed plastic", async ({ page, check, probe, flip }) => {
  // The reported Pyraminx position and view, with U part-way through its turn.
  await probe("restoreDebug", JSON.stringify({
    lab: "x-cube debug 1", base: "P2:WPJX EZWT NIUN J", turns: "U", cursor: 1,
    view: [0.17554, 0.12929, -0.16332, -0.96218], zoom: 2.5055227300286766,
    pausedTurn: { current: { before: "P1:AaBaCaDaEaFaGaHaIaJaKaLaMaNa", turn: "U", forward: true, complement: false, progress: 0.45 }, queue: [], playing: false, playingBack: false },
  }));
  const surfaces = await page.evaluate(() => {
    const r = document.getElementById("scene").getBoundingClientRect();
    return [[74, 96], [140, 70]].map(([x, y]) => window.xcubeProbe.at3d(r.left + (x + .5) * r.width / 192, r.top + (y + .5) * r.height / 192));
  });
  const shaded = await probe("drawnLight", false);
  await flip("shade", false);
  const plain = await probe("drawnLight", false);
  const mean = (frame, x, y) => {
    let sum = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sum += frame[(191 - y - dy) * 192 + x + dx];
    return sum / 75;
  };
  const gap = mean(shaded, 74, 96), open = mean(shaded, 140, 70);
  check(surfaces.every(surface => surface?.plastic), "both samples are on the puzzle's plastic");
  // The Pyraminx's short shading reach darkens narrow seams most and this wider recess less.
  check(mean(plain, 74, 96) - gap > 5,
    `the recessed plastic darkens when neighboring pieces block the room (${mean(plain, 74, 96).toFixed(1)} → ${gap.toFixed(1)})`);
  check(open > 40 && Math.abs(mean(plain, 140, 70) - open) < 3,
    `the exposed plastic stays bright (${mean(plain, 140, 70).toFixed(1)} → ${open.toFixed(1)})`);
}, { url: hostedUrl, motion: true, context: { ...labContext(), viewport: { width: 440, height: 764 } } });

labTest("drawing: the middle of the puzzle closes a gap during a turn", async ({ page, check, probe }) => {
  await probe("restoreDebug", JSON.stringify({
    lab: "x-cube debug 1", base: "P2:WPJX EZWT NIUN J", turns: "U", cursor: 1,
    view: [0.45256398989872304, 0.5286643654309237, 0, 0.7181224295135665], zoom: 1,
    pausedTurn: { current: { before: "P1:AaBaCaDaEaFaGaHaIaJaKaLaMaNa", turn: "U", forward: true, complement: false, progress: .5 }, queue: [], playing: false, playingBack: false },
  }));
  const hit = await page.evaluate(() => {
    const [x, y] = window.xcubeProbe.screenPoint([.0072, -.0061, .2999]);
    const r = document.getElementById("scene").getBoundingClientRect();
    return { drawn: window.xcubeProbe.at3d(r.left + x, r.top + y), picked: window.xcubeProbe.pick3d(r.left + x, r.top + y) };
  });
  check(hit.drawn?.plastic, `the sightline reaches plastic, not the background (${JSON.stringify(hit)})`);
}, { url: hostedUrl, motion: true, context: { ...labContext(), viewport: { width: 440, height: 764 } } });

labTest("turn list: the turns of one gesture are current together, under one outline", async ({ page, check, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  const base = JSON.parse(await probe("debugInfo"));
  await probe("restoreDebug", JSON.stringify({ ...base, turns: "R U Uv' L", turnGroups: [[1, 2]], cursor: 3 }));
  await settle();
  const list = () => page.$$eval("#history .tok", (els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { name: e.textContent, cur: e.classList.contains("cur"), left: r.left, right: r.right };
  }));
  let toks = await list();
  check(toks.map((t) => t.name).join(" ") === "R U Uv' L" && toks.filter((t) => t.cur).map((t) => t.name).join(" ") === "U Uv'",
    `after the gesture, both its turns are current (${JSON.stringify(toks)})`);
  check(Math.abs(toks[2].left - toks[1].right) < 0.5 && toks[1].left - toks[0].right > 1,
    `the gesture's turns touch, and the turns either side don't (${JSON.stringify(toks.map((t) => [t.left, t.right]))})`);
  await page.click("#back"); await settle();
  toks = await list();
  check(toks.filter((t) => t.cur).map((t) => t.name).join(" ") === "R", `a step back goes back over both, to R (${JSON.stringify(toks)})`);
  await page.click("#fwd"); await settle();
  toks = await list();
  check(toks.filter((t) => t.cur).map((t) => t.name).join(" ") === "U Uv'", `a step forward plays both again (${JSON.stringify(toks)})`);
});

labTest("drawing: the fixed interior follows whole-puzzle and complementary turns", async ({ check, probe }) => {
  const base = { lab: "x-cube debug 1", base: "P2:WPJX EZWT NIUN J", view: [0.17554, 0.12929, -0.16332, -0.96218], zoom: 1 };
  const before = "P1:AaBaCaDaEaFaGaHaIaJaKaLaMaNa";
  for (const [turns, turnGroups, turn, complement, rotates] of [
    ["U", undefined, "U", false, false],
    ["Uv", undefined, "Uv", false, true],
    ["U Uv'", [[0, 2]], "U", true, true],
  ]) {
    await probe("restoreDebug", JSON.stringify({ ...base, turns, turnGroups, cursor: complement ? 2 : 1,
      pausedTurn: { current: { before, turn, forward: true, complement, progress: .5 }, queue: [], playing: false, playingBack: false } }));
    const q = await probe("interiorPose"), angle = 2 * Math.acos(Math.min(1, Math.abs(q[3])));
    check(Math.abs(angle - (rotates ? Math.PI / 3 : 0)) < 1e-5,
      `${turns}: the interior ${rotates ? "turns with the whole puzzle" : "stays fixed"} (${angle})`);
  }
}, { url: hostedUrl, motion: true });

labTest("shading: the volume does not darken an exposed tip at its boundary", async ({ page, check, probe, flip, settle }) => {
  await page.selectOption("#puzzle-picker", PYRAMINX.id);
  await settle();
  // Two points along the same green tip sticker, away from its cut edges.
  const tip = PYRAMINX.pieces.find(piece => piece.name === "U.tip");
  const vertices = tip.faces.find(face => face.sticker?.index === 1).vertices.map(vertex => vertex.map((x, i) => x + PYRAMINX.slotPos[tip.home][i]));
  const center = vertices[0].map((_, i) => vertices.reduce((sum, vertex) => sum + vertex[i], 0) / vertices.length);
  const point = vertices.reduce((a, b) => Math.hypot(...a) > Math.hypot(...b) ? a : b);
  const points = [0, 0.82].map(t => center.map((x, i) => x * (1 - t) + point[i] * t));
  const shaded = await probe("drawnLightAt", points);
  await flip("shade", false);
  await settle();
  const plain = await probe("drawnLightAt", points);
  check(shaded.every((value, i) => plain[i] > 0 && value / plain[i] > 0.9),
    `the exposed tip stays nearly as bright with shading on (${JSON.stringify({shaded, plain})})`);
});

labTest("shading: the shadow fades across a sticker beside a taller extension", async ({ page, check, probe, flip, settle, play }) => {
  await play("R");
  await page.$eval('[data-view="top"]', (b) => b.click());
  await settle();
  const debug = JSON.parse(await probe("debugInfo"));
  await probe("restoreDebug", JSON.stringify({ ...debug, zoom: 2 }));
  await settle();

  // R puts the right-hand extension above the U center. Sample across the
  // center sticker toward that wall, then on an open sticker across the puzzle.
  const points = [-0.38, -0.19, 0, 0.19, 0.38, -2].map((x) => [x, 1.4945, 0]);
  const light = async () => (await probe("drawnLightAt", points)).map((v) => v / 3);
  const volume = await light();
  const stripe = volume.slice(0, 5);
  check(stripe.every((value, i) => i === 0 || value < stripe[i - 1]),
    `the sticker darkens steadily toward the wall (${stripe.map((v) => v.toFixed(1)).join(", ")})`);
  const approved = [284, 266, 198, 144, 121];
  check(stripe.every((value, i) => Math.abs(value - approved[i]) < 5),
    "the gradient retains the approved brightness across the sticker");

  await flip("shade", false);
  const unshaded = await light();
  check(unshaded[1] - volume[1] > 15 && Math.abs(unshaded[5] - volume[5]) < 1,
    "the shadow reaches the open half of the recessed sticker and leaves the open sticker bright");
}, { url: hostedUrl, context: { ...labContext(), viewport: { width: 440, height: 748 } } });

labTest("shading: a recessed sticker shades smoothly in the reported close-up", async ({ check, probe, settle }) => {
  const debug = {
    lab: "x-cube debug 1",
    base: "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS",
    turns: "E' M' E",
    cursor: 3,
    current: "X2:IOIT HNPV ISJE NTHG IDGS ZEFN EXJZ MNQN FQGZ GHSQ GFTR",
    view: [-0.02496, 0.99685, 0.07516, -0.00307],
    zoom: 2,
  };
  await probe("restoreDebug", JSON.stringify(debug));
  await settle();
  check(await probe("state") === debug.current, "the saved position is restored");
  const volume = await probe("drawnLight", false);

  // Patches inside the upper white sticker. Brightness is the mean of the RGB
  // channels and the 192 × 192 probe returns the bottom row first.
  const mean = (frame, left, right, top, bottom) => {
    let sum = 0;
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) sum += frame[(191 - y) * 192 + x] / 3;
    return sum / ((right - left) * (bottom - top));
  };
  const shade = mean(volume, 87, 108, 40, 71);
  check(Math.abs(shade - 130.9) < 5,
    `the recessed sticker retains its brightness (${shade.toFixed(1)})`);

  let dip = 0;
  for (let y = 56; y <= 66; y++) {
    const left = mean(volume, 85, 90, y - 1, y + 2);
    const right = mean(volume, 102, 107, y - 1, y + 2);
    const middle = mean(volume, 92, 98, y - 1, y + 2);
    dip = Math.max(dip, (left + right) / 2 - middle);
  }
  check(dip < 2, `no dark patch interrupts the gradient across the sticker (${dip.toFixed(1)} levels)`);
}, { url: hostedUrl, context: { ...labContext(), viewport: { width: 440, height: 748 } } });

// Hold a right turn part-way through to sample the exposed gap and an open sticker.
for (const [puzzle, grip, gap, open, gapBrightness] of [
  ["xcube", "Fx.R", [110, 104], [92, 46], 45.6],
  ["cube3", "FR", [86, 89], [118, 53], 26.0],
]) {
  labTest(`shading: ${puzzle} volume shading follows a turning gap`, async ({ check, probe, flip, gesture }) => {
    // Keep the measured gap brightness specific to the shading volume.
    await probe("reflectionEnabled", false);
    const at = await probe("sticker", grip, "F");
    await gesture([["pointerdown", at.x, at.y], ["pointermove", at.x, at.y - 38]], false);
    check(!(await probe("idle")), "the layer is held part-way through the turn");
    const volume = await probe("drawnLight", false);
    await flip("shade", false);
    const unshaded = await probe("drawnLight", false);
    // Average a patch in the gap and a patch on an open sticker in the same Home view.
    // The probe gives 192 rows from the bottom. Each pixel is the sum of its RGB channels.
    const mean = (frame, [x, y]) => {
      let total = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) total += frame[(191 - y - dy) * 192 + x + dx];
      return total / (25 * 3);
    };
    const shadedGap = mean(volume, gap);
    const shadedOpen = mean(volume, open);
    check(Math.abs(shadedGap - gapBrightness) < 5 && mean(unshaded, gap) - shadedGap > 5,
      `the face in the gap is shaded (${mean(unshaded, gap).toFixed(1)} → ${shadedGap.toFixed(1)})`);
    check(shadedOpen > 75 && Math.abs(shadedOpen - mean(unshaded, open)) < 3,
      `the open sticker stays bright when Shading is switched (${shadedOpen.toFixed(1)})`);
    await gesture([["pointermove", at.x, at.y], ["pointerup", at.x, at.y]]);
  }, {
    motion: true,
    url: hostedUrl,
    context: { ...labContext(), viewport: { width: 390, height: 844 } },
    puzzle,
  });
}

// ---- The effect switches, glow and shading.

const axisReflectionSeam = {
  lab: "x-cube debug 1",
  base: "A2:NKID DJIB PENZ YRJU IMTM WLXR",
  turns: "R U F",
  view: [-0.1148330338588425, -0.38637997081495534, 0.04855062800264834, 0.9138745696255896],
  zoom: 1.75,
};

labTest("tuning: fixed settings leave no lighting, reflection or step guide sliders in Debug", async ({ page, check }) => {
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  const rows = await page.$$eval("#tune-list .tune-row", (els) => els.map((e) => e.dataset.tune));
  check(rows.length > 0 && rows.every((k) => k.startsWith("debug.")), `only the Debug panel's own switches are listed (${rows.join(", ")})`);
}, { url: hostedUrl, context: { ...labContext(), viewport: { width: 440, height: 820 } } });

labTest("reflections: a tilted sticker reflects its yellow neighbor and loses the tint when the neighbor is gray", async ({ page, probe, check, settle, flip }) => {
  await probe("restoreDebug", JSON.stringify(axisReflectionSeam));
  await settle();
  const size = 160, x = 85, y = 151;
  const receiver = await page.locator("#scene").evaluate((canvas, { size, x, y }) => {
    const r = canvas.getBoundingClientRect();
    return window.xcubeProbe.at3d(r.left + (x + 0.5) * r.width / size, r.top + (y + 0.5) * r.height / size);
  }, { size, x, y });
  check(receiver?.slot === "DFR" && receiver?.color === "W", "the seam sample is on the tilted white sticker");
  const i = ((size - 1 - y) * size + x) * 4;
  const sample = async (mode, gray) => (await probe("reflectionFrame", mode, size, size, gray)).slice(i, i + 4);
  const yellow = await sample(2);
  const gray = await sample(2, ["DR", 3]);
  check(yellow[3] > 150 && yellow[0] - yellow[2] > 100 && yellow[1] - yellow[2] > 70,
    `the nearby yellow sticker supplies the reflection (${yellow.join("/")})`);
  check(gray[3] > 150 && Math.max(...gray.slice(0, 3)) - Math.min(...gray.slice(0, 3)) < 4,
    `the same reflected sticker contributes neutral gray when shown gray (${gray.join("/")})`);
  const studio = await sample(0), coat = await sample(1);
  check(coat[3] === 255 && coat[0] - coat[2] >= studio[0] - studio[2] + 34,
    `the reflected tint stands out on the rendered coat (${studio.join("/")} → ${coat.join("/")})`);

  await page.getByRole("button", { name: "Display options" }).click();
  const toggle = page.getByRole("checkbox", { name: "Bump map" });
  check(await toggle.isChecked(), "the bump map starts on");
  await toggle.uncheck();
  await settle();
  const smooth = await probe("effects");
  const smoothStudio = await sample(0), smoothCoat = await sample(1);
  check(smooth.gloss && !smooth.bumpMap, "the switch removes the bump map and keeps the glossy film");
  check(smoothCoat[0] - smoothCoat[2] > smoothStudio[0] - smoothStudio[2] + 8,
    "the same seam reflects the yellow sticker with a smooth coat");
  await flip("gloss", false);
  await flip("gloss", true);
  check(!(await probe("effects")).bumpMap, "toggling Gloss respects the bump map setting");
  await reloadFresh(page);
  await settle();
  await page.getByRole("button", { name: "Display options" }).click();
  check(!(await toggle.isChecked()), "the bump map setting is kept on this device");
  await toggle.check();
  check((await probe("effects")).bumpMap, "turning the bump map back on restores the film's crinkles");
}, { url: hostedUrl, context: { ...labContext(), viewport: { width: 440, height: 820 } } });

labTest("reflections: plastic reflects a nearby sticker while sticker Gloss is off", async ({ page, probe, check, settle, flip }) => {
  await probe("restoreDebug", JSON.stringify(axisReflectionSeam));
  await flip("gloss", false);
  await settle();
  const size = 240, x = 134, y = 213;
  const receiver = await page.locator("#scene").evaluate((canvas, { size, x, y }) => {
    const r = canvas.getBoundingClientRect();
    return window.xcubeProbe.at3d(r.left + (x + 0.5) * r.width / size, r.top + (y + 0.5) * r.height / size);
  }, { size, x, y });
  check(receiver?.plastic && receiver.slot === "DFR", "the seam sample is on the plastic next to the white sticker");
  const i = ((size - 1 - y) * size + x) * 4;
  const sample = async (mode, gray) => (await probe("reflectionFrame", mode, size, size, gray)).slice(i, i + 4);
  const studio = await sample(0), coat = await sample(1), gray = await sample(2, ["DR", 3]);
  const addedChroma = (channel) => (coat[channel] - coat[2]) - (studio[channel] - studio[2]);
  check(addedChroma(0) >= 21 && addedChroma(1) >= 17,
    `the rounded plastic picks up a yellow reflection (${studio.join("/")} → ${coat.join("/")})`);
  check(gray[3] > 150 && Math.max(...gray.slice(0, 3)) - Math.min(...gray.slice(0, 3)) < 4,
    `the plastic reflects the guide gray when the source is shown gray (${gray.join("/")})`);
}, { url: hostedUrl, context: { ...labContext(), viewport: { width: 440, height: 820 } } });

labTest("reflections: plastic checking only the pieces in front of its face, edge or corner draws exactly what checking every piece does", async ({ page, probe, check, settle, gesture }) => {
  const same = async (what) => {
    const r = await page.evaluate(() => {
      const p = window.xcubeProbe;
      p.reflectionVariant({ faceLists: false });
      const every = p.reflectionFrame(2, 240, 240);
      p.reflectionVariant({ faceLists: true });
      const lists = p.reflectionFrame(2, 240, 240);
      let differ = 0, lit = 0;
      for (let i = 0; i < every.length; i++) if (every[i] !== lists[i]) differ++;
      for (let i = 3; i < every.length; i += 4) if (every[i] > 0) lit++;
      return { differ, lit, failed: p.failedPrograms() };
    });
    check(r.differ === 0 && r.lit > 1000 && r.failed === 0, `${what}: the same near reflections (${r.differ} values differ, ${r.lit} pixels reflect a piece)`);
  };
  for (const [base, view] of [
    ["X2:GYHN ISEM NSCY DHUB SSKH JSGI LLOP YPJW GCKB CLJW KBNW", [0.17376, 0.2271, 0.03934, 0.95744]],
    ["X2:WDXH IIEI BDIN JQDE LBPE AJHL FXPQ MKXP LQAS AFET RHWO", [0.7, 0.1, -0.2, 0.68]],
    ["C2:YTTK UBVU VUFH GROQ HWDZ AGIF", [0.18255, -0.30201, 0.00604, 0.93564]],
    ["A2:YTTK UBVU VUFH GROQ HWDZ AGIG", [-0.3, 0.6, 0.2, 0.71]],
  ]) {
    await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base, view, zoom: 1.6 }));
    await settle();
    await same(base.slice(0, 9));
  }
  // Part-way through a turn, where the pieces' faces no longer line up.
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS", view: [0.17376, 0.2271, 0.03934, 0.95744], zoom: 1 }));
  await settle();
  const at = await probe("sticker", "Fx.R", "F");
  await gesture([["pointerdown", at.x, at.y], ["pointermove", at.x, at.y - 38]], false);
  check(!(await probe("idle")), "the layer is held part-way through the turn");
  await same("part-way through a turn");
  await gesture([["pointermove", at.x, at.y], ["pointerup", at.x, at.y]]);
}, { motion: true, url: hostedUrl, context: { ...labContext(), viewport: { width: 390, height: 844 } } });

labTest("reflections: in motion the view leaves out the rounded plastic's reflections, and draws them once it is still", async ({ page, probe, check, settle, gesture }) => {
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "X2:GYHN ISEM NSCY DHUB SSKH JSGI LLOP YPJW GCKB CLJW KBNW", view: [0.17376, 0.2271, 0.03934, 0.95744], zoom: 1.6 }));
  await settle();
  check((await probe("reflectionMotion")).motion === false, "still, the view draws every reflection");
  // The edge labels spelling out their faces are page elements: the puzzle isn't drawn again.
  // Counted from the moment they spell out; drawCount first, since a probe call that touches
  // the drawing asks for a frame.
  await page.evaluate(() => {
    const compass = document.querySelector(".compass");
    new MutationObserver((_, observer) => {
      if (!compass.classList.contains("spelled")) return;
      window.__drawsAtSpelled = window.xcubeProbe.drawCount().view;
      observer.disconnect();
    }).observe(compass, { attributes: true, attributeFilter: ["class"] });
    // A wheel over the puzzle folds the words; they spell out again once it is quiet.
    document.getElementById("scene").dispatchEvent(new WheelEvent("wheel", { deltaY: 0 }));
  });
  await page.waitForFunction(() => window.__drawsAtSpelled !== undefined, null, { timeout: 10000 });
  await page.waitForTimeout(800);
  const draws = (await probe("drawCount")).view - await page.evaluate(() => window.__drawsAtSpelled);
  const spelled = { draws, ...(await probe("reflectionMotion")), why: draws ? (await probe("drawLog")).slice(-draws) : [] };
  check(spelled.draws === 0 && !spelled.motion && !spelled.drawnMoving, `the labels spelling out draw nothing and aren't motion (${JSON.stringify(spelled)})`);
  const r = await page.evaluate(() => {
    const p = window.xcubeProbe;
    const rest = p.reflectionFrame(2, 240, 240);
    p.reflectionMotion(true);
    const moving = p.reflectionFrame(2, 240, 240);
    p.oneRayInMotion(true);
    const oneRay = p.reflectionFrame(2, 240, 240);
    p.oneRayInMotion(false);
    p.reflectionMotion(null);
    let gone = 0, changed = 0, gained = 0, lit = 0, oneRayChanged = 0;
    for (let i = 3; i < rest.length; i += 4) {
      if (rest[i] > 0) lit++;
      if (rest[i] > 0 && moving[i] === 0) gone++;
      else if (rest[i] > 0 && (rest[i - 3] !== moving[i - 3] || rest[i - 2] !== moving[i - 2] || rest[i - 1] !== moving[i - 1] || rest[i] !== moving[i])) changed++;
      if (rest[i] === 0 && moving[i] > 0) gained++;
      if ([0, 1, 2, 3].some((k) => moving[i - k] !== oneRay[i - k])) oneRayChanged++;
    }
    return { gone, changed, gained, lit, oneRayChanged };
  });
  check(r.gone > 200 && r.gone < r.lit / 2 && r.gained === 0, `in motion, the rounded plastic stops reflecting pieces, most pixels keep theirs and none gains (${r.gone} of ${r.lit} stop)`);
  check(r.changed === 0, `in motion, the stickers' reflections are the same as at rest (${r.changed} pixels change)`);
  check(r.oneRayChanged > 100, `Simpler reflections in motion changes them (${r.oneRayChanged} pixels)`);
  // A layer held part-way is motion; let go, the view is drawn again once it is still.
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS", view: [0.17376, 0.2271, 0.03934, 0.95744], zoom: 1 }));
  await settle();
  const at = await probe("sticker", "Fx.R", "F");
  await gesture([["pointerdown", at.x, at.y], ["pointermove", at.x, at.y - 38]], false);
  await page.waitForFunction(() => window.xcubeProbe.reflectionMotion().drawnMoving);
  check(true, "a layer held part-way is drawn as in motion");
  await gesture([["pointermove", at.x, at.y], ["pointerup", at.x, at.y]]);
  await settle();
  // The layer settles, and the view stays drawn as in motion for a moment after.
  await page.waitForFunction(() => !window.xcubeProbe.reflectionMotion().drawnMoving, null, { timeout: 3000 }).catch(() => {});
  const still = await probe("reflectionMotion");
  check(still.motion === false && still.drawnMoving === false, `once still, the view is drawn again with every reflection (${JSON.stringify(still)})`);
  // The step guide's flying pieces are motion too.
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS", turns: "R U", cursor: 2 }));
  await settle();
  await page.locator("#next-step").click();
  await page.waitForFunction(() => window.xcubeProbe.guide()?.stage, null, { timeout: 60000 });
  await page.waitForFunction(() => window.xcubeProbe.reflectionMotion().drawnMoving);
  check(true, "with the step's flying pieces shown, the view is drawn as in motion");
}, { motion: true, url: hostedUrl, context: { ...labContext(), viewport: { width: 390, height: 844 } } });

labTest("reflections: X-Cube plastic still reflects yellow farther from the seam", async ({ page, probe, check, settle }) => {
  await probe("restoreDebug", JSON.stringify({
    lab: "x-cube debug 1",
    base: "X2:SVAR FUNY CCSA HIOB ZAYY KETZ MZUE DAJZ NPHA GPCG ZWDX",
    view: [0.18255, -0.30201, 0.00604, 0.93564],
    zoom: 2,
  }));
  await settle();
  const samples = await page.evaluate(() => {
    const p = window.xcubeProbe, width = 406, height = 239;
    const rect = document.getElementById("scene").getBoundingClientRect();
    const pixels = p.reflectionFrame(2, width, height);
    // Follow the same yellow sticker across the exposed top beyond the old ray limit.
    return [[250, 128], [276, 128], [300, 125]].map(([x, y]) => {
      const i = ((height - 1 - y) * width + x) * 4;
      const hit = p.at3d(rect.left + (x + 0.5) * rect.width / width, rect.top + (y + 0.5) * rect.height / height);
      return { plastic: hit?.plastic, rgba: pixels.slice(i, i + 4) };
    });
  });
  const [seam, middle, outer] = samples.map(({ rgba }) => rgba);
  check(samples.every(({ plastic, rgba: [r, g, b, a] }) => plastic && r - b > 40 && g - b > 30 && a > 40),
    `yellow reaches all three plastic samples (${samples.map(({ rgba }) => rgba.join("/")).join(", ")})`);
  check(seam[3] > middle[3] && middle[3] > outer[3], "the reflection fades progressively away from the seam");
}, { url: hostedUrl, expand: false, context: { ...labContext(), viewport: { width: 440, height: 748 } } });

labTest("reflections: the white reflection in a shaded X-Cube corner stays subdued", async ({ page, probe, check, settle }) => {
  await probe("restoreDebug", JSON.stringify({
    lab: "x-cube debug 1",
    base: "X2:FCSI ETKZ BGPE KAZD BDCF IWLY EMIX RWFD NFYI UCUE LXLH",
    view: [0.19153, 0.50546, -0.05313, -0.83965],
    zoom: 1.9851005688048453,
  }));
  await settle();
  const { receiver, studio, coat } = await page.evaluate(() => {
    const p = window.xcubeProbe, width = 406, height = 239, x = 102, y = 196;
    const rect = document.getElementById("scene").getBoundingClientRect();
    const receiver = p.at3d(rect.left + (x + 0.5) * rect.width / width, rect.top + (y + 0.5) * rect.height / height);
    const i = ((height - 1 - y) * width + x) * 4;
    const sample = mode => p.reflectionFrame(mode, width, height).slice(i, i + 3);
    return { receiver, studio: sample(0), coat: sample(1) };
  });
  check(receiver?.slot === "Dx.F" && receiver.color === "O", "the sample is on the orange sticker inside the corner");
  const lift = coat.reduce((sum, channel, i) => sum + channel - studio[i], 0) / 3;
  check(lift >= 12 && lift <= 45,
    `the white reflection adds a subdued highlight (${studio.join("/")} → ${coat.join("/")})`);
}, { url: hostedUrl, expand: false, context: { ...labContext(), viewport: { width: 440, height: 748 } } });

labTest("reflections: the Display switch disables local reflections on both materials and skips updates", async ({ page, probe, check, settle, play }) => {
  await probe("restoreDebug", JSON.stringify(axisReflectionSeam));
  await settle();
  const sample = async (mode, size, x, y) => {
    const i = ((size - 1 - y) * size + x) * 4;
    return (await probe("reflectionFrame", mode, size, size)).slice(i, i + 4);
  };
  const sticker = (mode) => sample(mode, 160, 85, 151);
  const plastic = (mode) => sample(mode, 240, 134, 213);
  const same = (a, b) => a.every((value, i) => Math.abs(value - b[i]) <= 1);
  const stickerStudio = await sticker(0), plasticStudio = await plastic(0);
  check(!same(await sticker(null), stickerStudio) && !same(await plastic(null), plasticStudio),
    "the default coat reflects the puzzle on stickers and plastic");

  await page.getByRole("button", { name: "Display options" }).click();
  const toggle = page.getByRole("checkbox", { name: "Reflections", exact: true });
  await toggle.uncheck();
  await settle();
  check(same(await sticker(null), stickerStudio) && same(await plastic(null), plasticStudio),
    "switching off gives both materials their studio-only appearance");

  const before = await probe("state");
  await play("R");
  const off = await probe("reflectionTiming");
  check((await probe("state")) !== before && Object.values(off).every(value => !value),
    "the new pose draws without updating or uploading reflection data");
  await reloadFresh(page);
  await settle();
  await page.getByRole("button", { name: "Display options" }).click();
  check(!(await toggle.isChecked()), "the setting is kept on this device");
  await probe("restoreDebug", JSON.stringify(axisReflectionSeam));
  await settle();
  await toggle.check();
  await settle();
  check(!same(await sticker(null), stickerStudio) && !same(await plastic(null), plasticStudio),
    "switching back on restores the seam reflections on both materials");
}, { url: hostedUrl, context: { ...labContext(), viewport: { width: 440, height: 820 } } });

labTest("reflections: a grazing piece gradually obscures the sticker behind it", async ({ page, context, check }) => {
  const { build } = await import("esbuild");
  const { outputFiles: [module] } = await build({
    entryPoints: [resolve(here, "../src/web/puzzle-reflections.ts")],
    bundle: true, format: "esm", write: false,
  });
  await context.route("**/test-reflection-shader.js", route => route.fulfill({ body: module.text, contentType: "text/javascript" }));
  const reds = await page.evaluate(async () => {
    const T = await import("three");
    const { PuzzleReflections } = await import("/test-reflection-shader.js");
    const renderer = new T.WebGLRenderer();
    const scene = new T.Scene(), pivot = new T.Group();
    const camera = new T.PerspectiveCamera(50, 1, 0.05, 10);
    const target = new T.WebGLRenderTarget(3, 3);
    scene.add(pivot);
    camera.position.set(1.5, 0, 3);
    camera.lookAt(0, 0, 0.002);
    renderer.setRenderTarget(target);
    const reflections = new PuzzleReflections(T);
    reflections.setMode(2);
    const box = (half, position) => {
      const group = new T.Group();
      group.position.set(...position);
      pivot.add(group);
      const body = new T.Mesh(new T.BoxGeometry(...half.map(h => h * 2)), new T.MeshPhysicalMaterial({ color: 0x090909 }));
      group.add(body);
      const normals = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      const faces = normals.map(normal => ({ normal, vertices: [normal.map((n, i) => n * half[i])] }));
      return { group, id: reflections.add(group, body, faces, 0), halfZ: half[2] };
    };
    const sticker = (piece, face, size, material) => {
      const mesh = new T.Mesh(new T.PlaneGeometry(size, size), material);
      mesh.position.z = (piece.halfZ + 0.002) * (face === 4 ? 1 : -1);
      if (face === 5) mesh.rotation.y = Math.PI;
      piece.group.add(mesh);
      reflections.sticker(piece.id, face, mesh);
    };
    const normal = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    normal.needsUpdate = true;
    const coat = new T.MeshPhysicalMaterial({ color: 0x00aa44, clearcoat: 1, clearcoatRoughness: 0.15, clearcoatNormalMap: normal });
    coat.clearcoatNormalScale.setScalar(0.01);
    sticker(box([0.3, 0.3, 0.06], [0, 0, -0.06]), 4, 0.5, reflections.material(coat));
    sticker(box([0.22, 0.22, 0.05], [-0.28, 0, 0.58]), 5, 0.4, new T.MeshPhysicalMaterial({ color: 0xff7a16 }));
    const foreground = box([0.065, 0.055, 0.042], [-0.14, 0, 0.28]);
    foreground.group.rotation.z = 0.51;
    const rgba = new Uint8Array(4);
    const reds = [];
    for (let i = 0; i <= 180; i++) {
      foreground.group.position.y = 0.14 - i * 0.0005;
      reflections.update(pivot, renderer);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 1, 1, 1, 1, rgba);
      reds.push(rgba[0]);
    }
    target.dispose();
    renderer.dispose();
    return reds;
  });
  const largestChange = Math.max(...reds.slice(1).map((r, i) => Math.abs(reds[i] - r)));
  check(Math.max(...reds) - Math.min(...reds) > 100, "the dark piece crosses the orange reflection");
  check(largestChange < 16, `the background remains visible through a grazing hit (largest change ${largestChange} levels)`);
}, { url: hostedUrl, expand: false });

labTest("reflections: faster motion restores full resolution while guide arrows keep moving", async ({ page, probe, check, settle }) => {
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  const switcher = page.locator('[data-tune="debug.fasterMotion"] input');
  check(await switcher.isVisible(), "Faster motion has its own Debug switch");
  const oneRay = page.locator('[data-tune="debug.oneRay"] input');
  check(await oneRay.isVisible() && !(await oneRay.isChecked()), "Simpler reflections in motion has its own Debug switch, off by default");
  await switcher.check();
  await page.click("#info-btn");
  await probe("restoreDebug", JSON.stringify({
    lab: "x-cube debug 1",
    base: "X2:QDUL LPPC IPNH GUJH BHFQ ITOS NYEX YSZU JMWD ZIHV DGEL",
    zoom: 2, solveAnswers: { order: "layers" },
  }));
  await settle();
  await page.evaluate(() => document.querySelector('[data-view="back"]').click());
  const moving = await page.waitForFunction(() => {
    const canvas = document.getElementById("scene");
    const ratio = Math.round(100 * canvas.width / canvas.clientWidth) / 100;
    return ratio === 1.25 && ratio;
  });
  check(await moving.jsonValue() === 1.25, "a zoomed-in tumble uses the reduced backing resolution");
  await settle();

  await page.locator('[data-tab="solve"]').click();
  await page.locator('[data-guide-answer="layers"]').evaluate(b => b.click());
  await page.locator("#next-step").evaluate(b => b.click());
  const before = await page.waitForFunction(() => {
    const p = window.xcubeProbe;
    return p.guide()?.arrows > 0 && p.idle() && { frame: p.drawCount().view, view: p.view() };
  });
  const start = await before.jsonValue();
  const stopped = await page.waitForFunction(frame => {
    const p = window.xcubeProbe, canvas = document.getElementById("scene");
    return p.idle() && p.drawCount().view >= frame + 3 && Math.abs(canvas.width / canvas.clientWidth - 2) < 0.01 && {
      arrows: p.guide()?.arrows, view: p.view(),
    };
  }, start.frame);
  const end = await stopped.jsonValue();
  check(end.arrows > 0 && !moved(start.view, end.view), "the arrows keep drawing over a full-resolution, stationary puzzle");
}, { url: hostedUrl, expand: false, context: { ...labContext(), viewport: { width: 440, height: 820 }, deviceScaleFactor: 2 } });

labTest("reflections: the orange seam softens during a tilt and is sharp with the bump map off", async ({ page, probe, check, settle, flip }) => {
  const debug = {
    lab: "x-cube debug 1",
    base: "X2:DXRT TXDP WSAD DXUT EXPR HHZC GOES JKKN MEKN ODWI GRYS",
    view: [0.19083, 0.29747, -0.02837, 0.93503],
    zoom: 1.9959939696212057,
  };
  const sample = async () => page.evaluate(() => {
    const p = window.xcubeProbe;
    const rect = document.querySelector("#scene").getBoundingClientRect();
    const center = p.sticker("Lx.UF", "U");
    const width = 260, height = 240;
    const x = Math.floor(width * (center.x - rect.left) / rect.width) + 10;
    const y = Math.floor(height * (center.y - rect.top) / rect.height) - 4;
    const pixels = p.reflectionFrame(2, width, height);
    const after = p.sticker("Lx.UF", "U");
    const afterX = Math.floor(width * (after.x - rect.left) / rect.width) + 10;
    const afterY = Math.floor(height * (after.y - rect.top) / rect.height) - 4;
    const i = 4 * ((height - 1 - y) * width + x);
    return {
      x, y, afterX, afterY,
      color: pixels[i] - pixels[i + 1],
    };
  });
  await probe("restoreDebug", JSON.stringify(debug));
  await settle();
  const atEdgeSample = await sample();
  check(atEdgeSample.x === atEdgeSample.afterX && atEdgeSample.y === atEdgeSample.afterY,
    `the sticker probe uses the current camera before the first render (${atEdgeSample.x},${atEdgeSample.y} → ${atEdgeSample.afterX},${atEdgeSample.afterY})`);
  // A 0.02-radian turn of the view moves the orange sticker across the reflected sample.
  const [x, y, z, w] = debug.view, sin = Math.sin(0.01), cos = Math.cos(0.01);
  const tilted = [cos * x + sin * z, cos * y + sin * w, cos * z - sin * x, cos * w - sin * y];
  await probe("restoreDebug", JSON.stringify({ ...debug, view: tilted }));
  await settle();
  const pastEdgeSample = await sample();
  const atEdge = atEdgeSample.color, pastEdge = pastEdgeSample.color;
  check(atEdge > 25 && atEdge < 95 && pastEdge < atEdge && atEdge - pastEdge < 65,
    `the orange blends into the adjoining reflection over the tilt (${atEdge} → ${pastEdge})`);

  await probe("restoreDebug", JSON.stringify(debug));
  await flip("bump-map", false);
  await settle();
  const mirror = (await sample()).color;
  check(mirror > 105 && mirror > atEdge + 25, `the same point shows the sharp orange reflection with Bump map off (${mirror})`);
}, { url: hostedUrl, expand: false, context: { ...labContext(), viewport: { width: 1366, height: 886 } } });

labTest("effects: Gloss, Glow, Shading and Shadows switch off and on, and the drawing stays right", async ({ page, check, probe, sweep3d, flip }) => {
  // The Gloss switch turns the sticker film off and on without errors.
  await flip("gloss", false);
  await flip("gloss", true);
  await page.waitForTimeout(500);
  check(await page.$eval("#gloss", (g) => g.checked), "gloss switches off and back on");

  const effects = () => probe("effects");
  const initial = await page.evaluate(() => ["glow", "shade", "shadows"].map((id) => document.getElementById(id).checked));
  for (const id of ["glow", "shade", "shadows"]) await flip(id, false);
  const off = await effects();
  const sw = await sweep3d();
  const offOk = !off.glow3d && !off.glowFlat && !off.shadows && !off.shading && sw.wrong.length === 0;
  for (const id of ["glow", "shade", "shadows"]) await flip(id, true);
  const on = await effects();
  for (const [i, id] of ["glow", "shade", "shadows"].entries()) await flip(id, initial[i]);
  check(offOk && on.glow3d && on.glowFlat && on.shadows && on.shading, `Glow, Shading and Shadows switch their effects off and on (off: ${JSON.stringify(off)})`);
});

labTest("glow light: the 3D view's glow is each hidden sticker's light", async ({ page, check, probe }) => {
  const on = await probe("effects");
  check(on.glow3d && on.glowFlat && !(await page.$("#glow-light")), `the light is the 3D view's glow, with no other to switch to (${JSON.stringify(on)})`);
  const { changed, colored, depth } = await probe("glowLightPixels");
  check(changed > 200 && colored > 0.5 * changed, `the light colors the view around the puzzle (${colored} of ${changed} pixels changed take a sticker's hue)`);
  // The light ends each line of sight at the nearest piece, read from a depth image of the
  // pieces drawn at the size of the image being drawn: the probe's, then the view's own.
  check(depth?.join() === "160,160", `the pieces' depth is drawn at the size of the probe's image (${JSON.stringify(depth)})`);
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const drawn = await probe("shaftDepthSize");
  check(drawn.depth?.join() === drawn.view.join(), `the pieces' depth is drawn at the size of the 3D view (${JSON.stringify(drawn)})`);
});

labTest("glow light: the flat view's glow is the light's ramp, measured from the 3D view", async ({ check, probe }) => {
  // Rx.UB's back sticker, seen from above: its glow lies in the up face's plane, past the back face.
  const past = [0.05, 0.2, 0.3, 0.4];
  const at = () => probe("glowAt", "Rx.UB", "U", past.map((d) => [["U", 0.47], ["B", 0.5 + d]]));
  // FLAT_LIGHT: 0.7 to 0.1 past the face, then a smoothstep to nothing at 0.35.
  const want = past.map((d) => { const t = Math.min(1, Math.max(0, (d - 0.1) / 0.25)); return 0.7 * (1 - t * t * (3 - 2 * t)); });
  const near = (got) => got.every((a, i) => Math.abs(a - want[i]) < 0.06);
  const light = await at();
  check(near(light), `the flat view's glow follows the ramp (${fmt(light)}, want ${fmt(want)})`);
});

labTest("glow light: the flat view fades all glow together at the start and end of a turn", async ({ page, check, probe, settle }) => {
  // The flat view is drawn only while it is on screen.
  await page.click(`[data-tab="flat"]`);
  await settle();
  await page.waitForFunction(() => window.xcubeProbe.drawCount().flat > 0);
  const opacity = async () => (await probe("effects")).flatGlowOpacity;
  const samples = async () => {
    const up = await probe("glowAt", "Lx.UB", "U", [[["U", .47], ["L", .55]]]);
    const front = await probe("glowAt", "Lx.DF", "F", [[["F", .47], ["L", .55]]]);
    return [up[0], front[0]];
  };
  const rest = await samples();
  check(await opacity() === 1 && rest.every((alpha) => alpha > .1), "at rest the flat view draws its glow at full strength");
  const start = Date.now();
  await page.clock.install({ time: start });
  // Let the Lab finish a frame so its next callback runs on the installed clock.
  const framesBeforePause = (await probe("drawCount")).view;
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForFunction((n) => window.xcubeProbe.drawCount().view > n, framesBeforePause);
  await page.clock.pauseAt(start + 10000);
  await page.$eval("#speed", (el) => { el.value = "0"; el.dispatchEvent(new Event("input")); });
  await page.evaluate(() => document.querySelector('[data-move="R"]').click());
  const sharedFade = async (direction) => {
    const drawn = await opacity();
    const alphas = await samples();
    check(drawn > 0 && drawn < 1 && alphas.every((alpha, i) => Math.abs(alpha - rest[i] * drawn) < .03),
      `glow on both faces fades ${direction} at the same rate (${fmt(alphas)}, opacity ${drawn.toFixed(2)})`);
  };
  for (let i = 0; i < 10 && (await probe("turning")).done === null; i++) {
    await page.clock.fastForward(16);
  }
  check((await probe("turning")).done !== null, "R has started");
  await page.clock.fastForward(50);
  await sharedFade("out");
  await page.clock.fastForward(150);
  check(await opacity() === 0 && (await samples()).every((alpha) => alpha === 0), "during R the flat view draws no glow");
  await page.clock.fastForward(5000);
  check(await probe("idle"), "the turn has settled");
  await page.clock.fastForward(50);
  await sharedFade("in");
  await page.clock.fastForward(100);
  check(await opacity() === 1, "the flat view redraws at full glow after the fade");
  const frames = (await probe("drawCount")).flat;
  await page.clock.fastForward(500);
  check((await probe("drawCount")).flat === frames, "the flat view stops drawing when the fade ends");
}, { motion: true });

labTest("glow light: the light's settings are fixed, not in the Debug panel, and they change the light", async ({ page, check, probe, settle }) => {
  await page.click("#info-btn");
  await page.click("#debug-panel-on");
  await page.keyboard.press("Escape");
  await settle();
  const rows = await page.$$eval("#tune-list .tune-row", (els) => els.map((e) => e.dataset.tune));
  check(rows.length > 0 && !rows.some((k) => k.startsWith("glow.")), `the Debug panel lists no light settings (${rows.join(", ")})`);
  await probe("setShaftSetting", "shaftHeight", 0.2);
  const low = (await probe("glowLightPixels")).changed;
  await probe("setShaftSetting", "shaftHeight", 1.4);
  const high = (await probe("glowLightPixels")).changed;
  check(high > 1.5 * low, `a taller light covers more of the view (${low} pixels at 0.2, ${high} at 1.4)`);
  await probe("setShaftSetting", "lightStrength", 0);
  check((await probe("glowLightPixels")).changed === 0, "with the overall strength at 0 there is no light");
  check(await page.$$eval("#render-pop input[type=checkbox]", (els) => els.map((e) => e.id).join()) === "glow,shade,shadows,gloss,bump-map,local-reflections", "the Display panel has no Light settings switch");
});

labTest("glow light: a sticker's light fades as a whole, by how its middle faces the camera", async ({ check, probe, settle }) => {
  await settle();
  // From straight above, the side stickers are nearly edge-on: their middles face the
  // camera by about -0.2, and the far ends of their lights by less. A cutoff at -0.24
  // takes every side sticker's light whole, where taken point by point it left pieces
  // of the lights' far ends (663 pixels in this probe).
  const info = JSON.parse(await probe("debugInfo"));
  info.view = [0.61447, -0.34774, -0.34573, 0.61804];
  await probe("restoreDebug", JSON.stringify(info)); await settle();
  await probe("setShaftSetting", "fadeStart", 0.2);
  await probe("setShaftSetting", "fadeEnd", 0.25);
  const all = (await probe("glowLightPixels")).changed;
  await probe("setShaftSetting", "fadeStart", -0.24);
  await probe("setShaftSetting", "fadeEnd", -0.24);
  const cut = (await probe("glowLightPixels")).changed;
  check(all > 100 && cut === 0, `seen from above, a cutoff at -0.24 takes the side stickers' light whole (${all} pixels lit with the cutoff at 0.25, ${cut} at -0.24)`);
});

labTest("glow light: the Axis Cube's placement editor glows with the light, on its confirmed pieces and their copies alone", async ({ page, check, probe, settle }) => {
  const puzzle = AXIS_CUBE, solved = State.solved(puzzle);
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await page.click("#edit-start");
  await page.locator("#render-btn").click();
  await page.locator("#glow").click();
  await page.locator("#render-btn").click();
  await settle();
  const fx = await probe("effects");
  check(fx.glow3d, `the placement editor glows, with the light (${JSON.stringify(fx)})`);
  const gray = await probe("glowLightPixels");
  check(gray.changed === 0 && !(await probe("placementGlowSlots")).length, `with every piece gray, nothing has a light (${gray.changed} pixels lit)`);
  // Two spots confirmed, and a third given the first one's piece: drawn as a copy of it.
  const a = puzzle.slotAt([1, 1, 1]), b = puzzle.slotAt([0, 1, 1]), twin = puzzle.slotAt([-1, 1, 1]);
  const debug = JSON.parse(await probe("debugInfo"));
  const copy = placementChoices(placementDraft(solved), twin).available.find(({ id }) => id === solved.occ[a]);
  debug.edit.placement.choices = [[a, solved.occ[a], solved.ori[a]], [b, solved.occ[b], solved.ori[b]], [twin, copy.id, copy.ori]];
  await probe("restoreDebug", JSON.stringify(debug));
  await page.locator("#render-btn").click();
  if (!(await page.locator("#glow").isChecked())) await page.locator("#glow").click();
  await page.locator("#render-btn").click();
  await settle();
  const glowing = await probe("placementGlowSlots");
  const want = [a, b, twin].map((s) => puzzle.slotName(s)).sort();
  check(glowing.slice().sort().join() === want.join(), `the confirmed pieces have lights, a copy included (${glowing.join()}; want ${want.join()})`);
  const lit = await probe("glowLightPixels");
  check(lit.changed > 50 && lit.colored > 0, `and their light shows (${JSON.stringify(lit)})`);
  // The copy's own light: one piece confirmed, then the same piece in a second spot too.
  const litWith = async (choices) => {
    debug.edit.placement.choices = choices;
    await probe("restoreDebug", JSON.stringify(debug));
    await page.locator("#render-btn").click();
    if (!(await page.locator("#glow").isChecked())) await page.locator("#glow").click();
    await page.locator("#render-btn").click();
    await settle();
    return (await probe("glowLightPixels")).changed;
  };
  const one = await litWith([[a, solved.occ[a], solved.ori[a]]]);
  const both = await litWith([[a, solved.occ[a], solved.ori[a]], [twin, copy.id, copy.ori]]);
  check(both > one + 20, `a copy's light shows as well as its piece's (${one} pixels lit, ${both} with the copy)`);
});

labTest("glow light: a light's corners are rounded as its sticker's, so a pointed sticker's light has no spike", async ({ page, check, probe, flip, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  // A scramble and a view in which pointed stickers face away with their points toward the
  // camera: square corners drew a spike of light past each point.
  const info = JSON.parse(await probe("debugInfo"));
  Object.assign(info, { turns: "R U F' L D' B R2 U' F L' D2 R'", cursor: 12, view: [0.30607, 0.3145, -0.07363, -0.89554], zoom: 1 });
  await probe("restoreDebug", JSON.stringify(info)); await settle();
  const round = (await probe("glowLightPixels")).changed;
  await probe("squareShaftCorners", true);
  const square = (await probe("glowLightPixels")).changed;
  await probe("squareShaftCorners", false);
  check(round > 200 && square > round * 1.02, `rounded corners light less than square ones (${round} pixels, ${square} square)`);
});

labTest("glow: in the flat view a sticker's glow fades out at its ends", async ({ check, probe }) => {
  // The flat view sees only one side of a piece's corner, so its glow there fades out at its
  // end even where, around the corner, another face is open.
  const [flatMid, flatEnd] = await probe("glowAt", "Rx.UB", "U", [[["U", 0.47], ["B", 0.6]], [["U", 0.47], ["R", 0.45], ["B", 0.6]]]);
  check(flatEnd < 0.3 * flatMid, `a sticker's flat view glow fades out at its end (${fmt([flatMid, flatEnd])})`);
});

labTest("glow: the Flat probe sees glow on multiple faces before and after a turn", async ({ page, check, probe, play }) => {
  const samples = async (position) => {
    const cases = [
      ["U", "Lx.UB", "L"], ["F", "Lx.DF", "L"],
      ["R", position === "solved" ? "Bx.DR" : "Bx.D", "D"], ["D", "Lx.DB", "L"],
    ];
    const readings = [];
    for (const [face, slot, side] of cases) {
      const [alpha] = await probe("glowAt", slot, face, [[[face, .47], [side, .55]]]);
      readings.push([face, alpha]);
    }
    check(readings.every(([, alpha]) => alpha > .1), `${position}: Flat glow shows on U, F, R and D (${JSON.stringify(readings)})`);
  };
  await samples("solved");
  await page.locator('[data-tab="turn"]').click(); await play("R");
  await samples("turned");
});

labTest("glow: the drawn Flat view shows glow on every face", async ({ page, check, play, settle, flip }) => {
  const counts = async () => {
    const canvas = page.locator("#net-canvas");
    const on = (await canvas.screenshot()).toString("base64");
    await flip("glow", false); await settle();
    const off = (await canvas.screenshot()).toString("base64");
    await flip("glow", true); await settle();
    return page.evaluate(async ([a, b]) => {
      const load = async (src) => {
        const img = new Image(); img.src = `data:image/png;base64,${src}`; await img.decode();
        const canvas = document.createElement("canvas"); canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext("2d"); ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height);
      };
      const [on, off] = await Promise.all([load(a), load(b)]);
      const canvas = document.querySelector("#net-canvas").getBoundingClientRect();
      const sx = on.width / canvas.width, sy = on.height / canvas.height;
      return Object.fromEntries([...document.querySelectorAll(".netface")].map((face) => {
        const r = face.getBoundingClientRect(); let changed = 0;
        for (let y = Math.ceil((r.top - canvas.top) * sy); y < Math.floor((r.bottom - canvas.top) * sy); y++)
          for (let x = Math.ceil((r.left - canvas.left) * sx); x < Math.floor((r.right - canvas.left) * sx); x++) {
            const i = (y * on.width + x) * 4;
            if ([0, 1, 2].some((c) => Math.abs(on.data[i + c] - off.data[i + c]) > 3)) changed++;
          }
        return [face.querySelector(".netlabel").textContent, changed];
      }));
    }, [on, off]);
  };
  for (const puzzle of PUZZLES.filter((p) => p.flatView && p.flatView.glow !== false).map((p) => p.id)) {
    await page.selectOption("#puzzle-picker", puzzle); await settle();
    for (const position of ["solved", "turned"]) {
      if (position === "turned") { await page.locator('[data-tab="turn"]').click(); await play("R U"); }
      await page.locator('[data-tab="flat"]').click(); await settle();
      const pixels = await counts();
      check(Object.values(pixels).every((n) => n > 0), `${puzzle} ${position}: glow changes pixels on every Flat face (${JSON.stringify(pixels)})`);
    }
  }
});

labTest("shading: the flat view's bands come from nearer neighbors, and live shading at a turn's start matches the rest shading", async ({ page, check, probe, startFresh, play, flip }) => {
  // Each nearer neighbor casts a band along the shared edge, at full darkness at the edge
  // and gone past the ramp. Checked in a scrambled position, which has recesses between
  // two walls: those show two bands with a clean middle, and no overlap (an inner corner)
  // is darker than one band.
  await play("R U' F2 D B' L2 R' E' S' M");
  const prof = await probe("flatShadeProfile");
  check(prof.shaded > 0 && prof.channels > 0 && prof.edgeErr < 1e-6 && prof.middle > 1 - 1e-6 && prof.darkest >= prof.oneBand - 1e-6, `flat view shading is bands from nearer neighbors (${prof.shaded} shaded tiles, ${prof.channels} between two walls; edge error ${prof.edgeErr}; lightest-middle check ${prof.middle.toFixed(6)}; darkest ${prof.darkest.toFixed(3)}, one band ${prof.oneBand.toFixed(3)})`);
  // The squares are two triangles each, so the bands are drawn pixel by pixel by their
  // material. The flat view as drawn, with Shading on and then off: on, pixels near the
  // shaded edges are darker; nowhere is it lighter.
  await page.click(`[data-tab="flat"]`);
  await page.waitForTimeout(800);
  const shot = async () => (await page.locator("#net-canvas").screenshot()).toString("base64");
  const on = await shot();
  await flip("shade", false);
  await page.waitForTimeout(300);
  const off = await shot();
  await flip("shade", true);
  const drawn = await page.evaluate(async ([a, b]) => {
    const pixels = async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const [p, q] = [await pixels(a), await pixels(b)];
    let darker = 0, lighter = 0;
    for (let i = 0; i < p.length; i += 4) {
      const d = p[i] + p[i + 1] + p[i + 2] - (q[i] + q[i + 1] + q[i + 2]);
      if (d < -45) darker++;
      if (d > 45) lighter++;
    }
    return { darker, lighter };
  }, [on, off]);
  check(drawn.darker > 500 && drawn.lighter === 0, `the flat view draws the shading (${drawn.darker} pixels darker with Shading on, ${drawn.lighter} lighter)`);

  await startFresh();
  const restError = await probe("shadeRestError");
  check(restError < 1e-6, `live shading at the start of every turn matches the rest shading (largest difference ${restError})`);
}, { motion: true });

// ---- Piece placement editing.

labTest("edit: a visible placement can be selected and matched", async ({ page, check, probe, settle, gesture }) => {
  for (const puzzle of PUZZLES.filter(p => EDITOR_RULES.get(p)?.tool === "placements" && !EDITOR_RULES.get(p)?.shapeColors)) {
    await page.selectOption("#puzzle-picker", puzzle.id);
    await settle();
    await page.click("#edit-start");
    await settle();
    await page.locator("#scene").scrollIntoViewIfNeeded();
    let selected = null;
    for (const piece of puzzle.pieces) {
      const point = await probe("placementSpot", puzzle.slotName(piece.home));
      if (!point) continue;
      await gesture([["pointerdown", point.x, point.y], ["pointerup", point.x, point.y]]);
      const info = JSON.parse(await probe("debugInfo"));
      if (info.edit?.spot === piece.home) { selected = piece.home; break; }
    }
    check(selected !== null, `${puzzle.id}: a visible piece can be selected`);
    if (selected !== null) {
      await page.locator("#placement-list [data-piece]").first().click();
      const info = JSON.parse(await probe("debugInfo"));
      check(info.edit.placement.choices.length === 1, `${puzzle.id}: a piece can be matched`);
    }
    await page.click("#edit-cancel");
    await settle();
  }
}, { url: hostedUrl });

labTest("edit: the Pyraminx is edited by painting its colors, and Show brings the problem into view", async ({ page, check, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  await page.click("#edit-start"); await settle();
  const status = () => page.locator("#edit-status").textContent();
  check(await page.locator("#edit-palette").isVisible() && (await status()).startsWith("Valid"), `the palette is offered and the position shown is valid (${await status()})`);
  const at = await probe("sticker", "U.tip", 1);
  await page.click('[data-paint="Y"]'); await page.mouse.click(at.x, at.y); await settle();
  check(/^Not valid: No piece has yellow, blue, and red arranged this way/.test(await status()), `a repainted triangle is a problem (${await status()})`);
  check(JSON.stringify(await probe("haloed")) === JSON.stringify(["U.tip"]), "the halo marks the repainted tip");
  // In the flat view too, on each face the tip shows on, and not on the bottom, where it doesn't.
  const flat = Object.fromEntries(await Promise.all(["Green", "Blue", "Red", "Yellow"].map(async (f) => [f, await probe("haloPixels", f)])));
  check(flat.Green > 0 && flat.Blue > 0 && flat.Red > 0 && flat.Yellow === 0, `the flat view halos the tip on its three faces (${JSON.stringify(flat)})`);
  await page.locator("#edit-status button").first().click(); await settle(); await page.waitForTimeout(1600);
  const arrow = await probe("haloArrow");
  check(arrow.behind.length === 0, `Show turns the tip toward the viewer, so no arrow is needed (${JSON.stringify(arrow)})`);
  const pill = await page.locator("#halo-hide").boundingBox(), tip = await probe("sticker", "U.tip", 1);
  check(tip && !(tip.x > pill.x && tip.x < pill.x + pill.width && tip.y > pill.y && tip.y < pill.y + pill.height), "the Hide pill is clear of the tip");
  const paleBefore = await probe("flatPalePixels", "Green");
  await page.mouse.click(tip.x, tip.y); await settle();
  check(/^Not valid: One sticker has no color yet/.test(await status()), `a tap with the color it has clears it (${await status()})`);
  // Its dashed outline shows in the flat view too, on the face it is on.
  const paleAfter = await probe("flatPalePixels", "Green");
  check(paleAfter > paleBefore + 20, `the flat view draws the uncolored sticker's dashed outline (${paleBefore} -> ${paleAfter})`);
  await page.click('[data-paint="G"]'); await page.mouse.click(tip.x, tip.y); await settle();
  check((await status()).startsWith("Valid") && await page.locator("#edit-done").isEnabled(), "painted back, the colors are valid");
  await page.click("#edit-cancel"); await settle();
});

labTest("edit: on the Pyraminx the arrow to a hidden piece runs close around the puzzle, inside the view, straight into its head, at the piece itself", async ({ page, check, probe, settle }) => {
  // Its circle was the X-Cube's size on every puzzle: on the Pyraminx, which the view fits
  // closer, it ran out past the view's edge and was hard to find.
  await page.selectOption("#puzzle-picker", "pyraminx"); await settle();
  const colors = ".RBG..Y.RB..YG.B..RYG....BYG..R.YG..GR.B..BYR.....GB..YB.....R.B..Y.R....RG...G..Y..";
  const debug = { lab: "x-cube debug 1", base: "P2:AJXZ KWQV JKES A", turns: "", cursor: 0, view: [-0.54, 0.585, -0.045, 0.6035], zoom: 1, solving: false, order: "kinds", steps: [],
    edit: { shape: "P2:AJXZ KWQV JKES A", removed: [], added: [], faces: {}, colors, tool: "G", problems: [], selected: "", hidden: null } };
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug)); await settle(); await page.waitForTimeout(800);
  const arrow = await probe("haloArrow");
  check(arrow.behind.includes("U.tip") && arrow.opacity > 0, `the tip is behind the puzzle, and the arrow shows (${JSON.stringify(arrow)})`);
  check(arrow.inside, `the whole arrow is inside the view (${JSON.stringify(arrow)})`);
  check(arrow.joins !== null && arrow.joins <= 2, `the tube runs straight into the head (${JSON.stringify(arrow)})`);
  // A center at the back, from an iPad: the tube ran past the head and back into its side.
  const back = { ...debug, base: "P2:PKSI BZGT RBLI G", view: [-0.25905, -0.76177, -0.55278, -0.21687],
    edit: { ...debug.edit, shape: "P2:PKSI BZGT RBLI G", colors: ".RBG..Y.RB..GB.Y..GRY....GRB..B.YR..YG.B..GGR.....Y...RY.....G.B..Y.B....RB...R....." } };
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(back)); await settle(); await page.waitForTimeout(800);
  const center = await probe("haloArrow");
  check(center.behind.includes("R.axial") && center.inside && center.joins !== null && center.joins <= 2, `to a center at the back too, inside the view and straight into the head (${JSON.stringify(center)})`);
  // Straight in from outside its middle, the arrow pointed at the tip on top of it.
  check(center.clear === true, `it points at the center with no other piece in the way, not at its tip (${JSON.stringify(center)})`);
  await page.click("#edit-cancel"); await settle();
});

labTest("edit: duplicate placements draw with shading", async ({ page, check, probe, settle }) => {
  for (const puzzle of PUZZLES.filter(p => EDITOR_RULES.get(p)?.tool === "placements" && !EDITOR_RULES.get(p)?.shapeColors)) {
    await page.selectOption("#puzzle-picker", puzzle.id);
    await settle();
    const draft = placementDraft(State.solved(puzzle));
    const piece = puzzle.pieces.find(piece => piece.kind === "edge");
    const choices = puzzle.slotPos.flatMap((_, slot) => {
      const choice = placementChoices(draft, slot).available.find(choice => choice.id === piece.id);
      return choice ? [[slot, choice.id, choice.ori]] : [];
    }).slice(0, 2);
    assert.equal(choices.length, 2);
    const before = JSON.parse(await probe("debugInfo"));
    await probe("restoreDebug", JSON.stringify({ ...before, edit: { shape: before.current, placement: { choices }, spot: null } }));
    await settle();
    const restored = JSON.parse(await probe("debugInfo"));
    check(restored.edit?.placement?.choices?.length === 2 && restored.edit.placement.choices.every(row => row[1] === piece.id),
      `${puzzle.id}: both copies of the piece are restored`);
    check((await probe("drawnLight", false)).some(value => value > 0), `${puzzle.id}: both copies draw with shading`);
    await page.click("#edit-cancel");
    await settle();
  }
}, { url: hostedUrl });

labTest("edit: Twist Cube sets shape and colors separately", async ({ page, check, probe, settle, gesture }) => {
  await page.selectOption("#puzzle-picker", "twist");
  check(await page.locator("#edit-start").isVisible(), "Edit puzzle is offered for the Twist Cube");
  await page.click("#edit-start");
  await settle();
  check(await page.locator("#edit-palette").isVisible(), "shape and colors are offered together");
  const done = page.locator("#edit-done");
  check(await done.isEnabled(), "the starting position is valid");
  const point = await probe("placementSpot", "U");
  assert.ok(point, "the white center is visible");
  await gesture([["pointerdown", point.x, point.y], ["pointerup", point.x, point.y]]);
  check(await page.locator(".placement-card").count() === 3, "the center offers three distinct shapes");
  await page.locator('.placement-card[aria-pressed="true"]').click();
  check(await done.isEnabled(), "choosing the same shape keeps the colors");
  await gesture([["pointerdown", point.x, point.y], ["pointerup", point.x, point.y]]);
  await page.locator('.placement-card[aria-pressed="false"]').first().click();
  check(await done.isDisabled(), "a changed shape waits for its colors to be checked");
  const changedShape = JSON.parse(await probe("debugInfo"));
  await page.click("#edit-cancel");
  await probe("restoreDebug", JSON.stringify(changedShape)); await settle();
  check(await done.isDisabled() && JSON.stringify(JSON.parse(await probe("debugInfo")).edit.placement.shapes) === JSON.stringify(changedShape.edit.placement.shapes),
    "an unfinished shape edit is restored");
  await page.click("#edit-cancel");
  await page.click("#edit-start"); await settle();
  await page.click('[data-paint="W"]');
  const info = JSON.parse(await probe("debugInfo"));
  const slot = TWIST_CUBE.slotAt([0, 1, 0]);
  const piece = TWIST_CUBE.pieces[info.edit.placement.shapes[slot][0]];
  const sticker = await probe("sticker", "U", piece.faces.find((face) => face.sticker).sticker.index);
  assert.ok(sticker, "the white sticker is visible");
  await gesture([["pointerdown", sticker.x, sticker.y], ["pointerup", sticker.x, sticker.y]]);
  check(await done.isDisabled() && /no color/.test(await page.locator("#edit-status").innerText()), "a sticker can be cleared independently");
  const saved = JSON.parse(await probe("debugInfo"));
  await page.click("#edit-cancel");
  await probe("restoreDebug", JSON.stringify(saved)); await settle();
  check(await done.isDisabled() && /no color/.test(await page.locator("#edit-status").innerText()), "an unfinished color edit is restored");
  await gesture([["pointerdown", sticker.x, sticker.y], ["pointerup", sticker.x, sticker.y]]);
  check(await done.isEnabled(), "coloring it again restores a valid position");
  await done.click();
  check((await probe("state")).startsWith("T2:") && await page.locator("#base-label").innerText() === "Edited",
    "Done sets the edited Twist Cube position");
  const legacy = { lab: "x-cube debug 1", base: "T2:NKID DJIB PENZ YRJU IMTM WLXS", turns: "", cursor: 0,
    view: [0.27243, -0.32075, -0.09688, 0.90195], zoom: 1,
    edit: { shape: "T2:NKID DJIB PENZ YRJU IMTM WLXS", placement: { choices: [] }, spot: 15, selected: "", hidden: null } };
  await probe("restoreDebug", JSON.stringify(legacy)); await settle();
  check(await page.locator(".placement-card").count() === 3 && await page.locator("#edit-palette").isVisible(),
    "the supplied debug info opens the shape picker and colors");
}, { puzzle: "twist", url: hostedUrl });

labTest("edit: Axis Cube placement fits a scramble, shows a duplicate, and restores an A1 draft", async ({ page, check, probe, settle, gesture }) => {
  const puzzle = AXIS_CUBE;
  const target = State.solved(puzzle);
  const alg = "R U F' L2 D B R' U2 F D' L B2 R U' F2 D L' B U R2";
  assert.ok(applyTurns(target, parseAlg(alg, puzzle)).ok);
  const last = puzzle.numSlots - 1;
  await page.selectOption("#puzzle-picker", "axis");
  const glow = page.locator("#glow");
  const display = page.locator("#render-btn");
  const savedGlow = () => page.evaluate(() => JSON.parse(localStorage.getItem("xcube-lab-glow"))["3d"]);
  check(await glow.isChecked() && await savedGlow(), "the saved Glow setting starts on");
  await page.click("#edit-start");
  check(!(await glow.isChecked()) && !(await probe("effects")).glow3d && await savedGlow(),
    "entering Edit puzzle switches off glow without changing the saved setting");
  const status = page.locator("#edit-status");
  const done = page.locator("#edit-done");
  const next = page.locator("#placement-next");
  const info = async () => JSON.parse(await probe("debugInfo"));
  const choose = (id, ori) => page.locator(`#placement-list [data-piece="${id}"][data-orientation="${ori}"]`).click();
  const right = (s) => choose(target.occ[s], target.ori[s]);
  async function tapSpot(s) {
    const name = puzzle.slotName(s);
    for (const view of [null, "home", "front", "back", "left", "right", "top", "bottom"]) {
      if (view) {
        await page.evaluate((v) => document.querySelector(`[data-view="${v}"]`).click(), view);
        await settle();
      }
      await page.locator("#scene").scrollIntoViewIfNeeded();
      const at = await probe("placementSpot", name);
      if (!at) continue;
      await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
      if ((await info()).edit.spot === s) return;
    }
    assert.fail(`Could not tap ${name}`);
  }
  check(await done.isDisabled() && /0 of 26/.test(await status.innerText()), "starts with 26 spots to match");
  check(await page.locator("#edit-palette").isHidden(), "the placement picker is the editing tool");
  check(await page.evaluate(() => document.documentElement.clientWidth === 390 && document.documentElement.scrollWidth <= 390), "the editor fits at 390 px");
  const first = puzzle.slotAt([-1, 1, 1]);
  await tapSpot(first);
  check(await page.locator(".placement-card").count() === 24 &&
    await page.locator("#placement-count").innerText() === "24 ways it can sit here", "a scene tap offers 24 ways a piece can sit here");
  await right(first);
  check(/1 of 26/.test(await status.innerText()) && (await info()).edit.placement.choices[0][1] === target.occ[first], "the first spot is matched");
  const drawn = await probe("placementSpot", puzzle.slotName(first));
  check(drawn && (await probe("at3d", drawn.x, drawn.y))?.piece === target.occ[first], "the confirmed piece is drawn in the spot");
  await display.click();
  await glow.click();
  await display.click();
  await settle();
  const glowing = await probe("placementGlowSlots");
  check(await glow.isChecked() && (await probe("effects")).glow3d && glowing.join() === puzzle.slotName(first) && await savedGlow(),
    `the switch gives glow to the confirmed piece alone (${glowing.join()})`);
  // Finish the walkthrough with glow off, so Done has a different setting to restore.
  await display.click();
  await glow.click();
  await display.click();

  const remaining = new Set(puzzle.slotPos.keys());
  remaining.delete(first);
  while (remaining.size) {
    await next.click();
    const { spot } = (await info()).edit;
    if ([...remaining].some((s) => puzzle.pieces[target.occ[s]].kind === "center"))
      assert.equal(puzzle.pieces[target.occ[spot]].kind, "center", "Next spot offers each unmatched center before other pieces");
    assert.ok(remaining.delete(spot), "Next spot selects an unmatched spot");
    await right(spot);
  }
  check(await done.isEnabled(), "Next spot visits the whole puzzle");

  await tapSpot(last);
  const twin = puzzle.slotAt([1, 1, -1]), duplicate = target.occ[twin];
  const scratch = placementDraft(target);
  const placements = placementChoices(scratch, last).available;
  const dup = placements.find(({ id }) => id === duplicate);
  check(await page.locator(".placement-card").count() === 3, "the current corner's orientations are shown first");
  const picker = page.locator("#placement-list");
  const available = picker.getByRole("group", { name: "Available", exact: true });
  const placed = picker.getByRole("group", { name: "Already placed", exact: true });
  const showUsed = page.getByRole("button", { name: "Show used pieces", exact: true });
  const hideUsed = page.getByRole("button", { name: "Hide used pieces", exact: true });
  await showUsed.click();
  check(await available.locator(".placement-card").count() === 3 &&
    await placed.locator(".placement-card").count() === 21 &&
    await available.locator(".placement-heading").isVisible() && await placed.locator(".placement-heading").isVisible(),
    "Show used pieces labels the available and already placed cards separately");
  const scroll = await picker.evaluate((list) => {
    const header = list.querySelector("#placed-placements .placement-heading");
    const before = list.scrollTop;
    list.scrollTop = list.scrollHeight;
    const distance = header.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const padding = parseFloat(getComputedStyle(list).paddingTop);
    return { before, after: list.scrollTop, distance, padding };
  });
  check(scroll.after > scroll.before && scroll.distance >= 0 && scroll.distance <= scroll.padding + 1,
    `the Already placed label stays visible while scrolling its cards (${JSON.stringify(scroll)})`);
  await hideUsed.click();
  check(await placed.count() === 0 && await picker.evaluate((list) => list.scrollTop) === 0, "Hide used pieces returns to the available cards");
  await showUsed.click();
  await choose(dup.id, dup.ori);
  check(/Two spots show the red triangle corner/.test(await status.innerText()) && await done.isDisabled(), "names the duplicate corner and blocks Done");
  await page.evaluate(() => document.querySelector('[data-view="left"]').click());
  await settle();
  const originalView = await probe("view");
  await status.getByRole("button", { name: "Show", exact: true }).click();
  await settle();
  check(moved(originalView, await probe("view")) && await probe("haloPixels", "3d") > 0, "Show turns to the duplicate and draws its halo");
  await status.getByRole("button", { name: "Hide", exact: true }).click();
  check(await page.locator("#halo-hide").isHidden(), "Hide takes the halo away");
  await status.getByRole("button", { name: "Next problem", exact: true }).click();
  check(/The purple triangle corner isn't anywhere/.test(await status.innerText()), "the stepper names the missing corner");
  await tapSpot(last);
  const unturned = placements.find(({ id, ori }) => id === target.occ[last] && ori !== target.ori[last]);
  await choose(unturned.id, unturned.ori);
  const bad = await info();
  check(/^A1:/.test(bad.edit.placement.position) && /needs to be rotated/.test(await status.innerText()) && await done.isDisabled(), "a complete unreachable draft is kept as A1");

  await page.click("#edit-cancel");
  await page.evaluate((json) => Object.defineProperty(navigator, "clipboard", { value: { readText: async () => json }, configurable: true }), JSON.stringify(bad));
  await page.click("#info-btn");
  await page.click("#paste-debug");
  await settle();
  check((await info()).edit?.placement.position === bad.edit.placement.position, "Paste debug info puts the A1 draft back");
  await page.reload();
  await page.locator("#resume-yes").click();
  await settle();
  check((await info()).edit?.placement.position === bad.edit.placement.position && await done.isDisabled(), "restart restores the same invalid edit");

  await tapSpot(last);
  await right(last);
  check(await done.isEnabled(), "correcting the orientation enables Done");
  await done.click();
  check(await probe("state") === encodeState(target) && await page.locator("#base-label").innerText() === "Edited", "Done gives the exact A2 position as Edited");
  check(await glow.isChecked() && (await probe("effects")).glow3d && await savedGlow(), "Done restores the saved on setting");
  await display.click();
  await glow.click();
  await display.click();
  await page.click("#edit-start");
  await display.click();
  await glow.click();
  await display.click();
  check(await glow.isChecked() && !(await savedGlow()), "turning on glow in the edit keeps the saved off setting");
  await page.click("#edit-cancel");
  check(!(await glow.isChecked()) && !(await probe("effects")).glow3d && !(await savedGlow()), "Cancel restores the saved off setting");
}, { url: hostedUrl });

labTest("edit: Next spot stays near the last piece and rotates slowly when it needs another view", async ({ page, check, probe, settle }) => {
  const puzzle = AXIS_CUBE;
  await page.selectOption("#puzzle-picker", "axis");
  await page.click("#edit-start");
  const near = puzzle.slotAt([0, 1, 1]);
  const farther = puzzle.slotAt([1, 1, 1]);
  const hidden = puzzle.slotAt([-1, -1, -1]);
  const last = puzzle.slotAt([0, 0, 1]);
  const remaining = new Set([near, farther, hidden, last]);
  const debug = JSON.parse(await probe("debugInfo"));
  const solved = State.solved(puzzle);
  debug.edit.placement.choices = [...puzzle.slotPos.keys()].filter((s) => !remaining.has(s))
    .concat(last).map((s) => [s, solved.occ[s], solved.ori[s]]);
  await probe("restoreDebug", JSON.stringify(debug));
  await settle();

  const next = page.locator("#placement-next");
  const here = async () => JSON.parse(await probe("debugInfo")).edit.spot;
  const choose = (slot) => page.locator(`.placement-card[data-piece="${solved.occ[slot]}"][data-orientation="0"]`).click();
  const initial = await probe("view");
  await next.click();
  check(await here() === near && await probe("viewTurn") === null && !moved(initial, await probe("view")),
    "Next spot picks the nearest visible piece and holds the view still");
  await choose(near);
  await next.click();
  check(await here() === farther && await probe("viewTurn") === null && !moved(initial, await probe("view")),
    "the view stays put until the visible pieces are matched");
  await choose(farther);

  await next.click();
  const turn = await probe("viewTurn");
  check(await here() === hidden && turn?.quarters > 0 && Math.abs(turn.ms / turn.quarters - 750) < 1,
    `the next look rotates at 750 ms per quarter (${JSON.stringify(turn)})`);
  await settle();
  check(await probe("placementSpot", puzzle.slotName(hidden)) !== null, "the new view reveals the selected spot");
  await choose(hidden);
  check(await page.locator("#edit-done").isEnabled(), "the last piece completes the draft");
}, { motion: true });

labTest("edit: Axis Cube labels name only centers matched in the draft", async ({ page, check, probe, settle, hold, gesture }) => {
  const pill = (d) => page.locator(`#compass-${d}`).evaluate((el) => ({
    label: el.getAttribute("aria-label"),
    colors: [...el.querySelectorAll("stop")].map((stop) => stop.getAttribute("stop-color")),
    neutral: el.querySelector("svg").style.color === "var(--muted)",
  }));
  const waitForLabel = (d, label) => page.locator(`#compass-${d}[aria-label="${label}"]`).waitFor({ state: "attached" });
  const solvedFrontLabel = "Look along the F axis, green and white center";
  await page.selectOption("#puzzle-picker", "axis");
  await waitForLabel(4, solvedFrontLabel);
  const solvedFront = await pill(4);
  const solvedHold = await hold();
  await page.click("#edit-start");
  await waitForLabel(4, "Look along the F axis, center still needs matching");
  const empty = await Promise.all([0, 1, 2, 3, 4, 5].map(pill));
  check(empty.every(({ label, neutral, colors }) => label.endsWith("center still needs matching") && neutral && !colors.length) &&
    (await hold()).includes("? up, ? front, ? right"), "the starting colors give way to neutral direction markers and a Hold line with unknown centers");

  // The iPhone report had the draft's green and white center up while the view
  // pointed the solved front axis left.
  const debug = JSON.parse(await probe("debugInfo"));
  debug.view = [0.4599, -0.4549, -0.29803, 0.70195];
  debug.edit.placement.choices = [[7, 11, 12], [4, 10, 21], [5, 16, 23], [13, 21, 15], [16, 22, 3],
    [25, 2, 8], [22, 20, 17], [8, 0, 4], [15, 13, 11]];
  await probe("restoreDebug", JSON.stringify(debug));
  await waitForLabel(2, "Look along the U axis, green and white center");
  const up = await pill(2), front = await pill(4), left = await pill(1), draftHold = await hold();
  check(up.label === "Look along the U axis, green and white center" && up.colors.join() === solvedFront.colors.join() &&
    front.label === "Look along the F axis, green and purple center" &&
    left.label === "Look along the L axis, red and yellow center" &&
    draftHold.includes("green and white up, green and purple front, ? right"),
    `the report's confirmed center colors appear on the draft axes and in Hold (${JSON.stringify({ up, front, left, draftHold, solvedFront })})`);
  check(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), "the draft labels fit the reported phone width");

  const prior = await probe("view");
  await page.locator("#compass-0").click();
  await settle();
  check(moved(prior, await probe("view")) && (await pill(0)).neutral && (await pill(2)).label === up.label,
    "an unmatched axis still turns the view and confirmed colors follow their axes");

  await page.locator("#compass-2").evaluate((el) => el.click());
  await settle();
  const at = await probe("placementSpot", "U");
  assert.ok(at, "the up center is in view");
  await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  await page.locator('.placement-card[data-piece="15"][data-orientation="0"]').click();
  await waitForLabel(2, "Look along the U axis, purple and white center");
  check((await pill(2)).label === "Look along the U axis, purple and white center" && (await hold()).includes("purple and white up"),
    "replacing a matched center updates its pill and Hold without a turn or a reload");

  await page.click("#edit-cancel");
  await waitForLabel(4, solvedFrontLabel);
  const canceled = await pill(4), canceledHold = await hold();
  check(canceled.label === solvedFront.label && canceledHold === solvedHold,
    `Cancel shows the original position's center colors (${JSON.stringify({ canceled, canceledHold, solvedFront, solvedHold })})`);
}, { context: { viewport: { width: 440, height: 748 }, hasTouch: true } });

// ---- Color editing.

labTest("color editing: 3x3x3 sticker edits validate, apply and restore", async ({ page, check, probe, settle, gesture, play }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  const solved = await probe("state");
  await page.click('[data-tab="turn"]');
  await play("R");
  await page.click('[data-tab="start"]');
  await page.click("#edit-start");
  const target = JSON.parse(await probe("debugInfo")).edit.colors;
  await page.click("#edit-cancel");
  await page.click("#reset");

  await page.click("#edit-start");
  check(await page.locator("#shape-tool").isHidden() && await page.locator("#edit-done").isEnabled(), "the 3x3x3 opens a valid color-only editor");
  await page.evaluate(() => document.querySelector('[data-view="front"]').click());
  await settle();
  await page.click('[data-paint="R"]');
  const at = await probe("sticker", "UF", "F");
  await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  check(await page.locator("#edit-done").isDisabled() && /^Not valid/.test(await page.locator("#edit-status").innerText()), "a color conflict blocks Done");
  check((await probe("at3d", at.x, at.y))?.color === "R", "the changed sticker is visible on the puzzle");
  const draft = JSON.parse(await probe("debugInfo"));
  await page.reload();
  await page.locator("#resume-yes").click();
  check(JSON.parse(await probe("debugInfo")).edit.colors === draft.edit.colors && await page.locator("#edit-done").isDisabled(), "an invalid draft survives a reload");
  await page.click("#edit-cancel");
  check(await probe("state") === solved, "Cancel keeps the original position");

  draft.edit.colors = target;
  await probe("restoreDebug", JSON.stringify(draft));
  check(await page.locator("#edit-done").isEnabled(), "a reachable sticker arrangement enables Done");
  await page.click("#edit-done");
  check((await probe("state")) !== solved && await page.locator("#base-label").innerText() === "Edited", "Done makes the edited colors the start");
  await page.click("#edit-start");
  check(JSON.parse(await probe("debugInfo")).edit.colors === target, "the applied position shows the requested colors");
}, { url: hostedUrl });

labTest("color editing: 3x3x3 correction hints highlight the piece to fix and Show reveals the circled sticker", async ({ page, check, probe, settle, gesture }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await page.click("#edit-start");
  const view = async (name) => {
    await page.evaluate((name) => document.querySelector(`[data-view="${name}"]`).click(), name);
    await settle();
  };
  const colorSticker = async (color, slot, face) => {
    await page.click(`[data-paint="${color}"]`);
    await page.locator("#scene").scrollIntoViewIfNeeded();
    const at = await probe("sticker", slot, face);
    await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  };
  const line = () => page.locator("#edit-status").innerText();
  await view("top");
  await colorSticker("Y", "UF", "U");
  check(/yellow sticker should probably be white/.test(await line()), "the duplicate edges get a correction hint");
  // Of the two look-alike edges, only recoloring the repainted one leaves a position turns
  // can reach (the other would leave an edge flipped), so the halo marks it alone.
  check((await probe("highlighted")).sort().join() === "UF", "the halo marks the edge whose fix turns can reach");
  await colorSticker("W", "UF", "U");
  check(await page.locator("#edit-done").isEnabled(), "the corrected coloring enables Done");

  await colorSticker("G", "UFR", "U");
  check(/circled green sticker should probably be white/.test(await line()), "the corner hint identifies one of its green stickers");
  await view("bottom");
  await page.locator("#edit-status").getByRole("button", { name: "Show", exact: true }).click();
  await settle();
  const { list, px } = await probe("marks");
  check(list.length === 1 && list[0].slot === "UFR" && list[0].face === "U" && px > 0, "Show reveals the ring on the corner's up sticker");
});

labTest("color editing: painting stickers, the validity line, Done and Cancel", async ({ page, check, probe, settle, gesture, swipe, sweep3d, flip }) => {
  // Tap stickers to repaint them; the line says whether the colors are real pieces that
  // can face those ways, and Done makes the result the start.
  const editLine = () => page.$eval("#edit-status", (e) => e.textContent);
  const doneOff = () => page.$eval("#edit-done", (e) => e.disabled);
  const paint = async (color, slot, face) => {
    await page.click(`[data-paint="${color}"]`);
    await page.locator("#scene").scrollIntoViewIfNeeded();
    const at = await probe("sticker", slot, face);
    // The tap must land on that sticker (it can be hidden after the view turns).
    const there = await probe("at3d", at.x, at.y);
    if (there?.slot !== slot || there?.face !== face) throw new Error(`can't tap ${slot}/${face}: ${JSON.stringify(there)} is drawn there`);
    await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  };
  await page.click("#edit-start");
  const entered = { line: await editLine(), done: !(await doneOff()), inert: await page.$eval("#stack-col", (e) => e.inert) };
  check(/^Valid/.test(entered.line) && entered.done && entered.inert, `edit mode starts valid, with the other controls set aside ("${entered.line}")`);
  await paint("R", "Fx.U", "F");
  const half = { line: await editLine(), off: await doneOff(), drawn: (await probe("at3d", ...Object.values(await probe("sticker", "Fx.U", "F"))))?.color };
  check(/^Not valid: Two extension edges are white and red, but there can be only one like that\. On one of these, the red sticker should probably be green\. Show Hide$/.test(half.line) && half.off && half.drawn === "R", `painting one edge like another is not valid, Done is off, and the paint shows ("${half.line}")`);
  // The glow around a painted sticker shows the paint too (the glow is the only sign
  // of a sticker's color where that face is hidden).
  const paintedGlow = (await probe("glowColors", "Fx.U", "F")).join();
  check(paintedGlow === "R", `the glow of a painted sticker takes the paint (${paintedGlow})`);
  // A problem puts a purple halo on the pieces it names by itself, in the 3D view and
  // on the flat view's faces where they show, without moving the view. In the 3D view it
  // is an outline around a piece that can be seen; one behind the puzzle draws nothing
  // over what is in front of it, and an arrow points around to it instead, which a tap follows.
  // Show (or tapping the line) tumbles the 3D view to show all their stickers, again
  // after any tumble; Hide removes the halo.
  const front = { px3d: await probe("haloPixels", "3d"), arrow: await probe("haloArrow") };
  check(front.px3d > 0 && front.arrow.at === null && front.arrow.behind.length === 0, `pieces that can be seen have an outline and no arrow (${JSON.stringify(front)})`);
  const seenBoth = async () => `${await probe("facesSeen", "Fx.U")},${await probe("facesSeen", "Rx.U")}`;
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click());
  await settle();
  const lit = { slots: (await probe("highlighted")).sort().join(), seen: await seenBoth(), px3d: await probe("haloPixels", "3d"), flatU: await probe("haloPixels", "U"), flatD: await probe("haloPixels", "D"), buttons: await page.$$eval("#edit-status .edit-show", (els) => els.map((e) => e.textContent).join()) };
  check(lit.slots === "Fx.U,Rx.U" && lit.seen === "0,0" && lit.flatU > 0 && lit.flatD === 0 && lit.buttons === "Show,Hide", `a problem haloes the pieces it names by itself, without turning the view (${JSON.stringify(lit)})`);
  const behind = await probe("haloArrow");
  const box = await page.locator("#scene").boundingBox();
  const inView = behind.at && behind.at.x > box.x && behind.at.x < box.x + box.width && behind.at.y > box.y && behind.at.y < box.y + box.height;
  check(lit.px3d === 0 && behind.behind.join() === "Fx.U,Rx.U" && inView, `behind the puzzle they draw nothing over it, and the arrow shows, inside the view (${lit.px3d} pixels, ${JSON.stringify(behind)})`);
  // The arrow is in the scene, starting on the side facing the viewer: tap its middle.
  await page.waitForFunction(() => window.xcubeProbe.haloArrow().opacity === 1);
  const mid = (await probe("haloArrow")).mid;
  await page.mouse.click(mid.x, mid.y);
  await settle();
  await page.waitForFunction(() => window.xcubeProbe.haloArrow().opacity === 0);
  const found = { seen: await seenBoth(), arrow: await probe("haloArrow"), px3d: await probe("haloPixels", "3d") };
  check(found.seen === "2,2" && found.arrow.at === null && found.px3d > 0, `a tap on the arrow turns the view to them, and the arrow goes (${JSON.stringify(found)})`);
  await page.click("#edit-status");
  await settle();
  const shownAt = await seenBoth();
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click());
  await settle();
  await page.click('[data-halo="show"]');
  await settle();
  const back = await seenBoth();
  check(shownAt === "2,2" && back === "2,2", `tapping the line, or Show after a tumble, turns the view to show all their stickers (faces seen ${shownAt}, then ${back})`);
  await page.click('[data-halo="hide"]');
  const unlit = { slots: (await probe("highlighted")).length, px3d: await probe("haloPixels", "3d"), flatU: await probe("haloPixels", "U"), buttons: await page.$$eval("#edit-status .edit-show", (els) => els.map((e) => e.textContent).join()) };
  check(unlit.slots === 0 && unlit.px3d === 0 && unlit.flatU === 0 && unlit.buttons === "Show", `Hide removes the halo (${JSON.stringify(unlit)})`);
  await page.evaluate(() => document.querySelector('[data-view="home"]').click());
  await settle();
  await paint("G", "Rx.U", "R");
  const swapped = { line: await editLine(), off: await doneOff() };
  check(swapped.line === "Valid" && !swapped.off && (await probe("highlighted")).length === 0, `painting the other edge to match makes it valid again, with no halo ("${swapped.line}")`);
  // Hide lasts only until the problem changes: painting back to the hidden problem shows its halo.
  await paint("R", "Rx.U", "R");
  const relit = (await probe("highlighted")).sort().join();
  await paint("G", "Rx.U", "R");
  check(relit === "Fx.U,Rx.U", `a hidden halo comes back when its problem returns after another (${relit})`);
  // The effect switches stay usable while editing; Shading must redraw the edited position.
  await flip("shade", false);
  await flip("shade", true);
  await page.locator("#scene").scrollIntoViewIfNeeded();
  const shadeHit = await probe("at3d", ...Object.values(await probe("sticker", "Fx.U", "F")));
  const afterShade = `${shadeHit?.slot}/${shadeHit?.face} ${shadeHit?.color}`;
  check(afterShade === "Fx.U/F R", `turning Shading off and on while editing keeps the edited drawing (drawn: ${afterShade})`);
  const swipeAt = await probe("sticker", "Fx", "F");
  await swipe(swipeAt, 0, -70);
  check((await probe("turns")) === "", "a swipe while editing doesn't turn a layer");
  await page.evaluate(() => document.querySelector('[data-view="home"]').click()); // the swipe tumbled the view
  await settle();
  await page.click("#edit-done");
  const appliedGlow = [(await probe("glowColors", "Fx.U", "F")).join(), (await probe("glowColors", "Rx.U", "R")).join()].join(" ");
  check(appliedGlow === "R G", `after Done, the moved pieces' glow shows their own colors (${appliedGlow})`);
  const applied = { model: [await probe("model", "Fx.U", "F"), await probe("model", "Rx.U", "R")], label: await page.$eval("#base-label", (e) => e.textContent), inert: await page.$eval("#stack-col", (e) => e.inert) };
  let sw = await sweep3d();
  check(applied.model.join() === "R,G" && applied.label === "Edited" && !applied.inert && sw.wrong.length === 0, `Done makes the edited position the start, drawn as the model has it (${applied.model.join(" ")}, "${applied.label}")`);
  const editedState = await probe("state");
  await page.locator("#scene").scrollIntoViewIfNeeded();
  await page.click("#edit-start");
  await paint("R", "Fx.U", "U"); // flip the white-red edge now at Fx.U in place
  await paint("W", "Fx.U", "F");
  const flipped = await editLine();
  check(/^Not valid: This piece's white sticker has the wrong color\. Its white and red stickers should probably trade places\. Show Hide$/.test(flipped), `an outer edge flipped in place is real, but not possible ("${flipped}")`);
  // With several problems, ‹ and › step through them, and the halo moves with the line
  // without turning the view. Yellow facing away from the core on Rx.U and Fx.UR is wrong
  // too; the line stays on the problem it shows (Rx.U's) when Fx.UR's sorts ahead of it.
  await paint("Y", "Rx.U", "R");
  await page.click('[data-halo="next"]');
  await paint("Y", "Fx.UR", "F");
  const navLine = await editLine();
  const firstLit = (await probe("highlighted")).join();
  const viewBefore = JSON.stringify(await probe("view"));
  await page.click('[data-halo="next"]');
  const stepped = { line: await editLine(), lit: (await probe("highlighted")).join(), still: JSON.stringify(await probe("view")) === viewBefore };
  await page.click('[data-halo="next"]');
  await page.click('[data-halo="next"]');
  const wrapped = (await probe("highlighted")).join();
  const at = (line) => line.match(/‹(\d)\/(\d)›/)?.slice(1).join("/");
  check(firstLit === "Rx.U" && at(navLine) === "3/3" && at(stepped.line) === "1/3" && stepped.lit === "Fx.U" && stepped.still && wrapped === firstLit, `the line stays on its problem when another appears; ‹ and › step through them, moving the halo, not the view (${at(navLine)} ${firstLit}, then ${at(stepped.line)} ${stepped.lit}, then ${wrapped})`);
  await page.click("#edit-cancel");
  sw = await sweep3d();
  const cancelGlow = [(await probe("glowColors", "Fx.U", "U")).join(), (await probe("glowColors", "Fx.U", "F")).join()].join(" ");
  check((await probe("state")) === editedState && sw.wrong.length === 0 && cancelGlow === "W R", `Cancel leaves the position, and its drawing and glow, as they were (glow ${cancelGlow})`);
});

labTest("shape editing: Show and the arrow reach a piece bared by taking an extension piece off", async ({ page, check, probe, gesture, settle }) => {
  // The owner's case: a core edge left with no extensions. The hint halos a glass box in
  // each spot an extension could go; the piece taken off is hidden, not gone, and must not
  // block the view of the box in its spot.
  const tapAt = async ({ x, y }) => {
    await gesture([["pointerdown", x, y], ["pointerup", x, y]]);
    await page.waitForFunction(() => window.xcubeProbe.idle());
  };
  await page.click("#edit-start");
  await page.click('[data-paint="shape"]');
  await tapAt(await probe("sticker", "Fx.U", "F"));
  const line = await page.$eval("#edit-status", (e) => e.textContent);
  const haloed = (await probe("haloed")).sort().join();
  check(/This core edge has no extensions, but it has to have one or two\. Add an extension to this edge/.test(line) && haloed === "Fx.U,UF,Ux.F", `taking the edge's only extension off halos the edge and the spots to fill (${line}, ${haloed})`);
  // From the front, the box where the piece taken off was shows: the hidden piece
  // doesn't block the view of it.
  await page.evaluate(() => document.querySelector('[data-view="front"]').click());
  await settle();
  check((await probe("facesSeen", "Fx.U")) >= 1, `the box in the spot it was taken from counts as seen (${await probe("facesSeen", "Fx.U")} faces)`);
  await page.evaluate(() => document.querySelector('[data-view="back"]').click());
  await settle();
  await page.waitForFunction(() => window.xcubeProbe.haloArrow().opacity === 1);
  await page.click('[data-halo="show"]');
  await settle();
  await page.waitForFunction(() => window.xcubeProbe.haloArrow().opacity === 0, null, { timeout: 5000 }).catch(() => {});
  const after = { seen: (await probe("facesSeen", "Fx.U")) + (await probe("facesSeen", "Ux.F")), arrow: await probe("haloArrow") };
  check(after.seen >= 1 && after.arrow.behind.length === 0 && after.arrow.opacity === 0, `Show turns the view to it, and the arrow goes (${JSON.stringify(after)})`);
});

labTest(
  "info: Copy debug info saves a copy for Claude, and the clock beside Paste lists them back",
  async ({ page, check, probe, settle, gesture }) => {
    // With the shared database (a stand-in here), a copy goes into its "debug" collection,
    // where Claude reads it; only the newest 20 are kept.
    await page.click("#edit-start");
    await page.click('[data-paint="shape"]');
    const at = await probe("sticker", "Fx.U", "F");
    await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
    await settle();
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.resolve(), readText: () => Promise.reject(new Error("denied")) }, configurable: true }));
    for (let k = 0; k < 22; k++) {
      await page.evaluate(() => (document.getElementById("message").textContent = ""));
      if (await page.$eval("#info-pop", (e) => e.hidden)) await page.click("#info-btn");
      await page.click("#copy-debug");
      await page.waitForFunction(() => /saved for Claude at \w{3} \d+, \d{4}, \d+:\d\d:\d\d/.test(document.getElementById("message").textContent), null, { timeout: 5000 });
    }
    const closed = await page.$eval("#info-pop", (e) => e.hidden);
    check(closed, "Copy debug info closes the ⓘ panel, so its message shows");
    const kept = await page.evaluate(() => [...window.__fakeDb.debug.values()].map((d) => ({ edit: JSON.parse(d.json).edit?.removed?.join(), source: d.source, at: typeof d.savedAt })));
    check(kept.length === 20 && kept.every((d) => d.edit === "Fx.U" && d.source === "page" && d.at === "number"), `copies are saved for Claude, the newest 20 kept (${kept.length}, ${JSON.stringify(kept[0])})`);
    await page.click("#edit-cancel");
    await settle();
    // The clock beside Paste debug info lists the saved copies by time, and one tap puts one back.
    if (await page.$eval("#info-pop", (e) => e.hidden)) await page.click("#info-btn");
    await page.click("#debug-history");
    await page.waitForSelector("#debug-list:not([hidden]) button", { timeout: 5000 });
    const items = await page.$$eval("#debug-list button", (bs) => bs.map((b) => b.textContent));
    await page.click("#debug-list button");
    await settle();
    const back = { removed: (await probe("shapeEdit"))?.removed.join(), open: !(await page.$eval("#info-pop", (e) => e.hidden)) };
    check(items.length === 20 && items.every((t) => /\d{4}/.test(t) && /\d:\d\d:\d\d/.test(t)) && back.removed === "Fx.U" && !back.open, `the clock lists the saved copies by date and time to the second, and a tap puts one back (${JSON.stringify({ items: items.length, first: items[0], back })})`);
    // An iPad names itself a Mac; its touch points, kept with the debug info, tell it apart.
    const touch = JSON.parse(await probe("debugInfo")).device.touch;
    await page.evaluate(() => {
      const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
      const add = (touch, at) => window.__fakeDb.debug.set(`t${at}`, { json: JSON.stringify({ lab: "x-cube debug 1", device: { agent: mac, touch } }), savedAt: at, source: "page" });
      add(5, Date.now() + 2000);
      add(0, Date.now() + 1000);
    });
    await page.click("#info-btn");
    await page.click("#debug-history");
    await page.waitForSelector("#debug-list:not([hidden]) button", { timeout: 5000 });
    const named = await page.$$eval("#debug-list button", (bs) => bs.slice(0, 2).map((b) => b.textContent.split(" · ")[1]));
    check(typeof touch === "number" && named.join() === "iPad,Mac", `debug info keeps the touch points, and a Mac with them is listed as an iPad (${JSON.stringify({ touch, named })})`);
    // Clear saved debug info: the first tap asks "Clear?"; the second reads "Clearing…",
    // with the list set aside, while every copy is deleted at once; the list closing says
    // it's done. If the database refuses, it says so beside the clock and keeps the list.
    await page.click("#debug-clear");
    const asked = await page.$eval("#debug-clear", (e) => ({ armed: e.classList.contains("armed"), text: e.textContent }));
    const before = await page.evaluate(() => window.__fakeDb.debug.size);
    // The deletes wait until the test has read the button, so a slow runner can't skip "Clearing…".
    const holdDeletes = () => page.evaluate(() => { window.__deleteHold = new Promise((r) => (window.__releaseDeletes = r)); });
    await page.evaluate(() => { window.__deleteFail = true; window.__maxInFlight = 0; });
    await holdDeletes();
    await page.click("#debug-clear");
    const during = await page.evaluate(() => ({ text: document.getElementById("debug-clear").textContent, faded: document.getElementById("debug-list").classList.contains("clearing") }));
    await page.evaluate(() => window.__releaseDeletes());
    await page.waitForFunction(() => document.getElementById("debug-clear").classList.contains("failed"), null, { timeout: 5000 });
    const failed = await page.evaluate(() => ({ text: document.getElementById("debug-clear").textContent, list: !document.getElementById("debug-list").hidden, faded: document.getElementById("debug-list").classList.contains("clearing"), left: window.__fakeDb.debug.size }));
    check(asked.armed && asked.text === "Clear?" && during.text === "Clearing…" && during.faded && failed.text === "Not cleared" && failed.list && !failed.faded && failed.left === before, `if the database refuses, the clear says so beside the clock and keeps the list (${JSON.stringify({ asked, during, failed, before })})`);
    await page.evaluate(() => { window.__deleteFail = false; window.__maxInFlight = 0; });
    await holdDeletes();
    await page.click("#debug-clear");
    await page.click("#debug-clear");
    const clearing = await page.$eval("#debug-clear", (e) => e.textContent);
    await page.evaluate(() => window.__releaseDeletes());
    await page.waitForFunction(() => window.__fakeDb.debug.size === 0 && document.getElementById("debug-list").hidden, null, { timeout: 5000 });
    const gone = await page.evaluate(() => ({ drawn: getComputedStyle(document.getElementById("debug-list")).display !== "none", btn: document.getElementById("debug-clear").hidden, msg: document.getElementById("message").textContent, atOnce: window.__maxInFlight }));
    check(clearing === "Clearing…" && !gone.drawn && gone.btn && !/clear/i.test(gone.msg) && gone.atOnce === before, `the clear deletes every copy at once, and the list closing is the confirmation (${JSON.stringify({ clearing, gone, before })})`);
  },
  {
    // A stand-in for the shared database: collections of documents in memory.
    initScript: () => {
      const cols = {};
      let n = 0;
      const col = (name) => (cols[name] ??= new Map());
      const snapOf = (entries) => ({ docs: entries.map(([id, data]) => ({ id, data: () => data })), metadata: { fromCache: false } });
      const query = (name, ord, lim) => ({
        orderBy: (f, dir = "asc") => query(name, [f, dir], lim),
        limit: (k) => query(name, ord, k),
        get: async () => {
          const e = [...col(name)].map(([id, d], i) => [id, d, i]);
          if (ord) e.sort((a, b) => (((a[1][ord[0]] ?? 0) - (b[1][ord[0]] ?? 0)) || a[2] - b[2]) * (ord[1] === "desc" ? -1 : 1));
          const out = e.map(([id, d]) => [id, d]);
          return snapOf(lim ? out.slice(0, lim) : out);
        },
        onSnapshot: (next) => {
          next(snapOf([...col(name)]));
          return () => {};
        },
      });
      const db = {
        collection: (name) => ({
          ...query(name),
          add: async (data) => {
            const id = `d${++n}`;
            col(name).set(id, data);
            return { id };
          },
          // Deletes can be held until a test lets them go (__deleteHold, a promise) or refused
          // (__deleteFail); __inFlight and __maxInFlight count how many run at once.
          doc: (id) => ({
            delete: async () => {
              window.__inFlight = (window.__inFlight ?? 0) + 1;
              window.__maxInFlight = Math.max(window.__maxInFlight ?? 0, window.__inFlight);
              try {
                await window.__deleteHold;
                if (window.__deleteFail) throw new Error("refused");
                col(name).delete(id);
              } finally {
                window.__inFlight--;
              }
            },
          }),
        }),
      };
      window.__fakeDb = cols;
      window.claude = { use: async (x) => (x === "db" ? db : null) };
    },
  },
);

labTest("info: debug edits use each puzzle's colors", async ({ page, check, probe, settle }) => {
  for (const id of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", id);
    await settle();
    if (await page.locator("#edit-start").isHidden()) continue;
    await page.click("#edit-start");
    if (await page.locator("#edit-palette").isHidden()) {
      await page.click("#edit-cancel");
      continue;
    }
    const saved = JSON.parse(await probe("debugInfo"));
    const palette = await page.locator('.palette [data-paint]:not([data-paint="shape"])').evaluateAll((buttons) => buttons.map((b) => b.dataset.paint));
    await page.click("#edit-cancel");
    const paste = async (value) => {
      await page.evaluate((j) => Object.defineProperty(navigator, "clipboard", { value: { readText: () => Promise.resolve(j) }, configurable: true }), JSON.stringify(value));
      await page.click("#info-btn");
      await page.click("#paste-debug");
      await settle();
      return page.locator("#message").textContent();
    };
    const bad = structuredClone(saved);
    const wrong = "WYGBROP".split("").find((c) => !palette.includes(c)) ?? "Z";
    if (bad.edit.placement?.colors) {
      const color = bad.edit.placement.colors.find((entry) => Object.keys(entry).length);
      color[Object.keys(color)[0]] = wrong;
    } else bad.edit.colors = wrong + bad.edit.colors.slice(1);
    await paste(bad);
    check(await page.locator("#debug-text").isVisible(), `${id}: rejects another puzzle's color`);
    if (await page.locator("#info-pop").isVisible()) await page.click("#info-btn");
    check(/Debug info put back/.test(await paste(saved)), `${id}: restores an edit`);
    await page.click("#edit-cancel");
    await settle();
  }
}, { url: hostedUrl });

labTest("info: debug info records the last taps, and those from before a reload", async ({ page, check, probe, settle }) => {
  await page.click("#info-btn");
  await settle();
  const taps = JSON.parse(await probe("debugInfo")).taps;
  const click = taps.findLast((t) => t.e === "click");
  check(taps.some((t) => t.e === "down" && t.on.endsWith("#info-btn")) && click?.on.endsWith("#info-btn") && click.info === true && click.zoom === 1,
    `a tap on the 3D view's ⓘ is recorded with what it landed on, the page's zoom, and the panel open after it (${JSON.stringify(taps)})`);
  await page.click("#info-btn");
  await page.waitForTimeout(1200);
  await reloadFresh(page);
  await page.waitForFunction(() => window.xcubeProbe?.drawCount().view > 0);
  const after = JSON.parse(await probe("debugInfo"));
  const before = after.earlierTaps?.taps ?? [];
  check(before.filter((t) => t.e === "click" && t.on.endsWith("#info-btn")).map((t) => t.info).join() === "true,false",
    `after a reload, the taps from before it come back as earlierTaps (${JSON.stringify(before)})`);
}, { url: hostedUrl });

labTest("info: debug info restores a paused turn and its remaining playback", async ({ page, check, probe, settle }) => {
  const pause = async () => {
    await page.waitForFunction(() => { const t = window.xcubeProbe.turning(); return t.done > .12 && t.done < .85; }, null, { timeout: 15000 });
    await page.evaluate(() => {
      const c = document.getElementById("scene"), r = c.getBoundingClientRect();
      for (const type of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: r.left + 25, clientY: r.bottom - 25, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
    });
  };
  await page.$eval("#speed", el => { el.value = "20"; el.dispatchEvent(new Event("input")); });
  for (const [id, turns, groups, direction] of [
    ["cube3", "R U", undefined, "forward"],
    ["pyraminx", "U R", undefined, "backward"],
    ["pyraminx", "U Uv' R", [[0, 2]], "forward"],
  ]) {
    await page.selectOption("#puzzle-picker", id);
    await settle();
    const base = JSON.parse(await probe("debugInfo"));
    const cursor = direction === "backward" ? 2 : 0;
    await probe("restoreDebug", JSON.stringify({ ...base, turns, turnGroups: groups, cursor }));
    await settle();
    await page.evaluate(id => document.getElementById(id).click(), direction === "backward" ? "rewind" : "last");
    await pause();
    const saved = await probe("debugInfo"), dump = JSON.parse(saved);
    const pose = await probe("turnPose"), before = await probe("turning");
    check(before.paused && dump.pausedTurn?.current?.progress > 0 && dump.pausedTurn.queue.length === 1,
      `${id} ${direction}: the pause records the displayed turn and queued turn`);
    await probe("restoreDebug", JSON.stringify({ ...dump, pausedTurn: undefined }));
    await probe("restoreDebug", saved);
    const restored = await probe("turning"), again = JSON.parse(await probe("debugInfo"));
    check(restored.paused && JSON.stringify(await probe("turnPose")) === JSON.stringify(pose) &&
      JSON.stringify(again.pausedTurn) === JSON.stringify(dump.pausedTurn),
      `${id} ${direction}: restoring the dump reproduces the exact paused pose and playback`);
    await page.evaluate(() => {
      const c = document.getElementById("scene"), r = c.getBoundingClientRect();
      for (const type of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: r.left + 25, clientY: r.bottom - 25, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
    });
    await settle();
    const finished = JSON.parse(await probe("debugInfo"));
    check(finished.cursor === (direction === "backward" ? 0 : (groups ? 3 : 2)) && !finished.pausedTurn,
      `${id} ${direction}: playback continues through the remaining turn`);
  }
}, { motion: true, url: hostedUrl });

labTest("info: debug info put back gives the same debug info, on every puzzle", async ({ page, check, probe, settle, play }) => {
  // Debug info is a restart dump: copied (A), put back, and copied again (B), A equals B, but
  // for what changes by itself (the time, the device, the taps, the shaders' timings).
  const changing = new Set(["at", "device", "taps", "earlierTaps", "shaderWarmup", "timingAudit"]);
  const info = async () => JSON.parse(await probe("debugInfo"));
  const roundTrip = async (what) => {
    await settle();
    const a = await info();
    await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(a));
    const differ = (b) => Object.keys({ ...a, ...b }).filter((k) => !changing.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    // Steps come back as plans reach them: wait until B equals A, or stops changing.
    let b, last = "";
    for (let k = 0; k < 40; k++) {
      await settle();
      b = await info();
      const now = JSON.stringify(differ(b).map((key) => b[key]));
      if (!differ(b).length || now === last) break;
      last = now;
      await page.waitForTimeout(250);
    }
    const off = differ(b);
    check(!off.length, `${what}: the same after being put back${off.length ? " (" + off.map((k) => `${k}: ${JSON.stringify(a[k])} became ${JSON.stringify(b[k])}`).join("; ") + ")" : ""}`);
    return b;
  };
  const startSolve = async () => {
    await page.click('[data-tab="solve"]');
    await page.click("#next-step");
    await page.locator("#lost").waitFor({ state: "visible" });
    await settle();
  };
  const stopSolve = async () => {
    await page.evaluate(() => document.getElementById("guide-stop").click());
    await page.evaluate(() => document.getElementById("confirm-yes")?.click());
    await settle();
  };
  const boxes = () => page.$$eval("#history .step-box", (els) => els.length);

  // Scrambled far enough that the plan is still being made when the first step comes back.
  await play("R U F' L2 D B R' U2 F D' L B2 R U' F2 D L' B U R2");
  await startSolve();
  await page.click("#fwd");
  await roundTrip("an X-Cube solve part-way through a step");
  await stopSolve();
  const stopped = await roundTrip("an X-Cube solve that was stopped");
  check(!stopped.solving && await boxes() === 1 && !(await page.evaluate(() => document.getElementById("guide").classList.contains("solving"))),
    "a stopped solve's step is back in its box in the turn list, and the solve stays stopped");
  // A stopped solve's step can be shown again from its tag, the solve still stopped.
  await page.click("#history .step-tag");
  await settle();
  const tapped = await roundTrip("a stopped solve's step shown again from its tag");
  check(!tapped.solving && tapped.steps[0]?.shown && await page.$$eval("#history .step-box.on", (els) => els.length) === 1,
    `the step shown again is back and marked, the solve still stopped (${JSON.stringify(tapped.steps)})`);
  // Once its steps are back, nothing goes on planning the rest of a stopped solve (from a fresh
  // page, as after a reload, so no plan made before is at hand).
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
  await page.evaluate(() => document.getElementById("resume-no").click());
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(stopped));
  await page.waitForFunction(() => document.querySelectorAll("#history .step-box").length === 1 && !document.getElementById("guide").classList.contains("solving"), null, { timeout: 30000 });
  check(!(await probe("planRunning")), "once a stopped solve's steps are back, the rest of it isn't planned");
  await page.click('[data-tab="start"]');
  await page.click("#edit-start");
  await page.evaluate(() => document.querySelector('[data-paint="Y"]').click());
  await roundTrip("an X-Cube edit opened after a solve was stopped");
  await page.click("#edit-cancel");
  await settle();

  await page.selectOption("#puzzle-picker", "cube3");
  await settle();
  await play("R U R' F");
  await startSolve();
  await roundTrip("a 3x3x3 solve");
  await stopSolve();
  await roundTrip("a 3x3x3 solve that was stopped");

  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await play("R U R' F");
  await startSolve();
  await roundTrip("an Axis Cube solve");
  await page.click("#lost");
  await settle();
  if ((await probe("lost")).phase === "last") {
    await page.locator("#lost-opts .lost-turn.primary").click();
    await settle();
  }
  await probe("lostPick", 1);
  for (let k = 0; k < 3 && (await probe("lost")).phase !== "confirm"; k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  await roundTrip("an Axis Cube's Lost? after a few answers");
  await page.click('#lost-box [data-lost="cancel"]');
  await settle();
  await stopSolve();
  await page.click('[data-tab="start"]');
  await page.click("#edit-start");
  await page.click("#placement-next");
  await page.locator("#placement-list [data-piece]").first().click();
  await roundTrip("an Axis Cube edit");
}, { url: hostedUrl });

labTest("info: Paste debug info puts back an edit that isn't valid", async ({ page, check, probe, settle, gesture }) => {
  // An edit whose shape isn't valid has no state code; its debug info is the way back to it.
  await page.click("#edit-start");
  await page.click('[data-paint="shape"]');
  const at = await probe("sticker", "Fx.U", "F");
  await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  await settle();
  const json = await probe("debugInfo");
  const line = await page.$eval("#edit-status", (e) => e.textContent);
  await page.click("#edit-cancel");
  await settle();
  const message = () => page.$eval("#message", (e) => e.textContent);
  const putBack = async () => ({ removed: (await probe("shapeEdit"))?.removed.join(), line: await page.$eval("#edit-status", (e) => e.textContent), message: await message(), open: !(await page.$eval("#info-pop", (e) => e.hidden)) });
  // From the clipboard.
  await page.evaluate((j) => Object.defineProperty(navigator, "clipboard", { value: { readText: () => Promise.resolve(j), writeText: () => Promise.resolve() }, configurable: true }), json);
  await page.click("#info-btn");
  await page.click("#paste-debug");
  await settle();
  const read = await putBack();
  check(read.removed === "Fx.U" && read.line === line && /Debug info put back/.test(read.message) && !read.open, `Paste debug info puts the edit back from the clipboard, and closes the panel (${JSON.stringify(read)})`);
  await page.click("#edit-cancel");
  await settle();
  // Where the clipboard can't be read, the field takes it, and refuses what isn't debug info.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { readText: () => Promise.reject(new Error("denied")) }, configurable: true }));
  await page.click("#info-btn");
  await page.click("#paste-debug");
  const field = await page.$eval("#debug-text", (f) => ({ shown: !f.hidden, editable: !f.readOnly }));
  await page.fill("#debug-text", "not debug info");
  const refused = await message();
  // Words around it, as in a message to a developer, are left out.
  await page.fill("#debug-text", `Here is what I saw {see below}:\n${json}\nWhat do you think?`);
  await settle();
  const typed = await putBack();
  check(field.shown && field.editable && /That isn't debug info/.test(refused) && typed.removed === "Fx.U" && typed.line === line, `without the clipboard the field takes it, refusing other text (${JSON.stringify({ field, refused, typed })})`);
});

labTest("info: Paste debug info without solve answers restores each solve with the defaults", async ({ page, check, probe, play, settle }) => {
  const { next } = guideHelpers(page, settle);
  for (const { id, question, fallback, preference, key } of [
    { id: "xcube", question: "order", fallback: "kinds", preference: "layers", key: "xcube.guideMode" },
    { id: "cube3", question: "startFrom", fallback: "white", preference: "top", key: "xcube.solve.cube3.startFrom" },
  ]) {
    await page.selectOption("#puzzle-picker", id);
    await page.click('[data-tab="turn"]');
    await play(id === "xcube" ? "R" : "R U F x");
    await page.click('[data-tab="solve"]');
    await next();
    const saved = JSON.parse(await probe("debugInfo"));
    check(saved.steps.length === 1 && saved.solveAnswers[question] === fallback, `${id}: saved a step with the default answer`);
    delete saved.solveAnswers;
    if (id === "cube3") saved.solveTop = "G";
    saved.order = "layers";
    await page.click("#guide-stop");
    await page.click("#confirm-yes");
    await page.click(`[data-guide-answer="${preference}"]`);

    await page.evaluate((json) => Object.defineProperty(navigator, "clipboard", {
      value: { readText: async () => json }, configurable: true,
    }), JSON.stringify(saved));
    await page.click("#info-btn");
    await page.click("#paste-debug");
    await settle();
    const restored = JSON.parse(await probe("debugInfo"));
    check(restored.solving && restored.solveAnswers[question] === fallback &&
      restored.steps.length === 1 && restored.steps[0].alg === saved.steps[0].alg &&
      (id !== "cube3" || restored.solveTop === "W"), `${id}: pasted the solve and its step using the default answer`);
    check(await page.evaluate((key) => localStorage.getItem(key), key) === preference, `${id}: the device keeps its chosen answer`);
    await page.click("#guide-stop");
    await page.click("#confirm-yes");
  }
}, { url: hostedUrl });

labTest("info: a restored solve whose steps the solver no longer plans can go on with Next step", async ({ page, check, probe, settle }) => {
  // The owner's Axis Cube solve, saved at step 3 of a plan made before the first layer's
  // center joined its edges: none of its steps comes back, and five of its turns are unplayed.
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:DSCK YWPL ZDGE BUMC RHOP FEGY", turns: "U L' U F' L' U R D R'", cursor: 4,
    solving: true, solveAnswers: {}, solveTop: 21, order: "kinds",
    steps: [{ index: 1, stage: "cubeTopEdges", start: 0, alg: "U L'", shown: false }, { index: 2, stage: "cubeTopEdges", start: 2, alg: "U F'", shown: false },
      { index: 3, stage: "cubeTopEdges", start: 4, alg: "L' U", shown: true }] }));
  const said = await page.waitForFunction(() => /Solve restored/.test(document.getElementById("message").textContent ?? "") && document.getElementById("message").textContent, null, { timeout: 30000 })
    .then((h) => h.jsonValue(), () => "");
  await settle();
  check(/0 of 3 steps\. The solver plans the others differently now/.test(said), `the message says the steps didn't come back, and why ("${said}")`);
  const info = JSON.parse(await probe("debugInfo"));
  check(info.solving && info.steps.length === 0 && info.cursor === 4, `the solve goes on, with no steps (${JSON.stringify({ solving: info.solving, steps: info.steps.length, cursor: info.cursor })})`);
  check(await page.$eval("#next-step", (b) => !b.disabled), "Next step isn't held back by the turns no step holds");
  await guideHelpers(page, settle).next();
  const g = await probe("guide");
  const after = JSON.parse(await probe("debugInfo"));
  check(g?.stage === "cubeTopEdges" && after.steps.length === 1 && after.cursor === 4 && after.turns.split(" ").length === 4 + g.alg.split(" ").length,
    `Next step loads a step from the position shown, in place of the leftover turns (${g?.alg}; ${after.turns})`);
});

labTest("info: Paste debug info puts a solve's steps back, so Next step and Lost? go on from there", async ({ page, check, probe, settle }) => {
  // A play-tester's solve, ten steps in (corners, then edges), with the last step shown.
  const debug = {"lab":"x-cube debug 1","base":"X2:ZWWP GERE AWYC PYYQ PAJE XPAA NMEY ZLPZ PRKV ICYH NWOJ","turns":"U' D R U2 F L B R U' L2 U2 L2 U R2 U x2 l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F' L' F r F' L F r' U r l U l' F R F' l F R' F' U' l'","cursor":66,"current":"X2:RGDF GHXZ IFKR BYGR HSGS CZWX UPAH UNSQ ZCXN SOYI NNXI","view":[0.23561,-0.29558,-0.07547,0.92273],"solving":true,"order":"kinds","steps":[{"index":1,"stage":"shape","start":0,"alg":"U' D R","shown":false},{"index":2,"stage":"shape","start":3,"alg":"U2 F L","shown":false},{"index":3,"stage":"shape","start":6,"alg":"B R","shown":false},{"index":4,"stage":"core","start":8,"alg":"U' L2 U2","shown":false},{"index":5,"stage":"core","start":11,"alg":"L2 U R2","shown":false},{"index":6,"stage":"parity","start":14,"alg":"U","shown":false},{"index":7,"stage":"regrip","start":15,"alg":"x2","shown":false},{"index":8,"stage":"corners","start":16,"alg":"[l U: l' (F R F') l (F R' F')]","shown":false},{"index":9,"stage":"regrip","start":28,"alg":"y","shown":false},{"index":10,"stage":"corners","start":29,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":11,"stage":"regrip","start":41,"alg":"x2","shown":false},{"index":12,"stage":"corners","start":42,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":13,"stage":"corners","start":54,"alg":"[l U: l' (F R F') l (F R' F')]","shown":true}],"edit":null};
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug));
  const back = await page.waitForFunction(() => {
    const steps = JSON.parse(window.xcubeProbe.debugInfo()).steps;
    return steps.length === 13 && steps;
  }, null, { timeout: 20000 }).then((h) => h.jsonValue(), () => null);
  await settle();
  const info = JSON.parse(await probe("debugInfo"));
  check(JSON.stringify(back) === JSON.stringify(debug.steps) && info.solving && info.cursor === 66 && info.current === debug.current, `the steps, the turns and the position come back (${JSON.stringify({ steps: back?.length, solving: info.solving, cursor: info.cursor })})`);
  const said = await page.$eval("#message", (e) => e.textContent);
  check(/Solve restored: 13 steps/.test(said), `a message says so ("${said}")`);
  await page.evaluate(() => (document.getElementById("guide").open = true));
  check(await page.$eval("#lost", (b) => !b.disabled && !b.hidden), "Lost? can be asked from there");
  await guideHelpers(page, settle).next();
  const next = await page.waitForFunction(() => {
    const steps = JSON.parse(window.xcubeProbe.debugInfo()).steps;
    return steps.length === 14 && steps[13];
  }, null, { timeout: 20000 }).then((h) => h.jsonValue(), () => null);
  check(next?.index === 14 && next.start === 66, `Next step goes on with step 14 (${JSON.stringify(next)})`);
});

labTest("info: the help says what taps and drags do in each mode, and Copy debug info puts an edit back", async ({ page, check, probe, play, settle, gesture }) => {
  const help = async () => {
    if (await page.$eval("#info-pop", (p) => p.hidden)) await page.click("#info-btn");
    const text = await page.$eval("#info-text", (e) => e.textContent);
    await page.keyboard.press("Escape");
    return text;
  };
  const plain = await help();
  await play("R U");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  const solve = await help();
  await page.click("#guide-stop");
  await page.click("#confirm-yes");
  await page.click(`[data-tab="start"]`);
  await page.click("#edit-start");
  const paint = await help();
  await page.click('[data-paint="shape"]');
  const shape = await help();
  check(
    /Swipe on the puzzle to turn a layer/.test(plain) && !/During a solve step/.test(plain) && /During a solve step/.test(solve) && /Editing the puzzle\. Tap a sticker to give it the picked color/.test(paint) && !/Swipe on the puzzle/.test(paint) && /Tap a piece to remove it, or tap a gray box to add one/.test(shape),
    `the help follows the mode (${[plain, solve, paint, shape].map((t) => t.slice(0, 40)).join(" | ")})`,
  );
  check([plain, solve].every((t) => /Double tap the grip to reset it back to the default/.test(t)), "the help says how to put back the 3D view's height");
  check(/circled has a purple ring around it/.test(paint) && !/white ring/.test(paint), "the editing help gives the circling ring's color, purple");
  // An edit whose shape isn't valid, copied and put back.
  const at = await probe("sticker", "Fx.U", "F");
  await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  await page.waitForFunction(() => window.xcubeProbe.idle());
  const before = await page.$eval("#edit-status", (e) => e.textContent);
  const json = await probe("debugInfo");
  const info = JSON.parse(json);
  check(info.edit?.removed.join() === "Fx.U" && info.edit.tool === "shape" && typeof info.turns === "string", `the debug info holds the edit (${JSON.stringify({ removed: info.edit?.removed, tool: info.edit?.tool, problems: info.edit?.problems.length })})`);
  await page.click("#edit-cancel");
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), json);
  await settle();
  const back = await probe("shapeEdit");
  const line = await page.$eval("#edit-status", (e) => e.textContent);
  check(back?.removed.join() === "Fx.U" && line === before, `restoring it puts the edit back as it was (${JSON.stringify(back?.removed)}, "${line}")`);
  await page.click("#info-btn");
  await page.click("#copy-debug");
  const said = await page.waitForFunction(() => /Debug info copied/.test(document.getElementById("message").textContent), null, { timeout: 5000 }).then(() => true, () => false);
  check(said, "Copy debug info says it copied");
  // With no clipboard at all, the text stays on screen, selected, to copy by hand.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true });
    document.execCommand = () => false;
  });
  await page.click("#info-btn");
  await page.click("#copy-debug");
  const shown = await page.waitForFunction(() => /Select and copy the debug info/.test(document.getElementById("message").textContent), null, { timeout: 5000 }).then(() => true, () => false);
  const field = await page.$eval("#debug-text", (f) => ({ hidden: f.hidden, edit: JSON.parse(f.value).edit?.removed?.join(), selected: f.selectionEnd - f.selectionStart === f.value.length }));
  const open = !(await page.$eval("#info-pop", (p) => p.hidden));
  check(shown && open && !field.hidden && field.edit === "Fx.U" && field.selected, `without a clipboard the panel stays open and the debug info stays shown and selected (${JSON.stringify({ shown, open, ...field })})`);
});

labTest("shape editing: a tap changes only what it taps, paint stays on its spot, and the shape may be wrong for a while", async ({ page, check, probe, gesture }) => {
  const editLine = () => page.$eval("#edit-status", (e) => e.textContent);
  const idle = () => page.waitForFunction(() => window.xcubeProbe.idle());
  const tapAt = async ({ x, y }) => {
    await gesture([["pointerdown", x, y], ["pointerup", x, y]]);
    await idle();
  };
  const tapSticker = async (slot, face) => {
    await page.locator("#scene").scrollIntoViewIfNeeded();
    const at = await probe("sticker", slot, face);
    const there = await probe("at3d", at.x, at.y);
    // An unpainted sticker has a dashed editor overlay. The ID pass renders that
    // overlay opaque even at its transparent center; the painting check below still
    // verifies that the tap reached this sticker.
    const unpainted = there?.slot === "editor" && await probe("editFace", slot, face) === "unpainted";
    if (!unpainted && (there?.slot !== slot || there?.face !== face)) throw new Error(`can't tap ${slot}/${face}: ${JSON.stringify(there)} is drawn there`);
    await tapAt(at);
  };
  const tool = (t) => page.click(`[data-paint="${t}"]`);
  const start = await probe("state");
  const label = await page.$eval("#edit-start", (b) => b.textContent.trim());
  await page.click("#edit-start");
  await tool("shape");
  const fresh = await probe("shapeEdit");
  check(
    /Edit puzzle$/.test(label) && fresh.spots.length === 18 && fresh.spots.every((t) => /^[UD]x/.test(t)) && fresh.removed.length + fresh.added.length === 0 && /^Valid/.test(await editLine()),
    `Edit puzzle opens on the puzzle as it is, and the Shape tool marks the empty spots a tap can fill (${label}; ${fresh.spots})`,
  );
  // A piece put in where it makes a fifth double edge is a blank (the shape is wrong); the
  // flat view shows it, as the 3D view does. A tap on it takes it away again.
  const editorCells = async () => (await probe("flatFace", "U")).flat().filter((c) => c?.slot === "editor").length;
  const before = await editorCells();
  await tapAt(await probe("spot", "Ux.F"));
  const blank = { added: (await probe("shapeEdit")).added.join(), before, cells: await editorCells() };

  await tapAt(await probe("spot", "Ux.F"));
  check(blank.added === "Ux.F" && blank.cells > blank.before && (await probe("shapeEdit")).added.length === 0, `a piece put in while the shape is wrong shows in the flat view, and a tap takes it away (${JSON.stringify(blank)})`);
  // Two problems that name no pieces: › steps from one to the other and back.
  await tapAt(await probe("spot", "Ux")); // a fifth extension center
  await tapAt(await probe("spot", "Ux.F")); // and a fifth double edge
  const steps = [await editLine()];
  for (let k = 0; k < 2; k++) {
    await page.click('[data-halo="next"]');
    steps.push(await editLine());
  }
  check(
    steps[0] !== steps[1] && steps.slice(0, 2).every((t) => /^Not valid: Five (core edges|centers) .*‹[12]\/2›( Show Hide)?$/.test(t)) && steps[2] === steps[0],
    `› steps through problems that name no pieces (${steps.join(" | ")})`,
  );
  // Five core edges with two extensions each: the hint names the extension pieces one of
  // which should come off, the two over UF (enclosed on every side, with the piece just
  // put over it) among them, and halos them, never the core edge nothing shows.
  if (!/Five core edges/.test(await editLine())) await page.click('[data-halo="next"]');
  const edges = { named: await probe("highlighted"), haloed: await probe("haloed"), line: await editLine() };
  check(
    /One of these extensions should probably be removed/.test(edges.line) && !edges.haloed.includes("UF") && ["Fx.U", "Ux.F"].every((t) => edges.haloed.includes(t)),
    `the extension pieces to take off are haloed, not the core edge they hide (${JSON.stringify(edges)})`,
  );
  // The piece put in is a blank until the shape is right: it is outlined too, and from
  // below, where it can't be seen, the arrow counts it.
  const rimmed = await probe("outlined");
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click());
  await page.waitForFunction(() => window.xcubeProbe.idle());
  const below = (await probe("haloArrow")).behind;
  check(rimmed.includes("Ux.F") && below.includes("Ux.F"), `the blank put in is outlined, and the arrow points to it when it can't be seen (${JSON.stringify({ rimmed, below })})`);
  await page.evaluate(() => document.querySelector('[data-view="home"]').click());
  await page.waitForFunction(() => window.xcubeProbe.idle());
  await tapAt(await probe("spot", "Ux.F"));
  await tapAt(await probe("spot", "Ux"));
  check((await probe("shapeEdit")).added.length === 0, "a tap on each blank takes it away again");
  // One of two extension pieces on a core edge goes away alone, keeping the other's paint;
  // its color away from the core stays with its spot, and the core edge it bares shows its
  // own color, none here (no core piece shows green).
  await tapSticker("Fx.R", "F");
  const one = { e: await probe("shapeEdit"), line: await editLine(), kept: await probe("painted", "Rx.F", "R"), gone: await probe("painted", "Fx.R", "F"), fell: await probe("painted", "FR", "F") };
  check(
    one.e.removed.join() === "Fx.R" && one.e.spots.includes("Fx.R") && one.line.startsWith("Not valid: Only three core edges have two extensions, but there must be four. An extension should probably be added in one of these spots.") && one.kept === "R" && one.gone === "G" && one.fell === null,
    `a tap takes one piece away, its color stays with its spot, the core edge it bares shows its own (none), and the line says what the shape lacks (${JSON.stringify(one)})`,
  );
  // A tap on an empty spot puts a piece there; the shape is right again, made of real pieces, with stickers to paint.
  await tapAt(await probe("spot", "Ux.F"));
  const two = { e: await probe("shapeEdit"), line: await editLine(), done: await page.$eval("#edit-done", (b) => b.disabled), filled: [await probe("filled", "Ux.F"), await probe("filled", "Fx.R")].join(), took: await probe("painted", "Ux.F", "U") };
  check(
    two.e.removed.length + two.e.added.length === 0 && two.filled === "true,false" && two.took === null && /^Not valid: /.test(two.line) && two.e.unpainted > 0 && two.e.outlines === two.e.unpainted && two.done,
    `filling a spot makes the shape right, the piece put in has no color yet facing away from the core (not the white it covers); each sticker not painted yet is a dashed outline, and Done waits for them (${JSON.stringify(two)})`,
  );
  // An extension piece on a core corner comes and goes alone too; the line names the corner.
  await tapSticker("Fx.UR", "F");
  const corner = { removed: (await probe("shapeEdit")).removed.join(), line: await editLine(), stays: await probe("filled", "Rx.UF") };
  await tapAt(await probe("spot", "Fx.UR"));
  check(
    corner.removed === "Fx.UR" && corner.stays && /^Not valid: This core corner has only one extension, but it has to have two\./.test(corner.line) && (await probe("filled", "Fx.UR")),
    `a tap takes an extension piece off a core corner without turning anything, and a tap on its spot puts it back (${JSON.stringify(corner)})`,
  );
  // A sticker can be painted while the shape is wrong.
  await tapSticker("Fx.L", "F");
  await tool("R");
  await tapSticker("Ux.F", "U");
  const wrong = { e: await probe("shapeEdit"), painted: await probe("painted", "Ux.F", "U"), line: await editLine() };
  check(wrong.e.removed.join() === "Fx.L" && wrong.painted === "R" && /^Not valid: Only three core edges/.test(wrong.line), `a sticker takes paint while the shape is wrong (${JSON.stringify(wrong)})`);
  // The flat view shows what the editor draws over the puzzle too: a piece put in while
  // the shape is wrong, with its stickers.

  await page.click("#edit-cancel");
  await idle();
  check((await probe("state")) === start && (await probe("filled", "Fx.R")), "Cancel leaves the position as it was");
  // Taken away and put back, a piece gets all its colors back: its side colors fell onto
  // what it bared and it takes them from what it covers, and its color away from the core
  // stayed with its spot; the core corner's face it bared shows its own color, none here.
  await page.click("#edit-start");
  await tool("shape");
  await tapSticker("Fx.UR", "F");
  const fell = [await probe("painted", "UFR", "F"), await probe("painted", "Fx.R", "U"), await probe("painted", "Fx.U", "R")].join();
  await tapAt(await probe("spot", "Fx.UR"));
  const back = { fell, line: await editLine(), colors: [await probe("painted", "Fx.UR", "F"), await probe("painted", "Fx.UR", "U"), await probe("painted", "Fx.UR", "R")].join() };
  check(back.fell === ",W,R" && back.colors === "G,W,R" && back.line === "Valid", `a piece's side colors fall onto the faces it bares, and all its colors come back when it is put back (${JSON.stringify(back)})`);
  // Moved from the front of a core edge to its top, a piece has stickers to color, and so
  // has the core edge's front it bared: they have a halo and a Hide pill in the 3D view.
  const move = async (from, face, to) => {
    await tapSticker(from, face);
    await tapAt(await probe("spot", to));
  };
  await move("Fx.U", "F", "Ux.F");
  await tool("W");
  const box = await page.$eval("#scene", (c) => { const r = c.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; });
  const few = { line: await editLine(), halo: (await probe("highlighted")).join(), pill: (await probe("shapeEdit")).pill, took: await probe("painted", "Ux.F", "U") };
  check(
    /^Not valid: \d+ stickers have no color yet\./.test(few.line) && few.halo.split(",").includes("UF") && few.halo.split(",").includes("Ux.F") && few.took === null && few.pill && few.pill.x > box.l && few.pill.x < box.r && few.pill.y > box.t && few.pill.y < box.b,
    `a piece moved onto a core edge's bare side, and the core edge's front it bared, have stickers to color, with a halo and a Hide pill inside the 3D view (${JSON.stringify(few)})`,
  );
  // The pill sits clear of the puzzle as drawn, not on it.
  const under = await probe("at3d", few.pill.x, few.pill.y);
  check(!under?.slot, `the Hide pill sits off the puzzle (${JSON.stringify({ pill: few.pill, under })})`);
  await page.click("#halo-hide");
  const hidden = { halo: (await probe("highlighted")).length, pill: (await probe("shapeEdit")).pill, wide: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) };
  check(hidden.halo === 0 && hidden.pill === null && hidden.wide <= 0, `the pill hides the halo, and itself (${JSON.stringify(hidden)})`);
  // Many pieces with stickers to paint get halos: the three moved, and the core faces they bared.
  await tool("shape");
  await move("Rx.U", "R", "Ux.R");
  await move("Fx.UR", "F", "Ux.FR");
  await move("Fx.UL", "F", "Ux.FL");
  await tool("W");
  for (let k = 0; k < 12 && !/stickers have no color yet/.test(await editLine()); k++) await page.click('[data-halo="next"]');
  const many = { line: await editLine(), halo: (await probe("highlighted")).length, pill: !!(await probe("shapeEdit")).pill, px: await probe("haloPixels", "3d") };
  check(
    /^Not valid: \d+ stickers have no color yet\./.test(many.line) && many.halo >= 4 && many.pill && many.px > 0,
    `many pieces with stickers to paint get halos (${JSON.stringify(many)})`,
  );
  await page.click("#edit-cancel");
  await idle();
});

labTest("color editing: the halo's outline is bold whatever is around the piece", async ({ page, check, probe, settle }) => {
  // Two play-testers' edits: a core corner set back between extension pieces standing in
  // front of it, and a core edge flush with its neighbors, where only seams lie beside it.
  // The outline is a band on screen around the part the view shows, so both get a full one.
  for (const [name, debug] of [["set back", {"lab":"x-cube debug 1","base":"X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF","turns":"","cursor":0,"current":"X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF","view":[0.19084,-0.80226,0.45429,-0.33702],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF","removed":[],"added":[],"colors":".O.W.G.......R.WG..G...R.......G..O........GY....OG.Y........W.O.........B.Y.R...O...W.......R...R.YG..G...O.......Y...........B..R..YG..O.W......W.......W........YO..B.......BO.W..........G.....OB....Y.B...Y.................WY......G................G............Y........Y.....R.B...R..O..R.........B..R.GY..O........W..R.BG..............Y..Y..GR.W....YW.....W.........Y.......O.Y..B..G.....W.....Y...O.Y.O.........................R..G..B..RR.............G...W.B.R..OB.O...R.W.G.","tool":"R","problems":[],"selected":"A core corner must be white or yellow, never orange. This sticker should maybe be yellow or white|13","hidden":null}}], ["flush", {"lab":"x-cube debug 1","base":"X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF","turns":"","cursor":0,"current":"X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF","view":[0.35003,-0.51635,-0.24334,0.74273],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X2:LPFF UPQE WAIR CZWC MYKV WRAT NOOA IIFW ANYV TTXT JMFF","removed":[],"added":[],"colors":".R.W.G.......W.WG..G...O.......R..Y........GY....OB.R........W.O.........W.R.G...W...W.......Y...R.WG..G...B.......R...........B..W..YG..O.W......W.......W........YO..G.......BR.W..........O.....OB....Y.G...R.................WG......O................G............Y........O.....R.B...G..O..G.........B..R.YW..R........B..R.BW..............Y..Y..GG.W....BG.....W.........G.......O.Y..B..O.....G.....G...O.Y.G.........................R..G..B..YR.............G...R.B.W..OB.O...G.W.G.","tool":"B","problems":[],"selected":"x|65","hidden":null}}]]) {
    await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug));
    await settle();
    const ring = await probe("outlineOver");
    check(ring.purple >= 120, `a piece ${name} among its neighbors has a bold outline (${JSON.stringify(ring)})`);
  }
});

labTest("color editing: a hint circles the sticker it means when its color can't say which", async ({ page, check, probe, settle }) => {
  // A front extension corner painted with two orange stickers: the hint means the one that
  // should be green, and circles it in the view.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.2,0.3,0.05,0.93],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","removed":[],"added":[],"colors":".O.Y.B.O.Y...O.YG..O...B.O.....O..G..OW..B.OW....OW.G....................O.Y.B...Y.....Y.....Y...O.YG..O...B...................O..G..OW..B..W.....W.....W....OW.O........................................Y.B...Y.....Y.....Y.....YG......B................G...W..B..W.....W.....W.....W.G.....................................R..Y.B...Y.....Y.....Y..R..YG.R....B..................R...G.R.W..B..W.....W.....W...R.W.G...................R..Y.BR..Y..R..YG.R....BR.....R...G.R.W..BR.W...R.W.G.","tool":"W","problems":[],"selected":"","hidden":null}}));
  await settle();
  const line = await page.$eval("#edit-status", (e) => e.textContent);
  const marks = await probe("marks");
  check(/Its circled orange sticker should probably be green/.test(line) && marks.list.length === 1 && marks.list[0].slot === "Fx.UL" && marks.list[0].face === "F" && marks.px > 40, `the circled sticker has a ring (${JSON.stringify({ line, marks })})`);
  await page.click('[data-halo="hide"]');
  await settle();
  const hidden = await probe("marks");
  check(hidden.list.length === 0 && hidden.px === 0, `Hide takes the ring away with the halo (${JSON.stringify(hidden)})`);
});

// A play-tester's edit (the owner's): a core corner with one extension, its old sticker face
// where the shape hint says to add the second one.
const TWO_BARE_FACES = {"lab": "x-cube debug 1", "base": "X2:ILTM DXAJ WSWD CZQG RYFO FCYC WCCH HOKS BJYM HRFZ KKUS", "turns": "", "cursor": 0, "current": "X2:ILTM DXAJ WSWD CZQG RYFO FCYC WCCH HOKS BJYM HRFZ KKUS", "view": [0.29241, 0.06687, -0.0205, -0.95373], "solving": false, "order": "kinds", "steps": [], "lost": null, "edit": {"shape": "X2:ILTM DXAJ WSWD CZQG RYFO FCYC WCCH HOKS BJYM HRFZ KKUS", "removed": ["Bx.UL", "Bx.UR", "Fx.L", "Fx.DL", "Fx.D", "Fx.DR", "Fx.R"], "added": ["Ux.L", "Ux.BL", "Ux.B", "Ux.BR", "Ux.F", "Dx.F", "Dx.FR"], "colors": ".G.W.R.G.W...G.WY..G...R.G.....G..W..GY..R.GG....GW.R....................G.W.R...W.....W.....W......O..GY..R................W.....O......R..Y.....Y.....W....GW.R...O.....G..............................W.R...W.....W.....WY.....O......R............BG.WO.BGO..R..Y.....Y.....Y.....B.R...O...........B.....................B..W.R...W.....W.....WY.....O.B.Y..R................W.....O......R..Y.....Y.....W...B.WWR...B...............B..W.RB..W..B..WY.B....RB.....B...W.B.B..RB.Y...B.W.R.", "tool": "Y", "selected": "", "hidden": null}};

labTest("shape editing: a core corner with two bare faces takes a color on the face the shape hint leaves bare", async ({ page, check, probe, settle, gesture }) => {
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(TWO_BARE_FACES));
  await settle();
  // The face that was plastic, with no sticker to color.
  const at = await probe("sticker", "DFL", "F", true);
  const faces = { F: await probe("editFace", "DFL", "F"), D: await probe("editFace", "DFL", "D") };
  // The face it had its sticker on before is drawn as plastic, not with that sticker.
  const old = await probe("sticker", "DFL", "D", true);
  const oldDrawn = await probe("at3d", old.x, old.y);
  check(oldDrawn?.slot === "DFL" && oldDrawn.plastic, `the face the hint covers is drawn as plastic (${JSON.stringify(oldDrawn)})`);
  const drawn = await probe("at3d", at.x, at.y);
  // The dashed outline of a sticker not colored yet is drawn over the plastic there.
  check(faces.F === "unpainted" && faces.D === "plastic" && drawn?.slot === "editor", `the corner's front face has a sticker to color, and the face the hint covers is plastic (${JSON.stringify({ faces, drawn })})`);
  await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  await settle();
  const painted = await probe("editFace", "DFL", "F");
  check(painted === "Y", `a tap with yellow colors it (${painted})`);
});

labTest("shape editing: Show looks at a core edge and its spots at a slight angle", async ({ page, check, probe, settle }) => {
  // From play-testers' edits: a core edge with no extensions, at the top right and at the
  // bottom left among other empty spots. Straight at its sticker showed the spots on it
  // edge-on, and a corner view from below crowded them with other glass boxes; a slight
  // tilt along the edge shows how they sit on it.
  for (const [debug, sign] of [[{"lab":"x-cube debug 1","base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.13223,0.8614,0.28584,-0.3985],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X1:AaBaCaDaEaFaGaHaIa......JaKaLaMaNaOaPaQaRaSaTaUaVaWaXa..........coYaZaaabo..daeafagahaiajaudla....vv......manaoapaqarasatakg..waxayaza0a......1a2a3a4a5a6a7a8a9a","removed":["Rx.U","Rx.D","Bx.R","Lx.DB","Bx.DL","Lx.UF"],"added":["Ux.L"],"colors":".......O.Y.B.O.YG..O.Y.B.O.....OW.G..OW..B.OW.G................................O.Y.B...Y.....Y...O.YG..O.Y.B...................O..G..OW..B..W..........OW....OW.G.........W............................O.Y.B...Y.....Y..............R....B............R...G...W..B..W.....W...........W.G...............W.....................R..Y.B...Y..R..Y.....Y..R..YG............B..........G.......R.W..B..W...R.W.....W...R.W.G...................R..Y.B......R..YG.R....BR.WY..R...G.R.W..B......R.W.G.","tool":"shape","problems":[],"selected":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots|65,69,78","hidden":null}}, 1], [{"lab":"x-cube debug 1","base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.27985,0.36471,-0.11592,0.88048],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X1:AaBaCaDaEaFaGaHaIa......JaKaLaMaNaOaPaQaRaSaTaUaVaWaXa............YaZaaabacadaeafagahaiajakala..........3wmanaoapw..rasatauavawaxayaza0a......1a2aqw4a5a6a7a8a9a","removed":["Fx.R","Rx","Fx.L","Lx.UB","Lx.D","Bx","Bx.DL","Rx.DF"],"added":["Dx.R","Fx.DR","Dx.BL","Ux.BL"],"colors":".O.Y.B.......O.YG..OW..B.O.Y...O..G........OW..B.OW.G....Y.........................B.O.Y.....Y...O.YG..O.Y.B................G........OW..B.O......W.....W....OW.G...W..................................O.Y.B...Y.....Y.....Y.....YG............B......RO..G...W..B..W.....W.....W.....W.G............................Y........R..Y.B...Y....................R....B......R.........G.......R.W..B..W.....W.....W...R.W.G...................R..Y.BR..Y........R....B......R...G.R.W..BR.W...R.W.G.","tool":"shape","problems":[],"selected":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots|14,1,10","hidden":null}}, -1]]) {
    await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug));
    await settle();
    const line = await page.$eval("#edit-status", (e) => e.textContent);
    await page.click("#edit-status");
    await settle();
    const [x, y, z, w] = JSON.parse(await probe("debugInfo")).view;
    // The direction the view looks from, in the puzzle's frame: the camera's axis turned back by the view.
    const v = [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
    const tilt = (Math.asin(Math.min(1, Math.abs(v[2]))) * 180) / Math.PI;
    check(/This core edge has no extensions/.test(line) && v[0] * sign > 0.5 && v[1] * sign > 0.5 && tilt > 5 && tilt < 30, `Show looks at the edge at a slight angle (${JSON.stringify({ line, from: v.map((c) => +c.toFixed(2)), tilt: Math.round(tilt) })})`);
  }
});

labTest("shape editing: Show weighs a core corner's views quickly", async ({ page, check, settle }) => {
  // From a play-tester's edit: a core corner short an extension. Show weighs 25 views of
  // it; tested against the drawn pieces (about 62,000 triangles) that froze the page for
  // most of a second, against a box for each spot it takes a few milliseconds.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","at":"2026-11-20T01:19:52.795Z","device":{"agent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Claude/1.261116.19","width":557,"height":1024,"ratio":2},"base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.11592,-0.88048,0.27985,0.36471],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X1:JgBaCaDaEaFaGaHaIaAg......KgLaMaNaOaPaQaRaSaTaUaVaWaXa............YaZaaabacadaeafagahaiajakala............manaoapaqarasatauavawaxayaza0a......1a2a3a4a5a6a7a8a9a","removed":["Fx.R","Rx.U","Fx.DR","Bx.UR","Rx.D","Fx.DL","Bx.DR","Lx.UF","Bx.UL","Fx.U"],"added":["Ux.FR","Dx.R","Dx.FR","Dx.FL","Ux.BL","Ux.FL"],"colors":".......O.Y...O.YG..O...B.O.....OW.G..OW..B.OW.G..O.....................................Y.....Y......G..OW..B...................O.YG......B..W.....W.....W....OW.G.....................................R..Y.B...Y.....Y.....Y..RO.YG......B............R.W.G.ROW..B..W.....W.....W.......G..........................................B...Y.....Y.....Y......G.R.WY.B......................G......B..W.....W.....W...R.W.G...................R..Y.BR.....R..YG.R....BR.WY..R...G.R.W..BR.....R.W.G.","tool":"shape","problems":[{"text":"This core corner has only one extension, but it has to have two. Add an extension to this corner in one of these spots","slots":["DBR","Dx.BR","Bx.DR"]},{"text":"This core corner has only one extension, but it has to have two. Add an extension to this corner in one of these spots","slots":["UBR","Bx.UR","Ux.BR"]},{"text":"This core corner has three extensions, but it can have only two. Remove an extension from this corner","slots":["UFR","Fx.UR","Ux.FR","Rx.UF"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UF","Fx.U","Ux.F"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UR","Ux.R","Rx.U"]},{"text":"Only three core edges have two extensions, but there must be four. An extension should probably be added in one of these spots","slots":["Dx.L","Ux.L","Dx.B","Dx.F","Fx.U","Ux.B","Ux.F","Fx.R","Ux.R","Rx.D","Rx.U"]}],"selected":"This core corner has only one extension, but it has to have two. Add an extension to this corner in one of these spots|54,50,53","hidden":null}}));
  await settle();
  const ms = await page.evaluate(() => {
    const t = performance.now();
    for (let i = 0; i < 5; i++) window.xcubeProbe.coreViewShares("DBR");
    return (performance.now() - t) / 5;
  });
  check(ms < 150, `a corner's 25 views are weighed in well under the time a frozen page shows (${ms.toFixed(1)} ms)`);
});

labTest("shape editing: the extension a hint means, among a hidden corner's three, is circled", async ({ page, check, probe, settle }) => {
  // From a play-tester's edit: a core corner with three extensions is hidden on every side,
  // so its halo is on all three; the one the hint means to take away is circled, the ring
  // standing at its middle, turned to the viewer, inside its outline.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","at":"2026-11-20T01:38:55.199Z","device":{"agent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Claude/1.261116.19","touch":5,"width":557,"height":938,"ratio":2},"base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.11592,-0.88048,-0.27985,-0.36471],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","removed":["Fx.UR","Rx.DF","Rx.U","Fx.DL","Lx.B","Bx.D","Fx.UL","Rx.B","Bx.UR","Bx.U","Lx.U"],"added":["Ux.BL","Ux","Dx.B","Ux.BR","Dx.FR","Dx.FL","Ux.FL","Ux.FR"],"colors":".O...B.O.Y...O.YG..O.....OW..B.O..G..OWY.B.O.....OW.G....................O.Y.B...Y.....Y.....Y......G..O...B...................OWYG.ROW..B..W.....W.....W.......G..........................................B...Y.....Y.....Y...O.YG...WY.B................G......B..W.....W.....W...ROW.G.....................................R..Y.B...Y.....Y.....Y..R..YG.R.W..B..................R.W.G......B..W.....W.....W.......G...................R..Y.BR..YG.R.....R.....R.W..BR..YG.R.W..BR.....R.W.G.","tool":"shape","problems":[{"text":"This core corner has three extensions, but it can have only two. Remove an extension from this corner, probably this one","slots":["UBL","Lx.UB"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UL","Lx.U","Ux.L"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UB","Bx.U","Ux.B"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UR","Ux.R","Rx.U"]},{"text":"Only two core edges have two extensions, but there must be four. An extension should probably be added in one of these spots","slots":["Lx.B","Lx.U","Dx.L","Ux.L","Dx.F","Bx.D","Bx.U","Ux.B","Ux.F","Dx.R","Ux.R","Rx.B","Rx.U"]},{"text":"Five centers have an extension center, but there can be only four. This extension center should probably be removed","slots":["Ux"]}],"selected":"This core corner has three extensions, but it can have only two. Remove an extension from this corner, probably this one|23,6","hidden":null}}));
  await settle();
  const line = await page.$eval("#edit-status", (e) => e.textContent);
  const marks = await probe("marks");
  // The ring is drawn over the extension it means: its middle shows that piece.
  const at = await probe("spot", "Lx.UB");
  const under = at && (await probe("at3d", at.x, at.y));
  check(/Remove an extension from this corner, probably the circled one\./.test(line) && marks.list.map((m) => m.slot + "/" + m.face).join() === "Lx.UB/piece" && marks.px > 0 && under?.slot === "Lx.UB", `the extension the hint means is circled, as a whole piece (${JSON.stringify({ line, marks, under })})`);
});

labTest("shape editing: a tap on the arrow turns to the view Show turns to", async ({ page, check, probe, settle, gesture }) => {
  // From a play-tester's edit, its core edge with no extensions (the second problem), its
  // spots behind the puzzle as it is turned. The arrow's tap and Show went to different
  // views; they agree now.
  const debug = {"lab":"x-cube debug 1","at":"2026-11-20T01:38:55.199Z","device":{"agent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Claude/1.261116.19","touch":5,"width":557,"height":938,"ratio":2},"base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.11592,-0.88048,-0.27985,-0.36471],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","removed":["Fx.UR","Rx.DF","Rx.U","Fx.DL","Lx.B","Bx.D","Fx.UL","Rx.B","Bx.UR","Bx.U","Lx.U"],"added":["Ux.BL","Ux","Dx.B","Ux.BR","Dx.FR","Dx.FL","Ux.FL","Ux.FR"],"colors":".O...B.O.Y...O.YG..O.....OW..B.O..G..OWY.B.O.....OW.G....................O.Y.B...Y.....Y.....Y......G..O...B...................OWYG.ROW..B..W.....W.....W.......G..........................................B...Y.....Y.....Y...O.YG...WY.B................G......B..W.....W.....W...ROW.G.....................................R..Y.B...Y.....Y.....Y..R..YG.R.W..B..................R.W.G......B..W.....W.....W.......G...................R..Y.BR..YG.R.....R.....R.W..BR..YG.R.W..BR.....R.W.G.","tool":"shape","problems":[{"text":"This core corner has three extensions, but it can have only two. Remove an extension from this corner, probably this one","slots":["UBL","Lx.UB"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UL","Lx.U","Ux.L"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UB","Bx.U","Ux.B"]},{"text":"This core edge has no extensions, but it has to have one or two. Add an extension to this edge in one of these spots","slots":["UR","Ux.R","Rx.U"]},{"text":"Only two core edges have two extensions, but there must be four. An extension should probably be added in one of these spots","slots":["Lx.B","Lx.U","Dx.L","Ux.L","Dx.F","Bx.D","Bx.U","Ux.B","Ux.F","Dx.R","Ux.R","Rx.B","Rx.U"]},{"text":"Five centers have an extension center, but there can be only four. This extension center should probably be removed","slots":["Ux"]}],"selected":"This core corner has three extensions, but it can have only two. Remove an extension from this corner, probably this one|23,6","hidden":null}};
  debug.edit.selected = "";
  const view = async () => JSON.parse(await probe("debugInfo")).view;
  const open = async () => {
    await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug));
    await settle();
    await page.click('[data-halo="next"]');
    await settle();
  };
  await open();
  check(/This core edge has no extensions/.test(await page.$eval("#edit-status", (e) => e.textContent)), "the second problem is a core edge's");
  await page.waitForFunction(() => window.xcubeProbe.haloArrow().opacity === 1);
  await page.waitForFunction(() => { const mid = window.xcubeProbe.haloArrow().mid; return mid && window.xcubeProbe.haloArrowHit(mid.x, mid.y); });
  const mid = (await probe("haloArrow")).mid;
  check(await probe("haloArrowHit", mid.x, mid.y), "the tap is on the arrow");
  await gesture([["pointerdown", mid.x, mid.y], ["pointerup", mid.x, mid.y]]);
  const byArrow = await view();
  await open();
  await page.click("#edit-status");
  await settle();
  const byShow = await view();
  const dot = Math.abs(byArrow.reduce((a, v, i) => a + v * byShow[i], 0));
  check(dot > 0.999, `the arrow's tap and Show end at the same view (${JSON.stringify({ byArrow, byShow })})`);
});

labTest("shape editing: a shape problem halos the glass box where an extension should go", async ({ page, check, probe, settle, gesture }) => {
  // An extension taken off a corner: either bare spot gives the corner two again, but only
  // the one it came from keeps the corners' twists whole. A glass box fills that spot, with
  // the halo on it and on the corner the line names, and Show turns the view to them.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.28,0.36,0.12,0.88],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","removed":["Rx.UF"],"added":[],"colors":".O.Y.B.O.Y...O.YG..O...B.O.....O..G..OW..B.OW....OW.G....................O.Y.B...Y.....Y.....Y...O.YG..O...B...................O..G..OW..B..W.....W.....W....OW.G........................................Y.B...Y.....Y.....Y.....YG......B................G...W..B..W.....W.....W.....W.G.....................................R..Y.B...Y.....Y.....Y..R..YG.R....B..................R...G.R.W..B..W.....W.....W...R.W.G...................R..Y.BR..Y..R..YG.R....BR.....R...G.R.W..BR.W...R.W.G.","tool":"W","problems":[],"selected":"","hidden":null}}));
  await settle();
  await page.click('[data-halo="show"]');
  await settle();
  const seen = { line: await page.$eval("#edit-status", (e) => e.textContent), outlined: await probe("outlined"), px3d: await probe("haloPixels", "3d"), behind: (await probe("haloArrow")).behind, faces: await probe("facesSeen", "Rx.UF") };
  check(/This core corner has only one extension, but it has to have two\. Add an extension to this corner/.test(seen.line) && seen.outlined.join() === "Rx.UF,UFR" && seen.px3d > 0 && seen.behind.length === 0 && seen.faces > 0 && (await probe("hintBoxes")) === 1, `the spot to fill has a haloed glass box, in view after Show (${JSON.stringify(seen)})`);
  // With a color picked, a tap on the box means a shape edit: it colors nothing, says to
  // pick Shape, and the Shape button flashes.
  const before = await probe("shapeEdit");
  const at = await probe("spot", "Rx.UF");
  await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  await page.waitForFunction(() => /pick Shape first/.test(document.getElementById("message").textContent), null, { timeout: 3000 }).catch(() => {});
  const tapped = { message: await page.$eval("#message", (e) => e.textContent), control: await page.$eval("#message", (e) => [...e.querySelectorAll(".ui-name")].map((n) => [n.textContent, getComputedStyle(n).fontWeight]).join()), flash: await page.$eval('[data-paint="shape"]', (b) => b.classList.contains("flash")), removed: (await probe("shapeEdit")).removed.join() };
  check(/To add or remove an extension, pick Shape first/.test(tapped.message) && tapped.control === "Shape,700" && tapped.flash && tapped.removed === before.removed.join(), `a tap on the box with a color picked says to pick Shape (${JSON.stringify(tapped)})`);
  // It keeps pulsing while the message is read, and stops once Shape is picked.
  await page.waitForTimeout(2500);
  const still = await page.$eval('[data-paint="shape"]', (b) => b.classList.contains("flash"));
  await page.click('[data-paint="shape"]');
  const stopped = !(await page.$eval('[data-paint="shape"]', (b) => b.classList.contains("flash")));
  check(still && stopped, `the Shape button pulses for a while, and stops when Shape is picked (${JSON.stringify({ still, stopped })})`);
  await page.click('[data-paint="W"]');
  await settle();
  // With the Shape tool, its own box in that spot carries the halo: no second box.
  await page.click('[data-paint="shape"]');
  await settle();
  const shape = { outlined: await probe("outlined"), boxes: await probe("hintBoxes"), px3d: await probe("haloPixels", "3d") };
  check(shape.outlined.join() === "Rx.UF,UFR" && shape.boxes === 0 && shape.px3d > 0, `with the Shape tool the halo is on its own box there (${JSON.stringify(shape)})`);
  // The other boxes are fainter while the halo marks one, and all are alike once it is hidden.
  const boxes = await probe("ghostBoxes");
  const lit = boxes.filter((b) => !b.dim).map((b) => b.slot);
  await page.click('[data-halo="hide"]');
  await settle();
  const hidden = await probe("ghostBoxes");
  check(boxes.length > 1 && lit.join() === "Rx.UF" && hidden.length === boxes.length && hidden.every((b) => !b.dim), `the other glass boxes are fainter while the halo marks one (${JSON.stringify({ boxes: boxes.length, lit, dimAfterHide: hidden.filter((b) => b.dim).length })})`);
});

labTest("color editing: a tap with a sticker's own color clears it", async ({ page, check, probe, gesture }) => {
  const idle = () => page.waitForFunction(() => window.xcubeProbe.idle());
  const tap = async (slot, face) => {
    await page.locator("#scene").scrollIntoViewIfNeeded();
    const at = await probe("sticker", slot, face);
    await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
    await idle();
  };
  const line = () => page.$eval("#edit-status", (e) => e.textContent);
  await page.click("#edit-start");
  await page.click('[data-paint="W"]');
  await tap("Fx.U", "U");
  const cleared = { painted: await probe("painted", "Fx.U", "U"), line: await line() };
  await tap("Fx.U", "U");
  const back = { painted: await probe("painted", "Fx.U", "U"), line: await line() };
  check(cleared.painted === null && /One sticker has no color yet/.test(cleared.line) && back.painted === "W" && back.line === "Valid", `tapping a white sticker with white clears it, and again colors it (${JSON.stringify({ cleared, back })})`);
});

labTest("color editing: Show turns a white or yellow sticker facing away from the core into view, circled", async ({ page, check, probe, settle }) => {
  // From a play-tester's edit: an extension edge below the puzzle with yellow facing down
  // and its other sticker without a color. The halo outlines the piece, whose uncolored
  // sticker was all the view showed of it; the yellow one is circled, and Show turns to it.
  const debug = {"lab":"x-cube debug 1","base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.30345,0.48673,-0.18509,0.79797],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X1:Aa..CaDaEaFaGaHa....Bn..JaKaLnMaNa..VlQaZw..TaUaPbWiIi..ObXiSj......ilaabacadaeafagahaRsjakalaYb....mi..3w1inioapw..rasatauava..xuyaza0a7u......2aqw4a5a6awu8a9a","removed":[],"added":[],"colors":".O.Y.B.......O.YG..O...B.O.Y...OW.G..OW..B.OW.G................Y.........O.Y.B...Y...O.......Y...O.YG............B..........G........OW..B..W..........O.....OW.G.........W.....W......Y.........................B...Y.....Y..R..YG..O.Y.B.............O..G...W..B........W.....W.....W.G...W..................Y...........Y..R..Y.BR........Y......G.......R....B..................R..YG...............W.....W...R.W.G.........................R..Y.BR..YG.R..Y.BR.....R...G.......R.W...R.W.G.","tool":"shape","problems":[],"selected":"","hidden":null}};
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug));
  await settle();
  const line = await page.$eval("#edit-status", (e) => e.textContent);
  await page.click("#edit-status");
  await settle();
  const at = await probe("sticker", "Dx.L", "D");
  const drawn = at && (await probe("at3d", at.x, at.y));
  check(/^Not valid: This piece's yellow sticker has the wrong color\. Its yellow sticker must be green, blue, red, or orange\./.test(line) && drawn?.slot === "Dx.L" && drawn?.face === "D", `Show turns the circled yellow sticker into view (${JSON.stringify({ line, drawn })})`);
  // In the view the play-tester had, the piece's uncolored sticker, drawn as a dashed
  // outline over it, faces the viewer: it is part of the piece, not a hole in it for the
  // outline to ring too (a ring around it drew about 140 band pixels over the piece; its
  // own outline's soft inner edge draws about 20).
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify(debug));
  await settle();
  const ring = await probe("outlineOver");
  check(ring.purple > 0 && ring.inside < 60, `the outline doesn't ring a sticker drawn over the piece (${JSON.stringify({ purple: ring.purple, inside: ring.inside })})`);
});

labTest("color editing: Show weighs its views quickly for a halo on many pieces", async ({ page, check, settle }) => {
  // From a play-tester's edit: 43 stickers with no color yet, on many pieces. Show weighs
  // some 70 views; with rays against the drawn pieces that froze the page for over a
  // second (1,664 ms on a fast machine), against a box for each spot it takes about a
  // tenth of one. CI's runners, measuring coverage, take four times as long as that
  // machine (382 and 405 ms), so the limit sits between the two ways, clear of both.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","at":"2026-11-20T02:14:22.174Z","device":{"agent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Claude/1.261116.19","touch":5,"width":557,"height":938,"ratio":2},"base":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","turns":"","cursor":0,"current":"X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS","view":[-0.11592,-0.88048,-0.27985,-0.36471],"solving":false,"order":"kinds","steps":[],"edit":{"shape":"X1:AaBaNu..EaFa....Xx..DgCuJaKaPgMu..OaLvQaRaSaGjUjVsWx..TjHsIxYq......Zqaabacadaeafaga..iojakalaho......4xqjmanaslpj3jraoitauava..xuynzg..7u8n9g1a2a....5a6awu..0g","removed":[],"added":[],"colors":".O...B.O.Y...O.YG..O.....OW..B.O..G..O.....O.....OW.G....................O.Y.B...Y.....Y.....Y......G..O...B...................OWYG.ROW..B..W.....W.....W.......G..........................................B...Y.....Y.....Y...O.YG...WY.B................G......B..W.....W.....W...ROW.G.....................................R..Y.B...Y.....Y.....Y..R..YG.R.W..B..................R.W.G......B..W.....W.....W.......G...................R..Y.BR..YG.R.....R.....R.W..BR..YG.R.W..BR.....R.W.G.","tool":"shape","problems":[{"text":"43 stickers have no color yet","slots":["Lx.DB","Dx.L","Dx.FL","DFL","BL","UBL","UL","UFL","Ux.BL","Ux.L","Ux.FL","Dx.B","DB","UB","Ux.B","Dx.R","Dx.FR","DFR","BR","UBR","UR","UFR","Ux.BR","Ux.R","Ux.FR"]}],"selected":"43 stickers have no color yet|0,10,11,15,18,23,24,25,27,28,29,30,34,43,47,51,52,56,59,64,65,66,68,69,70","hidden":null}}));
  await settle();
  const ms = await page.evaluate(() => {
    const t = performance.now();
    document.getElementById("edit-status").click();
    return performance.now() - t;
  });
  check(ms < 1000, `Show on a halo over many pieces is quick (${Math.round(ms)} ms)`);
});

labTest("color editing: colors that turns can't reach", async ({ page, check, probe, gesture }) => {
  // Valid means turns can reach some position showing the paint. Center colors arranged
  // as no turns arrange them are refused; a swap that look-alike pieces can absorb is not.
  const editLine = () => page.$eval("#edit-status", (e) => e.textContent);
  const doneOff = () => page.$eval("#edit-done", (e) => e.disabled);
  const paint = async (color, slot, face) => {
    await page.click(`[data-paint="${color}"]`);
    await page.locator("#scene").scrollIntoViewIfNeeded();
    const at = await probe("sticker", slot, face);
    const there = await probe("at3d", at.x, at.y);
    if (there?.slot !== slot || there?.face !== face) throw new Error(`can't tap ${slot}/${face}: ${JSON.stringify(there)} is drawn there`);
    await gesture([["pointerdown", at.x, at.y], ["pointerup", at.x, at.y]]);
  };
  await page.click("#edit-start");
  await paint("R", "Fx", "F");
  await paint("G", "Rx", "R"); // the red and green centers traded: red is now opposite blue
  const centers = { line: await editLine(), off: await doneOff(), lit: (await probe("highlighted")).sort().join(), level: (await probe("editing")).level };
  check(
    /^Not valid: Opposite centers must be red and orange, green and blue, or white and yellow\. The green and red centers should probably trade places\. Show Hide$/.test(centers.line) && centers.off && centers.lit === "Fx,Rx" && centers.level === "possible",
    `center colors no turns arrange are not valid, with a halo on the two centers to trade and Done off ("${centers.line}", halo ${centers.lit})`,
  );
  await paint("G", "Fx", "F");
  await paint("R", "Rx", "R");
  const restored = await editLine();
  // Two outer edges traded. With every other piece where it was, no turns make this;
  // with two look-alike core pieces traded as well, turns do, and Done gives that position.
  await paint("R", "Fx.U", "F");
  await paint("G", "Rx.U", "R");
  const traded = { line: await editLine(), off: await doneOff(), level: (await probe("editing")).level };
  await page.click("#edit-done");
  const done = { code: await probe("state"), model: [await probe("model", "Fx.U", "F"), await probe("model", "Rx.U", "R")].join() };
  check(
    restored === "Valid" && traded.line === "Valid" && !traded.off && traded.level === "reachable" && done.model === "R,G" && /^X2:([A-Z]{4} ){10}[A-Z]{4}$/.test(done.code),
    `two outer edges traded are valid, and Done gives a position turns can reach, which has a 44-letter code (${traded.line}, ${done.code})`,
  );
});

// ---- The step guide.

labTest("pyraminx solve: the guide solves a shuffled puzzle", async ({ page, check, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "pyraminx");
  await settle();
  await page.click("#shuffle");
  await settle();
  await page.click('[data-tab="solve"]');
  let steps = 0, drew = false, gray = false, landed = false, turnedOver = 0;
  const layers = new Set();
  while (steps < 60 && await page.locator("#status").getAttribute("data-solved") === "false") {
    await nextStepOrSay(page);
    await page.waitForFunction((n) => window.xcubeProbe.guide()?.index === n, ++steps);
    const guide = await probe("guide");
    if (guide.stage !== "regrip" && guide.paths.length) drew = true;
    if (guide.gray > 0) gray = true;
    if (guide.paths.some((path) => path.includes(" lands"))) landed = true;
    // The yellow edges are solved point down with yellow on top, the last three point up.
    if (guide.stage === "pyraminxFirstLayer") check((await page.locator("#hold").innerText()).includes("yellow up"), "yellow is on top for the first-layer steps");
    if (guide.stage === "pyraminxLastLayer") check((await page.locator("#hold").innerText()).includes("yellow bottom"), "yellow is on the bottom for the last-layer steps");
    if (guide.stage === "regrip" && /\bz2\b/.test(guide.alg)) turnedOver++;
    if (/^pyraminx(First|Last)Layer$/.test(guide.stage)) layers.add(guide.stage);
    check(await page.locator("#lost").isVisible(), "Lost? is offered during the Pyraminx solve");
    await page.click("#guide-start");
    await settle();
  }
  check(drew, "the guide shows piece paths");
  // A shuffle can leave the yellow edges, or the last three, solved, with no turning over for them.
  check(turnedOver === (layers.has("pyraminxFirstLayer") ? layers.size : 0), `the guide turns the puzzle over for the first layer and back for the last (${turnedOver} for ${[...layers]})`);
  check(gray && landed, "the guide grays other pieces and marks pieces that land");
  check(await page.locator("#history .step-tag").count() > 0 && await page.locator("#steps-list .step-row").count() > 0,
    "the turn list and step list show the solve");
  check(await page.locator("#status").getAttribute("data-solved") === "true", `the shuffled Pyraminx is solved in ${steps} steps`);
});

labTest("pyraminx solve: a tip rises away from the puzzle and shows the vertex it matches", async ({ page, check, probe, settle }) => {
  // The reported iPhone position and the unplayed tip step.
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "P2:BGYN BZSG IUMW M", turns: "b'", cursor: 0,
    view: [0.282, 0.71544, 0.6283, 0.11773], zoom: 1.1210948478935008, solving: true, solveAnswers: {}, order: "kinds",
    steps: [{ index: 1, stage: "pyraminxTips", start: 0, alg: "b'", shown: true }], lost: null, edit: null }));
  let g = null;
  for (let i = 0; i < 150 && !((g = await probe("guide"))?.twists?.length); i++) await page.waitForTimeout(100);
  check(g?.alg === "b'" && g.focus.includes("B.tip") && g.focus.includes("B.axial"),
    `the tip and the vertex it matches both keep their colors (${JSON.stringify(g?.focus)})`);
  const twist = g?.twists.find(({ slot }) => slot === "B.tip");
  check(!!twist && twist.lift.every((distance) => distance >= -0.001) && Math.max(...twist.lift) > 0.5,
    `the flying tip rises away from the puzzle and returns (${JSON.stringify(twist?.lift)})`);
}, { motion: true, context: { ...labContext(), viewport: { width: 440, height: 764 } } });

labTest("guide: Axis Cube follows a piece face, rotates the view, and grays the other pieces", async ({ page, check, probe, settle, play, sweep3d, hold }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await play("R U F L D B M E");
  const top = /Hold: (.+?) up/.exec(await hold())?.[1];
  await page.click('[data-tab="solve"]');
  check(await page.locator("#next-step").isVisible() && await page.locator("#guide-questions button").count() === 0,
    "the Solve tab starts from the center already on top without a question");
  const first = await page.evaluate(async () => {
    const begin = performance.now(), message = document.getElementById("message");
    const next = document.getElementById("next-step");
    let noticeAt = null, frames = 0, pendingMs = 0;
    const notice = new MutationObserver(() => {
      if (!message.hidden && message.textContent.includes("Working out the next step")) noticeAt ??= performance.now() - begin;
    });
    notice.observe(message, { attributes: true, childList: true, subtree: true });
    next.click();
    const where = window.xcubeProbe.planWhere();
    while (!window.xcubeProbe.guide() && performance.now() - begin < 15000) {
      pendingMs = performance.now() - begin;
      await new Promise(requestAnimationFrame);
      frames++;
    }
    notice.disconnect();
    return { where, elapsed: Math.round(performance.now() - begin), noticeAt, frames, pendingMs, shown: window.xcubeProbe.guide()?.stage };
  });
  check(first.where === "worker" && first.shown, `Next step loads from a worker (${JSON.stringify(first)})`);
  if (first.pendingMs > 350) check(first.noticeAt !== null, "the notice appears while the first step is still being planned");
  if (first.noticeAt !== null) check(first.frames > 0 && !(await page.locator("#message").textContent()).includes("Working out the next step"),
    "frames continue while planning and the notice goes when the step arrives");
  await settle();
  // Past regrips, and a turn of the top layer alone, which only turns its center (no path).
  for (let i = 0; i < 6 && ((await probe("guide")).stage === "regrip" || !(await probe("guideEndpoints")).length); i++) {
    const step = await probe("guide");
    if (step.stage === "regrip") check(/the \w+ and \w+ center/.test(await page.locator("#guide-line").textContent()), `the regrip names both center colors (${step.alg})`);
    await page.click("#guide-start");
    await settle();
    await page.click("#next-step");
    await settle();
  }
  const gray = await probe("guide");
  const pathEnds = await probe("guideEndpoints");
  check(top && (await page.locator("#guide-line").textContent()).includes(`Edges around the ${top} center`),
    "the layer is named by the two colors of the center that was up at the start");
  check(gray.stage === "cubeTopEdges" && gray.gray > 0 && pathEnds.length > 0,
    `the first layer step shows paths and grays (${gray.stage}, ${gray.gray} grays, ${pathEnds.length} paths)`);
  const lostButton = page.locator("#lost");
  check(await lostButton.isVisible() && await lostButton.isEnabled(), "Lost? is available during the Axis Cube step");
  check(pathEnds.every(({ from, to }) => [from, to].every(({ point, tip, normal, cosine }) =>
    Math.hypot(...tip.map((v, i) => v - point[i] - normal[i] * 0.02)) < 1e-6 && cosine >= Math.SQRT1_2 - 1e-3)),
    `each path meets its sticker, or its piece's outward point, within 45 degrees (${JSON.stringify(pathEnds)})`);
  const visibleStarts = () => page.evaluate(() => {
    const probe = window.xcubeProbe;
    return probe.guideEndpoints().filter(({ piece, face, from }) => {
      const hit = probe.at3d(from.onPiece.x, from.onPiece.y);
      // A path that follows the whole piece (face -1) starts on the piece, not on one sticker.
      return hit?.piece === piece && (face < 0 || hit?.sticker === face) && hit?.slot === from.slot;
    }).length;
  });
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click());
  await settle();
  const before = await visibleStarts();
  await page.click("#guide-show");
  await settle();
  const after = await visibleStarts();
  check(after > before, `Show step rotates to the followed stickers (${before} visible from below, ${after} after Show)`);
  await page.click("#guide-colors");
  await settle();
  const full = await probe("guide");
  check(full.gray + full.darkGray === 0 && full.arrows === gray.arrows && (await sweep3d()).wrong.length === 0,
    "Full color restores sticker colors and keeps the paths");
});

labTest("guide: an Axis Cube center step shows each center rotating in place on a disc", async ({ page, check, probe, settle }) => {
  // The practice position for M E M' U M E' M' U': two centers a quarter rotation out.
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:LILN FLKI BUUJ DRRG JRWZ SNIJ", turns: "", cursor: 0, view: [0, 0, 0, 1] }));
  await settle();
  await page.locator("#next-step").click();
  let g = null;
  for (let i = 0; i < 150 && !(g = await probe("guide")); i++) await page.waitForTimeout(100);
  check(g?.stage === "cubeFinalCenters" && g.paths.length === 2 && g.paths.every((t) => / twist$/.test(t)),
    `each center gets a twist, not a path (${g?.alg}: ${g?.paths.join("; ")})`);
  check(g.twists.length === 2 && g.twists.every(({ angle }) => Math.abs(angle) === 90),
    `each disc shows a quarter rotation (${JSON.stringify(g.twists.map(({ slot, angle }) => [slot, angle]))})`);
}, { motion: true });

labTest("guide: a Pyraminx center and its tip, turning in place together, rise together", async ({ page, check, probe, settle }) => {
  // One L turn out: the center step turns the left center and its tip back, a disc for each on one axis.
  await page.selectOption("#puzzle-picker", "pyraminx");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "P2:WIAB AKEJ BBII E", turns: "", cursor: 0 }));
  await settle();
  await page.locator("#next-step").click();
  let g = null;
  for (let i = 0; i < 150 && !((g = await probe("guide"))?.twists?.length); i++) await page.waitForTimeout(100);
  check(g?.twists.length === 2, `the center and its tip each turn in place (${g?.alg}: ${g?.paths.join("; ")})`);
  for (const ms of [200, 800, 1400, 2000]) {
    const rises = (await probe("guideAt", ms)).copies.map((c) => c.fromStart);
    check(rises.length === 2 && rises[0] === rises[1], `at ${ms} ms the two copies have risen as far as each other, so neither rises into the other (${rises})`);
  }
}, { motion: true });

labTest("guide: a center turned half around in place turns the way the step's turn goes", async ({ page, check, probe, settle }) => {
  // As in the owner's iPhone session: U2 carries the top center half around, as U twice.
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:WAAB MNGS HASD XGAV VWFD FEMU", turns: "U2", cursor: 0,
    view: [-0.35291, -0.62847, -0.3846, -0.57669], solving: true, solveAnswers: {}, solveTop: 15, order: "kinds",
    steps: [{ index: 1, stage: "cubeTopEdges", start: 0, alg: "U2", shown: true }], lost: null, edit: null }));
  let g = null;
  for (let i = 0; i < 150 && !((g = await probe("guide"))?.twists?.length); i++) await page.waitForTimeout(100);
  // Seen from above, U turns clockwise: about the axis out through the top center, negative.
  const top = g?.twists.find(({ slot }) => slot === "U");
  check(g?.alg === "U2" && top?.angle === -180 && top.half === -90,
    `the top center's disc and flying copy turn as U does (${g?.alg}: ${JSON.stringify(g?.twists.map(({ slot, angle, half }) => [slot, angle, half]))})`);
}, { motion: true });

labTest("guide: each piece's full-size copy flies into the spot it lands in while the pieces it leaves and lands on fade", async ({ page, check, probe, settle }) => {
  // An Axis Cube top-edge step, F' R, where pieces move by one turn or by both.
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:HZCX VVYQ DATX ESSL JROT FXSF", turns: "F' R", cursor: 0, solving: true, solveAnswers: {}, solveTop: 15, order: "kinds",
    steps: [{ index: 1, stage: "cubeTopEdges", start: 0, alg: "F' R", shown: true }] }));
  let g = null;
  for (let i = 0; i < 150 && !(g = await probe("guide"))?.pathPoints?.length; i++) await page.waitForTimeout(100);
  const from = g.paths.map((t) => t.split(" ")[1].split("/")[0]);
  const to = g.paths.map((t) => t.split(" ")[3].split("/")[0]);
  const at = (ms) => probe("guideAt", ms);
  check((await at(0)).pathsAfterCopies, "the paths are drawn after the flying copies, so a path is faint where a copy is in front of it");
  const mid = await at(700), landed = await at(2400), back = await at(3500);
  const departs = mid.fades.filter((f) => f.departs).map((f) => f.slot).sort();
  const lands = mid.fades.filter((f) => !f.departs).map((f) => f.slot).sort();
  check(JSON.stringify(departs) === JSON.stringify([...new Set(from)].sort()) && JSON.stringify(lands) === JSON.stringify(to.filter((s) => !from.includes(s)).sort()),
    `the pieces that fade are those the copies leave, and those in spots they land in that nothing leaves (${JSON.stringify(mid.fades)}; ${g.paths.join("; ")})`);
  check(mid.fades.every((f) => f.shown === (f.departs ? 0 : 1)),
    `halfway through their flight, the pieces left are gone and the ones landed on still show (${JSON.stringify(mid)})`);
  const fading = await at(1200);
  check(fading.fades.filter((f) => !f.departs).every((f) => f.shown > 0 && f.shown < 1), `the pieces the copies land on fade while the copies are still in flight (${JSON.stringify(fading)})`);
  check(landed.fades.every((f) => f.shown === 0) && landed.copies.every((c) => c.scale === 1 && c.off < 0.02 && c.shown),
    `landed, every copy is in its spot and every piece under one is gone (${JSON.stringify(landed)})`);
  check(back.fades.every((f) => f.shown === 1) && back.copies.every((c) => !c.shown),
    `the puzzle fades back to where the step starts before the loop begins again (${JSON.stringify(back)})`);
  // The pieces a copy moves are taken away at once, its full-size copy in their place,
  // and it flies full size into the spot it lands in.
  const start = await at(1), flying = await at(1000);
  check(start.copies.every((c) => c.scale === 1 && c.fromStart < 0.02) && start.fades.filter((f) => f.departs).every((f) => f.shown === 0),
    `each copy starts in its piece's spot, which it takes over at once (${JSON.stringify(start)})`);
  check(flying.copies.every((c) => c.scale === 1), `...and stays full size (${JSON.stringify(flying)})`);
  // A piece one turn moves turns with its layer as one rigid piece: only about the turn's
  // axis, its middle going around a plain circle (lifted off along its sticker's facing).
  const spun = [];
  for (const ms of [200, 600, 1000, 1400, 1800]) spun.push(...(await at(ms)).copies.filter((c) => "aboutAxis" in c));
  check(spun.length > 0 && spun.every((c) => c.aboutAxis && Math.abs(c.along) <= 0.02),
    `a piece one turn moves turns only about that turn's axis all the way, in its layer: never toward the next one, as a tipped sticker's own facing took it (${JSON.stringify(spun)})`);
}, { motion: true });

labTest("guide: a piece one turn moves follows a plain circle, higher with a higher lift", async ({ page, check, probe, settle }) => {
  // An Axis Cube top-edge step, R2, where each piece moves by one turn.
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:AZEB IGBP XHJU CNGJ GXVC IYRO", turns: "R2", cursor: 0,
    view: [0.08313, -0.70019, -0.08265, 0.70426], solving: true, solveAnswers: {}, solveTop: 15, order: "kinds",
    steps: [{ index: 1, stage: "cubeTopEdges", start: 0, alg: "R2", shown: true }] }));
  let g = null;
  for (let i = 0; i < 150 && !(g = await probe("guide"))?.pathPoints?.length; i++) await page.waitForTimeout(100);
  const length = (g) => g.pathPoints.reduce((n, pts) => n + pts.slice(1).reduce((m, p, k) => m + Math.hypot(...p.map((v, i) => v - pts[k][i])), 0), 0);
  const at = async (settings) => {
    for (const [key, value] of Object.entries(settings)) await probe("setGuideSetting", key, value);
    await settle();
    return length(await probe("guide"));
  };
  // Each piece takes a plain circle about its turn's axis, whatever is around it.
  const circle = length(g);
  check(g.arcs.length > 0 && g.arcs.every(Boolean), `every path is an arc about its turn's axis (${JSON.stringify(g.arcs)})`);
  check(g.turnsWith.every((t) => t.withTurn), `...and every flying piece turns only the way its layer turns (${JSON.stringify(g.turnsWith)})`);
  const wider = await at({ circleLift: 0.7 });
  check(wider > circle * 1.05, `a higher circle lift draws longer paths (${wider.toFixed(2)} against ${circle.toFixed(2)})`);
  const circled = await probe("guide");
  check(circled.turnsWith.every((t) => t.withTurn), `...and every flying piece turns only the way its layer turns (${JSON.stringify(circled.turnsWith)})`);
}, { motion: true });

labTest("guide: a piece a step only moves aside follows a neutral path from the piece itself, not one of its stickers", async ({ page, check, probe, settle }) => {
  // The owner's Axis Cube step 13: a middle-layer insertion that takes a wrong edge out.
  // No piece lands solved, so no sticker matters: each path follows the piece.
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({"lab": "x-cube debug 1", "base": "A2:GIGA XTQJ FFUJ GJUQ SPFJ SAKB", "turns": "y2 R2 D' L' F y' R' D R y R' D R R' D R y R D' R' x2 U' L' U L U F U' F'", "cursor": 21, "solving": true, "solveAnswers": {}, "solveTop": 15, "order": "kinds", "steps": [{"index": 1, "stage": "regrip", "start": 0, "alg": "y2", "shown": false}, {"index": 2, "stage": "cubeTopEdges", "start": 1, "alg": "R2", "shown": false}, {"index": 3, "stage": "cubeTopEdges", "start": 2, "alg": "D' L'", "shown": false}, {"index": 4, "stage": "cubeTopEdges", "start": 4, "alg": "F", "shown": false}, {"index": 5, "stage": "regrip", "start": 5, "alg": "y'", "shown": false}, {"index": 6, "stage": "cubeTopCorners", "start": 6, "alg": "R' D R", "shown": false}, {"index": 7, "stage": "regrip", "start": 9, "alg": "y", "shown": false}, {"index": 8, "stage": "cubeTopCorners", "start": 10, "alg": "R' D R", "shown": false}, {"index": 9, "stage": "cubeTopCorners", "start": 13, "alg": "R' D R", "shown": false}, {"index": 10, "stage": "regrip", "start": 16, "alg": "y", "shown": false}, {"index": 11, "stage": "cubeTopCorners", "start": 17, "alg": "R D' R'", "shown": false}, {"index": 12, "stage": "regrip", "start": 20, "alg": "x2", "shown": false}, {"index": 13, "stage": "cubeSideEdges", "start": 21, "alg": "U' L' U L U F U' F'", "shown": true}]}));
  let g = null;
  for (let i = 0; i < 150 && !(g = await probe("guide"))?.pathPoints?.length; i++) await page.waitForTimeout(100);
  const expected = "piece FL > UB dashed; piece UL > UR dashed; piece UF > FL dashed";
  check(g.paths.join("; ") === expected, `each piece moved aside has a piece path (${g.paths.join("; ")})`);
  const line = await page.locator("#guide-line").textContent();
  check(/middle-layer insertion to take the [\w-]+ edge out of the middle layer/.test(line), `the step says which edge it takes out (${line})`);
  // Its color was the sticker's, which one changed with the circle's lift; now nothing does.
  for (const lift of [0.2, 0.5, 0.8]) {
    await probe("setGuideSetting", "circleLift", lift);
    await settle();
    const now = await probe("guide");
    check(now.paths.join("; ") === expected, `with a circle lift of ${lift}, the same piece paths (${now.paths.join("; ")})`);
  }
});

labTest("guide: a flying piece passes along its path, which runs inside it by its arrow depth", async ({ page, check, probe, settle, play }) => {
  const { next } = guideHelpers(page, settle);
  // An X-Cube corner cycle, whose pieces are cubes with their stickers half a piece from
  // their middles; then a U turn, which every top piece follows as a plain circle.
  const near = async (depth, alg) => {
    await probe("setGuideSetting", "arrowDepth", depth);
    await settle();
    const rows = [];
    for (const ms of [0, 1000, 1990]) rows.push((await probe("guideAt", ms)).copies.map((c) => c.toPath));
    return rows;
  };
  await play("(F' L' F) r (F' L F) r'");
  await next();
  const flat = await near(0), deep = await near(0.2);
  const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.02);
  check(flat.every((row) => row.every((v) => Math.abs(v - 0.52) < 0.02)), `at depth 0 each path runs on its piece's outer face, where its sticker is (${JSON.stringify(flat)})`);
  check(deep[1].every((v, i) => Math.abs(flat[1][i] - 0.2 - v) < 0.03) && same(deep[0], flat[0]) && same(deep[2], flat[2]),
    `at 0.2, halfway it runs 0.2 inside the piece, and it starts and ends on the sticker as before (${JSON.stringify(deep)})`);
  await page.selectOption("#puzzle-picker", "axis");
  await settle();
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:AZEB IGBP XHJU CNGJ GXVC IYRO", turns: "R2", cursor: 0, solving: true, solveAnswers: {}, solveTop: 15, order: "kinds",
    steps: [{ index: 1, stage: "cubeTopEdges", start: 0, alg: "R2", shown: true }] }));
  for (let i = 0; i < 150 && !(await probe("guide"))?.pathPoints?.length; i++) await page.waitForTimeout(100);
  const g = await probe("guide");
  check(g.arcs.length > 0 && g.arcs.every(Boolean), `each piece goes around a plain circle (${JSON.stringify(g.arcs)})`);
  const cflat = await near(0), cdeep = await near(0.2);
  check(cdeep[1].every((v, i) => v < cflat[1][i] - 0.03) && same(cdeep[0], cflat[0]) && same(cdeep[2], cflat[2]),
    `on a circle too, halfway the path runs nearer the piece's middle, its ends unchanged (${JSON.stringify({ cflat, cdeep })})`);
  // The depth lifts the piece, not the path: the path is the same circle at any depth.
  const circle = async () => JSON.stringify((await probe("guide")).pathPoints);
  const at02 = await circle();
  await probe("setGuideSetting", "arrowDepth", 0);
  await settle();
  check(await circle() === at02, "the path itself doesn't change with the depth");
}, { motion: true });

labTest("guide: the step's grays are dark enough not to pass for white", async ({ page, check, probe, settle, play }) => {
  const { next } = guideHelpers(page, settle);
  // An edge cycle: three edges keep their colors, the rest are gray.
  await play("(F' M' F) r (F' M F) r'");
  await next();
  const g = await probe("guide");
  check(g.gray > 0 && JSON.stringify(g.grayValues[0]) === "[0.3]", `pieces left alone are gray at 0.3, the same for every color (${JSON.stringify(g.grayValues)})`);
});

labTest("guide: Next step loads one step, grays what it leaves alone, and shows where pieces go", async ({ page, check, probe, settle, play, status, counter, sweep3d, startFresh, turnList }) => {
  const { line, next } = guideHelpers(page, settle);
  // One corner 3-cycle away from solved: the step is that cycle undone, written as a commutator.
  await play("(F' L' F) r (F' L F) r'");
  await next();
  const g = await probe("guide");
  const loaded = { counter: await counter(), line: await line(), wide: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) };
  check(
    g?.stage === "corners" && g.turns === 8 && g.after === 0 && loaded.counter === "8/16" && /^Step 1 of 1 — Corners: Cycle three X-face corners\. All three end up solved\. Turns: r \(F' L' F\) r' \(F' L F\)$/.test(loaded.line) && loaded.wide <= 0,
    `Next step loads the step's turns unplayed and says what it applies to ("${loaded.line}", ${loaded.counter})`,
  );
  // The three corners keep their colors (9 stickers); the other 93 stickers are gray, none
  // darker, since a 3-cycle leaves every other piece alone. One arrow per corner.
  check(g?.focus.length === 3 && g.gray === 93 && g.darkGray === 0 && g.arrows === 3 && g.otherGlow === 0 && g.focusGlow > 0, `the pieces the step applies to keep their colors, the rest are gray, and arrows show the cycle (${JSON.stringify(g)})`);
  // Each path follows one sticker, in its color, from the face it is on to the face it will
  // be on; all three of these pieces end at home.
  const pathForm = /^[WYGBRO] [\w.]+\/[RLUDFB] > [\w.]+\/[RLUDFB] lands$/;
  check(g?.paths.length === 3 && g.pathMeshes === 24 && g.pathsThrough === 0 && g.pathsOut < 0.45 && g.headGap >= 0 && g.headGap < 0.05 && g.paths.every((t) => pathForm.test(t)) && new Set(g.paths.map((t) => t.split(" ")[1])).size === 3, `each moved piece has a path from one of its stickers to where that sticker will be, going around the puzzle, not through it, each shaft joined to its head (${g?.paths.join("; ")})`);
  // A small copy of each piece flies along its path (unless the device asks for less motion). Show turns the
  // view so that every path's sticker, and the face it is going to, can be seen.
  const motion = await page.evaluate(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  await page.evaluate(() => document.querySelector('[data-view="bottom"]').click());
  await settle();
  const seenPath = async (t) => {
    const [, from, to] = t.match(/^\w ([\w.]+\/\w) > ([\w.]+\/\w)/);
    const hits = [];
    for (const end of [from, to]) {
      const [slot, face] = end.split("/");
      const at = await probe("sticker", slot, face);
      const there = at && (await probe("at3d", at.x, at.y));
      hits.push(there?.slot === slot && there?.face === face);
    }
    return hits;
  };
  const hiddenBefore = (await Promise.all(g.paths.map(seenPath))).flat().filter((x) => !x).length;
  await page.click("#guide-show");
  await settle();
  const hiddenAfter = (await Promise.all(g.paths.map(seenPath))).flat().filter((x) => !x).length;
  check(g.runners === (motion ? 3 : 0) && hiddenBefore > 0 && hiddenAfter === 0, `Show turns the view to where the paths begin and end (${hiddenBefore} of 6 ends hidden from below, ${hiddenAfter} after Show; ${g.paths.join("; ")}); ${g.runners} copies fly`);
  await page.evaluate(() => document.querySelector('[data-view="home"]').click());
  await settle();
  // One turn forward hides the arrows; one turn back, to the step's start, shows them again.
  await page.click("#fwd");
  await settle();
  const stepped = (await probe("guide")).arrows;
  await page.click("#back");
  await settle();
  const returned = await probe("guide");
  check(stepped === 0 && returned.arrows === 3 && returned.gray === 93, `the arrows hide once the step is under way and return at its start (${stepped}, then ${returned.arrows})`);
  // The grays are really drawn: the 3D view no longer shows the model's colors everywhere.
  const grayDrawn = (await sweep3d()).wrong.length;
  await page.click("#last");
  await settle();
  const played = { g: await probe("guide"), status: await status(), card: await page.locator("#solve-done").innerText(), wrong: (await sweep3d()).wrong.length };
  // The step solved the puzzle, so the finished solve's card takes the step's line.
  check(
    grayDrawn > 0 && played.wrong === 0 && played.g?.gray === 0 && played.g.arrows === 0 && /Solved/.test(played.status) && /Solved! 1 step, \d+ turns/.test(played.card),
    `playing the step solves the puzzle and returns every sticker's color (${grayDrawn} gray stickers seen before, ${played.wrong} wrong after; ${played.status}; "${played.card}")`,
  );
  // The step is boxed in the turn list behind a tag. Step start, and the tag, go back to
  // where the step begins, with its grays and arrows.
  const box = await page.$$eval("#history .step-box", (els) => els.map((e) => `${e.querySelector(".step-tag").textContent}:${e.querySelectorAll(".tok").length}:${e.classList.contains("on")}`).join());
  await page.click("#guide-start");
  await settle();
  const backAtStart = { counter: await counter(), g: await probe("guide"), label: await page.$eval("#guide-start", (b) => (b.disabled ? "off" : b.textContent + (b.classList.contains("primary") ? " (blue)" : ""))) };
  // At the step's start the same button plays the step.
  await page.click("#guide-start");
  await settle();
  const playedStep = { counter: await counter(), label: await page.$eval("#guide-start", (b) => b.textContent) };
  await page.click("#history .step-tag");
  await settle();
  const byTag = { counter: await counter(), arrows: (await probe("guide")).arrows };
  check(
    box === "1. Corners:8:true" && backAtStart.counter === "8/16" && backAtStart.g.arrows === 3 && backAtStart.g.gray === 93 && backAtStart.label === "Play step (blue)" && playedStep.counter === "16/16" && playedStep.label === "Step start" && byTag.counter === "8/16" && byTag.arrows === 3,
    `the step is boxed in the turn list (${box}); Step start and its tag go back to its start (${backAtStart.counter}, ${byTag.counter}); there it reads Play step and plays it (${JSON.stringify(playedStep)})`,
  );
  await page.click("#last");
  await settle();
  const solvedEnd = await page.evaluate(() => ({ next: document.getElementById("next-step").disabled, strip: document.getElementById("strip-next").hidden, play: document.getElementById("last").disabled }));
  check(solvedEnd.next && solvedEnd.strip && solvedEnd.play, `once solved, Next step is grayed out and ▶ (grayed out) doesn't give way to it (${JSON.stringify(solvedEnd)})`);
});

labTest("status chip: shows solved, in shape, tipped and out of shape for the puzzles in the picker", async ({ page, check, play, probe, startFresh, settle }) => {
  const chip = () => page.evaluate(() => {
    const c = document.getElementById("shape-chip");
    const s = document.getElementById("status");
    return {
      label: c.hidden ? null : c.textContent,
      title: c.hidden ? null : c.title,
      good: !c.hidden && c.classList.contains("good"),
      off: !c.hidden && c.classList.contains("off"),
      shape: s.dataset.shape,
      solved: s.dataset.solved === "true",
    };
  });
  const shapes = { xcube: "X shape", cube3: null, axis: "Cube shape", twist: "Twist shape", pyraminx: null };
  for (const puzzle of await puzzleIds(page)) {
    const name = shapes[puzzle];
    await page.selectOption("#puzzle-picker", puzzle);
    await startFresh();
    const solved = await chip();
    check(solved.label === "Solved" && solved.title === "Solved" && solved.good && solved.solved &&
      solved.shape === (name ? "in" : undefined), `${puzzle}: a solved puzzle shows a green Solved chip`);

    if (puzzle === "axis") {
      // A reachable position with both opposite corners twisted in place. The shell still fits.
      const debug = JSON.parse(await probe("debugInfo"));
      debug.base = debug.current = "A2:PXEL HSEZ LDXC EMAC NUAM TJOW";
      await probe("restoreDebug", JSON.stringify(debug));
      await settle();
    } else {
      await play(puzzle === "twist" ? "U2" : "U"); // a quarter turn would change the Twist Cube's shape
    }
    const home = await chip();
    check(!home.solved && (name
      ? home.label === name && home.title === `In the ${name}` && home.good && home.shape === "in"
      : home.label === null && home.shape === undefined), `${puzzle}: an unsolved puzzle in its home orientation shows its shape only if it can change`);

    const rotation = PUZZLES.find(p => p.id === puzzle).moves.find(m => m.kind === "rotation");
    if (rotation) await play(rotation.name);
    const tipped = await chip();
    check(!tipped.solved && (name
      ? tipped.label === name && tipped.title === `In the ${name}, tipped` && tipped.good && tipped.shape === "tipped"
      : tipped.label === null && tipped.shape === undefined), `${puzzle}: a rotation tips a shape-changing puzzle's solved shape`);

    await startFresh();
    await play("R");
    const out = await chip();
    check(!out.solved && (name ? out.label === name && out.title === "Out of shape" && out.off && out.shape === "out"
      : out.label === null && out.shape === undefined), `${puzzle}: a turn away from the solved shape dims the shape chip when present`);
  }
}, { url: hostedUrl });

labTest("controls: no double tap zooms the page, while the 3D view and the tabs keep their own gestures", async ({ page, check, play }) => {
  await play("R U");
  await page.click('[data-tab="solve"]');
  await page.click("#next-step");
  const seen = await page.evaluate(() => {
    const of = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).touchAction : "missing"; };
    return { html: of("html"), body: of("body"), big: of("#big-next"), next: of("#next-step"), panelButton: of("#guide-start"), shuffle: of("#shuffle"),
      scene: of("#scene"), tabs: of(".tabs"), turnButton: of(".mv") };
  });
  const manip = ["html", "body", "big", "next", "panelButton", "shuffle", "turnButton"];
  check(manip.every((k) => seen[k] === "manipulation"), `the page and its buttons, in panels that scroll too, allow no double tap zoom (${JSON.stringify(seen)})`);
  check(seen.scene === "none" && seen.tabs === "none", `the 3D view and the tabs keep handling every touch themselves (${JSON.stringify(seen)})`);
});

labTest("controls: the color rule: blue for a selected control, green for a good state, else neither", async ({ page, check, play }) => {
  const colors = () =>
    page.evaluate(() => {
      const resolve = (css) => {
        const p = document.createElement("span");
        p.style.cssText = css;
        document.body.append(p);
        const c = getComputedStyle(p);
        const out = { color: c.color, background: c.backgroundColor };
        p.remove();
        return out;
      };
      const accent = resolve("background: var(--accent)").background;
      const good = resolve("color: var(--good)").color;
      const picks = [...document.querySelectorAll(".mods button")].map((b) => ({ sel: b.classList.contains("sel"), blue: getComputedStyle(b).backgroundColor === accent }));
      const chips = [document.getElementById("shape-chip"), ...document.querySelectorAll("#outer-grid .chip")].map((c) => ({ name: c.textContent, good: c.classList.contains("good") || c.classList.contains("on"), green: getComputedStyle(c).color === good }));
      const accentText = resolve("color: var(--accent)").color;
      // The Start panel's buttons start things; none is selected, so none is blue.
      const starts = ["edit-start", "shuffle", "reset", "clear"].map((id) => ({ id, blue: getComputedStyle(document.getElementById(id)).color === accentText }));
      return { picks, chips, starts };
    });
  const solved = await colors();
  check(solved.starts.every((b) => !b.blue), `Edit puzzle, Shuffle, Reset and Start from here aren't blue (${JSON.stringify(solved.starts)})`);
  check(solved.picks.length > 2 && solved.picks.some((p) => p.sel) && solved.picks.every((p) => p.sel === p.blue), `the selected turn amount and Order are blue, the others aren't (${JSON.stringify(solved.picks)})`);
  check(solved.chips.every((x) => x.good === x.green) && solved.chips[0].green && solved.chips.filter((x) => x.green).length === 5, `solved: the shape chip and the four outer turns that can turn are green, u and d aren't (${JSON.stringify(solved.chips)})`);
  await play("R");
  const out = await colors();
  check(out.chips.every((x) => x.good === x.green) && !out.chips[0].green && out.chips.slice(1).some((x) => x.green) && out.chips.slice(1).some((x) => !x.green), `out of shape: the shape chip and the refused outer turns aren't green, the others are (${JSON.stringify(out.chips)})`);
});

labTest("guide: a tapped Next step shows it is working until its step loads, and a second tap does nothing", async ({ page, check, probe, settle, play }) => {
  await play("R U");
  await page.evaluate(() => (document.getElementById("guide").open = true));
  // The tap and what shows right after it, before the solver has had a turn at the main thread.
  const tapped = await page.evaluate(() => {
    const btn = document.getElementById("next-step");
    btn.click();
    btn.click();
    return { line: document.getElementById("guide-line").textContent, text: btn.textContent, disabled: btn.disabled, working: btn.classList.contains("working"), idle: window.xcubeProbe.idle() };
  });
  check(tapped.line === "Working out the next step…" && tapped.text === "Working…" && tapped.disabled && tapped.working && !tapped.idle, `right after the tap, the line and the button say a step is being worked out (${JSON.stringify(tapped)})`);
  await settle();
  const loaded = await page.evaluate(() => ({ line: document.getElementById("guide-line").textContent, text: document.getElementById("next-step").textContent, working: document.querySelectorAll(".working").length, boxes: document.querySelectorAll("#history .step-box").length }));
  const g = await probe("guide");
  check(g?.index === 1 && /^Step 1 of \d+ — /.test(loaded.line) && loaded.text === "Next step" && loaded.working === 0 && loaded.boxes === 1, `then one step loads, from the two taps, and nothing says working any more (${JSON.stringify(loaded)})`);
  // A turn made while a step is being worked out leaves that step behind. (A turn by hand
  // first, so the plan doesn't have the step already.)
  await page.click("#last");
  await settle();
  await play("F");
  // Dropped as soon as the turn is queued, before it moves anything: a step arriving
  // before the turn starts must not take its place.
  const dropped = await page.evaluate(() => {
    document.getElementById("next-step").click();
    const waiting = document.getElementById("next-step").classList.contains("working");
    document.getElementById("back").click();
    return { waiting, after: document.getElementById("next-step").classList.contains("working"), line: document.getElementById("guide-line").textContent };
  });
  check(dropped.waiting && !dropped.after && dropped.line !== "Working out the next step…", `a turn queued while a step is worked out drops it at once (${JSON.stringify(dropped)})`);
  await settle();
  const after = await page.evaluate(() => ({ line: document.getElementById("guide-line").textContent, text: document.getElementById("next-step").textContent, boxes: document.querySelectorAll("#history .step-box").length }));
  check(after.line !== "Working out the next step…" && after.text === "Next step" && after.boxes === 1 && (await probe("guide")) === null, `and once the turn has played, no step loads (${JSON.stringify(after)})`);
});

labTest("guide: the solve is planned in a worker, and a step the plan has loads at once", async ({ page, check, probe, settle, play }) => {
  await play("R U F");
  await page.evaluate(() => (document.getElementById("guide").open = true));
  await page.click("#next-step");
  const where = await probe("planWhere");
  await settle();
  const first = await probe("guide");
  check(where === "worker" && first?.index === 1 && first.after > 0, `the plan is made in a worker, and the first step loads (${where}, ${JSON.stringify(first && { stage: first.stage, after: first.after })})`);
  await page.click("#last");
  await page.waitForFunction(() => !document.getElementById("strip-next").hidden, null, { timeout: 60000 });
  // Read in the same task as the tap: the step comes from the plan, with nothing to wait for.
  const second = await page.evaluate(() => {
    const t0 = performance.now();
    document.getElementById("strip-next").click();
    const ms = Math.round(performance.now() - t0);
    const g = window.xcubeProbe.guide();
    return { ms, index: g?.index, after: g?.after, working: document.querySelectorAll(".working").length, line: document.getElementById("guide-line").textContent };
  });
  check(second.index === 2 && second.after === first.after - 1 && second.working === 0 && /^Step 2 of /.test(second.line), `following the plan, the next step loads in the same moment as the tap (${JSON.stringify(second)})`);
});

labTest("guide: on the page, where no worker runs, the plan is made between frames, its counts shown once known", async ({ page, check, probe, settle, play }) => {
  await probe("planInPage");
  await page.click('[data-guide-answer="layers"]');
  await play("R U F r U' R2 f");
  await page.evaluate(() => (document.getElementById("guide").open = true));
  await page.click("#next-step");
  // The first step loads while later ones are still being found: its count waits for the plan.
  const early = await page.waitForFunction(() => /^Step 1 of … — /.test(document.getElementById("guide-line").textContent) && document.getElementById("steps-head").textContent, null, { timeout: 60000 }).then((h) => h.jsonValue());
  const where = await probe("planWhere");
  // The whole plan runs on the page; coverage and slower runners can take over 30 seconds.
  await settle(120000);
  const line = await page.$eval("#guide-line", (e) => e.textContent);
  const head = await page.$eval("#steps-head", (e) => e.textContent);
  check(where === "page" && /^1 \/ … steps, \d+ \/ … total turns\. Planning(: [\w ]+)?…$/.test(early) && /^Step 1 of \d+ — /.test(line) && /^1 \/ \d+ steps, \d+ \/ \d+ total turns$/.test(head), `planned on the page, the counts read … with what is being planned, then the totals ("${early}", then "${head}"; ${where})`);
});

labTest("guide: a Regrip step, a shape step, the count, the marked parts, Stop, and an edit before the step", async ({ page, check, probe, settle, play, status, counter, sweep3d, startFresh, turnList }) => {
  const { line, next } = guideHelpers(page, settle);
  // A puzzle tipped over gets a Regrip step, which grays nothing: the center colors are what it goes by.
  await play("x");
  await next();
  const holdStep = { g: await probe("guide"), line: await line() };
  check(
    holdStep.g?.stage === "hold" && holdStep.g.gray === 0 && holdStep.g.darkGray === 0 && /^Step 1 of 1 — Regrip: Rotate the whole puzzle so the white center is up \(now \w+ is up\)\. Nothing else moves\. Turns: x'$/.test(holdStep.line),
    `a Regrip step says to turn the whole puzzle, and keeps every color ("${holdStep.line}")`,
  );
  // Out of shape, the step applies to the core pieces that are wrong; it may leave the
  // rest anywhere, so they are the darker gray. Those that move get plain paths. Their
  // stickers are often covered by neighbors that are about to move, so a path may graze
  // the puzzle near its ends, or pass behind it, faintly drawn: staying in view comes first.
  await startFresh();
  await play("R U");
  await next();
  const shape = await probe("guide");
  check(shape?.stage === "shape" && shape.focus.length > 0 && shape.darkGray > 0 && shape.otherNoGlow > 0 && shape.otherGlow === 0 && shape.focusGlow > 0 && shape.arrows > 0 && shape.paths.every((t) => !/ (lands|dashed)/.test(t)) && shape.pathsOut < 0.45 && shape.after > 0, `a shape step darkens the pieces it may leave anywhere, only the pieces it applies to glow, and those that move have plain paths (${JSON.stringify(shape)})`);
  // Playing the step and asking again carries the count on: step 2 of the same total, in its own box.
  const total = shape.after + 1;
  await page.click("#last");
  await settle();
  await next();
  const second = await probe("guide");
  const boxes = await page.$$eval("#history .step-box", (els) => els.map((e) => e.classList.contains("on")).join());
  check(second?.index === 2 && second.index + second.after === total && new RegExp(`^Step 2 of ${total} — `).test(await line()) && boxes === "false,true", `the next step after a played one is step 2 of the same ${total}, boxed after the first ("${await line()}", boxes ${boxes})`);
  // In the turn list a cycle step's setup turns, and their undoing, are marked.
  const marks = await page.$$eval("#history .step-box.on .tok", (els) => els.map((e) => (e.className.match(/part-(\w+)/) ?? [])[1]).join());
  const want = /\[(.+):/.exec(second.alg) ? /^(regrip,)*(setup,)+(cycle,){8}(undo,?)+$/ : /^(regrip,)*(cycle,?){8}$/;
  check((["corners", "edges"].includes(second.stage) ? want : /^(regrip,)*(turns,?)+$/).test(marks), `the step's turns are marked by part (${second.alg}: ${marks})`);
  // Stop drops the step's grays and line, and leaves the turn list and its boxes alone.
  // Next step starts again from the position shown, counting on. Going to another panel and
  // back keeps the step.
  const before = await turnList();
  await page.click("#guide-stop");
  await page.click("#confirm-yes");
  const stopped = { g: await probe("guide"), line: await line(), list: await turnList(), off: await page.$eval("#guide-stop", (b) => b.disabled) };
  await next();
  const again = await probe("guide");
  await page.click(`[data-tab="turn"]`);
  await page.click(`[data-tab="solve"]`);
  await settle();
  const kept = await probe("guide");
  check(stopped.g === null && stopped.line === "" && stopped.list === before && stopped.off && again?.index === 2 && again.alg === second.alg && kept?.index === 2, `Stop ends the guide without touching the turn list; Next step starts it again; another panel and back keeps it (${JSON.stringify({ stopped: stopped.g, again: again?.index, kept: kept?.index })})`);
  // Editing a turn before a step changes the position it starts from, so the step no
  // longer applies, though its own turns are still in the list.
  await startFresh();
  await play("R U");
  await next();
  const listed = await turnList();
  await page.click("#alg-edit");
  await page.fill("#alg", listed.replace(/^R /, "R2 "));
  await page.click("#load");
  await settle();
  check(listed.startsWith("R U ") && (await probe("guide")) === null && (await line()) === "" && (await page.$$("#history .step-box")).length === 0, "editing a turn before the step drops the step and its box");
});

labTest("guide: a regrip is a step of its own, and the step after it is as the puzzle is then held", async ({ page, check, probe, settle }) => {
  const { line, next } = guideHelpers(page, settle);
  // Shape and core done; the first corners to cycle are on the bottom, so the solve turns the puzzle over first.
  await page.evaluate(() => (document.querySelector("details.code-box").open = true));
  await page.click("#code");
  await page.fill("#code", "X2:GAQB MAQZ OPMU ADTJ BUGX BTTM REMC BKDW RYUV XEPY LUSB");
  await page.click("#import");
  await settle();
  await next();
  const flip = await probe("guide");
  const showOff = await page.$eval("#guide-show", (b) => b.disabled);
  check(
    flip?.stage === "regrip" && flip.alg === "x2" && flip.gray === 0 && flip.darkGray === 0 && flip.arrows === 0 && showOff && /^Step 1 of \d+ — Regrip: Flip the puzzle over, so yellow is up\. Nothing else moves\. Turns: x2$/.test(await line()),
    `turning the puzzle over is a step of its own, which grays nothing and has nothing to show (${JSON.stringify(flip)}; "${await line()}")`,
  );
  await page.click("#last");
  await settle();
  await next();
  const after = await probe("guide");
  check(after?.stage === "corners" && after.index === 2 && !/[xyz]/.test(after.alg) && after.arrows > 0, `the step after it turns no whole puzzle (${after?.stage}: ${after?.alg})`);
});

labTest("guide: dashed paths, the order switch, a layered core step, and a turn by hand", async ({ page, check, probe, settle, play, status, counter, sweep3d, startFresh, turnList }) => {
  const { line, next } = guideHelpers(page, settle);
  // A piece only passing through has a dashed path, in several pieces, and no ring.
  await play("(F' L' F) r (F' L F) r' f (F' L' F) r (F' L F) r' f'");
  await next();
  const passing = await probe("guide");
  const throughOnly = passing.paths.filter((t) => t.endsWith(" dashed")).length;
  check(passing.stage === "corners" && throughOnly === 2 && passing.pathMeshes === 8 + 2 * (2 * 9 + 4) && passing.pathsThrough === 0 && /One ends up solved\./.test(await line()), `two pieces only passing through get dashed paths (${passing.paths.join("; ")}; ${passing.pathMeshes} meshes)`);
  // The order: "Top to bottom" solves the white X-face first, so the same corner cycle is a
  // top-corners step there. The choice is kept on this device.
  await startFresh();
  await play("(F' L' F) r (F' L F) r'");
  await next();
  const byKind = (await probe("guide")).stage;
  await setOrder(page, "layers");
  await next();
  const byLayer = await probe("guide");
  const kept = await page.evaluate(() => localStorage.getItem("xcube.guideMode"));
  check(byKind === "corners" && byLayer.stage === "topCorners" && byLayer.mode === "layers" && kept === "layers" && /^Step \d+ of \d+ — White corners: For the white X-face's corners: cycle three X-face corners\. All three end up solved\./.test(await line()), `the order can be switched to top to bottom (${byKind}, then ${byLayer.stage}; "${await line()}")`);
  // Out of shape, top to bottom starts with the core, a piece at a time: a short step,
  // one or two paths, and the line counts the pieces placed.
  await startFresh();
  await play("R U F' L2");
  await next();
  const core = await probe("guide");
  check(core?.stage.startsWith("core") && core.turns <= 9 && core.arrows >= 1 && core.arrows <= 3 && /^Step \d+ of \d+ — White core edges: Put a white core edge in the top layer, white up \([1-4] of 4\)\./.test(await line()), `top to bottom places the core a piece at a time (${core?.alg}, ${core?.arrows} paths; "${await line()}")`);
  await setOrder(page, "kinds");
  await startFresh();
  await play("R U");
  await next();
  // Turning the puzzle by hand takes the step out of the turn list, and the guide goes with it.
  await page.click('[data-move="D"]');
  await settle();
  check((await probe("guide")) === null && (await line()) === "", "a turn made by hand drops the step and its grays");
});

// The owner's X-Cube shape step D F U2 (debug info), in which only the U2 moves the top layer's pieces.
const OWNER_U2 = JSON.stringify({ lab: "x-cube debug 1", base: "X2:FJIQ JJMK UUXT LXSU CXCB LHAQ UQIB KIRK TZZW POHF SFIT", turns: "x D F U2", cursor: 1, current: "X2:YWIQ JIUT XKDB DCSJ GSXD CKGJ DQZE LAOX YQDV TWIB JXIT", view: [-0.22774, 0.37256, 0.07585, -0.89643], solving: true, solveAnswers: { order: "kinds" }, order: "kinds",
  steps: [{ index: 1, stage: "hold", start: 0, alg: "x" }, { index: 2, stage: "shape", start: 1, alg: "D F U2", shown: true }], lost: null, edit: null });

labTest("guide: a piece whose move is one turn has its path along that turn, in its layer", async ({ page, check, probe, settle }) => {
  // The owner's saved solve: step 6 is a single R, carrying the white-green edge from the
  // front of the right layer to its top. The shortest way around the puzzle cut over the
  // corner beside the right face; the turn keeps the sticker in the right layer.
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "C2:OCZZ QROY VNGF LEIS YDOF UOLG", turns: "y' U2 R2 U' L' F R", cursor: 6, current: "C2:FGMK ZNQR UNNV GNEU KWMG WLHU", view: [0.25707, -0.00725, -0.00193, 0.96636], solving: true, solveTop: "W", order: "kinds",
    steps: [{ index: 1, stage: "regrip", start: 0, alg: "y'" }, { index: 2, stage: "cubeTopEdges", start: 1, alg: "U2 R2" }, { index: 3, stage: "cubeTopEdges", start: 3, alg: "U'" }, { index: 4, stage: "cubeTopEdges", start: 4, alg: "L'" }, { index: 5, stage: "cubeTopEdges", start: 5, alg: "F" }, { index: 6, stage: "cubeTopEdges", start: 6, alg: "R", shown: true }], lost: null, edit: null }));
  await settle();
  const g = await probe("guide");
  const pts = g?.pathPoints?.[0] ?? [];
  const offLayer = Math.max(...pts.map((p) => Math.abs(p[0] - 1)));
  check(g?.alg === "R" && g.paths[0] === "W FR/F > UR/U lands" && pts.length && offLayer < 0.05, `the path stays in the right layer (${g?.alg}; ${g?.paths}; at most ${offLayer.toFixed(2)} off it)`);
  // Another saved solve: R D R' takes a corner where a B turn would, turned as a B turn
  // turns it, so its path goes around the back layer (a corner's side sticker, lifted off
  // its own face as it turns, not away from the axis).
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "C2:WNYD SUAZ FEGE PWNF JGXI WPHL", turns: "L U2 F2 U R D R' y R D R'", cursor: 8, current: "C2:IEAR ZZQU DVYT UUDT FXAL BYFU", view: [-0.11795, 0.83439, 0.19631, -0.50133], solving: true, solveTop: "W", order: "kinds",
    steps: [{ index: 1, stage: "cubeTopEdges", start: 0, alg: "L U2" }, { index: 2, stage: "cubeTopEdges", start: 2, alg: "F2 U" }, { index: 3, stage: "cubeTopCorners", start: 4, alg: "R D R'" }, { index: 4, stage: "regrip", start: 7, alg: "y" }, { index: 5, stage: "cubeTopCorners", start: 8, alg: "R D R'", shown: true }], lost: null, edit: null }));
  await settle();
  const h = await probe("guide");
  const i = h?.paths?.indexOf("W DBR/R > UBR/U lands") ?? -1;
  const corner = h?.pathPoints?.[i] ?? [];
  const offBack = Math.max(...corner.map((p) => Math.abs(p[2] + 1)));
  check(h?.alg === "R D R'" && i >= 0 && corner.length && offBack < 0.05, `the corner R D R' puts where B would goes around the back layer (${h?.paths}; at most ${offBack.toFixed(2)} off it)`);
  // The owner's X-Cube shape step D F U2: only the U2 moves the white core edge at the
  // back of the top layer to the front, with the extension piece on top of it. Its own
  // sticker faces back into a notch; its path may follow any sticker of the two, and
  // follows the one facing up, over the top the way U2 turns (by the right, from the
  // back), not the way D, the step's first turn about that axis, turns.
  await probe("restoreDebug", OWNER_U2);
  await settle();
  const x = await probe("guide");
  const j = x?.paths?.indexOf("R Ux.B/U > Ux.F/U") ?? -1;
  const edge = x?.pathPoints?.[j] ?? [];
  const level = edge.slice(6, 19).every((p) => p[1] > 2.6);
  check(x?.alg === "D F U2" && j >= 0 && edge.length && level && edge[12][0] > 0.5, `the edge U2 carries goes over the top by the right (${x?.paths}; middle ${JSON.stringify(edge[12])})`);
});

labTest("guide: a drawn path leaves and arrives nearly straight out, and a copy keeps a level sticker level", async ({ page, check, probe, settle }) => {
  const FACE = { R: [1, 0, 0], L: [-1, 0, 0], U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1] };
  const angle = (u, v) => (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180) / Math.PI;
  const sub = (a, b) => a.map((x, k) => x - b[k]);
  /** The most any path is off straight out of its sticker at its start, or straight onto its face at its end, in degrees. */
  const lean = (g) =>
    Math.max(...g.paths.map((t, i) => {
      if (/ twist$/.test(t)) return 0; // a turn in place has a stem straight out along its axis instead
      const [, f0, f1] = t.match(/\/(\w) > [\w.]+\/(\w)/);
      const pts = g.pathPoints[i];
      return Math.max(angle(sub(pts[1], pts[0]), FACE[f0]), angle(sub(pts[23], pts[24]), FACE[f1]));
    }));
  // One corner cycle from solved: a white X-face corner hops along the top, white up at
  // both ends, and its flying copy keeps white up all the way. (The routes themselves are
  // checked in test/guide-paths.test.ts; this checks what is drawn.)
  await page.click(`[data-tab="solve"]`);
  await setOrder(page, "kinds");
  await page.fill("#alg", "(F' L' F) r (F' L F) r'");
  await page.click("#load");
  await page.click("#last");
  await settle();
  await page.click("#next-step");
  await settle();
  const cycle = await probe("guide");
  const level = cycle.paths.findIndex((t) => /^W [\w.]+\/U > [\w.]+\/U/.test(t));
  const facing = cycle.runnerFacing[level] ?? [];
  check(cycle.stage === "corners" && level >= 0 && facing.length === 13 && facing.every((v) => angle(v, FACE.U) < 3) && lean(cycle) < 47, `a flying copy whose sticker faces up at both ends keeps it facing up all the way (${cycle.alg}; ${cycle.paths.join("; ")}; ${JSON.stringify(facing)})`);
}, { motion: true });

labTest("guide: a flying copy on a path along one turn turns with that turn", async ({ check, probe, settle }) => {
  // In the owner's D F U2, the core double edge at the left of the top layer goes to the
  // right with its two extension pieces, its path following one of their stickers, by the
  // back as U2 turns. With the sticker followed facing up throughout, a spin about it
  // once went the nearer way for a half turn, against the path; the copy now turns a quarter the U way
  // by halfway, as the white edge's copy does.
  await probe("restoreDebug", OWNER_U2);
  await settle();
  const g = await probe("guide");
  /** A quarter of a U turn about the vertical axis, as a quaternion [x, y, z, w], to 0.05. */
  const quarterU = (q) => !!q && Math.abs(q[0]) < 0.05 && Math.abs(q[2]) < 0.05 && Math.abs(q[1] + Math.SQRT1_2) < 0.05 && Math.abs(q[3] - Math.SQRT1_2) < 0.05;
  const m = g?.paths?.findIndex((t) => /^[WYRGBO] (Ux\.L|Lx\.U)\/\w > (Ux\.R|Rx\.U)\//.test(t)) ?? -1, j = g?.paths?.indexOf("R Ux.B/U > Ux.F/U") ?? -1;
  const unit = g?.pathPoints?.[m] ?? [];
  check(m >= 0 && unit.length && unit[12][2] < -0.5 && quarterU(g.runnerTurned[m]?.[6]), `the double edge goes by the back, its copy turning the same way (${g?.paths}; middle ${JSON.stringify(unit[12])}; copy halfway ${JSON.stringify(g?.runnerTurned?.[m]?.[6])})`);
  check(j >= 0 && quarterU(g.runnerTurned[j]?.[6]), `the white edge's copy turns the same way (${JSON.stringify(g?.runnerTurned?.[j]?.[6])})`);
}, { motion: true });

labTest("guide: a flying piece turns only about the axis its sticker turns about", async ({ page, check, probe, settle }) => {
  // The owner's position: Top to bottom's next step is R', which carries the white core
  // single edge at BR (white facing back) to UR, with the extension piece beside it. Everything facing right keeps facing
  // right, so the white sticker, turning from back to up, must stay square to the right
  // all the way, rather than lean out toward it with the path.
  await page.locator("summary", { hasText: "State code" }).click();
  await page.fill("#code", "X2:KLSM RMQS NGSD YZPP ELND KEFV WOPY KHDX CARB ZUAG LCMZ");
  await page.click("#import");
  await settle();
  await page.click(`[data-tab="solve"]`);
  await setOrder(page, "layers");
  await page.click("#next-step");
  await settle();
  const g = await probe("guide");
  // The path follows a white sticker of the edge's unit: its own, or its extension's.
  const unit = g.paths.findIndex((t) => /^W (BR|Rx\.B)\/B > (UR|Rx\.U)\/U/.test(t));
  const facing = g.runnerFacing[unit] ?? [];
  check(g.alg === "R'" && unit >= 0 && facing.length === 13 && facing.every((v) => Math.abs(v[0]) < 0.03), `the edge turns only about the right's axis (${g.paths.join("; ")}; ${JSON.stringify(facing)})`);
}, { motion: true });

labTest("guide: a piece turning in place has a disc, and its unit rises past it, turns, and drops back", async ({ page, check, probe, settle }) => {
  // Top to bottom's next step here turns one white core corner a third of a turn in place,
  // with its two extension pieces.
  await page.locator("summary", { hasText: "State code" }).click();
  await page.fill("#code", "X2:MKCT OOXD PDQK ZTIX BSRG LFFL MBXH TUNQ CCAY TMCT GMUR");
  await page.click("#import");
  await settle();
  await page.click(`[data-tab="solve"]`);
  await setOrder(page, "layers");
  await page.click("#next-step");
  await settle();
  const g = await probe("guide");
  const tw = g.twists[0];
  check(g.stage === "coreTopC" && g.twists.length === 1 && g.paths.some((t) => new RegExp(`^W ${tw.slot}/\\w > ${tw.slot}/\\w twist$`).test(t)), `the corner turning in place gets a twist, not a path (${g.alg}: ${g.paths.join("; ")})`);
  check(Math.abs(tw.angle) === 120 && Math.sign(tw.half) === Math.sign(tw.angle) && Math.abs(Math.abs(tw.half) - 60) < 3, `the disc shows a third of a turn, and the flying piece turns the same way (${tw.angle}, halfway ${tw.half})`);
  check(g.units.every((n) => n === 3), `every core corner of the step flies with its two extension pieces (${g.units.join(" ")})`);
  check(g.flyersLit, "the flying pieces are made and lit like the puzzle's own, with shadows");
  // Out, hold past the disc while turning, back; each part eased, so the rise comes to rest at the disc.
  const lift = tw.lift, top = Math.max(...lift);
  const rise = lift.slice(0, 8), fall = lift.slice(17);
  check(lift[0] === 0 && lift[24] === 0 && top > 1 && lift.slice(8, 17).every((v) => v === top), `the unit rises along the stem to past the disc, stays there, and drops back (${lift.join(" ")})`);
  check(rise.every((v, k) => k === 0 || v >= rise[k - 1]) && fall.every((v, k) => k === 0 || v <= fall[k - 1]) && top - lift[7] < 0.06 * top && lift[1] < 0.06 * top, `it eases into and out of the spot past the disc, as at the start and end (${lift.join(" ")})`);
}, { motion: true });

labTest("guide: only the pieces a step moves or turns keep their colors", async ({ page, check, probe, settle }) => {
  // The owner's position: Top to bottom's next step (R' D2 R) moves the white core corners
  // at DBL and DFL, each with its two extension pieces. The white core corners at UBL and
  // UFL are not yet white up either, but the step leaves them as they are: light gray.
  await page.locator("summary", { hasText: "State code" }).click();
  await page.fill("#code", "X2:JOJT HKNW MEZE HNZG NDXA YKTH CBNN CGVJ JLAC BAPV SSXJ");
  await page.click("#import");
  await settle();
  await page.click(`[data-tab="solve"]`);
  await setOrder(page, "layers");
  await page.click("#next-step");
  await settle();
  const g = await probe("guide");
  check(g.alg === "R' D2 R" && g.focus.length === 6 && ["DBL", "DFL"].every((s) => g.focus.includes(s)) && !g.focus.some((s) => ["UBL", "UFL"].includes(s)), `only the moved corners and their extension pieces keep their colors (${g.focus.join(" ")})`);
  check(g.darkGray > 0 && g.gray > 0, `what else the turns move is darker gray, and what they leave alone lighter (${g.darkGray} darker, ${g.gray} lighter)`);
});

labTest("guide: Full color grays nothing and gives every piece its glow back, and is kept", async ({ page, check, probe, settle, play }) => {
  await play("R U R' U'");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  // Past any regrip, to a step that grays pieces.
  for (let i = 0; i < 6 && !(await probe("guide")).gray; i++) {
    await page.click("#guide-start");
    await page.waitForFunction(() => !document.getElementById("next-step").disabled, null, { timeout: 60000 });
    await page.click("#next-step");
    await settle();
  }
  const gray = await probe("guide");
  check(!gray.fullColor && gray.gray + gray.darkGray > 0 && gray.otherNoGlow > 0, `to begin with the step grays pieces and takes their glow (${gray.gray} + ${gray.darkGray} gray, ${gray.otherNoGlow} glows off)`);
  await page.click("#guide-colors");
  await settle();
  const full = await probe("guide");
  const pressed = await page.$eval("#guide-colors", (b) => b.getAttribute("aria-pressed") === "true" && b.classList.contains("sel"));
  check(full.fullColor && pressed && full.gray + full.darkGray === 0 && full.otherNoGlow === 0, `Full color: nothing is gray and no glow is off (${full.gray} + ${full.darkGray} gray, ${full.otherNoGlow} glows off)`);
  check(full.arrows === gray.arrows && full.arrows > 0, `the paths stay (${full.arrows} of ${gray.arrows})`);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  check(fits, "the page is no wider than the screen");
  await reloadFresh(page);
  await page.waitForFunction(() => window.xcubeProbe);
  check(await page.$eval("#guide-colors", (b) => b.classList.contains("sel")), "the choice is kept on the device");
  // The switch shows only during a solve.
  await play("R U");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  await page.click("#guide-colors");
  check(!(await page.$eval("#guide-colors", (b) => b.classList.contains("sel"))), "a second tap turns it off");
}, { url: hostedUrl });

async function checkLostLandmarkNoun(probe, text) {
  assert.match(text, /\bcenter\b/);
  await probe("setLandmarkPresentation", { landmarkNoun: "axial" });
  assert.equal((await probe("lost")).text, text.replace(/\bcenter\b/g, "axial"));
  await probe("setLandmarkPresentation", { landmarkNoun: "center" });
  assert.equal((await probe("lost")).text, text);
}

labTest("lost: grid interviews keep their questions, answers and wording", async ({ page, probe, settle, play }) => {
  const expected = { xcube: "28957cff285bf4036bce390fa8bd8d763ca376be77734b41f58f0281bcd0e557", cube3: "b93f7866e38d5e868f9cb3c25fd29e255b3d5a81e374ff6855dbc23787afeafb" };
  for (const puzzle of Object.keys(expected)) {
    await page.selectOption("#puzzle-picker", puzzle);
    if (await page.locator("#confirm").isVisible()) await page.click("#confirm-yes");
    assert.equal(await page.locator("#puzzle-picker").inputValue(), puzzle);
    await settle();
    await play("R U R' F");
    await page.click('[data-tab="solve"]');
    await page.click("#next-step");
    await settle();
    await page.waitForFunction(() => !document.getElementById("lost").disabled);
    const transcript = [];
    const checkedWording = new Set();
    for (const pick of [1, 3, 5]) {
      await page.click("#lost");
      await settle();
      if ((await probe("lost")).phase === "last") {
        await page.click('#lost-opts [data-lost="unknown"]');
        await settle();
      }
      assert.ok(await probe("lostPick", pick));
      for (let i = 0; i < 12; i++) {
        const { phase, question, answers, text } = await probe("lost");
        const answer = await probe("lostAnswer");
        transcript.push({ phase, question, answers, text, answer });
        if (/\bcenter\b/.test(text) && !checkedWording.has(phase)) {
          await checkLostLandmarkNoun(probe, text);
          checkedWording.add(phase);
        }
        if (phase === "confirm") break;
        assert.ok(answers.includes(answer), JSON.stringify({ phase, question, answers, text, answer }));
        await page.locator(`#lost-opts [data-lost="${answer}"]`).click();
        await settle();
      }
      assert.equal((await probe("lost")).phase, "confirm");
      await page.click(".lost-cancel");
      await settle();
    }
    assert.deepEqual([...checkedWording].sort(), ["ask", "front", "up"]);
    const digest = createHash("sha256").update(JSON.stringify(transcript)).digest("hex");
    assert.equal(digest, expected[puzzle], puzzle);
  }
});

/** Open the Axis Cube's first solve step and start Lost? after a slip. */
async function lostOnAxis({ page, play, probe, settle }) {
  await page.selectOption("#puzzle-picker", "axis");
  await play("R U R' F");
  await page.click('[data-tab="solve"]');
  await page.click("#next-step");
  await page.locator("#lost").waitFor({ state: "visible" });
  await settle();
  await page.click("#lost");
  await settle();
  if ((await probe("lost")).phase === "last") {
    await page.locator("#lost-opts .lost-turn.primary").click();
    await settle();
  }
  assert.equal(await probe("lostPick", 1), "amount");
}

labTest("lost: wide-screen disclosure headings work while their turn controls stay locked", async ({ page, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:AAUA ZZCR MPGR VRJQ OYJL FYIX", turns: "R D R", cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg: "R D R", shown: true }] }));
  await settle();
  await page.click("#lost");
  await settle();
  const question = await probe("lost");
  const heading = page.getByRole("button", { name: "Turn the puzzle", exact: true });
  const guide = page.locator("#guide");
  const before = await guide.evaluate((el) => el.getBoundingClientRect().top + scrollY);
  await heading.click();
  assert.equal(await heading.getAttribute("aria-expanded"), "false");
  assert.ok(await page.locator("#load").isHidden());
  assert.ok(await guide.evaluate((el) => el.getBoundingClientRect().top + scrollY) < before);
  await heading.press("Enter");
  assert.equal(await heading.getAttribute("aria-expanded"), "true");
  for (const control of ["#load", "#sticky-mod", "#turn-info-btn"]) {
    assert.ok(await page.locator(control).evaluate((el) => !!el.closest("[inert]")));
  }
  assert.deepEqual(await probe("lost"), question);
  await page.click(".lost-cancel");
  assert.equal(await page.locator("#load").evaluate((el) => el.closest("[inert]") !== null), false);
}, { context: { viewport: { width: 1366, height: 886 }, hasTouch: true } });

labTest("lost: the Axis Cube draws orientation choices with the 3D view collapsed", async ({ page, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  const alg = "R D R";
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:AAUA ZZCR MPGR VRJQ OYJL FYIX", turns: alg, cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg, shown: true }] }));
  await settle();
  await page.click("#lost");
  await page.click("#lost-opts .lost-turn.primary");
  await settle();
  assert.equal(await probe("lostPick", 1), "amount");
  const heading = page.getByRole("button", { name: "3D view", exact: true });
  await heading.click();
  assert.equal(await heading.getAttribute("aria-expanded"), "false");
  assert.ok(await page.locator("#scene").isHidden());
  for (const phase of ["up", "front"]) {
    assert.equal((await probe("lost")).phase, phase);
    await page.locator(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`).click();
    await settle();
  }
  assert.equal((await probe("lost")).phase, "up-orientation");
  assert.ok(await page.locator("#scene").isHidden());
  const painted = await page.locator("#lost-opts .lost-shape canvas").evaluateAll((canvases) =>
    canvases.map((canvas) => canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
      .some((value, index) => index % 4 === 3 && value > 0)));
  assert.deepEqual(painted, [true, true, true, true], "each picture draws pixels while the 3D view is collapsed");
}, { context: { viewport: { width: 1366, height: 886 }, hasTouch: true } });

labTest("lost: the Axis Cube describes the ring using a visible colored center", async ({ page, probe, settle }) => {
  const steps = [
    ["cubeTopEdges", 0, "R2"], ["cubeTopEdges", 1, "U R U'"], ["cubeTopEdges", 4, "F'"], ["cubeTopEdges", 5, "L' U' F U"],
    ["regrip", 9, "y"], ["cubeTopCorners", 10, "R D R'"], ["regrip", 13, "y'"], ["cubeTopCorners", 14, "R D' R'"],
    ["cubeTopCorners", 17, "R' D R"], ["regrip", 20, "y'"], ["cubeTopCorners", 21, "R' D R"], ["regrip", 24, "y'"],
    ["cubeTopCorners", 25, "R D R'"], ["regrip", 28, "y'"], ["cubeTopCorners", 29, "R D' R'"], ["cubeTopAlign", 32, "U2"], ["regrip", 33, "z2"],
  ];
  const turns = steps.map(([, , alg]) => alg).join(" ");
  await probe("restoreDebug", JSON.stringify({
    lab: "x-cube debug 1", base: "A2:HWYT UCUR MEZX YJGU UBDY SHNC",
    turns: `${turns} x2 y2`, cursor: 36, solving: true, solveAnswers: {}, solveTop: 10,
    view: [-0.01467, 0.67967, 0.0136, -0.73324],
    steps: steps.map(([stage, start, alg], i) => ({ index: i + 1, stage, start, alg, shown: start === 33 })),
    lost: { turns, cursor: 33, shown: 33, answers: ["RY", "GW"], editing: false },
  }));
  await settle();
  const q = await probe("lost");
  assert.equal(q.phase, "ask");
  assert.equal((await probe("lostRing"))?.slot, "DB");
  assert.match(q.text, /below the red and yellow center/, "a colored center is used even with a closer gray center");
  await checkLostLandmarkNoun(probe, q.text);
  await page.click('[data-view="home"]');
  await settle();
  assert.doesNotMatch((await probe("lost")).text, /center/, "the question uses the ring alone when it has no visible colored landmark");
  await page.click('[data-view="bottom"]');
  await settle();
  assert.match((await probe("lost")).text, /below the green and white center/, "rotating the view updates the landmark");
  assert.equal((await probe("lostRing"))?.slot, "DB", "changing the view keeps the sticker being asked about");
}, { context: { viewport: { width: 1366, height: 886 }, hasTouch: true } });

labTest("lost: the Axis Cube names two-color centers and finds a slip from the marked pieces", async (lab) => {
  const { page, check, probe, settle } = lab;
  await page.selectOption("#puzzle-picker", "axis");
  await page.click('[data-tab="solve"]');
  const alg = "U R F";
  const start = State.solved(AXIS_CUBE);
  assert.ok(applyTurns(start, parseAlg("F' R' U'", AXIS_CUBE)).ok);
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: encodeState(start), turns: alg, cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg, shown: true }] }));
  await settle();
  await page.click("#lost");
  await page.click("#lost-opts .lost-turn.primary");
  await settle();
  assert.equal(await probe("lostPick", 1), "amount");
  const reply = async () => {
    const a = await probe("lostAnswer");
    await page.locator(`#lost-opts [data-lost="${a}"]`).click();
    await settle();
  };
  const up = await probe("lost");
  check(up.answers.length === 6 && up.answers.every((a) => a.length === 2) && /Which center is on top/.test(up.text),
    "six two-color centers name the options for the top");
  check(await page.locator("#lost-opts button").getByText(/Purple and white/).count() === 1, "centers use the Hold line's names");
  await reply();
  const front = await probe("lost");
  check(front.answers.length === 4 && front.known === 0, "the front has four choices and the centers are gray until oriented");
  await reply();
  const top = await probe("lost");
  assert.equal(top.phase, "up-orientation");
  assert.match(top.text, /^Keep holding your puzzle the same way\. Which picture matches how the \w+ and \w+ center sits on top\?$/);
  await checkLostLandmarkNoun(probe, top.text);
  assert.ok(top.outlined);
  const canvases = page.locator("#lost-opts .lost-shape canvas");
  assert.equal(await canvases.count(), 4);
  const pictures = await canvases.evaluateAll((nodes) => nodes.map((canvas) => canvas.toDataURL()));
  assert.equal(new Set(pictures).size, 4, "the four orientations look different");
  const topChoice = await probe("lostAnswer");
  const upSlot = AXIS_CUBE.slotAt([0, 1, 0]);
  assert.notEqual(decodeState(await probe("state")).ori[upSlot], Number(topChoice.slice(2)),
    "the slip turns the real center away from the step's result");
  await reply();
  const frontPose = await probe("lost");
  assert.equal(frontPose.phase, "front-orientation");
  assert.equal(frontPose.known, 2, "the top center keeps both colors after its orientation is told");
  assert.equal(decodeState(await probe("state")).ori[upSlot], Number(topChoice.slice(2)));
  await page.click("#lost-undo");
  await settle();
  assert.deepEqual(await probe("lost"), top, "Undo restores the last prompt and its candidates");
  await reply();
  const frontChoice = await probe("lostAnswer");
  await reply();
  const shown = decodeState(await probe("state"));
  assert.equal(shown.ori[upSlot], Number(topChoice.slice(2)));
  assert.equal(shown.ori[AXIS_CUBE.slotAt([0, 0, 1])], Number(frontChoice.slice(2)));
  check((await probe("lost")).known === 4, "both centers sit as entered and keep both colors");
  for (let asked = 0; (await probe("lost")).phase === "ask" && asked < 12; asked++) {
    const l = await probe("lost");
    const r = await probe("lostRing");
    check(!l.answers.includes("empty"), "the Axis Cube always has a piece here");
    if (r) {
      const point = await probe("sticker", r.slot, r.face);
      const hit = await probe("at3d", r.x, r.y);
      check(/center|circled spot/.test(l.text) && r.normal.filter((v) => Math.abs(v) > 0.1).length > 1 &&
        Math.hypot(point.x - r.x, point.y - r.y) < 3 && hit?.slot === r.slot && hit?.face === r.face,
        `the ring is centered on the visible tilted sticker ${r.slot}/${r.face}`);
    } else check(l.outlined && l.answers.some((a) => a.startsWith("shape:")), "the halo marks the piece to compare");
    await reply();
  }
  check((await probe("lost")).phase === "confirm" && (await probe("lostAnswer")) === "yes", "the found position matches the slip");
  await reply();
  check((await probe("guide")).stage === "recover", "Yes loads Back on track");
});

labTest("lost: the Axis Cube offers pictures when a slip leaves a center turned", async ({ page, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await page.click('[data-tab="solve"]');
  const alg = "R D R";
  const base = "A2:AAUA ZZCR MPGR VRJQ OYJL FYIX";
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base, turns: alg, cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg, shown: true }],
    lost: { turns: alg, cursor: 0, shown: 0, shapeQuestions: "whole-piece", answers: [] } }));
  await settle();
  await page.click("#lost-opts .lost-turn.primary");
  await settle();
  assert.equal(await probe("lostPick", 1), "amount");
  const reply = async () => {
    await page.locator(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`).click();
    await settle();
  };
  for (let i = 0; i < 10; i++) {
    const q = await probe("lost");
    if (q.question === "R?" || q.phase === "confirm" || q.phase === "giveup") break;
    await reply();
  }

  const center = await probe("lost");
  assert.equal(center.question, "R?", "the right center itself is marked");
  assert.match(center.text, /Which picture shows how the green and purple center sits/);
  await checkLostLandmarkNoun(probe, center.text);
  assert.ok(center.outlined);
  const label = page.locator("#lost-center-label");
  assert.ok(await label.isVisible(), "the marked center has a color label while its orientation is unknown");
  assert.equal(await label.locator("i").count(), 2);
  assert.equal(await probe("lostRing"), null);
  assert.equal(await page.locator('#lost-opts [data-lost="none"]').textContent(), "Neither one");
  const shapes = page.locator("#lost-opts .lost-shape canvas");
  assert.equal(await shapes.count(), 2);
  const pictures = await shapes.evaluateAll((canvases) => canvases.map((canvas) => canvas.toDataURL()));
  assert.notEqual(pictures[0], pictures[1], "the center's two orientations look different");
  const colored = await shapes.evaluateAll((canvases) => canvases.map((canvas) => {
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels.some((green, i) => i % 4 === 1 && green > pixels[i - 1] + 20 && green > pixels[i + 1] + 20);
  }));
  assert.deepEqual(colored, [true, true], "both pictures show the center's green sticker in color");
  const saved = await probe("debugInfo");
  await probe("restoreDebug", saved);
  await settle();
  assert.deepEqual((await probe("lost")).answers, center.answers, "the shape question replays with the same choices");

  assert.match(await probe("lostAnswer"), /^shape:/);
  await reply();
  assert.equal((await probe("lost")).phase, "confirm");
  assert.equal((await probe("lost")).known, center.known + 2, "the answer keeps both center stickers in color");
  assert.ok(!(await label.isVisible()), "the color label goes away when the center is known");
  const truth = decodeState(base);
  assert.ok(applyTurns(truth, parseAlg("R2 D R", AXIS_CUBE)).ok);
  assert.equal(await probe("state"), encodeState(truth), "the selected shape recovers the exact turned center");
  await reply();
  assert.equal((await probe("guide")).stage, "recover");
});

labTest("lost: Different shape offers the one-color corner in a saved Axis Cube interview", async ({ page, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await page.click('[data-tab="solve"]');
  const alg = "R D R";
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:AAUA ZZCR MPGR VRJQ OYJL FYIX", turns: alg, cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg, shown: true }],
    lost: { turns: alg, cursor: 0, shown: 0, answers: ["t:2", "PW", "GW", "B", "R", "P", "W"] } }));
  await settle();

  const corner = AXIS_CUBE.slotPos.findIndex((p) => p.every((v) => v === 1));
  const stickers = (id) => AXIS_CUBE.pieces[id].faces.filter((face) => face.sticker).length;
  const shown = decodeState(await probe("state"));
  assert.equal((await probe("lostRing"))?.slot, "UFR");
  assert.equal(stickers(shown.occ[corner]), 3, "the old interview points to a three-color corner");
  assert.equal(await page.locator('#lost-opts [data-lost="black"]').count(), 0);
  const before = await probe("lost");

  await page.getByRole("button", { name: "Different shape", exact: true }).click();
  await settle();
  assert.equal(await probe("lostRing"), null);
  assert.ok((await probe("lost")).outlined, "the halo now marks the whole corner");
  const choices = page.locator("#lost-opts .lost-shape");
  const ids = await choices.evaluateAll((cards) => cards.map((card) => Number(card.dataset.piece)));
  assert.deepEqual(ids.map(stickers), [3, 1]);
  assert.equal(await page.locator('#lost-opts [data-lost="none"]').textContent(), "Neither one");
  await page.click("#lost-undo");
  await settle();
  assert.deepEqual(await probe("lost"), before, "Undo backs out of the shape chooser");
  await page.getByRole("button", { name: "Different shape", exact: true }).click();
  await settle();
  await page.locator(`#lost-opts .lost-shape[data-piece="${ids[1]}"]`).click();
  await settle();
  assert.equal(stickers(decodeState(await probe("state")).occ[corner]), 1, "the sketch selects the one-color corner");
});

labTest("lost: the Axis Cube turns to a sticker that would be hidden in the first view", async ({ page, probe, settle }) => {
  await page.selectOption("#puzzle-picker", "axis");
  await page.click('[data-tab="solve"]');
  const alg = "U' R' F F' U R";
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: "A2:ELHY EKZG HECZ PJQN BXNQ UCUP", turns: alg, cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg, shown: true }],
    lost: { turns: alg, cursor: 0, shown: 0, answers: ["t:5", "PW", "GW", "black", "black", "black", "black"] } }));
  await settle();
  await page.locator('#lost-opts [data-lost="R"]').click();
  await settle();
  const ring = await probe("lostRing");
  assert.equal(ring?.slot, "U");
  const hit = await probe("at3d", ring.x, ring.y);
  assert.equal(hit?.slot, ring.slot, "the up center is visible in front of the ring");
  assert.equal(hit?.face, ring.face, "the ring points to the center's asked sticker");
});

labTest("lost: the Axis Cube opens placements from the closest position and searches again after editing", async (lab) => {
  const { page, probe, check, settle } = lab;
  await lostOnAxis(lab);
  const before = JSON.parse(await probe("debugInfo")).lost;
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 4; j++) {
      await page.locator(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`).click();
      await settle();
    }
    const reject = (await probe("lost")).phase === "confirm" ? "no" : "none";
    await page.click(`#lost-opts [data-lost="${reject}"]`);
    await page.click('#lost-opts [data-lost="color"]');
    await settle();
    const edit = JSON.parse(await probe("debugInfo"));
    check(edit.solving && edit.lost.editing && !!edit.edit.placement &&
      edit.edit.shape === edit.current && await page.locator("#edit-done").textContent() === "Continue search",
      "the placement editor starts from the nearest candidate with the solve kept");
    if (i === 0) {
      await page.click("#edit-cancel");
      await settle();
      const back = JSON.parse(await probe("debugInfo"));
      check(!back.lost && back.cursor === before.cursor && back.turns === before.turns, "Cancel edit restores the solve");
      await page.click("#lost");
      await settle();
      await page.click(".lost-cancel");
      await settle();
      const canceled = JSON.parse(await probe("debugInfo"));
      check(!canceled.lost && canceled.cursor === before.cursor && canceled.turns === before.turns, "Cancel restores the solve");
      await page.click("#lost");
      await settle();
      if ((await probe("lost")).phase === "last") {
        await page.locator("#lost-opts .lost-turn.primary").click();
        await settle();
      }
      assert.equal(await probe("lostPick", 1), "amount");
    }
  }
  const debug = JSON.parse(await probe("debugInfo"));
  const target = decodeState(debug.base);
  const turns = parseAlg(debug.lost.turns, AXIS_CUBE);
  // Candidate 1 makes the step's first turn by the first other amount.
  const changed = debug.steps.find((step) => step.start === debug.lost.shown).start;
  turns[changed].amount = turns[changed].amount === 1 ? 2 : 1;
  assert.ok(applyTurns(target, turns).ok);
  for (let i = 0; i < AXIS_CUBE.numSlots; i++) {
    await page.click("#placement-next");
    const { spot } = JSON.parse(await probe("debugInfo")).edit;
    await page.locator(`#placement-list [data-piece="${target.occ[spot]}"][data-orientation="${target.ori[spot]}"]`).click();
  }
  await page.click("#edit-done");
  await settle();
  check((await probe("guide")).stage === "recover" && await probe("state") === encodeState(target),
    "Continue search finds the slip from the edited position and loads Back on track");
});

labTest("lost: a long Axis Cube recovery search gives the delayed busy notice a frame and clears it", async ({ page, probe, settle, check }) => {
  const puzzle = AXIS_CUBE;
  const alg = "R U F' L2 D B R' U2 F D' L B2 R U' F2 D L' B U R2 F' L2 D B M E S U D'";
  const base = State.solved(puzzle);
  const turns = parseAlg(alg, puzzle);
  const recovered = base.clone();
  const undo = [...turns].reverse().map((t) => ({ ...t, amount: 4 - t.amount }));
  assert.ok(applyTurns(recovered, undo).ok);
  await probe("restoreDebug", JSON.stringify({ lab: "x-cube debug 1", base: encodeState(recovered), turns: alg, cursor: 0,
    solving: true, steps: [{ index: 1, stage: "recover", start: 0, alg, shown: true }] }));
  await page.click('[data-tab="solve"]');
  await settle();
  const clickAndRead = (selector) => page.evaluate((sel) => {
    const pill = document.getElementById("busy");
    const start = performance.now();
    document.querySelector(sel).click();
    const synchronousMs = performance.now() - start;
    const style = getComputedStyle(pill);
    return { on: !pill.hidden && pill.classList.contains("on"), text: pill.textContent, delay: style.transitionDelay,
      opacity: style.opacity, synchronousMs, phase: window.xcubeProbe.lost()?.phase };
  }, selector);
  for (const [selector, phase, next] of [["#lost", undefined, "last"], ['#lost-opts [data-lost="unknown"]', "last", "up"]]) {
    const notice = await clickAndRead(selector);
    check(notice.on && notice.text === "Looking for your puzzle…" && notice.opacity === "0" && notice.delay === "0.25s" && notice.phase === phase,
      `29 turns: the delayed notice is set before building candidates (${JSON.stringify(notice)})`);
    await settle();
    check((await probe("lost")).phase === next && await page.locator("#busy").isHidden(),
      "the search advances the interview and clears the notice");
  }
  const saved = await probe("debugInfo");
  await page.evaluate((json) => {
    const pill = document.getElementById("busy");
    const observer = new MutationObserver(() => {
      if (pill.hidden || pill.textContent !== "Looking for your puzzle…") return;
      window.__lostReplayNotice = { delay: getComputedStyle(pill).transitionDelay, replayed: !!window.xcubeProbe.lost() };
      observer.disconnect();
    });
    observer.observe(pill, { attributes: true });
    window.xcubeProbe.restoreDebug(json);
  }, saved);
  await settle();
  assert.deepEqual(await page.evaluate(() => window.__lostReplayNotice), { delay: "0.25s", replayed: false });
  assert.equal((await probe("lost")).phase, "up");
  assert.ok(await page.locator("#busy").isHidden());
});

labTest("lost: the 3x3x3 offers its colors and excludes the opposite center", async ({ page, check, probe, settle, play }) => {
  await page.selectOption("#puzzle-picker", "cube3");
  await play("R U R' F");
  await page.click('[data-tab="solve"]');
  await page.click("#next-step");
  await settle();
  await page.click("#lost");
  await settle();
  if ((await probe("lost")).phase === "last") {
    await page.click('#lost-opts [data-lost="unknown"]');
    await settle();
  }
  const answers = () => page.$$eval("#lost-opts [data-lost]", (buttons) => buttons.map((b) => b.dataset.lost));
  check((await answers()).join(" ") === "W Y G B R O", "the 3x3x3 offers all six center colors");
  await page.click('#lost-opts [data-lost="R"]');
  await settle();
  check((await answers()).join(" ") === "W Y G B", "the front center excludes red and its opposite orange");
});

labTest("lost: the interview finds a slip from a few answers, and Yes loads a step that undoes it", async ({ page, check, probe, settle, play }) => {
  await play("R U R' F");
  await page.click(`[data-tab="solve"]`);
  // Two steps, the second loaded and not played: as if followed on a puzzle in hand.
  await page.click("#next-step");
  await settle();
  await page.click("#guide-start");
  await page.waitForFunction(() => !document.getElementById("next-step").disabled, null, { timeout: 60000 });
  await page.click("#next-step");
  await settle();
  const before = { guide: await probe("guide"), lostOn: await page.$eval("#lost", (b) => !b.disabled) };
  check(before.lostOn && before.guide?.index === 2, `Lost? is there during a solve (step ${before.guide?.index})`);
  await page.click("#lost");
  await settle();
  const last = await probe("lost");
  const stepTurns = (await probe("guide")).turns;
  if (stepTurns > 1) {
    check(last.phase === "last" && last.answers.length === stepTurns + 1 && last.answers.at(-1) === "unknown" && last.gray > 0 && /Which turn of step 2 did you make last\?/.test(last.text), `it first asks which turn of the step was made last, one button a turn (${JSON.stringify(last)})`);
    await page.click(`#lost-opts [data-lost="${last.answers[last.answers.length - 2]}"]`);
    await settle();
  } else check(last.phase === "up", `with a step of one turn, there is no asking which was last (${last.phase})`);
  const up = await probe("lost");
  check(up.phase === "up" && up.answers.length === 6 && up.gray > 0, `then which center is on top, with the puzzle shown gray (${JSON.stringify(up)})`);
  check(await page.evaluate(() => {
    const p = window.xcubeProbe, withoutGlow = p.drawnLight(false);
    return p.effects().glow3d && p.drawnLight(true).every((pixel, i) => pixel === withoutGlow[i]);
  }), "the gray puzzle in Lost? has no glow even with Glow on");
  const inert = await page.evaluate(() => ["dock", "tabs", "shuffle", "load", "alg-save", "undo"].every((id) => document.getElementById(id).closest("[inert]")));
  check(inert, "the turn list, the tabs, the other panels and Undo are set aside");
  const turnedBefore = await probe("debugInfo");
  // Inert stops a tap; a handler reached another way (a key, a script) must do nothing too.
  await page.evaluate(() => document.getElementById("undo").click());
  await settle();
  check(JSON.parse(await probe("debugInfo")).current === JSON.parse(turnedBefore).current, "Undo doesn't turn the puzzle shown while Lost? asks");
  // The person's puzzle: one of the slips (not the right result).
  const slip = await probe("lostPick", Math.max(1, Math.floor(up.answers.length / 2)));
  check(slip && slip !== "none", `a slipped puzzle is picked (${slip})`);
  let asked = 0, slowest = Infinity;
  for (let k = 0; k < 12; k++) {
    const l = await probe("lost");
    if (l.phase === "confirm") break;
    if (l.phase === "ask") {
      if (l.question.endsWith("?")) {
        // The halo's outline, which the puzzle in front hides: around the piece there, or a glass box in an empty spot.
        const o = await probe("outlineOver");
        check(/is there a piece here\?/.test(l.text) && l.outlined && o.purple > 30, `a question about a spot asks about "here", outlined by the halo (${l.text}; ${o.purple} purple pixels)`);
      }
      check(/^Look at your puzzle, not the screen\. (Over on the right side|Over on the left side|Up on the top|Down on the bottom|On the side facing you|Around on the back), the one with a (white|yellow|green|blue|red|orange) center, (what color is the sticker shown in the ring|is there a piece here)\?$/.test(l.text), `the question says which side of the puzzle as held, by its center (${l.text})`);
      asked++;
      check(l.marked, `question ${asked} marks its spot (${l.question})`);
    }
    const a = await probe("lostAnswer");
    await page.click(`#lost-opts [data-lost="${a}"]`);
    const turn = await probe("viewTurn");
    if (turn && turn.quarters > 0.1 && (await probe("lost"))?.phase === "ask") slowest = Math.min(slowest, turn.ms / turn.quarters);
    await settle();
  }
  check(isFinite(slowest) && slowest >= 1500, `the view turns to each spot as slowly as the slowest turn (${Math.round(slowest)} ms a quarter turn)`);
  const found = await probe("lost");
  check(found.phase === "confirm" && found.gray === 0 && !found.marked && (await probe("lostAnswer")) === "yes", `after ${asked} questions it shows the puzzle found, in color (${JSON.stringify(found)})`);
  await page.click(`#lost-opts [data-lost="yes"]`);
  await settle();
  const g = await probe("guide");
  check(!(await probe("lost")) && g.stage === "recover" && g.turns > 0 && g.gray === 0, `Yes loads a step that undoes the turns made (${g.stage}, ${g.turns} turns, ${g.alg})`);
  const notInert = await page.evaluate(() => !document.getElementById("dock").inert && !document.getElementById("tabs").inert);
  check(notInert, "the turn list and the tabs are back");
  await page.click("#guide-start");
  await page.waitForFunction(() => !document.getElementById("next-step").disabled, null, { timeout: 60000 });
  await page.click("#next-step");
  await settle();
  const again = await probe("guide");
  check(again.index === 1 && again.stage !== "recover", `once undone, Next step gives the first step again (step ${again.index}, ${again.stage})`);
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  check(fits, "the page is no wider than the screen");
}, { motion: true });

/** A Pyraminx Lost? interview from step `at` of the solve of "R U L' B", checked question by question. */
/**
 * Runs a Pyraminx Lost? interview from step `at`, which is held turned over when `over`;
 * the person says they hold it turned over when `said` (not, when they forgot to turn it).
 */
async function pyraminxInterview({ page, check, probe, settle, play }, at, over, said = over) {
  await play("R U L' B");
  await page.click(`[data-tab="solve"]`);
  for (let k = 0; k < at; k++) {
    if (k) {
      await page.click("#guide-start");
      await page.waitForFunction(() => !document.getElementById("next-step").disabled, null, { timeout: 60000 });
    }
    await page.click("#next-step");
    await settle();
  }
  check((await probe("guide")).index === at, `step ${at} is shown`);
  check(await page.$eval("#lost", (b) => !b.hidden && !b.disabled), "Lost? is offered during a Pyraminx solve");
  const stepAlg = (await probe("guide")).alg;
  await page.click("#lost");
  await settle();
  // The direction held up (the U point, or the yellow face held point down), as the view shows it: +y is up on screen.
  const upOnScreen = (q) => {
    const [x, y, z, w] = q, [vx, vy, vz] = PYRAMINX.grips[0].tumbleUp.map((c) => (said ? -c : c) / Math.sqrt(3));
    const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
    return vy + w * ty + (z * tx - x * tz);
  };
  const where = said ? "on the right|on the left|on top|toward you" : "on the right|on the left|on the bottom|toward you";
  let asked = 0, heldView = null, turnedAway = 0;
  for (let k = 0; k < 16; k++) {
    const l = await probe("lost");
    if (l.phase === "confirm") break;
    if (l.phase === "last") {
      const names = await page.$$eval("#lost-opts .lost-turn", (bs) => bs.map((b) => b.textContent).join(" "));
      check(names === stepAlg, `the turns to choose from are named as the step writes them, held as it is (${names}; ${stepAlg})`);
      await page.click(`#lost-opts [data-lost="${l.answers[l.answers.length - 2]}"]`);
      await settle();
      continue;
    }
    check(l.phase !== "up" && l.phase !== "front", `no question asks for a face's color, which may show nowhere (${l.text})`);
    if (l.phase === "orient") {
      check(/Hold your puzzle with a face toward you, as you have been, without turning anything\. Is a vertex on top or a face\?$/.test(l.text) && l.answers.join() === "held,over",
        `it asks only whether a vertex or a face is on top (${l.text}; ${l.answers})`);
      check(!!(await probe("lostPick", 1)), "a slipped puzzle is picked");
      check((await probe("lostAnswer")) === (over ? "over" : "held"), "the step's own hold is the answer to expect");
      check((await page.$$eval("#lost-opts button", (bs) => bs.map((b) => b.textContent))).join() === "Vertex,Face", "the answers read Vertex and Face");
      await page.click(`#lost-opts [data-lost="${said ? "over" : "held"}"]`);
      await settle();
      continue;
    }
    if (l.phase === "ask") {
      asked++;
      const colorsShown = await page.evaluate(() => ({
        hold: getComputedStyle(document.getElementById("hold")).visibility,
        pills: [...document.querySelectorAll("[id^=compass-] svg.cmp-dir")].filter((svg) => svg.style.color !== "transparent" || svg.querySelector(".cmp-sectors path")).length,
      }));
      check(colorsShown.hold === "hidden" && colorsShown.pills === 0, `no guessed colors show on the hold line or the pills (${JSON.stringify(colorsShown)})`);
      check(new RegExp(`^Look at your puzzle, not the screen\\. On the face (${where}), what color is the sticker shown in the ring\\?$`).test(l.text),
        `the question names the face only by where it is as held (${l.text})`);
      const r = await probe("lostRing");
      const point = r && await probe("sticker", r.slot, r.face);
      const hit = r && await probe("at3d", r.x, r.y);
      check(!!r && Math.hypot(point.x - r.x, point.y - r.y) < 3 && hit?.slot === r.slot && hit?.face === r.face, `the ring is centered on the visible sticker asked about (${JSON.stringify(r)})`);
      // A face in view (toward you, or on top) is asked about with the puzzle shown as held, the same view each time.
      if (/the face (toward you|on top)/.test(l.text)) {
        const v = await probe("view");
        heldView ??= v;
        check(v.every((x, i) => Math.abs(x - heldView[i]) < 1e-3), `a face in view is asked about without turning the puzzle (${l.text})`);
      } else turnedAway++;
      // Looking up at the face on the bottom, up points into the screen.
      if (!/the face on the bottom/.test(l.text)) check(upOnScreen(await probe("view")) > 0.7, `the view shows the puzzle ${said ? "point down" : "point up"}, as it is held`);
    }
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  check(heldView !== null && turnedAway < asked, `the first questions are about faces in view (${asked - turnedAway} of ${asked})`);
  const found = await probe("lost");
  check(asked > 0 && found.phase === "confirm" && (await probe("lostAnswer")) === "yes", `after ${asked} questions it shows the puzzle found (${found.text})`);
  check(await page.$eval("#hold", (el) => getComputedStyle(el).visibility) === "visible", "the hold line comes back with the puzzle found");
  await page.click(`#lost-opts [data-lost="yes"]`);
  await settle();
  const back = await probe("guide");
  check(back.stage === "recover", "Yes loads Back on track");
  // Held vertex down there is no U, and held vertex up no D: the turns are written as the puzzle is held, which z2 turns over.
  let heldOver = said, named = true;
  for (const name of back.alg.split(/\s+/)) {
    if (name === "z2") heldOver = !heldOver;
    else if ((heldOver ? /^[Uu]/ : /^[Dd]/).test(name)) named = false;
  }
  check(named, `Back on track's turns are named as the puzzle is held (${back.alg})`);
}

labTest("lost: the Pyraminx interview asks whether a vertex is on top, names faces by where they are, rings each sticker with the puzzle point up, and finds a slip", (lab) => pyraminxInterview(lab, 2, false), { puzzle: "pyraminx", motion: true });

labTest("lost: held point down, the Pyraminx interview words faces as held and finds a slip", (lab) => pyraminxInterview(lab, 6, true), { puzzle: "pyraminx", motion: true });

labTest("lost: a person who forgot to turn the Pyraminx over says a vertex is on top, and the interview still finds the slip", (lab) => pyraminxInterview(lab, 6, true, false), { puzzle: "pyraminx", motion: true });

labTest("lost: giving up says so, and Edit puzzle opens Edit puzzle in full color with the solve kept", async ({ page, check, probe, settle }) => {
  // A play-tester's solve, restored from debug info, then a sticker with a color no way gives.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:ZWWP GERE AWYC PYYQ PAJE XPAA NMEY ZLPZ PRKV ICYH NWOJ","turns":"U' D R U2 F L B R U' L2 U2 L2 U R2 U x2 l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F' L' F r F' L F r' U r l U l' F R F' l F R' F' U' l'","cursor":66,"current":"X2:RGDF GHXZ IFKR BYGR HSGS CZWX UPAH UNSQ ZCXN SOYI NNXI","view":[0.23561,-0.29558,-0.07547,0.92273],"solving":true,"order":"kinds","steps":[{"index":1,"stage":"shape","start":0,"alg":"U' D R","shown":false},{"index":2,"stage":"shape","start":3,"alg":"U2 F L","shown":false},{"index":3,"stage":"shape","start":6,"alg":"B R","shown":false},{"index":4,"stage":"core","start":8,"alg":"U' L2 U2","shown":false},{"index":5,"stage":"core","start":11,"alg":"L2 U R2","shown":false},{"index":6,"stage":"parity","start":14,"alg":"U","shown":false},{"index":7,"stage":"regrip","start":15,"alg":"x2","shown":false},{"index":8,"stage":"corners","start":16,"alg":"[l U: l' (F R F') l (F R' F')]","shown":false},{"index":9,"stage":"regrip","start":28,"alg":"y","shown":false},{"index":10,"stage":"corners","start":29,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":11,"stage":"regrip","start":41,"alg":"x2","shown":false},{"index":12,"stage":"corners","start":42,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":13,"stage":"corners","start":54,"alg":"[l U: l' (F R F') l (F R' F')]","shown":true}],"edit":null}));
  await page.waitForFunction(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length === 13, null, { timeout: 20000 });
  await page.click(`[data-tab="solve"]`);
  await settle();
  await page.click("#lost");
  await settle();
  const first = await probe("lost");
  check(first.phase === "last" && /Which turn of step 13 did you make last\?/.test(first.text) && first.answers.length === 13 && first.answers.at(-1) === "unknown", `it first asks which turn of step 10 was made last, or I don't know (${JSON.stringify(first)})`);
  await probe("lostPick", 1);
  for (let k = 0; k < 10 && !(await probe("lost")).answers.includes("none"); k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  const asking = await probe("lost");
  const extension = /^[UDFBLR]x/.test(asking.question);
  check(asking.phase === "ask" && asking.answers.includes("none") && asking.answers.includes("empty") === extension, `a color question offers None of these, and No piece here only at an extension spot, which can be empty (${asking.question}: ${asking.answers})`);
  check(asking.known >= 2, `the two centers told, and the stickers answered, show in their colors (${asking.known} stickers known)`);
  await page.click(`#lost-opts [data-lost="none"]`);
  await settle();
  const gave = await probe("lost");
  check(gave.phase === "giveup" && /^I can't find how your puzzle got this way/.test(gave.text) && gave.answers.join() === "color", `it says plainly that it gave up, and offers Edit puzzle (${JSON.stringify(gave)})`);
  await page.click(`#lost-opts [data-lost="color"]`);
  await settle();
  const confirm = !(await page.$eval("#confirm", (e) => e.hidden));
  const gray = await page.evaluate(() => window.xcubeProbe.grayStickers());
  const info = JSON.parse(await probe("debugInfo"));
  const done = await page.$eval("#edit-done", (b) => b.textContent);
  const cancelLabel = await page.$eval("#edit-cancel", (b) => b.textContent);
  check(cancelLabel === "Cancel edit", `its Cancel reads Cancel edit (${cancelLabel})`);
  check(!!(await probe("shapeEdit")) && gray === 0 && !confirm && info.solving && (await probe("lostEdit")) && done === "Continue search", `Edit puzzle opens in full color, without ending the solve, its Done reading Continue search (${JSON.stringify({ gray, confirm, solving: info.solving, done })})`);
  await page.click("#edit-cancel");
  await settle();
  const back = JSON.parse(await probe("debugInfo"));
  const label = await page.$eval("#edit-done", (b) => b.textContent);
  check(back.solving && back.steps.length === 13 && back.cursor === 66 && !(await probe("lostEdit")) && label === "Done", `Cancel puts the solve back as it was (${back.steps.length} steps, at ${back.cursor}; the editor's button reads ${label} again)`);
});

labTest("lost: after Edit puzzle, Continue search finds the slip from the puzzle edited and carries on with the solve", async ({ page, check, probe, settle, play }) => {
  await play("R U R' F");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  await page.click("#guide-start");
  await page.waitForFunction(() => !document.getElementById("next-step").disabled, null, { timeout: 60000 });
  await page.click("#next-step");
  await settle();
  await page.click("#lost");
  await settle();
  const slip = await probe("lostPick", 2);
  // Answers that lead to the person's puzzle, then No: so Edit puzzle opens on it, as if edited to match.
  for (let k = 0; k < 14; k++) {
    const l = await probe("lost");
    if (l.phase === "confirm") break;
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  await page.click(`#lost-opts [data-lost="no"]`);
  await settle();
  check((await probe("lost"))?.phase === "giveup", "No gives up, saying so");
  await page.click(`#lost-opts [data-lost="color"]`);
  await settle();
  await page.click("#edit-done");
  await settle();
  const g = await probe("guide");
  const info = JSON.parse(await probe("debugInfo"));
  check(info.solving && !(await probe("lostEdit")) && g?.stage === "recover" && g.turns > 0, `Done finds the slip (${slip}) and loads a step back on track, in the same solve (${JSON.stringify({ stage: g?.stage, solving: info.solving, steps: info.steps.length })})`);
});

labTest("lost: Lost? asked while End the solve? waits takes that question away", async ({ page, check, probe, settle, play }) => {
  // A question left open ("End the solve in progress?", here from Reset), then Lost?: the
  // question goes, or answering it later would start something under the interview. The
  // question's backdrop keeps a finger off Lost?, so the button is clicked from script.
  await play("R U");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  await page.evaluate(() => document.getElementById("reset").click());
  const asked = !(await page.$eval("#confirm", (e) => e.hidden));
  await page.evaluate(() => document.getElementById("lost").click());
  await settle();
  const state = { confirm: !(await page.$eval("#confirm", (e) => e.hidden)), lost: !!(await probe("lost")) };
  check(asked && !state.confirm && state.lost, `the old question goes away when Lost? starts (${JSON.stringify({ asked, ...state })})`);
});

labTest("lost: a puzzle stopped partway through a step, with no slip, carries on from the turn made last", async ({ page, check, probe, settle }) => {
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:ZWWP GERE AWYC PYYQ PAJE XPAA NMEY ZLPZ PRKV ICYH NWOJ","turns":"U' D R U2 F L B R U' L2 U2 L2 U R2 U x2 l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F' L' F r F' L F r' U r l U l' F R F' l F R' F' U' l'","cursor":66,"current":"X2:RGDF GHXZ IFKR BYGR HSGS CZWX UPAH UNSQ ZCXN SOYI NNXI","view":[0.23561,-0.29558,-0.07547,0.92273],"solving":true,"order":"kinds","steps":[{"index":1,"stage":"shape","start":0,"alg":"U' D R","shown":false},{"index":2,"stage":"shape","start":3,"alg":"U2 F L","shown":false},{"index":3,"stage":"shape","start":6,"alg":"B R","shown":false},{"index":4,"stage":"core","start":8,"alg":"U' L2 U2","shown":false},{"index":5,"stage":"core","start":11,"alg":"L2 U R2","shown":false},{"index":6,"stage":"parity","start":14,"alg":"U","shown":false},{"index":7,"stage":"regrip","start":15,"alg":"x2","shown":false},{"index":8,"stage":"corners","start":16,"alg":"[l U: l' (F R F') l (F R' F')]","shown":false},{"index":9,"stage":"regrip","start":28,"alg":"y","shown":false},{"index":10,"stage":"corners","start":29,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":11,"stage":"regrip","start":41,"alg":"x2","shown":false},{"index":12,"stage":"corners","start":42,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":13,"stage":"corners","start":54,"alg":"[l U: l' (F R F') l (F R' F')]","shown":true}],"edit":null}));
  await page.waitForFunction(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length === 13, null, { timeout: 20000 });
  await page.click(`[data-tab="solve"]`);
  await settle();
  await page.click("#lost");
  await settle();
  const turns = (await probe("lost")).answers;
  // Step 10 starts at turn 54: the person made its first six turns.
  await page.click(`#lost-opts [data-lost="${turns[5]}"]`);
  await settle();
  await probe("lostPick", 0);
  for (let k = 0; k < 14 && (await probe("lost"))?.phase !== "confirm"; k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  const found = await probe("lost");
  check(found?.phase === "confirm" && /turn 6 of step 13/.test(found.text), `it finds the puzzle where turn 6 of step 13 leaves it (${found?.text})`);
  await page.click(`#lost-opts [data-lost="yes"]`);
  await settle();
  const info = JSON.parse(await probe("debugInfo"));
  check(info.cursor === 60 && info.steps.length === 13 && info.solving, `Yes goes to that turn in the turn list, with the steps kept (${JSON.stringify({ cursor: info.cursor, steps: info.steps.length })})`);
});

labTest("lost: debug info saved during Lost? puts back the solve and the interview where they were", async ({ page, check, probe, settle }) => {
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:ZWWP GERE AWYC PYYQ PAJE XPAA NMEY ZLPZ PRKV ICYH NWOJ","turns":"U' D R U2 F L B R U' L2 U2 L2 U R2 U x2 l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F' L' F r F' L F r' U r l U l' F R F' l F R' F' U' l'","cursor":66,"current":"X2:RGDF GHXZ IFKR BYGR HSGS CZWX UPAH UNSQ ZCXN SOYI NNXI","view":[0.23561,-0.29558,-0.07547,0.92273],"solving":true,"order":"kinds","steps":[{"index":1,"stage":"shape","start":0,"alg":"U' D R","shown":false},{"index":2,"stage":"shape","start":3,"alg":"U2 F L","shown":false},{"index":3,"stage":"shape","start":6,"alg":"B R","shown":false},{"index":4,"stage":"core","start":8,"alg":"U' L2 U2","shown":false},{"index":5,"stage":"core","start":11,"alg":"L2 U R2","shown":false},{"index":6,"stage":"parity","start":14,"alg":"U","shown":false},{"index":7,"stage":"regrip","start":15,"alg":"x2","shown":false},{"index":8,"stage":"corners","start":16,"alg":"[l U: l' (F R F') l (F R' F')]","shown":false},{"index":9,"stage":"regrip","start":28,"alg":"y","shown":false},{"index":10,"stage":"corners","start":29,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":11,"stage":"regrip","start":41,"alg":"x2","shown":false},{"index":12,"stage":"corners","start":42,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":13,"stage":"corners","start":54,"alg":"[l U: l' (F R F') l (F R' F')]","shown":true}],"edit":null}));
  await page.waitForFunction(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length === 13, null, { timeout: 20000 });
  await page.click(`[data-tab="solve"]`);
  await settle();
  await page.click("#lost");
  await settle();
  await probe("lostPick", 3);
  for (let k = 0; k < 5; k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  const before = await probe("lost");
  const saved = await probe("debugInfo");
  await page.click(`#lost-box [data-lost="cancel"]`);
  await settle();
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), saved);
  await page.waitForFunction(() => !!window.xcubeProbe.lost(), null, { timeout: 30000 });
  await settle();
  const after = await probe("lost");
  const info = JSON.parse(await probe("debugInfo"));
  check(after.phase === before.phase && after.question === before.question && after.cands === before.cands && after.known === before.known && after.text === before.text, `the interview is back at the same question, with what was told (${JSON.stringify({ before, after })})`);
  check(info.solving && info.steps.length === 13 && info.lost.answers.length === 5, `the solve's 13 steps and the 5 answers are back (${info.steps.length} steps, ${info.lost?.answers.length} answers)`);

  // Saved again from Lost?'s Edit puzzle: the editor, its changes and Continue search come back over the solve.
  await page.click(`#lost-opts [data-lost="none"]`);
  await settle();
  await page.click(`#lost-opts [data-lost="color"]`);
  await settle();
  await page.click(`[data-paint="Y"]`);
  const editSaved = await probe("debugInfo");
  await page.click("#edit-cancel");
  await settle();
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), editSaved);
  await page.waitForFunction(() => window.xcubeProbe.lostEdit(), null, { timeout: 30000 });
  await settle();
  const e = { done: await page.$eval("#edit-done", (b) => b.textContent), cancel: await page.$eval("#edit-cancel", (b) => b.textContent), info: JSON.parse(await probe("debugInfo")) };
  check(e.done === "Continue search" && e.cancel === "Cancel edit" && e.info.solving && e.info.steps.length === 13 && e.info.edit && e.info.edit.tool === JSON.parse(editSaved).edit.tool, `Edit puzzle from Lost? is back over the solve, with Continue search (${JSON.stringify({ done: e.done, cancel: e.cancel, solving: e.info.solving, steps: e.info.steps.length, tool: e.info.edit?.tool })})`);
  await page.click("#edit-cancel");
  await settle();
  const back = JSON.parse(await probe("debugInfo"));
  check(back.solving && back.steps.length === 13 && back.cursor === 66 && !back.lost, `Cancel edit then puts the solve back as it was before Lost? (${back.steps.length} steps, at ${back.cursor})`);
});

/** Lost? on a one-turn step from solved followed by r (the solve's first step is that r), as if its turn went as candidate i (0 no slip, 1 r2, 3 left out), then Yes. */
async function lostOnOneTurn(page, probe, settle, play, i) {
  await play("r");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  await page.click("#lost");
  await settle();
  const slip = await probe("lostPick", i);
  for (let k = 0; k < 14 && (await probe("lost"))?.phase !== "confirm"; k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  await page.click(`#lost-opts [data-lost="yes"]`);
  await settle();
  return slip;
}

labTest("lost: a step left out entirely loads no empty Back on track step, and Next step gives it again", async ({ page, check, probe, settle, play }) => {
  const slip = await lostOnOneTurn(page, probe, settle, play, 3);
  const after = JSON.parse(await probe("debugInfo"));
  check(slip === "skipped" && after.steps.every((s) => s.alg !== ""), `nothing to undo leaves no empty step (${slip}; ${JSON.stringify(after.steps)})`);
  await guideHelpers(page, settle).next();
  const alive = await Promise.race([page.evaluate(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length), new Promise((r) => setTimeout(() => r(-1), 10000))]);
  check(alive >= 1, `Next step then gives the step again, and the page answers (${alive} steps)`);
});

labTest("lost: debug info saved during Lost? after a Back on track step puts the interview back", async ({ page, check, probe, settle, play }) => {
  const slip = await lostOnOneTurn(page, probe, settle, play, 1);
  const g = await probe("guide");
  check(slip === "amount" && g?.stage === "recover", `the first Lost? loads a Back on track step (${slip}, ${g?.stage})`);
  await page.click("#lost");
  await settle();
  const before = await probe("lost");
  const saved = await probe("debugInfo");
  await page.click(`#lost-box [data-lost="cancel"]`);
  await settle();
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), saved);
  const back = await page.waitForFunction(() => !!window.xcubeProbe.lost(), null, { timeout: 30000 }).then(() => true, () => false);
  const after = await probe("lost");
  check(back && after?.phase === before.phase && after?.cands === before.cands, `Lost? asked from the Back on track step comes back from debug info (${JSON.stringify({ before, after })})`);
});

labTest("lost: Undo can't turn the puzzle under Edit puzzle, the ordinary one or Lost?'s", async ({ page, check, probe, settle, play }) => {
  await play("R");
  const before = JSON.parse(await probe("debugInfo")).current;
  await page.evaluate(() => document.getElementById("edit-start").click());
  await settle();
  const inert = await page.evaluate(() => document.getElementById("undo").inert);
  await page.evaluate(() => document.getElementById("undo").click());
  await settle();
  const after = JSON.parse(await probe("debugInfo"));
  check(inert && after.current === before && after.edit?.shape === before, `Undo is set aside and does nothing while editing (${JSON.stringify({ inert, same: after.current === before, shape: after.edit?.shape === before })})`);
  await page.click("#edit-cancel");
  await settle();
  check(!(await page.evaluate(() => document.getElementById("undo").inert)), "Undo is back once the editor closes");
});

labTest("session: after a reload the Lab offers to pick up where it left off, solve and all", async ({ page, check, probe, settle, play }) => {
  await play("R U R' F");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  const before = JSON.parse(await probe("debugInfo"));
  // Saved a moment after things settle; time how long building and keeping the dump takes.
  const ms = await page.evaluate(() => {
    const t = performance.now();
    for (let i = 0; i < 20; i++) window.xcubeProbe.saveSession();
    return (performance.now() - t) / 20;
  });
  check(ms < 8, `saving the restart dump takes ${ms.toFixed(2)} ms`);
  await page.waitForTimeout(1800);
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
  const offer = await page.evaluate(() => ({ shown: !document.getElementById("resume").hidden, what: document.getElementById("resume-what").textContent }));
  check(offer.shown && /^Solving, step 1 · /.test(offer.what), `after the reload it offers to pick up (${JSON.stringify(offer)})`);
  await page.click("#resume-yes");
  await page.waitForFunction(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length === 1, null, { timeout: 30000 });
  await settle();
  const after = JSON.parse(await probe("debugInfo"));
  check(after.solving && after.turns === before.turns && after.cursor === before.cursor && JSON.stringify(after.steps) === JSON.stringify(before.steps), `Pick up puts back the turns and the solve (${after.steps.length} step, at ${after.cursor})`);
  // Start fresh drops it: the next reload offers nothing until something worth keeping happens again.
  await page.evaluate(() => document.getElementById("reset").click());
  await page.evaluate(() => document.getElementById("confirm-yes")?.click());
  await settle();
  await page.waitForTimeout(1800);
  await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
  check(await page.$eval("#resume", (e) => e.hidden), "with nothing worth keeping (solved, no turns), a reload offers nothing");
}, { url: hostedUrl });

labTest(
  "session: a republish during a solve goes on from the same step, and an older page's handover offers the kept copy",
  async ({ page, check, probe, settle, play }) => {
    // The artifact host's hot reload, stubbed: the page hands over its snapshot, and the
    // next version starts from it (kept in sessionStorage across the reload).
    await play("R U R' F");
    await page.click(`[data-tab="solve"]`);
    await page.click("#next-step");
    await settle();
    const before = JSON.parse(await probe("debugInfo"));
    const republish = async (snapshot, keepCopy) => {
      await page.evaluate(([snap, keep]) => {
        sessionStorage.setItem("hotData", JSON.stringify(snap ?? window.__hotSnapshot()));
        if (!keep) localStorage.clear(); // the kept copy alone must not be what brings the solve back
      }, [snapshot, keepCopy]);
      await page.reload();
      await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
      await settle();
    };
    await republish(null, false);
    const after = JSON.parse(await probe("debugInfo"));
    const offered = await page.$eval("#resume", (e) => !e.hidden);
    check(after.solving && after.turns === before.turns && after.cursor === before.cursor && JSON.stringify(after.steps) === JSON.stringify(before.steps) && !offered, `the new version goes on from step ${after.steps.at(-1)?.index}, at ${after.cursor}, without asking`);
    // A page from before hands over only the position: the kept copy is offered.
    await page.waitForTimeout(1800); // kept a moment after things settle
    await republish({ base: before.base, baseLabel: "Restored", history: before.turns, cursor: before.cursor }, true);
    const offer = await page.evaluate(() => ({ shown: !document.getElementById("resume").hidden, what: document.getElementById("resume-what").textContent }));
    check(offer.shown && /^Solving, step 1 · /.test(offer.what), `an older page's handover offers the copy kept on the device (${JSON.stringify(offer)})`);
  },
  {
    url: hostedUrl,
    initScript: () => {
      window.claude = {
        hot: {
          snapshot: (take) => (window.__hotSnapshot = take),
          ready: (start) => start(JSON.parse(sessionStorage.getItem("hotData") ?? "{}")),
        },
      };
    },
  },
);

labTest("session: a reload picks up a 3x3x3 solve, and an Axis Cube solve, Lost? and edit", async ({ page, check, probe, settle, play }) => {
  // The restart dump holds each puzzle's own state codes, solve answers, interview and edit.
  const pickUp = async (label) => {
    await probe("saveSession");
    const before = JSON.parse(await probe("debugInfo"));
    await page.reload();
    await page.waitForFunction(() => window.xcubeProbe?.idle(), null, { timeout: 60000 });
    const what = await page.evaluate(() => (document.getElementById("resume").hidden ? null : document.getElementById("resume-what").textContent));
    check(what?.startsWith(label + " · "), `after the reload it offers "${label}" (${what})`);
    await page.click("#resume-yes");
    await page.waitForFunction((b) => {
      const d = JSON.parse(window.xcubeProbe.debugInfo());
      return d.base === b.base && d.steps.length === b.steps.length && !!d.lost === !!b.lost && !!d.edit === !!b.edit;
    }, before, { timeout: 30000 }).catch(async (e) => {
      const d = JSON.parse(await probe("debugInfo"));
      throw new Error(`not restored: ${JSON.stringify({ base: [before.base, d.base], steps: [before.steps.length, d.steps.length], lost: [!!before.lost, !!d.lost], edit: [before.edit, d.edit] })}`);
    });
    await settle();
    return { before, after: JSON.parse(await probe("debugInfo")) };
  };
  const startSolve = async (alg) => {
    await play(alg);
    await page.click('[data-tab="solve"]');
    await page.click("#next-step");
    await page.locator("#lost").waitFor({ state: "visible" });
    await settle();
  };
  const sameSolve = (b, a) => a.solving && a.base === b.base && a.turns === b.turns && a.cursor === b.cursor &&
    JSON.stringify(a.steps) === JSON.stringify(b.steps) && JSON.stringify(a.solveAnswers) === JSON.stringify(b.solveAnswers);

  await page.selectOption("#puzzle-picker", "cube3");
  await startSolve("R U R' F");
  let { before, after } = await pickUp("Solving, step 1");
  check(after.base.startsWith("C2:") && sameSolve(before, after), `the 3x3x3 solve comes back (${after.base}, ${after.steps.length} step at ${after.cursor})`);

  await page.evaluate(() => document.getElementById("guide-stop").click());
  await page.evaluate(() => document.getElementById("confirm-yes")?.click());
  await page.selectOption("#puzzle-picker", "axis");
  await startSolve("R U R' F");
  ({ before, after } = await pickUp("Solving, step 1"));
  check(after.base.startsWith("A2:") && sameSolve(before, after), `the Axis Cube solve comes back (${after.base}, ${after.steps.length} step at ${after.cursor})`);

  await page.click("#lost");
  await settle();
  if ((await probe("lost")).phase === "last") {
    await page.locator("#lost-opts .lost-turn.primary").click();
    await settle();
  }
  // Answer the centers and one spot, so putting it back replays the answers.
  check(await probe("lostPick", 1) === "amount", "the person's puzzle has a turn made by another amount");
  for (let k = 0; k < 3 && (await probe("lost")).phase !== "confirm"; k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  const asked = await probe("lost");
  ({ before, after } = await pickUp("Lost? during step 1"));
  await page.waitForFunction(() => !!window.xcubeProbe.lost(), null, { timeout: 30000 });
  const back = await probe("lost");
  check(JSON.stringify(after.lost) === JSON.stringify(before.lost) && back.phase === asked.phase && back.cands === asked.cands && back.question === asked.question && before.lost.answers.length >= 3,
    `the Axis Cube's Lost? comes back at the same question after ${before.lost.answers.length} answers (${JSON.stringify({ asked, back })})`);

  await page.click('#lost-box [data-lost="cancel"]');
  await settle();
  await page.evaluate(() => document.getElementById("guide-stop").click());
  await page.evaluate(() => document.getElementById("confirm-yes")?.click());
  await settle();
  await page.click('[data-tab="start"]');
  await page.click("#edit-start");
  await page.click("#placement-next");
  await page.locator("#placement-list [data-piece]").first().click();
  await settle();
  const choices = JSON.parse(await probe("debugInfo")).edit?.placement?.choices;
  ({ before, after } = await pickUp("Edit puzzle"));
  check(choices?.length === 1 && JSON.stringify(after.edit?.placement) === JSON.stringify(before.edit.placement) && after.edit.spot === before.edit.spot,
    `the Axis Cube edit comes back with its confirmed piece (${JSON.stringify(after.edit?.placement)})`);
}, { url: hostedUrl });

labTest("session: an edit is kept on the device as it changes, not only when the page is hidden", async ({ page, check, play, settle }) => {
  await play("R U");
  await page.waitForTimeout(1800);
  const saved = () => page.evaluate(() => { const item = JSON.parse(localStorage.getItem("xcube.session") ?? "null"); return item ? JSON.parse(item.json).edit : null; });
  await page.click("#edit-start");
  await settle();
  await page.waitForTimeout(1800);
  const opened = await saved();
  await page.click('[data-paint="shape"]');
  await page.evaluate(() => document.querySelector('[data-paint="Y"]').click());
  await page.waitForTimeout(1800);
  const tool = (await saved())?.tool;
  check(!!opened && tool === "Y", `opening Edit puzzle and picking a color are each saved a moment later (${JSON.stringify({ opened: !!opened, tool })})`);
});

labTest("lost: a slip, then two more while putting it right, is still found (two stacked mistakes)", async ({ page, check, probe, settle }) => {
  // A play-tester's solve: a slip in step 13, found; then, following the Back on track step, two more.
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:ZWWP GERE AWYC PYYQ PAJE XPAA NMEY ZLPZ PRKV ICYH NWOJ","turns":"U' D R U2 F L B R U' L2 U2 L2 U R2 U x2 l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F' L' F r F' L F r' U r l U l' F R F' l F R' F' U' l'","cursor":66,"current":"X2:RGDF GHXZ IFKR BYGR HSGS CZWX UPAH UNSQ ZCXN SOYI NNXI","view":[0.23561,-0.29558,-0.07547,0.92273],"solving":true,"order":"kinds","steps":[{"index":1,"stage":"shape","start":0,"alg":"U' D R","shown":false},{"index":2,"stage":"shape","start":3,"alg":"U2 F L","shown":false},{"index":3,"stage":"shape","start":6,"alg":"B R","shown":false},{"index":4,"stage":"core","start":8,"alg":"U' L2 U2","shown":false},{"index":5,"stage":"core","start":11,"alg":"L2 U R2","shown":false},{"index":6,"stage":"parity","start":14,"alg":"U","shown":false},{"index":7,"stage":"regrip","start":15,"alg":"x2","shown":false},{"index":8,"stage":"corners","start":16,"alg":"[l U: l' (F R F') l (F R' F')]","shown":false},{"index":9,"stage":"regrip","start":28,"alg":"y","shown":false},{"index":10,"stage":"corners","start":29,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":11,"stage":"regrip","start":41,"alg":"x2","shown":false},{"index":12,"stage":"corners","start":42,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":13,"stage":"corners","start":54,"alg":"[l U: l' (F R F') l (F R' F')]","shown":true}],"edit":null}));
  await page.waitForFunction(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length === 13, null, { timeout: 20000 });
  await page.click(`[data-tab="solve"]`);
  await settle();
  const answerAll = async () => {
    for (let k = 0; k < 20 && (await probe("lost"))?.phase !== "confirm"; k++) {
      await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
      await settle();
    }
  };
  await page.click("#lost");
  await settle();
  await probe("lostPick", 5);
  await answerAll();
  await page.click(`#lost-opts [data-lost="yes"]`);
  await settle();
  const back = await probe("guide");
  check(back?.stage === "recover" && back.turns >= 4, `the first slip is found, and a Back on track step loaded (${back?.stage}, ${back?.turns} turns)`);
  await page.click("#lost");
  await settle();
  // Back on track's fifth turn from the end made the other way, and its third from the end left out.
  const n = back.turns;
  await page.click(`#lost-opts [data-lost="${(await probe("lost")).answers.at(-2)}"]`);
  await settle();
  await probe("lostTruthTwo", n - 5, n - 3);
  await answerAll();
  const found = await probe("lost");
  check(found?.phase === "confirm" && new RegExp(`^Two turns went another way: turn ${n - 4} of step \\d+, .*, and turn ${n - 2}, `).test(found.text), `both are found and named (${found?.text})`);
  await page.click(`#lost-opts [data-lost="yes"]`);
  await settle();
  const again = await probe("guide");
  check(again?.stage === "recover" && again.turns > 0, `Yes loads a Back on track step for them (${again?.stage}, ${again?.turns} turns)`);
});

labTest("lost: I don't know the last turn: any turn of the step may have been, and the puzzle is still found", async ({ page, check, probe, settle }) => {
  await page.evaluate((j) => window.xcubeProbe.restoreDebug(j), JSON.stringify({"lab":"x-cube debug 1","base":"X2:ZWWP GERE AWYC PYYQ PAJE XPAA NMEY ZLPZ PRKV ICYH NWOJ","turns":"U' D R U2 F L B R U' L2 U2 L2 U R2 U x2 l U l' F R F' l F R' F' U' l' y r' U' F' L' F r F' L F r' U r x2 r' U' F' L' F r F' L F r' U r l U l' F R F' l F R' F' U' l'","cursor":66,"current":"X2:RGDF GHXZ IFKR BYGR HSGS CZWX UPAH UNSQ ZCXN SOYI NNXI","view":[0.23561,-0.29558,-0.07547,0.92273],"solving":true,"order":"kinds","steps":[{"index":1,"stage":"shape","start":0,"alg":"U' D R","shown":false},{"index":2,"stage":"shape","start":3,"alg":"U2 F L","shown":false},{"index":3,"stage":"shape","start":6,"alg":"B R","shown":false},{"index":4,"stage":"core","start":8,"alg":"U' L2 U2","shown":false},{"index":5,"stage":"core","start":11,"alg":"L2 U R2","shown":false},{"index":6,"stage":"parity","start":14,"alg":"U","shown":false},{"index":7,"stage":"regrip","start":15,"alg":"x2","shown":false},{"index":8,"stage":"corners","start":16,"alg":"[l U: l' (F R F') l (F R' F')]","shown":false},{"index":9,"stage":"regrip","start":28,"alg":"y","shown":false},{"index":10,"stage":"corners","start":29,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":11,"stage":"regrip","start":41,"alg":"x2","shown":false},{"index":12,"stage":"corners","start":42,"alg":"[r' U': (F' L' F) r (F' L F) r']","shown":false},{"index":13,"stage":"corners","start":54,"alg":"[l U: l' (F R F') l (F R' F')]","shown":true}],"edit":null}));
  await page.waitForFunction(() => JSON.parse(window.xcubeProbe.debugInfo()).steps.length === 13, null, { timeout: 20000 });
  await page.click(`[data-tab="solve"]`);
  await settle();
  await page.click("#lost");
  await settle();
  const named = (await probe("lost")).cands;
  await page.click(`#lost-opts [data-lost="unknown"]`);
  await settle();
  const unknown = await probe("lost");
  check(unknown.phase === "up" && unknown.cands > named, `"I don't know" goes on to the centers, with more ways to look among (${named} then ${unknown.cands})`);
  await probe("lostPick", 40);
  for (let k = 0; k < 20 && (await probe("lost"))?.phase !== "confirm"; k++) {
    await page.click(`#lost-opts [data-lost="${await probe("lostAnswer")}"]`);
    await settle();
  }
  check((await probe("lost"))?.phase === "confirm", `the puzzle is found (${(await probe("lost"))?.text})`);
});

labTest("lost: Cancel puts the turn list and the step back as they were", async ({ page, check, probe, settle, play, counter }) => {
  await play("R U");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  const before = { counter: await counter(), guide: (await probe("guide")).alg };
  await page.click("#lost");
  await settle();
  await page.click(`#lost-box [data-lost="cancel"]`);
  await settle();
  const after = { counter: await counter(), guide: (await probe("guide"))?.alg, lost: await probe("lost"), gray: (await probe("guide"))?.gray };
  check(after.counter === before.counter && after.guide === before.guide && !after.lost, `Cancel restores the turn list and the step (${JSON.stringify(before)} then ${JSON.stringify(after)})`);
});

labTest("guide: a tap on the 3D view pauses the turns playing at once, another goes on; during a step a swipe tumbles", async ({ page, check, probe, settle, play, swipe, counter }) => {
  await play("R U R' F");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  await page.$eval("#speed", (el) => {
    el.value = "0"; // 5 s a turn
    el.dispatchEvent(new Event("input"));
  });
  await page.click("#guide-start"); // Play step
  await page.waitForTimeout(800);
  const box = await page.locator("#scene").boundingBox();
  const corner = { x: box.x + 30, y: box.y + box.height - 30 }; // background, clear of the puzzle
  // A tap, sent from inside the page (the gesture helper waits for the Lab to be idle, which it isn't while paused).
  const tapScene = () =>
    page.evaluate(([x, y]) => {
      const c = document.getElementById("scene");
      for (const type of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }));
    }, [corner.x, corner.y]);
  await tapScene();
  const paused = await probe("turning");
  await page.waitForTimeout(1200);
  const still = await probe("turning");
  const pill = await page.$eval("#paused", (e) => !e.hidden);
  check(paused.paused && paused.done > 0 && paused.done < 1 && still.done === paused.done && pill, `a tap pauses the turn part-way, and it stays there (${JSON.stringify({ paused, still, pill })})`);
  const saved = await probe("debugInfo"), pose = await probe("turnPose");
  await probe("restoreDebug", saved);
  await page.waitForFunction(() => !window.xcubeProbe.planRunning(), null, { timeout: 30000 });
  check((await probe("turning")).paused && JSON.stringify(await probe("turnPose")) === JSON.stringify(pose),
    "debug info restores the paused frame while restoring the solve");
  await tapScene();
  const going = await probe("turning");
  await page.waitForTimeout(600);
  const later = await probe("turning");
  check(!going.paused && later.done > going.done && (await page.$eval("#paused", (e) => e.hidden)), `another tap goes on from there (${going.done.toFixed(2)} then ${later.done?.toFixed(2)})`);
  // Fast again, and back to the step's start: a swipe on the puzzle tumbles the view, turning nothing.
  await page.$eval("#speed", (el) => {
    el.value = "100";
    el.dispatchEvent(new Event("input"));
  });
  await settle();
  await page.click("#guide-start"); // Step start
  await settle();
  const before = { counter: await counter(), view: await probe("view") };
  const at = await probe("sticker", "Fx", "F");
  await swipe(at, 0, -70);
  await settle();
  const after = { counter: await counter(), view: await probe("view") };
  check(after.counter === before.counter && JSON.stringify(after.view) !== JSON.stringify(before.view), `during the step a swipe on the puzzle tumbles the view and turns nothing (${before.counter} then ${after.counter})`);
}, { motion: true });

labTest("guide: during a solve, big buttons make the next turn, written on it, or back one up; pause while playing; load the next step", async ({ page, check, probe, settle, play, counter }) => {
  await play("R U R' F");
  const before = await page.$eval("#solve-bar", (e) => e.hidden);
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  const big = () => page.$eval("#big-next", (b) => ({ kind: b.dataset.kind, text: b.textContent.trim(), disabled: b.disabled }));
  const next = (await probe("debugInfo")) && JSON.parse(await probe("debugInfo"));
  const want = next.turns.split(" ")[next.cursor];
  const first = await big();
  const c0 = await counter();
  check(before && first.kind === "turn" && first.text.endsWith(want) && !first.disabled, `the big button shows the next turn, ${want} (${JSON.stringify(first)}; hidden before solving: ${before})`);
  await page.click("#big-next");
  await settle();
  const c1 = await counter();
  await page.click("#big-back");
  await settle();
  const c2 = await counter();
  check(c1 !== c0 && c2 === c0, `a tap makes that turn, and ◀₁ backs it up (${c0}, ${c1}, ${c2})`);
  // Playing the step: it pauses, and goes on.
  await page.$eval("#speed", (el) => {
    el.value = "0";
    el.dispatchEvent(new Event("input"));
  });
  await page.click("#guide-start"); // Play step
  await page.waitForTimeout(300);
  const playingNow = await big();
  await page.click("#big-next");
  const pausedNow = { big: await big(), turning: await probe("turning") };
  await page.click("#big-next");
  const going = await big();
  check(playingNow.kind === "pause" && pausedNow.big.kind === "resume" && pausedNow.turning.paused && going.kind === "pause", `while the step plays it pauses, then goes on (${playingNow.text}, ${pausedNow.big.text}, ${going.text})`);
  await page.$eval("#speed", (el) => {
    el.value = "100";
    el.dispatchEvent(new Event("input"));
  });
  await settle();
  const end = await big();
  await page.click("#big-next");
  await settle();
  const g = await probe("guide");
  check(end.kind === "step" && /Next step/.test(end.text) && g?.index === 2, `once the turns have played it loads the next step (${JSON.stringify(end)}, step ${g?.index})`);
  const size = await page.evaluate(() => ({ w: [document.documentElement.scrollWidth, document.documentElement.clientWidth], h: [document.documentElement.scrollHeight, innerHeight] }));
  check(size.w[0] <= size.w[1] && size.h[0] <= size.h[1], `with the row of big buttons the page is still one screen, and doesn't scroll sideways (${JSON.stringify(size)})`);
}, { motion: true });

labTest("guide: on a wide screen the big buttons sit straight under the 3D view, larger", async ({ page, check, settle, play }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await play("R U R' F");
  await page.click("#next-step");
  await settle();
  const m = await page.evaluate(() => {
    const stage = document.querySelector(".stage").getBoundingClientRect(), bar = document.getElementById("solve-bar").getBoundingClientRect();
    return { gap: Math.round(bar.top - stage.bottom), height: Math.round(bar.height), left: Math.round(bar.left - stage.left), right: Math.round(stage.right - bar.right) };
  });
  check(m.gap >= 0 && m.gap <= 16 && m.height >= 60 && Math.abs(m.left) <= 1 && Math.abs(m.right) <= 1, `the big buttons sit straight under the 3D view, as wide, and larger (${JSON.stringify(m)})`);
  // Back to a phone's width, they go back under the playback strip.
  await page.setViewportSize({ width: 390, height: 844 });
  // WebKit can deliver the media-query change later on a busy runner.
  await page.waitForFunction(() => document.getElementById("solve-bar").parentElement.id === "dock");
  const inDock = await page.evaluate(() => document.getElementById("solve-bar").parentElement.id);
  check(inDock === "dock", `on a phone they are under the playback strip (${inDock})`);
});

labTest("guide: the order is chosen between solves; once a step has played, Next step takes ▶'s place in the strip", async ({ probe, page, check, settle, play, counter }) => {
  await play("R U");
  await page.click(`[data-tab="solve"]`);
  const idle = await page.evaluate(() => ({ order: !!document.querySelector(".guide-answers").getClientRects().length, btn: document.getElementById("next-step").textContent, stop: !!document.getElementById("guide-stop").getClientRects().length }));
  check(idle.order && idle.btn === "Start solving" && !idle.stop, `before a solve: the order and Start solving show, Stop doesn't (${JSON.stringify(idle)})`);
  await page.click("#next-step");
  await settle();
  const solving = await page.evaluate(() => ({ order: !!document.querySelector(".guide-answers").getClientRects().length, btn: document.getElementById("next-step").textContent, stop: !!document.getElementById("guide-stop").getClientRects().length, play: !document.getElementById("last").hidden, next: !document.getElementById("strip-next").hidden }));
  check(!solving.order && solving.btn === "Next step" && solving.stop && solving.play && !solving.next, `while solving: no order, Next step and Stop show; with turns to play, ▶ is there (${JSON.stringify(solving)})`);
  const before = await counter();
  await page.click("#last");
  await page.waitForFunction(() => !document.getElementById("strip-next").hidden, null, { timeout: 60000 });
  await settle();
  const played = { play: await page.$eval("#last", (b) => b.hidden), counter: await counter() };
  await page.click("#strip-next");
  await settle();
  const next = { g: await page.evaluate(() => window.xcubeProbe.guide()?.index), counter: await counter(), play: !(await page.$eval("#last", (b) => b.hidden)) };
  check(played.play && next.g === 2 && next.counter !== played.counter && next.play, `the step played through (${before} to ${played.counter}), Next step took ▶'s place and loaded step 2 (${next.counter}), and ▶ is back`);
  // Stop solving asks first; Keep solving keeps the solve.
  await page.click("#guide-stop");
  const asked = { shown: !(await page.$eval("#confirm", (e) => e.hidden)), text: await page.$eval("#confirm-text", (e) => e.textContent), solving: JSON.parse(await probe("debugInfo")).solving };
  await page.click("#confirm-no");
  const kept = JSON.parse(await probe("debugInfo")).solving;
  check(asked.shown && asked.text === "End the solve in progress?" && asked.solving && kept, `Stop solving asks first, and Keep solving keeps the solve (${JSON.stringify({ ...asked, kept })})`);
  await page.click("#guide-stop");
  await page.click("#confirm-yes");
  const stopped = await page.evaluate(() => ({ order: !!document.querySelector(".guide-answers").getClientRects().length, btn: document.getElementById("next-step").textContent, next: !document.getElementById("strip-next").hidden }));
  check(stopped.order && stopped.btn === "Start solving" && !stopped.next, `Stop ends the solve: the order and Start solving are back (${JSON.stringify(stopped)})`);
});

labTest("controls: buttons gray out when they don't apply; the turn list's ✕ asks first; a new start asks before ending a solve; the solve lists its steps", async ({ page, check, settle, counter }) => {
  const off = () => page.evaluate(() => Object.fromEntries(["first", "rewind", "back", "fwd", "last", "load", "clear", "reset", "alg-save"].map((id) => [id, document.getElementById(id).disabled])));
  const fresh = await off();
  check(Object.values(fresh).every(Boolean), `solved with no turns, every playback button, Load, Start from here, Reset and Save are grayed out (${JSON.stringify(fresh)})`);
  await page.fill("#alg", "R U");
  check(!(await page.$eval("#load", (b) => b.disabled)), "typing turns makes Load available");
  await page.click("#load");
  const loaded = await off();
  check(loaded.first && loaded.back && !loaded.fwd && !loaded.last && !loaded.clear && !loaded.reset, `at the start of two loaded turns, only the forward buttons apply (${JSON.stringify(loaded)})`);
  await page.click("#last");
  await page.waitForFunction(() => document.getElementById("counter").textContent === "2/2" && window.xcubeProbe.idle(), null, { timeout: 30000 });
  const end = await off();
  check(!end.first && !end.back && end.fwd && end.last, `at the end, only the backward buttons apply (${JSON.stringify(end)})`);
  // The ✕ at the end of the turn list: one tap asks, a second clears.
  await page.click("#list-clear");
  const armed = { text: await page.$eval("#list-clear", (b) => b.textContent), counter: await counter() };
  await page.click("#list-clear");
  check(armed.text === "Clear?" && armed.counter === "2/2" && (await counter()) === "0/0" && (await page.$eval("#list-clear", (b) => b.hidden)), `the turn list's ✕ asks "Clear?" first, then clears it (${JSON.stringify(armed)})`);
  // During a solve, Shuffle asks before ending it; Keep solving keeps it, End solve ends it.
  await page.fill("#alg", "R U");
  await page.click("#load");
  await page.click("#last");
  await page.waitForFunction(() => document.getElementById("counter").textContent === "2/2" && window.xcubeProbe.idle(), null, { timeout: 30000 });
  await page.click("#clear");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  const solving = await page.evaluate(() => ({ next: document.getElementById("next-step").disabled, show: document.getElementById("guide-show").disabled, head: document.getElementById("steps-head").textContent, rows: [...document.querySelectorAll("#steps-list .step-row")].map((r) => r.textContent) }));
  check(solving.next && !solving.show && /^1 \/ \d+ steps, \d+ \/ \d+ total turns$/.test(solving.head) && solving.rows.length === 1, `with a step's turns still to play, Next step is grayed out and Show step applies; the step list has it (${JSON.stringify(solving)})`);
  await page.evaluate(() => document.getElementById("shuffle").click());
  const asked = await page.$eval("#confirm", (d) => !d.hidden);
  await page.click("#confirm-no");
  const kept = await page.evaluate(() => document.getElementById("guide").classList.contains("solving"));
  await page.evaluate(() => document.getElementById("shuffle").click());
  await page.click("#confirm-yes");
  await page.waitForFunction(() => /^Shuffled/.test(document.getElementById("message")?.textContent ?? ""), null, { timeout: 60000 });
  const ended = await page.evaluate(() => document.getElementById("guide").classList.contains("solving"));
  check(asked && kept && !ended, `Shuffle during a solve asks first; Keep solving keeps it, End solve ends it and shuffles (${JSON.stringify({ asked, kept, ended })})`);
  // Two steps: the newer is listed first, with the running total.
  await page.click("#next-step");
  await settle();
  await page.click("#last");
  await page.waitForFunction(() => !document.getElementById("strip-next").hidden, null, { timeout: 60000 });
  await page.click("#strip-next");
  await settle();
  await page.waitForTimeout(400); // the older rows slide down
  const two = await page.evaluate(() => ({ head: document.getElementById("steps-head").textContent, rows: [...document.querySelectorAll("#steps-list .step-row")].map((r) => r.textContent), topGap: Math.round(document.querySelector("#steps-list .step-row").getBoundingClientRect().top - document.getElementById("steps-list").getBoundingClientRect().top) }));
  // Show step turns the view to the step, and then reads Home, which turns it back to Home.
  const showLabel = () => page.$eval("#guide-show", (b) => (b.disabled ? "off" : b.textContent));
  const showBefore = await showLabel();
  if (showBefore === "Show step") {
    await page.click("#guide-show");
    await settle();
  }
  const showAfter = await showLabel();
  if (showAfter === "Home") {
    await page.click("#guide-show");
    await settle();
  }
  const showBack = await showLabel();
  check((showAfter === "Home" && showBack === "Show step") || showAfter === "off", `once the view shows the step, Show step reads Home, and Home goes back (${JSON.stringify({ showBefore, showAfter, showBack })})`);
  // Tapping an older step slides the turn list to it (not a jump), to show where in the turns it is.
  const slide = await page.evaluate(async () => {
    const list = document.getElementById("history");
    const rows = document.querySelectorAll("#steps-list .step-row");
    const from = list.scrollLeft;
    rows[rows.length - 1].click();
    const t0 = performance.now(), seen = [], at = [];
    while (performance.now() - t0 < 800) {
      await new Promise((r) => requestAnimationFrame(r));
      seen.push(Math.round(list.scrollLeft));
      at.push(Math.round(performance.now() - t0));
    }
    return { from: Math.round(from), seen, at };
  });
  // Timed, not counted in frames: a slow runner draws only a few frames during the slide.
  const slideEnd = slide.seen[slide.seen.length - 1];
  const arrived = slide.at[slide.seen.findIndex((x) => x === slideEnd)];
  const monotone = slide.seen.every((x, i) => i === 0 || Math.sign(x - slide.seen[i - 1]) !== -Math.sign(slideEnd - slide.from));
  check(slide.from === slideEnd || (slide.seen[0] !== slideEnd && arrived >= 250 && monotone), `tapping an older step slides the turn list there (${slide.from} then ${slide.seen.map((x, i) => `${x}@${slide.at[i]}`).join(" ")})`);
  check(/^2 \/ \d+ steps, \d+ \/ \d+ total turns$/.test(two.head) && /^2\./.test(two.rows[0]) && /^1\..*✓/.test(two.rows[1]) && two.topGap < 6, `the step list shows the newest first at its top, the played one ticked, and the counts of all planned (${JSON.stringify(two)})`);
  // A step's Save… goes to Algorithms with a suggested name, selected, and Save saves that step.
  await page.click("#steps-list li:first-child .step-save");
  await page.waitForTimeout(600);
  const saving = await page.evaluate(() => {
    const f = document.getElementById("alg-name");
    return { tab: document.querySelector('#tabs [aria-selected="true"]').dataset.tab, name: f.value, focused: document.activeElement === f, selected: f.selectionStart === 0 && f.selectionEnd === f.value.length, note: !document.getElementById("alg-save-note").hidden };
  });
  check(saving.tab === "algs" && /\(step 2\)$/.test(saving.name) && saving.focused && saving.selected && saving.note, `a step's Save… opens Algorithms with its name suggested and selected (${JSON.stringify(saving)})`);
  const listed = await page.$$eval("#known-list .saved-name", (els) => els.length);
  await page.click("#alg-save");
  const after = await page.$$eval("#known-list li", (els) => els.map((e) => e.textContent));
  check(after.length === listed + 1 && after.some((t) => /\(step 2\)/.test(t) && /step of a solve/.test(t)), `Save saves the step as an algorithm (${after.length - listed} added)`);
  await page.click(`[data-tab="solve"]`);
  await page.click("#steps-list li:last-child .step-row");
  // Axis marks on x, y and z, and a Display panel no wider than its switches.
  const marks = await page.evaluate(() => ["x", "y", "z"].map((m) => getComputedStyle(document.querySelector(`[data-move="${m}"]`)).backgroundImage.slice(0, 15)));
  // The z's ink is moved to the middle of its button, where the ring is, by the font's own measures.
  const zPad = await page.$eval('[data-move="z"]', (e) => e.style.paddingBottom || e.style.paddingTop);
  check(/^[\d.]+px$/.test(zPad), `the z is raised by its font's measured offset (${zPad})`);
  check(marks[0].startsWith("linear") && marks[1].startsWith("linear") && marks[2].startsWith("radial"), `x and y have a line drawn behind them, z a ring (${marks})`);
  await page.click("#render-btn");
  const w = await page.evaluate(() => [document.getElementById("render-pop").getBoundingClientRect().width, document.querySelector(".stage").getBoundingClientRect().width]);
  check(w[0] < w[1] * 0.6, `the Display panel fits its switches (${Math.round(w[0])} of ${Math.round(w[1])} px)`);
}, { motion: true });

labTest("guide: a parity turn has one arc around the outside of its layer", async ({ page, check, probe, settle, play }) => {
  await page.click(`[data-tab="solve"]`);
  await play("U");
  await page.click("#next-step");
  await settle();
  const g = await probe("guide");
  const pts = g.pathPoints[0] ?? [];
  // A quarter turn of the top layer: level with it (y = 1), outside its rim (the extensions
  // reach 2.5 from the axis), and a quarter of the way around.
  const around = pts.length && (Math.acos((pts[0][0] * pts[24][0] + pts[0][2] * pts[24][2]) / (Math.hypot(pts[0][0], pts[0][2]) * Math.hypot(pts[24][0], pts[24][2]))) * 180) / Math.PI;
  check(g.stage === "parity" && g.alg === "U" && g.arrows === 1 && g.runners === 0 && pts.every(([x, y, z]) => Math.abs(y - 1) < 0.01 && Math.hypot(x, z) > 2.5) && Math.abs(around - 90) < 2, `the parity turn U has one arc, level with the top layer and outside it, a quarter of the way around, and no flying copy (${g.alg}; ${g.paths.join("; ")}; ${around?.toFixed(0)} degrees; ${JSON.stringify(pts.filter((_, k) => k % 6 === 0))})`);
});

labTest("guide: dropping a step frees its paths' graphics memory", async ({ page, check, probe, settle, play }) => {
  // Each Next step builds new paths and flying copies; Stop drops them. The renderer's count
  // of geometries is back where it was each time, so using the guide doesn't pile them up.
  const { next } = guideHelpers(page, settle);
  await play("(F' L' F) r (F' L F) r'");
  const counts = [];
  for (let i = 0; i < 4; i++) {
    await next();
    await page.waitForTimeout(200); // a few frames, so the paths are drawn and their geometry uploaded
    const shown = await probe("geometries");
    await page.click("#guide-stop");
    await page.click("#confirm-yes");
    await settle();
    counts.push([shown, await probe("geometries")]);
  }
  const after = counts.map(([, a]) => a);
  check(counts.every(([shown, a]) => shown > a) && after.every((a) => a === after[0]), `each step's paths add geometries while shown and free them when dropped (shown, then dropped: ${counts.map((c) => c.join(" > ")).join("; ")})`);
}, { motion: true });

// ---- The standalone page, and saving on this device.

// The standalone page (published to GitHub Pages) as a phone sees it: with the phone's
// own layout rules, the viewport tag must give a 390 px wide page that draws the cube.
labTest(
  "standalone page: lays out at phone width and starts solved",
  async ({ page, check, status }) => {
    const [sw, cw, standards] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, document.compatMode]);
    check(cw === 390 && sw <= cw && standards === "CSS1Compat", `standalone page lays out at phone width (${cw} px wide, ${sw} px of content, ${standards})`);
    check((await status()).includes("Solved"), "standalone page starts solved");
  },
  { url: standaloneUrl, context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, expand: false },
);

// Opened as a file there is no shared database, so saved states go to this device.
// A save is confirmed only when it was stored; a storage failure is reported.
const deviceSave = async (page) => {
  await page.fill("#save-name", "Test save");
  await page.click("#save");
  await page.waitForFunction(() => !document.getElementById("message")?.hidden, null, { timeout: 10000 });
  return {
    message: await page.$eval("#message", (m) => m.textContent ?? ""),
    listed: await page.$eval("#saved-list", (l) => (l.textContent ?? "").includes("Test save")),
  };
};
const onThisDevice = { context: { viewport: { width: 390, height: 900 } }, ready: () => document.getElementById("store-kind")?.textContent === "This device only" };

labTest(
  "saved states: a device save is listed and confirmed, and its Load button makes it the start",
  async ({ page, check }) => {
    const good = await deviceSave(page);
    check(good.listed && good.message.startsWith('Saved "Test save"'), `a device save is listed and confirmed ("${good.message}")`);
    let button, base;
    if (good.listed) {
      button = await page.$eval("#saved-list [data-load]", (b) => b.textContent);
      await page.click("#saved-list [data-load]");
      base = await page.$eval("#base-label", (e) => e.textContent);
    }
    check(button === "Load" && base === "Test save", `a saved position's Load button makes it the start ("${button}", start "${base}")`);
    // During a solve, Load asks first; End solve then loads it (the end re-renders the list, so not by its old button).
    let during;
    if (good.listed) {
      await page.fill("#alg", "R U");
      await page.click("#load");
      await page.click("#last");
      await page.waitForFunction(() => document.getElementById("counter").textContent === "2/2" && window.xcubeProbe.idle(), null, { timeout: 30000 });
      await page.click("#clear");
      await page.click(`[data-tab="solve"]`);
      await page.click("#next-step");
      await page.click(`[data-tab="start"]`);
      await page.click("#saved-list [data-load]");
      const asked = await page.$eval("#confirm", (d) => !d.hidden);
      await page.click("#confirm-yes");
      during = { asked, base: await page.$eval("#base-label", (e) => e.textContent), solving: await page.evaluate(() => document.getElementById("guide").classList.contains("solving")) };
    }
    check(during?.asked && during.base === "Test save" && !during.solving, `during a solve, Load asks first, and End solve ends it and loads the position (${JSON.stringify(during)})`);
  },
  onThisDevice,
);

labTest(
  "saved states: a 3x3x3 and an Axis Cube position and algorithm are kept with their own puzzle and load it back",
  async ({ page, check, play, probe, settle, turnList, counter }) => {
    const kept = {};
    for (const id of ["cube3", "axis"]) {
      await page.selectOption("#puzzle-picker", id);
      await settle();
      await play("R U");
      kept[id] = JSON.parse(await probe("debugInfo")).current;
      await page.click('[data-tab="start"]');
      await page.fill("#save-name", `${id} save`);
      await page.click("#save");
      await page.click('[data-tab="algs"]');
      await page.fill("#alg-name", `${id} alg`);
      await page.click("#alg-save");
      await page.evaluate(() => document.getElementById("reset").click());
      await page.evaluate(() => document.getElementById("confirm-yes")?.click());
      await settle();
    }
    check(kept.cube3.startsWith("C2:") && kept.axis.startsWith("A2:"), `each position is kept as its puzzle's code (${kept.cube3}, ${kept.axis})`);
    await page.selectOption("#puzzle-picker", "xcube");
    await settle();
    await page.click('[data-tab="start"]');
    const rows = await page.$$eval("#saved-list li", (lis) => lis.map((li) => li.querySelector(".saved-name")?.textContent + " / " + (li.querySelector(".saved-main .hint")?.textContent ?? "")));
    check(rows.includes("cube3 save / 3x3x3") && rows.includes("axis save / Axis Cube"), `saved states name another puzzle beside their names (${rows.join("; ")})`);
    const load = (name) => page.evaluate((n) => [...document.querySelectorAll("#saved-list li")].find((li) => li.querySelector(".saved-name")?.textContent === n).querySelector("[data-load]").click(), name);
    for (const id of ["cube3", "axis"]) {
      await load(`${id} save`);
      await settle();
      const now = { puzzle: await page.inputValue("#puzzle-picker"), current: JSON.parse(await probe("debugInfo")).current, base: await page.$eval("#base-label", (e) => e.textContent) };
      check(now.puzzle === id && now.current === kept[id] && now.base === `${id} save`, `loading the ${id} save selects its puzzle and position (${JSON.stringify(now)})`);
    }
    const algs = () => page.$$eval("#known-list .saved-name", (els) => els.map((e) => e.textContent));
    await page.click('[data-tab="algs"]');
    const onAxis = await algs();
    check(onAxis.includes("axis alg") && !onAxis.includes("cube3 alg"), `the Axis Cube lists its own saved algorithm and not the 3x3x3's (${onAxis.join("; ")})`);
    const mine = await page.evaluate(() => [...document.querySelectorAll("#known-list li")].find((li) => li.textContent.includes("axis alg"))?.querySelector("[data-alg-load]")?.dataset.algLoad);
    await page.click(`[data-alg-load="${mine}"]`);
    await settle();
    const loaded = { puzzle: await page.inputValue("#puzzle-picker"), alg: await turnList(), counter: await counter() };
    check(loaded.puzzle === "axis" && loaded.alg === "R U" && loaded.counter === "0/2", `the Axis Cube algorithm loads back with its turns unplayed (${JSON.stringify(loaded)})`);
    await page.selectOption("#puzzle-picker", "cube3");
    await settle();
    const onCube3 = await algs();
    check(onCube3.includes("cube3 alg") && !onCube3.includes("axis alg"), `the 3x3x3 lists its own (${onCube3.join("; ")})`);
  },
  onThisDevice,
);

labTest(
  "saved states: a failed device save is reported, not listed",
  async ({ page, check }) => {
    const full = await deviceSave(page);
    check(!full.listed && full.message.startsWith("Could not save"), `a failed device save is reported, not listed ("${full.message}")`);
  },
  {
    ...onThisDevice,
    initScript: () => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    },
  },
);

labTest("guide: holding the big button flips it to Play step, and a release plays the rest of the step", async ({ page, check, probe, settle, play }) => {
  await play("R U R' F");
  await page.click(`[data-tab="solve"]`);
  await page.click("#next-step");
  await settle();
  const info = async () => JSON.parse(await probe("debugInfo"));
  const big = () => page.$eval("#big-next", (b) => ({ kind: b.dataset.kind, text: b.textContent.trim(), held: b.classList.contains("held") }));
  const box = await page.locator("#big-next").boundingBox();
  const middle = [box.x + box.width / 2, box.y + box.height / 2];
  // Held, then slid off: nothing is played, and the button shows the next turn again.
  const start = (await info()).cursor;
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.waitForTimeout(650);
  const flipped = await big();
  await page.mouse.move(middle[0], box.y - 120);
  await page.mouse.up();
  await settle();
  const off = { cursor: (await info()).cursor, big: await big() };
  check(flipped.kind === "turn" && flipped.held && /Play step/.test(flipped.text), `held, it flips to Play step (${JSON.stringify(flipped)})`);
  check(off.cursor === start && !off.big.held && !/Play step/.test(off.big.text), `slid off, nothing plays and it shows the next turn again (${JSON.stringify(off)})`);
  // Pressed, slid off and back, then released over it: the press stays cancelled, no turn.
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(middle[0], box.y - 120);
  await page.mouse.move(...middle);
  await page.mouse.up();
  await settle();
  const back = (await info()).cursor;
  check(back === start, `slid off and back before the release, it makes no turn (cursor ${start} to ${back})`);
  // A plain tap after that still makes one turn.
  await page.mouse.click(...middle);
  await settle();
  const tapped = (await info()).cursor;
  check(tapped === start + 1, `a tap after that still makes one turn (cursor ${start} to ${tapped})`);
  await page.click("#big-back");
  await settle();
  // Held and released over it: the whole step plays, and no single turn besides.
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await settle();
  const after = await info();
  const step = after.steps.at(-1);
  const end = step.start + after.turns.split(" ").slice(step.start).length;
  check(after.cursor === end && after.cursor > start + 1, `released, the rest of the step plays (cursor ${start} to ${after.cursor} of ${end})`);
  const now = await big();
  check(now.kind === "step" && !now.held, `then the button offers the next step (${JSON.stringify(now)})`);
});

for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
  labTest(`dialog: a question is drawn over everything, with the rest dimmed, and a tap on the rest answers nothing (${viewport.width} px)`, async ({ page, check, settle, play }) => {
    // On a wide screen the panels' column drew over it: the 3D view's column, sticky, held it.
    await play("R U");
    await page.evaluate(() => document.getElementById("next-step").click());
    await settle();
    await page.evaluate(() => document.getElementById("shuffle").click());
    const seen = await page.evaluate(() => {
      const dialog = document.getElementById("confirm"), r = dialog.getBoundingClientRect();
      const points = [];
      for (const fx of [0.05, 0.5, 0.95]) for (const fy of [0.1, 0.5, 0.9]) points.push([r.left + fx * r.width, r.top + fy * r.height]);
      const onDialog = points.every(([x, y]) => dialog.contains(document.elementFromPoint(x, y)));
      // Every control outside it is under the backdrop.
      const outside = ["#save-name", "#scene", "#shuffle", "#next-step"].map((sel) => document.querySelector(sel)).filter((e) => e.getClientRects().length)
        .map((e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)
        .map(([x, y]) => document.elementFromPoint(x, y)?.id);
      const dim = document.getElementById("modal-backdrop") ? getComputedStyle(document.getElementById("modal-backdrop")).backgroundColor : "";
      return { shown: !dialog.hidden, onDialog, outside, dim };
    });
    check(seen.shown && seen.onDialog, `the question shows, and nothing is drawn over it (${JSON.stringify(seen)})`);
    check(seen.outside.length > 0 && seen.outside.every((id) => id === "modal-backdrop") && /rgba\(0, 0, 0, 0\.\d+\)/.test(seen.dim),
      `the rest of the Lab is dimmed under a backdrop that takes its taps (${JSON.stringify(seen)})`);
    await page.mouse.click(5, viewport.height - 5);
    await settle();
    const state = () => page.evaluate(() => ({ dialog: document.getElementById("confirm").hidden, nudged: document.getElementById("confirm").classList.contains("nudge"),
      backdrop: document.getElementById("modal-backdrop").hidden, solving: JSON.parse(window.xcubeProbe.debugInfo()).solving }));
    const tapped = await state();
    check(!tapped.dialog && tapped.nudged && !tapped.backdrop && tapped.solving, `a tap on the dimmed rest leaves the question open and nudges it (${JSON.stringify(tapped)})`);
    await page.click("#confirm-no");
    await settle();
    const after = await state();
    check(after.dialog && after.backdrop && after.solving, `only its buttons answer it: Keep solving closes it (${JSON.stringify(after)})`);
  }, { context: { viewport } });
}

for (const viewport of [{ width: 1366, height: 886 }, { width: 390, height: 844 }]) {
  labTest(`messages: Copy debug info's message shows beside the button, with nothing drawn over it (${viewport.width} px)`, async ({ page, check }) => {
    // On an iPad the panels' "Name algorithm" field drew over it: the 3D view's column,
    // sticky on a wide screen, held it, as it held the dialogs.
    await page.click("#info-btn");
    const button = await page.$eval("#copy-debug", (b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom }; });
    await page.click("#copy-debug");
    await page.waitForFunction(() => /Debug info copied/.test(document.getElementById("message").textContent), null, { timeout: 5000 });
    const seen = await page.evaluate(() => {
      const msg = document.getElementById("message"), r = msg.getBoundingClientRect();
      const points = [];
      for (const fx of [0.03, 0.25, 0.5, 0.75, 0.97]) for (const fy of [0.2, 0.5, 0.8]) points.push([r.left + fx * r.width, r.top + fy * r.height]);
      const over = points.map(([x, y]) => document.elementFromPoint(x, y)).filter((e) => !msg.contains(e)).map((e) => e?.id || e?.className || e?.tagName);
      return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom, left: r.left, right: r.right, over, topLevel: msg.parentElement === document.body };
    });
    check(seen.topLevel && !seen.over.length, `the message is at the page's top level, and nothing is drawn over it (${JSON.stringify(seen)})`);
    const near = Math.abs(seen.x - button.x) < 60 && (Math.abs(seen.top - button.bottom) < 20 || Math.abs(button.top - seen.bottom) < 20);
    check(near && seen.left >= 0 && seen.right <= viewport.width, `it shows just by the button tapped, on screen (${JSON.stringify({ button, message: seen })})`);
    // Not copied, the panel stays open over the button's spot; the message mustn't go under it.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true });
      document.execCommand = () => false;
    });
    await page.click("#message").catch(() => {});
    await page.click("#info-btn");
    await page.click("#copy-debug");
    await page.waitForFunction(() => /Select and copy/.test(document.getElementById("message").textContent), null, { timeout: 5000 });
    const open = await page.evaluate(() => {
      const msg = document.getElementById("message"), r = msg.getBoundingClientRect();
      const over = [0.1, 0.5, 0.9].map((fx) => document.elementFromPoint(r.left + fx * r.width, r.top + r.height / 2)).filter((e) => !msg.contains(e)).map((e) => e?.id || e?.className || e?.tagName);
      return { panel: !document.getElementById("info-pop").hidden, over };
    });
    check(open.panel && !open.over.length, `not copied, the panel stays open and the message isn't under it (${JSON.stringify(open)})`);
  }, { context: { viewport, hasTouch: true } });
}

labTest("gestures: a swipe on the other side of a cut moves the touched side", async ({ page, check, probe, startFresh, gesture, settle }) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await startFresh();
  const snapshot = async () => { const d = JSON.parse(await probe("debugInfo")); return {base:d.base, current:d.current, turns:d.turns, cursor:d.cursor, view:d.view, zoom:d.zoom, turnGroups:d.turnGroups ?? null, turnBranches:d.turnBranches ?? null, hold:await page.locator("#hold").textContent()}; };
  const initial = await snapshot(), expected = decodeState(initial.current);
  const at = await probe("sticker", "L.axial", 1), top = await probe("sticker", "U.tip", 1);
  const hit = await probe("at3d", at.x, at.y);
  check(hit?.slot === "L.axial" && hit.color === "G", "the swipe starts on the bottom axial's visible sticker");
  await gesture([["pointerdown", at.x, at.y], ["pointermove", at.x + 30, at.y]], false);
  const during = await probe("sticker", "L.axial", 1), stillTop = await probe("sticker", "U.tip", 1);
  check(during.x > at.x + 10, "the touched sticker follows the finger during the swipe");
  check(Math.hypot(stillTop.x - top.x, stillTop.y - top.y) < 0.5, "the opposite tip stays still during the swipe");
  await gesture([["pointermove", at.x + 65, at.y], ["pointerup", at.x + 65, at.y]]); await settle();
  const afterTop = await probe("sticker", "U.tip", 1);
  applyTurns(expected, parseAlg("U Uv'", expected.puzzle));
  check(await probe("turns") === "U Uv'" && decodeState(await probe("state")).equals(expected), "the inverse layer and whole-puzzle rotation record the position");
  check(Math.hypot(afterTop.x - top.x, afterTop.y - top.y) < 0.5, "the settled view keeps the opposite tip still");
  const changed = await snapshot(), saved = await probe("debugInfo"), hold = changed.hold;
  check(hold.includes("yellow bottom, blue front"), `the Hold line follows the rotation (got ${hold})`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the Hold line fits at 390 px");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "one undo restores the entire saved state and turn list");
  await page.click("#fwd"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(changed), "redo repeats both turns as one operation");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "undo after redo restores the entire saved state");
  await probe("restoreDebug", saved); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(changed), "debug info restores both turns as one operation");
  await page.evaluate(() => { document.querySelector("#undo").click(); document.querySelector('[data-move="u"]').click(); }); await settle();
  const flushed = await snapshot(), tipTurn = decodeState(initial.current);
  applyTurns(tipTurn, parseAlg("u", tipTurn.puzzle));
  check(decodeState(flushed.current).equals(tipTurn) && flushed.hold === initial.hold && JSON.stringify(flushed.view) === JSON.stringify(initial.view), "a turn arriving during undo starts from the restored position");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "undoing that turn restores the original saved state");
  await probe("restoreDebug", saved); await settle();
  await page.evaluate(() => { document.querySelector("#alg-edit").click(); document.querySelector("#load").click(); }); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(changed), "editing an unchanged turn list keeps the grouped operation");
  await page.click("#back"); await settle();
  const back = await snapshot();
  check(back.current === initial.current && back.hold === initial.hold && JSON.stringify(back.view) === JSON.stringify(initial.view), "backward playback restores the original state and hold");
  await page.click("#fwd"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(changed), "forward playback repeats the whole operation");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "undo after forward playback restores the entire saved state");
  await probe("restoreDebug", saved); await settle();
  await probe("saveSession"); await page.reload();
  await page.waitForFunction(() => window.xcubeProbe?.idle());
  await page.click("#resume-yes"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(changed), "reload restores the position and the grouped undo step");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "undo after a reload restores the entire saved state");
  await probe("restoreDebug", saved); await settle();
  await page.click("#edit-start"); await settle();
  check(await page.locator("#edit-done").isEnabled(), "the rotated position's colors are valid");
  await page.click("#edit-done"); await settle();
  check(await page.locator("#hold").textContent() === hold, "finishing an edit of a rotated position keeps the hold");
  const futureDump = {...JSON.parse(saved), base:initial.base, turns:"U Uv' L", cursor:0, view:initial.view, turnGroups:[[0,2]]};
  await probe("restoreDebug", JSON.stringify(futureDump)); await settle();
  const future = await snapshot(), point = await probe("sticker", "L.axial", 1);
  await gesture([["pointerdown",point.x,point.y],["pointermove",point.x+65,point.y],["pointerup",point.x+65,point.y]]); await settle();
  const branch = await snapshot(), branchDump = await probe("debugInfo");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(future), "undo restores a replaced future turn list and its grouped operation");
  await page.click("#fwd"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(branch), "redo repeats the swipe instead of the restored future");
  await probe("restoreDebug", branchDump); await settle();
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(future), "debug restore preserves the future list needed by undo");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("gestures: undo animates the side that was swiped", async ({page, check, probe, startFresh, gesture, settle}) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await startFresh();
  const at = await probe("sticker", "L.axial", 1), top = await probe("sticker", "U.tip", 1), initial = await probe("state");
  const axialId = PYRAMINX.pieces.find(p => p.name === "L.axial").id;
  await gesture([["pointerdown",at.x,at.y],["pointermove",at.x+65,at.y],["pointerup",at.x+65,at.y]]); await settle();
  const state = decodeState(await probe("state"));
  const turnedSlot = PYRAMINX.slotName([...state.occ].indexOf(axialId));
  const turned = await probe("sticker", turnedSlot, 1);
  await page.evaluate(() => { const slider = document.querySelector("#speed"); slider.value = "0"; slider.dispatchEvent(new Event("input", {bubbles:true})); });
  await page.click("#undo");
  await page.waitForFunction(() => { const t = window.xcubeProbe.turning(); return t.done !== null && t.done > 0.15 && t.done < 0.8; }, null, {timeout:10000});
  const moving = await page.evaluate(() => ({sticker:window.xcubeProbe.sticker("L.axial",1), top:window.xcubeProbe.sticker("U.tip",1)}));
  check(Math.hypot(moving.top.x-top.x,moving.top.y-top.y)<0.5, "the opposite tip remains still while undo plays");
  check(Math.hypot(moving.sticker.x-turned.x,moving.sticker.y-turned.y)>1, "undo moves the side originally dragged");
  await settle(30000);
  const after = await probe("sticker", "L.axial", 1);
  check(await probe("state") === initial && Math.hypot(after.x-at.x,after.y-at.y)<0.5, "undo restores the original state and drawing");
}, {url:hostedUrl, motion:true, context:{viewport:{width:390,height:844},hasTouch:true}});

labTest("gestures: cancelling a complementary swipe restores the view and position", async ({ page, check, probe, startFresh, gesture, settle }) => {
  await page.selectOption("#puzzle-picker", "pyraminx"); await startFresh();
  const state = await probe("state"), view = await probe("view"), hold = await page.locator("#hold").textContent();
  const at = await probe("sticker", "L.axial", 1), top = await probe("sticker", "U.tip", 1);
  await gesture([["pointerdown", at.x, at.y], ["pointermove", at.x + 30, at.y]], false);
  await gesture([["pointercancel", at.x + 30, at.y]]); await settle();
  const after = await probe("sticker", "L.axial", 1), afterTop = await probe("sticker", "U.tip", 1), afterView = await probe("view");
  check(await probe("state") === state && await probe("turns") === "", "cancelling records no turn");
  check(Math.hypot(after.x-at.x, after.y-at.y) < 0.5 && Math.hypot(afterTop.x-top.x, afterTop.y-top.y) < 0.5, "both sides return to their original screen positions");
  check(view.every((v, i) => Math.abs(v-afterView[i]) < 1e-8) && await page.locator("#hold").textContent() === hold, "cancelling leaves the view and Hold line unchanged");
}, { url: hostedUrl, context: { viewport: { width: 390, height: 844 }, hasTouch: true } });

labTest("gestures: the reported yellow sticker swipe keeps the green tip still", async ({ page, check, probe, settle, gesture }) => {
  await probe("restoreDebug", JSON.stringify({lab:"x-cube debug 1",base:"P2:JFNR QFJY YWEH L",turns:"",cursor:0,view:[0.26169,0.18241,-0.24436,-0.91572],zoom:1})); await settle();
  const snapshot = async () => { const d = JSON.parse(await probe("debugInfo")); return {base:d.base,current:d.current,turns:d.turns,cursor:d.cursor,view:d.view,hold:await page.locator("#hold").textContent()}; };
  const initial = await snapshot();
  const at = await probe("sticker", "UB", 0), top = await probe("sticker", "R.tip", 1);
  const hit = await probe("at3d", at.x, at.y);
  check(hit?.slot === "UB" && hit.color === "Y", "the restored position has the touched yellow sticker");
  await gesture([["pointerdown", at.x, at.y], ["pointermove", at.x + 30, at.y + 35]], false);
  const during = await probe("sticker", "UB", 0), tipDuring = await probe("sticker", "R.tip", 1);
  check((during.x - at.x) * 30 + (during.y - at.y) * 35 > 200, "the yellow sticker follows the down-right drag");
  check(Math.hypot(tipDuring.x - top.x, tipDuring.y - top.y) < 0.5, "the green tip stays still during the drag");
  await gesture([["pointermove", at.x + 60, at.y + 70], ["pointerup", at.x + 60, at.y + 70]]); await settle();
  const tipAfter = await probe("sticker", "R.tip", 1);
  check(await probe("turns") === "R' Rv" && Math.hypot(tipAfter.x - top.x, tipAfter.y - top.y) < 0.5, "the layer and rotation are recorded without moving the green tip");
  const changed = await snapshot();
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "one undo restores the reported unsolved position and view");
  await page.click("#fwd"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(changed), "redo restores the same reported-position turn");
  await page.click("#undo"); await settle();
  check(JSON.stringify(await snapshot()) === JSON.stringify(initial), "undo after redo restores the reported position again");
}, { url: hostedUrl, context: { viewport: { width: 440, height: 764 }, hasTouch: true } });

labTest("undo: a solver step loaded after an undo is what forward plays, not the undone turn", async ({ page, check, probe, startFresh, settle }) => {
  const { next } = guideHelpers(page, settle);
  await page.selectOption("#puzzle-picker", "cube3"); await startFresh();
  const dump = JSON.parse(await probe("debugInfo"));
  await probe("restoreDebug", JSON.stringify({ ...dump, turns: "R U F", cursor: 3 })); await settle();
  await page.click("#undo"); await settle();
  check(await probe("turns") === "R U", `undo takes back F (${await probe("turns")})`);
  await next();
  const loaded = JSON.parse(await probe("debugInfo"));
  const stepTurns = loaded.turns.split(" ").slice(2);
  check(loaded.cursor === 2 && stepTurns.length > 0, `Start solving loads a step after R U (${loaded.turns}, at ${loaded.cursor})`);
  await page.click("#fwd"); await settle();
  const after = JSON.parse(await probe("debugInfo"));
  check(after.turns === loaded.turns && after.cursor === 3, `forward plays the step's first turn, ${stepTurns[0]}, and keeps the step (${after.turns}, at ${after.cursor})`);
});

labTest("undo: a turn restores a replaced future list on every puzzle", async ({page, check, probe, startFresh, settle}) => {
  for (const puzzle of await puzzleIds(page)) {
    await page.selectOption("#puzzle-picker", puzzle); await startFresh();
    const dump = JSON.parse(await probe("debugInfo"));
    await probe("restoreDebug", JSON.stringify({...dump, turns:"U R", cursor:0})); await settle();
    const snap = async () => { const d=JSON.parse(await probe("debugInfo")); return {base:d.base,current:d.current,turns:d.turns,cursor:d.cursor,view:d.view,turnGroups:d.turnGroups??null,turnBranches:d.turnBranches??null}; };
    const before = await snap();
    await page.evaluate(() => document.querySelector('[data-move="L"]').click()); await settle();
    const changed = await snap(), saved = await probe("debugInfo");
    await page.click("#undo"); await settle();
    check(JSON.stringify(await snap()) === JSON.stringify(before), `${puzzle}: undo restores the replaced future list`);
    await page.click("#fwd"); await settle();
    check(JSON.stringify(await snap()) === JSON.stringify(changed), `${puzzle}: redo repeats the new turn`);
    await probe("restoreDebug", saved); await settle();
    await page.click("#undo"); await settle();
    check(JSON.stringify(await snap()) === JSON.stringify(before), `${puzzle}: undo after restore recovers the future list`);
  }
  // A replaced future may itself contain a replaced future.
  await page.selectOption("#puzzle-picker", "cube3"); await startFresh();
  const base = JSON.parse(await probe("debugInfo"));
  await probe("restoreDebug", JSON.stringify({...base, turns:"U R", cursor:0})); await settle();
  await page.evaluate(() => document.querySelector('[data-move="L"]').click()); await settle();
  await page.click("#back"); await settle();
  const firstBranch = JSON.parse(await probe("debugInfo"));
  await page.evaluate(() => document.querySelector('[data-move="F"]').click()); await settle();
  const nested = await probe("debugInfo");
  await probe("restoreDebug", nested); await settle();
  await page.click("#undo"); await settle();
  let d = JSON.parse(await probe("debugInfo"));
  check(d.current === firstBranch.current && d.turns === firstBranch.turns && d.cursor === firstBranch.cursor && JSON.stringify(d.turnBranches) === JSON.stringify(firstBranch.turnBranches), "undo restores a nested future branch after debug restore");
  await page.click("#last"); await settle();
  await page.click("#undo"); await settle();
  d = JSON.parse(await probe("debugInfo"));
  check(d.turns === "U R" && d.cursor === 0 && d.current === base.current, "undoing that restored turn recovers its own future list");
}, {url:hostedUrl, context:{viewport:{width:390,height:844},hasTouch:true}});

labTest("undo: a grouped cut on a cube restores the saved state", async ({page, check, probe, startFresh, settle}) => {
  await page.selectOption("#puzzle-picker", "cube3"); await startFresh();
  const initial = JSON.parse(await probe("debugInfo"));
  await probe("restoreDebug", JSON.stringify({...initial, turns:"R' x", cursor:0, turnGroups:[[0,2]]})); await settle();
  await page.click("#fwd"); await settle();
  check(await probe("turns") === "R' x", "one forward step plays both turns");
  await page.click("#undo"); await settle();
  const after = JSON.parse(await probe("debugInfo"));
  check(after.current === initial.current && after.turns === initial.turns && JSON.stringify(after.view) === JSON.stringify(initial.view), "one undo restores the state, list and view");
  await page.click("#fwd"); await settle();
  check(await probe("turns") === "R' x", "redo repeats both turns together");
  await page.click("#undo"); await settle();
  check(await probe("state") === initial.current && await probe("turns") === initial.turns, "undo after redo again restores the cube");
}, {url: hostedUrl, context: {viewport: {width:390,height:844}, hasTouch:true}});
