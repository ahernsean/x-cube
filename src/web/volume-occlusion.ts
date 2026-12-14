import type * as Three from "three";
import type { Plane } from "../core/polyhedron.ts";
import type { ShapeFace } from "../core/piece-faces.ts";

// Keep the original field for tilted pieces. Grid pieces can extend to 2.5 units
// at rest and sweep up to hypot(2.5, 1.5) in a layer turn. The 80-cell field
// leaves empty space beyond that sweep and resolves the sides of the notches.
const POLYGON_FIELD = { size: 56, half: 2.72 };
const GRID_FIELD = { size: 80, half: 3.2 };

const RING_RAYS = 6;
// Steep rays see close corners. Shallow rays reach along a face to the next wall.
const rays = [0.69, 0.94].flatMap((radius, ring) => Array.from({ length: RING_RAYS }, (_, i) => {
  const angle = (i + ring / 2) * 2 * Math.PI / RING_RAYS;
  const direction = [radius * Math.cos(angle), radius * Math.sin(angle), Math.sqrt(1 - radius * radius)];
  return `vec3(${direction.map((v) => v.toFixed(6)).join(", ")})`;
})).join(",\n  ");
const DEFAULT_RAY_STRENGTH = 0.118;

const fragment = `
uniform highp sampler3D pieceVolume;
uniform bool volumeShade;
uniform float volumeWidth;
uniform float volumeRayStrength;
varying vec3 piecePosition, pieceNormal;

float occupancy(vec3 p, float level) {
  return textureLod(pieceVolume, p / volumeWidth + 0.5, level).r;
}

float volumeAmbientLight() {
  const vec3 rays[${2 * RING_RAYS}] = vec3[${2 * RING_RAYS}](
  ${rays}
  );
  vec3 n = normalize(pieceNormal);
  vec3 u = normalize(cross(abs(n.z) < 0.8 ? vec3(0, 0, 1) : vec3(0, 1, 0), n));
  vec3 v = cross(n, u);
  // Offset beyond the surface so samples don't catch the piece itself through the filter.
  vec3 start = piecePosition + n * 0.10;
  mat3 frame = mat3(u, v, n);
  float blocked = 0.0;
  for (int i = 0; i < ${2 * RING_RAYS}; i++) {
    vec3 d = frame * rays[i];
    // Only the steeper rays sample contact. A shallow contact ray can dip into
    // the bevel of a piece beside it, even across an otherwise open face.
    float near = i < ${RING_RAYS} ? 0.40 * occupancy(start + d * 0.26, 1.0) : 0.0;
    // The mid-range sample carries a wall's shadow into the face. Progressively
    // wider, lighter samples let it fade across the rest of the face.
    float mid = 0.91 * occupancy(start + d * 0.73, 2.0);
    float far = 0.56 * occupancy(start + d * 1.08, 2.0);
    float reach = i >= ${RING_RAYS} ? 0.16 * occupancy(start + d * 1.47, 3.0) : 0.0;
    blocked += max(max(near, mid), max(far, reach));
  }
  // Ease the darkest shadows into their limit so an enclosed notch keeps a gradient.
  float darkness = volumeRayStrength * blocked;
  float excess = max(0.0, darkness - 0.44);
  return 1.0 - darkness + excess * excess / (excess + 0.25);
}
`;

interface Occluder {
  group: Three.Group;
  visible: boolean;
  local: Three.Matrix4;
  planes: Plane[];
  points: Three.Vector3[];
}

/** Local ambient occlusion sampled from the moving puzzle's occupied volume. */
export class VolumeOcclusion {
  private readonly three: typeof Three;
  private field = new Uint8Array(POLYGON_FIELD.size ** 3);
  private boundsSpec = POLYGON_FIELD;
  private readonly width = { value: 2 * POLYGON_FIELD.half };
  private readonly rayStrength = { value: DEFAULT_RAY_STRENGTH };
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
    this.texture = new three.Data3DTexture(this.field, POLYGON_FIELD.size, POLYGON_FIELD.size, POLYGON_FIELD.size);
    this.texture.format = three.RedFormat;
    this.texture.minFilter = three.LinearMipmapNearestFilter;
    this.texture.magFilter = three.LinearFilter;
    this.texture.generateMipmaps = true;
    this.toPuzzle = { value: new three.Matrix4() };
    this.transform = new three.Matrix4();
    this.point = new three.Vector3();
    this.bounds = new three.Box3();
  }

  configure(grid: boolean, strength = 1) {
    this.rayStrength.value = DEFAULT_RAY_STRENGTH * strength;
    const spec = grid ? GRID_FIELD : POLYGON_FIELD;
    if (spec !== this.boundsSpec) {
      this.texture.dispose();
      this.boundsSpec = spec;
      this.width.value = 2 * spec.half;
      this.field = new Uint8Array(spec.size ** 3);
      this.texture.image = { data: this.field, width: spec.size, height: spec.size, depth: spec.size };
    }
  }

  clearPieces() {
    this.pieces = [];
    this.dirty = true;
  }

  addPiece(group: Three.Group, faces: readonly ShapeFace[]) {
    this.pieces.push({
      group,
      visible: group.visible,
      local: new this.three.Matrix4(),
      planes: faces.map(({ normal, vertices: [p] }) => ({
        normal,
        offset: normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2],
      })),
      points: [...new Set(faces.flatMap(({ vertices }) => vertices))].map((p) => new this.three.Vector3(...p)),
    });
  }

  material(mat: Three.MeshPhysicalMaterial) {
    mat.customProgramCacheKey = () => "volume-ambient-occlusion";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.pieceVolume = { value: this.texture };
      shader.uniforms.toPuzzleFrame = this.toPuzzle;
      shader.uniforms.volumeShade = this.shade;
      shader.uniforms.volumeWidth = this.width;
      shader.uniforms.volumeRayStrength = this.rayStrength;
      shader.vertexShader = `
uniform mat4 toPuzzleFrame;
varying vec3 piecePosition, pieceNormal;
` + shader.vertexShader.replace("#include <worldpos_vertex>", `
#include <worldpos_vertex>
mat4 fromModel = toPuzzleFrame * modelMatrix;
piecePosition = (fromModel * vec4(transformed, 1.0)).xyz;
pieceNormal = mat3(fromModel) * normal;
`);
      shader.fragmentShader = fragment + shader.fragmentShader.replace("#include <aomap_fragment>", `
#include <aomap_fragment>
if (volumeShade) {
  float ao = volumeAmbientLight();
  // Shade the key light and the room's diffuse light. Keep the reflections and film.
  reflectedLight.directDiffuse *= ao;
  reflectedLight.indirectDiffuse *= ao;
}
`);
    };
    return mat;
  }

  /** The occupied volume and its frame, for other materials that read it. */
  uniforms() {
    return { pieceVolume: { value: this.texture }, toPuzzleFrame: this.toPuzzle, volumeWidth: this.width };
  }

  /** Shade with the volume when `enabled`; keep the volume up to date when `field` (the glow's light shafts read it too). */
  /** Makes the next update redo its work, as when a piece has moved (for the timing audit). */
  invalidate() {
    this.dirty = true;
  }

  update(pivot: Three.Group, enabled: boolean, field = enabled) {
    this.shade.value = enabled;
    if (!field) return;
    pivot.updateMatrix();
    this.toPuzzle.value.copy(pivot.matrix).invert();

    // Piece groups are attached directly to the view pivot or to a turning layer under it.
    for (const piece of this.pieces) {
      const { group } = piece;
      if (piece.visible !== group.visible) {
        piece.visible = group.visible;
        this.dirty = true;
      }
      if (!piece.visible) continue;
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
    for (const piece of this.pieces) if (piece.visible) this.rasterize(piece);
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  private rasterize(piece: Occluder) {
    const { size, half } = this.boundsSpec;
    const cell = (2 * half) / size;
    const first = -half + cell / 2;
    const e = piece.local.elements;
    const planes = piece.planes.map(({ normal: [a, b, c], offset }) => {
      const x = e[0] * a + e[4] * b + e[8] * c;
      const y = e[1] * a + e[5] * b + e[9] * c;
      const z = e[2] * a + e[6] * b + e[10] * c;
      return { x, y, z, offset: offset + x * e[12] + y * e[13] + z * e[14] };
    });
    const bounds = this.bounds.makeEmpty();
    for (const p of piece.points) bounds.expandByPoint(this.point.copy(p).applyMatrix4(piece.local));
    const ceil = (x: number) => Math.max(0, Math.ceil((x - first) / cell));
    const floor = (x: number) => Math.min(size - 1, Math.floor((x - first) / cell));

    // Intersect each x-parallel row with the convex piece and fill the covered voxels.
    for (let iz = ceil(bounds.min.z); iz <= floor(bounds.max.z); iz++) {
      const z = first + iz * cell;
      for (let iy = ceil(bounds.min.y); iy <= floor(bounds.max.y); iy++) {
        const y = first + iy * cell;
        let left = bounds.min.x, right = bounds.max.x;
        for (const n of planes) {
          const dx = n.offset - n.y * y - n.z * z;
          if (n.x > 1e-6) right = Math.min(right, dx / n.x);
          else if (n.x < -1e-6) left = Math.max(left, dx / n.x);
          else if (dx < 0) right = -Infinity;
        }
        const lo = ceil(left), hi = floor(right);
        if (lo > hi) continue;
        const start = size * (iy + size * iz);
        this.field.fill(255, start + lo, start + hi + 1);
      }
    }
  }
}
