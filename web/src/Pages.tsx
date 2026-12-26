import { Suspense, lazy, type ReactNode } from 'react'
import { Art, Scene } from './ui'
import { Register as RegisterForm } from './Register'
import { STORE_OPEN } from './shop'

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

const Shop = lazy(() => import('./Store').then((m) => ({ default: m.Shop })))
/** The shop opens when the items, photos and prices are final: VITE_STORE_OPEN=true at build time. Until then the page says so. */
export function Store() {
  if (STORE_OPEN) return <Suspense fallback={<section className="scene scene-market" style={{ minHeight: '100svh' }} />}><Shop /></Suspense>
  return (
    <>
      <Head
        tone="market"
        eyebrow="Store"
        title="The night market"
        art={<Art name="market" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />}
      >
        <p>ILEAD 2027 merchandise is on its way. Items, photos and prices will be announced when the store opens.</p>
      </Head>
    </>
  )
}

/** Registration is not open yet: the real form lives in Register.tsx. It shows only when VITE_REGISTRATION_OPEN=true, set in web/.env.development.local (loaded by `vite` dev only, never by `vite build`), so every deploy keeps the notice. */
export function Register() {
  if (import.meta.env.VITE_REGISTRATION_OPEN === 'true') return <RegisterForm />
  return (
    <div id="register-soon">
      <Head tone="water" eyebrow="Register" title="Registration">
        <p>Our registration will be opened soon</p>
      </Head>
    </div>
  )
}

export function FaqPage() {
  return (
    <>
      <Head tone="water" eyebrow="FAQ" title="Questions delegates ask">
        <p>Answers are being prepared and will be updated soon.</p>
      </Head>
      <Scene tone="night">
        <Faq
          items={[
            ['When does registration close?', 'To be updated'],
            ['I submitted the form but received no email.', 'To be updated'],
            ['Can I cancel, or send someone in my place?', 'To be updated'],
            ['What if I have allergies or dietary needs?', 'To be updated'],
            ['What if I get sick during the conference?', 'To be updated'],
            ['Is there Wi-Fi?', 'To be updated'],
            ['Who do I ask about something else?', 'To be updated'],
          ]}
        />
      </Scene>
    </>
  )
}
