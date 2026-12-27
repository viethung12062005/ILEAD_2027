import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { vnd, when } from './format'
import { ApiError, api, errText } from './session'
import { GradingConfig, GradingReply, Order } from './types'
import { Status } from './ui'
import { gradingLate, resultMailLate, resultMailMissing } from './registrations/slicers'

/* The registration SOP of the OC: time limits, the process map, the grading criteria, and who grades what. The fee policy values come from the
   server (private config), so none of them is in this file. */
export function SopTab({ canEdit }: { canEdit: boolean }) {
  const [data, setData] = useState<GradingReply | null>(null)
  const [rows, setRows] = useState<Order[]>([])
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(async () => {
    try {
      const [g, r] = await Promise.all([api<GradingReply>('GET', '/api/admin/grading'), api<{ orders: Order[] }>('GET', '/api/admin/registrations?stage=all')])
      setData(g)
      setRows(r.orders)
      setErr('')
    } catch (x) {
      setErr(x instanceof ApiError && x.status === 404 ? 'The server does not have the grading settings yet. Deploy the backend first.' : errText(x))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <section aria-label="SOP and grading">
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      {!data && !err && <p className="adm-help adm-loading">Loading</p>}
      {data && (
        <>
          <Workload config={data.config} rows={rows} />
          <PicEditor
            key={JSON.stringify(data.config)}
            data={data}
            canEdit={canEdit}
            onSaved={() => {
              setNote('Saved. The PIC of every registration now follows these rules.')
              void load()
            }}
          />
          <Limits data={data} />
          <ProcessMap data={data} />
          <Criteria />
        </>
      )}
    </section>
  )
}

/* ---------- who still has work to do ---------- */
function Workload({ config, rows }: { config: GradingConfig; rows: Order[] }) {
  const lines = useMemo(() => {
    const now = Date.now()
    const names: (string | null)[] = [...new Set([...config.graders.map((g) => g.name), ...rows.flatMap((o) => (o.pic ? [o.pic] : []))]), null]
    return names
      .map((name) => {
        const own = rows.filter((o) => (o.pic ?? null) === name)
        const grade = own.filter((o) => o.stage === 'in_review')
        const mail = own.filter((o) => resultMailMissing(o))
        return { name, grade: grade.length, gradeLate: grade.filter((o) => gradingLate(o, now)).length, mail: mail.length, mailLate: mail.filter((o) => resultMailLate(o, now)).length }
      })
      .filter((l) => l.name || l.grade || l.mail)
  }, [config, rows])
  if (!lines.length) return null
  const cell = (n: number, late: number) => (
    <td>
      {n}
      {late > 0 && <span className="adm-chip adm-chip-bad sop-late">{late} late</span>}
    </td>
  )
  return (
    <div className="adm-card">
      <h2 className="adm-h2">To do now</h2>
      <div className="sop-scroll">
        <table className="sop-table">
          <thead>
            <tr>
              <th scope="col">PIC</th>
              <th scope="col">Forms to grade</th>
              <th scope="col">Result mails to send</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.name ?? ''}>
                <th scope="row">{l.name ?? 'No PIC'}</th>
                {cell(l.grade, l.gradeLate)}
                {cell(l.mail, l.mailLate)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="adm-help">In Registrations, choose your name in the PIC filter. This browser remembers it.</p>
    </div>
  )
}

/* ---------- the split and the two time limits ---------- */
function PicEditor({ data, canEdit, onSaved }: { data: GradingReply; canEdit: boolean; onSaved: () => void }) {
  const { config, entities } = data
  const [graders, setGraders] = useState(config.graders)
  const [order, setOrder] = useState(config.idgOrder)
  const [gradeHours, setGradeHours] = useState(String(config.gradeHours))
  const [mailHours, setMailHours] = useState(String(config.mailHours))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const free = entities.filter((e) => !graders.some((g) => g.entities.includes(e)))
  const next: GradingConfig = { graders, idgOrder: order, gradeHours: Number(gradeHours), mailHours: Number(mailHours) }
  const changed = JSON.stringify(next) !== JSON.stringify(config)

  const rename = (i: number, name: string) => {
    const old = graders[i].name
    setGraders(graders.map((g, j) => (j === i ? { ...g, name } : g)))
    if (old) setOrder(order.map((n) => (n === old ? name : n)))
  }
  /* An LC has one grader: ticking it here takes it from the other one. */
  const tick = (i: number, e: string) =>
    setGraders(graders.map((g, j) => ({ ...g, entities: j === i && !g.entities.includes(e) ? entities.filter((x) => x === e || g.entities.includes(x)) : g.entities.filter((x) => x !== e) })))
  const remove = (i: number) => {
    setOrder(order.filter((n) => n !== graders[i].name))
    setGraders(graders.filter((_, j) => j !== i))
  }
  const save = async () => {
    setBusy(true)
    setErr('')
    try {
      await api('PUT', '/api/admin/grading', next)
      onSaved()
    } catch (x) {
      setErr(x instanceof ApiError && x.fields ? Object.values(x.fields).join(' ') : errText(x))
      setBusy(false)
    }
  }

  if (!canEdit) {
    return (
      <div className="adm-card">
        <h2 className="adm-h2">Who grades what</h2>
        {graders.length === 0 && <p className="adm-help">No graders have been entered yet.</p>}
        <dl className="adm-dl">
          {graders.map((g) => (
            <FragmentRow key={g.name} name={g.name} value={g.entities.join(', ') || 'No LC'} />
          ))}
          {order.length > 0 && <FragmentRow name="IDG, in turn" value={order.join(', then ')} />}
        </dl>
      </div>
    )
  }
  return (
    <div className="adm-card">
      <h2 className="adm-h2">Who grades what</h2>
      <p className="adm-help">
        A Vietnam registration goes to the PIC of its LC (a Combo 3: the LC of the person who registered). International registrations go round in the order you number below, first form first. A PIC can still be changed for one registration in
        its details.
      </p>
      {graders.map((g, i) => {
        const place = order.indexOf(g.name)
        return (
          <fieldset key={i} className="sop-grader">
            <legend className="adm-vh">Grader {i + 1}</legend>
            <div className="sop-grader-head">
              <input aria-label={`Name of grader ${i + 1}`} placeholder="Name" value={g.name} maxLength={40} autoComplete="off" onChange={(e) => rename(i, e.target.value)} />
              <button
                type="button"
                className="adm-slice"
                aria-pressed={place >= 0}
                disabled={!g.name.trim()}
                onClick={() => setOrder(place >= 0 ? order.filter((n) => n !== g.name) : [...order, g.name])}
              >
                {place >= 0 ? `IDG turn ${place + 1}` : 'No IDG forms'}
              </button>
              <button type="button" className="adm-btn adm-small" onClick={() => remove(i)}>
                Remove<span className="adm-vh"> {g.name}</span>
              </button>
            </div>
            <div className="sop-lcs">
              {entities.map((e) => (
                <button key={e} type="button" className="adm-slice" aria-pressed={g.entities.includes(e)} onClick={() => tick(i, e)}>
                  {e}
                </button>
              ))}
            </div>
          </fieldset>
        )
      })}
      <button type="button" className="adm-btn" onClick={() => setGraders([...graders, { name: '', entities: [] }])}>
        Add a grader
      </button>
      {graders.length > 0 && free.length > 0 && <p className="adm-help">Without a PIC: {free.join(', ')}.</p>}
      <div className="sop-hours">
        <label htmlFor="sop-grade-h">
          Grade within (hours after the form)
          <input id="sop-grade-h" type="number" min={1} max={240} value={gradeHours} onChange={(e) => setGradeHours(e.target.value)} />
        </label>
        <label htmlFor="sop-mail-h">
          Send the result mail within (hours after the form)
          <input id="sop-mail-h" type="number" min={1} max={240} value={mailHours} onChange={(e) => setMailHours(e.target.value)} />
        </label>
      </div>
      {err && <Status kind="error">{err}</Status>}
      <div className="adm-actions">
        <button type="button" className="adm-btn adm-primary" disabled={busy || !changed} onClick={() => void save()}>
          {busy ? 'Saving' : 'Save'}
        </button>
      </div>
    </div>
  )
}
const FragmentRow = ({ name, value }: { name: string; value: string }) => (
  <>
    <dt>{name}</dt>
    <dd>{value}</dd>
  </>
)

/* ---------- time limits ---------- */
function Limits({ data }: { data: GradingReply }) {
  const { config, feeDeadlines, policy } = data
  const lines: [string, ReactNode, string][] = [
    ['Grade the form', `Within ${config.gradeHours} hours after it is submitted`, 'PIC'],
    ['Send the Pass or Fail mail', `Within ${config.mailHours} hours after the form is submitted`, 'PIC'],
    [
      'Pay the delegation fee',
      feeDeadlines.length ? (
        <ul className="sop-plain">
          {feeDeadlines.map((d) => (
            <li key={d.rounds.join()}>
              {d.rounds.join(' and ')}: {d.deadline ? when(d.deadline) : 'to be announced'}
            </li>
          ))}
        </ul>
      ) : (
        'By the deadline of the round'
      ),
      'Delegate',
    ],
    ['Pay late, with the late fine', `Within 24 hours after the round's deadline${policy.lateFineVnd ? ` (fine ${vnd(policy.lateFineVnd)})` : ''}`, 'Delegate'],
    ['Cover an unpaid fee and its fine', 'More than 24 hours after the deadline', 'LC / OE'],
    ['Confirm that the money arrived', 'Within 3 to 5 days', 'OC Finance'],
    ['Pay a cancellation fee', 'Within 3 days after the mail, then the full fee is owed', 'Delegate'],
    ['Find a substitute', policy.cutoff ? `Before ${when(policy.cutoff)}` : 'Before the cancellation cut-off', 'Delegate who has paid'],
    ['Sign and stamp an invitation letter', 'Within 1 to 2 days', 'OC'],
  ]
  return (
    <div className="adm-card">
      <h2 className="adm-h2">Deadlines</h2>
      <div className="sop-scroll">
        <table className="sop-table">
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">When (Vietnam time)</th>
              <th scope="col">Who</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(([what, time, who]) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td>{time}</td>
                <td>{who}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="adm-help">Always remind delegates to write the exact transfer content and to pay by the deadline of their round.</p>
    </div>
  )
}

/* ---------- the process map, redrawn from the OC's mind map ---------- */
type Who = 'dele' | 'oc' | 'system' | 'ocip'
const WHO: Record<Who, string> = { dele: 'Delegate', oc: 'OC', system: 'System mail', ocip: 'LC / OE and OCIP' }
type Step = { who: Who; text: string; time?: string }
type Path = { name?: string; when?: string; steps?: Step[]; split?: Path[] }

const step = (who: Who, text: string, time?: string): Step => ({ who, text, time })

function buildMap({ config, policy }: GradingReply): { title: string; path: Path }[] {
  const cutoff = policy.cutoff ? when(policy.cutoff) : 'the cut-off date'
  const official = [step('oc', 'Send the payment confirmed mail'), step('system', 'Official delegate mail')]
  return [
    {
      title: 'From form to result',
      path: {
        steps: [step('dele', 'Fill in the sign-up form'), step('oc', 'Review the form', `Within ${config.gradeHours} hours`), step('oc', 'Choose Pass or Fail in the admin')],
        split: [
          { name: 'Fail', steps: [step('system', 'Fail mail')] },
          { name: 'Pass', steps: [step('system', 'Pass mail with the transfer details'), step('dele', 'Transfer the fee with the exact transfer content')] },
        ],
      },
    },
    {
      title: 'Payment after a Pass',
      path: {
        split: [
          { name: 'On time', when: "By the round's deadline", steps: [step('oc', 'Finance confirms the money, then Mark paid', '3 to 5 days'), ...official] },
          {
            name: 'Late',
            when: "After the round's deadline",
            steps: [step('oc', 'Send the late payment mail')],
            split: [
              { name: 'Pays within 24 hours', steps: [step('dele', 'Pay the fee and the late fine'), step('oc', 'Finance confirms the money, then Mark paid'), ...official] },
              { name: 'Still unpaid after 24 hours', steps: [step('ocip', 'Submit the whole late payment fine')] },
            ],
          },
        ],
      },
    },
    {
      title: 'Cancellation',
      path: {
        split: [
          { name: 'No fee', when: "Within 1 day of the round's deadline", steps: [step('system', 'Cancellation confirmed mail')] },
          {
            name: policy.keepPercent ? `${policy.keepPercent}% of the fee` : 'Part of the fee',
            when: "Later than 1 day after the round's deadline",
            steps: [
              step('oc', 'Send the cancellation fee mail'),
              step('dele', 'Pay the cancellation fee', 'Within 3 days, then 100%'),
              step('oc', 'Finance confirms the money'),
              step('system', 'Cancellation confirmed mail'),
            ],
          },
          { name: '100% of the fee', when: `After ${cutoff}`, steps: [step('oc', 'Send the cancellation fee mail'), step('system', 'Cancellation confirmed mail')] },
        ],
      },
    },
    {
      title: 'Substitution, only for a delegate who has paid',
      path: { steps: [step('dele', 'Find a substitute', `Before ${cutoff}`), step('oc', 'Send the substitution confirmed mail'), step('system', 'Official delegate mail to the substitute')] },
    },
    {
      title: 'Invitation letter',
      path: {
        steps: [
          step('dele', 'Ask for an invitation letter'),
          step('oc', 'Send the document'),
          step('dele', 'Make a copy, fill it in and send it back'),
          step('oc', 'Get the signature and the stamp', '1 to 2 days'),
          step('oc', 'Send the letter to the delegate'),
        ],
      },
    },
  ]
}

function PathView({ path }: { path: Path }) {
  return (
    <div className="sop-path">
      {path.name && (
        <p className="sop-cond">
          <strong>{path.name}</strong>
          {path.when && <span>{path.when}</span>}
        </p>
      )}
      {path.steps && (
        <ol className="sop-steps">
          {path.steps.map((s, i) => (
            <li key={i} className={`sop-step sop-${s.who}`}>
              <small>{WHO[s.who]}</small>
              {s.text}
              {s.time && <em>{s.time}</em>}
            </li>
          ))}
        </ol>
      )}
      {path.split && (
        <div className="sop-split">
          {path.split.map((p, i) => (
            <PathView key={i} path={p} />
          ))}
        </div>
      )}
    </div>
  )
}

function ProcessMap({ data }: { data: GradingReply }) {
  const map = useMemo(() => buildMap(data), [data])
  return (
    <div className="adm-card sop-map">
      <h2 className="adm-h2">Process map</h2>
      <ul className="sop-legend" aria-label="Who does the step">
        {(Object.keys(WHO) as Who[]).map((w) => (
          <li key={w} className={`sop-${w}`}>
            {WHO[w]}
          </li>
        ))}
      </ul>
      {map.map((m) => (
        <section key={m.title}>
          <h3 className="adm-h3">{m.title}</h3>
          <PathView path={m.path} />
        </section>
      ))}
    </div>
  )
}

/* ---------- grading criteria ---------- */
const CRITERIA: [string, string][] = [
  ['Clear motivation', 'Says why they want to join ILEAD and what exactly they want to gain from it.'],
  ['Commitment and readiness', 'Knows what to prepare before the conference and states definite needs they want ILEAD to meet.'],
  ['Authenticity', 'Writes in their own words and does not lean on AI text. Look for specific details, insight and a genuine voice.'],
]
const Criteria = () => (
  <div className="adm-card">
    <h2 className="adm-h2">Grading criteria</h2>
    <dl className="adm-dl">
      {CRITERIA.map(([name, text]) => (
        <FragmentRow key={name} name={name} value={text} />
      ))}
    </dl>
  </div>
)
