import { isoDay, marksOf, passMailMissing } from '../format'
import { ListStart, Order } from '../types'
import { unmailedPaid } from '../ui'

/* The tag filters ("slicers") of each stage tab. Inside a group the picked tags add up (either one), between groups they narrow down (all). */
export type Slice = { id: string; label: string; test: (o: Order, now: number) => boolean }
export type SliceGroup = { id: string; label: string; slices: Slice[] }

const HOUR = 3600_000
const until = (iso: string | null | undefined, now: number) => (iso ? Date.parse(iso) - now : Infinity)

/* ---------- the SOP time limits ---------- */
export const gradingLate = (o: Order, now: number) => o.stage === 'in_review' && until(o.gradeDueAt, now) < 0
export const failMailMissing = (o: Order) => o.stage === 'rejected' && !o.resultMailAt && !marksOf(o, 'result_fail')
/* Graded, but the delegate has not been told. */
export const resultMailMissing = (o: Order) => (o.stage === 'awaiting_payment' ? passMailMissing(o) : failMailMissing(o))
export const resultMailLate = (o: Order, now: number) => resultMailMissing(o) && until(o.mailDueAt, now) < 0

/* ---------- the OD group ---------- */
export const odPeople = (o: Order) =>
  o.members ? o.members.filter((m) => m.paid).map((m) => ({ position: m.position, name: m.name })) : o.stage === 'paid' ? [{ position: 1, name: o.name }] : []
export const odJoined = (o: Order) => odPeople(o).filter((p) => (o.odGroup ?? []).some((x) => x.position === p.position)).length
const odComplete = (o: Order) => odJoined(o) === odPeople(o).length

const partlyPaid = (o: Order) => (o.members ?? []).some((m) => m.paid)
const vatWanted: Slice = { id: 'vat', label: 'VAT requested', test: (o) => !!o.vatRequested }
const discount: Slice = { id: 'discount', label: 'Applied for discount', test: (o) => !!o.discountApplied }

const SLICERS: Record<string, SliceGroup[]> = {
  in_review: [
    {
      id: 'deadline',
      label: 'Grading deadline',
      slices: [
        { id: 'late', label: 'Past deadline', test: gradingLate },
        { id: 'soon', label: 'Due in 12 hours', test: (o, now) => !gradingLate(o, now) && until(o.gradeDueAt, now) <= 12 * HOUR },
        { id: 'later', label: 'More than 12 hours left', test: (o, now) => until(o.gradeDueAt, now) > 12 * HOUR },
      ],
    },
    { id: 'form', label: 'Form', slices: [discount, vatWanted] },
  ],
  awaiting_payment: [
    {
      id: 'payment',
      label: 'Payment',
      slices: [
        { id: 'overdue', label: 'Overdue', test: (o) => !!o.overdue },
        { id: 'due_soon', label: 'Due in 48 hours', test: (o, now) => !o.overdue && until(o.dueAt, now) < 48 * HOUR },
        { id: 'partly', label: 'Partly paid', test: partlyPaid },
      ],
    },
    {
      id: 'mail',
      label: 'Pass mail',
      slices: [
        { id: 'unmailed', label: 'Not sent', test: passMailMissing },
        { id: 'mailed', label: 'Sent', test: (o) => !passMailMissing(o) },
      ],
    },
    { id: 'form', label: 'Form', slices: [discount, vatWanted] },
  ],
  paid: [
    {
      id: 'od',
      label: 'OD group',
      slices: [
        { id: 'out', label: 'Not joined yet', test: (o) => !odComplete(o) },
        { id: 'in', label: 'Joined', test: odComplete },
      ],
    },
    {
      id: 'mail',
      label: 'Confirmed mail',
      slices: [
        { id: 'unmailed', label: 'Not sent', test: (o) => unmailedPaid(o) > 0 },
        { id: 'mailed', label: 'Sent', test: (o) => unmailedPaid(o) === 0 },
      ],
    },
    {
      id: 'vat',
      label: 'VAT',
      slices: [
        { id: 'missing', label: 'Requested, not attached', test: (o) => !o.vatAttached && !!o.vatRequested },
        { id: 'attached', label: 'Attached', test: (o) => !!o.vatAttached },
        { id: 'none', label: 'No VAT', test: (o) => !o.vatAttached && !o.vatRequested },
      ],
    },
    {
      id: 'when',
      label: 'Paid',
      slices: [
        { id: 'today', label: 'Today', test: (o, now) => !!o.paidAt && isoDay(new Date(o.paidAt)) === isoDay(new Date(now)) },
        { id: 'late', label: 'After the deadline', test: (o) => !!o.latePaid },
      ],
    },
  ],
  rejected: [
    {
      id: 'mail',
      label: 'Fail mail',
      slices: [
        { id: 'unmailed', label: 'Not sent', test: failMailMissing },
        { id: 'mailed', label: 'Sent', test: (o) => !failMailMissing(o) },
      ],
    },
  ],
  cancelled: [
    {
      id: 'money',
      label: 'Payment',
      slices: [
        { id: 'paid', label: 'Had paid', test: (o) => !!o.paidAt || partlyPaid(o) },
        { id: 'unpaid', label: 'Never paid', test: (o) => !o.paidAt && !partlyPaid(o) },
      ],
    },
    { id: 'cases', label: 'Fees and refunds', slices: [{ id: 'open', label: 'Has an adjustment', test: (o) => (o.adjustments?.active ?? 0) > 0 }] },
  ],
}

/* Groups about data this server does not send are left out. */
export function slicersOf(stage: string, rows: Order[]): SliceGroup[] {
  const has = (key: 'gradeDueAt' | 'odGroup') => rows.some((o) => o[key] !== undefined)
  return (SLICERS[stage] ?? []).filter((g) => (g.id === 'deadline' ? has('gradeDueAt') : g.id === 'od' ? has('odGroup') : true))
}

/* Picked tags by stage, as "group:slice". */
export type Picked = Record<string, string[]>
export const startPicked = (start?: ListStart | null): Picked =>
  start?.awaiting ? { awaiting_payment: [`${start.awaiting === 'unmailed' ? 'mail' : 'payment'}:${start.awaiting}`] } : {}

export function passes(o: Order, groups: SliceGroup[], picked: string[], now: number, skipGroup = ''): boolean {
  return groups.every((g) => {
    if (g.id === skipGroup) return true
    const on = g.slices.filter((s) => picked.includes(`${g.id}:${s.id}`))
    return !on.length || on.some((s) => s.test(o, now))
  })
}
