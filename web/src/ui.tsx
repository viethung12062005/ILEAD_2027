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

export function Scene({ id, tone, art, children }: { id?: string; tone: string; art?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className={`scene scene-${tone}`}>
      {art}
      <div className="wrap">{children}</div>
    </section>
  )
}

export const useRoute = () => {
  const read = () => window.location.hash.replace(/^#\/?/, '')
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => {
      setRoute(read())
      window.scrollTo(0, 0)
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
    const observer = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add('is-in')),
      { threshold: 0.15 },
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

const NAV = [
  ['about', 'About'],
  ['venue', 'Venue'],
  ['vietnam', 'Vietnam'],
  ['store', 'Store'],
  ['fees', 'Fees'],
]

export function Header({ route }: { route: string }) {
  const [solid, setSolid] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => setOpen(false), [route])
  return (
    <header className={`header ${solid || open ? 'is-solid' : ''}`}>
      <a className="brand" href="#/" aria-label="ILEAD 2027 home">
        <img src={asset('art/logo-star.webp')} alt="" />
      </a>
      <button className="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Menu
      </button>
      <nav className={open ? 'is-open' : ''} aria-label="Main">
        <a className="btn-primary nav-register" href="#/register">
          Register
        </a>
        {NAV.map(([key, label]) => (
          <a key={key} href={`#/${key}`} aria-current={route === key ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
    </header>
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
          {[...NAV, ['faq', 'FAQ'], ['register', 'Register']].map(([key, label]) => (
            <a key={key} href={`#/${key}`}>
              {label}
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
