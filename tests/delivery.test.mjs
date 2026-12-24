// Plays every route from the depot to the drop-off, without any steering help.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES } from '../src/routes.js';
import { TRUCKS } from '../src/trucks.js';
import { buttonDriver, makeRun, pedals, simulate, thumbDriver } from './helpers.mjs';

const delivered = (run) => assert.equal(run.state, 'delivered', `${run.reason} at ${Math.round(run.truck.loc.s)} m`);

for (const route of ROUTES) {
  // On the narrow roads only a slow driver gets through.
  const narrow = route.width < 3;
  for (const truck of TRUCKS) {
    test(`${route.name} in the ${truck.name} with the heaviest load`, () => {
      const job = [...route.jobs].sort((a, b) => b.mass - a.mass)[0];
      const run = makeRun(route, truck, job);
      run.auto.pace = narrow ? 0.5 : 1;
      const c = pedals();
      simulate(run, 900, (r) => r.auto.control(c, r.road.finishS));
      delivered(run);
      assert.equal(run.next, route.checkpoints);
      assert.ok(run.time < job.par, `took ${Math.round(run.time)} s, target ${job.par}`);
      assert.ok(run.fuel > 5, `fuel ${run.fuel}`);
      assert.ok(run.stars >= 1 && run.score > 0);
      assert.equal(Object.values(run.breakdown).reduce((a, b) => a + b, 0), run.score);
    });
  }
  test(`${route.name} with a thumb on the steering pads`, () => {
    const run = makeRun(route, TRUCKS[0], route.jobs[0]);
    run.auto.pace = narrow ? 0.4 : 0.45;
    simulate(run, 1200, thumbDriver());
    delivered(run);
  });
  if (narrow) continue;
  test(`${route.name} using on/off buttons only`, () => {
    const run = makeRun(route, TRUCKS[0], route.jobs[0]);
    run.auto.pace = 0.8;
    simulate(run, 900, buttonDriver());
    delivered(run);
  });
}

test('the narrow roads punish speed', () => {
  for (const route of ROUTES.filter((r) => r.width < 2.4)) {
    const run = makeRun(route, TRUCKS[0], route.jobs[0]);
    run.auto.pace = 1;
    simulate(run, 600, thumbDriver());
    assert.equal(run.state, 'failed', route.name);
  }
});
