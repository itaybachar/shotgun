# UX pass — issues found (2026-09-18)

All six fixed, deployed 2026-09-18 and retested clean on 2026-09-20:
claim sizing, the closed sign, the ticket, the form, the option controls, the stranger's
view. Still open as ideas, not bugs: other ways for one rider after a reload, a ticket
preview in chats, caching the destination's parking search.

**Batch 1 (the form) — done 2026-09-20. Merged and live.** Five branches
stacked on `fix/full-carpool-copy`, so the batch and that waiting commit reach main as one
fast-forward:

| Branch | What |
|---|---|
| `form/one-way-default` (ebef9b4) | round trip starts off |
| `form/past-time` (902296b) | the arrival instant is checked, in the destination's clock |
| `form/crew-rule` (cbf648d) | no rule between "Who's coming" and its first card |
| `form/footer` (6138b63) | links first, Google's credit at the far end |
| `form/field-hierarchy` (b91dcb3) | the question carries the weight; fields get their own rule colour |

Decisions taken while building: labels go brighter *and* heavier (`--ink`, 700, 0.86rem);
the resting field rule gets its own token `--field-rule: #3c424b` while amber stays the
focus signal alone; the label treatment applies to every `.field` in the app, not just the
planner. `form/past-time` also closed a hole nobody had noticed — a trip saved with nothing
to plan yet never had its return checked against its arrival.

Left open by batch 1: **editing the date and time on an existing trip**
(src/components/CarpoolPage.tsx) still runs no shaper check, only the input's `min` — the
same bug as 1.2 on a different screen.

**Batch 2 (the quiet buttons) — done 2026-09-20. Merged and live.** Two more
branches on the same stack:

| Branch | What |
|---|---|
| `quiet/form-actions` (cb89c48) | one height per form action row; the join bar keeps its width and the way out goes under it |
| `quiet/vote-back` (d02d4b7) | "take my vote back" moves into the vote panel's head |

Decisions taken while building: the primary keeps its full-width bar and `cancel` goes on a
line beneath it; `cancel` stays outlined at the action's height (46px, measured off
`.btn-secondary` rather than guessed); the destructive ones keep the outline and their
distance; the notice bars are untouched. Everything is scoped to `.carpool-actions`, so
`.btn-quiet` itself is unchanged.

**Correction to this file's premise:** `discard` / `try again` / `send anyway` are *not*
outlined chips. `.notice button` (src/styles.css:267) already overrides `.btn-quiet`
completely — no border, amber, underlined, `font: inherit` — so they render as plain links
and always have. The `.btn-quiet` class on them contributes only `min-height: 32px`. Leaving
them alone was still right; the reason was just different. Worth a tidy-up sometime.

Noticed and left: after a reload, a rider who voted sees a head row holding a 46px
`See your options` and a 32px `take my vote back` side by side — the one place two sizes
now share a row. Itay to call it.

**Batch 3 (one bar at a time) — done 2026-09-20. Merged and live.**

| Branch | What |
|---|---|
| `bars/one-at-a-time` (6908afc) | the stale bar and the unsent-changes bar become one sentence in one place |
| `bars/never-planned` (4ca4df3) | `PLAN THE CARPOOL` and "until you plan" on a trip with no plan |

Decisions taken with Itay before planning: the merged bar sits under the heading, where the
stale bar was, so the sentence explaining the dimmed plan comes before the dimmed plan; and
the copy is one sentence carrying both reasons, with the instruction as a clause. That
settles the tension this file left open — the one-sentence rule against bars that were all
two sentences. The bars this batch touches now follow the rule; the rest of the page still
doesn't.

The four sentences, by state:

| state | sentence |
|---|---|
| stale, organizer | **{because} since this plan** — plan again to catch up. |
| stale, member | **{because} since this plan** — {organizer} needs to plan again. |
| draft only | **Your changes aren't live yet** — nobody else sees them until you replan/plan. |
| both | **{because} and your changes aren't live yet** — nobody sees any of it until you replan. |

The draft's louder amber (`.draft-bar`) now rides with the state that carries `discard`,
rather than with a bar of its own.

Left alone: the third bar, **"Some lookups failed, so this plan wasn't sent."** with
`try again` / `send anyway`. It is a different event — a plan that couldn't be saved, not a
reason the saved plan is behind — and it only shows in the moment after a run. If it ever
turns up beside the merged bar, that stacks two again.

**Batch 4 (the person card) — done 2026-09-20. Merged and live.**

| Branch | What |
|---|---|
| `card/mode-pills` | all three mode pills on the card; `more` keeps loading time alone |

Decisions taken with Itay before planning: `more` survives, holding loading time by itself —
eight cards on a form make a number field on each one cost more than the fold does, on a
phone especially; and seats stays straight after `can drive` rather than moving past the run
of three. The auto-open rule loses its two mode tests and becomes `expanded ?? p.loadMin !=
null`; with the pills on the card there is nothing hidden left to reveal.

The row now reads `[can drive] [n seats] [transit ok] [cab ok] ⌄ more`, wrapping to two
lines at 375px with no overflow. It lands on the join form too, which is where it matters
most: a stranger saying how they travel used to have two thirds of that answer behind a
fold.

Still open from 6.2's neighbourhood: the read-only person line on a trip page ("from Jersey
City, NJ · can drive, 4 seats") says nothing about transit or cab either. Whether the
summary should name the modes is a separate call.

**Batch 5 (the map) — done 2026-09-20. Merged and live.**

| Branch | What |
|---|---|
| `map/stable-overlays` (c3e6c07) | the effect watches a signature of what it draws, not the arrays |
| `map/end-marker` (d364676) | GO and END get their own radius; a rider's marker keeps 11 |
| `map/end-marker-fit` | radius 16, after seeing 14 graze the ring on a real map |
| `map/member-bleed` (1c93f71) | `.plan-map`'s margin shorthand no longer kills `.bleed` |

**The member's bleed, cause found.** It was never about a replan or a Google resize.
`.bleed` breaks out with `margin-left: calc(50% - 50vw)` (src/styles.css:115); `.plan-map`
set `margin: 14px 0 18px`, and the shorthand's fourth value defaults to the second, so
`margin-left` became 0. It is declared later at the same specificity, so it won. The
member's map wears both classes; the organizer's wears only `.bleed` — which is exactly why
one tab was fine. Measured before: left +22, right 676 against a 654 viewport. After: left
-7, right 647, the same as the organizer's, holding through a replan. The retest noticed it
after a replan only because that is when a member first has a map.

**Seen on a real map (2026-09-21), and it corrected one of them.** Itay put a key in the
glovebox; an already-planned carpool's member page draws its map from the stored plan with
no routing calls, so most of this cost nothing.

- **The flicker is gone, measured not eyeballed.** Tagged the live marker DOM nodes, then
  opened and closed the options block six times: all five survived every toggle. Same for a
  vote withdrawal, which re-renders the plan section. Under the old code Google would have
  destroyed and rebuilt those nodes each time.
- **The marker arithmetic was wrong and radius 14 was too small.** END measures **23.2px**
  at 11px Overpass Mono, not the ~19.8px estimated from a 0.6em advance — the face is wider.
  A radius-14 circle leaves 24px inside its stroke, so the letters grazed the ring; magnified
  6× it was plainly too tight. **Radius 16** (`map/end-marker-fit`) leaves about 2px of air
  each side and reads right. A rider's single letter keeps 11.

Unit tests still carry the flicker fix for CI, where there is no key:
`src/components/mapSignature.test.ts`, 6 cases — the signature holds across rebuilt-but-equal
arrays, and moves when a meetup moves, a kind changes, a rider joins/leaves/reorders, or the
route changes.

**Batch 6 (small and self-contained) — done 2026-09-21. The last batch of real work.**

| Branch | What |
|---|---|
| `feedback/label` (c07df53) | "What's going on?" → "Your message" |
| `options/chevron` (60212a0) | the options chevron goes --muted at 20px |
| `shell/bottom-gutter` (2845a9e) | shell bottom padding 96/72 → 40/32 |
| `carpool/short-link` (f91a2fe) | anything under /carpool/ reaches the carpool's not-found |
| `trip/glovebox` (f9293ee) | the cog on a trip page |

Decisions taken with Itay: the feedback label is "Your message"; the chevron gets brighter
and bigger rather than a box or a word.

Two things went further than planned, both for the same reason — the cheap version would
have shipped something that lies:

- **The short link.** Passing the malformed segment through and letting the server 404 was
  the small change, but `/carpool/` with nothing after it answered **"Method not allowed"**
  (the empty id misses the route and 405s). So `isCarpoolId` is now exported from
  src/carpool.ts and the page answers an impossible id itself, without asking the server.
- **The glovebox.** `dev={false}` would have been one line, but the developer switch renders
  on `import.meta.env.DEV`, not on the prop — so a local build would show a toggle wired to
  nothing. The key field and the switch are wired properly instead, and `saveApiKey` in
  src/devMode.ts now owns the storage key that App used to spell out itself.

**New, raised mid-batch: the page ended in a chasm.** `.shell` had 96px of bottom padding,
72 on a phone, on top of the 64px the footer already sets above itself. Now 40 and 32.

Also from the same pass: the footer's phone layout is centred (`form/footer-phone-centre`,
ad82278) — the wide screen pushes its two groups to opposite edges, but a phone has neither
group at an edge, so left-aligning both left a ragged gap.

**Batch 7 (the last pass) — done 2026-09-21.**

| Branch | What |
|---|---|
| `trip/past-time-edit` (49f1d3c) | the past-arrival refusal now guards the trip page's edit too |
| `card/seats-stepper` (370cb1e) | seats on its own line, chevron stepper, and typable again |
| `form/pickers` (2aefb81) | custom date and time pickers |

**The bug.** Batch 1 taught the planner's form to refuse an arrival that has gone; the trip
page's own edit never learned it. The rule is now one exported `tripHasGone` in
src/carpool.ts and both callers go through it, so they refuse in the same words. Its tests
moved onto it directly, including one pinning the reading to the destination's clock rather
than the device's (the same trip is refused in Jerusalem and allowed in Los Angeles).

**Seats.** Inline after the car pill it crowded the row and wrapped badly; it sits under that
pill now. The browser's spinner is replaced by the sprite's chevron stacked (34x30 a button
on a phone). The typing bug is gone: the field clamped on every keystroke, so "12" became 8
on the first digit; the value is held as text while focused and settles into range on blur.

**Pickers.** Built custom, per Itay. The value stays `yyyy-mm-dd` / `HH:mm`, so the swap ends
at `WhereWhen`. Proven end to end: picking "Saturday, September 26, 2026" and "6:45 PM"
stored `eventDate: 2026-09-26`, `arriveBy: 18:45`. Keyboard, grid/listbox semantics and 44px
day targets are all in; `usePopover.ts` holds the shared open/close/Escape/focus-return so
the two cannot drift.

A note on glyphs: Itay asked for "a custom emoji thing". This file's own stylesheet lists
emoji as deliberately absent, so these use the inline SVG sprite instead — same language as
the car, bus and clock icons.

## Ready to build: cache the destination's parking search

Agreed as worth doing, and deliberately not built in batch 7. Nearby is the binding cap
(30/day of the 1,000/month free tier) and the destination's parking search returns the same
answer for every rider and every trip to that place.

It is **two halves, and only one of them helps on its own**:

1. Memoising the call in `src/providers/google.ts` cuts real requests.
2. The *cap* is spent by the claim, sized up front from `ALL_MODES` (src/engine/cost.ts:34)
   and granted server-side. Until `claimUsage` (worker/carpool/model.ts) stops counting a
   nearby search per rider for a destination already known, the day still closes at the same
   time. This is the half that matters.

Two things to settle first:

- **Google's terms on caching Places content.** Place IDs may be stored indefinitely; most
  other fields not beyond 30 days. A 30-day cache keyed by the destination's place ID looks
  fine, but read the current terms rather than assuming — they decide the shape.
- **The server half collides with work in flight.** The stats/funnel feature edits
  `worker/PlanBudget.ts`, `worker/api.ts` and `worker/carpool/routes.ts`, the same
  neighbourhood a claim change lives in. Worth waiting until that lands.

## 1.2 — form refusals
- **Button says GET THE LINK when you're the only one with a start.** Decided: always
  `CALL SHOTGUN`. src/components/TripForm.tsx:131 (`plannable` then unused, line 58).
- **A past date is accepted.** No minimum on the event date (src/components/WhereWhen.tsx:70)
  and no client check; the server only refuses once the trip is past its delete time —
  end of day + 3 days grace (worker/carpool/routes.ts:147). Decided: refuse anything before
  today — `min={todayStr()}` on the date input, and a check in `startTrip` (src/App.tsx:142)
  before the Turnstile check: "That trip is already over — check the date."

## 1.4 — the two option controls
- **`N ways` in the rider header is hard to see and competes with `N more ways for <name>`.**
  Merge into one button, keeping the `more-ways` one (position and weight):
  drop `.more-toggle` from `rider-head` (src/components/ResultsView.tsx:345) and make
  `.more-ways` (line ~476) cycle three states —
  1. folded: the pick only → label `N more ways for <name>` (N = all but the pick)
  2. short: three cards plus pinned (pick/BEST/vote) → label `N more ways for <name>`
  3. open: every card → label `show fewer ways`, which goes back to state 1.
  When three cards already show everything, state 2 is skipped so the cycle stays honest.
  Folding on a pick (line ~470) keeps working; the button is then state 1's label.
- **`VISIBLE_OPTIONS` 4 → 3** (src/components/ResultsView.tsx:107).

## 1.6 — idea: other ways for one rider after a reload
After a reload the saved plan shows each rider's pick with no way back to their other
options except `See every option`, which replans everyone. A per-rider control — "other ways
for Maya" — could reuse the member page's own-options path (`computeMyOptions` /
`optionsCost` for one rider), roughly a quarter of a four-person replan. Needs an `options`
claim and counts against the trip's 12 option lookups a day. Not a bug; decide later.

## 1.7 — tickets
- **The ticket's Maps link is the return leg when the ticket is sent from the `ride home` tab.**
  `riderUrl` is built from the tab's own direction (src/components/ResultsView.tsx:320,
  `input` = the return input, whose `driverTo` is the driver's home), but `shareArgs.outOption`
  is always the way there — so a ticket saying "set off in your own car … meet us there …
  arrive Cherry Hill" carries a link from Fairfield to Tenafly (the driver's start).
  Fix: in `shareArgs`, build the link from the outbound — `riderRouteUrl(friend,
  selectedOption(bundle.out, sel.out, fp.friendId), bundle.outInput)` — and leave the
  header's `their route` link on the tab's own direction.
- **"plan a trip of your own" keeps the carpool path.** `href={window.location.pathname}`
  (src/components/StubPage.tsx:45) on a ticket at `/carpool/<id>#stub=…` lands on the carpool
  page. Fix: `href="/"`.
- **Re-pasting the ticket URL shows the carpool page, not the ticket.** `SHARED_STUB` is read
  once at module load (src/App.tsx:57); a hash-only navigation in the same document never
  re-reads it. Fix: on `hashchange`, reload (or re-read the stub and re-render).
- **Drop `copy as text`** from the ticket dialog — the link covers it.
- **Idea: a ticket preview in messaging apps.** Can't work as built: the stub lives in the
  URL hash, which browsers never send to the server, so a crawler sees only the generic page.
  It would need the ticket in the path or query (and then it's in server logs and Google's
  terms on storing route times apply). Decide later.

## 2.1 — the stranger's view
- **"[Name] is driving." is too quiet** (src/components/CarpoolPage.tsx:636, `.person-line
  .driver-line`) — who's driving is one of the two facts a stranger needs; give it the weight
  of the trip line rather than the footnote style.
- **"Join the carpool to see your own times." is small, redundant and sits below the whole
  plan** (src/components/CarpoolPlan.tsx:1099), far from the `Join this carpool` button
  (CarpoolPage.tsx:647). Drop the line; the button says it.

## 2.2 — the frozen (replan-needed) look is half-dimmed
Freezing dims only the option cards — `.carpool-results.frozen .station { opacity: .55 }`
(src/styles.css:1159). Everything around them keeps full strength: the amber ring and the
initial on the marker/dot, the rider bar in `.rider-head`, the map. Result is a card whose
text and circle fade while the ring and letter stay bright. Fix: dim the whole rider block
(and the map) when frozen instead of the cards alone — verify against the live page first,
the exact element the ring belongs to needs a look.

## 2.3 — out of routes, badly delivered
Hit the site's daily Google budget mid-run. Three problems with how it lands:
- **Stacked banners.** The "Mitch joined since this plan" notice and the closed line sit one
  on top of the other. Never stack banners: when the closed state is the answer to a button
  the organizer just pressed, say it in a dialog (the LoadingOverlay's place) and leave the
  standing notice alone. The quiet in-page line still belongs on a page that loads closed.
- **The plan button reads as loading, not as closed.** `disabled={!!busy || !!closure}`
  (src/components/CarpoolPlan.tsx:1237) plus `.btn-primary:disabled { cursor: wait }`
  (src/styles.css:1271) — a closed button gets a "wait" cursor forever. Give the closed
  state its own label ("OUT OF ROUTES TILL 12 AM PT") and `cursor: default`.
- **The overlay flashes.** "Firing up…" appears for an instant before the refusal — claim
  first, then show the overlay.

## 2.3b — the budget counter is far more pessimistic than Google
Google's busiest SKU showed 74/300 while our own counter called the day closed. Claims are
sized with `ALL_MODES` (src/engine/cost.ts:34) — 3 nearby searches a rider — so run 1's plan
(3 riders = 9) + `See every option` (9) + run 2's replan with Mitch (4 riders = 12) hit
`GOOGLE_NEARBY_DAY` 30 exactly, while the two transit-only riders really cost none.
- **Size a carpool's claim from its stored people's modes** (worker/carpool/model.ts
  `claimUsage`, worker/claim.ts): the server holds them, and a draft can only remove people,
  so stored modes are still an upper bound. The planner's `/api/plan` has no stored people
  and keeps assuming all modes.
- **Nearby is the tightest cap in the app** (30/day from the 1,000/month free tier). Consider
  caching the destination's parking search — the same answer for every rider and every trip
  to that place — and only then the per-rider cab/park searches.

## Planner form — raised 2026-09-18, all four done on batch 1's branches
- **`Round trip` starts on; it should start off.** Done, `form/one-way-default`. Most trips are one way to set up, and the
  return date and time it opens push the people further down the form.
- **Hard to see where to type.** The fields don't pull the eye: the colour that marks an input
  is doing too little against the panels around it. Wants a look at field borders, focus and
  the amber's use across the form. Done, `form/field-hierarchy`, to the spelled-out note
  at the foot of this file.
- **The footer's formatting is off.** (Which part, to be said.) Spelled out below; done,
  `form/footer`.
- **The rule under "Who's coming" reads as an input.** A bare horizontal line sitting between
  the section's title and its cards looks like an empty text field, and it cuts the heading
  off from what it heads. Move or drop it. Dropped on the first card only,
  `form/crew-rule`.

## 1.2 retest (2026-09-20) — the time isn't checked, only the day — done, `form/past-time`
Today's date with `Arrive by` already past is accepted: 7 am set at 7 pm. The refusal in
`carpoolFromForm` (src/carpool.ts) compares `eventDate` against `todayStr()` and stops there.
Fix: compare the arrival instant — `combineDateTime(eventDate, arriveBy, tripTz)` (the
destination's own clock, as `tripTimes` does) against now, and refuse when it has gone.
The same for `returnAt` against the arrival. The form has the trip's zone already
(`useTripTimeZone`), so the check belongs where the zone is known rather than in the pure
shaper — or the shaper takes the zone as an argument.

## 2.1 retest (2026-09-20) — the quiet buttons need a pass — done, `quiet/form-actions`
The driver line and the dropped join line read right. But the tertiary buttons don't sit
with the rest of the page: `cancel` in the join form (`.btn-quiet`, added in the polish
pass) is oddly placed and oddly sized next to the primary button and the fields above it.
Look at `.btn-quiet` everywhere it lands — join, edit, discard, take my vote back — as one
set: size, alignment against the form's grid, and where it sits relative to the action it
backs out of. To be worked through with Itay, not guessed at.

## 2.2 retest (2026-09-20) — the button bullet done (`bars/never-planned`); the map one open
- **The member's map lost its full bleed after a replan.** On the joiner's page the map came
  back aligned to the text on the left and flush right, instead of edge to edge; the
  organizer's tab was fine. The member's map comes from `routeMap(mine)`
  (src/components/CarpoolPlan.tsx) while the organizer's sits in `.bleed` inside ResultsView —
  check which wrapper each gets and whether a live update re-renders the member's without it
  (Google's own resize on a container that changed width is the other suspect).
- **"REPLAN WITH YOUR CHANGES" before there is any plan.** On a trip nobody has planned yet,
  changing the driver puts the button into the draft wording. The label chain tests `hasDraft`
  before `!plan` (src/components/CarpoolPlan.tsx, the plan button): with no plan at all it
  should still read `PLAN THE CARPOOL`, and the unsent-changes bar shouldn't talk about
  replanning either.

## 2.4 (2026-09-20) — the member's options block and the map markers — markers done, `map/stable-overlays` + `map/end-marker`; the chevron is batch 6
- **The chevron on "How do you want to get there?" is hard to notice** (`.options-toggle`,
  src/components/VotePanel.tsx). Same family of problem as the old `N ways` toggle: make it
  read as the control it is.
- **GO and END flicker every time the block opens or closes.** MapView's effect lists
  `selectedOptions` (src/components/MapView.tsx:105), which ResultsView builds inline with
  `riders.filter(...)` — a new array on every render, so any re-render tears the overlays
  down and rebuilds them. Key the effect on a stable signature of what it draws (ids, spots,
  colours) or memoize the array where it's built.
- **END doesn't fit its circle.** Three characters at 11px in a `scale: 11` circle
  (MapView.tsx:48-59); widen both markers a little, keeping GO and END the same size.

## 2.5 (2026-09-20) — "take my vote back" is buried — done, `quiet/vote-back`
It sits at the foot of the open options list, below every card, so a rider who has voted
never sees it — the block folds to "You voted: ..." and the way out is hidden inside.
Idea from Itay: put it in the header row instead, to the right of the chevron title, so it
rides with the state it undoes and nothing below shifts. Belongs with the `.btn-quiet` pass.

## 3.1 (2026-09-20) — two bars, one replan — done, `bars/one-at-a-time`
Someone joining since the plan and your own unsent changes each get their own bar, stacked,
and one press of the same button clears both. Same rule as the closed sign: one bar at a
time. Likely shape — a single bar that names both reasons and carries `discard` when there
is a draft ("Jack joined, and your changes aren't live yet. Nobody sees any of it until you
replan."). The two states live in `carpool.stale`/`staleBecause` and `hasDraft`
(src/components/CarpoolPlan.tsx); they already agree on the button's wording, so the bar
should agree too. To settle with Itay.

## 3.3 (2026-09-20) — a title saved beside a time waits with it
Changing the title alone lands at once; changing it in the same save as the arrival time
holds both until the replan. Itay is fine with this. If it ever grates, the split is to
apply the free parts (title) immediately and keep only the parts that need Google in the
draft — worth naming in the bar if we do.

## 4.3 (2026-09-20) — done early, against the working rule
"This carpool is full — four is the most one car can take for now." was stale (the cap is
eight). Fixed on branch `fix/full-carpool-copy` (9c14147) mid-pass; should have waited for
the batch like everything else.

## 5.3 (2026-09-20) — a meetup at a subway entrance
East Rockaway to Chinatown, friend from Tenafly on transit by preference: the meetup came
out at Lorimer St, Brooklyn — a subway station. Itay reckons it is probably fine (cars do
pick up there), but worth a look at whether meetup spots should prefer somewhere a car can
legally pull over, and whether the card should name the street rather than the station.

## 6.2 (2026-09-20) — the three mode pills shouldn't be split — done, `card/mode-pills`
`can drive` sits in the card (src/components/PersonCard.tsx:82), while `transit ok` and
`cab ok` sit inside `more` (line 114) — all three read as lit, but two of them are out of
sight, so what a person's card actually says about them is hidden. Itay: show all three
always, on phone and PC; the hide-behind-more idea may not be worth keeping at all. Note
`more` also holds loading time, and the card auto-opens when anything in there is off
(line 47) — decide what stays behind it, if anything.

## 6.4 (2026-09-20) — the organizer on a second device: gap accepted
Itay is fine with the gap for now. Future idea he raised: some kind of shareable
"organizer link" — needs thought about what that link would let a stranger do if forwarded.

## 7.1 (2026-09-20) — iMessage preview thinner than WhatsApp's
WhatsApp shows the lot; iMessage keeps the title but drops the date and who is in.
Acceptable to Itay. If we ever chase it, that is iMessage's own card layout and what our
og: tags give it (worker/carpool/preview.ts).

## 7.4 (2026-09-20) — the feedback dialog reads like therapy — done, `feedback/label`
"What's going on?" over a big box (src/components/FeedbackDialog.tsx:94, with the lead at
line 91). A friend's joke, and Itay half agrees. Wants something plainer for the field
label. Copy only.

## 7.5 (2026-09-20) — a carpool link one character short lands on the planner — done, `carpool/short-link`
`https://shotgunride.app/carpool/w0M1IhGtjm` (10 characters, ids are 11) falls through
`carpoolIdFromPath` (src/carpool.ts:167), so nothing matches the carpool route and the
planner renders instead of "There's no carpool at this link...". Anything under /carpool/
should reach the not-found page rather than the front page.

## 7.6 (2026-09-20) — no glovebox on a trip page — done, `trip/glovebox`
The settings gear only exists on the planner; a trip page has no way to reach gas price,
mpg, cab fares or driver weight, even though the next plan uses them. Put the gear on the
trip page too (src/components/CarpoolPage.tsx has no SettingsDialog at all).

## Idea (2026-09-20) — a real serial on the ticket
The stub's `NO 5070` is decoration. Make it count: how many trips the site has planned,
four digits, wrapping with a modulo so it keeps running after 9999. Decisions to settle
first: count trips that got their first plan (a trip replanned five times counts once) or
every plan saved — "trips planned" says the former. The counter belongs beside the site
budget (worker/PlanBudget.ts already keeps site-wide counts on a Durable Object) and the
number has to be stored on the plan, so a ticket shows the same serial whenever it is opened.
Itay also wants his own testing kept out of it: a cookie he can set once on shotgunride.app
(say `shotgun_test=1`) that the Worker reads and skips the increment for. Spoofable, and
that is fine — it only protects a vanity number.

---

# Where to start next session

Read this file top to bottom; it is the whole brief. Suggested batches, roughly in the
order they pay off:

1. ~~**The form**~~ — done 2026-09-20 on five branches; see the batch 1 table at the top.
   Merged and live.
2. ~~**The quiet buttons**~~ — done 2026-09-20 on two branches; see the batch 2 table at
   the top. Merged and live.
3. ~~**One bar at a time**~~ — done 2026-09-20 on two branches; see the batch 3 table at
   the top. Merged and live.
4. ~~**The person card**~~ — done 2026-09-20; see the batch 4 table at the top.
   Merged and live.
5. ~~**The map**~~ — done 2026-09-20 on three branches; see the batch 5 table at the top.
   Merged and live, and the markers were since seen on a real map (radius 16).
6. ~~**Small and self-contained**~~ — done 2026-09-21; see the batch 6 table at the top.
7. ~~**Not yet decided**~~ — settled 2026-09-21. Dropped: the ticket serial (a vanity
   number behind persistent state), and other ways for one rider after a reload (spends the
   scarcest thing in the app to save a click). Kept: **caching the destination's parking
   search**, written up above as ready to build. Half-kept: the subway meetup is fine as it
   is, but the card naming the street rather than the station is worth doing if that card is
   ever touched.

Batch 7, after that list was written, took the last real bug (the trip page's past-arrival
check) plus Itay's own UI notes: the seats control and custom date and time pickers.

Deployment: pushing main is the deploy — Cloudflare Workers Builds builds and releases
every push to it (branch pushes only upload a version and never go live). Batches 1-6 are
all on main and live.

## The footer, spelled out (2026-09-20) — done, `form/footer`
What Itay wants, replacing the vague "footer formatting is bad" note above:
- **Wide screens:** `Help & feedback · Privacy · Terms` on the left, `Powered by Google Maps`
  pushed to the right edge. One line, the two groups at opposite ends.
- **Phone:** two lines by default — the links on the first, the Google credit on the second.
Today the credit comes first in the markup (src/components/SiteFooter.tsx:19) with a
separator dot after it, and `.site-foot` is a plain wrapping flex row
(src/styles.css:441), so the order and the wrapping are both wrong for this. Reorder the
markup (links first, credit last), space them apart on wide screens, and let the phone rule
(src/styles.css:2582) keep the credit on its own line - the separator dot goes away in both
layouts. Google's attribution rules still apply to the credit's wording and colour.

## Where the eye goes on the form, spelled out (2026-09-20) — done, `form/field-hierarchy`
Itay's read, replacing the vague note above. The colour order is upside down: a filled
field's value is `--ink` (src/styles.css:328-336), while its question sits in `--muted`
(`.field > label`, line 320) and the placeholder in `--faint` (line 349). So on the fields
that come prefilled — date, arrive by — the *answer* shouts and the question whispers; and
an empty field offers nothing bright at all to walk the eye down the form.
What he wants: the placeholder staying quiet is right and standard, but **the question
should carry the weight** — give `.field > label` more treatment (its own colour, size or
case) so the prompts are what lead you through the form, prefilled or not. The amber is
currently spent only on focus (line 344); worth deciding whether the label or the rule
carries any of it at rest.
