import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Bars, Card, LineChart, Numbers, Score, daysBetween, fmt, pct, shortDay, type Line } from './charts'
import { vnd } from './format'
import { api, errText, may } from './session'
import { CommitteeRow, DashData, DelegateTarget, FinanceMoney, ListStart, View } from './types'
import { Status } from './ui'

type Open = (view: View, start?: ListStart) => void

const days = (n: number) => `${fmt(n)} day${n === 1 ? '' : 's'}`

/* ---------- what is waiting for the OC ---------- */
function Todo({ d, onOpen }: { d: DashData; onOpen: Open }) {
  const t = d.todo
  if (!t) return null
  const cards: { label: string; n: number; sub: string; hot?: boolean; go: () => void }[] = [
    { label: 'Payment overdue', n: t.overdue.n, sub: `Oldest is ${days(t.overdue.oldestDays)} late`, hot: true, go: () => onOpen('orders', { stage: 'awaiting_payment', awaiting: 'overdue' }) },
    { label: 'Due in 48 hours', n: t.dueSoon.n, sub: 'Send a reminder', go: () => onOpen('orders', { stage: 'awaiting_payment', awaiting: 'due_soon' }) },
    { label: 'Waiting for grading', n: t.grading.n, sub: `Oldest waited ${days(t.grading.oldestDays)}`, go: () => onOpen('orders', { stage: 'in_review' }) },
    { label: 'Passed, mail not sent', n: t.passMailMissing.n, sub: 'They cannot pay yet', hot: true, go: () => onOpen('orders', { stage: 'awaiting_payment', awaiting: 'unmailed' }) },
    { label: 'Refunds to pay', n: t.refunds.n, sub: d.money ? vnd(d.money.refundOwedVnd) : 'Open cases', go: () => onOpen('adjustments') },
  ]
  return (
    <section aria-labelledby="dash-todo">
      <h2 id="dash-todo" className="adm-h3 viz-title">
        Needs action today
      </h2>
      <div className="dash-todo">
        {cards.map((c) => (
          <button type="button" key={c.label} className={`dash-task${c.n && c.hot ? ' dash-task-hot' : ''}`} onClick={c.go}>
            <span>{c.label}</span>
            <strong>{fmt(c.n)}</strong>
            <small>{c.n ? c.sub : 'Nothing open'}</small>
            <em>Open list</em>
          </button>
        ))}
      </div>
    </section>
  )
}

/* ---------- progress against the target ---------- */
function TargetForm({ target, onSaved }: { target: DelegateTarget | null; onSaved: () => void }) {
  const [people, setPeople] = useState(target ? String(target.people) : '')
  const [by, setBy] = useState(target?.by ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async (next: DelegateTarget | null) => {
    setBusy(true)
    setErr('')
    try {
      await api('PUT', '/api/admin/dashboard-target', { target: next })
      if (!next) {
        setPeople('')
        setBy('')
      }
      onSaved()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save({ people: Number(people), by })
  }
  return (
    <form className="dash-target" onSubmit={submit}>
      <label>
        Target, paid delegates
        <input className="adm-input" type="number" min={1} max={5000} step={1} required value={people} onChange={(e) => setPeople(e.target.value)} />
      </label>
      <label>
        Reach it by
        <input className="adm-input" type="date" required value={by} onChange={(e) => setBy(e.target.value)} />
      </label>
      <button type="submit" className="adm-btn" disabled={busy}>
        Save target
      </button>
      {target && (
        <button type="button" className="adm-btn" disabled={busy} onClick={() => void save(null)}>
          Remove
        </button>
      )}
      {err && <Status kind="error">{err}</Status>}
    </form>
  )
}

function Track({ d, onSaved }: { d: DashData; onSaved: () => void }) {
  if (!d.track || !d.today) return null
  const today = d.today
  const target = d.target ?? null
  const first = d.track[0]?.day ?? today
  const next = (d.deadlines ?? []).map((x) => x.day).filter((x) => x > today).sort()[0]
  const last = [today, target?.by ?? '', next ?? ''].sort().at(-1) as string
  const axis = daysBetween(first, last)
  const byDay = new Map(d.track.map((r) => [r.day, r]))
  let registered = 0
  let paid = 0
  const sums = axis.map((day) => {
    if (day > today) return null
    registered += byDay.get(day)?.registered ?? 0
    paid += byDay.get(day)?.paid ?? 0
    return { registered, paid }
  })
  const lines: Line[] = [
    { name: 'Registered', tone: 'a', values: sums.map((s) => s?.registered ?? null) },
    { name: 'Paid', tone: 'b', values: sums.map((s) => s?.paid ?? null) },
  ]
  if (target) {
    const goalAt = axis.indexOf(target.by)
    lines.push({ name: 'Target', tone: 'goal', values: axis.map((_, i) => (goalAt <= 0 ? target.people : target.people * Math.min(1, i / goalAt))) })
  }
  const planned = target ? Math.round(lines[2].values[axis.indexOf(today)] ?? target.people) : 0
  const gap = paid - planned
  return (
    <Card
      title="Are we on track?"
      help={
        target
          ? `${fmt(paid)} paid of ${fmt(target.people)} wanted by ${shortDay(target.by)}. A steady pace would be ${fmt(planned)} today: ${gap >= 0 ? `${fmt(gap)} ahead` : `${fmt(-gap)} behind`}.`
          : 'People registered and paid so far, added up day by day. No target is set.'
      }
    >
      {d.track.length === 0 ? (
        <p className="adm-empty">No registrations yet.</p>
      ) : (
        <>
          <LineChart
            label="Registered and paid people added up by day"
            days={axis}
            lines={lines}
            marks={(d.deadlines ?? []).map((x) => ({ day: x.day, label: `Fee deadline: ${x.rounds}` }))}
          />
          <p className="adm-help">Dashed vertical line: a fee deadline. A Combo 3 counts as three people. Days are in Vietnam time.</p>
          <Numbers head={['Day', 'Registered', 'Paid']} rows={axis.flatMap((day, i) => (sums[i] ? [[day, sums[i].registered, sums[i].paid]] : [])).reverse()} />
        </>
      )}
      {may('settings.manage') && <TargetForm key={target ? `${target.people}|${target.by}` : 'none'} target={target} onSaved={onSaved} />}
    </Card>
  )
}

/* ---------- breakdowns ---------- */
const PARTS: [keyof Omit<CommitteeRow, 'name' | 'total'>, string][] = [
  ['paid', 'Paid'],
  ['awaiting', 'Awaiting payment'],
  ['review', 'In review'],
  ['lost', 'Failed, cancelled or expired'],
]

function Committees({ rows }: { rows: CommitteeRow[] }) {
  const top = Math.max(1, ...rows.map((r) => r.total))
  return (
    <Card title="By Local Committee" help="People, largest first. International delegates are one row.">
      {rows.length === 0 ? (
        <p className="adm-empty">No registrations yet.</p>
      ) : (
        <>
          <p className="viz-legend">
            {PARTS.map(([k, name]) => (
              <span key={k}>
                <i className={`viz-key dash-${k}`} /> {name}
              </span>
            ))}
          </p>
          <ul className="viz-bars">
            {rows.map((r) => (
              <li key={r.name} title={`${r.name}: ${PARTS.map(([k, name]) => `${name} ${r[k]}`).join(', ')}`}>
                <span className="viz-name">{r.name}</span>
                <span className="viz-track viz-stack" aria-hidden="true">
                  <span style={{ width: `${(r.total / top) * 100}%` }}>
                    {PARTS.map(([k]) => (r[k] ? <i key={k} className={`dash-${k}`} style={{ flexGrow: r[k] }} /> : null))}
                  </span>
                </span>
                <b>{fmt(r.total)}</b>
              </li>
            ))}
          </ul>
          <Numbers head={['Committee', ...PARTS.map(([, name]) => name), 'Total']} rows={rows.map((r) => [r.name, ...PARTS.map(([k]) => r[k]), r.total])} />
        </>
      )}
    </Card>
  )
}

function Money({ m }: { m: FinanceMoney }) {
  const rows: [string, number, number][] = [
    ['Refunds', m.refundedVnd, m.refundOwedVnd],
    ['Late fines', m.lateFinesCollectedVnd, m.lateFinesOwedVnd],
    ['Cancellation fees', m.cancellationFeesCollectedVnd, m.cancellationFeesOwedVnd],
  ]
  return (
    <Card title="Money position (VND)" help="All delegates and rounds. Overdue is a part of awaiting payment.">
      <Bars
        rows={[
          { label: 'Collected', n: m.collectedVnd },
          { label: 'Awaiting payment', n: m.expectedVnd, tone: 'soft' },
          ...(m.overdueVnd === undefined ? [] : [{ label: 'Overdue', n: m.overdueVnd, tone: 'bad' as const }]),
        ]}
      />
      <div className="adm-scroll">
        <table className="adm-table viz-table">
          <thead>
            <tr>
              <th>Adjustments</th>
              <th className="adm-num">Done</th>
              <th className="adm-num">Still open</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, done, open]) => (
              <tr key={name}>
                <td>{name}</td>
                <td className="adm-num">{fmt(done)}</td>
                <td className="adm-num">{fmt(open)}</td>
              </tr>
            ))}
            <tr>
              <td>
                <strong>Net revenue</strong>
              </td>
              <td className="adm-num">
                <strong>{fmt(m.netVnd)}</strong>
              </td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="adm-help">Net revenue is collected, minus refunds paid, plus fines and fees collected.</p>
    </Card>
  )
}

export function Dashboard({ onOpen }: { onOpen: Open }) {
  const [d, setD] = useState<DashData | null>(null)
  const [err, setErr] = useState('')
  const [audience, setAudience] = useState('')
  const [round, setRound] = useState('')
  const reqId = useRef(0)
  const load = useCallback(async () => {
    /* Only the newest request may fill the screen. */
    const id = ++reqId.current
    const q = new URLSearchParams()
    if (audience) q.set('audience', audience)
    if (round) q.set('round', round)
    try {
      const r = await api<DashData>('GET', `/api/admin/dashboard${q.size ? `?${q}` : ''}`)
      if (id !== reqId.current) return
      setD(r)
      setErr('')
    } catch (x) {
      if (id === reqId.current) setErr(errText(x))
    }
  }, [audience, round])
  useEffect(() => {
    void load()
  }, [load])
  if (!d) return err ? <Status kind="error">{err}</Status> : <p className="adm-help adm-loading">Loading</p>
  const t = d.totals
  const m = d.money
  const stage = (k: string) => d.byStage[k] ?? 0
  const change = d.week ? d.week.registrations - d.week.previousRegistrations : 0
  const pay = d.passToPay
  const g = d.groups
  const age = d.unpaidAge
  return (
    <>
      {err && <Status kind="error">{err}</Status>}
      <Todo d={d} onOpen={onOpen} />
      {d.rounds && (
        <div className="adm-toolbar viz-filters">
          <label>
            Audience{' '}
            <select className="adm-input" value={audience} onChange={(e) => setAudience(e.target.value)}>
              <option value="">All delegates</option>
              <option value="vn">Vietnam</option>
              <option value="intl">International (IDG)</option>
            </select>
          </label>
          <label>
            Round{' '}
            <select className="adm-input" value={round} onChange={(e) => setRound(e.target.value)}>
              <option value="">All rounds</option>
              {d.rounds.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="adm-tiles">
        <Score
          label="Registrations"
          value={fmt(t.registrations)}
          sub={d.week && `${fmt(d.week.registrations)} in the last 7 days, ${change === 0 ? 'same as' : `${change > 0 ? '▲' : '▼'} ${fmt(Math.abs(change))} vs`} the 7 before`}
        />
        <Score label="Paid registrations" value={fmt(t.paid)} sub={`${pct(t.paid, t.approved)} of passed${d.people ? `, ${fmt(d.people.paid)} people` : ''}`} />
        {m && <Score label="Collected (all rounds)" value={vnd(m.collectedVnd)} sub={`${vnd(m.expectedVnd)} still awaiting`} />}
        {pay && (
          <Score
            label="From pass to payment"
            value={pay.medianDays === null ? '–' : `${pay.medianDays.toFixed(1)} days`}
            sub={pay.medianDays === null ? 'Too few payments in the last 7 days' : pay.previousMedianDays === null ? 'Median, last 7 days' : `Median, ${pay.previousMedianDays.toFixed(1)} the 7 days before`}
          />
        )}
      </div>
      <Track d={d} onSaved={() => void load()} />
      <div className="adm-two">
        <Card title="Where registrations stand">
          <Bars rows={d.funnel.map((f, i) => ({ label: f.label, n: f.n, text: i ? `${fmt(f.n)} · ${pct(f.n, d.funnel[0].n)}` : fmt(f.n) }))} max={Math.max(1, d.funnel[0]?.n ?? 0)} />
          <div className="adm-scroll">
            <table className="adm-table viz-table">
              <thead>
                <tr>
                  <th>Not moved forward</th>
                  <th className="adm-num">Registrations</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['Still in review', stage('in_review')],
                    ['Failed', stage('rejected')],
                    ['Passed, awaiting payment', stage('awaiting_payment')],
                    ['Expired', stage('expired')],
                    ['Cancelled', stage('cancelled')],
                  ] as [string, number][]
                ).map(([name, n]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td className="adm-num">{fmt(n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {age && (
          <Card title="Unpaid: how long since they passed" help="Someone past the fee deadline is counted in Overdue only.">
            <Bars
              rows={[
                { label: '0 to 2 days', n: age.upTo2 },
                { label: '3 to 5 days', n: age.upTo5 },
                { label: 'Over 5 days', n: age.over5 },
                { label: 'Overdue', n: age.overdue, tone: 'bad' },
              ]}
            />
          </Card>
        )}
      </div>
      {d.byCommittee && <Committees rows={d.byCommittee} />}
      <div className="adm-two">
        {m && <Money m={m} />}
        {g && (
          <Card title="Combo 3 groups" help="How many of the three members have paid, groups that passed.">
            <Bars
              rows={[
                { label: '3 of 3 paid', n: g.paid3 },
                { label: '2 of 3 paid', n: g.paid2 },
                { label: '1 of 3 paid', n: g.paid1 },
                { label: 'None paid', n: g.paid0 },
              ]}
            />
          </Card>
        )}
        {d.idgDiscounts && d.idgDiscounts.length > 0 && (
          <Card title="IDG discount slots" help="Used of all slots.">
            <ul className="viz-bars">
              {d.idgDiscounts.map((x) => (
                <li key={x.id} title={`${x.name}: ${x.used} of ${x.total} used`}>
                  <span className="viz-name">{x.name}</span>
                  <span className="viz-track" aria-hidden="true">
                    {x.used > 0 && <span className="viz-fill" style={{ width: `${Math.min(100, (x.used / Math.max(1, x.total)) * 100)}%` }} />}
                  </span>
                  <b>{x.remaining === 0 ? `Full, ${x.total}` : `${x.used} / ${x.total}`}</b>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {d.shirts && d.people && (
          <Card title="Logistics (paid people only)" help={`${fmt(d.people.newbies)} newbie${d.people.newbies === 1 ? '' : 's'} who must send the HR Approval letter. Whether it arrived is not tracked here.`}>
            {d.shirts.length ? <Bars rows={d.shirts.map((s) => ({ label: `T-shirt ${s.size}`, n: s.n }))} /> : <p className="adm-empty">No T-shirt sizes yet.</p>}
          </Card>
        )}
      </div>
      <Card title="By package">
        <div className="adm-scroll">
          <table className="adm-table viz-table">
            <thead>
              <tr>
                <th>Package</th>
                <th>Audience</th>
                <th className="adm-num">Registered</th>
                <th className="adm-num">Paid</th>
                <th className="adm-num">Left</th>
              </tr>
            </thead>
            <tbody>
              {d.byPackage.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.audience === 'intl' ? 'International' : 'Vietnam'}</td>
                  <td className="adm-num">{fmt(p.total)}</td>
                  <td className="adm-num">{fmt(p.paid)}</td>
                  <td className="adm-num">{d.slots[p.id] ?? '–'}</td>
                </tr>
              ))}
              {d.byPackage.length === 0 && (
                <tr>
                  <td colSpan={5} className="adm-empty">
                    No registrations yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="adm-help">
          Vietnam {fmt(d.byAudience.vn.total)} registered, {fmt(d.byAudience.vn.paid)} paid. International {fmt(d.byAudience.intl.total)} registered, {fmt(d.byAudience.intl.paid)} paid.
        </p>
      </Card>
    </>
  )
}
