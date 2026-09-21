import type { CarpoolView } from './model'
import type { CarpoolOps } from './ops'
import { CARPOOL_ID } from './model'
import type { Tally } from '../stats'

export interface Preview {
  /** The card's headline in a group chat. */
  title: string
  description: string
  /** The browser tab. */
  pageTitle: string
}

function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

/**
 * What a chat preview says about a carpool: the organizer's name, the title
 * they gave it and the date — words people typed. Never the destination's
 * name: that's Google's, and it may not be kept on the server to write here.
 */
export function previewOf(c: CarpoolView): Preview {
  const t = c.trip
  const n = c.people.length
  return {
    title: `${t.organizerName} started a carpool${t.title ? `: ${t.title}` : ''}`,
    description: `${dayLabel(t.eventDate)} · ${n} ${n === 1 ? 'person' : 'people'} in so far — add where you're leaving from, and Shotgun works out who picks up whom.`,
    pageTitle: `${t.title ?? `${t.organizerName}'s carpool`} · Shotgun`,
  }
}

/**
 * The app's page, with the carpool's preview written into its head. Group
 * chats fetch a link without running it, so this is the only place a preview
 * can come from. HTMLRewriter escapes what it's given, so nothing typed into
 * a carpool can break out of an attribute. The page is never indexed: its
 * address is the key to the carpool.
 */
function withPreview(page: Response, preview: Preview | null, url: string): Response {
  let rewriter = new HTMLRewriter()
    .on('head', { element: (e) => void e.append('<meta name="robots" content="noindex" />', { html: true }) })
    .on('link[rel="canonical"]', { element: (e) => void e.remove() })
  if (preview) {
    rewriter = rewriter
      .on('title', { element: (e) => void e.setInnerContent(preview.pageTitle) })
      .on('meta[name="description"]', { element: (e) => void e.setAttribute('content', preview.description) })
      .on('meta[property="og:title"]', { element: (e) => void e.setAttribute('content', preview.title) })
      .on('meta[property="og:description"]', { element: (e) => void e.setAttribute('content', preview.description) })
      .on('meta[property="og:url"]', { element: (e) => void e.setAttribute('content', url) })
  }
  const out = rewriter.transform(page)
  const headers = new Headers(out.headers)
  headers.set('X-Robots-Tag', 'noindex')
  // Someone joining changes the preview; nothing in between should hold an old one.
  headers.set('Cache-Control', 'no-store')
  return new Response(out.body, { status: preview ? 200 : 404, headers })
}

/** GET /carpool/:id — the app itself, with a preview a group chat can read. */
export async function carpoolPage(request: Request, env: Env, tally: Tally = () => {}): Promise<Response> {
  const url = new URL(request.url)
  const page = await env.ASSETS.fetch(new URL('/', url))
  // Dark until launch: the address shows the planner, as any unknown path would.
  if (env.CARPOOLS !== 'on') return page
  const id = /^\/carpool\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  let carpool: CarpoolView | null = null
  if (id && CARPOOL_ID.test(id)) {
    try {
      carpool = await (env.CARPOOL.get(env.CARPOOL.idFromName(id)) as unknown as CarpoolOps).read()
    } catch {
      carpool = null
    }
  }
  // A browser opening the link says it's a document navigation; a chat fetching
  // it for a preview doesn't. Only that one bit is used, and it isn't kept.
  if (carpool) tally(request.headers.get('Sec-Fetch-Dest') === 'document' ? 'carpool_page_loaded' : 'carpool_link_previewed')
  return withPreview(page, carpool ? previewOf(carpool) : null, url.href)
}
