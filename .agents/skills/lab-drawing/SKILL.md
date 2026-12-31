---
name: lab-drawing
description: How the Lab draws the puzzle, with the 3D and flat views, edge labels, drawing on demand, lighting, plastic, stickers, gloss, glow and light, shading, shadows, reflections, the Display panel and the test probe. Use before changing or reasoning about anything the Lab draws or how it looks, or a browser test that reads the drawing.
---

How the X-Cube Lab draws, in the owner's and previous agents' terms. Each entry names the code and the decisions behind it.

- **3D view background:** in light mode a gray gradient (`--stage`), a step darker than
  white so a white sticker's glow shows against it.
- **3D view:** three.js r186, loaded as ES modules through an import map and a shim that
  exposes a global `THREE`. Color management is off and output is linear, to keep the
  original look; light intensities are scaled by pi for newer three.js light units.
- **Drawing on demand:** the views are drawn only when something in them may have changed
  (`requestDraw`): while something moves (a turn, a settle, a gesture, the view turning,
  the guide's flying pieces, the halo's arrow), once more when motion stops (its
  reflections drawn at rest, below), when the view's orientation or size changes, after
  any input event, and when a function that changes what is shown asks
  (`render`, `syncMeshes`, `renderEdit`, `drawEdit`, the guide's, `applyShading`, any probe
  call that affects drawing). At rest nothing is drawn, which spares a phone's battery.
  After the first frame and a quiet spell, shader warm-up prepares one material per idle
  slice using the same mesh factories and output targets as the views. Input and motion
  postpone the next slice. Flat opens its WebGL renderer on demand or during warm-up.
- **Views** come from `PuzzleDef.views`, which supplies Home, the ordered presets, and the face
  directions in the puzzle's frame. The guide favors paths that begin and end on faces
  whose directions point toward the camera in Home. The cubes share Home (three-quarter),
  Front, Back, Left, Right, Up and Down (`src/core/views.ts`). Their side views tip the
  top 16.6 degrees toward the viewer (from the owner's saved view). On the Axis Cube,
  the view directions follow the turn axes, so the purple and white center is up when
  solved. The solve celebration and the timing audit's rocking sweep about the screen's
  vertical axis.
  Camera distance fits a sphere around the solved pieces in every view, leaving 20 CSS
  pixels for glow. Labels and corner controls can overlap the puzzle. Pinch changes
  `camera.zoom` from 0.5 to 6 without moving the camera (6 so the owner can look closely at the drawing); Home and edge labels keep it.
  Show and Lost? return to the fit. Debug info and the restart dump save the zoom.
- **Edge labels:** the six face letters, each placed where that face's axis, as projected on
  screen, meets the edge of the 3D view. Tapping one uses the puzzle's preset for
  that face direction, and dragging from one follows the same swipe and tumble
  gestures as the view. Their
  outlined translucent pills blur the backdrop where supported; labels pointing away are fainter. Beside
  each letter, an arrow in the color of that face's center points the way the face's axis
  points on screen, shorter as the axis turns toward or away from the viewer, and drawn in
  perspective (`compassArrowPath`, `COMPASS_EYE`): a flat arrow lying along the axis, seen
  from 30 arrow units away, so one tipped toward the viewer widens toward its head and one
  tipped away narrows (the owner saw Up, tipped 28 degrees toward him, as pointing straight
  up when only its length showed the tip); nearly
  head-on (its projection under `COMPASS_HEAD_ON`, 0.26: within about 15 degrees; at 27 a dot
  surprised the owner, and read as a record button) it is a disc with a dot (toward the
  viewer) or a cross (away), as on a diagram, which the 3D view's ⓘ help explains. Every
  label shows, head-on ones too (one pointing away at 60% opacity); exactly head-on, where
  its direction on screen is undefined, it goes toward the bottom left, or the left edge
  while the zoom reset occupies that corner (head-on labels once faded out entirely, from
  before they had a dot or a cross). The arrows have no dark outline, only the
  faint `--tile-edge` hairline, without which a white arrow vanished on the pale pill (a
  play-tester turning a tipped-over puzzle asked for arrows to tell which way each face
  points; arrows standing out of the puzzle itself were mocked up too, and set aside
  because they covered pieces). They are
  foreshortened: a label on an axis toward the viewer is drawn larger, one pointing away
  smaller (scale 0.85 to 1.5, `COMPASS_MIN`/`COMPASS_MAX`), nearer ones on top. A label
  slides along its edge only to clear another label or a corner button, so it stays near
  where its axis meets the edge: to the nearest spot clear of everything placed before it,
  just before or just after one of them, so it stays on its own side of a label in its way
  (always sliding toward the middle of the edge sent Right over Down and Left over Up, both
  onto the same half of the view, which the owner noticed). Labels are placed faces toward
  the viewer first, then faces away, each the most in the screen's plane first, and head-on
  ones (a dot or a cross) last, so a label pointing at you keeps its spot and one pointing
  away slides (the owner's priority). Its arrow is drawn once it is placed (`compassArrowAngle`):
  a slid label is off the line its axis makes through the middle, and in perspective a line
  parallel to the axis under it runs at another angle (the owner noticed Left, slid clear
  of Undo, 3.4 degrees off), so the arrow takes the turn between the axis's direction on
  screen under the two spots (only the turn, so an arrow beyond its vanishing point, a face
  tipped well away, doesn't flip; the probe's `axisAt` checks it with three.js's projection).
  The angle is taken where the arrow itself is (`compassArrowOffset`, measured from the
  label as drawn), not at the label's middle: the arrow sits above the word or beside the
  letter, and near a vanishing point the direction turns fast (the owner saw Left, its axis
  well away, 3 degrees off parallel with the puzzle's edges once spelled out). Once the puzzle has gone untouched for 2.5 seconds
  (`COMPASS_QUIET_MS`), each label spells out its face ("Right", "Up", "Back"), the rest of
  the word unfolding from the letter, and only the next touch on the puzzle (the 3D view)
  folds it back (`COMPASS_FOLD_MS`, 0.4 s; a play-tester's idea: words for someone
  looking, letters out of the way while turning). A turn played, the view turning or a tap
  elsewhere on the page leaves the labels as they are: the owner found them flipping back
  and forth too often while following a solve. The letter is bolder and darker than the rest of the word,
  since it is the face's letter in turn notation. On the left and right edges the word sits
  under the arrow, which keeps the label narrow; on the top and bottom, beside it.
  The Axis and Twist Cubes' two-color centers show two 180-degree slices in one indicator;
  their angle follows the center's orientation. Single-color arrows keep their usual shape.
- **Flat view:** the puzzle's faces as seen straight on, drawn from the same scene by
  orthographic cameras, so it animates, centered in its panel. Its ⓘ button explains how to read it.
  Which faces, how each is turned and where its box goes are data (`PuzzleDef.flatView`,
  made in `src/core/flat-view.ts`; null for a puzzle without one, the Axis Cube):
  an unfolded cube for the X-Cube, 3x3x3 and Twist Cube, and for the Pyraminx its front face with the
  other three joined to it, one large triangle, point down (held point down,
  `turnFlatViewOver` turns that half way round and renames the faces). While `z2` plays,
  `poseFlat` turns the finished picture in its plane, in step with the 3D view, from one
  hold's layout to the other's (the owner found a jump at the end jarring): the cameras go
  with the turning pieces, so the picture itself holds still and keeps its glow. It
  keeps its size, cut off at the panel's edges, and the labels stay put, fading out as it
  starts and back in when it is done (the owner found shrinking it, and labels riding along,
  strange). Each name sits just
  outside its face's glow, by the lower part of an outer edge (the front's above its tip):
  in the corners of the faces' boxes, triangles left them far away. There the boxes overlap, so each
  camera clears only the depth in its box, and a face stops at its `stops`, halfway to its
  neighbor (invisible sheets, `makeShields`), as a whole-puzzle rotation would carry its
  corners across. A piece on a grid is drawn as squares, any other as its faces' own outlines.
  It is drawn only while some of it is on screen (`netOnScreen`, an IntersectionObserver):
  on a phone the Flat panel keeps its size beside the others in the carousel, and drawing it
  there was nine tenths of the Lab's drawing. Each of its cameras draws only the
  tiles and sticker glow that face it. Its drawing isn't tied to the 3D view's: it is
  drawn again only when what it shows changes (`flatChanged`), a fingerprint of everything
  its cameras see (each mesh's place relative to the puzzle, rounded, its material, colors
  and geometry's versions, a glow's uncovered stretches) with its size, glow opacity and
  whether a layer is turning, checked on the frames where something happened (about 0.6 ms in a desktop
  browser). Its cameras turn with the puzzle, so tumbling the view, the step guide's flying
  pieces, the halo's arrow and the edge labels leave it alone; the canvas keeps its picture.
  A test compares it on screen with a fresh drawing after each kind of change (the probe's
  `redrawFlat`).
- **Glow:** the Display panel's switch for the glow of stickers that face away. In
  the 3D view it is the light from each hidden sticker (below). In the flat view it is
  each sticker's glow along its edges (`StickerGlow`), soft, at a depth discontinuity, in
  the sticker's color, with the light's profile (below). No glow means that side has no
  sticker. A sticker's glow along an edge shows only where the side face points away from
  the viewer or is edge-on, and fades out at its ends, since the flat view sees only one
  side of a corner. It is built from each piece's faces and edges for every puzzle.
- **Light** (`src/web/glow-shaft.ts`), the 3D view's glow: light from each hidden sticker,
  a shaft standing on the sticker's outline with
  sides straight out from it (no widening: the owner wants the gaps between stickers to
  show in the haze), whose shader steps along the line of sight adding up a haze's glow.
  Its corners are rounded as the sticker's are, circular arcs of the same radius on every
  puzzle (past each corner's chord, a point's distance from the arc's middle in the face's
  plane; `shaftInside` is the same test in script): square, they drew a spike of light past
  the point of an Axis Cube sticker turned away from the viewer. Each line of sight finds the
  corners it passes (at most two) once, with their terms along it, so a sample costs a
  few multiplications and a square root more; the probe's `shaftDrawMs` measured the light's
  pass 8 to 13% slower than with square corners, in a software renderer.
  The line of sight ends at the nearest piece, read from a depth image of the pieces drawn
  just before (`drawShaftDepth`, at the size of the image being drawn): the occupied
  volume, a tenth of a piece to a cell, cut the haze into blocks along the Axis Cube's
  thin pieces. The light reads no occupied volume: between a point of it and its
  sticker lies mostly the spot the sticker faces, which is always empty (no sticker is
  ever covered), and darkening the light where the volume had a piece there changed no
  pixel in 56 positions and views, nor part-way through turns. Haze in front of a piece is as
  bright as anywhere else (dimming it hid a red glow beside the piece it came from, the
  owner saw). Its settings (`SHAFT_TUNING_DEFAULTS`, uniforms shared by every shaft as
  `shaftTuning`; tuned by eye in the Debug panel, then made fixed, and the probe's
  `setShaftSetting` changes one for a test): the light's
  height (the shafts' meshes are `SHAFT_DEPTH`, 1.5, tall and the shader cuts them to it),
  its density at the sticker, its overall strength, and the
  range over which it fades as the sticker turns toward the camera (`fadeStart`, `fadeEnd`: the
  dot product of the sticker's normal and the direction from its middle to the camera,
  taken once per sticker: taken at each point, the far parts of a nearly edge-on sticker's
  light faced the camera less than the near ones, and a cutoff there left floating
  dashes, as the owner saw on an iPad; -0.3 and 0.3). A light h tall seen at an
  angle stands out about sqrt(1 - facing^2) h past the puzzle's edge, so the
  shader makes each light `shaftHeight / sqrt(1 - facing^2)` tall (`inversesqrt`, at most
  `SHAFT_DEPTH`) and every light shows about Height wide, as the edge glow it replaced did; with a
  fixed height, the back's blue light from in front and above, seen nearly end-on, was a sliver
  unless the sides' lights grew 1.5 times as wide as that edge glow. The defaults, Height 0.38,
  At the sticker 17, Overall 0.76, are the owner's, set by eye on an iPad from several views,
  starting from the closest of 245 settings to that edge glow from in front and above (Height 0.25,
  At the sticker 25, Overall 0.9, fading from -0.05 to 0.25). It takes each sticker's color from its flat glow's
  material, so the step guide's grays and the editor's paint carry over. The flat view's
  glow has the light's profile across it (`FLAT_LIGHT`; every glow
  material reads one shared texture, `glowMap`): measured from the 3D view's light at
  the defaults, seen edge-on (Front view, solved X-Cube, the right extension's stickers), it
  is 0.7 opaque to 0.1 of a piece past the sticker's face, then a smoothstep to nothing at
  0.35 (a straight line fitted five times worse). Seen straight on, every hidden sticker in
  the flat view is edge-on, so a single ramp is all the light would show there, and it
  needs no rounded corners at that size. The flat glow fades out together in 100 ms when
  a layer starts turning and fades back in as soon as the pieces settle. In the Axis Cube's
  placement editor only confirmed pieces have a light, a copy of a piece used in two spots
  its own (`lightFrom`), and gray pieces none.
- **Shading:** the 3D view samples the puzzle's occupied volume above each surface point.
  The field bounds are computed from the pieces and their possible turn sweeps; existing
  fields stay at their established sizes when they contain those sweeps. The volume follows
  the pieces during turns and scales diffuse light on plastic and stickers, including the
  key light, and the plastic's indirect specular and clear coat's studio reflection where
  neighboring pieces block the room. Reflections of nearby pieces keep their own colors;
  direct highlights remain governed by the key light and its shadows.
  Shallow rays and wider samples let a wall's shadow
  fade across a neighboring face. The 3x3x3 takes a smaller lighting drop in its shallow
  seams. The flat view shades each tile from its neighbors in the view: each neighbor standing
  nearer casts a band along the shared edge (a patch, if it touches only a corner), dark
  at the edge and gone within 30% of the tile; where bands overlap the darker wins. Each
  square is two triangles carrying its eight darkness values, and its material works out the
  bands pixel by pixel (`shadeFlat`), so it needs no vertices inside it. A
  visible face at depth 0 or below has always been unstickered in sampled positions, so
  every drop seen on a sticker is one step.
- **Plastic:** every piece is a rounded polyhedron built from its faces. The puzzle's
  `pieceLook` supplies its gaps, rounding and sticker shape. On the X-Cube and 3x3x3,
  two segments on either half of each rounded edge give 300 triangles per piece and
  retain the smooth corner glints. The Axis Cube's pieces use six segments and curved
  corners joined to their flat faces. A definition can mark its `interiorFaces` as
  visible: the shared renderer draws this fixed solid, adds it to the shading volume and
  reflection scene, and turns it with whole-puzzle and complementary turns. The Pyraminx
  supplies its central tetrahedron, and `interiorBall` draws a ball of that radius in its
  place, like the physical puzzle's core, filling the holes a turn opens at the face
  centers. Nothing fills the seams between rounded pieces, so they stay deep and dark.
- **Curved pieces:** a piece with `curved` surfaces (the Twist Cube's) is drawn by
  `curved-mesh.ts` instead. Its plastic stops just inside each sticker's edge, so the
  sticker casts the shadow there and a missing sticker would leave a hole. Triangles
  follow the curvature, kept near 4 to 1 or squatter, because long thin ones showed as
  waves in the highlights. Its flat `faces` still stand in for it in the glow, shading
  and reflections. `cornerRadius`, `pointRadius` and `ridgeRadius` in `pieceLook` round
  its corners, long points and the edges between stickers, and `interiorBallSteps` sets
  how finely the ball inside is divided. The shapes are made when the page is built, as
  making them takes about a second and would hold up the page before the busy notice shows.
- **Curved pieces in the flat view:** `curvedTile` and `curvedBacking` (`curved-mesh.ts`)
  draw them, with looks of their own that need far fewer triangles than the 3D body. The
  backing is sunk a little behind the tiles except at its edges, or it shows through them.
  Seen straight on a slope looks flat, so `makeSlopeMaterial` shades each piece from its
  nearest point to its farthest, spread evenly, with a gamma (the owner's choice: shading by
  angle was too faint to see, and depth from the front of the puzzle made a piece in a deep
  dip nearly black). A piece in a layer behind the front one fades toward 50% gray. The
  nearest and farthest points are found from the tiles as each camera draws them
  (`slopeOf`), so they follow a turn; a sticker nearly
  edge-on counts only in part (`SLOPE_FACING`), or the shade jumps as it turns into sight. The Shading switch turns all of it off. The settings are in the Debug
  panel, group Flat view, until the owner settles them. `flatView.glow: false` leaves out
  the glow there, and the flat view's help for it. The probe's `flatAt` reads any point.
- **Shadows:** soft shadows from the single key light.
- **Lighting:** a studio-room environment map supplies most of the light; one key light gives
  corner glints and shadows. The plastic has boosted specular reflectance plus a clear coat,
  and its own dimmer copy of the environment so faces don't mirror the room. The clear
  coat also reflects nearby pieces in the plastic and stickers. Neutral tone
  mapping (exposure 1.33) compresses bright values instead of clipping them, which keeps
  well-lit yellow distinct from white; stickers have a reduced sheen for the same reason.
- **Gloss:** the stickers' laminated film, as a clear coat over the color. Its surface
  comes from a small texture generated in code (broad soft crinkles, tiny nicks and
  dents, patches of more and less shine), turned and offset differently on each sticker
  from a frame along its face's first edge (`polygonSticker`, the same on every puzzle). Only the
  coat carries the crinkles, so they show in reflections while the color stays smooth.
  Turning off Gloss removes the film. Turning off Bump map gives the sticker a smooth
  surface with sharp local reflections. With Bump map on, distant reflections soften.
  Reflections controls reflections between pieces on stickers and plastic. The studio
  reflections remain available with the switch off. For each pixel, the reflections'
  shader checks only the pieces a ray from it can reach (`src/web/puzzle-reflections.ts`):
  a sticker's, those in front of its face; the plastic's, those in front of the face its
  pixel is on, or for a pixel on a rounded edge or corner, those in front of the planes of
  its faces set in by the rounding radius (`localPlasticFaces`). Each face keeps both as
  sets of pieces, one bit a piece, and an edge or a corner checks the union of its faces'
  sets, so no piece is checked twice (checking each face's list in turn checked a piece on
  two of them twice, and on an iPad that drew slower than checking every piece). A browser
  test checks that the near reflections drawn are the same, value for value, as checking
  every piece. **In motion** (a turn, the view turning, the guide's flying pieces, the
  halo's arrow; not the edge labels folding, which are page elements and draw nothing), the plastic's rounded edges
  and corners reflect only the room (the owner saw their reflections of pieces as very
  subtle; on an iPad they were a third of a frame). The stickers keep their five blurred
  rays: with one, a neighbor's reflection had a sharp, ragged edge that vanished at rest,
  plain on the Twist Cube's curved faces. **Simpler reflections in motion** (Debug panel, off by default)
  brings that back, to compare. Then,
  once the view has been still for `REFLECTION_REST_MS` (150 ms) it is drawn again with
  them (`ReflectionQuality`, uniforms, so the change costs no shader). The flat view goes
  by its own motion, a layer turning, so the 3D view turning doesn't draw it again.
- **Display panel:** the ◐ in the 3D view's corner opens the Appearance switch and the Glow, Shading, Shadows,
  Gloss, Bump map and Reflections switches in a single column, over the view and over the edge labels, so it
  hides as little of the view as possible while a setting is changed. Appearance has three states, a tap moving
  to the next: Auto (as the device is set), Light and Dark, kept on the device (`xcube-lab-appearance`). It sets
  the root's `data-theme`, which the page's colors follow, and the drawing reads again the colors it takes from
  the page (`refreshPageColors`), as it does when the device's own setting changes. Keep
  panels over the 3D view compact. Use shorter labels or icons when space is tight so
  the puzzle stays visible. Shading controls the 3D and flat views together. The field
  for 3D shading is built when it is first used.
- **Probe:** `window.xcubeProbe` (end of `src/web/main.ts`) tells the browser tests what
  is drawn where: the screen position of a sticker's center, and, for a point of the 3D
  view or a cell of the flat view, the slot, face and color drawn there (the slot and face
  from the piece's mesh, so a misdrawn piece shows up), and the stickers the model
  turns toward the camera that are not drawn, and how strong one piece's glow is at
  a point in either view. It draws into its own offscreen buffer (an
  ID pass and a plain-color pass), so the views don't change. The light it reads for
  the `shading:` tests (`drawnLight`, `drawnLightAt`) is drawn into floats, before tone
  mapping and exposure (a render target gets neither; only the screen does), so the
  tests measure the shading itself and light past full reads as it is: drawn into bytes,
  the brightest part of a white sticker clipped to 255 where the screen showed a gradient. Its fault methods misdraw
  pieces on purpose, so a test can check that the drawing checks catch them. It also
  reports what the effect switches control, how far the shading computed during a turn
  is, at its start, from the shading at rest, and whether one sticker's glow along an edge is drawn right now.
  Gestures read event timestamps, not handler time, so a slow frame can't change what a
  gesture means.

Tried and removed: screen-space ambient occlusion (SAO, then GTAO). Both showed artifacts
on this scene.

The Pyraminx's flat view has no shading: at rest none of its faces stands nearer than another.

The Pyraminx uses tetrahedral piece faces and Home plus four color-named face views.
Its eight edge pills use the shared label placement: four point pills show a letter and
three 120-degree color slices that turn with the tip, and four face pills show color alone.
A pill opens the view along its axis. Point letters unfold to their full words after a pause. The letters follow a
point-down hold; face colors follow whole-puzzle rotations.
Its slot coordinates are turn references, not a measure of its drawn size: the shell
has three one-unit triangles along an edge.
