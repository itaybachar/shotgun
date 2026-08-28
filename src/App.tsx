import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  CombinedPlan,
  CostSettings,
  Direction,
  Friend,
  Place,
  RiderOutcome,
} from './types'
import type { RoutingProvider } from './providers/RoutingProvider'
import {
  GoogleProvider,
  googleAuthFailed,
  googleQuotaExhausted,
  resetGoogleQuotaFlag,
} from './providers/google'
import { clearExhausted, exhaustedUntil, markExhausted } from './quota'
import ClosedSign from './components/ClosedSign'
import { MockProvider } from './providers/mock'
import {
  buildCombined,
  outcomeOf,
  planDirection,
  type DirectionInput,
  type DirectionResult,
} from './engine/optimizer'
import { addMinutes, deviceTimeZone, todayStr, zonedDateTime } from './engine/schedule'
import type { PlanBundle, Selections } from './planBundle'
import { tripFromHash, tripLink } from './engine/shareLink'
import type { DemoTrip } from './demo'
import TripForm from './components/TripForm'
import ResultsView from './components/ResultsView'
import SettingsDialog from './components/SettingsDialog'
import { makeFriend } from './components/FriendEditor'
import Icon, { IconSprite } from './components/Icons'
import { loadSkin, saveSkin, type Skin } from './skin'

const KEY_STORAGE = 'shotgun.gmaps-key'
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

/**
 * Re-gate the ride home against the outbound choice actually selected. Options
 * that can't physically happen keep their place in the list but are marked
 * blocked (with the reason) rather than silently vanishing — and they unblock
 * the moment the outbound pick changes. Pure client-side: no re-planning.
 */
function reconcileReturn(
  out: DirectionResult,
  ret: DirectionResult,
  selOut: Record<string, string>,
  selRet: Record<string, string>,
  outInput: DirectionInput,
  retInput: DirectionInput,
) {
  for (const fp of out.friendPlans) {
    const outOpt = fp.options.find((o) => o.id === selOut[fp.friendId])
    const retPlan = ret.friendPlans.find((r) => r.friendId === fp.friendId)
    if (!retPlan || !outOpt) continue
    const oc = outcomeOf(outOpt, outInput)
    const name = outInput.friends.find((f) => f.id === fp.friendId)?.name ?? 'They'

    for (const o of retPlan.options) {
      let blocked: string | undefined
      if (o.kind === 'meet-drive') {
        // "drop at their car" needs a car to have been left somewhere
        if (!oc.carAt) {
          blocked = `${name} has no car parked out here — you collected them ${
            outOpt.kind === 'direct' ? 'at their door' : 'without their car'
          }.`
        } else if (!sameSpot(oc.carAt, o.meetingPoint)) {
          blocked = `${name}'s car is at ${oc.carAt.name}, not here.`
        }
      } else if (o.kind === 'meet-driver' && o.riderMode === 'driving') {
        if (!sameSpot(oc.carAt, retInput.driverTo)) {
          blocked = `${name}'s car isn't at your place — they'd have no way on from there.`
        }
      } else if (o.kind === 'own-car' && !sameSpot(oc.carAt, retInput.driverFrom)) {
        blocked = `${name} didn't bring their own car.`
      }
      o.blockedReason = blocked
    }

    // Prefer the arrangement the outbound choice implies, then anything legal.
    const legal = retPlan.options.filter((o) => !o.blockedReason)
    const carOpt = legal.find((o) => o.kind === 'meet-drive')
    const atDriverOpt = legal.find((o) => o.kind === 'meet-driver')
    const ownCarOpt = legal.find((o) => o.kind === 'own-car')
    const preferred =
      outOpt.kind === 'own-car'
        ? ownCarOpt
        : outOpt.kind === 'meet-driver'
          ? atDriverOpt
          : outOpt.kind === 'meet-drive'
            ? carOpt
            : undefined

    const current = retPlan.options.find((o) => o.id === selRet[fp.friendId])
    if (preferred) selRet[fp.friendId] = preferred.id
    else if (!current || current.blockedReason) {
      if (legal[0]) selRet[fp.friendId] = legal[0].id
    }
  }
}

export default function App() {
  const [apiKey] = useState(() => {
    try {
      return localStorage.getItem(KEY_STORAGE) ?? ''
    } catch {
      return ''
    }
  })
  // Set when the day's Google budget is spent; the user can opt into estimates.
  const [exhausted, setExhausted] = useState<Date | null>(exhaustedUntil)
  const [forceMock, setForceMock] = useState(false)

  const provider = useMemo<RoutingProvider>(
    () => (apiKey && !forceMock ? new GoogleProvider(apiKey) : new MockProvider()),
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
        const tz = await provider.timeZoneAt(destination.location, new Date())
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
    setReturnDate('')
    setFriends(
      trip.friends.map((f) => ({ ...makeFriend(f.name), place: f.place, modes: { ...f.modes } })),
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
        tz = await provider.timeZoneAt(destination.location, new Date())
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
    try {
      await provider.ready()
      const outInput: DirectionInput = {
        direction: 'outbound',
        driverFrom: origin,
        driverTo: destination,
        arriveBy: arrive,
        friends: active,
        settings,
        roundTrip,
      }
      const out = await planDirection(provider, outInput, setBusy)

      // Return options are gated on what the *recommended* outbound option
      // leaves behind; reconcileReturn re-gates client-side if you change it.
      const outcomes: Record<string, RiderOutcome> = {}
      for (const fp of out.friendPlans) {
        if (fp.options[0]) outcomes[fp.friendId] = outcomeOf(fp.options[0], outInput)
      }

      let retRes: DirectionResult | undefined
      let retInput: DirectionInput | undefined
      if (roundTrip && returnDepart) {
        retInput = {
          direction: 'return',
          driverFrom: destination,
          driverTo: origin,
          departAt: returnDepart,
          friends: active,
          settings,
          roundTrip,
          outcomes,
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
      if (retRes && retInput) reconcileReturn(out, retRes, selOut, selRet, outInput, retInput)

      setBusy('Assembling the master plan…')
      const outCombined = await buildCombined(provider, outInput, out.base, chosen(out, selOut), active)
      const retCombined =
        retRes && retInput
          ? await buildCombined(provider, retInput, retRes.base, chosen(retRes, selRet), active)
          : undefined

      setBundle({ out, ret: retRes, outInput, retInput, friends: active })
      setSel({ out: selOut, ret: selRet })
      setCombined({ out: outCombined, ret: retCombined })
      setTab('outbound')
      setLinkLoaded(false)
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
      reconcileReturn(
        bundle.out,
        bundle.ret,
        next.out,
        next.ret,
        bundle.outInput,
        bundle.retInput,
      )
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
        )
      }
      if (dirty.has('return') && bundle.ret && bundle.retInput) {
        patch.ret = await buildCombined(
          provider,
          bundle.retInput,
          bundle.ret.base,
          chosen(bundle.ret, next.ret),
          bundle.friends,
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
        />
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
      />
    </div>
  )
}
