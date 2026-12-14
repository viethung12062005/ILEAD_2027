/* Cloudflare Pages Function: same-origin proxy for every /api/* request.
   It decides the visitor's audience (Vietnam delegate or international delegate) from the country Cloudflare sees,
   and tells the backend with a signed header. The browser can never choose or forge the audience:
   any X-Region* header sent by the client is deleted first, and the backend only trusts a valid signature.
   Setup and local run: see web/README.md. */

type Env = {
  BACKEND_ORIGIN?: string
  REGION_SECRET?: string
  ALLOW_REGION_OVERRIDE?: string
  /* Secret keys that go in the delegate links (?as=<key>). They are not words like vn or idg, so a link cannot be guessed or switched by hand.
     Rotate by setting a new value; the old link then falls back to the country. */
  AUDIENCE_VN_KEY?: string
  AUDIENCE_IDG_KEY?: string
}

/* Equal strings, compared without stopping at the first difference. An unset key never matches. */
function same(given: string, key?: string): boolean {
  if (!key || key.length < 3 || given.length !== key.length) return false
  let diff = 0
  for (let i = 0; i < key.length; i++) diff |= given.charCodeAt(i) ^ key.charCodeAt(i)
  return diff === 0
}
type Ctx = { request: Request & { cf?: { country?: string } }; env: Env }

const REGION_HEADERS = ['x-region', 'x-region-ts', 'x-region-sig']
/* Dropped from the forwarded request: hop-by-hop headers and anything the client could use to spoof identity. */
const DROP_REQUEST = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'x-dev-region', 'x-audience', 'x-visitor-country', 'cf-connecting-ip', 'x-forwarded-for', 'x-real-ip', ...REGION_HEADERS]

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })

async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('')
}

export const onRequest = async ({ request, env }: Ctx): Promise<Response> => {
  const origin = (env.BACKEND_ORIGIN || '').replace(/\/+$/, '')
  const secret = env.REGION_SECRET || ''
  if (!origin || !secret) return json(503, { ok: false, code: 'unavailable', error: 'The service is not configured.' })

  const url = new URL(request.url)
  /* The audience defaults to the visitor's country. A link made for one audience (/register?as=vn or ?as=idg) overrides it through
     the X-Audience header the page sends, so an international delegate who is in Vietnam still gets the international form. */
  let region: 'vn' | 'intl' = request.cf?.country === 'VN' ? 'vn' : 'intl'
  const chosen = request.headers.get('x-audience') || ''
  if (chosen) {
    if (same(chosen, env.AUDIENCE_VN_KEY)) region = 'vn'
    else if (same(chosen, env.AUDIENCE_IDG_KEY)) region = 'intl'
  }
  /* Local simulation only: honoured when ALLOW_REGION_OVERRIDE=true, which is set in web/.dev.vars and nowhere else. */
  if (env.ALLOW_REGION_OVERRIDE === 'true') {
    const asked = request.headers.get('x-dev-region') || url.searchParams.get('as')
    if (asked === 'vn' || asked === 'intl') region = asked
  }

  const headers = new Headers()
  request.headers.forEach((value, name) => {
    if (!DROP_REQUEST.includes(name.toLowerCase())) headers.set(name, value)
  })
  const ts = String(Math.floor(Date.now() / 1000))
  headers.set('X-Region', region)
  headers.set('X-Region-Ts', ts)
  headers.set('X-Region-Sig', await sign(secret, `${region}.${ts}`))
  /* The visitor's country as Cloudflare sees it (two letters), for the visit counter. Only trusted by the backend together with the signature above. */
  const country = request.cf?.country
  if (typeof country === 'string' && /^[A-Za-z]{2}$/.test(country)) headers.set('X-Visitor-Country', country)

  /* The real client address, for the backend's rate limiting (it reads CF-Connecting-IP, then X-Forwarded-For, when TRUST_PROXY=true). */
  const ip = request.headers.get('cf-connecting-ip')
  if (ip) {
    headers.set('CF-Connecting-IP', ip)
    headers.set('X-Forwarded-For', ip)
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  let upstream: Response
  try {
    /* The body is passed as a stream, so uploads are not buffered. */
    upstream = await fetch(`${origin}${url.pathname}${url.search}`, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual' })
  } catch {
    return json(502, { ok: false, code: 'bad_gateway', error: 'The service is unreachable.' })
  }

  /* A response may depend on the visitor's country, so it must never be stored by a shared cache. */
  const out = new Response(upstream.body, upstream)
  out.headers.set('Cache-Control', 'private, no-store')
  out.headers.append('Vary', 'Cookie')
  out.headers.delete('CDN-Cache-Control')
  out.headers.delete('Cloudflare-CDN-Cache-Control')
  return out
}
