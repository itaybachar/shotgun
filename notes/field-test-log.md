# Shotgun — field test log

Buckets: **A** provider/data truth (survives any rewrite) · **B** constraint gap the
pod-assignment redesign promotes to mandatory · **C** single-driver ranking artifact
(will be re-litigated when scoring is rewritten).

---

## S1 — Magnolia → Climate Pledge Arena · Sat 2026-08-29 · run 1

Start 3441 33rd Ave W · Dest Climate Pledge Arena · arrive 19:00 · return 22:00 · PDT resolved OK
Tyler @ Sloop Tavern (drive+transit) · Jonah @ Dick's Drive-In, Queen Anne (drive+transit)
Base: 12 min / 3.8 mi · depart 18:47 · $0.24 each · 2 in the car
**Run was partially degraded — Distance Matrix returned OVER_QUERY_LIMIT (see #3).**

### Outbound — options as ranked

**Tyler**
| # | Option | You | Tyler | Their cost | Their total |
|---|---|---|---|---|---|
| 1 ★ | They drive to you, car stays | +0 | 13 | $0.45 | 25 |
| 2 | Drive themselves, meet you there | +0 | 15 | $0.63 | 15 |
| 3 | Drive & park on your route (Parking lot, 1437 Elliott Ave W) | +3 | 11 | $0.49 | 15 |
| 4 | They come to you (transit, rte 24) | +0 | 28 + 9 wait | — | 49 |
| 5 | Transit to your route (34th Ave W & W Raye St) | +3 | 28 + 9 wait | — | 48 |
| 6 | Full transit, no pickup (44 → D Line) | +0 | 42 | — | 42 |
| 7 | Door pickup | +19 | 0 | — | 15 |

**Jonah**
| # | Option | You | Jonah | Their total |
|---|---|---|---|---|
| 1 ★ | Full transit, no pickup | +0 | 4 | 4 |
| 2 | Door pickup | +6 | 0 | 3 |
| 3 | Transit to your route (Elliott Ave W & W Prospect St) | +3 | 6 + 6 wait | 15 |
| 4 | They come to you (rte 24) | +0 | 28 + 9 wait | 49 |

Missing for Jonah: drive, own-car, drive & park, taxi — all killed by the matrix failure.

### Return — options as ranked (depart 22:00, home 22:12)

**Tyler** — every option carries "Tyler's car stays at your place — someone has to go back for it."
| # | Option | You | Tyler | Their total |
|---|---|---|---|---|
| 1 ★ | They head home from yours (**transit**) | +0 | 34 | 46 |
| 2 | Full transit, no pickup (D Line → 44) | +0 | 40 | 40 |
| 3 | Drop at transit home (Elliott Ave W & W Mercer Pl, rte 24) | +3 | 34 | 36 |
| 4 | Door drop-off | +18 | 0 | 14 |

Failed: drive-time lookup, car drop-off check — both OVER_QUERY_LIMIT.

**Jonah**
| # | Option | You | Jonah | Their total |
|---|---|---|---|---|
| 1 ★ | Full transit, no pickup | +0 | 4 | 4 |
| 2 | Door drop-off | +4 | 0 | 1 |
| 3 | Drop at transit home (Elliott Ave W & W Prospect St, rte 32) | +3 | 6 | 9 |
| 4 | They head home from yours (rte 24) | +0 | 29 | 42 |

---

## Findings

> **Revised after reading `reconcileReturn` in App.tsx.** The first pass filed #1/#2 as
> return-leg design bugs. They are not — the return-consistency system already exists and is
> correct. The throttle defeated it. Corrected below.

### #3 — A transient rate limit silently deletes options AND defeats return-leg consistency
**Bucket A · P1 — root cause of everything else in this run**
`DISTANCE_MATRIX: OVER_QUERY_LIMIT` is the per-period throttle, not the daily cap. It removed
three of Jonah's option kinds on both legs and, critically, the **drive sub-mode of Tyler's return
`meet-driver`**. Knock-on: `mirrorOf()` looks for a return `meet-driver` whose `bringsOwnCar`
matches the outbound pick; none existed, so it fell through to
`legal.find(o => o.kind === 'meet-driver')` and landed on the **transit** variant. Result: a plan
that sends Tyler home by bus, 34 min, while his car sits in the driver's driveway — produced by a
system that would have got it right on complete data. The plan is then rendered with the same
confidence as a clean run. Fail loud, or retry until complete; do not silently plan on a subset.

### #1 — (withdrawn) return leg ignores where the rider's car ended up
Not a defect. `RiderOutcome.carAt`, `bringsOwnCar`, `blockedBy`, `strandedBy` and `mirrorOf`
already model this. The wrong outcome was caused entirely by #3. **Re-run S1 clean to confirm
Tyler is sent home in his own car.**

### #2 — (revised, downgraded) stranded-car warning on every option
`blockedReason` *is* assigned (App.tsx:175) and blocked cards are disabled; `strandsReason` is a
softer second tier. The warning appearing on all four of Tyler's return options was **correct**
given the degraded input — every surviving option genuinely stranded his car, including the one
that got picked. Nothing to fix until a clean run shows otherwise.

### #5 — Carpooling wins on a metric that ignores the rider's door-to-door time
**Bucket C · P1 — the real design finding of this run**
Tyler #1 (ride with you): 25 min total, $0.45 + $0.24 share.
Tyler #2 (drive himself): 15 min total, $0.63. Driver is **+0 either way**.
#1 wins only because `score()` reads `friendMin` (13 min — the leg to your house) rather than
`riderTotalMin` (25). So whenever the driver is indifferent, ranking systematically prefers
carpooling even when it costs the rider 10 minutes. That may be the right product call — one
fewer car, shared cost — but today it is an accident of which field the score reads, and the
reason text never mentions the 10 minutes. Decide it deliberately.

### #4 — Near-duplicate meetup points beside the driver's own house
**Bucket C · P2** — *(spotted live by Itay)*
Tyler outbound: "They come to you" (3441 33rd Ave W) vs "Transit to your route"
(34th Ave W & W Raye St) — same journey, meetup two blocks from the driver's door, and strictly
dominated: +3 min for you to save Tyler 1. Return repeats it (Elliott & Mercer).
Fix: collapse route candidates within ~0.5 km of the driver's start/end into `meet-driver`, then
drop dominated survivors.

### #6 — Backtrack options presented as peers
**Bucket C · P2**
Jonah is 4 min from the arena; "They come to you" is 28 min transit + 9 min wait travelling *away*
from the venue. Ranked 4th, so it didn't win, but it's offered without any signal it's absurd.
Concrete evidence for the "wrong direction penalty" already noted in project memory.

### #7 — "Full transit, no pickup" is the wrong frame for someone who lives at the venue
**Bucket C · P3**
Jonah's winning option is a 4-minute hop. The title, plus "Jonah isn't in the car, so they're not
part of the cost split", reads as a consolation prize rather than the obvious answer.

### #8 — (resolved, not a bug) transit step durations never displayed
`OptionCard.tsx:105-122` prints minutes for **walk** legs only; transit legs render as
line name + arrival stop with no duration. So "7m / 24 → … / 3m" against a stated 28 min isn't
arithmetic failure — the ~18-minute bus ride is simply never shown. The identical 9-min wait for
both riders is also structural: `waitMin` is measured against the same `departApprox` for everyone.
**Remaining real finding (Bucket C · P3): riders can't see how long the bus ride is**, which makes
every transit card look like it doesn't add up.
Still worth a glance on re-run: Tyler's 23-minute *walk* leg from Sloop Tavern.

### #9 — Cost label inconsistency
**Bucket C · trivial**
One column reads "$0.45 THEIR COST", "$0.63 THEIR FUEL", "$0.49 THEIR FUEL" across three cards.

---

## S1 — re-run 2, clean (Sun 2026-08-30, arrive 19:00, return 22:00)

No API errors. Note: run 2 landed on **Sunday**, run 1 on Saturday, so it is not a controlled
repeat — base drive 12 min out / 11 back, Tyler's full transit 42→41 out, 40→36 back.
Conclusions below don't depend on the difference.

### Outbound

**Tyler** — 1★ They drive to you, car stays (+0 / 13 / $0.45 / **total 25**) · 2 Drive themselves,
meet you there (+0 / 15 / $0.63 / **15**) · 3 Drive & park, 1437 Elliott Ave W (+3 / 11 / $0.49 /
**14**) · 4 They come to you (+0 / 28 + 11 wait / 51) · 5 Full transit (+0 / 41 / 41) ·
6 Transit to your route, 34th & Raye (+3 / 28 + 12 wait / 50) · 7 Door pickup (+19 / 0 / 15)

**Jonah** — 1★ Drive themselves, meet you there (+0 / 3 / $0.04 / 3) · 2 Full transit (+0 / 4 / 4) ·
3 They drive to you (+0 / 12 / $0.48 / 24) · 4 Drive & park (+3 / 4 / $0.14 / 8) · 5 Door pickup
(+6 / 0 / 3) · 6 Transit to your route (+3 / 6 + 7 wait / 15) · 7 They come to you (+0 / 27 + 11 / 50)

### Return

**Tyler** — 1★ **They drive their own car home from yours** (+0 / 13 / $0.45 / 24) ·
2 Drive themselves home ⛔ *"Tyler didn't bring their own car."* · 3 Drop at their car ⛔ *"Tyler's
car is at your place, not here."* · 4 They head home from yours, transit (+0 / 34 / 45) ⚠strands ·
5 Full transit (+0 / 36 / 36) ⚠ · 6 Drop at transit home (+4 / 32 / 35) ⚠ · 7 Door drop-off
(+19 / 0 / 14) ⚠

**Jonah** — 1★ Drive themselves home (+0 / 3 / $0.04 / 3) · 2 Full transit (+0 / 4 / 4) ⚠ ·
3 Door drop-off (+5 / 0 / 1) ⚠ · 4 They drive their own car home from yours ⛔ *"Jonah's car isn't
at your place."* · 5 Drop at transit home (+4 / 6 / 9) ⚠ · 6 Drop at their car ⛔ *"Jonah's car is
at Climate Pledge Arena, not here."* · 7 They head home from yours (+0 / 27 / 38) ⚠

---

## Findings — updated after run 2

### #1 — CLOSED, confirmed not a defect
Tyler is now sent home in his own car (13 min), stub reads "~10:24 PM YOU'RE HOME (YOUR CAR IS
RIGHT THERE)". Blocking works and the reasons are specific and correct: "Tyler's car is at your
place, not here" / "Jonah's car is at Climate Pledge Arena, not here". The return-consistency
system is sound. Run 1's stranded-car plan was caused entirely by #3.

### #3 — CONFIRMED, P1
Every wrong output in run 1 is correct in run 2 on identical inputs. The only difference was the
throttle. A transient `OVER_QUERY_LIMIT` doesn't merely thin the list — it starves `mirrorOf()`
of the option it needs and ships a car-stranding plan at full confidence. Retry to completion,
or mark the plan degraded and say which options are missing.

### #5 — CONFIRMED and sharpened, P1
Tyler's three car options, driver is **+0 or +3** across all of them:

| Option | Score input (`friendMin`) | Rider door-to-door (`riderTotalMin`) | Rank |
|---|---|---|---|
| They drive to you, car stays | 13 | **25** | 1 |
| Drive themselves, meet you there | 15 | **15** | 2 |
| Drive & park on your route | 11 (+3 driver ⇒ 18.5) | **14** | 3 |

The ranking is the **exact inverse** of rider door-to-door time. `score()` compares `friendMin`
across options whose `riderTotalMin` differ by 11 minutes, so the option that gets the rider into
the car earliest is penalised hardest. Tyler is told to spend 25 min and $0.69 ($0.45 + $0.24
share) when 15 min / $0.63 was available and the driver was indifferent.
Also note "Drive & park" is best for the rider *and* keeps him in the cost split — it loses only
because the 2.5× weight prices a 3-minute detour at 7.5 rider-minutes.

### #10 — NEW · blocked-reason wording is false for the car-at-your-place case
**Bucket C · P2**
Tyler's "Drive themselves home" is blocked with **"Tyler didn't bring their own car."** He did —
it's parked at the driver's house, which the option directly above says. The intended meaning is
"you didn't bring it *to the venue*". Every other blocked message in this run is precise; this one
contradicts the adjacent card.

### #11 — NEW · own-car riders are billed a cost share they're excluded from
**Bucket C · P2**
Jonah drives himself both ways. His card says "Jonah isn't in your car, so they're not part of the
cost split" — and his rider stub still prints **YOUR SHARE $0.24**. Trip totals say "2 in the car",
so the split itself is right; the stub is billing a non-occupant. In run 1, when Jonah was
full-transit, his stub correctly had no share line — so the leak is specific to `own-car`.

### #4 — still open, unchanged by run 2
"They come to you" (+0 / 28 / wait 11) vs "Transit to your route" at 34th & Raye (+3 / 28 / wait 12)
— still the same journey, still strictly dominated, still both listed.

### #8 — CLOSED (display gap only)
Confirmed: `OptionCard.tsx:105-122` prints minutes for walk legs only. Residual P3: riders can't
see how long the bus ride is. Tyler's 23-minute walk leg is real and reproduced.

### #12 — NEW · walking isn't a mode, and driving 3 minutes beats walking 4
**Bucket B · P2** — *(spotted live by Itay)*
Jonah lives 3 min from Climate Pledge Arena. The app told him to drive. It *did* generate the walk
— Jonah's "Full transit, no pickup" (4 min, rendered as a bare `3m` walk leg with no transit lines,
because Google returned a walk-only itinerary) — and then lost the comparison by **one minute** to
"Drive themselves" at 3 min.

Three separate gaps stack up here:
1. **No walk mode.** `FriendModes` is drive / transit / taxi. Walking only ever surfaces disguised
   as "Full transit, no pickup", and only when the transit provider happens to return a walk-only
   itinerary. It can't be preferred, priced, or reasoned about.
2. **No parking model at the destination.** `riderTotalMin` for `own-car` ends the moment they
   arrive. Driving to a stadium on an event night realistically costs 10–20 min of parking hunt
   plus $20–40. Any parking cost or time at all flips this 3-vs-4 decision.
3. **A second vehicle at the venue is called out in prose and priced at zero.** "you don't detour,
   but it's a second vehicle" carries no weight in `score()`.

Real-world check: Itay notes Jonah would obviously have walked regardless — which is the tell. When
the tool's advice is one a human silently overrides, the model is missing a term, not a tweak.
Related: #7 (the "Full transit" label hides that this option is a walk) and #5 (ranking reads
`friendMin`, not door-to-door reality).

---

## S2 — Magnolia → Lumen Field, rider on Bainbridge Island (Sun 2026-08-30, arrive 12:00, return 16:30)

One rider, all three modes on. No API errors. Base: 22 min / 7.6 mi out, 23 min / 7.2 mi back,
**tolls $1.80 each way** (SR-99 tunnel — toll estimation working).

### Outbound
1★ **Drive themselves, meet you there** — +0 / 1 hr 03 / **$1.53 fuel** / total 1:03
2 Full transit — +0 / 1 hr 03 / 1:03 · `Bainbridge Island - Seattle → H Line` (12m + 2m + 8m walk)
3 They come to you — +0 / 1 hr 13 / **$86.53 cab** / 1:35
4 They drive to you, car stays — +0 / 1 hr 13 / $2.05 / 1:35
5 Drive & park — LAZ Parking, 93 Alaskan Way S — +8 / 57 / $1.43 / 59
6 Cab to your route — same garage — +8 / 57 / **$65.24** / 59
7 Transit to your route — Alaskan Way & Pike St — +13 / 59 + **30 wait** / 1:33
8 Door pickup — **+1 hr 56** / 0 / 1:03

### Return
1★ Drive themselves home — +0 / 1:03 / $1.53 / 1:03 · 2 Full transit — +0 / 1:10 / 1:10 ·
3 Drop at transit home ("Seattle") — +9 / 48 / 51 · 4 Drop at their car ⛔ *"Marcus's car is at
Lumen Field, not here"* · 5 They head home from yours — +0 / 1:13 / **$86.53** / 1:35 ·
6 They drive their own car home ⛔ · 7 Cab home from drop point — +7 / 57 / **$65.38** / 1:00 ·
8 Door drop-off — **+1 hr 53** / 0 / 1:01

**Working correctly:** the ferry renders as a real transit step with a line name
(`Bainbridge Island - Seattle`); tolls resolve; blocking reasons stay precise across the water;
door pickup is correctly ranked last at +1 hr 56.

---

### #13 — NEW · ferry fares are invisible; every car option across the water is priced on road miles
**Bucket A · P1**
"Drive themselves" shows **$1.53 THEIR FUEL** for Bainbridge Island → Lumen Field. That route
crosses on a Washington State Ferry; vehicle + driver is roughly **$17–30** each way. `gasCostUSD()`
multiplies the Distance Matrix's road distance by mpg and gas price — a 35-minute sailing
contributes ~0 miles, so the boat is free. Same underpricing on "Drive & park" ($1.43) and
"They drive to you" ($2.05).
Consequence: the recommended option is understated by more than an order of magnitude, and
**"Full transit" ties it at exactly 1:03** — a walk-on passenger fare is a fraction of a vehicle
fare, so with any ferry cost in the model transit wins outright instead of losing a coin-flip.
Generalises beyond ferries: any priced link the road-distance model can't see.

### #14 — NEW · meetup candidates collapse onto the destination when the rider's corridor converges there
**Bucket B · P2**
"Drive & park on your route" proposes **LAZ Parking, 93 Alaskan Way S — roughly 400 m from Lumen
Field** — and asks the driver for an **8-minute detour** to collect someone who is already at the
venue, then drive them four blocks. The return mirrors it (+7 min). Cause: every route sample
between Magnolia and Lumen Field that a Bainbridge rider can actually reach is near the far end,
because their only approach corridor lands downtown.
This is the mirror of #4 — that one collapses onto the driver's *start*, this one onto the
*destination*. Both need the same guard: a candidate within ~0.5 km of either trip endpoint is not
a meetup, and any option whose detour exceeds what it saves the rider should be suppressed.

### #15 — NEW · taxi options generated straight across a ferry crossing
**Bucket A · P2**
$86.53 (Magnolia ↔ Bainbridge) and $65.24 (downtown garage ↔ Bainbridge), both computed by
`taxiFareUSD()` from a ferry-inclusive Distance Matrix row. No cab or rideshare will take this
fare; if one did, the driver pays the vehicle fare and sits through the sailing, which is not what
`taxiPerMinute` models. "They come to you" — an $86.53 cab — still ranked **3rd**.
Taxi should be suppressed when the matrix row crosses a mode boundary the fare model doesn't cover.

### #16 — NEW · sailing schedule and queue modeled for transit, ignored for driving
**Bucket A · P2**
"Transit to your route" correctly shows **WAIT 30 MIN** — the transit engine is schedule-aware.
The driving estimate for the same crossing is a flat 1 hr 03 with no wait at all, implying a
drive-on with zero queue. Summer Sunday vehicle queues at Bainbridge routinely run one to two
sailings (30–120 min). So the app is optimistic on exactly the option it recommends, and
pessimistic-but-honest on the one it doesn't.

### #11 — RECONFIRMED and upgraded to double-billing
**Bucket C · P1** (was P2)
Marcus drives himself both ways. Trip costs read "**$2.77 each · 1 in the car**" — the driver,
alone, pays $2.77. Marcus's card says "not part of the cost split". His stub still prints
**YOUR SHARE $2.77**. Two people are billed for one person's gas and tolls. At S1's numbers this
was 24¢ and easy to miss; it scales with the trip.

### #17 — NEW · meetup place rendered as "Seattle"
**Bucket C · P3**
Return option reads "You drop Marcus at **Seattle**" — the ferry terminal's transit-stop name
surfacing as a meetup label. Fails the project's own rule that meetups name an exact, findable place.

### #12 — reinforced by the tie at 1:03
Own-car and full transit tie exactly on time; own-car wins on sort order alone, committing a second
vehicle and (unpriced) ferry fare. Ties currently resolve toward the extra car.

---

## S3 — West Seattle → Woodinville, rider in Tacoma (Sat 2026-09-05, arrive 14:00, return 18:00)

Easy Street Records → Chateau Ste. Michelle. Priya @ Proctor District, Tacoma. Drive + transit.
One rider, no API errors. Base 43 min / 24.4 mi out, 35 min / 24.0 mi back. **Tolls $3.00 each way**
(SR-520). Cost split $3.06 each, 2 in the car — correct, she rides along.

### Outbound
1★ They drive to you, car stays — +0 / 44 / $4.82 / **total 1:26**
2 Drive themselves, meet you there — +0 / 1:04 / $6.56 / **total 1:04**
3 Drive & park — *Hardwood Condominiums - Parking*, 1311 12th Ave S — +12 / 38 / $4.55 / 1:12
4 Transit to your route — Delridge Way SW & SW Andover St — +4 / 1:32 + 40 wait / 2:52
5 They come to you (transit) — +0 / 1:44 + 40 wait / 3:06
6 Door pickup — **+1:13** / 0 / 1:04
7 Full transit — +0 / **3:42** (16 → 594 → 2 Line → 535 → 239)

### Return
1★ They drive their own car home from yours — +0 / 44 / $4.82 / 1:19 ·
2 Drive themselves home ⛔ *"Priya didn't bring their own car"* ·
3 Drop at their car ⛔ *"Priya's car is at your place, not here"* ·
4 Drop at transit home — Bus Wy & Royal Brougham St — +14 / 2:05 / 2:32 ⚠ ·
5 They head home from yours — +0 / 2:43 / 3:17 ⚠ · 6 Door drop-off — +1:15 / 0 / 1:04 ⚠ ·
7 Full transit — +0 / **4:13** ⚠

**Held up well.** The backtrack geometry did not break anything: door pickup is honestly priced at
+1:13 / +1:15 and correctly buried 6th; the 3:42 and 4:13 full-transit itineraries (five legs each)
are genuinely what Tacoma → Woodinville costs on a weekend; the 40-minute headway wait is surfaced;
tolls resolve; car tracking and blocking are flawless in both directions.

### #5 — CONFIRMED AT SCALE. Now the top ticket.
Predicted a ~25 min inversion; measured **22 min**, and it compounds across legs.

| | `friendMin` (what score reads) | Rider door-to-door | Rider pays |
|---|---|---|---|
| They drive to you (picked) | 44 | **1:26** | $4.82 + $3.06 share = **$7.88** |
| Drive themselves | 1:04 | **1:04** | **$6.56** |

Driver is **+0 in both**. The recommendation costs Priya 22 minutes and $1.32 for no gain to anyone.
Over the round trip she does 1 hr 28 of her own driving on top of 78 min as a passenger — about
2 hr 46 wrapped around a four-hour event, versus 2 hr 08 driving herself. **No view sums a rider's
two legs**, so the compounding is invisible everywhere in the UI.
S1 cost the rider 10 min, S3 costs 22. It scales with trip length; it is not a tuning artifact.

### #18 — NEW · `findMeetupSpot` returned a private residential condo garage
**Bucket A · P2**
"Drive & park on your route" snapped to **"Hardwood Condominiums - Parking", 1311 12th Ave S** — a
residential condominium's private garage, not public parking. Priya cannot park there. This breaks
the v1.5 rule that meetups are always exact, parkable, *usable* places, and the fail-closed design
can't help because Places returned a confident hit: Google's `parking` type covers private and
residential lots. Needs a filter (business status / public access / name heuristics), or a
whitelist of park-and-ride and garage types.
Same spot is reused on the return as "Drop at their car".

### #10 — reconfirmed verbatim
Return blocks "Drive themselves home" with *"Priya didn't bring their own car"* while her car sits
at the driver's place, exactly as with Tyler in S1.

### #4 — refined: the rule is *dominated*, not *nearby*
Here "Transit to your route" (Delridge, +4 driver / 1:32 rider) versus "They come to you"
(Easy Street, +0 / 1:44) is a **legitimate** pair — 4 driver-minutes buys the rider 12. That's a
real trade, not a duplicate. So the dedup guard must suppress only options that are dominated on
both axes (as Tyler's 34th & Raye was: +3 to save 1), not everything near a trip endpoint.

### #11 — correctly silent here
Priya rides in the car, so she belongs in the split and her stub's $3.06 is right. Confirms the
double-billing is specific to `own-car` and `full-transit` riders.

---

## N4 — Tenafly → Princeton, rider in Williamsburg, relay "Sam" in New Brunswick (Sat 2026-09-12)

Transit-only rider. No API errors. Base 86 min / 61.3 mi out (**tolls $14.29**), 88 min / 62.7 mi
back (**$12.00**).

### Outbound
1★ Transit to your route — **American Dream** — +3 / 55 + 17 wait / 2:24
2 They come to you — +0 / 1:33 + 17 wait / 3:19
3 Door pickup — +43 / 0 / **$41.09 tolls** / 1:23
4 Full transit — +0 / **2:08** (M → F → NEC → PRIN)
5 **Relay — Sam grabs them — hub "Princeton"** — you +0 / **Sam +6** / Matan 2:02 / **2:07**

### Return — **no relay option exists**
1★ Drop at transit home — Paterson Plank Rd at Post Pl — +8 / 1:03 / 2:08 ·
2 They head home from yours — +0 / 1:36 / 2:59 · 3 Door drop-off — +50 / 0 / **$46.99 tolls** /
1:26 · 4 Full transit — +0 / 2:18

**Genuinely good result on the main path:** the outbound meetup at **American Dream** (+3 min for
the driver, saves Matan 1 hr 13 vs full transit) is an excellent pick — right off the Turnpike.

### #19 — NEW · relay hub collapses onto the destination
**Bucket B · P2**
The chosen hub is **"Princeton"** — the Dinky terminus, on campus. Sam drives 6 minutes out from
New Brunswick to collect Matan at the venue's own station. Net value: relay 2:07 vs full transit
**2:08 — one minute**, in exchange for an extra car trip.
Cause is in the hub filter: it drops stops within 2 km of the **rider** and never checks distance
to the **destination**, then `hubs.slice(-4)` deliberately keeps the four *closest to the venue*.
The code is aimed at the wrong end of the journey.
Third member of the endpoint-collapse family: #4 (driver's start), #14 (destination), #19 (destination).

### #20 — NEW · the one hub that matters is structurally invisible
**Bucket B · P2**
Hubs are built only from `transitSteps` arrival stops — i.e. transfer points and termini. Matan's
NEC train **passes through New Brunswick without a transfer**, so the single stop where Sam should
obviously collect him never enters the candidate set. Relay can only intercept where the rider
happens to change trains, which is rarely where the relay driver lives. Not tunable — the data
source doesn't contain through-stops.

### #21 — CONFIRMED · relay is outbound-only by construction
**Bucket B · design**
Four return options, Sam absent from all of them. If the relay is chosen outbound, the return plans
as though he doesn't exist: Sam drives home to New Brunswick with an empty seat while the driver
detours 8 minutes to Secaucus. Sam has no stub, no modes, no cost split, and no return leg — he
exists only as an attribute hanging off Matan.

### #22 — POSITIVE · toll estimation is strong on NYC-area detours
Base tolls resolve both directions ($14.29 / $12.00), and the door-pickup delta into Brooklyn shows
**$41.09** outbound and **$46.99** on the return — GWB + tunnel + congestion-pricing territory. This
is what correctly buries door pickup, and it partly answers the open N1 question: large NYC toll
deltas *are* being captured.

### #11 — correctly silent again
Matan rides in the driver's car, so his $11.07 share is right. Leak remains specific to `own-car`
and `full-transit`.

---

## Design decision — relay (Itay, 2026-08-29)

Itay: relay is confusing, "sometimes I'd expect Dani to also be a rider", and it should probably be
replaced by the pairing/pod model. Origin of the feature was the Voorhees run — the group drove to a
friend near Cherry Hill who collected David from Philadelphia on his way.

**Recommendation: remove relay as a distinct concept, by promotion rather than deletion.**
A relay driver *is* a second driver whose start happens to be near the venue. Today he's modelled as
a field on a rider (`Friend.relay`), which is why he has no modes, no stub, no cost split and no
return leg — and why #21 is unfixable in place. The Voorhees case is a real requirement and is
exactly what the pod model must handle, so it should survive as a test case even after the feature
is deleted.
Interim: gate the relay option so it only appears when it beats full transit by a real margin
(this run: one minute). One-line guard, stops it embarrassing the recommendation.

---

## N6 — Tenafly → Xfinity Mobile Arena, three transit-only riders (Sat 2026-09-19)

Entered deliberately scrambled: Mit9ch @ Cherry Hill (~92% along), Eitan @ Fort Lee (~5%),
Esha @ Newark (~15%). Base 144 min / 122.3 mi. 4 in the car, $11.21 each.

### ✅ Waypoint reordering WORKS — biggest untested path now cleared
Timeline: **4:45 Eitan (Fort Lee) → 5:12 Esha (Newark) → 6:35 Mit9ch (Cherry Hill) → 7:00 arrive.**
Correct geographic order despite scrambled input, times strictly monotonic, arrival lands exactly on
the 7:00 target. `buildCombined`'s `order.forEach((riderIdx, legIdx) => …)` mapping over
`waypointOrder` / `legDurationsMin` is sound. Cost arithmetic also checks out:
($15.65 gas + $29.20 tolls) / 4 = $11.21. All three ride along and all three are billed — #11 stays
silent, as expected.

Door pickup won for all three (transit-only riders, and NJ→Philly transit is 1:23–3:49), costing the
driver +12 / +11 / +18. Correct call.

### #23 — NEW · toll "deltas" are absolute tolls whenever the base lookup returns nothing
**Bucket A · P1** — *(Itay: "not sure where the Esha tolls came from, it's just off I-95")*
Esha's door-pickup card shows **$29.20 TOLLS** — numerically identical to the **entire trip's**
toll total ($29.20). That is not coincidence, it's the signature of `baseTollsUSD === 0`.

`tollsImpl` in `providers/google.ts:481`:
```
const prices = data.routes?.[0]?.travelAdvisory?.tollInfo?.estimatedPrice
if (!prices?.length) return 0
```
A response with **no toll info** and a route with **no tolls** both return `0`. When the base
Tenafly → Philadelphia lookup comes back without `tollInfo`, `baseTollsUSD` becomes 0, and
`tollDeltaUSD = max(0, t - baseTollsUSD)` then reports the detoured route's **absolute** toll as if
the detour caused it. Mit9ch's $6.00 (≈ a DRPA bridge crossing, which the base route must also pay)
is the same artefact.
Sanity check: Tenafly → Philadelphia cannot be toll-free — it crosses the Delaware into PA — so a
$0 base is provably wrong, not a routing quirk.
Fix: return `null` (unknown) rather than `0` when `tollInfo` is absent, and suppress every
`tollDeltaUSD` when the base is unknown. `estimateTollsUSD` already treats `null` correctly and
declines to cache it — the bug is that `tollsImpl` never emits `null` for this case.

Two related weaknesses in the same function, worth fixing together:
- **Toll route ≠ driven route.** `tollsImpl` deliberately drops `departureTime` and runs
  TRAFFIC_UNAWARE (comment explains the SKU cost), while the actual route is computed traffic-aware.
  Different routing mode can select different roads, so the toll may be priced for a road you don't
  take.
- **No toll pass or vehicle class.** No `routeModifiers.tollPasses`, so E-ZPass vs cash isn't
  distinguished; NJ/NY cash rates run 30–50% above E-ZPass, which would inflate absolutes.

### #24 — NEW · transit meetups near the destination produce absurd rider journeys
**Bucket C · P3**
Mit9ch (Cherry Hill, 21 min from the arena by car) is offered "Transit to your route" at
**Richmond St & Westmoreland St Loop** — Port Richmond, north-east Philadelphia — reached by riding
406 → L1 → 60 for **1 hr 34**, so the driver can save 6 minutes. Correctly ranked 3rd, but it's the
same endpoint-collapse family as #14/#19 seen from the rider's side.
Also in this family: Mit9ch's "They come to you" is a **6 hr 39** journey (PATCO → FlixBus → C Line
→ 166) to reach Tenafly and ride back down. Ranked last, but still offered as a peer.

### Field note — the Mitch handoff (Itay, N6)
What they'd actually do: drive to Mitch's in Cherry Hill, **transfer everyone into Mitch's car** for
the last ~30 min into Philadelphia, and reverse it coming home. Itay's read: not worth programming,
it's common sense.

**Assessment: right not to special-case it, wrong that it carries no product signal.** The handoff
is a symptom; the missing model term is **destination parking** — cost, time-to-find, and
availability. That one term explains three separate findings already logged:
- #12 — Jonah drives 3 min rather than walking, because arriving by car is priced at zero
- #14 — a meetup proposed at a paid garage 400 m from Lumen Field, with no parking cost attached
- this note — leaving a car in suburban Cherry Hill instead of paying for South Philly parking

So: don't build "vehicle handoff". Add destination parking cost/time to the model, and the pod
solver discovers handoffs on its own once riders' cars and seats are first-class inputs.
Half the machinery already exists — `RiderOutcome.carAt` and the return-consistency system would
correctly park the driver's car at Mitch's and collect it on the way home. What's missing is the
*input*: that Mitch has a car, and how many seats are in it.

---

## S4 — Magnolia → SeaTac, dawn out / late Sunday back (out Fri 2026-09-11 05:30, back Sun 09-13 23:40)

Moose @ Columbia City (transit only), Harel @ Beacon Hill (all modes). Multi-day round trip: the
crew flies out together and is collected two days later.
Outbound base 29 min / 18.7 mi, **tolls $1.80** (SR-99 tunnel). Return 31 min / 19.8 mi, **tolls $0.00**.

### Prediction that failed — worth recording
I expected the ~4:50 AM departure to fall before Link service and produce a dead window. It didn't:
the 1 Line returned a real 4:43 AM itinerary (1 Line → A Line, 47 min). **The pre-service /
zero-options case remains untested** — it needs an earlier anchor or a corridor with no owl service.

### Outbound
**Moose** — 1★ Full transit (+0 / 47) · 2 Door pickup (+24 / 0 / 20) · 3 Transit to your route,
3rd & Pike (+11 / 30 + 22 wait / 1:12) · 4 They come to you (+0 / 1:56 + **42 wait** / 3:07)
**Harel** — 1★ Drive themselves (+0 / 18 / $1.44) · 2 They come to you, cab (+0 / 29 / **$47.18**) ·
3 They drive to you (+0 / 29 / $1.36) · 4 Drive & park, S Holden St & 2nd Ave S (+10 / 11 / $0.41) ·
5 Cab to your route (+10 / 11 / $17.24) · 6 Door pickup (+21 / 0) · 7 Full transit (+0 / 54) ·
8 Transit to your route (+14 / 22 + 19 wait / 1:00)

### Return
**Moose** — 1 Drop at transit home, S Columbian Way (+14 / 6 / **22**) ← tagged **BEST** ·
2 Door drop-off (+21 / 0 / 19) · 3 Full transit (+0 / **1:06**) ← tagged **PICKED** ·
4 They head home from yours (+0 / 1:32 / 2:03)
**Harel** — 1★ Drive themselves home (+0 / 18) · 2 They head home from yours, cab (+0 / 29 / $47.18) ⚠ ·
3 They drive their own car home ⛔ · 4 Drop at their car ⛔ *"car is at Seattle-Tacoma
International Airport, not here"* · 5 Cab home from drop point (+12 / 6 / $11.19) ⚠ ·
6 Door drop-off (+17 / 0) ⚠ · 7 Drop at transit home, *"near Mid-Beacon Hill, WA"* (+8 / 28 / 43) ⚠ ·
8 Full transit (+0 / 1:15) ⚠

### #25 — WITHDRAWN · not a defect (Itay: "the select thing was me selecting it")
I read a post-override screen as the default state. The app had recommended **and** selected
"Drop at transit home"; Itay then clicked "Full transit", which is what the card list is for.
The BEST badge renders only when `recommended && !selected` (`OptionCard.tsx:56`), so a visible BEST
tag is the *signature of a manual override*, never an internal disagreement. Good design — worth
keeping in mind when reading any future screenshot: BEST showing anywhere means the selection was
changed by hand.
`recommendedId()` (`ResultsView.tsx:44`) picks the first option that is neither blocked nor
stranding, and options arrive pre-sorted by score, so BEST sat on the top-scoring option as intended.

**Separate open question, not a finding:** whether `mirrorOf()`'s `default:` branch *should* mirror
the outbound kind for a rider with no vehicle anywhere. Cannot be settled from a post-hoc screen —
needs a fresh run where nothing is clicked. Flagging so the next agent tests it deliberately rather
than inheriting my assumption.

### #26 — NEW · destination parking is invisible, and here it is the dominant cost
**Bucket B · P1**
The driver parks at SeaTac for ~2.5 days; Harel parks his own car there too. SeaTac garage runs
roughly $40–50/day. The app reports the trip as **gas $2.39 + tolls $1.80 = $4.19**, and never
mentions parking. Real cost is off by more than an order of magnitude, and this is the case where a
user would most notice.
Same missing term as the Mitch handoff note, #12 (Jonah driving 3 min rather than walking) and #14
(a paid garage proposed as a meetup). Four independent findings, one model gap.
Note the machinery is otherwise correct here: the return's `driverFrom` is the airport, so the
driver's car is correctly assumed to still be there.

### #27 — NEW · rider stubs show one date on a multi-day trip
**Bucket C · P2**
Both stubs are headed **"FRI, SEP 11"** and the HOME block reads "11:40 PM" with no date. That
return is Sunday the 13th, and Moose's "~12:46 AM" arrival is Monday the 14th. On a same-day trip
this is fine; on a multi-day trip the stub — the artefact riders actually receive — is ambiguous
about which day to show up.

### #12 / #17 — both confirmed again in one card
Harel's "Drop at transit home" meets at **"near Mid-Beacon Hill, WA"** — not a findable place (#17)
— and its only leg is a bare **28m walk** while the copy says "transit takes them home" (#12).

### #11 — CORRECTED: `own-car` only, not `full-transit`
Moose (full transit) correctly gets **no** share line on his stub. Harel (own-car) gets
**YOUR SHARE $4.19** while trip costs read "1 in the car" and the driver alone pays $4.19.
Earlier entry said own-car *and* full-transit; full-transit is handled correctly.

### #23 — live instance of the toll ambiguity
Return leg reports **Tolls $0.00**. Per #23 that is indistinguishable from "lookup returned nothing",
so it cannot be trusted either way — exactly the confusion the `return 0` fix removes.

### #18 — follow-on
Harel's drive-and-park spot is **"S Holden St & 2nd Ave S"** — a street intersection with a ZIP but
no facility name at all, versus S3's private condo garage. The "always an exact, parkable place"
guarantee is not holding in either direction.

---

## N5 — Tenafly → Mountain Creek, Vernon NJ (Sat 2026-09-26, arrive 09:00, return 16:00)

Itamar @ Wayne (**transit only**), Gil @ Ridgewood (**all modes off**).
Base 90 min / 56.5 mi out, 94 min / 57.4 mi back. 3 in the car, $2.41 / $2.45 each.

### Outbound
**Itamar** — 1★ Door pickup (+11 / 0 / 39) · 2 They come to you (+0 / 1:45 / **WAIT 7 HR 25** / **10:14**)
*warning: "No transit service found for this window."*
**Gil** — 1★ Door pickup (+18 / 0 / 53) — **the only option generated**

### Return
**Itamar** — 1★ Door drop-off (+8 / 0 / 42) / **$2.40 TOLLS** · 2 They head home from yours
(+0 / 2:24 / 3:35) · **Gil** — 1★ Door drop-off (+14 / 0 / 55), only option

### ✅ Three things worked exactly as designed
- **The transit gate fired.** No full-transit, no mid-route transit scan, and the warning
  "No transit service found for this window." reads as an explanation rather than a failure. No
  wasted probes followed it.
- **All modes off degrades cleanly.** Gil gets exactly one option, door pickup, both directions.
  No error state, no empty card, no crash. `fp.error` still never renders in practice.
- **Waypoint reordering correct a second time.** Entered Itamar (Wayne) then Gil (Ridgewood);
  picked up Gil 7:49 → Itamar 8:18, which is the right geographic order. Arrival math closes:
  7:24 + 90 min + 2 × 3 min loading = 9:00 exactly.

### Structural fact, not a bug — true "zero options" is unreachable
`direct` (door pickup) is generated unconditionally, so every rider always has at least one option
no matter what is switched off. Worth stating explicitly for the next agent: there is no
zero-option state to design for, only a one-option state.

### #28 — NEW · `waitMin` is unbounded; a 7½-hour wait is offered as a peer option
**Bucket C · P2**
Itamar's "They come to you" shows **WAIT 7 HR 25 MIN** and a **10 hr 14 min** door-to-door total.
The arithmetic is right: `waitMin = max(0, minutesBetween(r.arrivalTime, departApprox))`, and with
Saturday-dawn service from Wayne the only itinerary arriving *by* 7:24 AM lands around midnight — so
he'd travel the night before and wait 7½ hours in Tenafly. Correctly ranked last (score 327 vs 27),
but still presented as a legitimate choice with no comment.
Note this is the no-service case leaking through a second door: transit **to the venue** was
correctly gated off, while transit **to the driver's house** returned a valid-but-useless itinerary
that nothing filters. Wants a wait cap (drop or flag beyond ~60–90 min).

### #23 — best illustration yet, on a single screen
Return leg: Itamar's door drop-off card reports **$2.40 TOLLS**, while the trip total for the route
*that includes that drop-off* reports **Tolls $0.00**. Both numbers are on screen at once and they
contradict each other. Outbound reports $0.00 as well — and Tenafly → Vernon on local roads
genuinely is toll-free, which is exactly the problem: **"free" and "unknown" are the same value**,
so neither number can be trusted. Fixing `return 0` → `return null` resolves both symptoms.

---

## S3-B — controlled re-run of S3 at driverWeight 1.0, one-way (Sat 2026-09-05, arrive 14:00)

Same origin, destination, date and rider as S3. Round trip **OFF**, driver weight **1.0** (was 2.5).
Second rider Noam @ Northgate Station added to isolate `loadMin`.
Priya's figures came back **byte-identical to S3** (44 min, $4.82, total 1:26; drive & park +12 / 38),
so the comparison is clean.

### ✅ #5 is NOT tunable — prediction confirmed, decisively

| Rank | driverWeight 2.5 (S3) | driverWeight 1.0 (S3-B) | Rider door-to-door |
|---|---|---|---|
| 1 | **They drive to you** | **They drive to you** ← unchanged | 1:26 |
| 2 | Drive themselves | **Drive & park** ← moved up | 1:12 |
| 3 | Drive & park | Drive themselves ← moved down | **1:04** |

Halving the driver weight **did not change the recommendation**. It cannot: the top option has
`driverAdded = 0`, so the weight multiplies zero and drops out entirely, leaving `friendMin` (44)
against `friendMin` (64) — a comparison the slider never touches. Only "Drive & park" moved, because
it is the only one of the three with a nonzero detour (12 × 2.5 = 30 → 12 × 1.0 = 12).
The best option *for the rider* (Drive themselves, 1:04 door-to-door) actually fell from 2nd to 3rd.

**Conclusion for the handoff:** #5 requires changing what `score()` reads — `friendMin` →
`riderTotalMin` — and cannot be mitigated by tuning `driverWeight`. This closes the question.

### ✅ One-way warning path fires correctly (first time exercised)
With round trip off, "Drive & park" now warns **"Priya will need to get back to their car
afterwards."** instead of the round-trip "the ride home drops them back there." No return tab, no
return-flavoured copy leaking into the outbound cards. Clean.

### ⚠️ `loadMin` still untested — input was left blank
Both per-friend "Loading time (min)" fields were empty at run time (verified in the DOM), so the run
used the trip default. Noam's door pickup reading **+7 min** is therefore consistent with a ~4 min
detour plus the default 3 — *not* evidence of a bug. **Re-run with the field actually populated
before drawing any conclusion.**

### #18 — third instance
Noam's drive-and-park spot is **"Lakeside Ave S & S Day St"** — again a street intersection with a
ZIP and no facility name, and it sits by Lake Washington, a **+17 min** detour for a rider starting
at Northgate. Joins S3's private condo garage and S4's "S Holden St & 2nd Ave S". The
"exact, parkable place" guarantee is failing in three different ways now: private property,
unnamed intersections, and poor geographic choice.

---

## S3-B2 — `loadMin` isolation (same run, Noam's loading time = 15)

### ✅ `loadMin` is fully wired — CLOSED, verified

| | blank (S3-B) | 15 (S3-B2) | expected |
|---|---|---|---|
| Noam — Door pickup | +7 | **+19** | +19 ✓ |
| Noam — Drive & park | +17 | **+29** | +29 ✓ |
| Noam — Transit to your route | +5 | **+17** | (not predicted) ✓ correct |
| Noam — They drive to you | +0 | **+0** | unchanged ✓ |
| Noam — Drive themselves | +0 | **+0** | unchanged ✓ |
| Priya — every figure | — | **identical** | control held ✓ |
| Depart | 1:10 PM | **12:58 PM** | 12 min earlier ✓ |
| Noam pickup → arrival gap | 29 min | **41 min** | +12 ✓ |

It reaches `score()`, `buildCombined`, **and** the transit-meetup path (`hostAddedMin` seeds from
`loadMin`, so a transit rendezvous is correctly treated as a stop). The two `+0` rows staying flat is
right: `meet-driver` and `own-car` never stop the car. Priya untouched confirms no cross-rider leak.

### #29 — NEW · re-submitting gives no visible sign anything happened
**Bucket C · P2** — *(Itay: "there was no movement on the page, so this didn't trigger the
'calculating' screen so it wasn't obvious that anything happened")*
Re-running with results already on screen recomputes in place: no scroll, no flash, no visible busy
state where the user is actually looking. The `busy` indicator lives on the CALL SHOTGUN button
(`TripForm`), which is scrolled off-screen once results are showing, so the only feedback is numbers
quietly changing somewhere the user isn't. On a fast re-run the plan can be fully replaced with no
perceptible event.
Fix candidates: scroll the results header into view on completion, hold a visible busy overlay over
the results region, or stamp the plan with a "computed at" marker that changes.
Real risk beyond annoyance: a user tweaks a setting, sees no reaction, assumes it didn't apply, and
either re-clicks (burning quota) or trusts a stale reading of the screen.

---

## Raw API captures — 2026-08-29 (for the toll fix and the parking question)

Executed against the live key with the *exact* request body `tollsImpl` builds
(fieldMask `routes.travelAdvisory.tollInfo`).

### Toll responses — a three-state signal exists

| Case | Route | Raw response |
|---|---|---|
| **A** genuinely toll-free | Tenafly → Mountain Creek, Vernon NJ | `{"routes":[{"travelAdvisory":{}}]}` — **no `tollInfo` key** |
| **B** tolled, unpriced | Tenafly → Wells Fargo Center, Philadelphia | `{"routes":[{"travelAdvisory":{"tollInfo":{}}}]}` — **present, empty** |
| **C** tolled, priced | Magnolia → Lumen Field (SR-99 tunnel) | `tollInfo.estimatedPrice = [{USD, units:"1", nanos:500000000}]` = **$1.50** |
| **D** B retried TRAFFIC_AWARE + departureTime | Tenafly → Philadelphia | `{"tollInfo":{}}` — **unchanged** |

**The discriminator #23 needs is real, and the fix is the narrow one — no quota leak:**
- `tollInfo` **absent** → the route has no tolls → return `0`, safe to cache, never retried.
- `tollInfo` **present with no `estimatedPrice`** → tolls exist, price unknown → return `null`.
- `tollInfo` **with prices** → sum as today.

**D rules out the traffic-mode theory.** Switching to TRAFFIC_AWARE with a `departureTime` does not
recover the Philadelphia price, so that corridor's toll simply is not priced in Google's data on
that route. `manualTollsUSD` is the only fallback, and the UI must say *tolls unknown* rather than
*$0.00*.

**Extra nuance that changes the fix:** N6's combined route (Tenafly → Philadelphia **with three
waypoints**) *did* return $29.20, while the same origin/destination with **no waypoints** returns
case B. Toll pricing availability is **route-specific**, so a base and a detoured route can differ in
whether a price exists at all. Therefore: **only compute `tollDeltaUSD` when both the base and the
detoured lookup returned actual prices.** A delta between a priced route and an unpriced one is
meaningless, which is exactly how the $29.20 artefact was produced.

### Parking — Places API (New) returns availability, never rates

`places:searchText` with fieldMask `places.parkingOptions`, live on the current key:

```
Lumen Field → parkingOptions: {paidParkingLot, freeStreetParking, paidStreetParking, paidGarageParking}
Lumen Field Parking Garage → {paidParkingLot, paidStreetParking, paidGarageParking}
LAZ Parking - 505 1st Ave S Garage → {paidParkingLot}
Diamond Parking Service → (field absent entirely)
```

Confirmed by probe: `parkingOptions` is available, cheap, and works on the destination itself as
well as on candidate meetup spots. It gives **free vs paid and lot/garage/street** — and **no price
whatsoever**. There is no Google Maps Platform API that returns parking rates; the consumer app's
"parking difficulty" hint is not exposed. Rate data means a commercial provider (Parkopedia,
SpotHero, ParkWhiz, INRIX), none of which are client-side-safe with a user-supplied key.

Note the field is **frequently absent** (Diamond Parking, Metro Parking Garage, several others), so
any model must treat "unknown" as a first-class state — the same lesson as #23.

Two immediate uses that need no new data source:
1. **`parkingOptions` as a filter for #18.** A private residential garage or a bare intersection
   will not carry `paidParkingLot` / `paidGarageParking`; requiring one of those flags is a direct
   fix for the S3 condo-garage and S4/S3-B unnamed-intersection failures.
2. **The cost split is an unused lever.** Every rider who drives separately shrinks the denominator
   and raises everyone else's share. `buildCombined` already computes this and `score()` ignores it
   entirely — so the "drive themselves wins for everyone" regression has a fix that needs no
   external data and no new setting.
