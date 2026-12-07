import { Art, Photo, Scene, asset } from './ui'

export function Home() {
  return (
    <>
      <section className="scene hero">
        <div className="rays" aria-hidden="true" />
        <Art name="sun" className="hero-sun" style={{ left: '50%', top: '30%', width: 'min(30vw, 420px)' }} speed={-0.25} />
        <Art name="mist" style={{ left: '-6%', top: '20%', width: '40vw' }} speed={-0.1} />
        <Art name="mist" style={{ right: '-8%', top: '44%', width: '34vw' }} speed={-0.06} flip />
        <Art name="karst-a" style={{ left: '-2%', top: '48%', width: '13vw' }} speed={-0.12} />
        <Art name="karst-b" style={{ right: '8%', top: '62%', width: '9vw' }} speed={-0.16} />
        <Art name="boat" className="bob far" style={{ left: '12%', top: '59%', width: '10vw' }} />
        <Art name="boat" className="bob slow far" style={{ right: '1%', top: '52%', width: '12vw' }} flip />
        <Art name="terrace-left" style={{ left: '-5%', bottom: '-6%', width: '36vw' }} speed={0.08} flip />
        <Art name="terrace-left" style={{ right: '-5%', bottom: '-8%', width: '34vw' }} speed={0.08} />
        <Art name="ribbon-c" className="drift ribbon-top" style={{ right: '-3%', top: '13%', width: 'clamp(150px, 27vw, 460px)' }} speed={-0.3} />
        <Art name="ribbon-a" className="drift slow ribbon-low" style={{ left: '-3%', bottom: '7%', width: 'clamp(160px, 28vw, 480px)' }} speed={0.12} />

        <div className="hero-copy">
          <h1>
            <img src={asset('art/wordmark.svg')} alt="The Silk Roads, ILEAD 2027" />
          </h1>
          <p className="theme">Pave the Way – Enable Real Changemakers</p>
          <p className="when">
            27 – 31 January 2027 <span aria-hidden="true">·</span> TAM CHUC, HA NAM, VIETNAM
          </p>
          <div className="actions">
            <a className="btn-primary" href="#/register">
              Register
            </a>
            <a className="link" href="#/about">
              Start the journey
            </a>
          </div>
        </div>
      </section>

      <Scene
        tone="water"
        art={
          <>
            <Art name="caravan" style={{ right: '-2%', bottom: '2%', width: '46vw' }} speed={0.06} />
            <Art name="mist" style={{ left: '4%', top: '8%', width: '30vw' }} speed={0.05} />
          </>
        }
      >
        <div className="narrow reveal">
          <p className="eyebrow">About ILEAD</p>
          <h2>Begin on different paths, move towards a shared future.</h2>
          <p>
            Five days to reconnect with AIESECers from every local committee, meet people from across the country and beyond, and
            share the experiences that brought us here. No matter where our journeys began, there is still so much we can build
            together.
          </p>
          <a className="link" href="#/about">
            Why join ILEAD
          </a>
        </div>
      </Scene>

      <Scene
        tone="lake"
        art={
          <>
            <Art name="pagoda" className="skyline pagoda" style={{ left: '17%', bottom: 0, width: '66%' }} />
            <Art name="karst-a" style={{ left: '-3%', bottom: '-2%', width: '15vw' }} />
            <Art name="karst-b" style={{ right: '-1%', bottom: '-2%', width: '11vw' }} />
            <Art name="clouds" style={{ right: '4%', top: '2%', width: '32vw' }} speed={0.12} />
          </>
        }
      >
        <div className="split">
          <div className="reveal">
            <p className="eyebrow">Venue</p>
            <h2>Where the mist meets the lake</h2>
            <p>Khach Xa, Tam Chuc, Ha Nam. About 60 km from Hanoi, among limestone peaks that rise out of still water.</p>
            <a className="link" href="#/venue">
              See the venue
            </a>
          </div>
          <Photo name="s1a" alt="Tam Chuc lake and islets under low clouds, seen from above" tilt={2} className="large" />
        </div>
      </Scene>

      <Scene
        tone="dusk"
        art={
          <>
            <Art name="old-town" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />
            <Art name="ribbon-b" className="drift" style={{ right: '4%', top: '9%', width: '28vw' }} speed={0.1} />
          </>
        }
      >
        <div className="split reverse">
          <div className="reveal">
            <p className="eyebrow">Vietnam</p>
            <h2>Meet the country before our paths meet</h2>
            <p>Mountains, rivers, old streets and the weeks before Tet, when the whole country gets ready to come home.</p>
            <a className="link" href="#/vietnam">
              Discover Vietnam
            </a>
          </div>
          <Photo name="hk" alt="Turtle Tower on Hoan Kiem Lake in Hanoi" tilt={-2.5} className="large" />
        </div>
      </Scene>

      <Scene tone="market" art={<Art name="market" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />}>
        <div className="narrow reveal">
          <p className="eyebrow">Store</p>
          <h2>Carry a piece of the road home</h2>
          <p>The ILEAD 2027 merchandise store is being stocked. It opens soon.</p>
          <a className="link" href="#/store">
            Peek at the store
          </a>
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
          <p>International delegates: USD 230, paid by VISA. Fees for delegates from Vietnam follow the registration rounds.</p>
          <div className="actions">
            <a className="btn-primary" href="#/register">
              Register
            </a>
            <a className="link" href="#/fees">
              Fees and policies
            </a>
          </div>
        </div>
      </Scene>
    </>
  )
}
