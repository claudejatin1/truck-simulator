// The four driving cameras, plus the showroom orbit used behind the menus.

import * as THREE from 'three';
import { clamp, damp, lerp } from './noise.js';

export const VIEWS = [
  { id: 'chase', name: 'Chase' },
  { id: 'cabin', name: 'Cabin' },
  { id: 'bumper', name: 'Bumper' },
  { id: 'cinema', name: 'Cinematic' },
];

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const q = new THREE.Quaternion();
const m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.view = 0;
    this.aspect = 1;
    this.reset();
  }

  reset() {
    this.fresh = true;
    this.shake = 0;
    this.spot = null;
    this.time = 0;
    this.boom = 1;
    this.look = new THREE.Vector3();
    this.sway = new THREE.Vector3();
    this.headQ = new THREE.Quaternion();
  }

  get id() {
    return VIEWS[this.view].id;
  }

  next() {
    this.view = (this.view + 1) % VIEWS.length;
    this.fresh = true;
    this.spot = null;
    return VIEWS[this.view];
  }

  /** Sets the lens. Narrow portrait screens get a taller angle so the road edges stay in view. */
  lens(fov, near) {
    const cam = this.camera;
    const wide = 2 * Math.atan(Math.tan((52 * Math.PI) / 360) / this.aspect);
    const want = Math.min(86, Math.max(fov, (wide * 180) / Math.PI));
    const k = this.fresh ? 1 : 0.12;
    cam.fov += (want - cam.fov) * k;
    cam.near = near;
    cam.aspect = this.aspect;
    cam.updateProjectionMatrix();
  }

  update(dt, run) {
    this.time += dt;
    if (run.state === 'falling' || (run.state === 'failed' && this.fallen)) this.fall(dt, run);
    else {
      this.fallen = false;
      this[this.id](dt, run);
    }
    if (this.shake > 0.002) {
      const s = this.shake * 0.12;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-6 * dt);
    }
    this.fresh = false;
  }

  kick(v) {
    this.shake = Math.min(3, this.shake + v);
  }

  chase(dt, run) {
    const t = run.truck;
    const T = run.terrain;
    const L = t.spec.length;
    const heading = Math.atan2(t.forward.x, t.forward.z);
    const pitch = Math.asin(clamp(t.forward.y, -1, 1));
    if (this.fresh) {
      this.yaw = heading;
      this.pitch = pitch;
      this.y = t.pos.y;
    }
    let d = heading - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * damp(2.6 + Math.abs(t.speed) * 0.09, dt);
    this.pitch += (pitch - this.pitch) * damp(2.2, dt);
    this.y += (t.pos.y - this.y) * damp(9, dt);
    const inTunnel = run.road.kind[t.loc.i] === 2 || run.road.kind[Math.max(0, t.loc.i - 9)] === 2;
    const back = (inTunnel ? L * 0.5 + 4.4 : L * 0.5 + 6.6 + Math.abs(t.speed) * 0.09) * (this.aspect < 0.8 ? 1.12 : 1);
    const rise = inTunnel ? 1.9 : 3.1;
    b.set(t.pos.x, this.y + 1.2, t.pos.z);
    a.set(-Math.sin(this.yaw) * back, rise - Math.sin(this.pitch) * back * 0.82, -Math.cos(this.yaw) * back);

    // Pull in when the mountain is in the way.
    let free = 1;
    for (let i = 3; i <= 10; i++) {
      const f = i / 10;
      const x = b.x + a.x * f;
      const y = b.y + a.y * f;
      const z = b.z + a.z * f;
      const g = inTunnel ? t.loc.y - 5 : T.sample(x, z);
      if (g > y - 0.7) {
        free = Math.max(0.42, (i - 1) / 10);
        break;
      }
    }
    this.boom += (free - this.boom) * (this.fresh ? 1 : damp(free < this.boom ? 9 : 1.6, dt));
    const cam = this.camera;
    cam.position.copy(b).addScaledVector(a, this.boom);
    cam.position.y += (1 - this.boom) * 3.4;
    if (inTunnel) {
      const l = (this.l ??= {});
      run.road.track(cam.position.x, cam.position.z, t.loc.s - 8, l);
      const lim = l.hw - 0.3;
      if (Math.abs(l.d) > lim) {
        const p = run.road.point(l.s, clamp(l.d, -lim, lim), (this.p ??= {}));
        cam.position.x = p.x;
        cam.position.z = p.z;
      }
      cam.position.y = Math.min(cam.position.y, l.y + 5);
    } else cam.position.y = Math.max(cam.position.y, T.ground(cam.position.x, cam.position.z, cam.position.y) + 0.9);

    c.copy(t.pos).addScaledVector(t.forward, 5.5);
    c.y += 0.5;
    if (this.fresh) this.look.copy(c);
    this.look.lerp(c, damp(11, dt));
    cam.up.copy(UP).addScaledVector(t.left, clamp(t.left.y, -0.3, 0.3) * 0.22).normalize();
    cam.lookAt(this.look);
    this.lens(56 + Math.abs(t.speed) * 0.35, 0.35);
  }

  cabin(dt, run) {
    const t = run.truck;
    const e = t.spec.cabin;
    // The driver's head lags a little behind the cab.
    a.copy(t.vel).sub(this.lastVel ?? (this.lastVel = t.vel.clone())).multiplyScalar(-0.012 / Math.max(dt, 0.001));
    this.lastVel.copy(t.vel);
    a.applyQuaternion(q.copy(t.quat).invert());
    a.clampLength(0, 0.07);
    this.sway.lerp(a, this.fresh ? 1 : damp(7, dt));
    a.set(e.x, e.y, e.z).add(this.sway);
    t.toWorld(a, this.camera.position);
    q.setFromAxisAngle(b.set(0, 1, 0), Math.PI + t.steer * 0.32);
    this.headQ.copy(q).premultiply(t.quat);
    q.setFromAxisAngle(b.set(1, 0, 0), -0.13);
    this.headQ.multiply(q);
    if (this.fresh) this.camera.quaternion.copy(this.headQ);
    else this.camera.quaternion.slerp(this.headQ, damp(16, dt));
    this.lens(70, 0.06);
  }

  bumper(dt, run) {
    const t = run.truck;
    a.set(0, 0.95 - t.spec.comH, t.spec.length / 2 + 0.12);
    t.toWorld(a, this.camera.position);
    q.setFromAxisAngle(b.set(0, 1, 0), Math.PI).premultiply(t.quat);
    if (this.fresh) this.camera.quaternion.copy(q);
    else this.camera.quaternion.slerp(q, damp(18, dt));
    this.lens(68, 0.08);
  }

  /** Roadside shots that hand over as the truck passes. */
  cinema(dt, run) {
    const t = run.truck;
    const road = run.road;
    const T = run.terrain;
    const cam = this.camera;
    const gone = this.spot && (this.spot.distanceTo(t.pos) > 62 || this.time > this.until || this.blocked(run));
    if (!this.spot || gone) {
      let best = null;
      const from = t.loc.s;
      this.shot = (this.shot ?? 0) + 1;
      const options = this.shot % 3 === 0 ? [[14, 9, 7], [24, 11, 9]] : [[30, 7, 3.2], [22, 9, 5], [36, 14, 11], [12, 10, 6]];
      for (const [ahead, out, high] of options) {
        for (const k of [-road.side[t.loc.i], road.side[t.loc.i]]) {
          const s = clamp(from + ahead, 2, road.n - 3);
          const i = Math.round(s);
          if (road.kind[i] === 2 || road.kind[t.loc.i] === 2) continue;
          const p = road.point(s, k * (road.hw[i] + out * 0.6), {});
          const v = new THREE.Vector3(p.x, Math.max(p.y + high, T.sample(p.x, p.z) + 1.6), p.z);
          this.spot = v;
          if (!this.blocked(run)) {
            best = v;
            break;
          }
        }
        if (best) break;
      }
      if (!best) {
        // Nowhere clear to stand, so ride alongside.
        this.spot = null;
        a.set(t.left.x, 0, t.left.z).multiplyScalar(-road.side[t.loc.i] * 1.1).addScaledVector(t.forward, 9.5);
        a.y = road.kind[t.loc.i] === 2 ? 1.6 : 2.4;
        cam.position.lerp(b.copy(t.pos).add(a), this.fresh ? 1 : damp(4, dt));
        cam.up.copy(UP);
        cam.lookAt(t.pos);
        this.lens(58, 0.2);
        return;
      }
      this.until = this.time + 9;
      this.fresh = true;
    }
    cam.position.copy(this.spot);
    cam.position.y += Math.sin(this.time * 0.4) * 0.3;
    c.copy(t.pos).addScaledVector(t.vel, 0.12);
    if (this.fresh) this.look.copy(c);
    this.look.lerp(c, damp(6, dt));
    cam.up.copy(UP);
    cam.lookAt(this.look);
    this.lens(clamp(900 / (cam.position.distanceTo(t.pos) + 6), 24, 58), 0.3);
  }

  blocked(run) {
    const t = run.truck;
    for (let i = 1; i < 9; i++) {
      a.copy(this.spot).lerp(t.pos, i / 10);
      if (run.terrain.sample(a.x, a.z) > a.y + 0.4 && run.road.kind[t.loc.i] !== 2) return true;
    }
    return run.road.kind[t.loc.i] === 2;
  }

  fall(dt, run) {
    const t = run.truck;
    const cam = this.camera;
    if (!this.fallen) {
      this.fallen = true;
      const p = run.road.point(t.loc.s - 7, Math.sign(t.loc.d) * (t.loc.hw + 1.5), {});
      this.spot = new THREE.Vector3(p.x, p.y + 5, p.z);
      if (this.id !== 'chase') cam.position.copy(this.spot);
      this.look.copy(t.pos);
    }
    const far = this.spot.distanceTo(t.pos);
    c.copy(this.spot);
    if (far > 28) c.lerp(t.pos, 1 - 28 / far).y += 6;
    c.y = Math.max(c.y, run.terrain.sample(c.x, c.z) + 3);
    cam.position.lerp(c, damp(1.9, dt));
    this.look.lerp(t.pos, damp(7, dt));
    cam.up.copy(UP);
    cam.lookAt(this.look);
    this.lens(55, 0.3);
  }

  /** Moves the picture sideways or up, in screen fractions, to leave room for a menu. */
  offset(x, y) {
    const w = 1000 * this.aspect;
    this.camera.setViewOffset(w, 1000, x * w, y * 1000, w, 1000);
  }

  /** Slow sweep around the parked truck for the garage, seen from the valley side. */
  orbit(dt, truck, lift) {
    this.time += dt;
    const center = truck.pos;
    const radius = truck.spec.length * 1.75;
    const side = truck.road.side[truck.loc.i];
    this.angle = Math.atan2(truck.forward.x, truck.forward.z) - side * (0.85 + Math.sin(this.time * 0.22) * 0.55);
    const cam = this.camera;
    const r = radius * (this.aspect < 0.8 ? 1.45 : 1);
    cam.position.set(center.x + Math.sin(this.angle) * r, center.y + 2.1, center.z + Math.cos(this.angle) * r);
    cam.up.copy(UP);
    a.copy(center);
    a.y += 0.35;
    m.lookAt(cam.position, a, UP);
    cam.quaternion.setFromRotationMatrix(m);
    this.lens(38, 0.3);
    this.offset(0, lift);
    this.fresh = false;
  }

  /** Opening sweep before the start. t runs 0..1 */
  intro(dt, run, t) {
    const truck = run.truck;
    const e = t * t * (3 - 2 * t);
    const h = Math.atan2(truck.forward.x, truck.forward.z) + lerp(2.4, Math.PI, e);
    const r = lerp(13, truck.spec.length * 0.5 + 6.6, e);
    const cam = this.camera;
    cam.position.set(truck.pos.x + Math.sin(h) * r, truck.pos.y + lerp(1.2, 4.3, e), truck.pos.z + Math.cos(h) * r);
    cam.position.y = Math.max(cam.position.y, run.terrain.ground(cam.position.x, cam.position.z, cam.position.y) + 0.8);
    c.copy(truck.pos).addScaledVector(truck.forward, 5.5 * e);
    c.y += 0.5 * e;
    cam.up.copy(UP);
    cam.lookAt(c);
    this.lens(lerp(42, 56, e), 0.3);
    this.fresh = false;
  }
}
