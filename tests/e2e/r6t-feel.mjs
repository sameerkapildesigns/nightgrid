// R6 TEST browser checks + screenshot hooks: speed FOV / edge lines per nitro tier, Perfect brighten, a real jump with a
// trick and its landing burst, a Velocity inversion and its telegraph strips, phone-landscape Comfort and reduced motion.
// Run: NG_CHROME=/usr/bin/google-chrome node tests/e2e/r6t-feel.mjs   (screenshots + results.json in NG_EVIDENCE_DIR)
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { launch } from './harness.mjs';
const out = process.env.NG_EVIDENCE_DIR || '/tmp/r6t-feel'; mkdirSync(out, { recursive: true });
const PORT = 4197, server = await createServer({ mode: 'test', server: { host: '127.0.0.1', port: PORT, strictPort: true }, logLevel: 'error' }); await server.listen();
const browser = await launch(); const results = {}, errors = [];
async function open(ctxOpts, settings) {
  const ctx = await browser.newContext(ctxOpts), page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && /shader|WebGL|THREE|TypeError|ReferenceError/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(s => localStorage.setItem('nightgrid_v4_settings', JSON.stringify(s)), settings);
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => window.NG_DEBUG?.state === 'title' && !document.querySelector('#go').disabled, null, { timeout: 180000 });
  await page.evaluate(() => __ng.manualClock(true)); return { ctx, page };
}
async function race(page, map) {
  await page.evaluate(k => __ng.switchMap(k), map); await page.evaluate(() => __ng.start());
  await page.waitForFunction(() => NG_DEBUG.state === 'intro', null, { timeout: 180000 }); await page.keyboard.press('Enter'); await page.evaluate(() => __ng.sim(3.5));
  await page.evaluate(() => { const s = __ng.simCore; s.drones.length = 0; s.hazards = false; s.catchup = false; s.racers.forEach(r => { if (r.isAI) r.s = (r.s + 1500) % s.track.MAIN.L; }); });   // catch-up off: km/h shows the tier caps, not the solo assist
}
const fx = page => page.evaluate(() => { __ng.render(); const f = NG_DEBUG.speedFx; return { fov: f.fov, kmh: f.kmh, nitro: f.nitro, lines: f.lines, camDist: f.camDist, camH: f.camH, exposure: f.exposure, dressing: f.dressing, comfort: f.setting.comfort, shake: f.setting.shake, bar: document.getElementById('boost').dataset.tier }; });
try {
  // ---- desktop, Comfort default ----
  const { page } = await open({ viewport: { width: 1280, height: 720 } }, { quality: 'battery', mode: 'expert', music: false });
  await race(page, 'velocity');
  await page.evaluate(() => { NG_DEBUG.qa.place(150, { va: 70, speed: 70 }); Object.assign(__ng.keys, { up: 1, boost: 0 }); __ng.sim(1.2); });
  results.cruise = await fx(page); await page.screenshot({ path: `${out}/01-cruise-comfort.png` });
  assert.ok(results.cruise.comfort && !results.cruise.shake, 'Comfort default, shake off');
  assert.ok(Math.abs(results.cruise.fov - 70) < 1.2, 'cruise FOV ~70: ' + results.cruise.fov);
  results.tiers = [];
  for (const [tier, perfect] of [[1, false], [2, false], [3, false], [3, true]]) {
    await page.evaluate(([t, p]) => { NG_DEBUG.qa.place(150, { va: 100, speed: 100 }); NG_DEBUG.qa.nitro(t, p); __ng.sim(p ? 0.25 : 1.2); }, [tier, perfect]);   // Perfect: capture while the brighten is visible
    const f = await fx(page); results.tiers.push(f); await page.screenshot({ path: `${out}/02-nitro-${perfect ? 'perfect' : 't' + tier}.png` });
    assert.equal(f.nitro.power, 3 >= tier ? tier : 3); if (perfect) assert.equal(f.bar, 'p'); else assert.equal(f.bar, String(tier));
  }
  const fovs = results.tiers.map(t => t.fov); assert.ok(fovs[0] < fovs[2] && fovs[0] > results.cruise.fov, 'FOV rises with tier: ' + fovs);
  assert.ok(Math.max(...fovs) <= 78.05, 'Comfort FOV capped at 78'); assert.ok(results.tiers[2].lines.amt > 0.15 && results.tiers[2].lines.clear >= 0.45, 'edge lines, clear centre');
  assert.ok(results.tiers[3].exposure > 1.05, 'Perfect brightens: ' + results.tiers[3].exposure);
  assert.ok(results.tiers[0].kmh < results.tiers[2].kmh && results.tiers[2].kmh <= 400, 'tier speeds bounded (no assist): ' + results.tiers.map(t => t.kmh));
  // ---- jump + trick + landing burst (Velocity SKY DROP A) ----
  await page.evaluate(() => { const s = __ng.simCore, rp = s.ramps[0]; Object.assign(__ng.keys, { up: 1, boost: 0, drift: 0, left: 0, right: 0 }); NG_DEBUG.qa.place(rp.lip - 25, { va: 100, speed: 100, meter: 0.6, nT: 0, nPf: 0, tkP: 0 }); });
  let air = null;
  for (let k = 0; k < 40 && !air; k++) air = await page.evaluate(() => { const p = __ng.player; __ng.keys.drift = p.jump && p.jT < 0.15 ? 1 : 0; __ng.sim(0.05); return p.jump && p.jT > 0.55 ? { jT: p.jT, h: +p.h.toFixed(2), tk: +p.tk.toFixed(2), tkS: p.tkS } : null; });
  assert.ok(air, 'airborne off the Velocity drop'); results.air = air; await page.evaluate(() => __ng.render()); await page.screenshot({ path: `${out}/03-jump-air-trick.png` });
  let burst = null;
  for (let k = 0; k < 80 && !burst; k++) burst = await page.evaluate(() => { __ng.keys.drift = 0; __ng.sim(0.05); const p = __ng.player; return !p.jump && p.lbT > 0 ? { lbT: p.lbT, meter: +p.meter.toFixed(3) } : null; });
  assert.ok(burst, 'landing burst after a completed trick'); results.burst = { ...burst, fx: await fx(page) }; await page.screenshot({ path: `${out}/04-landing-burst.png` });
  // ---- Velocity inversion: entry telegraph, then the inverted deck ----
  const inv = await page.evaluate(() => { const M = __ng.MAIN; let a = -1; for (let i = 0; i < M.N; i++) if (M.U[i].y < -0.2) { a = i * M.ds; break; } return a; });
  await page.evaluate(s => { NG_DEBUG.qa.place(s - 150, { va: 85, speed: 85, meter: 0.4 }); Object.assign(__ng.keys, { up: 1, boost: 0, drift: 0 }); __ng.sim(0.4); }, inv);
  results.telegraph = await fx(page); await page.screenshot({ path: `${out}/05-inversion-telegraph.png` });
  await page.evaluate(s => { NG_DEBUG.qa.place(s + 200, { va: 85, speed: 85 }); __ng.sim(0.6); }, inv);
  results.inverted = await page.evaluate(() => ({ upY: +__ng.player.Uw.y.toFixed(2), camUpY: +__ng.camera.up.y.toFixed(2), s: Math.round(__ng.player.s) }));
  assert.ok(results.inverted.upY < -0.5, 'on the inverted deck'); await page.evaluate(() => __ng.render()); await page.screenshot({ path: `${out}/06-velocity-inverted.png` });
  assert.ok(results.telegraph.dressing && results.telegraph.dressing.teleIn > 0 && results.telegraph.dressing.arches > 0, 'dressing built');
  // ---- phone landscape, Comfort, touch ----
  const m = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { quality: 'battery', mode: 'expert', music: false });
  await race(m.page, 'velocity');
  await m.page.evaluate(() => { NG_DEBUG.qa.place(150, { va: 108, speed: 108 }); NG_DEBUG.qa.nitro(3, true); __ng.sim(1.2); });
  results.mobile = await fx(m.page); await m.page.screenshot({ path: `${out}/07-mobile-comfort-perfect.png` });
  assert.ok(results.mobile.comfort && results.mobile.fov <= 78.05 && !results.mobile.shake, 'phone Comfort bounds');
  // ---- reduced motion: no speed lines, Comfort forced ----
  const rm = await open({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' }, { quality: 'battery', mode: 'expert', music: false });
  await race(rm.page, 'velocity');
  await rm.page.evaluate(() => { NG_DEBUG.qa.place(150, { va: 108, speed: 108 }); NG_DEBUG.qa.nitro(3, false); __ng.sim(1.2); });
  results.reduced = await fx(rm.page); assert.equal(results.reduced.lines.amt, 0); assert.equal(results.reduced.lines.wake, 0);
  assert.deepEqual(errors, []);
  console.log('PASS r6t-feel', JSON.stringify(results));
} catch (e) { console.log('FAIL r6t-feel', e.message, JSON.stringify(results).slice(0, 1500)); process.exitCode = 1; }
finally { writeFileSync(`${out}/results.json`, JSON.stringify({ results, errors }, null, 2)); await browser.close(); await server.close(); }
