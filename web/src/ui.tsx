import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'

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
  venue: ['about', 'venue'],
  aiesec: ['about', 'aiesec'],
  hosting: ['about', 'hosting'],
  conference: ['ilead', 'conference'],
  theme: ['ilead', 'theme'],
  activities: ['ilead', 'activities'],
  events: ['ilead', 'events'],
  agenda: ['ilead', 'agenda'],
  fees: ['ilead', 'fees'],
}

/** `#/about/venue` is the About us page, scrolled to the Venue part. */
const parse = (): [string, string] => {
  const [page = '', part = ''] = window.location.hash.replace(/^#\/?/, '').split('/')
  return MOVED[page] ?? [page, part]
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

export const useRoute = () => {
  const [route, setRoute] = useState(() => parse()[0])
  useEffect(() => {
    jump(parse()[1])
    const onChange = () => {
      const [page, part] = parse()
      setRoute(page)
      jump(part)
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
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
  ['about', 'About us', 'Vietnam, the venue, AIESEC and the committee welcoming you.'],
  ['ilead', 'ILEAD 2027', 'The conference, its theme, the days and what you pay.'],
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
    ['venue', 'Venue'],
    ['aiesec', 'AIESEC in Vietnam'],
    ['hosting', 'Hosting Local Committee'],
  ],
  ilead: [
    ['conference', 'Conference'],
    ['theme', 'Theme'],
    ['activities', 'Activities'],
    ['events', 'Events'],
    ['agenda', 'Agenda'],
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
  const here = (key: string) => (route === key ? 'page' : undefined)
  return (
    <header className={`header ${solid || open ? 'is-solid' : ''}`}>
      <a className="brand" href="#/" aria-label="ILEAD 2027 home">
        <img src={asset('art/ilead-lockup-pink.webp')} alt="ILEAD 2027" />
      </a>
      <button className="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Menu
      </button>
      <nav className={open ? 'is-open' : ''} aria-label="Main">
        {MENU.map((key) =>
          key === 'register' ? (
            <a key={key} className="btn-primary nav-register" href="#/register">
              Register
            </a>
          ) : GROUPS[key] ? (
            <div key={key} className={`nav-group ${shut === key ? 'is-shut' : ''}`} onMouseLeave={() => setShut('')}>
              <a className="nav-parent" href={`#/${key}`} onClick={() => setShut(key)} aria-haspopup="true" aria-current={here(key)}>
                {name(key)}
                <span className="caret" aria-hidden="true" />
              </a>
              <ul className="dropdown">
                {GROUPS[key].map(([part, label]) => (
                  <li key={part}>
                    <a href={`#/${key}/${part}`} onClick={() => setShut(key)}>
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <a key={key} href={`#/${key}`} aria-current={here(key)}>
              {name(key)}
            </a>
          ),
        )}
      </nav>
    </header>
  )
}

/** Closes every page with a link to the next one in the journey. */
export function NextStep({ route }: { route: string }) {
  const i = JOURNEY.findIndex(([key]) => key === route)
  if (i < 0 || i >= JOURNEY.length - 1) return null
  const [key, name, note] = JOURNEY[i + 1]
  return (
    <Scene tone="night" className="next-step">
      <div className="center reveal">
        <p className="eyebrow">Next</p>
        <h2>{name}</h2>
        <p>{note}</p>
        <div className="actions">
          <a className="btn-primary" href={`#/${key}`}>
            Continue to {name}
          </a>
        </div>
      </div>
    </Scene>
  )
}

export function Footer() {
  return (
    <footer className="scene scene-sea footer">
      <Art name="mist" style={{ left: '-4%', top: '2%', width: '36vw' }} speed={0.04} />
      <Art name="boat" className="bob" style={{ right: '9%', top: '12%', width: 'clamp(90px, 11vw, 170px)' }} />
      <div className="wrap">
        <p className="display footer-mark">Ilead 2027</p>
        <p>27 – 31 January 2027 · TAM CHUC, HA NAM, VIETNAM</p>
        <nav aria-label="Footer">
          {MENU.map((key) => (
            <a key={key} href={`#/${key}`}>
              {name(key)}
            </a>
          ))}
        </nav>
        <p className="fine">
          National Conference of AIESEC in Vietnam. Preview build. <a href={asset('photo-credits.txt')}>Photo credits</a>
        </p>
      </div>
    </footer>
  )
}
