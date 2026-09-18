import { useState } from 'react'
import type { CombinedPlan, Direction, TravelOption } from '../types'
import type { DirectionInput, DirectionResult } from '../engine/optimizer'
import type { PlanBundle, Selections } from '../planBundle'
import { failuresOf, type DriverAnswer, type RiderFailure } from '../planTrip'
import { matchesDecision, type VoteChoice } from '../engine/rebuild'
import { fmtDayTime, fmtDur, fmtMiles, fmtTime, fmtUSD, tzAbbrev } from '../engine/schedule'
import { stubFromPlan } from '../engine/shareText'
import { driverRouteUrl, riderRouteUrl } from '../engine/mapsLink'
import { voice } from '../engine/voice'
import { googleTollsError, googleTollsUnavailable } from '../providers/google'
import ShareButton from './ShareButton'
import { friendColor } from './PeopleEditor'
import OptionCard from './OptionCard'
import Dot from './Dot'
import MapView from './MapView'
import SchematicView from './SchematicView'
import type { RiderStubData } from './RiderStub'
import TicketDialog from './TicketDialog'
import Icon, { type IconName } from './Icons'

const EVENT_ICON: Record<string, IconName> = {
  depart: 'car',
  drive: 'car',
  taxi: 'cab',
  transit: 'bus',
  pickup: 'handoff',
  dropoff: 'handoff',
  arrive: 'flag',
}

/**
 * Shotgun's answer to who should drive, and who it was between.
 *
 * No figures of its own. Everything below already tells the trip's time the way
 * the app tells it — per direction, the driver's drive in the meter and each
 * rider's own total on their card — and the first version of this line invented
 * a vocabulary nothing else used: both legs added together, then added up again
 * across four people. A day trip came out as "the group spends 15 hr 05 min on
 * the road", which is true person-hours and reads as a fortnight in a car.
 * Itay, seeing it live: "that's just a scary number that is confusing", and
 * then: the times we already show are perfect, don't add to them.
 *
 * So this says who, and whether it was a close-run thing — which is exactly
 * what `exact` means, since the runner-up is only planned in full when the
 * screen can't separate the two.
 */
function DriverVerdict({ answer: a, youDrive }: { answer: DriverAnswer; youDrive: boolean }) {
  const runnerUp = a.runnerUp
  return (
    <div className="verdict">
      <Icon name="wheel" size={17} />
      <span>
        <b>
          Shotgun says {youDrive ? 'you' : a.driverName} drive{youDrive ? '' : 's'}.
        </b>
        {runnerUp &&
          (a.exact
            ? ` It was close: ${runnerUp.name}'s plan came out just behind.`
            : ` ${runnerUp.name} was the next best.`)}
      </span>
    </div>
  )
}

interface Props {
  bundle: PlanBundle
  sel: Selections
  combined: { out?: CombinedPlan; ret?: CombinedPlan }
  tab: Direction
  onTab: (d: Direction) => void
  onSelect: (dir: Direction, friendId: string, optionId: string) => void
  providerId: 'google' | 'mock'
  combinedBusy: boolean
  /** When this plan was computed — changes visibly on every re-run. */
  computedAt?: Date | null
  buildTripLink: () => string
  tripTz: string | null
  /** Set when Shotgun was asked who should drive — see whoDrives.ts. */
  answer?: DriverAnswer | null
  /** A carpool's votes, by rider: each one goes to the top of that rider's list, tagged. */
  votes?: Record<string, VoteChoice>
  /**
   * A saved plan worked out again (engine/rebuild.ts), not a fresh one: each
   * rider has only the way they were given, so there's no BEST to point at and
   * nothing to pick between.
   */
  rebuilt?: boolean
  /** Nothing here can be picked just now: a draft or a change is waiting on a replan. */
  frozen?: boolean
}

/**
 * Options come pre-sorted by score, so the top one is the pick — unless the
 * outbound choice made it impossible or left a car behind, in which case the
 * BEST badge belongs on the best option that actually works.
 */
/**
 * How many ways in to show before folding the rest away.
 *
 * A rider with every mode on gets eight options, and the tail is reliably the
 * absurd end of the list — a six-hour backtrack, a cab across a ferry. They are
 * ranked last correctly and they are worth keeping (Itay: "it's just a possible
 * route which is not considered by the user immediately"), but they shouldn't
 * be the reason the page is a wall of cards.
 */
const VISIBLE_OPTIONS = 3

/**
 * Tolls on the leg that reached a stop, matched to its timeline row. Only the
 * driver's own pickup and drop-off rows carry one, and only when the leg
 * actually cost something.
 */
function tollAtStop(plan: CombinedPlan, ev: CombinedPlan['timeline'][number]): number | null {
  if (ev.who !== 'driver' || (ev.icon !== 'pickup' && ev.icon !== 'dropoff')) return null
  const stop = plan.stops.find((st) => st.time.getTime() === ev.time.getTime())
  return stop?.tollsUSD && stop.tollsUSD > 0 ? stop.tollsUSD : null
}

/**
 * Who's missing options, in one sentence. What failed goes to the console;
 * nobody reads past the first line of a warning.
 */
function missingFor(failed: RiderFailure[]): string {
  const names = [...new Set(failed.map((f) => f.name))]
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
  return `Some options are missing for ${list}.`
}

function recommendedId(options: TravelOption[]): string | undefined {
  return options.find((o) => !o.noSeatReason)?.id
}

function selectedOption(
  dirRes: DirectionResult | undefined,
  m: Record<string, string>,
  friendId: string,
) {
  return dirRes?.friendPlans
    .find((p) => p.friendId === friendId)
    ?.options.find((o) => o.id === m[friendId])
}

export default function ResultsView({
  bundle,
  sel,
  combined,
  tab,
  onTab,
  onSelect,
  providerId,
  combinedBusy,
  computedAt,
  buildTripLink,
  tripTz,
  answer,
  votes,
  rebuilt,
  frozen,
}: Props) {
  // Keyed by direction and rider: expanding one rider's tail shouldn't expand
  // everyone's, and the outbound and return lists are separate questions.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // Riders folded to just their pick, so a settled plan isn't a wall of cards.
  // A fresh plan opens everyone; picking for a rider folds them; results that
  // can't be picked from fold everyone. Any rider opens again on a tap. The
  // taps belong to the plan and freeze they were made on: a new plan starts
  // over, and results that thaw untouched come back as they were.
  const foldKey = `${computedAt?.getTime() ?? ''}:${!!frozen}`
  const [folds, setFolds] = useState<{ key: string; riders: Record<string, boolean> }>({ key: foldKey, riders: {} })
  const folded = (friendId: string) => (folds.key === foldKey ? folds.riders[friendId] : undefined) ?? !!frozen
  const setFolded = (friendId: string, on: boolean) =>
    setFolds((f) => ({ key: foldKey, riders: { ...(f.key === foldKey ? f.riders : {}), [friendId]: on } }))
  // Built when the button is pressed, from the picks on screen at that moment.
  const [ticket, setTicket] = useState<{ name: string; stub: RiderStubData } | null>(
    null,
  )
  const isReturn = tab === 'return' && !!bundle.ret
  const dirRes: DirectionResult = isReturn ? (bundle.ret as DirectionResult) : bundle.out
  const input: DirectionInput = isReturn ? (bundle.retInput as DirectionInput) : bundle.outInput
  const plan = isReturn ? combined.ret : combined.out
  const selMap = isReturn ? sel.ret : sel.out
  const dir: Direction = isReturn ? 'return' : 'outbound'

  const selectedOptions = dirRes.friendPlans
    .map((fp) => fp.options.find((o) => o.id === selMap[fp.friendId]))
    .filter((o): o is TravelOption => !!o)
  const riders = selectedOptions.filter((o) => o.kind !== 'full-transit')

  const blind = `${input.driverFrom.name.toUpperCase()} >>> ${input.driverTo.name.toUpperCase()}`
  const d = voice(bundle.outInput.driverName)
  // Both directions at once: a failure on the tab nobody's looking at is still a hole in the plan.
  const failed = failuresOf(bundle)

  return (
    <section className="section">
      {answer && <DriverVerdict answer={answer} youDrive={d.self} />}

      {/* the meter */}
      <div className="meter">
        <div className="blind">
          {blind} · {plan ? fmtDayTime(plan.depart, tripTz).split(' ')[0] : ''} ·{' '}
          {bundle.friends.length} RIDER{bundle.friends.length === 1 ? '' : 'S'}
          {computedAt && (
            <span className="computed-at" title="When this plan was worked out">
              PLANNED {fmtTime(computedAt)}
            </span>
          )}
        </div>
        {plan && (
          <div className="readout">
            <div className="cell">
              <div className="cell-lab">DEPART</div>
              <div className="cell-val">{fmtTime(plan.depart, tripTz).replace(/\s?[AP]M/, '')}</div>
              <div className="cell-sub">{fmtDayTime(plan.depart, tripTz)}</div>
            </div>
            <div className="cell">
              <div className="cell-lab">ARRIVE</div>
              <div className="cell-val">{fmtTime(plan.arrive, tripTz).replace(/\s?[AP]M/, '')}</div>
              <div className="cell-sub">
                {tripTz ? tzAbbrev(tripTz, plan.arrive) : fmtDayTime(plan.arrive, tripTz)}
              </div>
            </div>
            <div className="cell">
              <div className="cell-lab">DRIVE</div>
              <div className="cell-val">{Math.round(plan.driverRoute.durationMin)}</div>
              <div className="cell-sub">
                min
                <Dot />
                {fmtMiles(plan.driverRoute.distanceKm)}
              </div>
            </div>
            <div className="cell">
              <div className="cell-lab">EACH</div>
              <div className="cell-val green">{plan.costPerPersonUSD.toFixed(2)}</div>
              <div className="cell-sub">gas + tolls</div>
            </div>
          </div>
        )}
      </div>

      <div className="share-row">
        <ShareButton label="copy trip link" icon="link" buildText={buildTripLink} />
        {plan && (
          <a
            className="share-btn"
            href={driverRouteUrl(input, plan)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="nav" size={15} />
            {d.self ? 'my' : d.whose} route in Maps
          </a>
        )}
      </div>

      {failed.length > 0 && (
        <div className="degraded-strip failures-summary">
          <Icon name="warn" size={15} />
          <span>
            <b>{missingFor(failed)}</b>
          </span>
        </div>
      )}

      {bundle.ret && (
        <div className="dir-tabs">
          <button
            type="button"
            className={`dir-tab ${!isReturn ? 'active' : ''}`}
            onClick={() => onTab('outbound')}
          >
            heading out
          </button>
          <button
            type="button"
            className={`dir-tab ${isReturn ? 'active' : ''}`}
            onClick={() => onTab('return')}
          >
            ride home
          </button>
        </div>
      )}


      {/* The map sits directly under the readout, not at the foot of the page:
          it is the fastest way to understand a plan, and burying it under
          every rider's options made it the last thing anyone saw. */}
      {plan && (
        <div className="bleed" style={{ marginTop: 26 }}>
          {providerId === 'google' ? (
            <MapView
              plan={plan}
              driverFrom={input.driverFrom}
              driverTo={input.driverTo}
              friends={bundle.friends}
              selectedOptions={riders.filter((o) => o.meetingPoint)}
            />
          ) : (
            <div className="shell">
              <SchematicView
                originName={input.driverFrom.name}
                destName={input.driverTo.name}
                friends={bundle.friends}
                selectedOptions={riders.filter((o) => o.meetingPoint)}
              />
            </div>
          )}
        </div>
      )}

      <div className="results-grid" style={{ opacity: combinedBusy ? 0.6 : 1 }}>
        <div>
          {isReturn && <p className="person-line home-note">Everyone heads home the way they came.</p>}
          {dirRes.friendPlans.map((fp) => {
            const idx = bundle.friends.findIndex((f) => f.id === fp.friendId)
            const friend = bundle.friends[idx]
            if (!friend) return null
            const chosenOpt = selectedOption(dirRes, selMap, fp.friendId)
            const riderUrl = chosenOpt ? riderRouteUrl(friend, chosenOpt, input) : null
            const outOption = selectedOption(bundle.out, sel.out, fp.friendId)
            // The ticket is always the way there, so its map link has to be
            // too: built from the tab in view, a ticket sent from `ride home`
            // pointed at the driver's place while its own lines said otherwise.
            const ticketUrl = outOption ? riderRouteUrl(friend, outOption, bundle.outInput) : null
            const shareArgs = {
              friend,
              destination: bundle.outInput.driverTo,
              outOption,
              outPlan: combined.out,
              retOption: bundle.ret
                ? selectedOption(bundle.ret, sel.ret, fp.friendId)
                : undefined,
              retPlan: combined.ret,
              tz: tripTz,
              riderUrl: ticketUrl,
              demo: providerId === 'mock',
              driverName: bundle.outInput.driverName,
            }
            // The way home has one card each, following the way there: nothing to fold.
            const foldable = !isReturn && fp.options.length > 1
            const isFolded = foldable && folded(fp.friendId)
            return (
              <div className="rider" key={fp.friendId}>
                <div className="rider-head">
                  <span className="friend-bar" style={{ background: friendColor(idx) }} />
                  <h3>{friend.name}</h3>
                  <span className="from">from {friend.place?.name}</span>
                  <span className="flex-spacer" />
                  {/* Together, so on a phone they take a row of their own and split it. */}
                  <div className="rider-actions">
                    {riderUrl && (
                      <a
                        className="share-btn"
                        href={riderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Icon name="nav" size={15} />
                        their route
                      </a>
                    )}
                    {/* The ticket carries the answer, not the question: opening
                        it renders the stub straight from the URL and plans
                        nothing, so sending it to three people costs no quota. */}
                    {combined.out && shareArgs.outOption && (
                      <button
                        type="button"
                        className="share-btn"
                        onClick={() =>
                          setTicket({ name: friend.name, stub: stubFromPlan(shareArgs) })
                        }
                      >
                        <Icon name="ticket" size={15} />
                        send ticket
                      </button>
                    )}
                  </div>
                </div>

                {fp.error && <div className="error-strip">{fp.error}</div>}

                {/* A plan built on a subset has to say so. Without this the
                    missing options are simply invisible and the list reads as
                    complete — the failure mode that sent a rider home by bus
                    while his car sat in the driver's driveway. */}
                {fp.failures && fp.failures.length > 0 && (
                  <div className="degraded-strip">
                    <Icon name="warn" size={15} />
                    <span>
                      <b>Some of {friend.name}'s options are missing.</b>
                    </span>
                  </div>
                )}

                {/* The saved plan only keeps the ways it gave people, so it can't
                    say why someone has none — only that planning again looks. */}
                {rebuilt && fp.options.length === 0 && (
                  <div className="degraded-strip">
                    <Icon name="warn" size={15} />
                    <span>
                      <b>{friend.name} has no way in the saved plan.</b>
                    </span>
                  </div>
                )}

                {/* One car, and it filled up. Said plainly rather than left
                    for the reader to work out from a list of disabled cards —
                    nothing else on the page would account for the gap. */}
                {input.seats != null && !selMap[fp.friendId] && fp.options.length > 0 && (
                  <div className="degraded-strip">
                    <Icon name="warn" size={15} />
                    <span>
                      <b>
                        No seat for {friend.name} in {d.whose} car.
                      </b>
                    </span>
                  </div>
                )}

                {(() => {
                  const key = `${dir}:${fp.friendId}`
                  const open = !!expanded[key]
                  const recId = recommendedId(fp.options)
                  // A rider's own vote leads their list; everything after it
                  // keeps the ranking's order, BEST included.
                  const vote = isReturn ? undefined : votes?.[fp.friendId]?.out
                  const voted = vote ? fp.options.find((o) => matchesDecision(o, vote)) : undefined
                  const votedId = voted?.id
                  const ordered = votedId
                    ? [...fp.options.filter((o) => o.id === votedId), ...fp.options.filter((o) => o.id !== votedId)]
                    : fp.options
                  // The pick, the recommendation and the vote always stay on
                  // screen, however far down the list they sit — collapsing the
                  // tail must never hide the option someone actually chose.
                  const pinned = new Set([selMap[fp.friendId], recId, votedId].filter(Boolean))
                  // Folded is one card — their pick, or what the plan would
                  // pick for them — so there's always something to open from.
                  const one = ordered.filter((o) => o.id === selMap[fp.friendId])
                  const short = ordered.filter((o, i) => i < VISIBLE_OPTIONS || pinned.has(o.id))
                  const shown = isFolded ? (one.length ? one : ordered.slice(0, 1)) : open ? ordered : short
                  const hidden = ordered.length - shown.length
                  // One button through the three states: the pick alone, a few
                  // ways, all of them, and back. Two controls for this — a
                  // chevron in the header and a button under the cards — read
                  // as two different questions.
                  const cycle = () => {
                    if (isFolded) {
                      setFolded(fp.friendId, false)
                      if (short.length === ordered.length) setExpanded((e) => ({ ...e, [key]: true }))
                    } else if (!open) {
                      setExpanded((e) => ({ ...e, [key]: true }))
                    } else {
                      setExpanded((e) => ({ ...e, [key]: false }))
                      setFolded(fp.friendId, true)
                    }
                  }
                  return (
                    <>
                      {shown.length > 0 && (
                        <div className="line">
                          {shown.map((o) => (
                            <OptionCard
                              key={o.id}
                              option={o}
                              friendName={friend.name}
                              driverName={bundle.outInput.driverName}
                              direction={dir}
                              selected={selMap[fp.friendId] === o.id}
                              recommended={!rebuilt && !isReturn && o.id === recId}
                              voted={o.id === votedId}
                              onSelect={() => {
                                // The way home follows the way there: nothing to pick.
                                if (isReturn) return
                                onSelect(dir, fp.friendId, o.id)
                                if (!rebuilt && !frozen) setFolded(fp.friendId, true)
                              }}
                            />
                          ))}
                          {(hidden > 0 || open) && (
                            <button
                              type="button"
                              className={`more-ways ${open ? 'open' : ''}`}
                              aria-expanded={open}
                              onClick={cycle}
                            >
                              <Icon name="chevron" size={14} />
                              {open
                                ? 'show fewer ways'
                                : `${hidden} more way${hidden === 1 ? '' : 's'} for ${friend.name}`}
                            </button>
                          )}
                        </div>
                      )}
                      {/* Folded, a vote for another way still has to be seen. */}
                      {isFolded && voted && votedId !== selMap[fp.friendId] && (
                        <p className="person-line vote-line">
                          <span className="vote-tag">VOTED</span>
                          {voted.title}
                        </p>
                      )}
                    </>
                  )
                })()}
              </div>
            )
          })}
        </div>

        <aside className="side">
          {plan && (
            <>
              <div>
                <div className="panel-title">{isReturn ? 'The ride home' : 'The run'}</div>
                <table className="timetable">
                  <tbody>
                    {plan.timeline.map((ev, i) => (
                      <tr key={i}>
                        <td className="tt-time">{fmtTime(ev.time, tripTz)}</td>
                        <td className="tt-icon">
                          <Icon name={EVENT_ICON[ev.icon] ?? 'car'} size={17} />
                        </td>
                        <td>
                          {ev.who !== 'driver' && <span className="tt-who">{ev.who}</span>}
                          {ev.text}
                          {/* Tolls on the leg that reached this stop — real
                              attribution, straight off the route. */}
                          {tollAtStop(plan, ev) != null && (
                            <span
                              className="tt-toll"
                              title="Tolls on the leg that reached this stop"
                            >
                              {fmtUSD(tollAtStop(plan, ev) as number)} tolls
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <div className="panel-title">Trip costs</div>
                <div className="costs">
                  <span className="costs-big">{fmtUSD(plan.costPerPersonUSD)}</span>
                  <span className="costs-sub">
                    each
                    <Dot />
                    {plan.occupants} in the car
                  </span>
                </div>
                <div className="costs-rows">
                  <div>
                    <span>Gas</span>
                    <b>{fmtUSD(plan.gasTotalUSD)}</b>
                  </div>
                  <div>
                    <span>Tolls</span>
                    {/* $0.00 for a route we know is tolled is a lie even with "est."
                        on it — say nothing rather than a number nobody set. */}
                    {plan.tollsKnown ? (
                      <b>{fmtUSD(plan.tollsUSD)}</b>
                    ) : (
                      <b
                        className="unknown"
                        title="This route has tolls, but Google has no price for them."
                      >
                        {plan.tollsUSD > 0 ? `${fmtUSD(plan.tollsUSD)} est.` : 'not priced'}
                      </b>
                    )}
                  </div>
                  <div>
                    <span>Distance</span>
                    <b>{fmtMiles(plan.driverRoute.distanceKm)}</b>
                  </div>
                  <div>
                    <span>Driving</span>
                    <b>{fmtDur(plan.driverRoute.durationMin)}</b>
                  </div>
                  {plan.driverDetourMin > 0 && (
                    <div>
                      <span>{d.Whose} detour</span>
                      {/* The one honest joint figure. Each card shows what that
                          rider alone would cost, and those do not add up:
                          riders roughly on the way share most of the detour. */}
                      <b
                        title={`How much longer this plan takes ${d.who} than driving alone. The per-rider figures on the cards are each measured as if that rider were the only stop, so they don't add up to this.`}
                      >
                        +{fmtDur(plan.driverDetourMin)}
                      </b>
                    </div>
                  )}
                </div>
                {!plan.tollsKnown && (
                  <p className="station-warn">
                    <Icon name="warn" size={13} />
                    This route has tolls but Google doesn't price them
                    {plan.tollsUSD > 0
                      ? ' — using your manual figure from the glovebox.'
                      : ", and there's no manual figure set, so the per-head split leaves them out entirely."}
                  </p>
                )}
                {providerId === 'google' && googleTollsUnavailable() && (
                  <p className="station-warn">
                    <Icon name="warn" size={13} />
                    Live tolls failed
                    {googleTollsError() ? ` — Google said: “${googleTollsError()}”` : ''}. Add
                    “Routes API” to your key's API restrictions; using your manual toll value.
                  </p>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {ticket && (
        <TicketDialog riderName={ticket.name} stub={ticket.stub} onClose={() => setTicket(null)} />
      )}
    </section>
  )
}
