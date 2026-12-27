import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Bars, Card, LineChart, Numbers, Score, fmt, pct } from './charts'
import { EMPTY_LINK } from './constants'
import { isoDay, sum2 } from './format'
import { api, errText } from './session'
import { SourceRow, Split, Summary, TopRow, UtmLink } from './types'
import { CopyButton, ExtLink, Field, Status } from './ui'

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

type From = 'all' | 'vn' | 'other'
const pick = (v: Split, from: From) => (from === 'all' ? sum2(v) : v[from])

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/* Fewer page views than this say nothing about how well a channel brings registrations. */
const ENOUGH_VIEWS = 30

const countryName = (code: string) => {
  if (!/^[A-Z]{2}$/.test(code)) return 'Unknown'
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/* "▲ 12% vs the 30 days before". */
function change(now: number, before: number | undefined, days: number) {
  if (before === undefined) return undefined
  const than = `the ${days} days before`
  if (!before) return now ? `None in ${than}` : `Same as ${than}`
  const p = Math.round(((now - before) / before) * 100)
  return p === 0 ? `Same as ${than}` : `${p > 0 ? '▲' : '▼'} ${Math.abs(p)}% vs ${than}`
}
const wasRate = (a: number | undefined, b: number | undefined, days: number) => (a === undefined || b === undefined ? undefined : b ? `${pct(a, b)} in the ${days} days before` : `No data in the ${days} days before`)

function Heat({ cells }: { cells: number[] }) {
  const max = Math.max(0, ...cells)
  if (!max) return <p className="adm-empty">No views yet.</p>
  const peak = cells.indexOf(max)
  const hour = (h: number) => `${String(h).padStart(2, '0')}:00`
  const text = `Most views on ${WEEKDAYS[Math.floor(peak / 24)]} between ${hour(peak % 24)} and ${hour(((peak % 24) + 1) % 24)}.`
  return (
    <>
      <div className="heat-wrap">
        <div className="heat" role="img" aria-label={text}>
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h}>{h % 3 === 0 ? h : ''}</span>
          ))}
          {WEEKDAYS.flatMap((d, w) => [
            <span key={d}>{d}</span>,
            ...Array.from({ length: 24 }, (_, h) => {
              const n = cells[w * 24 + h]
              return <i key={`${d}${h}`} title={`${d} ${hour(h)}: ${fmt(n)} views`} style={n ? { background: `rgba(28, 92, 171, ${(0.12 + 0.88 * (n / max)).toFixed(2)})` } : undefined} />
            }),
          ])}
        </div>
      </div>
      <p className="adm-help">{text} Darker means more views. Hours are in Vietnam time.</p>
      <Numbers head={['Hour', ...WEEKDAYS]} rows={Array.from({ length: 24 }, (_, h) => [hour(h), ...WEEKDAYS.map((_, w) => cells[w * 24 + h])])} />
    </>
  )
}

function Channels({ rows, from }: { rows: NonNullable<Summary['channels']>; from: From }) {
  const list = rows.map((c) => ({ source: c.source, views: pick(c.views, from), orders: pick(c.orders, from) })).filter((c) => c.views || c.orders).sort((a, b) => b.views - a.views)
  const total = list.reduce((n, c) => n + c.views, 0)
  return (
    <Card title="Which channel brings registrations?" help="The link tag if there is one, else the site the visitor came from.">
      <div className="adm-scroll">
        <table className="adm-table viz-table viz-table-mid">
          <thead>
            <tr>
              <th>Source</th>
              <th className="adm-num">Views</th>
              <th className="adm-num">Share of views</th>
              <th className="adm-num">Registrations</th>
              <th className="adm-num">Registrations per 100 views</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.source}>
                <td>{c.source}</td>
                <td className="adm-num">{fmt(c.views)}</td>
                <td className="adm-num">{pct(c.views, total)}</td>
                <td className="adm-num">{fmt(c.orders)}</td>
                <td className="adm-num">{c.views < ENOUGH_VIEWS ? <span className="adm-sub">too few to judge</span> : ((c.orders / c.views) * 100).toFixed(1)}</td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-empty">
                  No views yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function Overview({ data, from, days }: { data: Summary; from: From; days: number }) {
  const n = (v: Split) => pick(v, from)
  const was = (k: 'views' | 'visitors' | 'registerPage' | 'orders') => (data.previous ? n(data.previous[k]) : undefined)
  const { visit, registerPage, order } = data.funnel
  const axis = data.series.map((r) => r.t)
  const marks = (data.linkMarks ?? []).map((m) => ({ day: m.day, label: `Link saved: ${m.name}` }))
  const countries = data.countries.map((c) => ({ label: countryName(c.key), n: pick(c, from) })).filter((c) => c.n).sort((a, b) => b.n - a.n)
  const shown = countries.slice(0, 7)
  const rest = n(visit) - shown.reduce((s, c) => s + c.n, 0)
  return (
    <>
      <div className="adm-tiles">
        <Score label="Visitors (counted per day)" value={fmt(n(data.totals.visitors))} sub={change(n(data.totals.visitors), was('visitors'), days)} />
        <Score label="Views on the registration page" value={pct(n(registerPage), n(visit))} sub={wasRate(was('registerPage'), was('views'), days)} />
        <Score label="Submitted, of registration page views" value={pct(n(order), n(registerPage))} sub={wasRate(was('orders'), was('registerPage'), days)} />
        <Score label="Registrations" value={fmt(n(order))} sub={change(n(order), was('orders'), days)} />
      </div>
      <Card title="Traffic and registrations over time" help={marks.length ? 'Dashed vertical line: a tracked link was saved that day.' : undefined}>
        <h3 className="adm-h4">Page views per day</h3>
        <LineChart label="Page views per day" days={axis} lines={[{ name: 'Page views', tone: 'a', values: data.series.map(n) }]} marks={marks} height={200} />
        {data.orderSeries && (
          <>
            <h3 className="adm-h4">Registrations per day</h3>
            <LineChart label="Registrations per day" days={axis} lines={[{ name: 'Registrations', tone: 'b', values: data.orderSeries.map(n) }]} marks={marks} height={160} />
          </>
        )}
        <Numbers head={['Day', 'Page views', 'Registrations']} rows={data.series.map((r, i) => [r.t, n(r), data.orderSeries ? n(data.orderSeries[i]) : '–']).reverse()} />
      </Card>
      {data.channels && <Channels rows={data.channels} from={from} />}
      {data.heat && (
        <Card title="When do people visit?">
          {days < 14 ? <p className="adm-empty">One week is too short for a pattern. Choose 30 or 90 days.</p> : <Heat cells={data.heat.vn.map((v, i) => pick({ vn: v, other: data.heat!.other[i] }, from))} />}
        </Card>
      )}
      <div className="adm-two">
        <Card title="From visit to submitted" help="Page views, not people. Payment is not tracked here.">
          <Bars
            max={Math.max(1, n(visit))}
            rows={[
              { label: 'All page views', n: n(visit) },
              { label: 'Registration page', n: n(registerPage), text: `${fmt(n(registerPage))} · ${pct(n(registerPage), n(visit))}` },
              { label: 'Submitted', n: n(order), text: `${fmt(n(order))} · ${pct(n(order), n(registerPage))}` },
            ]}
          />
          <p className="adm-help">Each percentage is of the step above it.</p>
        </Card>
        <Card title="Where visitors are" help="Page views by country.">
          {shown.length ? <Bars rows={[...shown, ...(rest > 0 ? [{ label: 'Other', n: rest, tone: 'soft' as const }] : [])]} /> : <p className="adm-empty">No countries yet.</p>}
        </Card>
      </div>
      {data.attribution && (
        <>
          <section className="adm-card">
            <h3 className="adm-h3">How registrants found us</h3>
            <p className="adm-help">
              {data.attribution.total} registration(s) placed in this period. {data.attribution.without} of them did not share how they found us and are not in the two tables. "Paid of passed" needs at least 10 passed registrations. The sources and the form steps below always cover all countries.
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
      <details className="viz-more">
        <summary>Pages, clicks and referring sites</summary>
        <div className="adm-two">
          <TopTable title="Pages" rows={data.pages} empty="No views yet." />
          <TopTable title="Links clicked" rows={data.clicks} empty="No clicks yet." />
          <TopTable title="Referring sites" rows={data.referrers} empty="No referrers yet." />
          <TopTable title="Countries" rows={data.countries} empty="No countries yet." />
        </div>
      </details>
    </>
  )
}

export function AnalyticsTab() {
  const [days, setDays] = useState(30)
  const [from, setFrom] = useState<From>('all')
  const [tab, setTab] = useState<'overview' | 'links'>('overview')
  /* The period travels with its data, so a slow answer is never labelled with the period chosen after it. */
  const [shown, setShown] = useState<{ data: Summary; days: number } | null>(null)
  const [links, setLinks] = useState<UtmLink[] | null>(null)
  const [err, setErr] = useState('')
  const reqId = useRef(0)
  const data = shown?.data ?? null
  const load = useCallback(async () => {
    /* Only the newest request may fill the screen: a slow 90 day answer must not overwrite the period chosen after it. */
    const id = ++reqId.current
    setErr('')
    const to = new Date()
    const start = new Date(to.getTime() - (days - 1) * 86400_000)
    const period = `from=${isoDay(start)}&to=${isoDay(to)}`
    try {
      const [s, l] = await Promise.all([
        api<Summary>('GET', `/api/admin/analytics?${period}&group=day`),
        api<{ links: UtmLink[] }>('GET', `/api/admin/utm-links?${period}`),
      ])
      if (id !== reqId.current) return
      setShown({ data: s, days })
      setLinks(l.links)
    } catch (x) {
      if (id !== reqId.current) return
      setShown(null)
      setLinks(null)
      setErr(errText(x))
    }
  }, [days])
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
      <div className="adm-tabs" aria-label="Analytics sections" role="group">
        <button type="button" className="adm-tab" aria-current={tab === 'overview' ? 'page' : undefined} onClick={() => setTab('overview')}>
          Overview
        </button>
        <button type="button" className="adm-tab" aria-current={tab === 'links' ? 'page' : undefined} onClick={() => setTab('links')}>
          Links{unregistered > 0 && <span className="adm-count">{unregistered}</span>}
        </button>
      </div>
      <div className="adm-toolbar viz-filters">
        <label>
          Period{' '}
          <select className="adm-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        {tab === 'overview' && (
          <label>
            Visitors from{' '}
            <select className="adm-input" value={from} onChange={(e) => setFrom(e.target.value as From)}>
              <option value="all">All countries</option>
              <option value="vn">Vietnam</option>
              <option value="other">Abroad</option>
            </select>
          </label>
        )}
      </div>
      {err && <Status kind="error">{err}</Status>}
      {!shown && !err && <p className="adm-help adm-loading">Loading</p>}
      {tab === 'overview' && shown && <Overview data={shown.data} from={from} days={shown.days} />}
      {tab === 'links' && (
        <>
          {data && (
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
      )}
    </>
  )
}
