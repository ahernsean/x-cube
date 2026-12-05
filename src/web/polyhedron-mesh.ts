import type * as Three from "three";
import type { Vec3 } from "../core/geometry.ts";
import type { ShapeFace } from "../core/piece-faces.ts";
import { centroid } from "../core/polyhedron.ts";

const ARC_SEGMENTS = 6;

/** Expand an inset polyhedron by a ball of the rounding radius. Flat faces are joined
 * by cylindrical edges and spherical corners, all with continuous surface normals. */
export function roundedPolyhedron(THREE: typeof Three, faces: readonly ShapeFace[], radius: number): Three.BufferGeometry {
  const positions: number[] = [], normals: number[] = [];
  const faceNormals = faces.map(({ normal }) => new THREE.Vector3(...normal));
  const vertices = new Map<Vec3, { point: Three.Vector3; normals: Three.Vector3[] }>();
  const edges = new Map<Vec3, Map<Vec3, Three.Vector3>>();
  const emit = (p: Three.Vector3, n: Three.Vector3) => {
    positions.push(p.x + n.x * radius, p.y + n.y * radius, p.z + n.z * radius);
    normals.push(n.x, n.y, n.z);
  };
  const arc = (a: Three.Vector3, b: Three.Vector3) => Array.from({ length: ARC_SEGMENTS + 1 }, (_, i) =>
    a.clone().lerp(b, i / ARC_SEGMENTS).normalize());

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
      for (let k = 0; k < ARC_SEGMENTS; k++) {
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
      for (let k = 0; k < ARC_SEGMENTS; k++) {
        for (const n of [mid, inner[k], inner[k + 1], inner[k], rim[k], inner[k + 1], inner[k + 1], rim[k], rim[k + 1]]) {
          emit(point, n);
        }
      }
    });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/** Round the corners of the sticker and leave a small border on the flat part of the plastic. */
export function polygonSticker(THREE: typeof Three, face: ShapeFace, faceOffset: number) {
  const center = new THREE.Vector3(...centroid(face.vertices));
  const n = new THREE.Vector3(...face.normal);
  const u = new THREE.Vector3(...face.vertices[0]).sub(center).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const points = face.vertices.map((p) => {
    const rel = new THREE.Vector3(...p).sub(center);
    return new THREE.Vector2(rel.dot(u), rel.dot(v));
  });
  // Clip against each inset edge. A short edge can disappear as its two neighbors meet.
  let corners = points;
  for (const [i, a] of points.entries()) {
    const edge = points[(i + 1) % points.length].clone().sub(a).normalize();
    const distance = (p: Three.Vector2) => edge.cross(p.clone().sub(a)) - 0.014;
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
    const setback = Math.min(0.075 / tangent, 0.34 * Math.min(prev.length(), next.length()));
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
