// R7 TEST browser checks + screenshots: ramp markers from a distance, the one-time ramp hint, the launch prompt with the
// real key, a barrel roll and its reward copy, the road shadow while airborne, suspension squash at touchdown, the
// Comfort (no dip) vs Dynamic (dip) camera settle, the no-bar prompt, Kage/Legacy untouched, touch prompt key.
// Run: NG_CHROME=/usr/bin/google-chrome node tests/e2e/r7-jump-feel.mjs   (screenshots + results.json in NG_EVIDENCE_DIR)
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { launch } from './harness.mjs';
const out = process.env.NG_EVIDENCE_DIR || '/tmp/r7-jump'; mkdirSync(out, { recursive: true });
const PORT = 4198, server = await createServer({ mode: 'test', server: { host: '127.0.0.1', port: PORT, strictPort: true }, logLevel: 'error' }); await server.listen();
const browser = await launch(); const results = {}, errors = [];
async function open(ctxOpts, settings, ctx0 = null) {
  const ctx = ctx0 || await browser.newContext(ctxOpts), page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && /shader|WebGL|THREE|TypeError|ReferenceError/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(s => localStorage.setItem('nightgrid_v4_settings', JSON.stringify(s)), settings);
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => window.NG_DEBUG?.state === 'title' && !document.querySelector('#go').disabled, null, { timeout: 180000 });
  await page.evaluate(() => __ng.manualClock(true)); return { ctx, page };
}
async function race(page, map) {
  await page.evaluate(k => __ng.switchMap(k), map); await page.evaluate(() => __ng.start());
  await page.waitForFunction(() => NG_DEBUG.state === 'intro', null, { timeout: 180000 }); await page.keyboard.press('Enter'); await page.evaluate(() => __ng.sim(3.5));
  await page.evaluate(() => { const s = __ng.simCore; s.drones.length = 0; s.hazards = false; s.catchup = false; s.racers.forEach(r => { if (r.isAI) r.s = (r.s + 1500) % s.track.MAIN.L; }); });
}
const af = page => page.evaluate(() => NG_DEBUG.airFeel);
const shot = async (page, name) => { await page.evaluate(() => __ng.render()); await page.screenshot({ path: `${out}/${name}.png` }); };
// Place before ramp 0, drive to the lip; returns the airFeel at the first airborne frame.
async function toLaunch(page, extra = {}, keys = {}) {
  await page.evaluate(([x, k]) => { const rp = __ng.simCore.ramps[0]; Object.assign(__ng.keys, { up: 1, boost: 0, drift: 0, down: 0, left: 0, right: 0, ...k }); NG_DEBUG.qa.place(rp.lip - 25, { va: 100, speed: 100, meter: 0.6, nT: 0, nPf: 0, tkP: 0, ...x }); }, [extra, keys]);
  for (let k = 0; k < 80; k++) { const a = await page.evaluate(() => { __ng.sim(1 / 60); return NG_DEBUG.airFeel; }); if (a.jump) return a; }
  return null;
}
try {
  // ---- desktop, Comfort default, Velocity ----
  const { ctx, page } = await open({ viewport: { width: 1280, height: 720 } }, { quality: 'battery', mode: 'expert', music: false });
  await race(page, 'velocity');
  results.velocityMarkers = (await af(page)).ramps;
  assert.ok(results.velocityMarkers && results.velocityMarkers.ramps === 2 && results.velocityMarkers.meshes <= 2 && results.velocityMarkers.tris < 4000, 'ramp markers built: ' + JSON.stringify(results.velocityMarkers));
  // far approach: markers readable + one-time hint
  await page.evaluate(() => { const rp = __ng.simCore.ramps[0]; Object.assign(__ng.keys, { up: 1, boost: 0 }); NG_DEBUG.qa.place(rp.lip - 205, { va: 80, speed: 80 }); __ng.sim(0.25); });
  results.hint = await af(page); await shot(page, '01-ramp-approach-far-hint');
  assert.equal(results.hint.prompt.cls, 'tk-hint', 'one-time ramp hint on the first approach'); assert.match(results.hint.prompt.sub, /tap X in the air/);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('ng_r7_trick_hint')), '1');
  await page.evaluate(() => { const rp = __ng.simCore.ramps[0]; NG_DEBUG.qa.place(rp.lip - 70, { va: 80, speed: 80 }); __ng.sim(0.2); }); await shot(page, '02-ramp-approach-near');
  // launch with steer right held: prompt names the key and the side
  const L0 = await toLaunch(page);
  assert.ok(L0, 'launched off Velocity ramp 0'); results.launch0 = L0;
  assert.equal(L0.prompt.cls, 'tk-ready'); assert.equal(L0.prompt.key, 'X'); assert.equal(L0.prompt.title, 'BARREL ROLL'); assert.match(L0.prompt.sub, /← or → as you tap = barrel roll/);
  const L0s = await page.evaluate(() => { __ng.keys.right = 1; __ng.sim(1 / 60); return NG_DEBUG.airFeel; }); results.launch = L0s;   // steer appears at the press: prompt shows the side
  assert.equal(L0s.prompt.title, 'BARREL ROLL ▶');
  assert.ok(L0.shadow.visible && L0.shadow.toGround < 0.12, 'shadow sits on the road at launch: ' + JSON.stringify(L0.shadow));
  await shot(page, '03-launch-prompt');
  // tap X: barrel roll; mid-air the shadow stays on the road, far below the car
  await page.evaluate(() => { __ng.keys.drift = 1; __ng.sim(1 / 60); Object.assign(__ng.keys, { drift: 0, right: 0 }); __ng.sim(0.35); });   // steer only picks the side
  results.midAir = await af(page); await shot(page, '04-mid-air-barrel-roll-shadow');
  assert.equal(results.midAir.prompt.cls, 'tk-rolling'); assert.ok(Math.abs(results.midAir.tk) > 0.5, 'rolling');
  assert.ok(results.midAir.shadow.toGround < 0.12 && results.midAir.shadow.toCar > 1.5, 'shadow on the road below the airborne car: ' + JSON.stringify(results.midAir.shadow));
  assert.ok(results.midAir.shadow.opacity < L0.shadow.opacity - 0.1, 'shadow softens with height');
  assert.ok(results.midAir.cam.below > 0.05, 'camera height lags the rising car (height reads): ' + results.midAir.cam.below);
  // land: reward copy, squash, Comfort settle never dips below the car
  let landed = null, maxSq = 0, maxBelow = 0, maxAbove = 0, k = 0;
  for (; k < 200; k++) {
    const a = await page.evaluate(() => { __ng.keys.right = 0; __ng.sim(1 / 60); return NG_DEBUG.airFeel; });
    if (!a.jump) { maxSq = Math.max(maxSq, a.sq); maxBelow = Math.max(maxBelow, a.cam.below); maxAbove = Math.max(maxAbove, -a.cam.below); if (!landed) landed = a; if (/BARREL ROLL/.test(a.msg) && /\+18%/.test(a.cp)) { landed = a; break; } }
  }
  for (let j = 0; j < 30; j++) { const a = await page.evaluate(() => { __ng.sim(1 / 60); return NG_DEBUG.airFeel; }); maxSq = Math.max(maxSq, a.sq); maxBelow = Math.max(maxBelow, a.cam.below); maxAbove = Math.max(maxAbove, -a.cam.below); }
  results.land = { ...landed, maxSq, comfortDip: maxBelow, comfortAbove: maxAbove }; await shot(page, '05-landing-reward');
  assert.equal(landed.msg, 'BARREL ROLL!'); assert.match(landed.cp, /\+18% BOOST/);
  assert.ok(maxSq > 0.03, 'suspension squash at touchdown: ' + maxSq);
  assert.ok(maxBelow < 0.001, 'Comfort: camera never dips below the car after landing: ' + maxBelow);
  assert.ok(maxAbove <= 1.11, 'Comfort: camera trails at most 1.1 m above at touchdown: ' + maxAbove);
  // no bar: the prompt says so
  const L1 = await toLaunch(page, { meter: 0.02 }); results.noBar = L1.prompt;
  assert.equal(L1.prompt.cls, 'tk-bar'); assert.equal(L1.prompt.title, 'NEED 10% BOOST'); await shot(page, '06-prompt-need-bar');
  for (let j = 0; j < 150; j++) if (!(await page.evaluate(() => { __ng.sim(1 / 60); return __ng.player.jump; }))) break;
  // hint is once per session: reload in the same tab, approach again -> no hint
  await page.reload(); await page.waitForFunction(() => window.NG_DEBUG?.state === 'title' && !document.querySelector('#go').disabled, null, { timeout: 180000 });
  await page.evaluate(() => __ng.manualClock(true)); await race(page, 'velocity');
  await page.evaluate(() => { const rp = __ng.simCore.ramps[0]; Object.assign(__ng.keys, { up: 1, boost: 0 }); NG_DEBUG.qa.place(rp.lip - 205, { va: 80, speed: 80 }); __ng.sim(0.25); });
  results.hintAgain = (await af(page)).prompt; assert.equal(results.hintAgain.cls, 'hide', 'hint does not repeat in the same session');
  // Kage and Legacy: no markers
  for (const key of ['technical', 'legacy']) { const P = await open(null, { quality: 'battery', mode: 'expert', music: false }, ctx); await race(P.page, key); const a = await af(P.page); await P.page.close(); results['markers_' + key] = a.ramps; assert.equal(a.ramps.ramps, 0, key + ' gets no ramp markers'); assert.equal(a.ramps.meshes, 0); }
  await ctx.close();
  // ---- Dynamic camera: brief dip + recovery ----
  const D = await open({ viewport: { width: 1280, height: 720 } }, { quality: 'battery', mode: 'expert', music: false, motionRev: 1, comfort: false, shake: false, blur: 0 });
  await race(D.page, 'velocity');
  const L2 = await toLaunch(D.page); assert.ok(L2, 'dynamic launch');
  let dip = 0, settled = false;
  for (let j = 0; j < 260; j++) { const a = await D.page.evaluate(() => { __ng.sim(1 / 60); return NG_DEBUG.airFeel; }); if (!a.jump) { dip = Math.max(dip, a.cam.below); if (!a.cam.settling && dip > 0) { settled = true; break; } } }
  results.dynamic = { dip, settled }; assert.ok(dip > 0.02 && dip <= 0.451, 'Dynamic: small camera dip after landing: ' + dip); assert.ok(settled, 'Dynamic: camera settles back');
  await D.ctx.close();
  // ---- phone landscape, touch: the prompt names Brake ----
  const M = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { quality: 'battery', mode: 'expert', music: false });
  await race(M.page, 'casino');
  const L3 = await toLaunch(M.page, { va: 95, speed: 95 }); results.touch = L3 && L3.prompt;
  assert.ok(L3 && L3.prompt.cls === 'tk-ready' && L3.prompt.key === 'BRAKE', 'touch prompt: ' + JSON.stringify(L3 && L3.prompt));
  await shot(M.page, '07-phone-launch-prompt');
  assert.match(await M.page.evaluate(() => document.querySelector('#trickHelp').textContent), /TAP BRAKE/);
  await M.ctx.close();
  assert.deepEqual(errors, [], 'no page errors');
  results.pass = true;
} catch (e) { results.pass = false; results.error = String(e && e.stack || e); console.error(e); process.exitCode = 1; }
finally { results.errors = errors; writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 1)); await browser.close(); await server.close(); }
console.log(results.pass ? 'r7 jump feel: PASS' : 'r7 jump feel: FAIL', out);
