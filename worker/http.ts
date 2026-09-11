export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/**
 * Browsers say where a request came from, so another site can't drive these
 * routes through its own visitors' browsers. A caller without the header (a
 * script) gets through: it could forge the header anyway, and each route has
 * its own brake behind this one.
 */
export function crossSite(request: Request): boolean {
  const site = request.headers.get('Sec-Fetch-Site')
  return site !== null && site !== 'same-origin'
}
