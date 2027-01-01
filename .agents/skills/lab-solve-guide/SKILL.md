---
name: lab-solve-guide
description: How the Lab's step guide and Lost? behave, with Start solving, Next step, the step list and turn list boxes, grays, paths and flying pieces, regrips, the big buttons, and Lost?'s questions, candidates and Back on track steps. Use before changing the Solve panel, the guide's drawing or src/core/lost.ts, or explaining a guide or Lost? behavior.
---

How the Lab's guide behaves, in the owner's and previous agents' terms. The solver behind it is the `solver` skill.

- **Step guide:** before **Start solving**, the Solve panel shows the questions supplied by
  the puzzle's method. The X-Cube asks for the **Order**. The 3x3x3 asks for the **First
  layer**, with **White** selected by default and **The color on top now** using the center
  facing up when the solve starts. The Axis Cube starts from the center on top and has
  no solve questions. The Lab keeps each puzzle's answers in the device's
  `localStorage`, using `xcube.guideMode` for the X-Cube and `xcube.solve.cube3.startFrom`
  for the 3x3x3. Debug info and the restart dump carry the answers and the original starting
  center of a layer solve. A copy without `solveAnswers` restores the solve with each
  question's default answer, including **White** for the 3x3x3's first layer.
  During a solve the questions are hidden. Select **Stop solving** to change an answer.
  The panel shows Next step, Step start and Show step, the step's line, and the
  **steps so far**, newest at the top, each with its turn count (tap one to go to its
  start, or its **Save…** to save it as an algorithm: that goes to the Algorithms panel with
  a suggested name, selected and focused, and its Save then saves the step's turns from
  where the step starts), under the counts ("3 / 17 steps, 18 / 183 total turns": the newest step's number of
  the steps the solver planned when it was loaded, and the turns so far of the turns those
  steps add up to; until the plan is done the totals read … and the counts say what is
  being planned, "Planning: Yellow core corners…", named by the last step planned, as the
  step's line reads "Step 2 of …"); the list is top-aligned, the newest step always at its top, and when a
  step is added the older ones slide down to make room; on phones the list scrolls between
  the step's line and Stop solving. Anything that
  sets a new start (Shuffle, Reset, Edit puzzle, a code, a saved position, an algorithm,
  clearing the turn list) asks "End the solve in progress?" first, and ends it; so does
  Stop solving itself (a play-tester tapped it by mistake and was thrown out of the solve),
  unless the solve is finished (below), when it ends without asking. In the
  playback strip, once a solve's turns have all played, ▶ gives way to a **Next step**
  button (two dots with an arrow from one to the other), which
  loads the next step; ▶ comes back with it. **Next
  step** asks the solver (`src/core/solve.ts`, the `solver` skill) for one step from
  the position shown, adds its turns at the current step, unplayed. The whole solve is
  planned at the first tap, a step at a time, in a Web Worker (`src/web/planner.ts`, the
  worker's script bundled into the page as a string; where no worker starts, on the page,
  a step per task), and a tap at a position the plan has loads its step at once; a tap
  anywhere else plans afresh from there (until the step loads, the button
  reads Working… and pulses, the line says "Working out the next step…", a second tap does
  nothing, and after 250 ms a message says so too; a turn made meanwhile drops it), and a line under the
  button gives "Step 2 of 9 —" (no "(done)" once played: the step list's ✓ says that; counted from when the guide was started; a step taken
  from anywhere but the end of the one before starts the count again), the stage and the goal,
  then on its own line "Turns:" with the turns as the solver writes them (`[setup: cycle]`; a named algorithm with its repeats grouped, as it is memorized: `R U' (R U)2 R U' R' U' R2`, `formatGrouped`). Until the step has
  been played through, its colors picture what its turns do (`stepColors`): the pieces it applies to that it moves or
  turns keep their colors (with the extension pieces moving with them as a unit), every other piece it moves or turns is
  darker gray (left for later steps), and every piece it leaves as it was is gray, even one it applies to that is not yet
  where it belongs (stickers and flat-view tiles; one gray for every color at each
  level, so a gray white can't be taken for a white). In a layer step that places edges or corners, the centers they are placed against keep their colors too, though they don't move: on the 3x3x3 the centers around their spots, whose colors they match; on the Axis Cube only the center the step's goal names, in the layer being solved (the side centers have nothing to do with the step, and colored, the owner took them for part of it). **Full color**, a small switch beside
  the counts and kept on the device, turns the grays off: every piece keeps its colors
  and its glow, for someone who wants to match the screen to the puzzle in hand
  rather than see what a step is for; the paths stay.
  **What the paths are for** (the owner's rule): a step's paths and flying pieces give a
  mental image of what the step does to the puzzle as a whole: "it cycles these three
  pieces like this", "it flips this piece around", "it makes a simple turn about this
  face". A clear, simple image is the goal. Keeping a path clear of other pieces helps
  that image, but it isn't the goal: where clearance and a simple image conflict, the simple
  image wins. So a piece one turn moves follows a plain circle about the turn's axis even
  where it passes behind other pieces. Don't add rules that make a path avoid pieces at
  the cost of that image (earlier sessions did, more than once, and the owner had to ask
  for the plain circle again each time).
  Before the step's first turn, **paths** in the 3D view
  show where each piece it moves will go and how it will be turned: a path follows one of
  the piece's stickers, in that sticker's color with a dark casing, leaving the sticker and
  coming onto the same piece face in its new pose within 45 degrees of that face's
  normal. Paths, flying pieces, grays and the probe use the sticker's face on the piece. A
  piece that ends up solved has a full path and a ring where its sticker lands;
  one only passing through has a dashed path. **Sticker or piece** (the owner's rule): a path
  follows a sticker where a sticker matters, and the piece where only its place does. Where
  the step names a color to follow, or the piece lands solved (one sticker's path and ring
  then fix the whole piece), it follows a sticker. A piece the step only moves aside or
  passes through (dashed, no color named) follows the piece instead (`pieceOutward`): a
  neutral dashed path from its outward point, where a line from its middle along the mean
  of its stickers' facings leaves it (an edge's ridge between its stickers, a corner's tip),
  with no end mark. Drawn in one of its sticker colors, it said that sticker mattered, and
  which sticker it took changed with as little as the circle's lift (the owner saw an
  Axis Cube edge's path go purple, yellow, purple as the lift slid). In a shape or core step, which solves no
  piece, each piece it applies to that moves or turns has a plain path (no ring), read
  from where it ends. Shape and core steps have only inner turns, which carry each core
  corner, single edge and double edge rigidly with the extension pieces against it (two,
  one and two; `attached`), so each moves as a unit: those pieces keep their colors and
  fly with it. A corner's or single edge's path may follow any sticker of its unit, its
  own or one of the extension pieces' against it (where the step names a color to follow,
  as a white layer step does, only a sticker of that color, if the unit shows one), so a
  top-layer edge whose own sticker faces into a notch can follow the sticker on top of the
  extension above it, straight up and over (the owner's idea). A core double edge
  has no sticker and is never seen, so its unit's path follows a sticker of one of the
  others, by the same rule, in that sticker's color: the only gray arrows are a parity
  step's. A piece that stays in its spot and only turns
  gets no path, which would show a move that isn't there (`twistPath`): a hairline stem
  runs straight out of its outermost corner or edge along the axis it turns about (always
  clear: nothing is beyond it), and on the stem's end a white disc, outlined dark, has the
  share of a whole turn it turns filled in the page's highlight blue, with a blue arrow
  just outside the rim from one end of that share to the other, the way it turns (a half
  turn the way the step's turn makes it, `U2` as `U` twice, as the arcs do). Its
  flying piece (with its unit) rises along the stem to just past the disc, turns there
  the same way the disc shows, and drops back in, each of the three eased at both ends.
  A path goes
  around the puzzle's piece shapes (`route`). A piece whose move through the step is one quarter or half
  turn about the x, y or z axis (however many turns the step makes) has its path along
  that turn instead, as a hand turning its layer moves it: an arc about the axis, in its
  layer. The arc is a plain circle about the axis, whatever is around it (the
  owner's "think of their movement like this"): it leaves the sticker square to the turn's
  axis (`circleLift`; a tipped Axis Cube sticker's own facing bent it toward the next
  layer first, which the owner saw as no plain circle), so the whole circle stays in one
  plane across the axis, in its layer, and it rounds
  into the circle along a quarter circle as wide as its lift (0.4 of a piece; lower, a
  long path's bend jumped more than 50 degrees between one stride of its flying piece and
  the next), and comes onto the new face the same way; where it passes behind pieces it
  is drawn faintly (`singleTurnSpins` finds these moves). A half turn goes the way the step's
  first turn that moves the piece goes (in `D F U2`, a top piece goes the way `U2` turns,
  not `D`). Its flying piece
  turns only the way the layer turns, never back (a sticker tipped toward the axis, as the
  Axis Cube's are, first moves back around it as it rises). Any other path starts as an arc well outside the
  puzzle (the short way around; for opposite sides, also by way of each of the six
  directions) and is pulled tight like an elastic band: each point moves toward the
  middle of its neighbors and back out of whatever it is pulled into, keeping a margin
  from every piece, so the path is straight where nothing is near and rounded where it
  bends around a piece. Near its ends it stays inside a 45 degree cone around straight
  out of the sticker and straight onto the new face. It is then let spring like a stiff rod, which spreads each bend
  over about a piece's width and keeps it convex (away from its ends it never bows in
  toward the puzzle). No sticker is ever covered, so the start is clear; the spot the
  new face looks into may be filled until the step takes that piece away, so that one
  piece doesn't count (the path is drawn faintly through it). Of the routes, the one
  costing least is taken: the length of it inside the puzzle costs most, then its length,
  how much it turns, and how far it leaves the room the 3D view shows (a sphere around
  the puzzle, whatever the view's angle). Paths stay attached to their stickers when
  zoomed and portions outside the canvas are clipped. A route may leave that room by up to 0.4 of a
  piece, to round a piece near the edge of the view without a tight bend. A flying copy moves by distance along its path, so
  its speed is even (eased at the ends). It turns the way its path goes: the followed
  sticker faces out of its face at the start, away from the puzzle's center along the
  way (leaning out only within the plane of its turn, so whatever faces along the turn's
  axis keeps facing that way), and out of its new face at the end (a sticker facing the same way at both ends
  keeps facing that way), and any spin about that sticker still needed
  is spread evenly along the path. A copy on a path along one turn of its layer instead
  turns by that turn, as far around the axis as the path has gone (`spinTurns`): spread as
  a spin, a half turn with the followed sticker facing along the axis went whichever way
  was nearer, and the owner saw a copy spin against its path. The sticker
  followed is the one whose route costs least, so a hop to a neighboring spot stays a
  short hop and the sticker facing the way the piece goes is preferred to one whose
  path would turn back on itself; one on the faces the Home view shows is favored a little. Each loop:
  a full-size copy of each piece (a **flying piece**, made like the
  puzzle's own: the same rounded plastic and stickers, lit by the same room and key light,
  casting and taking shadows, its pieces hiding each other as solid ones do) flies along its path, turning as the piece will turn (it leaves showing its
  stickers as they are and arrives showing them as they will be), and after a short gap
  the loop starts again; none of this moves
  where the device asks for reduced motion. The loop shows the step's result on the
  puzzle itself (**landing in place**, `LANDED_LOOP`, the owner's choice): each copy lands in
  its spot, the piece there having faded out while the copies were still in flight (from
  0.4 of the way until the last 450 ms; whatever moves that piece: only in a cycle has it
  already left); the result holds a moment, then the puzzle fades back to where the step starts.
  A fading piece is drawn by a stand-in, a full-size copy of it as drawn, while the piece
  itself is left out of the 3D view (`landingFades`); the flat view keeps it. A piece that
  turns in place lands in its own spot. Each copy is full size the whole way (the owner's
  choice; small copies growing as they landed were tried first): at the start of each loop the pieces
  it moves are taken away at once and the copy is there in their place, its middle kept
  where the followed sticker's path puts it, corrected evenly along the way so it starts
  and ends exactly in its spots; a piece one turn moves instead turns with its layer as one
  rigid piece, lifted off as its path is, so its middle goes around a plain circle
  (following the sticker, a tipped Axis Cube sticker's lift moved the middle off it).
  **The path runs inside the flying piece** (`GUIDE_PATHS.arrowDepth`, 0.2; a piece rises `circleLift`, 0.4, on its plain circle): run along its outer face, a
  path read as drawn over the piece whatever the lift, and the owner found the two hard to
  place in depth. On a circle the piece rises the depth more than its path (each point keeps
  `lift` for the path and `copyLift` for the piece; a path lowered instead rose too little
  to round into its circle); on any other path the piece rides the depth farther out than its sticker's path, along that
  sticker's facing, easing in and out over the first and last fifth of the way, so both
  start and end exactly on the sticker as before. Where the piece is in front of the path,
  the path is drawn faintly. A landed copy is a flying piece, not a piece of
  the puzzle: it keeps its colors whatever the step's grays, and has no glow. Only the pieces the step applies to have
  glow. The ⓘ beside the 3D view explains how to read the paths.
  Where the puzzle is in the way, a path and its flying copy are drawn faintly (a second
  drawing that passes only behind what is already drawn, without the path's dark
  casing), so a path on the far side can't be taken for one on the near side. A path is
  drawn after the flying copies, so it is faint where a copy is in front of it too.
  **Show** turns the 3D view to where the paths begin and end (as the editor's Show
  does for a problem). A parity step, which turns whole layers, has one neutral arrow for each turn instead:
  an arc around the outside of the layer, where a finger would swipe to turn it, as far
  around as the turn goes (`layerArrow`). **Order** switches between the solver's modes, "Corners,
  then edges" and "Top to bottom", and is kept on the device. A hold step and a regrip step
  gray nothing and have nothing for Show to show: they only turn the whole puzzle, by the
  center colors. The guide calls both **Regrip**; a hold step names the center that is up
  now ("now blue is up"). A regrip step may flip the puzzle over (`x2`); the Hold line then
  says yellow is up. Stages are named by color, not place ("Yellow core edges", "White
  corners"), since the puzzle may be held either way up.
  **A finished solve** (`solveFinished`: its turns have all played and left the puzzle solved
  and held as the solver wants it) says so: a green card in the Solve panel, in the place of
  the step's line and Stop solving, reads "Solved! 14 steps, 108 turns, 6 min 20 s" (the time
  from the first Next step to the last turn, kept in debug info as `solveStartedAt`; left out
  for a solve restored from before it was kept; the steps and turns are the solve's own, from where its first step starts, `solveFrom`, since Done leaves an earlier solve's steps in the turn list) with one button, **Done**, which ends the
  solve as Stop solving does. The solve stays until then, so its steps can be gone back
  through: a turn back takes the card away and the turn made again brings it back, with the
  same numbers. The big button reads **✓ Solved**, in green, and a tap on it shows the Solve
  panel. Once a solve, as its last turn lands, the whole puzzle makes one slow turn about the
  screen's vertical axis (3.2 s, `celebrate`) under a burst of confetti in the puzzle's own
  colors, on a canvas of its own over the page that takes no taps; neither plays where the
  device asks for reduced motion (the owner: something should happen when a solve is done,
  rather than a grayed Next step and an "End the solve?" question for whatever came next).
  **Big buttons:** during a solve a row of them sits under the playback strip
  (`updateSolveBar`), for following a step a turn at a time on a puzzle in hand: ◀₁ backs
  up one turn, and the wide one makes the next turn, written large on it ("▶₁ R'"), and
  waits, so a puzzle that jams never falls behind (play-testers fell behind a step playing
  on its own, not having found ▶₁). While turns play it reads Pause (as a tap on the 3D view
  does) and while paused Go on; once the turns have all played it loads the next step, or reads Solved once there is none.
  Held while it would make the next turn (as long as a turn button takes to flip, `LONG_PRESS_MS`),
  it flips to **Play step**, darker as a key held down, and a release over it plays the rest of the
  step's turns at once (`bindBigNext`; the owner's wish, for a step one wants to see whole, on a phone
  above all); sliding off first does nothing. Hidden outside a solve, during Lost? and while editing. On a wide screen (an iPad) they
  sit straight under the 3D view, as wide as it, and larger (`placeSolveBar`): as near the
  puzzle as they can be without covering it (over the view they would hide the step's paths).
  Each step the guide has loaded stays in the turn list in a rounded box behind a tag
  ("3. Corners"), the shown step's box outlined, a cycle step's setup turns underlined, their
  undoing underlined in italics, and a regrip ringed (the solver's `parts`); tapping a tag, or **Step start**, shows
  that step again at the position it begins from. At the step's start that button reads
  **Play step** and plays the step's turns (only its own, if later steps follow).
  **Stop** drops the step, its grays and its line and leaves
  the turn list alone; Next step starts again from the position shown. Playing the step returns the colors and the line reads "(done)". Any change that
  takes the step's turns out of the turn list (a turn by hand, Clear, Edit) drops the step,
  its grays and its line; so does Edit puzzle. Going to another panel keeps the step. With
  no step, the line says what Next step does (drawn by CSS, so it isn't in the line's text).
- **Lost?** (`#lost`, the fourth button of the Solve panel's row during a solve) helps
  someone following a step on any puzzle whose puzzle no longer matches the screen
  (a play-tester read a turn's ' wrong and couldn't get back). It asks about their puzzle
  instead of having them repaint it (`src/core/lost.ts`). It first asks which turn of the
  step shown (or the newest step) they made last, one button a turn, the last one
  highlighted (not asked for a step of one turn), and **I don't know** under them, which
  takes any turn of the step as the last (sampled: found every time, 6.5 questions on
  average and 10 at most against 5.3 and 9 with the turn named, 12 cases; about 0.25 s to
  build). The person may misremember it, so the
  candidates (`endCandidates`) are what one slip in the turns up to that one, or up to a
  turn or two either side of it, gives, and no slip up to any turn of the step; the slip
  anywhere in the step and in every step back to back before it, as far back as the solve
  goes: a turn made by another amount, left out, made twice,
  as the other layer's turn (r for R, and the reverse), or as another face's inner turn by
  the same amount (L for R). The moves in the definition determine which slips are possible.
  On the Axis Cube this includes a turn on another face and has no outer-layer replacement.
  A refused turn is left out, as the person couldn't make it either. No slip at all is a
  candidate too, and candidates that look alike are one. Sampled with slips 1 to 5 turns before the last, over 6 to 12 steps, the
  right one is found every time in 5.2 questions on average and 6 at most (12 cases),
  besides the centers; 941 candidates for 20 steps take under 0.1 s. With the last turn
  really up to two either side of the one named, 5.3 on average and 9 at most (12 cases);
  a slip's words then also say which turn was made last. It asks which landmark is on top
  and which faces the person, using the names from the Hold line, and rotates every
  candidate and the puzzle shown to match. The definition's `landmarkNoun` supplies the
  name in the grip, sticker and picture questions. The Axis Cube names both
  colors of each center. After both names, it asks how the top center sits and then
  how the front center sits, showing each visibly distinct legal orientation in color.
  These choices come from the puzzle's own center appearances, so Lost? also works when
  Edit puzzle is unavailable. A center whose turns all look the same (the Twist Cube's
  white and yellow centers) needs no orientation question. Each answer narrows the
  candidates and colors that center on the puzzle in the selected orientation.
  Earlier saved interviews replay with their original questions.
  Then it asks, one at a time, the question whose answers split the candidates left most evenly (then the spot easiest to
  look at: top, front and right before bottom and back), each saying where to look on the
  puzzle as the person holds it, by the side and its center, with no colon. A side is one
  of the puzzle's own (its landmark directions: a cube's six, the Pyraminx's four faces), and
  its words say where it is as held (`heldSide`: the Pyraminx held yellow bottom, green front
  has its other two faces to the right and the left), never the nearest cube direction, which
  ties three ways for a Pyraminx face (`lostQuestionWords`:
  "Look at your puzzle, not the screen. Over on the right side, the one with a red center,
  what color is the sticker shown in the ring?"; the centers' colors are the same in every
  candidate held that way; a play-tester lost track of which way was up as the view turned
  to each spot, so the view also turns there as slowly as the slowest turn,
  `LOST_VIEW_MS_PER_QUARTER`, 1600 ms a quarter turn): the color in a ring on one face
  (answers: the colors some candidate shows there, "No sticker", **No piece here** where
  the spot can be empty, which is an extension spot and never a core one (`canBeEmpty`),
  and **None of these**). The question names a spot and the piece's face in that spot.
  Its held normal matches the corresponding face across candidate positions. For a tilted
  sticker, the nearest mechanism axis supplies the ease cost. Equal components use
  direction order (right, left, up, down, front, back). The Axis Cube's questions tell
  where the ring or halo sits relative to the closest visible center still shown in color,
  for example below the blue and yellow center. If the view has no colored center, the
  ring or halo alone points to the piece. The words follow the view when it
  settles after a drag or a view change. The ring
  fits the sticker's polygon. If another piece hides the sticker in the first view,
  Lost? uses the placement editor's visibility check to find a clearer angle.
  A sticker is tilted when it points between the puzzle's sides (the Axis Cube's), not out
  of one, so no Pyraminx sticker is. If candidates show different shapes at a tilted sticker's spot, Lost? compares the
  whole piece there, even when a face points the same way in those shapes. The halo
  marks the piece, and the pictures follow the view, like the placement editor's
  thumbnails. When the marked piece is a center, the question names its two colors,
  the halo carries two color swatches while the orientation is unclear, and each picture
  shows its stickers in color. The center itself gains both colors once its shape answer
  establishes its orientation.
  **Neither one** is offered with two choices on tilted faces or in shape questions.
  A tilted sticker's color question also offers **Different shape**. It shows the
  candidate shapes for that spot, or offers **Edit puzzle** if every candidate shows
  the same shape. Older saved answers replay with the question rules that recorded them
  and use the new answer option for the question still waiting. Every Axis Cube spot
  holds a piece, so **No piece here** and questions about empty spots are only offered
  where the definition supplies extension spots.
  "Is there a piece here?" marks an extension spot with the halo's outline around the
  piece there or around a glass box in the spot when it is empty (the Shape tool's,
  1.4 times as large, `LOST_GHOST_SCALE`), hidden where the puzzle is in front of it (a box
  drawn over everything confused a play-tester where it marked a piece already there). Meanwhile
  the puzzle shown starts where the step should leave it, all gray (matte, as the step guide's
  grays are: the stickers' film made a gray seen face-on look white; so it can't be read for
  theirs) except what the person has told: the two centers in the colors named, and each
  sticker answered in its color, keyed by piece and face so it keeps its color as the view
  turns (`lostKnown`). **Undo** goes back one answer in the interview, restoring
  its question, candidates, colors and view. It also works from an interview restored
  from debug info. After the front center's orientation is known, nearby questions win
  when they leave at most a tenth of the candidates more than the best split would.
  Distance counts both the spot and how far around the puzzle the person must look.
  The turn list, the tabs, and the other panels' controls are set aside. On wide
  screens the disclosure headings still collapse those panels. Swipes on the puzzle
  tumble the view instead of turning. Sampled over 476 steps (two steps' slips), the
  right position is found every time, after 3.3 questions about spots on average and 6
  at most, besides the two about centers. In the shared unit samples, the Axis Cube found
  every position. Spot questions averaged 3.3 and reached 6 in 36 two-step interviews.
  They averaged 4.5 and reached 5 in 12 interviews over 6 to 12 steps, and averaged 5.0
  and reached 7 in 12 interviews with the last turn misremembered. Found, it shows that
  position in full color,
  says what the slip was ("Turn 4 of step 5, R', was made as R.") and asks whether their
  puzzle looks like this. **Yes**: the turn list takes the turns they made (and the
  regrip to how they hold it), then a **Back on track** step (stage `recover`, numbered
  as the step it goes back to, graying nothing, with no paths) that undoes them, back to
  where the step the slip was in began; Next step after it gives that step again with
  the same number. When there is nothing to undo (a step's only turn left out), no step
  is loaded: the message says so, and Next step gives the step again (an empty step in the
  turn list froze the page). With no slip, nothing is undone: held as the screen is, the turn list
  stays and the position goes to the turn they made last ("Your puzzle is where turn 6
  of step 10 leaves it"). **No**, No piece here or None of these:
  it **gives up** and says so, in the first person, as Lost? speaks to the person ("I can't
  find how your puzzle got this way", why, and what to do), with **Edit puzzle** (not "color": the editor changes the shape too), which opens Edit
  puzzle, starting from the position found nearest, while the solve stays (no "End the
  solve?"; `lostEdit`). There Done reads **Continue search** and Cancel **Cancel edit**; Continue search looks
  again from the puzzle edited, now known exactly, with every last turn from six before
  the one named to the end of the turns: a way Lost? knows that gives it loads
  the Back on track step as Yes does; with none, the message says so and the solve starts
  again from it. **Cancel** there, as in the interview, puts the turn list, the steps and
  the shown step back as they were. Each candidate's answers come from the model, so None
  of these means a slip it doesn't list (two slips, for one). Starting Lost? drops a
  question still waiting ("End the solve in progress?"), and Edit puzzle ends an
  interview: answered under one, it left the editor gray.
  **Two stacked mistakes:** asked from a Back on track step (a slip, then another while
  putting it right), the candidates also take two slips in that step's last 14 turns up to
  the one named (`twoSlipCandidates`, `LOST_TWO_SLIP_TURNS`; about 1,700 candidates, 0.1 s;
  sampled, found every time in 7.1 questions on average and 9 at most, 12 cases), or with
  **I don't know**, up to each turn of that step as the one they stopped at, both slips
  within the 6 turns before it (`LOST_TWO_SLIP_UNKNOWN`; a 29-turn step gives about 9,500
  candidates in 0.4 s, where 14 turns gave 44,000 in 2.2 s), and the
  words name both ("Two turns went another way: turn 26 of step 1, F', was made as F, and
  turn 28, R', was left out."). Continue search, knowing the puzzle exactly, tries two slips
  anywhere in the step asked from, stopping after any of its turns, once one slip finds
  nothing: it stops at the first that looks like the puzzle edited, held any way
  (`twoSlips`, `findAsHeld`, which compares the colors facing away on the extension spots
  before the whole look when the definition supplies extension spots; otherwise it
  compares the whole look). In the sampled Axis Cube Back on track steps, 12 interviews
  found every position after 6.3 spot questions on average and 7 at most. Starting a
  search, changing the last turn, matching the hold, continuing from the editor, and
  replaying a saved interview let a frame paint before the search. **Looking for your puzzle…** appears after
  250 ms if the search is still running. Elsewhere the interview takes one mistake,
  which keeps it short.

The Twist Cube has the shared layer guide and Lost?. It begins with white, follows
what can be seen on the curved stickers, and gives no step just to turn a white or
yellow center or flip a side edge unseen. A side center is named by both of its
colors. `test/lost.test.ts` includes the Twist Cube in the shared interviews that
find a slip and give Back on track turns.

The Pyraminx has a step guide (`solve-pyraminx.ts`) and Lost?. A face's color is the one its center
pieces lack, so it shows on no piece until the centers are solved, and the person can't
tell their hold by color (`holdByCenters` is false where `landmarkNoun` is "face"). Lost?
asks only whether a vertex or a face is on top, held with a face toward you
(`TurnedOver.lostQuestion`, phase "orient"), then holds every candidate each of the 12
ways the puzzle's symmetries allow, turned over as told (`heldAs`, `everyHold`), and its
sticker questions tell the hold apart along with the slip. They name a face only by where
it is ("On the face toward you, what color is the sticker shown in the ring?",
`LOST_FACE_PLACES`). Since nothing on the puzzle tells which face a question means but
where it is as held, the questions about the face toward the person or the one on top come
first (`inHeldView`), asked with the puzzle shown as held, the same view each time, and the
view turns only once none of those tells the candidates apart: about 1 question in 15, where
asking wherever splits best had half of them out of view, for 0.2 more questions a solve
step on average and 11 at most with two stacked mistakes (9 before). Until it shows the
puzzle found, the hold line is hidden and the vertex and face pills show no colors
(`lostHidesColors`): they would be the colors of Lost?'s best guess, which may not be the
person's puzzle or not held their way. Every turn Lost? writes (the last-turn choices, the
slip, Back on track) is named as the puzzle was held then, vertex up or down, following each
`z2` and a slipped one (`overBefore`). The answer to the first question sets the hold the Lab shows (the
candidate's grip ends with `z2` where needed), so a person who forgot to turn the puzzle
over, or turned it when they shouldn't have, is found too. Over the simulated interviews,
after that one question: 4.3 sticker questions on average over two steps (6 at most), 5.5
over the whole solve (7), 5.8 with the last turn misremembered (7), 7.8 with two stacked
mistakes (9); asking two tips' colors first would have fixed the hold in two questions,
leaving the 2.8, 3.8, 4.2 and 6.4 that a known hold needs, a third to a half question more
in all. The ring fits each sticker by its outline and the view keeps the puzzle up as held,
since no Pyraminx sticker points along a cube direction
(`isOffGridQuestion`, `lookFromHeld`). Its guide
follows the owner's order: the tips, then the centers, in whatever hold the person has
(a tip step keeps its center in color; a center step, the other three centers and their
tips, which it is matched to, since the edges are still scrambled);
then a regrip that turns the puzzle over, point down (`z2`), so yellow is on top for its
three edges; then one turning it back, point up, for the last three edges, as the
last-layer algorithms are taught. Its steps and turn lists name turns as held then
(point down, the bottom point is D, `PuzzleDef.turnedOver`), and the view turns over
with the puzzle.
