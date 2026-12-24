import { buildRoad } from '../src/road.js';
import { Terrain } from '../src/terrain.js';
import { Run } from '../src/run.js';
import { ROUTES } from '../src/routes.js';
import { TRUCKS } from '../src/trucks.js';

const cache = new Map();
export function terrainFor(route) {
  if (!cache.has(route.id)) cache.set(route.id, new Terrain(buildRoad(route)));
  return cache.get(route.id);
}

export function makeRun(route = ROUTES[0], truck = TRUCKS[0], job = route.jobs[0], assist = 0) {
  const run = new Run({ terrain: terrainFor(route), route, job, truck, assist });
  run.start();
  return run;
}

export function simulate(run, seconds, control) {
  for (let i = 0; i < seconds * 120 && (run.state === 'driving' || run.state === 'falling'); i++) run.tick(typeof control === 'function' ? control(run, i) : control);
  return run;
}

export const pedals = (o = {}) => ({ throttle: 0, brake: 0, steer: 0, hand: false, dir: 1, ...o });

/**
 * A driver who only has on/off buttons, like a touch screen or a keyboard,
 * and who changes their mind at most ten times a second.
 */
export function buttonDriver() {
  const want = pedals();
  const out = pedals();
  return (run, i) => {
    if (i % 12 === 0) {
      run.auto.control(want, run.road.finishS);
      out.steer = Math.abs(want.steer - run.truck.steer) < 0.08 ? (Math.abs(want.steer) > 0.3 ? Math.sign(want.steer) : 0) : Math.sign(want.steer - run.truck.steer);
      out.throttle = want.throttle > 0.3 ? 1 : 0;
      out.brake = want.brake > 0.25 ? 1 : 0;
    }
    return out;
  };
}

/**
 * A driver with a thumb on the steering pads or a hand on the wheel: any steering angle in steps
 * of a tenth, seen and changed a little late, five times a second.
 */
export function thumbDriver() {
  const want = pedals();
  const out = pedals();
  let next = 0;
  return (run, i) => {
    if (i % 24 === 0) {
      out.steer = next;
      run.auto.control(want, run.road.finishS);
      next = Math.round(want.steer * 10) / 10;
      out.throttle = Math.round(want.throttle * 2) / 2;
      out.brake = Math.round(want.brake * 2) / 2;
    }
    return out;
  };
}

/** A straight, steep stretch with an open edge. */
export function openCliff(road, grade = 0.1) {
  for (let s = 120; s < road.n - 120; s++) {
    let ok = true;
    for (let j = s - 2; j < s + 14; j++) if (road.rail[j] || road.kind[j] || road.hair[j] || Math.abs(road.k[j]) > 0.035 || road.grade[j] < grade) ok = false;
    if (ok) return s;
  }
  throw new Error('no open cliff found');
}
