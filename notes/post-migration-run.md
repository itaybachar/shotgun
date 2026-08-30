# Shotgun — post-migration regression run

All eleven `DEMO_TRIPS` presets against the live Google provider, 2026-08-30, on
branch `provider-matrix-migration`.

The original `field-test-log.md` was measured against the legacy Directions and
Distance Matrix services, which the app no longer uses. This is the replacement
baseline: same scenarios, migrated engine. Figures differ from that record for
two legitimate reasons — the runs are on different dates, and the ranking rule
changed — so it is a new baseline rather than a comparison.

**Zero errors across all eleven.** No `error-strip` rendered, no plan failed,
no preset timed out.

---

## Per preset

| Preset | Wall | Routes | Matrix elem | Toll-bearing |
|---|---|---|---|---|
| Bongos, Ballard + Capitol Hill | 2.5s | 29 | 26 | 8 |
| Stevens Pass, three riders | 3.8s | 41 | 75 | 10 |
| Climate Pledge Arena | 2.5s | 29 | 34 | 8 |
| Lumen Field, Bainbridge | 4.0s | 17 | 21 | 4 |
| Chateau Ste. Michelle, Tacoma | 3.0s | 15 | 25 | 4 |
| Chateau Ste. Michelle, one-way | 1.1s | 14 | 24 | 3 |
| SeaTac, back Sunday | 3.4s | 27 | 35 | 6 |
| Cherry Hill, Manhattan | 3.3s | 17 | 25 | 2 |
| Princeton, Williamsburg | 2.1s | 13 | 10 | 2 |
| Mountain Creek, no transit | 1.3s | 13 | 0 | 8 |
| Xfinity Mobile Arena, scrambled | 3.4s | 35 | 30 | 4 |

Wall times where a preset was re-run in the same session read near zero: the
session cache serves the whole plan, and the counter deliberately counts calls
the engine made rather than cache misses.

Worst case is **3.8 seconds** for a three-rider round trip — 9.4 seconds of API
time, overlapped by planning riders concurrently.

---

## What each preset confirmed

- **Stevens Pass** — the sharing tie-break fires for all three riders. Itay and
  Tyler drive to the driver's place and leave their cars there (+7 and +13 min
  on their own journeys, zero for the driver); Theo gets a door pickup at +6.
  Before the tie-break existed, all three were told to drive separately.
- **Lumen Field / Bainbridge** — ferry renders as a real transit line, walk legs
  coalesce to `1m · ferry · 2m · H Line · 15m`, tolls resolve at $1.50 for the
  SR-99 tunnel, and full transit correctly beats driving across the water.
- **Chateau Ste. Michelle** — Priya drives herself at 1:05. Riding along costs
  her 21 minutes, well outside the tolerance, so the tie-break correctly
  declines to override. This is finding #5 staying fixed.
- **Cherry Hill and Princeton** — both render **"Tolls — not priced"** with the
  explanation, rather than `$0.00`. The three-state toll handling survives the
  move to ride-along pricing.
- **Mountain Creek** — "No transit service found for this window." The transit
  gate still fires and still saves the probes behind it.
- **Xfinity Mobile Arena** — scrambled input reorders to Fort Lee, Newark,
  Cherry Hill. Arithmetic closes: ($14.94 gas + $20.50 tolls) / 4 = $8.86.

---

## Defect found and fixed by this run

**The sharing tie-break overspent the driver on very short rider journeys.**

At Climate Pledge Arena, Jonah lives two minutes from the venue. The tie-break
promoted a door pickup costing the driver five minutes — to save Jonah nothing
at all. The five-minute floor on the tolerance was the culprit: proportional
above about half an hour, nonsense below it.

The driver's detour is now also capped at the rider's own journey length. Nobody
spends longer collecting someone than that person's whole trip would take.

Verified surgical: Jonah reverts to driving himself; Theo, whose journey is 93
minutes, keeps his +6-minute door pickup on the Stevens Pass run.

---

## Open, unresolved

**Xfinity toll figure moved between runs.** An earlier run the same day read
$25.30; this one reads $20.50. Not reproducible — traffic-unaware versus
traffic-aware, optimised versus not, raw destination versus navigation point,
and three departure times all return $20.50, and the app agrees with a direct
probe. No evidence the ride-along change caused it, but the old figure could not
be recovered either. Worth watching on the next Philadelphia run.

**Rider drive times are free-flow.** The driving matrix is deliberately untimed,
as it always was, so "Marcus drives 54 min" and cab fares are traffic-unaware
while the driver's own figures are traffic-aware. Turning it on moves the matrix
from the Essentials tier to Pro and roughly halves the monthly ceiling.

**`driverAddedMin` is still a per-rider marginal cost.** Each card's "+N min" is
computed as though that rider were the only pickup. On the Philadelphia run the
three cards claim +11/+11/+19, but the real joint detour is far smaller because
the pickups overlap. Unchanged by this work, and the largest remaining
correctness gap.
