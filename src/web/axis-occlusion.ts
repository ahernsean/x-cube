import type * as Three from "three";
import type { Plane } from "../core/polyhedron.ts";
import type { ShapeFace } from "../core/piece-faces.ts";

const SIZE = 56;
// Every piece turns around the puzzle's center, so the radius of the solved shell
// (sqrt(3) * 1.5) also bounds it throughout a turn.
const HALF = 2.72;
const CELL = (2 * HALF) / SIZE;
const FIRST = -HALF + CELL / 2;

const rays = Array.from({ length: 10 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 10);
  const angle = i * Math.PI * (3 - Math.sqrt(5));
  return `vec3(${[r * Math.cos(angle), r * Math.sin(angle), Math.sqrt(1 - r * r)].map((v) => v.toFixed(6)).join(", ")})`;
}).join(",\n  ");

const fragment = `
uniform highp sampler3D axisVolume;
uniform bool axisShade;
varying vec3 axisPosition, axisNormal;

float axisOccupancy(vec3 p) {
  return texture(axisVolume, p / ${(2 * HALF).toFixed(2)} + 0.5).r;
}

float axisAmbientLight() {
  const vec3 rays[10] = vec3[10](
  ${rays}
  );
  vec3 n = normalize(axisNormal);
  vec3 u = normalize(cross(abs(n.z) < 0.8 ? vec3(0, 0, 1) : vec3(0, 1, 0), n));
  vec3 v = cross(n, u);
  // Offset from the surface to avoid sampling its own voxels through the linear filter.
  vec3 start = axisPosition + n * 0.078;
  float blocked = 0.0;
  for (int i = 0; i < 10; i++) {
    vec3 d = mat3(u, v, n) * rays[i];
    float near = axisOccupancy(start + d * 0.09);
    float mid = axisOccupancy(start + d * 0.22);
    float far = axisOccupancy(start + d * 0.38);
    blocked += max(near, max(0.83 * mid, 0.42 * far));
  }
  return 1.0 - 0.087 * blocked;
}
`;

interface Occluder {
  group: Three.Group;
  local: Three.Matrix4;
  planes: Plane[];
  points: Three.Vector3[];
}

/** Local, short-range ambient occlusion sampled from the moving puzzle's occupied volume. */
export class AxisOcclusion {
  private readonly three: typeof Three;
  private readonly field = new Uint8Array(SIZE ** 3);
  private readonly texture: Three.Data3DTexture;
  private readonly toPuzzle: { value: Three.Matrix4 };
  private readonly shade = { value: false };
  private readonly transform: Three.Matrix4;
  private readonly point: Three.Vector3;
  private readonly bounds: Three.Box3;
  private pieces: Occluder[] = [];
  private dirty = true;

  constructor(three: typeof Three) {
    this.three = three;
    this.texture = new three.Data3DTexture(this.field, SIZE, SIZE, SIZE);
    this.texture.format = three.RedFormat;
    this.texture.minFilter = this.texture.magFilter = three.LinearFilter;
    this.toPuzzle = { value: new three.Matrix4() };
    this.transform = new three.Matrix4();
    this.point = new three.Vector3();
    this.bounds = new three.Box3();
  }

  clearPieces() {
    this.pieces = [];
    this.dirty = true;
  }

  addPiece(group: Three.Group, faces: readonly ShapeFace[]) {
    this.pieces.push({
      group,
      local: new this.three.Matrix4(),
      planes: faces.map(({ normal, vertices: [p] }) => ({
        normal,
        offset: normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2],
      })),
      points: [...new Set(faces.flatMap(({ vertices }) => vertices))].map((p) => new this.three.Vector3(...p)),
    });
  }

  material(mat: Three.MeshPhysicalMaterial) {
    mat.customProgramCacheKey = () => "axis-ambient-occlusion";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.axisVolume = { value: this.texture };
      shader.uniforms.axisToPuzzle = this.toPuzzle;
      shader.uniforms.axisShade = this.shade;
      shader.vertexShader = `
uniform mat4 axisToPuzzle;
varying vec3 axisPosition, axisNormal;
` + shader.vertexShader.replace("#include <worldpos_vertex>", `
#include <worldpos_vertex>
mat4 axisFromModel = axisToPuzzle * modelMatrix;
axisPosition = (axisFromModel * vec4(transformed, 1.0)).xyz;
axisNormal = mat3(axisFromModel) * normal;
`);
      shader.fragmentShader = fragment + shader.fragmentShader.replace("#include <aomap_fragment>", `
#include <aomap_fragment>
if (axisShade) {
  float ao = axisAmbientLight();
  reflectedLight.indirectDiffuse *= ao;
  reflectedLight.indirectSpecular *= mix(1.0, ao, 0.7);
}
`);
    };
    return mat;
  }

  update(pivot: Three.Group, enabled: boolean) {
    this.shade.value = enabled;
    if (!enabled) return;
    pivot.updateMatrix();
    this.toPuzzle.value.copy(pivot.matrix).invert();

    // Piece groups are attached directly to the view pivot or to a turning layer under it.
    for (const piece of this.pieces) {
      const { group } = piece;
      group.updateMatrix();
      if (group.parent === pivot) this.transform.copy(group.matrix);
      else {
        group.parent!.updateMatrix();
        this.transform.multiplyMatrices(group.parent!.matrix, group.matrix);
      }
      if (piece.local.equals(this.transform)) continue;
      piece.local.copy(this.transform);
      this.dirty = true;
    }
    if (!this.dirty) return;

    this.field.fill(0);
    for (const piece of this.pieces) this.rasterize(piece);
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  private rasterize(piece: Occluder) {
    const e = piece.local.elements;
    const planes = piece.planes.map(({ normal: [a, b, c], offset }) => {
      const x = e[0] * a + e[4] * b + e[8] * c;
      const y = e[1] * a + e[5] * b + e[9] * c;
      const z = e[2] * a + e[6] * b + e[10] * c;
      return { x, y, z, offset: offset + x * e[12] + y * e[13] + z * e[14] };
    });
    const bounds = this.bounds.makeEmpty();
    for (const p of piece.points) bounds.expandByPoint(this.point.copy(p).applyMatrix4(piece.local));
    const ceil = (x: number) => Math.max(0, Math.ceil((x - FIRST) / CELL));
    const floor = (x: number) => Math.min(SIZE - 1, Math.floor((x - FIRST) / CELL));

    // Intersect each x-parallel row with the convex piece and fill the covered voxels.
    for (let iz = ceil(bounds.min.z); iz <= floor(bounds.max.z); iz++) {
      const z = FIRST + iz * CELL;
      for (let iy = ceil(bounds.min.y); iy <= floor(bounds.max.y); iy++) {
        const y = FIRST + iy * CELL;
        let left = bounds.min.x, right = bounds.max.x;
        for (const n of planes) {
          const dx = n.offset - n.y * y - n.z * z;
          if (n.x > 1e-6) right = Math.min(right, dx / n.x);
          else if (n.x < -1e-6) left = Math.max(left, dx / n.x);
          else if (dx < 0) right = -Infinity;
        }
        const lo = ceil(left), hi = floor(right);
        if (lo > hi) continue;
        const start = SIZE * (iy + SIZE * iz);
        this.field.fill(255, start + lo, start + hi + 1);
      }
    }
  }
}
