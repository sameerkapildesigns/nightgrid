// R6 TEST long soak: node scripts/soak-r6t.mjs [--secs 600] [--racers 20] [--humans 2] [--laps 5] [--seed 1234] [--maps a,b]
// Prints one JSON line per map and exits 1 on any NaN, DNF, or snapshot divergence. Headless; no browser.
import { soakMap } from '../tests/helpers/soak-r6t.mjs';
import { MAP_KEYS } from '../src/core/maps.js';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const opts = { secs: +arg('secs', 600), racers: +arg('racers', 20), humans: +arg('humans', 2), laps: +arg('laps', 5), seed: +arg('seed', 1234) };
const maps = String(arg('maps', MAP_KEYS.join(','))).split(',');
let bad = 0;
for (const m of maps) {
  const t0 = Date.now(), r = soakMap(m, opts), ok = !r.nonFinite && !r.dnf.length && (!r.snapAir || r.snapAir.same) && (!r.snapInv || r.snapInv.same);
  if (!ok) bad++;
  delete r.launches; delete r.trickLandings;
  console.log(JSON.stringify({ ok, ...r, wallSec: +((Date.now() - t0) / 1000).toFixed(1) }));
}
process.exit(bad ? 1 : 0);
