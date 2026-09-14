import type { OptionKind, TravelOption } from '../types'
import { fmtDur } from './schedule'

/** What an option card says, when it isn't what the planner wrote. */
export interface OptionCopy {
  title: string
  reason: string
  warnings: string[]
}

/** "2 Line → 255", or nothing when the steps name no lines. */
function lines(o: TravelOption): string {
  return (o.transitSteps ?? [])
    .filter((st) => st.kind === 'transit')
    .map((st) => st.lineName)
    .filter(Boolean)
    .join(' → ')
}

/**
 * An option as the rider it belongs to reads it. The planner writes its copy
 * for whoever is planning — "They drive to you", "you don't move an inch off
 * your route" — and a rider's page is handed exactly those options, where every
 * "you" means someone else. So a rider's cards are worded again from the
 * option's own facts: one sentence of what they do, and at most one thing to
 * know.
 */
export function riderCopy(o: TravelOption, trip: { driver: string; roundTrip: boolean }): OptionCopy {
  const { driver } = trip
  const place = o.meetingPoint?.name ?? 'the meeting spot'
  const took = o.friendMin > 0 ? ` (${fmtDur(o.friendMin)})` : ''
  const ride = lines(o) || 'transit'
  const fare = 'The fare is a rough estimate.'
  switch (o.kind) {
    case 'direct':
      return { title: 'Door pickup', reason: `${driver} picks you up at your door.`, warnings: [] }
    case 'own-car':
      return {
        title: `Drive yourself, meet ${driver} there`,
        reason: `You drive your own car there${took}.`,
        warnings: ["You're not in the car, so you're not part of its cost split."],
      }
    case 'meet-drive':
      return {
        title: `Drive & park on ${driver}'s route`,
        reason: `You drive to ${place}${took} and ride with ${driver} from there.`,
        warnings: [
          trip.roundTrip ? `Your car stays at ${place} until the ride home.` : "You'll need to get back to your car afterwards.",
        ],
      }
    case 'meet-driver':
      if (o.bringsOwnCar) {
        // The planner says so when it found no lot near the driver's place.
        const street = o.warnings.some((w) => w.includes('street parking'))
        return {
          title: `Drive to ${driver}'s place`,
          reason: `You drive over${took} and leave together.`,
          warnings: [`Your car stays ${street ? 'on the street near' : 'at'} ${driver}'s place for the trip.`],
        }
      }
      return o.riderMode === 'transit'
        ? { title: `Transit to ${driver}'s place`, reason: `You take ${ride} over${took} and leave together.`, warnings: [] }
        : { title: `Cab to ${driver}'s place`, reason: `A cab takes you over${took} and you leave together.`, warnings: [fare] }
    case 'meet-taxi':
      return {
        title: `Cab to ${driver}'s route`,
        reason: `A cab drops you at ${place}, on ${driver}'s way.`,
        warnings: [fare],
      }
    case 'full-transit':
      return {
        title: 'Transit all the way',
        reason: `You take ${ride} there on your own${took}.`,
        warnings: ["You're not in the car, so you're not part of its cost split."],
      }
    case 'meet-transit':
      return {
        title: `Transit to ${driver}'s route`,
        reason: `You take ${ride} to ${place} and ${driver} picks you up there.`,
        warnings: [],
      }
  }
}

/**
 * A vote in a few words, as its rider reads it — "drive to Arjun's place". Made
 * from what's saved, so it reads right even when the option isn't on screen.
 */
export function votePhrase(
  d: { kind: OptionKind; riderMode?: 'transit' | 'driving'; bringsOwnCar?: boolean },
  driver: string,
  spot: string,
): string {
  switch (d.kind) {
    case 'direct':
      return 'door pickup'
    case 'own-car':
      return 'drive yourself'
    case 'meet-drive':
      return `drive & park at ${spot}`
    case 'meet-driver':
      if (d.bringsOwnCar) return `drive to ${driver}'s place`
      return `${d.riderMode === 'transit' ? 'transit' : 'cab'} to ${driver}'s place`
    case 'meet-taxi':
      return `cab to ${spot}`
    case 'full-transit':
      return 'transit all the way'
    case 'meet-transit':
      return `transit to ${spot}`
  }
}
