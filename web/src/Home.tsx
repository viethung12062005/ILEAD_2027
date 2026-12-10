import { ForMe, Reasons, Waves, Welcome, scrollToId } from './story'
import { Art, asset } from './ui'

export function Home() {
  return (
    <>
      <section className="scene hero">
        <div className="rays" aria-hidden="true" />
        <div className="horizon" aria-hidden="true" />
        <Art name="sun" className="hero-sun" style={{ left: '50%', top: '30%', width: 'min(30vw, 420px)' }} speed={-0.25} />
        <Art name="clouds-drift" className="cloud" style={{ left: 0, top: '13%', width: 'clamp(260px, 36vw, 580px)' }} />
        <Art name="clouds-drift" className="cloud slow" style={{ left: 0, top: '27%', width: 'clamp(200px, 22vw, 360px)' }} flip />
        <Art name="clouds-drift" className="cloud mid" style={{ left: 0, top: '20%', width: 'clamp(220px, 28vw, 460px)' }} flip />
        <Art name="mist" style={{ left: '-6%', top: '20%', width: '40vw' }} speed={-0.1} />
        <Art name="mist" style={{ right: '-8%', top: '44%', width: '34vw' }} speed={-0.06} flip />
        <Art name="karst-a" style={{ left: '-2%', top: '48%', width: '13vw' }} speed={-0.12} />
        <Art name="karst-b" style={{ right: '8%', top: '62%', width: '9vw' }} speed={-0.16} />
        <Art name="karst-b" className="isle" style={{ left: '20%', top: '55.5%', width: '6.4vw' }} />
        <Art name="boat" className="bob far" style={{ left: '25%', top: '64%', width: '9vw' }} />
        <Art name="boat" className="bob slow far" style={{ right: '18%', top: '60%', width: '10vw' }} flip />
        <Art name="terrace-left" style={{ left: '-5%', bottom: '-6%', width: '36vw' }} speed={0.08} flip />
        <Art name="terrace-left" style={{ right: '-5%', bottom: '-8%', width: '34vw' }} speed={0.08} />
        <Art name="ribbon-c" className="drift ribbon-top" style={{ right: '-3%', top: '13%', width: 'clamp(150px, 27vw, 460px)' }} speed={-0.3} />
        <Art name="ribbon-c" className="drift ribbon-top" style={{ left: '-3%', top: '13%', width: 'clamp(150px, 27vw, 460px)' }} speed={0.3} flip />
        <Art name="ribbon-a" className="drift slow ribbon-low" style={{ left: '-3%', bottom: '7%', width: 'clamp(160px, 28vw, 480px)' }} speed={0.12} />
        <div className="vignette" aria-hidden="true" />

        <div className="hero-copy">
          <h1>
            <img className="hero-wordmark" src={asset('art/pave-the-way.webp')} alt="Pave the Way" />
            <img className="hero-event" src={asset('art/ilead-2027-line.webp')} alt="ILEAD 2027" />
          </h1>
          <p className="theme">Enable the changemaker</p>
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
