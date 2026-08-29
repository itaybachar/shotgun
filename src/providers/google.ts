import type { LatLng, ParkingInfo, Place, RouteResult, TransitStep } from '../types'
import type {
  MatrixEntry,
  MatrixRequest,
  PlaceSuggestion,
  RouteRequest,
  RoutingProvider,
} from './RoutingProvider'

let loadPromise: Promise<void> | null = null
let authFailed = false
let tollsUnavailable = false
let tollsError: string | null = null
let timeZoneUnavailable = false
let quotaExhausted = false

/** True while Time Zone API lookups are failing (usually: API not enabled on the key). */
export function googleTimeZoneUnavailable(): boolean {
  return timeZoneUnavailable
}

/**
 * True once Google refuses a call for quota reasons. Note OVER_QUERY_LIMIT
 * covers both the per-minute rate limit and the daily cap and the client can't
 * tell them apart — so the UI offers a retry rather than asserting "tomorrow".
 */
export function googleQuotaExhausted(): boolean {
  return quotaExhausted
}

export function resetGoogleQuotaFlag(): void {
  quotaExhausted = false
}

/** Does this failure look like a spent budget rather than a broken key? */
function isQuotaSignal(text: string, status?: number): boolean {
  const t = text.toUpperCase()
  return (
    status === 429 ||
    t.includes('OVER_QUERY_LIMIT') ||
    t.includes('RESOURCE_EXHAUSTED') ||
    t.includes('QUOTA') ||
    t.includes('RATE_LIMIT')
  )
}

/** True once Google rejects the key (billing off, key restricted, etc.). */
export function googleAuthFailed(): boolean {
  return authFailed
}

/** True while the last Routes API toll lookup failed (usually: key restrictions). */
export function googleTollsUnavailable(): boolean {
  return tollsUnavailable
}

/** Google's own words for why tolls failed — surfaced in the UI for diagnosis. */
export function googleTollsError(): string | null {
  return tollsError
}

function loadScript(apiKey: string): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = new Promise((resolve, reject) => {
    ;(window as unknown as Record<string, unknown>).gm_authFailure = () => {
      authFailed = true
    }
    const cb = '__shotgunMapsReady'
    ;(window as unknown as Record<string, unknown>)[cb] = () => resolve()
    const s = document.createElement('script')
    const params = new URLSearchParams({
      key: apiKey,
      v: 'weekly',
      loading: 'async',
      libraries: 'places,geometry',
      callback: cb,
    })
    s.src = `https://maps.googleapis.com/maps/api/js?${params}`
    s.async = true
    s.onerror = () => reject(new Error('Could not load Google Maps — check your network and API key.'))
    document.head.appendChild(s)
  })
  return loadPromise
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const cacheKeyPoint = (p: LatLng) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`
const cacheKeyTime = (d?: Date) => (d ? String(Math.round(d.getTime() / 60_000)) : '')

/**
 * Maps JS services can hang forever after an auth failure instead of rejecting.
 * Race them against the gm_authFailure flag so a bad key fails fast and loud.
 */
function rejectOnAuthFailure<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const iv = setInterval(() => {
      if (authFailed) {
        clearInterval(iv)
        reject(
          new Error('Google rejected this API key — open the glovebox and re-paste it.'),
        )
      }
    }, 400)
    p.then(
      (v) => {
        clearInterval(iv)
        resolve(v)
      },
      (e) => {
        clearInterval(iv)
        reject(e)
      },
    )
  })
}

function toLatLng(l: google.maps.LatLng | null | undefined): LatLng | undefined {
  return l ? { lat: l.lat(), lng: l.lng() } : undefined
}

/**
 * Google's parkingOptions, narrowed to the flags a rider actually needs before
 * leaving a car somewhere unfamiliar. Returns undefined when nothing is known,
 * which is the common case — the field is absent on most results, so the card
 * has to render happily without it.
 */
function toParkingInfo(o: Record<string, unknown> | null | undefined): ParkingInfo | undefined {
  if (!o) return undefined
  const info: ParkingInfo = {}
  if (o.hasPaidParkingLot === true) info.paidLot = true
  if (o.hasFreeParkingLot === true) info.freeLot = true
  if (o.hasPaidGarageParking === true) info.paidGarage = true
  if (o.hasFreeGarageParking === true) info.freeGarage = true
  if (o.hasPaidStreetParking === true) info.paidStreet = true
  if (o.hasFreeStreetParking === true) info.freeStreet = true
  return Object.keys(info).length ? info : undefined
}

function parseStep(step: google.maps.DirectionsStep): TransitStep {
  const durationMin = (step.duration?.value ?? 0) / 60
  if (String(step.travel_mode) === 'TRANSIT' && step.transit) {
    const t = step.transit
    const lineName = t.line?.short_name ?? t.line?.name ?? 'Transit'
    return {
      kind: 'transit',
      label: `${lineName} → ${t.arrival_stop?.name ?? ''}`,
      vehicle: t.line?.vehicle?.type ? String(t.line.vehicle.type) : undefined,
      lineName,
      departStop: t.departure_stop?.name,
      departStopLocation: toLatLng(t.departure_stop?.location),
      arriveStop: t.arrival_stop?.name,
      arriveStopLocation: toLatLng(t.arrival_stop?.location),
      departTime: t.departure_time?.value,
      arriveTime: t.arrival_time?.value,
      durationMin,
    }
  }
  return { kind: 'walk', label: 'Walk', durationMin }
}

export class GoogleProvider implements RoutingProvider {
  readonly id = 'google' as const
  readonly label = 'Google Maps'
  private apiKey: string
  private directions?: google.maps.DirectionsService
  private matrixSvc?: google.maps.DistanceMatrixService
  private geocoder?: google.maps.Geocoder
  private suggestionResolvers = new Map<string, () => Promise<Place>>()
  private describeCache = new Map<string, string>()

  constructor(apiKey: string) {
    this.apiKey = apiKey
  }

  async ready(): Promise<void> {
    await loadScript(this.apiKey)
    if (authFailed) {
      throw new Error('Google rejected this API key — open the glovebox and re-paste it.')
    }
  }

  /**
   * One live autocomplete session per input field. Without a token every
   * debounced keystroke bills as its own Autocomplete request and the details
   * lookup bills again at full rate; with one, the whole search bills as a
   * single session. Keyed by field because several inputs share this provider
   * and interleaved sessions invalidate each other's tokens.
   */
  private sessionTokens = new Map<string, unknown>()

  private sessionToken(places: Record<string, any>, key: string): unknown {
    let t = this.sessionTokens.get(key)
    if (!t) {
      t = new places.AutocompleteSessionToken()
      this.sessionTokens.set(key, t)
    }
    return t
  }

  async suggest(query: string, sessionKey = 'default'): Promise<PlaceSuggestion[]> {
    await this.ready()
    const places = (google.maps as unknown as { places?: Record<string, any> }).places
    this.suggestionResolvers.clear()

    // New Places API — the only one available to Google projects created after March 2025.
    if (places?.AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
      const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: query,
        sessionToken: this.sessionToken(places, sessionKey),
      })
      const out: PlaceSuggestion[] = []
      for (const s of suggestions ?? []) {
        const p = s.placePrediction
        if (!p) continue
        const id: string = p.placeId
        this.suggestionResolvers.set(id, async () => {
          const place = p.toPlace()
          await place.fetchFields({ fields: ['location', 'displayName', 'formattedAddress'] })
          return {
            name: place.displayName ?? p.mainText?.text ?? query,
            address: place.formattedAddress ?? undefined,
            location: { lat: place.location.lat(), lng: place.location.lng() },
            placeId: id,
          }
        })
        out.push({
          id,
          primary: p.mainText?.text ?? p.text?.text ?? '',
          secondary: p.secondaryText?.text ?? undefined,
        })
      }
      return out
    }

    // Legacy fallback for older keys/projects.
    const svc = new google.maps.places.AutocompleteService()
    const res = await svc.getPlacePredictions({ input: query })
    return res.predictions.map((pred) => {
      this.suggestionResolvers.set(pred.place_id, async () => {
        const geo = await this.geo().geocode({ placeId: pred.place_id })
        const g = geo.results[0]
        return {
          name: pred.structured_formatting.main_text,
          address: g?.formatted_address,
          location: {
            lat: g?.geometry.location.lat() ?? 0,
            lng: g?.geometry.location.lng() ?? 0,
          },
          placeId: pred.place_id,
        }
      })
      return {
        id: pred.place_id,
        primary: pred.structured_formatting.main_text,
        secondary: pred.structured_formatting.secondary_text,
      }
    })
  }

  async resolve(suggestionId: string, sessionKey = 'default'): Promise<Place> {
    const fn = this.suggestionResolvers.get(suggestionId)
    if (!fn) throw new Error('Suggestion expired — type the place again.')
    try {
      return await fn()
    } finally {
      // The details call the SDK makes inside fn() closes the session. Reusing a
      // spent token makes Google bill every request in the next search
      // individually, so retire it whether or not the lookup succeeded.
      this.sessionTokens.delete(sessionKey)
    }
  }

  private routeCache = new Map<string, Promise<RouteResult | null>>()
  private matrixCache = new Map<string, Promise<MatrixEntry[][]>>()

  // Session memo: re-plans and selection-click rebuilds ask for routes the plan
  // already fetched; identical requests within a session cost zero quota.
  async route(req: RouteRequest): Promise<RouteResult | null> {
    const key = [
      req.mode,
      cacheKeyPoint(req.origin),
      cacheKeyPoint(req.destination),
      (req.waypoints ?? []).map(cacheKeyPoint).join(';'),
      req.optimizeWaypoints ? 1 : 0,
      cacheKeyTime(req.departureTime),
      cacheKeyTime(req.arrivalTime),
    ].join('|')
    const hit = this.routeCache.get(key)
    if (hit) return hit
    const p = this.routeImpl(req)
    this.routeCache.set(key, p)
    if (this.routeCache.size > 150) {
      this.routeCache.delete(this.routeCache.keys().next().value as string)
    }
    p.catch(() => this.routeCache.delete(key))
    return p
  }

  private async routeImpl(req: RouteRequest): Promise<RouteResult | null> {
    await this.ready()
    const g = google.maps
    const request: google.maps.DirectionsRequest = {
      origin: req.origin,
      destination: req.destination,
      travelMode: req.mode === 'transit' ? g.TravelMode.TRANSIT : g.TravelMode.DRIVING,
      waypoints: req.waypoints?.map((l) => ({ location: l, stopover: true })),
      optimizeWaypoints: req.optimizeWaypoints,
    }
    if (req.mode === 'transit') {
      request.transitOptions = req.arrivalTime
        ? { arrivalTime: req.arrivalTime }
        : req.departureTime
          ? { departureTime: req.departureTime }
          : {}
    } else if (req.departureTime && req.departureTime.getTime() > Date.now()) {
      request.drivingOptions = {
        departureTime: req.departureTime,
        trafficModel: g.TrafficModel.BEST_GUESS,
      }
    }

    const res = await this.routeWithRetry(request)
    if (!res) return null
    const route = res.routes[0]
    if (!route) return null
    const legs = route.legs
    const legDurationsMin = legs.map(
      (l) => ((l.duration_in_traffic ?? l.duration)?.value ?? 0) / 60,
    )
    const result: RouteResult = {
      durationMin: legDurationsMin.reduce((a, b) => a + b, 0),
      distanceKm: legs.reduce((a, l) => a + (l.distance?.value ?? 0), 0) / 1000,
      path: route.overview_path.map((p) => ({ lat: p.lat(), lng: p.lng() })),
      legDurationsMin,
      waypointOrder: route.waypoint_order?.length ? route.waypoint_order : undefined,
    }
    if (req.mode === 'transit') {
      const leg = legs[0]
      result.departureTime = leg.departure_time?.value
      result.arrivalTime = leg.arrival_time?.value
      result.transitSteps = leg.steps.map(parseStep)
    }
    return result
  }

  private async routeWithRetry(
    request: google.maps.DirectionsRequest,
    attempt = 0,
  ): Promise<google.maps.DirectionsResult | null> {
    try {
      return await rejectOnAuthFailure(this.dir().route(request))
    } catch (e) {
      const err = e as { code?: string; message?: string }
      const tag = `${err.code ?? ''} ${err.message ?? e}`
      if (tag.includes('ZERO_RESULTS')) return null
      if (tag.includes('OVER_QUERY_LIMIT') && attempt < 2) {
        await sleep(1200 * (attempt + 1))
        return this.routeWithRetry(request, attempt + 1)
      }
      // still limited after backoff: the day's budget, most likely
      if (isQuotaSignal(tag)) quotaExhausted = true
      throw new Error(`Directions request failed: ${tag.trim()}`)
    }
  }

  async matrix(
    origins: LatLng[],
    destinations: LatLng[],
    req: MatrixRequest,
  ): Promise<MatrixEntry[][]> {
    const key = [
      req.mode,
      origins.map(cacheKeyPoint).join(';'),
      destinations.map(cacheKeyPoint).join(';'),
      cacheKeyTime(req.departureTime),
      cacheKeyTime(req.arrivalTime),
    ].join('|')
    const hit = this.matrixCache.get(key)
    if (hit) return hit
    const p = this.matrixImpl(origins, destinations, req)
    this.matrixCache.set(key, p)
    if (this.matrixCache.size > 50) {
      this.matrixCache.delete(this.matrixCache.keys().next().value as string)
    }
    p.catch(() => this.matrixCache.delete(key))
    return p
  }

  private async matrixImpl(
    origins: LatLng[],
    destinations: LatLng[],
    req: MatrixRequest,
    attempt = 0,
  ): Promise<MatrixEntry[][]> {
    if (req.mode === 'transit') {
      // Deliberately unimplemented on the legacy service rather than faked: the
      // transit matrix belongs on Routes' computeRouteMatrix, which supports
      // arrivalTime and bills at the Essentials tier. Nothing calls this yet.
      throw new Error('Transit matrix needs the Routes library — not available on this provider yet.')
    }
    await this.ready()
    this.matrixSvc ??= new google.maps.DistanceMatrixService()
    let res: google.maps.DistanceMatrixResponse
    try {
      res = await rejectOnAuthFailure(
        this.matrixSvc.getDistanceMatrix({
          origins,
          destinations,
          travelMode: google.maps.TravelMode.DRIVING,
        }),
      )
    } catch (e) {
      const err = e as { code?: string; message?: string }
      const tag = `${err.code ?? ''} ${err.message ?? e}`
      // Matrix elements are spent in bursts — one plan fires a row per rider
      // per leg — so the per-minute limit is easy to clip. Back off like
      // Directions does; failing here silently drops a rider's driving options.
      if (tag.includes('OVER_QUERY_LIMIT') && attempt < 2) {
        await sleep(1200 * (attempt + 1))
        return this.matrixImpl(origins, destinations, req, attempt + 1)
      }
      if (isQuotaSignal(tag)) quotaExhausted = true
      throw e
    }
    return res.rows.map((row) =>
      row.elements.map((el) =>
        el.status === 'OK'
          ? {
              durationMin: (el.duration?.value ?? 0) / 60,
              distanceKm: (el.distance?.value ?? 0) / 1000,
            }
          : { durationMin: Infinity, distanceKm: Infinity },
      ),
    )
  }

  async describePoint(p: LatLng): Promise<string> {
    const key = `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`
    const cached = this.describeCache.get(key)
    if (cached) return cached
    await this.ready()
    try {
      const res = await this.geo().geocode({ location: p })
      const first = res.results[0]
      let name = ''
      if (first) {
        const comps = first.address_components
        const pick = (type: string) => comps.find((c) => c.types.includes(type))
        const locality =
          pick('neighborhood') ?? pick('sublocality') ?? pick('locality') ?? pick('postal_town')
        const state = pick('administrative_area_level_1')
        name = locality
          ? `${locality.long_name}${state ? ', ' + state.short_name : ''}`
          : first.formatted_address.split(',').slice(0, 2).join(',')
      }
      const label = name ? `near ${name}` : key
      this.describeCache.set(key, label)
      return label
    } catch {
      return key
    }
  }

  private tollCache = new Map<string, Promise<number | null>>()

  // Toll prices come from the Routes API (the classic Directions service never
  // returns them). Only used for toll math — routing/polylines stay on Directions.
  // Memoised like route(): clicking between options revisits the same waypoint
  // sets constantly, and each repeat would otherwise be a fresh billed request.
  async estimateTollsUSD(
    origin: LatLng,
    destination: LatLng,
    waypoints: LatLng[],
    departureTime?: Date,
  ): Promise<number | null> {
    const key = [
      cacheKeyPoint(origin),
      cacheKeyPoint(destination),
      waypoints.map(cacheKeyPoint).join(';'),
    ].join('|')
    const hit = this.tollCache.get(key)
    if (hit) return hit
    const p = this.tollsImpl(origin, destination, waypoints, departureTime)
    this.tollCache.set(key, p)
    if (this.tollCache.size > 80) {
      this.tollCache.delete(this.tollCache.keys().next().value as string)
    }
    // A failure is worth retrying; a null answer isn't cached against the user.
    p.then((v) => {
      if (v == null) this.tollCache.delete(key)
    }).catch(() => this.tollCache.delete(key))
    return p
  }

  private async tollsImpl(
    origin: LatLng,
    destination: LatLng,
    waypoints: LatLng[],
    _departureTime?: Date,
  ): Promise<number | null> {
    const point = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } })
    // No departureTime here: the default TRAFFIC_UNAWARE routing mode rejects it,
    // and TRAFFIC_AWARE is a pricier SKU. Toll prices barely depend on it anyway.
    const body: Record<string, unknown> = {
      origin: point(origin),
      destination: point(destination),
      intermediates: waypoints.map(point),
      travelMode: 'DRIVE',
      extraComputations: ['TOLLS'],
      routeModifiers: { vehicleInfo: { emissionType: 'GASOLINE' } },
    }
    try {
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': 'routes.travelAdvisory.tollInfo',
        },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try {
          const body = (await res.json()) as { error?: { message?: string; status?: string } }
          detail = body?.error?.message ?? detail
        } catch {
          // keep the status code
        }
        if (isQuotaSignal(detail, res.status)) quotaExhausted = true
        tollsUnavailable = true
        tollsError = detail
        return null
      }
      tollsUnavailable = false
      tollsError = null
      const data = (await res.json()) as {
        routes?: {
          travelAdvisory?: {
            tollInfo?: { estimatedPrice?: { currencyCode?: string; units?: string | number; nanos?: number }[] }
          }
        }[]
      }
      // Three states, captured against live responses on 2026-08-29 and
      // distinguishable — see notes/field-test-log.md. Collapsing the middle
      // one into 0 is what reported a whole trip's tolls as one rider's detour.
      const advisory = data.routes?.[0]?.travelAdvisory
      const tollInfo = advisory?.tollInfo
      //   tollInfo absent          — this route is toll-free. A real answer: cacheable.
      if (!tollInfo) return 0
      const prices = tollInfo.estimatedPrice
      //   tollInfo present, empty  — tolls exist, Google has no price for them.
      //   Not recoverable by asking again TRAFFIC_AWARE; the corridor simply
      //   isn't priced. Unknown, so it isn't cached and isn't differenced.
      if (!prices?.length) return null
      let usd = 0
      for (const p of prices) {
        if (p.currencyCode && p.currencyCode !== 'USD') continue
        usd += Number(p.units ?? 0) + Number(p.nanos ?? 0) / 1e9
      }
      return usd
    } catch (e) {
      tollsUnavailable = true
      tollsError = (e as Error).message || String(e)
      return null
    }
  }

  private tzCache = new Map<string, Promise<string | null>>()

  async timeZoneAt(p: LatLng, when: Date): Promise<string | null> {
    const key = `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`
    const hit = this.tzCache.get(key)
    if (hit) return hit
    const promise = (async () => {
      try {
        const params = new URLSearchParams({
          location: `${p.lat},${p.lng}`,
          timestamp: String(Math.floor(when.getTime() / 1000)),
          key: this.apiKey,
        })
        const res = await fetch(`https://maps.googleapis.com/maps/api/timezone/json?${params}`)
        const data = (await res.json()) as { status?: string; timeZoneId?: string }
        if (data.status !== 'OK' || !data.timeZoneId) {
          if (isQuotaSignal(data.status ?? '', res.status)) quotaExhausted = true
          timeZoneUnavailable = true
          return null
        }
        timeZoneUnavailable = false
        return data.timeZoneId
      } catch {
        timeZoneUnavailable = true
        return null
      }
    })()
    this.tzCache.set(key, promise)
    return promise
  }

  private spotCache = new Map<string, Promise<Place | null>>()

  async findMeetupSpot(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null> {
    const key = `${purpose}:${p.lat.toFixed(3)},${p.lng.toFixed(3)}`
    const hit = this.spotCache.get(key)
    if (hit) return hit
    const promise = this.findMeetupSpotImpl(p, purpose)
    this.spotCache.set(key, promise)
    promise.catch(() => this.spotCache.delete(key))
    return promise
  }

  private async findMeetupSpotImpl(p: LatLng, purpose: 'park' | 'dropoff'): Promise<Place | null> {
    await this.ready()
    const places = (google.maps as unknown as { places?: Record<string, any> }).places
    if (!places?.Place?.searchNearby) return null
    // Conservative, known-valid type set (an unknown type fails the whole call).
    // 'transit_station' is deliberately absent for 'park': it matches every bus
    // stop, and in a dense corridor those fill all the nearest-first result
    // slots before any real lot appears — which is how riders were sent to
    // park at bare street intersections. Park-and-rides carry 'parking' anyway.
    // 'rest_stop' is dropped from both: probing it downtown returned a chimney
    // cleaning company, so it is mis-tagged often enough to be a liability.
    // There is no public-vs-private type — 'public_parking' is rejected as
    // unsupported — so 'park_and_ride' is the strongest signal Google offers
    // that somewhere is meant for leaving a car all day.
    const includedTypes =
      purpose === 'park'
        ? ['park_and_ride', 'parking', 'shopping_mall', 'supermarket']
        : [
            'parking',
            'shopping_mall',
            'supermarket',
            'transit_station',
            'gas_station',
            'convenience_store',
          ]
    // parkingOptions is an Atmosphere field: asking for it moves the whole
    // request from Nearby Search Pro (5,000 free/month) to Enterprise +
    // Atmosphere (1,000). Worth it where a rider is leaving a car somewhere
    // they don't know and the free/paid answer goes on their card — not worth
    // it for a cab drop-off, where nobody parks.
    const fields = ['displayName', 'location', 'formattedAddress', 'types']
    if (purpose === 'park') fields.push('parkingOptions')
    try {
      const { places: results } = await places.Place.searchNearby({
        fields,
        locationRestriction: { center: p, radius: 3000 },
        includedTypes,
        // Headroom for the filters below to have something left to choose from.
        maxResultCount: 8,
        rankPreference: places.SearchNearbyRankPreference?.DISTANCE ?? 'DISTANCE',
      })
      type Candidate = {
        location?: { lat: () => number; lng: () => number }
        displayName?: string
        formattedAddress?: string
        id?: string
        types?: string[]
        parkingOptions?: Record<string, unknown> | null
      }
      let usable = ((results ?? []) as Candidate[]).filter((r) => r.location)

      if (purpose === 'park') {
        // A bus stop is not somewhere to leave a car for six hours. They come
        // back because transit_station is in the search set (which earns its
        // place for the drop-off purpose), so filter them out here instead.
        const isStop = (r: Candidate) =>
          !!r.types?.some((t) => t === 'bus_stop' || t === 'transit_stop')
        // Google's `parking` type covers residential garages, and gives nothing
        // to tell them from a commercial lot — around the Beacon Hill sample
        // both the condo garage and a real lot came back with no types or flags
        // to separate them. The name is the only signal there is.
        const isResidential = (r: Candidate) =>
          /\b(condo|condominium|apartment|residen)/i.test(r.displayName ?? '')
        const filtered = usable.filter((r) => !isStop(r) && !isResidential(r))
        if (filtered.length) usable = filtered
      }
      if (!usable.length) return null

      // Positive evidence of a public facility, where Google offers any. Both
      // signals are absent far more often than not, so they rank rather than
      // gate: three of four lots around Lumen Field carry no parkingOptions.
      const isParkingTyped = (r: Candidate) =>
        !!r.types?.some((t) => t === 'parking' || t === 'parking_lot' || t === 'parking_garage')
      const isPublicFacility = (r: Candidate) => {
        const o = r.parkingOptions
        return (
          !!o &&
          (o.hasPaidParkingLot === true ||
            o.hasFreeParkingLot === true ||
            o.hasPaidGarageParking === true ||
            o.hasFreeGarageParking === true)
        )
      }
      // A park-and-ride is purpose-built for exactly this, so it outranks a
      // merely-parking-typed result even if that one is nearer.
      const isParkAndRide = (r: Candidate) => !!r.types?.includes('park_and_ride')
      const chosen =
        purpose === 'park'
          ? usable.find(isParkAndRide) ??
            usable.find((r) => isPublicFacility(r) && isParkingTyped(r)) ??
            usable.find(isParkingTyped) ??
            usable[0]
          : usable[0]
      const loc = chosen.location
      if (!loc) return null
      return {
        name: chosen.displayName ?? 'Meetup spot',
        address: chosen.formattedAddress ?? undefined,
        location: { lat: loc.lat(), lng: loc.lng() },
        placeId: chosen.id ?? undefined,
        parking: purpose === 'park' ? toParkingInfo(chosen.parkingOptions) : undefined,
      }
    } catch {
      return null
    }
  }

  private dir(): google.maps.DirectionsService {
    this.directions ??= new google.maps.DirectionsService()
    return this.directions
  }

  private geo(): google.maps.Geocoder {
    this.geocoder ??= new google.maps.Geocoder()
    return this.geocoder
  }
}
