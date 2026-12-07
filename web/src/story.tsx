// Home page chapters, ordered like a conference site: why, who, then the five days.
import { Art, Photo, Scene } from './ui'

const REASONS = [
  ['Learn from experiences', 'Hear the lessons behind other leadership journeys, the successes and the setbacks.'],
  ['Bring real challenges', 'Share what your team is facing and take home ideas you can put into practice.'],
  ['Meet all of Vietnam', 'Local committees and international entities, with different ways of leading and seeing the world.'],
  ['Make it last', 'Reflect, plan, and turn new perspectives into steps forward after 31 January.'],
  ['Give recognition', 'Celebrate the people and committees who keep paving the way.'],
  ['The moments in between', 'Cultural exchange, celebration nights and conversations nobody planned.'],
]

const ELIGIBLE = [
  'National team: MC, supporting team, chairs and national partners',
  'Local committee members: EBs, team leaders and team members',
  'Outgoing members after Winter Phase 26.27',
  'International delegates from other AIESEC entities',
]

export function WhyAndWho() {
  return (
    <>
      <Scene tone="water">
        <div className="reveal">
          <p className="eyebrow">Why join</p>
          <h2>Six reasons to say yes</h2>
        </div>
        <ol className="reasons">
          {REASONS.map(([title, text]) => (
            <li key={title} className="reveal">
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </Scene>
      <Scene tone="water" art={<Art name="ribbon-b" className="drift" style={{ right: '-3%', top: '4%', width: '26vw' }} speed={0.08} />}>
        <div className="split">
          <div className="reveal">
            <p className="eyebrow">Who it is for</p>
            <h2>Is ILEAD for me?</h2>
            <p>You do not have to be at a certain point in your AIESEC journey. There is a place for you.</p>
            <ul className="eligible">
              {ELIGIBLE.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <a className="link" href="#/faq">
              I still have a question
            </a>
          </div>
          <Photo name="tl" alt="The Khue Van pavilion gate at the Temple of Literature in Hanoi" tilt={2} />
        </div>
      </Scene>
    </>
  )
}

export function Days() {
  return (
    <Scene tone="lake">
      <div className="reveal">
        <p className="eyebrow">27 – 31 January</p>
        <h2>Five days, one shared journey</h2>
        <p>The full agenda opens to registered delegates.</p>
      </div>
      <ol className="days">
        {[27, 28, 29, 30, 31].map((date, index) => (
          <li key={date} className="reveal">
            <h3>Day {index + 1}</h3>
            <p>{date} January</p>
            <p className="soon">Coming soon</p>
          </li>
        ))}
      </ol>
    </Scene>
  )
}
