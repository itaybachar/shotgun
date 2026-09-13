import { tripIds } from '../carpool'
import Icon from './Icons'

/**
 * The way back to Your trips, as a header button beside the gear rather than a
 * link. The count is how many trips this device holds — read from local
 * storage, so the header makes no requests for it. Nothing shows until there's
 * a trip to go back to.
 */
export default function TripsButton() {
  const count = tripIds().length
  if (!count) return null
  return (
    <a href="/trips" className="icon-btn trips-btn" aria-label={`Your trips (${count})`}>
      <Icon name="flag" size={16} />
      Trips
      <span className="trips-count">{count}</span>
    </a>
  )
}
