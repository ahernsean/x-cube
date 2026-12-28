# X-Cube simulator

This file is for anyone using the puzzle or the Lab: how to hold the
puzzle, the notation, slot names, where the Lab runs and the commands. **Agents (and
anyone changing the code) also read [AGENTS.md](AGENTS.md)** for the vocabulary, the piece
kinds and the working rules, and the skills in `.agents/skills` for the model, the code
map and how each part of the Lab works. Solving algorithms are in [ALGORITHMS.md](ALGORITHMS.md).

A simulator and algorithm-search toolkit for the X-Cube (Moving Parts, 2013): a 3x3x3
with 3x3 extensions on four sides that turn on their own only when complete.

- `src/core/` is the engine (TypeScript, no dependencies). The CLI and the browser viewer share it.
- `src/web/` is the browser viewer ("X-Cube Lab"). It is built into one HTML file.
- `test/` holds the tests. They encode the behavior confirmed on the physical puzzle.

## Holding the puzzle

Hold the puzzle with the X-faces up and down: white up, green front. That leaves
red right, orange left and blue back. The colors are set in `FACE_COLOR` in
`src/core/puzzle.ts`, so change them there if your puzzle differs.

## Notation

| Notation | Meaning |
|---|---|
| `R L U D F B` | Inner turns: the 3x3x3 layer plus everything beyond it, including the extension. Clockwise looking at that face. Always allowed. |
| `r l f b` (`u d`) | Outer turns: the extension alone. Allowed only when all 9 of its pieces are present. |
| `E` | The horizontal middle layer, turned like `D`. |
| `M` | The middle layer between L and R, turned like `L`. |
| `S` | The middle layer between F and B, turned like `F`. |
| `x y z` | The whole puzzle, turned like `R`, `U` and `F`. |
| `'` and `2` | Counterclockwise and half turn. `2'` is read as `2`; `′` and `’` as `'`. |
| `(A)5`, `(A)x5`, `(A)*5`, `(A) x 5` | Repeat a group. |
| `(A)'` | Inverse of a group: its turns in reverse order, each the other way. |
| `[A, B]` | Commutator: `A B A' B'`. |
| `[A: B]` | Conjugate: `A B A'` (set up, do, undo the setup). |

Commas and periods outside brackets are read as spaces.

**Standard notation.** `R L U D F B`, `x y z`, `'` and `2` are the WCA's notation ([WCA
Regulations](https://www.worldcubeassociation.org/regulations/full), Article 12, version of April 1, 2026); `x` turns like `R`. `M`, `E` and `S` are
not in the Regulations; they are the usual names for the middle slices. No standard covers the X-Cube's
extensions, so `r l u d f b` are this project's own.

On the 3x3x3 (choose **Puzzle** in the Lab’s **Start** panel), lowercase letters are refused. The WCA has no
lowercase wide turns (it reads `r` as `R`, Regulation E2c6+), and on the X-Cube `r` is an
outer turn. The WCA's wide turns `Rw` (`R M'`, or `L x`) and `2Rw` (the same turn on a
3x3x3, Regulation 12a2+) are accepted when typed, so standard algorithms paste as written;
the Lab never offers them.

**Grip difference from Dave Baum's page.** Baum holds the X-faces front and back, so his
letters name different layers. Translated to the white-up grip:
- his `F U B D` are our `U B D F`, and `L R` are unchanged;
- his `u` is our `b`;
- his `H` is our `S'`.

His edge 3-cycle becomes `R' S' R b R' S R b'`, and his corner 3-cycle becomes
`R' F' R b R' F R b'`. Both are verified in the tests.

## Slot names

A slot is a place a piece can be. Core slots use standard names: `UFR`, `UF`, `U`.
Extension slots are named `<face>x.<position>`: `Fx.UR` is the up-right piece of the front
extension, `Fx` its center, and `Ux.F` the front spot of the (normally empty) up extension.
In cycle output, `A -> B` means the piece that was in slot A is now in slot B.

## Where to run it

X-Cube Lab runs in three places. 

| | Saved states | Best for |
|---|---|---|
| **claude.ai artifact** | Shared list, kept in the artifact's database | Working with Claude: it can read and add saved states |
| **GitHub Pages**: https://ahernsean.github.io/x-cube/ | In that browser only | Any browser or phone, nothing to install |
| **Your own copy** | In that browser only | Trying changes to the code |

Outside the artifact the Saved states badge reads "This device only". To move a position
between places, copy its state code (44 letters, short enough to type by hand) and paste
or type it where you need it.

### GitHub Pages

Open https://ahernsean.github.io/x-cube/ in any browser, including Safari on an iPhone or
iPad. It is rebuilt and published from `main` on every merge by
`.github/workflows/pages.yml`, so it shows the latest merged version. It needs the internet:
three.js comes from cdn.jsdelivr.net and the fonts from Google Fonts.

### Your own copy: one-time setup (Mac or Linux)

1. Install **Node.js 24 or newer** from [nodejs.org](https://nodejs.org). Check with `node -v`.
2. Get the code and its build tools:
   ```
   git clone https://github.com/ahernsean/x-cube.git
   cd x-cube
   npm ci
   ```
   `npm ci` installs exactly the versions in `package-lock.json`.

### Your own copy in a desktop browser

```
node scripts/build-web.ts        # builds dist/index.html (and the artifact's dist/x-cube-lab.html)
open dist/index.html             # Mac; on Linux, xdg-open
```

Open `dist/index.html`, the complete page. `dist/x-cube-lab.html` is only the page body
that claude.ai wraps when it publishes the artifact. After pulling new code, build again
and reload.

### Your own copy on an iPhone or iPad

To try unmerged changes on a phone, serve the page from a computer on the same Wi-Fi
network:

```
cd dist
python3 -m http.server 8000
```

Then open `http://<computer's IP address>:8000/` in Safari. On a Mac the IP address is under
System Settings → Wi-Fi → Details. The page is there only while the server runs. For the
merged version, use GitHub Pages instead.

### The checks CI runs

```
npx tsc --noEmit                                   # typecheck
npm test                                           # unit tests
npm run test:coverage                              # unit tests, with a coverage table
npm install --no-save playwright@1.64.1            # browser tests need Playwright...
npx playwright install --with-deps chromium webkit # ...and its browsers
node scripts/build-web.ts                          # the browser tests test the build
node --test scripts/browser-tests.mjs              # browser tests in Chromium
BROWSER=webkit node --test scripts/browser-tests.mjs  # WebKit is Safari's engine
```

Every test, unit or browser, is named `<topic>: <what it checks>`, and each browser test
opens the Lab afresh, so any test or topic can run alone:

```
node --test --test-name-pattern="^notation:" test/*.test.ts
node --test --test-name-pattern="^playback:" scripts/browser-tests.mjs
BROWSER=webkit node --test --test-name-pattern="^gestures:" scripts/browser-tests.mjs
```

The browser tests check that the Lab loads; that turns, undo, playback, Shuffle, saving,
state codes, color editing and the effect switches work; that swipes, taps and long presses do what they
should; and that the 3D and flat views draw every sticker where the puzzle model puts it,
in its color.

CI also measures coverage: which lines of the code the tests ran. The unit tests' table
and the browser tests' summary (Chromium only) appear on each CI run's summary page, and
the browser tests' full report, line by line, is attached to the run as
`browser-coverage`. To produce it yourself:

```
node scripts/build-web.ts --sourcemap
npm install --no-save monocart-coverage-reports@2.13.2
COVERAGE_DIR=coverage/browser node --test scripts/browser-tests.mjs   # open coverage/browser/index.html
```

## Commands

```
npm install
npm test
node scripts/build-web.ts                         # build dist/index.html and dist/x-cube-lab.html
node --test scripts/browser-tests.mjs             # browser tests of the built Lab (needs Playwright;
                                                  # BROWSER=webkit for WebKit)
```

The Lab supports turning, shuffling, 3D and flat views, and saving positions and algorithms
for the X-Cube and 3x3x3. **Edit puzzle** lets you set their sticker colors. The X-Cube
also has the Shape tool. Debug info can save and restore an unfinished or invalid edit.
Before selecting **Start solving**, choose the X-Cube's **Order** or the 3x3x3's **First layer**.
The 3x3x3 defaults to **White**. Choose **The color on top now** to start with the center
color facing up. The Lab remembers each puzzle's answer on this device. Stop solving to
change it.

The 3x3x3 guide solves the starting layer's edges and corners, then the side edges.
It orients the bottom edges, places and orients the
bottom corners, then places the bottom edges. It skips completed stages and suggests
separate regrips when they make the turns easier or bring the working pieces into view.
The guide pauses after short positioning sequences and teaches each standard algorithm
in its own step. On the X-Cube, longer shape and core corrections get checkpoints,
and cycle steps explain their setup, 3-cycle and undo.
3x3x3 state codes are 24 letters, written after `C2:` (solved is `C2:NKID DJIB PENZ YRJU
IMTM WLXQ`); like the X-Cube's (44 letters after `X2:`), a typo is refused rather than read as another position.
Loading a code selects its puzzle.

Choose **Axis Cube** in the puzzle picker for the shape-changing puzzle with a tilted shell.
Drag the 3D view to look around; use two fingers to spin and pinch to zoom, then tap the
zoom button to return to the fitted view. The zoom ranges from half the normal size to
twice as large. Use the **Turn** buttons or turn field to move the pieces.
Its turn letters use the 3x3x3's mechanism, with each layer named for its two-color center.
Shuffle, Undo, playback and saved positions work as on the other puzzles. Axis Cube state
codes are 24 letters after `A2:`, and keep each center's orientation.

### Twist Cube

Choose **Twist Cube** in the puzzle picker for the 3x3x3 whose side faces twist a quarter
turn from top to bottom. Hold it white up, with the center that shows green and orange
toward you. It turns like the 3x3x3, with the same letters.

Each side center shows two colors, so how it is turned matters. The white and yellow
centers look the same however they are turned, and so does a side edge (`FR`, `FL`, `BR`,
`BL`) flipped in place. The puzzle counts as solved whenever it looks solved. Its state
codes, 24 letters after `T2:`, keep the turns that can't be seen.

Shuffle, Undo, playback and saved positions work as on the other puzzles. It has no step
guide, Lost? or Edit puzzle yet.


### Pyraminx

Choose **Pyraminx** in the puzzle picker. Hold it with a vertex up, a face flat on the
bottom and a face toward you. With the placeholder colors, the Hold line reads yellow
bottom, green front. U is the top vertex, L and R are the front-left and front-right
vertices, and B is the back vertex. `U L R B` turn the two layers at a vertex; lowercase
`u l r b` turn only the tip. Each turn is 120° clockwise looking at its vertex; a prime
reverses it (WCA Regulations 12e2 and 12e3). Colors are placeholders pending a check
against the physical puzzle. `Uv Lv Rv Bv` rotate the whole puzzle like the named
vertex; they are not WCA notation. A swipe on the opposite side of a cut records a
vertex turn and a rotation together. Undo takes back both, and the forward-one button
can redo them as one operation.

Slot names use those vertex letters: `U.tip` and `U.axial` are the tip and axial at U;
`UL` is the edge between U and L. Cycle output follows pieces between those names.
`P2:` codes hold reachable positions, including the hold, in 13 letters; `P1:` codes hold slot-by-slot
positions that turns cannot reach. The placement editor lets you choose pieces and their
orientations. The guide, Lost?, Flat view and stickerless appearance are not yet available.

The notation and slot names are under [Notation](#notation) and [Slot names](#slot-names).

## Search

`src/core/search.ts` is an iterative-deepening search that only tries same-axis turns in
one order. Goals come from `src/core/goals.ts`, which compares how slots look, so you can
leave "don't care" regions out of the mask. It runs at roughly 2 to 3 million positions per
second in Node, which is practical to about 7 turns. Deeper searches will need distance
tables or meet-in-the-middle.
