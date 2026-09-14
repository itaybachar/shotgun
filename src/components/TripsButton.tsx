import { tripIds, upcomingTripCount } from '../carpool'
import { todayStr } from '../engine/schedule'
import Icon from './Icons'

/**
 * The way back to Your trips, as a header button beside the gear rather than a
 * link. The count is the trips still to come — read from local storage, so the
 * header makes no requests for it; trips that are over don't add to it. Nothing
 * shows until there's a trip to go back to.
 */
export default function TripsButton() {
  if (!tripIds().length) return null
  const count = upcomingTripCount(todayStr())
  return (
    <a href="/trips" className="icon-btn trips-btn" aria-label={count ? `Your trips (${count} to come)` : 'Your trips'}>
      <Icon name="flag" size={16} />
      Trips
      {count > 0 && <span className="trips-count">{count}</span>}
    </a>
  )
}
