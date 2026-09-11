import { useCallback, useEffect, useMemo, useState } from 'react'
import { GoogleProvider } from '../providers/google'
import { MockProvider } from '../providers/mock'
import { countingProvider } from '../providers/counting'
import type { PlaceRef, RoutingProvider } from '../providers/RoutingProvider'
import { resolveApiKey } from '../devMode'
import { loadSkin } from '../skin'
import { fromStored, makePerson, toStored, type Person, type StoredPerson } from '../people'
import {
  carpoolUrl,
  getCarpool,
  joinCarpool,
  keysFor,
  loadMe,
  removePerson,
  saveKeys,
  saveMe,
  savePerson,
  saveTrip,
  tokenFor,
  type CarpoolKeys,
  type CarpoolView,
} from '../carpool'
import Icon, { IconSprite } from './Icons'
import PersonCard from './PersonCard'
import { DriverPick, MAX_PEOPLE, cardColor } from './PeopleEditor'
import ShareButton from './ShareButton'
import GoogleMapsCredit from './GoogleMapsCredit'
import SiteFooter from './SiteFooter'

type Load =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'failed'; error: string }
  | { kind: 'ok'; carpool: CarpoolView }

const labelKey = (p: PlaceRef) => p.placeId ?? `${p.lat},${p.lng}`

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
    // Until live updates arrive, coming back to the tab brings it up to date.
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const carpool = load.kind === 'ok' ? load.carpool : null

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

  const chooseDriver = (driverId: string) =>
    carpool && keys.admin ? void act(() => saveTrip(id, carpool.trip, driverId, keys.admin as string)) : undefined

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
              />
            ) : (
              <p className="person-line driver-line">
                {driver
                  ? `${driver.name} is driving.`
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
        </>
      )}

      <SiteFooter />
    </div>
  )
}
