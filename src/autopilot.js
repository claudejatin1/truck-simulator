// Follows the road. Used by the steering assist option, the menu demo and the route tests.

import { clamp } from './noise.js';

export class Autopilot {
  constructor(truck, pace = 1) {
    this.truck = truck;
    this.pace = pace;
    this.p = {};
  }

  /** Steering input (-1..1) that keeps the truck on the centre line. */
  steer() {
    const t = this.truck;
    const road = t.road;
    const v = Math.abs(t.speed);
    const ahead = t.wheelbase * 1.05 + 1 + v * 0.55;
    const s = t.loc.s + t.steerZ - t.wheelbase * 0.2;
    // Swing wide in tight bends so that the rear wheels stay on the road.
    const k = road.k[Math.round(clamp(s + ahead * 0.4, 0, road.n - 1))];
    const p = road.point(s + ahead * 0.55, clamp(-k * t.wheelbase * t.wheelbase * 0.24, -0.6, 0.6), this.p);
    const rx = t.pos.x + t.forward.x * t.rearZ;
    const rz = t.pos.z + t.forward.z * t.rearZ;
    const dx = p.x - rx;
    const dz = p.z - rz;
    const along = dx * t.forward.x + dz * t.forward.z;
    const across = dx * t.left.x + dz * t.left.z;
    const angle = Math.atan2(2 * t.wheelbase * across, along * along + across * across);
    const max = t.spec.maxSteer / (1 + (v / 12.5) ** 2);
    return clamp(angle / max, -1, 1);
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
