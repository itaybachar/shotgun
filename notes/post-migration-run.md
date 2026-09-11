# Shotgun — post-migration regression run

All eleven `DEMO_TRIPS` presets against the live Google provider, 2026-08-30, on
branch `provider-matrix-migration`. Six of them were re-run on production on
2026-09-11 — see [the end](#re-run-on-shotgunrideapp-2026-09-11).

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

---

## Re-run on shotgunride.app, 2026-09-11

Six presets against production after Phase A. The engine is unchanged; what's
new is around it:

- the Cloudflare Worker now serves the app;
- the time-zone and drop-off lookups go through the Worker, on the server key;
- every plan claims from the budget before it starts.

This was the production build on the deployment key, with developer mode on for
the preset list. Presets roll forward now, so the dates were:

- the Saturday presets: Saturday 2026-09-19;
- Lumen Field: Sunday 09-13;
- Cherry Hill, which has no date: that evening.

**Zero errors across all six.** No error strip, no incomplete-options warning,
no closed sign. All six budget claims were granted.

| Preset | Wall | Routes | Matrix elem | Toll-bearing | 08-30 |
|---|---|---|---|---|---|
| Lumen Field, Bainbridge | 5.7s | 17 | 21 | 2 | 4.0s · 17 · 21 · 4 |
| Chateau Ste. Michelle, Tacoma | 5.1s | 15 | 25 | 2 | 3.0s · 15 · 25 · 4 |
| Chateau Ste. Michelle, one-way | 2.0s | 14 | 24 | 1 | 1.1s · 14 · 24 · 3 |
| Cherry Hill, Manhattan | 5.3s | 17 | 25 | 2 | 3.3s · 17 · 25 · 2 |
| Princeton, Williamsburg | 3.1s | 13 | 10 | 2 | 2.1s · 13 · 10 · 2 |
| Mountain Creek, no transit | 1.9s | 13 | 0 | 4 | 1.3s · 13 · 0 · 8 |

Each plan also made one drop-off lookup. As on 08-30, these are the calls the
engine made, cache hits included. The one-way Chateau run came straight after
the round trip to the same winery, and resource timing shows that ten of its
eighteen Routes requests were answered from the session cache.

### What moved

- **Routes and matrix elements: identical on all six.** Phase A changed where
  requests come from, not what the engine asks for.
- **Toll-bearing routes: 13, down from 23.** This isn't Phase A. `49597c3`
  stopped pricing tolls on door-pickup routes, twelve minutes after the 08-30
  table was written. Now each direction prices one route when nobody is a
  waypoint, and two when someone is (the base route and the combined one).
  Mountain Creek has two door pickups, so it prices four.
- **Wall time: slower on all six, by 0.6 to 2.1 seconds.** Only part of that is
  Phase A's:
  - The budget claim is new and runs before anything else: 74 to 332 ms.
  - The drop-off lookup was already there, but it now goes through the Worker:
    249 to 439 ms when it isn't cached.
  - The other half-second to two seconds happens during planning itself.
    Google being slower that day is the likeliest cause, but 08-30 recorded no
    per-call times, so this run can't confirm it.

  The browser pane was hidden during the run, which pauses animation frames,
  so the one frame the app waits for before planning came from a timer instead.
  Wall times match the network span to within 0.06 s, so the timer didn't
  inflate them.

### What each preset confirmed

- **Time zones through the Worker.** The Seattle presets were planned on a
  device set to Eastern time, and the Lumen Field times came out in PDT. The
  spend tally shows zero Time Zone calls because the zone is resolved when the
  destination is chosen, before the counter resets for the plan.
- **Lumen Field / Bainbridge:**
  - Tolls: $1.50 both ways, the SR-99 tunnel figure from 08-30.
  - Per head: $2.45, which is the driver's own gas and toll, so Marcus isn't in
    the car. On 08-30, full transit won.
- **Chateau Ste. Michelle, Tacoma:**
  - Tolls: none on the way out, $3.20 home.
  - Per head: $3.16 on the way out, the driver alone again, so Priya drives
    separately, as on 08-30.
- **Chateau Ste. Michelle, one-way:**
  - Priya and Noam both drive: Priya for an hour ($6.24 in fuel), Noam for 26
    minutes ($2.56).
  - Priya is still told to drive rather than ride along, so finding #5 stays
    fixed.
- **Cherry Hill:**
  - "Tolls — not priced" still shows on both legs, with the explanation.
  - Alex drives, 1 hr 37 min.
  - The driver leaves at 4:54 on a Friday and takes 126 minutes; the 11 PM ride
    home takes 98.
- **Princeton:**
  - "Not priced" on both legs.
  - Matan can only take transit, and goes full transit both ways on the
    Northeast Corridor: 2 hr 15 out, 2 hr 31 home.
- **Mountain Creek:**
  - "No transit service found for this window" still shows, and the transit
    probes behind it are still skipped (zero matrix elements).
  - Itamar and Gil both get door pickups and door drop-offs.
  - Tolls read $0.00: a route known to be toll-free. Cherry Hill and Princeton
    say "not priced" instead.

The picks for the first two presets weren't read directly. The script that
reads them missed the card titles until after both had run, and re-running them
would have spent two of the day's last three shared plan slots. The per-head
figures show who was in the car.

### New observation

**The per-rider "+N min" can understate the driver's detour as well as overstate
it.**

| Mountain Creek | Cards | "Your detour" (joint) |
|---|---|---|
| Out | +7 and +14 | +27 |
| Home | +11 and +13 | +29 |

The last open item above expected overlapping pickups to make the cards add up
to more than the real detour. `49597c3` found them nearly additive on the
Philadelphia run. Here the second pickup costs the driver more with the first
rider already aboard. Of the two numbers, only the joint figure holds once more
than one rider is aboard, which matters for Phase B's carpools.
