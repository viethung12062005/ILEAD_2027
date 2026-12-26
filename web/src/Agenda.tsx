import { type CSSProperties } from 'react'
import { Art, asset } from './ui'
import './agenda.css'

type Day = {
  n: number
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
    n: 1, date: '27 Jan', weekday: 'Wednesday', theme: 'Why the Road Exists', spirit: 'Belonging & conviction',
    photo: null, board: 'linear-gradient(160deg, #f1b45c, #d9674a 55%, #7a3b5e)',
    art: [{ name: 'clouds-drift', style: { left: '-8%', top: '8%', width: '70%' } }, { name: 'caravan', style: { left: '8%', bottom: '4%', width: '90%' } }],
    items: [
      ['12:30', 'Opening Plenary: The Road Ahead'],
      ['14:00', 'Fun Team: Meet Your Caravan'],
      ['14:30', 'AIESEC Essence'],
      ['17:45', 'Evening Plenary'],
      ['20:00', 'Night activities'],
    ],
  },
  {
    n: 2, date: '28 Jan', weekday: 'Thursday', theme: 'Face the Road', spirit: 'Honest & trusting',
    photo: null, board: 'linear-gradient(160deg, #9fd3df, #4f9bb8 55%, #2d5a8a)',
    art: [{ name: 'mist', style: { left: '-10%', top: '12%', width: '80%' } }, { name: 'karst-a', style: { right: '-6%', bottom: '2%', width: '70%' } }],
    items: [
      ['08:45', 'Morning Plenary: Face the Road'],
      ['11:00', 'WLL & Partner Space'],
      ['13:45', 'WLL onsite & Mini Global Village'],
      ['16:45', 'Tracks by role'],
      ['20:15', 'Commission Night'],
    ],
  },
  {
    n: 3, date: '29 Jan', weekday: 'Friday', theme: 'Map the Road', spirit: 'Clear & courageous',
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
    n: 4, date: '30 Jan', weekday: 'Saturday', theme: 'Build the Road', spirit: 'Practical & empowering',
    photo: null, board: 'linear-gradient(160deg, #f3a6b0, #d9607f 55%, #7a2f5c)',
    art: [{ name: 'ribbon-a', style: { left: '-6%', bottom: '8%', width: '110%' } }, { name: 'clouds-drift', style: { left: '-6%', top: '6%', width: '60%' } }],
    items: [
      ['09:15', 'Morning Plenary: Pick Up the Threads'],
      ['09:45', 'Capacity Labs'],
      ['11:15', 'LC Planning'],
      ['15:30', 'LEAD Space'],
      ['19:30', 'Celebration Night'],
    ],
  },
  {
    n: 5, date: '31 Jan', weekday: 'Sunday', theme: 'Pave the Way', spirit: 'Inspired & united',
    photo: null, board: 'linear-gradient(160deg, #ffe39a, #f2a65a 50%, #c4552a)',
    art: [{ name: 'sun', style: { left: '40%', top: '10%', width: '50%' } }, { name: 'karst-b', style: { right: '-6%', bottom: '2%', width: '55%' } }],
    items: [
      ['12:00', 'LEAD Space: First Step Home'],
      ['13:15', 'Fun Team: Caravan Farewell'],
      ['15:30', 'Closing Plenary: Pave the Way'],
      ['17:15', 'Buffet & photo time'],
    ],
  },
]

/** Five tall day cards: the picture on top, the theme and a few main moments below. */
export function Agenda() {
  return (
    <section className="ag tri-plum" aria-label="Agenda">
      <div className="wrap ag-in">
        <div className="ag-head reveal">
          <p className="eyebrow">Events & Agenda</p>
          <h2>Five days along the road</h2>
          <p>A first look at the programme. The full schedule goes to registered delegates, and times may still move.</p>
        </div>
        <ol className="ag-days">
          {DAYS.map((d, i) => (
            <li key={d.n} className="ag-day reveal" style={{ ['--i' as string]: i }}>
              <div className="ag-photo" style={{ background: d.board }}>
                {d.photo ? <img src={asset(`photos/${d.photo}.webp`)} alt="" loading="lazy" /> : d.art.map((a) => <Art key={a.name} name={a.name} style={a.style} />)}
                <span className="ag-tag">Day {d.n}</span>
              </div>
              <div className="ag-body">
                <h3>
                  {d.weekday}
                  <br />
                  {d.date}
                </h3>
                <p className="ag-theme">{d.theme}</p>
                <p className="ag-spirit">{d.spirit}</p>
                <ul className="ag-list">
                  {d.items.map(([time, title]) => (
                    <li key={time}>
                      <time>{time}</time>
                      <span>{title}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
