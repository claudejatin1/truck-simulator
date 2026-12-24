// All sound is synthesised with Web Audio: diesel engine, horn, air brakes, tyres,
// brake squeal, crashes, wind, rain, thunder and waterfalls.

import { clamp } from './noise.js';

export class Audio {
  constructor() {
    this.volume = 0.8;
    this.ctx = null;
  }

  /** Must be called from a tap or key press. */
  start() {
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    this.master.connect(comp).connect(ctx.destination);
    this.drive = ctx.createGain(); // everything that stops when the game pauses
    this.drive.gain.value = 0;
    this.drive.connect(this.master);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.buildEngine();
    this.road = this.hiss('lowpass', 420, 0.7);
    this.skid = this.hiss('bandpass', 1250, 5);
    this.wind = this.hiss('bandpass', 380, 0.8);
    this.rain = this.hiss('highpass', 2600, 0.4);
    this.falls = this.hiss('lowpass', 900, 0.5);
    this.squeal = this.tone('triangle', 1850);
    this.squeal2 = this.tone('triangle', 2470);
    this.lastBrake = 0;
    ctx.resume();
  }

  hiss(type, freq, Q) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = Q;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.drive);
    src.start(0, Math.random() * 2);
    return { f, g };
  }

  tone(type, freq) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    o.connect(g).connect(this.drive);
    o.start();
    return { o, g };
  }

  buildEngine() {
    const ctx = this.ctx;
    const mix = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 511.5 - 1) * 2.6;
      curve[i] = Math.tanh(x + 0.18 * x * x);
    }
    shaper.curve = curve;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 0.9;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 130;
    body.Q.value = 1.1;
    body.gain.value = 8;
    const out = ctx.createGain();
    out.gain.value = 0;
    mix.connect(shaper).connect(tone).connect(body).connect(out).connect(this.drive);
    // Harmonics of the firing rate; the odd low ones give the uneven diesel throb.
    this.osc = [[0.5, 'sawtooth', 0.34], [1, 'sawtooth', 0.5], [1.503, 'triangle', 0.22], [2, 'square', 0.12], [3.01, 'sawtooth', 0.08]].map(([ratio, type, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(mix);
      o.start();
      return { o, ratio };
    });
    // Injector clatter: noise chopped at the firing rate.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1700;
    bp.Q.value = 0.8;
    const chop = ctx.createGain();
    chop.gain.value = 0;
    const lfo = ctx.createOscillator();
    lfo.type = 'sawtooth';
    const depth = ctx.createGain();
    depth.gain.value = 0.05;
    lfo.connect(depth).connect(chop.gain);
    src.connect(bp).connect(chop).connect(out);
    src.start();
    lfo.start();
    this.engine = { out, tone, lfo, depth };
    const turbo = this.tone('sine', 3000);
    this.turbo = turbo;
  }

  setVolume(v) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  running(on) {
    if (this.ctx) this.drive.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, on ? 0.15 : 0.08);
    if (!on) this.horn(false);
  }

  update(run, sky, near, cabin) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const set = (p, v, t = 0.06) => p.setTargetAtTime(v, now, t);
    const t = run.truck;
    const v = Math.abs(t.speed);
    const fire = (t.rpm / 60) * 3; // six cylinders, four strokes
    const heavy = 0.9 + t.mass / 60000;
    for (const { o, ratio } of this.osc) set(o.frequency, (fire * ratio) / heavy, 0.04);
    const dead = run.fuel <= 0 ? 0 : 1;
    set(this.engine.out.gain, dead * (0.13 + t.load * 0.17) * (cabin ? 0.8 : 1));
    set(this.engine.tone.frequency, (cabin ? 260 : 420) + t.load * 900 + t.rpm * 0.28);
    set(this.engine.lfo.frequency, fire);
    set(this.engine.depth.gain, 0.05 + t.load * 0.07);
    set(this.turbo.o.frequency, 1500 + t.rpm * 1.9, 0.25);
    set(this.turbo.g.gain, dead * t.load * 0.006 * clamp((t.rpm - 1000) / 900, 0, 1), 0.3);

    let skid = 0;
    let ground = 0;
    for (const w of t.wheels) {
      if (!w.ground) continue;
      ground = 1;
      skid = Math.max(skid, w.skid, w.slip * 0.6);
    }
    const loose = run.route.surface !== 'asphalt';
    set(this.road.g.gain, ground * clamp(v / 14, 0, 1) * (loose ? 0.3 : 0.16));
    set(this.road.f.frequency, 220 + v * 38);
    set(this.skid.f.frequency, loose ? 700 : 1150 + skid * 300);
    set(this.skid.g.gain, skid * (loose ? 0.2 : 0.42) * (1 - sky.wet * 0.5));
    const sq = t.brake > 0.35 && v > 0.8 && v < 7 && ground ? (t.brake - 0.3) * 0.02 : 0;
    set(this.squeal.g.gain, sq);
    set(this.squeal2.g.gain, sq * 0.6);
    set(this.squeal.o.frequency, 1750 + v * 22);

    // Air brakes sigh when released.
    if (this.lastBrake > 0.5 && t.brake < 0.4) this.burst(0.35, 'highpass', 2800, 0.13);
    this.lastBrake = t.brake;

    const inside = 1 - sky.tunnel;
    set(this.wind.g.gain, (0.02 + sky.now.wind * 0.12 + v * 0.0022) * inside, 0.4);
    set(this.wind.f.frequency, 300 + sky.now.wind * 260 + Math.sin(now * 0.7) * 90, 0.4);
    set(this.rain.g.gain, sky.now.rain * (cabin ? 0.13 : 0.09) * inside, 0.4);
    set(this.falls.g.gain, clamp(1 - near / 120, 0, 1) ** 2 * 0.5, 0.2);
  }

  burst(time, type, freq, level, sweep = 1) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, now);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), now + time);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + time);
    src.connect(f).connect(g).connect(this.master);
    src.start(now, Math.random());
    src.stop(now + time + 0.05);
  }

  ping(freq, at, time, level, type = 'sine') {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(level, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0006, now + time);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + time + 0.05);
  }

  horn(on) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (on && !this.hornNodes) {
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.05);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1900;
      f.connect(g).connect(this.master);
      const list = [233, 294, 349, 466].map((hz, i) => {
        const o = this.ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(hz * 0.94, now);
        o.frequency.linearRampToValueAtTime(hz, now + 0.07);
        o.detune.value = (i - 1.5) * 5;
        o.connect(f);
        o.start();
        return o;
      });
      this.hornNodes = { g, list };
    } else if (!on && this.hornNodes) {
      const { g, list } = this.hornNodes;
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0, now, 0.045);
      list.forEach((o) => o.stop(now + 0.3));
      this.hornNodes = null;
    }
  }

  hit(speed) {
    const k = clamp(speed / 7, 0.08, 1);
    this.burst(0.25 + k * 0.5, 'lowpass', 900 + k * 1600, 0.25 + k * 0.7, 0.12);
    if (k > 0.2) {
      this.burst(0.18 + k * 0.3, 'bandpass', 2600, k * 0.3, 0.5);
      for (const f of [310, 523, 811]) this.ping(f * (0.9 + Math.random() * 0.2), 0, 0.3 + k * 0.4, k * 0.07, 'triangle');
    }
  }

  scrape() {
    const now = this.ctx?.currentTime ?? 0;
    if (now - (this.lastScrape ?? -1) < 0.09) return;
    this.lastScrape = now;
    this.burst(0.16, 'bandpass', 1900 + Math.random() * 900, 0.16);
  }

  thunder(delay) {
    setTimeout(() => {
      this.burst(0.5, 'lowpass', 1400, 0.5, 0.1);
      this.burst(3.4, 'lowpass', 190, 0.95, 0.25);
    }, delay * 1000);
  }

  gear() {
    this.burst(0.09, 'bandpass', 420, 0.22, 0.6);
  }
  click() {
    this.ping(540, 0, 0.07, 0.07, 'triangle');
  }
  beep(high) {
    this.ping(high ? 880 : 440, 0, high ? 0.5 : 0.18, 0.14, 'triangle');
  }
  checkpoint() {
    [523, 659, 784].forEach((f, i) => this.ping(f, i * 0.09, 0.5, 0.12, 'triangle'));
  }
  win() {
    [392, 523, 659, 784, 1047].forEach((f, i) => this.ping(f, i * 0.13, 0.9, 0.13, 'triangle'));
  }
  lose() {
    [330, 294, 233, 175].forEach((f, i) => this.ping(f, i * 0.2, 0.7, 0.13, 'triangle'));
  }
  rumble() {
    this.burst(2, 'lowpass', 260, 0.8, 0.4);
  }
}
