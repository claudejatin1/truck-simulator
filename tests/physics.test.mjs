import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES } from '../src/routes.js';
import { TRUCKS } from '../src/trucks.js';
import { makeRun, openCliff, pedals, simulate } from './helpers.mjs';

const steep = ROUTES[2];

for (const truck of TRUCKS) {
  test(`${truck.name}: handbrake holds on a steep hill, letting go rolls back`, () => {
    const run = makeRun(steep, truck, steep.jobs[1]);
    const s = openCliff(run.road);
    run.truck.reset(s);
    simulate(run, 6, pedals({ hand: true }));
    assert.ok(Math.abs(run.truck.loc.s - s) < 0.6, 'moved while parked');
    simulate(run, 3, pedals());
    assert.ok(run.truck.speed < -0.8, `speed ${run.truck.speed}`);
  });

  test(`${truck.name}: climbs, but slower than on the flat`, () => {
    const flat = makeRun(ROUTES[0], truck, ROUTES[0].jobs[1]);
    simulate(flat, 5, (r) => pedals({ throttle: 1, steer: r.auto.steer() }));
    const hill = makeRun(steep, truck, steep.jobs[1]);
    hill.truck.reset(openCliff(hill.road));
    simulate(hill, 5, (r) => pedals({ throttle: 1, steer: r.auto.steer() }));
    assert.ok(hill.truck.speed > 1.5);
    assert.ok(hill.truck.speed < flat.truck.speed * 0.85, `${hill.truck.speed} against ${flat.truck.speed}`);
  });

  test(`${truck.name}: steering off an open edge ends in a fall`, () => {
    const run = makeRun(steep, truck, steep.jobs[1]);
    const s = openCliff(run.road);
    run.truck.reset(s);
    run.best = s;
    const y = run.truck.pos.y;
    simulate(run, 20, pedals({ throttle: 1, steer: -run.road.side[s] }));
    assert.equal(run.state, 'failed');
    assert.match(run.reason, /edge|rolled|wrecked/);
    assert.ok(run.truck.pos.y < y - 6, `only dropped ${y - run.truck.pos.y} m`);
  });
}

test('brakes stop the truck, reverse goes backwards, wheels turn', () => {
  const run = makeRun();
  simulate(run, 5, pedals({ throttle: 1 }));
  const v = run.truck.speed;
  assert.ok(v > 3);
  assert.ok(run.truck.wheels[0].spin > 5);
  simulate(run, 3, pedals({ brake: 1 }));
  assert.ok(Math.abs(run.truck.speed) < 0.1);
  simulate(run, 2, pedals({ throttle: 1, dir: -1 }));
  assert.ok(run.truck.speed < -1);
  assert.equal(run.truck.gear, -1);
});

test('steering left turns left', () => {
  const run = makeRun();
  const h = Math.atan2(run.truck.forward.x, run.truck.forward.z);
  simulate(run, 2.5, pedals({ throttle: 1, steer: 1 }));
  assert.ok(Math.atan2(run.truck.forward.x, run.truck.forward.z) > h + 0.1);
});

test('crash barriers hold at low speed and hurt the truck', () => {
  const run = makeRun();
  const r = run.road;
  let s = 60;
  while (!(r.rail[s] && r.rail[s + 14] && !r.kind[s] && Math.abs(r.k[s]) < 0.01)) s++;
  run.truck.reset(s);
  run.best = s;
  simulate(run, 3.2, pedals({ throttle: 0.6, steer: -r.side[s] * 0.6 }));
  assert.equal(run.state, 'driving');
  assert.ok(Math.abs(run.truck.loc.d) < run.truck.loc.hw + 0.6);
  assert.ok(run.damage > 0);
});

test('an empty tank ends the run, and a checkpoint restart brings the truck back', () => {
  const run = makeRun(ROUTES[1]);
  run.fuel = 0;
  simulate(run, 30, pedals({ throttle: 1 }));
  assert.equal(run.reason, 'You ran out of fuel.');
  run.next = 1;
  run.recover();
  assert.equal(run.state, 'driving');
  assert.ok(run.fuel >= 45);
  assert.equal(Math.round(run.truck.loc.s), run.road.checkpoints[0]);
});

test('falling rocks can hit the truck', () => {
  const run = makeRun(ROUTES[3]);
  const f = run.rockfalls[0];
  run.truck.reset(f.s - 4);
  run.dropRocks(f);
  simulate(run, 6, pedals({ hand: true }));
  assert.ok(run.damage > 0);
  assert.ok(run.rocks.length >= 3);
});

/** Parks the truck beside the centre line on a straight and lets it settle. */
function parked(route, offset, seconds = 3) {
  const run = makeRun(route);
  const r = run.road;
  let s = 70;
  while (r.kind[s] || r.hair[s] || r.ridge[s] < 0.99 || Math.abs(r.k[s]) > 0.004 || Math.abs(r.k[s + 8]) > 0.004) s++;
  run.truck.reset(s);
  const p = r.point(s, offset, {});
  run.truck.pos.x = p.x;
  run.truck.pos.z = p.z;
  simulate(run, seconds, pedals({ brake: 1 }));
  return run;
}

test('a tyre holds only where there is road under it', () => {
  for (const route of ROUTES.filter((r) => r.ridge || r.plan.some((p) => p.ridge))) {
    assert.ok(parked(route, 0).truck.wheels.every((w) => !w.lost), `${route.name}: centred`);
    const r = parked(route, 0).road;
    const i = r.n >> 1;
    // Far enough over that the outer front tyre has no ground at all.
    const out = r.hw[70] + r.edge[70] - TRUCKS[0].track / 2 + 0.2;
    const run = parked(route, out, 4);
    assert.ok(run.truck.wheels.some((w) => w.lost), `${route.name}: ${out.toFixed(2)} m off centre still held`);
    assert.ok(r.solid({ d: r.hw[i], i, hw: r.hw[i] }) && !r.solid({ d: r.hw[i] + r.edge[i] + 0.01, i, hw: r.hw[i] }));
  }
});

test('yanking the wheel at speed rolls a loaded truck, doing it slowly does not', () => {
  const lean = (speed) => {
    const run = makeRun(ROUTES[0]);
    const t = run.truck;
    // Open flat ground instead of the mountain.
    run.terrain = t.terrain = { waterY: -99, ground: () => 0, sample: () => 0, normal: (x, y, z, o) => o.set(0, 1, 0) };
    t.road = { ...pad };
    t.reset(0);
    t.vel.z = speed;
    let up = 1;
    for (let i = 0; i < 360; i++) {
      t.step(pedals({ steer: 1, throttle: 0.4 }), { grip: 1, health: 1 });
      up = Math.min(up, t.up.y);
    }
    return up;
  };
  assert.ok(lean(4) > 0.97);
  assert.ok(lean(15) < 0.8);
});

const pad = {
  startS: 0, gap: [0], edge: [1], h: [0], k: [0], grade: [0], bank: [0], rail: [0], kind: [0],
  point: (s, d, o) => Object.assign(o, { x: 0, y: 0, z: 0, h: 0 }),
  track: (x, z, s, o) => Object.assign(o, { s: 0, d: 0, i: 0, hw: 99, y: 0, bank: 0 }),
};
