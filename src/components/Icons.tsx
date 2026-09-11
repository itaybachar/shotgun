/**
 * One drawn icon set — 24x24 grid, 1.7px stroke, round caps and joins.
 * Deliberately not emoji: consistent weight, inherits currentColor, one voice.
 */

export type IconName =
  | 'car'
  | 'park'
  | 'bus'
  | 'train'
  | 'cab'
  | 'home'
  | 'handoff'
  | 'pin'
  | 'flag'
  | 'nav'
  | 'walk'
  | 'clock'
  | 'gear'
  | 'share'
  | 'link'
  | 'plus'
  | 'close'
  | 'check'
  | 'ferry'
  | 'warn'
  | 'chevron'
  | 'ticket'

const S = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

/** Mount once near the app root; every <Icon> references it. */
export function IconSprite() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        <symbol id="ic-car" viewBox="0 0 24 24" {...S}>
          <path d="M3.2 13.4l1.9-5.2A2 2 0 0 1 7 6.9h10a2 2 0 0 1 1.9 1.3l1.9 5.2" />
          <path d="M2.8 13.4h18.4v4.2H2.8z" />
          <circle cx="7.2" cy="17.6" r="1.7" />
          <circle cx="16.8" cy="17.6" r="1.7" />
        </symbol>
        <symbol id="ic-park" viewBox="0 0 24 24" {...S}>
          <path d="M4 4h16v16H4z" />
          <path d="M9.6 17V7.8h3.1a2.7 2.7 0 0 1 0 5.4H9.6" />
        </symbol>
        <symbol id="ic-bus" viewBox="0 0 24 24" {...S}>
          <path d="M4.5 5.2h15v11.2h-15z" />
          <path d="M4.5 10.6h15" />
          <circle cx="8" cy="19" r="1.5" />
          <circle cx="16" cy="19" r="1.5" />
        </symbol>
        <symbol id="ic-train" viewBox="0 0 24 24" {...S}>
          <path d="M6 4.5h12v11H6z" />
          <path d="M6 10h12" />
          <path d="M8.5 19.5l1.8-4M15.5 19.5l-1.8-4" />
          <circle cx="9" cy="12.8" r="0.9" />
          <circle cx="15" cy="12.8" r="0.9" />
        </symbol>
        <symbol id="ic-cab" viewBox="0 0 24 24" {...S}>
          <path d="M3.2 13.4l1.9-5.2A2 2 0 0 1 7 6.9h10a2 2 0 0 1 1.9 1.3l1.9 5.2" />
          <path d="M2.8 13.4h18.4v4.2H2.8z" />
          <path d="M9.4 6.9V4.4h5.2v2.5" />
        </symbol>
        <symbol id="ic-home" viewBox="0 0 24 24" {...S}>
          <path d="M3.6 11.2L12 4.5l8.4 6.7" />
          <path d="M6.2 10.3v9.2h11.6v-9.2" />
        </symbol>
        {/* converging arcs — the timeline's pickup / drop-off mark */}
        <symbol id="ic-handoff" viewBox="0 0 24 24" {...S}>
          <path d="M3 15.5l3.6-3.6a2.4 2.4 0 0 1 3.4 0l1.3 1.3" />
          <path d="M21 15.5l-3.6-3.6a2.4 2.4 0 0 0-3.4 0l-1.3 1.3" />
          <path d="M8.4 8.2l2.2-2.2a2 2 0 0 1 2.8 0l2.2 2.2" />
        </symbol>
        <symbol id="ic-pin" viewBox="0 0 24 24" {...S}>
          <path d="M12 20.5s6.2-6.1 6.2-10.2a6.2 6.2 0 1 0-12.4 0C5.8 14.4 12 20.5 12 20.5z" />
          <circle cx="12" cy="10.1" r="2.2" />
        </symbol>
        <symbol id="ic-flag" viewBox="0 0 24 24" {...S}>
          <path d="M6.2 20.5V4" />
          <path d="M6.2 5.2h11l-2.5 3.6 2.5 3.6h-11" />
        </symbol>
        <symbol id="ic-nav" viewBox="0 0 24 24" {...S}>
          <path d="M4.2 12.4l16-7.2-7.2 16-2-6.6z" />
        </symbol>
        <symbol id="ic-walk" viewBox="0 0 24 24" {...S}>
          <circle cx="13" cy="4.8" r="1.8" />
          <path d="M11 20.5l2-5.4-2.4-2.2.9-4.2 3 2 2.6 1.1" />
          <path d="M10.5 8.7L8 11.2l-1.6 3.4" />
          <path d="M13 15.1l2.4 5.4" />
        </symbol>
        <symbol id="ic-clock" viewBox="0 0 24 24" {...S}>
          <circle cx="12" cy="12" r="8.2" />
          <path d="M12 7.4V12l3.2 2" />
        </symbol>
        <symbol id="ic-gear" viewBox="0 0 24 24" {...S}>
          <circle cx="12" cy="12" r="3.1" />
          <path d="M12 3.2v2.4M12 18.4v2.4M20.8 12h-2.4M5.6 12H3.2M18.2 5.8l-1.7 1.7M7.5 16.5l-1.7 1.7M18.2 18.2l-1.7-1.7M7.5 7.5L5.8 5.8" />
        </symbol>
        <symbol id="ic-share" viewBox="0 0 24 24" {...S}>
          <path d="M12 15.5V4.2" />
          <path d="M8.2 7.8L12 4l3.8 3.8" />
          <path d="M5.6 13.2v5.4a1.6 1.6 0 0 0 1.6 1.6h9.6a1.6 1.6 0 0 0 1.6-1.6v-5.4" />
        </symbol>
        <symbol id="ic-link" viewBox="0 0 24 24" {...S}>
          <path d="M10.2 13.8a3.6 3.6 0 0 0 5.1 0l2.9-2.9a3.6 3.6 0 0 0-5.1-5.1l-1.3 1.3" />
          <path d="M13.8 10.2a3.6 3.6 0 0 0-5.1 0l-2.9 2.9a3.6 3.6 0 0 0 5.1 5.1l1.3-1.3" />
        </symbol>
        {/* the rider stub: notched at both edges, with its tear-off line */}
        <symbol id="ic-ticket" viewBox="0 0 24 24" {...S}>
          <path d="M3 6.5h18v3.7a1.8 1.8 0 0 0 0 3.6v3.7H3v-3.7a1.8 1.8 0 0 0 0-3.6z" />
          <path d="M15 8.6v6.8" strokeDasharray="1.4 2" />
        </symbol>
        <symbol id="ic-chevron" viewBox="0 0 24 24" {...S}>
          <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />
        </symbol>
        <symbol id="ic-plus" viewBox="0 0 24 24" {...S}>
          <path d="M12 5.4v13.2M5.4 12h13.2" />
        </symbol>
        <symbol id="ic-close" viewBox="0 0 24 24" {...S}>
          <path d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6" />
        </symbol>
        <symbol id="ic-check" viewBox="0 0 24 24" {...S}>
          <path d="M5 12.6l4.4 4.4L19 7.4" />
        </symbol>
        <symbol id="ic-ferry" viewBox="0 0 24 24" {...S}>
          <path d="M4 16.8l1.8-5h12.4l1.8 5" />
          <path d="M9 11.8V7.6h6v4.2" />
          <path d="M3.4 19.6c1.6 0 1.6 1.2 3.2 1.2s1.6-1.2 3.2-1.2 1.6 1.2 3.2 1.2 1.6-1.2 3.2-1.2 1.6 1.2 3.2 1.2" />
        </symbol>
        <symbol id="ic-warn" viewBox="0 0 24 24" {...S}>
          <path d="M12 4.6L21 19.4H3z" />
          <path d="M12 10v4.2" />
          <circle cx="12" cy="16.9" r="0.9" fill="currentColor" stroke="none" />
        </symbol>
      </defs>
    </svg>
  )
}

interface Props {
  name: IconName
  size?: number
  className?: string
}

export default function Icon({ name, size = 20, className }: Props) {
  return (
    <svg className={className} width={size} height={size} aria-hidden="true" focusable="false">
      <use href={`#ic-${name}`} />
    </svg>
  )
}

/** Google transit vehicle types → our marks. */
export function vehicleIcon(vehicle?: string): IconName {
  const v = (vehicle ?? '').toUpperCase()
  if (v.includes('FERRY') || v.includes('BOAT')) return 'ferry'
  if (v.includes('SUBWAY') || v.includes('METRO') || v.includes('TRAM') || v.includes('RAIL') || v.includes('TRAIN'))
    return 'train'
  return 'bus'
}
