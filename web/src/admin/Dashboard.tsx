import { useEffect, useState } from 'react'
import { api, errText } from './session'
import { DashData } from './types'
import { Status } from './ui'

export function Dashboard() {
  const [d, setD] = useState<DashData | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    api<DashData>('GET', '/api/admin/dashboard')
      .then(setD)
      .catch((x) => setErr(errText(x)))
  }, [])
  if (err) return <Status kind="error">{err}</Status>
  if (!d) return <p className="adm-help adm-loading">Loading</p>
  const t = d.totals
  const top = Math.max(1, ...d.series.map((s) => Math.max(s.registered, s.paid)))
  const fmt = (n: number) => n.toLocaleString('en-US')
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–')
  const tiles: [string, string, string?][] = [
    ['Registrations', fmt(t.registrations)],
    ['Approved', fmt(t.approved), pct(t.approved, t.registrations) + ' of registered'],
    ['Paid', fmt(t.paid), pct(t.paid, t.registrations) + ' of registered'],
    ['Cancelled', fmt(t.cancelled)]
  ]
  if (d.money) tiles.push(['Collected', fmt(d.money.paidVnd) + ' VND'])
  return (
    <>
      <div className="adm-kpis">
        {tiles.map(([k, v, sub]) => (
          <div className="adm-kpi" key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
            {sub && <small>{sub}</small>}
          </div>
        ))}
      </div>
      {t.cancelRequestsPending > 0 && <Status kind="info">{t.cancelRequestsPending} cancellation request(s) are waiting for a decision.</Status>}
      <div className="adm-card">
        <h2 className="adm-h2">Funnel</h2>
        {d.funnel.map((f) => (
          <div className="adm-bar-row" key={f.key}>
            <span>{f.label}</span>
            <div className="adm-bar-track">
              <div className="adm-bar-fill" style={{ width: `${d.funnel[0].n ? (f.n / d.funnel[0].n) * 100 : 0}%` }} />
            </div>
            <b>{fmt(f.n)}</b>
          </div>
        ))}
      </div>
      <div className="adm-card">
        <h2 className="adm-h2">Per day, last 45 days</h2>
        <div className="adm-days" role="img" aria-label="Registered and paid per day">
          {d.series.map((s) => (
            <div className="adm-day" key={s.day} title={`${s.day}: ${s.registered} registered, ${s.paid} paid`}>
              <i className="adm-day-reg" style={{ height: `${(s.registered / top) * 100}%` }} />
              <i className="adm-day-paid" style={{ height: `${(s.paid / top) * 100}%` }} />
            </div>
          ))}
        </div>
        <p className="adm-help">
          <span className="adm-key adm-key-reg" /> Registered <span className="adm-key adm-key-paid" /> Paid. Days are in Vietnam time.
        </p>
      </div>
      <div className="adm-card">
        <h2 className="adm-h2">By package</h2>
        <table className="adm-table">
          <thead>
            <tr>
              <th>Package</th>
              <th>Audience</th>
              <th>Registered</th>
              <th>Paid</th>
              <th>Left</th>
            </tr>
          </thead>
          <tbody>
            {d.byPackage.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.audience === 'intl' ? 'International' : 'Vietnam'}</td>
                <td>{fmt(p.total)}</td>
                <td>{fmt(p.paid)}</td>
                <td>{d.slots[p.id] ?? '–'}</td>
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
        <p className="adm-help">
          Vietnam {fmt(d.byAudience.vn.total)} registered, {fmt(d.byAudience.vn.paid)} paid. International {fmt(d.byAudience.intl.total)} registered, {fmt(d.byAudience.intl.paid)} paid.
        </p>
      </div>
    </>
  )
}
