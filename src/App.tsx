import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  CombinedPlan,
  CostSettings,
  Direction,
  Friend,
  Place,
  RiderOutcome,
  TravelOption,
} from './types'
import {
  GoogleProvider,
  googleAuthFailed,
  googleQuotaExhausted,
  resetGoogleQuotaFlag,
} from './providers/google'
import { clearExhausted, exhaustedUntil, markExhausted } from './quota'
import { countingProvider, type CountingProvider } from './providers/counting'
import { resolveTripTimeZone } from './engine/timezone'
import ClosedSign from './components/ClosedSign'
import { MockProvider } from './providers/mock'
import {
  buildCombined,
  outcomeOf,
  planDirection,
  tripEnds,
  type DirectionInput,
  type DirectionResult,
  type TripEnds,
} from './engine/optimizer'
import { addMinutes, deviceTimeZone, todayStr, zonedDateTime } from './engine/schedule'
import type { PlanBundle, Selections } from './planBundle'
import { tripFromHash, tripLink } from './engine/shareLink'
import { stubFromHash } from './engine/stubLink'
import StubPage from './components/StubPage'
import type { DemoTrip } from './demo'
import TripForm from './components/TripForm'
import ResultsView from './components/ResultsView'
import SettingsDialog from './components/SettingsDialog'
import { makeFriend } from './components/FriendEditor'
import Icon, { IconSprite } from './components/Icons'
import { loadSkin, saveSkin, type Skin } from './skin'
import { devMode, resolveApiKey, setDevMode } from './devMode'

const KEY_STORAGE = 'shotgun.gmaps-key'
/** However fast a plan actually resolves, the overlay stays up at least this
 *  long — long enough to read as "it did something", short enough that a
 *  real multi-second plan never feels artificially held back. */
const MIN_BUSY_MS = 500
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const COSTS_STORAGE = 'shotgun.costs'

const DEFAULT_SETTINGS: CostSettings = {
  mpg: 25,
  gasPricePerGallon: 3.2,
  taxiBase: 3,
  taxiPerMile: 2.5,
  taxiPerMinute: 0.6,
  pickupBufferMin: 3,
  driverWeight: 2.5,
  manualTollsUSD: 0,
}

function loadSettings(): CostSettings {
  try {
    const raw = localStorage.getItem(COSTS_STORAGE)
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS
  } catch {
    return DEFAULT_SETTINGS
  }
}

function chosen(dirRes: DirectionResult, m: Record<string, string>) {
  return dirRes.friendPlans
    .map((fp) => fp.options.find((o) => o.id === m[fp.friendId]))
    .filter((o): o is NonNullable<typeof o> => !!o)
}

/** Same spot on the ground, allowing for geocoding jitter. */
function sameSpot(a?: Place | null, b?: Place | null): boolean {
  if (!a || !b) return false
  return (
    Math.abs(a.location.lat - b.location.lat) < 0.0006 &&
    Math.abs(a.location.lng - b.location.lng) < 0.0006
  )
}

/** Where their car is, phrased to drop into a sentence. */
function carWhere(p: Place, trip: TripEnds): string {
  if (sameSpot(p, trip.driverHome)) return 'at your place'
  return p.name.startsWith('near ') ? p.name : `at ${p.name}`
}

/** Tier 1 — this ride home simply cannot happen after that ride out. */
function blockedBy(
  o: TravelOption,
  oc: RiderOutcome,
  name: string,
  trip: TripEnds,
): string | undefined {
  if (o.kind === 'meet-drive') {
    if (!oc.carAt) return `${name} has no car parked out here.`
    if (!sameSpot(oc.carAt, o.meetingPoint)) {
      return `${name}'s car is ${carWhere(oc.carAt, trip)}, not here.`
    }
    return undefined
  }
  if (o.kind === 'meet-driver' && o.bringsOwnCar && !sameSpot(oc.carAt, trip.driverHome)) {
    return `${name}'s car isn't at your place — there'd be nothing to drive off in.`
  }
  if (o.kind === 'own-car' && !sameSpot(oc.carAt, trip.destination)) {
    // "didn't bring their own car" reads as false when it's parked at the
    // driver's house — which the card directly above often says. Name where it is.
    return oc.carAt
      ? `${name}'s car is ${carWhere(oc.carAt, trip)}, not at ${trip.destination.name}.`
      : `${name} didn't drive here, so there's no car to drive home.`
  }
  return undefined
}

/**
 * Tier 2 — perfectly possible, but it walks away from a vehicle. Itay's rule:
 * taking transit home while your car sits with the driver isn't impossible,
 * it's just daft. Selectable, never the default.
 */
function strandedBy(
  o: TravelOption,
  oc: RiderOutcome,
  name: string,
  trip: TripEnds,
): string | undefined {
  if (!oc.carAt) return undefined
  const recovers =
    (o.kind === 'meet-drive' && sameSpot(o.meetingPoint, oc.carAt)) ||
    (o.kind === 'meet-driver' && !!o.bringsOwnCar) ||
    o.kind === 'own-car'
  if (recovers) return undefined
  return `${name}'s car stays ${carWhere(oc.carAt, trip)} — someone has to go back for it.`
}

/** Tier 3 — the ride home that undoes the ride out. */
function mirrorOf(
  outOpt: TravelOption,
  legal: TravelOption[],
  oc: RiderOutcome,
): TravelOption | undefined {
  switch (outOpt.kind) {
    case 'meet-drive':
      return legal.find((o) => o.kind === 'meet-drive' && sameSpot(o.meetingPoint, oc.carAt))
    case 'meet-driver':
      return (
        legal.find((o) => o.kind === 'meet-driver' && !!o.bringsOwnCar === !!outOpt.bringsOwnCar) ??
        legal.find((o) => o.kind === 'meet-driver')
      )
    default:
      return legal.find((o) => o.kind === outOpt.kind)
  }
}

/**
 * Re-gate the ride home against the outbound choice actually selected, and
 * default it to whatever mirrors that choice. Impossible options keep their
 * place in the list but are disabled with the reason in plain words, and they
 * unblock the moment the outbound pick changes. Pure client-side: every
 * variant was already generated, so this costs no API calls.
 */
function reconcileReturn(
  out: DirectionResult,
  ret: DirectionResult,
  selOut: Record<string, string>,
  selRet: Record<string, string>,
  outInput: DirectionInput,
) {
  const trip = tripEnds(outInput)
  const byScore = (a: TravelOption, b: TravelOption) => a.totalScoreMin - b.totalScoreMin

  for (const fp of out.friendPlans) {
    const outOpt = fp.options.find((o) => o.id === selOut[fp.friendId])
    const retPlan = ret.friendPlans.find((r) => r.friendId === fp.friendId)
    if (!retPlan || !outOpt) continue
    const oc = outcomeOf(outOpt, trip)
    const name = outInput.friends.find((f) => f.id === fp.friendId)?.name ?? 'They'

    for (const o of retPlan.options) {
      o.blockedReason = blockedBy(o, oc, name, trip)
      o.strandsReason = o.blockedReason ? undefined : strandedBy(o, oc, name, trip)
    }

    const legal = retPlan.options.filter((o) => !o.blockedReason)
    const pick =
      mirrorOf(outOpt, legal, oc) ??
      legal.filter((o) => !o.strandsReason).sort(byScore)[0] ??
      [...legal].sort(byScore)[0]
    if (pick) selRet[fp.friendId] = pick.id
  }
}

/**
 * A rider's link short-circuits the whole app: everything they need came out of
 * the URL, so there is no provider to build, no key to want and no plan to run.
 * Read before any state or effects so none of that machinery even mounts.
 */
const SHARED_STUB = stubFromHash()

export default function App() {
  if (SHARED_STUB) return <StubPage data={SHARED_STUB} />
  return <Planner />
}

function Planner() {
  // A pasted key wins over the one baked into the build, so a developer spends
  // their own quota rather than the deployment's.
  const [apiKey] = useState(resolveApiKey)
  const [dev, setDev] = useState(devMode)
  // Set when the day's Google budget is spent; the user can opt into estimates.
  const [exhausted, setExhausted] = useState<Date | null>(exhaustedUntil)
  const [forceMock, setForceMock] = useState(false)

  // Wrapped in the call counter always — it costs nothing and it is the only
  // way to tell whether a change to the engine spent more or less, without
  // spending live calls to find out.
  const provider = useMemo<CountingProvider>(
    () => countingProvider(apiKey && !forceMock ? new GoogleProvider(apiKey) : new MockProvider()),
    [apiKey, forceMock],
  )

  const [settings, setSettingsState] = useState<CostSettings>(loadSettings)
  const [origin, setOrigin] = useState<Place | null>(null)
  const [destination, setDestination] = useState<Place | null>(null)
  const [eventDate, setEventDate] = useState(todayStr())
  const [arriveBy, setArriveBy] = useState('19:00')
  const [roundTrip, setRoundTrip] = useState(true)
  /** Empty string = same day as the event. */
  const [returnDate, setReturnDate] = useState('')
  const [returnAt, setReturnAt] = useState('23:00')
  const [friends, setFriends] = useState<Friend[]>(() => [makeFriend('Friend 1')])

  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bundle, setBundle] = useState<PlanBundle | null>(null)
  const [sel, setSel] = useState<Selections>({ out: {}, ret: {} })
  const [combined, setCombined] = useState<{ out?: CombinedPlan; ret?: CombinedPlan }>({})
  const [tab, setTab] = useState<Direction>('outbound')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [combinedBusy, setCombinedBusy] = useState(false)
  const [linkLoaded, setLinkLoaded] = useState(false)
  const [computedAt, setComputedAt] = useState<Date | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const [skin, setSkinState] = useState<Skin>(loadSkin)

  useEffect(() => {
    document.documentElement.dataset.skin = skin
  }, [skin])

  function setSkin(next: Skin) {
    setSkinState(next)
    saveSkin(next)
  }

  // Trip times mean local time at the destination, not on this device.
  const [tripTz, setTripTz] = useState<string | null>(null)
  const seqRef = useRef(0)

  useEffect(() => {
    if (!destination) {
      setTripTz(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const tz = await resolveTripTimeZone(destination.location, deviceTimeZone(), () =>
          provider.timeZoneAt(destination.location, new Date()),
        )
        if (!cancelled) setTripTz(tz)
      } catch {
        if (!cancelled) setTripTz(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [destination, provider])

  // A #trip=… hash carries a whole trip setup (see engine/shareLink.ts).
  useEffect(() => {
    const snap = tripFromHash()
    if (!snap) return
    setOrigin(snap.origin)
    setDestination(snap.destination)
    setEventDate(snap.eventDate)
    setArriveBy(snap.arriveBy)
    setRoundTrip(snap.roundTrip)
    setReturnDate(snap.returnDate)
    setReturnAt(snap.returnAt)
    if (snap.friends.length) setFriends(snap.friends)
    setLinkLoaded(true)
  }, [])

  function buildTripLink(): string {
    if (!origin || !destination) return ''
    return tripLink({
      v: 1,
      origin,
      destination,
      eventDate,
      arriveBy,
      roundTrip,
      returnDate,
      returnAt,
      friends,
    })
  }

  function setSettings(s: CostSettings) {
    setSettingsState(s)
    try {
      localStorage.setItem(COSTS_STORAGE, JSON.stringify(s))
    } catch {
      // private mode etc. — settings just won't persist
    }
  }

  function saveKey(key: string) {
    try {
      if (key) localStorage.setItem(KEY_STORAGE, key)
      else localStorage.removeItem(KEY_STORAGE)
    } catch {
      // ignore
    }
    window.location.reload()
  }

  function loadDemo(trip: DemoTrip) {
    setOrigin(trip.origin)
    setDestination(trip.destination)
    setEventDate(trip.eventDate ?? todayStr())
    setArriveBy(trip.arriveBy)
    setReturnAt(trip.returnAt)
    setReturnDate(trip.returnDate ?? '')
    setRoundTrip(trip.roundTrip ?? true)
    // Scenario overrides are applied for the run but never written to storage —
    // clicking a preset shouldn't quietly rewrite the user's own settings.
    setSettingsState(trip.settings ? { ...loadSettings(), ...trip.settings } : loadSettings())
    setFriends(
      trip.friends.map((f) => ({
        ...makeFriend(f.name),
        place: f.place,
        modes: { ...f.modes },
        loadMin: f.loadMin,
      })),
    )
    setError(null)
  }

  async function plan() {
    if (!origin || !destination) {
      setError('Set both your starting point and the destination.')
      return
    }
    const active = friends.filter((f) => f.place)
    if (!active.length) {
      setError('Add at least one friend with a starting point.')
      return
    }
    // Resolve the destination's zone before building any Date — entered times
    // are destination wall-clock, not device-local.
    let tz = tripTz
    if (!tz) {
      try {
        tz = await resolveTripTimeZone(destination.location, deviceTimeZone(), () =>
          provider.timeZoneAt(destination.location, new Date()),
        )
        setTripTz(tz)
      } catch {
        tz = null
      }
    }

    const arrive = zonedDateTime(eventDate, arriveBy, tz)
    if (Number.isNaN(arrive.getTime())) {
      setError('Pick a date and an arrival time.')
      return
    }
    let returnDepart: Date | null = null
    if (roundTrip) {
      returnDepart = zonedDateTime(returnDate || eventDate, returnAt, tz)
      // same-day "heading home at 1 AM" means the morning after the show
      if (returnDepart <= arrive && !returnDate) returnDepart = addMinutes(returnDepart, 24 * 60)
      if (returnDepart <= arrive) {
        setError('The return trip has to leave after you arrive — check the return date.')
        return
      }
    }

    setError(null)
    setBusy('Firing up…')
    provider.reset()
    const startedAt = performance.now()
    // A re-plan that hits nothing but the session cache — same trip, a settings
    // tweak that doesn't change any request — can finish in under 20ms. Every
    // provider call up to that point resolves through microtasks with no real
    // I/O, so the browser never gets a macrotask boundary to paint on, and the
    // busy overlay is set and cleared without ever being drawn: the screen
    // looks like it did nothing, then jumps straight to the answer.
    // One forced frame guarantees it paints at all; MIN_BUSY_MS guarantees it's
    // visible long enough to read as "this worked" rather than a flicker.
    await new Promise(requestAnimationFrame)
    try {
      await provider.ready()
      // A venue geocodes to the middle of its footprint, which for a stadium or
      // an airport can be somewhere no car can stop. Snap it to a real drop-off
      // point once, and plan both legs against that. Cached per place, so
      // re-planning the same trip costs nothing.
      const venue = await provider.arrivalPoint(destination, 'dropoff')
      const outInput: DirectionInput = {
        direction: 'outbound',
        driverFrom: origin,
        driverTo: venue,
        arriveBy: arrive,
        friends: active,
        settings,
        roundTrip,
      }
      const out = await planDirection(provider, outInput, setBusy)

      // The ride home is built for every outbound option, not just the
      // recommended one, so switching the pick is pure client-side re-gating.
      const outboundOptions: Record<string, TravelOption[]> = {}
      for (const fp of out.friendPlans) outboundOptions[fp.friendId] = fp.options

      let retRes: DirectionResult | undefined
      let retInput: DirectionInput | undefined
      if (roundTrip && returnDepart) {
        retInput = {
          direction: 'return',
          driverFrom: venue,
          driverTo: origin,
          departAt: returnDepart,
          friends: active,
          settings,
          roundTrip,
          outboundOptions,
        }
        retRes = await planDirection(provider, retInput, setBusy)
      }

      const selOut: Record<string, string> = {}
      out.friendPlans.forEach((fp) => {
        if (fp.options[0]) selOut[fp.friendId] = fp.options[0].id
      })
      const selRet: Record<string, string> = {}
      retRes?.friendPlans.forEach((fp) => {
        if (fp.options[0]) selRet[fp.friendId] = fp.options[0].id
      })
      if (retRes && retInput) reconcileReturn(out, retRes, selOut, selRet, outInput)

      setBusy('Assembling the master plan…')
      const outCombined = await buildCombined(
        provider,
        outInput,
        out.base,
        chosen(out, selOut),
        active,
        out.departApprox,
      )
      const retCombined =
        retRes && retInput
          ? await buildCombined(
              provider,
              retInput,
              retRes.base,
              chosen(retRes, selRet),
              active,
              retRes.departApprox,
            )
          : undefined

      setBundle({ out, ret: retRes, outInput, retInput, friends: active })
      setSel({ out: selOut, ret: selRet })
      setCombined({ out: outCombined, ret: retCombined })
      setTab('outbound')
      setLinkLoaded(false)
      // Re-planning with results already on screen used to recompute in place:
      // the overlay flashes, numbers change somewhere the user isn't looking,
      // and a fast run can finish with no perceptible event at all. Stamp the
      // plan and bring it into view so something visibly happens.
      setComputedAt(new Date())
      requestAnimationFrame(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
      // What this plan cost, split the way Google bills. The daily request cap
      // is not the binding constraint — the per-SKU monthly free thresholds are
      // — so the atmosphere and toll counts matter more than the totals.
      if (import.meta.env.DEV) {
        console.info('[shotgun] plan spend —', provider.summary())
        console.info(`[shotgun] wall clock — ${((performance.now() - startedAt) / 1000).toFixed(1)}s total · ${provider.timingSummary()}`)
      }
      ;(window as unknown as Record<string, unknown>).__shotgunSpend = provider.tally()
      ;(window as unknown as Record<string, unknown>).__shotgunTiming = {
        wallSeconds: (performance.now() - startedAt) / 1000,
        byMethod: provider.timings(),
      }
    } catch (e) {
      const msg = (e as Error).message
      // A spent budget is not an error the user can act on — show the sign.
      if (googleQuotaExhausted() && !googleAuthFailed()) {
        markExhausted()
        setExhausted(exhaustedUntil())
        return
      }
      setError(
        googleAuthFailed() && !msg.includes('glovebox')
          ? `${msg} — Google rejected your API key. Open the glovebox to double-check it.`
          : msg,
      )
    } finally {
      const elapsedMs = performance.now() - startedAt
      if (elapsedMs < MIN_BUSY_MS) await sleep(MIN_BUSY_MS - elapsedMs)
      setBusy(null)
    }
  }

  async function handleSelect(dir: Direction, friendId: string, optionId: string) {
    if (!bundle) return
    const next: Selections = { out: { ...sel.out }, ret: { ...sel.ret } }
    next[dir === 'outbound' ? 'out' : 'ret'][friendId] = optionId

    const dirty = new Set<Direction>([dir])
    if (dir === 'outbound' && bundle.ret && bundle.retInput) {
      const before = JSON.stringify(next.ret)
      reconcileReturn(bundle.out, bundle.ret, next.out, next.ret, bundle.outInput)
      if (before !== JSON.stringify(next.ret)) dirty.add('return')
    }
    setSel(next)

    const seq = ++seqRef.current
    setCombinedBusy(true)
    try {
      const patch: { out?: CombinedPlan; ret?: CombinedPlan } = {}
      if (dirty.has('outbound')) {
        patch.out = await buildCombined(
          provider,
          bundle.outInput,
          bundle.out.base,
          chosen(bundle.out, next.out),
          bundle.friends,
          bundle.out.departApprox,
        )
      }
      if (dirty.has('return') && bundle.ret && bundle.retInput) {
        patch.ret = await buildCombined(
          provider,
          bundle.retInput,
          bundle.ret.base,
          chosen(bundle.ret, next.ret),
          bundle.friends,
          bundle.ret.departApprox,
        )
      }
      if (seq === seqRef.current) setCombined((c) => ({ ...c, ...patch }))
    } catch (e) {
      if (seq === seqRef.current) setError((e as Error).message)
    } finally {
      if (seq === seqRef.current) setCombinedBusy(false)
    }
  }

  return (
    <div className="shell">
      <IconSprite />
      <header className="masthead">
        <h1 className="wordmark">
          SHOT<span>GUN</span>
          <small>everyone rides smarter</small>
        </h1>
        <div className="masthead-side">
          {dev && (
          <div className="skin-switch" role="group" aria-label="Sign finish">
            <button
              type="button"
              className={skin === 'plate' ? 'on' : ''}
              aria-pressed={skin === 'plate'}
              onClick={() => setSkin('plate')}
            >
              PLATE
            </button>
            <button
              type="button"
              className={skin === 'neon' ? 'on' : ''}
              aria-pressed={skin === 'neon'}
              onClick={() => setSkin('neon')}
            >
              NEON
            </button>
          </div>
          )}
          <span className={`provider-chip ${provider.id === 'google' ? 'live' : ''}`}>
            {provider.id === 'google' ? 'LIVE MAPS' : 'DEMO DATA'}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Open settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Icon name="gear" size={19} />
          </button>
        </div>
      </header>

      {linkLoaded && (
        <div className="notice" role="status">
          <Icon name="link" size={17} />
          <span>
            <b>Trip loaded from a link.</b> Review the crew, then hit CALL SHOTGUN to plan it.{' '}
            <button type="button" onClick={() => setLinkLoaded(false)}>
              dismiss
            </button>
          </span>
        </div>
      )}

      {provider.id === 'mock' && (
        <div className="notice">
          <Icon name="warn" size={17} />
          <span>
            <b>Demo mode.</b> Routes and transit times are rough estimates over a small NYC/NJ
            gazetteer.{' '}
            <button type="button" onClick={() => setSettingsOpen(true)}>
              Add a Google Maps key for real routes
            </button>
          </span>
        </div>
      )}

      {/* keyless visitors are already on estimates — quota can't apply to them */}
      {exhausted && apiKey && !forceMock ? (
        <ClosedSign
          until={exhausted}
          onDemoMode={() => {
            setForceMock(true)
            setError(null)
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onRetry={() => {
            clearExhausted()
            resetGoogleQuotaFlag()
            setExhausted(null)
          }}
        />
      ) : (
        <>
      <TripForm
        dev={dev}
        provider={provider}
        origin={origin}
        setOrigin={setOrigin}
        destination={destination}
        setDestination={setDestination}
        eventDate={eventDate}
        setEventDate={setEventDate}
        arriveBy={arriveBy}
        setArriveBy={setArriveBy}
        roundTrip={roundTrip}
        setRoundTrip={setRoundTrip}
        returnDate={returnDate}
        setReturnDate={setReturnDate}
        returnAt={returnAt}
        setReturnAt={setReturnAt}
        friends={friends}
        setFriends={setFriends}
        tripTz={tripTz}
        deviceTz={deviceTimeZone()}
        busy={busy != null}
        error={error}
        onSubmit={() => void plan()}
        onDemo={loadDemo}
      />

      {bundle && combined.out && (
        <div ref={resultsRef}>
        <ResultsView
          bundle={bundle}
          sel={sel}
          combined={combined}
          tab={tab}
          onTab={setTab}
          onSelect={(d, f, o) => void handleSelect(d, f, o)}
          providerId={provider.id}
          combinedBusy={combinedBusy}
          buildTripLink={buildTripLink}
          tripTz={tripTz}
          computedAt={computedAt}
        />
        </div>
      )}
        </>
      )}

      {busy && (
        <div className="loading-overlay">
          <div className="loading-road" />
          <div className="loading-msg">{busy.toUpperCase()}</div>
        </div>
      )}

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        apiKey={apiKey}
        onSaveKey={saveKey}
        settings={settings}
        onSettings={setSettings}
        authFailed={googleAuthFailed()}
        dev={dev}
        onDev={(on) => {
          setDevMode(on)
          setDev(on)
        }}
      />
    </div>
  )
}
