import type { PuzzleDef } from "../core/puzzle.ts";

/** The smallest offered layer at the slot for each distinct move axis.
 * Equal-sized layers on an axis use the first move in puzzle order. */
export function swipeLayers(puzzle: PuzzleDef, slot: number): number[] {
  const layers: number[] = [];
  if (slot < 0) return layers;
  puzzle.moves.forEach((move, i) => {
    if (move.kind === "rotation" || move.typedOnly || !move.slots.includes(slot)) return;
    const at = layers.findIndex((j) => puzzle.moves[j].axis.every((v, k) => v === move.axis[k]));
    if (at < 0) layers.push(i);
    else if (move.slots.length < puzzle.moves[layers[at]].slots.length) layers[at] = i;
  });
  return layers;
}
