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
): Generator<Visit<T>> {
  const best = new Map([[key(start), 0]]);
  const waiting: Visit<T>[][] = [[{ state: start, cost: 0 }]];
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
): { moves: number[]; cost: number } | null {
  const powers = ids.map((_, i) => NUM_ROT ** i);
  const capacity = NUM_ROT ** ids.length;
  const poseAt = (state: number, i: number) => Math.floor(state / powers[i]) % NUM_ROT;
  const heldPose = (pose: number) => ROT_MUL[rotation * NUM_ROT + pose];
  const visibility = (id: number, pose: number) => motion.visibilityAt(motion.poseSlots[id][heldPose(pose)]);
  const startKey = start.reduce((key, pose, i) => key + pose * powers[i], 0);
  const targets = ids.map((id) => Array.from({ length: NUM_ROT }, (_, pose) => accepts(id, pose)));
  const goal = (key: number) => targets.every((poses, i) => poses[poseAt(key, i)]);
  if (goal(startKey)) return { moves: [], cost: 0 };

  const transitions = actions.map(({ turns, watch, cost }) => {
    const layers = turns.map((turn) => {
      const table = motion.puzzle.turnTables[turn.def * 3 + turn.amount - 1];
      return { slots: new Set(table.from), rot: table.rot };
    });
    const pieces = ids.map((id, i) => motion.poseSlots[id].map((_, pose) => {
      let cost = 0;
      for (const { slots, rot } of layers) {
        if (slots.has(motion.poseSlots[id][pose])) pose = ROT_MUL[rot * NUM_ROT + pose];
        if (watch) cost += visibility(id, pose);
      }
      return { key: pose * powers[i], cost };
    }));
    return { pieces, cost };
  });
  const queue = new Int32Array(capacity);
  const parent = new Int32Array(capacity);
  const depth = new Uint16Array(capacity);
  const costs = new Float64Array(capacity);
  const actionAt = new Uint16Array(capacity);
  const poses = Array<number>(ids.length).fill(0);
  queue[0] = startKey;
  depth[startKey] = 1;
  costs[startKey] = ids.reduce((sum, id, i) => sum + visibility(id, start[i]), 0);
  let end = 1, best = -1;
  for (let head = 0; head < end; head++) {
    const key = queue[head];
    if (best >= 0 && depth[key] === depth[best]) break;
    for (let i = 0; i < poses.length; i++) poses[i] = poseAt(key, i);
    for (let move = 0; move < transitions.length; move++) {
      const { pieces, cost } = transitions[move];
      if (cost === Infinity) continue;
      let next = 0, total = costs[key] + cost;
      for (let i = 0; i < poses.length; i++) {
        const step = pieces[i][poses[i]];
        next += step.key;
        total += step.cost;
      }
      if (depth[next] && (depth[next] <= depth[key] || costs[next] <= total)) continue;
      if (!depth[next]) queue[end++] = next;
      depth[next] = depth[key] + 1;
      parent[next] = key;
      costs[next] = total;
      actionAt[next] = move;
      if (goal(next) && (best < 0 || total < costs[best])) best = next;
    }
  }
  if (best < 0) return null;
  const moves: number[] = [];
  for (let at = best; at !== startKey; at = parent[at]) moves.push(actionAt[at]);
  return { moves: moves.reverse(), cost: costs[best] };
}
