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
  if (route.steady) {
    // The extreme paths need care: a short truck (except on the walls), a lower speed and the default steering help.
    for (const truck of route.wall ? TRUCKS : TRUCKS.slice(0, 2)) {
      test(`${route.name} in the ${truck.name} using on/off buttons and light steering help`, () => {
        const run = makeRun(route, truck, route.jobs[0], 0.3);
        run.auto.pace = 0.7;
        simulate(run, 900, buttonDriver());
        assert.equal(run.state, 'delivered', `${run.reason} at ${Math.round(run.truck.loc.s)} m`);
        assert.ok(run.time < route.jobs[0].par);
      });
    }
    continue;
  }
  test(`${route.name} using on/off buttons only, no steering help`, () => {
    const run = makeRun(route, TRUCKS[0], route.jobs[0]);
    simulate(run, 900, buttonDriver());
    assert.equal(run.state, 'delivered', `${run.reason} at ${Math.round(run.truck.loc.s)} m`);
  });
}
