import { useEffect, useRef, useState } from 'react'
import type { RoutingProvider } from '../providers/RoutingProvider'
import type { CombinedPlan, Direction, Friend, Place, TravelOption } from '../types'
import type { PlanBundle, Selections } from '../planBundle'
import type { StoredVote } from '../carpool'
import { fromStored, fromStoredPlace, planInput, toStoredPlace, type Person } from '../people'
import {
  carpoolUrl,
  claimCarpool,
  placeKey,
  savePlan,
  tokenFor,
  type CarpoolKeys,
  type CarpoolView,
  type NewPlan,
  type StoredDecision,
} from '../carpool'
import { usingOwnKey } from '../devMode'
import { loadSettings } from '../settings'
import {
  combinedFor,
  nextSelections,
  picked,
  planBestDriver,
  runPlan,
  tripTimes,
  type DriverAnswer,
} from '../planTrip'
import { decisionOf, rebuildDirection, type Decision, type Rebuilt, type VoteChoice } from '../engine/rebuild'
import { driverRouteUrl, riderRouteUrl } from '../engine/mapsLink'
import type { DirectionInput } from '../engine/optimizer'
import { resolveTripTimeZone } from '../engine/timezone'
import { deviceTimeZone, fmtTime } from '../engine/schedule'
import { stubFromPlan } from '../engine/shareText'
import RiderStub from './RiderStub'
import ResultsView from './ResultsView'
import MapView from './MapView'
import SchematicView from './SchematicView'
import Icon from './Icons'
import LoadingOverlay from './LoadingOverlay'

interface Props {
  id: string
  carpool: CarpoolView
  keys: CarpoolKeys
  provider: RoutingProvider
  /** Labels already looked up for the destination and people's starts, by placeKey. */
  names: Record<string, string>
  onCarpool: (carpool: CarpoolView) => void
}

interface Mine {
  out: Rebuilt
  ret?: Rebuilt
  /** What each direction was rebuilt from — the Maps links are made from these. */
  outInput: DirectionInput
  retInput?: DirectionInput
  tz: string | null
  friend?: Friend
  venue: Place
  origin: Place
  riders: Friend[]
  driverName?: string
}

/**
 * The organizer's full plan, straight after planning: every option, so picks
 * can change. It lives only in the organizer's browser (Google's answers may
 * not be kept); after a reload they see what everyone else sees, until they
 * plan again.
 */
interface Results {
  bundle: PlanBundle
  sel: Selections
  combined: { out?: CombinedPlan; ret?: CombinedPlan }
  tz: string | null
  computedAt: Date
  venue: Place
  driverId: string
  /**
   * Why this driver, when Shotgun chose. It stays in the organizer's session:
   * the carpool keeps decisions, never the durations behind them. Everyone else
   * sees that Shotgun picked them, which the page already says.
   */
  answer?: DriverAnswer
}

/** A stored decision as the engine takes it. Matching needs where, not what it's called. */
function choiceOf(d: StoredDecision): Decision {
  const decision: Decision = { kind: d.kind }
  if (d.spot) decision.spot = fromStoredPlace(d.spot, 'the meeting spot')
  if (d.riderMode) decision.riderMode = d.riderMode
  if (d.bringsOwnCar) decision.bringsOwnCar = true
  return decision
}

/** Everyone's votes, by person, in the engine's terms. */
function choicesOf(votes: Record<string, StoredVote> | undefined): Record<string, VoteChoice> | undefined {
  if (!votes) return undefined
  return Object.fromEntries(
    Object.entries(votes).map(([pid, v]) => [pid, v.ret ? { out: choiceOf(v.out), ret: choiceOf(v.ret) } : { out: choiceOf(v.out) }]),
  )
}

/** A Google Maps link, styled like every other share button. Keyless, so it costs nothing. */
function MapsButton({ href, label }: { href: string; label: string }) {
  return (
    <a className="share-btn" href={href} target="_blank" rel="noopener noreferrer">
      <Icon name="nav" size={15} />
      {label}
    </a>
  )
}

/** How a rider links up, in a few words, for anyone looking at the plan. */
function howPhrase(d: StoredDecision, driver: string, spot: string, isReturn: boolean): string {
  switch (d.kind) {
    case 'direct':
      return isReturn ? 'dropped at their door' : 'picked up at their door'
    case 'meet-transit':
      return isReturn ? `dropped at ${spot}, then transit home` : `transit to ${spot}`
    case 'meet-drive':
      return isReturn ? `dropped back at their car, ${spot}` : `drives to ${spot} and parks`
    case 'meet-taxi':
      return isReturn ? `dropped at ${spot}, then a cab home` : `cab to ${spot}`
    case 'meet-driver':
      if (d.bringsOwnCar) return isReturn ? `drives home from ${driver}'s place` : `drives to ${driver}'s place, car stays`
      return isReturn ? `heads home from ${driver}'s place` : `${d.riderMode === 'transit' ? 'transit' : 'a cab'} to ${driver}'s place`
    case 'full-transit':
      return isReturn ? 'transit home on their own' : 'transit there on their own'
    case 'own-car':
      return isReturn ? 'drives their own car home' : 'drives their own car'
  }
}

/**
 * The carpool's plan. The organizer makes it here with the full planner, and
 * it's kept as decisions only; everyone else sees its outline, and a member
 * sees their own times, worked out again in their browser (rebuild.ts).
 */
export default function CarpoolPlan({ id, carpool, keys, provider, names, onCarpool }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [spots, setSpots] = useState<Record<string, string>>({})
  const [mine, setMine] = useState<Mine | null>(null)
  const [results, setResults] = useState<Results | null>(null)
  const [tab, setTab] = useState<Direction>('outbound')
  const [combinedBusy, setCombinedBusy] = useState(false)
  const pickSeq = useRef(0)
  const plan = carpool.plan

  // A change from anyone overtakes the organizer's results along with the plan.
  useEffect(() => {
    if (carpool.stale) setResults(null)
  }, [carpool.stale])
  const peopleById = new Map(carpool.people.map((p) => [p.id, p]))
  const votes = choicesOf(carpool.votes)
  const destinationName = names[placeKey(carpool.trip.destination)] ?? 'the destination'

  // Meeting spots are kept as coordinates, and named again here.
  useEffect(() => {
    if (!plan) return
    const all = [...Object.values(plan.out), ...Object.values(plan.ret ?? {})]
    for (const d of all) {
      if (!d.spot) continue
      const spot = d.spot
      void provider.placeLabel(spot, 'name').then((label) =>
        setSpots((s) => (s[placeKey(spot)] === label ? s : { ...s, [placeKey(spot)]: label })),
      )
    }
  }, [plan, provider])

  const personOf = (id: string): Person | undefined => {
    const sp = peopleById.get(id)
    return sp ? fromStored(sp, sp.start ? names[placeKey(sp.start)] : undefined) : undefined
  }

  const destination = (): Place =>
    fromStoredPlace(carpool.trip.destination, 'the destination', names[placeKey(carpool.trip.destination)])

  async function zone(place: Place): Promise<string | null> {
    try {
      return await resolveTripTimeZone(place.location, deviceTimeZone(), () => provider.timeZoneAt(place.location, new Date()))
    } catch {
      return null
    }
  }

  // A member's own view: the car's route through the planned stops and their
  // own leg, looked up again now — never kept.
  const basedOn = plan?.basedOn
  const showingResults = !!results
  useEffect(() => {
    setMine(null)
    // The organizer looking at their full results already has every time.
    if (!plan || carpool.stale || !keys.me || showingResults) return
    const reader = keys.me
    let cancelled = false
    setBusy('Working out your times…')
    ;(async () => {
      // Working out your times spends the deployment's Google budget, so it
      // takes a share of the carpool's daily cap first.
      if (provider.id === 'google' && !usingOwnKey()) {
        const token = tokenFor(keys, reader)
        const claim = token ? await claimCarpool(id, 'rebuild', token) : null
        if (!claim?.ok) {
          if (!cancelled) setError(claim?.error ?? "Couldn't work out your times.")
          return
        }
      }
      // Names go into the times (and the ticket), so wait for them. The page
      // has usually asked already, and the provider answers repeats itself.
      const people = await Promise.all(
        carpool.people.map(async (sp) =>
          fromStored(sp, sp.start ? await provider.placeLabel(sp.start, 'address') : undefined),
        ),
      )
      const driver = people.find((p) => p.id === plan.driverId)
      const { origin, friends } = planInput(people, plan.driverId)
      if (!driver || !origin) return
      const dest = fromStoredPlace(
        carpool.trip.destination,
        'the destination',
        await provider.placeLabel(carpool.trip.destination, 'name'),
      )
      const venue = fromStoredPlace(plan.venue, dest.name, dest.name)
      const tz = await zone(dest)
      const times = tripTimes(carpool.trip, tz)
      if (!times.ok) return
      const spotName = async (s: NonNullable<StoredDecision['spot']>) => provider.placeLabel(s, 'name')
      const decisions = async (rec: Record<string, StoredDecision>) => {
        const out: Record<string, Decision> = {}
        for (const [pid, d] of Object.entries(rec)) {
          const decision: Decision = { kind: d.kind }
          if (d.spot) decision.spot = fromStoredPlace(d.spot, 'the meeting spot', await spotName(d.spot))
          if (d.riderMode) decision.riderMode = d.riderMode
          if (d.bringsOwnCar) decision.bringsOwnCar = true
          out[pid] = decision
        }
        return out
      }
      const driving = reader === plan.driverId
      const driverName = driving ? undefined : driver.name
      const riders = friends.filter((f) => f.place)
      const common = {
        friends: riders,
        settings: loadSettings(),
        roundTrip: !!times.returnDepart,
        ...(driverName ? { driverName } : {}),
      }
      const who = driving ? null : reader
      const outInput: DirectionInput = {
        ...common,
        direction: 'outbound',
        driverFrom: origin,
        driverTo: venue,
        arriveBy: times.arrive,
      }
      const out = await rebuildDirection(provider, outInput, await decisions(plan.out), who)
      let ret: Rebuilt | undefined
      let retInput: DirectionInput | undefined
      if (plan.ret && times.returnDepart) {
        retInput = { ...common, direction: 'return', driverFrom: venue, driverTo: origin, departAt: times.returnDepart }
        ret = await rebuildDirection(provider, retInput, await decisions(plan.ret), who)
      }
      if (!cancelled) {
        setMine({
          out,
          ret,
          outInput,
          retInput,
          tz,
          friend: riders.find((f) => f.id === reader),
          venue: dest,
          origin,
          riders,
          driverName,
        })
      }
    })()
      .catch((e) => {
        if (!cancelled) setError(`Couldn't work out your times: ${(e as Error).message}`)
      })
      .finally(() => {
        // A run that was overtaken leaves the overlay to the one that replaced it.
        if (!cancelled) setBusy(null)
      })
    return () => {
      cancelled = true
      setBusy(null)
    }
    // The plan's version stands in for the plan; names only relabel it.
  }, [basedOn, carpool.stale, keys.me, provider, showingResults])

  /** The picks as decisions — all the carpool keeps of them — saved for everyone. */
  async function saveDecisions(r: Results): Promise<void> {
    if (!keys.admin) return
    const now = Date.now()
    const keep = (options: TravelOption[]) =>
      Object.fromEntries(
        options.map((o) => {
          const d = decisionOf(o)
          const stored: StoredDecision = { kind: d.kind }
          if (d.spot) stored.spot = toStoredPlace(d.spot, now)
          if (d.riderMode) stored.riderMode = d.riderMode
          if (d.bringsOwnCar) stored.bringsOwnCar = true
          return [o.friendId, stored]
        }),
      )
    const next: NewPlan = {
      driverId: r.driverId,
      venue: toStoredPlace(r.venue, now),
      out: keep(picked(r.bundle.out, r.sel.out)),
    }
    if (r.bundle.ret) next.ret = keep(picked(r.bundle.ret, r.sel.ret))
    const saved = await savePlan(id, next, keys.admin)
    if (saved.ok) onCarpool(saved.value)
    else setError(saved.error)
  }

  /** The organizer changed a pick: the car's plan again, then the carpool's copy. */
  async function onPick(dir: Direction, friendId: string, optionId: string) {
    if (!results) return
    const { sel, dirty } = nextSelections(results.bundle, results.sel, dir, friendId, optionId)
    setResults({ ...results, sel })
    const seq = ++pickSeq.current
    setCombinedBusy(true)
    try {
      const patch = await combinedFor(provider, results.bundle, sel, dirty)
      if (seq !== pickSeq.current) return
      const next = { ...results, sel, combined: { ...results.combined, ...patch } }
      setResults(next)
      await saveDecisions(next)
    } catch (e) {
      if (seq === pickSeq.current) setError((e as Error).message)
    } finally {
      if (seq === pickSeq.current) setCombinedBusy(false)
    }
  }

  async function planIt() {
    if (!keys.admin) return
    setError(null)
    // Left to Shotgun, every plan re-decides: people join and change their
    // minds between one press and the next.
    const auto = !!carpool.trip.autoDriver
    const people = carpool.people.map((sp) => personOf(sp.id) as Person)
    const driver = carpool.driverId && !auto ? personOf(carpool.driverId) : undefined
    if (!auto && !driver?.canDrive) {
      setError("Pick who's driving first — someone who can drive.")
      return
    }
    const { origin, friends, seats } = planInput(people, driver?.id ?? '')
    const riders = friends.filter((f) => f.place)
    if (auto) {
      if (!people.some((p) => p.canDrive && p.start)) {
        setError('Nobody in the carpool can drive yet — somebody has to say they can.')
        return
      }
      if (people.filter((p) => p.start).length < 2) {
        setError("Nobody riding has said where they're leaving from yet.")
        return
      }
    } else {
      if (!origin) {
        setError(`${driver?.name} hasn't said where they're leaving from yet.`)
        return
      }
      if (!riders.length) {
        setError("Nobody riding has said where they're leaving from yet.")
        return
      }
    }
    const dest = destination()
    setBusy('Firing up…')
    try {
      const tz = await zone(dest)
      const times = tripTimes(carpool.trip, tz)
      if (!times.ok) {
        setError(times.error)
        return
      }
      // Within this carpool's daily cap, and from the same shared budget as the
      // planner: a carpool's plan is a plan. Demo data and a developer's own
      // key spend nothing of the deployment's. Returns what to tell the
      // organizer, or null when the plan may go ahead.
      const spends = provider.id === 'google' && !usingOwnKey()
      const takeAPlan = async (): Promise<string | null> => {
        if (!spends) return null
        const claim = await claimCarpool(id, 'plan', keys.admin as string)
        if (!claim.ok) return claim.error
        if (claim.value.ok) return null
        const back = claim.value.resetAt ? new Date(claim.value.resetAt) : null
        return `Today's plans are used up across Shotgun${
          back ? ` — they're back ${back.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''
        }.`
      }
      const refused = await takeAPlan()
      if (refused) {
        setError(refused)
        return
      }
      // The results talk to the driver as "you" only when that's who planned.
      const driverName = driver && driver.id !== keys.me ? driver.name : undefined
      const settings = loadSettings()
      // A close call is two full plans, which is two plans' worth of calls — so
      // it takes a second share of the day rather than riding on the first.
      const decided = auto
        ? await planBestDriver(
            provider,
            {
              people,
              destination: dest,
              arrive: times.arrive,
              returnDepart: times.returnDepart,
              settings,
              ...(keys.me ? { meId: keys.me } : {}),
              // Votes were cast around the current driver, so they count only
              // if Shotgun lands on the same one.
              ...(votes && carpool.driverId ? { votes, votesDriverId: carpool.driverId } : {}),
            },
            setBusy,
            async () => !(await takeAPlan()),
          )
        : null
      const planned =
        decided?.planned ??
        (await runPlan(
          provider,
          {
            origin: origin as Place,
            destination: dest,
            riders,
            arrive: times.arrive,
            returnDepart: times.returnDepart,
            settings,
            seats,
            ...(driverName ? { driverName } : {}),
            ...(votes ? { votes } : {}),
          },
          setBusy,
        ))
      const next: Results = {
        bundle: {
          out: planned.out,
          ret: planned.ret,
          outInput: planned.outInput,
          retInput: planned.retInput,
          friends: planned.outInput.friends,
        },
        sel: { out: planned.selOut, ret: planned.selRet },
        combined: { out: planned.outCombined, ret: planned.retCombined },
        tz,
        computedAt: new Date(),
        venue: planned.venue,
        driverId: decided?.answer.driverId ?? (driver as Person).id,
        ...(decided ? { answer: decided.answer } : {}),
      }
      setTab('outbound')
      setResults(next)
      await saveDecisions(next)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const driverSp = plan ? peopleById.get(plan.driverId) : undefined
  const outline = (rec: Record<string, StoredDecision>, isReturn: boolean) =>
    Object.entries(rec).map(([pid, d]) => {
      const who = peopleById.get(pid)?.name ?? 'Someone'
      const spot = d.spot ? (spots[placeKey(d.spot)] ?? 'the meeting spot') : ''
      return (
        <li key={`${isReturn ? 'r' : 'o'}${pid}`}>
          <b>{who}</b> — {howPhrase(d, driverSp?.name ?? 'the driver', spot, isReturn)}
        </li>
      )
    })

  const timeline = (p: CombinedPlan, tz: string | null) => (
    <table className="timetable">
      <tbody>
        {p.timeline.map((ev, i) => (
          <tr key={i}>
            <td className="tt-time">{fmtTime(ev.time, tz)}</td>
            <td>{ev.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  /** The car's route, as the member's own browser rebuilt it — no extra calls to draw. */
  const routeMap = (m: Mine) => {
    const stops = m.out.chosen.filter((o) => o.kind !== 'full-transit' && o.meetingPoint)
    return (
      <div className="bleed plan-map">
        {provider.id === 'google' ? (
          <MapView
            plan={m.out.plan}
            driverFrom={m.origin}
            driverTo={m.venue}
            friends={m.riders}
            selectedOptions={stops}
          />
        ) : (
          <div className="shell">
            <SchematicView originName={m.origin.name} destName={m.venue.name} friends={m.riders} selectedOptions={stops} />
          </div>
        )}
      </div>
    )
  }

  const iAmDriving = !!plan && keys.me === plan.driverId
  // A rider's own leg, both ways. Null for a door pickup — there's nowhere to
  // go but outside — which is also what keeps the button off their screen.
  const riderOut =
    mine?.friend && mine.out.own && !iAmDriving ? riderRouteUrl(mine.friend, mine.out.own, mine.outInput) : null
  const riderRet =
    mine?.friend && mine.ret?.own && mine.retInput && !iAmDriving
      ? riderRouteUrl(mine.friend, mine.ret.own, mine.retInput)
      : null
  const stub =
    mine?.friend && mine.out.own
      ? stubFromPlan({
          friend: mine.friend,
          destination: mine.venue,
          outOption: mine.out.own,
          outPlan: mine.out.plan,
          retOption: mine.ret?.own,
          retPlan: mine.ret?.plan,
          riderUrl: riderOut,
          tz: mine.tz,
          demo: provider.id === 'mock',
          ...(mine.driverName ? { driverName: mine.driverName } : {}),
        })
      : null

  return (
    <section className="section">
      <LoadingOverlay message={busy} />
      <div className="section-head">
        <h2>The plan</h2>
        {plan && !carpool.stale && <span className="hint">made for {destinationName}</span>}
      </div>

      {!plan && (
        <p className="person-line">
          {keys.admin
            ? "Plan once everyone's in — you can plan again whenever someone changes their card."
            : `No plan yet — ${carpool.trip.organizerName} plans once everyone's in.`}
        </p>
      )}

      {plan && carpool.stale && (
        <div className="notice" role="status">
          <Icon name="warn" size={17} />
          <span>
            <b>{carpool.staleBecause ?? 'Something changed'} since this plan.</b>{' '}
            {keys.admin ? 'Plan again to catch up.' : `${carpool.trip.organizerName} needs to plan again.`}
          </span>
        </div>
      )}

      {plan && !results && (
        <div className={`plan-outline ${carpool.stale ? 'stale' : ''}`}>
          <p className="person-line">
            <b>{driverSp?.name ?? 'Someone'}</b> drives.
          </p>
          <ul>{outline(plan.out, false)}</ul>
          {plan.ret && (
            <>
              <p className="person-line plan-home">Heading home</p>
              <ul>{outline(plan.ret, true)}</ul>
            </>
          )}
        </div>
      )}

      {plan && !carpool.stale && !keys.me && (
        <p className="person-line">Join the carpool to see your own times.</p>
      )}

      {mine && routeMap(mine)}

      {mine && iAmDriving && (
        <div className="plan-mine">
          <div className="share-row">
            <MapsButton href={driverRouteUrl(mine.outInput, mine.out.plan)} label="my route in Maps" />
            {mine.ret && mine.retInput && (
              <MapsButton href={driverRouteUrl(mine.retInput, mine.ret.plan)} label="the way home in Maps" />
            )}
          </div>
          <div className="panel-title">Your drive</div>
          {timeline(mine.out.plan, mine.tz)}
          {mine.ret && (
            <>
              <div className="panel-title">The ride home</div>
              {timeline(mine.ret.plan, mine.tz)}
            </>
          )}
        </div>
      )}

      {stub && (
        <div className="plan-mine">
          {(riderOut || riderRet) && (
            <div className="share-row">
              {riderOut && <MapsButton href={riderOut} label="my route in Maps" />}
              {riderRet && <MapsButton href={riderRet} label="my way home in Maps" />}
            </div>
          )}
          <RiderStub data={stub} />
        </div>
      )}

      {results?.combined.out && (
        <div className="carpool-results">
          <p className="person-line">
            Change anyone's pick below and it's saved for the whole carpool as you go.
          </p>
          <ResultsView
            bundle={results.bundle}
            sel={results.sel}
            combined={results.combined}
            tab={tab}
            onTab={setTab}
            onSelect={(d, f, o) => void onPick(d, f, o)}
            providerId={provider.id}
            combinedBusy={combinedBusy}
            buildTripLink={() => carpoolUrl(id)}
            tripTz={results.tz}
            computedAt={results.computedAt}
            answer={results.answer}
            votes={votes}
          />
        </div>
      )}

      {keys.admin && (
        <button type="button" className="btn-primary" disabled={!!busy} onClick={() => void planIt()}>
          {busy ? busy.toUpperCase() : !plan ? 'PLAN THE CARPOOL' : carpool.stale ? 'PLAN AGAIN' : 'PLAN IT AGAIN'}
        </button>
      )}
      {error && <div className="error-strip">{error}</div>}
    </section>
  )
}
