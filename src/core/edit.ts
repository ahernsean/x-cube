// Editing a position: its shape, and the colors of its stickers.
//
// The Lab's editor (Edit puzzle) lets the owner set the shape (shape editing, in edit-shape.ts) and paint the stickers that can be seen. fitColors finds a state with that shape whose
// visible faces show exactly those colors, using each piece once, or says why there is
// none. Faces that can't be seen (pressed against a neighbor) are not constrained, so
// hidden pieces and the hidden faces of visible ones are filled in as needed, keeping
// the starting state wherever possible.
//
// Three levels of validity:
// - "pieces": every slot can hold a real piece showing those colors, each piece once;
// - "possible": also obeys the puzzle's local pose and color rules;
// - "reachable": some state showing those colors can be reached by turning.
//
// Each puzzle supplies its own rules for the last two (edit-rules.ts).

import { UNPAINTED, cap, problem, numberWord, ALL_ROTS, type Draft, type FaceColors, type Problem } from "./edit-common.ts";
import {
  COLOR_ORDER, attempt, hinted, kindOf, listColors, missingColors, oneSticker, pieceName, piecesOf, shownColors, swapHint, unfinished,
  type ColorRules, type PoseRule,
} from "./edit-fit.ts";
import { EDITOR_RULES } from "./edit-rules.ts";
import { shapeDraftColors } from "./edit-shape.ts";
import { NUM_ROT, ROTATIONS } from "./geometry.ts";
import { hasColor, pieceStickerColors } from "./piece-faces.ts";
import { PAINT_FACES, paintColor, paintExposed } from "./paint-faces.ts";
import { COLOR_NAME, State, type Color, type PuzzleDef } from "./puzzle.ts";

export { UNPAINTED, draftFilled } from "./edit-common.ts";
export type { Draft, FaceColors, Problem } from "./edit-common.ts";
export { EDITOR_RULES } from "./edit-rules.ts";

/** The visible colors of the grid cells for the editor. */
export function visibleColors(st: State): FaceColors {
  const out: FaceColors = new Array(st.puzzle.numSlots * PAINT_FACES).fill(undefined);
  if (EDITOR_RULES.get(st.puzzle)?.tool !== "colors") return out;
  for (let s = 0; s < st.puzzle.numSlots; s++) {
    if (st.occ[s] < 0) continue;
    for (let d = 0; d < PAINT_FACES; d++) if (paintExposed(st, s, d)) out[s * PAINT_FACES + d] = paintColor(st.puzzle, st.occ[s], st.ori[s], d);
  }
  return out;
}

export interface Fit {
  /** "pieces", "possible" or "reachable" (see above); null when the colors can't be real pieces. */
  level: "pieces" | "possible" | "reachable" | null;
  /**
   * A state with the shape and these colors: one that turns can reach when level is
   * "reachable", one obeying the puzzle's local rules when it is "possible", if a fit is available.
   */
  state: State | null;
  /** Why the colors fall short of "reachable". Empty when level is "reachable". */
  problems: Problem[];
}

const anyPose: PoseRule = () => true;

function noPiece(shape: State, rules: ColorRules, s: number, cs: Color[]): string {
  const { puzzle } = shape;
  const kind = kindOf(shape, s);
  const sameKind = piecesOf(puzzle, kind);
  const [singular] = rules.kindNames[kind];
  const can = new Set(sameKind.flatMap(pieceStickerColors));
  const allowed = listColors(COLOR_ORDER.filter((c) => can.has(c)), "or");
  const cannot = [...new Set(cs)].filter((c) => !can.has(c));
  // A piece with one sticker: the problem is that sticker, named as such (and circled).
  if (cannot.length && oneSticker(puzzle, kind)) return `This ${singular}'s sticker must be ${allowed}, never ${listColors(cannot, "or")}`;
  if (cannot.length)
    return `${/^[aeiouX]/.test(singular) ? "An" : "A"} ${singular} must be ${allowed}, never ${listColors(cannot, "or")}`;
  const dup = cs.find((c, i) => cs.indexOf(c) !== i);
  if (dup) return `No piece has two ${COLOR_NAME[dup]} stickers`;
  const faceColors = puzzle.faceColor;
  // Opposite colors, where a puzzle has them (a Pyraminx has none: every two of its colors meet on an edge).
  for (let k = 0; k + 1 < faceColors.length; k += 2)
    if (puzzle.opposites[faceColors[k]] === faceColors[k + 1] && cs.includes(faceColors[k]) && cs.includes(faceColors[k + 1]))
      return `${cap(COLOR_NAME[faceColors[k]])} and ${COLOR_NAME[faceColors[k + 1]]} can never be on the same piece`;
  // Three colors on a corner go around it in a fixed order that no turn can mirror.
  const hasColors = sameKind.some((c) => cs.every((color) => hasColor(c, color)));
  if (hasColors && cs.length === 3) return `No piece has ${listColors(cs)} arranged this way`;
  if (hasColors) return `No piece in this position can show ${listColors(cs)} this way`;
  return `No piece in this position has ${listColors(cs)}`;
}

/**
 * Spots competing for too few pieces in a failed attempt. From a spot left without one,
 * the spots reachable by trading pieces (its candidates, the spots those fill, their
 * candidates, ...) are N spots sharing N - 1 pieces; spots whose sets overlap are one
 * group. Any of them may be the one painted wrong.
 */
function competing(a: ReturnType<typeof attempt>) {
  const groups: { slots: Set<number>; ids: Set<number> }[] = [];
  for (const s of a.unmatched) {
    const slots = new Set<number>(), ids = new Set<number>();
    const visit = (t: number) => {
      if (slots.has(t)) return;
      slots.add(t);
      for (const [id] of a.cand.get(t)!) {
        ids.add(id);
        const holder = a.slotOf.get(id);
        if (holder !== undefined) visit(holder);
      }
    };
    visit(s);
    const g = groups.find((g) => [...slots].some((t) => g.slots.has(t)));
    if (g) for (const t of slots) g.slots.add(t), [...ids].forEach((id) => g.ids.add(id));
    else groups.push({ slots, ids });
  }
  return groups;
}

/** Fits the colors to distinct pieces, then checks whether turns can reach the fit. */
export function fitColors(shape: State, colors: FaceColors): Fit {
  const rules = editorRules(shape.puzzle);
  const strict = attempt(shape, colors, rules.pose);
  // Colors say where pieces are, not how the puzzle is held: the fit keeps the hold
  // (point down on a Pyraminx), which names its turns and views.
  if (strict.state) strict.state.over = shape.over;
  const incomplete = unfinished(colors, strict.slots);
  if (strict.state) {
    if (incomplete && rules.needsEveryColor) return { level: "possible", state: null, problems: [] };
    const reach = rules.reachable(shape, colors, { ...strict, state: strict.state });
    if (reach.state) return { level: "reachable", state: reach.state, problems: [] };
    return { level: "possible", state: strict.state, problems: reach.problems ?? [reach.problem] };
  }

  const loose = rules.colorRuleFace ? attempt(shape, colors, anyPose) : null;
  const looseState = loose?.state ?? null;
  if (looseState) looseState.over = shape.over;
  const failed = loose && !looseState ? loose : strict;
  const pose = failed === strict ? rules.pose : anyPose;
  const priority = rules.priorityProblems?.(shape, colors) ?? [];
  const named = new Set(priority.flatMap((p) => p.slots));
  const other = colorProblems(shape, colors, rules, failed, pose, !!looseState, incomplete);
  return {
    level: looseState ? "pieces" : null,
    state: looseState,
    problems: [...priority, ...other.filter((p) => !p.slots.some((t) => named.has(t)))],
  };
}

function colorProblems(
  shape: State, colors: FaceColors, rules: ColorRules, failed: ReturnType<typeof attempt>,
  pose: PoseRule, looseFit: boolean, incomplete: boolean,
): Problem[] {
  const problems: Problem[] = [];
  // Whether turns can reach a position showing these colors: what a hint's fixes are checked by.
  const reaches = (tried: FaceColors) => {
    const fit = attempt(shape, tried, rules.pose);
    return !!fit.state && !!rules.reachable(shape, tried, { ...fit, state: fit.state }).state;
  };
  for (const s of failed.slots) {
    if (failed.cand.get(s)!.length) continue;
    const cs = shownColors(colors, s);
    const kind = kindOf(shape, s);
    const text = looseFit ? `No piece has ${listColors(cs)} arranged this way` : noPiece(shape, rules, s, cs);
    const hint = missingColors(rules, shape, colors, [s], 1, reaches) ?? swapHint(shape, colors, s, rules.pose);
    const p = hinted(text, [s], hint, looseFit ? "One of its stickers has the wrong color" : undefined);
    // The halo outlines the whole piece. Show turns to the ring on its one sticker.
    const face = [...Array(PAINT_FACES).keys()].find((d) => shownSticker(colors[s * PAINT_FACES + d]));
    if (cs.length === 1 && oneSticker(shape.puzzle, kind) && face !== undefined) p.marks ??= [{ slot: s, face }];
    problems.push(p);
  }
  if (problems.length) return problems;

  // Find conflicts among finished pieces, so unfinished pieces don't broaden the group.
  const groups = competing(incomplete ? attempt(shape, colors, pose, true) : failed);
  for (const g of groups) {
    const spots = [...g.slots];
    const shown = new Set(spots.map((t) => listColors(shownColors(colors, t))));
    const n = cap(numberWord(spots.length)), k = numberWord(g.ids.size);
    const kind = rules.kindNames[kindOf(shape, spots[0])][1];
    const hint = missingColors(rules, shape, colors, spots, spots.length - g.ids.size, reaches);
    if (looseFit) {
      const out = new Set(spots.map((t) => colors[t * PAINT_FACES + rules.colorRuleFace!(t)]));
      const [o] = out;
      const text = out.size === 1 && shownSticker(o) && shown.size === 1
        ? `${n} ${kind} look the same, but the puzzle has only ${k} like that`
        : `${n} ${kind} can't all be right at once`;
      problems.push(hinted(text, spots, hint, "One of them has a sticker with the wrong color"));
    } else if (shown.size === 1) {
      problems.push(hinted(`${n} ${kind} are ${[...shown][0]}, but there can be only ${k} like that`, spots, hint));
    } else {
      problems.push(hinted(`${n} ${kind} have colors that only ${k} can have`, spots, hint, "At least one of them has a sticker with the wrong color"));
    }
  }
  return problems;
}

const shownSticker = (c: FaceColors[number]): c is Color => !!c && c !== UNPAINTED;

function editorRules(puzzle: PuzzleDef): ColorRules {
  const rules = EDITOR_RULES.get(puzzle);
  if (rules?.tool !== "colors") throw new Error(`No editor rules for coloring ${puzzle.name}`);
  return rules;
}

/** The position drawn during placement, with the untouched spots still to match. */
export interface PlacementDraft {
  position: State;
  /** Ordered by when each spot was last matched. */
  matched: Set<number>;
}

export type Placement = { id: number; ori: number };

export function placementDraft(start: State): PlacementDraft {
  return { position: start.clone(), matched: new Set() };
}

export function placementName(puzzle: PuzzleDef, id: number): string {
  return pieceName(EDITOR_RULES.get(puzzle)!, puzzle.pieces[id]);
}

/** The allowed placements, grouped by piece. Placed pieces stay available for corrections. */
export function placementChoices(draft: PlacementDraft, slot: number) {
  const { position, matched } = draft;
  const { puzzle } = position;
  const rules = EDITOR_RULES.get(puzzle);
  const choices = { available: [] as Placement[], placed: [] as Placement[] };
  if (rules?.tool !== "placements" || !puzzle.slotPos[slot]) return choices;
  const taken = new Set([...matched].filter((s) => s !== slot).map((s) => position.occ[s]));
  const ids = [...puzzle.pieces].sort((a, b) => pieceStickerColors(b).length - pieceStickerColors(a).length);
  for (const { id } of ids) {
    const group = taken.has(id) ? choices.placed : choices.available;
    const seen = new Set<number>();
    for (const ori of ALL_ROTS) {
      if (!rules.pose(puzzle, slot, id, ori)) continue;
      const appearance = puzzle.orientedAppearance[id * NUM_ROT + ori];
      if (!seen.has(appearance)) group.push({ id, ori }), seen.add(appearance);
    }
  }
  return choices;
}

export function setPlacement(draft: PlacementDraft, slot: number, { id, ori }: Placement): boolean {
  const { position } = draft;
  const { puzzle } = position;
  const rules = EDITOR_RULES.get(puzzle);
  if (rules?.tool !== "placements" || !puzzle.slotPos[slot] || !puzzle.pieces[id] || !ROTATIONS[ori] ||
      !rules.pose(puzzle, slot, id, ori)) return false;
  position.occ[slot] = id;
  position.ori[slot] = ori;
  draft.matched.delete(slot);
  draft.matched.add(slot);
  return true;
}

/** Duplicate pieces are certain as soon as both spots are matched. Missing pieces are
 * certain only after all spots are matched, and turn constraints require a whole set. */
export function fitPlacements(draft: PlacementDraft): Fit {
  const { position, matched } = draft;
  const { puzzle } = position;
  const rules = EDITOR_RULES.get(puzzle);
  if (rules?.tool !== "placements") throw new Error(`No placement editor rules for ${puzzle.name}`);
  const spots = puzzle.pieces.map((): number[] => []);
  for (const slot of matched) spots[position.occ[slot]].push(slot);
  const problems: Problem[] = [];
  for (const [id, slots] of spots.entries()) {
    if (slots.length < 2) continue;
    const name = placementName(puzzle, id);
    const colors = pieceStickerColors(puzzle.pieces[id]);
    const p = problem(`${cap(numberWord(slots.length))} spots show the ${name}. Check the marked pieces`, slots);
    // A one-sticker piece can be hard to recognize where only its plastic is showing.
    if (colors.length === 1) {
      const face = puzzle.pieces[id].faces.findIndex((f) => f.sticker);
      p.marks = slots.map((slot) => ({ slot, face }));
    }
    problems.push(p);
  }
  if (matched.size < puzzle.numSlots) return { level: null, state: null, problems };
  if (problems.length) {
    for (const [id, seats] of spots.entries()) {
      if (seats.length) continue;
      const kind = puzzle.pieces[id].kind;
      const slots = problems.flatMap((p) => p.slots).filter((s) => puzzle.pieces[position.occ[s]].kind === kind);
      problems.push(problem(`The ${placementName(puzzle, id)} isn't anywhere. Check the marked pieces`, [...new Set(slots)]));
    }
    return { level: null, state: null, problems };
  }
  const issue = rules.reachable(position);
  if (!issue) return { level: "reachable", state: position, problems: [] };
  // Invisible orientations can change the turn constraints without changing the
  // chosen pieces' appearance. Find a reachable representative of those choices.
  const equivalent = [...matched].map((s) => {
    const id = position.occ[s], appearance = puzzle.orientedAppearance[id * NUM_ROT + position.ori[s]];
    return { s, oris: ALL_ROTS.filter((ori) => rules.pose(puzzle, s, id, ori) &&
      puzzle.orientedAppearance[id * NUM_ROT + ori] === appearance) };
  }).filter(({ oris }) => oris.length > 1);
  const candidate = position.clone();
  const reachablePosition = rules.reachable;
  function find(i: number): State | null {
    if (i === equivalent.length) return reachablePosition(candidate) ? null : candidate.clone();
    const { s, oris } = equivalent[i];
    for (const ori of oris) {
      candidate.ori[s] = ori;
      const found = find(i + 1);
      if (found) return found;
    }
    return null;
  }
  const reachable = equivalent.length ? find(0) : null;
  return reachable ? { level: "reachable", state: reachable, problems: [] }
    : { level: "possible", state: position, problems: [issue] };
}

/** The colors shown by a draft, including one whose shape is unfinished. */
export function draftColors(d: Draft, paint: readonly (Color | undefined)[]): FaceColors {
  if (d.shape.puzzle.editableShape) return shapeDraftColors(d, paint);
  return Array.from({ length: d.shape.puzzle.numSlots * PAINT_FACES }, (_, i) =>
    paintExposed(d.shape, Math.floor(i / PAINT_FACES), i % PAINT_FACES) ? (paint[i] ?? UNPAINTED) : undefined,
  );
}
