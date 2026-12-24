// Plays the game in a real mobile browser: real touches, real keys, real menus.
// Needs Playwright (npm i -D playwright). Run: npm run test:browser [-- path/to/file.html]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const single = process.argv[2];
let server;
let url;
if (single) url = pathToFileURL(single).href;
else {
  server = spawn(process.execPath, ['scripts/serve.mjs'], { env: { ...process.env, PORT: '8123' }, stdio: 'ignore' });
  url = 'http://localhost:8123/';
  await new Promise((r) => setTimeout(r, 700));
}
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const problems = [];
try {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.addInitScript(() => localStorage.getItem('mountain-king-v1') ?? localStorage.setItem('mountain-king-v1', JSON.stringify({ quality: 'low', assist: 0 })));
  await page.goto(url);
  await page.waitForFunction(() => window.game?.state === 'title', null, { timeout: 90000 });
  // Step time by hand: a software renderer is far too slow for real time.
  await page.evaluate(() => {
    game.manual = true;
    window.sim = (seconds) => {
      for (let i = 0; i < seconds * 60; i++) game.frame(1 / 60);
    };
  });
  const cdp = await context.newCDPSession(page);
  const spot = (pad) =>
    page.evaluate((p) => {
      const r = document.querySelector(`[data-pad=${p}]`).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, pad);
  const pads = {};
  const touch = async (type, ...names) => {
    const touchPoints = [];
    for (const n of names) touchPoints.push({ ...(pads[n] ??= await spot(n)), id: ['left', 'right'].includes(n) ? 1 : 2 });
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  };
  const get = (f) => page.evaluate(f);

  await page.tap('#b-play');
  await page.tap('#g-next');
  assert.equal(await page.textContent('#g-name'), 'Kestrel 4x4');
  await page.tap('#g-next-step');
  await page.tap('.job:nth-child(2) button');
  await page.waitForFunction(() => game.state === 'count', null, { timeout: 60000 });
  await get(() => sim(3.5));
  assert.equal(await get(() => game.state), 'driving');

  // Two thumbs at once, then slide from left to right without lifting.
  await touch('touchStart', 'gas');
  await touch('touchStart', 'gas', 'left');
  await get(() => sim(1.2));
  assert.ok(await get(() => game.run.truck.speed > 1 && game.run.truck.steer > 0.8), 'gas and left together');
  await touch('touchMove', 'gas', 'right');
  await get(() => sim(1.2));
  assert.ok(await get(() => game.run.truck.speed > 1 && game.run.truck.steer < -0.5), 'slide to right');
  await touch('touchEnd', 'gas');
  await touch('touchEnd');
  await touch('touchStart', 'brake');
  await get(() => sim(3));
  assert.ok(await get(() => Math.abs(game.run.truck.speed) < 0.1), 'brake pedal');
  await touch('touchEnd');
  await page.touchscreen.tap(...Object.values(await spot('reverse')));
  await touch('touchStart', 'gas');
  await get(() => sim(1.5));
  assert.ok(await get(() => game.run.truck.speed < -0.8), 'reverse button');
  await touch('touchEnd');
  await page.touchscreen.tap(...Object.values(await spot('hand')));
  await get(() => sim(2));
  assert.ok(await get(() => Math.abs(game.run.truck.speed) < 0.1 && game.input.handLock), 'handbrake button');
  await page.touchscreen.tap(...Object.values(await spot('reverse')));
  for (const id of ['cabin', 'bumper', 'cinema', 'chase']) {
    await page.touchscreen.tap(...Object.values(await spot('camera')));
    await get(() => sim(0.3));
    assert.equal(await get(() => game.rig.id), id);
  }

  // Turning the phone keeps every control on screen and apart.
  await get(() => document.fullscreenElement && document.exitFullscreen());
  for (const [width, height] of [[390, 844], [360, 640], [667, 375], [932, 430], [844, 390]]) {
    await page.setViewportSize({ width, height });
    const bad = await get(() => {
      const list = [...document.querySelectorAll('[data-pad]')].map((e) => [e.dataset.pad, e.getBoundingClientRect()]);
      const out = [];
      for (const [n, r] of list) if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || r.width < 44) out.push(n);
      for (const [a, r] of list) for (const [b, q] of list) if (a < b && r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom) out.push(`${a} covers ${b}`);
      return out;
    });
    assert.deepEqual(bad, [], `${width}x${height}`);
  }

  // Pause, then drive to the drop-off with nothing but the buttons.
  await page.touchscreen.tap(...Object.values(await spot('pause')));
  assert.equal(await get(() => game.state), 'pause');
  await page.tap('#p-restart');
  await get(() => sim(3.5));
  await get(() => {
    const want = {};
    for (let i = 0; i < 60 * 600 && game.state === 'driving'; i++) {
      if (i % 6 === 0) {
        game.run.auto.control(want, game.run.road.finishS);
        const gap = want.steer - game.run.truck.steer;
        const set = new Set();
        if (Math.abs(gap) > 0.08 || Math.abs(want.steer) > 0.3) set.add((Math.abs(gap) > 0.08 ? gap : want.steer) > 0 ? 'left' : 'right');
        if (want.throttle > 0.3) set.add('gas');
        if (want.brake > 0.25) set.add('brake');
        game.input.touch = set;
      }
      game.frame(1 / 60);
    }
  });
  assert.equal(await page.textContent('#o-title'), 'Cargo delivered');
  assert.ok(await get(() => game.save.records['deodar-cement'].stars >= 1), 'result saved');

  // Keyboard, on the next delivery.
  await page.tap('#o-main');
  await get(() => sim(3.5));
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ArrowRight');
  await get(() => sim(1.5));
  assert.ok(await get(() => game.run.truck.speed > 1 && game.run.truck.steer < -0.8), 'W and right arrow');
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('KeyS');
  await get(() => sim(4));
  assert.ok(await get(() => game.run.truck.speed < -0.8), 'S brakes, then reverses');
  await page.keyboard.up('KeyS');
  await page.keyboard.down('Space');
  await get(() => sim(2));
  assert.ok(await get(() => Math.abs(game.run.truck.speed) < 0.1), 'space holds the truck');
  await page.keyboard.up('Space');

  // Drive off the mountain and come back.
  await get(() => {
    const r = game.run.road;
    let s = 200;
    while (r.rail[s] || r.rail[s + 12] || r.kind[s] || r.cliff[s] < 0.5) s++;
    game.run.truck.reset(s);
    const p = r.point(s, -r.side[s] * (r.hw[s] + 6), {});
    game.run.truck.pos.x = p.x;
    game.run.truck.pos.z = p.z;
    sim(9);
  });
  assert.equal(await page.textContent('#o-title'), 'Game over');
  await page.tap('#o-main');
  assert.equal(await get(() => game.state), 'driving');
  await page.keyboard.press('Escape');
  await page.tap('#p-menu');
  assert.equal(await get(() => game.state), 'title');
  await get(() => game.renderer.render(game.scene, game.camera));
  assert.deepEqual(problems, []);
  console.log('Browser playthrough passed');
} finally {
  await browser.close();
  server?.kill();
}
