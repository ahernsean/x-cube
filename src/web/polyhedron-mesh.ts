import type * as Three from "three";
import type { Vec3 } from "../core/geometry.ts";
import type { ShapeFace } from "../core/piece-faces.ts";
import { centroid, convexFaces, dot } from "../core/polyhedron.ts";
import type { PieceLook } from "../core/puzzle.ts";

/** Inset each face's supporting plane, retaining its sticker and shared vertices. */
export function insetPieceFaces(faces: readonly ShapeFace[], look: PieceLook, radius = look.radius): ShapeFace[] {
  const planes = faces.map((face) => ({ normal: face.normal, offset: dot(face.normal, face.vertices[0]) - radius - (face.sticker && !look.gapOnStickers ? 0 : look.gap) }));
  return convexFaces(planes).map(({ plane, vertices }) => ({ ...faces[plane], vertices }));
}

/** Plastic behind the rounded shell. With sharp hidden edges, the piece's own solid below
 * the rounding: its cut faces where the rounded shell's are (in by the gap) and its outer
 * faces in by the rounding radius, so its edges along the cuts stay sharp under the
 * rounded shell. Otherwise a backing kept beneath stickers and filling the piece's cuts. */
export function backingPieceFaces(faces: readonly ShapeFace[], look: PieceLook): ShapeFace[] {
  if (look.hiddenEdges === "sharp") {
    const planes = faces.map((face) => ({ normal: face.normal,
      offset: dot(face.normal, face.vertices[0]) - (face.sticker ? look.radius + (look.gapOnStickers ? look.gap : 0) : look.gap) }));
    return convexFaces(planes).map(({plane, vertices}) => ({normal: planes[plane].normal, vertices, sticker: null}));
  }
  const inset = look.backingInset;
  if (inset === undefined) return [];
  const planes = faces.map(face => ({ normal: face.normal, offset: dot(face.normal, face.vertices[0]) - (face.sticker ? inset : 0) }));
  return convexFaces(planes).map(({plane, vertices}) => ({normal: planes[plane].normal, vertices, sticker: null}));
}

/** Expand an inset polyhedron by a ball of the rounding radius. Flat faces are joined
 * by cylindrical edges and spherical corners, all with continuous surface normals. */
export function roundedPolyhedron(THREE: typeof Three, faces: readonly ShapeFace[], radius: number, segments = 6, cornerMesh: PieceLook["cornerMesh"] = "ring"): Three.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  const vertexIndex = new Map<string, number>();
  const faceNormals = faces.map(({ normal }) => new THREE.Vector3(...normal));
  const vertices = new Map<Vec3, { point: Three.Vector3; normals: Three.Vector3[] }>();
  const edges = new Map<Vec3, Map<Vec3, Three.Vector3>>();
  const emit = (p: Three.Vector3, n: Three.Vector3) => {
    // Share only vertices with the same float32 position and normal, as uploaded to
    // the GPU. Distinct normals at a coincident position must stay separate.
    const values = [p.x + n.x * radius, p.y + n.y * radius, p.z + n.z * radius, n.x, n.y, n.z].map(Math.fround);
    const key = values.join(",");
    let index = vertexIndex.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      vertexIndex.set(key, index);
      positions.push(...values.slice(0, 3));
      normals.push(...values.slice(3));
    }
    indices.push(index);
  };
  const edgeSegments = cornerMesh === "normal-grid" ? segments * 2 : segments;
  const arc = (a: Three.Vector3, b: Three.Vector3) => Array.from({ length: edgeSegments + 1 }, (_, i) => {
    const t = i / edgeSegments;
    return cornerMesh === "normal-grid"
      ? a.clone().multiplyScalar(t <= .5 ? 1 : (1 - t) * 2).addScaledVector(b, t <= .5 ? t * 2 : 1).normalize()
      : a.clone().lerp(b, t).normalize();
  });

  faces.forEach(({ vertices: polygon }, f) => {
    const n = faceNormals[f];
    const points = polygon.map((v) => {
      if (!vertices.has(v)) vertices.set(v, { point: new THREE.Vector3(...v), normals: [] });
      const vertex = vertices.get(v)!;
      vertex.normals.push(n);
      return vertex.point;
    });
    for (let i = 1; i < points.length - 1; i++) {
      emit(points[0], n);
      emit(points[i], n);
      emit(points[i + 1], n);
    }
    for (let i = 0; i < polygon.length; i++) {
      const j = (i + 1) % polygon.length;
      const a = polygon[i], b = polygon[j];
      const other = edges.get(b)?.get(a);
      if (!other) {
        if (!edges.has(a)) edges.set(a, new Map());
        edges.get(a)!.set(b, n);
        continue;
      }
      const along = arc(n, other);
      for (let k = 0; k < edgeSegments; k++) {
        emit(points[i], along[k]);
        emit(points[i], along[k + 1]);
        emit(points[j], along[k]);
        emit(points[j], along[k]);
        emit(points[i], along[k + 1]);
        emit(points[j], along[k + 1]);
      }
    }
  });

  for (const { point, normals: around } of vertices.values()) {
    if (cornerMesh === "normal-grid" && around.length === 3) {
      // Three normal-space patches meet on the corner's diagonals. Their sampling
      // matches the cylindrical edges and keeps the face-corner glints smooth.
      for (let f = 0; f < 3; f++) {
        const n = around[f], a = around[(f + 1) % 3], b = around[(f + 2) % 3];
        const normal = (i: number, j: number) => n.clone().addScaledVector(a, i / segments).addScaledVector(b, j / segments).normalize();
        const ccw = new THREE.Vector3().crossVectors(a, b).dot(n) > 0;
        for (let i = 0; i < segments; i++) for (let j = 0; j < segments; j++) {
          const quad = [normal(i, j), normal(i + 1, j), normal(i + 1, j + 1), normal(i, j + 1)];
          const order = ccw ? [0, 1, 3, 1, 2, 3] : [0, 3, 1, 1, 3, 2];
          for (const k of order) emit(point, quad[k]);
        }
      }
      continue;
    }
    const mid = new THREE.Vector3();
    for (const n of around) mid.add(n);
    mid.normalize();
    const u = around[0].clone().addScaledVector(mid, -mid.dot(around[0]));
    const v = new THREE.Vector3().crossVectors(mid, u);
    const angle = (n: Three.Vector3) => Math.atan2(n.dot(v), n.dot(u));
    around.sort((a, b) => angle(a) - angle(b));
    around.forEach((n, i) => {
      const rim = arc(n, around[(i + 1) % around.length]);
      const inner = rim.map((n) => mid.clone().lerp(n, 0.5).normalize());
      for (let k = 0; k < edgeSegments; k++) {
        for (const n of [mid, inner[k], inner[k + 1], inner[k], rim[k], inner[k + 1], inner[k + 1], rim[k], rim[k + 1]]) {
          emit(point, n);
        }
      }
    });
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/** Round the corners of the sticker and leave a small border on the flat part of the plastic. */
export function polygonSticker(THREE: typeof Three, face: ShapeFace, faceOffset: number, inset = 0.014, cornerRadius = 0.075) {
  const center = new THREE.Vector3(...centroid(face.vertices));
  const n = new THREE.Vector3(...face.normal);
  // The sticker's frame runs along its face's first edge, which also lines up the gloss film.
  const u = new THREE.Vector3(...face.vertices[1]).sub(new THREE.Vector3(...face.vertices[0]));
  u.addScaledVector(n, -n.dot(u)).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const points = face.vertices.map((p) => {
    const rel = new THREE.Vector3(...p).sub(center);
    return new THREE.Vector2(rel.dot(u), rel.dot(v));
  });
  // Clip against each inset edge. A short edge can disappear as its two neighbors meet.
  let corners = points;
  for (const [i, a] of points.entries()) {
    const edge = points[(i + 1) % points.length].clone().sub(a).normalize();
    const distance = (p: Three.Vector2) => edge.cross(p.clone().sub(a)) - inset;
    corners = corners.flatMap((b, j) => {
      const a = corners.at(j - 1)!;
      const from = distance(a), to = distance(b);
      const clipped: Three.Vector2[] = [];
      if ((from < 0) !== (to < 0)) clipped.push(a.clone().lerp(b, from / (from - to)));
      if (to >= 0) clipped.push(b);
      return clipped;
    });
  }

  const shape = new THREE.Shape();
  corners.forEach((p, i) => {
    const prev = corners.at(i - 1)!.clone().sub(p);
    const next = corners[(i + 1) % corners.length].clone().sub(p);
    const halfAngle = prev.angleTo(next) / 2;
    const tangent = Math.tan(halfAngle);
    const setback = Math.min(cornerRadius / tangent, 0.34 * Math.min(prev.length(), next.length()));
    const radius = setback * tangent;
    const enter = p.clone().add(prev.setLength(setback));
    const leave = p.clone().add(next.setLength(setback));
    const arcCenter = prev.add(next).normalize().multiplyScalar(Math.hypot(setback, radius)).add(p);
    const start = enter.clone().sub(arcCenter).angle();
    const end = leave.clone().sub(arcCenter).angle();
    shape.absarc(arcCenter.x, arcCenter.y, radius, start, end);
  });
  shape.closePath();
  return {
    geometry: new THREE.ShapeGeometry(shape, 6),
    position: center.addScaledVector(n, faceOffset + 0.002),
    rotation: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n)),
  };
}

/** A puzzle's fixed interior, cut back to `depth` below its outer surface: the planes of
 * every piece's colored faces, at home, moved `depth` inward. */
export function trimmedInterior(interior: readonly ShapeFace[], pieces: readonly { home: number; faces: readonly ShapeFace[] }[],
    slotPos: readonly (readonly number[])[], depth: number): ShapeFace[] {
  const planes = interior.map(face => ({ normal: face.normal, offset: dot(face.normal, face.vertices[0]) }));
  const shell = new Map<string, { normal: ShapeFace["normal"]; offset: number }>();
  for (const piece of pieces) for (const face of piece.faces) {
    if (!face.sticker) continue;
    const home = slotPos[piece.home];
    const offset = dot(face.normal, face.vertices[0]) + face.normal[0] * home[0] + face.normal[1] * home[1] + face.normal[2] * home[2];
    const key = face.normal.map(n => n.toFixed(6)).join(",");
    const known = shell.get(key);
    if (!known || offset > known.offset) shell.set(key, { normal: face.normal, offset });
  }
  for (const { normal, offset } of shell.values()) planes.push({ normal, offset: offset - depth });
  return convexFaces(planes).map(({ plane, vertices }) => ({ normal: planes[plane].normal, vertices, sticker: null }));
}

/** A ball's faces for the shading volume: a polyhedron of 26 planes touching the ball. */
export function ballFaces(radius: number): ShapeFace[] {
  const dirs: Vec3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (!x && !y && !z) continue;
    const l = Math.hypot(x, y, z);
    dirs.push([x / l, y / l, z / l]);
  }
  const planes = dirs.map((normal) => ({ normal, offset: radius }));
  return convexFaces(planes).map(({ plane, vertices }) => ({ normal: planes[plane].normal, vertices, sticker: null }));
}
