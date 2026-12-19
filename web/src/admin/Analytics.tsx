import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { EMPTY_LINK } from './constants'
import { isoDay, sum2 } from './format'
import { api, errText } from './session'
import { SourceRow, Summary, TopRow, UtmLink } from './types'
import { CopyButton, ExtLink, Field, Status, Tile } from './ui'

/* Two lines on a plain grid: Vietnam in the ink colour, abroad in a muted blue. The table below the chart carries the same numbers for screen readers. */
export function LineChart({ rows }: { rows: { t: string; vn: number; other: number }[] }) {
  /* Drawn at the real width of the card, so the axis text keeps its size on a narrow screen. */
  const box = useRef<HTMLElement>(null)
  const [W, setW] = useState(720)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(([e]) => e.contentRect.width && setW(e.contentRect.width))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const H = 220
  const L = 36
  const R = 20
  const B = 24
  const max = Math.max(1, ...rows.map((r) => Math.max(r.vn, r.other)))
  const x = (i: number) => L + (rows.length <= 1 ? 0 : (i * (W - L - R)) / (rows.length - 1))
  const y = (v: number) => 8 + (1 - v / max) * (H - B - 8)
  const path = (k: 'vn' | 'other') => rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r[k]).toFixed(1)}`).join(' ')
  const ticks = [...new Set([0, 0.5, 1].map((f) => Math.round(max * f)))]
  /* Dates only: hourly charts are labelled where a day starts. Counted back from the newest, which is always labelled. */
  const days = rows.map((_, i) => i).filter((i) => rows[i].t.length === 10 || rows[i].t.endsWith('00:00'))
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor((W - L - R) / 56))))
  const labelled = days.filter((_, n) => (days.length - 1 - n) % every === 0)
  return (
    <figure className="adm-chart" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Page views over time, Vietnam and abroad">
        {ticks.map((tv) => (
          <g key={tv}>
            <line x1={L} x2={W - R} y1={y(tv)} y2={y(tv)} className="adm-grid" />
            <text x={L - 6} y={y(tv) + 4} textAnchor="end" className="adm-axis">
              {tv}
            </text>
          </g>
        ))}
        {labelled.map((i) => (
          <text key={rows[i].t} x={x(i)} y={H - 6} textAnchor="middle" className="adm-axis">
            {rows[i].t.slice(5, 10)}
          </text>
        ))}
        <path d={path('other')} className="adm-line adm-line-b" fill="none" />
        <path d={path('vn')} className="adm-line adm-line-a" fill="none" />
      </svg>
      <figcaption className="adm-legend">
        <span className="adm-key adm-key-a" /> Vietnam <span className="adm-key adm-key-b" /> Abroad
      </figcaption>
    </figure>
  )
}

export function TopTable({ title, rows, empty }: { title: string; rows: TopRow[]; empty: string }) {
  return (
    <section className="adm-card">
      <h3 className="adm-h3">{title}</h3>
      <div className="adm-scroll">
      <table className="adm-table adm-top">
        <thead>
          <tr>
            <th>Name</th>
            <th className="adm-num">Vietnam</th>
            <th className="adm-num">Abroad</th>
            <th className="adm-num">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="adm-tc">{r.key}</td>
              <td className="adm-num">{r.vn}</td>
              <td className="adm-num">{r.other}</td>
              <td className="adm-num">{r.total}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="adm-empty">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
    </section>
  )
}

function SourceTable({ title, help, rows }: { title: string; help: string; rows: SourceRow[] }) {
  return (
    <section className="adm-card">
      <h3 className="adm-h3">{title}</h3>
      <p className="adm-help">{help}</p>
      <div className="adm-scroll">
        <table className="adm-table adm-top">
          <thead>
            <tr>
              <th>Source</th>
              <th className="adm-num">Registrations</th>
              <th className="adm-num">Passed</th>
              <th className="adm-num">Paid</th>
              <th className="adm-num">Paid of passed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.source}>
                <td className="adm-tc">{r.source}</td>
                <td className="adm-num">{r.registrations}</td>
                <td className="adm-num">{r.passed}</td>
                <td className="adm-num">{r.paid}</td>
                <td className="adm-num">{r.paidRate === null ? <span className="adm-sub">too few</span> : `${Math.round(r.paidRate * 100)}%`}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-empty">
                  No registration in this period shared this.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const STEP_NAMES = {
  vn: ['Introduction', 'Personal Information', 'Package', 'Registration', 'Organizing Preference', 'Payment', 'Submitted'],
  idg: ['Introduction', 'Personal Information', 'Moving Plan', 'Registration', 'Organizing Preference', 'Discount application', 'Closing', 'Payment', 'Submitted'],
}

/* One bar per step, as a share of the people who saw the first one. */
function StepBars({ title, names, counts }: { title: string; names: string[]; counts: number[] }) {
  const top = Math.max(0, ...counts)
  return (
    <section className="adm-card">
      <h3 className="adm-h3">{title}</h3>
      {top === 0 ? (
        <p className="adm-empty">No form visits counted yet.</p>
      ) : (
        <ol className="adm-steps">
          {names.map((name, i) => (
            <li key={name}>
              <span>{name}</span>
              <span className="adm-num">
                {counts[i]} <span className="adm-sub">{Math.round((counts[i] / top) * 100)}%</span>
              </span>
              <span className="adm-steps-bar" aria-hidden="true">
                <span style={{ width: `${(counts[i] / top) * 100}%` }} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export function LinkForm({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState(EMPTY_LINK)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof EMPTY_LINK) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      await api('POST', '/api/admin/utm-links', Object.fromEntries(Object.entries(v).filter(([, val]) => val.trim() !== '')))
      setV(EMPTY_LINK)
      setMsg({ kind: 'ok', text: 'UTM link saved.' })
      onDone()
    } catch (x) {
      setMsg({ kind: 'error', text: errText(x) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="adm-card adm-form-grid" onSubmit={submit}>
      <h3 className="adm-h3">New UTM link</h3>
      {msg && <Status kind={msg.kind}>{msg.text}</Status>}
      <Field id="ul-name" label="Name">
        <input id="ul-name" className="adm-input" value={v.name} onChange={set('name')} maxLength={120} required />
      </Field>
      <Field id="ul-base" label="Base address" help="The page the link opens. Must start with https://">
        <input id="ul-base" className="adm-input" value={v.baseUrl} onChange={set('baseUrl')} maxLength={500} />
      </Field>
      <Field id="ul-src" label="Source (utm_source)" help="Where it is posted: facebook, instagram, newsletter">
        <input id="ul-src" className="adm-input" value={v.source} onChange={set('source')} maxLength={60} required />
      </Field>
      <Field id="ul-med" label="Medium (utm_medium)" help="Kind of channel: social, email, qr">
        <input id="ul-med" className="adm-input" value={v.medium} onChange={set('medium')} maxLength={60} />
      </Field>
      <Field id="ul-cam" label="Campaign (utm_campaign)" help="For example early_bird">
        <input id="ul-cam" className="adm-input" value={v.campaign} onChange={set('campaign')} maxLength={60} required />
      </Field>
      <Field id="ul-con" label="Content (utm_content)" help="Tells posts of one campaign apart: post1, story2">
        <input id="ul-con" className="adm-input" value={v.content} onChange={set('content')} maxLength={60} />
      </Field>
      <Field id="ul-drv" label="Google Drive content link" help="The folder or file with the post content">
        <input id="ul-drv" className="adm-input" value={v.driveUrl} onChange={set('driveUrl')} maxLength={500} placeholder="https://drive.google.com/..." />
      </Field>
      <Field id="ul-img" label="Post image link" help="The image that was published">
        <input id="ul-img" className="adm-input" value={v.imageUrl} onChange={set('imageUrl')} maxLength={500} placeholder="https://..." />
      </Field>
      <Field id="ul-note" label="Note">
        <input id="ul-note" className="adm-input" value={v.note} onChange={set('note')} maxLength={300} />
      </Field>
      <div>
        <button type="submit" className="adm-btn adm-primary" disabled={busy}>
          {busy ? 'Saving' : 'Save link'}
        </button>
      </div>
    </form>
  )
}

export function AnalyticsTab() {
  const [days, setDays] = useState(30)
  const [group, setGroup] = useState<'day' | 'hour'>('day')
  const [data, setData] = useState<Summary | null>(null)
  const [links, setLinks] = useState<UtmLink[] | null>(null)
  const [err, setErr] = useState('')
  const reqId = useRef(0)
  const load = useCallback(async () => {
    /* Only the newest request may fill the screen: a slow 90 day answer must not overwrite the period chosen after it. */
    const id = ++reqId.current
    setErr('')
    const to = new Date()
    const from = new Date(to.getTime() - (days - 1) * 86400_000)
    const period = `from=${isoDay(from)}&to=${isoDay(to)}`
    try {
      const [s, l] = await Promise.all([
        api<Summary>('GET', `/api/admin/analytics?${period}&group=${group}`),
        api<{ links: UtmLink[] }>('GET', `/api/admin/utm-links?${period}`),
      ])
      if (id !== reqId.current) return
      setData(s)
      setLinks(l.links)
    } catch (x) {
      if (id !== reqId.current) return
      setData(null)
      setLinks(null)
      setErr(errText(x))
    }
  }, [days, group])
  useEffect(() => {
    void load()
  }, [load])
  const archive = async (l: UtmLink) => {
    try {
      await api('PATCH', `/api/admin/utm-links/${l.id}`, { archived: !l.archived })
      await load()
    } catch (x) {
      setErr(errText(x))
    }
  }
  const unregistered = (data?.campaigns ?? []).filter((c) => !c.registered).length
  return (
    <>
      <div className="adm-toolbar">
        <label>
          Period{' '}
          <select className="adm-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        <label>
          Chart by{' '}
          <select className="adm-input" value={group} onChange={(e) => setGroup(e.target.value as 'day' | 'hour')}>
            <option value="day">Day</option>
            <option value="hour">Hour</option>
          </select>
        </label>
      </div>
      {err && <Status kind="error">{err}</Status>}
      {data && (
        <>
          <div className="adm-tiles">
            <Tile label="Page views" value={sum2(data.totals.views)} split={data.totals.views} />
            <Tile label="Visitors (counted per day)" value={sum2(data.totals.visitors)} split={data.totals.visitors} />
            <Tile label="Link clicks" value={sum2(data.totals.clicks)} split={data.totals.clicks} />
            <Tile label="Registrations placed" value={sum2(data.totals.orders)} split={data.totals.orders} />
          </div>
          <section className="adm-card">
            <h3 className="adm-h3">Page views over time</h3>
            <LineChart rows={data.series} />
            <p className="adm-help">
              Funnel: {sum2(data.funnel.visit)} visits, {sum2(data.funnel.registerPage)} opened the registration page, {sum2(data.funnel.order)} submitted a registration. Payment is not tracked here.
            </p>
          </section>
          <div className="adm-two">
            <TopTable title="Pages" rows={data.pages} empty="No views yet." />
            <TopTable title="Links clicked" rows={data.clicks} empty="No clicks yet." />
            <TopTable title="Referring sites" rows={data.referrers} empty="No referrers yet." />
            <TopTable title="Countries" rows={data.countries} empty="No countries yet." />
          </div>
          {data.attribution && (
            <>
              <section className="adm-card">
                <h3 className="adm-h3">How registrants found us</h3>
                <p className="adm-help">
                  {data.attribution.total} registration(s) placed in this period. {data.attribution.without} of them did not share how they found us and are not in the two tables. "Paid of passed" needs at least 10 passed registrations.
                </p>
              </section>
              <SourceTable title="By first source" help="Where the very first visit came from." rows={data.attribution.first} />
              <SourceTable title="By last source" help="The newest visit with a known source; direct only if there was none." rows={data.attribution.last} />
            </>
          )}
          {data.steps && (
            <>
              <p className="adm-help">Form drop-off: browsers that reached each step in this period, anonymous. A browser that goes on another day is counted on the day it reaches the next step.</p>
              <div className="adm-two">
                <StepBars title="Vietnam form" names={STEP_NAMES.vn} counts={data.steps.vn} />
                <StepBars title="International form" names={STEP_NAMES.idg} counts={data.steps.idg} />
              </div>
            </>
          )}
          <section className="adm-card">
            <h3 className="adm-h3">Campaign audit</h3>
            {unregistered > 0 && <Status kind="info">{unregistered} campaign(s) bring traffic but have no saved link below, so nobody can check what was posted.</Status>}
            <div className="adm-scroll">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Campaign</th>
                    <th>Content</th>
                    <th className="adm-num">Views</th>
                    <th className="adm-num">Clicks</th>
                    <th className="adm-num">Registrations</th>
                    <th>Saved link</th>
                    <th>Drive content</th>
                    <th>Post image</th>
                  </tr>
                </thead>
                <tbody>
                  {data.campaigns.map((c) => (
                    <tr key={`${c.source}|${c.medium}|${c.campaign}|${c.content}`}>
                      <td>{c.source}</td>
                      <td>{c.campaign}</td>
                      <td>{c.content || ''}</td>
                      <td className="adm-num">{c.views}</td>
                      <td className="adm-num">{c.clicks}</td>
                      <td className="adm-num">{c.orders}</td>
                      <td>{c.registered ? c.name || 'Saved' : <span className="adm-chip adm-chip-off">Not saved</span>}</td>
                      <td>
                        <ExtLink href={c.driveUrl}>Open</ExtLink>
                      </td>
                      <td>
                        <ExtLink href={c.imageUrl}>Open</ExtLink>
                      </td>
                    </tr>
                  ))}
                  {data.campaigns.length === 0 && (
                    <tr>
                      <td colSpan={9} className="adm-empty">
                        No tagged traffic in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <section className="adm-card">
        <h3 className="adm-h3">Saved UTM links</h3>
        <p className="adm-help">Views, clicks and registrations are for the selected period.</p>
        <div className="adm-scroll">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Campaign</th>
                <th className="adm-num">Views</th>
                <th className="adm-num">Clicks</th>
                <th className="adm-num">Registrations</th>
                <th>Drive content</th>
                <th>Post image</th>
                <th>
                  <span className="adm-vh">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(links ?? []).map((l) => (
                <tr key={l.id} className={l.archived ? 'adm-dim' : undefined}>
                  <td>{l.name}</td>
                  <td>
                    {l.source} / {l.campaign}
                    {l.content ? ` / ${l.content}` : ''}
                  </td>
                  <td className="adm-num">{l.views}</td>
                  <td className="adm-num">{l.clicks}</td>
                  <td className="adm-num">{l.orders}</td>
                  <td>
                    <ExtLink href={l.driveUrl}>Open</ExtLink>
                  </td>
                  <td>
                    <ExtLink href={l.imageUrl}>Open</ExtLink>
                  </td>
                  <td className="adm-row-actions">
                    <CopyButton text={l.url} label="the link" />
                    <button type="button" className="adm-btn adm-small" onClick={() => archive(l)}>
                      {l.archived ? 'Restore' : 'Archive'}
                    </button>
                  </td>
                </tr>
              ))}
              {links && links.length === 0 && (
                <tr>
                  <td colSpan={8} className="adm-empty">
                    No saved links yet. Add the first one below.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <LinkForm onDone={() => void load()} />
    </>
  )
}
