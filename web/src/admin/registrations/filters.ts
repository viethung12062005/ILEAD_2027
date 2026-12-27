import { isoDay, passMailMissing } from '../format'
import { AwaitingFilter, Order } from '../types'

/* The list filters that apply to every stage tab. Dates are Vietnam calendar days, both ends included. */
export type DateFilter = { preset: '' | 'today' | '7' | '30' | 'custom'; from: string; to: string }
export const NO_DATE: DateFilter = { preset: '', from: '', to: '' }

const DAY = 86400_000
export function dateRange(d: DateFilter, now: number): { from: string; to: string } {
  if (d.preset === 'custom') return { from: d.from, to: d.to }
  if (!d.preset) return { from: '', to: '' }
  const days = d.preset === 'today' ? 1 : Number(d.preset)
  return { from: isoDay(new Date(now - (days - 1) * DAY)), to: isoDay(new Date(now)) }
}

/* Delegates of the international form carry no LC / OE answer; they are one choice of their own. */
const INTL = '__intl'
const isIntl = (o: Order) => o.packageId === 'idg'

export function lcOptions(rows: Order[]): [string, string][] {
  const found = [...new Set(rows.flatMap((o) => o.entities ?? []))].sort((a, b) => a.localeCompare(b))
  const out: [string, string][] = found.map((e) => [e, e])
  if (rows.some(isIntl)) out.push([INTL, 'International'])
  return out
}

export type Filters = { q: string; pkg: string; lc: string; from: string; to: string }

export function matches(o: Order, f: Filters): boolean {
  const t = f.q.trim().toLowerCase()
  if (t && !`${o.code} ${o.name} ${o.email} ${o.nation ?? ''} ${o.transferContent}`.toLowerCase().includes(t)) return false
  if (f.pkg && o.packageId !== f.pkg) return false
  if (f.lc && !(f.lc === INTL ? isIntl(o) : (o.entities ?? []).includes(f.lc))) return false
  if (f.from || f.to) {
    const day = isoDay(new Date(o.createdAt))
    if ((f.from && day < f.from) || (f.to && day > f.to)) return false
  }
  return true
}

/* The narrower views of "Awaiting payment", the same rules as the cards of the dashboard. */
export function matchesAwaiting(o: Order, only: AwaitingFilter, now: number): boolean {
  if (only === 'overdue') return !!o.overdue
  if (only === 'due_soon') return !o.overdue && !!o.dueAt && Date.parse(o.dueAt) - now < 2 * DAY
  return only !== 'unmailed' || passMailMissing(o)
}

export function stageCounts(rows: Order[]): Record<string, number> {
  const n: Record<string, number> = {}
  for (const o of rows) {
    n[o.stage] = (n[o.stage] ?? 0) + 1
    if (o.stage === 'awaiting_payment' && o.overdue) n.overdue = (n.overdue ?? 0) + 1
  }
  return n
}
