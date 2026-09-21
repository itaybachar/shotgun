import type { CombinedPlan, Place } from './types'
import type { PlanBundle, Selections } from './planBundle'
import { planInput } from './people'
import { runPlan, tripTimes } from './planTrip'
import { MockProvider } from './providers/mock'
import { DEFAULT_SETTINGS } from './settings'
import { DEMO_TZ, demoTrip } from './demoTrip'
import { stubFromPlan } from './engine/shareText'
import type { RiderStubData } from './components/RiderStub'

export interface DemoPlan {
  bundle: PlanBundle
  sel: Selections
  combined: { out?: CombinedPlan; ret?: CombinedPlan }
  /** The first rider's handout, for the ticket shot. */
  stub: RiderStubData
  computedAt: Date
}

/**
 * The demo trip, planned.
 *
 * Runs entirely on MockProvider: no Google request, no Worker request, nothing
 * to attribute and no real address anywhere in the result. That is what makes
 * it safe to photograph — the intro's screenshots are captured from this, so
 * whatever ends up in `public/intro` carries no map data and no one's home.
 *
 * Kept out of the components so the capture rig and the tests plan the same
 * trip the same way.
 */
export async function planDemoTrip(): Promise<DemoPlan> {
  const trip = demoTrip()
  const provider = new MockProvider()
  const { origin, friends, seats } = planInput(trip.people, trip.driverId)
  const times = tripTimes(trip, DEMO_TZ)
  if (!times.ok) throw new Error(times.error)
  const driver = trip.people.find((p) => p.id === trip.driverId)

  const planned = await runPlan(provider, {
    origin: origin as Place,
    destination: trip.destination,
    riders: friends.filter((f) => f.place),
    arrive: times.arrive,
    returnDepart: times.returnDepart,
    // The exhibit reads the same to whoever opens it, so the glovebox figures
    // on the capturing machine must not reach it.
    settings: DEFAULT_SETTINGS,
    seats,
    driverName: driver?.name,
  })

  const bundle: PlanBundle = {
    out: planned.out,
    ret: planned.ret,
    outInput: planned.outInput,
    retInput: planned.retInput,
    friends: planned.outInput.friends,
  }

  // The ticket shot is whoever the car actually carries — a rider making their
  // own way has the least interesting handout of the three.
  const carried = planned.out.friendPlans.find((fp) => {
    const picked = fp.options.find((o) => o.id === planned.selOut[fp.friendId])
    return picked && picked.kind !== 'full-transit'
  })
  const fp = carried ?? planned.out.friendPlans[0]
  const friend = planned.outInput.friends.find((f) => f.id === fp.friendId)
  if (!friend) throw new Error('the demo plan lost a rider')

  const stub = stubFromPlan({
    friend,
    destination: planned.outInput.driverTo,
    outOption: fp.options.find((o) => o.id === planned.selOut[fp.friendId]),
    outPlan: planned.outCombined,
    retOption: planned.ret
      ? planned.ret.friendPlans
          .find((r) => r.friendId === fp.friendId)
          ?.options.find((o) => o.id === planned.selRet[fp.friendId])
      : undefined,
    retPlan: planned.retCombined,
    tz: DEMO_TZ,
    demo: true,
    driverName: planned.outInput.driverName,
  })

  return {
    bundle,
    sel: { out: planned.selOut, ret: planned.selRet },
    combined: { out: planned.outCombined, ret: planned.retCombined },
    stub,
    computedAt: new Date(),
  }
}
