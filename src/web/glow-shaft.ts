import type * as Three from "three";
import type { ShapeFace } from "../core/piece-faces.ts";

/**
 * Glow as light: each sticker is a light shining out of its face into a faint haze. Its
 * light fills a shaft, a prism standing on the sticker that flares outward as it rises.
 * The shaft is drawn as a mesh, and for each pixel its shader steps along the line of
 * sight through the shaft, adding up the haze's glow. The glow is strongest at the
 * sticker and fades with height and toward the shaft's sides.
 *
 * Light stops at pieces: a step inside a piece ends the line of sight, and a step whose
 * light would have crossed a piece on its way from the sticker adds nothing. Both are
 * read from the puzzle's occupied volume (`VolumeOcclusion`), which follows the pieces
 * during turns. Haze whose line of sight goes on to meet a piece, inside the shaft or
 * just past it, is dimmed, so it tints a piece without hiding a sticker that can be seen.
 * Only stickers that can't be seen directly glow: the glow fades as the sticker turns
 * toward the viewer.
 */

/** Height of the shaft above the sticker, in piece widths. */
export const SHAFT_DEPTH = 0.62;
/** How far the shaft's sides lean outward, in radians. */
export const SHAFT_FLARE = 0.62;
/** Distance the shaft's foot is set in from the face's edges, to sit on the sticker. */
export const SHAFT_INSET = 0.05;
/** The volume is blurred by about a cell next to every piece, its own included; it is read only above this height. */
const SHAFT_CLEAR = 0.1;
/** Share of the glow kept where the line of sight goes on to meet a piece. */
export const SHAFT_IN_FRONT = 0.35;
const MAX_SIDES = 8;
const STEPS = 14;

export interface Shaft {
  geometry: Three.BufferGeometry;
  /** Each plane bounds the shaft: normal (xyz) and offset (w), inside where dot(normal, p) <= offset. Foot, top, then sides. */
  planes: Three.Vector4[];
  normal: Three.Vector3;
  /** dot(normal, p) on the face. */
  base: number;
}

/** The shaft over one face, in the piece's frame. */
export function makeShaft(THREE: typeof Three, face: ShapeFace): Shaft {
  const n = new THREE.Vector3(...face.normal).normalize();
  const vertices = face.vertices.map((v) => new THREE.Vector3(...v));
  const center = vertices.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / vertices.length);
  const base = n.dot(vertices[0]);
  const planes = [new THREE.Vector4(-n.x, -n.y, -n.z, -base), new THREE.Vector4(n.x, n.y, n.z, base + SHAFT_DEPTH)];
  vertices.forEach((p, i) => {
    const q = vertices[(i + 1) % vertices.length];
    const out = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(q, p), n).normalize();
    if (out.dot(new THREE.Vector3().subVectors(p, center)) < 0) out.negate();
    const m = out.clone().multiplyScalar(Math.cos(SHAFT_FLARE)).addScaledVector(n, -Math.sin(SHAFT_FLARE));
    const foot = p.clone().addScaledVector(out, -SHAFT_INSET);
    planes.push(new THREE.Vector4(m.x, m.y, m.z, m.dot(foot)));
  });
  if (planes.length > MAX_SIDES + 2) throw new Error("sticker has too many sides for a glow shaft");

  // Corners where two neighboring sides meet the foot or the top.
  const meet = (a: Three.Vector4, b: Three.Vector4, c: Three.Vector4) => {
    const [na, nb, nc] = [a, b, c].map((v) => new THREE.Vector3(v.x, v.y, v.z));
    const bc = new THREE.Vector3().crossVectors(nb, nc), det = na.dot(bc);
    return bc.multiplyScalar(a.w).add(new THREE.Vector3().crossVectors(nc, na).multiplyScalar(b.w)).add(new THREE.Vector3().crossVectors(na, nb).multiplyScalar(c.w)).multiplyScalar(1 / det);
  };
  const sides = planes.slice(2), count = sides.length;
  const footPlane = new THREE.Vector4(n.x, n.y, n.z, base);
  const foot = sides.map((s, i) => meet(sides[(i + count - 1) % count], s, footPlane));
  const top = sides.map((s, i) => meet(sides[(i + count - 1) % count], s, planes[1]));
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
  return { geometry, planes, normal: n, base };
}

/** The volume's texture and frame, shared with the shading's materials. */
export interface ShaftVolume {
  pieceVolume: { value: Three.Data3DTexture };
  toPuzzleFrame: { value: Three.Matrix4 };
  volumeWidth: { value: number };
}

/** A material for one shaft: its planes and color are its own. */
export function makeShaftMaterial(THREE: typeof Three, shaft: Shaft, volume: ShaftVolume) {
  const planes = Array.from({ length: MAX_SIDES + 2 }, (_, i) => shaft.planes[i]?.clone() ?? new THREE.Vector4(0, 0, 0, 1e3));
  return new THREE.ShaderMaterial({
    uniforms: {
      ...volume,
      planes: { value: planes },
      planeCount: { value: shaft.planes.length },
      shaftNormal: { value: shaft.normal.clone() },
      shaftBase: { value: shaft.base },
      color: { value: new THREE.Color(1, 1, 1) },
      strength: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec3 vLocal;
      varying vec3 vCamera;
      void main() {
        vLocal = position;
        vCamera = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform highp sampler3D pieceVolume;
      uniform mat4 toPuzzleFrame;
      uniform mat4 modelMatrix;
      uniform float volumeWidth;
      uniform vec4 planes[${MAX_SIDES + 2}];
      uniform int planeCount;
      uniform vec3 shaftNormal;
      uniform float shaftBase;
      uniform vec3 color;
      uniform float strength;
      varying vec3 vLocal;
      varying vec3 vCamera;
      float solid(vec3 p) {
        vec3 q = (toPuzzleFrame * modelMatrix * vec4(p, 1.0)).xyz;
        return textureLod(pieceVolume, q / volumeWidth + 0.5, 0.0).r;
      }
      void main() {
        vec3 toward = normalize(vCamera - vLocal);
        // Only stickers that can't be seen directly glow.
        float fade = (1.0 - smoothstep(-0.05, 0.25, dot(shaftNormal, toward))) * strength;
        if (fade < 0.003) discard;
        vec3 ray = -toward;
        float leave = 4.0;
        for (int i = 0; i < ${MAX_SIDES + 2}; i++) {
          if (i >= planeCount) break;
          float along = dot(planes[i].xyz, ray);
          if (along > 1e-5) leave = min(leave, (planes[i].w - dot(planes[i].xyz, vLocal)) / along);
        }
        float step = max(leave, 0.0) / float(${STEPS});
        float glow = 0.0, keep = 1.0;
        for (int i = 0; i < ${STEPS}; i++) {
          vec3 p = vLocal + ray * (float(i) + 0.5) * step;
          float h = dot(shaftNormal, p) - shaftBase;
          if (h > ${SHAFT_CLEAR.toFixed(3)}) {
            // A piece hides the rest of the line of sight. Haze in front of a piece is dimmed,
            // so it tints what is behind it without hiding a sticker that can be seen.
            if (solid(p) > 0.5) { keep = ${SHAFT_IN_FRONT.toFixed(2)}; break; }
            float back = h * 0.5;
            if (back > ${SHAFT_CLEAR.toFixed(3)} && solid(p - shaftNormal * back) > 0.5) continue; // a piece shades this point from the sticker
          }
          float inside = 1e3;
          for (int j = 2; j < ${MAX_SIDES + 2}; j++) {
            if (j >= planeCount) break;
            inside = min(inside, planes[j].w - dot(planes[j].xyz, p));
          }
          float height = clamp(h / ${SHAFT_DEPTH.toFixed(3)}, 0.0, 1.0);
          float side = smoothstep(0.0, 0.02 + 0.55 * h, inside);
          float falloff = (1.0 - height) * (1.0 - height) * smoothstep(0.0, 0.03, h);
          glow += falloff * side * step;
        }
        // Past the shaft, a piece the line of sight meets has the haze in front of it too.
        vec3 beyond = vLocal + ray * max(leave, 0.0);
        for (int i = 0; i < 4; i++) {
          if (glow <= 0.0 || keep < 1.0) break;
          if (solid(beyond + ray * (0.12 + 0.3 * float(i * i))) > 0.5) { keep = ${SHAFT_IN_FRONT.toFixed(2)}; break; }
        }
        float a = (1.0 - exp(-7.0 * glow)) * fade * keep;
        if (a < 0.003) discard;
        gl_FragColor = vec4(color, a);
      }`,
  });
}
