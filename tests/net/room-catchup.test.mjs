// R7 over REAL sockets: a 5-human room at 100 ms lag through the shipping netcode (NetClient +
// Predictor). H5 sits on the grid for 15 s, then drives: the server assists it, the leader gets
// nothing, and H5's own-car prediction corrections stay flat while the assist switches on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scenario, driver } from './scenario.mjs';

for (const [lagMs, jitterMs] of [[100, 0], [200, 30]]) test(`5 humans, ${lagMs} ms lag, ${jitterMs} ms jitter: trailing human assisted by the server, prediction corrections flat across the 6 s boundary, leader untouched`, async () => {
  const per = new Map();   // client index -> { samples: [[correction, mul]], maxMul }
  const drivers = i => { const d = driver(i); let n = 0; return (pred, k) => { const x = d(pred, k); return i === 4 && n++ < 15 * 60 ? { ...x, up: 0, boost: 0 } : x; }; };
  const onFrame = c => {
    const P = c.race.pred, i = +c.name.slice(1) - 1; const o = per.get(i) || { seen: 0, samples: [], maxMul: 1 }; per.set(i, o);
    const cs = P.stats.corrections; for (; o.seen < cs.length; o.seen++) o.samples.push([cs[o.seen], P.me.catchMul || 1]);
    o.maxMul = Math.max(o.maxMul, P.me.catchMul || 1);
  };
  const r = await scenario({ humans: 5, lagMs, jitterMs, raceSeconds: 40, drivers, onFrame, room: { countdownMs: 2500 } });
  for (const c of r.clients) { assert.equal(c.hardSnaps, 0, 'no hard snaps'); assert.equal(c.resyncs, 0); }
  assert.equal(r.server.overruns, 0);
  const tr = per.get(4); assert.ok(tr.maxMul > 1.02, `H5 assisted (max multiplier ${tr.maxMul})`);
  const on = tr.samples.findIndex(([, m]) => m > 1); assert.ok(on > 40, 'assist switched on mid-race (sample ' + on + ')');
  const before = tr.samples.slice(20, on).map(x => x[0]), across = tr.samples.slice(on - 20, on + 200).map(x => x[0]);
  const mx = a => Math.max(...a), p95 = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
  console.log(`[${lagMs}/${jitterMs}] H5 corrections (m): before assist p95 ${p95(before).toFixed(4)} max ${mx(before).toFixed(4)} | across boundary p95 ${p95(across).toFixed(4)} max ${mx(across).toFixed(4)} | samples ${tr.samples.length}`);
  assert.ok(mx(across) < 0.05, `corrections across the assist boundary stay flat: max ${mx(across)} m`);
  // the leading client (furthest ahead on the server) never sees a multiplier above 1
  const lead = r.authoritative.reduce((a, b) => (b.prog > a.prog ? b : a)); const li = +lead.id.slice(1) - 1;
  assert.ok(li !== 4); assert.equal(per.get(li).maxMul, 1, `leader ${lead.id} never assisted`);
});
