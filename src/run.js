// One delivery from the loading yard to the drop-off: rules, scoring, fuel, damage,
// checkpoints and falling rocks. No rendering in here, so tests can play whole routes.

import { Vector3 } from 'three';
import { Truck, STEP } from './physics.js';
import { Autopilot } from './autopilot.js';
import { clamp, lerp, makeRandom, smooth } from './noise.js';

export const GRIP = { clear: 1, cloudy: 1, fog: 0.95, rain: 0.8, storm: 0.76, snow: 0.76, blizzard: 0.72 };

export class Run {
  constructor({ terrain, route, job, truck, assist = 0 }) {
    this.terrain = terrain;
    this.road = terrain.road;
    this.route = route;
    this.job = job;
    this.assist = assist;
    this.truck = new Truck(truck, job.mass, terrain);
    this.auto = new Autopilot(this.truck);
    this.ctrl = { throttle: 0, brake: 0, steer: 0, hand: true, dir: 1 };
    this.events = [];
    this.railsAtStart = this.road.rail.slice();
    this.restart();
  }

  restart() {
    this.road.rail.set(this.railsAtStart);
    this.truck.reset(this.road.startS);
    this.state = 'ready'; // ready, driving, falling, failed, delivered
    this.reason = '';
    this.time = 0;
    this.fuel = 100;
    this.damage = 0;
    this.cargo = 100;
    this.score = 0;
    this.safe = 0;
    this.combo = 1;
    this.sinceHit = 0;
    this.best = this.road.startS;
    this.next = 0;
    this.recoveries = 0;
    this.dwell = 0;
    this.fallTime = 0;
    this.stuck = 0;
    this.hung = 0;
    this.dry = 0;
    this.edge = 0;
    this.breakdown = null;
    this.rocks = [];
    this.setupRockfalls();
    this.events.length = 0;
  }

  setupRockfalls() {
    const rnd = makeRandom(this.route.seed + 5);
    const road = this.road;
    this.rockfalls = [];
    let guard = 0;
    while (this.rockfalls.length < this.route.rockfalls && guard++ < 400) {
      const s = Math.floor(lerp(road.startS + 130, road.finishS - 90, rnd()));
      const free = (i) => !road.kind[i] && !road.hair[i] && road.ridge[i] < 0.05;
      if (![-25, 0, 25].every((o) => free(s + o))) continue;
      if (this.rockfalls.some((f) => Math.abs(f.s - s) < 110)) continue;
      this.rockfalls.push({ s, done: false, seed: Math.floor(rnd() * 1e6) });
    }
    this.rockfalls.sort((a, b) => a.s - b.s);
  }

  get remaining() {
    return Math.max(0, this.road.finishS - this.truck.loc.s);
  }

  get progress() {
    return clamp((this.truck.loc.s - this.road.startS) / (this.road.finishS - this.road.startS), 0, 1);
  }

  /** Blend of the route's weather list at the current position. */
  weather() {
    const list = this.route.weather;
    const f = this.progress * (list.length - 1);
    const i = Math.min(Math.floor(f), list.length - 2);
    return { from: list[i], to: list[i + 1], t: smooth(0.3, 0.9, f - i) };
  }

  grip() {
    const w = this.weather();
    const base = lerp(GRIP[w.from], GRIP[w.to], w.t);
    const surface = { asphalt: 1, gravel: 0.92, snow: 0.95 }[this.route.surface];
    return this.road.kind[this.truck.loc.i] === 2 ? 0.95 : base * surface;
  }

  /** Advances by a frame. `input` uses the same shape as Truck.step controls. */
  update(dt, input) {
    const t = Math.min(dt, 0.1);
    const n = Math.max(1, Math.round(t / STEP));
    for (let i = 0; i < n; i++) this.tick(input, t / n);
  }

  tick(input, dt = STEP) {
    const t = this.truck;
    const c = this.ctrl;
    const live = this.state === 'driving';
    if (live) {
      c.throttle = this.fuel > 0 ? input.throttle : 0;
      c.brake = input.brake;
      c.hand = input.hand;
      c.dir = input.dir;
      c.steer = input.steer;
      if (this.assist && t.speed > 1 && input.dir > 0) c.steer = clamp(input.steer + this.auto.steer() * this.assist, -1, 1);
    } else {
      c.throttle = 0;
      c.steer *= 0.98;
      c.brake = this.state === 'falling' ? 0 : 1;
      c.hand = this.state !== 'falling';
    }
    const health = this.damage < 55 ? 1 : lerp(1, 0.62, (this.damage - 55) / 45);
    t.step(c, { grip: this.grip(), health }, dt);
    this.takeEvents();
    this.moveRocks(dt);
    if (live) this.rules(dt);
    else if (this.state === 'falling') {
      this.fallTime += dt;
      const still = t.vel.lengthSq() < 0.3 && this.fallTime > 2;
      if (this.fallTime > 5.5 || still || t.pos.y < this.terrain.waterY) this.end('failed', this.reason);
    }
  }

  takeEvents() {
    const t = this.truck;
    for (const e of t.events) {
      if (e.type === 'hit') {
        const x = Math.max(0, e.speed - 0.9);
        if (x > 0) this.hurt(x ** 1.35 * 2.1, x);
        this.events.push(e);
      } else if (e.type === 'scrape') {
        this.hurt(e.speed * e.dt * 0.35, 0);
        this.events.push(e);
      } else this.events.push(e);
    }
    t.events.length = 0;
    if (t.jolt > 0.25 && this.state === 'driving') {
      this.cargo = Math.max(0, this.cargo - t.jolt * 0.035 * this.job.fragile);
      if (t.jolt > 0.6) this.safeBreak();
    }
  }

  hurt(amount, shock) {
    if (this.state !== 'driving' && this.state !== 'falling') return;
    this.damage = Math.min(100, this.damage + amount);
    this.cargo = Math.max(0, this.cargo - shock * 1.6 * this.job.fragile);
    if (amount > 0.3) this.safeBreak();
  }

  safeBreak() {
    this.sinceHit = 0;
    this.combo = 1;
  }

  rules(dt) {
    const t = this.truck;
    const loc = t.loc;
    this.time += dt;
    this.fuel = Math.max(0, this.fuel - (dt * (0.035 + 0.42 * t.load * (0.45 + 0.55 * (t.rpm / 2200)))) / t.spec.tank);

    // New ground covered earns points, more so the longer you drive cleanly.
    this.sinceHit += dt;
    this.combo = Math.min(4, 1 + Math.floor(this.sinceHit / 20));
    if (loc.s > this.best) {
      const gain = loc.s - this.best;
      this.best = loc.s;
      this.score += gain * this.combo;
      if (this.combo > 1) this.safe += gain * (this.combo - 1);
    }

    const cp = this.road.checkpoints[this.next];
    if (cp !== undefined && loc.s >= cp && Math.abs(loc.d) < loc.hw + 2) {
      this.next++;
      this.score += 500;
      this.fuel = Math.min(100, this.fuel + 14);
      this.events.push({ type: 'checkpoint', index: this.next });
    }
    for (const f of this.rockfalls) {
      const gap = f.s - loc.s;
      if (!f.done && gap < 42 && gap > 0) this.dropRocks(f);
    }

    // A wide road warns when the outer tyre nears the edge, a thin one when a tyre is partly over it.
    const i = loc.i;
    const half = loc.hw + this.road.edge[i];
    const reach = Math.abs(loc.d) + t.spec.track / 2 + 0.14;
    const open = Math.sign(loc.d) === -this.road.side[i] || this.road.ridge[i] > 0.5;
    const room = half - t.spec.track / 2 - 0.14;
    const near = this.road.gap[i] > 0.01 ? 0 : clamp((reach - half) / Math.min(0.6, room * 0.8 + 0.01) + 1, 0, 1);
    const over = 1 - Math.min(...t.wheels.map((w) => w.grip));
    this.edge = open ? Math.max(near * 0.35, clamp((over - 0.3) / 0.55, 0, 1)) : 0;
    this.dangle(dt);

    const drop = loc.y - (t.pos.y - t.spec.comH);
    if ((Math.abs(loc.d) > loc.hw + this.road.edge[loc.i] + 0.2 && drop > 2.2) || drop > 6) return this.fall('The truck went over the edge.');
    if (t.up.y < 0.42) {
      this.stuck += dt;
      if (this.stuck > 1.4) return this.end('failed', 'The truck rolled over.');
    } else this.stuck = 0;
    if (this.damage >= 100) return this.end('failed', 'The truck is wrecked.');
    if (this.fuel <= 0 && Math.abs(t.speed) < 0.4) {
      this.dry += dt;
      if (this.dry > 2.5) return this.end('failed', 'You ran out of fuel.');
    } else this.dry = 0;

    if (Math.abs(loc.s - this.road.finishS) < 13 && Math.abs(t.speed) < 0.45) {
      this.dwell += dt;
      if (this.dwell > 0.8) this.deliver();
    } else this.dwell = 0;
  }

  /** A wheel over the edge can leave the truck sitting on its frame. Nobody drives away from that. */
  dangle(dt) {
    const t = this.truck;
    const off = t.wheels.some((w) => w.lost);
    this.hung = off && Math.abs(t.speed) < 0.35 ? this.hung + dt : 0;
    if (this.hung > 3) this.end('failed', 'A wheel dropped off the road and the truck is stuck.');
  }

  fall(reason) {
    this.state = 'falling';
    this.reason = reason;
    this.fallTime = 0;
    this.events.push({ type: 'fall' });
  }

  end(state, reason) {
    this.state = state;
    this.reason = reason;
    this.score = Math.round(this.score);
    this.events.push({ type: state });
  }

  deliver() {
    const { par, pay } = this.job;
    const b = {
      distance: Math.round(this.score - this.next * 500 - this.safe),
      safe: Math.round(this.safe),
      checkpoints: this.next * 500,
      time: Math.round(clamp((par * 1.35 - this.time) / (par * 0.5), 0, 1) * pay * 0.5),
      cargo: Math.round((this.cargo / 100) * pay),
      condition: Math.round((1 - this.damage / 100) * pay * 0.5),
      recoveries: -Math.round(this.recoveries * pay * 0.15),
    };
    this.breakdown = b;
    this.score = Math.max(0, Object.values(b).reduce((x, y) => x + y, 0));
    this.stars = 1;
    if (this.cargo > 65 && this.damage < 35 && this.recoveries < 2) this.stars++;
    if (this.cargo > 85 && this.damage < 15 && this.recoveries === 0 && this.time <= par) this.stars++;
    this.end('delivered', '');
  }

  start() {
    this.state = 'driving';
    this.ctrl.hand = false;
  }

  /** Back to the last checkpoint after a crash, or when stuck. Costs time and points. */
  recover() {
    const s = this.next ? this.road.checkpoints[this.next - 1] : this.road.startS;
    this.truck.reset(s);
    this.recoveries++;
    this.time += 15;
    this.damage = Math.min(this.damage, 60);
    this.fuel = Math.max(this.fuel, 45);
    this.cargo = Math.max(this.cargo, 20);
    this.score = Math.max(0, this.score - 400);
    this.safe = Math.min(this.safe, this.score);
    this.stuck = 0;
    this.dry = 0;
    this.edge = 0;
    this.rocks.length = 0;
    this.safeBreak();
    this.state = 'driving';
  }

  dropRocks(f) {
    f.done = true;
    const rnd = makeRandom(f.seed);
    const road = this.road;
    const p = {};
    const count = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < count; i++) {
      const s = f.s + (rnd() - 0.5) * 9;
      const out = road.hw[f.s] + 4 + rnd() * 3.5;
      road.point(s, out * road.side[f.s], p);
      const r = 0.32 + rnd() * 0.5;
      const y = this.terrain.sample(p.x, p.z) + r + 1 + rnd() * 5;
      const k = -road.side[f.s] * (1.5 + rnd() * 2);
      this.rocks.push({
        r,
        mass: 2600 * 4.19 * r * r * r,
        pos: new Vector3(p.x, y, p.z),
        vel: new Vector3(Math.cos(p.h) * k, 0, -Math.sin(p.h) * k),
        out: new Vector3(-Math.cos(p.h) * road.side[f.s], 0, Math.sin(p.h) * road.side[f.s]),
        hit: 0,
        age: 0,
      });
    }
    this.events.push({ type: 'rockfall', ...road.point(f.s, 0, {}) });
  }

  moveRocks(dt) {
    const T = this.terrain;
    const n = this.tmpN || (this.tmpN = new Vector3());
    for (const b of this.rocks) {
      b.age += dt;
      if (b.age > 14) continue;
      b.vel.y -= 9.81 * dt;
      b.pos.addScaledVector(b.vel, dt);
      const gy = T.ground(b.pos.x, b.pos.z, b.pos.y);
      if (b.pos.y - b.r < gy) {
        T.normal(b.pos.x, b.pos.z, b.pos.y, n);
        b.pos.y = gy + b.r;
        const vn = b.vel.dot(n);
        if (vn < 0) {
          b.vel.addScaledVector(n, -vn * 1.38);
          b.vel.multiplyScalar(vn < -1.5 ? 0.93 : 1 - 0.5 * dt);
          // Keep rolling towards the drop, so that no rock ever blocks the road for good.
          b.vel.addScaledVector(b.out, 3.2 * dt);
          if (vn < -2.5) this.events.push({ type: 'rockhit', x: b.pos.x, y: gy, z: b.pos.z, speed: -vn });
        }
      }
      b.hit = Math.max(0, b.hit - dt);
      const v = this.truck.hitBall(b);
      if (v > 1 && !b.hit) {
        b.hit = 0.5;
        this.hurt(clamp(v * b.mass * 0.0011, 1, 12), v * 0.3);
        this.events.push({ type: 'hit', speed: clamp(v, 1, 6), x: b.pos.x, y: b.pos.y, z: b.pos.z });
      }
    }
    if (this.rocks.length > 24) this.rocks.splice(0, this.rocks.length - 24);
  }
}
