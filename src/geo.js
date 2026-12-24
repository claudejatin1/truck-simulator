// Collects many simple shapes into one mesh per material, to keep draw calls low.

import * as THREE from 'three';

const m4 = new THREE.Matrix4();
const e3 = new THREE.Euler();
const q4 = new THREE.Quaternion();
const p3 = new THREE.Vector3();
const s3 = new THREE.Vector3();

export class Builder {
  constructor() {
    this.parts = new Map();
  }

  /** Adds a geometry at a position with optional rotation (radians) and scale. */
  add(geometry, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, scale = 1) {
    q4.setFromEuler(e3.set(rx, ry, rz));
    if (Array.isArray(scale)) s3.set(...scale);
    else s3.setScalar(scale);
    return this.addMatrix(geometry, material, m4.compose(p3.set(x, y, z), q4, s3));
  }

  addMatrix(geometry, material, matrix) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    g.applyMatrix4(matrix);
    if (!this.parts.has(material)) this.parts.set(material, []);
    this.parts.get(material).push(g);
    return this;
  }

  box(material, w, h, d, x, y, z, rx, ry, rz) {
    return this.add(new THREE.BoxGeometry(w, h, d), material, x, y, z, rx, ry, rz);
  }

  build({ cast = true, receive = true } = {}) {
    const group = new THREE.Group();
    for (const [material, list] of this.parts) {
      const mesh = new THREE.Mesh(merge(list), material);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      group.add(mesh);
    }
    return group;
  }
}

export function merge(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    const a = new Float32Array(n * size);
    let o = 0;
    for (const g of list) {
      const src = g.attributes[name];
      if (src) a.set(src.array, o);
      o += g.attributes.position.count * size;
    }
    out.setAttribute(name, new THREE.BufferAttribute(a, size));
  }
  return out;
}

/** Box with bevelled edges. */
export function bevelBox(w, h, d, r = 0.05, segments = 2) {
  const s = new THREE.Shape();
  const x = w / 2 - r;
  const y = h / 2 - r;
  s.moveTo(-x, -y);
  s.lineTo(x, -y);
  s.lineTo(x, y);
  s.lineTo(-x, y);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: segments, curveSegments: 1 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}

/** Side profile given as [z, y] points, extruded across the width. */
export function profile(points, width, r = 0.05) {
  const s = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? s.lineTo(-z, y) : s.moveTo(-z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - 2 * r, bevelEnabled: r > 0, bevelThickness: r, bevelSize: r, bevelOffset: -r, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(width - 2 * r) / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.isInstancedMesh) o.dispose();
    for (const m of [].concat(o.material || [])) {
      if (m.userData.own) m.map?.dispose();
      m.dispose();
    }
  });
}
