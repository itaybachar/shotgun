import { useEffect, useState } from 'react'
import type { Place } from '../types'
import { deviceTimeZone } from '../engine/schedule'
import { MockProvider } from '../providers/mock'
import { DEMO_TZ, demoTrip } from '../demoTrip'
import { planDemoTrip, type DemoPlan } from '../demoPlan'
import type { Person } from '../people'
import TripForm from './TripForm'
import ResultsView from './ResultsView'
import RiderStub from './RiderStub'
import { IconSprite } from './Icons'
import '../shots.css'

/**
 * The intro's screenshots, as pages a browser can photograph.
 *
 * `npm run shots` drives headless Edge over these four routes and writes
 * public/intro/*.png (scripts/render-intro.ps1). They are not a mock-up of the
 * app: each one mounts the app's own components — the real TripForm, the real
 * ResultsView, the real stub — against the demo trip, so changing the UI and
 * re-running the script regenerates the pictures from what the UI now is.
 * That is the whole reason the intro can be screenshots without rotting.
 *
 * Dev-only, the way DemoPresets is: production never routes here and the
 * bundler drops the chunk.
 *
 * No masthead and no footer: a panel should be the thing being explained and
 * nothing else. Each shot scrolls its subject to the top rather than the page
 * being cropped, so the script never has to know the app's layout.
 *
 * The shot's name comes straight off the path, and is checked here rather than
 * in App.tsx: a static import of anything in this file would drag the whole
 * dev-only chunk into production.
 */
export default function ShotsPage({ shot }: { shot: string }) {
  const form = shot === 'where' || shot === 'crew'
  const plan = shot === 'plan' || shot === 'ways' || shot === 'ticket'
  if (!form && !plan) return null
  return (
    <div className={`shell shots shots-${shot}`}>
      <IconSprite />
      {form ? <FormShot shot={shot as 'where' | 'crew'} /> : <PlanShot shot={shot as PlanShotName} />}
    </div>
  )
}

/**
 * The real form, holding the demo trip. Nothing here is typed in: the trip is
 * the same fixture the plan shots use, so the four panels tell one story.
 */
function FormShot({ shot }: { shot: 'where' | 'crew' }) {
  void shot // the panel is chosen in CSS; the form itself is the same both times
  const [trip] = useState(demoTrip)
  const [provider] = useState(() => new MockProvider())
  const [people, setPeople] = useState<Person[]>(trip.people)
  const [driverId, setDriverId] = useState(trip.driverId)
  const [destination, setDestination] = useState<Place | null>(trip.destination)
  const [eventDate, setEventDate] = useState(trip.eventDate)
  const [arriveBy, setArriveBy] = useState(trip.arriveBy)
  const [roundTrip, setRoundTrip] = useState(trip.roundTrip)
  const [returnDate, setReturnDate] = useState(trip.returnDate)
  const [returnAt, setReturnAt] = useState(trip.returnAt)
  const [autoDriver, setAutoDriver] = useState(false)

  // Which section shows is shots.css's job — Edge photographs the top of the
  // page whatever the scroll position, so scrolling to a section never worked.
  useEffect(() => {
    document.documentElement.dataset.shotReady = '1'
  }, [shot])

  return (
    <TripForm
      dev={false}
      provider={provider}
      destination={destination}
      setDestination={setDestination}
      eventDate={eventDate}
      setEventDate={setEventDate}
      arriveBy={arriveBy}
      setArriveBy={setArriveBy}
      roundTrip={roundTrip}
      setRoundTrip={setRoundTrip}
      returnDate={returnDate}
      setReturnDate={setReturnDate}
      returnAt={returnAt}
      setReturnAt={setReturnAt}
      people={people}
      setPeople={setPeople}
      driverId={driverId}
      setDriverId={setDriverId}
      autoDriver={autoDriver}
      setAutoDriver={setAutoDriver}
      tripTz={DEMO_TZ}
      deviceTz={deviceTimeZone()}
      busy={false}
      error={null}
      onSubmit={() => {}}
      onDemo={() => {}}
      // No Turnstile in a screenshot: the widget would photograph as a
      // half-loaded checkbox, and it has nothing to do with the explanation.
      saves={false}
    />
  )
}

type PlanShotName = 'plan' | 'ways' | 'ticket'

/** The readout, the ways in and the ticket, off one planned demo trip. */
function PlanShot({ shot }: { shot: PlanShotName }) {
  const [plan, setPlan] = useState<DemoPlan | null>(null)

  useEffect(() => {
    let cancelled = false
    void planDemoTrip().then(
      (p) => {
        if (!cancelled) setPlan(p)
      },
      (e: unknown) => console.error('[shotgun] the shot failed to plan:', e),
    )
    return () => {
      cancelled = true
    }
  }, [])

  // Marks the page settled. Edge's virtual-time budget is what the script
  // actually waits on; this makes a half-rendered capture obvious when one goes
  // wrong, rather than shipping a picture of an empty page.
  useEffect(() => {
    if (plan) document.documentElement.dataset.shotReady = '1'
  }, [plan])

  if (!plan) return null

  if (shot === 'ticket') {
    // The stub and the line under it, which is what TicketDialog actually
    // shows — a photograph of half that screen would be a photograph of a
    // screen the app does not have.
    return (
      <div className="shots-ticket">
        <RiderStub data={plan.stub} />
        <p className="hint">
          Opens on {plan.stub.riderName}'s phone with no app and no sign-in — everything is in
          the link.
        </p>
      </div>
    )
  }

  return (
    <ResultsView
      bundle={plan.bundle}
      sel={plan.sel}
      combined={plan.combined}
      tab="outbound"
      onTab={() => {}}
      onSelect={() => {}}
      providerId="mock"
      combinedBusy={false}
      buildTripLink={() => ''}
      tripTz={DEMO_TZ}
      computedAt={plan.computedAt}
    />
  )
}
