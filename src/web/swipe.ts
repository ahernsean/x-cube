import { rotationAbout, type PuzzleDef } from "../core/puzzle.ts";

export interface SwipeLayer { def: number; complement: boolean }

/** Choose the smallest containing layer, or the complement of the nearest offered
 * layer if the axis has none. A complement requires a whole-puzzle symmetry. */
export function swipeLayers(puzzle: PuzzleDef, slot: number): SwipeLayer[] {
  const selected: { def: number; contains: boolean; distance: number }[] = [];
  const position = puzzle.slotPos[slot];
  if (!position) return [];
  puzzle.moves.forEach((move, def) => {
    if (move.kind === "rotation" || move.typedOnly || !move.slots.length) return;
    const contains = move.slots.includes(slot);
    const projection = (p: readonly number[]) => p.reduce((sum, n, i) => sum + n * move.axis[i], 0);
    const here = projection(position);
    const distance = contains ? 0 : move.slots.reduce((closest, s) => Math.min(closest, Math.abs(projection(puzzle.slotPos[s]) - here)), Infinity);
    const at = selected.findIndex(({ def: previous }) => puzzle.moves[previous].axis.every((v, i) => v === move.axis[i]));
    if (at < 0) { selected.push({def, contains, distance}); return; }
    const prior = selected[at], priorMove = puzzle.moves[prior.def];
    if ((contains && !prior.contains) || (contains === prior.contains &&
        (distance < prior.distance - 1e-9 || (Math.abs(distance - prior.distance) < 1e-9 && move.slots.length < priorMove.slots.length))))
      selected[at] = {def, contains, distance};
  });
  return selected.flatMap<SwipeLayer>(({def, contains}) => {
    if (contains) return [{def, complement: false}];
    const move = puzzle.moves[def];
    try {
      const rot = rotationAbout(move.axis, 2 * Math.PI / move.order);
      return puzzle.symmetries.includes(rot) && puzzle.symmetryTurns.some(entry => entry.rotation === rot) ? [{def, complement: true}] : [];
    } catch {
      return [];
    }
  });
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
