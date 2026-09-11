/**
 * The Worker's whole surface. It only ever sees /api/* — everything else is
 * served straight from static assets (run_worker_first in wrangler.jsonc), so
 * the app itself costs no Worker invocations at all.
 */
export async function handle(request: Request, _env: Env): Promise<Response> {
  const { pathname } = new URL(request.url)
  if (pathname === '/api/health') return json({ ok: true })
  return json({ error: 'Not found' }, 404)
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}
