// Turns a route description into a road sampled every metre, and answers
// "where am I relative to the road?" questions for physics, terrain and AI.
//
// Conventions: y is up, a heading of 0 points along +z and grows to the left.
// Lateral offset `d` is positive on the left of the road centre line.

import { clamp, lerp, makeRandom, Noise } from './noise.js';

const TRACK = 1.94; // distance between the middles of the two sides of a twin road
const BENCH = 0.42; // drop from the tarmac to the ground beside it. A route's `wall` makes it deeper
const SHOULDER = 0.7; // drivable crumbling edge outside the tarmac, metres; routes can set their own
const CELL = 14;
const RAD = Math.PI / 180;

export function buildRoad(route) {
  return new Road(route);
}

class Road {
  constructor(route) {
    this.route = route;
    this.noise = new Noise(route.seed + 77);
    this.trace(route);
    this.buildHash();
  }

  trace(route) {
    const rnd = makeRandom(route.seed);
    const curv = [];
    const grade = [];
    const half = [];
    const side = [];
    const cliff = [];
    const kind = []; // 0 road, 1 bridge, 2 tunnel
    const hair = [];
    const ridge = []; // 1 where the ground also drops away on the mountain side
    const edge = [];
    const gap = [];
    const bench = []; // how far the ground beside the road lies below it
    const pad = []; // extra level ground on the mountain side, for the yards
    let s = 1; // side of the road that the mountain is on: 1 left, -1 right
    let g = 0;
    this.shoulder = route.shoulder ?? SHOULDER;
    // A twin road is two separate walls or beams, one under each side of the truck.
    const baseHalf = route.twin ? TRACK / 2 + route.width / 2 : route.width / 2;
    const baseGap = route.twin ? TRACK / 2 - route.width / 2 : 0;

    const push = (len, k, opt = {}) => {
      const n = Math.max(1, Math.round(len));
      for (let i = 0; i < n; i++) {
        curv.push(k);
        grade.push((opt.g ?? g) / 100);
        half.push(opt.half ?? baseHalf);
        side.push(s);
        cliff.push(opt.cliff ?? route.cliff);
        kind.push(opt.kind ?? 0);
        hair.push(opt.hair ?? 0);
        ridge.push(opt.ridge ?? 0);
        edge.push(opt.kind === 1 ? (route.twin ? 0 : clamp(this.shoulder, 0.25, 0.45)) : opt.kind === 2 ? 0.7 : this.shoulder);
        gap.push(opt.yard ? 0 : baseGap);
        bench.push(opt.yard ? BENCH : (route.wall ?? BENCH));
        pad.push(opt.pad ?? 0);
      }
    };
    const arc = (deg, r, opt) => push(Math.abs(deg) * RAD * r, Math.sign(deg) / r, opt);

    // Loading yard: wide and flat.
    push(34, 0, { g: 0, half: 8, cliff: 0.1, pad: 11, yard: true });
    push(12, 0, { g: 0, half: baseHalf + 1, cliff: 0.3, yard: true });

    for (const item of route.plan) {
      if (item.g !== undefined) g = item.g;
      switch (item.k) {
        case 'leg': {
          const wig = item.wig ?? route.wiggle;
          let left = item.len;
          let sign = rnd() < 0.5 ? 1 : -1;
          let off = 0; // current heading offset from the leg direction, degrees
          while (left > 0) {
            const straight = lerp(7, 24, rnd());
            push(straight, 0, item);
            left -= straight;
            if (left < 25) break;
            const target = sign * lerp(0.45, 1, rnd()) * wig;
            const r = lerp(route.minRadius, route.minRadius * 2.4, rnd());
            arc(target - off, r, item);
            left -= Math.abs(target - off) * RAD * r;
            off = target;
            sign = -sign;
          }
          if (Math.abs(off) > 1) arc(-off, route.minRadius * 1.5, item);
          break;
        }
        case 'hair': {
          const dir = g >= 0 ? s : -s;
          const r = item.r ?? route.hairRadius;
          const a = item.a ?? 166;
          const opt = { half: baseHalf + (route.hairExtra ?? 1.1), g: g * 0.55, hair: dir, cliff: route.cliff };
          push(8, 0, opt);
          const n = Math.round(a * RAD * r);
          for (let i = 0; i < n; i++) {
            if (i === n >> 1) s = -s;
            push(1, dir / r, opt);
          }
          push(6, 0, opt);
          break;
        }
        case 'curve':
          arc(item.a * s, item.r ?? route.minRadius * 1.6, item);
          break;
        case 'bridge':
          push(8, 0, { g: g * 0.4 });
          push(item.len, 0, { g: g * 0.3, kind: 1, half: baseHalf + (route.twin ? 0 : 0.1) });
          push(8, 0, { g: g * 0.4 });
          break;
        case 'tunnel':
          push(6, 0, { g: g * 0.6, half: baseHalf + 0.3 });
          push(item.len, item.bend ? (item.bend * RAD) / item.len : 0, { g: g * 0.6, kind: 2, half: baseHalf + 0.4 });
          push(6, 0, { g: g * 0.6, half: baseHalf + 0.3 });
          break;
        default:
          throw new Error(`Unknown road item ${item.k}`);
      }
    }

    // Delivery yard.
    push(14, 0, { g: 0, half: baseHalf + 1, cliff: 0.3, yard: true });
    push(46, 0, { g: 0, half: 8, cliff: 0.1, pad: 11, yard: true });

    const n = curv.length;
    const k = boxBlur(curv, 5);
    const gr = boxBlur(boxBlur(grade, 9), 6);
    const hw = boxBlur(half, 6);
    const cl = boxBlur(cliff, 8);

    this.n = n;
    this.length = n - 1;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.z = new Float64Array(n);
    this.h = new Float64Array(n);
    this.k = Float64Array.from(k);
    this.grade = Float64Array.from(gr);
    this.hw = Float64Array.from(hw);
    this.cliff = Float64Array.from(cl);
    // What a tyre can stand on, and nothing more: from `gap` to `hw + edge` on each side of the
    // centre line. It matches the ground that is drawn.
    this.edge = Float64Array.from(edge);
    this.gap = Float64Array.from(boxBlur(gap, 6));
    this.bench = Float64Array.from(boxBlur(bench, 5));
    this.pad = Float64Array.from(boxBlur(pad, 5));
    this.ridge = Float64Array.from(boxBlur(boxBlur(ridge, 8), 5));
    this.kind = Uint8Array.from(kind);
    this.side = Int8Array.from(side);
    this.hair = Int8Array.from(hair);
    this.bank = Float64Array.from(k, (c) => clamp(c * 0.9, -0.05, 0.05));

    let x = 0;
    let z = 0;
    let y = route.baseHeight;
    let h = 0;
    for (let i = 0; i < n; i++) {
      this.x[i] = x;
      this.y[i] = y;
      this.z[i] = z;
      this.h[i] = h;
      const hm = h + k[i] / 2;
      x += Math.sin(hm);
      z += Math.cos(hm);
      y += gr[i];
      h += k[i];
    }

    // Uphill direction per sample, smoothed so that it stays put through hairpins.
    const ux = [];
    const uz = [];
    for (let i = 0; i < n; i++) {
      ux.push(Math.cos(this.h[i]) * side[i]);
      uz.push(-Math.sin(this.h[i]) * side[i]);
    }
    const sx = boxBlur(boxBlur(ux, 22), 12);
    const sz = boxBlur(boxBlur(uz, 22), 12);
    this.ux = new Float64Array(n);
    this.uz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const l = Math.hypot(sx[i], sz[i]) || 1;
      this.ux[i] = sx[i] / l;
      this.uz[i] = sz[i] / l;
    }

    this.startS = 16;
    this.finishS = n - 26;
    this.spans = findSpans(this.kind);
    this.hairpins = findSpans(this.hair);
    this.buildRails(route, rnd);

    this.checkpoints = [];
    const count = route.checkpoints;
    for (let i = 1; i <= count; i++) {
      let c = Math.round(lerp(this.startS, this.finishS, i / (count + 1)));
      while (this.kind[c] || this.kind[c + 12] || this.kind[c - 12] || this.hair[c] || this.hair[c + 14]) c++;
      this.checkpoints.push(c);
    }
    this.minY = Math.min(...this.y);
    this.maxY = Math.max(...this.y);
    let up = 0;
    let steep = 0;
    for (let i = 0; i < n; i++) {
      if (this.grade[i] > 0) up += this.grade[i];
      steep = Math.max(steep, Math.abs(this.grade[i]));
    }
    this.climb = up;
    this.steepest = steep;
  }

  /** Crash barriers on part of the cliff side. Harder routes leave most of it open. */
  buildRails(route, rnd) {
    const n = this.n;
    this.rail = new Uint8Array(n); // bit 1: left, bit 2: right
    let i = 40;
    while (i < n - 50) {
      const len = 18 + Math.floor(rnd() * 34);
      if (rnd() < route.rails) {
        for (let j = i; j < Math.min(i + len, n - 50); j++) {
          if (this.kind[j]) continue;
          this.rail[j] = this.side[j] > 0 ? 2 : 1;
        }
      }
      i += len;
    }
    for (const sp of this.spans) {
      for (let j = sp.from; j <= sp.to; j++) {
        this.rail[j] = sp.value === 2 ? 3 : route.bridgeRails ? 3 : 0;
      }
    }
  }

  buildHash() {
    this.hash = new Map();
    for (let i = 0; i < this.n; i++) {
      const key = cellKey(Math.floor(this.x[i] / CELL), Math.floor(this.z[i] / CELL));
      const list = this.hash.get(key);
      if (list) list.push(i);
      else this.hash.set(key, [i]);
    }
  }

  /** Calls fn(list) for every bucket that can hold samples within r of the point. */
  forNear(x, z, r, fn) {
    const x0 = Math.floor((x - r) / CELL);
    const x1 = Math.floor((x + r) / CELL);
    const z0 = Math.floor((z - r) / CELL);
    const z1 = Math.floor((z + r) / CELL);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const list = this.hash.get(cellKey(i, j));
        if (list) fn(list);
      }
    }
  }

  /**
   * Nearest road position. `y` steers the choice between stacked hairpin legs.
   * Returns false when no road is within reach.
   */
  locate(x, z, y, out) {
    let best = Infinity;
    let bi = -1;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        const list = this.hash.get(cellKey(i, j));
        if (!list) continue;
        for (let q = 0; q < list.length; q++) {
          const m = list[q];
          const dx = x - this.x[m];
          const dz = z - this.z[m];
          const dy = (y - this.y[m]) * 0.3;
          const e = dx * dx + dz * dz + dy * dy;
          if (e < best) {
            best = e;
            bi = m;
          }
        }
      }
    }
    if (bi < 0) return false;
    this.project(x, z, bi, out);
    return true;
  }

  /** Follows a known position along the road without jumping to another leg. */
  track(x, z, from, out) {
    let i = clamp(Math.round(from), 0, this.n - 1);
    const d2 = (m) => (x - this.x[m]) ** 2 + (z - this.z[m]) ** 2;
    let best = d2(i);
    for (let step = 0; step < 30; step++) {
      const a = i > 0 ? d2(i - 1) : Infinity;
      const b = i < this.n - 1 ? d2(i + 1) : Infinity;
      if (a < best && a <= b) {
        best = a;
        i--;
      } else if (b < best) {
        best = b;
        i++;
      } else break;
    }
    this.project(x, z, i, out);
  }

  project(x, z, i, out) {
    const h = this.h[i];
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const dx = x - this.x[i];
    const dz = z - this.z[i];
    const along = dx * fx + dz * fz;
    let d = dx * fz - dz * fx;
    const s = clamp(i + along, 0, this.n - 1);
    // Past either end of the road the yard is a half disc.
    if ((i === 0 && along < 0) || (i === this.n - 1 && along > 0)) d = Math.hypot(d, along) * (d < 0 ? -1 : 1);
    out.i = i;
    out.s = s;
    out.d = d;
    out.hw = this.hw[i];
    const j = Math.min(Math.floor(s), this.n - 2);
    const t = s - j;
    out.y = this.y[j] + (this.y[j + 1] - this.y[j]) * t;
    out.bank = this.bank[j] + (this.bank[j + 1] - this.bank[j]) * t;
  }

  /** True where there is road under a located point. */
  solid(loc) {
    const a = Math.abs(loc.d);
    return a <= loc.hw + this.edge[loc.i] && a >= this.gap[loc.i];
  }

  /** Road surface height for a located point, including bumps and the broken edge. */
  surface(loc) {
    const a = Math.abs(loc.d);
    let y = loc.y - loc.bank * loc.d + this.bump(loc.s, loc.d, loc.i);
    if (a > loc.hw) y -= ((a - loc.hw) / this.edge[loc.i]) * 0.16;
    return y;
  }

  bump(s, d, i) {
    if (this.kind[i] === 1) return 0;
    const r = this.route.rough;
    return (
      this.noise.at(s * 0.13, d * 0.34) * 0.055 * r +
      this.noise.at(s * 0.52 + 40, d * 0.8) * 0.02 * r
    );
  }

  point(s, d, out) {
    const c = clamp(s, 0, this.n - 1.001);
    const j = Math.floor(c);
    const t = c - j;
    const h = this.h[j] + this.k[j] * t;
    out.x = lerp(this.x[j], this.x[j + 1], t) + Math.cos(h) * d;
    out.z = lerp(this.z[j], this.z[j + 1], t) - Math.sin(h) * d;
    out.y = lerp(this.y[j], this.y[j + 1], t) - this.bank[j] * d;
    out.h = h;
    return out;
  }
}

const cellKey = (i, j) => (i + 4096) * 8192 + (j + 4096);

function boxBlur(a, r) {
  const n = a.length;
  const out = new Array(n);
  let sum = 0;
  const get = (i) => a[clamp(i, 0, n - 1)];
  for (let i = -r; i <= r; i++) sum += get(i);
  for (let i = 0; i < n; i++) {
    out[i] = sum / (2 * r + 1);
    sum += get(i + r + 1) - get(i - r);
  }
  return out;
}

function findSpans(flags) {
  const out = [];
  let i = 0;
  while (i < flags.length) {
    if (flags[i]) {
      const from = i;
      const value = flags[i];
      while (i < flags.length && flags[i] === value) i++;
      out.push({ from, to: i - 1, value });
    } else i++;
  }
  return out;
}
