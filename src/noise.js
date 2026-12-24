// Small seeded random and gradient noise helpers. No browser APIs, so the tests can use them.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent easing factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

export function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GX = new Float64Array(16);
const GY = new Float64Array(16);
for (let i = 0; i < 16; i++) {
  GX[i] = Math.cos((i / 16) * Math.PI * 2);
  GY[i] = Math.sin((i / 16) * Math.PI * 2);
}

export class Noise {
  constructor(seed) {
    const rnd = makeRandom(seed);
    const p = new Uint8Array(256).map((_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    this.p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
  }

  /** Gradient noise, roughly -1..1. */
  at(x, y) {
    const p = this.p;
    const xf = Math.floor(x);
    const yf = Math.floor(y);
    const X = xf & 255;
    const Y = yf & 255;
    const dx = x - xf;
    const dy = y - yf;
    const u = dx * dx * dx * (dx * (dx * 6 - 15) + 10);
    const v = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
    const a = p[p[X] + Y] & 15;
    const b = p[p[X + 1] + Y] & 15;
    const c = p[p[X] + Y + 1] & 15;
    const d = p[p[X + 1] + Y + 1] & 15;
    const n0 = GX[a] * dx + GY[a] * dy;
    const n1 = GX[b] * (dx - 1) + GY[b] * dy;
    const n2 = GX[c] * dx + GY[c] * (dy - 1);
    const n3 = GX[d] * (dx - 1) + GY[d] * (dy - 1);
    const lo = n0 + (n1 - n0) * u;
    const hi = n2 + (n3 - n2) * u;
    return (lo + (hi - lo) * v) * 1.5;
  }

  fbm(x, y, octaves = 4) {
    let sum = 0;
    let amp = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.at(x, y);
      x = x * 2.03 + 17.1;
      y = y * 2.03 - 9.7;
      amp *= 0.5;
    }
    return sum;
  }

  /** Sharp mountain ridges, 0..1. */
  ridged(x, y, octaves = 5) {
    let sum = 0;
    let amp = 0.5;
    let prev = 1;
    for (let i = 0; i < octaves; i++) {
      let n = 1 - Math.abs(this.at(x, y));
      n *= n;
      sum += n * amp * prev;
      prev = n;
      x = x * 2.07 + 31.3;
      y = y * 2.07 + 11.9;
      amp *= 0.5;
    }
    return sum;
  }
}
