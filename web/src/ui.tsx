import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Waves } from './story'
import { audienceKey } from './api'

export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`

type ArtProps = { name: string; style: CSSProperties; speed?: number; flip?: boolean; className?: string }

/** A painted layer. `speed` moves it against the scroll for depth. */
export function Art({ name, style, speed = 0, flip, className = '' }: ArtProps) {
  return (
    <div className={`art ${className}`} style={style} data-speed={speed || undefined} aria-hidden="true">
      <img src={asset(`art/${name}.webp`)} alt="" style={flip ? { transform: 'scaleX(-1)' } : undefined} />
    </div>
  )
}

/** Painted layers for the register pages (VN and IDG): the cloth ribbon on the right, plus the caravan walking along the bottom-left corner so the margin is not bare.
    The extra layers sit outside the form column and are hidden on narrow screens. */
export function RegisterArt() {
  return (
    <>
      <Art name="ribbon-d" className="drift reg-ribbon" style={{ right: '-7%', top: '34%', width: '26vw' }} speed={0.08} />
      <Art name="ribbon-b" className="drift reg-deco" style={{ left: '-6%', top: '30%', width: '22vw' }} speed={0.06} />
      <Art name="ribbon-c" className="drift reg-deco" style={{ right: '-4%', top: '72%', width: '17vw' }} speed={0.05} />
      <Art name="cloud-soft" className="drift reg-deco" style={{ left: '1%', top: '12%', width: '16vw', opacity: 0.9 }} speed={0.04} />
      <Art name="caravan" className="reg-deco" style={{ left: '2%', bottom: '-0.4%', top: 'auto', width: '42vw' }} />
    </>
  )
}

export function Photo({ name, alt, tilt = 0, caption, className = '' }: { name: string; alt: string; tilt?: number; caption?: string; className?: string }) {
  return (
    <figure className={`photo reveal ${className}`} style={{ '--tilt': `${tilt}deg` } as CSSProperties}>
      <img src={asset(`photos/${name}.webp`)} alt={alt} loading="lazy" />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}

export function Scene({ id, tone, art, className = '', children }: { id?: string; tone: string; art?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={`scene scene-${tone} ${className}`}>
      {art}
      <div className="wrap">{children}</div>
    </section>
  )
}

/** Older single-page links still work: they open the combined page and jump to the same section. */
const MOVED: Record<string, [string, string]> = {
  vietnam: ['about', 'vietnam'],
  venue: ['ilead', 'venue'],
  aiesec: ['about', 'aiesec'],
  hosting: ['about', 'hosting'],
  conference: ['ilead', 'venue'],
  theme: ['ilead', 'theme'],
  activities: ['ilead', 'venue'],
  events: ['ilead', 'events'],
  agenda: ['ilead', 'events'],
  fees: ['ilead', 'fees'],
}

/** `/venue` opens the ILEAD 2027 page, scrolled to the Venue part. */
const parse = (): [string, string] => {
  const [page = '', part = ''] = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')
  return MOVED[page] ?? [page, part]
}

/** Keep the audience key (`?as=`) on every in-app address, so a link copied from any page still opens the right form. */
const withAudience = (to: string) => {
  const k = audienceKey()
  if (!k) return to
  const u = new URL(to, window.location.origin)
  if (!u.searchParams.has('as')) u.searchParams.set('as', k)
  return u.pathname + u.search + u.hash
}

/** Move to another in-app path without reloading the page. */
export const go = (to: string) => {
  window.history.pushState(null, '', withAudience(to))
  window.dispatchEvent(new Event('ilead:nav'))
}

const jump = (part: string) => {
  // The link that was clicked keeps focus, which would hold the menu open over the roof.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  // Skip the roof and menu animation while moving: the roof is simply there at the top, the bar simply there elsewhere.
  const root = document.documentElement
  root.classList.add('snap')
  window.setTimeout(() => root.classList.remove('snap'), 700)
  if (!part) return window.scrollTo(0, 0)
  // The page has just been swapped in: wait for it to lay out before scrolling to the part.
  window.setTimeout(() => document.getElementById(part)?.scrollIntoView({ block: 'start' }), 120)
}

const SHOP_OPEN = import.meta.env.VITE_STORE_OPEN === 'true'
export const useRoute = () => {
  const [route, setRoute] = useState(() => parse()[0])
  useEffect(() => {
    // A key seen earlier in this tab goes back into the address of whatever page was opened (a typed address, the home button).
    const here = window.location.pathname + window.location.search + window.location.hash
    if (withAudience(here) !== here) window.history.replaceState(null, '', withAudience(here))
    // A typed or pasted address of any page (`/register`, `/ilead`, `/store`...) opens the home page instead, keeping `?as=`; pages are reached from the menu and buttons. The admin page is left alone, and so is the open shop: a reload must keep the payment details on screen, and its address is shared during a megalive.
    const { pathname } = window.location
    if (pathname !== '/' && !/^\/admin(\/|$)/.test(pathname) && !(SHOP_OPEN && pathname === '/store')) {
      window.history.replaceState(null, '', '/' + window.location.search)
      setRoute(parse()[0])
    }
    // Older links such as `/#/venue` or `#faq` become clean paths.
    const { hash, search } = window.location
    if (hash) {
      window.history.replaceState(null, '', `/${hash.replace(/^#\/?/, '')}${search}`)
      setRoute(parse()[0])
    }
    jump(parse()[1])
    const onChange = () => {
      const [page, part] = parse()
      setRoute(page)
      jump(part)
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a')
      if (!a || (a.target && a.target !== '_self')) return
      const href = a.getAttribute('href') ?? ''
      if (!href.startsWith('/') || href.startsWith('//')) return
      e.preventDefault()
      go(href)
    }
    window.addEventListener('popstate', onChange)
    window.addEventListener('ilead:nav', onChange)
    document.addEventListener('click', onClick)
    return () => {
      window.removeEventListener('popstate', onChange)
      window.removeEventListener('ilead:nav', onChange)
      document.removeEventListener('click', onClick)
    }
  }, [])
  return route
}

/** Parallax and reveal-on-scroll for the current page. */
export function useMotion(route: string) {
  useEffect(() => {
    const reveals = document.querySelectorAll('.reveal')
    // Entering plays the effect. Only leaving through the bottom resets it, so it replays when scrolling down, not up.
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting && e.intersectionRatio >= 0.15) e.target.classList.add('is-in')
          else if (!e.isIntersecting && !calm && e.boundingClientRect.top > 0) e.target.classList.remove('is-in')
        }),
      { threshold: [0, 0.15] },
    )
    reveals.forEach((el) => observer.observe(el))

    const still = window.matchMedia('(prefers-reduced-motion: reduce), (max-width: 700px)').matches
    const layers = still ? [] : Array.from(document.querySelectorAll<HTMLElement>('[data-speed]'))
    let frame = 0
    const update = () => {
      frame = 0
      for (const el of layers) {
        const box = el.parentElement!.getBoundingClientRect()
        const offset = Math.max(box.top, -box.height)
        el.style.setProperty('--py', `${(offset * Number(el.dataset.speed)).toFixed(1)}px`)
      }
    }
    const onScroll = () => {
      frame ||= requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [route])
}

/** Every page in the order a visitor is guided through it. The last link of each page points to the next one. */
export const JOURNEY: [string, string, string][] = [
  ['', 'Home', 'Where the journey starts.'],
  ['about', 'About us', 'Vietnam, AIESEC in Vietnam and the committee welcoming you.'],
  ['ilead', 'ILEAD 2027', 'The conference, the venue, its theme, the days and what you pay.'],
  ['store', 'Store', 'Carry a piece of the road home.'],
  ['faq', 'FAQ', 'Quick answers before you register.'],
  ['register', 'Register', 'Take the road with us.'],
]

/** The menu and the footer list the same top-level items. */
const MENU = ['register', '', 'about', 'ilead', 'store', 'faq']

/** Parts of a page, reachable from the dropdown. */
const GROUPS: Record<string, [string, string][]> = {
  about: [
    ['vietnam', 'Vietnam'],
    ['aiesec', 'AIESEC in Vietnam'],
    ['hosting', 'Hosting Local Committee'],
  ],
  ilead: [
    ['venue', 'Venue'],
    ['theme', 'Theme'],
    ['events', 'Events & Agenda'],
    ['fees', 'Fee Policy'],
  ],
}

const name = (key: string) => JOURNEY.find(([k]) => k === key)?.[1] ?? key

export function Header({ route }: { route: string }) {
  const [solid, setSolid] = useState(false)
  const [open, setOpen] = useState(false)
  const [shut, setShut] = useState('')
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => setOpen(false), [route])
  // While the phone menu is open the page behind it must not scroll
  useEffect(() => {
    document.documentElement.classList.toggle('menu-open', open)
    return () => document.documentElement.classList.remove('menu-open')
  }, [open])
  const here = (key: string) => (route === key ? 'page' : undefined)
  return (
    <header className={`header ${solid || open ? 'is-solid' : ''}`}>
      <a className="brand" href="/" aria-label="ILEAD 2027 home">
        <img src={asset('art/logo-star-glass.webp')} alt="ILEAD 2027" />
      </a>
      <button className="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Menu
      </button>
      <nav className={open ? 'is-open' : ''} aria-label="Main">
        {MENU.map((key) =>
          key === 'register' ? (
            <a key={key} className="btn-primary nav-register" href="/register">
              Register
            </a>
          ) : GROUPS[key] ? (
            <div key={key} className={`nav-group ${shut === key ? 'is-shut' : ''}`} onMouseLeave={() => setShut('')}>
              <a className="nav-parent" href={`/${key}`} onClick={() => setShut(key)} aria-haspopup="true" aria-current={here(key)}>
                {name(key)}
                <span className="caret" aria-hidden="true" />
              </a>
              <ul className="dropdown">
                {GROUPS[key].map(([part, label]) => (
                  <li key={part}>
                    <a href={`/${key}/${part}`} onClick={() => setShut(key)}>
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <a key={key} href={`/${key}`} aria-current={here(key)}>
              {name(key)}
            </a>
          ),
        )}
      </nav>
      {open && <button type="button" className="menu-scrim" aria-label="Close menu" tabIndex={-1} onClick={() => setOpen(false)} />}
    </header>
  )
}

/** The "next page" band at the end of a page was removed on request; pages still render it, so it returns nothing. */
export function NextStep(_props: { route: string }) {
  return null
}

export function Footer() {
  return (
    <footer className="scene scene-sea footer">
      <Art name="stars" style={{ left: 0, top: 0, width: '100%' }} />
      <Art name="mist" style={{ right: '-4%', top: '2%', width: '36vw' }} speed={0.04} />
      <Art name="boat" className="bob" style={{ right: '9%', bottom: '8%', width: 'clamp(90px, 11vw, 170px)' }} />
      <div className="wrap">
        <p className="display footer-mark">ILEAD 2027</p>
        <p>27 – 31 January 2027 · NINH BINH, VIETNAM</p>
        <nav aria-label="Footer">
          {MENU.map((key) => (
            <a key={key} href={`/${key}`}>
              {name(key)}
            </a>
          ))}
        </nav>
        <p className="footer-contact">
          <span>Contact us</span>
          <a href="https://www.instagram.com/aiv.conferences/" target="_blank" rel="noopener noreferrer" aria-label="Instagram: aiv.conferences">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="5" />
              <circle cx="12" cy="12" r="4.2" />
              <circle cx="17.4" cy="6.6" r="1" fill="currentColor" stroke="none" />
            </svg>
            aiv.conferences
          </a>
          <a href="mailto:ocilead27@aiesec.net" aria-label="Email: ocilead27@aiesec.net">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2.5" />
              <path d="M3.5 7.5 12 13.5l8.5-6" />
            </svg>
            ocilead27@aiesec.net
          </a>
        </p>
        <p className="fine">
          National Conference of AIESEC in Vietnam.
        </p>
      </div>
      <Waves />
    </footer>
  )
}
