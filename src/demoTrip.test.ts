import { describe, expect, it } from 'vitest'
import { demoTrip } from './demoTrip'
import { planDemoTrip } from './demoPlan'
import { todayStr } from './engine/schedule'

/**
 * The demo trip is what the introduction's screenshots are photographs of, so
 * if it stops planning, `npm run shots` produces pictures of an empty page and
 * the first thing a newcomer sees is nothing. These run the same function the
 * capture rig runs — not a copy of it — on every `npm test`.
 */
describe('the demo trip', () => {
  it('never sets off into the past', () => {
    // A departure already gone is the failure that quietly rotted the dev
    // presets; the demo rolls its date forward for the same reason.
    expect(demoTrip().eventDate > todayStr()).toBe(true)
  })

  it('plans, with a way in for every rider', async () => {
    const { bundle } = await planDemoTrip()
    expect(bundle.out.friendPlans).toHaveLength(demoTrip().people.length - 1)
    for (const fp of bundle.out.friendPlans) {
      expect(fp.options.length).toBeGreaterThan(0)
      expect(fp.error).toBeUndefined()
      // The whole point of the cast: a plan where nobody's options failed.
      expect(fp.failures ?? []).toHaveLength(0)
    }
  })

  it('seats everyone and comes home again', async () => {
    const { sel, combined } = await planDemoTrip()
    expect(Object.keys(sel.out)).toHaveLength(demoTrip().people.length - 1)
    expect(combined.out).toBeTruthy()
    expect(combined.ret).toBeTruthy()
    expect(combined.out?.costPerPersonUSD).toBeGreaterThan(0)
  })

  it('gives the riders genuinely different answers', async () => {
    // A crew who all get the same card demonstrates nothing, and the "ways in"
    // panel would be a picture of one idea repeated. This is the assertion that
    // fails if someone "tidies" the cast onto one road.
    const { bundle, sel } = await planDemoTrip()
    const picked = bundle.out.friendPlans.map(
      (fp) => fp.options.find((o) => o.id === sel.out[fp.friendId])?.kind,
    )
    expect(new Set(picked).size).toBeGreaterThan(1)
  })

  it('photographs a rider the car actually carries', async () => {
    // The ticket panel is the payoff, and a rider making their own way the
    // whole distance has the least interesting handout of the three.
    const { stub } = await planDemoTrip()
    expect(stub.out.length).toBeGreaterThan(0)
    expect(stub.home?.length ?? 0).toBeGreaterThan(0)
    expect(stub.share).toBeTruthy()
  })

  it('builds a ticket that is not credited to Google', async () => {
    // Nothing in the shots came from Google, so nothing in them may claim to.
    const { stub } = await planDemoTrip()
    expect(stub.demo).toBe(true)
  })
})
