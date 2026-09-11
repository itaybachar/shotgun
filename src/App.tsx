import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CombinedPlan,
  CostSettings,
  Direction,
  Place,
  TravelOption,
} from './types'
import { makePerson, peopleFromTrip, planInput, toStored, toStoredPlace, type Person } from './people'
import { carpoolIdFromPath, createCarpool, saveKeys, type CarpoolTrip } from './carpool'
import {
  GoogleProvider,
  googleAuthFailed,
  googleQuotaExhausted,
  resetGoogleQuotaFlag,
} from './providers/google'
import { clearExhausted, currentClosure, markExhausted, type Closure } from './quota'
import { claimPlan } from './api'
import { countingProvider, type CountingProvider } from './providers/counting'
import { resolveTripTimeZone } from './engine/timezone'
import ClosedSign from './components/ClosedSign'
import { MockProvider } from './providers/mock'
import {
  buildCombined,
  planDirection,
  type DirectionInput,
  type DirectionResult,
} from './engine/optimizer'
import { reconcileReturn } from './engine/returnLeg'
import { addMinutes, deviceTimeZone, todayStr, zonedDateTime } from './engine/schedule'
import type { PlanBundle, Selections } from './planBundle'
import { readTripHash, tripLink } from './engine/shareLink'
import { readStubHash } from './engine/stubLink'
import StubPage from './components/StubPage'
import ErrorBoundary from './components/ErrorBoundary'
import SiteFooter from './components/SiteFooter'
import type { DemoTrip } from './demo'
import TripForm from './components/TripForm'
import ResultsView from './components/ResultsView'
import SettingsDialog from './components/SettingsDialog'
import Icon, { IconSprite } from './components/Icons'
import { loadSkin, saveSkin, type Skin } from './skin'
import { devMode, resolveApiKey, setDevMode, usingOwnKey } from './devMode'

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

/**
 * A rider's link short-circuits the whole app: everything they need came out of
 * the URL, so there is no provider to build, no key to want and no plan to run.
 * Read before any state or effects so none of that machinery even mounts.
 */
const SHARED_STUB = readStubHash()

// Carpools are dark in production until they launch. Spelled out here rather
// than imported so the build drops the whole page when they're off.
const CARPOOLS_ON = import.meta.env.DEV || import.meta.env.VITE_CARPOOLS === '1'
const CarpoolPage = CARPOOLS_ON ? lazy(() => import('./components/CarpoolPage')) : null
const CARPOOL_ID = CARPOOLS_ON ? carpoolIdFromPath(window.location.pathname) : null

export default function App() {
  if (SHARED_STUB.kind !== 'none') {
    return <StubPage data={SHARED_STUB.kind === 'ok' ? SHARED_STUB.data : null} />
  }
  if (CarpoolPage && CARPOOL_ID) {
    return (
      <Suspense fallback={null}>
        <CarpoolPage id={CARPOOL_ID} />
      </Suspense>
    )
  }
  return <Planner />
}

function Planner() {
  // A pasted key wins over the one baked into the build, so a developer spends
  // their own quota rather than the deployment's.
  const [apiKey] = useState(resolveApiKey)
  const [dev, setDev] = useState(devMode)
  // Set when the day's or the month's budget is spent; the user can opt into estimates.
  const [exhausted, setExhausted] = useState<Closure | null>(currentClosure)
  const [forceMock, setForceMock] = useState(false)

  // Wrapped in the call counter always — it costs nothing and it is the only
  // way to tell whether a change to the engine spent more or less, without
  // spending live calls to find out.
  const provider = useMemo<CountingProvider>(
    () => countingProvider(apiKey && !forceMock ? new GoogleProvider(apiKey) : new MockProvider()),
    [apiKey, forceMock],
  )

  const [settings, setSettingsState] = useState<CostSettings>(loadSettings)
  // Everyone coming, you first. Who drives is a choice, not "whoever filled in
  // the first box" — see people.ts.
  const [people, setPeopleState] = useState<Person[]>(() => [makePerson(''), makePerson('Friend 1')])
  const [driverId, setDriverId] = useState(() => people[0].id)
  const [destination, setDestination] = useState<Place | null>(null)
  const [eventDate, setEventDate] = useState(todayStr())
  const [arriveBy, setArriveBy] = useState('19:00')
  const [roundTrip, setRoundTrip] = useState(true)
  /** Empty string = same day as the event. */
  const [returnDate, setReturnDate] = useState('')
  const [returnAt, setReturnAt] = useState('23:00')

  /** People changed: keep the driver if they still can, else hand the wheel to whoever can. */
  function setPeople(next: Person[]) {
    setPeopleState(next)
    setDriverId((id) =>
      next.some((p) => p.id === id && p.canDrive) ? id : (next.find((p) => p.canDrive) ?? next[0]).id,
    )
  }

  const [starting, setStarting] = useState(false)

  /**
   * "Invite the crew": the trip and your own card become a carpool, and you're
   * taken to its page to share the link. You drive if you ticked "I can
   * drive"; otherwise the choice waits until someone who can has joined.
   */
  async function startCarpool(title: string) {
    const me = people[0]
    if (!destination) {
      setError("Pick where everyone's headed.")
      return
    }
    if (!me.name.trim()) {
      setError('Add your name — the crew should know whose carpool it is.')
      return
    }
    const trip: CarpoolTrip = {
      organizerName: me.name.trim(),
      destination: toStoredPlace(destination, Date.now()),
      eventDate,
      arriveBy,
      roundTrip,
      returnDate,
      returnAt,
      ...(title.trim() ? { title: title.trim() } : {}),
    }
    setStarting(true)
    setError(null)
    const r = await createCarpool(trip, [toStored(me)], me.canDrive ? 0 : undefined)
    setStarting(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    saveKeys(r.value.id, { admin: r.value.adminToken, me: r.value.carpool.people[0]?.id, tokens: {} })
    window.location.assign(`/carpool/${r.value.id}`)
  }

  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bundle, setBundle] = useState<PlanBundle | null>(null)
  const [sel, setSel] = useState<Selections>({ out: {}, ret: {} })
  const [combined, setCombined] = useState<{ out?: CombinedPlan; ret?: CombinedPlan }>({})
  const [tab, setTab] = useState<Direction>('outbound')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [combinedBusy, setCombinedBusy] = useState(false)
  const [linkLoaded, setLinkLoaded] = useState(false)
  const [linkDamaged, setLinkDamaged] = useState(false)
  const [computedAt, setComputedAt] = useState<Date | null>(null)
  /** The last trip this session drew from the shared budget. A re-plan of the
   *  same trip is answered from the session cache, so it spends nothing. */
  const claimedTripRef = useRef<string | null>(null)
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
    const link = readTripHash()
    if (link.kind === 'damaged') setLinkDamaged(true)
    if (link.kind !== 'ok') return
    const snap = link.trip
    setPeopleState(snap.people)
    setDriverId(snap.driverId)
    setDestination(snap.destination)
    setEventDate(snap.eventDate)
    setArriveBy(snap.arriveBy)
    setRoundTrip(snap.roundTrip)
    setReturnDate(snap.returnDate)
    setReturnAt(snap.returnAt)
    setLinkLoaded(true)
  }, [])

  function buildTripLink(): string {
    if (!destination) return ''
    return tripLink({
      v: 2,
      people,
      driverId,
      destination,
      eventDate,
      arriveBy,
      roundTrip,
      returnDate,
      returnAt,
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
    const cast = peopleFromTrip(trip.origin, trip.friends)
    setPeopleState(cast.people)
    setDriverId(cast.driverId)
    setDestination(trip.destination)
    setEventDate(trip.eventDate ?? todayStr())
    setArriveBy(trip.arriveBy)
    setReturnAt(trip.returnAt)
    setReturnDate(trip.returnDate ?? '')
    setRoundTrip(trip.roundTrip ?? true)
    // Scenario overrides are applied for the run but never written to storage —
    // clicking a preset shouldn't quietly rewrite the user's own settings.
    setSettingsState(trip.settings ? { ...loadSettings(), ...trip.settings } : loadSettings())
    setError(null)
  }

  async function plan() {
    if (!destination) {
      setError("Pick where everyone's headed.")
      return
    }
    const driver = people.find((p) => p.id === driverId && p.canDrive)
    if (!driver) {
      setError("Pick who's driving — tick “can drive” on whoever has a car.")
      return
    }
    const you = driver.id === people[0].id
    // Riding rather than driving, you're written about like any rider — and
    // "You cabs over to Sloop Tavern" is what a rider called "You" gets.
    const myName = people[0].name.trim()
    if (!you && people[0].start && (!myName || /^(you|me)$/i.test(myName))) {
      setError(`Add your name — you're riding with ${driver.name || 'the driver'}, so the plan needs something to call you.`)
      return
    }
    const { origin, friends } = planInput(people, driver.id)
    if (!origin) {
      setError(you ? "Add where you're leaving from." : `Add where ${driver.name || 'the driver'} is leaving from.`)
      return
    }
    const active = friends.filter((f) => f.place)
    if (!active.length) {
      setError('Add at least one more person with a starting point.')
      return
    }
    // The plan talks to the driver as "you" only when that's who is reading it.
    const driverName = you ? undefined : driver.name.trim() || 'Your driver'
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
      // The deployment's key draws on one shared budget; ask for a share before
      // spending anything. Demo data costs nothing and a pasted key is the
      // developer's own quota, so neither asks.
      if (provider.id === 'google' && !usingOwnKey()) {
        const tripKey = JSON.stringify([
          origin.location,
          destination.location,
          eventDate,
          arriveBy,
          roundTrip && [returnDate, returnAt],
          active.map((f) => [f.place?.location, f.modes]),
        ])
        if (tripKey !== claimedTripRef.current) {
          const claim = await claimPlan()
          if (claim && !claim.ok) {
            markExhausted(claim.resetAt, claim.scope)
            setExhausted(currentClosure())
            return
          }
          if (claim) claimedTripRef.current = tripKey
        }
      }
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
        ...(driverName ? { driverName } : {}),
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
          ...(driverName ? { driverName } : {}),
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
        setExhausted(currentClosure())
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
          {import.meta.env.DEV && dev && (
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

      {linkDamaged && (
        <div className="notice" role="status">
          <Icon name="warn" size={17} />
          <span>
            <b>That trip link is incomplete, so nothing was loaded.</b> Part of it got lost on
            the way here — ask whoever sent it to send it again.{' '}
            <button type="button" onClick={() => setLinkDamaged(false)}>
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
            {/* A deployed build has no key field to send anyone to. */}
            {import.meta.env.DEV && (
              <button type="button" onClick={() => setSettingsOpen(true)}>
                Add a Google Maps key for real routes
              </button>
            )}
          </span>
        </div>
      )}

      {/* keyless visitors are already on estimates — quota can't apply to them */}
      {exhausted && apiKey && !forceMock ? (
        <ClosedSign
          until={exhausted.until}
          scope={exhausted.scope}
          onDemoMode={() => {
            setForceMock(true)
            setError(null)
          }}
          onOpenSettings={import.meta.env.DEV ? () => setSettingsOpen(true) : undefined}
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
        people={people}
        setPeople={setPeople}
        driverId={driverId}
        setDriverId={setDriverId}
        tripTz={tripTz}
        deviceTz={deviceTimeZone()}
        busy={busy != null}
        error={error}
        onSubmit={() => void plan()}
        onStartCarpool={CARPOOLS_ON ? (title) => void startCarpool(title) : undefined}
        starting={starting}
        onDemo={loadDemo}
      />

      {bundle && combined.out && (
        <div ref={resultsRef}>
        {/* Keyed on the plan, so planning again gets a fresh attempt at drawing it. */}
        <ErrorBoundary
          key={computedAt?.getTime()}
          fallback={() => (
            <div className="error-strip" role="alert">
              Couldn't draw this plan. Your trip is still in the form above — plan it again.
            </div>
          )}
        >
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
        </ErrorBoundary>
        </div>
      )}
        </>
      )}

      <SiteFooter />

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
