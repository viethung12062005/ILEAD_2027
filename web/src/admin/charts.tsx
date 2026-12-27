import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/* The few chart pieces of the Dashboard and Analytics pages. Every chart has a table with the same numbers under it. */

export const fmt = (n: number) => n.toLocaleString('en-US')
export const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–')

/* '2027-01-05' as '5 Jan'. */
export const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/* Every calendar day from the first to the last, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400_000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

export function Numbers({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="viz-numbers">
      <summary>Show the numbers</summary>
      <div className="adm-scroll">
        <table className="adm-table viz-table">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i ? 'adm-num' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r[0]}>
                {r.map((c, i) => (
                  <td key={head[i]} className={i ? 'adm-num' : undefined}>
                    {typeof c === 'number' ? fmt(c) : c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export function Card({ title, help, children }: { title: string; help?: ReactNode; children: ReactNode }) {
  return (
    <section className="adm-card">
      <h2 className="adm-h3 viz-title">{title}</h2>
      {help && <p className="adm-help viz-help">{help}</p>}
      {children}
    </section>
  )
}

export function Score({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <div className="adm-tile">
      <span className="adm-tile-l">{label}</span>
      <strong className="adm-tile-v">{value}</strong>
      {sub && <small>{sub}</small>}
    </div>
  )
}

export type Bar = { label: string; n: number; text?: string; tone?: 'bad' | 'soft' }

export function Bars({ rows, max }: { rows: Bar[]; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.n))
  return (
    <ul className="viz-bars">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${r.text ?? fmt(r.n)}`}>
          <span className="viz-name">{r.label}</span>
          <span className="viz-track" aria-hidden="true">
            {r.n > 0 && <span className={`viz-fill${r.tone ? ` viz-${r.tone}` : ''}`} style={{ width: `${Math.min(100, (r.n / top) * 100)}%` }} />}
          </span>
          <b>{r.text ?? fmt(r.n)}</b>
        </li>
      ))}
    </ul>
  )
}

export type Line = { name: string; tone: 'a' | 'b' | 'goal'; values: (number | null)[] }

/* A round step (1, 2 or 5 times a power of ten) that gives about four grid lines. */
function stepFor(max: number) {
  const raw = Math.max(1, max / 4)
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw
}

export function LineChart({ label, days, lines, marks = [], height = 230 }: { label: string; days: string[]; lines: Line[]; marks?: { day: string; label: string }[]; height?: number }) {
  /* Drawn at the real width of the card, so the axis text keeps its size on a narrow screen. */
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(720)
  const [at, setAt] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (el.clientWidth) setW(el.clientWidth)
    const watch = new ResizeObserver(([e]) => e.contentRect.width && setW(e.contentRect.width))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const named = lines.length > 1 && W >= 520
  const L = 40
  const R = named ? 118 : 14
  const T = 10
  const B = 26
  const values = lines.flatMap((l) => l.values).filter((v): v is number => v !== null)
  const step = stepFor(Math.max(1, ...values))
  const max = Math.max(step, Math.ceil(Math.max(1, ...values) / step) * step)
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step)
  const x = (i: number) => L + (days.length <= 1 ? 0 : (i * (W - L - R)) / (days.length - 1))
  const y = (v: number) => T + (1 - v / max) * (height - T - B)
  const path = (l: Line) => {
    let pen = false
    return l.values
      .map((v, i) => {
        if (v === null) {
          pen = false
          return ''
        }
        const cmd = `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`
        pen = true
        return cmd
      })
      .join('')
  }
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor((W - L - R) / 64))))
  const marksOn = (day: string) => marks.filter((m) => m.day === day)
  const markDays = [...new Set(marks.map((m) => m.day))].filter((d) => days.includes(d))

  /* The name of each line stands at its end; names that would overlap are moved apart. */
  const ends = lines
    .map((l) => {
      const i = l.values.reduce<number>((last, v, n) => (v === null ? last : n), -1)
      return { l, i, y: i < 0 ? 0 : y(l.values[i] as number) }
    })
    .filter((e) => e.i >= 0)
    .sort((a, b) => a.y - b.y)
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((px - L) / Math.max(1, W - L - R)) * (days.length - 1))
    setAt(Math.max(0, Math.min(days.length - 1, i)))
  }
  const hover = at !== null && at < days.length ? at : null
  return (
    <div className="viz-chart" ref={box}>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="viz-grid" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" className="viz-axis">
              {fmt(t)}
            </text>
          </g>
        ))}
        {days.map((d, i) =>
          (days.length - 1 - i) % every === 0 ? (
            <text key={d} x={x(i)} y={height - 7} textAnchor={i === days.length - 1 && !named ? 'end' : 'middle'} className="viz-axis">
              {shortDay(d)}
            </text>
          ) : null
        )}
        {markDays.map((d) => (
          <line key={d} x1={x(days.indexOf(d))} x2={x(days.indexOf(d))} y1={T} y2={height - B} className="viz-mark" />
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={height - B} className="viz-cross" />}
        {lines.map((l) => (
          <path key={l.name} d={path(l)} className={`viz-line viz-line-${l.tone}`} fill="none" />
        ))}
        {hover !== null &&
          lines.map((l) => (l.values[hover] === null ? null : <circle key={l.name} cx={x(hover)} cy={y(l.values[hover] as number)} r={4} className={`viz-dot viz-dot-${l.tone}`} />))}
        {named &&
          ends.map((e) => (
            <text key={e.l.name} x={x(e.i) + 8} y={e.y + 4} className="viz-end">
              {e.l.name} {fmt(Math.round(e.l.values[e.i] as number))}
            </text>
          ))}
      </svg>
      {hover !== null && (
        <div className="viz-tip" style={{ left: Math.max(4, Math.min(x(hover) + 12, W - 184)) }}>
          <strong>{shortDay(days[hover])}</strong>
          {lines.map((l) =>
            l.values[hover] === null ? null : (
              <span key={l.name}>
                <i className={`viz-key viz-key-${l.tone}`} /> {l.name} <b>{fmt(Math.round(l.values[hover] as number))}</b>
              </span>
            )
          )}
          {marksOn(days[hover]).map((m) => (
            <small key={m.label}>{m.label}</small>
          ))}
        </div>
      )}
      {lines.length > 1 && (
        <p className="viz-legend">
          {lines.map((l) => (
            <span key={l.name}>
              <i className={`viz-key viz-key-${l.tone}`} /> {l.name}
            </span>
          ))}
        </p>
      )}
    </div>
  )
}
