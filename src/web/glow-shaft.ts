import type * as Three from "three";
import type { ShapeFace } from "../core/piece-faces.ts";

/**
 * Glow as light: each sticker is a light shining out of its face into a faint haze. Its
 * light fills a shaft, a prism standing on the sticker's outline with its sides straight
 * out from the sticker, so the gaps between neighboring stickers stay dark in the haze.
 * The shaft is drawn as a mesh, and for each pixel its shader steps along the line of
 * sight through the shaft, adding up the haze's glow. The glow is strongest at the
 * sticker and fades with height; its sides are sharp.
 *
 * Light stops at pieces. The line of sight ends at the nearest piece drawn, read from a
 * depth image of the pieces drawn just before (`ShaftScene`), which is exact however thin
 * or slanted a piece is. A step whose light would have crossed a piece on its way from
 * the sticker adds nothing; that is read from the puzzle's occupied volume
 * (`VolumeOcclusion`), which follows the pieces during turns but only to about a tenth
 * of a piece. Haze in front of a piece is as bright as haze in front of empty space, as
 * light in a haze is. Only stickers that can't be seen directly glow: the glow fades as the sticker turns
 * toward the viewer.
 */

/** Height of the shaft's mesh above the sticker, in piece widths: the tallest the light can be set to. */
export const SHAFT_DEPTH = 1.5;

/**
 * Settings shared by every shaft, set by the Lab's temporary tuning panel: how far the
 * light reaches (piece widths, at most SHAFT_DEPTH), how dense the haze is at the sticker,
 * the most the light can cover what is behind it (0 to 1), whether a piece between a
 * point and its sticker shades it (1) or not (0), and how the light fades as the sticker
 * turns toward the viewer: full while the sticker's facing toward the camera (the dot
 * product of its normal and the direction to the camera) is at most fadeStart, and none
 * from fadeEnd on; with evenWidth (1), how far the light reaches grows as the sticker
 * turns away, so it shows about shaftHeight wide past the puzzle's edge from any angle.
 */
export interface ShaftTuning {
  shaftHeight: { value: number };
  baseDensity: { value: number };
  lightStrength: { value: number };
  gridShade: { value: number };
  fadeStart: { value: number };
  fadeEnd: { value: number };
  evenWidth: { value: number };
}
export const SHAFT_TUNING_DEFAULTS = { shaftHeight: 0.38, baseDensity: 17, lightStrength: 0.76, gridShade: 1, fadeStart: -0.3, fadeEnd: 0.3, evenWidth: 1 };
/** The volume is blurred by about a cell next to every piece, its own included; it is read only above this height. */
const SHAFT_CLEAR = 0.1;
/** Over this distance behind the nearest piece drawn, in piece widths, the line of sight fades out, so the haze's edge along a piece is not a hard step. */
const SHAFT_DEPTH_SOFT = 0.02;
const MAX_SIDES = 8;
const STEPS = 14;

export interface Shaft {
  geometry: Three.BufferGeometry;
  /** Each plane bounds the shaft: normal (xyz) and offset (w), inside where dot(normal, p) <= offset. Foot, top, then sides. */
  planes: Three.Vector4[];
  normal: Three.Vector3;
  /** dot(normal, p) on the face. */
  base: number;
  /** The middle of the sticker: the light fades by how this point faces the camera. */
  center: Three.Vector3;
  /**
   * The sticker's rounded corners, one per side: `chord` is the line between the two points
   * where the arc leaves the sides (xyz in the face's plane, pointing toward the corner,
   * and w its offset), and past it the light is cut to the arc: its middle (xyz) and radius (w).
   */
  corners: { chord: Three.Vector4; arc: Three.Vector4 }[];
}

/**
 * The shaft over one sticker, in the piece's frame. `face` is the face the sticker is
 * drawn on (the piece's face set in by its rounding, as `insetPieceFaces` gives it), and
 * the sticker is `lift` out from it and `inset` in from its edges, with its corners
 * rounded by `cornerRadius`, as `polygonSticker` places and rounds it.
 */
export function makeShaft(THREE: typeof Three, face: ShapeFace, lift: number, inset: number, cornerRadius: number): Shaft {
  const n = new THREE.Vector3(...face.normal).normalize();
  const vertices = face.vertices.map((v) => new THREE.Vector3(...v));
  const center = vertices.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / vertices.length);
  const base = n.dot(vertices[0]) + lift;
  // The sticker's outline: the face's edges set in by `inset`, clipped one at a time
  // as polygonSticker clips them, so a short edge can disappear as its neighbors meet.
  let outline = vertices.map((v) => v.clone().addScaledVector(n, lift));
  vertices.forEach((p, i) => {
    const out = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(vertices[(i + 1) % vertices.length], p), n).normalize();
    if (out.dot(new THREE.Vector3().subVectors(p, center)) < 0) out.negate();
    const inside = (v: Three.Vector3) => out.dot(p) - inset - out.dot(v);
    outline = outline.flatMap((b, j) => {
      const a = outline.at(j - 1)!, from = inside(a), to = inside(b);
      const kept: Three.Vector3[] = [];
      if ((from < 0) !== (to < 0)) kept.push(a.clone().lerp(b, from / (from - to)));
      if (to >= 0) kept.push(b);
      return kept;
    });
  });
  const count = outline.length;
  const planes = [new THREE.Vector4(-n.x, -n.y, -n.z, -base), new THREE.Vector4(n.x, n.y, n.z, base + SHAFT_DEPTH)];
  outline.forEach((p, i) => {
    const out = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(outline[(i + 1) % count], p), n).normalize();
    if (out.dot(new THREE.Vector3().subVectors(p, center)) < 0) out.negate();
    planes.push(new THREE.Vector4(out.x, out.y, out.z, out.dot(p)));
  });
  if (planes.length > MAX_SIDES + 2) throw new Error("sticker has too many sides for a glow shaft");
  const foot = outline, top = outline.map((v) => v.clone().addScaledVector(n, SHAFT_DEPTH));
  const positions: number[] = [];
  const tri = (a: Three.Vector3, b: Three.Vector3, c: Three.Vector3) => {
    // Wind each triangle to face out of the shaft.
    const mid = new THREE.Vector3().add(a).add(b).add(c).multiplyScalar(1 / 3);
    const inside = foot.concat(top).reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / (2 * count));
    const facing = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(b, a), new THREE.Vector3().subVectors(c, a)).dot(mid.sub(inside));
    for (const v of facing >= 0 ? [a, b, c] : [a, c, b]) positions.push(v.x, v.y, v.z);
  };
  for (let i = 1; i + 1 < count; i++) {
    tri(foot[0], foot[i], foot[i + 1]);
    tri(top[0], top[i], top[i + 1]);
  }
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    tri(foot[i], foot[j], top[j]);
    tri(foot[i], top[j], top[i]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const middle = foot.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / count);
  // Each corner rounded as polygonSticker rounds it: an arc of radius setback * tan(half
  // the corner's angle), leaving each side `setback` from the corner.
  const corners = outline.map((p, i) => {
    const prev = outline.at(i - 1)!.clone().sub(p), next = outline[(i + 1) % count].clone().sub(p);
    const tangent = Math.tan(prev.angleTo(next) / 2);
    const setback = Math.min(cornerRadius / tangent, 0.34 * Math.min(prev.length(), next.length()));
    const radius = setback * tangent;
    const from = p.clone().add(prev.clone().setLength(setback)), to = p.clone().add(next.clone().setLength(setback));
    const toward = new THREE.Vector3().crossVectors(n, new THREE.Vector3().subVectors(to, from)).normalize();
    if (toward.dot(new THREE.Vector3().subVectors(p, from)) < 0) toward.negate();
    const arc = prev.normalize().add(next.normalize()).normalize().multiplyScalar(Math.hypot(setback, radius)).add(p);
    return { chord: new THREE.Vector4(toward.x, toward.y, toward.z, toward.dot(from)), arc: new THREE.Vector4(arc.x, arc.y, arc.z, radius) };
  });
  return { geometry, planes, normal: n, base, center: middle, corners };
}

/**
 * How far `p` is inside the shaft's outline, in the face's plane (negative outside): the
 * fragment shader's test, in script, for the tests to check the outline against the sticker's.
 */
export function shaftInside(shaft: Shaft, p: Three.Vector3): number {
  let inside = Math.min(...shaft.planes.slice(2).map((q) => q.w - (q.x * p.x + q.y * p.y + q.z * p.z)));
  for (const { chord, arc } of shaft.corners) {
    if (chord.x * p.x + chord.y * p.y + chord.z * p.z <= chord.w) continue;
    const d = p.clone().set(p.x - arc.x, p.y - arc.y, p.z - arc.z);
    inside = Math.min(inside, arc.w - d.addScaledVector(shaft.normal, -shaft.normal.dot(d)).length());
  }
  return inside;
}

/** The volume's texture and frame, shared with the shading's materials. */
export interface ShaftVolume {
  pieceVolume: { value: Three.Data3DTexture };
  toPuzzleFrame: { value: Three.Matrix4 };
  volumeWidth: { value: number };
}

/** The depth of the pieces as the view draws them, drawn just before the shafts, and its size in pixels. */
export interface ShaftScene {
  sceneDepth: { value: Three.Texture | null };
  sceneSize: { value: Three.Vector2 };
}

/** A material for one shaft: its planes and color are its own. */
export function makeShaftMaterial(THREE: typeof Three, shaft: Shaft, volume: ShaftVolume, view: ShaftScene, tuning: ShaftTuning) {
  const planes = Array.from({ length: MAX_SIDES + 2 }, (_, i) => shaft.planes[i]?.clone() ?? new THREE.Vector4(0, 0, 0, 1e3));
  return new THREE.ShaderMaterial({
    uniforms: {
      ...volume,
      ...view,
      ...tuning,
      planes: { value: planes },
      planeCount: { value: shaft.planes.length },
      cornerChord: { value: Array.from({ length: MAX_SIDES }, (_, i) => shaft.corners[i]?.chord.clone() ?? new THREE.Vector4(0, 0, 0, 1e3)) },
      cornerArc: { value: Array.from({ length: MAX_SIDES }, (_, i) => shaft.corners[i]?.arc.clone() ?? new THREE.Vector4()) },
      cornerCount: { value: shaft.corners.length },
      shaftNormal: { value: shaft.normal.clone() },
      shaftBase: { value: shaft.base },
      shaftCenter: { value: shaft.center.clone() },
      color: { value: new THREE.Color(1, 1, 1) },
      strength: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vCamera;
      varying vec3 vBack;
      void main() {
        vLocal = position;
        mat4 toLocal = inverse(modelMatrix);
        vCamera = (toLocal * vec4(cameraPosition, 1.0)).xyz;
        // The camera's backward axis, toward the viewer: every line of sight's for an orthographic camera.
        vBack = normalize((toLocal * vec4(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2], 0.0)).xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform highp sampler3D pieceVolume;
      uniform mat4 toPuzzleFrame;
      uniform mat4 modelMatrix;
      uniform mat4 projectionMatrix;
      uniform sampler2D sceneDepth;
      uniform vec2 sceneSize;
      uniform float volumeWidth;
      uniform float shaftHeight, baseDensity, lightStrength, gridShade, fadeStart, fadeEnd, evenWidth;
      uniform vec4 planes[${MAX_SIDES + 2}];
      uniform int planeCount;
      uniform vec4 cornerChord[${MAX_SIDES}], cornerArc[${MAX_SIDES}];
      uniform int cornerCount;
      uniform vec3 shaftNormal;
      uniform float shaftBase;
      uniform vec3 shaftCenter;
      uniform vec3 color;
      uniform float strength;
      varying vec3 vLocal;
      varying vec3 vCamera;
      varying vec3 vBack;
      float solid(vec3 p) {
        vec3 q = (toPuzzleFrame * modelMatrix * vec4(p, 1.0)).xyz;
        return textureLod(pieceVolume, q / volumeWidth + 0.5, 0.0).r;
      }
      // Distance from the camera along its axis, of a point in the shaft's frame and of the
      // nearest piece drawn at this pixel.
      float viewDistance(vec3 p) {
        return -(viewMatrix * modelMatrix * vec4(p, 1.0)).z;
      }
      float pieceDistance() {
        float ndc = texture2D(sceneDepth, gl_FragCoord.xy / sceneSize).r * 2.0 - 1.0;
        if (isOrthographic) return (projectionMatrix[3][2] - ndc) / projectionMatrix[2][2];
        return projectionMatrix[3][2] / (ndc + projectionMatrix[2][2]);
      }
      // Corner j along the line of sight from o in direction ray, as terms in the distance t
      // along it: the chord's a + b t, and the squared distance from the arc's middle in the
      // face's plane, a + b t + c t^2 (arc.xyz), with the arc's radius (arc.w).
      void cornerTerms(int j, vec3 o, vec3 ray, out vec2 chord, out vec4 arc) {
        chord = vec2(dot(cornerChord[j].xyz, o) - cornerChord[j].w, dot(cornerChord[j].xyz, ray));
        vec3 d = o - cornerArc[j].xyz, flatD = d - shaftNormal * dot(shaftNormal, d), flatR = ray - shaftNormal * dot(shaftNormal, ray);
        arc = vec4(dot(flatD, flatD), 2.0 * dot(flatD, flatR), dot(flatR, flatR), cornerArc[j].w);
      }
      // How far inside the corner's arc the point t along the line of sight is, or far inside short of its chord.
      float cornerAt(vec2 chord, vec4 arc, float t) {
        if (chord.x + chord.y * t <= 0.0) return 1e3;
        return arc.w - sqrt(max(arc.x + t * (arc.y + t * arc.z), 0.0));
      }
      void main() {
        // Toward the viewer: from this point to the camera, or for an orthographic camera (the
        // flat view's), its axis, the same for every point.
        vec3 toward = isOrthographic ? vBack : normalize(vCamera - vLocal);
        // Only stickers that can't be seen directly glow. How a sticker faces the camera is
        // taken once, at its middle: taken at each point, the parts of a shaft farther out
        // face the camera less, and a cutoff near edge-on left only pieces of the light.
        float facing = dot(shaftNormal, isOrthographic ? vBack : normalize(vCamera - shaftCenter));
        float fade = (1.0 - smoothstep(fadeStart, max(fadeEnd, fadeStart + 0.001), facing)) * strength;
        if (fade < 0.003) discard;
        // With evenWidth on, a sticker turned away from the viewer has a taller light: seen at
        // an angle, a light h tall stands out sqrt(1 - facing^2) h past the puzzle's edge, so
        // every sticker's light shows about shaftHeight wide, as the edge bands' do.
        float reach = evenWidth > 0.5 ? min(shaftHeight * inversesqrt(max(1.0 - facing * facing, 1e-6)), ${SHAFT_DEPTH.toFixed(2)}) : shaftHeight;
        vec3 ray = -toward;
        // The mesh is SHAFT_DEPTH tall; the light reaches as far as reach. A line of sight that
        // starts above that enters the light where it crosses that height, if it does.
        float h0 = dot(shaftNormal, vLocal) - shaftBase, rise = dot(shaftNormal, ray);
        float enter = 0.0;
        if (h0 > reach) {
          if (rise >= -1e-5) discard;
          enter = (h0 - reach) / -rise;
        }
        float leave = 4.0;
        if (rise > 1e-5) leave = (reach - h0) / rise;
        for (int i = 0; i < ${MAX_SIDES + 2}; i++) {
          if (i >= planeCount) break;
          if (i == 1) continue; // the mesh's top, replaced by the light's reach
          float along = dot(planes[i].xyz, ray);
          if (along > 1e-5) leave = min(leave, (planes[i].w - dot(planes[i].xyz, vLocal)) / along);
        }
        // The line of sight ends at the nearest piece drawn: march only that far.
        float near = viewDistance(vLocal), far = viewDistance(vLocal + ray);
        float until = (pieceDistance() - near) / max(far - near, 1e-5);
        leave = min(leave, until + ${SHAFT_DEPTH_SOFT.toFixed(3)});
        if (leave <= enter) discard;
        float step = (leave - enter) / float(${STEPS});
        // The corners whose chord the march crosses: a line of sight passes at most two
        // corners' roundings, but where it passes more, every corner is checked.
        int nearA = -1, nearB = -1;
        bool nearMore = false;
        for (int j = 0; j < ${MAX_SIDES}; j++) {
          if (j >= cornerCount) break;
          float at = dot(cornerChord[j].xyz, vLocal) - cornerChord[j].w, along = dot(cornerChord[j].xyz, ray);
          if (max(at + along * enter, at + along * leave) <= 0.0) continue;
          if (nearA < 0) nearA = j; else if (nearB < 0) nearB = j; else nearMore = true;
        }
        vec2 chordA = vec2(0.0), chordB = vec2(0.0);
        vec4 arcA = vec4(0.0), arcB = vec4(0.0);
        if (nearA >= 0) cornerTerms(nearA, vLocal, ray, chordA, arcA);
        if (nearB >= 0) cornerTerms(nearB, vLocal, ray, chordB, arcB);
        float glow = 0.0;
        for (int i = 0; i < ${STEPS}; i++) {
          float t = enter + (float(i) + 0.5) * step;
          vec3 p = vLocal + ray * t;
          float h = dot(shaftNormal, p) - shaftBase;
          float seen = 1.0 - smoothstep(until - ${SHAFT_DEPTH_SOFT.toFixed(3)}, until + ${SHAFT_DEPTH_SOFT.toFixed(3)}, t);
          float back = h * 0.5;
          float lit = gridShade > 0.5 && back > ${SHAFT_CLEAR.toFixed(3)} ? 1.0 - smoothstep(0.2, 0.8, solid(p - shaftNormal * back)) : 1.0; // a piece shades this point from the sticker
          float inside = 1e3;
          for (int j = 2; j < ${MAX_SIDES + 2}; j++) {
            if (j >= planeCount) break;
            inside = min(inside, planes[j].w - dot(planes[j].xyz, p));
          }
          // Past a corner's chord, the distance inside its rounding instead, for the corners
          // this line of sight passes (found once, before the march).
          if (nearA >= 0) inside = min(inside, cornerAt(chordA, arcA, t));
          if (nearB >= 0) inside = min(inside, cornerAt(chordB, arcB, t));
          if (nearMore) for (int j = 0; j < ${MAX_SIDES}; j++) {
            if (j >= cornerCount) break;
            if (j == nearA || j == nearB) continue;
            vec2 chord;
            vec4 arc;
            cornerTerms(j, vLocal, ray, chord, arc);
            inside = min(inside, cornerAt(chord, arc, t));
          }
          float height = clamp(h / reach, 0.0, 1.0);
          float side = smoothstep(0.0, 0.012, inside);
          float falloff = (1.0 - height) * (1.0 - height) * smoothstep(0.0, 0.03, h);
          glow += falloff * side * lit * seen * step;
        }
        float a = lightStrength * (1.0 - exp(-baseDensity * glow)) * fade;
        if (a < 0.003) discard;
        gl_FragColor = vec4(color, a);
      }`,
  });
}
