import type { CombinedPlan, Direction, TravelOption } from '../types'
import type { DirectionInput, DirectionResult } from '../engine/optimizer'
import type { PlanBundle, Selections } from '../planBundle'
import { fmtDayTime, fmtDur, fmtMiles, fmtUSD, tzAbbrev } from '../engine/schedule'
import { friendShareText, fullPlanText } from '../engine/shareText'
import { driverRouteUrl, riderRouteUrl } from '../engine/mapsLink'
import { googleTollsError, googleTollsUnavailable } from '../providers/google'
import ShareButton from './ShareButton'
import { friendColor } from './FriendEditor'
import OptionCard from './OptionCard'
import ItineraryTimeline from './ItineraryTimeline'
import MapView from './MapView'
import SchematicView from './SchematicView'

interface Props {
  bundle: PlanBundle
  sel: Selections
  combined: { out?: CombinedPlan; ret?: CombinedPlan }
  tab: Direction
  onTab: (d: Direction) => void
  onSelect: (dir: Direction, friendId: string, optionId: string) => void
  providerId: 'google' | 'mock'
  combinedBusy: boolean
  buildTripLink: () => string
  tripTz: string | null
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
  buildTripLink,
  tripTz,
}: Props) {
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

  return (
    <section className="results">
      <div className="results-head">
        <h2 className="results-title">THE PLAN</h2>
        {plan && (
          <div className="summary-chips">
            <span className="chip">
              LEAVE <b>{fmtDayTime(plan.depart, tripTz)}</b>
            </span>
            <span className="chip">
              ARRIVE <b>{fmtDayTime(plan.arrive, tripTz)}</b>
              {tripTz ? ` ${tzAbbrev(tripTz, plan.arrive)}` : ''}
            </span>
            <span className="chip">
              DRIVE <b>{fmtDur(plan.driverRoute.durationMin)}</b> · {fmtMiles(plan.driverRoute.distanceKm)}
            </span>
            <span className="chip gas">
              COSTS <b>{fmtUSD(plan.costPerPersonUSD)}</b>/HEAD
            </span>
          </div>
        )}
      </div>

      <div className="share-row">
        <ShareButton
          label="📤 share full plan"
          title="Shotgun plan"
          buildText={() =>
            fullPlanText(
              bundle.outInput.driverTo,
              combined.out,
              combined.ret,
              tripTz,
              plan ? driverRouteUrl(input, plan) : null,
            )
          }
        />
        <ShareButton label="🔗 copy trip link" buildText={buildTripLink} />
        {plan && (
          <a
            className="share-btn"
            href={driverRouteUrl(input, plan)}
            target="_blank"
            rel="noopener noreferrer"
            title="Opens your full drive — start, every stop, destination"
          >
            🧭 my route in Maps
          </a>
        )}
      </div>

      {bundle.ret && (
        <div className="dir-tabs">
          <button
            type="button"
            className={`dir-tab ${!isReturn ? 'active' : ''}`}
            onClick={() => onTab('outbound')}
          >
            ▶ heading out
          </button>
          <button
            type="button"
            className={`dir-tab ${isReturn ? 'active' : ''}`}
            onClick={() => onTab('return')}
          >
            ◀ ride home
          </button>
        </div>
      )}

      <div className="results-grid">
        <div>
          {dirRes.friendPlans.map((fp) => {
            const idx = bundle.friends.findIndex((f) => f.id === fp.friendId)
            const friend = bundle.friends[idx]
            if (!friend) return null
            const chosenOpt = selectedOption(dirRes, selMap, fp.friendId)
            const riderUrl = chosenOpt ? riderRouteUrl(friend, chosenOpt, input) : null
            return (
              <div className="friend-section" key={fp.friendId}>
                <div className="friend-section-head">
                  <span className="friend-dot" style={{ background: friendColor(idx) }} />
                  <h3>{friend.name}</h3>
                  <span className="from">from {friend.place?.name}</span>
                  <span className="flex-spacer" />
                  {riderUrl && (
                    <a
                      className="share-btn"
                      href={riderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`${friend.name}'s own leg to the meetup`}
                    >
                      🧭 {friend.name}'s route
                    </a>
                  )}
                  <ShareButton
                    label={`📤 send ${friend.name}`}
                    title={`Shotgun plan for ${friend.name}`}
                    buildText={() =>
                      friendShareText({
                        friend,
                        destination: bundle.outInput.driverTo,
                        outOption: selectedOption(bundle.out, sel.out, fp.friendId),
                        outPlan: combined.out,
                        retOption: bundle.ret ? selectedOption(bundle.ret, sel.ret, fp.friendId) : undefined,
                        retPlan: combined.ret,
                        tz: tripTz,
                        riderUrl,
                      })
                    }
                  />
                </div>
                {fp.error && <div className="error-strip">{fp.error}</div>}
                {isReturn &&
                  bundle.out.friendPlans
                    .find((p) => p.friendId === fp.friendId)
                    ?.options.find((o) => o.id === sel.out[fp.friendId])?.kind === 'relay' && (
                    <p className="opt-warning" style={{ marginBottom: 10 }}>
                      ⚠ {friend.name} rode in with the relay driver — plan the ride home below
                      (relay legs aren't planned for the return yet).
                    </p>
                  )}
                {fp.options.map((o, oi) => (
                  <OptionCard
                    key={o.id}
                    option={o}
                    friendName={friend.name}
                    direction={dir}
                    selected={selMap[fp.friendId] === o.id}
                    recommended={oi === 0}
                    onSelect={() => onSelect(dir, fp.friendId, o.id)}
                  />
                ))}
              </div>
            )
          })}
        </div>

        <aside className="results-side" style={{ opacity: combinedBusy ? 0.55 : 1 }}>
          {plan && (
            <>
              <div className="card">
                <div className="card-title">{isReturn ? 'The ride home' : 'The itinerary'}</div>
                <ItineraryTimeline events={plan.timeline} tz={tripTz} />
              </div>
              <div className="card">
                <div className="card-title">Trip costs</div>
                <div className="gas-figures">
                  <span className="gas-big">{fmtUSD(plan.costPerPersonUSD)}</span>
                  <span className="gas-sub">each · {plan.occupants} in the car</span>
                </div>
                <div className="gas-meta">
                  <span className="chip">
                    GAS <b>{fmtUSD(plan.gasTotalUSD)}</b>
                  </span>
                  <span className="chip">
                    TOLLS <b>{fmtUSD(plan.tollsUSD)}</b>
                  </span>
                  <span className="chip">{fmtMiles(plan.driverRoute.distanceKm)}</span>
                </div>
                {providerId === 'google' && googleTollsUnavailable() && (
                  <p className="opt-warning">
                    ⚠ Live toll estimates failed
                    {googleTollsError() ? <> — Google said: “{googleTollsError()}”</> : null}.
                    Most common fix: your key's <b>API restrictions</b> list (Cloud console →
                    Credentials → your key) must include “Routes API” — enabling the API on the
                    project alone isn't enough. Using your manual tolls value for now.
                  </p>
                )}
              </div>
              <div className="card">
                <div className="card-title">{providerId === 'google' ? 'The map' : 'Route sketch'}</div>
                {providerId === 'google' ? (
                  <MapView
                    plan={plan}
                    driverFrom={input.driverFrom}
                    driverTo={input.driverTo}
                    friends={bundle.friends}
                    selectedOptions={riders}
                  />
                ) : (
                  <SchematicView
                    originName={input.driverFrom.name}
                    destName={input.driverTo.name}
                    friends={bundle.friends}
                    selectedOptions={riders}
                  />
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </section>
  )
}
