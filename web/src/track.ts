/* Visit counter and "how you found us". Do Not Track turns all of it off, and the admin pages are never counted.
   Sent without any identifier to /api/track: a page view, a click on a link, a placed order, and which step of a registration form was reached.
   With a view, click or order: the page path, the referring site's host name (or, when there is none, the platform of an ad or share tag in the address),
   the utm_* words of the arriving link, and the name of the clicked link. A form step sends only the step number. No cookie, no form content;
   the server counts per day and hour and keeps no IP address.
   Kept on this device only (localStorage, 30 days): the last 10 arrivals (time, utm words, referring host, platform; never the value of a click id),
   the number of visits and the first visit, and the highest form step already counted. The arrivals leave the device only inside a registration
   whose optional "Help us make ILEAD better" box is ticked, where they are kept with that registration for the Organizing Committee. */

const ORIGIN: string = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? (import.meta.env.DEV ? 'http://localhost:8787' : '')
const KEY = 'ilead27.utm'
const UTM_KEYS = ['source', 'medium', 'campaign', 'content'] as const
const JOURNEY_STORE = 'ilead27.journey'
const STEPS_KEY = 'ilead27.steps'
const KEEP_MS = 30 * 86400_000
const VISIT_GAP_MS = 30 * 60_000
const MAX_TOUCHES = 10
/* Only the presence of these tags is read. igsh comes first: Instagram links can carry fbclid too. */
const CLICK_IDS = [['igsh', 'instagram'], ['ttclid', 'tiktok'], ['gclid', 'google'], ['fbclid', 'facebook']] as const
type Platform = (typeof CLICK_IDS)[number][1]
export type Touch = Partial<Record<(typeof UTM_KEYS)[number], string>> & { at: number; ref?: string; platform?: Platform }
export type Journey = { firstSeen: number; lastSeen: number; visits: number; touches: Touch[] }
type Utm = Partial<Record<(typeof UTM_KEYS)[number], string>> & { ref?: string }

const off = (): boolean => {
  try {
    return navigator.doNotTrack === '1' || /^\/admin(\/|$)/.test(location.pathname)
  } catch {
    return true
  }
}

function readUtm(): Utm {
  const q = new URLSearchParams(location.search)
  const out: Utm = {}
  for (const k of UTM_KEYS) {
    const v = q.get(`utm_${k}`)
    if (v) out[k] = v.slice(0, 60)
  }
  return out
}
function platform(): Platform | undefined {
  const q = new URLSearchParams(location.search)
  return CLICK_IDS.find(([id]) => q.has(id))?.[1]
}
function referrerHost(): string {
  try {
    const h = new URL(document.referrer).hostname
    return h && h !== location.hostname ? h : ''
  } catch {
    return ''
  }
}

function stored<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') as T | null
  } catch {
    return null
  }
}
function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage blocked: nothing is remembered */
  }
}
function loadJourney(now: number): Journey | null {
  const j = stored<Journey>(JOURNEY_STORE)
  return j && Array.isArray(j.touches) && typeof j.firstSeen === 'number' && now - j.firstSeen < KEEP_MS ? j : null
}

/* One arrival per page load: a new visit after 30 quiet minutes, or a link carrying something new. A reload adds nothing. */
function recordArrival(): void {
  if (off()) return
  const now = Date.now()
  const touch: Touch = { at: now, ...readUtm() }
  const ref = referrerHost()
  if (ref) touch.ref = ref
  const p = platform()
  if (p) touch.platform = p
  const j = loadJourney(now) ?? { firstSeen: now, lastSeen: 0, visits: 0, touches: [] }
  const signature = (t?: Touch) => JSON.stringify([t?.source, t?.medium, t?.campaign, t?.content, t?.ref, t?.platform])
  const newVisit = now - j.lastSeen > VISIT_GAP_MS
  const tagged = signature(touch) !== signature()
  if (newVisit) j.visits += 1
  if (newVisit || (tagged && signature(touch) !== signature(j.touches[j.touches.length - 1]))) j.touches.push(touch)
  /* The first arrival is always kept, then the newest ones. */
  if (j.touches.length > MAX_TOUCHES) j.touches.splice(1, j.touches.length - MAX_TOUCHES)
  j.lastSeen = now
  keep(JOURNEY_STORE, j)
}

/* What goes with a registration when the optional box is ticked. Nothing when Do Not Track is on or nothing was kept. */
export function journeyToShare(): { consent: true; firstSeen: number; visits: number; touches: Touch[] } | undefined {
  if (off()) return undefined
  const j = loadJourney(Date.now())
  return j?.touches.length ? { consent: true, firstSeen: j.firstSeen, visits: j.visits, touches: j.touches } : undefined
}

/* First touch of this tab: the utm words in the address, or else the site that sent the visitor. Kept for the tab, replaced only by a newer tagged link. */
function touch(): Utm {
  let kept: Utm = {}
  try {
    kept = JSON.parse(sessionStorage.getItem(KEY) || '{}') as Utm
  } catch {
    kept = {}
  }
  const fresh = readUtm()
  if (Object.keys(fresh).length) kept = fresh
  if (!kept.ref) {
    const p = platform()
    const h = referrerHost() || (!kept.source && p ? `${p}.com` : '')
    if (h) kept.ref = h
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
  post({ kind, path: location.pathname || '/', ref: t.ref || '', utm: { source: t.source, medium: t.medium, campaign: t.campaign, content: t.content }, ...extra })
}

function post(event: object): void {
  const body = JSON.stringify(event)
  try {
    void fetch(`${ORIGIN}/api/track`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, cache: 'no-store' }).catch(() => {})
  } catch {
    /* counting must never break the page */
  }
}

export const trackView = (): void => send('view')
export const trackOrder = (): void => send('order')

/* Form drop-off: each step is counted once per browser until a registration is submitted. The step after the last one means "submitted". */
type Reached = Partial<Record<'vn' | 'idg', { n: number; at: number }>>
export function trackStep(form: 'vn' | 'idg', step: number): void {
  if (off()) return
  const now = Date.now()
  const all = stored<Reached>(STEPS_KEY) ?? {}
  const seen = all[form]
  const had = seen && now - seen.at < KEEP_MS ? seen.n : -1
  if (step <= had) return
  keep(STEPS_KEY, { ...all, [form]: { n: step, at: had < 0 ? now : seen!.at } })
  for (let i = had + 1; i <= step; i++) post({ kind: 'step', link: `${form}_${i}` })
}
export function resetSteps(form: 'vn' | 'idg'): void {
  const all = stored<Reached>(STEPS_KEY)
  if (all?.[form]) keep(STEPS_KEY, { ...all, [form]: undefined })
}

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
  recordArrival()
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
