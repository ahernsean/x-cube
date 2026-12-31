import { turnTable } from "./puzzle.ts";
// Search over the part of a position a stage needs. The method supplies its coordinates,
// turns, and goals. Search order and effort tie-breaking live here.

import { NUM_ROT, ROT_MUL } from "./geometry.ts";
import type { Turn } from "./puzzle.ts";
import type { SolveMotion } from "./solve-ease.ts";

const UNREACHED = 255;

/**
 * Breadth-first distances from goals over reversible transitions. A paired table
 * packs two coordinates together and advances both for each move.
 */
export function distancesTo(table: Uint16Array, goals: number[], moves: number, paired?: Uint16Array) {
  const width = paired ? paired.length / moves : 1;
  const distance = new Uint8Array(table.length / moves * width).fill(UNREACHED);
  let frontier = goals;
  for (const goal of goals) distance[goal] = 0;
  for (let depth = 1; frontier.length; depth++) {
    const more: number[] = [];
    for (const state of frontier) {
      const row = Math.floor(state / width) * moves;
      const pairedRow = state % width * moves;
      for (let move = 0; move < moves; move++) {
        const to = table[row + move] * width + (paired ? paired[pairedRow + move] : 0);
        if (distance[to] !== UNREACHED) continue;
        distance[to] = depth;
        more.push(to);
      }
    }
    frontier = more;
  }
  return distance;
}

/** Number the reachable arrangements of a few interchangeable pieces in breadth-first order. */
export function reachableArrangements<T>(start: T, moves: number, key: (value: T) => number, next: (value: T, move: number) => T) {
  const states: T[] = [];
  const edges: number[] = [];
  const index = new Map<number, number>();
  const add = (state: T) => {
    const code = key(state);
    const seen = index.get(code);
    if (seen !== undefined) return seen;
    const id = states.length;
    states.push(state);
    index.set(code, id);
    return id;
  };
  add(start);
  for (const state of states) for (let move = 0; move < moves; move++) edges.push(add(next(state, move)));
  return { states, index, edges };
}

interface Projection {
  states: ArrayLike<number>;
  /** A lower bound for each coordinate, with zero at its goal. */
  bounds: readonly Uint8Array[];
  /** Each row lists the next state for every turn in the stage. */
  transitions: readonly Uint16Array[];
  /** Some bounds depend on another coordinate as well. */
  distanceIndex?: (coordinate: number, state: number[]) => number;
}

/** Iterative deepening with a shared expansion order, optionally also taking one extra turn. */
export function projectedRoutes({
  states, bounds, transitions, distanceIndex,
}: Projection, turnCount: number, allow: (previous: number, next: number) => boolean, limits: {
  depth: number;
  routes: number;
  nodes?: number;
  extraThrough: number;
}): number[][] {
  const remaining = (state: number[]) => {
    let lower = 0;
    for (let i = 0; i < bounds.length; i++) {
      lower = Math.max(lower, bounds[i][distanceIndex ? distanceIndex(i, state) : state[i]]);
    }
    return lower;
  };
  const stack = Array.from({ length: limits.depth + 2 }, () => Array<number>(states.length).fill(0));
  stack[0] = Array.from(states);
  const found: number[][] = [], path: number[] = [];
  let nodes = 0;
  const visit = (depth: number, budget: number, prev: number) => {
    const state = stack[depth];
    const lower = remaining(state);
    if (lower === 0) {
      if (budget === 0) found.push([...path]);
      return;
    }
    if (lower > budget || found.length >= limits.routes ||
        (limits.nodes !== undefined && nodes++ > limits.nodes)) return;
    const next = stack[depth + 1];
    for (let move = 0; move < turnCount; move++) {
      if (!allow(prev, move)) continue;
      for (let i = 0; i < state.length; i++) next[i] = transitions[i][state[i] * turnCount + move];
      path.push(move);
      visit(depth + 1, budget - 1, move);
      path.pop();
    }
  };
  let depth = remaining(stack[0]);
  for (; !found.length && depth <= limits.depth; depth++) visit(0, depth, -1);
  if (found.length && depth <= limits.extraThrough) {
    nodes = 0;
    visit(0, depth, -1);
  }
  return found;
}

interface Visit<T> {
  state: T;
  cost: number;
  via?: { from: Visit<T>; move: number };
}

/** Easiest-first traversal for a finite graph with positive integer turn costs. */
export function* easiestFirst<T, K>(
  start: T, costs: readonly number[], key: (state: T) => K, next: (state: T, move: number) => T,
  additionalStarts: readonly T[] = [],
): Generator<Visit<T>> {
  const starts = [start, ...additionalStarts];
  const best = new Map<K, number>(starts.map((state) => [key(state), 0]));
  const waiting: Visit<T>[][] = [starts.map((state) => ({ state, cost: 0 }))];
  for (let cost = 0; cost < waiting.length; cost++) {
    for (const visit of waiting[cost] ?? []) {
      if (best.get(key(visit.state)) !== cost) continue;
      yield visit;
      costs.forEach((step, move) => {
        const state = next(visit.state, move);
        const seen = key(state), total = cost + step;
        if ((best.get(seen) ?? Infinity) <= total) return;
        best.set(seen, total);
        (waiting[total] ??= []).push({ state, cost: total, via: { from: visit, move } });
      });
    }
  }
}

export interface PoseAction {
  turns: Turn[];
  /** Whether the person needs to watch the pieces as the turns are made. */
  watch: boolean;
  cost: number;
}

/**
 * Breadth-first search over a few individual poses. A route uses the fewest actions
 * and is ranked by effort among all routes at that depth. Named algorithms can count
 * as one action and can be priced in the hold in which they are taught.
 */
export function shortestPoseRoute(
  motion: SolveMotion, ids: number[], start: readonly number[], accepts: (id: number, pose: number) => boolean,
  actions: readonly PoseAction[], rotation: number,
  /** Extra cost of one action right after another (CLASH_COST where their turns meet on one layer). */
  clash: (before: number, after: number) => number = () => 0,
): { moves: number[]; cost: number } | null {
  const heldPose = (pose: number) => ROT_MUL[rotation * NUM_ROT + pose];
  const visibility = (id: number, pose: number) => motion.visibilityAt(motion.poseSlots[id][heldPose(pose)]);
  const moved = actions.map(({ turns, watch }) => {
    const layers = turns.map((turn) => {
      const table = turnTable(motion.puzzle, turn);
      return { slots: new Set(table.from), rot: table.rot };
    });
    return ids.map((id) => motion.poseSlots[id].map((_, pose) => {
      let cost = 0;
      for (const { slots, rot } of layers) {
        if (slots.has(motion.poseSlots[id][pose])) pose = ROT_MUL[rot * NUM_ROT + pose];
        if (watch) cost += visibility(id, pose);
      }
      return { pose, cost };
    }));
  });
  // Each piece is counted only in the poses the actions can bring it to, so a piece
  // that can only spin in place (a center) takes 4 values in the key rather than 24.
  const reach = ids.map((_, i) => {
    const poses = [start[i]];
    for (let at = 0; at < poses.length; at++) for (const piece of moved) {
      const next = piece[i][poses[at]].pose;
      if (!poses.includes(next)) poses.push(next);
    }
    return poses;
  });
  const indexOf = reach.map((poses) => {
    const index = new Int32Array(NUM_ROT).fill(-1);
    poses.forEach((pose, k) => { index[pose] = k; });
    return index;
  });
  const powers: number[] = [];
  reach.forEach((_, i) => powers.push(i ? powers[i - 1] * reach[i - 1].length : 1));
  // The pieces' poses alone don't say what the next action costs: a clash depends on the action
  // before it too. So a visit's key also holds the group of its last action, actions grouped by
  // their clash with every next one (one group when nothing clashes), and one more for the start.
  const groupOf = new Map<string, number>();
  const group = actions.map((_, before) => {
    const row = actions.map((__, after) => clash(before, after)).join();
    if (!groupOf.has(row)) groupOf.set(row, groupOf.size);
    return groupOf.get(row)!;
  });
  const groups = groupOf.size + 1;
  const poseAt = (key: number, i: number) => Math.floor(Math.floor(key / groups) / powers[i]) % reach[i].length;
  const startKey = groups - 1;
  const targets = ids.map((id, i) => reach[i].map((pose) => accepts(id, pose)));
  const goal = (key: number) => targets.every((poses, i) => poses[poseAt(key, i)]);
  if (goal(startKey)) return { moves: [], cost: 0 };

  const transitions = actions.map(({ cost }, move) => ({
    cost,
    pieces: ids.map((_, i) => reach[i].map((pose) => {
      const step = moved[move][i][pose];
      return { index: indexOf[i][step.pose], key: indexOf[i][step.pose] * powers[i] * groups, cost: step.cost };
    })),
  }));
  // Each pair of pieces' fewest moves to accepted poses, alone. The most of these is
  // never more than the fewest moves for all of them together, so a state from which
  // they can't finish within the bound is passed over: the search finds the same
  // shortest routes, and the same cheapest among them, as one that visits every state,
  // while visiting only a few of them.
  const live = transitions.flatMap(({ cost }, move) => (cost === Infinity ? [] : [move]));
  const pairs: { i: number; j: number; stride: number; dist: Uint8Array }[] = [];
  const pairing = ids.length === 1 ? [[0, 0]] : ids.flatMap((_, i) => ids.slice(i + 1).map((__, k) => [i, i + 1 + k]));
  for (const [i, j] of pairing) {
    const ni = reach[i].length, nj = reach[j].length;
    // Breadth first from the accepted pairs, along the moves backward.
    const size = ni * nj, back: number[][] = Array.from({ length: size }, () => []);
    for (let k = 0; k < size; k++) for (const move of live) {
      const { pieces } = transitions[move];
      back[pieces[i][k % ni].index + ni * pieces[j][Math.floor(k / ni)].index].push(k);
    }
    const dist = Array.from({ length: size }, (_, k) => (targets[i][k % ni] && targets[j][Math.floor(k / ni)] ? 0 : Infinity));
    const frontier = dist.flatMap((d, k) => (d === 0 ? [k] : []));
    for (let head = 0; head < frontier.length; head++) {
      const k = frontier[head];
      for (const from of back[k]) if (dist[from] === Infinity) { dist[from] = dist[k] + 1; frontier.push(from); }
    }
    pairs.push({ i, j, stride: ni, dist: Uint8Array.from(dist, (d) => Math.min(d, 255)) });
  }
  const index = Array<number>(ids.length).fill(0);
  // Whether the pieces in poses index can all be accepted within this many more moves.
  const within = (moves: number) => {
    for (const { i, j, stride, dist } of pairs) if (dist[index[i] + stride * index[j]] > moves) return false;
    return true;
  };
  // Only the few states within the bound are visited, so they are kept by key.
  interface Visit { depth: number; cost: number; parent: number; move: number }
  const poses = Array<number>(ids.length).fill(0);
  let bound = 0;
  while (!within(bound)) if (++bound > 254) return null;
  let best = -1, seen = new Map<number, Visit>();
  for (let pruned = true; best < 0 && pruned; bound++) {
    pruned = false;
    seen = new Map([[startKey, { depth: 0, cost: ids.reduce((sum, id, i) => sum + visibility(id, start[i]), 0), parent: -1, move: -1 }]]);
    const queue = [startKey];
    for (let head = 0; head < queue.length; head++) {
      const key = queue[head], at = seen.get(key)!;
      if (best >= 0 && at.depth === seen.get(best)!.depth) break;
      for (let i = 0; i < poses.length; i++) poses[i] = poseAt(key, i);
      for (const move of live) {
        const { pieces, cost } = transitions[move];
        let next = group[move], total = at.cost + cost + (at.move >= 0 ? clash(at.move, move) : 0);
        for (let i = 0; i < poses.length; i++) {
          const step = pieces[i][poses[i]];
          next += step.key;
          total += step.cost;
          index[i] = step.index;
        }
        if (!within(bound - at.depth - 1)) { pruned = true; continue; }
        const visit = seen.get(next);
        if (visit && (visit.depth <= at.depth || visit.cost <= total)) continue;
        if (!visit) queue.push(next);
        seen.set(next, { depth: at.depth + 1, cost: total, parent: key, move });
        if (goal(next) && (best < 0 || total < seen.get(best)!.cost)) best = next;
      }
    }
  }
  if (best < 0) return null;
  const moves: number[] = [];
  for (let at = seen.get(best)!; at.parent >= 0; at = seen.get(at.parent)!) moves.push(at.move);
  return { moves: moves.reverse(), cost: seen.get(best)!.cost };
}
