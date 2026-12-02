import type * as Three from "three";
import type { ShapeFace } from "../core/axis-cube.ts";
import { centroid } from "../core/polyhedron.ts";

export function polyhedronGeometry(THREE: typeof Three, faces: readonly ShapeFace[]): Three.BufferGeometry {
  const positions: number[] = [], normals: number[] = [];
  for (const { vertices, normal } of faces) {
    for (let i = 1; i < vertices.length - 1; i++) {
      positions.push(...vertices[0], ...vertices[i], ...vertices[i + 1]);
      normals.push(...normal, ...normal, ...normal);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/** A sticker inset from each edge by the same distance, with slightly rounded corners. */
export function polygonSticker(THREE: typeof Three, face: ShapeFace) {
  const center = new THREE.Vector3(...centroid(face.vertices));
  const n = new THREE.Vector3(...face.normal);
  const u = new THREE.Vector3(...face.vertices[0]).sub(center).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const points = face.vertices.map((p) => {
    const rel = new THREE.Vector3(...p).sub(center);
    return new THREE.Vector2(rel.dot(u), rel.dot(v));
  });
  const corners = points.map((p, i) => {
    const prev = points.at(i - 1)!.clone().sub(p).normalize();
    const next = points[(i + 1) % points.length].clone().sub(p).normalize();
    // Inset along the bisector so its distance from both adjoining edges is 0.028.
    const bisector = prev.clone().add(next).normalize();
    return p.clone().addScaledVector(bisector, 0.028 / Math.abs(bisector.cross(prev)));
  });
  const shape = new THREE.Shape();
  corners.forEach((p, i) => {
    const toward = (q: Three.Vector2) => p.clone().lerp(q, Math.min(0.25, 0.035 / p.distanceTo(q)));
    const enter = toward(corners.at(i - 1)!);
    const leave = toward(corners[(i + 1) % corners.length]);
    if (i === 0) shape.moveTo(enter.x, enter.y);
    else shape.lineTo(enter.x, enter.y);
    shape.quadraticCurveTo(p.x, p.y, leave.x, leave.y);
  });
  shape.closePath();
  return {
    geometry: new THREE.ShapeGeometry(shape, 3),
    position: center.addScaledVector(n, 0.003),
    rotation: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n)),
  };
}
