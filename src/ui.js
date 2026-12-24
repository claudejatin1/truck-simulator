// Menus and the driving display.

import { clamp } from './noise.js';

export const $ = (id) => document.getElementById(id);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const num = (n) => Math.round(n).toLocaleString('en-US');
const STAR = '<path d="M12 1.8 15.2 8.6l7.3.9-5.4 5.1 1.4 7.4L12 18.3 5.5 22l1.4-7.4L1.5 9.5l7.3-.9z"/>';
export const stars = (n) => [1, 2, 3].map((i) => `<svg viewBox="0 0 24 24" class="${i <= n ? 'got' : ''}" aria-hidden="true">${STAR}</svg>`).join('');

const ICONS = {
  left: 'M32 40V22a10 10 0 0 0-20 0v10M5 26l7 8 7-8',
  right: 'M16 40V22a10 10 0 0 1 20 0v10M29 26l7 8 7-8',
  bridge: 'M8 10l8 8v12l-8 8M40 10l-8 8v12l8 8',
  tunnel: 'M10 40V24a14 14 0 0 1 28 0v16',
  up: 'M6 38h36V14z',
  down: 'M42 38H6V14z',
  rocks: 'M8 8v32h16zM32 16h.1M38 26h.1M34 36h.1',
  edge: 'M24 6v22M24 38v.1',
};

/** Elevation silhouette of a road as an SVG path in a 0..100 by 0..30 box. */
export function profilePath(road) {
  const span = Math.max(40, road.maxY - road.minY);
  let d = 'M0 30';
  for (let i = 0; i <= 100; i++) {
    const s = Math.round((i / 100) * (road.finishS - road.startS) + road.startS);
    d += `L${i} ${(27 - ((road.y[s] - road.minY) / span) * 25).toFixed(1)}`;
  }
  return `${d}L100 30Z`;
}

export class Hud {
  constructor() {
    this.cache = {};
    this.toastTime = 0;
    let t = '';
    for (let v = 0; v <= 100; v += 10) {
      const a = ((-130 + v * 2.6) * Math.PI) / 180;
      const sx = Math.sin(a);
      const sy = -Math.cos(a);
      const big = v % 20 === 0;
      t += `<line class="${big ? '' : 'minor'}" x1="${100 + sx * 86}" y1="${100 + sy * 86}" x2="${100 + sx * (big ? 74 : 79)}" y2="${100 + sy * (big ? 74 : 79)}"/>`;
      if (big) t += `<text x="${100 + sx * 60}" y="${100 + sy * 60}">${v}</text>`;
    }
    $('dial-ticks').innerHTML = t;
  }

  text(id, v) {
    if (this.cache[id] === v) return;
    this.cache[id] = v;
    $(id).textContent = v;
  }

  setRun(run) {
    const road = run.road;
    const path = profilePath(road);
    const flags = road.checkpoints.map((c) => `<div class="flag" style="left:${((c - road.startS) / (road.finishS - road.startS)) * 100}%"></div>`).join('');
    $('h-profile').innerHTML = `<svg viewBox="0 0 100 30" preserveAspectRatio="none"><clipPath id="pc"><rect id="pr" width="0" height="30"/></clipPath><path class="land" d="${path}"/><path class="done" d="${path}" clip-path="url(#pc)"/></svg>${flags}<div class="me"></div>`;
    this.flags = [...document.querySelectorAll('#h-profile .flag')];
    this.me = document.querySelector('#h-profile .me');
    this.rect = $('pr');
    this.text('h-par', `target ${clock(run.job.par)}`);
    this.hideToast();
    this.warned = 0;
  }

  bar(id, v, low, mid) {
    const key = `${id}${Math.round(v * 100)}`;
    if (this.cache[id] === key) return;
    this.cache[id] = key;
    const el = $(id);
    el.className = v < low ? 'low' : v < mid ? 'mid' : '';
    el.querySelector('u').style.transform = `scaleX(${clamp(v, 0, 1)})`;
  }

  update(run, dt) {
    const t = run.truck;
    const kmh = Math.abs(t.speed) * 3.6;
    this.text('h-time', clock(run.time));
    const left = run.remaining;
    this.text('h-left', left > 995 ? `${(left / 1000).toFixed(2)} km` : `${Math.round(left / 5) * 5} m`);
    this.text('h-score', num(run.score));
    this.text('h-combo', `safe driving x${run.combo}`);
    this.text('h-speed', String(Math.round(kmh)));
    this.text('h-gear', t.dir < 0 ? 'R' : kmh < 1 && t.throttle < 0.05 ? 'N' : String(t.gear));
    const g = Math.round(run.road.grade[t.loc.i] * 100);
    this.text('h-slope', `${g > 0 ? '+' : ''}${g}%`);
    $('dial-needle').style.transform = `rotate(${-130 + Math.min(100, kmh) * 2.6}deg)`;
    const rpm = clamp(t.rpm / 2600, 0, 1);
    const a = ((-130 + rpm * 260) * Math.PI) / 180;
    $('dial-rpm').setAttribute('d', `M${100 + Math.sin(-2.269) * 92} ${100 - Math.cos(-2.269) * 92}A92 92 0 ${rpm > 0.69 ? 1 : 0} 1 ${100 + Math.sin(a) * 92} ${100 - Math.cos(a) * 92}`);
    this.bar('bar-fuel', run.fuel / 100, 0.15, 0.35);
    this.bar('bar-truck', 1 - run.damage / 100, 0.3, 0.65);
    this.bar('bar-cargo', run.cargo / 100, 0.4, 0.75);
    this.bar('bar-brakes', 1 - t.brakeHeat, 0.4, 0.65);
    const p = run.progress * 100;
    this.me.style.left = `${p}%`;
    this.rect.setAttribute('width', p);
    this.flags.forEach((f, i) => f.classList.toggle('got', i < run.next));

    const danger = run.state === 'driving' ? run.edge : 0;
    const leftSide = t.loc.d > 0;
    $('edge-left').style.opacity = leftSide ? danger : 0;
    $('edge-right').style.opacity = leftSide ? 0 : danger;
    this.caution(run);
    if (this.toastTime > 0 && (this.toastTime -= dt) <= 0) this.hideToast();
  }

  caution(run) {
    const road = run.road;
    const s = run.truck.loc.s + run.truck.spec.length / 2;
    let show = null;
    const near = (from) => from - s;
    if (run.state !== 'driving') show = null;
    else if (run.edge > 0.55) show = ['edge', 'Too close to the edge', 'steer back', true];
    else if (run.rockfalls.some((f) => f.done && Math.abs(f.s - s) < 45) && run.rocks.some((r) => r.age < 7)) show = ['rocks', 'Falling rocks', 'stop or keep clear', true];
    else {
      const list = [];
      for (const h of road.hairpins) if (near(h.from) < 75 && near(h.to) > 12) list.push([near(h.from), h.value > 0 ? 'left' : 'right', `Hairpin ${h.value > 0 ? 'left' : 'right'}`]);
      for (const sp of road.spans) if (near(sp.from) < 65 && near(sp.from) > 0) list.push([near(sp.from), sp.value === 1 ? 'bridge' : 'tunnel', sp.value === 1 ? 'Narrow bridge' : 'Tunnel']);
      list.sort((a, b) => a[0] - b[0]);
      if (list.length) show = [list[0][1], list[0][2], list[0][0] > 3 ? `${Math.ceil(list[0][0] / 5) * 5} m` : 'now', false];
      else {
        const i = Math.min(road.n - 1, Math.round(s + 25));
        const g = road.grade[i];
        if (g < -0.1 && road.grade[Math.round(run.truck.loc.i)] > -0.08) show = ['down', 'Steep descent', `${Math.round(-g * 100)}%, use a low gear`, false];
        else if (run.truck.brakeHeat > 0.6) show = ['edge', 'Brakes are fading', 'ease off, let the engine hold', true];
      }
    }
    const el = $('caution');
    const key = show ? show.join() : '';
    if (this.cache.caution === key) return;
    this.cache.caution = key;
    el.hidden = !show;
    if (!show) return;
    $('caution-icon').setAttribute('d', ICONS[show[0]]);
    $('caution-text').textContent = show[1];
    $('caution-dist').textContent = show[2];
    el.classList.toggle('alarm', show[3]);
  }

  toast(text, big = false, time = 2.4) {
    const el = $('toast');
    el.textContent = text;
    el.className = `toast show${big ? ' big' : ''}`;
    this.toastTime = time;
  }

  hideToast() {
    this.toastTime = 0;
    $('toast').classList.remove('show');
  }
}

export function fillHelp() {
  const rows = (list) => list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('help-keys').innerHTML = rows([
    ['W or Up', 'Accelerate'], ['S or Down', 'Brake, then reverse'], ['A, D or arrows', 'Steer'], ['Shift', 'Hold for small steering corrections'], ['Space', 'Handbrake'],
    ['C', 'Change camera'], ['H', 'Horn'], ['L', 'Headlights'], ['R', 'Back to checkpoint'], ['P or Esc', 'Pause'],
  ]);
  $('help-touch').innerHTML = rows([
    ['Arrows', 'Steer. The further out you press, the more it turns'], ['Go', 'Accelerate in the chosen gear'], ['Brake', 'Slow down and stop'], ['R', 'Switch between forward and reverse'],
    ['P', 'Handbrake on or off'], ['Top right', 'Pause, camera and horn'],
  ]);
}

export function fillResult(run, record) {
  const won = run.state === 'delivered';
  $('over-panel').classList.toggle('good', won);
  $('o-title').textContent = won ? 'Cargo delivered' : 'Game over';
  $('o-reason').textContent = won ? `${run.job.cargo} to ${run.route.name} in ${clock(run.time)}. Target was ${clock(run.job.par)}.` : run.reason;
  $('o-stars').innerHTML = won ? stars(run.stars) : '';
  $('o-stars').hidden = !won;
  const rows = [];
  if (won) {
    const b = run.breakdown;
    rows.push(['Distance', b.distance], ['Safe driving', b.safe], ['Checkpoints', b.checkpoints], ['Time', b.time], [`Cargo, ${Math.round(run.cargo)}% intact`, b.cargo], [`Truck, ${Math.round(100 - run.damage)}% intact`, b.condition]);
    if (b.recoveries) rows.push(['Recoveries', b.recoveries]);
  } else {
    rows.push(['Distance covered', `${Math.round(run.progress * 100)}%`], ['Time', clock(run.time)], ['Checkpoints', `${run.next} of ${run.road.checkpoints.length}`]);
  }
  $('o-table').innerHTML =
    rows.map(([k, v]) => `<tr><td>${k}</td><td>${typeof v === 'number' ? num(v) : v}</td></tr>`).join('') +
    `<tr class="total"><td>${record ? 'New best score' : 'Score'}</td><td>${num(run.score)}</td></tr>`;
  $('o-main').textContent = won ? 'Next delivery' : 'Back to checkpoint';
}

export { clock, num };
