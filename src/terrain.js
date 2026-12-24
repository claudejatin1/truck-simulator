// Mountain shape. The natural slope is interpolated from the road itself, so the
// road always hugs the mountainside; the ground beside it is then cut into walls
// above and cliffs below. Heights are stored in a quadtree of tiles that both the
// renderer and the physics read, so what you see is what you hit.

import { clamp, lerp, smooth, Noise } from './noise.js';

export const TILE = 24; // cells per tile side
const LEAF = 48; // metres, so 2 m cells beside the road
const ROOT = 6144;
const FLAT = 1.05; // level ground kept beside the road, so the 2 m grid never cuts into it

export class Terrain {
  constructor(road) {
    this.road = road;
    this.route = road.route;
    this.noise = new Noise(this.route.seed);
    this.loc = {};
    const step = 9;
    const px = [];
    const m = [];
    for (let i = 0; i < road.n; i += step) m.push(i);
    m.push(road.n - 1);
    for (const i of m) {
      const steep = lerp(0.55, 1.05, 0.5 + 0.5 * this.noise.at(i * 0.012, 3.3));
      px.push(road.x[i], road.z[i], road.y[i], road.ux[i] * steep, road.uz[i] * steep);
    }
    this.anchors = Float64Array.from(px);
    let ax = 0;
    let az = 0;
    for (const i of m) {
      ax += road.x[i];
      az += road.z[i];
    }
    this.cx = ax / m.length;
    this.cz = az / m.length;
    this.waterY = road.minY - 118;
    this.gorges = road.spans
      .filter((s) => s.value === 1)
      .map((s) => {
        const c = (s.from + s.to) >> 1;
        return {
          x: road.x[c],
          y: road.y[c],
          z: road.z[c],
          fx: Math.sin(road.h[c]),
          fz: Math.cos(road.h[c]),
          ux: Math.cos(road.h[c]) * road.side[c],
          uz: -Math.sin(road.h[c]) * road.side[c],
          half: (s.to - s.from) / 2,
          s: c,
        };
      });
    this.leaves = [];
    this.root = this.split(this.cx - ROOT / 2, this.cz - ROOT / 2, ROOT);
  }

  roadDistance(x, z, size) {
    const a = this.anchors;
    let best = Infinity;
    for (let i = 0; i < a.length; i += 5) {
      const dx = Math.max(x - a[i], 0, a[i] - x - size);
      const dz = Math.max(z - a[i + 1], 0, a[i + 1] - z - size);
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  split(x, z, size) {
    const node = { x, z, size, kids: null, h: null };
    if (size > LEAF && this.roadDistance(x, z, size) < size * 0.85 - 45) {
      const s = size / 2;
      node.kids = [this.split(x, z, s), this.split(x + s, z, s), this.split(x, z + s, s), this.split(x + s, z + s, s)];
    } else this.leaves.push(node);
    return node;
  }

  /** Fills a leaf with heights, one cell wider on each side for seamless normals. */
  fill(leaf) {
    const w = TILE + 3;
    const cell = leaf.size / TILE;
    const h = new Float32Array(w * w);
    for (let j = 0; j < w; j++) {
      for (let i = 0; i < w; i++) h[j * w + i] = this.compute(leaf.x + (i - 1) * cell, leaf.z + (j - 1) * cell);
    }
    leaf.h = h;
  }

  fillAll() {
    for (const l of this.leaves) if (!l.h) this.fill(l);
  }

  natural(x, z) {
    const a = this.anchors;
    let sum = 0;
    let wsum = 0;
    let min = Infinity;
    for (let i = 0; i < a.length; i += 5) {
      const dx = x - a[i];
      const dz = z - a[i + 1];
      const d2 = dx * dx + dz * dz + 30;
      if (d2 < min) min = d2;
      const w = 1 / (d2 * d2);
      const u = dx * a[i + 3] + dz * a[i + 4];
      const lift = u > 0 ? (330 * u) / (330 + u) : (150 * u) / (150 - u);
      sum += w * (a[i + 2] + lift);
      wsum += w;
    }
    const D = Math.sqrt(min);
    let y = sum / wsum;
    const n = this.noise;
    const near = smooth(8, 70, D);
    y += near * (n.fbm(x * 0.021, z * 0.021, 4) * 26 + n.at(x * 0.11, z * 0.11) * 2.2);
    const mid = smooth(60, 380, D);
    if (mid > 0) y += mid * (n.ridged(x * 0.0042, z * 0.0042, 5) - 0.42) * 190;
    const far = smooth(320, 1900, D);
    if (far > 0) y += far * (n.ridged(x * 0.00072 + 5, z * 0.00072, 6) * 1750 - 330);
    return y;
  }

  compute(x, z) {
    let y = this.natural(x, z);
    for (const g of this.gorges) y = this.carve(g, x, z, y);
    return this.shape(x, z, y);
  }

  /** River gorge under a bridge, ending uphill in a cliff that holds a waterfall. */
  carve(g, x, z, y) {
    const dx = x - g.x;
    const dz = z - g.z;
    const a = Math.abs(dx * g.fx + dz * g.fz);
    if (a > g.half * 1.6) return y;
    const u = dx * g.ux + dz * g.uz;
    if (u > 34 || u < -190) return y;
    const wide = g.half * (u < 0 ? 1 + Math.min(-u, 60) * 0.006 : 1);
    const across = 1 - smooth(wide * 0.42, wide * 0.98, a);
    const reach = (1 - smooth(19, 30, u)) * smooth(-190, -90, u);
    const floor = g.y - 27 + Math.min(0, u) * 0.75;
    return lerp(y, Math.min(y, floor), across * reach);
  }

  /** Cuts the road bench: walls uphill, cliffs downhill, a hill over each tunnel. */
  shape(x, z, base) {
    const road = this.road;
    const R = 46;
    // Nearest sample on each separate leg of road within reach.
    let legs = 0;
    const L = this.legs || (this.legs = Array.from({ length: 12 }, () => ({ i: 0, d2: 0 })));
    road.forNear(x, z, R, (list) => {
      for (let q = 0; q < list.length; q++) {
        const i = list[q];
        if (road.kind[i] === 1) continue;
        const dx = x - road.x[i];
        const dz = z - road.z[i];
        const d2 = dx * dx + dz * dz;
        if (d2 > R * R) continue;
        let hit = -1;
        for (let m = 0; m < legs; m++) if (Math.abs(L[m].i - i) < 34) hit = m;
        if (hit < 0) {
          if (legs < L.length) {
            L[legs].i = i;
            L[legs].d2 = d2;
            legs++;
          }
        } else if (d2 < L[hit].d2) {
          L[hit].i = i;
          L[hit].d2 = d2;
        }
      }
    });
    if (!legs) return base;
    // Two entries can turn out to be the same stretch of road; keep the nearer one.
    for (let a = 0; a < legs; a++) {
      for (let b = legs - 1; b > a; b--) {
        if (Math.abs(L[a].i - L[b].i) >= 34) continue;
        const near = L[a].d2 <= L[b].d2 ? L[a] : L[b];
        L[a].i = near.i;
        L[a].d2 = near.d2;
        legs--;
        L[b].i = L[legs].i;
        L[b].d2 = L[legs].d2;
      }
    }

    let sum = 0;
    let wsum = 0;
    let fade = 0;
    for (let m = 0; m < legs; m++) {
      const i = L[m].i;
      const loc = this.loc;
      road.project(x, z, i, loc);
      const dist = Math.sqrt(L[m].d2);
      const off = Math.abs(loc.s - i) < 0.99 ? Math.abs(loc.d) : dist;
      const dx = x - road.x[i];
      const dz = z - road.z[i];
      const q = clamp((dx * road.ux[i] + dz * road.uz[i]) / (dist + 0.01), -1, 1);
      // On a ridge there is no uphill: both sides fall away.
      const up = Math.max(0, q) * (1 - road.ridge[i]);
      const down = Math.max(0, -q, q * road.ridge[i]);
      // On an open side the drop starts right after the shoulder.
      const flat = lerp(FLAT, Math.min(FLAT, road.shoulder + 0.35), clamp(down * 3, 0, 1));
      const e = off - loc.hw - flat - road.pad[i] * clamp(q * 1.5, 0, 1) - 0.6 * clamp(up * 3, 0, 1);
      const c = road.cliff[i];
      const rough = this.noise.at(x * 0.16, z * 0.16);
      let y;
      if (road.kind[i] === 2) {
        y = Math.max(base, loc.y + 9 - Math.max(0, off - loc.hw - 4.5) * 1.25 + rough * 0.8);
      } else if (e <= 0) {
        y = loc.y - loc.bank * clamp(loc.d, -loc.hw, loc.hw) - road.bench[i];
      } else {
        const ey = loc.y - road.bench[i];
        const wallSlope = (2.1 + rough * 0.9) * (0.35 + 0.65 * c);
        const dropSlope = lerp(0.7, 3.1 + rough * 0.8, c);
        const freeUp = Math.max(0, e - 16) * 3;
        const freeDown = Math.max(0, e - 26) * 3;
        const hi = ey + e * 3.4 - e * down * (3.4 + dropSlope) + freeDown;
        const lo = ey - e * 4.6 + e * up * (4.6 + wallSlope) - freeUp * (up + 0.2) * 2;
        y = clamp(base, Math.min(lo, hi), hi);
      }
      const ec = Math.max(e, 0.02);
      const w = 1 / (ec * ec * ec);
      sum += w * y;
      wsum += w;
      fade = Math.max(fade, 1 - smooth(30, R, dist));
    }
    return lerp(base, sum / wsum, fade);
  }

  leafAt(x, z) {
    let n = this.root;
    if (x < n.x || z < n.z || x >= n.x + n.size || z >= n.z + n.size) return null;
    while (n.kids) {
      const s = n.size / 2;
      n = n.kids[(x >= n.x + s ? 1 : 0) + (z >= n.z + s ? 2 : 0)];
    }
    return n;
  }

  /** Height of the drawn terrain triangles at a point. */
  sample(x, z) {
    const n = this.leafAt(x, z);
    if (!n) return this.waterY;
    if (!n.h) this.fill(n);
    const cell = n.size / TILE;
    const fx = (x - n.x) / cell;
    const fz = (z - n.z) / cell;
    const i = Math.min(Math.floor(fx), TILE - 1);
    const j = Math.min(Math.floor(fz), TILE - 1);
    const u = fx - i;
    const v = fz - j;
    const w = TILE + 3;
    const k = (j + 1) * w + i + 1;
    const h = n.h;
    const a = h[k];
    const b = h[k + 1];
    const c = h[k + w];
    const d = h[k + w + 1];
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }

  /** Ground under a point whose own height is `y`: road, bridge deck, tunnel floor or terrain. */
  ground(x, z, y) {
    const loc = this.loc;
    if (this.road.locate(x, z, y, loc) && Math.abs(loc.d) <= loc.hw + this.road.hold[loc.i] && y > loc.y - 2.6) {
      if (this.road.kind[loc.i] !== 2 || y < loc.y + 7.5) return this.road.surface(loc);
    }
    return Math.max(this.sample(x, z), this.waterY - 3);
  }

  normal(x, z, y, out) {
    const e = 0.35;
    const hx = this.ground(x + e, z, y) - this.ground(x - e, z, y);
    const hz = this.ground(x, z + e, y) - this.ground(x, z - e, y);
    return out.set(-hx, 2 * e, -hz).normalize();
  }
}
