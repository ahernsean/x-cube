import type * as Three from "three";
import { DIRS, ROTATIONS, cubeAxisIndex, matVec, type Vec3 } from "../core/geometry.ts";
import { State, applyTurn, type Color, type PuzzleDef, type Turn } from "../core/puzzle.ts";
import { guideMotion } from "../core/solve-effects.ts";
import type { SolveStep } from "../core/solve.ts";
import { hasColor, type ShapeFace } from "../core/piece-faces.ts";
import { centroid, dot, subtract } from "../core/polyhedron.ts";

// The step guide's paths: where each piece a step moves goes, as a curve in the puzzle's
// frame, and which of its stickers the path follows. Geometry only, with no scene, so the
// unit tests check the routes (test/guide-paths.test.ts) and the Lab draws them.

/**
 * How far a turn goes about the + direction of its axis, in radians. A half turn goes the
 * way its face's quarter turn goes (R2 as R twice, clockwise seen from the right), so the
 * animation and the step's arrows agree.
 */
export function turnAngle(P: PuzzleDef, t: Turn): number {
  const move = P.moves[t.def];
  return move.ccw * (t.amount > move.order / 2 ? t.amount - move.order : t.amount) * (2 * Math.PI / move.order);
}

/** One sticker's path through a step: from a slot and the direction it faces there, to a slot and facing. */
export interface StickerPath {
  from: number;
  startFace: GuideFace;
  to: number;
  endFace: GuideFace;
  /** The sticker on this piece whose path is drawn. */
  face: number;
  /** The sticker's color, or null for the neutral path of a piece with no sticker. */
  color: Color | null;
  /** Whether this is the arrow of a whole layer's turn, which has no flying copy. */
  layer?: boolean;
  /** The other pieces flying with it as one unit: each one's id, how it is turned, and where it is from this one (in slots). */
  unit?: { piece: number; ori: number; offset: Vec3 }[];
  /**
   * For a piece that stays in its spot and only turns: the axis it turns about (out from
   * the puzzle's center through the spot) and how far, in radians (right-handed about the
   * axis). The curve is then the stem from the piece out to the turn's glyph.
   */
  twist?: { axis: Vec3; angle: number };
  /** Whether the piece ends solved: in its place, turned as solved (drawn with a ring). */
  lands: boolean;
  /** Whether it is only passing through: a cycle moves it, but not to where it ends up solved (drawn dashed). */
  dashed: boolean;
  /** The piece, and how it is turned before and after. */
  piece: number;
  fromOri: number;
  toOri: number;
  /** The route drawn (see route), how many of its sampled points are inside the puzzle, and how far it leaves the room the 3D view shows. */
  curve: any;
  hits: number;
  out: number;
  /** How much the route turns in all, in radians. */
  turning: number;
  /** The most its heading turns over one piece's width, in radians. */
  bend: number;
  /** For a path along one turn of its layer, that turn. */
  spin?: Spin;
  /** For a path that follows the whole piece (face -1, no color), the way it faces out, in the piece's own frame. */
  outward?: Vec3;
  /** For a piece one turn of its layer moves, that turn, whatever its path: the flying copy turns the way it goes. */
  turn?: Spin;
}

/**
 * A piece's move through a step as one turn: about this axis (a unit vector along x, y or
 * z) by this angle (radians, right-handed). Its path then follows that turn, as a hand
 * turning the layer would move it, rather than the shortest way around the puzzle.
 */
export interface Spin {
  axis: Vec3;
  angle: number;
}

export interface GuideFace {
  slot: number;
  point: Vec3;
  normal: Vec3;
}

/** The step guide's path settings, fixed but changed by the probe's `setGuideSetting` for tests.
 * circleLift: how far off the puzzle, in pieces, the path of a piece one turn moves rises as it
 * goes around its circle. arrowDepth: how far inside a flying piece, in pieces, its path runs
 * while it flies, so the piece passes along the path rather than over it (at 0 the path runs on
 * the piece's outer face); on a circle the piece rises this much more than its path. */
export const GUIDE_PATHS = { circleLift: 0.4, arrowDepth: 0.2 };

/** A turn-in-place disc's stem, in multiples of its piece's size: 0.9 piece lengths for a 3x3x3's pieces. */
export const STEM_PER_SIZE = 0.9;

/**
 * A piece's size: the edge of a cube of the same volume (1 for a 3x3x3's pieces, about 0.49 for a
 * Pyraminx tip). Its faces are a closed solid, so the volume is the sum of the cones from any
 * point to its faces; a face's winding doesn't matter, as each cone is taken positive.
 */
export function pieceSize(faces: readonly ShapeFace[]): number {
  const all = faces.flatMap(({ vertices }) => vertices);
  const middle = all.reduce((sum, v) => [sum[0] + v[0] / all.length, sum[1] + v[1] / all.length, sum[2] + v[2] / all.length], [0, 0, 0]);
  let volume = 0;
  for (const { vertices } of faces) {
    const [a, ...rest] = vertices.map((v) => subtract(v, middle as Vec3));
    for (let i = 0; i + 1 < rest.length; i++) {
      const b = rest[i], c = rest[i + 1];
      volume += Math.abs(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return Math.cbrt(volume);
}

/** The path functions, made with three.js's math: the page's copy, or the package in the tests. */
export function guidePaths(THREE: typeof Three) {
  /** Face normals whose direction points toward the fixed camera in Home. */
  function homeFacingFaces(P: PuzzleDef): Vec3[] {
    const home = new THREE.Quaternion(...P.views.home);
    return P.views.faceDirs.filter((normal) => new THREE.Vector3(...normal).applyQuaternion(home).z > 1e-6);
  }

  /**
   * The way a plain circle lifts off its sticker: the sticker's facing, square to the turn's
   * axis, so the whole circle stays in one plane across the axis, in its layer (a tipped Axis
   * Cube sticker's own facing took it toward the next layer before it went around). A sticker
   * facing along the axis lifts along it, and the circle runs in a plane above its layer.
   */
  function circleLift(normal: any, axis: any): any {
    const across = normal.clone().projectOnPlane(axis);
    return across.length() > 0.3 ? across.normalize() : normal.clone();
  }



  /**
   * For each piece whose move through a step, from where it starts to where it ends (the
   * regrip undone), matches a turn about a move axis, that turn: a turn
   * of its layer would take it there, however many turns the step really makes.
   */
  function singleTurnSpins(st: State, step: SolveStep, after: State): Map<number, Spin> {
    const P = st.puzzle;
    const spins = new Map<number, Spin>();
    st.occ.forEach((id, s) => {
      if (id < 0) return;
      const to = after.occ.indexOf(id);
      const q = oriQuaternion(after.ori[to]).multiply(oriQuaternion(st.ori[s]).invert());
      const v = new THREE.Vector3(q.x, q.y, q.z);
      const sin = v.length();
      if (sin < 1e-6) return;
      v.divideScalar(sin);
      const k = [0, 1, 2].find((i) => Math.abs(v.getComponent(i)) > 1e-6)!;
      if (v.getComponent(k) < 0) v.negate();
      const matchingMove = P.moves.find((move) => Math.abs(new THREE.Vector3(...move.axis).dot(v)) > 1 - 1e-6);
      if (!matchingMove) return;
      const exactAxis = new THREE.Vector3(...matchingMove.axis);
      if (exactAxis.dot(v) < 0) exactAxis.negate();
      v.copy(exactAxis);
      let angle = 2 * Math.atan2(sin, q.w) * Math.sign([q.x, q.y, q.z][k]);
      if (angle > Math.PI + 1e-6) angle -= 2 * Math.PI;
      if (angle < -Math.PI - 1e-6) angle += 2 * Math.PI;
      // The first turn about this axis that moves the piece (in D F U2, the U2
      // that carries a top piece, not the D). A half turn goes the way it goes.
      const sim = st.clone();
      const turn = step.turns.find((x) => {
        const was = sim.occ.indexOf(id), wasOri = sim.ori[was];
        applyTurn(sim, x);
        const now = sim.occ.indexOf(id), axis = new THREE.Vector3(...P.moves[x.def].axis);
        return P.moves[x.def].kind !== "rotation" && Math.abs(axis.dot(v)) > 1 - 1e-6 && (now !== was || sim.ori[now] !== wasOri);
      });
      if (turn && Math.abs(Math.abs(angle) - Math.PI) < 1e-3) {
        const move = P.moves[turn.def];
        angle = Math.PI * Math.sign(turnAngle(P, turn) * v.dot(new THREE.Vector3(...move.axis)));
      }
      spins.set(id, { axis: v.toArray() as Vec3, angle });
    });
    return spins;
  }

  /** A piece orientation (an index into ROTATIONS) as a quaternion. */
  function oriQuaternion(ori: number) {
    const m = ROTATIONS[ori];
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1));
  }


  function stickerFace(P: PuzzleDef, piece: number, face: number): ShapeFace | undefined {
    return P.pieces[piece]?.faces.find(({ sticker }) => sticker?.index === face);
  }

  function guideFace(P: PuzzleDef, slot: number, orientation: number, face: ShapeFace): GuideFace {
    const pose = ROTATIONS[orientation];
    const center = matVec(pose, centroid(face.vertices));
    const [x, y, z] = P.slotPos[slot];
    return { slot, normal: matVec(pose, face.normal), point: [x + center[0], y + center[1], z + center[2]] };
  }

  /** The planes of each piece in the puzzle frame, for path clearance and view occlusion. */
  function guideSolids(st: State) {
    const P = st.puzzle;
    return P.pieces.map(({ id, faces }) => {
      const slot = st.occ.indexOf(id), pose = ROTATIONS[st.ori[slot]];
      const pos = P.slotPos[slot];
      const planes = faces.map(({ normal, vertices }) => {
        const n = matVec(pose, normal);
        return { n, bound: dot(n, pos) + dot(normal, vertices[0]) };
      });
      const radius = Math.max(...faces.flatMap(({ vertices }) => vertices.map(([x, y, z]) => Math.hypot(x, y, z))));
      return { slot, pos, planes, radius };
    });
  }

  /** Signed distance to the most violated plane, a conservative clearance from a convex piece. */
  function solidClearance(planes: ReturnType<typeof guideSolids>[number]["planes"], x: number, y: number, z: number) {
    let distance = -Infinity, normal = DIRS[0];
    for (const { n, bound } of planes) {
      const d = n[0] * x + n[1] * y + n[2] * z - bound;
      if (d > distance) { distance = d; normal = n; }
    }
    return { distance, normal };
  }

  /**
   * A route from a sticker, as it faces before the step, to the face it will be on: it leaves
   * nearly straight out of the sticker and arrives nearly straight onto that face. Of a few
   * routes (the short way around the puzzle and, for ends on opposite sides, ways by each of
   * the six directions), each pulled tight around the puzzle, the one costing least is taken:
   * leaving the room the 3D view shows costs sixty for each piece out, a stretch inside the
   * puzzle eight times its length, and each radian of turning 0.6. `hits` counts the sampled
   * points that are inside the puzzle, away from the route's ends; `effort` is the route's
   * place in the list; `length` its length; `turning` how much it turns in all.
   */

  function route(st: State, start: GuideFace, end: GuideFace, solids: ReturnType<typeof guideSolids> | undefined, spin?: Spin) {
    const P = st.puzzle;
    const n0 = new THREE.Vector3(...start.normal), n1 = new THREE.Vector3(...end.normal);
    const a = new THREE.Vector3(...start.point).addScaledVector(n0, 0.02);
    const b = new THREE.Vector3(...end.point).addScaledVector(n1, 0.02);
    // At the fitted view this is about how far the tightest viewport reaches from the
    // puzzle's center. Zoom changes the projection, not the path: it stays attached to
    // the stickers and the canvas clips any part that leaves the view.
    const ROOM = 3.1;
    // A route may go this much farther where it has to (it costs), to round a piece that
    // nearly reaches the edge of the view without a tight bend.
    const SLACK = 0.4;
    // A route keeps this far from every piece, except near its ends, where it need only
    // be LEAN times as far from them as from the end, as a piece beside the end leaves
    // room for a route within 45 degrees of straight out.
    const MARGIN = 0.32, LEAN = 0.7, POINTS = 40;
    // The future sticker can land where a piece is now. Omit the body covering
    // that endpoint when routing; the drawing still ghosts the hidden part.
    const boxGrid = (keep: (slot: number) => boolean = () => true) => {
      const p1 = P.slotPos[end.slot];
      const beyond = P.slotAtXYZ(p1[0] + end.normal[0], p1[1] + end.normal[1], p1[2] + end.normal[2]);
      const solid = new Uint8Array(125);
      solid[62] = 1; // The core joins the centers.
      st.occ.forEach((id, s) => id >= 0 && s !== beyond && keep(s) && (solid[(P.slotPos[s][0] + 2) * 25 + (P.slotPos[s][1] + 2) * 5 + P.slotPos[s][2] + 2] = 1));
      return solid;
    };
    const FAR = 1;
    const away = new THREE.Vector3();
    const obstacles = solids?.filter(({ planes }) => solidClearance(planes, b.x, b.y, b.z).distance > 0);
    const convexClearance = (p: any, among = obstacles!) => {
      let best = FAR;
      for (const { pos, planes, radius } of among) {
        if (Math.abs(p.x - pos[0]) > radius + best || Math.abs(p.y - pos[1]) > radius + best || Math.abs(p.z - pos[2]) > radius + best) continue;
        const { distance, normal } = solidClearance(planes, p.x, p.y, p.z);
        if (distance < best) {
          best = Math.max(0, distance);
          away.set(...normal);
        }
      }
      return best;
    };
    // Unit cells have exact, cheap distance queries against their box-shaped pieces.
    const solid = obstacles ? undefined : boxGrid();
    const gridClearance = (p: any, solid: Uint8Array) => {
      let best = FAR * FAR;
      const cx = Math.round(p.x), cy = Math.round(p.y), cz = Math.round(p.z);
      for (let i = cx - 1; i <= cx + 1; i++) {
        if (i < -2 || i > 2) continue;
        const x = Math.max(Math.abs(p.x - i) - 0.5, 0);
        for (let j = cy - 1; j <= cy + 1; j++) {
          if (j < -2 || j > 2) continue;
          const y = Math.max(Math.abs(p.y - j) - 0.5, 0);
          for (let k = cz - 1; k <= cz + 1; k++) {
            if (k < -2 || k > 2 || !solid[(i + 2) * 25 + (j + 2) * 5 + k + 2]) continue;
            const z = Math.max(Math.abs(p.z - k) - 0.5, 0);
            const d = x * x + y * y + z * z;
            if (d < best) (best = d, away.set(Math.sign(p.x - i) * x, Math.sign(p.y - j) * y, Math.sign(p.z - k) * z));
          }
        }
      }
      best = Math.sqrt(best);
      if (best > 1e-6) away.divideScalar(best);
      else away.copy(p).normalize(); // inside a piece: out from the puzzle's center
      return best;
    };
    const clearance = solid ? (p: any) => gridClearance(p, solid) : (p: any) => convexClearance(p);
    // A route starts as an arc well outside the puzzle and is then pulled tight like an
    // elastic band: each point moves toward the middle of its neighbors, and back out of
    // whatever it is pulled into. So it ends as the shortest way of its kind around the
    // puzzle, straight where nothing is near and rounded (by MARGIN) where it bends
    // around a piece.
    const tighten = (pts: any[]) => {
      const mid = new THREE.Vector3();
      for (let pass = 0; pass < 120; pass++)
        for (let i = 1; i < pts.length - 1; i++) {
          const p = pts[i];
          p.lerp(mid.addVectors(pts[i - 1], pts[i + 1]).multiplyScalar(0.5), 0.5);
          for (let k = 0; k < 3; k++) {
            const need = Math.min(MARGIN, LEAN * Math.min(p.distanceTo(a), p.distanceTo(b)));
            const d = clearance(p);
            if (d >= need) break;
            p.addScaledVector(away, d > 1e-6 ? need - d : 0.15);
          }
          if (p.length() > ROOM + SLACK) p.setLength(ROOM + SLACK);
          upright(p);
        }
      return pts;
    };
    // Near its ends a route stays inside a 45 degree cone around straight out of the
    // sticker (and straight onto the new face): a point that leans more is lifted onto the
    // cone. Beyond CONE of the end the route is free.
    const CONE = 0.9, COS = Math.SQRT1_2;
    const offset = new THREE.Vector3();
    const upright = (p: any) => {
      for (const [end, n] of [[a, n0], [b, n1]] as [any, any][]) {
        offset.subVectors(p, end);
        const r = offset.length();
        if (r < 1e-6 || r > CONE) continue;
        const along = offset.dot(n);
        if (along >= COS * r) continue;
        // Keep the sideways part, and raise the outward part until the lean is 45 degrees.
        const side = offset.addScaledVector(n, -along).length();
        p.copy(end).addScaledVector(n, Math.max(side, 1e-3) * (COS / Math.sqrt(1 - COS * COS))).add(offset);
      }
    };
    // A band pulled tight turns sharply where it wraps around a piece's edge. So the
    // tight route is then let spring like a stiff rod: each point moves to lessen the
    // bending around it (much) and the length (a little), still kept clear of the
    // pieces. Bends spread over about WIDTH, so the route stands off a corner it rounds.
    const WIDTH = 1.6;
    const stiffen = (taut: any[]) => {
      const tight = new THREE.CatmullRomCurve3(taut, false, "centripetal");
      const length = tight.getLength();
      const n = Math.max(12, Math.min(64, Math.round(length / 0.2) + 1));
      const pts = Array.from({ length: n }, (_, i) => tight.getPointAt(i / (n - 1)));
      const bend = 0.06, pull = bend * (length / (n - 1) / WIDTH) ** 2;
      const lap = pts.map(() => new THREE.Vector3());
      const mid = new THREE.Vector3();
      for (let pass = 0; pass < 700; pass++) {
        for (let i = 1; i < n - 1; i++) lap[i].copy(pts[i - 1]).addScaledVector(pts[i], -2).add(pts[i + 1]);
        for (let i = 1; i < n - 1; i++) {
          const p = pts[i];
          p.addScaledVector(lap[i], pull + 2 * bend).addScaledVector(lap[i - 1], -bend).addScaledVector(lap[i + 1], -bend);
          // Convex: away from its ends a route never bows in toward the puzzle. A point
          // nearer the puzzle's center than the middle of its neighbors moves out to there.
          if (i > 2 && i < n - 3) {
            mid.addVectors(pts[i - 1], pts[i + 1]).multiplyScalar(0.5).sub(p);
            if (mid.dot(p) > 0) p.add(mid);
          }
          for (let k = 0; k < 3; k++) {
            const need = Math.min(MARGIN, LEAN * Math.min(p.distanceTo(a), p.distanceTo(b)));
            const d = clearance(p);
            if (d >= need) break;
            p.addScaledVector(away, d > 1e-6 ? need - d : 0.15);
          }
          if (p.length() > ROOM + SLACK) p.setLength(ROOM + SLACK);
          upright(p);
        }
      }
      return pts;
    };
    // A piece whose move is one turn follows a plain circle about the turn's axis, as the
    // layer turns it, whatever is around it, even where it passes behind other pieces (drawn
    // faintly there): it says "the piece only turns about this axis" (the owner's rule, in
    // the `lab-solve-guide` skill). The sticker's middle is lifted off square to the axis (`circleLift`), and
    // the path rounds into the circle and out of it along a quarter circle as wide as the
    // lift. It is laid out flat, with the swing's length measured at the lift's height, then
    // wrapped around the axis; each point carries how far around it is (`share`), its lift
    // and the way it lifts (`out`), which a full-size flying piece follows.
    const spinRoute = spin ? (() => {
      const axis = new THREE.Vector3(...spin.axis);
      // The path rises by the circle lift; the piece by the arrow depth more, so the path
      // runs inside the piece as it passes. (A path lowered instead rose too little to round
      // into its circle: it bent over 50 degrees a stride and left its sticker at a slant.)
      // Each point keeps both: `lift` for the path, `copyLift` for the piece.
      const lift = GUIDE_PATHS.circleLift, copyLift = lift + GUIDE_PATHS.arrowDepth, out = circleLift(n0, axis);
      const swing = Math.abs(spin.angle), sign = Math.sign(spin.angle);
      const top = a.clone().addScaledVector(out, lift);
      const radius = Math.max(0.3, top.clone().sub(axis.clone().multiplyScalar(top.dot(axis))).length());
      const wide = swing * radius;
      const r = Math.min(lift, wide / 2);
      const legs = [lift - r, (Math.PI / 2) * r, wide - 2 * r, (Math.PI / 2) * r, lift - r];
      const whole = legs.reduce((x, y) => x + y, 0);
      return Array.from({ length: POINTS }, (_, i) => {
        let s = (i / (POINTS - 1)) * whole, leg = 0;
        while (leg < legs.length - 1 && s > legs[leg]) s -= legs[leg++];
        const f = r > 0 ? s / r : 0;
        const [x, y] = [
          [0, s],
          [r - r * Math.cos(f), lift - r + r * Math.sin(f)],
          [r + s, lift],
          [wide - r + r * Math.sin(f), lift - r + r * Math.cos(f)],
          [wide, lift - r - s],
        ][leg];
        const share = wide ? x / wide : 0;
        const q = new THREE.Quaternion().setFromAxisAngle(axis, sign * swing * share);
        return Object.assign(a.clone().applyQuaternion(q).addScaledVector(out.clone().applyQuaternion(q), y), { share, lift: y, copyLift: y * (copyLift / lift), out });
      });
    })() : null;
    // The arcs to start from: the short way around, and for ends on opposite sides of the
    // puzzle, by way of each of the six directions.
    const u0 = a.clone().normalize(), u1 = b.clone().normalize();
    const opposite = u0.dot(u1) < -0.3;
    const vias = spinRoute ? [] : [null, ...DIRS.map((v) => new THREE.Vector3(...v)).filter((v) => opposite && v.dot(u0) < 0.8 && v.dot(u1) < 0.8)];
    const routes: any[][] = [];
    for (const via of vias) {
      if (!via && u0.dot(u1) < -0.95) continue; // straight across: no short way around
      const stops = via ? [u0, via, u1] : [u0, u1];
      const angles = stops.slice(1).map((u, k) => stops[k].angleTo(u));
      const whole = angles.reduce((x, y) => x + y, 0);
      const pts: any[] = [];
      for (let i = 0; i < POINTS; i++) {
        const t = i / (POINTS - 1);
        let turn = t * whole, leg = 0;
        while (leg < angles.length - 1 && turn > angles[leg]) turn -= angles[leg++];
        const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(stops[leg], stops[leg + 1]), angles[leg] ? turn / angles[leg] : 0);
        const flat = a.length() + (b.length() - a.length()) * t;
        pts.push(stops[leg].clone().applyQuaternion(q).multiplyScalar(flat + (3 - flat) * Math.sin(Math.PI * t)));
      }
      pts[0].copy(a);
      pts[POINTS - 1].copy(b);
      routes.push(tighten(pts));
    }
    const score = (curve: any, effort: number) => {
      // Sampled evenly along its length: how much of it is inside the puzzle, how far it
      // leaves the view, and how much it turns in all.
      let hits = 0, out = 0, turning = 0, bend = 0;
      let before: any = null;
      const whole = curve.getLength();
      // The sharpest bend: how far the heading turns over one piece's width of the route.
      for (let k = 0; k + 1 <= 48 * Math.max(0, 1 - 1 / whole); k++) bend = Math.max(bend, curve.getTangentAt(k / 48).angleTo(curve.getTangentAt(Math.min(1, k / 48 + 1 / whole))));
      for (let k = 0; k <= 48; k++) {
        const pt = curve.getPointAt(k / 48);
        if (pt.distanceTo(a) > 0.45 && pt.distanceTo(b) > 0.45 && clearance(pt) < 0.1) hits++;
        out = Math.max(out, pt.length() - ROOM);
        const heading = curve.getTangentAt(k / 48);
        if (before) turning += before.angleTo(heading);
        before = heading;
      }
      // Clear of the puzzle matters most (a stretch behind it is drawn faintly, and still
      // seen), then being short, turning little and staying in view: a route can't go far
      // out of view, so a little out is better than a long way around. The turning is what
      // makes one sticker of a piece better to follow than another: one facing the way the
      // piece goes needs no bend to get started.
      const length = curve.getLength();
      const cost = Math.max(0, out) * 5 + (hits / 48) * length * 8 + length + turning * 0.6;
      return { curve, hits, effort, length, cost, out: Math.max(0, out), turning, bend };
    };
    const curve = (pts: any[]) => new THREE.CatmullRomCurve3(pts, false, "centripetal");
    if (spinRoute) return { ...score(curve(spinRoute), 0), spun: true };
    // Stiffening is the slow part, and it changes a route's cost little, so only the two
    // routes cheapest when pulled tight are stiffened, and the cheaper of those is taken.
    const tight = routes.map((pts, k) => ({ pts, cost: score(curve(pts), k).cost, k })).sort((x, y) => x.cost - y.cost);
    return { ...tight.slice(0, 2).map(({ pts, k }) => score(curve(stiffen(pts)), k)).reduce((x, y) => (y.cost < x.cost ? y : x)), spun: false };
  }

  /**
   * The slots of the extension pieces against a core corner, single edge or double edge in
   * slot s (none for any other piece): two, one and two. Inner turns carry them rigidly
   * with it, and a shape or core step has only inner turns, so the guide shows the core
   * piece and these as one unit: they keep their colors, and they fly together.
   */
  function attached(st: State, s: number): number[] {
    const P = st.puzzle;
    if (st.occ[s] < 0 || !["coreCorner", "singleEdge", "doubleEdge"].includes(P.pieces[st.occ[s]].kind)) return [];
    const p = P.slotPos[s];
    return DIRS.map((d) => P.slotAtXYZ(p[0] + d[0], p[1] + d[1], p[2] + d[2])).filter((n) => n >= 0 && st.occ[n] >= 0 && P.slotPos[n].some((v) => Math.abs(v) === 2));
  }

  /**
   * An arrow for a turn of one layer: an arc around the outside of the layer, where a
   * finger would swipe to turn it, about the layer's axis, as far around as the turn goes
   * and the way it goes, on the side the Home view sees best. None for a turn of the whole
   * puzzle.
   */
  function layerArrow(st: State, turn: Turn): StickerPath[] {
    const P = st.puzzle;
    const def = P.moves[turn.def];
    const filled = def.slots.filter((s) => st.occ[s] >= 0);
    const direction = new THREE.Vector3(...def.axis);
    const coordinate = (s: number) => direction.dot(new THREE.Vector3(...P.slotPos[s]));
    const side = def.slots.reduce((sum, s) => sum + coordinate(s), 0);
    if (Math.abs(side) < 1e-9 || !filled.length) return [];
    const out = Math.sign(side);
    // Level with the layer's pieces nearest the middle (an inner turn also holds
    // its extension), and just outside the farthest of those pieces.
    const level = Math.min(...filled.map((s) => coordinate(s) * out)) * out;
    const cardinal = cubeAxisIndex(def.axis);
    const rim = cardinal !== null ? (() => {
      const [u, v] = [0, 1, 2].filter((k) => k !== cardinal);
      return Math.max(...filled.filter((s) => Math.abs(coordinate(s) - level) < 1e-8).map((s) => Math.hypot(Math.abs(P.slotPos[s][u]) + 0.5, Math.abs(P.slotPos[s][v]) + 0.5)));
    })() : Math.max(...filled.filter((s) => Math.abs(coordinate(s) - level) < 1e-8).map((s) => new THREE.Vector3(...P.slotPos[s]).projectOnPlane(direction).length() + Math.SQRT1_2));
    const axis = direction.clone().multiplyScalar(out);
    const whole = new THREE.Quaternion().setFromAxisAngle(direction, turnAngle(P, turn));
    const toward = new THREE.Vector3(1, 0.8, 1).projectOnPlane(axis).normalize().multiplyScalar(Math.min(rim + 0.25, 3.2));
    const start = toward.applyQuaternion(new THREE.Quaternion().slerp(whole, 0.5).invert());
    const curve = new THREE.CatmullRomCurve3(Array.from({ length: 17 }, (_, k) => start.clone().applyQuaternion(new THREE.Quaternion().slerp(whole, k / 16)).addScaledVector(axis, level * out)), false, "centripetal");
    // Show turns the view by the path's ends: here the layer's middle, seen from outside.
    const center = filled.find((s) => new THREE.Vector3(...P.slotPos[s]).projectOnPlane(direction).length() < 1e-8) ?? filled[0];
    const face = { slot: center, point: P.slotPos[center], normal: axis.toArray() as Vec3 };
    return [{ from: center, startFace: face, to: center, endFace: face, face: -1, color: null, lands: false, dashed: false, layer: true, piece: -1, fromOri: 0, toOri: 0, curve, hits: 0, out: 0, turning: 0, bend: 0 }];
  }

  /**
   * The path of a piece that stays in slot s and only turns (to orientation `ori`): a stem
   * from its outermost corner or edge straight out from the puzzle's center, the way it turns
   * about, to where the turn's glyph is drawn. Nothing is ever beyond a core piece's
   * outermost corner or edge (a spot with two coordinates of +/-2 is not a slot), so the stem
   * is always clear. It follows the piece's own sticker, or none (a core double edge).
   */
  function twistPath(st: State, s: number, ori: number, d: number, unit: { piece: number; ori: number; offset: Vec3 }[], dashed: boolean, lands: boolean, spin?: Spin): StickerPath {
    const P = st.puzzle;
    const pos = P.slotPos[s];
    const axis = new THREE.Vector3(...pos).normalize();
    // The turn, as the piece sees it from outside: about the axis out through it. It never
    // moves its spot, so it is about that axis. A half turn goes the way the step's turn that
    // makes it goes (U2 as U twice, `singleTurnSpins`), or else counterclockwise.
    const q = oriQuaternion(ori).multiply(oriQuaternion(st.ori[s]).invert());
    let angle = 2 * Math.atan2(new THREE.Vector3(q.x, q.y, q.z).dot(axis), q.w);
    if (angle > Math.PI + 1e-6) angle -= 2 * Math.PI;
    if (angle < -Math.PI + 1e-6) angle += 2 * Math.PI;
    const along = spin ? axis.dot(new THREE.Vector3(...spin.axis)) : 0;
    if (Math.abs(Math.abs(angle) - Math.PI) < 1e-3 && Math.abs(along) > 0.999) angle = spin!.angle * Math.sign(along);
    const c = P.pieces[st.occ[s]];
    const surface = stickerFace(P, c.id, d);
    const fallback = { slot: s, point: pos, normal: DIRS.find((v) => dot(pos, v) > 0)! };
    const startFace = surface ? guideFace(P, s, st.ori[s], surface) : fallback;
    const endFace = surface ? guideFace(P, s, ori, surface) : fallback;
    // The piece's farthest point along that axis (a box's outermost corner or edge).
    const reach = Math.max(...c.faces.flatMap(({ vertices }) => vertices.map((v) => dot(matVec(ROTATIONS[st.ori[s]], v), axis.toArray() as Vec3))));
    const tip = new THREE.Vector3(...pos).addScaledVector(axis, reach);
    // Out by the piece's own size, so a small piece (a Pyraminx tip) keeps its disc close.
    const STEM = STEM_PER_SIZE * pieceSize(c.faces);
    const curve = new THREE.LineCurve3(tip, tip.clone().addScaledVector(axis, STEM));
    return { from: s, startFace, to: s, endFace, face: d, color: surface?.sticker?.color ?? null, lands, dashed, piece: c.id, fromOri: st.ori[s], toOri: ori, unit: unit.length ? unit : undefined, twist: { axis: axis.toArray() as Vec3, angle }, curve, hits: 0, out: Math.max(0, tip.length() + STEM - 3.1), turning: 0, bend: 0 };
  }

  /**
   * A piece's outward point and direction, in its own frame: the direction is the mean of
   * its stickers' facings, and the point is where a line from the piece's middle that way
   * leaves the piece (on a cube's edge piece, the ridge between its two stickers).
   */
  function pieceOutward(piece: PuzzleDef["pieces"][number]): [Vec3, Vec3] {
    const sum = piece.faces.reduce((a, { sticker, normal }) => sticker ? [a[0] + normal[0], a[1] + normal[1], a[2] + normal[2]] : a, [0, 0, 0] as number[]);
    const length = Math.hypot(...sum) || 1;
    const dir = sum.map((v) => v / length) as unknown as Vec3;
    const corners = piece.faces.flatMap(({ vertices }) => vertices);
    const middle = [0, 1, 2].map((i) => corners.reduce((n, v) => n + v[i], 0) / corners.length) as unknown as Vec3;
    let t = Infinity;
    for (const { normal, vertices } of piece.faces) {
      const along = dot(normal, dir);
      if (along > 1e-6) t = Math.min(t, dot(normal, subtract(vertices[0], middle)) / along);
    }
    if (!Number.isFinite(t)) t = 0;
    return [[middle[0] + dir[0] * t, middle[1] + dir[1] * t, middle[2] + dir[2] * t], dir];
  }

  /**
   * One path per piece a step moves, following the same face as the piece changes pose: of
   * its stickers, the one whose route clears the puzzle with the shortest path, favoring a
   * little one that starts and ends on the faces the puzzle's Home view shows.
   */
  function stickerPaths(st: State, step: SolveStep): StickerPath[] {
    const P = st.puzzle;
    // A parity step turns whole layers: paths for every piece in them would only tangle.
    // Each turn has one neutral arrow instead, around the face of the layer it turns.
    if (step.stage === "parity") return step.turns.flatMap((turn) => layerArrow(st, turn));
    const { after, pieces } = guideMotion(st, step);
    const shown = homeFacingFaces(P);
    const solids = P.gridFaces ? undefined : guideSolids(st);
    const homeWeight = (normal: Vec3) => Math.max(0, ...shown.map((v) => dot(v, normal)));
    const out: StickerPath[] = [];
    const spins = singleTurnSpins(st, step, after);
    for (const { from, to, stickers, lands, dashed } of pieces) {
      const c = P.pieces[st.occ[from]];
      const unit = attached(st, from);
      const offsets = (around: number, xs: number[]) => xs.map((x) => ({ piece: st.occ[x], ori: st.ori[x], offset: [P.slotPos[x][0] - P.slotPos[around][0], P.slotPos[x][1] - P.slotPos[around][1], P.slotPos[x][2] - P.slotPos[around][2]] as Vec3 }));
      if (to === from) {
        out.push(twistPath(st, from, after.ori[to], stickers[0]?.face ?? -1, offsets(from, unit), dashed, lands, spins.get(c.id)));
        continue;
      }
      let best: StickerPath | null = null, bestScore = Infinity;
      const spin = spins.get(c.id);
      // A piece the step only moves aside or passes through (dashed), where the step names no
      // color to follow: none of its stickers matters, only where the piece goes, so its path
      // follows the piece, in a neutral color, from its outward point (the ridge between an
      // edge's stickers, a corner's tip). Followed a sticker, the path said that sticker
      // mattered, and which one it took could change with as little as the circle's lift.
      if (dashed && !(step.followColor && hasColor(c, step.followColor)) && stickers.length) {
        const [face, local] = pieceOutward(c);
        const at = (slot: number, ori: number): GuideFace => {
          const pose = ROTATIONS[ori], [x, y, z] = P.slotPos[slot], q = matVec(pose, face);
          return { slot, normal: matVec(pose, local), point: [x + q[0], y + q[1], z + q[2]] };
        };
        const startFace = at(from, st.ori[from]), endFace = at(to, after.ori[to]);
        // On a plain circle it leaves and arrives square to the turn's axis, as the circle
        // lifts off (from an edge's ridge, the face of its turn rather than the diagonal).
        if (spin) {
          const axis = new THREE.Vector3(...spin.axis);
          for (const f of [startFace, endFace]) f.normal = circleLift(new THREE.Vector3(...f.normal), axis).toArray();
        }
        const r = route(st, startFace, endFace, solids, spin);
        out.push({ from, startFace, to, endFace, face: -1, color: null, lands, dashed, piece: c.id, fromOri: st.ori[from], toOri: after.ori[to], outward: local, unit: unit.length ? offsets(from, unit) : undefined, curve: r.curve, hits: r.hits, out: r.out, turning: r.turning, bend: r.bend, spin: r.spun ? spin : undefined, turn: spin });
        continue;
      }
      // The stickers a path may follow: the piece's own, and those of the extension pieces
      // that move with it as a unit (all a core double edge has, as it has none of its own).
      // Where the step names a color to follow and the unit shows it, only stickers of that
      // color.
      const followable = [
        ...stickers.map(({ color, face }) => ({ slot: from, face, color })),
        ...unit.flatMap((u) => P.pieces[st.occ[u]].faces.flatMap(({ sticker }) => sticker ? [{ slot: u, face: sticker.index, color: sticker.color }] : [])),
      ];
      const follow = step.followColor && followable.some((f) => f.color === step.followColor) ? step.followColor : null;
      for (const { slot, face: d, color } of followable) {
        if (follow && color !== follow) continue;
        const toSlot = slot === from ? to : after.occ.indexOf(st.occ[slot]);
        const surface = stickerFace(P, st.occ[slot], d)!;
        const startFace = guideFace(P, slot, st.ori[slot], surface);
        const endFace = guideFace(P, toSlot, after.ori[toSlot], surface);
        const r = route(st, startFace, endFace, solids, spin);
        // Favor paths on the sides that Home shows.
        const score = r.cost - 0.6 * homeWeight(startFace.normal) - 0.3 * homeWeight(endFace.normal);
        const others = slot === from ? unit : [from, ...unit.filter((x) => x !== slot)];
        if (score < bestScore) [best, bestScore] = [{ from: slot, startFace, to: toSlot, endFace, face: d, color, lands, dashed, piece: st.occ[slot], fromOri: st.ori[slot], toOri: after.ori[toSlot], unit: others.length ? offsets(slot, others) : undefined, curve: r.curve, hits: r.hits, out: r.out, turning: r.turning, bend: r.bend, spin: r.spun ? spin : undefined, turn: spin }, score];
      }
      if (best) out.push(best);
    }
    return out;
  }

  return { attached, circleLift, guideFace, guideSolids, homeFacingFaces, oriQuaternion, singleTurnSpins, stickerFace, stickerPaths };
}
