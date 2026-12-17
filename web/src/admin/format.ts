import DOMPurify from 'dompurify'
import { FIELD_LABEL, PKG_NAMES } from './constants'
import { ApiError, NAME_KEY, errText } from './session'
import { Order, Split } from './types'

export const vnd = (n: number) => `${new Intl.NumberFormat('en-US').format(n)} VND`

export const when = (s: string | number | null | undefined) => (s == null || s === '' ? '' : typeof s === 'number' ? new Date(s).toISOString().replace('T', ' ').slice(0, 16) : s.replace('T', ' ').slice(0, 16))

/* ---------- orders ---------- */
/* Readable name for an upload kind: id_front, id_back_2, portrait_3 ... Members 2 and 3 carry a _2 or _3 suffix. */
export function fileKindLabel(kind: string): string {
  const m = /^(id_front|id_back|portrait|hr_approval)(?:_([23]))?$/.exec(kind)
  if (!m) return kind.replace(/_/g, ' ')
  const base = m[1] === 'id_front' ? 'ID card, front' : m[1] === 'id_back' ? 'ID card, back' : m[1] === 'hr_approval' ? 'HR Approval letter' : 'Portrait'
  return m[2] ? `${base} (member ${m[2]})` : base
}

export const labelOf = (k: string) => FIELD_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')

export const money = (n: number, cur: string) => `${new Intl.NumberFormat('en-US').format(n)} ${cur}`

/* What can be added to an order depends on its type: an international order has a passport and a Newbie letter, a Vietnam order has the two sides of the ID card, and only a group order has files for members 2 and 3. */
export function uploadKinds(international: boolean, members: number): [string, string][] {
  if (international) {
    return [['id_front', 'Identity card'], ['passport', 'Passport'], ['portrait', 'Portrait'], ['newbie_letter', 'Newbie letter'], ['hr_approval', 'HR Approval letter']]
  }
  const out: [string, string][] = [['id_front', 'ID card, front'], ['id_back', 'ID card, back'], ['portrait', 'Portrait'], ['hr_approval', 'HR Approval letter']]
  for (let n = 2; n <= Math.min(3, members + 1); n++) out.push([`id_front_${n}`, `ID card, front (member ${n})`], [`id_back_${n}`, `ID card, back (member ${n})`], [`portrait_${n}`, `Portrait (member ${n})`], [`hr_approval_${n}`, `HR Approval letter (member ${n})`])
  return out
}

export const fileSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

export const pkgName = (id?: string | null): string => (id ? PKG_NAMES[id] ?? id : '')

export function mailCount(o: Order): number {
  return o.paymentMail?.count ?? o.paymentMailCount ?? 0
}

export const dayOf = (v: string | number | null | undefined) => (v == null || v === '' ? '' : when(v).slice(0, 10))

/* Untrusted mail HTML goes through DOMPurify and is inserted as a DOM fragment (no innerHTML write). */
export const fillHtml = (el: HTMLElement, h: string) => {
  const frag = DOMPurify.sanitize(h, { ADD_ATTR: ['style', 'target'], RETURN_DOM_FRAGMENT: true })
  if (frag) el.replaceChildren(frag)
}

/* An image chosen in the editor is shrunk and re-encoded in the browser, then embedded in the mail itself. */
export function shrinkImage(file: File, maxWidth = 560): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, maxWidth / img.width)
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.width * k))
      c.height = Math.max(1, Math.round(img.height * k))
      const g = c.getContext('2d')
      if (!g) { URL.revokeObjectURL(url); reject(new Error('canvas')); return }
      g.fillStyle = '#fff'
      g.fillRect(0, 0, c.width, c.height)
      g.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url)
      resolve(c.toDataURL('image/jpeg', 0.82))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')) }
    img.src = url
  })
}

export const readBy = () => {
  try {
    return sessionStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

export const saveBy = (n: string) => {
  try {
    sessionStorage.setItem(NAME_KEY, n)
  } catch {
    /* ignore */
  }
}

export const adjError = (x: unknown) => {
  if (x instanceof ApiError && x.status === 409) {
    const m: Record<string, string> = {
      already_cancelled: 'This registration already has an active cancellation. Void it first if it was a mistake.',
      adjustment_voided: 'This case is voided and cannot be changed.',
    }
    return m[x.code] ?? x.message
  }
  return errText(x)
}

export const fmtWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

/* 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I). Shown once to the owner, who hands it over. */
export function makePassword(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const a = new Uint32Array(16)
  crypto.getRandomValues(a)
  return Array.from(a, (n) => chars[n % chars.length]).join('')
}

export const sum2 = (s: Split) => s.vn + s.other

export const isoDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
