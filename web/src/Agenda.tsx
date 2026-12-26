import { useState, type CSSProperties } from 'react'
import { Art, asset } from './ui'
import { Head } from './Pages'
import './agenda.css'

type Day = {
  n: number
  tone: Record<string, string>
  date: string
  weekday: string
  theme: string
  spirit: string
  /** Name of a photo in /photos once a conference picture is ready; until then the drawn board is shown. */
  photo: string | null
  board: string
  art: { name: string; style: CSSProperties }[]
  /** [start time, title] */
  items: [time: string, title: string][]
}

// Draft schedule, only the main moments of each day.
const DAYS: Day[] = [
  {
    n: 1, tone: { '--f': '122 60 12', '--g1': '#7a3b0c', '--g2': '#c2701d', '--g3': '#eab94f' }, date: '27 Jan', weekday: 'Wednesday', theme: 'Why the Road Exists', spirit: 'Belonging & conviction',
    photo: null, board: 'linear-gradient(160deg, #f1b45c, #d9674a 55%, #7a3b5e)',
    art: [{ name: 'clouds-drift', style: { left: '-8%', top: '8%', width: '70%' } }, { name: 'caravan', style: { left: '8%', bottom: '24%', width: '90%' } }],
    items: [
      ['12:30', 'Opening Plenary: The Road Ahead'],
      ['14:00', 'Fun Team: Meet Your Caravan'],
      ['14:30', 'AIESEC Essence'],
      ['17:45', 'Evening Plenary'],
      ['20:00', 'Night activities'],
    ],
  },
  {
    n: 2, tone: { '--f': '18 56 104', '--g1': '#14396b', '--g2': '#2d6aa8', '--g3': '#5bb0cf' }, date: '28 Jan', weekday: 'Thursday', theme: 'Face the Road', spirit: 'Honest & trusting',
    photo: null, board: 'linear-gradient(160deg, #9fd3df, #4f9bb8 55%, #2d5a8a)',
    art: [{ name: 'mist', style: { left: '-10%', top: '12%', width: '80%' } }, { name: 'karst-a', style: { right: '-6%', bottom: '22%', width: '90%' } }],
    items: [
      ['08:45', 'Morning Plenary: Face the Road'],
      ['11:00', 'WLL & Partner Space'],
      ['13:45', 'WLL onsite & Mini Global Village'],
      ['16:45', 'Tracks by role'],
      ['20:15', 'Commission Night'],
    ],
  },
  {
    n: 3, tone: { '--f': '58 40 110', '--g1': '#2f2a6b', '--g2': '#5b4fa8', '--g3': '#9a8be0' }, date: '29 Jan', weekday: 'Friday', theme: 'Map the Road', spirit: 'Clear & courageous',
    photo: null, board: 'linear-gradient(160deg, #6c5ba8, #3b3a82 55%, #1c2a58)',
    art: [{ name: 'clouds-drift', style: { right: '-10%', top: '6%', width: '70%' } }, { name: 'star', style: { left: '32%', top: '26%', width: '36%' } }],
    items: [
      ['09:15', 'Morning Plenary: Unfold the Map'],
      ['11:15', 'Commission Space'],
      ['14:15', 'Outdoor Activities'],
      ['16:30', 'International Space'],
      ['20:00', 'ABDC & Culture Night'],
    ],
  },
  {
    n: 4, tone: { '--f': '150 40 70', '--g1': '#a63a63', '--g2': '#e0627f', '--g3': '#f5b56b' }, date: '30 Jan', weekday: 'Saturday', theme: 'Build the Road', spirit: 'Practical & empowering',
    photo: null, board: 'linear-gradient(160deg, #f3a6b0, #d9607f 55%, #7a2f5c)',
    art: [{ name: 'ribbon-a', style: { left: '-6%', bottom: '26%', width: '110%' } }, { name: 'clouds-drift', style: { left: '-6%', top: '6%', width: '60%' } }],
    items: [
      ['09:15', 'Morning Plenary: Pick Up the Threads'],
      ['09:45', 'Capacity Labs'],
      ['11:15', 'LC Planning'],
      ['15:30', 'LEAD Space'],
      ['19:30', 'Celebration Night'],
    ],
  },
  {
    n: 5, tone: { '--f': '118 40 20', '--g1': '#7e2a14', '--g2': '#c4552a', '--g3': '#eba04a' }, date: '31 Jan', weekday: 'Sunday', theme: 'Pave the Way', spirit: 'Inspired & united',
    photo: null, board: 'linear-gradient(160deg, #ffe39a, #f2a65a 50%, #c4552a)',
    art: [{ name: 'sun', style: { left: '40%', top: '10%', width: '50%' } }, { name: 'karst-b', style: { right: '-6%', bottom: '28%', width: '55%' } }],
    items: [
      ['12:00', 'LEAD Space: First Step Home'],
      ['13:15', 'Fun Team: Caravan Farewell'],
      ['15:30', 'Closing Plenary: Pave the Way'],
      ['17:15', 'Buffet & photo time'],
    ],
  },
]

/** Five tall panels like the photo rows: the picture with a colour wash and the day's name; click to turn one over for the main moments. */
function DayPanel({ d, i }: { d: Day; i: number }) {
  const [flipped, setFlipped] = useState(false)
  return (
    <figure className={`flip ag-flip${flipped ? ' is-flipped' : ''}`} style={{ ['--i' as string]: i, ...d.tone }} onClick={() => setFlipped((v) => !v)}>
      <div className="flip-in">
        <div className="flip-face flip-front" aria-hidden={flipped}>
          <div className="ag-art" style={{ background: d.board }}>
            {d.photo ? <img src={asset(`photos/${d.photo}.webp`)} alt="" /> : d.art.map((a) => <Art key={a.name} name={a.name} style={a.style} />)}
          </div>
          <button type="button" className="flip-hit" tabIndex={flipped ? -1 : 0}>
            <strong>
              Day {d.n} · {d.date}
              <br />
              {d.theme}
            </strong>
            <span>
              See more <i aria-hidden="true">›</i>
            </span>
          </button>
        </div>
        <div className="flip-face flip-back" aria-hidden={!flipped}>
          <h3>
            {d.weekday} {d.date}
          </h3>
          <p>
            <strong>{d.theme}</strong>
            <br />
            {d.spirit}
          </p>
          <ul className="ag-list">
            {d.items.map(([time, title]) => (
              <li key={time}>
                <time>{time}</time>
                <span>{title}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="flip-back-btn" tabIndex={flipped ? 0 : -1}>
            <i aria-hidden="true">‹</i> Back
          </button>
        </div>
      </div>
    </figure>
  )
}

export function Agenda() {
  return (
    <>
      <Head tone="water" eyebrow="Events & Agenda" title="Five days along the road">
        <p>A first look at the programme. Tap a day to see its main moments. Times may still move.</p>
      </Head>
      <section className="scene scene-water ag" aria-label="Agenda">
        <div className="triptych ag-tri reveal">
          <div className="tri-panels">
            {DAYS.map((d, i) => (
              <DayPanel key={d.n} d={d} i={i} />
            ))}
          </div>
        </div>
      </section>
    </>
  )
}
