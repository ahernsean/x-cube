---
name: lab-editor
description: How Edit puzzle works, with painting colors, the X-Cube's Shape tool, the Axis Cube's piece placements, problems, hints, halos, rings, Show and the arrow, and what Valid means. Use before changing the editor (src/core/edit*.ts or its Lab code) or explaining an editor message.
---

How the Lab's editor behaves, in the owner's and previous agents' terms.

- **Editing the puzzle.** **Edit puzzle** in the Start panel uses a six-color palette on
  the X-Cube and 3x3x3. The editor engine matches colors to pieces by kind, reports
  problems, and offers correction hints. The Axis Cube offers a choice of pieces and
  orientations for each spot. The Lab shares the problem line, halos, rings for circled
  stickers, and Show control. Each puzzle supplies its editor rules. The X-Cube also
  offers a **Shape** tool, so the shape and sticker colors can be set in either order.
  Drags tumble the view, and the turn controls are set aside.
  - **Axis Cube placements.** Edit opens from the position shown, with every piece gray.
    Follow the cuts on the puzzle in hand, tap the corresponding spot, then choose the
    piece as it sits there. The 24 possible choices for a spot use real piece geometry,
    and their thumbnails follow the view as it tumbles. A choice redraws the spot in
    color. A gray piece is only a reference, so it takes none of the choices away.
    **Show used pieces** offers pieces confirmed elsewhere in their own labeled group,
    so a person can enter and correct a duplicate. **Next spot** offers unmatched
    centers first. Within the remaining spots it starts with the nearest one already
    in view, or favors a short rotation that keeps the last matched piece visible.
    It uses 750 ms per quarter rotation and respects reduced motion. The axis pills
    and Hold line name confirmed centers. Unmatched axes have neutral pills that
    still turn the view. Edit switches **Glow** off temporarily. The Display switch
    can turn it on for confirmed pieces, and Done and Cancel restore the person's
    saved setting. Gray pieces have no glow.
    Piece names use the colors and where the piece sits in the mechanism (center, edge,
    or corner). A single sticker adds its shape, as in “the blue trapezoid edge” or
    “the blue triangle corner.” Two matched spots with the same piece are marked as
    soon as both are matched. Missing pieces are named once all spots are matched.
    The editor then checks the center arrangement, corner twist, edge flip, swap
    parity, and center rotation. Done takes the exact A2 position. Debug info and the
    restart dump keep every confirmed choice, using A1 for a complete set of pieces
    that turns cannot reach. Edit puzzle from **Lost?** starts placements from the nearest
    candidate. **Continue search** uses the completed placements and their orientations.
  - **Shape tool:** a tap changes only what it taps (`draftTap`), as the owner thinks of
    a stack of pieces rather than of the rules behind it: an extension piece goes away,
    and an empty spot gets a piece. Every empty spot next to the core is marked while
    Shape is selected: small gray glass boxes with white edges, unlit, so they show over
    white, over black and in shadow. While the halo marks some of them, the others are
    drawn fainter (`GHOST_DIM`), so the marked ones stand out; they can still be tapped. Nothing turns or swings: a tap only takes an
    extension piece away or puts one in.
  - **A wrong shape for a while:** as paint may be wrong, so may the shape. The line names
    what keeps it from being one the puzzle can have ("This core corner has only one
    extension, but it has to have two" or "has no extensions", "This core corner has three
    extensions, but it can have only two", "This core edge has no extensions, but it has to
    have one or two": one problem for each core piece, since each is fixed on its own; "Only three core edges have
    two extensions, but there must be four", "Five ... but there can be only four",
    "Only three centers have an extension center", "The two centers without an extension
    center must be opposite each other"). Each says what to tap (`shapeTaps`, `shapeHint`):
    the nearest shape the puzzle can have, by fewest taps, with the core corners' twists
    adding up to whole turns (so of a corner's two bare spots, the one that keeps them whole
    is the one to fill), and of the spots some such fewest taps change, those on the core
    pieces the problem names (or of its kind, when it names none), taking one away before
    putting one in, the halo on the core piece the problem names as well as on what the
    hint names ("this" always points at something marked; `WORDING.md`). A problem about one core
    corner or edge is fixed on that piece and nowhere else, so its hint says what to do
    plainly, with "probably" only for which of its spots, and only when the halo marks
    fewer than all the spots that could be ("Add an extension to this corner, probably
    here", "Remove an extension from this corner, probably the circled one": a corner with three
    extensions is hidden on every side, so its halo is on all three, and the one meant is
    circled as a whole piece, a ring standing at its middle, turned to the viewer, as big as
    the largest circle around its middle inside its outline on screen (`insetRadius`; the flat
    view rings each face of it that shows), "Add an extension to
    this edge in one of these spots", "Add two extensions to this corner, probably in these
    spots"); the count
    problems, where which piece to change is a guess, say "This extension should probably
    be removed" (the halo on it), "An
    extension should probably be added here" (the halo on the Shape tool's glass box in the
    empty spot, the control a tap fills it with; with another tool picked, the hint draws
    that one box itself, the same size: `hintGhosts`, `ghostBox`; the arrow, Show and the
    view's checks take the box for what is in that spot), or "One of these extensions ..." / "in
    one of these spots" when the taps tie; a core corner with none must get two ("Add two
    extensions to this corner"). With a
    color picked, a tap on what the hint says to tap (`Problem.taps`: a glass box, or an
    extension to take away) colors nothing: "To add or remove an extension, pick Shape
    first", and the Shape button pulses until Shape is picked or for 8 seconds (`shapeFirst`,
    `SHAPE_FLASH_MS`; a play-tester missed a one-second flash while reading the message). A halo marks a piece or a spot for one (3D); a
    ring marks a sticker (2D), so shape hints have no rings. In the shape messages an
    extension piece is "an extension", as in "This core corner has only one extension". One tap at a time; the next problem goes on from there. Over 200 simulated
    edits of 2 to 6 random taps followed hint by hint, every one reached a valid shape in at
    most 6 taps (49 before), never back to a shape seen before (240 times before), and "needs
    to be rotated" came up 12 times (171). A piece put in is a blank body meanwhile (drawn
    in the flat view too, with its stickers, as is every dashed outline). Once
    the shape is one the puzzle can have, real pieces take the blanks' places at once.
    The core corners' twists can still be wrong, as no turns leave them: "The core corners
    can't all be oriented as they are now. One of them needs to be rotated" (no halo: any
    of them may be the one).
  - **Paint stays on its spot**, not on a piece: what a tap turns (a core piece with
    the extension pieces on it) loses its paint. A piece that only comes or goes changes only its own spot
    and the faces it covers or bares: one put in takes, on each of its faces, the color of
    the face it covers behind it, seen from that side (a neighbor's), and one taken away
    leaves each of its colors on the face it bares behind it (`repaint`); a face with
    nothing behind it starts unpainted. Not between its face away from the core and the
    core piece's face behind it: the core's sticker there is white or yellow, which an
    extension piece never shows facing out, and its own is a side color, which a core
    piece never shows. Each keeps its own color, unseen while covered or empty, so a
    core face bared again shows the color it had, and a piece put back the color it had
    (the owner's choice, after the white and yellow carried out made a play-tester's edit
    unfixable). A sticker not painted yet (`UNPAINTED`) fits any color
    and is drawn as a dashed outline on the plastic, with no glow; the line counts
    them ("6 stickers have no color yet", with a halo on their pieces), and Done waits
    for them. Where a piece's stickers are follows from the shape around it alone
    (`draftColors`), so a sticker can be painted while the shape is still wrong. A core
    piece with more bare faces than its one sticker (a corner with one extension) has its
    sticker on the face the shape hint leaves bare, not one the hint's glass box covers
    (`hintedSpots`; it was drawn where the piece had it before the edit, under the box, and
    the owner couldn't color the face it would end up on); a tap with a color on one of its
    plastic bare faces moves the sticker there and colors it (`stickerChoice`,
    `Draft.faces`, kept in debug info). Until
    every center is painted, the center arrangement isn't checked.
  - **Painting:** pick a color, then tap stickers; a tap on a sticker that already shows the
    picked color clears it (no color yet). A painted sticker's glow takes the
    paint too. Each paint is refit to pieces
  (`fitColors` in `src/core/edit.ts`), and a line says "Valid", or "Not valid:" with what's
  wrong: no piece of that kind can have a color ("An X-face corner must be ...", or, on a
  piece with one sticker, about that sticker, circled, which Show turns to: "This core
  corner's sticker must be white or yellow, never blue"; a play-tester expected the
  sticker meant to be circled), two stickers of one color or opposite colors, a corner's colors going around it
  in mirrored order ("No piece has white, green, and red arranged this way", followed, where
  the counts can't say, by the trades of two of its stickers that make a real piece,
  `swapHint`: "Its white and red stickers should probably trade places"), more spots of a kind showing some colors than the puzzle has pieces for ("Three extension edges are green and orange, but there can be only two like that"; found among the spots whose stickers all have a color, since a spot still being colored fits many pieces and a group that takes one in can spread over most of a kind: a play-tester saw 13 X-face corners haloed, where two unfinished corners each needed the last red, white, and blue one; the halo marks every competing spot), or an outer
  piece turned against the X-Cube's outward-color rule (a sign of a sticker painted wrong; the
  physical cube can't do that). Outward-rule problems name only what the owner can check on
  the cube: "This piece's white sticker has the wrong color", or "This piece's circled
  white sticker ..." where another of its stickers is white too, always circled then (no
  extension piece's outward sticker is white or yellow; that needs no counting and says
  for certain which sticker is wrong, so it is told first, before any other problem, and
  other problems on that piece wait for it: a play-tester recolored the other sticker of
  an edge with yellow facing down through all six colors, told each time about the pair or
  a count; where the counts can't say what it should be, the hint names the side colors
  some piece could show there beside its other stickers, "Its yellow sticker must be
  green, blue, red, or orange" when that is all of them (`sideHint`); where none fits beside
  them, the white or yellow belongs on another side, and the hint offers the trades that make
  a real piece ("Its yellow and orange stickers should probably trade places. Or its yellow
  and blue stickers should", `swapHint`; a play-tester tried every color on the sticker), and
  where no trade fits either, another sticker is certainly wrong too, and the problem names
  the ones some fix recolors ("This piece's yellow sticker has the wrong color, and so does
  either its orange or blue sticker", `twoHint`; a sentence naming no sticker was no help,
  and spelling out each fix's colors, four sentences, was overwhelming); and circles the
  sticker, which Show turns to: the halo outlines the whole piece, and a play-tester
  saw only its uncolored other sticker), "No piece has green and red
  arranged this way. One of its stickers has the wrong color", or "Two X-face corners
  look the same, but the puzzle has only one like that. One of them has a sticker with the
  wrong color"; none of them says "outward" or which color points out, which the owner
  can't act on. Every problem that colors cause also says, where counting can tell, what a wrong spot should probably be (`missingColors`): once every sticker on the pieces of that kind has a color, the colors they show, piece by piece, must be exactly the puzzle's pieces of that kind, so a piece no spot shows is what a wrong one should be. The hint says which stickers to recolor to make a spot one of those pieces, turned as the puzzle's rules allow (`fitAt`). Every spot of the kind must be a different piece of the kind, so the likeliest fixes are those that recolor the fewest stickers over all those spots together (two stickers trading places counts as one change), found as a least-cost assignment of spots to pieces (`assignCost`); a fix for the problem's spot is offered only if some such assignment uses it, so one that suits the spot alone but leaves another spot without the piece it needs is not: "Its red sticker should probably be orange", "Its blue and orange stickers should probably trade places", "Its white sticker should probably be yellow, and the green sticker should be blue". Of several such fixes, only those after which turns can reach a position showing the colors are offered, when some are (`missingColors`' `reaches`): a Pyraminx edge's two red stickers looked alike to the counts, and recoloring the wrong one led to a flipped-edge problem; so the hint is sure of the sticker, and circles it. Options for one sticker merge ("should maybe be white or yellow"); other options get a sentence each, starting "Or". The halo marks only the spots the hint's options are for (`Hint.slots`): a fix that works on one look-alike spot may not on another, and a play-tester sim that picked any haloed spot went in circles. With one such spot it is "Its ..."; with several, "On one of these, ..." or, where they differ, "On the one that is blue and red, ...". Stickers of one color can't be told apart by color, so when the hint is sure which one it means it is "its circled yellow sticker", and the Lab circles that sticker as Lost? marks the sticker it asks about: a ring in the halo's purple with a dark casing (white was a color the puzzle has), drawn over everything, in the 3D view only while the sticker faces the viewer (so it never shows through the puzzle) and on its face in the flat view (`Problem.marks`, `markRing`); else "one of its yellow stickers" (or "its yellow stickers should be white and blue, one each"). A piece with one sticker (a core piece or a center) gets its color named, plainly when the counts leave one ("This sticker should be white", "One of these should be green"), and no hint when they leave every color its kind can have, which the problem already says ("must be white or yellow"). With nothing missing, a spot's own colors are right and only a swap is offered. A hint stays short: at most two stickers to recolor, and at most two ways, or three when each recolors one sticker (`HINT_STICKERS`, `HINT_OPTIONS`, `HINT_ONE_STICKER_OPTIONS`); a fix past that is more a guess than help, and the problem goes without one. Centers count by kind, each color on exactly one center: of the colors the spot's kind can have (white or yellow on a core center, a side color on an extension center), the ones no center of that kind shows, narrowed, when one center is wrong, to the one opposite the color across from a haloed center; when several are, each needs a different one, so all are named ("Three of these should be green, blue, and orange, one each") if the counts leave exactly that many ("This core center's sticker must be white or yellow, never red. This sticker should be yellow"; a play-tester was once told blue, a color only an extension center has). "Probably": the counts give the fewest stickers to change, and more may be wrong. No hint while a sticker of that kind has no color yet. Each names the problem
  itself ("Red and orange can never be on the same piece"), not "a piece" (the halo
  marks it), and says what, not where: words for a spot proved unreliable (center colors move with
  slices, extensions leave their sides, left depends on the viewpoint), so the Lab points
  the spot out instead. Lists of three colors use the serial comma. The line shows one
  problem at a time; with several, tiny ‹ and › buttons step through them ("‹2/4›"), and the
  choice is kept across paints while that problem remains. The shown problem's
  pieces get a **halo** by themselves, in purple. In the 3D view it is an outline: a band
  5 CSS pixels wide on screen, just outside the part of the piece the view shows, off its
  stickers (a mask of the pixels where a haloed piece is the nearest thing drawn, and
  the band drawn over the view around it). A sticker drawn over a piece (a color it
  doesn't have, or the dashed outline of one with no color yet) counts as part of it, or
  the band would ring that sticker too, as a play-tester saw. It is as bold beside a piece flush with its
  neighbors or set back among them as beside one standing out: a rim in the space around
  the piece was only a hairline in the seams there. A piece hidden behind the puzzle
  has none: a play-tester found a glow drawn through the puzzle covered the piece he
  was painting in front. In every frame in which a haloed piece isn't turned well toward the
  viewer (no face at least 0.4 toward the viewer with its middle unblocked; `hiddenHalos`),
  a purple **arrow** in the scene points to it, even while other haloed pieces can be
  seen, drawn as one would on a whiteboard to say "look here" (`HALO_ARROW`): a lit tube that
  starts thin on the side facing the viewer, off to one side, runs around the puzzle just
  inside the edge of the view (its circle in proportion to the sphere the view fits, on every
  puzzle: the X-Cube's size everywhere ran off the Pyraminx's view), then turns in and ends in a head pointing straight at those
  pieces, at a piece's own middle (`spotMiddle`; a Pyraminx tip's spot lies well outside it),
  straight in from outside it unless another piece is in the way on that line (a Pyraminx
  center lies under its tip, and the arrow pointed at the tip, as the owner saw): then square
  to the piece's sticker facing the viewer most that nothing covers (`haloArrowAim`). The
  whole arrow scales with the puzzle's reach (`HALO_ARROW.reach`, the X-Cube's), but for the
  space between the head's point and the piece (`clear`), so a big piece's head stands off it;
  the tube ends in a straight run into the head (it ran past and doubled back into its side),
  and the chevrons are flat triangles on the tube's near side, turned to the viewer (cones
  centered on the tube had their points buried in it). When zoomed, its projected path is kept inside the view and it remains tappable
  even where the path points toward the viewer. It thickens toward the head and lighter chevrons run along it toward the head,
  so the way to follow it is plain even when the head is behind the puzzle (drawn faintly
  there); it casts a shadow, which shows its depth. It is rebuilt as the view turns, so it
  always starts on the near side; it fades out once every haloed piece is turned well
  toward the viewer and back in when one isn't; a tap on it turns the view to the one
  Show turns to (`highlightView`), so the two agree, unless that view still leaves a haloed
  piece out of sight (a halo spread around the puzzle), when it turns to those instead. The
  Hide pill keeps off it. The halo, Show, Hide and the arrow are there whichever tool is
  selected, Shape included (the outline doesn't cover what to tap). A named piece enclosed on every side (a
  core edge with extension pieces on both sides, which nothing shows) is haloed through
  the extension pieces around it (`haloSlots`), which can be seen, turned to with Show
  and pointed at; a piece put in that is still a blank carries the halo, and is pointed at and shown, like any other (`drawnAt`). The arrow points at one hidden piece at a time, the one nearest to
  coming into view, and goes on to the next once that one is turned toward the viewer. On each flat-view face where the piece shows, the halo is a
  soft glow around it, hidden only by a haloed piece in front (so many halos don't pile
  up over each other's stickers). A solid piece's (a Pyraminx's, which no box fits) is a glow in the
  plane of each of its faces that a flat-view face looks straight at, around the face's
  outline and not inside it (`faceHalos`). A halo appearing never moves the view. **Show**
  (or tapping the line) tumbles the 3D view to show those pieces' stickers best (the
  most unblocked, then each as squarely as possible, from the preset views and the
  directions between the stickers; weighed on a box for each spot, `boxFaceView`, since
  rays against the drawn pieces took over a second for a halo on many pieces), again each time it is tapped. For a shape problem about
  one core piece it looks at that piece from its own direction, tilted along an edge
  by about 20 degrees (`EDGE_TILT`; a corner's own view shows its three sides): straight
  at its sticker showed the spots on it edge-on, and a corner view from below crowded them
  with other glass boxes, where a play-tester liked a slight angle best. Of the tilts up to
  40 degrees (`coreViews`), it takes the one showing the most of the halo (`haloShare`: of
  points over each haloed piece and spot, those a ray from the camera reaches first, a
  glass box in front counting as covering; each filled spot and glass box taken as a box,
  which weighs a corner's 25 views in a few milliseconds, where the drawn pieces, about
  62,000 triangles, froze the page for most of a second), each degree from the aim costing 1% of it; then
  from above, then nearest the view now. For other shape problems it counts every face of
  the pieces and spots, and first takes the view showing faces on the most sides. **Hide** removes the
  halo until the shown problem names other pieces; while the halo shows, a **Hide** pill in
  the halo's color in the 3D view does the same, placed clear of the puzzle as drawn, just past
  its edge on the haloed pieces' side (above it if they are at the middle; a play-tester
  found it too much beside them, and the halo and the arrow already mark them), following
  the view and kept inside it. Done, available only when valid, makes the fitted position the start
  ("Edited"). **Valid means turns can reach it:** some position showing the paint can
  be reached by turning, and Done gives that position (X2 on the X-Cube, C2 on the 3x3x3).
  On the X-Cube, many positions show the same paint because look-alike core pieces can trade
  places and core double edges are never seen. Those choices absorb every swap and flip
  parity (the argument is at the top of `src/core/edit-xcube.ts`, and `test/edit.test.ts` samples it).
  So two outer pieces
  painted as each other are valid, and beyond the problems above the paint can be
  unreachable in only one way: the center colors arranged as no turns arrange them, either
  "Opposite centers must be red and orange, green and blue, or white and yellow" (halo on
  the centers that should be opposite) or "Wrong center color order"
  (halo on all six centers that show). Each has a hint (`centerHint`): a real puzzle's
  center colors are some rotation of solved's, with white and yellow on the two core centers
  that show, so the hint names the centers to change for the rotations that change fewest,
  each center by its color, which is its own ("The green and red centers should probably
  trade places", "The red center should probably be blue"), up to three ways, and the halo
  narrows to those centers.
  On the 3x3x3, the editor checks the center order first, with the same center hints.
  It then checks corner twists, edge flips, and whether two pieces are swapped. If the
  first fit fails the turn constraints, the editor tries other orientations of one
  center before reporting the problem. A center's spin is invisible, and changing it
  can make the fitted position reachable with the same colors. Twist, flip, and swap
  problems show without a halo because the colors alone cannot identify which piece
  was changed.

The Twist Cube uses piece placements, as the Axis Cube does. Its curved stickers can
cross grid face directions, so each spot is set by choosing the whole piece and its
orientation. The shared placement editor checks duplicate and missing pieces and the
3x3x3 mechanism's turn constraints before Done.

The Pyraminx is painted by color, as the 3x3x3 is: its shape never changes and each piece's
colors are its own, so the colors say which piece is in each spot and how it is turned. Its
stickers face its four faces, not the six grid directions (`paint-faces.ts`); it has no flat
view, so its halos, Show and the arrow treat each spot as its solid piece, as placements do
(`solidSpots`), and a sticker with no color yet is a dashed outline in its own triangle. Its
centers aren't a frame of single colors, so no center rules apply, and it has no opposite
colors (any two meet on an edge). A tip only turns on its center, so the two always show the
same three colors: where they don't, the problem is "This tip and its center must
show the same three colors", the halo on both, with what each shows ("The tip shows red, blue,
and green, and the center blue, yellow, and green"), one problem per point. One wrong sticker
makes a piece no Pyraminx has, which the color checks find first, so here one of the two is
painted as another real piece; a play-tester got "A vertex piece is in the wrong spot", the
state code's own words, and could do nothing with it. Then "Wrong center color order" (halo on
the centers), then edge flips and swaps, checked after undoing the hold its centers show. Show picks a view where the haloed pieces are turned as far toward the viewer as
the arrow asks (looking straight down a tip shows each of its faces at only a third), and the
Hide pill stays off the haloed pieces when the edge of the view pushes it back over the puzzle.
