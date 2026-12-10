import { useEffect, useState, type ReactNode } from 'react'
import { Art, Scene } from './ui'

export function Head({ tone, eyebrow, title, children, art }: { tone: string; eyebrow: string; title: string; children: ReactNode; art?: ReactNode }) {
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

export const Cards = ({ items }: { items: [string, string][] }) => (
  <div className="cards">
    {items.map(([title, text]) => (
      <article key={title} className="card reveal">
        <h3>{title}</h3>
        <p>{text}</p>
      </article>
    ))}
  </div>
)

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

export function Store() {
  return (
    <>
      <Head
        tone="market"
        eyebrow="Store"
        title="The night market"
        art={<Art name="market" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />}
      >
        <p>ILEAD 2027 merchandise is on its way. Items, photos and prices below are samples until the store opens.</p>
      </Head>
      <Scene tone="night">
        <div className="cards">
          {['Conference T-shirt', 'Silk scarf', 'Tote bag', 'Enamel pin'].map((name) => (
            <article key={name} className="card reveal">
              <span className="badge">Sample · coming soon</span>
              <h3>{name}</h3>
              <p>Price to be announced</p>
            </article>
          ))}
        </div>
      </Scene>
    </>
  )
}

export function Fees() {
  return (
    <>
      <Head
        tone="night"
        eyebrow="Fee policy"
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
      </Scene>
      <Scene tone="lake">
        <div className="center reveal">
          <p className="eyebrow">Registration closes in</p>
          <Countdown />
          <p className="fine">Sample date for preview: 20 December 2026, 23:59 (GMT+7).</p>
        </div>
        <h2>Registration rounds</h2>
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
