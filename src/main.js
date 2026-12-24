// Game shell: loading, menus, the frame loop, saving and the wiring between
// simulation (Run), graphics (World, Sky, TruckModel) and sound.

import * as THREE from 'three';
import { buildRoad } from './road.js';
import { Terrain } from './terrain.js';
import { World } from './world.js';
import { Sky } from './sky.js';
import { TruckModel } from './truckModel.js';
import { Effects } from './effects.js';
import { CameraRig } from './cameras.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Run } from './run.js';
import { ROUTES } from './routes.js';
import { TRUCKS } from './trucks.js';
import { clamp, damp } from './noise.js';
import { $, Hud, clock, fillHelp, fillResult, profilePath, stars } from './ui.js';

const QUALITY = {
  low: { pixels: 1, shadow: 0, shadowRange: 30, trees: 0.5, treeNear: 45, bump: false, drops: 450, particles: 140 },
  medium: { pixels: 1.5, shadow: 1024, shadowRange: 34, trees: 0.85, treeNear: 75, bump: true, drops: 850, particles: 240 },
  high: { pixels: 2, shadow: 2048, shadowRange: 48, trees: 1.25, treeNear: 130, bump: true, drops: 1500, particles: 380 },
};
const TIPS = [
  'Swing wide before a hairpin. The back wheels always cut the corner.',
  'Heavy load, long hill? Keep your speed up before the climb, not on it.',
  'Going down, let the engine do the braking. Hot brakes fade.',
  'If the edge of the screen glows red, your wheels are nearly over the drop.',
  'A tyre needs road under it. Past the edge the wheel drops, and the truck goes with it.',
  'On two-track roads, switch to the bumper camera to see the tracks. Stay below 25 km/h.',
  'Prayer flags mark checkpoints. You also get a little fuel there.',
  'Twenty seconds without a scratch raises your score multiplier.',
  'See dust on the wall ahead? Rocks are coming down. Stop and let them pass.',
];
const STORE = 'mountain-king-v1';
const touchDevice = matchMedia('(hover: none) and (pointer: coarse)').matches;

class Game {
  constructor() {
    this.save = this.load();
    this.state = 'loading';
    this.screen = 'loading';
    this.truckIndex = Math.max(0, TRUCKS.findIndex((t) => t.id === this.save.truck));
    this.routeIndex = Math.max(0, ROUTES.findIndex((r) => r.id === this.save.route));
    this.jobIndex = 0;
    this.roads = ROUTES.map(buildRoad);

    this.renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, 1, 0.3, 6400);
    this.rig = new CameraRig(this.camera);
    this.audio = new Audio();
    this.audio.setVolume(this.save.volume);
    this.hud = new Hud();
    this.input = new Input(document.body, [...document.querySelectorAll('[data-pad]')], (a, on) => this.action(a, on));
    this.tunnel = 0;
    this.scale = 1;
    this.frames = 0;
    this.slow = 0;
    this.lights = false;

    fillHelp();
    this.bind();
    this.resize();
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => document.hidden && this.pause());
    addEventListener('blur', () => this.pause());
    $('view').addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.fatal('The graphics driver stopped. Reload the page to carry on.');
    });
  }

  // ------------------------------------------------------------- persistence

  load() {
    const base = { records: {}, truck: 'raja', route: 'deodar', quality: 'auto', assist: 0, physics: 2, volume: 0.8, pads: 'auto' };
    try {
      const save = { ...base, physics: 0, ...JSON.parse(localStorage.getItem(STORE) || '{}') };
      // Steering help used to be on for everyone. Since the realistic physics it is the player's choice.
      if (save.physics !== 2) Object.assign(save, { physics: 2, assist: 0 });
      return save;
    } catch {
      return base;
    }
  }

  store() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.save));
    } catch {
      // Private browsing: the game still works, scores just are not kept.
    }
  }

  get quality() {
    const q = this.save.quality;
    return QUALITY[q === 'auto' ? (touchDevice ? 'medium' : 'high') : q];
  }

  // ----------------------------------------------------------------- loading

  progress(f, text) {
    $('load-bar').style.width = `${Math.round(f * 100)}%`;
    if (text) $('load-text').textContent = text;
  }

  fatal(text) {
    this.state = 'dead';
    this.show('loading');
    $('load-text').textContent = text;
    $('load-tip').textContent = '';
  }

  async loadRoute(index) {
    const key = `${index}-${this.save.quality}`;
    if (this.worldKey === key) return;
    this.state = 'loading';
    this.show('loading');
    $('load-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    this.progress(0.02, 'Reading the map');
    await new Promise((r) => setTimeout(r, 30));
    this.run = null;
    this.model?.dispose();
    this.model = null;
    this.world?.dispose();
    this.effects && this.scene.remove(this.effects.points, this.effects.marks, this.effects.rocks);
    if (!this.sky || this.skyQuality !== this.save.quality) {
      if (this.sky) this.scene.clear();
      this.sky = new Sky(this.scene, this.renderer, this.quality);
      this.sky.onThunder = (d) => this.audio.thunder(d);
      this.skyQuality = this.save.quality;
    }
    this.effects = new Effects(this.scene, this.quality);
    const route = ROUTES[index];
    this.roads[index] = buildRoad(route);
    this.terrain = new Terrain(this.roads[index]);
    this.world = new World(this.scene, this.terrain, this.quality);
    // The warning signs need to know where rocks will fall.
    this.world.rockfalls = new Run({ terrain: this.terrain, route, job: route.jobs[0], truck: TRUCKS[0] }).rockfalls;
    await this.world.build((f, t) => this.progress(f, t));
    this.worldKey = key;
    this.routeIndex = index;
    this.newRun(route.jobs[0]);
    this.progress(0.96, 'Warming up');
    await new Promise((r) => setTimeout(r, 30));
    this.sky.setRoute(route, this.run.weather());
    this.resize();
    this.rig.reset();
    this.rig.update(0.016, this.run);
    this.sky.update(0.016, this.run.weather(), this.run.truck.pos, this.camera, 0);
    this.renderer.compile(this.scene, this.camera);
    this.progress(1);
  }

  newRun(job) {
    const spec = TRUCKS[this.truckIndex];
    if (this.run) this.world.repairRails();
    if (this.run) this.run.road.rail.set(this.run.railsAtStart);
    this.run = new Run({ terrain: this.terrain, route: this.terrain.route, job, truck: spec, assist: this.save.assist });
    if (!this.model || this.model.spec !== spec) {
      this.model?.dispose();
      this.model = new TruckModel(spec, job.look);
      this.scene.add(this.model.group);
    } else this.model.setCargo(job.look);
    this.model.group.traverse((o) => (o.frustumCulled = false));
    this.effects.clear();
  }

  // ------------------------------------------------------------------- menus

  show(name) {
    this.screen = name;
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== `s-${name}`;
    $('hud').hidden = !['driving', 'count', 'pause'].includes(this.state) && name !== null;
  }

  overlay(name, back) {
    this.back = back;
    this.show(name);
  }

  bind() {
    const on = (id, fn) =>
      $(id).addEventListener('click', () => {
        this.audio.start();
        this.audio.click();
        fn();
      });
    on('b-play', () => {
      if (touchDevice && document.fullscreenEnabled) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
      this.garage();
    });
    on('b-help', () => this.overlay('help', 'title'));
    on('b-settings', () => this.settings('title'));
    on('g-back', () => this.title());
    on('g-prev', () => this.pickTruck(-1));
    on('g-next', () => this.pickTruck(1));
    on('g-next-step', () => this.routes());
    on('r-back', () => this.garage());
    on('p-resume', () => this.resume());
    on('p-recover', () => this.recover());
    on('p-restart', () => this.restart());
    on('p-help', () => this.overlay('help', 'pause'));
    on('p-settings', () => this.settings('pause'));
    on('p-menu', () => this.title());
    on('h-close', () => this.show(this.back));
    on('set-close', () => {
      this.store();
      this.show(this.back);
      if (this.back === 'title' && this.worldKey !== `${this.routeIndex}-${this.save.quality}`) this.loadRoute(this.routeIndex).then(() => this.title());
    });
    on('o-restart', () => this.restart());
    on('o-menu', () => this.title());
    on('o-main', () => (this.run.state === 'delivered' ? this.nextJob() : this.recover()));
  }

  title() {
    this.state = 'title';
    this.audio.running(false);
    this.input.enabled = false;
    this.lights = false;
    this.newRun(this.terrain.route.jobs[0]);
    this.run.truck.reset(this.run.road.startS + 90);
    this.run.start();
    this.demo = {};
    this.camera.clearViewOffset();
    this.rig.reset();
    this.rig.view = 3;
    const all = Object.values(this.save.records);
    $('title-record').textContent = all.length ? `${all.length} of ${ROUTES.length * 3} deliveries done, ${all.reduce((a, r) => a + r.stars, 0)} stars earned` : '';
    this.show('title');
  }

  garage() {
    this.state = 'garage';
    this.lights = false;
    this.newRun(this.terrain.route.jobs[0]);
    this.rig.reset();
    this.fillTruck();
    this.show('garage');
  }

  pickTruck(step) {
    this.truckIndex = (this.truckIndex + step + TRUCKS.length) % TRUCKS.length;
    this.save.truck = TRUCKS[this.truckIndex].id;
    this.store();
    this.newRun(this.terrain.route.jobs[0]);
    this.fillTruck();
  }

  fillTruck() {
    const t = TRUCKS[this.truckIndex];
    $('g-name').textContent = t.name;
    $('g-kind').textContent = t.kind;
    $('g-blurb').textContent = t.blurb;
    $('g-stats').innerHTML = Object.entries(t.stats)
      .map(([k, v]) => `<div><span>${k[0].toUpperCase()}${k.slice(1)}</span><i style="--v:${v * 20}%" role="img" aria-label="${v} of 5"></i></div>`)
      .join('');
  }

  routes() {
    this.state = 'routes';
    $('r-list').innerHTML = ROUTES.map((r, i) => {
      const road = this.roads[i];
      const got = r.jobs.reduce((a, j) => a + (this.save.records[`${r.id}-${j.id}`]?.stars || 0), 0);
      return `<button class="route" data-i="${i}" aria-pressed="${i === this.routeIndex}">
        <span class="name">${r.name}</span>
        <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path d="${profilePath(road)}"/></svg>
        <span class="meta"><span>${r.level}</span><span>${((road.finishS - road.startS) / 1000).toFixed(1)} km</span><span>${r.twin ? `2 × ${r.width} m` : r.width < 4.5 ? `${r.width.toFixed(1)} m road` : `${Math.round(road.steepest * 100)}% max`}</span><span>${got}/9 stars</span></span>
        <p>${r.blurb}</p></button>`;
    }).join('');
    for (const el of document.querySelectorAll('.route')) {
      el.addEventListener('click', () => {
        this.routePick = Number(el.dataset.i);
        this.audio.click();
        for (const o of document.querySelectorAll('.route')) o.setAttribute('aria-pressed', o === el);
        this.fillJobs();
      });
    }
    this.routePick = this.routeIndex;
    this.fillJobs();
    this.show('routes');
    document.querySelector('.route[aria-pressed=true]').scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  fillJobs() {
    const r = ROUTES[this.routePick];
    $('r-jobs').innerHTML = r.jobs
      .map((j, i) => {
        const rec = this.save.records[`${r.id}-${j.id}`];
        return `<div class="job"><h3>${j.cargo}</h3><p>${j.note}</p>
        <p class="facts">${(j.mass / 1000).toFixed(1)} t, target ${clock(j.par)}, ${j.fragile >= 1 ? 'fragile' : j.fragile > 0.45 ? 'handle with care' : 'sturdy'}</p>
        <div class="foot"><span class="stars">${stars(rec?.stars || 0)}</span><button class="primary" data-j="${i}">Drive</button></div></div>`;
      })
      .join('');
    for (const b of document.querySelectorAll('#r-jobs button')) {
      b.addEventListener('click', () => {
        this.audio.start();
        this.audio.click();
        this.jobIndex = Number(b.dataset.j);
        this.begin(this.routePick);
      });
    }
  }

  settings(back) {
    const rows = [
      ['quality', 'Graphics', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]],
      ['assist', 'Steering help', [[0, 'Off'], [0.3, 'Light'], [0.6, 'Strong']]],
      ['volume', 'Sound', [[0, 'Off'], [0.4, 'Low'], [0.8, 'Full']]],
      ['pads', 'On-screen controls', [['auto', 'Auto'], ['on', 'Always'], ['off', 'Never']]],
    ];
    $('set-list').innerHTML = rows
      .map(([key, label, opts]) => `<div class="setting"><span>${label}</span><div class="choice">${opts.map(([v, t]) => `<button data-key="${key}" data-v="${v}" aria-pressed="${this.save[key] === v}">${t}</button>`).join('')}</div></div>`)
      .join('');
    for (const b of document.querySelectorAll('#set-list button')) {
      b.addEventListener('click', () => {
        const { key, v } = b.dataset;
        this.save[key] = key === 'assist' || key === 'volume' ? Number(v) : v;
        for (const o of document.querySelectorAll(`#set-list [data-key=${key}]`)) o.setAttribute('aria-pressed', o === b);
        this.audio.setVolume(this.save.volume);
        this.audio.click();
        if (this.run) this.run.assist = this.save.assist;
        this.scale = 1;
        this.showPads();
        this.resize();
      });
    }
    this.overlay('settings', back);
  }

  // ----------------------------------------------------------------- driving

  async begin(index) {
    this.save.route = ROUTES[index].id;
    this.store();
    await this.loadRoute(index);
    if (this.state === 'dead') return;
    this.newRun(ROUTES[index].jobs[this.jobIndex]);
    this.startRun();
  }

  startRun() {
    this.camera.clearViewOffset();
    this.rig.reset();
    this.rig.view = this.driveView ?? 0;
    this.sky.setRoute(this.terrain.route, this.run.weather());
    this.hud.setRun(this.run);
    this.input.reset();
    this.input.enabled = true;
    this.state = 'count';
    this.countdown = 3.2;
    this.lastCount = 4;
    this.over = 0;
    this.manualLights = null;
    this.showPads();
    this.show(null);
    this.hud.update(this.run, 0);
    this.hud.toast(`Deliver: ${this.run.job.cargo.toLowerCase()}`, true, 2.6);
    this.audio.running(true);
    this.keepAwake();
  }

  async keepAwake() {
    try {
      this.wake = await navigator.wakeLock?.request('screen');
    } catch {
      // Not allowed here; the screen may dim.
    }
  }

  showPads() {
    const p = this.save.pads;
    document.body.classList.toggle('touch', p === 'on' || (p === 'auto' && (touchDevice || this.touched)));
  }

  action(a, on) {
    if (a === 'pause') {
      if (this.state === 'driving' || this.state === 'count') this.pause();
      else if (this.state === 'pause' && this.screen === 'pause') this.resume();
      return;
    }
    if (a === 'horn') return this.audio.horn(on && this.state === 'driving');
    if (this.state !== 'driving') return;
    if (a === 'camera') {
      this.hud.toast(`${this.rig.next().name} camera`, false, 1.2);
      this.driveView = this.rig.view;
    } else if (a === 'lights') this.manualLights = !this.lights;
    else if (a === 'recover') this.recover();
    else if (a === 'gear') this.hud.toast(this.input.dir > 0 ? 'Drive' : 'Reverse', false, 1);
  }

  pause() {
    if (this.state !== 'driving' && this.state !== 'count') return;
    this.before = this.state;
    this.state = 'pause';
    this.input.release();
    this.audio.running(false);
    this.show('pause');
  }

  resume() {
    this.state = this.before;
    this.audio.running(true);
    this.show(null);
  }

  recover() {
    this.run.recover();
    this.input.reset();
    this.input.enabled = true;
    this.rig.reset();
    this.rig.view = this.driveView ?? 0;
    this.state = 'driving';
    this.over = 0;
    this.effects.clear();
    this.audio.running(true);
    this.show(null);
    this.hud.toast(`Back at ${this.run.next ? `checkpoint ${this.run.next}` : 'the start'}, 15 seconds lost`);
  }

  restart() {
    this.newRun(this.run.job);
    this.startRun();
  }

  nextJob() {
    if (this.jobIndex < 2) this.jobIndex++;
    else {
      this.jobIndex = 0;
      this.routePick = (this.routeIndex + 1) % ROUTES.length;
      return this.begin(this.routePick);
    }
    this.newRun(this.terrain.route.jobs[this.jobIndex]);
    this.startRun();
  }

  finish() {
    const run = this.run;
    this.state = 'over';
    this.input.enabled = false;
    this.input.release();
    this.audio.running(false);
    this.wake?.release?.().catch(() => {});
    let record = false;
    if (run.state === 'delivered') {
      const key = `${run.route.id}-${run.job.id}`;
      const old = this.save.records[key];
      record = !old || run.score > old.score;
      this.save.records[key] = {
        score: Math.max(run.score, old?.score || 0),
        stars: Math.max(run.stars, old?.stars || 0),
        time: Math.min(run.time, old?.time || Infinity),
      };
      this.store();
      this.audio.win();
    } else this.audio.lose();
    fillResult(run, record);
    this.show('over');
  }

  events() {
    const run = this.run;
    const loud = this.state === 'driving' || this.state === 'over';
    for (const e of run.events) {
      if (e.type === 'rail') this.world.breakRail(e.from, e.to);
      if (e.type === 'hit') this.effects.burst(e);
      if (e.type === 'rockhit') this.effects.rockDust(e);
      if (!loud) continue;
      if (e.type === 'hit') {
        this.audio.hit(e.speed);
        this.rig.kick(e.speed * 0.4);
        if (e.speed > 2) navigator.vibrate?.(Math.min(120, e.speed * 20));
      } else if (e.type === 'scrape') this.audio.scrape();
      else if (e.type === 'shift') this.audio.gear();
      else if (e.type === 'rockfall') this.audio.rumble();
      else if (e.type === 'rockhit' && e.speed > 4) this.audio.hit(1.5);
      else if (e.type === 'rail') this.hud.toast('Barrier gone');
      else if (e.type === 'checkpoint') {
        this.audio.checkpoint();
        this.hud.toast(`Checkpoint ${e.index} of ${run.road.checkpoints.length}`, true);
      } else if (e.type === 'fall') this.hud.toast('Over the edge!', true, 4);
    }
    run.events.length = 0;
  }

  // -------------------------------------------------------------------- frame

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    const cap = this.quality.pixels;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, cap) * this.scale);
    this.renderer.setSize(w, h, false);
    this.rig.aspect = w / h;
    this.rig.fresh = true;
  }

  /** Lowers the resolution when frames run late, and raises it again when there is room. */
  adapt(dt) {
    this.frames++;
    this.slow += dt;
    if (this.slow < 1.5) return;
    const fps = this.frames / this.slow;
    this.frames = this.slow = 0;
    const old = this.scale;
    if (fps < 42) this.scale = Math.max(0.5, this.scale - 0.12);
    else if (fps > 57) this.scale = Math.min(1, this.scale + 0.06);
    if (this.scale !== old) this.resize();
  }

  frame(dt) {
    if (this.state === 'loading' || this.state === 'dead' || !this.run) return;
    const run = this.run;
    const t = run.truck;
    const paused = this.state === 'pause';
    const step = paused ? 0 : dt;

    if (this.state === 'title') {
      run.auto.control(this.demo);
      run.update(step, this.demo);
      if (run.state !== 'driving' || run.remaining < 60) this.title();
    } else if (this.state === 'count') {
      this.countdown -= step;
      const n = Math.ceil(this.countdown - 0.2);
      if (n !== this.lastCount && n >= 0) {
        this.lastCount = n;
        $('count').textContent = n > 0 ? n : 'Go';
        this.audio.beep(n === 0);
      }
      run.update(step, this.input.read(0));
      if (this.countdown <= 0) {
        this.state = 'driving';
        run.start();
        this.rig.fresh = true;
        setTimeout(() => ($('count').textContent = ''), 600);
      }
    } else if (this.state === 'driving') {
      run.update(step, this.input.read(t.speed));
      if (run.state === 'delivered' || run.state === 'failed') {
        this.over += step;
        if (this.over > (run.state === 'failed' ? 0.9 : 0.6)) this.finish();
      }
    } else if (!paused) run.update(step, this.demo || {});
    if (this.run !== run) return;
    this.events();

    // Headlights come on by themselves in the dark.
    const kind = run.road.kind[t.loc.i] === 2;
    const dark = run.route.hour === 'dusk' || this.sky.now.fog > 0.006 || this.sky.now.rain > 0.35 || kind;
    this.lights = this.manualLights ?? dark;
    if (this.manualLights === dark) this.manualLights = null;

    const inside = (s) => run.road.spans.some((p) => p.value === 2 && s > p.from - 2 && s < p.to + 2);
    this.tunnel = inside(t.loc.s) ? 1 : inside(t.loc.s + 8) || inside(t.loc.s - 8) ? 0.35 : 0;

    this.model.sync(t, step, { lights: this.lights, cabin: this.rig.id === 'cabin' });
    const driving = this.state === 'driving' || paused || this.state === 'over';
    if (this.state === 'garage' || this.state === 'routes') this.rig.orbit(dt, t, this.rig.aspect < 0.8 ? 0.2 : 0.12);
    else if (this.state === 'count') this.rig.intro(step, run, clamp(1 - this.countdown / 3.2, 0, 1));
    else if (!paused) this.rig.update(step, run);
    if (this.state === 'title') this.rig.offset(this.rig.aspect < 0.8 ? 0 : -0.2, this.rig.aspect < 0.8 ? 0.2 : 0);
    const cabin = driving && this.rig.id === 'cabin' && !this.rig.fallen;
    this.model.setCabinView(cabin);
    if (cabin) this.model.drawGauges(t, run.fuel);

    this.sky.update(step, run.weather(), t.pos, this.camera, this.tunnel);
    this.world.update(step, this.camera, this.sky.wet);
    this.effects.update(step, run, this.model, this.sky, this.world.falls, this.camera, this.renderer.domElement.height);
    if (driving) this.hud.update(run, step);
    if (!paused) {
      let near = Infinity;
      for (const f of this.world.falls) near = Math.min(near, f.distanceTo(t.pos));
      this.audio.update(run, this.sky, near, cabin);
    }
    this.renderer.toneMappingExposure += (1.02 + this.tunnel * 0.35 - this.renderer.toneMappingExposure) * damp(2, step);
  }

  loop() {
    let last = performance.now();
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (this.manual) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (this.state === 'loading' || this.state === 'dead') return;
      this.frame(dt);
      if (this.screen !== 'routes') this.renderer.render(this.scene, this.camera);
      if (this.state === 'driving') this.adapt((now - (this.lastNow ?? now)) / 1000);
      this.lastNow = now;
    };
    requestAnimationFrame(tick);
  }
}

async function boot() {
  let game;
  try {
    game = new Game();
  } catch (e) {
    console.error(e);
    $('load-text').textContent = 'This browser cannot show 3D graphics. Turn on WebGL or try another browser.';
    return;
  }
  window.game = game;
  // Use touch controls as soon as someone touches the screen, whatever the device says it is.
  addEventListener('touchstart', () => {
    if (game.touched) return;
    game.touched = true;
    game.showPads();
  }, { passive: true });
  try {
    await Promise.race([Promise.all([600, 700].map((w) => document.fonts.load(`${w} 40px Khand`))), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    // The fallback font is fine.
  }
  await game.loadRoute(game.routeIndex);
  game.title();
  game.loop();
}

boot();
