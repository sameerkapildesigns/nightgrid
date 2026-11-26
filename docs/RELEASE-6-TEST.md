# NIGHTGRID R6 TEST candidate (not a production release)

Base: R5 `6e94792969a159996c126959017465598d04352e` (paired build d5e96ba764bf, protocol 4).
This is a feel test for Sameer. Nothing here is pushed or deployed, and no deployment, DNS, paid service or package
upgrade is part of it. Frontend and Worker must be built from the same tree: **protocol 5**, new build id.

## What to feel

### 1. Speed feel (presentation only; simulated speed unchanged)
- Speed-linked FOV on top of Comfort: 70° (vertical) at cruise, widening only above ~75 % of top pace and with nitro
  tier. Comfort tops out at 78°, Dynamic at 84°. The brief's 70 → 95–100° are horizontal chase-cam numbers; the game
  already cruises at ~102° horizontal, so the curve shape is used, not the raw numbers (`src/client/comfort.js SPEEDFX`).
- Chase camera lower (1.85 m + speed) and slightly closer (6.5 m + speed), with a small distance lag so acceleration
  and nitro pull it back a little. No added sway or roll.
- Edge speed lines scale with speed and nitro under Comfort too (reduced, clear centre radius 46 %). Off with reduced motion.
  Slipstream wake lines appear after 1 s in a wake and peak at 3 s.
- Speed shake only above ~75 % of Tier-3 top speed, tiny, smaller under Comfort, zero when Shake is Off (Comfort default).
- Audio: engine already follows velocity; wind gains a high-speed whoosh; nitro tier/Perfect cues; short doppler pass cue.
- Arch gates over long straights, violet/cyan glow strips into and out of every Velocity inversion, gold chevrons and a
  lip bar before every ramp. Velocity, Casino, Summit and Shinrai only.

### 2. Nitro and air (Asphalt first)
- One bar, tiered burn: press = Tier 1 (5 %/s), re-fire (release + press within 0.3 s) = Tier 2 (10 %/s), again =
  Tier 3 (15 %/s). Tier power is a fraction of R5's boost gap: Tier 2 = the R5 boost cap exactly, Tier 1 = 0.55 of the
  gap, Tier 3 = 1.4 of the gap (~+14 % over base on Velocity). Base pace unchanged.
- Perfect Nitro: re-fire while the bar is in its last 20 % → Tier-3 power at Tier-2 drain, once per burn. Screen
  brightens, slight edge blur, violet flame core and bar, audio cue. A notch on the bar marks the 20 % window.
- Earned by risk: passive refill cut to 4 %/s (R5 10 %/s); airtime +8 %/s on a reward-eligible jump (cap 16 % per jump);
  near miss +10 % (unchanged); wreck recovery refills the bar; gold arrow pad +25 % plus a free Tier-2 surge; nitro
  canister +50 %; canisters/shields re-arm in 0.5 s (R5 1.5 s); +4 %/s holding speed on an inverted deck.
- Air tricks are one button: press X (or touch Brake) in the air. Steer held left/right = barrel roll that way, no steer
  = flat spin. Costs 10 % of the bar; refused if the bar or the remaining airtime cannot cover it. A completed trick
  with a clean landing on a reward-eligible jump fires a 1 s Tier-2 landing burst (flash, green flame core). An open or
  messy landing pays nothing. Button held through the lip does not trigger; it needs a fresh press.
- Drift mini-turbo: stages at 0.6 / 1.7 / 2.6 s of drift (blue / orange / purple sparks), exit burst 0.35 / 0.7 / 1.1 s,
  never past the Tier-1 cap. Ending a drift against a wall forfeits it. Existing drift meter gain kept.
- Slipstream: 1.5 s in a wake = R5 slingshot (kept); 3 s = charged slingshot that also holds full tow for 3 s. Any
  contact (wall hit, car bump, traffic, obstacle) breaks it. Slipstream refill stays at R5's doubled rate.
- Ramps: two new Velocity drops (big kicker pop 5 / long skim pop 3.5, ~2 s air at 100 m/s), one Shinrai kicker on its
  only straight (~1.2 s at 75 m/s), Casino lips varied (pop 4.2 high kicker / 1.5 skim), Summit lips varied
  (4 / 3 / 1 / 2.5). Every lip lands inside its validated window up to each map's absolute speed ceiling.

### 3. Upside-down moments
- Velocity rebuilt around **two** inversions instead of one: each half climbs to a 60 m deck, 300 m half-twist, a short
  inverted sweeper, 300 m half-twist back, an upright deck sweeper, then a sky drop. Two inverted stretches of ~460 m
  (U.y < -0.2; ~350 m fully inverted each). R5 had one ~820 m stretch (~710 m fully inverted). Roll rate 1.125°/m, no
  360° road roll, no loop. Camera behaviour on inversions is unchanged from R5 Comfort.
- Kage and Legacy are byte-identical to the R5 base (raw builders and every derived track field, all variants, hazards).

### 4. Bot pacing
- Pure-style bounded pacing replaces the fixed rubber band: per-bot skill (seeded, in snapshots), correction saturating
  at a 150 m window, race arc easing bots ahead during the first ~70–80 % and letting skilled bots push in the last
  20–30 %. Multiplier clamped to [0.90, 1.07]; a non-boosting bot never exceeds the human Tier-2 cap.

## Compatibility and records
- Protocol 5 appends compact field `nx` (packed nitro byte) after `tk`; earlier indices unchanged. New racer fields
  ride in full snapshots / reconciliation automatically and are listed in `VIEW_FIELDS`. Protocol-4 peers are refused.
- All six maps use new `r6t` record keys. R5 and older keys are untouched (never read, overwritten or deleted).
- Small sim fix: a near-centre obstacle hit (|lateral offset| < 5 cm) now deflects toward the open road instead of
  picking a side from float noise.

## Verification (local container, 21 Nov 2026)
- `npm test`: 454/454 (R5 base 422; new: r6t-nitro 13, r6t-botpace 5, r6t-speedfx 5, r6t-soak 6, r6t-preserved 2, airjump +1).
- `npm run test:net` (real WebSockets, sequential): 37/37. `tests/net/contested.test.mjs` was re-mapped to the new
  Velocity layout (see the test header) and passed 3/3 consecutive runs plus the full-suite run.
- `npm run test:worker` (local workerd): 4/4.
- `npm run test:soak -- --secs 600 --racers 20 --laps 5`: 6 maps, 120/120 finishers, no NaN, mid-air and
  mid-inversion JSON snapshots continue bit-identically.
- Browser (SwiftShader, local Chrome via `NG_CHROME`): `test:feel` PASS (cruise FOV 70°, T1/T2/T3 72/74.1/76.5°,
  Comfort cap 78°, ~304/353/368/381 km/h with catch-up off, Perfect brighten, real Velocity jump + flat spin + landing
  burst, inverted deck, phone landscape Comfort, reduced motion = no lines). R5 `r5-comfort`, `r5-air-views`,
  `r5-touch-roll` still pass. `npm run build` OK, `npm run scan` 0 findings.
- Not run: `npm run test:e2e` (`tests/e2e/run.mjs` pins pre-R4 map lengths and already fails on the R5 base),
  `test:mp` multi-browser scenarios, hosted/phone hardware.

## Not done / limits
- No hosted soak, no real-phone FPS, no audio blind test. Software-rendered screenshots are not performance evidence.
- Bots do not use tiers, tricks or mini-turbos (their flames show Tier 2 when boosting).
- No inverted deck on Casino or Summit (optional item skipped to keep the patch robust).
- Shinrai's only straight now holds the kicker, so its seeded extra gold pad has no legal station.
- Snapshots do not carry the construction seed used by weapon rolls (pre-existing); restore with the race seed, as the
  room server and predictor already do.
