import { useEffect, useState, useSyncExternalStore } from 'react'
import { apiJson } from './api'

/* The shop's data: the visitor's session (only the shop uses one), the basket and the orders made on this device. */

/** The shop is closed until the items, photos and prices are final: set VITE_STORE_OPEN=true at build time to open it. */
export const STORE_OPEN = import.meta.env.VITE_STORE_OPEN === 'true'

export type Product = { id: string; name: string; price: number; type: string; image: string | null; blurb?: string; tag?: string; sizes?: string[]; sizeExtra?: Record<string, number> }
/** VND added to one piece in this size. The server adds the same when it prices the order. */
export const extraOf = (p: Product | undefined, size?: string) => p?.sizeExtra?.[size ?? ''] ?? 0
export type Line = { id: string; size?: string; sizes?: string[]; qty: number }
/** A set of products sold together at one price. The shop shows none until an admin turns one on. */
export type Combo = { id: string; name: string; blurb: string; image: string | null; price: number; listPrice: number; slots: number | null; left: number | null; items: { id: string; name: string; type: string; qty: number }[] }
export type Voucher = { code: string; campaignId: string; expiresAt: number; used: boolean; usedOrder: string | null; expired: boolean }
export type Campaign = {
  id: string; name: string; startsAt: number; endsAt: number; kind: 'amount' | 'percent'; value: number; maxDiscount: number | null
  minAmount: number; productIds: string[] | null; voucherValidUntil: number; total: number; remaining: number; myVoucher: Voucher | null
}
export type Campaigns = { serverTime: number; current: Campaign | null; next: Campaign | null; myVoucher: (Voucher & { campaign: Campaign }) | null }
export type Bank = { bankId: string | null; accountNo: string | null; accountName: string | null; memo: string; vietQrPayload: string | null }
type OrderFacts = { code: string; amount: number; subtotal: number; discount: number; status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELLED'; stage?: Stage; hasProof?: boolean }
export type Stage = 'awaiting' | 'proof' | 'paid' | 'completed' | 'cancelled'
export type Placed = OrderFacts & { token: string; bank: Bank; items: { name: string; size?: string; detail?: string; qty: number; price: number }[] }

export const vnd = (n: number) => `${new Intl.NumberFormat('en-US').format(n)} VND`
const inVietnam = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', ...o })
export const clock = (t: number) => inVietnam({ hour: '2-digit', minute: '2-digit' }).format(t)
export const dayClock = (t: number) => `${clock(t)}, ${inVietnam({ weekday: 'short', day: 'numeric', month: 'short' }).format(t)}`

/* One value kept on this device and shared by every open tab. Storage can be blocked: the value then lives for the visit only. */
function kept<T>(key: string, empty: T) {
  const read = (): T => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : empty
    } catch {
      return empty
    }
  }
  let value = read()
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((l) => l())
  window.addEventListener('storage', (e) => {
    if (e.key !== key && e.key !== null) return
    value = read()
    tell()
  })
  return {
    get: () => value,
    set(next: T) {
      value = next
      try {
        if (next === empty) localStorage.removeItem(key)
        else localStorage.setItem(key, JSON.stringify(next))
      } catch {
        /* storage blocked */
      }
      tell()
    },
    use: () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => value),
  }
}

const NO_LINES: Line[] = [], NO_ORDERS: Placed[] = []
export const session = kept<{ token: string; email: string } | null>('ilead27.shop.session', null)
export const basket = kept<Line[]>('ilead27.shop.basket', NO_LINES)
/** Orders placed on this device, the newest first. */
export const placed = kept<Placed[]>('ilead27.shop.orders', NO_ORDERS)
export const keepOrder = (o: Placed) => placed.set([o, ...placed.get()].slice(0, 10))
export const updateOrder = (code: string, to: Partial<Placed>) => placed.set(placed.get().map((o) => (o.code === code ? { ...o, ...to } : o)))
export const forgetOrder = (code: string) => { const left = placed.get().filter((o) => o.code !== code); placed.set(left.length ? left : NO_ORDERS) }

export const clearBasket = () => basket.set(NO_LINES)
const same = (a: Line, b: Line) => a.id === b.id && a.size === b.size && (a.sizes ?? []).join() === (b.sizes ?? []).join()
/** Sets how many of one item are in the basket; 0 takes it out. The server accepts up to 20 of one item. */
export function put(line: Line, qty: number) {
  const now = basket.get(), n = Math.min(20, Math.max(0, qty))
  if (!n) return basket.set(now.filter((l) => !same(l, line)))
  basket.set(now.some((l) => same(l, line)) ? now.map((l) => (same(l, line) ? { ...l, qty: n } : l)) : [...now, { ...line, qty: n }])
}
/** A combo is ordered once: a second one with other sizes replaces the first. */
export const isCombo = (id: string) => id.startsWith('combo_')
export const inBasket = (line: Line) => basket.get().find((l) => same(l, line))?.qty ?? 0

/* ---------- sign-in by a link in an e-mail ---------- */
/** The link opens the site with #verify=<key>. The key is taken out of the address at once, so it is not kept in the history. */
const linkKey = (() => {
  const m = /^#verify=([0-9a-f]{64})$/i.exec(location.hash)
  if (!m || !STORE_OPEN) return ''
  history.replaceState(null, '', location.pathname + location.search)
  return m[1]
})()
export const cameFromLink = linkKey !== ''
let verifying: Promise<void> | null = null
/** Runs once, however often it is called: the key works one time. */
export const finishSignIn = () =>
  (verifying ??= linkKey
    ? apiJson<{ session: string; email: string }>('POST', '/api/auth/verify', { token: linkKey }).then((r) => session.set({ token: r.session, email: r.email }))
    : Promise.resolve())
export const askForLink = (email: string) => apiJson('POST', '/api/auth/request', { email })
export const mine = (): Record<string, string> => {
  const s = session.get()
  return s ? { Authorization: `Bearer ${s.token}` } : {}
}
export function signOut() {
  void apiJson('POST', '/api/auth/logout', {}, mine()).catch(() => {})
  session.set(null)
}

/* ---------- time ---------- */
/** The time of the server, so a countdown is right on a device whose clock is wrong. */
let ahead = 0
export const serverSaid = (t: number) => { ahead = t - Date.now() }
export const serverNow = () => Date.now() + ahead
export function useSecond(on: boolean) {
  const [t, set] = useState(serverNow)
  useEffect(() => {
    set(serverNow())
    if (!on) return
    const i = window.setInterval(() => set(serverNow()), 1000)
    return () => window.clearInterval(i)
  }, [on])
  return t
}

/* ---------- money ---------- */
export type Rule = Pick<Campaign, 'kind' | 'value' | 'maxDiscount' | 'minAmount' | 'productIds'>
export const worth = (r: Rule) => (r.kind === 'amount' ? `${vnd(r.value)} off` : `${r.value}% off${r.maxDiscount ? `, up to ${vnd(r.maxDiscount)}` : ''}`)
/** A preview of what the server will take off, with the same rounding (backend/src/merch-vouchers.js). The order shows the server's figures. */
export function preview(r: Rule, lines: { id: string; price: number; qty: number }[]): { off: number; why?: string } {
  const part = lines.filter((l) => !r.productIds || r.productIds.includes(l.id)).reduce((n, l) => n + l.price * l.qty, 0)
  const all = lines.reduce((n, l) => n + l.price * l.qty, 0)
  if (!part) return { off: 0, why: 'Your voucher does not cover these items.' }
  if (part < r.minAmount) return { off: 0, why: `Your voucher works from ${vnd(r.minAmount)}.` }
  const raw = r.kind === 'percent' ? Math.min(Math.round((part * r.value) / 100), r.maxDiscount ?? Infinity) : r.value
  const off = Math.min(raw, part)
  return off >= all ? { off: 0, why: 'Your voucher is worth more than this order. Add an item to use it.' } : { off }
}
