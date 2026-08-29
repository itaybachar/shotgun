# Shotgun — field test handoff

Eight live runs against the Google provider, Seattle and North Jersey, 2026-08-28/29.
Raw per-run option tables live in `field-test-log.md`; this file is the curated brief.

**Your two jobs, in order:**
1. Fix the P1s below.
2. Turn the eight scenarios in §5 into `DEMO_TRIPS` entries so any of this can be re-run in one click.

---

## 0. Ground rules

- **Don't "fix" what §6 lists as verified working.** Several systems were suspected and cleared;
  re-litigating them wastes calls and risks regressions.
- **The app changed mid-testing.** `own-car`, per-friend `loadMin`, `strandsReason` and the
  blocked-option UI all appeared between the first and second run. Re-read before trusting any
  line reference here.
- **Google quota is capped at 300 req/day per API** and a throttled run produces *confidently wrong
  plans*, not obvious errors — see #3. If you re-run and see `OVER_QUERY_LIMIT`, discard the result
  entirely rather than reading around it.
- **A visible `BEST` badge means a human overrode the selection** (`recommended && !selected`,
  `OptionCard.tsx:56`). Don't read a screenshot with a BEST badge as the app's own default.

---

## 1. P1 findings

### #5 — `score()` ranks on the wrong quantity
**The single highest-value fix. Confirmed at three magnitudes and proven un-tunable.**

`score()` reads `friendMin` — the rider's leg *up to the rendezvous* — while `riderTotalMin`
(door-to-door) already exists on every option and is displayed to the user. When the driver is
indifferent between options, ranking is decided entirely by `friendMin`, which systematically
prefers carpooling even when it costs the rider heavily.

| Run | Picked | Rider door-to-door | Best available | Driver cost |
|---|---|---|---|---|
| S1 | They drive to you | 25 min | 15 min | +0 either way |
| S3 | They drive to you | 1:26, $7.88 | 1:04, $6.56 | +0 either way |
| S3-B | *(at driverWeight 1.0)* | unchanged | — | — |

**S3-B proves tuning cannot fix it.** Halving `driverWeight` 2.5 → 1.0 left the recommendation
identical, because the winning option has `driverAdded = 0` — the weight multiplies zero and drops
out. The rider's best option actually fell from 2nd to 3rd.

**Fix:** score on `riderTotalMin`, not `friendMin`. Keep `driverWeight` for the driver term.
Expect this to reorder most recommendations across every scenario — that is the point. Re-run
S1 and S3 to confirm the inversions disappear.

### #26 — destination parking is invisible
**Four independent sightings. One model term fixes all of them.**

Nothing anywhere prices parking at the destination — not cost, not time-to-find, not availability.

- **S4**: driver parks at SeaTac for ~2.5 days. Reported trip cost **$4.19**. Real cost $100+.
- **S1**: Jonah drives 3 min rather than walking 4, because arriving by car is free.
- **S2**: a paid garage 400 m from Lumen Field proposed as a meetup, with no parking cost attached.
- **Field note (N6)**: the crew would really transfer to Mitch's car in Cherry Hill to avoid paying
  for South Philly parking — a decision the app has no way to represent.

**Fix:** add parking cost + time at the destination to `CostSettings` and into `riderTotalMin` /
`own-car` scoring. This is also the term that makes the pod model's vehicle-handoff behaviour
emerge on its own (§8).

### #23 — toll "deltas" are absolute tolls whenever the base lookup returns nothing

`providers/google.ts` → `tollsImpl`:

```ts
const prices = data.routes?.[0]?.travelAdvisory?.tollInfo?.estimatedPrice
if (!prices?.length) return 0
```

"No toll info in the response" and "this route is toll-free" both return `0`. When the base lookup
comes back empty, `baseTollsUSD` becomes 0 and `tollDeltaUSD = max(0, t - baseTollsUSD)` reports the
detoured route's **absolute** toll as though the detour caused it.

- **N6**: Esha's door-pickup card showed **$29.20** — numerically identical to the entire trip's
  toll total. Tenafly to Philadelphia cannot be toll-free (it crosses into PA), so a $0 base is
  provably wrong.
- **N5**: a door-drop card reported **$2.40 TOLLS** while the trip total for the route *containing
  that drop* reported **$0.00** — both on screen simultaneously.

**Fix:** return `null` (unknown) when `tollInfo` is absent, and suppress `tollDeltaUSD` entirely when
the base is unknown. `estimateTollsUSD` already handles `null` correctly and declines to cache it.
Two related weaknesses worth the same pass: the toll lookup runs TRAFFIC_UNAWARE while the real
route is traffic-aware (so it can price roads you don't drive), and there is no
`routeModifiers.tollPasses`, so E-ZPass vs cash is undifferentiated (NJ/NY cash runs 30–50% higher).

### #13 — ferry fares are invisible; car options across water are priced on road miles

**S2**: "Drive themselves" from Bainbridge Island priced at **$1.53 fuel**. A Washington State Ferry
vehicle + driver is **$17–30** each way. `gasCostUSD()` multiplies road distance, and a 35-minute
sailing contributes almost no miles.

Consequence: full transit tied it at *exactly* 1:03 and lost on sort order — with any ferry cost in
the model, transit wins outright. Generalises to any priced link road distance can't see.

Related, same run: **#15** taxi options generated straight across the crossing ($86.53, $65.24,
ranked 3rd), and **#16** the driving estimate ignores sailing schedule and queue while the transit
estimate correctly showed a 30-minute wait.

### #11 — `own-car` riders are billed a cost share they're excluded from

The option card says "not part of the cost split"; the rider stub still prints **YOUR SHARE**.

- **S4**: trip reads "1 in the car", driver alone pays $4.19 — and Harel's stub also bills $4.19.
- **S2**: same, $2.77 each way. **S1**: same, $0.24.

Trip totals and occupancy are correct; the leak is in the stub. `full-transit` riders are handled
correctly (no share line), so the bug is specific to `own-car`.

### #3 — a transient rate limit silently deletes options and corrupts the plan

`DISTANCE_MATRIX: OVER_QUERY_LIMIT` is the per-period throttle, not the daily cap. In S1 run 1 it
removed the drive sub-mode of Tyler's return, which starved `mirrorOf()` of the option it needed;
the plan then sent him home by bus, 34 min, while his car sat in the driver's driveway. Run 2 on
identical inputs got it right. The degraded plan was rendered with the same confidence as a clean one.

**Fix:** retry to completion, or mark the plan degraded and name the missing options.

---

## 2. P2 findings

- **#14 / #19 / #4 — endpoint collapse.** Meetup candidates pile up at whichever trip endpoint the
  rider's corridor reaches. S2 proposed a garage **400 m from Lumen Field** with an 8-minute driver
  detour; N4's relay picked **"Princeton"** — the venue's own station; S1 offered a transit meetup
  two blocks from the driver's front door. **Guard on domination, not proximity** — S3 showed a
  nearby-but-legitimate pair (+4 driver min bought the rider 12), which must survive.
- **#18 — `findMeetupSpot` returns unusable parking.** Three distinct failures: a **private
  residential condo garage** (S3, "Hardwood Condominiums - Parking"), bare **street intersections**
  with no facility name (S4 "S Holden St & 2nd Ave S", S3-B "Lakeside Ave S & S Day St"), and poor
  geography (+17 min detour for a Northgate rider). Google's `parking` type includes private lots;
  needs an access/type filter. Breaks the stated v1.5 rule.
- **#12 — walking is not a mode.** `FriendModes` is drive/transit/taxi. A walk only ever surfaces
  disguised as "Full transit, no pickup", and only when the provider happens to return a walk-only
  itinerary. S1: Jonah lost the walk-vs-drive comparison **by one minute**. S4: a bare 28-minute
  walk leg described as "transit takes them home".
- **#28 — `waitMin` is unbounded.** N5 offered an option with **WAIT 7 HR 25 MIN** and a 10 hr 14
  total as a peer. Ranked last correctly, but never filtered. Wants a cap (~60–90 min).
- **#19 / #20 / #21 — relay is structurally half-built.** Outbound-only by construction; the relay
  driver has no modes, no stub, no cost split, no return leg. Hub candidates come only from
  `transitSteps` arrival stops, so **through-stops are invisible** — in N4 the one sensible pickup
  (New Brunswick, a through stop on the NEC) could never be found. **Itay's decision: remove relay
  as a concept, by promotion into the pod model, not deletion.** Keep the Voorhees case as a test.
- **#27 — stubs show one date on a multi-day trip.** S4's stubs read "FRI, SEP 11" with a HOME block
  at "11:40 PM" that is actually Sunday; one rider's arrival is Monday.
- **#29 — re-submitting gives no visible feedback.** The busy indicator sits on the CALL SHOTGUN
  button, off-screen once results are showing. A full re-plan can complete with no perceptible event.
- **#10 — a blocked-reason is false.** "X didn't bring their own car" fires when their car is parked
  at the driver's house, contradicting the card directly above it. It means "not to the venue".
- **#17 — vague meetup names.** "Seattle" (S2, a ferry terminal), "near Mid-Beacon Hill, WA" (S4).

## 3. P3 / cosmetic

- **#8** — transit leg durations are never rendered (`OptionCard.tsx:105-122` prints minutes for
  walk legs only), so every transit card looks like it doesn't add up.
- **#7** — "Full transit, no pickup" is the wrong frame for a rider who lives at the venue.
- **#6 / #24** — absurd backtrack options (a 6 hr 39 journey in N6, 3 hr 07 in S4) are offered as
  peers with no signal. Correctly ranked last every time.
- **#9** — cost column labels alternate between "THEIR COST" and "THEIR FUEL".

---

## 4. The one-sentence theme

**Routing, ordering, scheduling and vehicle-state tracking are sound; every real defect is about
what the model is not allowed to see** — the rider's door-to-door time, parking, ferry fares,
walking, and the difference between "free" and "unknown".

---

## 5. Scenarios to build as `DEMO_TRIPS`

Coordinates are not recorded here — resolve each place through the app's Places search and bake in
exact `location` + `placeId` the way existing entries do. `DemoTrip` needs three new fields to
express these: **`roundTrip: false`**, per-friend **`loadMin`**, and a **settings override** for
driverWeight. Group them Seattle / North Jersey; a flat list of eleven is unusable.

| ID | Run | Riders | Guards |
|---|---|---|---|
| **S1** | 3441 33rd Ave W → Climate Pledge Arena, Sat, arrive 19:00, return 22:00 | Tyler @ Sloop Tavern (drive+transit); Jonah @ Dick's Drive-In Queen Anne (drive+transit) | #5 inversion (10 min), #12 walk-vs-drive, #11 |
| **S2** | 3441 33rd Ave W → Lumen Field, Sun, arrive 12:00, return 16:30 | Marcus @ Bainbridge Island (all modes) | #13 ferry fare, #15 taxi over water, #16 schedule, #14 collapse |
| **S3** | Easy Street Records → Chateau Ste Michelle, Sat, arrive 14:00, return 18:00 | Priya @ Proctor District, Tacoma (drive+transit) | #5 at scale (22 min), #18 condo garage, backtrack geometry |
| **S3-B** | as S3 but **one-way**, **driverWeight 1.0**, + Noam @ Northgate Station **loadMin 15** | | #5 un-tunable proof, one-way warning, `loadMin` regression |
| **S4** | 3441 33rd Ave W → SeaTac, Fri arrive 05:30, **return Sun 23:40** | Moose @ Columbia City (transit only); Harel @ Beacon Hill (all) | #26 parking, #27 multi-day stub, #11, multi-day return |
| **N4** | 40 Mellon Ln, Tenafly → Princeton University, Sat, arrive 15:00, return 20:00 | Matan @ Williamsburg (transit only) + **relay Sam @ New Brunswick** | #19/#20/#21 relay, NYC toll deltas |
| **N5** | 40 Mellon Ln → Mountain Creek Resort, Sat, arrive 09:00, return 16:00 | Itamar @ Wayne (transit only); Gil @ Ridgewood (**all modes off**) | #28 unbounded wait, #23, no-transit gate, one-option degradation |
| **N6** | 40 Mellon Ln → Xfinity Mobile Arena, Sat, arrive 19:00, return 23:00 | **Enter scrambled:** Cherry Hill, then Fort Lee, then Newark — all transit-only | #23 toll delta, waypoint-reorder regression |

N6's rider order is load-bearing: entering them out of geographic sequence is what tests the reorder.

---

## 6. Verified working — do not "fix" these

- **Waypoint reordering** (N6, N5). Scrambled input produced correct geographic pickup order,
  monotonic times, and arrival landing exactly on target. `buildCombined`'s
  `order.forEach((riderIdx, legIdx))` mapping over `waypointOrder` / `legDurationsMin` is sound.
- **Return-leg vehicle tracking** (S1 run 2, S3, S4, S2). `carAt` / `bringsOwnCar` / `blockedBy` /
  `mirrorOf` correctly block impossible returns with precise reasons — *"Marcus's car is at Lumen
  Field, not here"*. Four clean confirmations.
- **Transit gating** (N5). No service to the venue correctly suppresses the mid-route scan and says
  so, without burning probes.
- **Degradation to one option** (N5). All modes off yields door pickup only — no error, no crash.
- **Timezone resolution** (every run). Destination-local times, correctly labelled.
- **Toll magnitudes** (N4). Base $14.29/$12.00 with Brooklyn door-pickup deltas of $41.09/$46.99 —
  large NYC tolls including congestion pricing are being captured. The *delta arithmetic* is #23;
  the underlying figures are good.
- **`loadMin`** (S3-B2). Reaches `score()`, `buildCombined`, and the transit-meetup path; correctly
  does *not* apply to `meet-driver` / `own-car`, which never stop the car.
- **One-way mode** (S3-B). Correct warning swap, no return tab, no leakage.
- **Cost split arithmetic** (all runs). Gas + tolls ÷ occupants checks out every time; occupancy
  counting is right. Only the stub's share line leaks (#11).

## 7. Withdrawn and open

- **#1 withdrawn** — "return ignores where the car ended up". The system is correct; #3 caused it.
- **#2 downgraded** — `blockedReason` *is* assigned and does disable cards.
- **#25 withdrawn** — BEST/PICKED divergence was a manual override, not internal disagreement.
- **#8 closed** — not bad arithmetic, just undisplayed transit durations.
- **Open, untested:** whether `mirrorOf()`'s `default:` branch *should* mirror the outbound kind for
  a rider with no vehicle anywhere. Needs a fresh run with nothing clicked.
- **Structural fact:** true "zero options" is unreachable — `direct` generates unconditionally, so
  every rider always has at least one option. Design for one-option, not zero.

## 8. Where this is heading

Itay's stated end state: **give the app a destination and N people, each with a start point and a
car with a seat count, and have it solve for the best pod assignment** — who drives, who rides with
whom, one driver or several. Today's single-driver model is a way-station.

Two consequences for how you prioritise:

- **Seat capacity does not exist anywhere** in the codebase (`occupants` only divides gas). It is
  currently masked by the three-rider cap, and becomes a hard constraint in the pod model.
- **Relay is the prototype of the second-driver case** and its geometry code is reusable; its data
  model (`Friend.relay`) is what is wrong. Fix by promotion, not patching.

The parking term (#26) is the highest-leverage thing to add before that redesign: it explains four
existing findings and is what makes vehicle-handoff decisions emerge naturally once riders' cars and
seats are first-class inputs.
