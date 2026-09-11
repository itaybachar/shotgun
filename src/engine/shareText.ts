import type { CombinedPlan, Friend, Place, TravelOption } from '../types'
import { addMinutes, fmtDayTime, fmtDur, fmtTime, fmtUSD, tzAbbrev } from './schedule'
import { transitSummary, travelsSeparately } from './optimizer'
import { speaker, type Speaker } from './voice'

// Share text is written in the driver's first person when the driver is the one
// texting it, and names the driver when someone else sends it (see voice.ts).
// Times are destination-local and zone-labeled so a rider in another timezone
// can't misread them.

type TZ = string | null | undefined

const dateLabel = (d: Date, tz: TZ) =>
  d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(tz ? { timeZone: tz } : {}),
  })

/** Exact, navigable reference: name plus address, unless the address already says the name. */
const spotRef = (p: Place | undefined, fallback: string) => {
  if (!p) return fallback
  if (!p.address) return p.name
  return p.address.startsWith(p.name) ? p.address : `${p.name} (${p.address})`
}

/** "we" when the driver is writing; "you and Priya" when someone else is. */
const weTwo = (s: Speaker) => (s.self ? 'we' : `you and ${s.I}`)

function outboundLines(
  friend: Friend,
  opt: TravelOption,
  plan: CombinedPlan,
  tz: TZ,
  s: Speaker,
): string[] {
  const ft = (d: Date) => fmtTime(d, tz)
  const stop = plan.stops.find((st) => st.friendId === friend.id)
  const t = stop?.time ?? plan.depart
  const setOff = addMinutes(t, -(opt.friendMin + opt.waitMin + 5))
  const point = spotRef(opt.meetingPoint, 'the meetup')
  const summary = transitSummary(opt.transitSteps)
  switch (opt.kind) {
    case 'direct':
      return [`• ${ft(t)} — ${s.self ? "I'll" : `${s.I} will`} swing by your place`]
    case 'meet-driver': {
      const leave = plan.depart
      const reach = addMinutes(leave, -(opt.waitMin || 0))
      return [
        `• ${ft(addMinutes(reach, -opt.friendMin))} — head to ${s.me}: ${
          opt.bringsOwnCar
            ? `${fmtDur(opt.friendMin)} drive to ${point}, park there for the trip`
            : summary || `${fmtDur(opt.friendMin)} to ${point}`
        }`,
        `• ${ft(leave)} — ${weTwo(s)} pull out from ${point} together`,
      ]
    }
    case 'meet-drive':
      return [
        `• ${ft(setOff)} — drive to ${point} (≈${fmtDur(opt.friendMin)}) and park`,
        `• ${ft(t)} — hop in with ${s.me} (your car stays there till the ride home)`,
      ]
    case 'meet-taxi':
      return [
        `• ${ft(setOff)} — cab to ${point}${opt.costUSD ? ` (≈${fmtUSD(opt.costUSD)})` : ''}`,
        `• ${ft(t)} — ${s.I} ${s.v('grab', 'grabs')} you there`,
      ]
    case 'meet-transit':
      return [
        `• ${ft(setOff)} — set off: ${summary || 'transit'}`,
        `• ${ft(t)} — ${s.I} ${s.v('grab', 'grabs')} you at ${point}`,
      ]
    case 'full-transit': {
      const start = addMinutes(plan.arrive, -opt.friendMin)
      return [
        `• ${ft(start)} — your route: ${summary || 'transit'}`,
        `• make your own way — see you there!`,
      ]
    }
    case 'own-car': {
      const start = addMinutes(plan.arrive, -opt.friendMin)
      return [
        `• ${ft(start)} — set off in your own car (≈${fmtDur(opt.friendMin)})`,
        `• ${ft(plan.arrive)} — meet us there`,
      ]
    }
  }
}

function returnLines(
  friend: Friend,
  opt: TravelOption,
  plan: CombinedPlan,
  tz: TZ,
  s: Speaker,
): string[] {
  const ft = (d: Date) => fmtTime(d, tz)
  const stop = plan.stops.find((st) => st.friendId === friend.id)
  const t = stop?.time ?? plan.depart
  const point = spotRef(opt.meetingPoint, 'the drop point')
  const summary = transitSummary(opt.transitSteps)
  const drops = `${s.I} ${s.v('drop', 'drops')} you`
  switch (opt.kind) {
    case 'direct':
      return [`• ${ft(t)} — ${drops} at your door`]
    case 'meet-driver':
      return [
        `• ${ft(plan.arrive)} — ${weTwo(s)} get back to ${point}`,
        `• ~${ft(addMinutes(plan.arrive, opt.friendMin + opt.waitMin))} — you're home (${
          opt.bringsOwnCar ? 'your car is right there' : summary || `your own way from ${s.mine}`
        })`,
      ]
    case 'meet-drive':
      return [`• ${ft(t)} — ${drops} back at your car (${point})`]
    case 'meet-taxi':
      return [
        `• ${ft(t)} — ${drops} at ${point}; cab home${opt.costUSD ? ` (≈${fmtUSD(opt.costUSD)})` : ''}`,
      ]
    case 'meet-transit':
      return [
        `• ${ft(t)} — ${drops} at ${point}`,
        `• ~${ft(addMinutes(t, opt.friendMin + opt.waitMin))} — home (${summary || 'transit'})`,
      ]
    case 'full-transit':
      return [
        `• ${ft(plan.depart)} — your route home: ${summary || 'transit'}`,
        `• ~${ft(addMinutes(plan.depart, opt.friendMin))} — home`,
      ]
    case 'own-car':
      return [
        `• ${ft(plan.depart)} — drive yourself home (≈${fmtDur(opt.friendMin)})`,
        `• ~${ft(addMinutes(plan.depart, opt.friendMin))} — home`,
      ]
  }
}

export interface FriendShareArgs {
  friend: Friend
  destination: Place
  outOption?: TravelOption
  outPlan?: CombinedPlan
  retOption?: TravelOption
  retPlan?: CombinedPlan
  /** Destination timezone — all times render in it and it's named in the header. */
  tz?: string | null
  /** Maps link for the rider's own leg to the meetup, when they have one. */
  riderUrl?: string | null
  /** Planned on demo data: nothing in it came from Google, so nothing is credited to it. */
  demo?: boolean
  /** Who drives, when it isn't whoever is sending this. Absent: the driver's first person. */
  driverName?: string
}

/** Google's content leaves the app in these texts too, so they carry its credit. */
const signOff = (demo?: boolean) => (demo ? '— sent with Shotgun 🚗' : '— sent with Shotgun 🚗 · via Google Maps')

export function friendShareText(a: FriendShareArgs): string {
  const tz = a.tz
  const L: string[] = []
  const zone = (d: Date) => {
    const ab = tzAbbrev(tz, d)
    return ab ? ` (all times ${ab})` : ''
  }
  if (a.outPlan && a.outOption) {
    L.push(
      `🚗 Shotgun plan — ${dateLabel(a.outPlan.arrive, tz)} → ${a.destination.name}${zone(a.outPlan.arrive)}`,
    )
    L.push(...outboundLines(a.friend, a.outOption, a.outPlan, tz, speaker(a.driverName)))
    if (a.riderUrl) {
      // Maps links can't carry a time, so the time is stated right above it.
      L.push(`  🧭 ${a.riderUrl}`)
    }
    if (a.outOption.kind !== 'full-transit') {
      L.push(`🏁 ${fmtTime(a.outPlan.arrive, tz)} — we roll into ${a.destination.name}`)
    }
  }
  if (a.retPlan && a.retOption) {
    L.push(`🌙 Ride home — leaving ${fmtDayTime(a.retPlan.depart, tz)}`)
    L.push(...returnLines(a.friend, a.retOption, a.retPlan, tz, speaker(a.driverName)))
  }
  if (a.outPlan && a.outOption && !travelsSeparately(a.outOption)) {
    L.push(`⛽ split: ${fmtUSD(a.outPlan.costPerPersonUSD)} each way (gas + tolls)`)
  }
  L.push(signOff(a.demo))
  return L.join('\n')
}

/** Same content as the share text, shaped for the printed stub. */
export function stubFromPlan(a: FriendShareArgs): import('../components/RiderStub').RiderStubData {
  const tz = a.tz
  const strip = (s: string) => s.replace(/^[•~]\s*/, '')
  const split = (lines: string[]) =>
    lines.map((l) => {
      const m = /^•\s*(~?[\d:]+\s*[AP]M)\s*—\s*(.*)$/.exec(l)
      return m ? { time: m[1], text: m[2] } : { time: '', text: strip(l) }
    })

  return {
    riderName: a.friend.name,
    serial: `NO ${String(Math.abs(hashish(a.friend.id)) % 10000).padStart(4, '0')}`,
    dateLabel: a.outPlan ? dateLabel(a.outPlan.arrive, tz).toUpperCase() : '',
    from: a.friend.place?.name ?? '—',
    to: a.destination.name,
    out:
      a.outPlan && a.outOption
        ? [
            ...split(outboundLines(a.friend, a.outOption, a.outPlan, tz, speaker(a.driverName))),
            ...(a.outOption.kind !== 'full-transit'
              ? [{ time: fmtTime(a.outPlan.arrive, tz), text: `arrive · ${a.destination.name}` }]
              : []),
          ]
        : [],
    home:
      a.retPlan && a.retOption
        ? split(returnLines(a.friend, a.retOption, a.retPlan, tz, speaker(a.driverName)))
        : undefined,
    share:
      a.outPlan && a.outOption && !travelsSeparately(a.outOption)
        ? fmtUSD(a.outPlan.costPerPersonUSD)
        : undefined,
    navUrl: a.riderUrl ?? null,
    demo: a.demo || undefined,
  }
}

function hashish(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

export function fullPlanText(
  destination: Place,
  outPlan?: CombinedPlan,
  retPlan?: CombinedPlan,
  tz?: string | null,
  driverUrl?: string | null,
  demo?: boolean,
): string {
  const L: string[] = []
  const line = (d: Date, who: string, text: string) =>
    `• ${fmtTime(d, tz)} — ${who !== 'driver' ? `${who}: ` : ''}${text}`
  if (outPlan) {
    const ab = tzAbbrev(tz, outPlan.arrive)
    L.push(
      `🚗 Shotgun plan — ${dateLabel(outPlan.arrive, tz)} → ${destination.name}${ab ? ` (all times ${ab})` : ''}`,
    )
    for (const ev of outPlan.timeline) L.push(line(ev.time, ev.who, ev.text))
    if (driverUrl) L.push(`🧭 the drive: ${driverUrl}`)
    L.push(`⛽ ${fmtUSD(outPlan.costPerPersonUSD)}/head · ${outPlan.occupants} in the car`)
  }
  if (retPlan) {
    L.push('', `🌙 Ride home — ${fmtDayTime(retPlan.depart, tz)}`)
    for (const ev of retPlan.timeline) L.push(line(ev.time, ev.who, ev.text))
  }
  L.push('', signOff(demo))
  return L.join('\n')
}
