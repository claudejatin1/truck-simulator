// Six degree of freedom truck: rigid body, spring suspension on every wheel,
// friction-limited tyres, automatic gearbox and body collisions with the mountain.

import { Quaternion, Vector3 } from 'three';
import { clamp, lerp } from './noise.js';

export const STEP = 1 / 120;
const G = 9.81;
const REST = 0.15; // spring compression under static load
const TRAVEL = 0.36;
const IDLE = 620;
const REDLINE = 2450;
const PEAK_SLIP = 0.14; // slip angle, in radians, where a tyre gives its full side force

const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const r = new Vector3();
const vel = new Vector3();
const nrm = new Vector3();
const fwd = new Vector3();
const lat = new Vector3();
const imp = new Vector3();
const dq = new Quaternion();
const iq = new Quaternion();
const heights = [];

export class Truck {
  constructor(spec, cargoMass, terrain) {
    this.spec = spec;
    this.terrain = terrain;
    this.road = terrain.road;
    this.mass = spec.mass + cargoMass;
    this.pos = new Vector3();
    this.quat = new Quaternion();
    this.vel = new Vector3();
    this.omega = new Vector3();
    this.up = new Vector3(0, 1, 0);
    this.forward = new Vector3(0, 0, 1);
    this.left = new Vector3(1, 0, 0);
    const { width: W, length: L, height: H } = spec;
    const h = H * 0.62;
    this.inertia = new Vector3((this.mass * (L * L * 0.8 + h * h)) / 12, (this.mass * (W * W + L * L * 0.8)) / 12, (this.mass * (W * W + h * h)) / 12);

    // Share the weight between the axles so that the truck sits level.
    const zs = spec.axles.map((a) => a.z);
    const n = zs.length;
    const s1 = zs.reduce((a, b) => a + b, 0);
    const s2 = zs.reduce((a, b) => a + b * b, 0);
    const b = (-this.mass * G * s1) / (n * s2 - s1 * s1);
    const a = (this.mass * G - b * s1) / n;
    this.wheels = [];
    for (const ax of spec.axles) {
      const load = (a + b * ax.z) / 2;
      for (const sideSign of [1, -1]) {
        const k = load / REST;
        this.wheels.push({
          axle: ax,
          x: (spec.track / 2) * sideSign,
          y: spec.wheelR - spec.comH - REST,
          z: ax.z,
          load,
          k,
          c: 0.9 * Math.sqrt((k * load) / G),
          comp: REST,
          ground: false,
          force: load,
          spin: 0,
          rate: 0,
          steer: 0,
          slip: 0,
          skid: 0,
          // Points across the tread, measured outwards from the wheel's centre. Twin tyres have two treads.
          tread: ax.dual ? [-0.47, -0.4, -0.34, -0.28, -0.21, -0.15, -0.08, 0, 0.06, 0.12] : [-0.14, -0.07, 0, 0.07, 0.14],
          out: sideSign,
          grip: 1, // share of the tread that has ground under it
          shift: 0,
          lost: false, // true when the tyre has dropped off the road
          point: new Vector3(),
        });
      }
    }
    const front = zs.filter((_, i) => spec.axles[i].steer > 0);
    const rear = zs.filter((_, i) => !spec.axles[i].steer);
    this.rearZ = rear.reduce((p, q) => p + q, 0) / rear.length;
    this.wheelbase = front[0] - this.rearZ;
    this.steerZ = front[0];

    const y0 = spec.clearance - spec.comH;
    const y1 = H - spec.comH;
    this.hull = [];
    for (const fz of [0.5, 0.17, -0.17, -0.5]) {
      for (const fx of [0.5, 0, -0.5]) this.hull.push(new Vector3(W * fx, y0 + (Math.abs(fz) === 0.5 ? 0.08 : 0), L * fz));
    }
    for (const fz of [0.48, 0, -0.5]) for (const fx of [0.48, -0.48]) this.hull.push(new Vector3(W * fx, y1, L * fz));
    this.halfBox = new Vector3(W / 2, (y1 - y0) / 2, L / 2);
    this.boxY = (y0 + y1) / 2;
    this.loc = { s: 0, d: 0, i: 0 };
    this.tmpLoc = {};
    this.events = [];
    this.reset(this.road.startS);
  }

  /** Puts the truck back on its wheels, stationary, on the road centre line. */
  reset(s) {
    const p = this.road.point(s, 0, {});
    const a = this.road.point(s + 2, 0, {});
    const b = this.road.point(s - 2, 0, {});
    this.quat.setFromAxisAngle(v1.set(0, 1, 0), p.h);
    dq.setFromAxisAngle(v1.set(1, 0, 0), -Math.atan2(a.y - b.y, 4));
    this.quat.multiply(dq);
    this.pos.set(p.x, p.y + this.spec.comH + 0.05, p.z);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.gear = 1;
    this.dir = 1;
    this.rpm = IDLE;
    this.shift = 0;
    this.cool = 0;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.speed = 0;
    this.load = 0;
    this.brakeHeat = 0;
    this.jolt = 0;
    this.upTime = 0;
    for (const w of this.wheels) {
      w.comp = REST;
      w.rate = 0;
      w.skid = 0;
      w.slip = 0;
    }
    this.axes();
    this.road.track(p.x, p.z, s, this.loc);
    this.events.length = 0;
  }

  /** How far the front wheels turn at a speed. A driver turns the wheel less when going faster. */
  maxSteer(speed) {
    return this.spec.maxSteer / (1 + (speed / 7) ** 2);
  }

  axes() {
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
    this.forward.set(0, 0, 1).applyQuaternion(this.quat);
    this.left.set(1, 0, 0).applyQuaternion(this.quat);
  }

  toWorld(local, out) {
    return out.copy(local).applyQuaternion(this.quat).add(this.pos);
  }

  /** Adds impulse J at offset r from the centre of mass. */
  push(J, at) {
    this.vel.addScaledVector(J, 1 / this.mass);
    v3.crossVectors(at, J).applyQuaternion(iq);
    v3.x /= this.inertia.x;
    v3.y /= this.inertia.y;
    v3.z /= this.inertia.z;
    this.omega.add(v3.applyQuaternion(this.quat));
  }

  /** Inverse effective mass at offset `at` along unit direction n. */
  invMass(at, n) {
    v3.crossVectors(at, n).applyQuaternion(iq);
    const { x, y, z } = this.inertia;
    return 1 / this.mass + (v3.x * v3.x) / x + (v3.y * v3.y) / y + (v3.z * v3.z) / z;
  }

  torqueAt(rpm) {
    if (rpm > REDLINE) return 0;
    const t = rpm < 1200 ? lerp(0.72, 1, clamp((rpm - 600) / 600, 0, 1)) : rpm < 1700 ? 1 : lerp(1, 0.68, (rpm - 1700) / (REDLINE - 1700));
    return this.spec.torque * t;
  }

  /** Engine, gearbox and clutch. Returns the force wanted at the drive wheels. */
  drive(ctrl, dt, health) {
    const spec = this.spec;
    const ratio = (g) => (g < 0 ? 8.9 : spec.gears[g - 1]) * spec.final;
    if (ctrl.dir !== this.dir && Math.abs(this.speed) < 1.2) {
      this.dir = ctrl.dir;
      this.gear = this.dir;
      this.shift = 0.25;
    }
    const wheelRpm = (Math.abs(this.speed) / spec.wheelR) * 9.549;
    const wrongWay = this.speed * this.dir < -0.3;
    this.shift = Math.max(0, this.shift - dt);
    this.cool = Math.max(0, this.cool - dt);
    let rpm = wheelRpm * ratio(this.gear);
    if (this.dir > 0 && !this.shift && !this.cool && !wrongWay) {
      const slope = this.forward.y * this.mass * G;
      const canPull = (g) => (this.torqueAt(wheelRpm * ratio(g)) * ratio(g) * 0.9 * health) / spec.wheelR > slope * 1.12 + 900;
      const coasting = this.throttle < 0.05;
      const upAt = coasting ? (this.forward.y < -0.03 ? 2430 : 1700) : lerp(1500, 2150, this.throttle);
      if (this.gear < spec.gears.length && rpm > upAt && (coasting || canPull(this.gear + 1))) this.change(1);
      else if (this.gear > 1 && (rpm < (this.throttle > 0.7 ? 1150 : 950) || (this.brake > 0.2 && rpm < 1350))) this.change(-1);
      rpm = wheelRpm * ratio(this.gear);
    }
    if (Math.abs(this.gear) === 1) rpm = Math.max(rpm, IDLE + this.throttle * 780);
    this.rpm += (clamp(rpm, IDLE, REDLINE + 80) - this.rpm) * Math.min(1, dt * 9);
    this.load = this.shift ? 0 : this.throttle;
    if (this.shift) return 0;
    const R = ratio(this.gear) / spec.wheelR;
    if (this.throttle > 0.02) return this.dir * this.torqueAt(rpm) * this.throttle * R * 0.9 * health;
    // Exhaust brake. The lower the gear, the more it holds the truck back.
    if (Math.abs(this.speed) < 0.4) return 0;
    const drag = spec.torque * 0.36 * clamp((rpm - 500) / 1700, 0.05, 1.1) * R;
    return -Math.sign(this.speed) * drag;
  }

  change(by) {
    this.gear += by;
    this.shift = by > 0 ? 0.28 : 0.2;
    this.cool = by > 0 ? 1 : 0.45;
    this.events.push({ type: 'shift' });
  }

  /**
   * One fixed step.
   * ctrl: throttle, brake 0..1, steer -1..1 (left positive), hand bool, dir 1 or -1
   * env: grip multiplier for the weather, health 0..1 engine power left
   */
  step(ctrl, env, dt = STEP) {
    const spec = this.spec;
    const m = this.mass;
    iq.copy(this.quat).invert();
    this.speed = this.vel.dot(this.forward);
    const av = Math.abs(this.speed);

    this.throttle += clamp(ctrl.throttle - this.throttle, -dt * 5, dt * 2.6);
    this.brake += clamp(ctrl.brake - this.brake, -dt * 7, dt * 4.5);
    const rate = Math.sign(ctrl.steer - this.steer) === -Math.sign(this.steer) ? 1.3 : 1;
    this.steer += clamp(ctrl.steer - this.steer, -dt * rate, dt * rate);
    const steerMax = this.maxSteer(av);
    const engine = this.drive(ctrl, dt, env.health);

    // Hot brakes fade, so long descents need a low gear and patience.
    this.brakeHeat = clamp(this.brakeHeat + dt * (this.brake * av * 0.0062 - 0.022 * (1 + av * 0.04)), 0, 1);
    const fade = 1 - 0.55 * clamp((this.brakeHeat - 0.6) / 0.4, 0, 1);
    const hold = this.throttle < 0.02 && av < 0.5 ? 0.065 : 0.009;
    const brakeG = (this.brake * 0.6 * fade + hold) * G;

    this.vel.y -= G * dt;
    this.vel.addScaledVector(this.vel, (-0.5 * 1.2 * 5.5 * this.vel.length() * dt) / m);

    let driveLoad = 0;
    for (const w of this.wheels) if (w.axle.drive && w.ground) driveLoad += w.force;

    let grounded = 0;
    for (const w of this.wheels) {
      const steer = this.steer * steerMax * w.axle.steer;
      // Inner wheels turn tighter than outer ones.
      w.steer = steer / (1 - Math.sign(w.x) * Math.abs(steer) * Math.sign(steer) * 0.16);
      v1.set(w.x, w.y, w.z);
      this.toWorld(v1, v2);
      const gy = this.footing(w, v2);
      const upy = Math.max(this.up.y, 0.35);
      const comp = (gy + spec.wheelR - v2.y) / upy;
      w.ground = comp > 0 && this.up.y > 0.25;
      if (!w.ground) {
        w.comp += (0 - w.comp) * Math.min(1, dt * 12);
        w.force = 0;
        w.slip = 0;
        w.skid = 0;
        w.lost = true;
        const free = w.axle.drive ? (this.dir * this.throttle * 14) / 1 : 0;
        w.rate += (free - w.rate) * Math.min(1, dt * 2);
        w.spin += w.rate * dt;
        continue;
      }
      grounded++;
      const c = Math.min(comp, TRAVEL);
      const speedIn = clamp((c - w.comp) / dt, -4, 4);
      w.comp = c;
      let N = w.k * c + w.c * speedIn;
      if (comp > TRAVEL * 0.8) N += w.k * 5 * (Math.min(comp, TRAVEL + 0.1) - TRAVEL * 0.8);
      N = clamp(N, 0, w.load * 4.2);
      w.force = N;
      w.point.set(v2.x + this.left.x * w.shift, gy, v2.z + this.left.z * w.shift);
      if (speedIn > 1.7) this.jolt = Math.max(this.jolt, speedIn - 1.7);

      r.copy(w.point).sub(this.pos);
      this.wheelNormal(w, nrm);
      this.push(imp.copy(nrm).multiplyScalar(N * dt), r);

      // Wheel directions along the ground.
      const cs = Math.cos(w.steer);
      const sn = Math.sin(w.steer);
      fwd.copy(this.forward).multiplyScalar(cs).addScaledVector(this.left, sn);
      fwd.addScaledVector(nrm, -fwd.dot(nrm)).normalize();
      lat.crossVectors(nrm, fwd);
      vel.crossVectors(this.omega, r).add(this.vel);
      const vf = vel.dot(fwd);
      const vl = vel.dot(lat);
      const share = w.load / G;
      const offroad = Math.abs(this.loc.d) > this.loc.hw + 1 ? 0.75 : 1;
      const mu = 0.92 * env.grip * offroad;
      const max = mu * N * dt;

      let jf = 0;
      if (w.axle.drive && driveLoad > 0) jf += engine * (N / driveLoad) * dt;
      let stop = brakeG * share * dt * (N / w.load);
      if (ctrl.hand && !w.axle.steer) stop += max * 1.2;
      const want = -(vf + (jf / share) * 0.6) * share * 0.6;
      const braking = clamp(want, -stop, stop);
      const locked = Math.abs(braking) >= max * 0.98;
      jf += braking;
      // A rolling tyre only pushes sideways once it runs at an angle to its path, and the push
      // levels off at the limit of grip. So the truck leans, drifts wide and needs planning.
      const angle = Math.min(1, Math.abs(vl) / ((Math.abs(vf) + 0.6) * PEAK_SLIP));
      let jl = -Math.sign(vl) * Math.min(Math.abs(vl) * share * 0.5, max * angle * (1.5 - 0.5 * angle * angle));
      const total = Math.hypot(jf, jl);
      let scale = 1;
      if (total > max) {
        scale = (max * (total > max * 1.6 ? 0.86 : 1)) / total;
        jf *= scale;
        jl *= scale;
      }
      const sideSlip = Math.abs(vl) / (Math.abs(vf) + 2);
      w.skid = clamp((scale < 0.98 ? 0.35 : 0) + sideSlip * 1.6 - 0.12, 0, 1) * clamp((Math.abs(vl) + (locked ? av : 0) + (scale < 0.9 ? 2 : 0)) / 3, 0, 1);

      const spinSlip = w.axle.drive && Math.abs(engine) * dt * (N / Math.max(driveLoad, 1)) > max ? this.dir * 6 * this.throttle : 0;
      const target = locked && (this.brake > 0.5 || ctrl.hand) ? 0 : vf / spec.wheelR + spinSlip;
      w.slip = spinSlip ? 1 : 0;
      w.rate += (target - w.rate) * Math.min(1, dt * 22);
      w.spin += w.rate * dt;

      this.push(imp.copy(fwd).multiplyScalar(jf), r);
      this.push(imp.copy(lat).multiplyScalar(jl), r);
    }
    this.grounded = grounded;

    this.collide(env, dt);

    // Fully stopped with the brakes on: stay put.
    if (grounded >= 3 && (ctrl.hand || this.brake > 0.3 || this.throttle < 0.02) && this.vel.lengthSq() < 0.004 && Math.abs(this.forward.y) < (ctrl.hand || this.brake > 0.3 ? 0.6 : 0.06)) {
      this.vel.x = 0;
      this.vel.z = 0;
      this.omega.multiplyScalar(0.9);
    }
    this.omega.multiplyScalar(1 - 0.12 * dt);
    const ol = this.omega.length();
    if (ol > 6) this.omega.multiplyScalar(6 / ol);
    this.pos.addScaledVector(this.vel, dt);
    dq.set(this.omega.x * dt * 0.5, this.omega.y * dt * 0.5, this.omega.z * dt * 0.5, 0).multiply(this.quat);
    this.quat.set(this.quat.x + dq.x, this.quat.y + dq.y, this.quat.z + dq.z, this.quat.w + dq.w).normalize();
    this.axes();
    this.road.track(this.pos.x, this.pos.z, this.loc.s, this.loc);
    this.jolt *= 1 - 3 * dt;
  }

  /**
   * Height of the ground that carries a tyre. The tyre rests on the highest ground under its tread,
   * so half a tyre on the edge still holds and a tyre past the edge drops.
   */
  footing(w, at) {
    const t = this.terrain;
    const road = this.road;
    const l = this.loc;
    const y = at.y + 0.4;
    w.shift = 0;
    w.grip = 1;
    w.lost = false;
    // Well inside the road, one point is enough.
    if (road.gap[l.i] < 0.01 && Math.abs(l.d) + this.spec.track / 2 + 0.6 < l.hw) return t.ground(at.x, at.z, y);
    let top = -Infinity;
    const n = w.tread.length;
    for (let j = 0; j < n; j++) {
      const d = w.tread[j] * w.out;
      heights[j] = t.ground(at.x + this.left.x * d, at.z + this.left.z * d, y);
      if (heights[j] > top) top = heights[j];
    }
    let held = 0;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      if (heights[j] < top - 0.05) continue;
      held++;
      sum += w.tread[j] * w.out;
    }
    w.shift = sum / held;
    w.lost = top < l.y - l.bank * (l.d + w.x) - 0.25;
    w.grip = w.lost ? 0 : held / n;
    // Little tread on the ground squashes the tyre and crumbles the edge.
    return top - 0.05 * (1 - held / n);
  }

  /** Direction that the ground pushes a wheel: square to the road, or to the hillside once off it. */
  wheelNormal(w, out) {
    const p = w.point;
    const road = this.road;
    const l = this.tmpLoc;
    road.track(p.x, p.z, this.loc.s, l);
    if (!w.lost && Math.abs(l.d) < l.hw + road.edge[l.i] + 0.1) {
      const h = road.h[l.i];
      const along = road.grade[l.i];
      const across = -road.bank[l.i] - (Math.abs(l.d) > l.hw ? (Math.sign(l.d) * 0.16) / road.edge[l.i] : 0) * 0.5;
      return out.set(-Math.sin(h) * along - Math.cos(h) * across, 1, -Math.cos(h) * along + Math.sin(h) * across).normalize();
    }
    const t = this.terrain;
    const e = 0.4;
    const y = p.y + 0.4;
    const hx = t.ground(p.x + e, p.z, y) - t.ground(p.x - e, p.z, y);
    const hz = t.ground(p.x, p.z + e, y) - t.ground(p.x, p.z - e, y);
    return out.set(-clamp(hx / e / 2, -1.5, 1.5), 1, -clamp(hz / e / 2, -1.5, 1.5)).normalize();
  }

  collide(env, dt) {
    const road = this.road;
    const t = this.terrain;
    for (let i = 0; i < this.hull.length; i++) {
      const p = this.toWorld(this.hull[i], v1);
      const gy = t.ground(p.x, p.z, p.y);
      if (p.y < gy) {
        t.normal(p.x, p.z, p.y, nrm);
        const depth = (gy - p.y) * nrm.y;
        this.contact(p, nrm, Math.min(depth, 0.5), 0.55, dt);
      }
      if (i < 12 && i % 3 === 1) continue; // middle points cannot reach a barrier
      this.barrier(road, p, dt);
    }
  }

  barrier(road, p, dt) {
    const l = this.tmpLoc;
    road.track(p.x, p.z, this.loc.s, l);
    const flag = road.rail[l.i];
    if (!flag || Math.abs(this.loc.d) > this.loc.hw + 0.6) return;
    const over = Math.abs(l.d) - l.hw - 0.22;
    if (over <= 0 || over > 2) return;
    const sideSign = l.d > 0 ? 1 : -1;
    if (!(flag & (sideSign > 0 ? 1 : 2))) return;
    const tunnel = road.kind[l.i] === 2;
    const top = tunnel ? 7 : 1.7;
    if (p.y < l.y - 0.6 || p.y > l.y + top) return;
    const h = road.h[l.i];
    nrm.set(-Math.cos(h) * sideSign, 0, Math.sin(h) * sideSign);
    const hit = this.contact(p, nrm, Math.min(over, 0.4), 0.3, dt);
    if (!tunnel && hit > 4.2) {
      const from = Math.max(0, l.i - 4);
      const to = Math.min(road.n - 1, l.i + 4);
      for (let j = from; j <= to; j++) road.rail[j] = 0;
      this.events.push({ type: 'rail', from, to });
    }
  }

  /** Resolves one touching point. Returns the closing speed. */
  contact(p, n, depth, friction, dt) {
    r.copy(p).sub(this.pos);
    vel.crossVectors(this.omega, r).add(this.vel);
    const vn = vel.dot(n);
    const bias = Math.min(1.6, Math.max(0, depth - 0.02) * 6);
    if (vn < bias) {
      const bounce = vn < -2 ? 0.12 : 0;
      const j = (bias - vn * (1 + bounce)) / this.invMass(r, n);
      this.push(imp.copy(n).multiplyScalar(j), r);
      v2.copy(vel).addScaledVector(n, -vn);
      const vt = v2.length();
      if (vt > 0.01) {
        v2.multiplyScalar(-1 / vt);
        const jt = Math.min(friction * j, vt / this.invMass(r, v2));
        this.push(imp.copy(v2).multiplyScalar(jt), r);
      }
      const hit = -vn;
      if (hit > 0.7) this.events.push({ type: 'hit', speed: hit, x: p.x, y: p.y, z: p.z });
      else if (vt > 1.2) this.events.push({ type: 'scrape', speed: vt, dt, x: p.x, y: p.y, z: p.z });
      return hit;
    }
    return 0;
  }

  /** Collides the body box with a ball. Returns the closing speed, or 0. */
  hitBall(ball) {
    iq.copy(this.quat).invert();
    v1.copy(ball.pos).sub(this.pos).applyQuaternion(iq);
    v1.y -= this.boxY;
    const b = this.halfBox;
    v2.set(clamp(v1.x, -b.x, b.x), clamp(v1.y, -b.y - 0.4, b.y), clamp(v1.z, -b.z, b.z));
    const gap = v1.distanceTo(v2);
    if (gap > ball.r) return 0;
    nrm.copy(v1).sub(v2);
    if (gap < 1e-4) nrm.set(Math.sign(v1.x) || 1, 0, 0);
    nrm.normalize().applyQuaternion(this.quat);
    v2.y += this.boxY;
    r.copy(v2).applyQuaternion(this.quat);
    vel.crossVectors(this.omega, r).add(this.vel);
    const closing = vel.dot(nrm) - ball.vel.dot(nrm);
    ball.pos.addScaledVector(nrm, ball.r - gap);
    if (closing <= 0) return 0;
    const j = (closing * 1.25) / (this.invMass(r, nrm) + 1 / ball.mass);
    ball.vel.addScaledVector(nrm, j / ball.mass);
    this.push(imp.copy(nrm).multiplyScalar(-j), r);
    return closing;
  }
}
