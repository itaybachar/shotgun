# 🚗 Shotgun

**Everyone rides smarter.** You're driving to a show; your friends are scattered across the map.
Shotgun works out how each one should link up with your car, builds a minute-by-minute itinerary
for the trip out and the ride home, and splits gas and tolls.

Live at [shotgunride.app](https://shotgunride.app).

| | |
|---|---|
| ![The planned trip: depart, arrive, drive time and the per-person cost, with the car's route through each pickup](public/intro/plan.png) | ![One rider's ways in, ranked: door pickup, full transit and a cab to the driver's route, each with the driver's added minutes against the rider's own](public/intro/ways.png) |

It compares every way each friend can link up with the car — door pickup, driving to a
park-and-ride on your route, transit to a stop you pass, a cab to your path, coming to your place,
driving themselves, or full transit — and recommends the one that best trades your time against
theirs.

*(Those are the app's own screens against the demo trip, re-rendered by `npm run shots`.)*

## Quick start

```
npm install
npm run dev:demo
```

`dev:demo` plans on the built-in mock provider: the real optimization logic over estimated speeds
and a small NYC/NJ/Seattle place list, with no key and no cost. `npm run dev` uses the Maps key
from `.env.local` instead (see [Keys](#keys)).

Both run the app and its Worker together — the Cloudflare Vite plugin runs `worker/` in the
Workers runtime — so `/api` behaves locally the way it does deployed.

## Stack

React 19, Vite 7 and TypeScript, served by a Cloudflare Worker. All map data goes through the
`RoutingProvider` interface (`src/providers/`), with Google and mock implementations, wrapped in a
counting decorator that reports what each plan spends — measure with it rather than estimating.

## How the optimizer thinks

1. Compute the driver's route with a departure time, so it is traffic-aware, and sample five
   candidate meeting points along it.
2. For each rider, build every option their modes allow: door pickup; drive and park at a real
   parking facility on the route; transit to the best station on the route (one transit matrix
   over the candidates, then one real itinerary for the winner); a cab to a real drop-off spot;
   come to the driver's place by transit, cab, or driving over and leaving the car; drive
   themselves; or full transit.
3. Rank each rider's options on **driver's added minutes × K + the rider's door-to-door minutes**,
   waiting included at face value. K is the glovebox slider (default 2.5): how many rider-minutes
   one driver-minute is worth.
4. If driving themselves wins by less than 15% of the rider's journey (five-minute floor), and
   collecting them costs the driver no more than that and no more than the rider's whole
   journey, the shared option is promoted instead: one less car when it's close.
5. Fit the picks to the car. The ranking works out each rider's best way in without knowing who
   else wants a seat, so whoever loses least by going their own way moves out of a full car —
   measured in the same score. A rider with no way of their own can't be moved, and if too many
   of those remain the plan names who doesn't fit. While the car is full, the ways in are shown
   disabled with the reason, and they come back the moment a seat frees up.
6. The combined itinerary routes the car through every pickup with the waypoint order optimized,
   prices tolls per leg on that same route, and works departure times back from the arrival.
7. The ride home is generated for every outbound option and re-gated against the one you pick.
   Impossible options (a car that isn't there) stay visible but disabled, with the reason;
   options that leave a car behind are allowed but never the default; the default mirrors the
   way out.

## Who should drive

"Who's driving?" takes a third answer when more than one person can: **figure it out for us**.

Planning once per candidate would answer it exactly and multiply the Google bill by the size of
the group, so every candidate is screened first off **one untimed driving matrix** over everyone's
starts and the destination — four people is 20 elements. Each one gets an estimated group score in
the same terms the ranking uses: their own driving weighted by K, plus what each rider spends
getting there, taking the cheaper of a door pickup and their own way. Whoever can't seat the
people with no other way ranks last, however short their own drive.

The leader is then planned in full, and the runner-up too when the screen can't separate them
(within 10%, which is inside its own error) — then the two are compared on their finished plans'
real joint figures rather than the estimate. The results say what was weighed:

> **Shotgun says you drive.** You drive 3 hr 04 min and the group spends 12 hr 53 min on the road
> — if Theo drove, 2 hr 58 min and 13 hr 04 min.

The runner-up's figures are marked "roughly" when the screen was enough to rule them out. A
carpool can leave the choice to Shotgun the same way; the organizer's plan decides and saves it.

**Times are destination-local.** Type "arrive by 12:30" for a Tel Aviv trip and it means 12:30 in
Tel Aviv, wherever you plan from, and every time shown or shared is labeled with that zone.
(Getting this wrong is not cosmetic — a trip planned seven hours off lands in a completely
different transit schedule.)

## Carpools

Every planned trip is a carpool at `/carpool/<id>`: the organizer adds whoever they know on the
form, anyone else adds their own card from the link, and the organizer plans (and re-plans, and
changes where or when) on the trip's page. Each carpool is a Durable Object
(`worker/Carpool.ts`, logic in `worker/carpool/`):

- **The link is the key.** 11 base62 characters. The organizer holds an admin token and each person
  an edit token for their own card, kept in their browser; the server stores only hashes.
- **Nothing of Google's is stored except what its terms allow.** Places are place IDs plus
  coordinates stamped with when they were fetched, never names. Coordinates are refreshed by place
  ID before they're 30 days old. The plan is decisions only; each member's times are worked out
  again in their browser (`src/engine/rebuild.ts`).
- **Live.** Every change is broadcast over the Durable Object's hibernating WebSockets.
- **Previews.** The Worker writes a carpool's own words (organizer, title, date) into the page's
  Open Graph tags, since group chats don't run the app.
- **Limits.** Saving one takes a Cloudflare Turnstile check (`TURNSTILE_SECRET`, fails closed);
  each carpool gets 5 plans, 40 time lookups and 12 option lookups a Pacific day, and its plans
  draw on the shared budget — though planning again with nothing changed is answered from the
  session's cache and takes nothing; it deletes itself three days after the trip.
- **Off switch.** `CARPOOLS` in `wrangler.jsonc` and `VITE_CARPOOLS` in `.env.production`. Off, the
  form plans in place, as it did before trips were saved.

## Sharing

- **A trip's page is its link.** Planning saves the trip as a carpool and takes you to
  `/carpool/<id>`, so the address bar is always the thing to share — and the trip is still there
  when anyone comes back. Opening it rebuilds the plan from stored decisions for a handful of calls.
- **Trip links** (`#trip=`), made before trips were saved, still fill in the form.
- **Rider tickets** (`#stub=`) carry one rider's finished plan and render straight from the URL,
  with no Google script and no API call, so handing a plan to three people costs nothing.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `npm run dev:demo` | App and Worker with hot reload; `dev:demo` forces demo data |
| `npm test` | Vitest over the engine, the Routes parsers and the Worker |
| `npm run typecheck` | Regenerates the Worker's types, then checks the app and the Worker |
| `npm run build` | Typecheck, then build the app (`dist/client`) and the Worker (`dist/shotgun`) |
| `npm run preview` | Serve the build in the Workers runtime |
| `npm run deploy` | Build and `wrangler deploy` (run `npx wrangler login` once first) |
| `npm run brand` | Re-render the icons and link-preview image from `public/icon.svg` and `design/og.html` (Windows, uses Edge) |
| `npm run shots` | Re-render the introduction's panels from the live components in demo mode (Windows, uses Edge) |

## Platform

One Cloudflare Worker serves everything, on the Workers Free plan:

- **Static assets** — the React app. Any path that isn't a file gets the app, and none of it
  invokes the Worker.
- **`/api/*`** — the only requests that run Worker code.

Configuration lives in `wrangler.jsonc`, including the `shotgunride.app` custom domain.

**Deploys.** The Worker is linked to this repo through Cloudflare Workers Builds: every push to
`main` runs `npm run build` and `npx wrangler deploy`; other branches only upload a version. The
build needs `VITE_GMAPS_KEY` under the Worker's *Settings → Build → Variables and secrets*, and a
`main` build without it fails on purpose rather than ship the demo. GitHub Actions runs the tests
and a build on every push. `npm run deploy` still works for a deploy by hand.

Visits are counted with Cloudflare Web Analytics, which is cookieless. Its site token is public and
lives in `.env.production`; the app loads the beacon only on shotgunride.app and never on trip or
ticket links, which carry names and places. That's why the site is set up in manual (JS snippet)
mode: automatic injection can't tell those links apart, because the part after the # never
reaches the server.

The rest of the funnel is counted by the Worker itself (`worker/stats.ts`): per Pacific day, how
many solo plans were started, carpools created, links previewed by a chat and opened by a browser,
people joined, plans saved (by headcount), votes cast and plans turned away. A count is an event
name, a day and an integer, so no name, place, carpool id or token is ever kept. They live in a
`PlanBudget` instance named `stats`. Read them with `STATS_TOKEN=… npm run stats`, where the token
is the `STATS_TOKEN` secret (`npx wrangler secret put STATS_TOKEN`); without the secret the route
answers 404 to everyone. Or open `/api/dashboard` (`worker/dashboard.ts`): a page that asks for the
token once, keeps it in that browser only, and charts the same numbers.

## Keys

Two keys, because Google treats its two kinds of API differently.

**The browser key** is baked into the bundle at build time from `VITE_GMAPS_KEY` in `.env.local`
(gitignored). The Maps JavaScript SDK needs it in the page, so it is public by necessity and
protected by restrictions rather than secrecy:

- **Application restriction:** websites — `https://shotgunride.app/*` and the workers.dev URL.
- **API restrictions:** Maps JavaScript API, Places API (New), Routes API and Geocoding API (the
  SDK's geocoder names raw points on the route).
- **Quotas:** per-API daily caps in the Cloud console, plus a billing alert.

The deployed key is referrer-restricted to production, so it fails on localhost. For live
development, create a separate key restricted to `http://localhost:5173/*`, turn on developer mode
in the glovebox and paste it there. A pasted key wins over the baked-in one and never leaves your
browser.

Developer mode — the key field, the sign-finish switch and the preset trips — exists only in a
local dev build (`npm run dev`). Production compiles it out, and ignores any key pasted there
before, so the shared plan budget always applies. Re-run presets locally.

**The server key** is a Worker secret, used for the two Google web services a page must not call
directly: Time Zone (only for trips into another zone) and Geocoding's destinations lookup (the
drop-off point at the venue). A referrer restriction can't protect a web-service key, so this one
stays secret instead:

- **API restrictions:** Time Zone API and Geocoding API. It can't carry an IP restriction —
  Workers have no fixed outbound address — which is exactly the case Google's proxy guidance
  covers.
- **Set it with** `npx wrangler secret put GMAPS_SERVER_KEY`, and locally in `.dev.vars` (copy
  `.dev.vars.example`). Without it the app still plans; it just skips those two refinements.

Google's free tier is a monthly allowance per SKU (Essentials 10,000, Pro 5,000, Enterprise 1,000),
and it bills on overage rather than failing. Check which SKU a call lands on before adding one.

## Help & feedback

Every page's footer opens a form (`src/components/FeedbackDialog.tsx`) whose message is emailed to
the site's inbox by `POST /api/feedback` (`worker/feedback.ts`), through Email Routing's
`send_email` binding. Unless the sender unticks it, a note about the page goes with it
(`src/feedback.ts`): its path, the version, the trip's id and state, the warnings on screen, and
errors the browser caught — never keys, or anything after `#`. It takes a Turnstile check and
stops at `FEEDBACK_DAY` a Pacific day.

- **Set up once:** the destination must be an address verified in Email Routing (the one hello@
  forwards to): `npx wrangler secret put FEEDBACK_TO`. Unset, the form says it can't send, points
  at hello@shotgunride.app, and the message still lands in the Worker's logs.

## Limits

- Transit fares aren't available, so transit options show time only.
- Cab fares are a flat heuristic (editable in the glovebox), without surge pricing.
- Rider drive times and cab estimates are traffic-unaware — an untimed matrix keeps that work on
  the cheapest tier — while the driver's figures are traffic-aware.
- Each card's "+N min" for the driver is measured as if that rider were the only stop; "Your
  detour" in the trip costs is the real joint figure.
- Demo mode knows only a small gazetteer around NY/NJ/Philadelphia and Seattle.
