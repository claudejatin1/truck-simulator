// Every texture in the game is painted here at start-up, so there are no image files to download.

import * as THREE from 'three';
import { makeRandom, clamp } from './noise.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function texture(c, { repeat = false, srgb = true, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

const cache = new Map();
const once = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

/** Tileable value noise as a Float32Array, 0..1. */
function tileNoise(size, cells, octaves, seed) {
  const out = new Float32Array(size * size);
  const rnd = makeRandom(seed);
  let amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    const n = cells << o;
    const grid = Float32Array.from({ length: n * n }, rnd);
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * n;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const v = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % n) * n;
      const r1 = ((y0 + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * n;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const u = tx * tx * (3 - 2 * tx);
        const a = x0 % n;
        const b = (x0 + 1) % n;
        const p = grid[r0 + a] + (grid[r0 + b] - grid[r0 + a]) * u;
        const q = grid[r1 + a] + (grid[r1 + b] - grid[r1 + a]) * u;
        out[y * size + x] += amp * (p + (q - p) * v);
      }
    }
    amp *= 0.5;
  }
  let lo = 1;
  let hi = 0;
  for (const v of out) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}

/** R: cracked rock, G: turf, B: soft clouds. Used by terrain and sky. `slopes` holds the rock relief. */
export const detailTexture = () =>
  once('detail', () => {
    const S = 512;
    const a = tileNoise(S, 5, 6, 3);
    const b = tileNoise(S, 9, 5, 9);
    const g = tileNoise(S, 48, 3, 21);
    const soft = tileNoise(S, 4, 6, 33);
    const data = new Uint8Array(S * S * 4);
    for (let i = 0; i < S * S; i++) {
      const crack = 1 - Math.abs(a[i] * 2 - 1);
      const crack2 = 1 - Math.abs(b[i] * 2 - 1);
      const rock = clamp(0.95 - crack ** 5 * 0.55 - crack2 ** 7 * 0.45 + (g[i] - 0.5) * 0.35, 0, 1);
      data[i * 4] = rock * 255;
      data[i * 4 + 1] = (g[i] * 0.75 + b[i] * 0.25) * 255;
      data[i * 4 + 2] = soft[i] * 255;
      data[i * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(data, S, S);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    const relief = new Uint8Array(S * S * 4);
    const at = (x, y) => data[(((y + S) % S) * S + ((x + S) % S)) * 4];
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        relief[i] = clamp(128 + (at(x - 1, y) - at(x + 1, y)) * 1.6, 0, 255);
        relief[i + 1] = clamp(128 + (at(x, y - 1) - at(x, y + 1)) * 1.6, 0, 255);
        relief[i + 3] = 255;
      }
    }
    const n = new THREE.DataTexture(relief, S, S);
    n.wrapS = n.wrapT = THREE.RepeatWrapping;
    n.magFilter = THREE.LinearFilter;
    n.minFilter = THREE.LinearMipmapLinearFilter;
    n.generateMipmaps = true;
    n.needsUpdate = true;
    t.userData.slopes = n;
    return t;
  });

function speckle(g, w, h, n, rnd, colors, size = 2) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[Math.floor(rnd() * colors.length)];
    const s = 0.6 + rnd() * size;
    g.fillRect(rnd() * w, rnd() * h, s, s);
  }
}

/** Road surface across the full width including shoulders. One tile covers 10 m of road. */
export const roadTexture = (kind) =>
  once(`road-${kind}`, () => {
    const W = 512;
    const H = 1024;
    const [c, g] = canvas(W, H);
    const rnd = makeRandom(kind.length * 71);
    const wrap = (draw) => {
      for (const o of [-H, 0, H]) {
        g.save();
        g.translate(0, o);
        draw();
        g.restore();
      }
    };
    const base = { asphalt: '#55534f', gravel: '#80725f', snow: '#d3d9df' }[kind];
    const dirt = { asphalt: '#6f624f', gravel: '#6d5f4c', snow: '#e8edf2' }[kind];
    g.fillStyle = base;
    g.fillRect(0, 0, W, H);
    const tones = {
      asphalt: ['#6b6964', '#48463f', '#5e5b56', '#3d3c39'],
      gravel: ['#a3927a', '#6a5d4b', '#8f7f69', '#54493b', '#b5a58d'],
      snow: ['#eef3f7', '#bcc6cf', '#dfe5ea', '#a9b2ba'],
    }[kind];
    speckle(g, W, H, kind === 'gravel' ? 26000 : 20000, rnd, tones, kind === 'gravel' ? 4 : 2);
    // Wheel tracks.
    for (const x of [0.33, 0.67]) {
      const gr = g.createLinearGradient((x - 0.1) * W, 0, (x + 0.1) * W, 0);
      const k = { asphalt: '30,28,26,.42', gravel: '60,48,34,.45', snow: '92,96,100,.62' }[kind];
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(0.5, `rgba(${k})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect((x - 0.1) * W, 0, W * 0.2, H);
    }
    if (kind === 'asphalt') {
      for (let i = 0; i < 9; i++) {
        const x = W * (0.2 + rnd() * 0.6);
        const y = rnd() * H;
        const w = 30 + rnd() * 80;
        const h = 40 + rnd() * 130;
        const tone = rnd() < 0.6 ? 'rgba(38,37,36,.3)' : 'rgba(112,106,96,.2)';
        wrap(() => {
          g.fillStyle = tone;
          g.fillRect(x - w / 2, y - h / 2, w, h);
          g.strokeStyle = 'rgba(24,22,20,.4)';
          g.lineWidth = 2;
          g.strokeRect(x - w / 2, y - h / 2, w, h);
        });
      }
      g.lineWidth = 1.6;
      g.strokeStyle = 'rgba(22,20,18,.75)';
      for (let i = 0; i < 26; i++) {
        let x = W * (0.12 + rnd() * 0.76);
        let y = rnd() * H;
        const pts = [[x, y]];
        for (let j = 0; j < 9; j++) pts.push([(x += (rnd() - 0.5) * 40), (y += rnd() * 26)]);
        wrap(() => {
          g.beginPath();
          pts.forEach((p, j) => (j ? g.lineTo(...p) : g.moveTo(...p)));
          g.stroke();
        });
      }
      // Worn edge lines.
      for (const x of [0.145, 0.855]) {
        for (let y = 0; y < H; y += 5) {
          if (rnd() < 0.3) continue;
          g.fillStyle = `rgba(226,220,204,${0.25 + rnd() * 0.45})`;
          g.fillRect(x * W - 4 + rnd() * 2, y, 7, 5);
        }
      }
    }
    // Broken edges spill into dirt.
    for (const sideSign of [0, 1]) {
      for (let y = 0; y < H; y += 4) {
        const w = W * (0.095 + 0.028 * Math.sin((y / H) * Math.PI * 6) + 0.018 * Math.sin((y / H) * Math.PI * 22) + rnd() * 0.012);
        g.fillStyle = dirt;
        g.fillRect(sideSign ? W - w : 0, y, w, 4);
      }
    }
    speckle(g, W * 0.12, H, 3500, rnd, tones, 4);
    g.save();
    g.translate(W * 0.88, 0);
    speckle(g, W * 0.12, H, 3500, rnd, tones, 4);
    g.restore();
    const t = texture(c, { repeat: true, aniso: 8 });
    return t;
  });

/** Conifer skirt: needles hang from the top edge with a ragged bottom. */
export const branchTexture = (snowy) =>
  once(`branch-${snowy}`, () => {
    const [c, g] = canvas(512, 256);
    const rnd = makeRandom(4);
    g.fillStyle = '#27402b';
    g.fillRect(0, 0, 512, 96);
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * 512;
      const lobe = 0.5 + 0.5 * Math.cos((x / 512) * Math.PI * 18);
      const max = 120 + lobe * 128;
      const y = rnd() * max * 0.92;
      const len = 18 + rnd() * 34;
      const f = y / 256;
      const v = 58 + f * 66 + rnd() * 40;
      g.strokeStyle = `rgb(${v * 0.55},${v},${v * 0.52})`;
      g.lineWidth = 1.5 + rnd() * 2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 16, Math.min(y + len, max));
      g.stroke();
    }
    if (snowy) {
      for (let i = 0; i < 900; i++) {
        const x = rnd() * 512;
        const lobe = 0.5 + 0.5 * Math.cos((x / 512) * Math.PI * 18);
        const y = 20 + rnd() * (90 + lobe * 100);
        g.globalCompositeOperation = 'source-atop';
        g.fillStyle = `rgba(236,243,250,${0.35 + rnd() * 0.5})`;
        g.beginPath();
        g.ellipse(x, y, 4 + rnd() * 12, 2 + rnd() * 5, 0, 0, 7);
        g.fill();
      }
    }
    return texture(c, { repeat: true });
  });

/** Whole conifer for distant cards. */
export const treeCardTexture = (snowy) =>
  once(`card-${snowy}`, () => {
    const [c, g] = canvas(128, 256);
    const rnd = makeRandom(8);
    g.fillStyle = '#3a2c1f';
    g.fillRect(60, 200, 8, 56);
    for (let y = 8; y < 236; y += 3) {
      const tier = (y % 34) / 34;
      const w = 4 + ((y / 236) * 0.72 + tier * 0.2) * 58;
      for (let i = 0; i < 9; i++) {
        const v = 46 + rnd() * 48 + tier * 26;
        g.strokeStyle = snowy && rnd() < 0.35 ? '#dde7ef' : `rgb(${v * 0.55},${v},${v * 0.52})`;
        g.lineWidth = 3;
        const x = 64 + (rnd() * 2 - 1) * w;
        g.beginPath();
        g.moveTo(64 + (x - 64) * 0.5, y - 4);
        g.lineTo(x, y + 4 + rnd() * 8);
        g.stroke();
      }
    }
    return texture(c);
  });

export const grassTexture = () =>
  once('grass', () => {
    const [c, g] = canvas(128, 128);
    const rnd = makeRandom(12);
    for (let i = 0; i < 46; i++) {
      const x = 64 + (rnd() - 0.5) * 36;
      const v = 84 + rnd() * 70;
      g.strokeStyle = `rgb(${v * 1.02},${v},${v * 0.6})`;
      g.lineWidth = 1.6 + rnd() * 1.6;
      g.beginPath();
      g.moveTo(x, 128);
      g.quadraticCurveTo(x + (rnd() - 0.5) * 20, 70, x + (rnd() - 0.5) * 124, 10 + rnd() * 84);
      g.stroke();
    }
    return texture(c);
  });

export const puffTexture = () =>
  once('puff', () => {
    const [c, g] = canvas(64, 64);
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(255,255,255,.95)');
    gr.addColorStop(0.45, 'rgba(255,255,255,.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    return texture(c);
  });

export const stoneTexture = () =>
  once('stone', () => {
    const [c, g] = canvas(256, 256);
    const rnd = makeRandom(41);
    g.fillStyle = '#5a554d';
    g.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 8; row++) {
      let x = row % 2 ? -20 : 0;
      while (x < 256) {
        const w = 28 + rnd() * 34;
        const v = 104 + rnd() * 56;
        g.fillStyle = `rgb(${v},${v * 0.96},${v * 0.88})`;
        g.fillRect(x + 1.5, row * 32 + 1.5, w - 3, 29);
        x += w;
      }
    }
    speckle(g, 256, 256, 5000, rnd, ['rgba(0,0,0,.18)', 'rgba(255,255,255,.12)'], 3);
    return texture(c, { repeat: true });
  });

const SIGNS = {
  left: (g) => bend(g, -1),
  right: (g) => bend(g, 1),
  steep: (g) => {
    g.beginPath();
    g.moveTo(66, 158);
    g.lineTo(190, 158);
    g.lineTo(190, 96);
    g.closePath();
    g.fill();
  },
  rocks: (g) => {
    g.beginPath();
    g.moveTo(74, 82);
    g.lineTo(74, 172);
    g.lineTo(130, 172);
    g.closePath();
    g.fill();
    for (const [x, y, r] of [[128, 104, 11], [152, 132, 9], [168, 164, 12]]) {
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fill();
    }
  },
  tunnel: (g) => {
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(84, 176);
    g.lineTo(84, 128);
    g.arc(128, 128, 44, Math.PI, 0);
    g.lineTo(172, 176);
    g.stroke();
  },
  bridge: (g) => {
    g.lineWidth = 13;
    for (const k of [-1, 1]) {
      g.beginPath();
      g.moveTo(128 + k * 48, 84);
      g.lineTo(128 + k * 24, 106);
      g.lineTo(128 + k * 24, 152);
      g.lineTo(128 + k * 48, 174);
      g.stroke();
    }
  },
};

function bend(g, k) {
  g.lineWidth = 17;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(128 - k * 30, 182);
  g.lineTo(128 - k * 30, 112);
  g.arc(128, 112, 30, k > 0 ? Math.PI : 0, k > 0 ? 0 : Math.PI, k < 0);
  g.lineTo(128 + k * 30, 138);
  g.stroke();
  g.beginPath();
  g.moveTo(128 + k * 30, 170);
  g.lineTo(128 + k * 30 - 24, 134);
  g.lineTo(128 + k * 30 + 24, 134);
  g.fill();
}

export const signTexture = (kind) =>
  once(`sign-${kind}`, () => {
    const [c, g] = canvas(256, 256);
    g.translate(128, 128);
    g.rotate(Math.PI / 4);
    g.fillStyle = '#16130e';
    g.fillRect(-88, -88, 176, 176);
    g.fillStyle = '#f3b417';
    g.fillRect(-80, -80, 160, 160);
    g.strokeStyle = '#16130e';
    g.lineWidth = 5;
    g.strokeRect(-71, -71, 142, 142);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = g.strokeStyle = '#16130e';
    SIGNS[kind](g);
    return texture(c);
  });

export const chevronTexture = () =>
  once('chevron', () => {
    const [c, g] = canvas(128, 128);
    g.fillStyle = '#16130e';
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#f3b417';
    g.lineWidth = 26;
    g.beginPath();
    g.moveTo(42, 14);
    g.lineTo(88, 64);
    g.lineTo(42, 114);
    g.stroke();
    return texture(c);
  });

/** Painted board: milestones, tunnel names, yard signs. Not cached because the text varies. */
export function boardTexture(lines, { bg = '#0d5c57', fg = '#fff4d6', w = 512, h = 128, border = true, font = 'Khand' } = {}) {
  const [c, g] = canvas(w, h);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  if (border) {
    g.strokeStyle = fg;
    g.lineWidth = 6;
    g.strokeRect(10, 10, w - 20, h - 20);
  }
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const size = (h * 0.72) / lines.length;
  lines.forEach((l, i) => {
    g.font = `700 ${size}px ${font}, sans-serif`;
    const fit = Math.min(1, (w - 50) / g.measureText(l).width);
    g.font = `700 ${size * fit}px ${font}, sans-serif`;
    g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size + size * 0.06);
  });
  return texture(c);
}

export const milestoneTexture = (km) => {
  const [c, g] = canvas(128, 160);
  g.fillStyle = '#f4efe0';
  g.fillRect(0, 0, 128, 160);
  g.fillStyle = '#e8a90f';
  g.fillRect(0, 0, 128, 60);
  g.fillStyle = '#1a1712';
  g.textAlign = 'center';
  g.font = '700 58px Khand, sans-serif';
  g.fillText(km, 64, 118);
  g.font = '600 28px Khand, sans-serif';
  g.fillText('km', 64, 146);
  return texture(c);
};

const petal = (g, x, y, r, n, color, core) => {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.save();
    g.translate(x, y);
    g.rotate((i / n) * Math.PI * 2);
    g.beginPath();
    g.ellipse(0, -r * 0.62, r * 0.26, r * 0.42, 0, 0, 7);
    g.fill();
    g.restore();
  }
  g.fillStyle = core;
  g.beginPath();
  g.arc(x, y, r * 0.28, 0, 7);
  g.fill();
};

/** Hand-painted hill truck panels. part: side, tail, crown */
export const truckArt = (part) =>
  once(`art-${part}`, () => {
    const W = part === 'tail' ? 512 : 1024;
    const H = part === 'crown' ? 192 : part === 'tail' ? 384 : 320;
    const [c, g] = canvas(W, H);
    const red = '#c4271b';
    const gold = '#f4b423';
    const teal = '#0e7f78';
    const cream = '#fff2d2';
    const pink = '#e4517c';
    g.fillStyle = red;
    g.fillRect(0, 0, W, H);
    const band = (y, h) => {
      g.fillStyle = gold;
      g.fillRect(0, y, W, h);
      const n = Math.round(W / 32);
      for (let i = 0; i < n; i++) {
        const x = ((i + 0.5) / n) * W;
        g.fillStyle = i % 2 ? teal : red;
        g.beginPath();
        g.moveTo(x - 13, y + h / 2);
        g.lineTo(x, y + 3);
        g.lineTo(x + 13, y + h / 2);
        g.lineTo(x, y + h - 3);
        g.fill();
        g.fillStyle = cream;
        g.beginPath();
        g.arc(x, y + h / 2, 3.5, 0, 7);
        g.fill();
      }
    };
    if (part === 'side') {
      band(0, 34);
      band(H - 34, 34);
      const n = 6;
      for (let i = 0; i < n; i++) {
        const x = (i * W) / n;
        const w = W / n;
        g.fillStyle = i % 2 ? teal : '#17456e';
        g.fillRect(x + 9, 44, w - 18, H - 88);
        g.strokeStyle = gold;
        g.lineWidth = 5;
        g.strokeRect(x + 15, 50, w - 30, H - 100);
        if (i % 2) petal(g, x + w / 2, H / 2, 66, 10, pink, gold);
        else mountain(g, x + 20, 55, w - 40, H - 110, cream);
        for (const [cx, cy] of [[24, 60], [w - 24, 60], [24, H - 60], [w - 24, H - 60]]) petal(g, x + cx, cy, 15, 6, gold, cream);
      }
    } else if (part === 'tail') {
      band(0, 30);
      band(H - 30, 30);
      g.fillStyle = teal;
      g.fillRect(16, 42, W - 32, H - 84);
      g.strokeStyle = gold;
      g.lineWidth = 7;
      g.strokeRect(24, 50, W - 48, H - 100);
      g.fillStyle = cream;
      g.textAlign = 'center';
      g.font = '700 92px Khand, sans-serif';
      g.fillText('HORN', 128, 168);
      g.fillText('PLEASE', W - 150, 168);
      g.fillStyle = gold;
      g.font = '700 118px Khand, sans-serif';
      g.fillText('OK', W / 2 + 6, 256);
      petal(g, 92, 262, 50, 10, pink, gold);
      petal(g, W - 92, 262, 50, 10, pink, gold);
      g.fillStyle = cream;
      g.font = '600 34px Khand, sans-serif';
      g.fillText('Slow drive, long life', W / 2, 316);
    } else {
      band(H - 36, 36);
      g.fillStyle = teal;
      g.fillRect(0, 0, W, H - 36);
      g.fillStyle = gold;
      g.textAlign = 'center';
      g.font = '700 120px Khand, sans-serif';
      g.fillText('MOUNTAIN KING', W / 2, 118);
      petal(g, 84, 78, 58, 10, pink, gold);
      petal(g, W - 84, 78, 58, 10, pink, gold);
    }
    // Sun and dust have been at it.
    const rnd = makeRandom(6);
    speckle(g, W, H, 2600, rnd, ['rgba(60,40,20,.22)', 'rgba(255,240,210,.14)'], 4);
    return texture(c);
  });

function mountain(g, x, y, w, h, cream) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = '#f0a23a';
  g.fillRect(x, y, w, h);
  g.fillStyle = '#d6352a';
  g.beginPath();
  g.arc(x + w * 0.68, y + h * 0.34, w * 0.16, 0, 7);
  g.fill();
  g.fillStyle = cream;
  g.beginPath();
  g.moveTo(x - 10, y + h * 0.8);
  g.lineTo(x + w * 0.36, y + h * 0.2);
  g.lineTo(x + w * 0.62, y + h * 0.56);
  g.lineTo(x + w * 0.8, y + h * 0.42);
  g.lineTo(x + w + 10, y + h * 0.8);
  g.fill();
  g.fillStyle = '#17456e';
  g.beginPath();
  g.moveTo(x, y + h * 0.56);
  g.lineTo(x + w * 0.3, y + h * 0.44);
  g.lineTo(x + w * 0.55, y + h * 0.7);
  g.lineTo(x + w, y + h * 0.58);
  g.lineTo(x + w, y + h);
  g.lineTo(x, y + h);
  g.fill();
  g.fillStyle = '#2e7d4a';
  g.fillRect(x, y + h * 0.78, w, h * 0.3);
  g.restore();
}

/** Plain company livery for the modern trucks. */
export const liveryTexture = (paint, accent, name) =>
  once(`livery-${name}`, () => {
    const [c, g] = canvas(1024, 320);
    g.fillStyle = paint;
    g.fillRect(0, 0, 1024, 320);
    g.fillStyle = 'rgba(0,0,0,.16)';
    for (let x = 0; x < 1024; x += 32) g.fillRect(x, 0, 5, 320);
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(0, 236);
    g.lineTo(270, 110);
    g.lineTo(360, 176);
    g.lineTo(470, 84);
    g.lineTo(720, 236);
    g.lineTo(1024, 236);
    g.lineTo(1024, 262);
    g.lineTo(0, 262);
    g.fill();
    g.textAlign = 'right';
    g.font = '700 96px Khand, sans-serif';
    g.fillText(name, 996, 206);
    speckle(g, 1024, 320, 2200, makeRandom(9), ['rgba(60,45,25,.2)', 'rgba(255,255,255,.1)'], 4);
    return texture(c);
  });
