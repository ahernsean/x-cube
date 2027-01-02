// Shape and sticker colors are independent choices on a puzzle with solid pieces.
import { ALL_ROTS, problem } from "./edit-common.ts";
import { turnedPose } from "./edit-fit.ts";
import { fitPlacements, type Fit, type Placement } from "./edit.ts";
import { NUM_ROT, ROTATIONS, matVec } from "./geometry.ts";
import { buildAppearances, type ShapeFace } from "./piece-faces.ts";
import { type Color, type PuzzleDef, type State } from "./puzzle.ts";

const shapeCache = new WeakMap<PuzzleDef, Uint16Array>();
function shapes(p: PuzzleDef) {
  let table = shapeCache.get(p);
  if (!table) shapeCache.set(p, table = buildAppearances(p.pieces, false));
  return table;
}
export const shapeKey = (p: PuzzleDef, id: number, ori: number) => shapes(p)[id * NUM_ROT + ori];

/** Identifies a sticker by its actual outline and normal in the spot. */
export function shapedFaceKey(face: ShapeFace, ori: number): string {
  const v = (p: readonly [number, number, number]) => matVec(ROTATIONS[ori], p).map((n) => Math.round(n * 1e8)).join(",");
  return `${v(face.normal)}:${face.vertices.map(v).sort().join(";")}`;
}
export type ShapedColors = Record<string, Color | undefined>[];
export interface ShapedDraft { position: State; colors: ShapedColors }
export function shapedDraft(position: State): ShapedDraft {
  return { position: position.clone(), colors: position.puzzle.slotPos.map((_, s) => Object.fromEntries(
    position.puzzle.pieces[position.occ[s]].faces.filter((f) => f.sticker).map((f) => [shapedFaceKey(f, position.ori[s]), f.sticker!.color]))) };
}
export function shapeChoices(draft: ShapedDraft, slot: number): Placement[] {
  const p = draft.position.puzzle, kind = p.pieces[draft.position.occ[slot]].kind;
  const seen = new Set<number>(), out: Placement[] = [];
  for (const piece of p.pieces.filter((x) => x.kind === kind)) for (const ori of ALL_ROTS) {
    if (!turnedPose(p, slot, piece.id, ori)) continue;
    const key = shapeKey(p, piece.id, ori);
    if (!seen.has(key)) seen.add(key), out.push({ id: piece.id, ori });
  }
  return out;
}
export function setShape(draft: ShapedDraft, slot: number, choice: Placement): boolean {
  const p = draft.position.puzzle;
  if (!p.pieces[choice.id] || !ROTATIONS[choice.ori] || p.pieces[choice.id].kind !== p.pieces[draft.position.occ[slot]].kind ||
      !turnedPose(p, slot, choice.id, choice.ori)) return false;
  const old = draft.colors[slot], colors: Record<string, Color | undefined> = {};
  for (const face of p.pieces[choice.id].faces) if (face.sticker) {
    const key = shapedFaceKey(face, choice.ori);
    colors[key] = old[key];
  }
  draft.colors[slot] = colors;
  draft.position.occ[slot] = choice.id;
  draft.position.ori[slot] = choice.ori;
  return true;
}
export function fitShapedColors(draft: ShapedDraft): Fit {
  const st = draft.position, p = st.puzzle;
  const blank = p.slotPos.map((_, s) => Object.values(draft.colors[s]).some((c) => !c) ? s : -1).filter((s) => s >= 0);
  if (blank.length) return { level: null, state: null, problems: [problem("Some stickers have no color yet", blank)] };
  const options = p.slotPos.map((_, s) => {
    const key = shapeKey(p, st.occ[s], st.ori[s]), kind = p.pieces[st.occ[s]].kind;
    const out: Placement[] = [], seen = new Set<string>();
    for (const piece of p.pieces.filter((x) => x.kind === kind)) for (const ori of ALL_ROTS) {
      if (!turnedPose(p, s, piece.id, ori) || shapeKey(p, piece.id, ori) !== key) continue;
      if (!piece.faces.every((f) => !f.sticker || draft.colors[s][shapedFaceKey(f, ori)] === f.sticker.color)) continue;
      const appearance = `${piece.id}/${p.orientedAppearance[piece.id * NUM_ROT + ori]}`;
      if (!seen.has(appearance)) seen.add(appearance), out.push({ id: piece.id, ori });
    }
    return out;
  });
  const empty = options.flatMap((c, s) => c.length ? [] : [s]);
  if (empty.length) return { level: null, state: null, problems: [problem(empty.length === 1
    ? "No piece has this shape and these colors" : "No pieces have these shapes and colors", empty)] };
  const order = p.slotPos.map((_, s) => s).sort((a, b) => options[a].length - options[b].length);
  const next = st.clone(), used = new Set<number>();
  let failed: Fit | null = null;
  function assign(i: number): Fit | null {
    if (i === order.length) {
      const fit = fitPlacements({ position: next, matched: new Set(order) });
      if (fit.level === "reachable") return fit;
      failed ??= fit;
      return null;
    }
    const s = order[i];
    for (const { id, ori } of options[s]) {
      if (used.has(id)) continue;
      used.add(id); next.occ[s] = id; next.ori[s] = ori;
      const fit = assign(i + 1);
      if (fit) return fit;
      used.delete(id);
    }
    return null;
  }
  const fit = assign(0);
  if (fit) return fit;
  if (failed) return failed;
  const duplicate = options.find((choices, s) => choices.length > 0 &&
    options.some((other, t) => t !== s && other.length > 0 && choices.every((c) => other.some((o) => o.id === c.id))));
  const slots = duplicate ? options.flatMap((choices, s) => choices.some((c) => duplicate.some((o) => o.id === c.id)) ? [s] : []) : [];
  return { level: null, state: null, problems: [problem("Some pieces have the same shape and colors", slots)] };
}
