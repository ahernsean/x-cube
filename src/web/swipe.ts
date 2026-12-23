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

/**
 * How a point on a piece's face starts to move when its layer turns counterclockwise about
 * `axis`, kept to the face's own plane: a swipe drags the surface it starts on, so motion
 * out of the face (toward or away from the viewer) says nothing about the swipe. Near the
 * back of a face seen at a slant, that motion would outweigh the motion along the face and
 * turn the layer the wrong way, or so fast that it spins.
 */
export function surfaceTangent(axis: readonly number[], point: readonly number[], normal: readonly number[]): [number, number, number] {
  const t = [axis[1] * point[2] - axis[2] * point[1], axis[2] * point[0] - axis[0] * point[2], axis[0] * point[1] - axis[1] * point[0]];
  const out = t[0] * normal[0] + t[1] * normal[1] + t[2] * normal[2];
  return [t[0] - out * normal[0], t[1] - out * normal[1], t[2] - out * normal[2]];
}
