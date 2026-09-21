// Usage counts from the live site: `STATS_TOKEN=… npm run stats [-- --days 30] [-- --url http://localhost:8787]`.
// The token is the STATS_TOKEN secret (worker/stats.ts). Counts are per Pacific day.

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const url = flag('url', 'https://shotgunride.app').replace(/\/$/, '')
const days = flag('days', '14')
const token = process.env.STATS_TOKEN
if (!token) {
  console.error('Set STATS_TOKEN to the secret the site was given with `wrangler secret put STATS_TOKEN`.')
  process.exit(1)
}

const res = await fetch(`${url}/api/stats?days=${encodeURIComponent(days)}`, { headers: { Authorization: `Bearer ${token}` } })
if (!res.ok) {
  console.error(`${res.status}: wrong token, no STATS_TOKEN set on the site, or the counter is down.`)
  process.exit(1)
}
const { days: byDay, google } = await res.json()

// A count is "event" or "event:detail"; the table sums the details, the lines below split them out.
const total = (counts, event) =>
  Object.entries(counts).reduce((n, [k, v]) => (k === event || k.startsWith(`${event}:`) ? n + v : n), 0)
const COLUMNS = [
  ['solo', 'solo_plan_started'],
  ['created', 'carpool_created'],
  ['previewed', 'carpool_link_previewed'],
  ['loaded', 'carpool_page_loaded'],
  ['joined', 'carpool_joined'],
  ['planned', 'carpool_planned'],
  ['voted', 'carpool_voted'],
  ['denied', 'plan_denied'],
]

const dayKeys = Object.keys(byDay).sort()
const sums = {}
const table = dayKeys.map((day) => {
  const row = { day }
  for (const [label, event] of COLUMNS) {
    row[label] = total(byDay[day], event)
    sums[event] = (sums[event] ?? 0) + row[label]
  }
  return row
})
console.table(table)

const split = (event) => {
  const parts = {}
  for (const counts of Object.values(byDay)) {
    for (const [k, v] of Object.entries(counts)) {
      if (k.startsWith(`${event}:`)) parts[k.slice(event.length + 1)] = (parts[k.slice(event.length + 1)] ?? 0) + v
    }
  }
  return Object.entries(parts).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'
}
console.log(`Over ${dayKeys.length} day(s) with activity:`)
console.log(`  plans by people going  ${split('carpool_planned')}`)
console.log(`  turned away by         ${split('plan_denied')}`)

// Small numbers: read the counts above first, these are only a prompt.
const ratio = (a, b) => (sums[b] ? `${sums[a] ?? 0}/${sums[b]}` : 'n/a')
console.log(`  joined per carpool created   ${ratio('carpool_joined', 'carpool_created')}`)
console.log(`  votes per join               ${ratio('carpool_voted', 'carpool_joined')}`)
console.log(`  page loads per preview       ${ratio('carpool_page_loaded', 'carpool_link_previewed')}`)

const left = (used, cap) => `${used}/${cap}`
const u = google.used
const l = google.limits
console.log(`Google budget, ${google.day} / ${google.month}`)
console.log(`  day    elements ${left(u.day.elements, l.day.elements)}, routes ${left(u.day.routes, l.day.routes)}, nearby ${left(u.day.nearby, l.day.nearby)}`)
console.log(`  month  elements ${left(u.month.elements, l.month.elements)}, routes ${left(u.month.routes, l.month.routes)}, nearby ${left(u.month.nearby, l.month.nearby)}`)
