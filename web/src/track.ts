/* Visit counter. Sends three kinds of event to /api/track: a page view, a click on a link, and a placed order.
   What leaves the browser: the page path, the referring site's host name, the utm_* words of the link the visitor arrived by, and the name of the clicked link.
   What does not: no cookie, no identifier, no form content. The server counts per day and hour and keeps no IP address. Do Not Track turns it off. */

const ORIGIN: string = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? (import.meta.env.DEV ? 'http://localhost:8787' : '')
const KEY = 'ilead27.utm'
const UTM_KEYS = ['source', 'medium', 'campaign', 'content'] as const
type Utm = Partial<Record<(typeof UTM_KEYS)[number], string>> & { ref?: string }

const off = (): boolean => {
  try {
    return navigator.doNotTrack === '1' || /^\/admin(\/|$)/.test(location.pathname)
  } catch {
    return true
  }
}

/* First touch of this tab: the utm words in the address, or else the site that sent the visitor. Kept for the tab, replaced only by a newer tagged link. */
function touch(): Utm {
  let kept: Utm = {}
  try {
    kept = JSON.parse(sessionStorage.getItem(KEY) || '{}') as Utm
  } catch {
    kept = {}
  }
  const q = new URLSearchParams(location.search)
  const fresh: Utm = {}
  for (const k of UTM_KEYS) {
    const v = q.get(`utm_${k}`)
    if (v) fresh[k] = v.slice(0, 60)
  }
  if (Object.keys(fresh).length) kept = fresh
  if (!kept.ref) {
    try {
      const h = new URL(document.referrer).hostname
      if (h && h !== location.hostname) kept.ref = h
    } catch {
      /* no referrer */
    }
  }
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept))
  } catch {
    /* storage blocked: still counted, without first touch */
  }
  return kept
}

function send(kind: 'view' | 'click' | 'order', extra: { link?: string } = {}): void {
  if (off()) return
  const t = touch()
  const body = JSON.stringify({ kind, path: location.pathname || '/', ref: t.ref || '', utm: { source: t.source, medium: t.medium, campaign: t.campaign, content: t.content }, ...extra })
  try {
    void fetch(`${ORIGIN}/api/track`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, cache: 'no-store' }).catch(() => {})
  } catch {
    /* counting must never break the page */
  }
}

export const trackView = (): void => send('view')
export const trackOrder = (): void => send('order')

/* A click on a link is named by data-track="name" when the element has one, otherwise by where it goes. */
function linkName(a: HTMLAnchorElement): string {
  const named = a.closest('[data-track]')?.getAttribute('data-track')
  if (named) return named
  const href = a.getAttribute('href') || ''
  if (href.startsWith('mailto:')) return 'email'
  if (href.startsWith('tel:')) return 'phone'
  try {
    const u = new URL(href, location.href)
    if (u.hostname !== location.hostname) return `out_${u.hostname.replace(/^www\./, '')}`
    return `go_${u.pathname.replace(/^\//, '') || 'home'}`
  } catch {
    return ''
  }
}

let wired = false
export function startTracking(): void {
  if (wired) return
  wired = true
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target instanceof Element ? e.target.closest('a[href], [data-track]') : null
      if (!el) return
      const name = el instanceof HTMLAnchorElement ? linkName(el) : el.getAttribute('data-track') || ''
      if (name) send('click', { link: name })
    },
    { capture: true },
  )
}
