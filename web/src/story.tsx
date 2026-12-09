// Home page chapters. Copy follows the organisers' "Overview" document.
import { useEffect, useState, type CSSProperties } from 'react'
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
  'For generations, the story of Vietnam has been shaped by generations of people who have journeyed before us. From the mountains to the open sea, along winding rivers and through villages that hold generations of memories, people have found their way forward, carrying with them stories, hopes and the spirit of those who came before us.',
  'Today, we find ourselves on a journey of our own.',
  'ILEAD 2027 brings together more than 200 AIESECers and international delegates for five days of learning, sharing and connecting beyond borders. We believe that when young people get to experience different cultures, meet people with different perspectives and step outside what they know, they begin to see the world differently. And through these experiences, we can build stronger connections, greater understanding and a future where people from different backgrounds can live and grow together. This is what this year’s theme PAVE THE WAY – Enable Real Changemakers is about: creating opportunities for young people to make meaningful connections across cultures and become part of something bigger than themselves.',
  'Over these five days, we hope you will find more than new knowledge or another set of plans to bring back to your team. You might discover a different perspective through a conversation with someone you have just met, find reassurance in a story that sounds a little too familiar, or finally see how the work you do every day connects to something much bigger. Because every great journey needs people who are willing to make the first move, people who keep the connections alive, and people who believe that the road ahead is worth building together.',
  'As we come together to celebrate how far we have travelled, may ILEAD 2027 be where you find your place in the bigger picture, and the belief to pave the way forward.',
  'The road ahead is ours to build. See you at ILEAD 2027!',
]

const THEME = 'PAVE THE WAY – Enable Real Changemakers'

const withTheme = (text: string) => {
  const at = text.indexOf(THEME)
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <strong>{THEME}</strong>
      {text.slice(at + THEME.length)}
    </>
  )
}

export function Welcome() {
  return (
    <Scene id="welcome" tone="letter">
      <div className="letter-stage">
        <article className="letter reveal">
          <h2>Hey AIESEC!</h2>
          {LETTER.map((text) => (
            <p key={text}>{withTheme(text)}</p>
          ))}
        </article>
        <div className="letter-mark reveal" aria-hidden="true">
          <img className="mark-star" src={asset('art/logo-star.webp')} alt="" />
          <img className="mark-word" src={asset('art/logo-wordmark.webp')} alt="" />
          <p>27 – 31 January 2027</p>
        </div>
      </div>
    </Scene>
  )
}

const QUOTE = 'Begin on different paths, move towards a shared future.'

export function Quote() {
  return (
    <Scene
      tone="water"
      art={
        <>
          <Art name="caravan" style={{ right: '-2%', bottom: '2%', width: '60vw' }} speed={0.06} />
          <Art name="mist" style={{ left: '4%', top: '8%', width: '30vw' }} speed={0.05} />
        </>
      }
    >
      <div className="narrow reveal">
        <p className="eyebrow">ILEAD 2027</p>
        <h2 className="quote">
          {QUOTE.split(' ').map((word, i) => (
            <span key={i} style={{ '--i': i } as CSSProperties}>
              {word}{' '}
            </span>
          ))}
        </h2>
        <p>
          Five days to reconnect with all AIESECers from every local committee, meet people from across the country and share the experiences
          that have brought us here. Because no matter where our journeys began, there’s still so much we can build together.
        </p>
        <p className="facts">
          27 – 31 January 2027 · National Conference of AIESEC in Vietnam
          <br />
          200+ AIESECers and international delegates
        </p>
      </div>
    </Scene>
  )
}

const ELIGIBLE = [
  'A current member of the National Team (MC Team, Supporting Team, Chairs, or National Partners)',
  'A current member of a Local Committee (EBs, Team Leaders, or Team Members)',
  'An outgoing member after Winter Phase 26.27',
  'An international delegate from another AIESEC entity who is eager to learn and create something bigger together',
]

export function ForMe() {
  return (
    <Scene tone="water" art={<Art name="ribbon-b" className="drift" style={{ right: '-3%', top: '4%', width: '26vw' }} speed={0.08} />}>
      <div className="split">
        <div className="reveal">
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
            <a className="btn-primary" href="#/register">
              Yes, that is me
            </a>
            <a className="btn-ghost" href="#/faq">
              I still have a question
            </a>
          </div>
        </div>
        <Photo name="tl" alt="The Khue Van pavilion gate at the Temple of Literature in Hanoi" tilt={2} />
      </div>
    </Scene>
  )
}

const REASONS = [
  [
    'Learn from experiences, not just presentations.',
    'At ILEAD, learning goes beyond just listening to our facilitators passively. Meet people who have been through different leadership journeys, hear the lessons behind their successes and setbacks, and discover perspectives you may not find in your own Local Committee.',
  ],
  [
    'Bring real challenges to the table.',
    'Every AIESEC journey comes with its own set of challenges. Whether it’s keeping your team motivated, finding new ways to reach your goals, or figuring out what to do when things don’t go as planned, ILEAD 2027 creates space for you to share these experiences, learn from how others approach them and find ideas you can actually put into practice.',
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
  [
    'Make room for the moments in between.',
    'Not everything worth remembering happens in a session. From cultural exchanges and conference activities to random conversations and celebration nights, ILEAD is a chance to make friends beyond your comfort circle, experience different cultures and create memories that stay with you long after the conference.',
  ],
]

const SIDES: Record<number, string> = { 0: 'is-front', 1: 'is-next', [REASONS.length - 1]: 'is-prev' }

export function Reasons() {
  const [active, setActive] = useState(0)
  const [held, setHeld] = useState(false)
  const go = (index: number) => setActive((index + REASONS.length) % REASONS.length)

  useEffect(() => {
    if (held || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setTimeout(() => setActive((active + 1) % REASONS.length), 8000)
    return () => window.clearTimeout(timer)
  }, [active, held])

  return (
    <Scene tone="water">
      <div className="reveal">
        <p className="eyebrow">Why join</p>
        <h2>Six reasons to say YES I DO to ILEAD 2027</h2>
      </div>
      <div className="reveal">
        <div
          className="carousel"
          aria-roledescription="carousel"
          onMouseEnter={() => setHeld(true)}
          onMouseLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          {REASONS.map(([title, text], i) => (
            <article key={title} className={`slide ${SIDES[(i - active + REASONS.length) % REASONS.length] ?? ''}`} aria-hidden={i !== active}>
              {/* Replace with a consented photo of a past delegate. */}
              <div className="slide-photo">
                <img src={asset('art/star.webp')} alt="" />
                <span>Delegate photo {i + 1}</span>
              </div>
              <h3>
                {i + 1}. {title}
              </h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
        <div className="carousel-nav">
          <button type="button" className="arrow" aria-label="Previous reason" onClick={() => go(active - 1)}>
            ‹
          </button>
          {REASONS.map(([title], i) => (
            <button key={title} type="button" className="dot" aria-label={`Reason ${i + 1}`} aria-current={i === active} onClick={() => go(i)} />
          ))}
          <button type="button" className="arrow" aria-label="Next reason" onClick={() => go(active + 1)}>
            ›
          </button>
        </div>
      </div>
      <div className="actions">
        <button type="button" className="btn-ghost" onClick={() => scrollToId('days')}>
          Show me the 5 days agenda
        </button>
      </div>
    </Scene>
  )
}

const SYMBOLS = [
  [
    'ribbon-b',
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

export function PaveTheWay() {
  return (
    <Scene tone="water">
      <div className="center reveal">
        <h2>Pave the way</h2>
        <p className="theme">Enable real changemakers.</p>
        <p className="eyebrow">Three symbols, three ideas</p>
      </div>
      <ul className="symbols">
        {SYMBOLS.map(([art, name, idea, text]) => (
          <li key={name} className="reveal">
            <img src={asset(`art/${art}.webp`)} alt="" loading="lazy" />
            <h3>{name}</h3>
            <p className="idea">{idea}</p>
            <p>{text}</p>
          </li>
        ))}
      </ul>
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
