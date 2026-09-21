import { useEffect, useRef, useState } from 'react'
import { QuotaError, type RoutingProvider } from '../providers/RoutingProvider'
import { googleQuotaExhausted, resetGoogleQuotaFlag } from '../providers/google'
import { clearExhausted, currentClosure, markExhausted, type Closure } from '../quota'
import type { CombinedPlan, Direction, Friend, Place, TravelOption } from '../types'
import type { PlanBundle, Selections } from '../planBundle'
import type { StoredVote } from '../carpool'
import { fromStored, fromStoredPlace, planInput, toStoredPlace, type Person } from '../people'
import {
  carpoolUrl,
  castVote,
  claimCarpool,
  planOnArrivalPending,
  replanCarpool,
  takePlanOnArrival,
  draftIsEmpty,
  type Draft,
  placeKey,
  savePlan,
  tokenFor,
  type CarpoolKeys,
  type CarpoolView,
  type NewPlan,
  type Relay,
  type RelayedOptions,
  type StoredDecision,
} from '../carpool'
import { usingOwnKey } from '../devMode'
import { loadSettings } from '../settings'
import {
  combinedFor,
  withHomeFrom,
  failuresOf,
  nextSelections,
  picked,
  planBestDriver,
  runPlan,
  tripTimes,
  type DriverAnswer,
} from '../planTrip'
import {
  decisionOf,
  matchesDecision,
  planHome,
  rebuildDirection,
  rebuildEveryone,
  rebuildHome,
  sameDecisions,
  type Decision,
  type Rebuilt,
  type VoteChoice,
} from '../engine/rebuild'
import { votePhrase } from '../engine/riderCopy'
import { driverRouteUrl, riderRouteUrl } from '../engine/mapsLink'
import { planDirection, type DirectionInput, type DirectionResult } from '../engine/optimizer'
import { resolveTripTimeZone } from '../engine/timezone'
import { deviceTimeZone, fmtTime } from '../engine/schedule'
import { stubFromPlan } from '../engine/shareText'
import RiderStub from './RiderStub'
import ResultsView from './ResultsView'
import MapView from './MapView'
import SchematicView from './SchematicView'
import Icon from './Icons'
import LoadingOverlay from './LoadingOverlay'
import VotePanel from './VotePanel'
import ClosedDialog from './ClosedDialog'

interface Props {
  id: string
  carpool: CarpoolView
  keys: CarpoolKeys
  provider: RoutingProvider
  /** Labels already looked up for the destination and people's starts, by placeKey. */
  names: Record<string, string>
  /** Options passed between pages over the carpool's socket, for voting. */
  relay: Relay
  /**
   * The carpool with the organizer's unsaved edits laid over it. Planning reads
   * this; everything that shows the saved plan reads `carpool`.
   */
  drafted: CarpoolView
  /** The organizer's unsaved edits, which a replan saves along with the plan. */
  draft: Draft | null
  onDraftSaved: () => void
  onDiscardDraft: () => void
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
 * not be kept). After a reload the same shape holds the saved plan worked out
 * again — one option per rider — until they plan again.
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

/** An option as the carpool may keep it: how, and where as a place ID and coordinates. */
function storedOf(o: TravelOption, now: number): StoredDecision {
  const d = decisionOf(o)
  const stored: StoredDecision = { kind: d.kind }
  if (d.spot) stored.spot = toStoredPlace(d.spot, now)
  if (d.riderMode) stored.riderMode = d.riderMode
  if (d.bringsOwnCar) stored.bringsOwnCar = true
  return stored
}

/**
 * Every rider's options, for handing over the socket. What's handed over is
 * theirs to gate and vote on: whether the organizer's car has a seat isn't.
 */
function relayedFrom(r: { bundle: PlanBundle }): Record<string, RelayedOptions> {
  const plain = (o: TravelOption): TravelOption => ({ ...o, noSeatReason: undefined })
  // The way there only: the way home follows whichever one they end up with.
  return Object.fromEntries(
    r.bundle.out.friendPlans.map((fp) => [
      fp.friendId,
      { out: fp.options.map(plain), ...(fp.failures?.length ? { incomplete: true } : {}) },
    ]),
  )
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

/** A saved plan's picks, by rider, in the terms a vote uses — so planning again can keep them. */
function picksOf(p: NewPlan): Record<string, VoteChoice> {
  const picks: Record<string, VoteChoice> = {}
  for (const [pid, d] of Object.entries(p.out)) picks[pid] = { out: choiceOf(d) }
  for (const [pid, d] of Object.entries(p.ret ?? {})) picks[pid] = { ...picks[pid], ret: choiceOf(d) }
  return picks
}

/**
 * Whether a new plan says what the saved one already does: the same driver and
 * everyone the same way. Saving it would tell nobody anything, and would still
 * make every member's page work its times out again.
 */
function samePlan(next: NewPlan, saved: NewPlan): boolean {
  const engine = (rec: Record<string, StoredDecision> = {}) =>
    Object.fromEntries(Object.entries(rec).map(([pid, d]) => [pid, choiceOf(d)]))
  return (
    next.driverId === saved.driverId &&
    sameDecisions(engine(next.out), engine(saved.out)) &&
    sameDecisions(engine(next.ret), engine(saved.ret))
  )
}

/** Each rider's one option, as the picks. */
const onlyOptions = (r: DirectionResult): Record<string, string> =>
  Object.fromEntries(r.friendPlans.flatMap((fp) => (fp.options[0] ? [[fp.friendId, fp.options[0].id]] : [])))

/** A Google Maps link, styled like every other share button. Keyless, so it costs nothing. */
/** The plan button when the day's routes are spent: what it's waiting for, not a spinner. */
function closedLabel(closure: Closure): string {
  return closure.scope === 'month'
    ? 'OUT OF ROUTES THIS MONTH'
    : `OUT OF ROUTES TILL ${fmtTime(closure.until).toUpperCase()}`
}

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
export default function CarpoolPlan({
  id,
  carpool,
  keys,
  provider,
  names,
  relay,
  drafted,
  draft,
  onDraftSaved,
  onDiscardDraft,
  onCarpool,
}: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [spots, setSpots] = useState<Record<string, string>>({})
  const [mine, setMine] = useState<Mine | null>(null)
  const [results, setResults] = useState<Results | null>(null)
  // Results with lookups missing aren't handed to the group until the
  // organizer says so; this remembers how to run them again.
  const [unsent, setUnsent] = useState<{ keepSaved: boolean } | null>(null)
  // Google's quota, spent: remembered on this device until it resets.
  const [closure, setClosure] = useState<Closure | null>(() => currentClosure())
  // The closed sign is the plan button's own label, plus a dialog when
  // something was pressed — never a second banner stacked on the notice the
  // page is already carrying.
  const [sayClosed, setSayClosed] = useState(false)
  const [tab, setTab] = useState<Direction>('outbound')
  const [combinedBusy, setCombinedBusy] = useState(false)
  const pickSeq = useRef(0)
  // Where a fresh plan starts on the page, so planning brings it into view.
  const planTop = useRef<HTMLDivElement | null>(null)
  const plan = carpool.plan

  /** Whether an error was Google's quota. If so, the page closes rather than showing a failure. */
  const quotaHit = (e: unknown): boolean => {
    if (!(e instanceof QuotaError) && !googleQuotaExhausted()) return false
    markExhausted()
    setClosure(currentClosure())
    return true
  }

  /** Whether the site-wide budget said no. If so, this device closes until the time it gave. */
  const budgetClosed = (v: { ok: boolean; scope?: 'day' | 'month'; resetAt?: string }): boolean => {
    if (v.ok) return false
    const until = v.resetAt ? new Date(v.resetAt) : null
    markExhausted(until && !Number.isNaN(until.getTime()) ? until : undefined, v.scope === 'month' ? 'month' : 'day')
    setClosure(currentClosure())
    return true
  }

  // Closed until a known moment, so nothing to press: it reopens on time.
  useEffect(() => {
    if (!closure) return
    const wait = Math.min(2 ** 31 - 1, Math.max(0, closure.until.getTime() - Date.now()))
    const t = window.setTimeout(() => {
      clearExhausted()
      resetGoogleQuotaFlag()
      setClosure(null)
    }, wait)
    return () => window.clearTimeout(t)
  }, [closure])

  // Voting: a rider's own options, handed over by the organizer's page or
  // worked out here. Each set says which plan it belongs to, and only a set for
  // the plan on screen is used — socket messages and re-renders don't arrive
  // in a guaranteed order, so a reset on plan change could wipe options that
  // had just landed for the new one.
  const [myOptions, setMyOptions] = useState<{
    options: RelayedOptions
    source: 'relay' | 'computed'
    basedOn: number
  } | null>(null)
  const current = myOptions && plan && myOptions.basedOn === plan.basedOn ? myOptions : null
  // The options block: open until the rider votes, folded after each vote,
  // and whatever they last made it on this plan.
  const [choicesOpen, setChoicesOpen] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const lastSent = useRef(0)
  useEffect(() => setChoicesOpen(null), [plan?.basedOn])
  // What the socket listener answers with, read at the moment a message lands
  // rather than whenever it last subscribed.
  const live = useRef({ plan, results, stale: !!carpool.stale, unsent: !!unsent, options: current })
  live.current = { plan, results, stale: !!carpool.stale, unsent: !!unsent, options: current }

  // Results stay on screen when a change overtakes them; they're only frozen
  // (see below), so nothing the organizer was looking at disappears.
  const peopleById = new Map(carpool.people.map((p) => [p.id, p]))
  const draftedById = new Map(drafted.people.map((p) => [p.id, p]))
  const hasDraft = !draftIsEmpty(draft)
  const votes = choicesOf(carpool.votes)
  const destinationName = names[placeKey(carpool.trip.destination)] ?? 'the destination'

  // Meeting spots are kept as coordinates, and named again here — the plan's
  // and the ones people voted for.
  useEffect(() => {
    const voted = Object.values(carpool.votes ?? {}).flatMap((v) => (v.ret ? [v.out, v.ret] : [v.out]))
    const all = [...Object.values(plan?.out ?? {}), ...Object.values(plan?.ret ?? {}), ...voted]
    for (const d of all) {
      if (!d.spot) continue
      const spot = d.spot
      void provider.placeLabel(spot, 'name').then((label) =>
        setSpots((s) => (s[placeKey(spot)] === label ? s : { ...s, [placeKey(spot)]: label })),
      )
    }
  }, [plan, carpool.votes, provider])

  // A trip just saved from the form arrives here to be planned straight away —
  // once the page's own place names are in, so the results never read
  // "Priya's start". Names always arrive (a failed lookup falls back to
  // coordinates); the timer only covers a lookup that never answers.
  const arrival = useRef<{ started: boolean; since: number }>({ started: false, since: Date.now() })
  const [arrivalTick, setArrivalTick] = useState(0)
  useEffect(() => {
    if (arrival.current.started || !keys.admin || plan || busy || !planOnArrivalPending(id)) return
    const wanted = [carpool.trip.destination, ...carpool.people.flatMap((sp) => (sp.start ? [sp.start] : []))]
    const named = wanted.every((place) => names[placeKey(place)])
    if (!named && Date.now() - arrival.current.since < 5000) {
      const t = window.setTimeout(() => setArrivalTick((n) => n + 1), 250)
      return () => window.clearTimeout(t)
    }
    arrival.current.started = true
    takePlanOnArrival(id)
    void planIt()
    // planIt reads the carpool as it stands; these are what decide whether it's time.
  }, [names, keys.admin, plan, busy, id, arrivalTick])

  /** The organizer's page hands every rider their options. Nothing is kept on the way. */
  const sendOptions = (r: Results, basedOn: number) => {
    if (!keys.admin) return
    relay.send({ type: 'options', token: keys.admin, basedOn, riders: relayedFrom(r) })
    lastSent.current = Date.now()
  }

  useEffect(
    () =>
      relay.listen((msg) => {
        if (msg.type === 'options') {
          const own = keys.me ? msg.riders[keys.me] : undefined
          // Never let a late message for an older plan replace a newer set.
          if (own) {
            setMyOptions((prev) =>
              prev && prev.basedOn > msg.basedOn ? prev : { options: own, source: 'relay', basedOn: msg.basedOn },
            )
          }
          return
        }
        // Someone wants theirs. Answered at most every few seconds, and only
        // with results that still match the carpool — never a plan that wasn't sent.
        const { results: r, plan: p, stale, unsent: held } = live.current
        if (r && p && !stale && !held && Date.now() - lastSent.current > 4000) sendOptions(r, p.basedOn)
      }),
    // Everything else it needs comes from `live`, so it subscribes once per socket and person.
    [relay, keys.me, keys.admin],
  )

  /** A person as they'll be planned: the organizer's draft of their card, if there is one. */
  const personOf = (id: string): Person | undefined => {
    const sp = draftedById.get(id)
    return sp ? fromStored(sp, sp.start ? names[placeKey(sp.start)] : undefined) : undefined
  }

  const destination = (): Place =>
    fromStoredPlace(drafted.trip.destination, 'the destination', names[placeKey(drafted.trip.destination)])

  async function zone(place: Place): Promise<string | null> {
    try {
      return await resolveTripTimeZone(place.location, deviceTimeZone(), () => provider.timeZoneAt(place.location, new Date()))
    } catch {
      return null
    }
  }

  /**
   * A saved plan, ready to work out again: everyone's places named, both
   * directions framed as planning framed them, and each rider's way there —
   * the way home follows it, whatever an older plan stored for it. Null when
   * the trip doesn't add up any more — no driver's start, a date that won't
   * parse.
   */
  async function savedTrip(p: NonNullable<CarpoolView['plan']>, readerId: string | undefined) {
    // Names go into the times (and the ticket), so wait for them. The page
    // has usually asked already, and the provider answers repeats itself.
    const people = await Promise.all(
      carpool.people.map(async (sp) =>
        fromStored(sp, sp.start ? await provider.placeLabel(sp.start, 'address') : undefined),
      ),
    )
    const driver = people.find((x) => x.id === p.driverId)
    const { origin, friends } = planInput(people, p.driverId)
    if (!driver || !origin) return null
    const dest = fromStoredPlace(
      carpool.trip.destination,
      'the destination',
      await provider.placeLabel(carpool.trip.destination, 'name'),
    )
    const venue = fromStoredPlace(p.venue, dest.name, dest.name)
    const tz = await zone(dest)
    const times = tripTimes(carpool.trip, tz)
    if (!times.ok) return null
    const decisions = async (rec: Record<string, StoredDecision>) => {
      const out: Record<string, Decision> = {}
      for (const [pid, d] of Object.entries(rec)) {
        const decision = choiceOf(d)
        if (d.spot) decision.spot = fromStoredPlace(d.spot, 'the meeting spot', await provider.placeLabel(d.spot, 'name'))
        out[pid] = decision
      }
      return out
    }
    // Times talk to the driver as "you" only when that's who is reading.
    const driverName = readerId === p.driverId ? undefined : driver.name
    const riders = friends.filter((f) => f.place)
    const common = {
      friends: riders,
      settings: loadSettings(),
      roundTrip: !!times.returnDepart,
      ...(driverName ? { driverName } : {}),
    }
    const outInput: DirectionInput = {
      ...common,
      direction: 'outbound',
      driverFrom: origin,
      driverTo: venue,
      arriveBy: times.arrive,
    }
    const retInput: DirectionInput | undefined =
      p.ret && times.returnDepart
        ? { ...common, direction: 'return', driverFrom: venue, driverTo: origin, departAt: times.returnDepart }
        : undefined
    return {
      outInput,
      retInput,
      out: await decisions(p.out),
      tz,
      dest,
      venue,
      origin,
      riders,
      driverName,
    }
  }

  // A member's own view: the car's route through the planned stops and their
  // own leg, looked up again now — never kept.
  const basedOn = plan?.basedOn
  const showingResults = !!results
  useEffect(() => {
    setMine(null)
    // The organizer gets the whole plan back instead (below), and anyone
    // looking at full results already has every time.
    if (!plan || carpool.stale || !keys.me || keys.admin || showingResults || closure) return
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
        if (!claim.value.ok) {
          if (!cancelled) budgetClosed(claim.value)
          return
        }
      }
      const t = await savedTrip(plan, reader)
      if (!t) return
      const who = reader === plan.driverId ? null : reader
      const out = await rebuildDirection(provider, t.outInput, t.out, who)
      // Home the way they came: the car's run back, and their own way home
      // taken from the way there just worked out.
      let ret: Rebuilt | undefined
      if (t.retInput) ret = await rebuildHome(provider, t.retInput, t.out, who, out.own)
      if (!cancelled) {
        setMine({
          out,
          ret,
          outInput: t.outInput,
          retInput: t.retInput,
          tz: t.tz,
          friend: t.riders.find((f) => f.id === reader),
          venue: t.dest,
          origin: t.origin,
          riders: t.riders,
          driverName: t.driverName,
        })
      }
    })()
      .catch((e) => {
        if (!cancelled && !quotaHit(e)) setError(`Couldn't work out your times: ${(e as Error).message}`)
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
  }, [basedOn, carpool.stale, keys.me, keys.admin, provider, showingResults, closure])

  // The organizer's page after a reload: the saved plan with every rider's way
  // and real times, worked out again as a member's own times are. Kept apart
  // from `results` for two reasons: one option each isn't a choice, so it's
  // never handed to members to vote on; and none of its lookups are the ones a
  // plan makes, so planning again from here still takes a share of the day.
  const [restored, setRestored] = useState<Results | null>(null)
  useEffect(() => {
    setRestored(null)
    // Worked out against the plan as it was saved. A change after that
    // doesn't take it away — it only freezes it, like fresh results.
    if (!plan || carpool.stale || !keys.admin || showingResults || closure) return
    const admin = keys.admin
    let cancelled = false
    let settled = false
    setBusy("Working out everyone's times…")
    ;(async () => {
      if (provider.id === 'google' && !usingOwnKey()) {
        const claim = await claimCarpool(id, 'rebuild', admin)
        if (!claim.ok) {
          if (!cancelled) setError(claim.error)
          return
        }
        if (!claim.value.ok) {
          if (!cancelled) budgetClosed(claim.value)
          return
        }
      }
      const t = await savedTrip(plan, keys.me)
      if (!t) return
      const out = await rebuildEveryone(provider, t.outInput, t.out)
      const picks = out.result.friendPlans.flatMap((fp) => fp.options.slice(0, 1))
      const ret = t.retInput ? await planHome(provider, t.retInput, picks) : undefined
      if (cancelled) return
      setRestored({
        bundle: { out: out.result, ret: ret?.result, outInput: t.outInput, retInput: t.retInput, friends: t.riders },
        sel: { out: onlyOptions(out.result), ret: ret?.sel ?? {} },
        combined: { out: out.plan, ret: ret?.plan },
        tz: t.tz,
        computedAt: new Date(plan.plannedAt),
        venue: t.venue,
        driverId: plan.driverId,
      })
    })()
      .catch((e) => {
        if (!cancelled && !quotaHit(e)) setError(`Couldn't bring the plan back: ${(e as Error).message}`)
      })
      .finally(() => {
        settled = true
        if (!cancelled) setBusy(null)
      })
    return () => {
      cancelled = true
      // Only a run still going owns the overlay; a plan started since has its own.
      if (!settled) setBusy(null)
    }
    // As above: the plan's version stands in for the plan.
  }, [basedOn, keys.admin, provider, showingResults, closure])

  // A rider's options cost nothing when the organizer's page is open with the
  // plan, so this page asks it as soon as it has the rider's times — once per
  // plan. The socket may still be connecting, so it keeps trying for a few
  // seconds, then gives the answer two; no answer, and the rider gets a button.
  const askFor =
    mine?.friend && plan && keys.me !== plan.driverId && !carpool.stale ? `${mine.friend.id}@${plan.basedOn}` : null
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    if (!askFor) return
    let timer: number | undefined
    let tries = 0
    const ask = () => {
      if (live.current.options) {
        setAsking(false)
      } else if (relay.send({ type: 'want-options' }) || ++tries >= 20) {
        timer = window.setTimeout(() => setAsking(false), 2000)
      } else {
        timer = window.setTimeout(ask, 250)
      }
    }
    setAsking(true)
    ask()
    return () => {
      window.clearTimeout(timer)
      setAsking(false)
    }
  }, [askFor, relay])

  /** Results as the carpool keeps them: who drives, and each rider's pick as a decision. */
  function planOf(r: Results): NewPlan {
    const now = Date.now()
    const keep = (options: TravelOption[]) => Object.fromEntries(options.map((o) => [o.friendId, storedOf(o, now)]))
    const next: NewPlan = {
      driverId: r.driverId,
      venue: toStoredPlace(r.venue, now),
      out: keep(picked(r.bundle.out, r.sel.out)),
    }
    if (r.bundle.ret) next.ret = keep(picked(r.bundle.ret, r.sel.ret))
    return next
  }

  async function saveDecisions(r: Results): Promise<CarpoolView | null> {
    if (!keys.admin) return null
    const saved = await savePlan(id, planOf(r), keys.admin)
    if (!saved.ok) {
      setError(saved.error)
      return null
    }
    onCarpool(saved.value)
    return saved.value
  }

  /**
   * A rider's options, worked out in this browser because the organizer's page
   * didn't hand them over. It costs a share of the carpool's day.
   */
  async function computeMyOptions() {
    const me = mine?.friend
    if (!mine || !me || !keys.me || live.current.options) return
    // Pressed while the day's routes are spent: say so where the press was.
    if (closure) {
      setSayClosed(true)
      return
    }
    const token = tokenFor(keys, keys.me)
    setError(null)
    if (provider.id === 'google' && !usingOwnKey()) {
      const claim = token ? await claimCarpool(id, 'options', token) : null
      if (!claim?.ok) {
        setError(claim?.error ?? "Couldn't work out your options.")
        return
      }
      if (budgetClosed(claim.value)) {
        setSayClosed(true)
        return
      }
    }
    setBusy('Working out your options…')
    try {
      // The same search the organizer's plan ran, for one rider: every way
      // there. The way home follows whichever one they vote for.
      const out = await planDirection(provider, { ...mine.outInput, friends: [me] }, setBusy)
      const found = out.friendPlans[0]
      // The organizer's answer may have landed meanwhile; it's the same plan either way.
      if (!live.current.options && plan) {
        setMyOptions({
          options: { out: found?.options ?? [], ...(found?.failures?.length ? { incomplete: true } : {}) },
          source: 'computed',
          basedOn: plan.basedOn,
        })
      }
    } catch (e) {
      if (!quotaHit(e)) setError(`Couldn't work out your options: ${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  async function vote(out: TravelOption) {
    const token = keys.me ? tokenFor(keys, keys.me) : undefined
    if (!keys.me || !token) return
    setSaving(true)
    const r = await castVote(id, keys.me, { out: storedOf(out, Date.now()) }, token)
    setSaving(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    onCarpool(r.value)
    setChoicesOpen(false)
  }

  async function withdrawVote() {
    const token = keys.me ? tokenFor(keys, keys.me) : undefined
    if (!keys.me || !token) return
    setSaving(true)
    const r = await castVote(id, keys.me, null, token)
    setSaving(false)
    if (r.ok) onCarpool(r.value)
    else setError(r.error)
  }

  async function saveReplan(d: Draft, r: Results): Promise<CarpoolView | null> {
    if (!keys.admin) return null
    const change = {
      ...(d.trip ? { trip: d.trip } : {}),
      ...(d.driverId !== undefined ? { driverId: d.driverId } : {}),
      ...(Object.keys(d.people).length ? { people: Object.values(d.people) } : {}),
      ...(d.removed.length ? { removed: d.removed } : {}),
      plan: planOf(r),
    }
    const saved = await replanCarpool(id, change, keys.admin)
    if (!saved.ok) {
      setError(saved.error)
      return null
    }
    onCarpool(saved.value)
    onDraftSaved()
    return saved.value
  }

  /** The organizer changed a pick: the car's plan again, then the carpool's copy. */
  async function onPick(dir: Direction, friendId: string, optionId: string) {
    // Frozen results: a pick would save a plan that ignores what changed. A
    // plan that wasn't sent was made with the draft, so its picks can change —
    // they just wait to be sent with it.
    if (!results || carpool.stale || (hasDraft && !unsent)) return
    const { bundle, sel, dirty } = nextSelections(results.bundle, results.sel, dir, friendId, optionId)
    if (!dirty.size) return
    setResults({ ...results, bundle, sel })
    const seq = ++pickSeq.current
    setCombinedBusy(true)
    try {
      const patch = await combinedFor(provider, bundle, sel, dirty)
      if (seq !== pickSeq.current) return
      const next = { ...results, bundle: withHomeFrom(bundle, patch), sel, combined: { ...results.combined, ...patch } }
      setResults(next)
      if (!unsent) await saveDecisions(next)
    } catch (e) {
      if (seq === pickSeq.current && !quotaHit(e)) setError((e as Error).message)
    } finally {
      if (seq === pickSeq.current) setCombinedBusy(false)
    }
  }

  /**
   * Plans the carpool. `keepSaved` is the saved plan's page asking for every
   * option back: the same driver, and each rider's saved way stays their pick
   * wherever it still exists.
   */
  async function planIt(keepSaved = false) {
    if (!keys.admin) return
    setError(null)
    // Closed until the budget resets; the page reopens on its own when it does.
    const closed = currentClosure()
    if (closed) {
      setClosure(closed)
      setSayClosed(true)
      return
    }
    resetGoogleQuotaFlag()
    const kept = keepSaved && plan && !carpool.stale && !hasDraft ? plan : null
    // Left to Shotgun, every plan re-decides: people join and change their
    // minds between one press and the next. Asking to see the options again
    // isn't asking who should drive.
    const auto = !kept && !!drafted.trip.autoDriver
    const people = drafted.people.map((sp) => personOf(sp.id) as Person)
    const driver = kept ? personOf(kept.driverId) : drafted.driverId && !auto ? personOf(drafted.driverId) : undefined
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
    let shown = false
    try {
      const tz = await zone(dest)
      const times = tripTimes(drafted.trip, tz)
      if (!times.ok) {
        setError(times.error)
        return
      }
      // Within this carpool's daily cap, and from the same shared budget as the
      // planner: a carpool's plan is a plan. Demo data and a developer's own
      // key spend nothing of the deployment's. Returns what to tell the
      // organizer, or null when the plan may go ahead.
      const spends = provider.id === 'google' && !usingOwnKey()
      // Whether the plan may go ahead. A refusal has already been shown: the
      // trip's own daily cap as an error, the site's budget as the closed line.
      const takeAPlan = async (quiet = false): Promise<boolean> => {
        if (!spends) return true
        const claim = await claimCarpool(id, 'plan', keys.admin as string)
        if (!claim.ok) {
          if (!quiet) setError(claim.error)
          return false
        }
        return !budgetClosed(claim.value)
      }
      // Current results with nothing changed since this session planned: every
      // lookup is still in the provider's cache, so planning again spends
      // nothing and takes nothing from the day.
      const cached = !!results && !carpool.stale && !hasDraft
      if (!cached && !(await takeAPlan())) return
      // Only now: a plan refused for the day would have flashed the overlay up
      // and straight back down.
      setBusy('Firing up…')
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
              // Votes were cast around the saved driver, so they count only if
              // Shotgun lands on the same one.
              ...(votes && carpool.driverId ? { votes, votesDriverId: carpool.driverId } : {}),
            },
            setBusy,
            cached ? undefined : () => takeAPlan(true),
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
            // A draft that changes the driver makes the votes about another car.
            ...(votes && driver?.id === carpool.driverId ? { votes } : {}),
            ...(kept ? { picks: picksOf(kept) } : {}),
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
      shown = true
      // Lookups that didn't come back leave options missing, and the picks may
      // have fallen back to something nobody would choose. That stays on this
      // page until the organizer tries again or sends it as it is.
      if (failuresOf(next.bundle).length) {
        setUnsent({ keepSaved: !!kept })
        return
      }
      setUnsent(null)
      await share(next)
    } catch (e) {
      if (!quotaHit(e)) setError((e as Error).message)
    } finally {
      setBusy(null)
      // The button is at the foot of everything the plan just replaced: bring
      // its top into view, as the planner does — once it's saved, so the
      // notices above it have already gone.
      if (shown) requestAnimationFrame(() => planTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
  }

  /**
   * Hands a plan to the group. With a draft, its edits and the plan go to the
   * server together, so members see the new plan and never the taps before it.
   * A plan that says what the saved one does isn't saved again: members' pages
   * would only work out the same times twice. Its options still go round.
   */
  async function share(next: Results) {
    const unchanged = !hasDraft && !!plan && !carpool.stale && samePlan(planOf(next), plan)
    const saved = hasDraft && draft ? await saveReplan(draft, next) : unchanged ? carpool : await saveDecisions(next)
    if (saved?.plan) sendOptions(next, saved.plan.basedOn)
    return saved
  }

  async function sendAnyway() {
    if (!results) return
    setBusy('Sending the plan…')
    try {
      if (await share(results)) setUnsent(null)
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

  /** Everyone's votes in a few words — where the page has no option cards to tag them on. */
  const voteList = () => {
    if (!carpool.votes || !Object.keys(carpool.votes).length) return null
    const driverWord = driverSp?.name ?? 'the driver'
    const at = (d: StoredDecision) => (d.spot ? (spots[placeKey(d.spot)] ?? 'the meeting spot') : '')
    return (
      <>
        <p className="person-line plan-home">What people voted for</p>
        <ul>
          {Object.entries(carpool.votes).map(([pid, v]) => (
            <li key={`v${pid}`}>
              <b>{peopleById.get(pid)?.name ?? 'Someone'}</b> — {howPhrase(v.out, driverWord, at(v.out), false)}
            </li>
          ))}
        </ul>
      </>
    )
  }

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

  // What the organizer's results area shows: a plan made in this session, or
  // the saved one worked out again after a reload.
  const view = results ?? restored
  const viewNote = (() => {
    if (!view) return null
    if (unsent && results) return 'Nothing here is shared until you send it.'
    if (hasDraft) {
      return results
        ? 'These options are from the current plan. Replan to see them with your changes.'
        : 'This is the current plan. Replan to see it with your changes.'
    }
    if (carpool.stale) {
      return `${carpool.staleBecause ?? 'Something changed'} — ${results ? 'these options are' : 'this plan is'} from before. Replan to update ${results ? 'them' : 'it'}.`
    }
    return results
      ? "Change anyone's pick below and it's saved for the whole carpool as you go."
      : 'Showing the saved plan. Every other option comes back when you plan again.'
  })()

  /**
   * Every reason the saved plan is behind, as one sentence. Two of them can be
   * true at once — someone joined, and the organizer has edits nobody else has
   * seen — and one press of one button clears both, so they say so together
   * instead of bracketing the plan with a warning at each end.
   */
  const outOfDate = (() => {
    // The server writes `staleBecause` as a fragment: "Nina joined".
    const because = plan && carpool.stale ? (carpool.staleBecause ?? 'Something changed') : null
    const drafted = keys.admin && hasDraft
    if (because && drafted) {
      return { lead: `${because} and your changes aren't live yet`, rest: 'nobody sees any of it until you replan.' }
    }
    if (because) {
      return {
        lead: `${because} since this plan`,
        rest: keys.admin ? 'plan again to catch up.' : `${carpool.trip.organizerName} needs to plan again.`,
      }
    }
    // Nothing planned yet: there is nothing to re-do, only to do.
    if (drafted) {
      return {
        lead: "Your changes aren't live yet",
        rest: `nobody else sees them until you ${plan ? 'replan' : 'plan'}.`,
      }
    }
    return null
  })()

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

  // The rider's vote, in their words, from what's saved: it reads right even
  // when the option it was for isn't on this page's list.
  const myVote = keys.me ? votes?.[keys.me] : undefined
  const myStoredVote = keys.me ? carpool.votes?.[keys.me] : undefined
  const driverWord = mine?.driverName ?? driverSp?.name ?? 'the driver'
  const myVotePhrase = (() => {
    if (!myStoredVote) return undefined
    const d = myStoredVote.out
    const listed = myVote?.out ? current?.options.out.find((o) => matchesDecision(o, myVote.out!)) : undefined
    const spot = listed?.meetingPoint?.name ?? (d.spot ? spots[placeKey(d.spot)] : undefined) ?? 'the meeting spot'
    return votePhrase(d, driverWord, spot)
  })()
  const optionsOpen = choicesOpen ?? !myVote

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

      {/* The draft's own louder treatment, amber and full strength, goes with
          the state that carries a way out of it. */}
      {outOfDate && (
        <div className={`notice ${keys.admin && hasDraft ? 'draft-bar' : ''}`} role="status">
          <Icon name="warn" size={17} />
          <span>
            <b>{outOfDate.lead}</b> — {outOfDate.rest}
          </span>
          {keys.admin && hasDraft && (
            <>
              <span className="flex-spacer" />
              <button type="button" className="btn-quiet" disabled={!!busy} onClick={onDiscardDraft}>
                discard
              </button>
            </>
          )}
        </div>
      )}

      {plan && !view && (
        <div className={`plan-outline ${carpool.stale ? 'stale' : ''}`}>
          <p className="person-line">
            <b>{driverSp?.name ?? 'Someone'}</b> drives.
          </p>
          <ul>{outline(plan.out, false)}</ul>
          {plan.ret && (
            <>
              <p className="person-line plan-home">Heading home</p>
              {/* The way home follows the way there — even for a plan saved before it did. */}
              <ul>{outline(plan.out, true)}</ul>
            </>
          )}
          {voteList()}
        </div>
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

      {/* A rider's page, top to bottom: the map, their Maps links, how they'd
          rather travel, and their ticket. */}
      {mine?.friend && !iAmDriving && (
        <div className="plan-mine">
          {(riderOut || riderRet) && (
            <div className="share-row">
              {riderOut && <MapsButton href={riderOut} label="my route in Maps" />}
              {riderRet && <MapsButton href={riderRet} label="my way home in Maps" />}
            </div>
          )}
          {!results && !carpool.stale && (
            <VotePanel
              options={current?.options ?? null}
              asking={asking}
              incompleteNote={
                current?.source === 'computed'
                  ? "Some of your options couldn't be checked — your vote still counts."
                  : `Some of your options couldn't be checked when ${carpool.trip.organizerName} planned — your vote still counts.`
              }
              friendName={mine.friend.name}
              organizerName={carpool.trip.organizerName}
              driverName={driverWord}
              roundTrip={!!mine.retInput}
              vote={myVote}
              votePhrase={myVotePhrase}
              open={optionsOpen}
              onToggle={() => setChoicesOpen(!optionsOpen)}
              onSeeOptions={() => {
                setChoicesOpen(true)
                void computeMyOptions()
              }}
              busy={!!busy}
              saving={saving}
              onVote={(o) => void vote(o)}
              onWithdraw={() => void withdrawVote()}
            />
          )}
          {stub && <RiderStub data={stub} />}
        </div>
      )}

      <div ref={planTop} />

      {keys.admin && results && unsent && (
        <div className="notice draft-bar" role="status">
          <Icon name="warn" size={17} />
          <span>
            <b>Some lookups failed, so this plan wasn't sent.</b>
          </span>
          <span className="flex-spacer" />
          <button type="button" className="btn-quiet" disabled={!!busy} onClick={() => void planIt(unsent.keepSaved)}>
            try again
          </button>
          {!carpool.stale && (
            <button type="button" className="btn-quiet" disabled={!!busy} onClick={() => void sendAnyway()}>
              send anyway
            </button>
          )}
        </div>
      )}

      {closure && sayClosed && <ClosedDialog closure={closure} onClose={() => setSayClosed(false)} />}

      {view?.combined.out && (
        <div
          className={`carpool-results ${carpool.stale || (hasDraft && !unsent) ? 'frozen' : ''} ${results ? '' : 'rebuilt'}`}
        >
          {!results && !carpool.stale && !hasDraft ? (
            <div className="rebuilt-bar">
              <p className="person-line">{viewNote}</p>
              <button type="button" className="btn-secondary" disabled={!!busy || !!closure} onClick={() => void planIt(true)}>
                See every option
              </button>
            </div>
          ) : (
            <p className="person-line">{viewNote}</p>
          )}
          {/* Fresh results tag votes on the options; the saved plan has one
              option each, so a vote for another way is only visible here. */}
          {!results && Object.keys(carpool.votes ?? {}).length > 0 && <div className="plan-outline">{voteList()}</div>}
          <ResultsView
            bundle={view.bundle}
            sel={view.sel}
            combined={view.combined}
            tab={tab}
            onTab={setTab}
            onSelect={(d, f, o) => void onPick(d, f, o)}
            providerId={provider.id}
            combinedBusy={combinedBusy}
            buildTripLink={() => carpoolUrl(id)}
            tripTz={view.tz}
            computedAt={view.computedAt}
            answer={view.answer}
            votes={votes}
            rebuilt={!results}
            frozen={!!carpool.stale || (hasDraft && !unsent)}
          />
        </div>
      )}

      {keys.admin && (
        <button
          type="button"
          className={`btn-primary ${closure ? 'spent' : ''}`}
          disabled={!!busy || !!closure}
          onClick={() => void planIt()}
        >
          {/* Nothing planned comes first: a trip nobody has planned can't be
              replanned, whatever the organizer has changed since. */}
          {busy
            ? busy.toUpperCase()
            : closure
              ? closedLabel(closure)
              : !plan
                ? 'PLAN THE CARPOOL'
                : hasDraft
                  ? 'REPLAN WITH YOUR CHANGES'
                  : carpool.stale
                    ? 'PLAN AGAIN'
                    : 'PLAN IT AGAIN'}
        </button>
      )}
      {error && <div className="error-strip">{error}</div>}
    </section>
  )
}
