import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { version } from '../scripts/version.mjs';
import { ROUTES } from '../src/routes.js';
import { TRUCKS } from '../src/trucks.js';
import { terrainFor } from './helpers.mjs';

for (const route of ROUTES) {
  test(`${route.name}: road is sound`, () => {
    const T = terrainFor(route);
    const r = T.road;
    for (const a of [r.x, r.y, r.z, r.h]) assert.ok(a.every(Number.isFinite));
    for (let i = 0; i < r.n; i += 3) {
      for (let j = i + 55; j < r.n; j += 3) {
        const gap = Math.hypot(r.x[i] - r.x[j], r.z[i] - r.z[j]) - r.hw[i] - r.hw[j] - Math.abs(r.y[i] - r.y[j]) * 0.25;
        assert.ok(gap > 10, `legs at ${i} and ${j} are too close (${gap.toFixed(1)} m)`);
      }
    }
    assert.equal(r.checkpoints.length, route.checkpoints);
    r.checkpoints.reduce((a, b) => (assert.ok(b > a + 60), b), r.startS);
    assert.ok(r.checkpoints.at(-1) < r.finishS - 60);
  });

  test(`${route.name}: ground never covers the tarmac and cliffs are real`, () => {
    const T = terrainFor(route);
    const r = T.road;
    let deepest = 0;
    let cliffs = 0;
    let samples = 0;
    for (let s = 60; s < r.n - 60; s += 2) {
      if (r.kind[s]) continue;
      // The hillside is cut open around tunnel mouths, so the raw height map does not apply there.
      if (r.spans.some((t) => t.value === 2 && s > t.from - 4 && s < t.to + 4)) continue;
      for (const f of [-1, -0.5, 0, 0.5, 1]) {
        const p = r.point(s, f * r.hw[s], {});
        assert.ok(T.sample(p.x, p.z) < p.y + 0.02, `terrain pokes through at ${s}, ${f}`);
      }
      const p = r.point(s, -r.side[s] * (r.hw[s] + 14), {});
      const drop = r.y[s] - T.sample(p.x, p.z);
      deepest = Math.max(deepest, drop);
      samples++;
      if (drop > 6) cliffs++;
    }
    assert.ok(deepest > 10, `deepest drop only ${deepest}`);
    if (route.cliff === 1) assert.ok(cliffs / samples > 0.6, `only ${Math.round((cliffs / samples) * 100)}% cliff`);
  });
}

test('routes get narrower, and steeper up to the thin ones', () => {
  const roads = ROUTES.map((r) => terrainFor(r).road);
  for (let i = 1; i < ROUTES.length; i++) {
    assert.ok(ROUTES[i].width < ROUTES[i - 1].width);
    if (ROUTES[i].width > 4.5) assert.ok(roads[i].steepest > roads[i - 1].steepest);
  }
  // Two trucks can never pass each other on the hard routes.
  const widest = Math.max(...TRUCKS.map((t) => t.width));
  assert.ok(ROUTES.at(-1).width < widest * 2);
  // Every road has to carry the tyres of every truck, with visible ground only.
  for (const r of roads) {
    for (const t of TRUCKS) for (let s = 0; s < r.n; s++) {
      const x = t.track / 2;
      assert.ok(x < r.hw[s] + r.edge[s] && x > r.gap[s], `${r.route.name} at ${s} m, ${t.name}`);
    }
  }
});

test('two-track roads keep their width through the hairpins', () => {
  for (const route of ROUTES.filter((r) => r.twin)) {
    const r = terrainFor(route).road;
    assert.ok(r.hairpins.length >= 2);
    for (const h of r.hairpins) for (let s = h.from; s <= h.to; s++) assert.ok(Math.abs(r.hw[s] - r.gap[s] - route.width) < 0.001);
  }
});

test('ridge legs drop away on both sides', () => {
  for (const route of ROUTES) {
    const T = terrainFor(route);
    const r = T.road;
    let ridge = 0;
    let open = 0;
    for (let s = 60; s < r.n - 60; s += 2) {
      if (r.ridge[s] < 0.95 || r.kind[s]) continue;
      ridge++;
      const drop = [-1, 1].map((k) => {
        const p = r.point(s, k * (r.hw[s] + 6), {});
        return r.y[s] - T.sample(p.x, p.z);
      });
      if (Math.min(...drop) > 4) open++;
    }
    if (route.plan.some((p) => p.ridge)) assert.ok(open / ridge > 0.8, `${route.name}: ${open} of ${ridge}`);
    else assert.equal(ridge, 0);
  }
});

test('version.json matches the published files', () => {
  const at = (p) => new URL(`../${p}`, import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(at('version.json'), 'utf8')), version(), 'run npm run build');
});
