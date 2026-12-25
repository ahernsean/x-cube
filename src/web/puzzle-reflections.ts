import type * as Three from "three";
import type { ShapeFace } from "../core/piece-faces.ts";
import { convexFaces } from "../core/polyhedron.ts";

const WIDTH = 256;
const VOLUME_SIZE = 40;
const VOLUME_WIDTH = 7.2;
const NEAR = 1.15;
const MIRROR_RANGE = 12;
const RECORD = 6;
const COAT_IOR = 1.65;
const PLASTIC_REACH = 3;
const STICKER_BLUR = 1.25;
const faceOnReflectance = (ior: number) => ((ior - 1) / (ior + 1)) ** 2;

type PhysicalMesh = Three.Mesh<Three.BufferGeometry, Three.MeshPhysicalMaterial>;
type Face = {
  normal: Three.Vector3;
  offset: number;
  receiver: number;
  sticker?: PhysicalMesh;
  overlay?: PhysicalMesh;
  color: number;
};
type Piece = {
  group: Three.Group;
  body: PhysicalMesh;
  backings: PhysicalMesh[];
  id: number;
  bounds: Three.Sphere;
  points: Three.Vector3[];
  posedPoints: Three.Vector3[];
  faces: Face[];
  matrix: Three.Matrix4;
  visible: boolean;
  /** The rounding of its edges and corners: its plastic is its faces' polyhedron grown by this much. */
  radius: number;
};
export type ReflectionVariant = { stickers: boolean; plastic: boolean; faceLists: boolean; wash: boolean };
/**
 * How much of the reflections a frame draws: in motion, a sticker's blurred trace takes one
 * ray and the plastic's rounded edges and corners reflect only the room.
 */
export type ReflectionQuality = { motion: boolean };
type Outline = { edges: number[][]; samples: Three.Vector3[] };

// The body of the loops over the pieces a ray may hit (localReflection): checks piece `id`
// against each ray, keeping the nearest hit and, for a sticker, the one behind it.
const CHECK_PIECE = `
vec4 sphere = localRecord(id * 3);
if (dot(sphere.xyz - p, geometric) + sphere.w <= 0.0) continue;
vec4 cone = vec4(sphere.xyz, sphere.w + spread * ${NEAR});
if (!plastic && !localSphere(p, r, cone, ${NEAR})) continue;
for (int j = 0; j < rayCount; ++j) {
  if (dot(rays[j], geometric) <= 0.0) continue;
  LocalHit first = front[j];
  float limit = first.depth;
  // A ray touching a silhouette only covers part of its footprint.
  if (!plastic && first.thickness < 2.0 * localFeather(spread, first.depth)) limit = rear[j].depth;
  LocalHit hit = localHit(id, sphere, p, rays[j], limit);
  if (hit.face < 0) continue;
  if (hit.depth < first.depth) {
    if (!plastic) rear[j] = first;
    front[j] = hit;
  } else if (!plastic) {
    rear[j] = hit;
  }
}
`;

const shader = `
uniform highp sampler2D localPlanes;
uniform highp sampler3D localColor;
uniform mat4 localFromWorld;
uniform int localPieceCount;
uniform int localReceiverCount;
uniform int localReflectionMode;
uniform int localRoundedPlastic;
uniform int localStickerRays;
varying vec3 vLocalPosition;
varying vec3 vLocalNormal;
flat varying float vLocalReceiver;

vec4 localRecord(int i) {
  return texelFetch(localPlanes, ivec2(i % ${WIDTH}, i / ${WIDTH}), 0);
}

bool localSphere(vec3 p, vec3 d, vec4 sphere, float limit) {
  vec3 delta = sphere.xyz - p;
  float t = clamp(dot(delta, d), 0.0, limit);
  vec3 gap = delta - t * d;
  return dot(gap, gap) < sphere.w * sphere.w;
}

struct LocalHit {
  float depth;
  float thickness;
  int face;
  int piece;
};

LocalHit noLocalHit(float limit) {
  return LocalHit(limit, 0.0, -1, -1);
}

LocalHit localHit(int piece, vec4 sphere, vec3 p, vec3 d, float limit) {
  if (!localSphere(p, d, sphere, limit)) return noLocalHit(limit);
  vec4 range = localRecord(piece * 3 + 1);
  float enter = 0.0, leave = 100.0;
  int face = -1;
  for (int i = int(range.x); i < int(range.y); i += ${RECORD}) {
    vec4 plane = localRecord(i);
    float gap = plane.w - dot(plane.xyz, p);
    float approach = dot(plane.xyz, d);
    if (abs(approach) < 0.00001) {
      if (gap < 0.0) return noLocalHit(limit);
    } else {
      float t = gap / approach;
      if (approach < 0.0 && t > enter) {
        enter = t;
        face = i;
      }
      if (approach > 0.0) leave = min(leave, t);
      if (leave < enter || enter >= limit) return noLocalHit(limit);
    }
  }
  if (face < 0) return noLocalHit(limit);
  return LocalHit(enter, leave - enter, face, piece);
}

vec3 localHitColor(LocalHit hit, vec3 point, float feather) {
  vec3 body = localRecord(hit.piece * 3 + 2).rgb;
  vec4 color = localRecord(hit.face + 1);
  if (color.w == 0.0) return body;
  vec4 center = localRecord(hit.face + 2);
  vec3 delta = point - center.xyz;
  vec2 xy = vec2(dot(delta, localRecord(hit.face + 3).xyz), dot(delta, localRecord(hit.face + 4).xyz));
  float edgeDistance = -1.0;
  for (int i = int(color.w); i < int(center.w); ++i) {
    vec3 edge = localRecord(i).xyz;
    float distance = dot(edge.xy, xy) - edge.z;
    if (distance > feather) return body;
    edgeDistance = max(edgeDistance, distance);
  }
  float coverage = feather > 0.0 ? 1.0 - smoothstep(-feather, feather, edgeDistance) : 1.0;
  return mix(body, color.rgb, coverage);
}

// Coarse, premultiplied color samples. Leave room in the cone for the studio wherever
// it sees empty space. Keep its filter footprint clear of the receiving piece.
vec4 localWash(vec3 p, vec3 d, vec4 owner, float start) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 3; ++i) {
    float level = 1.0 + float(i) * 0.5;
    float radius = exp2(ceil(level)) * ${VOLUME_WIDTH / VOLUME_SIZE} * 1.5;
    float distance = start + float(i) * 0.58;
    vec3 q = p + d * distance;
    vec3 filterGap = max(abs(q - owner.xyz) - vec3(radius), vec3(0.0));
    if (dot(filterGap, filterGap) < owner.w * owner.w) continue;
    vec3 uv = q / ${VOLUME_WIDTH.toFixed(1)} + 0.5;
    if (any(greaterThan(abs(uv - 0.5), vec3(0.5)))) continue;
    vec4 tap = textureLod(localColor, uv, level) * exp(-0.5 * distance);
    sum += (1.0 - sum.a) * tap;
  }
  return sum;
}

vec3 turnTangent(vec3 v, vec3 axis, float cosine) {
  vec3 crossAxis = cross(axis, v);
  return v + crossAxis + cross(axis, crossAxis) / (1.0 + cosine);
}

vec4 localMirror(vec3 p, vec3 direction, vec2 candidates) {
  LocalHit front = noLocalHit(${MIRROR_RANGE.toFixed(1)});
  for (int i = int(candidates.x); i < int(candidates.y); ++i) {
    vec4 ids = localRecord(i);
    for (int k = 0; k < 4; ++k) {
      int id = int(ids[k]);
      if (id < 0) break;
      LocalHit hit = localHit(id, localRecord(id * 3), p, direction, front.depth);
      if (hit.face >= 0) front = hit;
    }
  }
  return front.face < 0 ? vec4(0.0) : vec4(localHitColor(front, p + direction * front.depth, 0.0), 1.0);
}

float localFeather(float spread, float depth) {
  return 0.0015 + spread * depth * 0.40;
}

float localCoverage(LocalHit hit, float feather) {
  return smoothstep(0.0, 2.0 * feather, hit.thickness);
}

vec4 localSample(LocalHit hit, vec3 p, vec3 d, float feather, float coverage, float range) {
  float weight = coverage * (1.0 - smoothstep(0.65, range, hit.depth));
  return weight * vec4(localHitColor(hit, p + d * hit.depth, feather), 1.0);
}

#ifdef LOCAL_FACE_LISTS
// A piece's plastic is the polyhedron of its faces, set in by its rounding radius, grown by
// that radius again: a point on it lies straight out from a face, an edge or a corner of the
// smaller polyhedron, and its normal points the same way, so stepping back along the
// (interpolated, unnormalized) normal by the radius finds that face, edge or corner exactly.
// From a point on a face, a ray can reach only what is in front of the face's plane; from an
// edge or a corner, only what is in front of one of its faces' planes set in by the radius.
// Each face keeps both as sets of pieces, one bit a piece (puzzle-reflections.ts, update),
// and an edge or a corner checks the union of its faces' sets, so no piece is checked twice.
// Returns how many faces the pixel lies on, with where each face's sets start: 1 on a face,
// 2 on an edge, 3 on a corner, 0 where it can't be told (a piece drawn at another size), and
// 4 for more than a corner has.
int localPlasticFaces(int ownerId, out int sets[3]) {
  vec4 range = localRecord(ownerId * 3 + 1);
  float radius = localRecord(ownerId * 3 + 2).w;
  if (radius < 0.0) return 0;
  vec3 inner = vLocalPosition - radius * vLocalNormal;
  float tolerance = 0.001 + 0.02 * radius;
  int n = 0;
  for (int i = int(range.x); i < int(range.y); i += ${RECORD}) {
    vec4 plane = localRecord(i);
    if (dot(plane.xyz, inner) < plane.w - radius - tolerance) continue;
    if (n == 3) return 4;
    sets[n++] = int(localRecord(i + ${RECORD - 1}).x);
  }
  return n;
}
#endif

vec4 localReflection(vec3 incident, vec3 normal, float roughness, bool plastic, bool mirror) {
  int surface = int(vLocalReceiver);
  vec4 receiver = plastic ? vec4(0.0) : localRecord(localPieceCount * 3 + surface - 1);
  // A sticker with every other piece behind its plane only sees the studio.
  if (!plastic && receiver.y == receiver.w) return vec4(0.0);
  int ownerId = plastic ? -surface - 1 : int(receiver.x);
  vec3 geometric = normalize(vLocalNormal);
  vec3 p = vLocalPosition + geometric * 0.003;
  vec3 r = normalize(reflect(incident, normal));
  float horizon = dot(r, geometric);
  if (mirror) {
    if (horizon <= 0.0) return vec4(0.0);
    return localMirror(p, r, receiver.yw);
  }

  // Keep the sampling frame fixed to the sticker as the reflected ray turns.
  // A cone of directions covers a larger patch on more distant surfaces.
  float spread = plastic ? 0.0 : ${STICKER_BLUR.toFixed(2)} * (0.04 + 0.22 * roughness);
  if (horizon <= -2.0 * spread) return vec4(0.0);
  vec3 faceTangent = normalize(cross(abs(geometric.z) < 0.85 ? vec3(0, 0, 1) : vec3(0, 1, 0), geometric));
  vec3 tangent = turnTangent(faceTangent, cross(geometric, r), horizon);
  vec3 across = cross(r, tangent);
  int rayCount = plastic ? 1 : localStickerRays;
  vec3 rays[5] = vec3[5](
    r, normalize(r + spread * tangent), normalize(r - spread * tangent),
    normalize(r + spread * across), normalize(r - spread * across));
  float range = plastic ? ${PLASTIC_REACH.toFixed(1)} : ${NEAR};
  LocalHit front[5], rear[5];
  for (int j = 0; j < rayCount; ++j) {
    front[j] = noLocalHit(range);
    if (!plastic) rear[j] = noLocalHit(${NEAR});
  }
  vec2 list = plastic ? localRecord(ownerId * 3 + 1).zw : receiver.yz;
#ifdef LOCAL_FACE_LISTS
  int sets[3];
  int faces = plastic ? localPlasticFaces(ownerId, sets) : 1;
  // In motion, rounded edges and corners reflect only the studio.
  if (plastic && faces != 1 && localRoundedPlastic == 0) return vec4(0.0);
  if (plastic && faces >= 1 && faces <= 3) {
    // A face's sets: the pieces in front of its plane, then those in front of it set in by
    // the radius; each is the nearby pieces' bits, then the farther ones', 64 pieces a texel.
    int blocks = (localPieceCount + 63) / 64;
    int set = faces == 1 ? 0 : 2 * blocks;
    for (int part = 0; part < 2 * blocks; ++part) {
      uvec4 bits = uvec4(0u);
      for (int f = 0; f < faces; ++f) bits |= uvec4(localRecord(sets[f] + set + part));
      int base = (part % blocks) * 64;
      for (int w = 0; w < 4; ++w) {
        uint word = bits[w];
        while (word != 0u) {
          // WebGL 2 has no findLSB: the lowest bit set is a power of two below 2^16, whose
          // logarithm a float holds exactly.
          uint low = word & (~word + 1u);
          int id = base + w * 16 + int(log2(float(low)) + 0.5);
          word ^= low;
          ${CHECK_PIECE}
        }
      }
    }
  } else
#endif
  for (int i = int(list.x); i < int(list.y); ++i) {
    vec4 ids = localRecord(i);
    for (int k = 0; k < 4; ++k) {
      int id = int(ids[k]);
      if (id < 0) break;
      ${CHECK_PIECE}
    }
  }
  vec4 near = vec4(0.0);
  for (int j = 0; j < rayCount; ++j) {
    LocalHit first = front[j];
    if (first.face < 0) continue;
    float feather = plastic ? 0.0 : localFeather(spread, first.depth);
    float coverage = plastic ? 1.0 : localCoverage(first, feather);
    vec4 tap = localSample(first, p, rays[j], feather, coverage, range);
    if (!plastic) {
      if (coverage < 1.0 && rear[j].face >= 0) {
        LocalHit second = rear[j];
        float rearFeather = localFeather(spread, second.depth);
        tap += (1.0 - coverage) * localSample(second, p, rays[j], rearFeather, localCoverage(second, rearFeather), range);
      }
      tap *= (rayCount == 5 ? 0.20 : 1.0) * smoothstep(0.0, 0.035, dot(rays[j], geometric));
    }
    near += tap;
  }
  if (localReflectionMode == 2 || near.a >= 0.999) return near;
  vec4 owner = localRecord(ownerId * 3);
  float fade = plastic ? 1.0 : smoothstep(0.0, 0.035, horizon);
  return near + fade * (1.0 - near.a) * localWash(p, r, owner, 0.75);
}
`;

/** One-bounce clear-coat reflections in the moving puzzle's coordinate system. */
export class PuzzleReflections {
  private pieces: Piece[] = [];
  private placementCopyStart?: { pieces: number; receivers: number };
  private outlines = new WeakMap<Three.BufferGeometry, Outline>();
  private texture: Three.DataTexture;
  private planeData = new Float32Array(WIDTH * 4);
  private three: typeof Three;
  private colorData = new Uint8Array(VOLUME_SIZE ** 3 * 4);
  private colorVolume: Three.Data3DTexture;
  private fromWorld: { value: Three.Matrix4 };
  private count = { value: 0 };
  private receivers = { value: 0 };
  private reflectionMode: { value: 0 | 1 | 2 }; // 0: room only, 1: clear coat, 2: near reflection probe
  private roundedPlastic = { value: 1 };
  private stickerRays = { value: 5 };
  private drawing: ReflectionQuality = { motion: false };
  private materials = new Set<Three.MeshPhysicalMaterial>();
  private dirty = true;
  private matrix: Three.Matrix4;
  private stickerMatrix: Three.Matrix4;
  private vector: Three.Vector3;
  private color: Three.Color;
  readonly timing = { planes: 0, planeUpload: 0, volume: 0, volumeUpload: 0, updated: false };
  /**
   * How many pieces the shader checks, on average: for a pixel of a piece's plastic, and for
   * a pixel of a sticker, in its blurred trace (`stickerNear`) and its sharp one (`stickerAll`).
   * `plastic` is a whole piece's list; a pixel on a face checks `plasticFace` of them, and
   * one on an edge or a corner the union of its faces' sets of `plasticEdge` each.
   */
  readonly lists = { plastic: 0, plasticFace: 0, plasticEdge: 0, stickerNear: 0, stickerAll: 0 };
  /**
   * Which reflections the shader draws, for the timing audit to tell their costs apart:
   * on stickers, on plastic, whether plastic checks only the pieces in front of its face,
   * edge or corner (`faceLists`), and whether a ray that hits no piece takes the coarse color
   * volume's fill (`wash`). Each variant is a program of its own; the quality (setQuality)
   * is uniforms, so it changes from one frame to the next for nothing.
   */
  private variant: ReflectionVariant = { stickers: true, plastic: true, faceLists: true, wash: true };

  constructor(three: typeof Three, enabled = true) {
    this.three = three;
    this.reflectionMode = { value: enabled ? 1 : 0 };
    this.texture = new three.DataTexture(this.planeData, WIDTH, 1, three.RGBAFormat, three.FloatType);
    this.colorVolume = new three.Data3DTexture(this.colorData, VOLUME_SIZE, VOLUME_SIZE, VOLUME_SIZE);
    this.colorVolume.format = three.RGBAFormat;
    this.colorVolume.minFilter = three.LinearMipmapLinearFilter;
    this.colorVolume.magFilter = three.LinearFilter;
    this.colorVolume.generateMipmaps = true;
    this.fromWorld = { value: new three.Matrix4() };
    this.matrix = new three.Matrix4();
    this.stickerMatrix = new three.Matrix4();
    this.vector = new three.Vector3();
    this.color = new three.Color();
  }

  get mode() {
    return this.reflectionMode.value;
  }

  get currentVariant(): ReflectionVariant {
    return { ...this.variant };
  }

  setVariant(variant: Partial<ReflectionVariant>) {
    const next = { ...this.variant, ...variant };
    if (JSON.stringify(next) === JSON.stringify(this.variant)) return;
    this.variant = next;
    for (const material of this.materials) material.needsUpdate = true;
  }

  /** The shader with the variant's changes (setVariant), all of them for the timing audit only. */
  private variantShader() {
    if (this.variant.wash) return shader;
    return shader.replace("if (localReflectionMode == 2 || near.a >= 0.999) return near;", "return near;");
  }

  get variantKey() {
    const { stickers, plastic, faceLists, wash } = this.variant;
    return stickers && plastic && faceLists && wash ? "" : `/${+stickers}${+plastic}${+faceLists}${+wash}`;
  }

  get quality(): ReflectionQuality {
    return { ...this.drawing };
  }

  setQuality(quality: Partial<ReflectionQuality>) {
    this.drawing = { ...this.drawing, ...quality };
    const { motion } = this.drawing;
    this.roundedPlastic.value = motion ? 0 : 1;
    this.stickerRays.value = motion ? 1 : 5;
  }

  setMode(mode: 0 | 1 | 2) {
    const changedProgram = (mode === 0) !== (this.mode === 0);
    this.reflectionMode.value = mode;
    if (changedProgram) {
      for (const material of this.materials) material.needsUpdate = true;
    }
  }

  clear() {
    this.pieces = [];
    this.placementCopyStart = undefined;
    this.receivers.value = 0;
    this.dirty = true;
  }

  add(group: Three.Group, body: PhysicalMesh, faces: ShapeFace[], radius: number) {
    const owner = this.pieces.length;
    const planes = faces.map(({ normal, vertices }) => ({
      normal,
      offset: new this.three.Vector3(...normal).dot(this.vector.set(...vertices[0])) + radius,
    }));
    const points = [...new Set(convexFaces(planes).flatMap((face) => face.vertices))]
      .map((p) => new this.three.Vector3(...p));
    this.pieces.push({
      id: owner, group, body, backings: [], bounds: new this.three.Sphere().setFromPoints(points),
      points, posedPoints: points.map((p) => p.clone()),
      matrix: new this.three.Matrix4(), visible: false, radius,
      faces: planes.map(({ normal, offset }) => ({
        normal: new this.three.Vector3(...normal), offset, receiver: this.receivers.value++, color: -1,
      })),
    });
    this.setReceiver(body, -(owner + 1));
    this.dirty = true;
    return owner;
  }

  /** A backing belongs to the same receiver as its piece's rounded shell. */
  backing(owner: number, mesh: PhysicalMesh) {
    this.pieces[owner].backings.push(mesh);
    this.setReceiver(mesh, -(owner + 1));
  }

  addPlacementCopy(owner: number, group: Three.Group, surfaces: Map<PhysicalMesh, PhysicalMesh>) {
    this.placementCopyStart ??= { pieces: this.pieces.length, receivers: this.receivers.value };
    const original = this.pieces[owner];
    const id = this.pieces.length;
    const body = surfaces.get(original.body)!;
    const faces = original.faces.map(({ normal, offset, sticker }) => ({
      normal, offset, receiver: this.receivers.value++, color: -1,
      sticker: sticker && surfaces.get(sticker),
    }));
    this.pieces.push({
      id, group, body, backings: original.backings.map(mesh => surfaces.get(mesh)!), faces, bounds: original.bounds, points: original.points,
      posedPoints: original.points.map(point => point.clone()),
      matrix: new this.three.Matrix4(), visible: false, radius: original.radius,
    });
    this.setReceiver(body, -(id + 1));
    for (const backing of this.pieces[id].backings) this.setReceiver(backing, -(id + 1));
    for (const { sticker, receiver } of faces) {
      if (sticker) this.setReceiver(sticker, receiver + 1);
    }
    this.dirty = true;
  }

  clearPlacementCopies() {
    if (!this.placementCopyStart) return;
    this.pieces.length = this.placementCopyStart.pieces;
    this.receivers.value = this.placementCopyStart.receivers;
    this.placementCopyStart = undefined;
    this.dirty = true;
  }

  sticker(owner: number, face: number, mesh: PhysicalMesh, overlay = false) {
    const entry = this.pieces[owner].faces[face];
    if (overlay) entry.overlay = mesh;
    else entry.sticker = mesh;
    this.setReceiver(mesh, entry.receiver + 1);
    this.dirty = true;
  }

  private setReceiver(mesh: PhysicalMesh, receiver: number) {
    const geometry = mesh.geometry;
    const ids = new Float32Array(geometry.attributes.position.count).fill(receiver);
    geometry.setAttribute("localReflectionReceiver", new this.three.BufferAttribute(ids, 1));
  }

  clearOverlays() {
    for (const piece of this.pieces) {
      for (const face of piece.faces) {
        if (!face.overlay) continue;
        face.overlay = undefined;
        this.dirty = true;
      }
    }
  }

  overlay(owner: number, normal: Three.Vector3, mesh: PhysicalMesh) {
    const face = this.pieces[owner]?.faces.findIndex((f) => f.normal.dot(normal) > 0.999);
    if (face !== undefined && face >= 0) this.sticker(owner, face, mesh, true);
  }

  material(mat: Three.MeshPhysicalMaterial, surface: "sticker" | "plastic" = "sticker") {
    const plastic = surface === "plastic";
    const previous = mat.onBeforeCompile;
    const key = mat.customProgramCacheKey();
    this.materials.add(mat);
    mat.customProgramCacheKey = () => key + (this.mode ? "/local-clearcoat/" + surface + this.variantKey : "/room-clearcoat");
    mat.onBeforeCompile = (program, renderer) => {
      previous.call(mat, program, renderer);
      // Three.js fixes the coat's Fresnel reflectance at 4%. Set the coat's own IOR
      // before the lighting pass so the key light, studio and puzzle use the same coat.
      program.fragmentShader = program.fragmentShader.replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoatF0 = vec3(${faceOnReflectance(COAT_IOR).toFixed(8)});
#endif
`);
      // Three.js retains the last compiled variant's uniforms when switching
      // to a cached program. Keep the bindings available for both variants.
      Object.assign(program.uniforms, {
        localPlanes: { value: this.texture }, localColor: { value: this.colorVolume },
        localFromWorld: this.fromWorld, localPieceCount: this.count, localReceiverCount: this.receivers, localReflectionMode: this.reflectionMode,
        localRoundedPlastic: this.roundedPlastic, localStickerRays: this.stickerRays,
      });
      if (!this.mode || !this.variant[plastic ? "plastic" : "stickers"]) return;
      program.vertexShader = `
uniform mat4 localFromWorld;
attribute float localReflectionReceiver;
varying vec3 vLocalPosition;
varying vec3 vLocalNormal;
flat varying float vLocalReceiver;
` + program.vertexShader.replace("#include <worldpos_vertex>", `#include <worldpos_vertex>
mat4 localFromModel = localFromWorld * modelMatrix;
vLocalPosition = (localFromModel * vec4(transformed, 1.0)).xyz;
vLocalNormal = mat3(localFromModel) * normal;
vLocalReceiver = localReflectionReceiver;
`);
      // Where volume shading is present, compose local reflections after it has
      // dimmed the studio, so the reflected pieces keep their own colors.
      const room = program.fragmentShader.includes("// volume-shaded-radiance") ? "// volume-shaded-radiance" : "#include <lights_fragment_maps>";
      program.fragmentShader = program.fragmentShader
        .replace("void main() {", (this.variant.faceLists ? "#define LOCAL_FACE_LISTS\n" : "") + this.variantShader() + "\nvoid main() {")
        .replace(room, `${room}
#ifdef USE_CLEARCOAT
vec4 local = vec4(0.0);
if (${plastic
  ? "vLocalReceiver < 0.0 && int(-vLocalReceiver) <= localPieceCount"
  : "vLocalReceiver > 0.0 && int(vLocalReceiver) <= localReceiverCount"}) {
  mat3 toLocal = mat3(localFromWorld);
  vec3 incident = -toLocal * inverseTransformDirection(geometryViewDir, viewMatrix);
  vec3 coatNormal = toLocal * inverseTransformDirection(geometryClearcoatNormal, viewMatrix);
#ifdef USE_CLEARCOAT_NORMALMAP
  const bool mirror = false;
#else
  const bool mirror = ${!plastic};
#endif
  local = localReflection(incident, normalize(coatNormal), material.clearcoatRoughness, ${plastic}, mirror);
  // The local color is premultiplied by coverage. The studio fills the rest.
  clearcoatRadiance = local.rgb + (1.0 - local.a) * clearcoatRadiance;
}
#endif
`)
        .replace("#include <opaque_fragment>", `#include <opaque_fragment>
#ifdef USE_CLEARCOAT
if (localReflectionMode == 2) {
  gl_FragColor = vec4(local.rgb, local.a);
  return;
}
#endif
`);
    };
    return mat;
  }

  /** Makes the next update redo its work, as when a piece has moved (for the timing audit). */
  invalidate() {
    this.dirty = true;
  }

  update(pivot: Three.Group, renderer: Three.WebGLRenderer) {
    const start = performance.now();
    this.timing.updated = false;
    this.timing.volume = this.timing.planeUpload = this.timing.volumeUpload = 0;
    if (!this.mode) {
      this.timing.planes = 0;
      return;
    }
    const reach = PLASTIC_REACH;
    pivot.updateMatrix();
    this.fromWorld.value.copy(pivot.matrix).invert();
    this.count.value = this.pieces.length;
    for (const piece of this.pieces) {
      const { group } = piece;
      const visible = group.parent !== null && group.visible && piece.body.visible;
      if (visible !== piece.visible) {
        piece.visible = visible;
        this.dirty = true;
      }
      if (!visible) continue;
      group.updateMatrix();
      this.matrix.copy(group.matrix);
      if (group.parent !== pivot) {
        group.parent!.updateMatrix();
        this.matrix.premultiply(group.parent!.matrix);
      }
      if (!piece.matrix.equals(this.matrix)) {
        piece.matrix.copy(this.matrix);
        this.dirty = true;
      }
      for (const face of piece.faces) {
        const mesh = face.overlay ?? face.sticker;
        const color = mesh?.visible && mesh.material.visible ? mesh.material.color.getHex(this.three.LinearSRGBColorSpace) : -1;
        if (color !== face.color) {
          face.color = color;
          this.dirty = true;
        }
      }
    }
    if (!this.dirty) {
      this.timing.planes = performance.now() - start;
      return;
    }

    // Each piece starts with a sphere, its face range, and its plastic color.
    // One record per sticker points at its candidate list. The remaining records
    // hold face planes, sticker colors and frames, and the sticker outline edges.
    const entries: number[] = new Array(this.pieces.length * 12 + this.receivers.value * 4).fill(0);
    const patches: { outline: Outline; matrix: Three.Matrix4; color: number }[] = [];
    for (const [id, piece] of this.pieces.entries()) {
      const { bounds, matrix, visible } = piece;
      if (!visible) continue;
      const index = id * 12;
      const c = this.vector.copy(bounds.center).applyMatrix4(matrix);
      entries[index] = c.x;
      entries[index + 1] = c.y;
      entries[index + 2] = c.z;
      entries[index + 3] = bounds.radius + 0.004;
      piece.points.forEach((p, i) => piece.posedPoints[i].copy(p).applyMatrix4(matrix));
      entries[index + 4] = entries.length / 4;
      const bodyColor = piece.body.material.color;
      entries[index + 8] = bodyColor.r;
      entries[index + 9] = bodyColor.g;
      entries[index + 10] = bodyColor.b;
      // A piece drawn larger or smaller (a placement choice) keeps its whole list.
      entries[index + 11] = Math.abs(matrix.determinant() - 1) < 1e-3 ? piece.radius : -1;
      const faceStart = entries.length;
      for (const face of piece.faces) {
        const n = this.vector.copy(face.normal).transformDirection(matrix);
        const e = matrix.elements;
        entries.push(n.x, n.y, n.z, face.offset + n.x * e[12] + n.y * e[13] + n.z * e[14]);
        for (let j = 1; j < RECORD; ++j) entries.push(0, 0, 0, 0);
      }
      entries[index + 5] = entries.length / 4;
      for (const [i, face] of piece.faces.entries()) {
        if (face.color < 0) continue;
        const mesh = (face.overlay ?? face.sticker)!;
        const outline = this.outline(mesh.geometry);
        if (!outline.edges.length) continue;
        mesh.updateMatrix();
        this.stickerMatrix.multiplyMatrices(face.overlay ? mesh.parent!.matrix : matrix, mesh.matrix);
        const e = this.stickerMatrix.elements;
        const at = faceStart + i * RECORD * 4 + 4;
        const color = mesh.material.color;
        const data = [
          color.r, color.g, color.b, entries.length / 4,
          e[12], e[13], e[14], entries.length / 4 + outline.edges.length,
          e[0], e[1], e[2], 0,
          e[4], e[5], e[6], 0];
        for (let j = 0; j < data.length; ++j) entries[at + j] = data[j];
        for (const edge of outline.edges) entries.push(edge[0], edge[1], edge[2], 0);
        patches.push({ outline, matrix: this.stickerMatrix.clone(), color: face.color });
      }
    }
    // Plastic checks nearby pieces first so those hits can shorten its longer ray.
    // Stickers still use the shorter list for the cone and cull by their flat plane.
    const receiverStart = this.pieces.length * 12;
    const sizes = { pieces: 0, plastic: 0, faces: 0, plasticFace: 0, plasticEdge: 0, stickers: 0, stickerNear: 0, stickerAll: 0 };
    for (const [id, piece] of this.pieces.entries()) {
      if (!piece.visible) continue;
      const at = id * 12;
      const nearby = new Set<Piece>();
      const farther: number[] = [];
      entries[at + 6] = entries.length / 4;
      for (const candidate of this.pieces) {
        if (candidate === piece || !candidate.visible) continue;
        const b = candidate.id * 12;
        const x = entries[at] - entries[b], y = entries[at + 1] - entries[b + 1], z = entries[at + 2] - entries[b + 2];
        const distanceSquared = x * x + y * y + z * z;
        const radii = entries[at + 3] + entries[b + 3];
        if (distanceSquared <= (radii + NEAR) ** 2) {
          nearby.add(candidate);
          entries.push(candidate.id);
        } else if (distanceSquared <= (radii + reach) ** 2) {
          farther.push(candidate.id);
        }
      }
      for (const candidate of farther) entries.push(candidate);
      sizes.pieces++;
      sizes.plastic += nearby.size + farther.length;
      while (entries.length % 4 !== 0) entries.push(-1);
      entries[at + 7] = entries.length / 4;
      // For its plastic, each face's sets of pieces (localPlasticFaces), one bit a piece, 64 to a
      // texel: those with a point in front of its plane, then those in front of it set in by
      // the rounding radius, each as the nearby pieces' bits and then the farther ones', so
      // the nearby hits come first and shorten the longer ray.
      const reachable = [...nearby, ...farther.map((c) => this.pieces[c])];
      const words = Math.ceil(this.pieces.length / 64) * 4;
      for (const i of piece.faces.keys()) {
        const plane = (entries[at + 4] + i * RECORD) * 4;
        const [x, y, z, offset] = entries.slice(plane, plane + 4);
        const strictAt = offset + 0.001, setAt = offset - piece.radius - 0.001;
        const sets = new Array(4 * words).fill(0);
        const add = (set: number, candidate: Piece) => {
          const far = nearby.has(candidate) ? 0 : 1, c = candidate.id;
          sets[(set * 2 + far) * words + (c >> 4)] += 1 << (c & 15);
        };
        for (const candidate of reachable) {
          const b = candidate.id * 12;
          if (x * entries[b] + y * entries[b + 1] + z * entries[b + 2] + entries[b + 3] <= setAt) continue;
          let most = -Infinity;
          for (const p of candidate.posedPoints) most = Math.max(most, x * p.x + y * p.y + z * p.z);
          if (most <= setAt) continue;
          add(1, candidate);
          sizes.plasticEdge++;
          if (most <= strictAt) continue;
          add(0, candidate);
          sizes.plasticFace++;
        }
        entries[plane + (RECORD - 1) * 4] = entries.length / 4;
        for (const word of sets) entries.push(word);
        sizes.faces++;
      }
      for (const [i, face] of piece.faces.entries()) {
        if (face.color < 0) continue;
        const plane = (entries[at + 4] + i * RECORD) * 4;
        const [x, y, z, offset] = entries.slice(plane, plane + 4);
        const header = receiverStart + face.receiver * 4;
        entries[header] = id;
        entries[header + 1] = entries.length / 4;
        // Keep near pieces first for the blurred trace. The mirror can see the
        // rest of the pieces in front of the plane, out to the back of the puzzle.
        const distant: number[] = [];
        const nearStart = entries.length;
        for (const candidate of this.pieces) {
          if (candidate === piece || !candidate.visible) continue;
          const b = candidate.id * 12;
          if (x * entries[b] + y * entries[b + 1] + z * entries[b + 2] + entries[b + 3] <= offset) continue;
          if (!candidate.posedPoints.some((p) => x * p.x + y * p.y + z * p.z > offset + 0.001)) continue;
          if (nearby.has(candidate)) entries.push(candidate.id);
          else distant.push(candidate.id);
        }
        sizes.stickers++;
        sizes.stickerNear += entries.length - nearStart;
        sizes.stickerAll += entries.length - nearStart + distant.length;
        while (entries.length % 4 !== 0) entries.push(-1);
        entries[header + 2] = entries.length / 4;
        for (const candidate of distant) entries.push(candidate);
        while (entries.length % 4 !== 0) entries.push(-1);
        entries[header + 3] = entries.length / 4;
      }
    }
    this.lists.plastic = sizes.plastic / Math.max(1, sizes.pieces);
    this.lists.plasticFace = sizes.plasticFace / Math.max(1, sizes.faces);
    this.lists.plasticEdge = sizes.plasticEdge / Math.max(1, sizes.faces);
    this.lists.stickerNear = sizes.stickerNear / Math.max(1, sizes.stickers);
    this.lists.stickerAll = sizes.stickerAll / Math.max(1, sizes.stickers);
    const height = Math.max(1, Math.ceil(entries.length / (WIDTH * 4)));
    if (this.texture.image.height < height) {
      this.texture.dispose();
      this.planeData = new Float32Array(WIDTH * height * 4);
      this.texture.source.data = { data: this.planeData, width: WIDTH, height };
    }
    this.planeData.set(entries);
    this.texture.needsUpdate = true;
    const packed = performance.now();
    this.timing.planes = packed - start;

    this.colorData.fill(0);
    const scale = VOLUME_SIZE / VOLUME_WIDTH;
    for (const { outline, matrix, color } of patches) {
      for (const point of outline.samples) {
        const p = this.vector.copy(point).applyMatrix4(matrix);
        const x = Math.floor(p.x * scale + VOLUME_SIZE / 2);
        const y = Math.floor(p.y * scale + VOLUME_SIZE / 2);
        const z = Math.floor(p.z * scale + VOLUME_SIZE / 2);
        if (Math.min(x, y, z) < 0 || Math.max(x, y, z) >= VOLUME_SIZE) continue;
        const at = 4 * (x + VOLUME_SIZE * (y + VOLUME_SIZE * z));
        this.colorData[at] = color >> 16;
        this.colorData[at + 1] = (color >> 8) & 255;
        this.colorData[at + 2] = color & 255;
        this.colorData[at + 3] = 255;
      }
    }
    this.colorVolume.needsUpdate = true;
    const voxelized = performance.now();
    this.timing.volume = voxelized - packed;
    renderer.initTexture(this.texture);
    const uploaded = performance.now();
    renderer.initTexture(this.colorVolume);
    this.timing.planeUpload = uploaded - voxelized;
    this.timing.volumeUpload = performance.now() - uploaded;
    this.timing.updated = true;
    this.dirty = false;
  }

  private outline(geometry: Three.BufferGeometry): Outline {
    const cached = this.outlines.get(geometry);
    if (cached) return cached;
    const p = geometry.getAttribute("position");
    // ShapeGeometry stores the perimeter in order. Use the same rounded polygon
    // the rasterizer draws. Its plane geometry counterpart is the editor overlay.
    const indices = geometry.type === "PlaneGeometry" ? [0, 1, 3, 2] : Array.from({ length: p.count }, (_, i) => i);
    const centerX = indices.reduce((sum, i) => sum + p.getX(i), 0) / indices.length;
    const centerY = indices.reduce((sum, i) => sum + p.getY(i), 0) / indices.length;
    const edges: number[][] = [];
    for (const [j, a] of indices.entries()) {
      const b = indices[(j + 1) % indices.length];
      let x = p.getY(b) - p.getY(a), y = p.getX(a) - p.getX(b);
      const length = Math.hypot(x, y);
      if (length < 1e-6) continue;
      if (x * (centerX - p.getX(a)) + y * (centerY - p.getY(a)) > 0) {
        x = -x;
        y = -y;
      }
      edges.push([x / length, y / length, (x * p.getX(a) + y * p.getY(a)) / length]);
    }
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    const samples: Three.Vector3[] = [];
    const step = 0.115;
    for (let x = min.x + step / 2; x <= max.x; x += step) {
      for (let y = min.y + step / 2; y <= max.y; y += step) {
        if (edges.every(([a, b, c]) => a * x + b * y <= c)) samples.push(new this.three.Vector3(x, y, 0));
      }
    }
    if (!samples.length) samples.push(new this.three.Vector3(centerX, centerY, 0));
    const result = { edges, samples };
    this.outlines.set(geometry, result);
    return result;
  }
}
