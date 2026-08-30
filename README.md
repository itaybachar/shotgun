# 🚗 Shotgun

**Everyone rides smarter.** You're driving to a show; your friends are scattered across the map.
Shotgun compares *every* way each friend can link up with your car — door pickup, driving to a
meetup point and parking, taking transit to a stop right on your route, or a cab to your path —
and recommends the option that costs the whole group the fewest person-minutes. It builds a
minute-by-minute itinerary, splits the gas, and plans the ride home too.

Pure client-side React app. No backend, no accounts — your data never leaves the browser.

## Quick start

```
npm install
npm run dev
```

Open the printed localhost URL. Out of the box the app runs in **demo mode**: real optimization
logic over estimated speeds and a small NYC/NJ place list (try the built-in demo run: Tenafly →
Cherry Hill with a friend in Manhattan). For real routes, live traffic, and actual bus/train
schedules, add a Google Maps API key (below).

## Getting a Google Maps API key

The key lives in your browser's localStorage and calls Google directly from your machine.
Typical personal usage fits comfortably inside Google's free monthly tier, but a billing
account is required to create the key.

1. Go to [console.cloud.google.com](https://console.cloud.google.com), create a project
   (e.g. `shotgun`), and attach a billing account when prompted.
2. Under **APIs & Services → Library**, enable these four APIs:
   - **Maps JavaScript API** (the map, and driving/transit routing via the Routes
     library)
   - **Places API (New)** (address autocomplete and meetup-spot search)
   - **Routes API** (routing, drive-time scans and live toll estimates — without
     it the manual tolls field in the glovebox is used)
   - **Geocoding API** (destination arrival points, so the driver aims at a spot
     a car can actually stop at)

   Also enable **Time Zone API** if your trips ever cross timezones — the app
   resolves same-zone trips offline for free and only calls this when the
   destination is somewhere else. Without it, a cross-zone trip falls back to
   your device's timezone and says so.
3. Under **APIs & Services → Credentials**, click **Create credentials → API key**.
4. Restrict the key (recommended): Application restrictions → *Websites*, add
   `http://localhost:5173/*` (and `http://127.0.0.1:5173/*`). API restrictions → limit it to
   the five APIs above. **Heads up:** if you restricted the key before adding Routes API,
   add it to this list too — enabling the API on the project alone isn't enough, and toll
   lookups will fail with a permission error until the key itself allows it.
5. In Shotgun, open the **⚙ glovebox**, paste the key, and hit *Save key & reload*.

The header chip flips from `○ demo data` to `● live maps` when the key works.

## How the optimizer thinks

For each friend and each direction of travel:

1. Compute your base driving route; every option is scored as time *added* to it.
2. Sample ~9 candidate meetup points along the route polyline.
3. Evaluate: **door pickup** (waypoint route), **friend drives & parks** (distance-matrix scan),
   **transit meetup** (transit directions to each candidate, timed to when your car passes,
   snapped to the actual arrival station), **cab to your route** (editable fare heuristic),
   optionally a **relay pickup** (friend rides long-haul transit toward the venue and a second
   attendee — set per friend — collects them at the best station on *their* way in), and the
   **full-transit** baseline with no pickup at all.
4. Rank by **driver-weighted** person-minutes: `driver detour × K + rider travel + ½ waiting`,
   where K (glovebox slider, default 2.5) says how many rider-minutes one driver-minute is
   worth. Relay drivers count at driver weight too. Costs are shown as badges, not hidden
   inside the score.

   **Times are destination-local.** Type "arrive by 12:30" for a Tel Aviv trip and it means
   12:30 in Tel Aviv, no matter where you're planning from; every displayed and shared time
   is in that zone and labeled with it. (Getting this wrong is not cosmetic — a trip planned
   7 hours off lands in a completely different transit schedule.)

   One deliberate rule: time a rider spends **inside an attendee's car** is free — that
   travel is already fully costed once through that driver's minutes, and counting the
   rider's copy would double-charge the shared ride. Every card shows the rider's true
   door-to-show total as an info stat so nothing is hidden.
5. The combined itinerary re-routes your car through every selected pickup (waypoint order
   optimized) and back-computes departure times from the target arrival.

Round trips run the same engine in reverse from your "heading home" time — and if a friend
drove to a meetup point on the way out, the ride home automatically drops them back at
their car.

## Notes & limits (v1)

- Transit fares aren't available client-side, so transit options show time only.
- Cab fares are a flat heuristic (base + per-mile + per-minute; editable in the glovebox) —
  no surge pricing.
- Tolls come from the Routes API (shown on door-pickup options and split with gas); toll
  deltas aren't computed for on-route meetups, where they're ≈ zero. Parking isn't costed.
- Relay pickups are planned for the outbound leg only — pick the ride home manually.
- Friends are optimized independently, then merged into one itinerary (no joint optimization).
- Demo mode only knows ~35 places around NY/NJ/Philly; live mode knows everywhere Google does.

## Stack

React 19 + Vite 7 + TypeScript, zero runtime dependencies beyond React. Data access goes
through a `RoutingProvider` interface (`src/providers/`) with Google and mock implementations —
adding another data source (HERE, OSRM, …) means implementing one interface.
