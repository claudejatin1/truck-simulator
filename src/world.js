// Builds everything you see on a route: terrain tiles, road, bridges, tunnels,
// waterfalls, forest, barriers, signs and buildings.

import * as THREE from 'three';
import { TILE } from './terrain.js';
import { clamp, lerp, makeRandom, Noise } from './noise.js';
import { Builder, disposeTree, merge } from './geo.js';
import * as tex from './textures.js';

const UP = new THREE.Vector3(0, 1, 0);
const pause = () => new Promise((r) => setTimeout(r));

export class World {
  constructor(scene, terrain, quality) {
    this.scene = scene;
    this.terrain = terrain;
    this.road = terrain.road;
    this.route = terrain.route;
    this.quality = quality;
    this.group = new THREE.Group();
    this.uniforms = { uTime: { value: 0 }, uWet: { value: 0 }, uDetail: { value: tex.detailTexture() }, uSlopes: { value: tex.detailTexture().userData.slopes }, uSnow: { value: this.route.snowLine } };
    this.cells = [];
    this.p = {};
    this.lamps = [];
  }

  async build(progress) {
    const steps = [
      ['Raising mountains', () => this.buildTerrain(progress)],
      ['Laying the road', () => this.buildRoad()],
      ['Building bridges', () => this.buildBridges()],
      ['Blasting tunnels', () => this.buildTunnels()],
      ['Filling rivers', () => this.buildWater()],
      ['Planting forests', () => this.buildForest()],
      ['Placing barriers', () => this.buildRails()],
      ['Painting signs', () => this.buildSigns()],
      ['Opening the yards', () => this.buildYards()],
    ];
    for (let i = 0; i < steps.length; i++) {
      progress(0.35 + (i / steps.length) * 0.6, steps[i][0]);
      await pause();
      await steps[i][1]();
    }
    this.scene.add(this.group);
    this.group.updateMatrixWorld(true);
  }

  dispose() {
    this.scene.remove(this.group);
    disposeTree(this.group);
  }

  /** Orientation matrix on the road: +z along the road, +y up. */
  frame(s, d, lift = 0, pitch = true, out = new THREE.Matrix4()) {
    const p = this.road.point(s, d, this.p);
    const g = this.road.grade[Math.round(clamp(s, 0, this.road.n - 1))];
    const q = new THREE.Quaternion().setFromAxisAngle(UP, p.h);
    if (pitch) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.atan(g)));
    return out.compose(new THREE.Vector3(p.x, p.y + lift, p.z), q, new THREE.Vector3(1, 1, 1));
  }

  // ---------------------------------------------------------------- terrain

  terrainMaterial() {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const u = this.uniforms;
    const dry = this.route.surface === 'gravel' ? 0.75 : this.route.surface === 'snow' ? 0.9 : 0.15;
    const bump = this.quality.bump;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u, { uDry: { value: dry } });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = position; vWN = normal;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWP; varying vec3 vWN;
          uniform sampler2D uDetail, uSlopes; uniform float uSnow; uniform float uWet; uniform float uDry;`,
        )
        .replace(
          '#include <color_fragment>',
          `vec3 wn = normalize(vWN);
          vec3 bw = pow(abs(wn), vec3(4.0)); bw /= bw.x + bw.y + bw.z;
          float far = smoothstep(120.0, 700.0, vFogDepth);
          float sc = mix(0.085, 0.012, smoothstep(300.0, 900.0, vFogDepth));
          float rock = texture2D(uDetail, vWP.zy * sc).r * bw.x + texture2D(uDetail, vWP.xy * sc).r * bw.z + texture2D(uDetail, vWP.xz * sc).r * bw.y;
          vec3 mac = texture2D(uDetail, vWP.xz * 0.0045).rgb;
          float turf = texture2D(uDetail, vWP.xz * 0.16).g;
          ${bump ? 'float fine = smoothstep(90.0, 15.0, vFogDepth); if (fine > 0.0) rock = mix(rock, texture2D(uDetail, vWP.zy * 0.41).r * bw.x + texture2D(uDetail, vWP.xy * 0.41).r * bw.z + rock * bw.y, 0.42 * fine);' : ''}
          float steep = 1.0 - wn.y;
          float strata = 0.5 + 0.5 * sin(vWP.y * 0.55 + mac.b * 9.0 + rock * 2.0);
          vec3 rockC = mix(vec3(0.075, 0.064, 0.056), vec3(0.35, 0.30, 0.25), rock * 0.8 + mac.b * 0.2);
          rockC *= mix(vec3(0.80, 0.80, 0.84), vec3(1.10, 1.0, 0.88), mix(strata, 0.5, far));
          vec3 grass = mix(vec3(0.045, 0.085, 0.020), vec3(0.17, 0.185, 0.050), mac.b);
          vec3 scree = mix(vec3(0.20, 0.165, 0.12), vec3(0.33, 0.285, 0.22), turf);
          float high = smoothstep(uSnow - 520.0, uSnow - 60.0, vWP.y + mac.b * 160.0);
          grass = mix(grass, scree, clamp(max(high, uDry) + (mac.b - 0.5) * 0.7, 0.0, 1.0)) * (0.55 + 0.9 * turf);
          float rk = smoothstep(0.24, 0.46, steep + (rock - 0.55) * 0.30 + (mac.b - 0.5) * 0.2);
          vec3 alb = mix(grass, rockC, rk);
          float sn = smoothstep(uSnow - 50.0, uSnow + 110.0, vWP.y + (mac.b - 0.5) * 260.0) * (1.0 - smoothstep(0.30, 0.60, steep + (0.5 - rock) * 0.35));
          alb = mix(alb, vec3(0.80, 0.85, 0.92) * (0.88 + 0.16 * turf), sn);
          alb *= 1.0 - uWet * 0.38 * (1.0 - sn);
          diffuseColor.rgb = alb;`,
        );
      if (bump) {
        s.fragmentShader = s.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `vec2 sx = texture2D(uSlopes, vWP.zy * sc).rg - 0.502;
          vec2 sz = texture2D(uSlopes, vWP.xy * sc).rg - 0.502;
          vec2 sy = texture2D(uSlopes, vWP.xz * sc).rg - 0.502;
          vec3 bump = vec3(0.0, sx.y, sx.x) * bw.x + vec3(sz.x, sz.y, 0.0) * bw.z + vec3(sy.x, 0.0, sy.y) * bw.y;
          normal = normalize(normal + mat3(viewMatrix) * bump * (0.5 + 1.7 * rk) * (1.0 - sn * 0.75) * (1.0 - far * 0.4));`,
        );
      }
    };
    return m;
  }

  async buildTerrain(progress) {
    const w = TILE + 1;
    const pad = TILE + 3;
    const index = [];
    for (let j = 0; j < TILE; j++) {
      for (let i = 0; i < TILE; i++) {
        const a = j * w + i;
        index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    }
    // Skirts hide the cracks between tiles of different detail.
    const ring = [];
    for (let i = 0; i < TILE; i++) ring.push(i);
    for (let i = 0; i < TILE; i++) ring.push(i * w + TILE);
    for (let i = TILE; i > 0; i--) ring.push(TILE * w + i);
    for (let i = TILE; i > 0; i--) ring.push(i * w);
    const base = w * w;
    ring.forEach((v, i) => {
      const n = (i + 1) % ring.length;
      index.push(v, ring[n], base + i, ring[n], base + n, base + i);
    });
    const shared = new THREE.BufferAttribute(new Uint16Array(index), 1);
    const material = this.terrainMaterial();
    const tunnels = this.road.spans.filter((s) => s.value === 2);
    const loc = {};

    let done = 0;
    for (const leaf of this.terrain.leaves) {
      if (!leaf.h) this.terrain.fill(leaf);
      const cell = leaf.size / TILE;
      const count = base + ring.length;
      const pos = new Float32Array(count * 3);
      const nor = new Float32Array(count * 3);
      const h = leaf.h;
      for (let j = 0; j < w; j++) {
        for (let i = 0; i < w; i++) {
          const v = (j * w + i) * 3;
          const k = (j + 1) * pad + i + 1;
          pos[v] = leaf.x + i * cell;
          pos[v + 1] = h[k];
          pos[v + 2] = leaf.z + j * cell;
          const nx = h[k - 1] - h[k + 1];
          const nz = h[k - pad] - h[k + pad];
          const l = Math.hypot(nx, 2 * cell, nz);
          nor[v] = nx / l;
          nor[v + 1] = (2 * cell) / l;
          nor[v + 2] = nz / l;
        }
      }
      ring.forEach((v, i) => {
        const o = (base + i) * 3;
        for (let c = 0; c < 3; c++) {
          pos[o + c] = pos[v * 3 + c];
          nor[o + c] = nor[v * 3 + c];
        }
        pos[o + 1] -= cell * 1.6 + 1;
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(shared);

      // Open the hillside where a tunnel mouth goes in.
      const near = tunnels.filter((t) =>
        [t.from, t.to].some((e) => this.road.x[e] > leaf.x - 12 && this.road.x[e] < leaf.x + leaf.size + 12 && this.road.z[e] > leaf.z - 12 && this.road.z[e] < leaf.z + leaf.size + 12),
      );
      if (near.length) {
        const keep = [];
        for (let q = 0; q < index.length; q += 3) {
          const t = [index[q], index[q + 1], index[q + 2]];
          const ys = t.map((v) => pos[v * 3 + 1]);
          let cut = false;
          if (Math.max(...ys) - Math.min(...ys) > 2.5) {
            for (const v of t) {
              if (this.road.locate(pos[v * 3], pos[v * 3 + 2], ys[0], loc) && Math.abs(loc.d) < loc.hw + 2.4) {
                for (const n of near) if (Math.abs(loc.s - n.from) < 4 || Math.abs(loc.s - n.to) < 4) cut = true;
              }
            }
          }
          if (!cut) keep.push(...t);
        }
        g.setIndex(new THREE.BufferAttribute(new Uint16Array(keep), 1));
      }
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = leaf.size <= 192;
      mesh.castShadow = leaf.size <= 96;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      if (++done % 24 === 0) {
        progress(0.05 + (done / this.terrain.leaves.length) * 0.32, 'Raising mountains');
        await pause();
      }
    }
  }

  // ------------------------------------------------------------------- road

  buildRoad() {
    const road = this.road;
    const kind = this.route.surface;
    const map = tex.roadTexture(kind);
    const m = new THREE.MeshStandardMaterial({ map, roughness: 0.95, metalness: 0, envMapIntensity: 0.5 });
    if (this.quality.bump) {
      m.bumpMap = map;
      m.bumpScale = kind === 'asphalt' ? 1.2 : 2.5;
    }
    this.roadMaterial = m;
    const rnd = new Noise(this.route.seed + 9);
    const loc = {};
    const cols = [-1.3, -0.85, 0, 0.5, 1, 1.5, 2, 2.85, 3.3]; // in steps of half width, shoulders beyond 0 and 2
    // A twin road: two walls with straight sides and an open gap between them.
    const twin = this.route.twin;
    const emitTwin = (from, to) => {
      const pos = [];
      const uv = [];
      const idx = [];
      const n = 8;
      for (let r = 0; r <= to - from; r++) {
        const i = from + r;
        const deck = road.kind[i] === 1;
        const [hw, gap] = [road.hw[i], road.gap[i]];
        const depth = deck ? 0.2 : road.bench[i] + 0.5;
        const lean = deck ? 0 : 0.06;
        const cut = Math.max(0, gap - lean);
        const across = [[-hw - lean, depth], [-hw, 0], [-gap, 0], [-cut, depth], [cut, depth], [gap, 0], [hw, 0], [hw + lean, depth]];
        for (const [d, drop] of across) {
          const p = road.point(i, d, this.p);
          Object.assign(loc, { s: i, d: clamp(d, -hw, hw), i, hw, y: p.y + road.bank[i] * d, bank: road.bank[i] });
          pos.push(p.x, road.surface(loc) - drop, p.z);
          uv.push(0.5 + d * 0.22 + Math.sign(d) * drop * 0.22, i / 10);
        }
        if (!r) continue;
        for (let c = 0; c < n - 1; c++) {
          if (c === 3) continue;
          const a = (r - 1) * n + c;
          idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
        }
      }
      return { pos, uv, idx };
    };
    const step = 1;
    const chunk = 64;
    const emit = (from, to) => {
      const rows = Math.floor((to - from) / step) + 1;
      const { pos, uv, idx } = twin ? emitTwin(from, to) : { pos: [], uv: [], idx: [] };
      for (let r = 0; r < rows && !twin; r++) {
        const s = Math.min(from + r * step, road.n - 1);
        const i = Math.round(s);
        const hw = road.hw[i];
        const deck = road.kind[i] === 1;
        for (let c = 0; c < cols.length; c++) {
          const k = cols[c];
          let d;
          let drop = 0;
          const sign = c < 4 ? -1 : 1;
          if (k < 0 || k > 2) {
            const e = k < 0 ? -k : k - 2;
            const inner = e < 1;
            const jag = rnd.at(s * 0.7, sign * 5) * 0.08;
            d = sign * (hw + road.shoulder + (inner ? 0 : 0.35) + jag);
            drop = inner ? 0.02 : 0.95;
            if (deck) {
              d = sign * hw;
              drop = inner ? 0 : 0.2;
            }
          } else d = (k - 1) * hw;
          const p = road.point(s, d, this.p);
          Object.assign(loc, { s, d: clamp(d, -hw, hw), i, hw, y: p.y + road.bank[i] * d, bank: road.bank[i] });
          pos.push(p.x, road.surface(loc) - drop, p.z);
          uv.push(0.5 + (d / (hw + road.shoulder + 0.25)) * 0.5, s / 10);
        }
        if (r) {
          const n = cols.length;
          for (let c = 0; c < n - 1; c++) {
            const a = (r - 1) * n + c;
            idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    };
    for (let s = 0; s < road.n - 1; s += chunk) emit(s, Math.min(s + chunk, road.n - 1));

    // Round ends of the two yards.
    for (const [s, turn] of [[0, Math.PI], [road.n - 1, 0]]) {
      const p = road.point(s, 0, {});
      const g = new THREE.CircleGeometry(road.hw[s] + 0.9, 20, 0, Math.PI);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 1.7);
      g.rotateX(-Math.PI / 2);
      // The half disc now opens towards -z.
      g.rotateY(p.h + Math.PI + turn);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(p.x, p.y - 0.01, p.z);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  buildBridges() {
    const road = this.road;
    const rails = this.route.bridgeRails;
    for (const sp of road.spans) {
      if (sp.value !== 1) continue;
      const a = road.point(sp.from - 1, 0, {});
      const b = road.point(sp.to + 1, 0, {});
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const hw = road.hw[(sp.from + sp.to) >> 1] + 0.1;
      const curb = hw + road.edge[(sp.from + sp.to) >> 1] - 0.01;
      const steel = new THREE.MeshStandardMaterial({ color: rails ? 0x7c3024 : 0x5b5d58, roughness: 0.72, metalness: 0.35 });
      const stone = new THREE.MeshStandardMaterial({ map: tex.stoneTexture(), roughness: 1 });
      const wood = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 });
      const B = new Builder();
      B.box(steel, 0.35, 0.95, len, hw - 0.5, -0.72, 0);
      B.box(steel, 0.35, 0.95, len, -hw + 0.5, -0.72, 0);
      B.box(steel, 0.3, 0.7, len, 0, -0.62, 0);
      if (this.route.twin) {
        // Two running boards with nothing between them.
        for (const k of [-1, 1]) B.box(wood, this.route.width, 0.2, len, k * (hw - 0.1 - this.route.width / 2), -0.14, 0);
      } else B.box(wood, curb * 2 - 0.18, 0.2, len, 0, -0.14, 0);
      const n = Math.round(len / 3.6);
      for (let i = 0; i <= n; i++) {
        const z = -len / 2 + (i * len) / n;
        B.box(steel, hw * 2 + 0.7, 0.32, 0.22, 0, -0.38, z);
        for (const k of [-1, 1]) {
          const x = k * curb;
          if (rails) {
            B.box(steel, 0.16, 2.9, 0.2, x, 1.2, z);
            if (i < n) {
              const cell = len / n;
              const t = Math.atan2(cell, 2.4);
              B.box(steel, 0.09, Math.hypot(cell, 2.4), 0.12, x, 1.35, z + cell / 2, i % 2 ? t : -t);
            }
          } else {
            B.box(wood, 0.16, 0.62, 0.16, x, 0.16, z);
          }
        }
      }
      for (const k of [-1, 1]) {
        const x = k * curb;
        if (rails) {
          B.box(steel, 0.22, 0.24, len, x, 2.6, 0);
          B.box(steel, 0.12, 0.3, len, x, 0.75, 0);
        } else B.box(wood, 0.2, 0.18, len, x, 0.1, 0);
      }
      for (const z of [-len / 2 - 0.6, len / 2 + 0.6]) B.box(stone, hw * 2 + 1.6, 9, 2.6, 0, -4.75, z);
      const g = B.build();
      const mid = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      const q = new THREE.Quaternion().setFromAxisAngle(UP, a.h).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.asin((b.y - a.y) / len)));
      g.position.copy(mid);
      g.quaternion.copy(q);
      this.group.add(g);
    }
  }

  buildTunnels() {
    const road = this.road;
    let no = 1;
    for (const sp of road.spans) {
      if (sp.value !== 2) continue;
      const hw = road.hw[(sp.from + sp.to) >> 1] + 0.75;
      const wall = 3.1;
      const arch = [];
      arch.push([-hw, -0.6], [-hw, wall]);
      for (let i = 1; i < 10; i++) {
        const t = Math.PI - (i / 10) * Math.PI;
        arch.push([Math.cos(t) * hw, wall + Math.sin(t) * 2.9]);
      }
      arch.push([hw, wall], [hw, -0.6]);

      const pos = [];
      const uv = [];
      const idx = [];
      const from = sp.from - 2.2;
      const to = sp.to + 2.2;
      const rows = Math.ceil((to - from) / 2);
      for (let r = 0; r <= rows; r++) {
        const s = from + ((to - from) * r) / rows;
        let run = 0;
        arch.forEach(([d, y], c) => {
          const p = road.point(s, d, this.p);
          if (c) run += Math.hypot(d - arch[c - 1][0], y - arch[c - 1][1]);
          pos.push(p.x, road.point(s, 0, {}).y + y, p.z);
          uv.push(run / 4, s / 4);
          if (r && c) {
            const n = arch.length;
            const a = (r - 1) * n + c - 1;
            idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
          }
        });
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const lining = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex.stoneTexture(), color: 0x9a948c, roughness: 1, side: THREE.DoubleSide, envMapIntensity: 0.12 }));
      lining.castShadow = true;
      this.group.add(lining);

      // Portals.
      const stone = new THREE.MeshStandardMaterial({ map: tex.stoneTexture(), roughness: 1, color: 0xd9d2c4 });
      const face = new THREE.Shape();
      const W = hw + 5.2;
      face.moveTo(-W, -4);
      face.lineTo(-hw, -4);
      arch.forEach(([d, y]) => face.lineTo(d, y));
      face.lineTo(hw, -4);
      face.lineTo(W, -4);
      face.lineTo(W, 8.4);
      face.lineTo(hw * 0.6, 10.6);
      face.lineTo(-hw * 0.6, 10.6);
      face.lineTo(-W, 8.4);
      const geo = new THREE.ExtrudeGeometry(face, { depth: 5, bevelEnabled: false });
      const u = geo.attributes.uv;
      for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) / 4, u.getY(i) / 4);
      const name = `Tunnel ${no++}, ${sp.to - sp.from + 1} m`;
      const board = new THREE.MeshStandardMaterial({ map: tex.boardTexture([name]), roughness: 0.8 });
      board.userData.own = true;
      for (const end of [0, 1]) {
        const s = end ? to + 0.6 : from - 0.6;
        const p = road.point(s, 0, {});
        const portal = new THREE.Group();
        const mesh = new THREE.Mesh(geo, stone);
        mesh.castShadow = mesh.receiveShadow = true;
        portal.add(mesh);
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), board);
        sign.position.set(0, 8.1, -0.06);
        sign.rotation.y = Math.PI;
        portal.add(sign);
        portal.position.set(p.x, p.y, p.z);
        portal.rotation.y = p.h + (end ? Math.PI : 0);
        this.group.add(portal);
      }

      // Lamps along the crown.
      const lampMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
      const L = new Builder();
      for (let s = sp.from + 4; s < sp.to; s += 9) {
        const p = road.point(s, 0, {});
        L.box(lampMat, 0.35, 0.12, 1.3, p.x, p.y + wall + 2.72, p.z, 0, p.h);
        this.lamps.push(new THREE.Vector3(p.x, p.y + wall + 2.3, p.z));
      }
      this.group.add(L.build({ cast: false, receive: false }));
    }
  }

  buildWater() {
    const T = this.terrain;
    const u = this.uniforms;
    const river = new THREE.MeshStandardMaterial({ color: 0x2f7f86, roughness: 0.22, metalness: 0.1 });
    river.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position.xz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vW; uniform sampler2D uDetail; uniform float uTime;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float wv = texture2D(uDetail, vW * 0.012 + uTime * 0.006).b + texture2D(uDetail, vW * 0.021 - uTime * 0.009).b;
          diffuseColor.rgb = mix(vec3(0.035, 0.18, 0.19), vec3(0.32, 0.56, 0.54), smoothstep(0.8, 1.45, wv));`,
        );
    };
    const plane = new THREE.PlaneGeometry(6100, 6100);
    plane.rotateX(-Math.PI / 2);
    plane.translate(T.cx, T.waterY, T.cz);
    this.group.add(new THREE.Mesh(plane, river));

    // Streams that fall from the head of each gorge, pass under the bridge and run on down.
    const fall = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide, depthWrite: false });
    fall.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aSteep; varying vec2 vU; varying float vSt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvU = uv; vSt = aSteep;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vU; varying float vSt; uniform sampler2D uDetail; uniform float uTime;')
        .replace(
          '#include <color_fragment>',
          `float sp = mix(0.16, 0.42, vSt);
          float n1 = texture2D(uDetail, vec2(vU.x * 0.3, vU.y * 0.012 - uTime * sp * 0.4)).g;
          float n2 = texture2D(uDetail, vec2(vU.x * 0.12 + 0.3, vU.y * 0.03 - uTime * sp * 0.7)).g;
          float foam = smoothstep(0.42, 0.85, n1 * 0.6 + n2 * 0.4 + vSt * 0.12);
          float edge = smoothstep(0.0, 0.34, vU.x + (n2 - 0.5) * 0.3) * smoothstep(1.0, 0.66, vU.x - (n1 - 0.5) * 0.3);
          diffuseColor.rgb = mix(vec3(0.16, 0.42, 0.44), vec3(0.82, 0.88, 0.92), foam);
          diffuseColor.a = clamp(edge * (0.4 + foam * 0.6), 0.0, 1.0);`,
        );
    };
    this.falls = [];
    for (const g of T.gorges) {
      // The stream belongs to this gorge only: it starts below any road higher up and
      // disappears into a culvert before the next road down.
      const crosses = (k) => {
        const l = {};
        const x = g.x + g.ux * k;
        const z = g.z + g.uz * k;
        return this.road.locate(x, z, T.sample(x, z), l) && Math.abs(l.s - g.s) > g.half + 12 && Math.abs(l.d) < l.hw + 4;
      };
      let top = 40;
      let end = -170;
      for (let k = 14; k <= 40; k++) if (crosses(k)) top = Math.min(top, k - 1);
      for (let k = -10; k >= -170; k--) if (crosses(k)) end = Math.max(end, k + 1);
      const pts = [];
      for (let k = top; k > end; k -= k > 14 && k < 34 ? 0.8 : 2.5) {
        const x = g.x + g.ux * k;
        const z = g.z + g.uz * k;
        pts.push([x, T.sample(x, z), z, k]);
      }
      const pos = [];
      const uv = [];
      const st = [];
      const idx = [];
      let run = 0;
      pts.forEach((p, i) => {
        const q = pts[Math.max(0, i - 1)];
        const flat = Math.hypot(p[0] - q[0], p[2] - q[2]);
        const drop = q[1] - p[1];
        if (i) run += Math.hypot(flat, drop);
        const steep = clamp(drop / (flat + 0.01) / 2.4, 0, 1);
        const w = 2.1 + (1 - steep) * 0.9;
        const out = steep * 0.8; // stand clear of the rock face
        for (const k of [-1, 1]) {
          pos.push(p[0] + g.fx * w * k - g.ux * out, p[1] + 0.35, p[2] + g.fz * w * k - g.uz * out);
          uv.push(k < 0 ? 0 : 1, run);
          st.push(steep);
        }
        if (i) {
          const a = (i - 1) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('aSteep', new THREE.Float32BufferAttribute(st, 1));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, fall);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      const bx = g.x + g.ux * 18;
      const bz = g.z + g.uz * 18;
      this.falls.push(new THREE.Vector3(bx, T.sample(bx, bz) + 1, bz));
    }
  }

  // ----------------------------------------------------------------- forest

  buildForest() {
    const T = this.terrain;
    const road = this.road;
    const rnd = makeRandom(this.route.seed + 3);
    const noise = new Noise(this.route.seed + 4);
    const snowy = this.route.surface === 'snow';
    const line = this.route.snowLine;
    const trees = new Map();
    const shrubs = new Map();
    const rocks = new Map();
    const SIZE = 96;
    const put = (map, x, z, item) => {
      const key = `${Math.floor(x / SIZE)},${Math.floor(z / SIZE)}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    };
    const loc = {};
    const room = this.route.wall ? 1.9 : 0.65; // trucks are wider than the thin roads, so keep rocks out of their way
    const clear = (x, z, y, gap) => {
      if (T.gorges.some((g) => Math.abs((x - g.x) * g.fx + (z - g.z) * g.fz) < g.half * 0.6 && Math.abs((x - g.x) * g.ux + (z - g.z) * g.uz) < 90)) return false;
      return !road.locate(x, z, y, loc) || Math.abs(loc.d) > Math.max(loc.hw, room) + gap;
    };
    const budget = this.quality.trees * this.route.trees;
    for (const leaf of T.leaves) {
      if (leaf.size > 384) continue;
      const area = leaf.size * leaf.size;
      const density = leaf.size <= 96 ? 0.0095 : leaf.size <= 192 ? 0.0045 : 0.0011;
      const n = Math.floor(area * density * budget + rnd());
      for (let i = 0; i < n; i++) {
        const x = leaf.x + rnd() * leaf.size;
        const z = leaf.z + rnd() * leaf.size;
        const y = T.sample(x, z);
        if (y < T.waterY + 2 || y > line + rnd() * 80 - 30) continue;
        if (noise.fbm(x * 0.012, z * 0.012, 2) < -0.12 + rnd() * 0.12) continue;
        const e = 1.5;
        if (Math.hypot(T.sample(x + e, z) - y, T.sample(x, z + e) - y) / e > 1.15) continue;
        if (!clear(x, z, y, 3.4)) continue;
        put(trees, x, z, [x, y - 0.35, z, 0.65 + rnd() * 0.85, rnd() * 6.3, rnd()]);
      }
    }
    // Boulders and tufts hug the road so there is always something near the wheels.
    for (let s = 6; s < road.n - 6; s += 1.5) {
      const i = Math.round(s);
      if (road.kind[i]) continue;
      for (const k of [-1, 1]) {
        if (rnd() < 0.5) {
          const p = road.point(s, k * (Math.max(road.hw[i], room) + 1 + rnd() * 4), {});
          const y = T.sample(p.x, p.z);
          if (clear(p.x, p.z, y, 0.9) && Math.abs(y - p.y) < 6) {
            if (rnd() < 0.36) put(rocks, p.x, p.z, [p.x, y - 0.06, p.z, 0.18 + rnd() ** 3 * 1.2, rnd() * 6.3, rnd()]);
            else if (!snowy) put(shrubs, p.x, p.z, [p.x, y - 0.08, p.z, 0.4 + rnd() * 0.6, rnd() * 6.3, rnd()]);
          }
        }
      }
    }

    const near = pineGeometry();
    const nearMat = new THREE.MeshLambertMaterial({ map: tex.branchTexture(snowy), alphaTest: 0.45, side: THREE.DoubleSide });
    const farGeo = cardGeometry(2, 5.4, 11.5);
    const farMat = new THREE.MeshLambertMaterial({ map: tex.treeCardTexture(snowy), alphaTest: 0.4, side: THREE.DoubleSide });
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    const fill = (geo, mat, list, tint, shadow) => {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((t, i) => {
        q.setFromAxisAngle(UP, t[4]);
        m.compose(new THREE.Vector3(t[0], t[1], t[2]), q, new THREE.Vector3(t[3], t[3] * (0.9 + t[5] * 0.3), t[3]));
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, tint(c, t));
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = shadow;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      return mesh;
    };
    const treeTint = (col, t) => col.setHSL(0.22 + t[5] * 0.1, 0.18, 0.62 + t[5] * 0.3);
    for (const list of trees.values()) {
      const a = fill(near, nearMat, list, treeTint, true);
      const b = fill(farGeo, farMat, list, treeTint, false);
      this.cells.push({ center: a.boundingSphere.center, near: a, far: b, limit: this.quality.treeNear });
    }
    const grass = new THREE.MeshLambertMaterial({ map: tex.grassTexture(), alphaTest: 0.4, side: THREE.DoubleSide });
    for (const list of shrubs.values()) {
      const a = fill(cardShared(), grass, list, (col, t) => col.setHSL(0.17 + t[5] * 0.08, 0.3, 0.55 + t[5] * 0.25), false);
      this.cells.push({ center: a.boundingSphere.center, near: a, limit: 170 });
    }
    const rockMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
    const boulder = boulderGeometry();
    for (const list of rocks.values()) {
      const a = fill(boulder, rockMat, list, (col, t) => col.setHSL(0.09, 0.14, snowy ? 0.55 + t[5] * 0.2 : 0.36 + t[5] * 0.16, THREE.SRGBColorSpace), true);
      this.cells.push({ center: a.boundingSphere.center, near: a, limit: 260 });
    }
  }

  // ------------------------------------------------------------------ rails

  buildRails() {
    const road = this.road;
    this.buildEdgeMarkers();
    const items = [];
    for (let i = 0; i < road.n - 2; i += 2) {
      if (road.kind[i] || !road.rail[i]) continue;
      for (const [bit, k] of [[1, 1], [2, -1]]) if (road.rail[i] & bit) items.push({ i, k });
    }
    this.railIndex = new Map();
    if (!items.length) return;
    const steel = new THREE.MeshStandardMaterial({ color: 0xaeb2b3, roughness: 0.5, metalness: 0.6 });
    const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const beam = merge([
      new THREE.BoxGeometry(0.05, 0.13, 2.06).toNonIndexed().translate(0, 0.72, 0),
      new THREE.BoxGeometry(0.05, 0.13, 2.06).toNonIndexed().translate(0, 0.52, 0),
      new THREE.BoxGeometry(0.03, 0.1, 2.06).toNonIndexed().translate(0.03, 0.62, 0),
    ]);
    const post = new THREE.BoxGeometry(0.17, 1.15, 0.17).translate(0, 0.3, 0);
    // Split along the road so that off-screen rails are skipped.
    const groups = new Map();
    for (const it of items) {
      const key = Math.floor(it.i / 90);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    const c = new THREE.Color();
    for (const list of groups.values()) {
      const a = new THREE.InstancedMesh(beam, steel, list.length);
      const b = new THREE.InstancedMesh(post, paint, list.length);
      list.forEach((it, n) => {
        const d = it.k * (road.hw[it.i] + 0.36);
        a.setMatrixAt(n, this.frame(it.i + 1, d));
        b.setMatrixAt(n, this.frame(it.i, d + it.k * 0.12, 0, false));
        b.setColorAt(n, c.set(it.i % 4 ? 0xf0ede2 : 0x1c1b19));
        this.railIndex.set(it.i, [...(this.railIndex.get(it.i) || []), { a, b, n }]);
      });
      for (const mesh of [a, b]) {
        mesh.computeBoundingSphere();
        mesh.castShadow = true;
        this.group.add(mesh);
      }
    }
    this.railMatrices = [...this.railIndex.values()].flat().map((r) => {
      const ma = new THREE.Matrix4();
      const mb = new THREE.Matrix4();
      r.a.getMatrixAt(r.n, ma);
      r.b.getMatrixAt(r.n, mb);
      return { ...r, ma, mb };
    });
  }

  /** Painted stones, or tall poles in snow, show where an open edge is. They stop nothing. */
  buildEdgeMarkers() {
    const road = this.road;
    const snow = this.route.surface === 'snow';
    const spots = [];
    for (let i = 44; i < road.n - 50; i += snow ? 9 : 6) {
      if (road.kind[i] || road.rail[i] || this.route.twin) continue;
      spots.push([i, -road.side[i]]);
      if (road.ridge[i] > 0.5) spots.push([i, road.side[i]]);
    }
    const geo = snow ? new THREE.CylinderGeometry(0.035, 0.045, 1.7, 6).translate(0, 0.6, 0) : new THREE.BoxGeometry(0.24, 0.42, 0.34).translate(0, 0.02, 0);
    // Where the tyres run over the edge itself, the stones are flat.
    if (this.route.width < 2.2) geo.scale(0.8, 0.12, 2).translate(0, 0.01, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.95 }), spots.length);
    const c = new THREE.Color();
    spots.forEach(([i, side], n) => {
      mesh.setMatrixAt(n, this.frame(i, side * (road.hw[i] + road.shoulder * 0.72), 0, false));
      mesh.setColorAt(n, c.set(snow ? 0xe2571e : n % 2 ? 0xe8e3d4 : 0xb8301f));
    });
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    this.group.add(mesh);
  }

  breakRail(from, to) {
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = from - 1; i <= to; i++) {
      for (const r of this.railIndex.get(i) || []) {
        r.a.setMatrixAt(r.n, zero);
        r.b.setMatrixAt(r.n, zero);
        r.a.instanceMatrix.needsUpdate = r.b.instanceMatrix.needsUpdate = true;
      }
    }
  }

  repairRails() {
    for (const r of this.railMatrices || []) {
      r.a.setMatrixAt(r.n, r.ma);
      r.b.setMatrixAt(r.n, r.mb);
      r.a.instanceMatrix.needsUpdate = r.b.instanceMatrix.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------ signs

  buildSigns() {
    const road = this.road;
    const metal = new THREE.MeshStandardMaterial({ color: 0x8b8d8c, roughness: 0.6, metalness: 0.5 });
    const mats = {};
    const B = new Builder();
    const put = (s, sideSign, kind) => {
      const i = Math.round(clamp(s, 4, road.n - 5));
      if (road.kind[i] || road.ridge[i] > 0.2) return;
      const d = sideSign * Math.max(road.hw[i] + 0.95, 1.6);
      const p = road.point(i, d, {});
      mats[kind] ??= new THREE.MeshStandardMaterial({ map: tex.signTexture(kind), alphaTest: 0.5, roughness: 0.6 });
      B.box(metal, 0.07, 2.9, 0.07, p.x, p.y + 0.9, p.z, 0, p.h);
      const f = 0.05;
      B.add(new THREE.PlaneGeometry(1.15, 1.15), mats[kind], p.x - Math.sin(p.h) * f, p.y + 2.1, p.z - Math.cos(p.h) * f, 0, p.h + Math.PI);
    };
    const wallSide = (s) => road.side[Math.round(clamp(s, 0, road.n - 1))];
    for (const h of road.hairpins) {
      put(h.from - 24, wallSide(h.from - 24), h.value > 0 ? 'left' : 'right');
      // Chevron boards around the outside of the bend.
      mats.chev ??= new THREE.MeshStandardMaterial({ map: tex.chevronTexture(), roughness: 0.6 });
      const len = h.to - h.from;
      for (const f of [0.3, 0.42, 0.54, 0.66]) {
        const s = h.from + len * f;
        const p = road.point(s, -h.value * (road.hw[Math.round(s)] + (this.route.wall ? 2.4 : road.shoulder + 0.25)), {});
        const turn = p.h + (h.value > 0 ? Math.PI / 2 : -Math.PI / 2);
        B.box(metal, 0.07, 5.2, 0.07, p.x, p.y - 1.3, p.z, 0, p.h);
        const g = new THREE.PlaneGeometry(0.75, 0.75);
        if (h.value > 0) g.attributes.uv.array.forEach((v, n, arr) => n % 2 === 0 && (arr[n] = 1 - v));
        B.add(g, mats.chev, p.x + Math.sin(turn) * 0.05, p.y + 1.05, p.z + Math.cos(turn) * 0.05, 0, turn);
      }
    }
    for (const sp of road.spans) put(sp.from - 22, wallSide(sp.from - 22), sp.value === 1 ? 'bridge' : 'tunnel');
    let last = -200;
    for (let i = 60; i < road.n - 60; i++) {
      if (Math.abs(road.grade[i]) > this.route.plan[0].g / 100 + 0.02 && i - last > 260 && !road.hair[i]) {
        put(i, wallSide(i), 'steep');
        last = i;
      }
    }
    for (const f of this.rockfalls || []) put(f.s - 46, wallSide(f.s - 46), 'rocks');

    // Milestones count down to the drop-off.
    for (let s = road.finishS - 250; s > road.startS + 40; s -= 250) {
      const i = Math.round(s);
      if (road.kind[i] || road.hair[i] || road.ridge[i] > 0.2) continue;
      const p = road.point(i, wallSide(i) * Math.max(road.hw[i] + 0.8, 1.45), {});
      const mat = new THREE.MeshStandardMaterial({ map: tex.milestoneTexture(((road.finishS - s) / 1000).toFixed(2)), roughness: 1 });
      mat.userData.own = true;
      const shape = new THREE.Shape();
      shape.moveTo(-0.24, -0.4);
      shape.lineTo(0.24, -0.4);
      shape.lineTo(0.24, 0.38);
      shape.absarc(0, 0.38, 0.24, 0, Math.PI);
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.18, bevelEnabled: false });
      const u = g.attributes.uv;
      for (let k = 0; k < u.count; k++) u.setXY(k, clamp(u.getX(k) / 0.48 + 0.5, 0, 1), clamp((u.getY(k) + 0.1) / 0.72, 0, 1));
      B.add(g, mat, p.x, p.y, p.z, 0, p.h + Math.PI);
    }
    this.group.add(B.build());
    this.buildFlags();
  }

  /** Prayer flags strung over the road mark the checkpoints. */
  buildFlags() {
    const road = this.road;
    const colors = [0x2a5fa8, 0xf2efe4, 0xc93428, 0x2f8a4c, 0xeeb11f];
    const wood = new THREE.MeshStandardMaterial({ color: 0x4d3a28, roughness: 1 });
    const cloth = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    const u = this.uniforms;
    cloth.onBeforeCompile = (s) => {
      s.uniforms.uTime = u.uTime;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float ph = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 1.3;
          transformed.z += (sin(uTime * 4.0 + ph + position.x * 6.0) * 0.12 + 0.1) * (0.2 - position.y);`,
        );
    };
    const flags = [];
    const B = new Builder();
    const string = (s, high) => {
      const i = Math.round(s);
      const w = Math.max(road.hw[i] + 1.15, 2.1);
      const a = road.point(i, w, {});
      const b = road.point(i, -w, {});
      for (const p of [a, b]) B.box(wood, 0.13, high + 5, 0.13, p.x, p.y + high / 2 - 2.5, p.z);
      const n = 15;
      const dir = Math.atan2(b.x - a.x, b.z - a.z);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const sag = Math.sin(t * Math.PI) * 0.55;
        flags.push([lerp(a.x, b.x, t), lerp(a.y, b.y, t) + high - 0.2 - sag, lerp(a.z, b.z, t), dir + Math.PI / 2, colors[k % 5], (2 * w) / n]);
      }
    };
    for (const c of road.checkpoints) {
      string(c, 7.4);
      string(c + 3, 7.9);
    }
    string(road.startS + 22, 7.6);
    string(road.finishS - 14, 7.6);
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.42, 0.5, 2, 2).translate(0, -0.25, 0), cloth, flags.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    flags.forEach((f, i) => {
      q.setFromAxisAngle(UP, f[3]);
      m.compose(new THREE.Vector3(f[0], f[1], f[2]), q, new THREE.Vector3(1, 1, 1));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(f[4]));
    });
    mesh.frustumCulled = false;
    this.group.add(mesh, B.build());
  }

  // ------------------------------------------------------------------ yards

  buildYards() {
    const road = this.road;
    const T = this.terrain;
    const mat = {
      stone: new THREE.MeshStandardMaterial({ map: tex.stoneTexture(), roughness: 1 }),
      white: new THREE.MeshStandardMaterial({ color: 0xe9e1d0, roughness: 1 }),
      slate: new THREE.MeshStandardMaterial({ color: this.route.surface === 'snow' ? 0xdfe6ec : 0x4a5258, roughness: 0.9 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 1 }),
      blue: new THREE.MeshStandardMaterial({ color: 0x1f6d80, roughness: 0.8 }),
      red: new THREE.MeshStandardMaterial({ color: 0xa5291d, roughness: 0.8 }),
      glow: new THREE.MeshBasicMaterial({ color: this.route.hour === 'dusk' ? 0xffc36b : 0x3a4650 }),
      drum: new THREE.MeshStandardMaterial({ color: 0x24556b, roughness: 0.6, metalness: 0.4 }),
    };
    const rnd = makeRandom(this.route.seed + 12);
    const B = new Builder();
    const at = new THREE.Matrix4();
    const local = new THREE.Matrix4();
    const e = new THREE.Euler();
    const spot = (s, d, turn, fn) => {
      const p = road.point(s, d, {});
      const q = new THREE.Quaternion().setFromAxisAngle(UP, p.h + turn);
      at.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, 1, 1));
      fn((geo, material, x, y, z, rx = 0, ry = 0, rz = 0) => {
        local.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
        B.addMatrix(geo, material, local.premultiply(at));
      });
    };
    const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
    // Hill house: stone base, whitewashed walls, slate roof. The front faces +z.
    const house = (w, d, floors, trim) => (put) => {
      const h = floors * 2.6;
      put(box(w + 0.4, 6, d + 0.4), mat.stone, 0, -2.4, 0);
      put(box(w, h, d), mat.white, 0, 0.6 + h / 2, 0);
      const roof = new THREE.Shape();
      roof.moveTo(-w / 2 - 0.8, 0);
      roof.lineTo(0, w * 0.28);
      roof.lineTo(w / 2 + 0.8, 0);
      roof.lineTo(w / 2 + 0.8, 0.18);
      roof.lineTo(0, w * 0.28 + 0.24);
      roof.lineTo(-w / 2 - 0.8, 0.18);
      put(new THREE.ExtrudeGeometry(roof, { depth: d + 1.6, bevelEnabled: false }), mat.slate, 0, 0.6 + h, -d / 2 - 0.8);
      const gable = new THREE.Shape();
      gable.moveTo(-w / 2, 0);
      gable.lineTo(w / 2, 0);
      gable.lineTo(0, w * 0.26);
      put(new THREE.ExtrudeGeometry(gable, { depth: d, bevelEnabled: false }), mat.wood, 0, 0.6 + h, -d / 2);
      for (let f = 0; f < floors; f++) {
        for (let x = -w / 2 + 1.1; x < w / 2 - 0.6; x += 1.9) {
          const door = f === 0 && Math.abs(x) < 0.95;
          const y = 0.6 + f * 2.6 + (door ? 1.05 : 1.45);
          put(box(1.2, door ? 2.1 : 1.35, 0.14), trim, x, y, d / 2 + 0.02);
          put(box(0.86, door ? 1.8 : 1, 0.18), door ? mat.wood : mat.glow, x, y, d / 2 + 0.03);
        }
        if (f) put(box(w + 0.7, 0.14, 1.1), mat.wood, 0, 0.6 + f * 2.6, d / 2 + 0.5);
      }
    };
    // Goods shed with an open front and a loading dock.
    const shed = (title) => (put) => {
      put(box(13, 5, 8), mat.stone, 0, -1.6, 0);
      put(box(13, 4.4, 0.3), mat.white, 0, 3.1, -3.8);
      put(box(0.3, 4.4, 7.6), mat.white, -6.35, 3.1, 0);
      put(box(0.3, 4.4, 7.6), mat.white, 6.35, 3.1, 0);
      for (const x of [-6.2, -2.1, 2.1, 6.2]) put(box(0.28, 4.4, 0.28), mat.wood, x, 3.1, 3.7);
      put(box(14.4, 0.25, 10), mat.red, 0, 5.75, 0.4, 0.1);
      const sign = new THREE.MeshStandardMaterial({ map: tex.boardTexture([title], { w: 1024 }), roughness: 0.8 });
      sign.userData.own = true;
      put(new THREE.PlaneGeometry(7.6, 0.95), sign, 0, 4.95, 5.2);
      put(box(7.8, 1.1, 0.12), mat.wood, 0, 4.95, 5.12);
      for (let i = 0; i < 9; i++) put(box(1.1, 1, 1.1), i % 3 ? mat.wood : mat.blue, -5 + i * 1.22, 1.4 + (i % 4 === 0 ? 1 : 0), -1.5 + rnd() * 1.5, 0, rnd());
      for (let i = 0; i < 5; i++) put(new THREE.CylinderGeometry(0.32, 0.32, 0.95, 12), mat.drum, 3 + (i % 3) * 0.75, 1.38, 1.4 + Math.floor(i / 3) * 0.8);
    };
    const S = road.side[4];
    const E = road.side[road.n - 5];
    const facing = (sideSign) => (sideSign > 0 ? -Math.PI / 2 : Math.PI / 2);
    spot(22, S * 13.2, facing(S), shed('Cargo depot'));
    spot(4, S * 14, facing(S), house(6.5, 6, 2, mat.blue));
    spot(road.finishS, E * 13.2, facing(E), shed('Delivery point'));
    spot(road.finishS + 17, E * 13.4, facing(E) - 0.4 * E, house(7, 6, 2, mat.red));
    const end = road.n - 1;
    spot(end, 0, 0, (put) => {
      const w = road.hw[end];
      for (let k = -4; k <= 4; k++) {
        const t = (k / 4) * 1.35;
        put(new THREE.CylinderGeometry(0.36, 0.42, 0.95, 10), k % 2 ? mat.white : mat.red, Math.sin(t) * (w + 0.1), 0.35, Math.cos(t) * (w + 0.1));
      }
    });
    spot(0, 0, Math.PI, (put) => {
      const w = road.hw[0];
      for (let k = -4; k <= 4; k++) {
        const t = (k / 4) * 1.35;
        put(new THREE.CylinderGeometry(0.36, 0.42, 0.95, 10), k % 2 ? mat.white : mat.red, Math.sin(t) * (w + 0.1), 0.35, Math.cos(t) * (w + 0.1));
      }
    });
    // A few homes where the slope is kind enough.
    let homes = 0;
    for (let k = 0; k < 160 && homes < 6; k++) {
      const s = 60 + rnd() * (road.n - 120);
      const i = Math.round(s);
      const d = road.side[i] * (16 + rnd() * 26) * (rnd() < 0.5 ? 1 : -1);
      const p = road.point(s, d, {});
      const y = T.sample(p.x, p.z);
      const l = {};
      if (road.locate(p.x, p.z, y, l) && Math.abs(l.d) < l.hw + 9) continue;
      const slope = Math.max(...[[4, 0], [-4, 0], [0, 4], [0, -4]].map(([a, b]) => Math.abs(T.sample(p.x + a, p.z + b) - y))) / 4;
      if (slope > 0.62 || y < T.waterY + 5) continue;
      homes++;
      const q = new THREE.Quaternion().setFromAxisAngle(UP, p.h + facing(Math.sign(d)) + (rnd() - 0.5) * 0.6);
      at.compose(new THREE.Vector3(p.x, y + 0.9, p.z), q, new THREE.Vector3(1, 1, 1));
      house(5 + rnd() * 2.5, 5, 1 + Math.floor(rnd() * 2), rnd() < 0.5 ? mat.blue : mat.red)((geo, material, x, yy, z, rx = 0, ry = 0, rz = 0) => {
        local.compose(new THREE.Vector3(x, yy, z), new THREE.Quaternion().setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
        B.addMatrix(geo, material, local.premultiply(at));
      });
    }
    this.group.add(B.build());

    // Drop-off zone painted on the ground.
    const p = road.point(road.finishS, 0, {});
    const zone = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 13).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf4b423, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    zone.position.set(p.x, p.y + 0.1, p.z);
    zone.rotation.y = p.h;
    zone.renderOrder = 1;
    this.zone = zone;
    this.group.add(zone);
  }

  update(dt, camera, wet) {
    this.uniforms.uTime.value = (this.uniforms.uTime.value + dt) % 1000;
    this.uniforms.uWet.value = wet;
    this.roadMaterial.roughness = 0.95 - wet * 0.55;
    this.roadMaterial.color.setScalar(1 - wet * 0.35);
    this.zone.material.opacity = 0.3 + 0.18 * Math.sin(this.uniforms.uTime.value * 3);
    const c = camera.position;
    for (const cell of this.cells) {
      const d = Math.hypot(cell.center.x - c.x, cell.center.z - c.z);
      const close = d < cell.limit;
      cell.near.visible = close;
      if (cell.far) cell.far.visible = !close;
    }
  }
}

function pineGeometry() {
  const parts = [];
  const tiers = 6;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const rad = lerp(2.75, 0.75, t);
    const g = new THREE.ConeGeometry(rad, lerp(3.4, 2.5, t), 7, 1, true);
    g.rotateY(i * 1.1);
    g.translate(0, lerp(2.7, 10.3, t), 0);
    const u = g.attributes.uv;
    for (let k = 0; k < u.count; k++) u.setX(k, u.getX(k) * 1 + i * 0.17);
    parts.push(g.toNonIndexed());
  }
  const trunk = new THREE.CylinderGeometry(0.12, 0.3, 4, 5, 1, true).translate(0, 1.2, 0);
  const u = trunk.attributes.uv;
  for (let k = 0; k < u.count; k++) u.setXY(k, 0.02, 0.97);
  parts.push(trunk.toNonIndexed());
  const g = merge(parts);
  // Soft, sky-facing normals stop the skirts from flickering in the light.
  const n = g.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < n.count; i++) {
    v.fromBufferAttribute(n, i);
    v.y = Math.abs(v.y) + 0.8;
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

function cardGeometry(cards, w, h) {
  const parts = [];
  for (let i = 0; i < cards; i++) {
    const g = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0);
    g.rotateY((i * Math.PI) / cards);
    g.attributes.normal.array.forEach((_, k, a) => (a[k] = k % 3 === 1 ? 1 : 0));
    parts.push(g.toNonIndexed());
  }
  return merge(parts);
}
const cardShared = () => cardGeometry(2, 1.1, 0.9);

function boulderGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const n = new Noise(5);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + n.at(v.x * 1.9 + 3, v.y * 1.9 + v.z * 2.3) * 0.42;
    p.setXYZ(i, v.x * k * 1.15, v.y * k * 0.78, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}
export { boulderGeometry };
