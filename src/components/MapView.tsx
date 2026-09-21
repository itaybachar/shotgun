import { useEffect, useRef } from 'react'
import type { CombinedPlan, Friend, Place, TravelOption } from '../types'
import { friendColor } from './PeopleEditor'
import { overlaySignature } from './mapSignature'

// Night-drive map styling to match the app chrome.
const NIGHT_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#15171b' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8b8577' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0b0c0e' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#23272e' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#33383f' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#1e2a33' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0a0f16' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#2a2e35' }] },
]

interface Props {
  plan: CombinedPlan
  driverFrom: Place
  driverTo: Place
  friends: Friend[]
  selectedOptions: TravelOption[]
}

export default function MapView({ plan, driverFrom, driverTo, friends, selectedOptions }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<google.maps.Map | null>(null)
  const overlaysRef = useRef<Array<{ setMap: (m: google.maps.Map | null) => void }>>([])

  // Both callers build `friends` and `selectedOptions` inline, so depending on
  // them meant redrawing every overlay on every render. The effect watches what
  // it would draw instead, and reads the current props when it runs.
  const signature = overlaySignature({
    route: plan.driverRoute,
    driverFrom,
    driverTo,
    friends,
    selectedOptions,
  })

  useEffect(() => {
    if (!boxRef.current || typeof google === 'undefined' || !google.maps) return
    mapRef.current ??= new google.maps.Map(boxRef.current, {
      styles: NIGHT_STYLE,
      disableDefaultUI: true,
      zoomControl: true,
      backgroundColor: '#131110',
    })
    const map = mapRef.current
    overlaysRef.current.forEach((o) => o.setMap(null))
    overlaysRef.current = []
    const add = (o: { setMap: (m: google.maps.Map | null) => void }) => {
      o.setMap(map)
      overlaysRef.current.push(o)
    }

    // A rider's marker prints one letter and a radius of 11 holds it. GO and
    // END are words, and Overpass Mono is wide: END measures 23.2px at 11px,
    // against the 18px a radius-11 circle leaves inside its 2px stroke. 16
    // leaves 28px — about 2px of air each side. 14 was tried first and the
    // letters grazed the ring.
    const RIDER_R = 11
    const ENDS_R = 16

    const marker = (position: google.maps.LatLngLiteral, text: string, color: string, scale = RIDER_R) =>
      new google.maps.Marker({
        position,
        label: { text, color: '#131110', fontFamily: 'Overpass Mono', fontWeight: '700', fontSize: '11px' },
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale,
          fillColor: color,
          fillOpacity: 1,
          strokeColor: '#131110',
          strokeWeight: 2,
        },
      })

    add(
      new google.maps.Polyline({
        path: plan.driverRoute.path,
        strokeColor: '#f5b942',
        strokeWeight: 4,
        strokeOpacity: 0.9,
      }),
    )

    const bounds = new google.maps.LatLngBounds()
    plan.driverRoute.path.forEach((p) => bounds.extend(p))

    selectedOptions.forEach((o) => {
      if (!o.meetingPoint) return
      const idx = friends.findIndex((f) => f.id === o.friendId)
      const f = friends[idx]
      if (!f?.place) return
      const color = friendColor(idx)
      if (o.kind !== 'direct') {
        // schematic feeder leg: friend's start → meetup point
        add(
          new google.maps.Polyline({
            path: [f.place.location, o.meetingPoint.location],
            geodesic: true,
            strokeOpacity: 0,
            strokeColor: color,
            icons: [
              {
                icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, strokeColor: color, scale: 2.5 },
                offset: '0',
                repeat: '16px',
              },
            ],
          }),
        )
        bounds.extend(f.place.location)
      }
      add(marker(o.meetingPoint.location, f.name.charAt(0).toUpperCase() || '?', color))
    })

    add(marker(driverFrom.location, 'GO', '#ffb020', ENDS_R))
    add(marker(driverTo.location, 'END', '#ece7dc', ENDS_R))
    map.fitBounds(bounds, 40)
    // Deliberately only the signature: it already covers every prop read above.
  }, [signature])

  return <div className="map-box" ref={boxRef} />
}
