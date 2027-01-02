# X-Cube Lab

X-Cube Lab lets you turn, shuffle, edit and solve twisty puzzles in a browser, on a phone,
tablet or computer. It started with the X-Cube and now has five puzzles. This file is for
anyone using the puzzles or the Lab: what each puzzle has, how to hold it, its notation and
slot names, where the Lab runs and the commands. **Agents (and anyone changing the code)
also read [AGENTS.md](AGENTS.md)** for the vocabulary, the piece kinds and the working
rules, and the skills in `.agents/skills` for the model, the code map and how each part of
the Lab works. Solving algorithms are in [ALGORITHMS.md](ALGORITHMS.md).

## The puzzles

Choose a puzzle with **Puzzle** in the Lab's **Start** panel. On every puzzle you can turn
with the turn buttons, the turn field or swipes, shuffle, undo and redo, play turns back,
and save positions. Drag the 3D view to look around, use two fingers to spin it and pinch
to zoom, then tap the zoom button to return to the fitted view.
The outlined pills around the 3D view look along the direction they name when tapped. Where a
point or center has two or three colors, its indicator splits into equal color slices
that turn with that piece.

| Puzzle | Step guide | Lost? | Edit puzzle | Flat view | Algorithms list | State code |
|---|---|---|---|---|---|---|
| X-Cube | Yes | Yes | Colors, and the Shape tool | Yes | Yes | `X2:` and 44 letters |
| 3x3x3 | Yes | Yes | Colors | Yes | Yes | `C2:` and 24 letters |
| Axis Cube | Yes | Yes | Placing pieces | No | Yes | `A2:` and 24 letters |
| Twist Cube | Not yet | Not yet | Colors and shapes | Yes | No | `T2:` and 24 letters |
| Pyraminx | Yes | Yes | Colors | Yes | Yes | `P2:` and 13 letters |

- **Step guide:** **Start solving** in the **Solve** panel shows the solve as steps a person
  could follow, each with its turns, the pieces it moves and where they go. It skips stages
  that are already done, suggests a rotation of the whole puzzle when that makes the turns
  easier or brings the working pieces into view, and keeps each named algorithm intact.
- **Lost?** is for a puzzle in your hand that doesn't match the screen. It asks where a few
  pieces are, finds the position, and gives steps back on track.
- **Edit puzzle** sets a position by hand: coloring stickers on the X-Cube, 3x3x3 and Pyraminx, or
  choosing each piece and which way it faces on the Axis Cube, or choosing shapes and
  coloring stickers on the Twist Cube. It says what is
  wrong with a position that can't be reached, and how to fix it. Debug info can save and
  restore an unfinished or invalid edit.
- **State codes** copy a position from one place to another. A typo is refused rather than
  read as another position, and loading a code selects its puzzle. Positions that turns
  can't reach, such as some edits, get a longer code that lists every spot (`X1:`, `C1:`,
  `A1:`, `T1:`, `P1:`).

## X-Cube

The **X-Cube** (Moving Parts, 2013) is a 3x3x3 with a 3x3 extension on four sides. An
extension turns on its own only when it is complete. Turning layers moves extension pieces
onto other faces, so the puzzle changes shape. Solved, it is an X shape: three layers tall,
and from above a 5x5 grid without its corners.

Before **Start solving**, choose the **Order**: **Corners, then edges** or **Top to bottom**. The
Lab remembers the choice on this device. Stop solving to change it. Long shape and core
corrections get checkpoints, and each cycle step explains its setup, its 3-cycle and the
undo.

### Holding the puzzle

Hold the puzzle with the X-faces up and down: white up, green front. That leaves red right,
orange left and blue back.

### Notation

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

### Slot names

A slot is a place a piece can be. Core slots use standard names: `UFR`, `UF`, `U`.
Extension slots are named `<face>x.<position>`: `Fx.UR` is the up-right piece of the front
extension, `Fx` its center, and `Ux.F` the front spot of the (normally empty) up extension.
In cycle output, `A -> B` means the piece that was in slot A is now in slot B.

## 3x3x3

The standard 3x3x3, held white up and green front like the X-Cube. Its turns are the
X-Cube's `R L U D F B`, `M E S` and `x y z`. Lowercase letters are refused. The WCA has no
lowercase wide turns (it reads `r` as `R`, Regulation E2c6+), and on the X-Cube `r` is an
outer turn. The WCA's wide turns `Rw` (`R M'`, or `L x`) and `2Rw` (the same turn on a
3x3x3, Regulation 12a2+) are accepted when typed, so standard algorithms paste as written;
the Lab never offers them.

Before **Start solving**, choose the **First layer**: **White** (the default) or **The color
on top now**. The Lab remembers the choice on this device. Stop solving to change it. The
guide solves the first layer's edges one at a time and then its corners, then the side
edges. On the last layer it orients the edges, places and orients the corners, then places
the edges. Solved, its state code is `C2:NKID DJIB PENZ YRJU IMTM WLXQ`.

## Axis Cube

The **Axis Cube** is a 3x3x3 with a tilted shell, so it changes shape as it turns. It turns
with the 3x3x3's mechanism and letters, with each layer named for its two-color center.
Its centers show which way they are turned, so its state codes keep each center's
orientation, and its step guide turns them into place with their own algorithms.

## Twist Cube

The **Twist Cube** is a 3x3x3 whose side faces twist a quarter turn from top to bottom. Hold it white up, with the center that shows green and orange
toward you. It turns like the 3x3x3, with the same letters.

Each side center shows two colors, so how it is turned matters. The white and yellow
centers look the same however they are turned, and so does a side edge (`FR`, `FL`, `BR`,
`BL`) flipped in place. The puzzle counts as solved whenever it looks solved. Its state
codes, 24 letters after `T2:`, keep the turns that can't be seen.

The flat view shows the six sides as an unfolded cube, each seen straight on. A side face
shows two colors, which meet along its diagonal when the puzzle is solved. A sticker gets
darker as it slopes away from you, and pieces farther back are grayer; the **Shading**
switch turns both off. It draws no glow.

**Edit puzzle** lets you set shapes and sticker colors separately. Pick **Shape**, tap a
piece, then choose the picture matching its shape. Pick a color and tap stickers to set
their colors. The editor checks the position and enables **Done** when turns can reach it.
The white and yellow centers and the side edges have ways of turning that look the same;
the editor finds a reachable position without asking you to distinguish them.

## Pyraminx

The **Pyraminx** is a four-sided pyramid. Hold it with a vertex up, a face flat on the
bottom and a face toward you. With the placeholder colors, the Hold line reads yellow
bottom, green front. U is the top vertex, L and R are the front-left and front-right
vertices, and B is the back vertex. `U L R B` turn the two layers at a vertex; lowercase
`u l r b` turn only the tip. Each turn is 120° clockwise looking at its vertex; a prime
reverses it (WCA Regulations 12e2 and 12e3). Colors are placeholders pending a check
against the physical puzzle. `Uv Lv Rv Bv` rotate the whole puzzle like the named
vertex; they are not WCA notation. A swipe that turns the layers opposite a vertex records
a vertex turn and a rotation together. Undo takes back both, and the forward-one button
can redo them as one operation.

The flat view unfolds the puzzle: the green face is in the middle, with the blue,
red and yellow faces joined along their shared edges. Held vertex down, the whole
flat view turns over too; `z2` turns it in step with the 3D view. Face names are
colors throughout the Lab. U, B, L and R name vertices only. Each vertex is opposite
the face whose color its tip and center lack: U–yellow, B–green, L–red, R–blue.
The 3D view has a pill for each vertex, showing its letter and three colors, and a
pill for each face, showing its color. Tap a pill to look along that axis.
After a pause, the vertex letters unfold to Up, Left, Right and Back (or Down
when held vertex down), as on the cubes.

Slot names use those vertex letters: `U.tip` and `U.axial` are the tip and axial at U;
`UL` is the edge between U and L. Cycle output follows pieces between those names.
Held vertex up, a face is on the bottom, as the WCA describes (Regulation 12e1). `z2`
turns the whole puzzle over, keeping the front face toward you, so it is held vertex
down with a face on top; the Lab's view and its turn buttons turn over with it. Vertex
down, the vertex underneath is `D` (`d` its tip, `Dv` the rotation about it) and the
top face's three vertices are `L R B` where they now are, so `L` and `R` trade places.
The WCA has no notation for that hold; `D` is the Lab's own.
`P2:` codes hold reachable positions, including the hold (vertex up or down), in 13 letters; `P1:` codes hold slot-by-slot
positions that turns cannot reach. Edit puzzle paints its colors, as on the 3x3x3: each
piece's colors are its own, so they say which piece is in each spot and how it is turned.
The step guide matches the tips, then the centers, then turns the puzzle over to solve
the three yellow edges with yellow on top, then turns it back to solve the last three
edges. Lost? first asks whether a vertex or a face is on top, as you hold the puzzle with a face
toward you. A face may show no sticker of its own color until the centers are solved, so
its questions name a face only by where it is ("On the face toward you, what color is the
sticker shown in the ring?"), and the stickers it asks about also tell which way you hold
the puzzle. It asks about the face toward you and the one on top first, with the puzzle on
screen as you hold it, and turns the view only when it has to. Until it shows the puzzle
it found, the hold line and the colors on the vertex and face pills are hidden, since they
would show its guess. So it finds a slip even if you forgot to turn the puzzle over, or turned it
when you shouldn't have.

## Where to run it

X-Cube Lab runs in four places.

| | Saved states | Best for |
|---|---|---|
| **claude.ai artifact** | Shared list, kept in the artifact's database | Working with Claude: it can read and add saved states |
| **GitHub Pages**: https://ahernsean.github.io/x-cube/ | In that browser only | Any browser or phone, nothing to install |
| **Test site for a pull request**: https://pr-NUMBER.ahernsean-x-cube-test.pages.dev | In that browser only | Trying a change before it merges |
| **Your own copy** | In that browser only | Trying changes to the code |

Outside the artifact the Saved states badge reads "This device only". To move a position
between places, copy its state code (13 to 44 letters, short enough to type by hand) and paste
or type it where you need it.

### Test sites

Each pull request gets its own copy of the Lab, built from its latest push, at
`https://pr-<number>.ahernsean-x-cube-test.pages.dev`, where the number is the pull
request's. A comment on the pull request links it. The site is deleted when the pull request closes.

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
