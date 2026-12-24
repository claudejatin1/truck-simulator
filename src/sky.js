// Sky dome, sun, fog, rain, snow and lightning. The mood follows the run's weather.

import * as THREE from 'three';
import { damp, lerp } from './noise.js';
import { detailTexture } from './textures.js';

// Haze thickens evenly with distance, which keeps far peaks visible on clear days.
THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  float fogFactor = 1.0 - exp( - fogDensity * vFogDepth );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;

const LOOKS = {
  // sun strength, ambient, fog density, cloud cover, darkness of clouds, rain, snow, wetness, wind
  clear: { sun: 1, amb: 1, fog: 0.00036, cover: 0.28, dark: 0, rain: 0, snow: 0, wet: 0, wind: 0.15 },
  cloudy: { sun: 0.62, amb: 1.05, fog: 0.0007, cover: 0.68, dark: 0.25, rain: 0, snow: 0, wet: 0, wind: 0.35 },
  fog: { sun: 0.22, amb: 1.1, fog: 0.017, cover: 0.95, dark: 0.15, rain: 0, snow: 0, wet: 0.35, wind: 0.15 },
  rain: { sun: 0.24, amb: 0.95, fog: 0.0042, cover: 0.97, dark: 0.55, rain: 0.7, snow: 0, wet: 1, wind: 0.5 },
  storm: { sun: 0.1, amb: 0.75, fog: 0.0065, cover: 1, dark: 0.85, rain: 1, snow: 0, wet: 1, wind: 0.95 },
  snow: { sun: 0.35, amb: 1.1, fog: 0.007, cover: 0.95, dark: 0.12, rain: 0, snow: 0.6, wet: 0.1, wind: 0.4 },
  blizzard: { sun: 0.15, amb: 1, fog: 0.019, cover: 1, dark: 0.2, rain: 0, snow: 1, wet: 0.1, wind: 1 },
};

const HOURS = {
  morning: { elev: 33, azim: 236, sun: 0xffe0b2, power: 3.7, top: 0x2a66ae, horizon: 0xafcbe0, ground: 0x6b6250, amb: 1.15, grey: 0xaab4bb },
  noon: { elev: 52, azim: 214, sun: 0xfff1dc, power: 3.4, top: 0x2a68b0, horizon: 0xbfd4e4, ground: 0x6a6353, amb: 1.15, grey: 0xa4aeb5 },
  dusk: { elev: 9, azim: 292, sun: 0xffb585, power: 2.1, top: 0x2c3f6e, horizon: 0xd9a184, ground: 0x3a3a3c, amb: 0.85, grey: 0x4a5766 },
};

export class Sky {
  constructor(scene, renderer, quality) {
    this.scene = scene;
    this.quality = quality;
    this.now = { ...LOOKS.clear };
    this.tunnel = 0;
    this.flash = 0;
    this.nextFlash = 6;
    this.onThunder = null;
    scene.fog = new THREE.FogExp2(0xc3d6e2, 0.0003);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = quality.shadow > 0;
    this.sun.shadow.mapSize.setScalar(quality.shadow || 512);
    const c = this.sun.shadow.camera;
    const R = quality.shadowRange;
    c.left = c.bottom = -R;
    c.right = c.top = R;
    c.near = 1;
    c.far = 420;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.06;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x665f50, 1);
    scene.add(this.sun, this.sun.target, this.hemi);

    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTop: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uSunColor: { value: new THREE.Color() },
          uSunDir: { value: new THREE.Vector3() },
          uCloud: { value: new THREE.Color() },
          uCover: { value: 0.3 },
          uThick: { value: 0 },
          uTime: { value: 0 },
          uDetail: { value: detailTexture() },
        },
        vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w * 0.99999; }',
        fragmentShader: `
          varying vec3 vD;
          uniform vec3 uTop, uHorizon, uSunColor, uSunDir, uCloud;
          uniform float uCover, uThick, uTime;
          uniform sampler2D uDetail;
          void main() {
            vec3 d = normalize(vD);
            float up = max(d.y, 0.0);
            vec3 col = mix(uHorizon, uTop, pow(smoothstep(0.0, 0.75, up), 0.62));
            float s = max(dot(d, uSunDir), 0.0);
            float veil = 1.0 - uThick;
            col += uSunColor * (pow(s, 1400.0) * 6.0 + pow(s, 90.0) * 0.32 + pow(s, 7.0) * 0.16) * veil;
            vec2 uv = d.xz / (up + 0.16);
            float n = texture2D(uDetail, uv * 0.055 + uTime * 0.0006).b * 0.68 + texture2D(uDetail, uv * 0.19 - uTime * 0.0009).b * 0.32;
            float edge = 0.78 - uCover * 0.72;
            float cl = smoothstep(edge, edge + 0.24, n) * smoothstep(0.015, 0.2, up);
            float body = texture2D(uDetail, uv * 0.055 + uSunDir.xz * 0.012 + uTime * 0.0006).b;
            vec3 lit = uCloud * (0.72 + (n - body) * 1.6 + 0.35 * (1.0 - n)) + uSunColor * pow(s, 14.0) * 0.4 * veil;
            col = mix(col, lit, cl * 0.92);
            col = mix(col, uHorizon, uThick * (1.0 - smoothstep(0.1, 0.9, up)) * 0.85);
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.scale.setScalar(5200);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.rain = precipitation(quality.drops, true);
    this.snow = precipitation(Math.round(quality.drops * 1.3), false);
    scene.add(this.rain, this.snow);
    this.fogColor = new THREE.Color();
    this.dir = new THREE.Vector3();
  }

  setRoute(route, weather) {
    this.hour = HOURS[route.hour];
    const el = (this.hour.elev * Math.PI) / 180;
    const az = (this.hour.azim * Math.PI) / 180;
    this.dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    this.apply(weather, 10, true);
    // Reflections for paint and glass come from the sky itself.
    const s = new THREE.Scene();
    const parent = this.dome.parent;
    this.dome.position.set(0, 0, 0);
    this.dome.scale.setScalar(50);
    s.add(this.dome);
    this.envTarget?.dispose();
    this.envTarget = this.pmrem.fromScene(s, 0, 0.1, 100);
    this.dome.scale.setScalar(5200);
    parent.add(this.dome);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.55;
  }

  apply(w, dt, snap) {
    const a = LOOKS[w.from];
    const b = LOOKS[w.to];
    const k = snap ? 1 : damp(0.7, dt);
    for (const key of Object.keys(a)) this.now[key] += (lerp(a[key], b[key], w.t) - this.now[key]) * k;
  }

  /** follow: truck position, camera: active camera, tunnel: 0..1 how deep inside a tunnel */
  update(dt, weather, follow, camera, tunnel) {
    this.apply(weather, dt);
    const n = this.now;
    const h = this.hour;
    this.tunnel += (tunnel - this.tunnel) * damp(3.5, dt);
    const inside = this.tunnel;
    const u = this.dome.material.uniforms;
    const thick = Math.min(1, Math.max(0, (n.cover - 0.45) / 0.5));

    if (n.rain > 0.85) {
      this.nextFlash -= dt;
      if (this.nextFlash < 0) {
        this.nextFlash = 5 + Math.random() * 9;
        this.flash = 1;
        this.onThunder?.(0.6 + Math.random() * 1.6);
      }
    }
    this.flash = Math.max(0, this.flash - dt * 2.6);
    const bolt = this.flash > 0 ? this.flash * (0.6 + 0.4 * Math.sin(this.flash * 40)) : 0;

    const grey = tmpA.set(h.grey).multiplyScalar(1 - n.dark * 0.45);
    u.uTop.value.set(h.top).lerp(grey, thick * 0.95);
    u.uHorizon.value.set(h.horizon).lerp(tmpB.copy(grey).multiplyScalar(1.12), thick * 0.92);
    u.uCloud.value.set(0xffffff).lerp(tmpB.set(h.sun), 0.35).multiplyScalar(0.95).lerp(grey, 0.25 + thick * 0.7);
    if (bolt) for (const key of ['uTop', 'uHorizon', 'uCloud']) u[key].value.lerp(tmpB.set(0xdfe8ff), bolt * 0.6);
    u.uSunColor.value.set(h.sun).multiplyScalar(0.4 + 0.6 * n.sun);
    u.uSunDir.value.copy(this.dir);
    u.uCover.value = n.cover;
    u.uThick.value = thick;
    u.uTime.value += dt * (1 + n.wind * 6);

    this.fogColor.copy(u.uHorizon.value);
    this.scene.fog.color.copy(this.fogColor).lerp(tmpB.set(0x14110e), inside * 0.8);
    this.scene.fog.density = lerp(n.fog, Math.min(n.fog, 0.004), inside);
    this.sun.color.set(h.sun);
    this.sun.intensity = h.power * n.sun * (1 - inside * 0.9) + bolt * 1.5;
    this.hemi.color.copy(u.uTop.value).lerp(tmpB.set(0xffffff), 0.55);
    this.hemi.color.lerp(tmpB.set(0xffd9a8), inside);
    this.hemi.groundColor.set(h.ground);
    this.hemi.intensity = h.amb * n.amb * (1 - inside * 0.64) + bolt * 1.4;
    this.scene.environmentIntensity = 0.55 * (0.4 + 0.6 * n.amb) * (1 - inside * 0.85);

    this.dome.position.copy(camera.position);
    // Snap the shadow box to whole texels so shadow edges do not crawl.
    const texel = (this.quality.shadowRange * 2) / (this.quality.shadow || 512);
    const t = this.sun.target.position.copy(follow);
    t.x = Math.round(t.x / texel) * texel;
    t.y = Math.round(t.y / texel) * texel;
    t.z = Math.round(t.z / texel) * texel;
    this.sun.position.copy(t).addScaledVector(this.dir, 220);

    for (const [mesh, amount] of [[this.rain, n.rain], [this.snow, n.snow]]) {
      const v = amount * (1 - inside);
      mesh.visible = v > 0.02;
      const m = mesh.material.uniforms;
      m.uTime.value = (m.uTime.value + dt) % 600;
      m.uCam.value.copy(camera.position);
      m.uAlpha.value = v;
      m.uWind.value = n.wind;
      m.uTint.value.copy(this.fogColor).lerp(tmpB.set(0xffffff), 0.6);
    }
  }

  get wet() {
    return this.now.wet;
  }
}

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

/** Particles that wrap around the camera, moved entirely on the GPU. */
function precipitation(count, rain) {
  const verts = rain ? 2 : 1;
  const pos = new Float32Array(count * verts * 3);
  const tip = new Float32Array(count * verts);
  for (let i = 0; i < count; i++) {
    const p = [Math.random(), Math.random(), Math.random()];
    for (let v = 0; v < verts; v++) {
      pos.set(p, (i * verts + v) * 3);
      tip[i * verts + v] = v;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('tip', new THREE.BufferAttribute(tip, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAlpha: { value: 1 }, uWind: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: `
      attribute float tip; uniform float uTime, uWind, uAlpha; uniform vec3 uCam; varying float vA;
      void main() {
        vec3 box = vec3(${rain ? '26.0, 18.0, 26.0' : '30.0, 18.0, 30.0'});
        vec3 vel = ${rain ? 'vec3(-6.0 * uWind, -21.0, 3.0 * uWind)' : 'vec3(-9.0 * uWind, -1.7 - uWind, 4.0 * uWind)'};
        vec3 p = position * box + vel * uTime * (0.8 + position.x * 0.4);
        ${rain ? '' : 'p.x += sin(uTime * 1.3 + position.y * 40.0) * 0.6; p.z += cos(uTime * 1.1 + position.x * 40.0) * 0.6;'}
        p = mod(p - uCam, box) - box * 0.5 + uCam;
        ${rain ? 'p -= vel * 0.026 * tip;' : ''}
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        ${rain ? '' : 'gl_PointSize = clamp(130.0 / -mv.z, 1.5, 16.0);'}
        vA = uAlpha * smoothstep(0.4, 2.0, -mv.z) * (1.0 - tip * 0.7);
      }`,
    fragmentShader: `
      varying float vA; uniform vec3 uTint;
      void main() {
        ${rain ? 'float a = 0.42 * vA;' : 'float a = smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5)) * 0.85 * vA;'}
        gl_FragColor = vec4(uTint, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = rain ? new THREE.LineSegments(g, material) : new THREE.Points(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  return mesh;
}
