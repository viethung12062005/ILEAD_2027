import { useEffect, useState, type ReactNode } from 'react'
import { Backdrop, Panorama,Rail, TAM_CHUC, VIETNAM } from './scenery'
import { Art, Photo, Scene } from './ui'

function Head({ tone, eyebrow, title, children, art }: { tone: string; eyebrow: string; title: string; children: ReactNode; art?: ReactNode }) {
  return (
    <section className={`scene scene-${tone} page-head`}>
      {art}
      <div className="wrap">
        <div className="narrow">
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          {children}
        </div>
      </div>
    </section>
  )
}

const Faq = ({ items }: { items: [string, string][] }) => (
  <>
    {items.map(([q, a]) => (
      <details key={q}>
        <summary>{q}</summary>
        <p>{a}</p>
      </details>
    ))}
  </>
)

const Cards = ({ items }: { items: [string, string][] }) => (
  <div className="cards">
    {items.map(([title, text]) => (
      <article key={title} className="card reveal">
        <h3>{title}</h3>
        <p>{text}</p>
      </article>
    ))}
  </div>
)

export function About() {
  return (
    <>
      <Head
        tone="water"
        eyebrow="About ILEAD 2027"
        title="Pave the way"
        art={
          <>
            <Art name="caravan" style={{ right: '-2%', bottom: '4%', width: '46vw' }} speed={0.05} />
            <Art name="ribbon-c" className="drift" style={{ right: '4%', top: '16%', width: '30vw' }} speed={-0.1} />
          </>
        }
      >
        <p>
          ILEAD 2027 brings together AIESECers and international delegates for five days of learning, sharing and connecting beyond
          borders. Enable real changemakers: create chances for young people to connect across cultures and become part of something
          bigger than themselves.
        </p>
      </Head>
      <Scene tone="lake" art={<Art name="map" className="faded" style={{ right: '-6%', top: '6%', width: '48vw' }} speed={0.08} />}>
        <h2>Three symbols, three ideas</h2>
        <Cards
          items={[
            ['The Silk Road', 'Exchange opens new horizons. Hear real stories from exchange participants and leave able to say clearly why exchange matters.'],
            ['The Caravan', 'Every journey carries a responsibility. Learn what it takes to deliver the experience young people deserve, with quality, safety and care.'],
            ['The Threads', 'Every contribution weaves the bigger picture. Find where your thread connects to the national direction and turn it into a plan.'],
          ]}
        />
      </Scene>
      <Scene tone="dusk">
        <h2>Six reasons to say yes</h2>
        <Cards
          items={[
            ['Learn from experience', 'Meet people who have walked different leadership journeys and hear the lessons behind their successes and setbacks.'],
            ['Bring real challenges', 'Share what is hard in your team, learn how others approach it and take home ideas you can use.'],
            ['Meet the diversity', 'Local committees from across the country and international entities, with very different ways of working and leading.'],
            ['Make it last', 'Reflect, plan and decide what you will bring back to your team after 31 January.'],
            ['Give recognition', 'Celebrate the efforts, milestones and stories of the people who pave the way for the next generation.'],
            ['Enjoy the in-between', 'Cultural exchange, celebration nights and the conversations that stay with you.'],
          ]}
        />
      </Scene>
      <Scene tone="night">
        <div className="center reveal">
          <h2>Is ILEAD for me?</h2>
          <p>
            National Team members, Local Committee members at every level, outgoing members after Winter Phase 26.27, and
            international delegates from any AIESEC entity are all welcome.
          </p>
          <p>The five-day agenda is coming soon.</p>
          <div className="actions">
            <a className="btn-primary" href="#/register">
              Yes, that is me
            </a>
            <a className="link" href="#/faq">
              I still have a question
            </a>
          </div>
        </div>
      </Scene>
    </>
  )
}

export function Venue() {
  return (
    <>
      <Head
        tone="lake"
        eyebrow="The venue"
        title="Tam Chuc"
        art={
          <>
            <Backdrop name="lake-dawn" />
            <Art name="ribbon-c" className="drift" style={{ right: '-3%', top: '18%', width: '30vw' }} speed={-0.15} />
          </>
        }
      >
        <p>Khach Xa, Tam Chuc, Ha Nam. About 60 km from Hanoi, with a lake and limestone mountains all around and a slower pace than the city.</p>
        <p>A place to spend the day learning together, take in a new view on the way to the next activity, and still have time to sit down and catch up.</p>
      </Head>
      <Scene tone="water" art={<Backdrop name="axis-dawn" />}>
        <Panorama name="tc2" alt="The Tam Chuc temple halls seen from above, green mountains behind" title="Water, peaks and mist">
          <p>Five days away from our usual routines, between the lake and the mountains.</p>
        </Panorama>
      </Scene>
      <Scene tone="dusk" art={<Backdrop name="boat-dusk" />}>
        <Rail title="Around Tam Chuc" places={TAM_CHUC} />
      </Scene>
      <Scene tone="night" art={<Backdrop name="temple-night" />}>
        <h2>Staying with us</h2>
        <Cards
          items={[
            ['Rooms', 'Shared rooms, assigned by the organizing committee. Your room and roommates are sent before the conference.'],
            ['Meals', 'Meals are served at the venue. Tell us about dietary needs in the registration form.'],
            ['Getting there', 'About 60 km from Hanoi. Gathering point, bus times and the venue map are to be announced.'],
          ]}
        />
      </Scene>
    </>
  )
}

const DEADLINE = new Date('2026-12-20T23:59:00+07:00').getTime()

function Countdown() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = Math.max(0, DEADLINE - now) / 1000
  const parts: [string, number][] = [
    ['days', left / 86400],
    ['hours', (left / 3600) % 24],
    ['minutes', (left / 60) % 60],
    ['seconds', left % 60],
  ]
  return (
    <div className="countdown" role="timer">
      {parts.map(([label, value]) => (
        <p key={label}>
          <strong>{String(Math.floor(value)).padStart(2, '0')}</strong>
          {label}
        </p>
      ))}
    </div>
  )
}

export function Vietnam() {
  return (
    <>
      <section className="scene vn-head page-head">
        <Art name="sun" style={{ left: '44%', bottom: '17%', width: '17vw' }} speed={-0.12} />
        <Art name="clouds" style={{ left: '38%', top: '12%', width: '28vw' }} speed={-0.08} />
        <Art name="karst-a" style={{ left: '-2%', bottom: '4%', width: '12vw' }} speed={0.04} />
        <Art name="karst-b" style={{ right: '-1%', bottom: '14%', width: '10vw' }} speed={0.07} />
        <Art name="terrace-left" style={{ left: '-5%', bottom: '-7%', width: '30vw' }} flip />
        <Art name="ribbon-a" className="drift" style={{ right: '-3%', top: '10%', width: '32vw' }} speed={-0.15} />
        <div className="wrap split">
          <div>
            <p className="eyebrow">Vietnam</p>
            <h1>Begin on different paths</h1>
            <p>Before our paths meet at Tam Chuc, meet the country that shaped them: its mountains, rivers and old streets.</p>
          </div>
          <Photo name="nb" alt="A temple on the river bank below limestone cliffs in Ninh Binh" tilt={2.5} caption="Ninh Binh" />
        </div>
      </section>
      <Scene tone="dusk" art={<Art name="old-town" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />}>
        <div className="split reverse">
          <div className="reveal">
            <h2>Hanoi, where most journeys land</h2>
            <p>Old streets, quiet lakes and breakfast on a low stool. Tam Chuc is about 60 km away.</p>
          </div>
          <Photo name="hk" alt="Turtle Tower on Hoan Kiem Lake" tilt={-2.5} caption="Hoan Kiem Lake" />
        </div>
      </Scene>
      <Scene tone="market" art={<Art name="ribbon-b" className="drift" style={{ right: '3%', top: '8%', width: '28vw' }} speed={0.06} />}>
        <div className="split">
          <div className="reveal">
            <h2>Just before Tet</h2>
            <p>ILEAD falls in the days before the Lunar New Year. Markets fill with peach blossom and everyone starts to head home.</p>
          </div>
          <Photo name="tet" alt="Pink peach blossom branches" tilt={2} caption="Peach blossom" />
        </div>
      </Scene>
      <Scene tone="water">
        <Panorama name="sp" alt="Rice terraces below the mountains of Sa Pa" title="Stay a little longer">
          <p>Mountains, bays and old towns are all within reach for delegates travelling on after the conference.</p>
        </Panorama>
        <Rail title="Where to next" places={VIETNAM} />
      </Scene>
      <Scene
        tone="night"
        art={
          <>
            <Art name="stars" style={{ left: 0, top: 0, width: '100%' }} speed={0.04} />
            <Art name="moon" style={{ right: '3%', top: '3%', width: 'clamp(140px, 22vw, 320px)' }} speed={0.1} />
          </>
        }
      >
        <div className="center reveal">
          <p className="eyebrow">Registration closes in</p>
          <Countdown />
          <p className="fine">Sample date for preview: 20 December 2026, 23:59 (GMT+7).</p>
          <a className="link" href="#/fees">
            See fees and rounds
          </a>
        </div>
      </Scene>
    </>
  )
}

const ICON: Record<string, ReactNode> = {
  tee: <path d="M20 14l12-6c2 5 14 5 16 0l12 6 8 14-10 5-3-5v34H25V28l-3 5-10-5z" />,
  scarf: <path d="M18 12h28c6 0 8 6 4 10L38 34v30l-8 8V34L14 22c-4-4-2-10 4-10z" />,
  tote: <><path d="M16 26h40l4 40H12z" /><path d="M26 26c0-14 20-14 20 0" fill="none" strokeWidth="4" /></>,
  pin: <path d="M36 8l7 15 16 2-12 11 3 16-14-8-14 8 3-16L13 25l16-2z" />,
  set: <><rect x="10" y="30" width="52" height="34" rx="4" /><path d="M10 30l26-18 26 18" fill="none" strokeWidth="4" /></>,
}

const COMBOS = [
  ['Delegate set', 'T-shirt + tote bag + enamel pin', 'set'],
  ['Silk Road set', 'Silk scarf + enamel pin', 'scarf'],
  ['Squad pack', 'Five enamel pins, fixed combo price', 'pin'],
]
const ITEMS = [
  ['Conference T-shirt', 'Soft cotton, ILEAD 2027 mark', 'tee'],
  ['Silk scarf', 'Printed with the Silk Roads ribbon', 'scarf'],
  ['Tote bag', 'Canvas, for everything you carry home', 'tote'],
  ['Enamel pin', 'The ILEAD star in gold and pink', 'pin'],
]

function Product({ name, text, icon }: { name: string; text: string; icon: string }) {
  return (
    <article className="product reveal">
      <div className="product-art">
        <svg viewBox="0 0 72 76" aria-hidden="true">
          {ICON[icon]}
        </svg>
      </div>
      <div className="product-body">
        <span className="badge">Sample · coming soon</span>
        <h3>{name}</h3>
        <p>{text}</p>
        <div className="product-foot">
          <strong>Price to be announced</strong>
          <button type="button" className="btn-ghost" disabled>
            Add to cart
          </button>
        </div>
      </div>
    </article>
  )
}

export function Store() {
  return (
    <>
      <section className="scene scene-market page-head store-head">
        <div className="wrap">
          <p className="eyebrow">Store</p>
          <h1>Merchandise store</h1>
          <p>ILEAD 2027 merchandise is on its way. Items, photos and prices below are samples until the store opens.</p>
        </div>
      </section>
      <Scene tone="night">
        <div className="store-group">
          <div className="store-title">
            <h2>Combo sets</h2>
            <span>Prices and slots to be announced</span>
          </div>
          <div className="products">
            {COMBOS.map(([n, t, i]) => (
              <Product key={n} name={n} text={t} icon={i} />
            ))}
          </div>
          <div className="store-title">
            <h2>Single items</h2>
            <span>Sample items</span>
          </div>
          <div className="products four">
            {ITEMS.map(([n, t, i]) => (
              <Product key={n} name={n} text={t} icon={i} />
            ))}
          </div>
        </div>
        <Art name="market" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />
      </Scene>
    </>
  )
}

export function Fees() {
  return (
    <>
      <Head
        tone="night"
        eyebrow="Join us"
        title="Fees and registration"
        art={
          <>
            <Art name="stars" style={{ left: 0, top: 0, width: '100%' }} />
            <Art name="moon" style={{ right: '5%', top: '14%', width: 'clamp(160px, 28vw, 420px)' }} speed={-0.1} />
          </>
        }
      >
        <p>Know what you will pay, when, and what happens if your plans change, before you commit to anything.</p>
      </Head>
      <Scene tone="water">
        <div className="cards">
          <article className="card reveal">
            <h3>International delegate</h3>
            <p className="price">6,095,000 VND</p>
            <p>All five days and four nights. Paid in VND by bank transfer within 7 days of the confirmation email. Vouchers DISC15 (15% off, 5,180,750 VND, 6 slots) and DISC25 (25% off, 4,571,250 VND, 3 slots) are available.</p>
          </article>
          <article className="card reveal">
            <h3>Full Delegate</h3>
            <p className="price">2,699,000 VND</p>
            <p>North. Other regions (Ho Chi Minh City, Da Nang, Can Tho): 2,649,000 VND. Paid by VietQR bank transfer.</p>
          </article>
          <article className="card reveal">
            <h3>Half Delegate</h3>
            <p className="price">1,499,000 VND</p>
            <p>North. Other regions (Ho Chi Minh City, Da Nang, Can Tho): 1,449,000 VND.</p>
          </article>
          <article className="card reveal">
            <h3>Early Bird and OCIP vouchers</h3>
            <p className="price">2,569,000 VND</p>
            <p>North. Other regions (Ho Chi Minh City, Da Nang, Can Tho): 2,519,000 VND. Voucher codes with limited slots. Enter your code at the payment step.</p>
          </article>
          <article className="card reveal">
            <h3>Group of 3</h3>
            <p className="price">2,619,000 VND</p>
            <p>North, per delegate. Other regions (Ho Chi Minh City, Da Nang, Can Tho): 2,569,000 VND.</p>
          </article>
          <article className="card reveal">
            <h3>Award Night</h3>
            <p className="price">600,000 VND</p>
            <p>Everywhere. Registered on its own, no delegate pass needed.</p>
          </article>
        </div>
        <p className="fine">All prices are in VND and include VAT.</p>
        <h2 className="gap">Registration rounds</h2>
        <Cards
          items={[
            ['Early Bird', 'Planned: 12 December'],
            ['Round 1', 'Planned: 16 to 20 December'],
            ['Round 2', 'Planned: 23 to 27 December'],
            ['Extra round', 'Planned: 9 to 10 January'],
          ]}
        />
      </Scene>
      <Scene tone="night">
        <h2>If plans change</h2>
        <Faq
          items={[
            ['What happens after I register?', 'You get your result by email, then you pay to confirm your place. You receive a payment confirmation email.'],
            ['What if I pay late?', 'We send a late payment notice with a second deadline. Late fine for delegates in Vietnam: 500,000 VND plus 100,000 VND for merchandise. Late fine for international delegates: 530,000 VND.'],
            ['Can I cancel or send someone in my place?', 'Yes to both. Delegates in Vietnam: free within 1 day after the round deadline, then 50 percent of the fee is kept, and the last day to cancel is 20 January 2027 at 22:00. International delegates: free within 1 day after registration, then 50 percent is kept, and the last day to cancel is 3 January 2027.'],
          ]}
        />
        <div className="actions">
          <a className="btn-primary" href="#/register">
            Register
          </a>
        </div>
      </Scene>
    </>
  )
}

export { Register } from './Register'

export function FaqPage() {
  return (
    <>
      <Head tone="water" eyebrow="FAQ" title="Questions delegates ask">
        <p>Answers still being confirmed are marked as to be announced.</p>
      </Head>
      <Scene tone="night">
        <Faq
          items={[
            ['When does registration close?', 'Each round has its own closing date. A full round may close earlier, so register early.'],
            ['I submitted the form but received no email.', 'Check your spam folder first. The contact email is to be announced.'],
            ['Can I cancel, or send someone in my place?', 'Yes to both. See the Fees page for how deadlines work.'],
            ['What if I have allergies or dietary needs?', 'Write them in the registration form so we can plan for them.'],
            ['What if I get sick during the conference?', 'Tell any organizing committee member. A first-aid point is available.'],
            ['Is there Wi-Fi?', 'To be announced. International delegates may want a local SIM or eSIM.'],
            ['Who do I ask about something else?', 'Contact details are to be announced.'],
          ]}
        />
      </Scene>
    </>
  )
}
