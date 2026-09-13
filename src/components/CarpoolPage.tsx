import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GoogleProvider } from '../providers/google'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import type { PlaceRef, RoutingProvider } from '../providers/RoutingProvider'
import { resolveApiKey } from '../devMode'
import { loadSkin } from '../skin'
import type { Place } from '../types'
import { fromStored, fromStoredPlace, makePerson, toStored, toStoredPlace, type Person, type StoredPerson } from '../people'
import { tripTimes } from '../planTrip'
import { deviceTimeZone } from '../engine/schedule'
import {
  carpoolUrl,
  getCarpool,
  joinCarpool,
  keysFor,
  loadMe,
  placeKey as labelKey,
  removePerson,
  saveKeys,
  saveMe,
  savePerson,
  saveTrip,
  tokenFor,
  type CarpoolKeys,
  type CarpoolTrip,
  type CarpoolView,
  type Relay,
  type RelayMessage,
} from '../carpool'
import CarpoolPlan from './CarpoolPlan'
import Icon, { IconSprite } from './Icons'
import PersonCard from './PersonCard'
import { DriverPick, MAX_PEOPLE, cardColor } from './PeopleEditor'
import ShareButton from './ShareButton'
import GoogleMapsCredit from './GoogleMapsCredit'
import SiteFooter from './SiteFooter'
import WhereWhen, { useTripTimeZone } from './WhereWhen'

type Load =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'failed'; error: string }
  | { kind: 'ok'; carpool: CarpoolView }

/** The organizer's edit of where & when, while it's open. */
interface TripDraft {
  destination: Place | null
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
  title: string
}

function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * A carpool, as anyone holding its link sees it. Opening the link joins
 * nobody: it shows who's in, and "Join this carpool" is an explicit step.
 * Each browser edits only the cards it holds a token for — its own, or all of
 * them for whoever started the carpool.
 */
export default function CarpoolPage({ id }: { id: string }) {
  const provider = useMemo<RoutingProvider>(() => {
    const key = resolveApiKey()
    return countingProvider(key ? new GoogleProvider(key) : new MockProvider())
  }, [])
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [keys, setKeysState] = useState<CarpoolKeys>(() => keysFor(id))
  const [names, setNames] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<Person | null>(null)
  const [tripDraft, setTripDraft] = useState<TripDraft | null>(null)
  const draftTz = useTripTimeZone(tripDraft?.destination ?? null, provider)
  const [joining, setJoining] = useState<Person | null>(null)
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setKeys = (next: CarpoolKeys) => {
    setKeysState(next)
    saveKeys(id, next)
  }

  const refresh = useCallback(async () => {
    const r = await getCarpool(id)
    if (r.ok) setLoad({ kind: 'ok', carpool: r.value })
    else if (r.status === 404) setLoad({ kind: 'missing' })
    // A blip while the carpool is already on screen isn't worth replacing it for.
    else setLoad((l) => (l.kind === 'ok' ? l : { kind: 'failed', error: r.error }))
  }, [id])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const carpool = load.kind === 'ok' ? load.carpool : null
  const found = carpool !== null

  // The same socket carries options between pages for voting (see
  // CarpoolPlan): a stable channel onto whichever connection is current.
  const socketRef = useRef<WebSocket | null>(null)
  const relayListeners = useRef(new Set<(msg: RelayMessage) => void>())
  const relay = useMemo<Relay>(
    () => ({
      send: (msg) => {
        const socket = socketRef.current
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg))
      },
      listen: (fn) => {
        relayListeners.current.add(fn)
        return () => void relayListeners.current.delete(fn)
      },
    }),
    [],
  )

  // Live: the carpool's Durable Object sends the whole carpool whenever anyone
  // changes it. A dropped connection comes back with a growing pause, and
  // fetches once on return in case something changed in between.
  useEffect(() => {
    if (!found) return
    let socket: WebSocket | null = null
    let retries = 0
    let retryTimer: number | undefined
    let pingTimer: number | undefined
    let stopped = false
    const connect = () => {
      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
      socket = new WebSocket(`${scheme}://${window.location.host}/api/carpools/${id}/ws`)
      socketRef.current = socket
      socket.onopen = () => {
        if (retries > 0) void refresh()
        retries = 0
        // Idle connections get dropped along the way; the object answers this without waking.
        pingTimer = window.setInterval(() => socket?.readyState === WebSocket.OPEN && socket.send('ping'), 40_000)
      }
      socket.onmessage = (e) => {
        if (typeof e.data !== 'string' || e.data === 'pong') return
        try {
          const msg = JSON.parse(e.data) as { type?: string; carpool?: CarpoolView }
          if (msg.type === 'options' || msg.type === 'want-options') {
            for (const fn of relayListeners.current) fn(msg as RelayMessage)
            return
          }
          const next = msg.carpool
          if (msg.type !== 'carpool' || !next) return
          // Never step backwards: a slow message mustn't undo a newer answer.
          setLoad((l) => (l.kind === 'ok' && l.carpool.version > next.version ? l : { kind: 'ok', carpool: next }))
        } catch {
          // not ours to read
        }
      }
      socket.onclose = () => {
        window.clearInterval(pingTimer)
        if (socketRef.current === socket) socketRef.current = null
        if (stopped) return
        retries++
        retryTimer = window.setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(retries, 5)))
      }
    }
    connect()
    return () => {
      stopped = true
      window.clearTimeout(retryTimer)
      window.clearInterval(pingTimer)
      socket?.close()
    }
  }, [id, found, refresh])

  // The carpool keeps place IDs and coordinates, never names, so names are
  // looked up again each visit: the destination's own name, and people's
  // starts by their cheaper short address.
  useEffect(() => {
    if (!carpool) return
    const wanted: [PlaceRef, 'name' | 'address'][] = [[carpool.trip.destination, 'name']]
    for (const p of carpool.people) if (p.start) wanted.push([p.start, 'address'])
    for (const [place, detail] of wanted) {
      void provider.placeLabel(place, detail).then((label) =>
        setNames((n) => (n[labelKey(place)] === label ? n : { ...n, [labelKey(place)]: label })),
      )
    }
  }, [carpool, provider])

  useEffect(() => {
    if (carpool) document.title = `${carpool.trip.title ?? `${carpool.trip.organizerName}'s carpool`} · Shotgun`
  }, [carpool])

  // The planner sets the sign's finish; this page is reached without it.
  useEffect(() => {
    document.documentElement.dataset.skin = loadSkin()
  }, [])

  const personOf = (sp: StoredPerson) => fromStored(sp, sp.start ? names[labelKey(sp.start)] : undefined)

  async function act(run: () => Promise<{ ok: true; value: CarpoolView } | { ok: false; error: string }>) {
    setBusy(true)
    setError(null)
    const r = await run()
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      return false
    }
    setLoad({ kind: 'ok', carpool: r.value })
    return true
  }

  async function saveEdit() {
    if (!editing) return
    const token = tokenFor(keys, editing.id)
    if (!token) return
    if (await act(() => savePerson(id, toStored(editing), token))) setEditing(null)
  }

  async function leave(personId: string) {
    const token = tokenFor(keys, personId)
    if (!token) return
    if (!(await act(() => removePerson(id, personId, token)))) return
    setEditing(null)
    if (personId === keys.me) {
      const tokens = { ...keys.tokens }
      delete tokens[personId]
      setKeys({ ...keys, me: undefined, tokens })
    }
  }

  function startJoin() {
    const me = loadMe()
    const person = makePerson(me?.name ?? '', me ? { canDrive: me.canDrive, seats: me.seats, modes: me.modes } : {})
    if (me?.loadMin != null) person.loadMin = me.loadMin
    if (me?.start) {
      const start = me.start
      person.start = { name: 'your usual start', location: { lat: start.lat, lng: start.lng }, placeId: start.placeId }
      person.startFetchedAt = start.fetchedAt
      // The remembered start is an ID and coordinates; its name is looked up again.
      void provider.placeLabel(start, 'address').then((label) =>
        setJoining((j) => (j?.start?.location.lat === start.lat ? { ...j, start: { ...j.start, name: label } } : j)),
      )
    }
    setJoining(person)
    setError(null)
  }

  async function submitJoin() {
    if (!joining) return
    if (!joining.name.trim()) {
      setError('Add your name so the crew knows who joined.')
      return
    }
    setBusy(true)
    setError(null)
    const stored = toStored(joining)
    const r = await joinCarpool(id, stored)
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    setKeys({ ...keys, me: r.value.personId, tokens: { ...keys.tokens, [r.value.personId]: r.value.editToken } })
    const { id: _, ...rest } = stored
    saveMe(remember ? rest : null)
    setJoining(null)
    setLoad({ kind: 'ok', carpool: r.value.carpool })
  }

  /** Where & when, edited in place: same link, same people, and the plan goes stale like any change. */
  const editTrip = () => {
    if (!carpool) return
    const t = carpool.trip
    setTripDraft({
      destination: fromStoredPlace(t.destination, 'the destination', names[labelKey(t.destination)]),
      eventDate: t.eventDate,
      arriveBy: t.arriveBy,
      roundTrip: t.roundTrip,
      returnDate: t.returnDate,
      returnAt: t.returnAt,
      title: t.title ?? '',
    })
  }

  async function saveTripDraft() {
    if (!carpool || !tripDraft || !keys.admin) return
    const d = tripDraft
    if (!d.destination) {
      setError("Pick where everyone's headed.")
      return
    }
    const times = tripTimes(d, draftTz)
    if (!times.ok) {
      setError(times.error)
      return
    }
    // An unchanged destination keeps its coordinates' age; a new one starts its 30 days now.
    const was = carpool.trip.destination
    const same = d.destination.placeId
      ? d.destination.placeId === was.placeId
      : d.destination.location.lat === was.lat && d.destination.location.lng === was.lng
    const trip: CarpoolTrip = {
      organizerName: carpool.trip.organizerName,
      destination: same ? was : toStoredPlace(d.destination, Date.now()),
      eventDate: d.eventDate,
      arriveBy: d.arriveBy,
      roundTrip: d.roundTrip,
      returnDate: d.returnDate,
      returnAt: d.returnAt,
      ...(d.title.trim() ? { title: d.title.trim() } : {}),
      ...(carpool.trip.autoDriver ? { autoDriver: true } : {}),
    }
    if (await act(() => saveTrip(id, trip, carpool.driverId, keys.admin as string))) setTripDraft(null)
  }

  const chooseDriver = (driverId: string) =>
    carpool && keys.admin
      ? void act(() =>
          saveTrip(id, { ...carpool.trip, autoDriver: undefined }, driverId, keys.admin as string),
        )
      : undefined

  // Handing the question to Shotgun un-names whoever was down to drive: the
  // plan decides, and until it runs the carpool genuinely has no driver.
  const chooseAuto = () =>
    carpool && keys.admin
      ? void act(() => saveTrip(id, { ...carpool.trip, autoDriver: true }, undefined, keys.admin as string))
      : undefined

  const destinationName = carpool ? (names[labelKey(carpool.trip.destination)] ?? 'the destination') : ''
  const driver = carpool?.people.find((p) => p.id === carpool.driverId)

  return (
    <div className="shell">
      <IconSprite />
      <header className="masthead">
        <a href="/" className="wordmark-link" aria-label="Shotgun — plan a trip">
          <h1 className="wordmark">
            SHOT<span>GUN</span>
            <small>everyone rides smarter</small>
          </h1>
        </a>
      </header>

      {load.kind === 'loading' && <p className="carpool-wait">Finding the carpool…</p>}

      {load.kind === 'missing' && (
        <div className="notice" role="status">
          <Icon name="warn" size={17} />
          <span>
            <b>There's no carpool at this link.</b> It may have ended, or the link lost a few characters
            on the way — ask whoever sent it. <a href="/">Plan a trip of your own</a>
          </span>
        </div>
      )}

      {load.kind === 'failed' && <div className="error-strip">{load.error}</div>}

      {carpool && (
        <>
          <section className="section carpool-head">
            <p className="carpool-kicker">
              {carpool.trip.organizerName} started a carpool{carpool.trip.title ? ':' : ''}
            </p>
            {carpool.trip.title && <h2 className="carpool-title">{carpool.trip.title}</h2>}
            <p className="carpool-meta">
              <Icon name="flag" size={15} />
              <span>
                <b>{destinationName}</b> · {dayLabel(carpool.trip.eventDate)} · arrive by{' '}
                {clock(carpool.trip.arriveBy)}
                {carpool.trip.roundTrip
                  ? ` · home at ${clock(carpool.trip.returnAt)}${
                      carpool.trip.returnDate && carpool.trip.returnDate !== carpool.trip.eventDate
                        ? ` on ${dayLabel(carpool.trip.returnDate)}`
                        : ''
                    }`
                  : ' · one way'}
              </span>
            </p>
            {keys.admin && !tripDraft && (
              <button type="button" className="link-btn" onClick={editTrip}>
                change where or when
              </button>
            )}
            {tripDraft && (
              <div className="carpool-edit trip-edit">
                <WhereWhen
                  provider={provider}
                  destination={tripDraft.destination}
                  setDestination={(destination) => setTripDraft({ ...tripDraft, destination })}
                  eventDate={tripDraft.eventDate}
                  setEventDate={(eventDate) => setTripDraft({ ...tripDraft, eventDate })}
                  arriveBy={tripDraft.arriveBy}
                  setArriveBy={(arriveBy) => setTripDraft({ ...tripDraft, arriveBy })}
                  roundTrip={tripDraft.roundTrip}
                  setRoundTrip={(roundTrip) => setTripDraft({ ...tripDraft, roundTrip })}
                  returnDate={tripDraft.returnDate}
                  setReturnDate={(returnDate) => setTripDraft({ ...tripDraft, returnDate })}
                  returnAt={tripDraft.returnAt}
                  setReturnAt={(returnAt) => setTripDraft({ ...tripDraft, returnAt })}
                  tripTz={draftTz}
                  deviceTz={deviceTimeZone()}
                />
                <div className="field title-field">
                  <label htmlFor="trip-title">What's it for? (optional)</label>
                  <input
                    id="trip-title"
                    type="text"
                    maxLength={60}
                    placeholder="Ski day, the Seahawks game…"
                    value={tripDraft.title}
                    onChange={(e) => setTripDraft({ ...tripDraft, title: e.target.value })}
                  />
                </div>
                <div className="carpool-actions">
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void saveTripDraft()}>
                    Save
                  </button>
                  <button type="button" className="link-btn" onClick={() => setTripDraft(null)}>
                    cancel
                  </button>
                </div>
              </div>
            )}
            {provider.id === 'google' && (
              <p className="results-credit">
                <GoogleMapsCredit />
              </p>
            )}
            <div className="share-row">
              <ShareButton
                label="share the carpool link"
                icon="link"
                title="Shotgun carpool"
                asLink
                primary
                buildText={() => carpoolUrl(id)}
              />
            </div>
          </section>

          <section className="section">
            <div className="section-head">
              <h2>Who's in</h2>
              <span className="hint">
                {carpool.people.length} of {MAX_PEOPLE}
              </span>
            </div>

            {carpool.people.map((sp) => {
              if (editing?.id === sp.id) {
                return (
                  <div className="carpool-edit" key={sp.id}>
                    <PersonCard
                      person={editing}
                      you={sp.id === keys.me}
                      driving={sp.id === carpool.driverId}
                      color={cardColor(carpool.people, sp.id, carpool.driverId)}
                      onChange={(patch) => setEditing({ ...editing, ...patch })}
                      provider={provider}
                    />
                    <div className="carpool-actions">
                      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void saveEdit()}>
                        Save
                      </button>
                      <button type="button" className="link-btn" onClick={() => setEditing(null)}>
                        cancel
                      </button>
                      <span className="flex-spacer" />
                      <button type="button" className="link-btn danger" disabled={busy} onClick={() => void leave(sp.id)}>
                        {sp.id === keys.me ? 'leave the carpool' : `remove ${sp.name}`}
                      </button>
                    </div>
                  </div>
                )
              }
              const start = sp.start ? (names[labelKey(sp.start)] ?? '…') : null
              return (
                <div className="friend-block person-row" key={sp.id}>
                  <div className="friend-head">
                    <span className="friend-bar" style={{ background: cardColor(carpool.people, sp.id, carpool.driverId) }} />
                    <span className="person-name">{sp.name}</span>
                    {sp.id === keys.me && <span className="you-tag">YOU</span>}
                    {sp.id === carpool.driverId && <span className="driving-tag">DRIVING</span>}
                    <span className="flex-spacer" />
                    {tokenFor(keys, sp.id) && !editing && (
                      <button type="button" className="link-btn" onClick={() => setEditing(personOf(sp))}>
                        edit
                      </button>
                    )}
                  </div>
                  <p className="person-line">
                    {start ? `from ${start}` : 'hasn’t said where from yet'} ·{' '}
                    {sp.canDrive ? `can drive, ${sp.seats} seat${sp.seats === 1 ? '' : 's'}` : 'no car'}
                  </p>
                </div>
              )
            })}

            {keys.admin ? (
              <DriverPick
                people={carpool.people.map((sp) => fromStored(sp))}
                driverId={carpool.driverId}
                meId={keys.me}
                onDriver={chooseDriver}
                auto={!!carpool.trip.autoDriver}
                onAuto={chooseAuto}
              />
            ) : (
              <p className="person-line driver-line">
                {driver
                  ? carpool.trip.autoDriver
                    ? `Shotgun picked ${driver.name} to drive.`
                    : `${driver.name} is driving.`
                  : carpool.trip.autoDriver
                    ? `Shotgun picks the driver when ${carpool.trip.organizerName} plans.`
                    : `Nobody's driving yet — ${carpool.trip.organizerName} will pick.`}
              </p>
            )}

            {!keys.me && !joining && carpool.people.length < MAX_PEOPLE && (
              <button type="button" className="btn-primary" onClick={startJoin}>
                JOIN THIS CARPOOL
              </button>
            )}

            {!keys.me && carpool.people.length >= MAX_PEOPLE && (
              <p className="person-line">
                This carpool is full — four is the most one car can take for now.
              </p>
            )}

            {joining && (
              <div className="carpool-join">
                <PersonCard
                  person={joining}
                  you
                  color="var(--muted)"
                  onChange={(patch) => setJoining({ ...joining, ...patch })}
                  provider={provider}
                />
                <label className="check-row">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  <span>Remember me on this device</span>
                </label>
                <div className="carpool-actions">
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => void submitJoin()}>
                    {busy ? 'JOINING…' : "I'M IN"}
                  </button>
                  <button type="button" className="link-btn" onClick={() => setJoining(null)}>
                    cancel
                  </button>
                </div>
              </div>
            )}

            {error && <div className="error-strip">{error}</div>}
          </section>

          <CarpoolPlan
            id={id}
            carpool={carpool}
            keys={keys}
            provider={provider}
            names={names}
            relay={relay}
            onCarpool={(next) => setLoad({ kind: 'ok', carpool: next })}
          />
        </>
      )}

      <SiteFooter />
    </div>
  )
}
