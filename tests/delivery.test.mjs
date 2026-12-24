// Plays every route from the depot to the drop-off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES } from '../src/routes.js';
import { TRUCKS } from '../src/trucks.js';
import { buttonDriver, makeRun, pedals, simulate } from './helpers.mjs';

for (const route of ROUTES) {
  for (const truck of TRUCKS) {
    test(`${route.name} in the ${truck.name} with the heaviest load`, () => {
      const job = [...route.jobs].sort((a, b) => b.mass - a.mass)[0];
      const run = makeRun(route, truck, job);
      const c = pedals();
      simulate(run, 900, (r) => r.auto.control(c, r.road.finishS));
      assert.equal(run.state, 'delivered', `${run.reason} at ${Math.round(run.truck.loc.s)} m`);
      assert.equal(run.next, route.checkpoints);
      assert.ok(run.time < job.par, `took ${Math.round(run.time)} s, target ${job.par}`);
      assert.ok(run.fuel > 5, `fuel ${run.fuel}`);
      assert.ok(run.stars >= 1 && run.score > 0);
      assert.equal(Object.values(run.breakdown).reduce((a, b) => a + b, 0), run.score);
    });
  }
  test(`${route.name} using on/off buttons only, no steering help`, () => {
    const run = makeRun(route, TRUCKS[0], route.jobs[0]);
    simulate(run, 900, buttonDriver());
    assert.equal(run.state, 'delivered', `${run.reason} at ${Math.round(run.truck.loc.s)} m`);
  });
}
