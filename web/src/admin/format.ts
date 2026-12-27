import DOMPurify from 'dompurify'
import { FIELD_LABEL, PKG_NAMES, VALUE_LABEL } from './constants'
import { ApiError, NAME_KEY, errText } from './session'
import { MailKind, MailMark, Order, Split } from './types'

export const vnd = (n: number) => `${new Intl.NumberFormat('en-US').format(n)} VND`

export const when = (s: string | number | null | undefined) => {
  if (s == null || s === '') return ''
  const date = new Date(s)
  if (Number.isNaN(date.getTime())) return String(s)
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
}

/* ---------- orders ---------- */
/* Readable name for an upload kind: id_front, id_back_2, portrait_3 ... Members 2 and 3 carry a _2 or _3 suffix. */
export function fileKindLabel(kind: string): string {
  const m = /^(id_front|id_back|portrait|hr_approval)(?:_([23]))?$/.exec(kind)
  if (!m) return kind === 'passport' ? 'Passport' : kind === 'newbie_letter' ? 'HR Approval letter' : kind.replace(/_/g, ' ')
  const base = m[1] === 'id_front' ? 'ID card, front' : m[1] === 'id_back' ? 'ID card, back' : m[1] === 'hr_approval' ? 'HR Approval letter' : 'Portrait'
  return m[2] ? `${base} (member ${m[2]})` : base
}

export const labelOf = (k: string) => FIELD_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')

/* A stored answer as an admin reads it: codes become words and timestamps are shown in Vietnam time. */
export const answerText = (key: string, value: unknown): string => {
  if (Array.isArray(value)) return value.join(', ')
  const s = String(value)
  if (key.endsWith('_at') && !Number.isNaN(Date.parse(s))) return when(s)
  return VALUE_LABEL[key]?.[s] ?? s
}

export const money = (n: number, cur: string) => `${new Intl.NumberFormat('en-US').format(n)} ${cur}`

/* What can be added to an order depends on its type: an international order has a passport, a Vietnam order has the two sides of the ID card, and only a group order has files for members 2 and 3. */
export function uploadKinds(international: boolean, members: number): [string, string][] {
  if (international) {
    return [['id_front', 'Identity card'], ['passport', 'Passport'], ['portrait', 'Portrait'], ['hr_approval', 'HR Approval letter']]
  }
  const out: [string, string][] = [['id_front', 'ID card, front'], ['id_back', 'ID card, back'], ['portrait', 'Portrait'], ['hr_approval', 'HR Approval letter']]
  for (let n = 2; n <= Math.min(3, members + 1); n++) out.push([`id_front_${n}`, `ID card, front (member ${n})`], [`id_back_${n}`, `ID card, back (member ${n})`], [`portrait_${n}`, `Portrait (member ${n})`], [`hr_approval_${n}`, `HR Approval letter (member ${n})`])
  return out
}

export const fileSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/* The catalogue lists each package once; its "-south" price variant has the same name. */
export const pkgName = (id?: string | null): string => {
  if (!id) return ''
  if (PKG_NAMES[id]) return PKG_NAMES[id]
  const base = PKG_NAMES[id.replace(/-south$/, '')]
  return base ? `${base} (other regions)` : id
}

/* Marks of one mail kind: the registration's own (position 0) or one member's. */
export function marksOf(o: Order, kind: MailKind, position = 0): MailMark | undefined {
  return (o.mailMarks ?? []).find((m) => m.kind === kind && m.position === position)
}

export function mailCount(o: Order): number {
  return o.paymentMail?.count ?? o.paymentMailCount ?? 0
}

/* Someone of this registration has no "you passed" mail yet, neither from the system nor marked as sent by hand. */
export function passMailMissing(o: Order): boolean {
  if (o.members) return o.members.some((m) => !m.paymentMailAt && !marksOf(o, 'result_pass', m.position))
  return mailCount(o) === 0 && !marksOf(o, 'result_pass')
}

export const dayOf = (v: string | number | null | undefined) => (v == null || v === '' ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(v)))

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

export const fmtWhen = (iso: string | null) => (iso ? when(iso) : 'Never')

/* 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I). Shown once to the owner, who hands it over. */
export function makePassword(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const a = new Uint32Array(16)
  crypto.getRandomValues(a)
  return Array.from(a, (n) => chars[n % chars.length]).join('')
}

export const sum2 = (s: Split) => s.vn + s.other

export const isoDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
