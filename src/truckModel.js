// Detailed truck models assembled from shaped parts: cab, chassis, cargo body,
// load, wheels, lights and a separate driver's cabin for the first-person view.

import * as THREE from 'three';
import { Builder, bevelBox, disposeTree, profile } from './geo.js';
import { clamp, makeRandom, damp } from './noise.js';
import * as tex from './textures.js';

const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;

export class TruckModel {
  constructor(spec, look = 'crates') {
    this.spec = spec;
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    // Model space has the ground at y = 0; the physics origin is the centre of mass.
    this.body.position.y = -spec.comH;
    this.group.add(this.body);
    this.materials(spec);
    const D = this.dims(spec);
    this.D = D;
    this.buildCab(spec, D);
    this.buildChassis(spec, D);
    this.buildBox(spec, D);
    this.setCargo(look);
    this.buildWheels(spec);
    this.buildCabin(spec, D);
    this.buildLights(spec, D);
  }

  materials(spec) {
    const std = (o) => new THREE.MeshStandardMaterial(o);
    this.mat = {
      paint: std({ color: spec.paint, roughness: 0.34, metalness: 0.12, envMapIntensity: 1.1 }),
      accent: std({ color: spec.accent, roughness: 0.4, metalness: 0.1 }),
      glass: std({ color: 0x0d1518, roughness: 0.06, metalness: 0.75, envMapIntensity: 1.8 }),
      black: std({ color: 0x17181a, roughness: 0.75 }),
      frame: std({ color: 0x26282b, roughness: 0.8, metalness: 0.3 }),
      chrome: std({ color: 0xd9dcde, roughness: 0.18, metalness: 1, envMapIntensity: 1.5 }),
      rubber: std({ color: 0x141414, roughness: 0.96 }),
      rim: std({ color: spec.style === 'raja' ? 0xe0a21c : 0xb7babb, roughness: 0.45, metalness: 0.45 }),
      hub: std({ color: spec.style === 'raja' ? 0xb0271c : 0x4a4d50, roughness: 0.5, metalness: 0.4 }),
      wood: std({ color: 0x7a5634, roughness: 0.95 }),
      lamp: std({ color: 0xfffbe8, emissive: 0xfff0c4, emissiveIntensity: 0.25, roughness: 0.15 }),
      tail: std({ color: 0x8c0d0a, emissive: 0xff1408, emissiveIntensity: 0.15, roughness: 0.3 }),
      amber: std({ color: 0xd97a10, emissive: 0xff8a10, emissiveIntensity: 0.25, roughness: 0.3 }),
      reverse: std({ color: 0xd9d9d9, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 }),
    };
  }

  dims(spec) {
    const L = spec.length;
    const front = L / 2;
    const bonnet = spec.style === 'kestrel' ? 1.05 : 0;
    const cab = { raja: 1.75, kestrel: 1.55, sherpa: 2.05, yeti: 2.25 }[spec.style];
    return {
      W: spec.width,
      front,
      back: -L / 2,
      bonnet,
      cab,
      cabFront: front - 0.12 - bonnet,
      cabBack: front - 0.12 - bonnet - cab,
      sill: spec.clearance + 0.1,
      roof: { raja: 2.62, kestrel: 2.62, sherpa: 2.98, yeti: 3.12 }[spec.style],
      deck: spec.wheelR * 2 + 0.2,
    };
  }

  buildCab(spec, D) {
    const M = this.mat;
    const B = new Builder();
    const w = D.W;
    const zf = D.cabFront;
    const zb = D.cabBack;
    const { sill, roof } = D;
    const rake = { raja: 0.16, kestrel: 0.42, sherpa: 0.34, yeti: 0.24 }[spec.style];
    const belt = sill + (roof - sill) * (spec.style === 'kestrel' ? 0.5 : 0.48);
    this.belt = belt;
    this.rake = rake;

    // The lower edge rises over the front wheel.
    const wheel = spec.axles[0].z;
    const reach = spec.wheelR + 0.13;
    const floor = (z) => Math.max(sill, spec.wheelR + Math.sqrt(Math.max(0, reach ** 2 - (z - wheel) ** 2)));
    const under = (a, b) => Array.from({ length: 19 }, (_, i) => a + ((b - a) * i) / 18).map((z) => [z, floor(z)]);
    B.add(profile([...under(zb, zf), [zf + 0.03, belt], [zf - rake, roof - 0.08], [zf - rake - 0.18, roof], [zb, roof]], w - 0.08, 0.07), M.paint);
    // Windscreen lies on the sloping front face.
    const top = roof - 0.22;
    const slope = Math.atan2(rake, roof - 0.08 - belt);
    const midY = (belt + 0.08 + top) / 2;
    const midZ = zf + 0.03 - ((midY - belt) / (roof - 0.08 - belt)) * (rake + 0.03);
    B.add(bevelBox(w - 0.36, (top - belt - 0.08) / Math.cos(slope), 0.05, 0.02), M.glass, 0, midY, midZ + 0.012, -slope);
    B.box(M.black, 0.05, (top - belt) / Math.cos(slope), 0.07, 0, midY, midZ + 0.015, -slope);
    for (const k of [-1, 1]) {
      // Wipers
      B.box(M.black, 0.62, 0.025, 0.03, k * 0.42 + 0.1, belt + 0.2, midZ + 0.14 + rake * 0.16, -slope, 0, 0.16);
      const x = k * (w / 2 - 0.035);
      // Side window, door seams, handle, steps
      const door = [zb + 0.34, zf - 0.34];
      const win = profile([[door[0], belt + 0.06], [door[1] + 0.08, belt + 0.06], [door[1] - rake * 0.62, top], [door[0], top]], 0.06, 0.02);
      B.add(win, M.glass, x + k * 0.012);
      B.box(M.black, 0.03, belt - sill + 0.1, 0.02, x + k * 0.02, (belt + sill) / 2 + 0.06, door[0] - 0.05);
      B.box(M.black, 0.03, belt - sill + 0.1, 0.02, x + k * 0.02, (belt + sill) / 2 + 0.06, door[1] + 0.1);
      B.add(bevelBox(0.05, 0.05, 0.22, 0.015), M.chrome, x + k * 0.05, belt - 0.16, door[0] + 0.2);
      B.add(bevelBox(0.2, 0.06, 0.62, 0.02), M.black, x - k * 0.02, sill - 0.12, zf - 0.72);
      // Mirrors on arms
      const mz = zf - rake * 0.2 + 0.12;
      B.box(M.black, 0.34, 0.03, 0.03, k * (w / 2 + 0.13), belt + 0.62, mz);
      B.box(M.black, 0.34, 0.03, 0.03, k * (w / 2 + 0.13), belt + 0.16, mz);
      B.add(bevelBox(0.2, 0.52, 0.09, 0.03), M.black, k * (w / 2 + 0.26), belt + 0.39, mz);
      B.box(M.chrome, 0.16, 0.46, 0.01, k * (w / 2 + 0.26), belt + 0.39, mz - 0.05);
      // Wheel arch lip
      const fz = spec.axles[0].z;
      const cut = Math.asin(clamp((sill - spec.wheelR) / reach, 0, 0.9));
      const arch = new THREE.TorusGeometry(reach, 0.05, 6, 16, Math.PI - cut * 2);
      arch.rotateZ(cut);
      B.add(arch, M.black, x, spec.wheelR, fz, 0, Math.PI / 2);
    }

    const nose = D.front - 0.1;
    if (spec.style === 'kestrel') {
      // Bonnet, wings, bull bar and snorkel
      const bz = [zf - 0.05, nose];
      B.add(profile([[bz[0], sill + 0.1], [bz[1], sill + 0.1], [bz[1], belt - 0.24], [bz[1] - 0.1, belt - 0.14], [bz[0], belt + 0.03]], w * 0.66, 0.06), M.paint);
      for (const k of [-1, 1]) {
        B.add(profile([[bz[0] - 0.5, sill + 0.5], [bz[0] - 0.05, sill + 0.62], [bz[1] - 0.05, sill + 0.62], [bz[1], sill + 0.46], [bz[1], sill + 0.18], [bz[1] - 0.12, sill + 0.18], [bz[1] - 0.2, sill + 0.5]], w * 0.18, 0.04), M.paint, k * w * 0.41);
        B.add(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 18), M.chrome, k * w * 0.4, sill + 0.4, nose + 0.02, Math.PI / 2);
        B.add(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8), M.frame, k * 0.52, sill + 0.22, D.front + 0.05);
      }
      for (let i = 0; i < 6; i++) B.box(M.black, 0.1, 0.42, 0.03, -0.4 + i * 0.16, sill + 0.36, nose + 0.01);
      for (const y of [0.1, 0.42]) B.add(new THREE.CylinderGeometry(0.035, 0.035, w * 0.82, 8), M.frame, 0, sill + y, D.front + 0.05, 0, 0, Math.PI / 2);
      B.add(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 10), M.black, w / 2 + 0.02, belt + 0.4, zf - 0.02);
      B.add(bevelBox(0.16, 0.2, 0.2, 0.03), M.black, w / 2 + 0.02, belt + 1.2, zf + 0.02);
      B.add(bevelBox(1.5, 0.09, 1.1, 0.03), M.frame, 0, roof + 0.18, (zf + zb) / 2 - 0.1);
      for (const x of [-0.55, -0.18, 0.18, 0.55]) B.add(new THREE.CylinderGeometry(0.1, 0.1, 0.09, 14), M.lamp, x, roof + 0.32, zf - rake - 0.08, Math.PI / 2);
    } else {
      // Grille
      const gy = sill + (belt - sill) * 0.52;
      const gh = (belt - sill) * 0.52;
      B.add(bevelBox(w * 0.62, gh, 0.06, 0.025), M.black, 0, gy, zf + 0.03);
      const bars = spec.style === 'raja' ? 5 : 4;
      for (let i = 0; i < bars; i++) B.add(bevelBox(w * 0.58, 0.035, 0.05, 0.012), spec.style === 'yeti' ? M.accent : M.chrome, 0, gy - gh / 2 + ((i + 0.5) * gh) / bars, zf + 0.07);
      B.add(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 20), M.accent, 0, gy + gh / 2 + 0.14, zf + 0.05, Math.PI / 2);
    }
    // Bumper
    B.add(bevelBox(w, 0.34, 0.24, 0.06), spec.style === 'raja' ? M.accent : M.black, 0, spec.clearance + 0.02, D.front - 0.1);
    for (const k of [-1, 1]) B.add(new THREE.TorusGeometry(0.07, 0.022, 6, 12), M.frame, k * 0.55, spec.clearance - 0.02, D.front + 0.04);
    B.box(M.accent, 0.62, 0.15, 0.02, 0, spec.clearance + 0.02, D.front + 0.025);

    if (spec.style === 'raja') {
      // Painted crown over the cab
      const art = new THREE.MeshStandardMaterial({ map: tex.truckArt('crown'), roughness: 0.6 });
      B.add(profile([[zb - 0.5, roof], [zf - 0.1, roof], [zf + 0.12, roof + 0.58], [zb - 0.5, roof + 0.58]], w + 0.04, 0.03), M.paint);
      const face = new THREE.PlaneGeometry(w - 0.06, 0.56);
      B.add(face, art, 0, roof + 0.29, zf + 0.055, 0.36);
      for (let i = 0; i < 5; i++) B.add(new THREE.SphereGeometry(0.05, 8, 6), M.amber, -0.9 + i * 0.45, roof + 0.62, zf + 0.06);
      // Tassels from the bumper, chrome horns on the roof
      for (let i = 0; i < 9; i++) B.box(M.black, 0.035, 0.3, 0.035, -1 + i * 0.25, spec.clearance - 0.26, D.front - 0.04);
      for (const x of [-0.75, 0.75]) B.add(new THREE.ConeGeometry(0.09, 0.42, 12, 1, true), M.chrome, x, roof + 0.7, zf - 0.3, -Math.PI / 2);
    } else if (spec.style !== 'kestrel') {
      // Sun visor, roof deflector, marker lamps
      B.add(bevelBox(w - 0.1, 0.05, 0.36, 0.02), M.black, 0, roof - 0.1, zf - rake + 0.24, 0.3);
      B.add(profile([[zb, roof - 0.02], [zf - rake - 0.45, roof - 0.02], [zb + 0.1, roof + 0.62], [zb, roof + 0.62]], w - 0.3, 0.06), M.paint);
      for (const x of [-0.9, -0.3, 0.3, 0.9]) B.add(bevelBox(0.14, 0.05, 0.06, 0.02), M.amber, x, roof + 0.02, zf - rake - 0.16);
    }
    this.cab = B.build();
    this.body.add(this.cab);
  }

  buildChassis(spec, D) {
    const M = this.mat;
    const B = new Builder();
    const len = D.front - D.back - 0.5;
    const mid = (D.front + D.back) / 2 - 0.1;
    const y = spec.wheelR + 0.34;
    for (const k of [-1, 1]) {
      B.box(M.frame, 0.1, 0.27, len, k * 0.42, y, mid);
    }
    for (let z = D.back + 0.4; z < D.front - 1; z += 1.1) B.box(M.frame, 0.8, 0.16, 0.12, 0, y, z);
    for (const a of spec.axles) {
      B.add(new THREE.CylinderGeometry(0.09, 0.09, spec.track - 0.2, 8), M.frame, 0, spec.wheelR, a.z, 0, 0, Math.PI / 2);
      if (a.drive) B.add(new THREE.SphereGeometry(0.25, 12, 8), M.frame, 0, spec.wheelR, a.z);
      for (const k of [-1, 1]) {
        // Leaf springs
        for (let i = 0; i < 3; i++) B.box(M.frame, 0.09, 0.03, 1.15 - i * 0.26, k * 0.56, spec.wheelR + 0.2 - i * 0.035, a.z);
      }
    }
    B.add(new THREE.CylinderGeometry(0.06, 0.06, len * 0.55, 8), M.frame, 0, spec.wheelR + 0.1, mid - 0.4, Math.PI / 2);
    // Fuel tank one side, battery box and air tanks the other
    const front = spec.axles.filter((a) => a.steer).at(-1).z - spec.wheelR - 0.2;
    const rear = spec.axles.find((a) => !a.steer).z + spec.wheelR + 0.2;
    const gap = front - rear;
    const tz = (front + rear) / 2;
    B.add(new THREE.CylinderGeometry(0.29, 0.29, Math.min(1.3, gap * 0.85), 20), M.chrome, D.W / 2 - 0.34, spec.clearance + 0.16, tz, Math.PI / 2);
    for (const o of [-0.3, 0.3]) B.add(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 20), M.black, D.W / 2 - 0.34, spec.clearance + 0.16, tz + o, Math.PI / 2);
    B.add(bevelBox(0.5, 0.46, Math.min(0.8, gap * 0.5), 0.03), M.black, -D.W / 2 + 0.32, spec.clearance + 0.18, tz + gap * 0.18);
    B.add(new THREE.CylinderGeometry(0.13, 0.13, 0.6, 12), M.frame, -D.W / 2 + 0.3, spec.clearance + 0.1, tz - gap * 0.26, Math.PI / 2);
    // Exhaust stack
    this.stack = new THREE.Vector3(-D.W / 2 + 0.16, D.roof + 0.25, D.cabBack - 0.12);
    B.add(new THREE.CylinderGeometry(0.065, 0.065, D.roof + 0.2 - y, 12), M.chrome, this.stack.x, (D.roof + 0.2 + y) / 2, this.stack.z);
    B.add(new THREE.CylinderGeometry(0.11, 0.11, 0.9, 12), M.frame, this.stack.x, y + 1.0, this.stack.z);
    // Mudguards and flaps
    for (const a of spec.axles) {
      if (a.steer === 1) continue;
      for (const k of [-1, 1]) B.box(M.rubber, 0.5, 0.52, 0.02, k * (spec.track / 2 - 0.08), spec.wheelR * 0.9 + 0.12, a.z - spec.wheelR - 0.12);
    }
    // Rear underrun bar
    B.add(bevelBox(D.W - 0.2, 0.14, 0.1, 0.03), M.accent, 0, spec.clearance - 0.02, D.back + 0.06);
    this.body.add(B.build());
  }

  buildBox(spec, D) {
    const M = this.mat;
    const B = new Builder();
    const from = D.back;
    const to = D.cabBack - 0.28;
    const len = to - from;
    const mid = (to + from) / 2;
    const w = D.W + 0.02;
    const y = D.deck;
    const H = { raja: 1.35, kestrel: 0.85, sherpa: 1.2, yeti: 1.3 }[spec.style];
    this.bed = { from: from + 0.1, to: to - 0.1, y: y + 0.08, w: w - 0.22, h: H };
    B.box(M.frame, w - 0.1, 0.14, len, 0, y - 0.06, mid);
    B.box(M.wood, w - 0.14, 0.05, len - 0.06, 0, y + 0.04, mid);

    const raja = spec.style === 'raja';
    const side = new THREE.MeshStandardMaterial({ map: raja ? tex.truckArt('side') : tex.liveryTexture(css(spec.paint), css(spec.accent), spec.name.split(' ')[0].toUpperCase()), roughness: 0.55 });
    const tail = raja ? new THREE.MeshStandardMaterial({ map: tex.truckArt('tail'), roughness: 0.55 }) : M.paint;
    for (const k of [-1, 1]) {
      const x = k * (w / 2 - 0.03);
      B.box(M.paint, 0.05, H, len, x - k * 0.02, y + H / 2, mid);
      B.add(new THREE.PlaneGeometry(len - 0.06, H - 0.04), side, x + k * 0.012, y + H / 2, mid, 0, (k * Math.PI) / 2);
      const n = Math.round(len / 1.05);
      for (let i = 0; i <= n; i++) B.add(bevelBox(0.07, H + 0.12, 0.09, 0.015), raja ? M.accent : M.frame, x + k * 0.03, y + H / 2, from + 0.05 + ((len - 0.1) * i) / n);
      B.add(bevelBox(0.11, 0.09, len, 0.02), raja ? M.accent : M.frame, x, y + H + 0.03, mid);
      // Side markers
      for (let i = 0; i < 3; i++) B.box(M.amber, 0.02, 0.06, 0.12, k * (w / 2 + 0.005), y - 0.07, from + 0.6 + (i * (len - 1.2)) / 2);
    }
    B.box(M.paint, w - 0.06, H + 0.3, 0.07, 0, y + H / 2 + 0.15, to - 0.02);
    B.box(M.paint, w - 0.08, H, 0.06, 0, y + H / 2, from + 0.04);
    if (raja) B.add(new THREE.PlaneGeometry(w - 0.14, H - 0.04), tail, 0, y + H / 2, from - 0.002, 0, Math.PI);
    else {
      for (const x of [-0.7, 0, 0.7]) B.box(M.frame, 0.08, H, 0.05, x, y + H / 2, from - 0.005);
      const plate = new THREE.MeshStandardMaterial({ map: tex.boardTexture(['Keep distance'], { bg: css(spec.accent), fg: spec.style === 'yeti' ? '#fff2d2' : '#1b1a17', border: false }), roughness: 0.7 });
      plate.userData.own = true;
      B.add(new THREE.PlaneGeometry(1.3, 0.32), plate, 0, y + H * 0.62, from - 0.034, 0, Math.PI);
    }
    this.body.add(B.build());
  }

  setCargo(look) {
    if (this.cargo) {
      this.body.remove(this.cargo);
      disposeTree(this.cargo);
    }
    const b = this.bed;
    const B = new Builder();
    const rnd = makeRandom(17);
    const len = b.to - b.from;
    const mid = (b.to + b.from) / 2;
    const std = (color, roughness = 0.9, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    if (look === 'crates') {
      const m = [std(0x9a7444), std(0x85623a), std(0xad8450)];
      const dark = std(0x5d4327);
      const nz = Math.floor(len / 0.82);
      const nx = 3;
      for (let i = 0; i < nz; i++) {
        for (let j = 0; j < nx; j++) {
          const high = b.h > 1 ? 2 : 1;
          const levels = high + (rnd() < 0.45 ? 1 : 0);
          for (let l = 0; l < levels; l++) {
            const x = -b.w / 2 + ((j + 0.5) * b.w) / nx;
            const z = b.from + ((i + 0.5) * len) / nz;
            const y = b.y + 0.3 + l * 0.61;
            B.box(m[Math.floor(rnd() * 3)], 0.66, 0.56, 0.74, x, y, z, 0, (rnd() - 0.5) * 0.05);
            B.box(dark, 0.68, 0.07, 0.76, x, y + 0.18, z);
            B.box(dark, 0.68, 0.07, 0.76, x, y - 0.18, z);
          }
        }
      }
    } else if (look === 'logs' || look === 'pipes') {
      const log = look === 'logs';
      const bark = log ? std(0x5b3f28) : std(0x8d969b, 0.4, 0.7);
      const end = log ? std(0xc79a62) : std(0x2a2d30, 0.8);
      const r = log ? 0.24 : 0.2;
      const per = Math.floor(b.w / (r * 2.05));
      for (let l = 0; l < (log ? 4 : 5); l++) {
        const n = per - (l % 2);
        for (let i = 0; i < n; i++) {
          const x = (i - (n - 1) / 2) * r * 2.05;
          const y = b.y + r + l * r * 1.74;
          const q = r * (log ? 0.86 + rnd() * 0.16 : 1);
          B.add(new THREE.CylinderGeometry(q, q, len - 0.08, 12, 1, true), bark, x, y, mid, Math.PI / 2);
          for (const k of [-1, 1]) B.add(new THREE.CircleGeometry(q, 12), end, x, y, mid + k * (len / 2 - 0.045), 0, k > 0 ? 0 : Math.PI);
        }
      }
      const strap = std(0xd98f16);
      for (const z of [-0.28, 0.28]) B.box(strap, b.w, 0.05, 0.09, 0, b.y + r * (log ? 7.5 : 9.2), mid + z * len);
    } else if (look === 'drums') {
      const cols = [std(0x1f5f8b, 0.45, 0.4), std(0xb23a22, 0.45, 0.4), std(0xc9c5b8, 0.45, 0.4)];
      const nz = Math.floor(len / 0.64);
      for (let i = 0; i < nz; i++) {
        for (let j = 0; j < 3; j++) {
          for (let l = 0; l < (b.h > 1 ? 2 : 1); l++) {
            const x = -b.w / 2 + ((j + 0.5) * b.w) / 3;
            const z = b.from + ((i + 0.5) * len) / nz;
            const c = cols[Math.floor(rnd() * 3)];
            B.add(new THREE.CylinderGeometry(0.29, 0.29, 0.84, 14), c, x, b.y + 0.43 + l * 0.86, z);
            for (const o of [-0.14, 0.14]) B.add(new THREE.CylinderGeometry(0.305, 0.305, 0.04, 14), c, x, b.y + 0.43 + o + l * 0.86, z);
          }
        }
      }
    } else if (look === 'machine') {
      const yellow = std(0xd99a1b, 0.5, 0.2);
      const dark = std(0x26292c, 0.7, 0.4);
      const wood = std(0x7a5634);
      B.box(wood, b.w - 0.2, 0.18, len * 0.86, 0, b.y + 0.1, mid);
      B.add(bevelBox(b.w - 0.5, 1.35, len * 0.5, 0.06), yellow, 0, b.y + 0.88, mid + len * 0.12);
      B.add(bevelBox(b.w - 0.7, 0.95, len * 0.26, 0.05), dark, 0, b.y + 0.68, mid - len * 0.27);
      for (let i = 0; i < 8; i++) for (const k of [-1, 1]) B.box(dark, 0.03, 0.72, 0.07, k * (b.w / 2 - 0.24), b.y + 0.95, mid - len * 0.06 + i * 0.16);
      B.add(new THREE.CylinderGeometry(0.09, 0.09, 0.7, 12), dark, 0.4, b.y + 1.85, mid + len * 0.25);
      const strap = std(0xb23a22);
      for (const z of [-0.02, 0.26]) B.box(strap, b.w - 0.44, 0.03, 0.08, 0, b.y + 1.57, mid + z * len);
    } else {
      // Tarpaulin over a humped load
      const cloth = std(0x3f5b46, 0.95);
      const g = new THREE.PlaneGeometry(b.w + 0.12, len + 0.05, 12, 18);
      g.rotateX(-Math.PI / 2);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) / (b.w / 2);
        const v = p.getZ(i) / (len / 2);
        const hump = (1 - Math.abs(u) ** 3) * (1 - Math.abs(v) ** 8);
        p.setY(i, b.h * 0.86 + hump * (0.42 + 0.07 * Math.sin(v * 13 + u * 3) + 0.05 * Math.sin(u * 9 + v * 4)));
      }
      g.computeVertexNormals();
      B.add(g, cloth, 0, b.y, mid);
      const rope = std(0xd8c9a0);
      for (let i = 0; i < 5; i++) {
        const z = mid + (i / 4 - 0.5) * len * 0.84;
        for (let k = 0; k < 8; k++) {
          const u0 = -1 + k / 4;
          const u1 = u0 + 0.25;
          const y0 = b.h * 0.86 + (1 - Math.abs(u0) ** 3) * 0.47;
          const y1 = b.h * 0.86 + (1 - Math.abs(u1) ** 3) * 0.47;
          const dx = 0.25 * (b.w / 2);
          B.box(rope, Math.hypot(dx, y1 - y0) + 0.02, 0.035, 0.035, ((u0 + u1) / 2) * (b.w / 2), b.y + (y0 + y1) / 2 + 0.02, z, 0, 0, Math.atan2(y1 - y0, dx));
        }
      }
    }
    this.cargo = B.build();
    this.body.add(this.cargo);
  }

  wheelGeometry(dual) {
    const M = this.mat;
    const R = this.spec.wheelR;
    const w = 0.29;
    const B = new Builder();
    const tyre = (x) => {
      const pts = [[R * 0.6, -w / 2 + 0.03], [R * 0.72, -w / 2], [R * 0.93, -w / 2 + 0.01], [R, -w / 2 + 0.045], [R, w / 2 - 0.045], [R * 0.93, w / 2 - 0.01], [R * 0.72, w / 2], [R * 0.6, w / 2 - 0.03]].map((p) => new THREE.Vector2(...p));
      B.add(new THREE.LatheGeometry(pts, 26), M.rubber, x, 0, 0, 0, 0, -Math.PI / 2);
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * Math.PI * 2;
        for (const k of [-1, 1]) B.box(M.rubber, w * 0.4, 0.028, 0.06, x + k * w * 0.24, Math.cos(a) * (R + 0.004), Math.sin(a) * (R + 0.004), a, k * 0.35);
      }
    };
    // Outer face is +x; right-hand wheels are turned round.
    tyre(dual ? -0.02 : 0);
    if (dual) tyre(-0.34);
    const face = dual ? -0.1 : 0.03;
    const dish = [[0.001, 0.1], [R * 0.24, 0.1], [R * 0.3, 0.02], [R * 0.5, 0.0], [R * 0.56, 0.1], [R * 0.64, 0.1], [R * 0.64, -0.1]].map((p) => new THREE.Vector2(...p));
    B.add(new THREE.LatheGeometry(dish, 24), M.rim, face, 0, 0, 0, 0, -Math.PI / 2);
    B.add(new THREE.CylinderGeometry(R * 0.17, R * 0.2, 0.12, 14), M.hub, face + 0.13, 0, 0, 0, 0, -Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      B.add(new THREE.CylinderGeometry(0.02, 0.02, 0.05, 6), M.chrome, face + 0.11, Math.cos(a) * R * 0.25, Math.sin(a) * R * 0.25, 0, 0, Math.PI / 2);
      B.add(new THREE.CircleGeometry(R * 0.075, 8), M.black, face + 0.012, Math.cos(a + 0.4) * R * 0.41, Math.sin(a + 0.4) * R * 0.41, 0, Math.PI / 2);
    }
    return B.build();
  }

  buildWheels(spec) {
    this.wheels = [];
    const cache = {};
    for (const ax of spec.axles) {
      for (const k of [1, -1]) {
        cache[ax.dual] ??= this.wheelGeometry(ax.dual);
        const steer = new THREE.Group();
        const spin = new THREE.Group();
        const mesh = cache[ax.dual].clone();
        if (k < 0) mesh.rotation.y = Math.PI;
        spin.add(mesh);
        steer.add(spin);
        steer.position.set((spec.track / 2) * k, spec.wheelR - spec.comH, ax.z);
        this.group.add(steer);
        this.wheels.push({ steer, spin });
      }
    }
  }

  /** The inside of the cab, shown only in the driver's view. */
  buildCabin(spec, D) {
    const M = this.mat;
    const B = new Builder();
    const eye = spec.cabin;
    const std = (color, roughness = 0.9) => new THREE.MeshStandardMaterial({ color, roughness, side: THREE.DoubleSide, envMapIntensity: 0.35 });
    const dash = std(spec.style === 'raja' ? 0x5a2a1c : 0x2b2d30);
    const trim = std(spec.style === 'raja' ? 0xc99327 : 0x55585b, 0.6);
    const lining = std(spec.style === 'raja' ? 0x8a3328 : 0x6d6b65);
    const w = D.W - 0.1;
    const ey = eye.y + spec.comH; // eye height above ground
    const zf = D.cabFront - this.rake * 0.35;
    const dashY = ey - 0.42;
    const dz = zf - 0.32;
    B.add(profile([[dz - 0.28, dashY - 0.62], [zf + 0.1, dashY - 0.62], [zf + 0.1, dashY - 0.03], [dz + 0.05, dashY], [dz - 0.2, dashY - 0.1], [dz - 0.28, dashY - 0.22]], w, 0.03), dash);
    // Hooded instrument cluster in front of the driver
    B.add(profile([[dz - 0.24, dashY - 0.12], [dz + 0.1, dashY - 0.1], [dz + 0.1, dashY + 0.1], [dz - 0.12, dashY + 0.12]], 0.62, 0.02), dash, eye.x);
    const roof = ey + 0.42;
    B.box(lining, w, 0.05, 1.9, 0, roof, zf - 0.95);
    B.box(trim, w, 0.12, 0.1, 0, roof - 0.07, zf - this.rake * 0.55);
    for (const k of [-1, 1]) {
      const h = roof - dashY;
      B.box(lining, 0.11, h * 1.04, 0.1, k * (w / 2 - 0.03), dashY + h / 2, zf - this.rake * 0.2, -this.rake * 0.45);
      B.box(lining, 0.06, 0.72, 1.9, k * (w / 2 + 0.01), dashY - 0.42, zf - 0.95);
      B.box(trim, 0.09, 0.06, 1.7, k * (w / 2 - 0.02), dashY - 0.06, zf - 0.9);
      B.box(lining, 0.07, h, 0.12, k * (w / 2), dashY + h / 2, zf - 1.35);
    }
    B.box(M.black, 0.05, 0.1, 0.3, 0, dashY - 0.05, dz - 0.08);
    B.add(bevelBox(0.5, 0.2, 0.05, 0.02), M.black, -0.15, dashY - 0.32, dz - 0.3);
    for (let i = 0; i < 4; i++) B.add(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 10), trim, -0.32 + i * 0.12, dashY - 0.33, dz - 0.34, Math.PI / 2);
    if (spec.style === 'raja') {
      // Garland along the windscreen
      const orange = std(0xf08a1a);
      const yellow = std(0xf6c62c);
      for (let i = 0; i < 26; i++) {
        const t = i / 25;
        B.add(new THREE.IcosahedronGeometry(0.036, 0), i % 2 ? orange : yellow, (t - 0.5) * (w - 0.3), roof - 0.15 - Math.abs(Math.sin(t * Math.PI * 3)) * 0.07, zf - this.rake * 0.5 - 0.02);
      }
    }
    this.cabin = B.build({ cast: false, receive: false });

    // Live gauges
    this.gaugeCanvas = document.createElement('canvas');
    this.gaugeCanvas.width = 256;
    this.gaugeCanvas.height = 96;
    this.gaugeTex = new THREE.CanvasTexture(this.gaugeCanvas);
    this.gaugeTex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.185), new THREE.MeshBasicMaterial({ map: this.gaugeTex }));
    face.position.set(eye.x, dashY + 0.005, dz - 0.195);
    face.lookAt(eye.x, ey, eye.z - 0.3);
    this.cabin.add(face);

    const wheel = new Builder();
    wheel.add(new THREE.TorusGeometry(0.235, 0.019, 8, 30), M.black);
    wheel.add(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 16), M.accent, 0, 0, 0, Math.PI / 2);
    for (const a of [0.4, Math.PI - 0.4, -Math.PI / 2]) wheel.box(M.black, 0.2, 0.035, 0.018, Math.cos(a) * 0.13, Math.sin(a) * 0.13, 0, 0, 0, a);
    this.steering = new THREE.Group();
    this.steeringTilt = new THREE.Group();
    this.steering.add(wheel.build({ cast: false, receive: false }));
    this.steeringTilt.add(this.steering);
    this.steeringTilt.position.set(eye.x, dashY - 0.03, dz - 0.34);
    this.steeringTilt.rotation.x = 0.62;
    this.cabin.add(this.steeringTilt);
    this.cabin.visible = false;
    this.body.add(this.cabin);
  }

  buildLights(spec, D) {
    const M = this.mat;
    const B = new Builder();
    const y = D.sill + (spec.style === 'kestrel' ? 0.4 : 0.24);
    const z = spec.style === 'kestrel' ? D.front - 0.03 : D.cabFront + 0.04;
    for (const k of [-1, 1]) {
      const x = k * D.W * 0.4;
      if (spec.style === 'raja' || spec.style === 'kestrel') {
        B.add(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 20), M.chrome, x, y, z, Math.PI / 2);
        B.add(new THREE.CylinderGeometry(0.125, 0.125, 0.08, 20), M.lamp, x, y, z + 0.01, Math.PI / 2);
      } else B.add(bevelBox(0.3, 0.2, 0.08, 0.03), M.lamp, x, y, z);
      B.add(bevelBox(0.13, 0.1, 0.07, 0.02), M.amber, x, y + 0.24, z);
      B.add(bevelBox(0.24, 0.13, 0.05, 0.02), M.tail, k * (D.W / 2 - 0.2), spec.clearance + 0.2, D.back - 0.01);
      B.add(bevelBox(0.12, 0.13, 0.05, 0.02), M.amber, k * (D.W / 2 - 0.4), spec.clearance + 0.2, D.back - 0.01);
      B.add(bevelBox(0.1, 0.13, 0.05, 0.02), M.reverse, k * (D.W / 2 - 0.53), spec.clearance + 0.2, D.back - 0.01);
    }
    this.lamps = B.build({ cast: false, receive: false });
    this.body.add(this.lamps);
    this.headlight = new THREE.SpotLight(0xffe9c0, 0, 90, 0.52, 0.65, 1.1);
    this.headlight.position.set(0, y, z + 0.1);
    this.headlight.target.position.set(0, y - 1.7, z + 16);
    this.body.add(this.headlight, this.headlight.target);
    const glow = new THREE.SpriteMaterial({ map: tex.puffTexture(), color: 0xffe6b0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 });
    for (const k of [-1, 1]) {
      const s = new THREE.Sprite(glow);
      s.position.set(k * D.W * 0.4, y, z + 0.16);
      s.scale.setScalar(1.1);
      this.body.add(s);
    }
    this.glow = glow;
  }

  /** Copies the simulated state onto the model. */
  sync(truck, dt, state) {
    this.group.position.copy(truck.pos);
    this.group.quaternion.copy(truck.quat);
    truck.wheels.forEach((w, i) => {
      const m = this.wheels[i];
      m.steer.position.y = w.y + w.comp;
      m.steer.rotation.y = w.steer;
      m.spin.rotation.x = w.spin;
    });
    this.steering.rotation.z = -truck.steer * 5.2;
    const k = damp(10, dt);
    const M = this.mat;
    const set = (m, v) => (m.emissiveIntensity += (v - m.emissiveIntensity) * k);
    set(M.tail, truck.brake > 0.05 ? 3 : state.lights ? 0.9 : 0.15);
    set(M.reverse, truck.dir < 0 ? 2.2 : 0);
    set(M.lamp, state.lights ? 3.2 : 0.25);
    this.headlight.intensity += ((state.lights ? 260 : 0) - this.headlight.intensity) * k;
    this.glow.opacity += ((state.lights && !state.cabin ? 0.5 : 0) - this.glow.opacity) * k;
    // Engine shake
    this.body.position.y = -this.spec.comH + Math.sin(performance.now() * 0.06) * 0.0016 * (1 + truck.load);
  }

  setCabinView(on) {
    this.cab.visible = !on;
    this.lamps.visible = !on;
    this.cabin.visible = on;
  }

  drawGauges(truck, fuel) {
    const g = this.gaugeCanvas.getContext('2d');
    g.fillStyle = '#0c0d0e';
    g.fillRect(0, 0, 256, 96);
    const dial = (x, r, t, label) => {
      g.lineWidth = 4;
      g.strokeStyle = '#6d6a60';
      g.beginPath();
      g.arc(x, 52, r, 2.4, 7.02);
      g.stroke();
      const a = 2.4 + t * 4.62;
      g.strokeStyle = '#ff5b33';
      g.beginPath();
      g.moveTo(x, 52);
      g.lineTo(x + Math.cos(a) * r * 0.9, 52 + Math.sin(a) * r * 0.9);
      g.stroke();
      g.fillStyle = '#f6eed8';
      g.textAlign = 'center';
      g.font = '600 20px Khand, sans-serif';
      g.fillText(label, x, 90);
    };
    dial(52, 36, Math.min(1, Math.abs(truck.speed) / 25), String(Math.round(Math.abs(truck.speed) * 3.6)));
    dial(204, 36, Math.min(1, truck.rpm / 2600), truck.dir < 0 ? 'R' : String(truck.gear));
    dial(128, 24, fuel / 100, 'fuel');
    this.gaugeTex.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.gaugeTex.dispose();
    this.headlight.dispose();
    disposeTree(this.group);
  }
}
