// What each puzzle's editor rules are made of: the form they take, matching painted colors
// to pieces, and wording the hints. The rules themselves are one file a puzzle, listed in
// edit-rules.ts. Nothing here looks a puzzle's rules up, so those files can use all of it.

import { UNPAINTED, cap, numberWord, ALL_ROTS, type FaceColors, type Hint, type Problem } from "./edit-common.ts";
import { matVec, NUM_ROT, ROT_DIR, ROTATIONS } from "./geometry.ts";
import { gridOf } from "./grid.ts";
import { pieceStickerColors } from "./piece-faces.ts";
import { PAINT_FACES, paintColor } from "./paint-faces.ts";
import { COLOR_NAME, FACE_COLOR, State, type Color, type PuzzleDef } from "./puzzle.ts";

export type PoseRule = (puzzle: PuzzleDef, s: number, id: number, ori: number) => boolean;
/** A position turns can reach, or why not: its first problem, and every one where there are several. */
export type ReachableFit = { state: State; problem?: undefined } | { state: null; problem: Problem; problems?: Problem[] };

export interface EditPoses {
  kindNames: Readonly<Record<string, readonly [string, string]>>;
  pose: PoseRule;
}

export interface PlacementRules extends EditPoses {
  tool: "placements";
  /** Set each spot's shape and its sticker colors independently. */
  shapeColors?: boolean;
  singleStickerShapes?: Readonly<Partial<Record<number, string>>>;
  reachable: (state: State) => Problem | null;
}

export interface ColorRules extends EditPoses {
  tool: "colors";
  /** With a loose fit, report color-rule violations separately from impossible pieces. */
  colorRuleFace?: (s: number) => number;
  /** The kinds counted as centers and eligible for opposite-center hints. */
  centerKinds: readonly string[];
  priorityProblems?: (shape: State, colors: FaceColors) => Problem[];
  reachable: (shape: State, colors: FaceColors, fit: MatchedFit) => ReachableFit;
  needsEveryColor?: boolean;
}

/** What a puzzle supplies to be edited. */
export type EditorRules = ColorRules | PlacementRules;

/** "red, yellow, and orange". */
export function listColors(cs: Color[], and = "and"): string {
  const n = cs.map((c) => COLOR_NAME[c]);
  return n.length < 3 ? n.join(` ${and} `) : `${n.slice(0, -1).join(", ")}, ${and} ${n[n.length - 1]}`;
}

/** The order colors are listed in. */
export const COLOR_ORDER: Color[] = ["W", "Y", "G", "B", "R", "O"];

/** The colors showing on slot s (a color twice if painted twice), in COLOR_ORDER. */
export function shownColors(colors: FaceColors, s: number): Color[] {
  const out: Color[] = [];
  for (let d = 0; d < PAINT_FACES; d++) {
    const c = colors[s * PAINT_FACES + d];
    if (c && c !== UNPAINTED) out.push(c);
  }
  return out.sort((a, b) => COLOR_ORDER.indexOf(a) - COLOR_ORDER.indexOf(b));
}

/** The pieces that can compete for a slot in the current shape. */
export const kindOf = (shape: State, s: number) => shape.puzzle.pieces[shape.occ[s]].kind;
export const piecesOf = (puzzle: PuzzleDef, kind: string) => puzzle.pieces.filter((c) => c.kind === kind);
export const oneSticker = (puzzle: PuzzleDef, kind: string) => piecesOf(puzzle, kind).every((c) => pieceStickerColors(c).length <= 1);

/** A problem whose text ends in `hint`, if any (else `fallback`), haloing and marking where the hint means. */
export const hinted = (text: string, slots: number[], hint: Hint | null, fallback?: string): Problem => {
  const end = hint?.text ?? fallback;
  const out: Problem = { text: end ? `${text}${hint?.clause ? "," : "."} ${end}` : text, slots: hint?.slots ?? slots };
  if (hint?.marks) out.marks = hint.marks;
  return out;
};

/** A piece's name in placements: its colors, its one sticker's shape where the rules name one, and its kind. */
export function pieceName(rules: EditorRules, piece: PuzzleDef["pieces"][number]): string {
  const stickers = piece.faces.filter((face) => face.sticker);
  const shape = rules.tool === "placements" && stickers.length === 1
    ? rules.singleStickerShapes?.[stickers[0].vertices.length] : undefined;
  return [listColors(pieceStickerColors(piece)), shape, rules.kindNames[piece.kind][0]].filter(Boolean).join(" ");
}

export const turnedPose: PoseRule = (puzzle, s, id, ori) =>
  puzzle.slotAt(matVec(ROTATIONS[ori], puzzle.slotPos[puzzle.pieces[id].home])) === s;

/** Every (piece, orientation) that could sit in slot s and show these colors there. */
export function candidates(shape: State, colors: FaceColors, s: number, pose: PoseRule): [number, number][] {
  const { puzzle } = shape;
  const current = shape.occ[s], ori = shape.ori[s];
  const out: [number, number][] = [];
  // Try the current occupant and orientation first, so an unchanged slot keeps its piece.
  const ids = [current, ...piecesOf(puzzle, kindOf(shape, s)).map((c) => c.id).filter((id) => id !== current)];
  const oris = [ori, ...ALL_ROTS.filter((o) => o !== ori)];
  for (const id of ids) {
    for (const o of oris) {
      if (!pose(puzzle, s, id, o)) continue;
      let ok = true;
      for (let d = 0; d < PAINT_FACES && ok; d++) {
        const want = colors[s * PAINT_FACES + d];
        if (want === undefined) continue;
        const has = paintColor(puzzle, id, o, d);
        if (want === UNPAINTED ? has === null : has !== want) ok = false;
      }
      if (ok) out.push([id, o]);
    }
  }
  return out;
}

/**
 * Whether a spot still has a sticker with no color. Spots competing for too few pieces
 * are found among finished spots only: an unfinished spot fits many pieces, so a group
 * that takes one in can spread over most of a kind (13 X-face corners for 12 in a
 * play-tester's edit, where two unfinished corners each needed the last red, white, and
 * blue one), and no hint can narrow it until its colors are in.
 */
export const unfinished = (colors: FaceColors, spots: number[]) => spots.some((t) => colors.slice(t * PAINT_FACES, (t + 1) * PAINT_FACES).includes(UNPAINTED));

/** Assigns each filled slot a distinct piece (bipartite matching by augmenting paths). */
function match(slots: number[], cand: Map<number, [number, number][]>) {
  const slotOf = new Map<number, number>(); // piece id -> slot
  const choice = new Map<number, [number, number]>(); // slot -> (id, ori)
  const tryAssign = (s: number, seen: Set<number>): boolean => {
    for (const [id, o] of cand.get(s)!) {
      if (seen.has(id)) continue;
      seen.add(id);
      const other = slotOf.get(id);
      if (other === undefined || tryAssign(other, seen)) {
        slotOf.set(id, s);
        choice.set(s, [id, o]);
        return true;
      }
    }
    return false;
  };
  const unmatched: number[] = [];
  for (const s of slots) if (!tryAssign(s, new Set())) unmatched.push(s);
  return { choice, slotOf, unmatched };
}

/** A matching of the filled slots to pieces; with `finished`, of only those whose stickers all have a color. */
export function attempt(shape: State, colors: FaceColors, pose: PoseRule, finished = false) {
  const slots = [...Array(shape.puzzle.numSlots).keys()].filter((s) => shape.occ[s] >= 0 && !(finished && unfinished(colors, [s])));
  const cand = new Map(slots.map((s) => [s, candidates(shape, colors, s, pose)] as const));
  const m = match(slots, cand);
  let state: State | null = null;
  if (m.unmatched.length === 0) {
    state = new State(shape.puzzle);
    for (const [s, [id, o]] of m.choice) {
      state.occ[s] = id;
      state.ori[s] = o;
    }
  }
  return { slots, cand, ...m, state };
}

export type MatchedFit = ReturnType<typeof attempt> & { state: State };

/** What's wrong with the center arrangement, using the slots that show the centers' colors. */
export function centerProblem(puzzle: PuzzleDef, home: number[], spot: (d: number) => number, allows: (home: number, dir: number) => boolean): Problem | null {
  if (puzzle.symmetries.some((r) => home.every((h, d) => ROT_DIR[r * 6 + h] === d))) return null;
  const hint = centerHint(puzzle, home, allows, spot);
  const apart = [0, 2, 4].filter((d) => (home[d] ^ 1) !== home[d + 1]);
  if (apart.length) {
    const pairs = [0, 4, 2].map((h) => `${COLOR_NAME[FACE_COLOR[h]]} and ${COLOR_NAME[FACE_COLOR[h + 1]]}`);
    return hinted(`Opposite centers must be ${pairs[0]}, ${pairs[1]}, or ${pairs[2]}`, apart.flatMap((d) => [spot(d), spot(d + 1)]), hint);
  }
  return hinted("Wrong center color order", [0, 1, 2, 3, 4, 5].map(spot), hint);
}

/**
 * Which centers should be which color. A real puzzle's center colors are always some
 * rotation of solved's that satisfies the puzzle's color rules. The likeliest are those rotations that change the
 * fewest centers; each center shows a different color, so its color names it ("The red
 * center should probably be blue", "The red and orange centers should probably trade
 * places"). A center has one sticker, so up to three ways, as for one-sticker hints; else none.
 */
function centerHint(puzzle: PuzzleDef, home: number[], allows: (home: number, dir: number) => boolean, spot: (d: number) => number): Hint | null {
  const name = (h: number) => COLOR_NAME[FACE_COLOR[h]];
  let best = Infinity;
  let ways: [number, number, number][][] = []; // per rotation: (direction, color now, color then)
  for (const r of puzzle.symmetries) {
    const want = [0, 1, 2, 3, 4, 5].map((d) => [0, 1, 2, 3, 4, 5].find((h) => ROT_DIR[r * 6 + h] === d)!);
    if (want.some((h, d) => !allows(h, d))) continue;
    const changes = [0, 1, 2, 3, 4, 5].filter((d) => want[d] !== home[d]).map((d): [number, number, number] => [d, home[d], want[d]]);
    if (changes.length > best) continue;
    if (changes.length < best) (best = changes.length), (ways = []);
    ways.push(changes);
  }
  if (!ways.length || best === 0 || ways.length > HINT_ONE_STICKER_OPTIONS) return null;
  // In the order colors are listed in, by the first color each way changes.
  const rank = (w: [number, number, number][]) => Math.min(...w.map(([, now]) => COLOR_ORDER.indexOf(FACE_COLOR[now])));
  ways.sort((a, b) => rank(a) - rank(b));
  const say = (changes: [number, number, number][], modal: string) => {
    if (changes.length === 2 && changes[0][1] === changes[1][2] && changes[0][2] === changes[1][1])
      return `the ${listColors(COLOR_ORDER.filter((c) => c === FACE_COLOR[changes[0][1]] || c === FACE_COLOR[changes[1][1]]))} centers ${modal} trade places`;
    if (changes.length > HINT_STICKERS) return null;
    return changes.map(([, now, then], i) => `the ${name(now)} center ${i ? "should" : modal} be ${name(then)}`).join(", and ");
  };
  const texts = ways.map((w, i) => say(w, i ? "should" : ways.length === 1 ? "should probably" : "should maybe"));
  if (texts.some((t) => t === null)) return null;
  return {
    text: texts.map((t, i) => (i ? `Or ${t}` : cap(t!))).join(". "),
    slots: [...new Set(ways.flatMap((w) => w.map(([d]) => spot(d))))],
  };
}

/**
 * What the spots should probably show instead, from counting. No sticker is ever covered,
 * so once every sticker on the pieces of one kind has a color, the colors they show,
 * piece by piece, are exactly the puzzle's pieces of that kind. A piece no spot
 * shows is what one of the wrong spots should be; of those, the ones sharing the most
 * colors with what these spots show are named ("One of these should probably be yellow,
 * blue, and red"). Every center color shows on exactly one center of either kind, so for
 * centers it is the color no center shows. "Probably" for one answer, "maybe" for several:
 * the counts give the fewest stickers to change, and more than that may be wrong. Null when
 * the counts can't say: a sticker of that kind with no color yet, or nothing missing.
 * `wrong` is how many of the spots are wrong at least. With `reaches` (whether turns can
 * reach some position showing the given colors), of several ways to fix the spots only
 * those after which turns can reach the colors are offered, when some are: a Pyraminx
 * edge's two red stickers looked alike to the counts, and the wrong one left an edge flipped.
 */
export function missingColors(rules: ColorRules, shape: State, colors: FaceColors, spots: number[], wrong = 1, reaches?: (colors: FaceColors) => boolean): Hint | null {
  const h = hintFor(rules, shape, colors, spots, wrong, reaches);
  return h === null ? null : typeof h === "string" ? { text: h } : h;
}

function hintFor(rules: ColorRules, shape: State, colors: FaceColors, spots: number[], wrong: number, reaches?: (colors: FaceColors) => boolean): string | Hint | null {
  const { puzzle } = shape;
  const kind = kindOf(shape, spots[0]);
  const lead = spots.length === 1 ? "This sticker" : `${cap(numberWord(wrong))} of these`;
  // Single colors join with "or"; lists of colors each get a sentence, so their commas can't run together.
  const say = (names: string[]) =>
    names.length === 1
      ? `${lead} should probably be ${names[0]}`
      : names.some((n) => / and |,/.test(n))
        ? [`${lead} should maybe be ${names[0]}`, ...names.slice(1).map((n) => `It could also be ${n}`)].join(". ")
        : `${lead} should maybe be ${names.join(" or ")}`;
  const centers = rules.centerKinds.includes(kind);
  const counted = (s: number) => shape.occ[s] >= 0 && (centers ? rules.centerKinds.includes(kindOf(shape, s)) : kindOf(shape, s) === kind);
  const key = (cs: readonly (Color | null)[]) => COLOR_ORDER.flatMap((c) => cs.filter((x) => c === x)).join("");
  const shown = new Map<string, number>();
  for (let s = 0; s < puzzle.numSlots; s++) {
    if (!counted(s)) continue;
    const cs: Color[] = [];
    for (let d = 0; d < PAINT_FACES; d++) {
      const c = colors[s * PAINT_FACES + d];
      if (c === UNPAINTED) return null;
      if (c) cs.push(c);
    }
    if (centers) for (const c of cs) shown.set(c, (shown.get(c) ?? 0) + 1);
    else shown.set(key(cs), (shown.get(key(cs)) ?? 0) + 1);
  }
  if (centers) {
    // The colors a center of these spots' kind can have (white or yellow on a core center,
    // a side color on an extension center) that no center of that kind shows.
    const kinds = new Set(spots.map((t) => kindOf(shape, t)));
    const can = new Set(puzzle.pieces.filter((c) => kinds.has(c.kind)).flatMap(pieceStickerColors));
    const there = new Set<Color>();
    for (let s = 0; s < puzzle.numSlots; s++) if (shape.occ[s] >= 0 && kinds.has(kindOf(shape, s))) for (const c of shownColors(colors, s)) there.add(c);
    const none = COLOR_ORDER.filter((c) => can.has(c) && !there.has(c));
    // Every color the kind can have is no help: the problem already says so.
    if (!none.length || none.length === can.size) return null;
    // A center's color is opposite the color of the center across from it, so of those
    // colors, the ones opposite those across from these spots are likelier.
    const across = (t: number) => {
      const p = puzzle.slotPos[t];
      const axis = p.findIndex((v) => v !== 0);
      const { range, step } = gridOf(puzzle);
      for (let r = step; r <= range; r += step) {
        const o = puzzle.slotAt(p.map((v) => -v * r / Math.abs(p[axis])) as [number, number, number]);
        const c = o >= 0 && counted(o) ? shownColors(colors, o)[0] : undefined;
        if (c) return puzzle.faceColor[puzzle.faceColor.indexOf(c) ^ 1];
      }
      return undefined;
    };
    // Several wrong centers each need a different missing color: name them all, when the
    // counts leave exactly that many, else nothing a person could follow.
    if (wrong > 1) return none.length === wrong ? `${lead} should be ${listColors(none)}, one each` : null;
    const likely = none.filter((c) => spots.some((t) => across(t) === c));
    const left = likely.length ? likely : none;
    return left.length === 1 ? `${lead} should be ${COLOR_NAME[left[0]]}` : say(left.map((c) => COLOR_NAME[c]));
  }
  const have = new Map<string, number>();
  for (const c of puzzle.pieces) if (c.kind === kind) {
    const colors = key(pieceStickerColors(c));
    have.set(colors, (have.get(colors) ?? 0) + 1);
  }
  let short = new Set([...have].filter(([k, n]) => n > (shown.get(k) ?? 0)).map(([k]) => k));
  // With no piece missing, a spot's own colors are right and only their arrangement is wrong.
  if (!short.size) short = new Set(spots.map((t) => key(shownColors(colors, t))).filter((k) => have.has(k)));
  if (!short.size) return null;
  // A piece with one sticker is fixed by naming its color: the one color the counts
  // leave, said plainly. When they leave every color its kind can have, they add nothing
  // to the problem ("must be white or yellow"), so there is no hint.
  if (spots.every((t) => shownColors(colors, t).length === 1)) {
    const best = Math.min(...[...short].map((k) => Math.min(...spots.map((t) => (k.includes(shownColors(colors, t)[0]) ? 0 : 1)))));
    const left = [...short].filter((k) => spots.some((t) => (k.includes(shownColors(colors, t)[0]) ? 0 : 1) === best));
    if (left.length === [...have.keys()].length) return null;
    if (left.length === 1) return `${lead} should be ${listColors([...left[0]] as Color[])}`;
    return say(left.map((k) => listColors([...k] as Color[])));
  }
  // Otherwise, sticker by sticker. Every spot of this kind is some piece of this kind,
  // each a different one, turned as the puzzle's rules allow. The likeliest ways to
  // make that so recolor the fewest stickers over all those spots together (two trading
  // places is one change), so a fix for one of these spots is offered only if some such
  // way uses it. A fix that suits this spot alone, but leaves another spot without the
  // piece it needs, is not.
  const all = [...Array(puzzle.numSlots).keys()].filter(counted);
  const ids = puzzle.pieces.filter((c) => c.kind === kind).map((c) => c.id);
  if (all.length !== ids.length) return null;
  const fits = all.map((t) => ids.map((id) => fitAt(puzzle, colors, t, id, rules.pose)));
  const cost = fits.map((row) => row.map((f) => f?.cost ?? IMPOSSIBLE));
  const least = assignCost(cost);
  if (least >= IMPOSSIBLE) return null;
  const options: { spot: number; changes: Change[] }[] = [];
  let best = Infinity;
  for (const t of spots) {
    const i = all.indexOf(t);
    for (let j = 0; j < ids.length; j++) {
      const f = fits[i][j];
      if (!f || f.cost === 0) continue;
      const rest = cost.filter((_, r) => r !== i).map((row) => row.filter((_, c) => c !== j));
      if (f.cost + assignCost(rest) !== least) continue;
      if (f.cost < best) (best = f.cost), (options.length = 0);
      if (f.cost === best) for (const changes of f.options) options.push({ spot: t, changes });
    }
  }
  // A hint is worth reading only while it is short: a fix of more than two stickers is
  // more a guess than a hint.
  if (!options.length || best > HINT_STICKERS) return null;
  if (reaches && options.length > 1) {
    const good = options.filter((o) => {
      const tried = colors.slice();
      for (const [, to, face] of o.changes) tried[o.spot * PAINT_FACES + face] = to;
      return reaches(tried);
    });
    if (good.length && good.length < options.length) return fixesText(colors, spots, good, wrong);
  }
  return fixesText(colors, spots, options, wrong);
}

const IMPOSSIBLE = 1e6;

/** One sticker to recolor: its color, the color it should be, and the face it is on. */
type Change = [Color, Color, number];

/**
 * The fewest stickers of spot t to recolor so that it shows piece `id`, turned as the
 * puzzle's pose rule allows, with all equally cheap options. Null if no pose fits the
 * spot's shape of stickers. Two stickers trading places, and nothing else, counts as one change.
 */
function fitAt(puzzle: PuzzleDef, colors: FaceColors, t: number, id: number, pose: PoseRule): { cost: number; options: Change[][] } | null {
  const c = puzzle.pieces[id];
  let best: { cost: number; options: Change[][] } | null = null;
  for (let o = 0; o < NUM_ROT; o++) {
    if (!pose(puzzle, t, id, o)) continue;
    const changes: Change[] = [];
    let ok = true;
    for (let d = 0; d < PAINT_FACES && ok; d++) {
      const want = colors[t * PAINT_FACES + d];
      if (want === undefined) continue;
      const has = paintColor(puzzle, c.id, o, d);
      if (want === null || want === UNPAINTED) ok = want === null ? has === null : has !== null;
      else if (has === null) ok = false;
      else if (has !== want) changes.push([want, has, d]);
    }
    if (!ok) continue;
    const cost = changes.length === 2 && changes[0][0] === changes[1][1] && changes[0][1] === changes[1][0] ? 1 : changes.length;
    if (!best || cost < best.cost) best = { cost, options: [] };
    if (cost === best.cost) best.options.push(changes);
  }
  return best;
}

/** The least total of a square cost matrix over one-to-one assignments (the Hungarian method). */
function assignCost(a: number[][]): number {
  const n = a.length;
  if (!n) return 0;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0), p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity), used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++)
        if (!used[j]) {
          const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) (minv[j] = cur), (way[j] = j0);
          if (minv[j] < delta) (delta = minv[j]), (j1 = j);
        }
      for (let j = 0; j <= n; j++)
        if (used[j]) (u[p[j]] += delta), (v[j] -= delta);
        else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  let total = 0;
  for (let j = 1; j <= n; j++) total += a[p[j] - 1][j - 1];
  return total;
}

/** The colors of one spot, as a key that tells spots showing the same colors apart. */
const shownKey = (colors: FaceColors, s: number) => shownColors(colors, s).join("");

/**
 * Says which stickers to recolor: "Its red sticker should probably be orange", "Its blue and
 * orange stickers should probably trade places". Options on one sticker merge ("should maybe
 * be orange or blue"); each other option gets its own sentence, starting "Or". With several
 * spots, each option says which one by its colors, unless they all show the same.
 */
/**
 * The most stickers a hint asks to recolor, and the most ways it offers: three when each
 * recolors one sticker, which reads quickly, else two.
 */
const HINT_STICKERS = 2, HINT_OPTIONS = 2, HINT_ONE_STICKER_OPTIONS = 3;

function fixesText(colors: FaceColors, spots: number[], options: { spot: number; changes: Change[] }[], wrong: number): Hint | null {
  // Merge options that recolor the same single sticker of the same spot.
  const seen = new Map<string, { spot: number; changes: Change[]; to: Color[]; faces: Set<number> }>();
  for (const o of options) {
    const k = o.changes.length === 1 ? `${o.spot}|${o.changes[0][0]}` : `${o.spot}|${o.changes.map((c) => `${c[0]}>${c[1]}`).sort().join(",")}`;
    const had = seen.get(k);
    if (!had) seen.set(k, { ...o, to: o.changes.length === 1 ? [o.changes[0][1]] : [], faces: new Set(o.changes.map((c) => c[2])) });
    else {
      if (o.changes.length === 1 && !had.to.includes(o.changes[0][1])) had.to.push(o.changes[0][1]);
      for (const c of o.changes) had.faces.add(c[2]);
    }
  }
  // The same fix on look-alike spots is one fix: either spot will do.
  const list = [...new Map([...seen.values()].map((o) => [`${shownKey(colors, o.spot)}|${o.changes.map((c) => `${c[0]}>${c[1]}`).sort().join(",")}|${o.to.join()}`, o])).values()];
  if (list.length > (list.every((o) => o.changes.length === 1) ? HINT_ONE_STICKER_OPTIONS : HINT_OPTIONS)) return null;
  // The hint is about the spots its options are for, and the halo marks only those: a fix
  // that works on one look-alike spot may not on another.
  const mine = [...new Set(list.map((o) => o.spot).concat(options.map((o) => o.spot)))].filter((t) => spots.includes(t));
  const at = mine.length < spots.length ? mine : spots;
  const one = at.length === 1;
  const same = at.every((t) => shownKey(colors, t) === shownKey(colors, at[0]));
  const where = (t: number) => {
    if (one) return "";
    if (same) return "on one of these, ";
    const like = at.filter((u) => shownKey(colors, u) === shownKey(colors, t)).length;
    const cs = listColors(shownColors(colors, t));
    return like === 1 ? `on the one that is ${cs}, ` : `on one of those that are ${cs}, `;
  };
  const its = one ? "its" : "the";
  const marks: { slot: number; face: number }[] = [];
  // One clause per sticker, or per pair of stickers trading places. Stickers of one color
  // can't be told apart by it, so one meant alone is circled in the view ("its circled
  // yellow sticker"), when the hint is sure which; else "one of its yellow stickers".
  const clauses = (t: number, changes: Change[], modal: string, sure: boolean) => {
    const left = [...changes];
    const out: string[] = [];
    const mark = (face: number) => marks.push({ slot: t, face });
    while (left.length) {
      const [from, to, face] = left.shift()!;
      const verb = out.length ? "should" : modal;
      const back = left.findIndex(([f, x]) => f === to && x === from);
      if (back >= 0) {
        left.splice(back, 1);
        out.push(`${its} ${listColors(COLOR_ORDER.filter((c) => c === from || c === to))} stickers ${verb} trade places`);
        continue;
      }
      const n = shownColors(colors, t).filter((c) => c === from).length;
      const alike = left.filter(([f]) => f === from);
      if (n > 1 && alike.length === n - 1) {
        for (const x of alike) left.splice(left.indexOf(x), 1);
        if (sure && n === 2) {
          mark(face);
          out.push(`${its} circled ${COLOR_NAME[from]} sticker ${verb} be ${COLOR_NAME[to]}, and ${its} other ${COLOR_NAME[from]} sticker ${COLOR_NAME[alike[0][1]]}`);
        } else out.push(`${its} ${COLOR_NAME[from]} stickers ${verb} be ${listColors([to, ...alike.map(([, x]) => x)])}, one each`);
      } else if (n > 1 && sure && !alike.length) {
        mark(face);
        out.push(`${its} circled ${COLOR_NAME[from]} sticker ${verb} be ${COLOR_NAME[to]}`);
      } else out.push(`${n > 1 ? `one of ${its} ${COLOR_NAME[from]} stickers` : `${its} ${COLOR_NAME[from]} sticker`} ${verb} be ${COLOR_NAME[to]}`);
    }
    return out.length < 3 ? out.join(", and ") : `${out.slice(0, -1).join(", ")}, and ${out[out.length - 1]}`;
  };
  const modal = list.length === 1 && list[0].to.length <= 1 ? "should probably" : "should maybe";
  // Sure of a sticker: one option, on one spot, its changes on one face each.
  const sure = list.length === 1 && one && list[0].faces.size === new Set(list[0].changes.map((c) => c[2])).size;
  const sentences = list.map((o, i) => {
    let body: string;
    if (o.to.length > 1) {
      const [from, , face] = o.changes[0];
      const n = shownColors(colors, o.spot).filter((c) => c === from).length;
      const named = n > 1 && sure && o.faces.size === 1 ? (marks.push({ slot: o.spot, face }), `${its} circled ${COLOR_NAME[from]} sticker`) : n > 1 ? `one of ${its} ${COLOR_NAME[from]} stickers` : `${its} ${COLOR_NAME[from]} sticker`;
      body = `${named} ${i ? "should" : modal} be ${listColors(COLOR_ORDER.filter((c) => o.to.includes(c)), "or")}`;
    } else body = clauses(o.spot, o.changes, i ? "should" : modal, sure);
    const text = `${i && where(o.spot) === where(list[i - 1].spot) ? "" : where(o.spot)}${body}`;
    return i ? `Or ${text}` : cap(text);
  });
  const lead = wrong > 1 && at === spots ? `At least ${numberWord(wrong)} of these have a sticker with the wrong color. ` : "";
  return { text: lead + sentences.join(". "), slots: at !== spots ? at : undefined, marks: marks.length ? marks : undefined };
}

/**
 * Two of a piece's stickers trading places, where that makes it a piece of its kind
 * turned as the rule allows: for colors on the wrong sides of it, as a corner whose colors go
 * around it the wrong way, which "no piece has them arranged this way" leaves a mystery.
 * With `with`, only trades with that face. Null if no trade fits.
 */
export function swapHint(shape: State, colors: FaceColors, s: number, pose: PoseRule, withFace = -1): Hint | null {
  const faces = [...Array(PAINT_FACES).keys()].filter((d) => { const c = colors[s * PAINT_FACES + d]; return !!c && c !== UNPAINTED; });
  const trades: [Color, Color][] = [];
  for (const a of faces)
    for (const b of faces) {
      if (b <= a || (withFace >= 0 && a !== withFace && b !== withFace)) continue;
      const tried = colors.slice();
      [tried[s * PAINT_FACES + a], tried[s * PAINT_FACES + b]] = [tried[s * PAINT_FACES + b], tried[s * PAINT_FACES + a]];
      if (candidates(shape, tried, s, pose).length) trades.push([colors[s * PAINT_FACES + a] as Color, colors[s * PAINT_FACES + b] as Color]);
    }
  if (!trades.length || trades.length > HINT_OPTIONS) return null;
  const pair = ([x, y]: [Color, Color]) => listColors(COLOR_ORDER.filter((c) => c === x || c === y));
  const [first, ...more] = trades;
  return { text: [`Its ${pair(first)} stickers should probably trade places`, ...more.map((t) => `Or its ${pair(t)} stickers should`)].join(". ") };
}
