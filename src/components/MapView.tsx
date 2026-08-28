import { useEffect, useRef } from 'react'
import type { CombinedPlan, Friend, Place, TravelOption } from '../types'
import { friendColor } from './FriendEditor'

// Night-drive map styling to match the app chrome.
const NIGHT_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#1a1713' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a7f6d' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#131110' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2a251f' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3a3128' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#22303f' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0e1420' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#3a332b' }] },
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

    const marker = (position: google.maps.LatLngLiteral, text: string, color: string) =>
      new google.maps.Marker({
        position,
        label: { text, color: '#131110', fontFamily: 'Overpass Mono', fontWeight: '700', fontSize: '11px' },
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 11,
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

    add(marker(driverFrom.location, 'GO', '#f5b942'))
    add(marker(driverTo.location, '★', '#f4eee1'))
    map.fitBounds(bounds, 40)
  }, [plan, driverFrom, driverTo, friends, selectedOptions])

  return <div className="map-box" ref={boxRef} />
}
