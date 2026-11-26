import { HAZ } from '../../src/core/hazards.js';
// M8 contested pickups over REAL WebSockets (local runtime, netsim 100 ms RTT +-15 ms jitter per direction,
// clients running ahead of the server by their adaptive input lead). Two scripted humans drive the identical
// symmetric line (grid slots +-4.4 m, same throttle) onto the SAME pads, so both predict the claim:
//   R6 TEST Velocity layout: the first row (498 m, S B S) is the contest: both aim at its LEFT shield pad (d -7). H0
//   starts on that side, H1 crosses from +4.4 and lifts for a moment, so H0 is first by a few milliseconds and H1 arrives
//   inside the 0.5 s re-arm: the server denies H1 while H1's own prediction (it cannot see H0) claims and is corrected.
//   The exact same-step seat-order tie is covered by tests/unit/hazards.test.mjs; on the new layout the first centred
//   shield row is 2.5 km in, where one late input frame decides an 'exact' tie. Later shield rows are avoided.
// Boost arrows are permanent and grant both racers in R4.1.
// Also exercised by the humans: H0 drives its shield into the 739 m obstacle (shield consumed over the network),
// H1 drives into the 2437 m obstacle (bounded penalty). H1's socket is killed past 2700 m (auto-reconnect), the race is
// finished, the room goes back to the lobby and a rematch must start with every power and pad cleared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startLocalServer } from '../../server/local.mjs';
import { NetClient } from '../../src/net/client.js';
import { waitFor, summarize } from './scenario.mjs';
import { createPowerGate, ownFlags } from '../../src/client/power-gate.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// target lateral offset by along-track position (R6 TEST Velocity layout from src/core/hazards.js; checked by LAYOUT below)
const LAYOUT = { rows: { 498: 'SBS', 1702: 'SBS', 2519: 'BSB', 3180: 'SBS', 4215: 'BSB', 5256: 'BSB' }, obstacles: [[739, -5.6], [2437, 5.6], [3476, -5.6], [5174, 5.6]] };
const sideLane = (s, d) => ([2519, 4215, 5256].some(r => s > r - 160 && s < r + 25) ? d : 0);   // centre-SHIELD rows: take the B side lane
const mid = s => (s > 3040 && s < 3200 ? -3 : s > 1580 && s < 1720 ? 1 : null);   // S B S rows on banked turns: aim inside so the outward drift stays on the centre BOOST
const PLAN = {   // offline-tuned against the headless sim: every unwanted shield missed by >= 1.3 m
  0: s => (s < 520 ? -7 : s > 650 && s < 760 ? -5.6 : mid(s) ?? sideLane(s, -7)),   // H0: left shield at 498, then its shield into obstacle 739 (d -5.6)
  1: s => (s < 520 ? -7 : s > 2340 && s < 2450 ? 3 : mid(s) ?? sideLane(s, 7))      // H1: same shield (denied), obstacle 2437 (d +5.6; aim 3, it drifts out)
};
const LIFT = { 1: s => s > 270 && s < 360 };   // H1 lifts for ~0.9 s so H0 is reliably first (by ~30 ms) onto the contested pad
function lineTo(plan, lift = null) {
  return pred => {
    const r = pred && pred.me; if (!r) return { up: 0 };
    const M = pred.sim.track.MAIN; let tgt = plan(r.path === M ? r.s : 0);
    for (const dr of pred.sim.drones) { let g = dr.s - r.s; if (g > M.L / 2) g -= M.L; if (g < -M.L / 2) g += M.L; if (g > -6 && g < 45 && Math.abs(dr.d - tgt) < 3.2) tgt = dr.d + (dr.d > 0 ? -5 : 5); }   // pass taxis (scripted drivers otherwise sit behind them)
    const kg = pred.sim.kgAt(r.path, r.s + 10 + r.speed * 0.3);
    const st = Math.max(-1, Math.min(1, (tgt - r.d) * 0.06 + r.psi * 2.5 - 60 * kg));   // R6 TEST: curvature feed-forward 30 -> 60 (30 ran 5 m wide on Velocity's banked climbs)
    return { up: lift && lift(r.s) ? 0 : 1, down: 0, right: st > 0 ? st : 0, left: st < 0 ? -st : 0, boost: 0, drift: 0 };
  };
}

test('contested shield + boost pads, shield vs obstacle, reconnect and rematch over real sockets (100 ms RTT, jitter)', { timeout: 420000 }, async () => {
  { // the scripted lines depend on this exact layout: fail loudly if the map moves again
    const { createSim } = await import('../../src/core/sim.js'); const q = createSim({ seed: 1 }); q.setTrack('velocity'); q.hazards = true;
    const rows = {}; for (const p of q.pads) if (!p.extra && !p.br && p.kind !== 'R') rows[Math.round(p.s)] = (rows[Math.round(p.s)] || '') + p.kind;
    assert.deepEqual(rows, LAYOUT.rows, 'Velocity pad rows'); assert.deepEqual(q.obstacles.map(o => [Math.round(o.s), +o.d.toFixed(1)]), LAYOUT.obstacles, 'Velocity obstacles');
  }
  let stop = false;   // R6 TEST: hoisted so a failed assertion stops the drive loop (finally) instead of hanging the file
  const srv = await startLocalServer({ port: 0, netsim: true, lagMs: 100, jitterMs: 30, log: false, createPerMin: 1000, room: { countdownMs: 2500, maxRaceMs: 600000, noTraffic: true, fixedSeed: 7 } });   // fixedSeed: seeded extra gold pads otherwise land on the approach and put the cars on claim cooldown   // R6 TEST: the scripted pad/shield contest runs without taxis (taxi dodges broke the tie or the planned lanes run-to-run on the new layout)
  try {
    const code = (await (await fetch(srv.url + '/api/rooms', { method: 'POST' })).json()).code;
    const cl = [];
    // page-side feedback gate (same module game.js uses): one per race, kept across the reconnect like MP.race
    const fires = [[], []], gates = [createPowerGate(), createPowerGate()], reloadGate = { g: null, fires: [] };
    const onSnap = k => (type, m) => {
      if (type !== 'snap' || !cl[k] || !cl[k].you) return;
      const f = ownFlags(m, cl[k].you); if (f == null) return;
      const lap = cl[k].race && cl[k].race.pred ? cl[k].race.pred.me.lap : 0;
      for (const kind of gates[k].snap(f)) fires[k].push([kind, lap]);
      if (k === 1 && reloadGate.g) for (const kind of reloadGate.g.snap(f)) reloadGate.fires.push(kind);
    };
    for (let i = 0; i < 2; i++) { const c = new NetClient({ wsUrl: srv.url.replace('http', 'ws'), WebSocketImpl: WebSocket, now: () => performance.now(), build: srv.build, name: 'H' + i, onEvent: onSnap(i) }); c.drive = lineTo(PLAN[i], LIFT[i]); c.connect(code); cl.push(c); globalThis.__ngContested = cl; await waitFor(() => c.you, 10000, 'welcome'); }
    const [h0, h1] = cl, rs = srv.rooms.get(code);
    h0.config({ map: 'velocity', mode: 'expert' }); await waitFor(() => h0.room.map === 'velocity' && h0.room.mode === 'expert', 5000, 'config');
    for (const c of cl) c.ready(true); await waitFor(() => h0.room.canStart, 5000, 'canStart'); h0.start();
    await waitFor(() => cl.every(c => c.race && c.race.pred), 15000, 'race');
    const ids = cl.map(c => c.you);
    // ---- telemetry: what each client PREDICTED vs what the server decided ----
    const T = { predClaim: [{}, {}], srvClaim: {}, flipMs: [[], []], padDiffMax: 0, padDiffLate: [], corrWindow: [[], []], leads: [], srvHits: {}, srvShieldUsed: {}, predHits: [0, 0] };
    const prevSrv = new Map(), prevPred = [{}, {}];
    let dropT = null; stop = false;
    const loop = (async () => {
      while (!stop) {
        const now = performance.now();
        for (const [k, c] of cl.entries()) {
          if (!c.race) continue;
          c.frame(c.drive(c.race.pred)); c.race.pred.decay(0.016);
          const me = c.race.pred.me, pp = prevPred[k];
          for (const [f, kind] of [['shieldT', 'S'], ['surgeT', 'B']]) {
            if (me[f] > 0 && !(pp[f] > 0)) T.predClaim[k][kind] = T.predClaim[k][kind] || now;               // prediction took it
            const natural = kind === 'S' ? me.passT > 0 : now - T.predClaim[k][kind] > 1500;   // shield used / surge ran its 1.8 s
            if (!(me[f] > 0) && pp[f] > 0 && T.predClaim[k][kind] && !T.predClaim[k][kind + 'done'] && !natural) { T.flipMs[k].push([kind, Math.round(now - T.predClaim[k][kind])]); T.predClaim[k][kind + 'done'] = 1; }
          }
          if (me.obT > (pp.obT || 0) + 0.2) T.predHits[k]++;
          if (me.lap > 0) { T.predClaim[k].Sdone = T.predClaim[k].Bdone = 1; }
          prevPred[k] = { shieldT: me.shieldT, surgeT: me.surgeT, obT: me.obT };
          const st = c.race.pred.stats.corrections; if (st.length) T.corrWindow[k].push(st[st.length - 1]);
          if (rs.sim) { // pad convergence: absolute readyAt agrees with the server's once the snapshot has landed
            const tS = rs.sim.time, eff = x => (x > tS ? x : 0);   // a pad that is ready on the server: any past readyAt is 'ready'
            // R6 TEST: compare only what this client can know. With the 0.5 s re-arm (R5 1.5 s) a claim made after the
            // client's last received snapshot (by the other human on the server, or predicted ahead by this client) is
            // still in flight and showed up as a whole-race-time 'diff'. Claims at or before that snapshot must agree.
            const tK = c.race.last && c.race.last.tm != null ? c.race.last.tm : -Infinity;
            const known = x => (x > tS + 1e-3 && x - HAZ.PAD_RESPAWN <= tK + 1e-9 ? x : 0); void eff;   // 1 ms: a pad expiring exactly now is ready on both sides (float rounding of s.tm + remaining)
            const diffs = rs.sim.pads.map((p, j) => Math.abs(known(c.race.pred.sim.pads[j].readyAt || 0) - known(p.readyAt || 0))), d = Math.max(...diffs);
            if (T.lateCheck && d > 0.05 && !T.padWhy) { const j = diffs.indexOf(d), p = rs.sim.pads[j]; T.padWhy = { k, j, kind: p.kind, s: Math.round(p.s), pd: +p.d.toFixed(1), pred: c.race.pred.sim.pads[j].readyAt, srv: p.readyAt, tS, tK, predT: c.race.pred.sim.time, me: Math.round(c.race.pred.me.s) }; }
            T.padDiffMax = Math.max(T.padDiffMax, d); if (T.lateCheck) T.padDiffLate.push(d);
          }
          T.leads.push(c.lead);
        }
        if (rs.sim) for (const r of rs.sim.racers) {
          const p = prevSrv.get(r.id) || {};
          const L1 = r.lap === 0 ? '' : 'L2';   // contested decisions are asserted on lap 1 only
          if (r.shieldT > 0 && !(p.shieldT > 0)) { T.srvClaim[L1 + 'S:' + r.id] = (T.srvClaim[L1 + 'S:' + r.id] || 0) + 1; (T.sAt ||= []).push([r.id, r.lap, Math.round(r.s), +r.d.toFixed(1)]); }
          if (r.surgeT > 0 && !(p.surgeT > 0)) T.srvClaim[L1 + 'B:' + r.id] = (T.srvClaim[L1 + 'B:' + r.id] || 0) + 1;
          if (r.obT > (p.obT || 0) + 0.2) T.srvHits[r.id] = (T.srvHits[r.id] || 0) + 1;
          if (r.passT > (p.passT || 0) + 0.1) T.srvShieldUsed[r.id] = (T.srvShieldUsed[r.id] || 0) + 1;
          prevSrv.set(r.id, { shieldT: r.shieldT, surgeT: r.surgeT, obT: r.obT, passT: r.passT });
        }
        if (dropT == null && rs.sim && rs.sim.racers.find(r => r.id === ids[1]).s > 2700) { dropT = now; h1.ws.terminate(); reloadGate.g = createPowerGate(); }   // + a fresh gate = page reload mid-race   // after the contest and both obstacles
        await sleep(16);
      }
    })();
    await waitFor(() => dropT != null, 120000, 'past the boost row');
    await sleep(300); await waitFor(() => h1.status === 'open' && h1.ws && h1.ws.readyState === 1 && h1.race, 20000, 'reconnected');
    await sleep(2500); T.lateCheck = true; await sleep(2000);
    // steady state after reconnect: both predictors agree with the server on powers and pads
    const S = rs.sim, sv = id => S.racers.find(r => r.id === id);
    // R6 TEST: the predictor runs ~0.2 s ahead, so a flag that just changed differs for one lead interval. Require
    // agreement within 1.5 s (a stuck divergence still fails) instead of at one instant.
    for (const [k, c] of cl.entries()) {
      const agree = f => { const me = c.race.pred.me, s = sv(ids[k]); return (me[f] > 0) === (s[f] > 0); };
      for (const f of ['shieldT', 'surgeT']) await waitFor(() => agree(f), 1500, `H${k} ${f === 'shieldT' ? 'shield' : 'surge'} flag converged`);
    }
    assert.ok(Math.max(...T.padDiffLate) < 0.05, `pads converged after reconnect (max diff ${Math.max(...T.padDiffLate)}) ${JSON.stringify(T.padWhy || null)}`);
    await waitFor(() => cl.every(c => c.results), 300000, 'results');
    stop = true; await loop;
    // ---- the contested decisions ----
    const sClaims = ids.map(id => T.srvClaim['S:' + id] || 0), bClaims = ids.map(id => T.srvClaim['B:' + id] || 0);
    const report = { ids, sClaims, bClaims, predClaimed: T.predClaim.map(p => Object.keys(p).filter(x => x.length === 1)), flipMs: T.flipMs, padDiffMaxDuringRace: +T.padDiffMax.toFixed(3),
      srvHits: T.srvHits, srvShieldUsed: T.srvShieldUsed, predHits: T.predHits, corrM: cl.map((c, k) => summarize(T.corrWindow[k])), hardSnaps: cl.map(c => c.race.pred.stats.hard), lead: summarize(T.leads), results: h0.results.order.map(o => [o.name, o.pos, o.dnf ? 'DNF' : +o.time.toFixed(2)]) };
    report.feedback = { fires, reloadFires: reloadGate.fires, reloadSeed: reloadGate.g ? reloadGate.g.flags : null }; report.shieldClaimsAt = T.sAt;
    console.log('M8-CONTESTED', JSON.stringify(report));
    // ---- positive pickup feedback only from server-confirmed powers ----
    const all = (k, kind) => (T.srvClaim[kind + ':' + ids[k]] || 0) + (T.srvClaim['L2' + kind + ':' + ids[k]] || 0);
    for (const k of [0, 1]) for (const kind of ['S', 'B']) assert.equal(fires[k].filter(f => f[0] === kind).length, all(k, kind), `H${k} ${kind}: one confirmed message per server claim (no false, no duplicate after reconnect)`);
    assert.equal(fires[1].filter(f => f[0] === 'S' && f[1] === 0).length, 0, 'contest loser H1: zero positive SHIELD feedback on lap 1 although it predicted the shield');
    assert.equal(fires[0].filter(f => f[0] === 'S' && f[1] === 0).length, 1, 'contest winner H0: exactly one SHIELD message on lap 1');
    for(const k of [0,1])assert.ok(fires[k].some(f=>f[0]==='B'&&f[1]===0),'permanent boost arrows confirm both racers');
    assert.equal(sClaims[0] + sClaims[1] >= 1, true, 'the shield pad was claimed');
    assert.equal(sClaims[1], 0, 'first arrival (H0) wins the contested shield; H1 inside the re-arm never gets it');
    assert.ok(T.predClaim[1].S, 'H1 PREDICTED the shield (lead) before the server said no');
    assert.ok(T.flipMs[1].some(([k]) => k === 'S'), 'H1 prediction corrected back (shield removed)');
    assert.ok(bClaims[0]>=1&&bClaims[1]>=1, 'both racers get permanent boost arrows (lap 1)');
    assert.ok((T.srvShieldUsed[ids[0]] || 0) >= 1, 'H0 shield consumed by the obstacle on the server');
    assert.ok((T.srvHits[ids[1]] || 0) >= 1, 'H1 hit the obstacle on the server');
    assert.equal(cl[0].results.order.filter(o => o.dnf).length, 0);
    assert.deepEqual(cl[1].results.order.map(o => o.id), cl[0].results.order.map(o => o.id), 'same results both clients');
    assert.equal(report.hardSnaps.reduce((a, b) => a + b, 0), 0, 'no hard snaps');
    // ---- rematch: powers + pads cleared ----
    h0.toLobby(); await waitFor(() => h0.room.phase === 'lobby', 30000, 'lobby');
    for (const c of cl) c.ready(true); await waitFor(() => h0.room.canStart, 10000, 'canStart2'); h0.start();
    await waitFor(() => cl.every(c => c.race && c.race.pred && c.race.pred.me.s !== undefined) && rs.sim, 15000, 'race2');
    for (const r of rs.sim.racers) assert.ok(!(r.shieldT > 0) && !(r.surgeT > 0) && !(r.powCD > 0) && !(r.obT > 0), 'server powers cleared on rematch');
    assert.ok(rs.sim.pads.every(p => !(p.readyAt > rs.sim.time)), 'server pads all ready on rematch');
    for (const c of cl) { const me = c.race.pred.me; assert.ok(!(me.shieldT > 0) && !(me.surgeT > 0) && !(me.powCD > 0), 'client powers cleared'); assert.ok(c.race.pred.sim.pads.every(p => !(p.readyAt > c.race.pred.sim.time)), 'client pads ready'); }
    for (const c of cl) c.leave();
  } finally { stop = true; for (const c of (globalThis.__ngContested || [])) try { c.ws && c.ws.terminate && c.ws.terminate(); } catch (e) { } await srv.close(); }
});
