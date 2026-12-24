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
