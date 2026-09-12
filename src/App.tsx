import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { CombinedPlan, CostSettings, Direction, Place } from './types'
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
import { deviceTimeZone, todayStr } from './engine/schedule'
import { combinedFor, nextSelections, planBestDriver, runPlan, tripTimes, type DriverAnswer } from './planTrip'
import { COSTS_STORAGE, loadSettings } from './settings'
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
  // "Figure it out for us": who drives is left to the plan, and re-decided every
  // time it runs. Picking a person by hand turns it off and pins them.
  const [autoDriver, setAutoDriver] = useState(false)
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
  const [startAttempt, setStartAttempt] = useState(0)

  /**
   * "Invite the crew": the trip and your own card become a carpool, and you're
   * taken to its page to share the link. You drive if you ticked "I can
   * drive"; otherwise the choice waits until someone who can has joined.
   */
  async function startCarpool(title: string, turnstile: string) {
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
    const r = await createCarpool(trip, [toStored(me)], me.canDrive ? 0 : undefined, turnstile)
    setStarting(false)
    if (!r.ok) {
      setError(r.error)
      setStartAttempt((n) => n + 1)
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
  /** Shotgun's answer to who should drive, when it was asked. */
  const [answer, setAnswer] = useState<DriverAnswer | null>(null)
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
    // "Figure it out for us" only means something with more than one candidate.
    // With one, that's the driver and there's nothing to weigh.
    const auto = autoDriver && people.filter((p) => p.canDrive && p.start).length > 1
    const driver = people.find((p) => p.id === driverId && p.canDrive)
    if (!auto && !driver) {
      setError("Pick who's driving — tick “can drive” on whoever has a car.")
      return
    }
    const you = !auto && driver?.id === people[0].id
    // Riding rather than driving, you're written about like any rider — and
    // "You cabs over to Sloop Tavern" is what a rider called "You" gets.
    const myName = people[0].name.trim()
    if (!you && people[0].start && (!myName || /^(you|me)$/i.test(myName))) {
      setError(
        auto
          ? "Add your name — Shotgun may put you in someone else's car, so the plan needs something to call you."
          : `Add your name — you're riding with ${driver?.name || 'the driver'}, so the plan needs something to call you.`,
      )
      return
    }
    const going = people.filter((p) => p.start)
    const { origin, friends, seats } = planInput(people, driver?.id ?? '')
    const active = friends.filter((f) => f.place)
    if (auto) {
      if (going.length < 2) {
        setError('Add at least one more person with a starting point.')
        return
      }
    } else {
      if (!origin) {
        setError(you ? "Add where you're leaving from." : `Add where ${driver?.name || 'the driver'} is leaving from.`)
        return
      }
      if (!active.length) {
        setError('Add at least one more person with a starting point.')
        return
      }
    }
    // The plan talks to the driver as "you" only when that's who is reading it.
    // Left to Shotgun, that's decided with the driver.
    const driverName = you ? undefined : driver?.name.trim() || 'Your driver'
    // Everyone but whoever ends up driving: what this plan costs the budget.
    const riderCount = auto ? going.length - 1 : active.length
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

    const times = tripTimes({ eventDate, arriveBy, roundTrip, returnDate, returnAt }, tz)
    if (!times.ok) {
      setError(times.error)
      return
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
      const spends = provider.id === 'google' && !usingOwnKey()
      // Did this press actually take a share? A re-plan of the same trip is
      // answered from the session cache and pays nothing.
      let paid = false
      if (spends) {
        const tripKey = JSON.stringify([
          auto ? 'auto' : driverId,
          destination.location,
          eventDate,
          arriveBy,
          roundTrip && [returnDate, returnAt],
          going.map((p) => [p.id, p.start?.location, p.canDrive, p.seats, p.modes]),
        ])
        if (tripKey !== claimedTripRef.current) {
          const claim = await claimPlan(riderCount)
          if (claim && !claim.ok) {
            markExhausted(claim.resetAt, claim.scope)
            setExhausted(currentClosure())
            return
          }
          if (claim) claimedTripRef.current = tripKey
          paid = true
        }
      }
      // Deciding who drives can want a second full plan, when the screen can't
      // separate the top two. That's a second share of the budget — asked for
      // only when it's needed, and only when this press is paying at all.
      const spendMore =
        spends && paid
          ? async () => {
              const claim = await claimPlan(riderCount)
              return !claim || claim.ok
            }
          : undefined
      const decided = auto
        ? await planBestDriver(
            provider,
            {
              people,
              destination,
              arrive: times.arrive,
              returnDepart: times.returnDepart,
              settings,
              meId: people[0].id,
            },
            setBusy,
            spendMore,
          )
        : null
      const planned =
        decided?.planned ??
        (await runPlan(
          provider,
          {
            origin: origin as Place,
            destination,
            riders: active,
            arrive: times.arrive,
            returnDepart: times.returnDepart,
            settings,
            seats,
            ...(driverName ? { driverName } : {}),
          },
          setBusy,
        ))
      const { out, ret: retRes, outInput, retInput, selOut, selRet, outCombined, retCombined } = planned
      // Shotgun's choice becomes the trip's driver, so everything downstream —
      // the voice, the tickets, the map — is about a person again.
      if (decided) setDriverId(decided.answer.driverId)
      setAnswer(decided?.answer ?? null)

      setBundle({ out, ret: retRes, outInput, retInput, friends: outInput.friends })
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
    const { sel: next, dirty } = nextSelections(bundle, sel, dir, friendId, optionId)
    setSel(next)

    const seq = ++seqRef.current
    setCombinedBusy(true)
    try {
      const patch = await combinedFor(provider, bundle, next, dirty)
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
        autoDriver={autoDriver}
        setAutoDriver={setAutoDriver}
        tripTz={tripTz}
        deviceTz={deviceTimeZone()}
        busy={busy != null}
        error={error}
        onSubmit={() => void plan()}
        onStartCarpool={CARPOOLS_ON ? (title, turnstile) => void startCarpool(title, turnstile) : undefined}
        starting={starting}
        startAttempt={startAttempt}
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
          answer={answer}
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
