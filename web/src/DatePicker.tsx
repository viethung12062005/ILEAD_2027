import { useEffect, useMemo, useRef, useState } from 'react'

/* A date field that replaces <input type="date">: the browser's own calendar cannot be styled, so this one is drawn here.
   The value is an ISO date string (YYYY-MM-DD) or '', exactly what the native input produced, so the forms and the API stay as they were. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`
const todayIso = () => { const t = new Date(); return iso(t.getFullYear(), t.getMonth(), t.getDate()) }
const parse = (s: string): { y: number; m: number; d: number } | null => {
  const x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  return x ? { y: +x[1], m: +x[2] - 1, d: +x[3] } : null
}
const show = (s: string) => { const p = parse(s); return p ? `${pad(p.d)} ${MONTHS[p.m].slice(0, 3)} ${p.y}` : '' }

export function DatePicker({ id, value, onChange, min, max, invalid, describedBy, label }: {
  id?: string
  value: string
  onChange: (v: string) => void
  min?: string
  max?: string
  invalid?: boolean
  describedBy?: string
  label: string
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const today = todayIso()
  const lo = min || '1920-01-01'
  const hi = max || `${new Date().getFullYear() + 5}-12-31`
  const start = useMemo(() => {
    const own = parse(value)
    if (own) return own
    const guess = parse(today > hi ? hi : today < lo ? lo : today)!
    return guess
  }, [value, today, lo, hi])
  const [view, setView] = useState({ y: start.y, m: start.m })

  useEffect(() => { if (open) setView({ y: start.y, m: start.m }) }, [open, start.y, start.m])
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  const yLo = parse(lo)!.y
  const yHi = parse(hi)!.y
  const years: number[] = []
  for (let y = yHi; y >= yLo; y--) years.push(y)

  const first = (new Date(view.y, view.m, 1).getDay() + 6) % 7
  const days = new Date(view.y, view.m + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  const inRange = (d: number) => { const s = iso(view.y, view.m, d); return s >= lo && s <= hi }
  const step = (by: number) => {
    const t = new Date(view.y, view.m + by, 1)
    if (t.getFullYear() < yLo || t.getFullYear() > yHi) return
    setView({ y: t.getFullYear(), m: t.getMonth() })
  }
  const pickDay = (d: number) => { onChange(iso(view.y, view.m, d)); setOpen(false) }

  return (
    <div className="datepick" ref={box}>
      <button
        type="button"
        id={id}
        className={`date-btn${value ? '' : ' empty'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{value ? show(value) : 'Select a date'}</span>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
      </button>
      {open && (
        <div className="date-pop" role="dialog" aria-label={`Choose ${label}`}>
          <div className="date-head">
            <button type="button" className="date-step" aria-label="Previous month" onClick={() => step(-1)}>‹</button>
            <select aria-label="Month" value={view.m} onChange={(e) => setView({ ...view, m: +e.target.value })}>
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
            <select aria-label="Year" value={view.y} onChange={(e) => setView({ ...view, y: +e.target.value })}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" className="date-step" aria-label="Next month" onClick={() => step(1)}>›</button>
          </div>
          <div className="date-grid" role="grid">
            {WEEK.map((w) => <span key={w} className="date-dow">{w}</span>)}
            {cells.map((d, i) => d === null ? <span key={`b${i}`} /> : (
              <button
                key={d}
                type="button"
                className={`date-day${iso(view.y, view.m, d) === value ? ' on' : ''}${iso(view.y, view.m, d) === today ? ' today' : ''}`}
                disabled={!inRange(d)}
                aria-pressed={iso(view.y, view.m, d) === value}
                onClick={() => pickDay(d)}
              >{d}</button>
            ))}
          </div>
          <div className="date-foot">
            <button type="button" onClick={() => { onChange(''); setOpen(false) }}>Clear</button>
            {today >= lo && today <= hi && <button type="button" onClick={() => { onChange(today); setOpen(false) }}>Today</button>}
          </div>
        </div>
      )}
    </div>
  )
}
