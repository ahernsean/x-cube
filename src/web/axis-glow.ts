import type * as Three from "three";
import type { ShapeFace } from "../core/axis-cube.ts";
import type { Vec3 } from "../core/geometry.ts";
import type { Color } from "../core/puzzle.ts";

const REACH = 0.38;

/** A colored band in the plane of each face that borders a sticker around an edge. */
export function axisGlowGeometry(
  THREE: typeof Three,
  faces: readonly ShapeFace[],
  bevel: number,
  stickerColors: Record<Color, number>,
): Three.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], sides: number[] = [], colors: number[] = [];
  const index: number[] = [];
  const across = new THREE.Vector3();
  for (const face of faces) {
    const up = new THREE.Vector3(...face.normal);
    const emit = (v: Vec3, side: Vec3, color: Three.Color, s: number, t: number) => {
      const level = bevel - 0.024;
      pos.push(v[0] + up.x * level + across.x * t, v[1] + up.y * level + across.y * t, v[2] + up.z * level + across.z * t);
      sides.push(...side);
      colors.push(color.r, color.g, color.b);
      uv.push(s, t / REACH);
    };
    for (const [i, a] of face.vertices.entries()) {
      const b = face.vertices[(i + 1) % face.vertices.length];
      const neighbor = faces.find((f) => f !== face && f.sticker && f.vertices.includes(a) && f.vertices.includes(b));
      if (!neighbor?.sticker) continue;
      // Project the sticker normal onto the neighboring face to find the direction
      // out past the edge. Start below the rounded plastic so it masks the band's root.
      across.set(...neighbor.normal).addScaledVector(up, -up.dot(across)).normalize();
      const color = new THREE.Color(stickerColors[neighbor.sticker.color]);
      const start = pos.length / 3;
      emit(a, neighbor.normal, color, 0, 0);
      emit(b, neighbor.normal, color, 1, 0);
      emit(a, neighbor.normal, color, 0, REACH);
      emit(b, neighbor.normal, color, 1, REACH);
      index.push(start, start + 2, start + 1, start + 2, start + 3, start + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("stickerNormal", new THREE.Float32BufferAttribute(sides, 3));
  geo.setAttribute("glowColor", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  return geo;
}

export function axisGlowMaterial(THREE: typeof Three): Three.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec3 stickerNormal, glowColor;
      varying vec3 vColor;
      varying vec2 vBand;
      varying float vFade;

      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vec3 viewDir = normalize(cameraPosition - world.xyz);
        vec3 stickerDir = normalize(mat3(modelMatrix) * stickerNormal);
        vFade = 1.0 - smoothstep(-0.05, 0.19, dot(stickerDir, viewDir));
        vColor = glowColor;
        vBand = uv;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying vec2 vBand;
      varying float vFade;

      void main() {
        float taper = smoothstep(0.0, 0.19, min(vBand.x, 1.0 - vBand.x));
        float opacity = 0.81 * taper * pow(1.0 - smoothstep(0.12, 1.0, vBand.y), 1.65) * vFade;
        if (opacity < 0.003) discard;
        gl_FragColor = vec4(vColor, opacity);
      }
    `,
  });
}
