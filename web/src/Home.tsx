import { Backdrop, Panorama, Rail, VIETNAM } from './scenery'
import { Days, ForMe, PaveTheWay, Quote, Reasons, Waves, Welcome, scrollToId } from './story'
import { Art, Photo, Scene, asset } from './ui'

export function Home() {
  return (
    <>
      <section className="scene hero">
        <div className="rays" aria-hidden="true" />
        <Art name="sun" className="hero-sun" style={{ left: '50%', top: '30%', width: 'min(30vw, 420px)' }} speed={-0.25} />
        <Art name="cloud-a" className="cloud" style={{ left: 0, top: '12%', width: 'clamp(320px, 48vw, 760px)' }} />
        <Art name="cloud-b" className="cloud slow" style={{ left: 0, top: '46%', width: 'clamp(260px, 38vw, 600px)' }} flip />
        <Art name="mist" style={{ left: '-6%', top: '20%', width: '40vw' }} speed={-0.1} />
        <Art name="mist" style={{ right: '-8%', top: '44%', width: '34vw' }} speed={-0.06} flip />
        <Art name="karst-a" style={{ left: '-2%', top: '48%', width: '13vw' }} speed={-0.12} />
        <Art name="karst-b" style={{ right: '8%', top: '62%', width: '9vw' }} speed={-0.16} />
        <Art name="boat" className="bob far" style={{ left: '24%', bottom: '64px', width: '9vw' }} />
        <Art name="boat" className="bob slow far" style={{ right: '22%', bottom: '58px', width: '11vw' }} flip />
        <Art name="terrace-left" style={{ left: '-5%', bottom: '-6%', width: '36vw' }} speed={0.08} flip />
        <Art name="terrace-left" style={{ right: '-5%', bottom: '-8%', width: '34vw' }} speed={0.08} />
        <Art name="ribbon-c" className="drift ribbon-top" style={{ right: '-3%', top: '13%', width: 'clamp(150px, 27vw, 460px)' }} speed={-0.3} />
        <Art name="ribbon-a" className="drift slow ribbon-low" style={{ left: '-3%', bottom: '7%', width: 'clamp(160px, 28vw, 480px)' }} speed={0.12} />
        <div className="vignette" aria-hidden="true" />

        <div className="hero-copy">
          <h1>
            <img src={asset('art/wordmark.svg')} alt="The Silk Roads, ILEAD 2027" />
          </h1>
          <p className="theme">Pave the Way – Enable Real Changemakers</p>
          <p className="when">27 – 31 January 2027</p>
          <div className="actions">
            <button type="button" className="link" onClick={() => scrollToId('welcome')}>
              Start your journey
            </button>
          </div>
        </div>
      </section>

      <Waves />
      <Welcome />
      <Quote />
      <Reasons />
      <ForMe />
      <PaveTheWay />

      <Scene
        tone="lake"
        art={
          <>
            <Backdrop name="lake-dawn" />
            <Art name="pagoda" className="skyline pagoda" style={{ left: '17%', bottom: 0, width: '66%' }} />
          </>
        }
      >
        <Panorama name="s1b" alt="A wooden boat crossing Tam Chuc lake at dusk, limestone peaks behind" title="Where the mist meets the lake">
          <p>Khach Xa, Tam Chuc, Ha Nam. About 60 km from Hanoi, among limestone peaks that rise out of still water.</p>
        </Panorama>
      </Scene>

      <Days />

      <Scene
        tone="dusk"
        art={
          <>
            <Art name="old-town" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />
            <Art name="ribbon-b" className="drift" style={{ right: '4%', top: '9%', width: '28vw' }} speed={0.1} />
          </>
        }
      >
        <div className="viet">
          <div className="viet-copy reveal">
            <p className="eyebrow">Vietnam</p>
            <h2>Meet the country before our paths meet</h2>
            <p>Mountains, rivers, old streets and the weeks before Tet, when the whole country gets ready to come home.</p>
          </div>
          <div className="viet-frame">
            <img className="viet-cloud vc-a drift" src={asset('art/cloud-c.webp')} alt="" aria-hidden="true" />
            <img className="viet-cloud vc-b drift slow" src={asset('art/cloud-f.webp')} alt="" aria-hidden="true" />
            <img className="viet-cloud vc-c drift" src={asset('art/cloud-e.webp')} alt="" aria-hidden="true" />
            <Photo name="hk" alt="Turtle Tower on Hoan Kiem Lake in Hanoi" tilt={0} className="arch" />
          </div>
        </div>
        <Rail title="Places along the road" places={VIETNAM} />
      </Scene>

      <Scene tone="market" art={<Art name="market" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />}>
        <div className="narrow reveal">
          <p className="eyebrow">Store</p>
          <h2>Carry a piece of the road home</h2>
          <p>The ILEAD 2027 merchandise store is being stocked. It opens soon.</p>
        </div>
      </Scene>

      <Scene
        tone="night"
        art={
          <>
            <Art name="stars" style={{ left: 0, top: 0, width: '100%' }} speed={0.04} />
            <Art name="moon" style={{ left: '2%', top: '4%', width: 'clamp(150px, 24vw, 360px)' }} speed={0.1} />
            <Art name="ribbon-c" className="drift slow" style={{ right: '-4%', bottom: '4%', width: '30vw' }} speed={0.08} />
          </>
        }
      >
        <div className="center reveal">
          <p className="eyebrow">Join us</p>
          <h2>The road ahead is ours to build</h2>
          <div className="actions">
            <a className="btn-primary" href="#/register">
              Register
            </a>
          </div>
        </div>
      </Scene>
    </>
  )
}
