// NIGHTGRID showreel capture. Deterministic manual-clock frames off a local test build.
// Usage: node tests/e2e/reel-capture.mjs [outDir] [shotsCsv]
// Frames: 24fps timeline; normal shots sim 5/120 per captured frame (2.5 sim steps), slow-mo sim 1/96 (4x slow at 24fps).
import { preview } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';

const OUT = process.argv[2] || '/tmp/reel/r6';
const ONLY = process.argv[3] ? process.argv[3].split(',') : null;
const W = 1920, H = 1080, FPS = 24;

// steering helper reused from r5-air-views: keep lane, aim down the road
const DRIVE = `(keys, driftOn) => {
  const r = __ng.player, sim = __ng.simCore;
  const f = sim.frameAt(r.path, r.s + 10, { P: r.world.clone(), T: r.world.clone(), U: r.world.clone(), R: r.world.clone() });
  const K = f.path.KG[f.i];
  const e = Math.asin(Math.max(-.5, Math.min(.5, r.d * .05))) + K * 8 - r.psi;
  Object.assign(__ng.keys, { up: 1, left: e > .03 ? 1 : 0, right: e < -.03 ? 1 : 0, drift: driftOn && Math.abs(K) > .0035 ? 1 : 0, boost: keys.boost || 0 });
}`;

// shot table: map, teleport station s, speed m/s, seconds, opts
const SHOTS = [
  { id: '01-pack-start', map: 'velocity', s: 0, v: 0, secs: 4.0, race: true },
  { id: '02-velocity-flatout', map: 'velocity', s: 300, v: 105, secs: 2.5 },
  { id: '03-velocity-inversion', map: 'velocity', s: 900, v: 100, secs: 4.0 },
  { id: '04-casino-slalom', map: 'casino', s: 350, v: 85, secs: 2.5, drift: true },
  { id: '05-casino-jump', map: 'casino', s: 780, v: 95, secs: 3.0 },
  { id: '06-casino-trick-slowmo', map: 'casino', s: 820, v: 95, secs: 1.4, slow: 4, trick: true },
  { id: '07-summit-crest', map: 'summit', s: 1620, v: 90, secs: 2.5 },
  { id: '08-summit-drop', map: 'summit', s: 3050, v: 95, secs: 2.5 },
  { id: '09-shinrai-drift', map: 'drift', s: 250, v: 80, secs: 3.5, drift: true },
  { id: '10-kage-hairpin', map: 'technical', s: 500, v: 70, secs: 2.5, drift: true },
  { id: '11-legacy-city', map: 'legacy', s: 3500, v: 95, secs: 3.5 },
  { id: '12-nitro-flames', map: 'velocity', s: 300, v: 90, secs: 2.5, boost: true },
  { id: '13-title', title: true, secs: 2.0 },
];

const srv = await preview({ build: { outDir: 'dist-test' }, preview: { port: 4174, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const log = m => { console.log(m); };

try {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => log('PAGEERROR ' + e.message));
  await page.addInitScript(() => localStorage.setItem('nightgrid_v4_settings', JSON.stringify({ quality: 'high', mode: 'expert', comfort: true, music: false, npcs: 7 })));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto('http://127.0.0.1:4174/');
  await page.waitForFunction(() => window.NG_DEBUG && NG_DEBUG.state === 'title' && !document.querySelector('#go').disabled, null, { timeout: 180000 });
  await page.evaluate(() => __ng.manualClock(true));
  // hide the tutorial hint bar for clean footage (credits stay)
  await page.addStyleTag({ content: '#bl,#hint,#help,#keys,.hint{display:none!important}' });

  for (const shot of SHOTS) {
    if (ONLY && !ONLY.includes(shot.id)) continue;
    const dir = `${OUT}/${shot.id}`; mkdirSync(dir, { recursive: true });
    const need = Math.round(shot.secs * FPS * (shot.slow || 1));
    let have = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.jpg')).length : 0;
    if (have >= need) { log(`skip ${shot.id} (done)`); continue; }
    if (have > 0 && !existsSync(`${dir}/done.json`)) { for (const f of readdirSync(dir)) rmSync(`${dir}/${f}`); have = 0; }

    if (shot.title) {
      await page.evaluate(() => { NG_DEBUG.qa.exit(); __ng.sim(.1); __ng.render(); });
      for (let i = have; i < need; i++) {
        await page.evaluate(() => { __ng.sim(1 / 24); __ng.render(); });
        await page.screenshot({ path: `${dir}/f${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 88 });
      }
      log(`shot ${shot.id}: ${need} frames (title)`);
      continue;
    }

    // in-session switchMap hangs under the manual clock; reload with the map preselected instead
    const curMap = await page.evaluate(() => __ng.map).catch(() => null);
    if (curMap !== shot.map) {
      await page.evaluate(m => { try { localStorage.setItem('nightgrid_v4_map', m); } catch (e) { } }, shot.map);
      await page.reload();
      await page.waitForFunction(() => window.NG_DEBUG && NG_DEBUG.state === 'title' && !document.querySelector('#go').disabled, null, { timeout: 180000 });
      await page.evaluate(() => __ng.manualClock(true));
      await page.addStyleTag({ content: '#bl,#hint,#help,#keys,.hint{display:none!important}' });
    } else {
      await page.evaluate(() => { NG_DEBUG.qa.exit(); });
      await page.waitForFunction(() => NG_DEBUG.state === 'title', null, { timeout: 60000 });
    }
    await page.evaluate(() => __ng.start());
    await page.waitForFunction(() => NG_DEBUG.state === 'intro' || NG_DEBUG.state === 'countdown' || NG_DEBUG.state === 'race', null, { timeout: 120000 });
    await page.evaluate(() => { const b = document.querySelector('#cineSkip'); if (b) b.click(); __ng.sim(2.2); });
    if (shot.race) {
      // capture from the grid: rivals around, launch at GO
      await page.evaluate(k => Object.assign(__ng.keys, k), { up: 1 });
      for (let i = have; i < need; i++) {
        await page.evaluate(() => { Object.assign(__ng.keys, { up: 1 }); __ng.sim(1 / 24); __ng.render(); });
        await page.screenshot({ path: `${dir}/f${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 88 });
      }
      log(`shot ${shot.id}: ${need} frames (race start)`);
      continue;
    }

    await page.evaluate(o => {
      const sim = __ng.simCore, r = sim.player;
      Object.assign(r, { s: o.s, d: 0, h: 1, va: o.v, vd: 0, speed: o.v, psi: 0, vh: 0 });
      sim.pose(r); __ng.sim(.2); __ng.render();
    }, { s: shot.s, v: shot.v });

    const step = shot.slow ? 1 / 96 : 5 / 120;
    const t0 = Date.now();
    for (let i = have; i < need; i++) {
      await page.evaluate(o => {
        const DRIVE = eval('(' + o.drive + ')');
        DRIVE({ boost: o.boost ? 1 : 0 }, o.drift);
        if (o.trick) { const r = __ng.player; if (r.jump) { __ng.keys.drift = 1; __ng.keys.right = 1; __ng.keys.left = 0; } }
        __ng.sim(o.step); __ng.render();
      }, { drive: DRIVE, boost: !!shot.boost, drift: !!shot.drift, trick: !!shot.trick, step });
      await page.screenshot({ path: `${dir}/f${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 88 });
      if (i === have + 9) log(`shot ${shot.id}: ~${((Date.now() - t0) / 10 / 1000).toFixed(1)}s/frame, ${need} frames`);
    }
    writeFileSync(`${dir}/done.json`, JSON.stringify({ shot, frames: need, ms: Date.now() - t0 }));
    log(`shot ${shot.id}: done ${need} frames in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  }
} finally { await browser.close(); srv.httpServer.close(); }
log('CAPTURE COMPLETE');
