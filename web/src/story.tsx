// Home page chapters. Copy follows the organisers' "Overview" document.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Art, Photo, Scene, asset } from './ui'

export const scrollToId = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })

const wavePath = (y: number, height: number) =>
  `M0 ${y} ${Array.from({ length: 8 }, (_, i) => `Q${i * 360 + 180} ${y + (i % 2 ? height : -height)} ${(i + 1) * 360} ${y}`).join(' ')} V160 H0 Z`

export function Waves() {
  return (
    <div className="waves" aria-hidden="true">
      {[wavePath(60, 38), wavePath(88, 30), wavePath(118, 24)].map((d, i) => (
        <svg key={d} className={`wave wave-${i + 1}`} viewBox="0 0 2880 160" preserveAspectRatio="none">
          <path d={d} />
        </svg>
      ))}
    </div>
  )
}

const LETTER = [
  'Have you ever wondered how far a single journey can take you?',
  'For generations, the story of Vietnam has been shaped by people who journeyed before us, from the mountains to the open sea, carrying their stories, hopes and spirit forward. Today, we find ourselves on a journey of our own.',
  'ILEAD 2027 brings together delegates from AIESEC in Vietnam and other AIESEC entities around the world for five days of learning, sharing, and connecting across borders. Under this year’s theme, PAVE THE WAY – Enable Real Changemakers, we step outside what we know, meet different perspectives and build a future where people from different backgrounds can grow together.',
  'The road ahead is ours to build. See you at ILEAD 2027!',
]

export type Stat = { value: number; suffix: string; label: string; note: string }

const QUOTE = 'Begin on different paths, move towards a shared future.'

export const STATS: Stat[] = [
  { value: 200, suffix: '+', label: 'Delegates', note: 'AIESEC in Vietnam and other entities' },
  { value: 5, suffix: '', label: 'Days', note: '27 – 31 January 2027' },
  { value: 4, suffix: '+', label: 'Events', note: 'Special events across the five days' },
]

/** Counts up to `value` once it scrolls into view; shows the final number when motion is reduced. */
export function CountUp({ value, suffix, group = false }: { value: number; suffix: string; group?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setN(value)
      return
    }
    let frame = 0
    let done = false
    const observer = new IntersectionObserver(
      ([entry]) => {
        cancelAnimationFrame(frame)
        if (!entry.isIntersecting) {
          if (entry.boundingClientRect.top > 0) {
            done = false
            setN(0)
          }
          return
        }
        if (done) {
          setN(value)
          return
        }
        const start = performance.now()
        const tick = (now: number) => {
          const t = Math.min(Math.max((now - start) / 1600, 0), 1)
          setN(Math.round(value * (1 - Math.pow(1 - t, 3))))
          if (t < 1) frame = requestAnimationFrame(tick)
          else done = true
        }
        frame = requestAnimationFrame(tick)
      },
      { threshold: 0.6 },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [value])
  return (
    <span ref={ref}>
      {group ? n.toLocaleString('en-US') : n}
      {suffix}
    </span>
  )
}

export function StatGrid({ stats }: { stats: Stat[] }) {
  return (
    <div className="stats">
      {stats.map((stat, i) => (
        <div key={stat.label} className="stat reveal" style={{ '--d': i } as CSSProperties}>
          <p className="stat-value">
            <CountUp value={stat.value} suffix={stat.suffix} />
          </p>
          <p className="stat-label">{stat.label}</p>
          <p className="stat-note">{stat.note}</p>
        </div>
      ))}
    </div>
  )
}

/** The welcome letter and the conference facts, shown side by side. */
export function Welcome() {
  return (
    <Scene
      id="welcome"
      tone="letter"
      art={
        <>
          <Art name="clouds-drift" className="cloud" style={{ left: 0, top: '4%', width: 'clamp(220px, 30vw, 480px)' }} />
          <Art name="ribbon-b" className="drift" style={{ right: '-4%', top: '10%', width: '24vw' }} speed={0.08} />
          <Art name="star" className="welcome-star" style={{ left: '3%', top: '46%', width: 'clamp(54px, 6vw, 96px)' }} speed={-0.1} />
          <Art name="caravan" style={{ right: '-2%', bottom: '2%', width: '52vw' }} speed={0.06} />
        </>
      }
    >
      <div className="welcome-head reveal">
        <p className="eyebrow">ILEAD 2027</p>
        <h2 className="quote">
          {QUOTE.split(' ').map((word, i) => (
            <span key={i} style={{ '--i': i } as CSSProperties}>
              {word}{' '}
            </span>
          ))}
        </h2>
      </div>
      <div className="welcome-grid">
        <article className="letter reveal">
          <h3>Hey AIESEC!</h3>
          {LETTER.map((text) => (
            <p key={text}>
              {text.split('PAVE THE WAY – Enable Real Changemakers').flatMap((part, i) => (i ? [<strong key={i}>PAVE THE WAY – Enable Real Changemakers</strong>, part] : [part]))}
            </p>
          ))}
        </article>
        <StatGrid stats={STATS} />
      </div>
    </Scene>
  )
}

const ELIGIBLE = [
  'A current member of the National Team',
  'A current member of a Local Committee',
  'An outgoing member after Winter Phase 26.27',
  'An international delegate from another AIESEC entity who is eager to learn and create something bigger together',
]

export function ForMe() {
  return (
    <Scene tone="water" art={
        <>
          <Art name="clouds-drift" className="cloud" style={{ right: 0, top: '3%', width: 'clamp(220px, 30vw, 480px)' }} />
          <Art name="caravan" style={{ right: '-2%', bottom: '0', width: '44vw' }} speed={0.06} />
        </>
      }
    >
      <div className="split split-for-me">
        <div className="reveal for-me">
          <p className="eyebrow">Who it is for</p>
          <h2>Is ILEAD for me?</h2>
          <p>You don’t have to be at a certain point in your AIESEC journey to be part of this conference. Honestly, who does?</p>
          <p>
            Whether you’re a first-time newbie still figuring out all the AIESEC abbreviations, a senior, a TL, or a VP with 27 tabs open in
            your head, there’s always a place for you at ILEAD 2027.
          </p>
          <h3 className="who">Who can register?</h3>
          <p>You are eligible to register if you are:</p>
          <ul className="eligible">
            {ELIGIBLE.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="actions start">
            <a className="btn-primary" href="/about">
              Yes, that is me
            </a>
          </div>
        </div>
        <Photo name="hanoi-opera-house" alt="The Hanoi Opera House with motorbikes passing in the evening light" tilt={2} className="wide" />
      </div>
    </Scene>
  )
}

const REASONS = [
  [
    'Learn from experiences, not just presentations.',
    'At ILEAD, learning goes beyond just listening to our facilitators passively. Meet people who have been through different leadership journeys, bring your own team’s challenges to the table and find ideas you can actually put into practice. And not everything worth remembering happens in a session: from cultural exchanges to celebration nights, make friends beyond your comfort circle and create memories that stay with you long after the conference.',
  ],
  [
    'Experience the diversity of AIESEC in Vietnam.',
    'With 200+ delegates from different Local Committees across the country and international entities, ILEAD 2027 brings together people who may have very different ways of working, leading and seeing the world. Get to know their stories, exchange what makes each community unique, and discover just how much there is to learn from one another.',
  ],
  [
    'Turn 5 days into something that lasts.',
    'The conference may end on 31 January, but what you take home should go further. Through reflection and action planning, take time to connect what you’ve learned with your own speed, identify what you want to bring back to your team, and turn new perspectives into steps forward.',
  ],
  [
    'Give recognition to where it belongs.',
    'Behind every achievement are people who put all of their efforts in the work they do without any recognition. ILEAD is a moment to celebrate the efforts, milestones and stories of our members and Local Committees, and to appreciate the people who continue to pave the way for the next generation.',
  ],
]

const REASON_PHOTOS: (string | null)[] = ['reason-1', 'reason-2', 'reason-3', 'reason-4']

const SIDES: Record<number, string> = { 0: 'is-front', 1: 'is-next', [REASONS.length - 1]: 'is-prev' }

export function Reasons() {
  const [active, setActive] = useState(0)
  const [held, setHeld] = useState(false)
  const go = (index: number) => setActive((index + REASONS.length) % REASONS.length)

  useEffect(() => {
    if (held || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setTimeout(() => setActive((active + 1) % REASONS.length), 3000)
    return () => window.clearTimeout(timer)
  }, [active, held])

  useEffect(() => {
    if (!held) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(active + 1)
      else if (e.key === 'ArrowLeft') go(active - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [held, active])

  return (
    <Scene id="reasons" tone="water">
      <div className="reveal">
        <p className="eyebrow">Why join</p>
        <h2>Four reasons to say YES I DO to ILEAD 2027</h2>
      </div>
      <div className="reveal">
        <div
          className="carousel"
          aria-roledescription="carousel"
          tabIndex={0}
          onPointerEnter={(e) => e.pointerType === 'mouse' && setHeld(true)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHeld(false)}
          onFocus={(e) => e.currentTarget.matches(':focus-visible') && setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          {REASONS.map(([title, text], i) => (
            <article key={title} className={`slide ${SIDES[(i - active + REASONS.length) % REASONS.length] ?? ''}`} aria-hidden={i !== active} onClick={() => i !== active && go(i)}>
              {/* Replace with a consented photo of a past delegate. */}
              {REASON_PHOTOS[i] ? (
                <div className="slide-photo has-photo">
                  <img src={asset(`photos/${REASON_PHOTOS[i]}.webp`)} alt="" />
                </div>
              ) : (
                <div className="slide-photo">
                  <img src={asset('art/star.webp')} alt="" />
                  <span>Delegate photo {i + 1}</span>
                </div>
              )}
              <h3>
                {i + 1}. {title}
              </h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
        <div className="carousel-nav">
          {REASONS.map(([title], i) => (
            <button key={title} type="button" className="dot" aria-label={`Reason ${i + 1}`} aria-current={i === active} onClick={() => go(i)} />
          ))}
        </div>
      </div>
    </Scene>
  )
}

const SYMBOLS = [
  [
    'ribbon-road',
    'The Silk Road',
    'Exchange opens new horizons.',
    'Exchange connects people and perspectives, and helps young people develop International Perspectives and experience Peace and Fulfillment. At ILEAD 2027, you will hear real stories from real exchange participants, experience it and leave able to say clearly why Exchange matters.',
  ],
  [
    'caravan',
    'The Caravan',
    'Every journey carries a responsibility.',
    'A caravan only arrives when everyone in it prepares, commits and supports the others. A meaningful experience needs the same. At ILEAD 2027, you will learn what it takes to deliver the experience young people deserve, with quality, safety and care, and how to do it together.',
  ],
  [
    'ribbon-a',
    'The Threads',
    'Every contribution weaves the bigger picture.',
    'No single thread makes a tapestry. Your role, your function and your committee are all threads in the same cloth. You will find where yours connects to the national direction, and turn it into a plan for your LC and function in the upcoming term.',
  ],
]

const TAKE_HOME = [
  [
    'You will think differently.',
    'You will see Exchange as a way AIESEC delivers its essence and creates international perspectives, and you will see clearly how your own role connects to it.',
  ],
  [
    'You will feel sure.',
    'You will feel confident about the value Exchange creates, and able to talk about it honestly with anyone outside our own organization.',
  ],
  [
    'You will act.',
    'You will align your priorities with the Exchange direction, own your contribution, and leave with concrete actions you can start on your first day back.',
  ],
]

export function Symbols() {
  return (
    <Scene tone="water">
      <div className="center reveal">
        <h2>Three symbols, three ideas</h2>
      </div>
      <ol className="symbols">
        {SYMBOLS.map(([art, name, idea, text], i) => (
          <li key={name} className="reveal">
            <div className="sym-art">
              <img src={asset(`art/${art}.webp`)} alt="" loading="lazy" />
            </div>
            <div className="sym-copy">
              <span className="sym-no">{String(i + 1).padStart(2, '0')}</span>
              <h3>{name}</h3>
              <p className="idea">{idea}</p>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Scene>
  )
}

export function TakeHome() {
  return (
    <Scene tone="dusk">
      <h3 className="center reveal take-title">What you will take home</h3>
      <ul className="take">
        {TAKE_HOME.map(([title, text]) => (
          <li key={title} className="reveal">
            <h4>{title}</h4>
            <p>{text}</p>
          </li>
        ))}
      </ul>
      <div className="center reveal">
        <p>We are not just continuing the journey. We are the ones paving the way for what comes next.</p>
        <p className="display waymakers">Welcome, Waymakers.</p>
      </div>
    </Scene>
  )
}

export function Days() {
  return (
    <Scene id="days" tone="lake">
      <div className="reveal">
        <p className="eyebrow">27 – 31 January</p>
        <h2>Five days, one shared journey</h2>
        <p>The full agenda opens to registered delegates.</p>
      </div>
      <ol className="days">
        {[27, 28, 29, 30, 31].map((date, index) => (
          <li key={date} className="reveal">
            <h3>Day {index + 1}</h3>
            <p>{date} January</p>
            <p className="soon">Coming soon</p>
          </li>
        ))}
      </ol>
    </Scene>
  )
}
