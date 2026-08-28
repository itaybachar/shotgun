import { useEffect, useMemo, useRef, useState } from 'react'
import type { CombinedPlan, CostSettings, Direction, Friend, Place } from './types'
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

/**
 * Keep the return leg consistent with the outbound choice: a friend who drove
 * to a meetup point must be dropped back at their car; anyone else shouldn't
 * default to the "drop at their car" option.
 */
function reconcileReturn(
  out: DirectionResult,
  ret: DirectionResult,
  selOut: Record<string, string>,
  selRet: Record<string, string>,
) {
  for (const fp of out.friendPlans) {
    const outOpt = fp.options.find((o) => o.id === selOut[fp.friendId])
    const retPlan = ret.friendPlans.find((r) => r.friendId === fp.friendId)
    if (!retPlan) continue
    const carOpt = retPlan.options.find((o) => o.kind === 'meet-drive')
    // Came to your place on the way out? Then that's where they (and any car
    // they drove) are, so the ride home starts there too.
    const atDriverOpt = retPlan.options.find((o) => o.kind === 'meet-driver')
    if (outOpt?.kind === 'meet-driver' && atDriverOpt) {
      selRet[fp.friendId] = atDriverOpt.id
    } else if (outOpt?.kind === 'meet-drive' && carOpt) {
      selRet[fp.friendId] = carOpt.id
    } else if (carOpt && selRet[fp.friendId] === carOpt.id) {
      const alt = retPlan.options.find((o) => o.kind !== 'meet-drive')
      if (alt) selRet[fp.friendId] = alt.id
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

      const carParkPoints: Record<string, Place> = {}
      for (const fp of out.friendPlans) {
        const o = fp.options.find((x) => x.kind === 'meet-drive')
        if (o?.meetingPoint) carParkPoints[fp.friendId] = o.meetingPoint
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
          carParkPoints,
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
      if (retRes) reconcileReturn(out, retRes, selOut, selRet)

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
    if (dir === 'outbound' && bundle.ret) {
      const before = JSON.stringify(next.ret)
      reconcileReturn(bundle.out, bundle.ret, next.out, next.ret)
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
