import type { ReactNode } from 'react'
// The pages behind the About us and ILEAD 2027 menus. Each page is a full chapter; NextStep links on to the following one.
import { Cards, Head, Fees } from './Pages'
import { Backdrop, Rail, TAM_CHUC } from './scenery'
import { Days, StatGrid, STATS, Symbols, TakeHome, type Stat } from './story'
import { Art, Photo, Scene, asset } from './ui'

/** A frame waiting for a photo the organisers are still collecting. */
function Slot({ label = 'Photo coming soon' }: { label?: string }) {
  return (
    <div className="slot">
      <img src={asset('art/star.webp')} alt="" />
      <span>{label}</span>
    </div>
  )
}

type Line = { text: string; pink?: boolean }

/** A row of tall photos, every other one dropped lower, each with a short label; the caption sits underneath and the pink bar marks the line to remember. */
function Triptych({ photos, lines, label, tone }: { photos: [name: string, title: string][]; lines: Line[]; label: string; tone: 'rose' | 'plum' }) {
  return (
    <section className={`tri-bg tri-${tone}`} aria-label={label}>
      <div className="triptych reveal">
      <div className="tri-panels">
        {photos.map(([name, title], i) => (
          <figure key={name} style={{ ['--i' as string]: i }}>
            <img src={asset(`photos/${name}.webp`)} alt={title} />
            <figcaption>{title}</figcaption>
          </figure>
        ))}
      </div>
      <p className="tri-caption">
        {lines.map((l, i) => (
          <span key={l.text} className={l.pink ? 'tri-mark' : 'tri-plain'} style={{ ['--i' as string]: i }}>
            <span>{l.text}</span>
          </span>
        ))}
      </p>
      </div>
    </section>
  )
}

function Vietnam() {
  return (
    <>
      <section className="scene vn-head page-head">
        <Art name="sun" style={{ left: '44%', bottom: '17%', width: '17vw' }} speed={-0.12} />
        <Art name="clouds" style={{ left: '38%', top: '12%', width: '28vw' }} speed={-0.08} />
        <Art name="karst-a" style={{ left: '-2%', bottom: '4%', width: '12vw' }} speed={0.04} />
        <Art name="karst-b" style={{ right: '-1%', bottom: '14%', width: '10vw' }} speed={0.07} />
        <Art name="boat" className="bob" style={{ left: '36%', bottom: '5%', width: '11vw' }} />
        <Art name="boat" className="bob slow" style={{ left: '52%', bottom: '2%', width: '9vw' }} />
        <Art name="terrace-left" style={{ left: '-5%', bottom: '-7%', width: '30vw' }} flip />
        <Art name="ribbon-a" className="drift" style={{ right: '-3%', top: '10%', width: '32vw' }} speed={-0.15} />
        <div className="wrap split">
          <div>
            <p className="eyebrow">About us · Vietnam</p>
            <div className="vn-note reveal">
              <h1>Vietnam: where courage becomes a way of life</h1>
              <p>
                For thousands of years, Vietnam has stood at the crossroads of cultures, shaped by generations who chose to{' '}
                <strong>stand, rebuild, and rise again</strong>.
              </p>
              <p>
                This is the spirit we believe in at AIESEC: <strong>Peace and Fulfilment of Humankind’s Potential</strong>.
              </p>
              <p>
                <strong>Come to Vietnam.</strong> Walk through a history that shaped a nation. Meet a generation shaping its future. And
                become part of the story.
              </p>
              <blockquote>
                “Nothing is more precious than independence and freedom”
                <cite>President Ho Chi Minh</cite>
              </blockquote>
            </div>
          </div>
          <Photo name="tc-aerial" alt="Sunrise over the Trang An valley in Ninh Binh, with the stone dragon on the mountain stairs" tilt={2.5} caption="Ninh Binh" />
        </div>
      </section>
      <Triptych
        label="Vietnam, from mountains to the sea"
        tone="rose"
        photos={[['tri-halong', 'Ha Long Bay'], ['tri-streets', 'Hanoi Old Quarter'], ['sp', 'Sa Pa'], ['tri-skyline', 'Ho Chi Minh City'], ['tri-trang-an', 'Ninh Binh']]}
        lines={[{ text: 'From mountains to the sea,' }, { text: 'Vietnam holds a little piece of wonder.', pink: true }]}
      />
      <Triptych
        label="Vietnamese food"
        tone="plum"
        photos={[['tri-food-a', 'Pho'], ['tri-food-b', 'Bun cha'], ['tri-food-c', 'Banh mi']]}
        lines={[{ text: 'Taste Vietnam, and you taste more than food,', pink: true }, { text: 'you taste the land, the history, and the soul of its people' }]}
      />
      <Scene tone="market" art={<Art name="ribbon-b" className="drift" style={{ right: '3%', top: '8%', width: '28vw' }} speed={0.06} />}>
        <div className="split">
          <div className="reveal">
            <p className="eyebrow">Tet holiday</p>
            <h2>Just before Tet</h2>
            <p>ILEAD falls in the days before the Lunar New Year. Markets fill with peach blossom and the whole country heads home.</p>
          </div>
          <Photo name="tet" alt="Pink peach blossom branches" tilt={2} caption="Peach blossom" />
        </div>
      </Scene>
    </>
  )
}

function Venue() {
  return (
    <>
      <Head
        tone="lake"
        eyebrow="About us · Venue"
        title="Tam Chuc"
        art={
          <>
            <Backdrop name="lake-dawn" />
            <Art name="ribbon-c" className="drift" style={{ right: '-3%', top: '18%', width: '30vw' }} speed={-0.15} />
            <Art name="boat" className="bob" style={{ right: '12%', bottom: '12%', width: '12vw' }} />
          </>
        }
      >
        <p>Khach Xa, Tam Chuc, Ha Nam. About 60 km from Hanoi, with a lake and limestone mountains all around and a slower pace than the city.</p>
        <p>A place to spend the day learning together, take in a new view on the way to the next activity, and still have time to sit down and catch up.</p>
      </Head>
      <Scene tone="water" art={<Backdrop name="axis-dawn" />}>
        <figure className="film reveal">
          <img src={asset('photos/tc2.webp')} alt="The Tam Chuc temple halls seen from above, green mountains behind" loading="lazy" />
          <figcaption>
            <span className="play" aria-hidden="true" />
            A film of the landscape is coming soon
          </figcaption>
        </figure>
      </Scene>
      <Scene tone="dusk">
        <div className="split reverse">
          <div className="reveal">
            <p className="eyebrow">Ninh Binh</p>
            <h2>Land of the first kingdom</h2>
            <p>
              Long before Hanoi, Hoa Lu in Ninh Binh was the capital of Dai Co Viet in the 10th century, one of the first kingdoms of
              independent Vietnam. Its limestone peaks, rivers and temples still carry that story.
            </p>
            <p>
              The land around Tam Chuc is part of this cultural heartland. Walk a few minutes from the conference and you are standing in
              country that has been a place of worship, trade and shelter for a thousand years.
            </p>
          </div>
          <Photo name="nb" alt="A temple on the river bank below limestone cliffs in Ninh Binh" tilt={-2.5} caption="Ninh Binh" />
        </div>
      </Scene>
      <Scene tone="lake">
        <div className="split">
          <div className="reveal">
            <p className="eyebrow">Tam Chuc</p>
            <h2>From sacred ground to a place to visit</h2>
            <p>
              Around the lake at Tam Chuc, temples, halls and long walkways have grown into one of the largest Buddhist and tourism
              complexes in Vietnam, built into the foot of the mountains.
            </p>
            <p>It is a quiet, green and spacious site, made for walking, with room for every session, meal and night of the programme.</p>
          </div>
          <Photo name="tc2" alt="Halls climbing the hillside at Tam Chuc" tilt={2} caption="The great courtyard" />
        </div>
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

function Aiesec() {
  return (
    <>
      <Head
        tone="water"
        eyebrow="About us"
        title="AIESEC in Vietnam"
        art={<Art name="ribbon-c" className="drift" style={{ right: '4%', top: '16%', width: '30vw' }} speed={-0.1} />}
      >
        <p>
          AIESEC is a youth-led organisation that helps young people develop leadership through international exchange and the experience of
          running a team. In Vietnam, that work happens in Local Committees across the country, guided by a National Team.
        </p>
        <p>ILEAD is where all of them meet: one conference to look back, learn together and decide where to go next.</p>
      </Head>
      <Scene tone="lake">
        <div className="reveal">
          <p className="eyebrow">Our people</p>
          <h2>The community you will meet</h2>
        </div>
        <ul className="dest">
          {['Local Committees across the country', 'The National Team', 'International delegates'].map((name) => (
            <li key={name} className="reveal">
              <Slot />
              <h3>{name}</h3>
            </li>
          ))}
        </ul>
      </Scene>
    </>
  )
}

const HOSTING: Stat[] = [
  { value: 2026, suffix: '', label: 'Founded', note: 'A new Local Committee' },
  { value: 100, suffix: '+', label: 'Members', note: 'Ready to welcome you' },
  { value: 60, suffix: ' km', label: 'From the venue', note: 'Hanoi to Tam Chuc' },
]

function Hosting() {
  return (
    <>
      <Head
        tone="dusk"
        eyebrow="About us"
        title="Hosting Local Committee"
        art={<Art name="ribbon-b" className="drift" style={{ right: '3%', top: '12%', width: '26vw' }} speed={0.08} />}
      >
        <p>Founded in 2026, the committee that hosts ILEAD 2027 is young and growing fast, with more than 100 members preparing your welcome.</p>
      </Head>
      <Scene tone="night">
        <div className="stats-row">
          <StatGrid stats={HOSTING} />
        </div>
      </Scene>
      <Scene tone="water" art={<Art name="old-town" className="skyline" style={{ left: 0, bottom: 0, width: '100%' }} />}>
        <div className="split reverse">
          <div className="reveal">
            <p className="eyebrow">Hanoi</p>
            <h2>A city for peace</h2>
            <p>
              UNESCO named Hanoi a City for Peace in 1999. Old streets, quiet lakes and the Temple of Literature sit minutes from each other,
              and it is the place every delegate lands first.
            </p>
          </div>
          <Photo name="hk" alt="Turtle Tower on Hoan Kiem Lake in Hanoi" tilt={-2.5} caption="Hoan Kiem Lake" />
        </div>
      </Scene>
      <Scene tone="lake">
        <div className="reveal">
          <p className="eyebrow">Gathering spot</p>
          <h2>We gather in Hanoi, then move to the venue together</h2>
        </div>
        <Cards
          items={[
            ['1. Land in Hanoi', 'Fly into Hanoi. Every delegate starts the journey in the capital.'],
            ['2. Gather', 'The hosting Local Committee welcomes you at the gathering spot. Location and time are to be announced.'],
            ['3. Move to the venue', 'About 60 km from Hanoi to Tam Chuc. Bus times are to be announced.'],
          ]}
        />
      </Scene>
    </>
  )
}

function Conference() {
  return (
    <>
      <Head
        tone="water"
        eyebrow="ILEAD 2027"
        title="The conference"
        art={
          <>
            <Art name="caravan" style={{ right: '-2%', bottom: '4%', width: '46vw' }} speed={0.05} />
            <Art name="ribbon-c" className="drift" style={{ right: '4%', top: '16%', width: '30vw' }} speed={-0.1} />
          </>
        }
      >
        <p>
          ILEAD 2027 brings together AIESECers and international delegates for five days of learning, sharing and connecting beyond borders,
          from 27 to 31 January 2027 at Tam Chuc, Ha Nam.
        </p>
        <p>
          Enable real changemakers: create chances for young people to connect across cultures and become part of something bigger than
          themselves.
        </p>
      </Head>
      <Scene tone="night">
        <div className="stats-row">
          <StatGrid stats={STATS} />
        </div>
      </Scene>
    </>
  )
}

function Theme() {
  return (
    <>
      <Head tone="water" eyebrow="ILEAD 2027 · Theme" title="Pave the way">
        <p className="theme">Enable real changemakers.</p>
      </Head>
      <Symbols />
      <TakeHome />
    </>
  )
}

function Activities() {
  return (
    <>
      <Head tone="lake" eyebrow="ILEAD 2027" title="Activities">
        <p>Learn, share and connect: five days that go beyond sitting and listening.</p>
      </Head>
      <Scene tone="water">
        <Cards
          items={[
            ['Learning from experience', 'Meet people who have walked different leadership journeys and hear the lessons behind their successes and setbacks.'],
            ['Real challenges, shared', 'Bring a challenge from your team, hear how others approach it and take home ideas you can use.'],
            ['Reflection and action planning', 'Connect what you learned with your own pace and decide what to bring back to your team after 31 January.'],
            ['Recognition', 'Celebrate the efforts, milestones and stories of members and Local Committees.'],
            ['Cultural exchange', 'Share what makes each community unique and discover the culture around Tam Chuc.'],
            ['The moments in between', 'Time to make friends beyond your comfort circle.'],
          ]}
        />
        <p className="fine">The full session list is to be announced.</p>
      </Scene>
    </>
  )
}

function Events() {
  return (
    <>
      <Head tone="dusk" eyebrow="ILEAD 2027" title="Events">
        <p>When the sessions end, the nights begin.</p>
      </Head>
      <Scene tone="night">
        <div className="cards">
          {['Miss', 'ABDC', 'Culture Night', 'Gala Night'].map((name) => (
            <article key={name} className="card reveal">
              <span className="badge">Details coming soon</span>
              <h3>{name}</h3>
            </article>
          ))}
        </div>
      </Scene>
    </>
  )
}

function Agenda() {
  return (
    <>
      <Head tone="lake" eyebrow="27 – 31 January" title="Agenda">
        <p>The day-by-day programme is to be updated soon.</p>
      </Head>
      <Days />
    </>
  )
}

/** One part of a combined page. The id lets the menu jump straight to it. */
function Part({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} className="part">
      {children}
    </div>
  )
}

export function About() {
  return (
    <>
      <Part id="vietnam">
        <Vietnam />
      </Part>
      <Part id="venue">
        <Venue />
      </Part>
      <Part id="aiesec">
        <Aiesec />
      </Part>
      <Part id="hosting">
        <Hosting />
      </Part>
    </>
  )
}

export function Ilead() {
  return (
    <>
      <Part id="conference">
        <Conference />
      </Part>
      <Part id="theme">
        <Theme />
      </Part>
      <Part id="activities">
        <Activities />
      </Part>
      <Part id="events">
        <Events />
      </Part>
      <Part id="agenda">
        <Agenda />
      </Part>
      <Part id="fees">
        <Fees />
      </Part>
    </>
  )
}
