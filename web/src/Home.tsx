import { ForMe, Reasons, Waves, Welcome, scrollToId } from './story'
import { Art, asset } from './ui'

export function Home() {
  return (
    <>
      <section className="scene hero">
        <div className="hero-stage" aria-hidden="true">
          <div className="rays" aria-hidden="true" />
          <div className="horizon" aria-hidden="true" />
          <Art name="sun" className="hero-sun" style={{ left: '50%', top: 'calc(30% - 1.55cqw)', width: '25cqw' }} speed={-0.25} />
          <Art name="clouds-drift" className="cloud" style={{ left: 0, top: '13%', width: '30cqw' }} />
          <Art name="clouds-drift" className="cloud slow" style={{ left: 0, top: '27%', width: '19cqw' }} flip />
          <Art name="clouds-drift" className="cloud mid" style={{ left: 0, top: '20%', width: '24cqw' }} flip />
          <Art name="mist" style={{ left: '-6%', top: '20%', width: '40cqw' }} speed={-0.1} />
          <Art name="mist" style={{ right: '-8%', top: '44%', width: '34cqw' }} speed={-0.06} flip />
          <Art name="karst-a" style={{ left: '-2%', top: '48%', width: '13cqw' }} speed={-0.12} />
          <Art name="karst-b" style={{ right: '8%', top: '62%', width: '9cqw' }} speed={-0.16} />
          <Art name="karst-b" className="isle" style={{ left: '15%', top: '51.5%', width: '4.6cqw', opacity: 0.75, filter: 'saturate(0.7)' }} />
          <Art name="boat" className="bob far" style={{ left: '19%', top: '64%', width: '9cqw' }} />
          <Art name="boat" className="bob slow far" style={{ right: '18%', top: '60%', width: '10cqw' }} flip />
          <Art name="boat" className="bob slow far" style={{ right: '9%', top: '51.5%', width: '5cqw', opacity: 0.8, filter: 'saturate(0.75)' }} flip />
          <Art name="terrace-left" style={{ left: '-5%', bottom: '-6%', width: '36cqw' }} speed={0.08} flip />
          <Art name="terrace-left" style={{ right: '-5%', bottom: '-8%', width: '34cqw' }} speed={0.08} />
          <Art name="ribbon-c" className="drift ribbon-top" style={{ right: '-3%', top: '13%', width: '23cqw' }} speed={-0.3} />
          <Art name="ribbon-a" className="drift slow ribbon-low" style={{ left: '-3%', bottom: '7%', width: '24cqw' }} speed={0.12} />
        </div>
        <div className="vignette" aria-hidden="true" />

        <div className="hero-copy">
          <h1>
            <img className="hero-wordmark" src={asset('art/pave-the-way.webp')} alt="Pave the Way" />
            <span className="hero-event">ILEAD 2027</span>
          </h1>
          <p className="theme">Enable Real Changemakers</p>
          <p className="when">27 – 31 January 2027</p>
          <div className="actions">
            <button type="button" className="btn-primary hero-cta" onClick={() => scrollToId('welcome')}>
              Start your journey
            </button>
          </div>
        </div>
      </section>

      <Waves />
      <Welcome />
      <Reasons />
      <ForMe />
    </>
  )
}
