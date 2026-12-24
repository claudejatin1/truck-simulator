// Follows the road. Used by the steering assist option, the menu demo and the route tests.

import { clamp } from './noise.js';

export class Autopilot {
  constructor(truck, pace = 1) {
    this.truck = truck;
    this.pace = pace;
    this.p = {};
  }

  /**
   * Steering input (-1..1) that keeps the middle of the wheelbase on the centre line. In a bend the
   * front wheels then run as far outside it as the rear wheels cut inside.
   */
  steer() {
    const t = this.truck;
    const road = t.road;
    const L = t.wheelbase;
    const v = Math.abs(t.speed);
    const mid = t.rearZ + L / 2;
    const l = road.track(t.pos.x + t.forward.x * mid, t.pos.z + t.forward.z * mid, t.loc.s + mid, this.p) ?? this.p;
    const bend = (s) => road.k[Math.round(clamp(s, 0, road.n - 1))];
    const here = bend(l.s);
    const next = (bend(l.s + 1 + v * 0.3) + bend(l.s + 2 + v * 0.5)) / 2;
    const h = road.h[l.i] + here * (l.s - l.i);
    let off = Math.atan2(t.forward.x, t.forward.z) - h;
    off = Math.atan2(Math.sin(off), Math.cos(off)) + (here * L) / 2;
    const angle = Math.atan(L * next) - (off * 1.5 + (l.d * 0.9) / (1.5 + v * 0.35));
    return clamp(angle / t.maxSteer(v), -1, 1);
  }

  safeSpeed() {
    const t = this.truck;
    const road = t.road;
    let best = 15;
    for (let a = 0; a < 60; a += 3) {
      const i = Math.min(road.n - 1, Math.round(t.loc.s + t.steerZ + a));
      const corner = Math.sqrt(1.7 / (Math.abs(road.k[i]) + 0.006));
      const steep = road.grade[i] < -0.05 ? 9.5 + road.grade[i] * 16 : 15;
      best = Math.min(best, Math.sqrt(Math.min(corner, steep) ** 2 + 2 * 0.9 * a));
    }
    return best * this.pace;
  }

  control(out, stopAt = Infinity) {
    const t = this.truck;
    let want = this.safeSpeed();
    const left = stopAt - t.loc.s;
    if (left < 40) want = Math.min(want, Math.sqrt(Math.max(0, left) * 1.6));
    const err = want - t.speed;
    out.steer = this.steer();
    out.dir = 1;
    out.hand = false;
    out.throttle = clamp(err * 0.6, 0, 1);
    out.brake = err < -0.4 ? clamp(-err * 0.35, 0, 1) : 0;
    if (left < 0.5) {
      out.throttle = 0;
      out.brake = 1;
    }
    return out;
  }
}
