import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GoogleProvider } from '../providers/google'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import type { PlaceRef, RoutingProvider } from '../providers/RoutingProvider'
import { devMode, resolveApiKey, saveApiKey, setDevMode } from '../devMode'
import { loadSkin } from '../skin'
import type { CostSettings, Place } from '../types'
import { fromStored, fromStoredPlace, makePerson, toStored, toStoredPlace, type Person, type StoredPerson } from '../people'
import { clockLabel, dayLabel, deviceTimeZone } from '../engine/schedule'
import {
  carpoolUrl,
  getCarpool,
  joinCarpool,
  keysFor,
  loadMe,
  noteLastDay,
  placeKey as labelKey,
  removePerson,
  saveKeys,
  saveMe,
  savePerson,
  saveTrip,
  tokenFor,
  tripHasGone,
  draftIsEmpty,
  emptyDraft,
  isCarpoolId,
  withDraft,
  type CarpoolKeys,
  type CarpoolTrip,
  type CarpoolView,
  type Draft,
  type Relay,
  type RelayMessage,
} from '../carpool'
import CarpoolPlan from './CarpoolPlan'
import Dot from './Dot'
import Icon, { IconSprite } from './Icons'
import PersonCard from './PersonCard'
import { DriverPick, MAX_PEOPLE, cardColor } from './PeopleEditor'
import ShareButton from './ShareButton'
import SiteFooter from './SiteFooter'
import SettingsDialog from './SettingsDialog'
import { COSTS_STORAGE, loadSettings } from '../settings'
import { setFeedbackContext } from '../feedback'
import TripsButton from './TripsButton'
import WhereWhen, { useTripTimeZone } from './WhereWhen'

type Load =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'failed'; error: string }
  | { kind: 'ok'; carpool: CarpoolView }

/** The organizer's edit of where & when, while it's open. */
interface TripEdit {
  destination: Place | null
  eventDate: string
  arriveBy: string
  roundTrip: boolean
  returnDate: string
  returnAt: string
  title: string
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
  const [tripEdit, setTripEdit] = useState<TripEdit | null>(null)
  // The organizer's changes that nobody else sees until they replan.
  const [draft, setDraft] = useState<Draft | null>(null)
  const draftTz = useTripTimeZone(tripEdit?.destination ?? null, provider)
  const [joining, setJoining] = useState<Person | null>(null)
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The glovebox. CarpoolPlan reads costs with loadSettings() when it plans,
  // so a change here reaches the next plan with nothing wired between them.
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettingsState] = useState<CostSettings>(loadSettings)
  const [apiKey] = useState(resolveApiKey)
  const [dev, setDev] = useState(devMode)

  function setSettings(s: CostSettings) {
    setSettingsState(s)
    try {
      localStorage.setItem(COSTS_STORAGE, JSON.stringify(s))
    } catch {
      // private mode etc. — settings just won't persist
    }
  }

  const setKeys = (next: CarpoolKeys) => {
    setKeysState(next)
    saveKeys(id, next)
  }

  const refresh = useCallback(async () => {
    // A link whose id can't be one never becomes a request — the page says the
    // same thing it says for an id the server doesn't know.
    if (!isCarpoolId(id)) {
      setLoad({ kind: 'missing' })
      return
    }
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
  // What the page shows: the saved carpool with the organizer's draft over it.
  // For anyone without a draft it's simply the carpool.
  const shown = carpool && withDraft(carpool, draft)

  // The header counts trips still to come from what each page last saw of them.
  useEffect(() => {
    if (carpool) noteLastDay(id, carpool.trip)
  }, [id, carpool])

  // What a feedback message says about this trip: how far it got and who's
  // asking — the id finds the rest. Never a key.
  useEffect(() => {
    setFeedbackContext('trip', {
      id,
      loaded: load.kind === 'ok' ? 'yes' : load.kind,
      ...(carpool
        ? {
            role: keys.admin ? 'organizer' : keys.me ? 'member' : 'visitor',
            people: carpool.people.length,
            plan: carpool.plan ? (carpool.stale ? `out of date (${carpool.staleBecause ?? 'changed'})` : 'planned') : 'none yet',
            version: carpool.version,
            date: carpool.trip.eventDate,
            'arrive by': carpool.trip.arriveBy,
            'round trip': carpool.trip.roundTrip,
            'Shotgun picks the driver': !!carpool.trip.autoDriver,
            'unsaved changes': !draftIsEmpty(draft),
          }
        : {}),
      routes: provider.id === 'google' ? 'Google' : 'demo',
    })
    return () => setFeedbackContext('trip', null)
  }, [id, load, carpool, keys, draft, provider])

  // The same socket carries options between pages for voting (see
  // CarpoolPlan): a stable channel onto whichever connection is current.
  const socketRef = useRef<WebSocket | null>(null)
  const relayListeners = useRef(new Set<(msg: RelayMessage) => void>())
  const relay = useMemo<Relay>(
    () => ({
      send: (msg) => {
        const socket = socketRef.current
        if (socket?.readyState !== WebSocket.OPEN) return false
        socket.send(JSON.stringify(msg))
        return true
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

  const draftPlaces = shown
    ? [shown.trip.destination, ...shown.people.flatMap((p) => (p.start ? [p.start] : []))].map(labelKey).join('|')
    : ''
  // The carpool keeps place IDs and coordinates, never names, so names are
  // looked up again each visit: the destination's own name, and people's
  // starts by their cheaper short address.
  useEffect(() => {
    if (!carpool) return
    const all = shown ?? carpool
    const wanted: [PlaceRef, 'name' | 'address'][] = [[all.trip.destination, 'name']]
    for (const p of all.people) if (p.start) wanted.push([p.start, 'address'])
    for (const [place, detail] of wanted) {
      void provider.placeLabel(place, detail).then((label) =>
        setNames((n) => (n[labelKey(place)] === label ? n : { ...n, [labelKey(place)]: label })),
      )
    }
  }, [carpool, draftPlaces, provider])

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
    if (keys.admin) {
      const card = toStored(editing)
      editDraft((d) => ({ ...d, people: { ...d.people, [card.id]: card } }))
      setEditing(null)
      return
    }
    const token = tokenFor(keys, editing.id)
    if (!token) return
    if (await act(() => savePerson(id, toStored(editing), token))) setEditing(null)
  }

  async function leave(personId: string) {
    // Removing someone else is part of the organizer's draft; leaving is always live.
    if (keys.admin && personId !== keys.me) {
      editDraft((d) => {
        const { [personId]: _, ...people } = d.people
        return { ...d, people, removed: [...d.removed, personId] }
      })
      setEditing(null)
      return
    }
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

  /** Order-blind comparison, so a card re-read in another key order isn't "changed". */
  const stable = (x: unknown) =>
    JSON.stringify(x, (_k, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
        : v,
    )

  /**
   * Change the draft, keeping only what really differs from the saved carpool —
   * tapping back to the saved driver, or undoing an edit, leaves no draft behind.
   */
  function editDraft(change: (d: Draft) => Draft) {
    if (!carpool) return
    setDraft((prev) => {
      const d = change(prev ?? emptyDraft())
      const next: Draft = { people: {}, removed: d.removed.filter((pid) => carpool.people.some((p) => p.id === pid)) }
      if (d.trip && stable(d.trip) !== stable(carpool.trip)) next.trip = d.trip
      if (d.driverId !== undefined && (d.driverId ?? undefined) !== carpool.driverId) next.driverId = d.driverId
      for (const [pid, card] of Object.entries(d.people)) {
        const saved = carpool.people.find((p) => p.id === pid)
        if (saved && !next.removed.includes(pid) && stable(card) !== stable(saved)) next.people[pid] = card
      }
      return draftIsEmpty(next) ? null : next
    })
  }

  // Leaving with changes nobody has seen asks first.
  useEffect(() => {
    if (draftIsEmpty(draft)) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draft])

  /** Where & when, edited in place: same link, same people. For the organizer it's part of the draft. */
  const editTrip = () => {
    if (!shown) return
    const t = shown.trip
    setTripEdit({
      destination: fromStoredPlace(t.destination, 'the destination', names[labelKey(t.destination)]),
      eventDate: t.eventDate,
      arriveBy: t.arriveBy,
      roundTrip: t.roundTrip,
      returnDate: t.returnDate,
      returnAt: t.returnAt,
      title: t.title ?? '',
    })
  }

  async function saveTripEdit() {
    if (!carpool || !tripEdit || !keys.admin) return
    const d = tripEdit
    if (!d.destination) {
      setError("Pick where everyone's headed.")
      return
    }
    // The same rule the planner's form applies, in the same words.
    const gone = tripHasGone(d, Date.now(), draftTz)
    if (gone) {
      setError(gone)
      return
    }
    // An unchanged destination keeps its coordinates' age; a new one starts its 30 days now.
    const base = shown ? shown.trip : carpool.trip
    const was = base.destination
    const same = d.destination.placeId
      ? d.destination.placeId === was.placeId
      : d.destination.location.lat === was.lat && d.destination.location.lng === was.lng
    const title = d.title.trim()
    const retitled = <T extends CarpoolTrip>(t: T): CarpoolTrip => {
      const { title: _, ...rest } = t
      return title ? { ...rest, title } : rest
    }
    const trip: CarpoolTrip = retitled({
      organizerName: base.organizerName,
      destination: same ? was : toStoredPlace(d.destination, Date.now()),
      eventDate: d.eventDate,
      arriveBy: d.arriveBy,
      roundTrip: d.roundTrip,
      returnDate: d.returnDate,
      returnAt: d.returnAt,
      ...(base.autoDriver ? { autoDriver: true } : {}),
    })
    // A new name alone isn't a new route: it goes out now, and the plan stays
    // current. Any other change waits in the draft for a replan.
    if (stable(retitled(base)) === stable(trip) && stable(base) !== stable(trip)) {
      if (await act(() => saveTrip(id, retitled(carpool.trip), carpool.driverId, keys.admin as string))) {
        editDraft((dr) => (dr.trip ? { ...dr, trip: retitled(dr.trip) } : dr))
        setTripEdit(null)
      }
      return
    }
    editDraft((dr) => ({ ...dr, trip }))
    setTripEdit(null)
  }

  // Who drives is the organizer's to try out: it waits in the draft.
  const chooseDriver = (driverId: string) => {
    if (!carpool || !keys.admin) return
    editDraft((d) => {
      const trip = d.trip ?? carpool.trip
      return { ...d, driverId, ...(trip.autoDriver ? { trip: { ...trip, autoDriver: undefined } } : {}) }
    })
  }

  // Handing the question to Shotgun un-names whoever was down to drive: the
  // plan decides, and until it runs the carpool genuinely has no driver.
  const chooseAuto = () => {
    if (!carpool || !keys.admin) return
    editDraft((d) => ({ ...d, driverId: null, trip: { ...(d.trip ?? carpool.trip), autoDriver: true } }))
  }

  const destinationName = shown ? (names[labelKey(shown.trip.destination)] ?? 'the destination') : ''
  const driver = shown?.people.find((p) => p.id === shown.driverId)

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
        <div className="masthead-side">
          <TripsButton />
          {/* The next plan spends these, so they belong where the planning is
              done, not only on the planner. */}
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

      {carpool && shown && (
        <>
          <section className="section carpool-head">
            <p className="carpool-kicker">
              {shown.trip.organizerName} started a carpool{shown.trip.title ? ':' : ''}
            </p>
            {shown.trip.title && <h2 className="carpool-title">{shown.trip.title}</h2>}
            <p className="carpool-meta">
              <Icon name="flag" size={15} />
              {/* Each fact stays whole, so a narrow screen breaks between them
                  and never leaves "way" or a dot starting a line. */}
              <span>
                {[
                  <b key="where">{destinationName}</b>,
                  dayLabel(shown.trip.eventDate),
                  `arrive by ${clockLabel(shown.trip.arriveBy)}`,
                  shown.trip.roundTrip
                    ? `home at ${clockLabel(shown.trip.returnAt)}${
                        shown.trip.returnDate && shown.trip.returnDate !== shown.trip.eventDate
                          ? ` on ${dayLabel(shown.trip.returnDate)}`
                          : ''
                      }`
                    : 'one way',
                ].map((fact, i, all) => (
                  <Fragment key={i}>
                    <span className="meta-fact">
                      {fact}
                      {i < all.length - 1 && <Dot />}
                    </span>
                    {i < all.length - 1 && <wbr />}
                  </Fragment>
                ))}
              </span>
            </p>
            {keys.admin && !tripEdit && (
              <button type="button" className="link-btn" onClick={editTrip}>
                change where or when
              </button>
            )}
            {tripEdit && (
              <div className="carpool-edit trip-edit">
                <WhereWhen
                  provider={provider}
                  destination={tripEdit.destination}
                  setDestination={(destination) => setTripEdit({ ...tripEdit, destination })}
                  eventDate={tripEdit.eventDate}
                  setEventDate={(eventDate) => setTripEdit({ ...tripEdit, eventDate })}
                  arriveBy={tripEdit.arriveBy}
                  setArriveBy={(arriveBy) => setTripEdit({ ...tripEdit, arriveBy })}
                  roundTrip={tripEdit.roundTrip}
                  setRoundTrip={(roundTrip) => setTripEdit({ ...tripEdit, roundTrip })}
                  returnDate={tripEdit.returnDate}
                  setReturnDate={(returnDate) => setTripEdit({ ...tripEdit, returnDate })}
                  returnAt={tripEdit.returnAt}
                  setReturnAt={(returnAt) => setTripEdit({ ...tripEdit, returnAt })}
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
                    value={tripEdit.title}
                    onChange={(e) => setTripEdit({ ...tripEdit, title: e.target.value })}
                  />
                </div>
                <div className="carpool-actions">
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void saveTripEdit()}>
                    Save
                  </button>
                  <button type="button" className="btn-quiet" onClick={() => setTripEdit(null)}>
                    cancel
                  </button>
                </div>
              </div>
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
                {shown.people.length} of {MAX_PEOPLE}
              </span>
            </div>

            {shown.people.map((sp) => {
              if (editing?.id === sp.id) {
                return (
                  <div className="carpool-edit" key={sp.id}>
                    <PersonCard
                      person={editing}
                      you={sp.id === keys.me}
                      driving={sp.id === shown.driverId}
                      color={cardColor(shown.people, sp.id, shown.driverId)}
                      onChange={(patch) => setEditing({ ...editing, ...patch })}
                      provider={provider}
                    />
                    <div className="carpool-actions">
                      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void saveEdit()}>
                        Save
                      </button>
                      <button type="button" className="btn-quiet" onClick={() => setEditing(null)}>
                        cancel
                      </button>
                      <span className="flex-spacer" />
                      <button type="button" className="btn-quiet danger" disabled={busy} onClick={() => void leave(sp.id)}>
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
                    <span className="friend-bar" style={{ background: cardColor(shown.people, sp.id, shown.driverId) }} />
                    <span className="person-name">{sp.name}</span>
                    {sp.id === keys.me && <span className="you-tag">YOU</span>}
                    {sp.id === shown.driverId && <span className="driving-tag">DRIVING</span>}
                    <span className="flex-spacer" />
                    {tokenFor(keys, sp.id) && !editing && (
                      <button type="button" className="link-btn" onClick={() => setEditing(personOf(sp))}>
                        edit
                      </button>
                    )}
                  </div>
                  <p className="person-line">
                    {start ? `from ${start}` : 'hasn’t said where from yet'}
                    <Dot />
                    {sp.canDrive ? `can drive, ${sp.seats} seat${sp.seats === 1 ? '' : 's'}` : 'no car'}
                  </p>
                </div>
              )
            })}

            {keys.admin ? (
              <DriverPick
                people={shown.people.map((sp) => fromStored(sp))}
                driverId={shown.driverId}
                meId={keys.me}
                onDriver={chooseDriver}
                auto={!!shown.trip.autoDriver}
                onAuto={chooseAuto}
              />
            ) : (
              <p className="person-line driver-line">
                {driver
                  ? shown.trip.autoDriver
                    ? `Shotgun picked ${driver.name} to drive.`
                    : `${driver.name} is driving.`
                  : shown.trip.autoDriver
                    ? `Shotgun picks the driver when ${shown.trip.organizerName} plans.`
                    : `Nobody's driving yet — ${shown.trip.organizerName} will pick.`}
              </p>
            )}

            {!keys.me && !joining && carpool.people.length < MAX_PEOPLE && (
              <button type="button" className="btn-primary" onClick={startJoin}>
                JOIN THIS CARPOOL
              </button>
            )}

            {!keys.me && carpool.people.length >= MAX_PEOPLE && (
              <p className="person-line">This carpool is full.</p>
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
                  <button type="button" className="btn-quiet" onClick={() => setJoining(null)}>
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
            drafted={shown}
            draft={draft}
            onDraftSaved={() => setDraft(null)}
            onDiscardDraft={() => setDraft(null)}
            onCarpool={(next) => setLoad({ kind: 'ok', carpool: next })}
          />
        </>
      )}

      {/* The same glovebox the planner has: the costs the next plan spends,
          and in a dev build the key and the developer switch too. */}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        apiKey={apiKey}
        onSaveKey={(key) => {
          saveApiKey(key)
          window.location.reload()
        }}
        dev={dev}
        onDev={(on) => {
          setDevMode(on)
          setDev(on)
        }}
        settings={settings}
        onSettings={setSettings}
        authFailed={false}
      />

      <SiteFooter credit={provider.id === 'google'} />
    </div>
  )
}
