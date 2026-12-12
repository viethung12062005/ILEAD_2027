import { useState, type ReactNode } from 'react'
// The pages behind the About us and ILEAD 2027 menus. Each page is a full chapter; NextStep links on to the following one.
import { Cards, Head } from './Pages'
import { useRegion } from './region'
import { Backdrop, Rail, TAM_CHUC } from './scenery'
import { CountUp, Days, Waves, StatGrid, STATS, Symbols, TakeHome, type Stat } from './story'
import { Art, Photo, Scene, asset } from './ui'
import { HOANG_SA, TRUONG_SA, VN_CITIES, VN_EDGES, VN_H, VN_NODES, VN_PATH, VN_W } from './vietnamMap'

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

/** Gradient colours for each flip panel, taken from its photo: overlay on the front, three stops on the back. */
const FLIP_TONES: Record<string, Record<string, string>> = {
  'tri-halong': { '--f': '6 78 56', '--g1': '#0a5a3e', '--g2': '#0f7a63', '--g3': '#1d9bb0' },
  'tri-streets': { '--f': '120 24 24', '--g1': '#8a1c1c', '--g2': '#c0392b', '--g3': '#e58f3a' },
  'tri-sapa': { '--f': '52 74 16', '--g1': '#33500f', '--g2': '#6f8a1c', '--g3': '#d2a52c' },
  'tri-skyline': { '--f': '18 56 104', '--g1': '#14396b', '--g2': '#2d6aa8', '--g3': '#5bb0cf' },
  'tri-food-a': { '--f': '92 52 14', '--g1': '#7a3b0c', '--g2': '#c2701d', '--g3': '#eab94f' },
  'tri-food-b': { '--f': '44 70 22', '--g1': '#2f5016', '--g2': '#6a8a22', '--g3': '#d2b03c' },
  'tri-food-c': { '--f': '118 40 20', '--g1': '#7e2a14', '--g2': '#c4552a', '--g3': '#eba04a' },
  'tet-banh-chung': { '--f': '30 78 40', '--g1': '#1f5a2c', '--g2': '#4f8a3a', '--g3': '#d6b640' },
  'tet': { '--f': '150 40 70', '--g1': '#a63a63', '--g2': '#e0627f', '--g3': '#f5b56b' },
  'tet-ong-do': { '--f': '20 40 90', '--g1': '#14305f', '--g2': '#2d5a9a', '--g3': '#e8b04a' },
  'tri-hoi-an': { '--f': '122 60 12', '--g1': '#7a3b0c', '--g2': '#c2701d', '--g3': '#eab94f' },
}

/** A tall photo that turns over on click to show a short text on a gradient. */
function FlipPanel({ name, title, back, i }: { name: string; title: string; back: string; i: number }) {
  const [flipped, setFlipped] = useState(false)
  return (
    <figure className={`flip${flipped ? ' is-flipped' : ''}`} style={{ ['--i' as string]: i, ...FLIP_TONES[name] }} onClick={() => setFlipped((v) => !v)}>
      <div className="flip-in">
        <div className="flip-face flip-front" aria-hidden={flipped}>
          <img src={asset(`photos/${name}.webp`)} alt={title} />
          <button type="button" className="flip-hit" tabIndex={flipped ? -1 : 0}>
            <strong>{title}</strong>
            <span>See more <i aria-hidden="true">›</i></span>
          </button>
        </div>
        <div className="flip-face flip-back" aria-hidden={!flipped}>
          <h3>{title}</h3>
          <p>{back}</p>
          <button type="button" className="flip-back-btn" tabIndex={flipped ? 0 : -1}>
            <i aria-hidden="true">‹</i> Back
          </button>
        </div>
      </div>
    </figure>
  )
}

/** A row of tall photos, every other one dropped lower, each with a short label; the caption sits underneath and the pink bar marks the line to remember. */
function Triptych({ photos, lines, label, tone, art }: { photos: [name: string, title: string, note?: string, back?: string][]; lines: Line[]; label: string; tone: 'rose' | 'plum'; art?: ReactNode }) {
  return (
    <section className={`tri-bg tri-${tone}`} aria-label={label}>
      {art}
      <div className="triptych reveal">
      <div className="tri-panels">
        {photos.map(([name, title, note, back], i) =>
          back ? (
            <FlipPanel key={name} name={name} title={title} back={back} i={i} />
          ) : (
            <figure key={name} style={{ ['--i' as string]: i }}>
              <img src={asset(`photos/${name}.webp`)} alt={title} />
              <figcaption>{title}{note && <span>{note}</span>}</figcaption>
            </figure>
          ),
        )}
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
        <Art name="clouds-about" style={{ left: '31%', top: '19%', width: '28vw' }} speed={-0.08} />
        <Art name="karst-a" style={{ left: '-2%', bottom: '4%', width: '12vw' }} speed={0.04} />
        <Art name="karst-b" style={{ right: '-1%', bottom: '14%', width: '10vw' }} speed={0.07} />
        <Art name="boat" className="bob" style={{ left: '30%', bottom: '9%', width: '11vw' }} />
        <Art name="terrace-left" style={{ left: '-5%', bottom: '-7%', width: '30vw' }} flip />
        <div className="wrap split">
          <div>
            <p className="eyebrow">About us · Vietnam</p>
            <div className="vn-note reveal">
              <h1>Vietnam: where courage and unity become a way of life</h1>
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
          <Photo name="tc-aerial" alt="Sunrise over the Trang An valley in Ninh Binh, with the stone dragon on the mountain stairs" tilt={2.5} caption="Ninh Binh - Home To Our Conference Venue" className="stamp" />
        </div>
      </section>
      <Triptych
        label="Vietnam, from mountains to the sea"
        art={
          <>
            <Art name="clouds-clean" className="drift" style={{ right: '-5%', top: '16%', width: '19vw', opacity: 0.95 }} speed={-0.08} />
            <Art name="caravan" style={{ left: '0', bottom: '7%', width: '40vw' }} speed={0.04} />
          </>
        }
        tone="rose"
        photos={[
          ['tri-halong', 'Ha Long Bay', undefined, "A UNESCO World Heritage Site, Ha Long Bay is famous for its emerald waters and thousands of majestic limestone islands rising from the sea. Visitors can explore hidden caves, cruise through breathtaking landscapes, and enjoy the peaceful beauty of Vietnam's coastline."],
          ['tri-streets', 'Hanoi Old Quarter', undefined, "Located in the heart of Vietnam's capital, Hanoi Old Quarter is a lively blend of traditional culture, historic architecture, and everyday local life. Its narrow streets, street food stalls, charming cafés, and bustling markets offer an authentic glimpse into Hanoi's unique character."],
          ['tri-sapa', 'Sa Pa', undefined, "Nestled in the mountains of northern Vietnam, Sapa is known for its spectacular terraced rice fields, misty mountain landscapes, and rich ethnic diversity. It is an ideal destination for trekking, exploring local villages, and experiencing the peaceful charm of Vietnam's highlands."],
          ['tri-skyline', 'Ho Chi Minh City', undefined, "As Vietnam's largest city, Ho Chi Minh City is a dynamic metropolis where modern skyscrapers meet historic landmarks and vibrant street culture. From bustling markets and lively nightlife to fascinating museums and diverse cuisine, the city captures the energetic spirit of modern Vietnam."],
          ['tri-hoi-an', 'Hoi An', undefined, "Hoi An is a charming ancient town celebrated for its well-preserved architecture, colourful lantern-lit streets, and riverside atmosphere. With its rich cultural heritage, traditional craft shops, and delightful local cuisine, Hoi An offers a slower-paced and enchanting side of Vietnam."],
        ]}
        lines={[{ text: 'From mountains to the sea,' }, { text: 'Vietnam holds a little piece of wonder.', pink: true }]}
      />
      <Triptych
        label="Vietnamese food"
        art={
          <>
            <Art name="clouds-clean" className="drift" style={{ right: '-5%', top: '16%', width: '19vw', opacity: 0.95 }} speed={-0.07} />
            <Art name="ribbon-c" className="drift" style={{ left: '-4%', bottom: '1%', width: '26vw', opacity: 0.9 }} speed={-0.1} />
          </>
        }
        tone="plum"
        photos={[
          ['tri-food-a', 'Phở (Vietnamese Beef Noodle Soup)', undefined, "One of Hanoi's most iconic culinary specialties, phở is a comforting bowl of soft rice noodles served in a fragrant, slow-simmered broth, typically topped with tender slices of beef or chicken. Its delicate flavours and rich aroma have made it a beloved symbol of Vietnamese cuisine."],
          ['tri-food-b', 'Bún Chả (Hanoi Grilled Pork with Rice Vermicelli)', undefined, "Originating in Hanoi, bún chả is a beloved local specialty featuring charcoal-grilled pork served with fresh rice vermicelli, aromatic herbs, and a sweet-and-sour dipping sauce. Its smoky, savoury flavours and refreshing accompaniments make it a must-try dish when visiting the capital."],
          ['tri-food-c', 'Bánh Mì (Vietnamese Baguette Sandwich)', undefined, "A famous staple of Vietnamese street food, bánh mì is a crispy baguette filled with a delicious combination of savoury meats, pâté, fresh vegetables, pickles, and herbs. Enjoyed throughout the country, this iconic sandwich reflects Vietnam's unique blend of culinary influences and flavours."],
        ]}
        lines={[{ text: 'Taste Vietnam, and you taste more than food,', pink: true }, { text: 'you taste the land, the history, and the soul of its people' }]}
      />
      <Triptych
        label="Lunar New Year"
        art={
          <>
            <Art name="clouds-clean" className="drift" style={{ right: '-5%', top: '16%', width: '19vw', opacity: 0.95 }} speed={-0.08} />
          </>
        }
        tone="rose"
        photos={[
          ['tet', 'Peach Blossom', undefined, 'Peach blossoms are one of the most recognizable symbols of Tết in northern Vietnam. Families decorate their homes with these delicate pink flowers to welcome spring and symbolize good fortune, happiness, and new beginnings. Their blooming branches bring a festive atmosphere into Vietnamese homes, representing hopes for a prosperous year ahead.'],
          ['tet-banh-chung', 'Chung Cake', undefined, 'Chung Cake (Bánh chưng) is a traditional Vietnamese sticky rice cake and an essential dish during Tết, especially in northern Vietnam. Made with glutinous rice, mung beans, and pork, it is wrapped in green dong leaves and carefully boiled for several hours. Its square shape traditionally symbolizes the Earth, representing gratitude for nature and respect for the land that sustains life.'],
          ['tet-ong-do', "New Year's Eve Fireworks", undefined, "Watching fireworks on New Year's Eve is a much-loved tradition across Vietnam. As the clock strikes midnight, colourful fireworks light up the sky to celebrate the arrival of the Lunar New Year. Families and friends gather at public viewing spots to share the excitement, say goodbye to the old year, and welcome a fresh beginning filled with hope and good wishes."],
        ]}
        lines={[{ text: 'ILEAD falls just before Lunar New Year,', pink: true }, { text: 'when markets fill with peach blossom and the whole country heads home' }]}
      />
    </>
  )
}

function Venue() {
  return (
    <>
      <Head
        tone="lake"
        eyebrow="ILEAD 2027 · Venue"
        title="Ninh Binh, Vietnam"
        art={
          <>
            <Backdrop name="lake-dawn" />
            <Art name="boat" className="bob" style={{ left: '74%', bottom: '6%', width: '12vw' }} />
            <div className="venue-waves">
              <Waves />
            </div>
          </>
        }
      >
        <p>About 60 km from Hanoi, with a lake and limestone mountains all around and a slower pace than the city.</p>
        <p>A place to spend the day learning together, take in a new view on the way to the next activity, and still have time to sit down and catch up.</p>
      </Head>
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
              The land around our venue is part of this cultural heartland. Walk a few minutes from the conference and you are standing in
              country that has been a place of worship, trade and shelter for a thousand years.
            </p>
          </div>
          <Photo name="nb" alt="A temple on the river bank below limestone cliffs in Ninh Binh" tilt={-2.5} caption="Ninh Binh" />
        </div>
      </Scene>
      <Scene tone="dusk" art={<Backdrop name="boat-dusk" />}>
        <Rail title="Around our venue" places={TAM_CHUC} />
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

const AIESEC_FACTS: { icon: string; value: number; suffix: string; label: string }[] = [
  { icon: 'years', value: 21, suffix: '', label: 'years of developing' },
  { icon: 'exchange', value: 12000, suffix: '+', label: 'exchange participants in 20 years' },
  { icon: 'entities', value: 9, suffix: '', label: 'local committees' },
  { icon: 'alumni', value: 10000, suffix: '+', label: 'alumni' },
  { icon: 'members', value: 500, suffix: '+', label: 'active members' },
  { icon: 'events', value: 1200, suffix: '+', label: 'events and programmes in over 15 years' },
  { icon: 'partners', value: 150, suffix: '+', label: 'partners' },
  { icon: 'university', value: 30, suffix: '+', label: 'partnerships with universities' },
  { icon: 'followers', value: 350000, suffix: '+', label: 'followers on social media' },
  { icon: 'cities', value: 4, suffix: '', label: 'big cities: Hanoi, Da Nang, Can Tho and Ho Chi Minh City' },
]

const AIESEC_CITIES: { key: string; city: string; entities: string[]; at: [number, number]; side?: 'left' }[] = [
  { key: 'hanoi', city: 'Hanoi', entities: ['AIESEC in Hanoi', 'AIESEC in FHN', 'AIESEC in NEU'], at: [43, 11] },
  { key: 'danang', city: 'Da Nang', entities: ['AIESEC in Danang'], at: [52, 48] },
  { key: 'hcmc', city: 'Ho Chi Minh City', entities: ['AIESEC in HCMC', 'AIESEC in FHCMC', 'AIESEC in HCME', 'AIESEC in HCMS'], at: [50, 62] },
  { key: 'cantho', city: 'Can Tho', entities: ['AIESEC in Cantho'], at: [3, 95], side: 'left' },
]

const ICONS: Record<string, ReactNode> = {
  years: (<><rect x="5" y="7" width="22" height="20" rx="3" /><path d="M5 13h22M11 4v5M21 4v5" /><circle cx="16" cy="20" r="2" className="pink" /></>),
  exchange: (<><circle cx="16" cy="16" r="11" /><ellipse cx="16" cy="16" rx="5" ry="11" /><path d="M5 16h22" /></>),
  entities: (<><path d="M16 28S7 19 7 12a9 9 0 0 1 18 0c0 7-9 16-9 16z" /><circle cx="16" cy="12" r="3.5" className="pink" /></>),
  alumni: (<><path d="M3 12 16 6l13 6-13 6z" /><path d="M8 15v6c0 2 4 4 8 4s8-2 8-4v-6M29 12v8" /></>),
  members: (<><circle cx="12" cy="12" r="4" /><path d="M4 26c0-5 3-8 8-8s8 3 8 8" /><circle cx="23" cy="13" r="3" className="pink" /><path d="M22 19c4 0 6 3 6 7" /></>),
  events: (<><path d="M8 4v24M8 6h16l-3 5 3 5H8" /></>),
  partners: (<><circle cx="12" cy="16" r="8" /><circle cx="20" cy="16" r="8" className="pink-line" /></>),
  university: (<><path d="M3 13 16 5l13 8zM7 15v9M13 15v9M19 15v9M25 15v9M3 27h26" /></>),
  followers: (<><path d="M16 27C4 18 5 8 11 8c3 0 5 2 5 4 0-2 2-4 5-4 6 0 7 10-5 19z" /></>),
  cities: (<><rect x="5" y="14" width="7" height="13" /><rect x="14" y="6" width="8" height="21" /><rect x="24" y="17" width="4" height="10" className="pink-line" /><path d="M3 27h26" /></>),
}

function FactIcon({ name }: { name: string }) {
  return (
    <svg className="fact-icon" viewBox="0 0 32 32" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}

// Map in map units, after the reference: pins on the cities, the city name beside each pin and the local committees in a starred list near it
const MAP_PAD = 700
const MAP_PAD_R = 150
const CITY_TEXT: Record<string, { x: number; y: number; lcX: number; lcY: number; lcStep: number }> = {
  hanoi: { x: 470, y: 185, lcX: 640, lcY: 300, lcStep: 62 },
  danang: { x: 690, y: 665, lcX: 780, lcY: 955, lcStep: 62 },
  hcmc: { x: 530, y: 1185, lcX: -620, lcY: 900, lcStep: 62 },
  cantho: { x: -40, y: 1440, lcX: -620, lcY: 1330, lcStep: 62 },
}

function VietnamMap() {
  const px = (x: number) => ((x + MAP_PAD) / (VN_W + MAP_PAD + MAP_PAD_R)) * 100
  const py = (y: number) => (y / VN_H) * 100
  const [hn, dn, hc] = [VN_CITIES.hanoi, VN_CITIES.danang, VN_CITIES.hcmc]
  const route = `M${hn[0]} ${hn[1]} C${hn[0] + 80} ${hn[1] + 190} ${dn[0] - 190} ${dn[1] - 200} ${dn[0]} ${dn[1]} S${hc[0] + 130} ${hc[1] - 330} ${hc[0]} ${hc[1]}`
  return (
    <div className="vn-map" role="img" aria-label="Map of Vietnam: AIESEC local committees in Hanoi, Da Nang, Ho Chi Minh City and Can Tho, and the Hoang Sa and Truong Sa archipelagos">
      <svg viewBox={`${-MAP_PAD} 0 ${VN_W + MAP_PAD + MAP_PAD_R} ${VN_H}`} aria-hidden="true">
        <defs>
          <linearGradient id="vn-route" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f2b544" />
            <stop offset="1" stopColor="#ef8294" />
          </linearGradient>
        </defs>
        <path d={VN_PATH} className="vn-land" />
        {VN_EDGES.map(([i, j]) => (
          <line key={`${i}-${j}`} x1={VN_NODES[i][0]} y1={VN_NODES[i][1]} x2={VN_NODES[j][0]} y2={VN_NODES[j][1]} className="vn-net" />
        ))}
        {VN_NODES.map(([nx, ny], i) => (
          <circle key={i} cx={nx} cy={ny} r={i % 6 === 0 ? 11 : 6} className="vn-node" />
        ))}
        <path d={route} className="vn-route" />
        {AIESEC_CITIES.filter((c) => c.key !== 'hanoi').map((c) => {
          const t = CITY_TEXT[c.key]
          const [cx, cy] = VN_CITIES[c.key]
          const sy = t.lcY + ((c.entities.length - 1) * t.lcStep) / 2
          const east = c.key === 'danang'
          return <line key={c.key} x1={east ? t.lcX - 30 : t.lcX + 470} y1={sy} x2={east ? cx + 30 : cx} y2={east ? cy - 10 : cy - 120} className="vn-lead" />
        })}
        {[...HOANG_SA, ...TRUONG_SA].map(([ix, iy], i) => (
          <ellipse key={i} cx={ix} cy={iy} rx="9" ry="6" className="vn-isle" />
        ))}
        {AIESEC_CITIES.map((c) => {
          const [cx, cy] = VN_CITIES[c.key]
          return (
            <g key={c.key} transform={`translate(${cx} ${cy})`}>
              <circle r="20" className="vn-base" />
              <path d="M0 -6 C-46 -62 -52 -80 -52 -104 A52 52 0 1 1 52 -104 C52 -80 46 -62 0 -6Z" className="vn-marker" />
              <circle cy="-104" r="20" className="vn-marker-eye" />
            </g>
          )
        })}
      </svg>
      {AIESEC_CITIES.map((c) => {
        const t = CITY_TEXT[c.key]
        return (
          <div key={c.key}>
            <h3 className="vn-city" style={{ left: `${px(t.x)}%`, top: `${py(t.y)}%` }}>{c.city}</h3>
            {c.entities.map((e, i) => (
              <p key={e} className="vn-lc" style={{ left: `${px(t.lcX)}%`, top: `${py(t.lcY + i * t.lcStep)}%` }}>
                <span aria-hidden="true">★</span> {e}
              </p>
            ))}
          </div>
        )
      })}
      <p className="vn-isles" style={{ left: `${px(1020)}%`, top: `${py(600)}%` }}><small>Quần đảo</small>Hoàng Sa</p>
      <p className="vn-isles" style={{ left: `${px(900)}%`, top: `${py(1670)}%` }}><small>Quần đảo</small>Trường Sa</p>
    </div>
  )
}

function Aiesec() {
  return (
    <>
      <Head
        tone="water"
        eyebrow="About us"
        title="AIESEC in Vietnam"
        art={
          <>
            <Art name="clouds-clean" className="drift" style={{ right: '-4%', top: '10%', width: '24vw', opacity: 0.9 }} speed={0.06} />
            <Art name="cloud-puff" className="drift" style={{ right: '30%', top: '14%', width: '14vw', opacity: 0.85 }} speed={0.04} flip />
            <Art name="caravan" style={{ right: '2%', bottom: '3%', width: '42vw' }} speed={0.04} />
          </>
        }
      >
        <p className="aiesec-copy">
          Founded in 2006, AIESEC in Vietnam is a young yet ambitious entity with 20 years of experience in developing youth leadership and
          creating cross-cultural opportunities. United by the culture of “Courageous and United,” the entity embraces the courage to challenge
          boundaries, pursue growth, and create meaningful impact together. Today, AIESEC in Vietnam stands among the top-performing entities in
          the Asia-Pacific region, ranking within the region's top four.
        </p>
      </Head>
      <Scene
        tone="lake"
        art={
          <>
            <Art name="boat" className="bob" style={{ left: '72%', bottom: '5%', width: 'clamp(90px, 10vw, 160px)' }} />
            <Waves />
          </>
        }
      >
        <div className="aiesec-facts">
          <div className="reveal">
            <p className="eyebrow">AIESEC in Vietnam</p>
            <h2>In numbers</h2>
            <ul className="facts">
              {AIESEC_FACTS.map((f) => (
                <li key={f.label}>
                  <FactIcon name={f.icon} />
                  <span className="fact-value">
                    <CountUp value={f.value} suffix={f.suffix} group />
                  </span>
                  <span className="fact-label">{f.label}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="reveal">
            <p className="eyebrow">Where we are</p>
            <h2>Where our committees are</h2>
            <VietnamMap />
          </div>
        </div>
      </Scene>
    </>
  )
}

const HOSTING: Stat[] = [
  { value: 2007, suffix: '', label: 'Founded', note: 'The second Local Committee of AIESEC in Vietnam' },
  { value: 100, suffix: '+', label: 'Members', note: 'Ready to welcome you' },
  { value: 60, suffix: ' km', label: 'From the venue', note: 'Hanoi to our venue' },
]

function Hosting() {
  return (
    <>
      <div className="host-top">
      <Head
        tone="dusk"
        eyebrow="About us"
        title="Hosting Local Committee"
        art={<Art name="ribbon-b" className="drift" style={{ right: '-5%', top: '-7%', width: '27vw' }} speed={0.08} />}
      >
        <p>Established in 2007 as the second Local Committee of AIESEC in Vietnam, AIESEC in Hanoi brings together a community of over 100 members. With exchange at the heart of its identity, the LC takes pride in connecting local and international youth through cross-cultural experiences, making Hanoi a meeting point for different perspectives, cultures, and ambitions.</p>
      </Head>
      <Scene tone="night">
        <div className="stats-row">
          <StatGrid stats={HOSTING} />
        </div>
      </Scene>
      </div>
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
            ['3. Move to the venue', 'About 60 km from Hanoi to our venue. Bus times are to be announced.'],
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
          </>
        }
      >
        <p>
          ILEAD 2027 brings together AIESECers and international delegates for five days of learning, sharing and connecting beyond borders,
          from 27 to 31 January 2027 at our venue in Ninh Binh, Vietnam.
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
        <p className="theme">Enable Real Changemakers</p>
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
            ['Cultural exchange', 'Share what makes each community unique and discover the culture around our venue.'],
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
      <Part id="aiesec">
        <Aiesec />
      </Part>
      <Part id="hosting">
        <Hosting />
      </Part>
    </>
  )
}

/** Parts whose content is not decided yet: a title and "To be announced". */
function Tba({ title }: { title: string }) {
  return (
    <Head tone="water" eyebrow="ILEAD 2027" title={title}>
      <p>To be announced</p>
    </Head>
  )
}

/** Fee Policy is not decided yet. It is audience aware: once the server names the visitor's region, only that audience's line shows.
    Real fees must come from the API (the config answer holds one audience's data), never from this bundle. */
function FeePolicy() {
  const r = useRegion()
  return (
    <Head tone="water" eyebrow="ILEAD 2027" title="Fee Policy">
      <p>To be announced</p>
      {r.status === 'ready' && <p className="fine">{r.region === 'vn' ? 'For delegates in Vietnam.' : 'For international delegates.'}</p>}
    </Head>
  )
}

export function Ilead() {
  return (
    <>
      <Part id="venue">
        <Venue />
      </Part>
      <Part id="theme">
        <Tba title="Theme" />
      </Part>
      <Part id="events">
        <Tba title="Events & Agenda" />
      </Part>
      <Part id="fees">
        <FeePolicy />
      </Part>
    </>
  )
}
