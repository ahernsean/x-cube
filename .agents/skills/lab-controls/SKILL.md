---
name: lab-controls
description: The Lab's page, controls and behavior, with layout on phone and iPad, panels and tabs, playback, gestures, turn buttons, dialogs, the busy notice and never looking frozen, shuffle, state code field, status chips, hold line, saved states and algorithms list. Use before changing or reasoning about any Lab control, layout, gesture or message.
---

How the X-Cube Lab's page behaves, in the owner's and previous agents' terms. Messages follow `WORDING.md`.

## Never look frozen

Anything that may keep the person waiting long enough to notice (about a quarter of a
second) tells them it is working, so the Lab never seems to have frozen. This holds for
every operation, on every puzzle and device, including work that blocks the page's script
(compiling the 3D view's materials, a long search) as well as work done in a Worker.

- Say what is happening, in the Lab's words (`WORDING.md`): "Loading the Axis Cube…",
  "Working out the next step…", "Shuffling…".
- Show it only once the wait is long enough to notice, so a quick operation doesn't flash
  it, and take it away as soon as the work is done.
- Where the work blocks the page's script, nothing the script does meanwhile can show, so
  show the notice before the work starts, as something the browser animates by itself (a CSS
  transition with a delay, as the busy notice does), and let a frame be painted before the
  slow part begins.
- Measure the slow case on an iPhone where you can: a wait of a second in a desktop browser
  can be several on a phone.
- Test that the notice appears and goes (`busy:` in `scripts/browser-tests.mjs`).


## Controls and behavior

- **Corner buttons** of the 3D view, round icons with no button edge (drawn as SVG, so the
  ⓘ and ◐ circles match): ⓘ (help) top right, ◐ (Display) bottom right, and ↶ (Undo, the
  last turn however it was made) top left, shown only while there is a turn to undo, and
  Reset zoom bottom left whenever the zoom differs from the fit; it animates back to the fitted view.
- **Color rule** for the page's controls: the accent blue (the highlight) marks a selected
  or active control (the turn amount, Order, an inverted turn button, the playing transport
  button), green a good state, and gray one that is off or doesn't apply. This file states
  the rule, not each element's color (the CSS has those); `scripts/browser-tests.mjs` checks
  the rule (`controls: the color rule`).
- **Disclosure triangles:** one shape for section headings and `details` summaries, drawn
  in CSS (the browser's own marker is hidden).
- **Gestures:** swipe on the cube turns the layer under the finger, live, settling to the
  nearest quarter turn on release. On every puzzle, starting a layer turn stops any view
  rotation in progress. If the system cancels the touch, the layer returns to where it
  started and no turn is recorded. Long press then drag, or drag the background, to
  tumble the view. A sideways drag spins about the first grip's `tumbleUp` direction, or its first landmark direction if no override is supplied. A vertical drag tilts about
  the screen's horizontal axis. Two fingers spin and pinch to zoom together; lifting one cannot make
  a layer turn or a tap. A double tap on the cube or background
  undoes the last turn. The Lab compares the swipe with the on-screen motion of the
  touched point around each turn axis, kept to the touched face's plane (a swipe drags
  the surface it starts on; near the back of a slanted face, motion out of the face would
  point the other way), favoring axes that lie along the touched surface. The layer turns
  at the rate of the point's circle seen face-on, the same from the back of a face as the
  front. The layer is the smallest offered one on the chosen axis that holds the touched
  piece's spot (`swipeLayers`), including X-Cube extensions and their usual checks for a
  complete layer. If no offered layer on an axis contains the touched spot, a swipe can
  turn the complement of the nearest offered layer when a whole-puzzle rotation is named.
  The touched side follows the finger. On release the inverse layer turn and matching
  rotation are recorded as a single operation; undo, redo and playback move both together. In
  the turn list their chips touch (`join-prev`, `join-next`) and are current together, under
  one outline.
  Undo restores the position, Hold line, turn list (including any future turns replaced
  by the operation) and view. Forward one turn redoes the last undone operation; a new
  turn or navigating elsewhere clears redo. Redo is kept for the current session.
  While turns play, a tap pauses them at once, the turn in progress stopped part-way
  (`pausedAt`, shown by a "Paused · tap to go on" pill over the view), and another tap
  goes on from there. Debug info keeps the paused frame and remaining playback, so putting
  it back shows that same frame and another tap continues it. While paused, ■ lets the current turn finish and then stops playback.
  This helps if the physical puzzle jams during a step. While a solve step still has
  turns to make (`stepUnderway`), a swipe tumbles the view and a double tap undoes
  nothing, since a turn made there would leave the step. The ⓘ in the
  3D view's corner shows help for the mode the Lab is in (`infoHelp`), since taps and drags
  do different things in each: turning the puzzle (the gestures above), a solve (those,
  and how to read a step's grays and paths), and Edit puzzle (what a tap does with the
  color or the Shape tool picked; drags only tumble).
  The ⓘ help also offers Copy debug info (the `debug-info` skill).
- **Dialogs** (the "End the solve in progress?" question and the restart dump's "Pick up where
  you left off?"): drawn over everything in the Lab, at the page's top level, outside every
  column (inside the 3D view's column, sticky on a wide screen, the panels drew over one), with a
  gray backdrop (`modal-backdrop`) over the rest, which pulls the eye to the dialog and takes
  every tap meanwhile. A tap on it answers nothing (only a dialog's buttons do, as Apple's
  guidelines have it for an alert): the dialog gives a small shake (`nudgeDialog`; with reduced
  motion, its outline flashes), to show where the answer goes.
- **Busy notice:** a dark pill in the middle of the 3D view saying what the Lab is doing
  ("Loading the Axis Cube…"), for work that may block the page ("Never look frozen" above).
  `showBusy` puts it up and asks for the view to be drawn; it fades in only after
  `BUSY_DELAY_MS` (250 ms), as a CSS transition the browser runs while the script is busy,
  so a quick operation never shows it. The next frame draws nothing, so the notice is handed
  to the browser before the slow drawing, and it goes once the frame after that has drawn.
  A puzzle change shows it, and so does the page opening (on the puzzle it remembers): the
  first drawing of a puzzle prepares its materials, which for
  the Axis Cube took about a second in a desktop browser and a few on an iPhone.
  Shadows, Gloss, Reflections and turning Glow on also use the notice for first-use work.
  Copy debug info includes the time from navigation to warm-up completion, its longest
  blocking slice and the time from starting the load or selection to each puzzle's first draw.
- **Layout** (narrower than 900 px, a phone): one screen, and the page never scrolls
  (unless the 3D view's height has been dragged, below). The
  root is padded by the safe-area insets (as the artifact host's skeleton also pads it; in
  the Claude app the top inset covers the app's own bar too) and the body fills the rest,
  so each inset is counted once. Vertical space is the scarce thing: an
  element earns a row only if it is used while solving. At the
  top, the 3D view (32% of the screen's height, with only the edge labels and the corner
  buttons over it; a grip on its bottom edge, `#scene-size`, drags its height on any
  screen, kept on the device as `xcube-lab-scene-height`, and a double tap on the grip
  puts back the layout's own height; it stops 80 pixels short of the screen's height, room
  for a finger to scroll the page, since the view takes every touch, and is fitted again
  when the screen changes size, so a phone turned on its side keeps the grip in reach and
  turned back gets the dragged height again; while it is set (`scene-sized` on the root),
  the page scrolls to whatever it pushes off the bottom, the owner's choice (a swipe on a panel that has reached its end goes on to scroll the page, which may still hold the rest of the panel below the screen; an iPad doesn't pass it on, so a tab picked or a tap on the panels or the tabs also scrolls the page to show the panels whole, `revealPanels`; not a swipe, which leaves the page where it put it: scrolled back down after every swipe, the page couldn't get back to the top on an iPhone), and the panels
  keep at least 40% of the screen's height), one row with Home (the other view buttons are left out: a tap on an
  edge label does the same) and the hold line, and the
  **playback strip**: the turn list on one row that scrolls sideways (kept so the current
  turn and the next two things after it show), the playback buttons with the counter beside
  them and the status chips at the right end, and the speed slider. Below, a row of **tabs** (Start, Turn, Algorithms, Solve, Flat) and the
  **panels**, side by side in a carousel that shows one at a time: a tap on a tab, a
  sideways swipe across the panels, or a finger slid along the tabs picks one (the tab
  marked follows a swipe as the panels move; during a tab's own scroll its tab stays marked); each panel
  scrolls up and down by itself, and the one shown is kept on the device. The panels' own
  headings are hidden (the tabs name them). On an iPhone every turn button shows without
  scrolling, and the flat view is sized to show whole, its ⓘ over the right-hand corner its layout leaves empty (top on the cubes and the Pyraminx held point down, bottom on the Pyraminx held point up). Help and switches open in panels over the views; messages float
  over the top of the screen (on wide screens, near the bottom) and fade after
  4 seconds (8 for errors) or a tap. Like the dialogs, a message over the page sits at the
  page's top level, outside every column: inside the 3D view's column, sticky on a wide
  screen, Safari stacked it under the panels beside it, and an iPad showed the "Name
  algorithm" field over "Debug info copied". Anything that floats over the page goes there.
  A message that answers a control can show beside it instead (`setMessage`'s place given
  as that control's box, read when tapped since the control may close; `placeMessageNear`):
  Copy debug info's shows just below where the Copy button was, kept on screen, once copied;
  where it couldn't copy, the ⓘ panel stays open over that spot, so the message shows where a
  page's message does. When a swipe or turn button is refused, the message
  appears at the top of the 3D viewport on every screen size. **Wide** (900 px and up,
  an iPad in landscape): the 3D view and the strip on the left, staying put, and the
  panels stacked in a column on the right, each collapsing from its heading; no tabs.
- **Panels:** **Start** (everything that sets the start: Shuffle, Reset to solved, Edit
  colors and Start from here, then saved positions and the state code), **Turn** (the turn
  amount, the turn buttons, and the turn field), **Algorithms**, **Solve** (the step
  guide), **Flat** (the flat view). The Lab opens on Start. The Axis Cube has the Solve
  panel and tab, including **Lost?** during a solve. The Flat panel and tab are hidden for it and the Twist Cube.
- **Playback:** the buttons form one strip (one rounded outline, faint lines between the
  buttons), and the counter ("7/9") sits right after it. **Every button is grayed out
  (disabled) when it can't do anything** right now: the backward buttons at the start, the
  forward ones at the end (▶ stays live as ■ while playing), Load with an empty turn field,
  Start from here and Save (algorithm) with no turns, Reset with the puzzle solved and no
  turns, Next step (and Start solving) while the step's turns are still to play or when the solver
  has nothing to do (solved and held as it wants; a solved puzzle tipped over still gets a
  Regrip step), Show step after
  the step's first turn (while the view already shows what it would show, it reads **Home**
  instead and turns the view home, so the two views can be toggled). When a step is
  loaded, or one is tapped in the step list, the turn list slides (animated) to show as much of it as fits, with the current
  turn just before it; only if the step is too long does its right end go off the edge. The turn list ends in a ✕ (while there are turns): one tap turns
  it into "Clear?", a second within 3 seconds clears the list as Start from here does. ⏮ back to the start (drawn as a bar and the same ◀ as its neighbors, since iOS
  draws the ⏮ character as an emoji), ◀ play backward to the start, ◀1 back one turn, ▶1
  forward one, ▶ play to the end (a half turn is animated the way its face's quarter turn goes, R2 as R twice, and backward the other way, `turnAngle`, as the step's arrows draw it); the slider sets 5000 to 30 ms per quarter turn (about
  200 by default; play-testers whose puzzle jams fell behind even at 1600), and while it
  moves a tip over its thumb says how long a turn takes ("0.20 s per turn"), fading a
  moment after it is let go.
- **Start from here** (`#clear`, in the Start panel): empties the turn list; the position
  shown becomes the start ("Current position").
- **Shuffle:** 30 random legal turns (inner, slices, outer when complete; never the same
  layer twice in a row; no rotations) played at 70 ms per quarter turn; the result becomes
  the new start ("Shuffled"). Neither the message nor the turn list shows the turns (the
  list says "Shuffling…" while they play), which would give the way back away (the probe's
  `shuffleTurns` has them for the tests).
- **Turn buttons:** built from the selected puzzle's `turnButtons` (its offered turns, in
  order), and each move's `turnPadGroup`. Groups appear in the order their first buttons
  occur. The group supplies its label, dashed styling for turns that can be refused, and
  any axis mark. The notes beside marked groups ("M turns like L") name the inner turn
  with the same axis and direction (`turnsLike`). The pad is rebuilt when the puzzle changes.
  Tap for the shown turn. Long press flips it to the inverse (U to U'), and sliding off
  cancels the turn. A finger hides the button it holds, so while a finger (not a mouse)
  holds one, a **press tip** above it shows the turn a release will make, in the highlight
  once flipped (`pressTip`), as a phone keyboard shows the key under the thumb (the owner
  couldn't see the flip on a phone). As on that keyboard, the key itself is highlighted
  (`pressed`, darker) for the whole time the finger is on it, until it lifts or slides off;
  once flipped it is in the highlight blue. A refused key (an outer turn on an
  incomplete extension) shows none of this: no highlight, no tip, no flip. A rotation's tip carries its key's axis mark,
  through the letter rather than its ′ or 2. The rotations show their axes faintly behind the letter: a line
  across x, a line up and down y, and a ring around z (its axis points at you). The slices
  show the axis they turn about the same way: M x's line, E y's, S z's ring (the mark is the
  axis, so a slice and the rotation about its axis look alike). Letters on horizontal
  and end-on axes are moved so their ink sits at the button's middle (`centerAxisLetters`): a
  lowercase letter's ink sits below its line box's middle by an amount that depends on
  the font, so it is measured, by canvas text metrics, from the font the button draws with.
- **Turn amount:** ↻, ′ and 2, with 2 only on a puzzle that offers a double turn distinct
  from its prime (`offersDoubleTurns`); the Pyraminx's turns come round in three, so it has
  ↻ and ′, and Keep reads "Keep ′". Choosing a puzzle sets the amount back to ↻.
- **Pickers answer on touch:** the turn amount and Edit puzzle's colors and Shape tool are
  picked the moment a finger touches them (`onPress`), not when it lifts, as picking changes
  nothing until a turn or a tap on a sticker. The turn buttons, the tabs, the turn amount and
  the swatches have no browser tap flash (`-webkit-tap-highlight-color`): they show their
  own state, and Safari's gray, drawn as the finger lifts, read as a second press. Other
  buttons keep it, as the only sign a tap registered.
- **No double tap to zoom:** every element has `touch-action: manipulation` (set on `*`, since
  a panel that scrolls starts its own count of what touches its contents allow), so rapid taps on
  a button never zoom the page (the owner's iPhone zoomed in while ▶₁ was tapped quickly); pinch
  zoom and scrolling stay. An element's own touch-action wins: the 3D view, the edge labels and
  the tabs keep `none`, as they handle every touch themselves.
- **State code** (a disclosure in Saved states): one single-line field, with Copy and Load
  beside the heading. It shows the current position's code as a read-out (no fill), drawn
  over the field at the size that fits it on one line, measured (13px at most, about 9.5px on an iPhone);
  tapping into it empties it for a code to be pasted or typed, and leaving it empty shows
  the code again. Typed text that isn't a code is outlined as an error and Load stays
  off. Copy copies the current position's code (putting it back in the field). If the
  position changes while typed text waits, the text is replaced by the new code, the field
  flashes and a message says so. Its ✕ puts the current code back.
- **Text fields** each have a ✕ at the right end while they hold text; it empties the field.
  Their text is 16px: iOS zooms the page into a focused field with smaller text.
- **Status chips**, in the playback row: the shape chip reads "Solved" for any solved
  puzzle. For an unsolved puzzle that changes shape it shows the name from the puzzle
  definition ("X shape" or "Cube shape"), green in shape and gray out of shape.
  The tooltip and `status.dataset.shape` distinguish the home orientation (`in`),
  the same shape tipped (`tipped`), and `out`. A fixed-shape puzzle such as the 3x3x3
  shows the chip only when solved. The X-Cube also has a 3 by 2 grid of one-letter
  chips for the outer turns (r l u / d f b), green when that turn can be made.
- **Shape tests and status line:** `PuzzleDef.shape` gives the shape name and test.
  The X-Cube compares occupied slots, the Axis Cube checks that every piece
  fits inside the solved shell, and the Twist Cube compares its outline with the solved one. The CLI status line reports the shape name,
  adds "(rotated)" when tipped, and uses "not" before the name when out of shape.
  The CLI's `encode` command reports whether the puzzle is in its home shape.
- The **view buttons** show Home and the selected puzzle's named presets
  (`PuzzleDef.views`). They rebuild when the puzzle changes and wrap on wide screens
  if the row fills.
  On phones Home stays beside the hold line and the face presets are reached through
  the edge labels.
- **Hold line:** under the view buttons, "Hold: white up, blue front, orange right": the
  landmark colors up, toward you and on your right as they are now (slice turns move the side
  centers). The puzzle definition supplies the directions, colors and views for its edge
  labels (`edgeLabels`). The Pyraminx's four labels open its face presets and use their
  names in the current hold.
  Tell the owner how to hold the puzzle from the Hold line.
  The Axis Cube names both colors of each center, as in "Hold: purple and white up,
  green and white front, green and purple right", and the Twist Cube those of its side centers. These names can wrap on narrow screens.
- **Notation help:** the Turn panel's ⓘ, beside its heading, opens a panel over the turn
  buttons with rows from the offered moves' names and descriptions (`notationHelp`). Moves
  of one kind with the same description share a row. The definition supplies the standards
  note, and the half-turn example appears when an offered move has order four.
- **Turn field:** in the Turn panel, under the turn buttons. Load adds the typed turns at
  the current step (replacing any after it) and empties the field, so the turn list is the
  one record of the turns. Edit puts the whole turn list in the field and Load reads Update:
  it replaces the list, keeping the position where the old and new lists agree; Cancel
  leaves the list as it was.
- **Algorithms list:** the Algorithms panel. Load makes an algorithm's position
  the start, with its turns loaded and unplayed; Save keeps the turn list with the
  current start position; ✕ deletes (after Delete or Keep). Kept like saved states: the shared
  database's `algorithms` collection (`name`, `alg`, `code` for the start position, `note`,
  `savedAt`, `source`), seeded by Claude from the known algorithms, or this device, where it
  starts as them. The known algorithms (`src/core/algorithms.ts`) are each checked from their
  position by `test/algorithms.test.ts` and described in `ALGORITHMS.md`.
- **Saved states:** stored in the artifact's shared database, collection `states`, with
  fields `name`, `code` (a state code), `note`, `savedAt`, `source` (`page` or `claude`).

The Pyraminx has Layers, Tips and Rotate turn-pad rows. A tip swipe can turn the tip or the side of another vertex cut that contains it.
