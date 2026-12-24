// Dust, spray, smoke, sparks, skid marks and tumbling boulders.

import * as THREE from 'three';
import { puffTexture } from './textures.js';
import { boulderGeometry } from './world.js';

const MARKS = 260;

export class Effects {
  constructor(scene, quality) {
    this.scene = scene;
    this.max = quality.particles;
    this.items = Array.from({ length: this.max }, () => ({ life: 0 }));
    this.next = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 4);
    this.size = new Float32Array(this.max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uMap: { value: puffTexture() }, uScale: { value: 600 }, uLight: { value: 1 } },
      vertexShader: `attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC;
        void main(){ vC = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = min(aSize * uScale / max(-mv.z, 0.6), 420.0); }`,
      fragmentShader: `uniform sampler2D uMap; uniform float uLight; varying vec4 vC;
        void main(){ float a = texture2D(uMap, gl_PointCoord).a * vC.a; if (a < 0.004) discard; gl_FragColor = vec4(vC.rgb * uLight, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);

    const mark = new THREE.PlaneGeometry(0.27, 0.62).rotateX(-Math.PI / 2);
    this.marks = new THREE.InstancedMesh(mark, new THREE.MeshBasicMaterial({ color: 0x0d0c0b, transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }), MARKS);
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 1;
    this.markNext = 0;
    this.markLast = [];
    scene.add(this.marks);
    this.rocks = new THREE.InstancedMesh(boulderGeometry(), new THREE.MeshStandardMaterial({ color: 0x6e665b, roughness: 1, flatShading: true }), 24);
    this.rocks.castShadow = true;
    this.rocks.frustumCulled = false;
    scene.add(this.rocks);
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.v = new THREE.Vector3();
    this.w = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.clear();
  }

  clear() {
    for (const p of this.items) p.life = 0;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < MARKS; i++) this.marks.setMatrixAt(i, this.m);
    this.marks.instanceMatrix.needsUpdate = true;
    this.markLast.length = 0;
    this.smoke = 0;
    this.mist = 0;
  }

  emit(x, y, z, vx, vy, vz, size, grow, life, r, g, b, a, gravity = 0) {
    const p = this.items[this.next];
    this.next = (this.next + 1) % this.max;
    Object.assign(p, { x, y, z, vx, vy, vz, size, grow, life, full: life, r, g, b, a, gravity });
  }

  burst(e) {
    const n = Math.min(16, 4 + e.speed * 2.5);
    for (let i = 0; i < n; i++) {
      const s = () => (Math.random() - 0.5) * (2 + e.speed);
      this.emit(e.x, e.y, e.z, s(), Math.random() * 3, s(), 0.05, 0, 0.35 + Math.random() * 0.4, 1.6, 0.9, 0.35, 1, 9);
      if (i % 2) this.emit(e.x, e.y, e.z, s() * 0.4, Math.random(), s() * 0.4, 0.5, 1.6, 1.1, 0.42, 0.38, 0.32, 0.45);
    }
  }

  rockDust(e) {
    for (let i = 0; i < 4; i++) this.emit(e.x, e.y + 0.1, e.z, (Math.random() - 0.5) * 2, Math.random(), (Math.random() - 0.5) * 2, 0.5, 1.7, 1.2, 0.45, 0.4, 0.34, 0.5);
  }

  update(dt, run, model, sky, falls, camera, viewport) {
    const t = run.truck;
    const wet = sky.wet;
    const surface = run.route.surface;
    const speed = Math.abs(t.speed);
    const tone = surface === 'snow' ? [0.86, 0.9, 0.95] : surface === 'gravel' ? [0.5, 0.43, 0.34] : [0.42, 0.39, 0.34];
    // Dust, spray and skid marks from the tyres
    t.wheels.forEach((w, i) => {
      if (!w.ground) return;
      const edge = Math.abs(t.loc.d) > t.loc.hw - 0.9;
      const dusty = (surface === 'asphalt' && !edge ? 0.05 : 0.6) * (1 - wet * 0.9);
      const rate = speed * (dusty * 0.9 + wet * 1.1) + w.slip * 22 + w.skid * 16;
      if (!w.axle.steer && Math.random() < rate * dt) {
        const c = wet > 0.5 ? [0.5, 0.53, 0.56] : tone;
        const s = 0.35 + Math.random() * 0.3;
        this.emit(w.point.x, w.point.y + 0.12, w.point.z, t.vel.x * 0.25 + (Math.random() - 0.5), 0.5 + Math.random() * 0.8, t.vel.z * 0.25 + (Math.random() - 0.5), s, wet > 0.5 ? 1.2 : 2.1, wet > 0.5 ? 0.5 : 1.5, ...c, wet > 0.5 ? 0.07 : 0.13);
      }
      if (w.skid > 0.25 && surface !== 'snow') {
        const last = this.markLast[i];
        if (!last || last.distanceToSquared(w.point) > 0.25) {
          this.markLast[i] = w.point.clone();
          this.q.copy(t.quat);
          this.m.compose(this.v.copy(w.point).addScaledVector(t.up, 0.03), this.q, this.w.set(w.axle.dual ? 1.9 : 1, 1, 1));
          this.marks.setMatrixAt(this.markNext, this.m);
          this.markNext = (this.markNext + 1) % MARKS;
          this.marks.instanceMatrix.needsUpdate = true;
        }
      }
    });

    // Diesel smoke when the engine works hard
    this.smoke += dt * (4 + t.load * 24);
    while (this.smoke > 1) {
      this.smoke--;
      this.v.copy(model.stack);
      this.v.y -= t.spec.comH;
      t.toWorld(this.v, this.w);
      const k = 0.34 - t.load * 0.24;
      this.emit(this.w.x, this.w.y, this.w.z, t.vel.x * 0.35 + (Math.random() - 0.5) * 0.3, 1.3 + t.load, t.vel.z * 0.35 + (Math.random() - 0.5) * 0.3, 0.14, 0.85, 0.9, k, k, k, 0.1 + t.load * 0.26);
    }
    if (run.damage > 55 && Math.random() < dt * 12) {
      this.v.set(0, 0.5, t.spec.length / 2 - 0.3);
      t.toWorld(this.v, this.w);
      this.emit(this.w.x, this.w.y, this.w.z, t.vel.x * 0.5, 1.6, t.vel.z * 0.5, 0.4, 1.4, 1.6, 0.12, 0.12, 0.12, 0.5);
    }
    // Mist at the foot of each waterfall
    this.mist += dt * 16;
    while (this.mist > 1) {
      this.mist--;
      for (const f of falls) {
        if (f.distanceToSquared(camera.position) > 150 * 150) continue;
        this.emit(f.x + (Math.random() - 0.5) * 6, f.y, f.z + (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 2, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 2, 1.6, 2.4, 2.4, 0.88, 0.93, 0.97, 0.16);
      }
    }

    for (let i = 0; i < this.max; i++) {
      const p = this.items[i];
      if (p.life <= 0) {
        this.size[i] = 0;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.size += p.grow * dt;
      const f = Math.max(0, p.life / p.full);
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.col.set([p.r, p.g, p.b, p.a * Math.min(1, f * 1.6)], i * 4);
      this.size[i] = p.size;
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.aColor.needsUpdate = a.aSize.needsUpdate = true;
    this.material.uniforms.uScale.value = viewport / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.material.uniforms.uLight.value = Math.min(1, 0.25 + sky.hemi.intensity * 0.65);

    const list = run.rocks;
    for (let i = 0; i < 24; i++) {
      const b = list[i];
      if (b) {
        b.spin ??= new THREE.Quaternion();
        const v = b.vel.length();
        if (v > 0.1) this.q.setFromAxisAngle(this.v.set(b.vel.z, 0, -b.vel.x).normalize(), (Math.hypot(b.vel.x, b.vel.z) / b.r) * dt);
        else this.q.identity();
        b.spin.premultiply(this.q);
        this.m.compose(b.pos, b.spin, this.v.setScalar(b.r));
      } else this.m.makeScale(0, 0, 0);
      this.rocks.setMatrixAt(i, this.m);
    }
    this.rocks.instanceMatrix.needsUpdate = true;
  }
}
