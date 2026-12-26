import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Me, api, can, errText } from './session'
import { vnd, when } from './format'
import { CopyButton, Field, Modal, Status } from './ui'

/* Merchandise: orders from the shop (each transfer is confirmed by hand) and the voucher campaigns of a live stream. */

type MerchOrder = {
  code: string; name: string; email: string; phone: string; items: { id: string; name: string; size?: string; qty: number; price: number }[]
  subtotal: number; discount: number; amount: number; voucherCode: string | null; status: 'PENDING' | 'PAID' | 'EXPIRED'; cancelled: boolean
  transferContent: string; createdAt: number; expiresAt: number; paidAt: number | null; confirmedBy: string | null; paidReference: string | null; paidNote: string | null
}
type Campaign = {
  id: string; name: string; code: string; startsAt: number; endsAt: number; kind: 'amount' | 'percent'; value: number; maxDiscount: number | null; minAmount: number
  productIds: string[] | null; total: number; used: number; remaining: number; state: 'draft' | 'open' | 'stopped'; createdBy: string; createdAt: number; updatedAt: number
  log: { id: string | number; action: string; actor: string; detail: string | Record<string, unknown> | null; at: number }[]
}
type Product = { id: string; name: string; price: number }
type Say = (kind: 'error' | 'ok', text: string) => void

const stateOf = (o: MerchOrder): [string, string] =>
  o.status === 'PAID' ? ['Paid', 'adm-chip-ok'] : o.status === 'PENDING' ? ['Waiting for transfer', 'adm-chip-warn'] : o.cancelled ? ['Cancelled', 'adm-chip-off'] : ['Ran out', 'adm-chip-off']
/* The inputs always speak Vietnam time, wherever the admin sits. */
const toInput = (t: number) => new Date(t + 7 * 3600_000).toISOString().slice(0, 16)
const fromInput = (s: string) => Date.parse(`${s}:00+07:00`)
const num = (s: string) => Number(s.replace(/[^\d]/g, ''))

export function MerchTab({ me }: { me: Me }) {
  const orders = can(me, 'orders.manage'), vouchers = can(me, 'vouchers.manage')
  const [tab, setTab] = useState<'orders' | 'vouchers'>(orders ? 'orders' : 'vouchers'), [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const say = useCallback<Say>((kind, text) => setMsg({ kind, text }), [])
  return (
    <>
      <nav className="adm-tabs" aria-label="Merchandise">
        {orders && <button type="button" className="adm-tab" aria-current={tab === 'orders' ? 'page' : undefined} onClick={() => { setTab('orders'); setMsg(null) }}>Orders</button>}
        {vouchers && <button type="button" className="adm-tab" aria-current={tab === 'vouchers' ? 'page' : undefined} onClick={() => { setTab('vouchers'); setMsg(null) }}>Vouchers</button>}
      </nav>
      {msg && <Status kind={msg.kind}>{msg.text}</Status>}
      {tab === 'orders' && orders ? <MerchOrders pay={can(me, 'payments.manage')} say={say} /> : vouchers ? <Vouchers say={say} /> : null}
    </>
  )
}

/* ---------- orders ---------- */
const FILTERS = { waiting: 'Waiting for transfer', paid: 'Paid', out: 'Ran out or cancelled', all: 'All' } as const
function MerchOrders({ pay, say }: { pay: boolean; say: Say }) {
  const [orders, setOrders] = useState<MerchOrder[] | null>(null), [show, setShow] = useState<keyof typeof FILTERS>('waiting'), [q, setQ] = useState(''), [open, setOpen] = useState('')
  const load = useCallback(async () => {
    try {
      setOrders((await api<{ orders: MerchOrder[] }>('GET', '/api/admin/merch-orders')).orders)
    } catch (x) {
      say('error', errText(x))
    }
  }, [say])
  useEffect(() => { void load() }, [load])
  const all = useMemo(() => orders ?? [], [orders])
  const list = useMemo(() => {
    const words = q.trim().toLowerCase()
    /* A search looks in every status: a late transfer often belongs to an order that ran out. */
    if (words) return all.filter((o) => [o.code, o.transferContent, o.name, o.email, o.phone, o.voucherCode ?? '', String(o.amount)].some((v) => v.toLowerCase().includes(words)))
    return all.filter((o) => show === 'all' || (show === 'waiting' ? o.status === 'PENDING' : show === 'paid' ? o.status === 'PAID' : o.status === 'EXPIRED'))
  }, [all, q, show])
  /* What to buy: pieces per item and size in paid orders. */
  const pieces = useMemo(() => {
    const m = new Map<string, number>()
    for (const o of all) if (o.status === 'PAID') for (const l of o.items) { const k = l.name + (l.size ? `, ${l.size}` : ''); m.set(k, (m.get(k) ?? 0) + l.qty) }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]))
  }, [all])
  const paid = all.filter((o) => o.status === 'PAID'), chosen = all.find((o) => o.code === open)
  if (!orders) return <p className="adm-help">Loading</p>
  return (
    <>
      <p className="adm-sub">{paid.length} paid, {vnd(paid.reduce((n, o) => n + o.amount, 0))}. {all.filter((o) => o.status === 'PENDING').length} waiting for a transfer.</p>
      <div className="adm-toolbar">
        <Field id="mo-q" label="Search"><input id="mo-q" type="search" style={{ width: 'min(320px, 86vw)' }} placeholder="Order code, name, e-mail or amount" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <Field id="mo-s" label="Status"><select id="mo-s" value={show} disabled={!!q.trim()} onChange={(e) => setShow(e.target.value as keyof typeof FILTERS)}>{Object.entries(FILTERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <button type="button" className="adm-btn" style={{ alignSelf: 'end' }} onClick={() => void load()}>Refresh</button>
      </div>
      <div className="adm-scroll">
        <table className="adm-table">
          <thead><tr><th>Order</th><th>Buyer</th><th>Items</th><th className="adm-num">Amount</th><th>Status</th><th><span className="adm-vh">Actions</span></th></tr></thead>
          <tbody>
            {list.map((o) => {
              const [label, tone] = stateOf(o)
              return (
                <tr key={o.code}>
                  <td><strong>{o.code}</strong><br /><span className="adm-help">{when(o.createdAt)}</span></td>
                  <td>{o.name}<br /><span className="adm-help">{o.email}</span></td>
                  <td>{o.items.map((l) => `${l.qty} × ${l.name}${l.size ? `, ${l.size}` : ''}`).join('; ')}</td>
                  <td className="adm-num">{vnd(o.amount)}</td>
                  <td><span className={`adm-chip ${tone}`}>{label}</span></td>
                  <td className="adm-row-actions"><button type="button" className="adm-btn adm-small" onClick={() => setOpen(o.code)} aria-label={`Open order ${o.code}`}>Open</button></td>
                </tr>
              )
            })}
            {!list.length && <tr><td colSpan={6} className="adm-empty">{q ? 'No order matches this search.' : all.length ? 'No order with this status.' : 'No orders yet. They appear here as soon as the shop is open.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {pieces.length > 0 && (
        <details className="adm-block"><summary>Pieces in paid orders</summary>
          <table className="adm-table adm-table-narrow"><thead><tr><th>Item</th><th className="adm-num">Pieces</th></tr></thead><tbody>{pieces.map(([k, n]) => <tr key={k}><td>{k}</td><td className="adm-num">{n}</td></tr>)}</tbody></table>
        </details>
      )}
      {chosen && <OrderDialog o={chosen} pay={pay} onClose={() => setOpen('')} onDone={(text) => { setOpen(''); say('ok', text); void load() }} />}
    </>
  )
}

function OrderDialog({ o, pay, onClose, onDone }: { o: MerchOrder; pay: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const [reference, setReference] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const waiting = o.status === 'PENDING', late = o.status === 'EXPIRED' && !o.cancelled
  const act = async (what: 'confirm' | 'cancel') => {
    if (what === 'cancel' && !window.confirm(`Cancel order ${o.code}? This cannot be undone.${o.voucherCode ? ' The buyer can use the voucher again.' : ''}`)) return
    setBusy(true)
    setError('')
    try {
      await api('POST', `/api/admin/merch-orders/${o.code}/${what}`, { ...(what === 'confirm' && reference.trim() ? { reference: reference.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(what === 'confirm' ? `Order ${o.code} is paid.` : `Order ${o.code} is cancelled.`)
    } catch (x) {
      setError(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={`Order ${o.code}`} onClose={onClose} wide>
      <p className="adm-sub"><span className={`adm-chip ${stateOf(o)[1]}`}>{stateOf(o)[0]}</span>{waiting && ` until ${when(o.expiresAt)}`}{o.paidAt ? ` ${when(o.paidAt)}, confirmed by ${o.confirmedBy ?? 'unknown'}` : ''}</p>
      <dl className="adm-dl">
        <dt>Buyer</dt><dd>{o.name}, {o.email}{o.phone && `, ${o.phone}`}</dd>
        <dt>Transfer content</dt><dd><strong>{o.transferContent}</strong> <CopyButton text={o.transferContent} label="transfer content" /></dd>
        <dt>Items</dt><dd>{o.items.map((l, i) => <div key={i}>{l.qty} × {l.name}{l.size && `, ${l.size}`} = {vnd(l.qty * l.price)}</div>)}</dd>
        {o.discount > 0 && <><dt>Voucher {o.voucherCode}</dt><dd>−{vnd(o.discount)}</dd></>}
        <dt>Amount</dt><dd><strong>{vnd(o.amount)}</strong></dd>
        {o.paidReference && <><dt>Bank reference</dt><dd>{o.paidReference}</dd></>}
        {o.paidNote && <><dt>Note</dt><dd>{o.paidNote}</dd></>}
      </dl>
      {(waiting || late) && (
        <>
          {late && <p className="adm-help">The time for the transfer has passed. If the money did arrive, you can still confirm it.</p>}
          {pay && <div className="adm-form-grid">
            <Field id="mo-r" label="Bank reference, optional"><input id="mo-r" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
            <Field id="mo-n" label="Note, optional"><input id="mo-n" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>}
          {error && <Status kind="error">{error}</Status>}
          <div className="adm-actions">
            {pay ? <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => act('confirm')}>{vnd(o.amount)} arrived, confirm</button> : <p className="adm-help">Only OC F&amp;L and Admins confirm payments.</p>}
            {waiting && <button type="button" className="adm-btn" disabled={busy} onClick={() => act('cancel')}>Cancel this order</button>}
          </div>
        </>
      )}
    </Modal>
  )
}

/* ---------- voucher campaigns: one shared code with a fixed quantity, read out in a live stream ---------- */
const worth = (r: Pick<Campaign, 'kind' | 'value' | 'maxDiscount'>) => (r.kind === 'amount' ? `${vnd(r.value)} off` : `${r.value}% off${r.maxDiscount ? `, up to ${vnd(r.maxDiscount)}` : ''}`)

function Vouchers({ say }: { say: Say }) {
  const [list, setList] = useState<Campaign[] | null>(null), [products, setProducts] = useState<Product[]>([]), [edit, setEdit] = useState<Campaign | 'new' | null>(null)
  const load = useCallback(async () => {
    try {
      setList((await api<{ campaigns: Campaign[] }>('GET', '/api/admin/merch-campaigns')).campaigns)
    } catch (x) {
      say('error', errText(x))
    }
  }, [say])
  const live = !!list?.some((c) => c.state === 'open')
  useEffect(() => { void load(); api<{ products: Product[] }>('GET', '/api/merch/catalog').then((r) => setProducts(r.products)).catch(() => {}) }, [load])
  /* Only while a campaign is open and this page is in view: one small request every 10 seconds. */
  useEffect(() => {
    if (!live) return
    const look = () => { if (document.visibilityState === 'visible') void load() }
    const i = window.setInterval(look, 10_000)
    document.addEventListener('visibilitychange', look)
    return () => { window.clearInterval(i); document.removeEventListener('visibilitychange', look) }
  }, [live, load])
  const done = (text: string) => { setEdit(null); say('ok', text); void load() }
  if (!list) return <p className="adm-help">Loading</p>
  return (
    <>
      <p className="adm-sub">One campaign is one code with a fixed quantity, for example read out in a live stream. Anyone can use it while quantity is left. A place is taken when an order is made and given back if the order runs out, is cancelled or rejected.</p>
      <div className="adm-actions"><button type="button" className="adm-btn adm-primary" onClick={() => setEdit('new')}>New campaign</button></div>
      <div className="adm-vouchers">
        {list.map((c) => <CampaignCard key={c.id} c={c} say={say} reload={load} onEdit={() => setEdit(c)} />)}
        {!list.length && <p className="adm-empty">No campaigns yet. Prepare one as a draft, then launch it when the stream reaches it.</p>}
      </div>
      {edit && <CampaignForm c={edit === 'new' ? null : edit} products={products} onClose={() => setEdit(null)} onDone={done} />}
    </>
  )
}

function CampaignCard({ c, say, reload, onEdit }: { c: Campaign; say: Say; reload: () => Promise<void>; onEdit: () => void }) {
  const [busy, setBusy] = useState(false), [more, setMore] = useState(''), [mins, setMins] = useState('60'), [until, setUntil] = useState(toInput(c.endsAt)), [log, setLog] = useState(false)
  const t = Date.now(), [label, tone] = c.state === 'draft' ? ['Draft', ''] : c.state === 'stopped' ? ['Stopped', 'adm-chip-off'] : t < c.startsAt ? ['Scheduled', 'adm-chip-warn'] : t >= c.endsAt ? ['Ended', 'adm-chip-off'] : c.remaining ? ['Live', 'adm-chip-ok'] : ['Sold out', 'adm-chip-ok']
  const post = async (path: string, body: object, ok: string, ask?: string) => {
    if (ask && !window.confirm(ask)) return
    setBusy(true)
    try {
      await api('POST', `/api/admin/merch-campaigns/${c.id}/${path}`, body)
      say('ok', ok)
    } catch (x) {
      say('error', errText(x))
    }
    setBusy(false)
    void reload()
  }
  const grow = (n: number) => post('total', { total: c.total + n }, `${c.code}: ${c.total + n} in total.`)
  const pct = c.total ? Math.min(100, Math.round((c.used / c.total) * 100)) : 0
  return (
    <article className="adm-vcard">
      <header>
        <div><strong>{c.name}</strong> <span className={`adm-chip ${tone}`}>{label}</span></div>
        <div className="adm-vcode"><code>{c.code}</code> <CopyButton text={c.code} label="voucher code" /></div>
      </header>
      <p className="adm-help">{worth(c)}{c.minAmount ? `, from ${vnd(c.minAmount)}` : ''}{c.productIds ? `, ${c.productIds.length} item(s) only` : ', every item'}. {when(c.startsAt)} to {when(c.endsAt)}.</p>
      <div className="adm-vbar" role="img" aria-label={`${c.used} of ${c.total} used, ${c.remaining} left`}><span style={{ width: `${pct}%` }} /></div>
      <p className="adm-vcount"><strong>{c.remaining}</strong> left <span className="adm-help">({c.used} used of {c.total})</span></p>
      <div className="adm-actions adm-vactions">
        {c.state === 'draft' && <>
          <button type="button" className="adm-btn" onClick={onEdit}>Edit</button>
          <label className="adm-inline">Launch for <select value={mins} onChange={(e) => setMins(e.target.value)}><option value="30">30 min</option><option value="60">1 hour</option><option value="120">2 hours</option><option value="240">4 hours</option><option value="1440">24 hours</option></select></label>
          <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => post('open', { durationMinutes: Number(mins) }, `${c.code} is live now.`, `Launch “${c.name}” now for ${mins} minutes? ${c.total} places, code ${c.code}.`)}>Launch now</button>
          <button type="button" className="adm-btn" disabled={busy} onClick={() => post('open', {}, `${c.code} is open for its scheduled window.`, `Open “${c.name}” for its scheduled window, ${when(c.startsAt)} to ${when(c.endsAt)}?`)}>Use scheduled window</button>
        </>}
        {c.state === 'open' && <>
          <button type="button" className="adm-btn" disabled={busy} onClick={() => grow(10)}>+10</button>
          <button type="button" className="adm-btn" disabled={busy} onClick={() => grow(50)}>+50</button>
          <input className="adm-vnum" aria-label="New total quantity" inputMode="numeric" placeholder={`Total (now ${c.total})`} value={more} onChange={(e) => setMore(e.target.value)} />
          <button type="button" className="adm-btn" disabled={busy || num(more) <= c.total} onClick={() => post('total', { total: num(more) }, `${c.code}: ${num(more)} in total.`).then(() => setMore(''))}>Set total</button>
          <input type="datetime-local" aria-label="New closing time" value={until} onChange={(e) => setUntil(e.target.value)} />
          <button type="button" className="adm-btn" disabled={busy || fromInput(until) <= c.endsAt} onClick={() => post('extend', { endsAt: fromInput(until) }, `${c.code} now closes at ${when(fromInput(until))}.`)}>Extend</button>
          <button type="button" className="adm-btn adm-danger" disabled={busy} onClick={() => post('stop', {}, `${c.code} is stopped.`, `Stop “${c.name}” now? The code stops working at once and cannot be opened again. Orders already made keep their discount.`)}>Stop</button>
        </>}
      </div>
      <button type="button" className="adm-link" aria-expanded={log} onClick={() => setLog(!log)}>{log ? 'Hide history' : 'History'}</button>
      {log && <ul className="adm-vlog">{c.log.map((l) => <li key={l.id}>{when(l.at)}: {l.action} by {l.actor}{l.detail ? ` (${typeof l.detail === 'string' ? l.detail : Object.entries(l.detail).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}</li>)}{!c.log.length && <li>Nothing yet.</li>}</ul>}
    </article>
  )
}

function CampaignForm({ c, products, onClose, onDone }: { c: Campaign | null; products: Product[]; onClose: () => void; onDone: (text: string) => void }) {
  const [f, setF] = useState(() => {
    const start = c?.startsAt ?? Math.ceil(Date.now() / 60_000) * 60_000
    return {
      name: c?.name ?? '', code: c?.code ?? '', from: toInput(start), to: toInput(c?.endsAt ?? start + 3600_000), kind: c?.kind ?? ('amount' as Campaign['kind']),
      value: c ? String(c.value) : '', max: c?.maxDiscount ? String(c.maxDiscount) : '', min: c?.minAmount ? String(c.minAmount) : '', total: c ? String(c.total) : '', only: c?.productIds ?? ([] as string[]),
    }
  })
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const cap = f.kind === 'percent' ? num(f.max) : num(f.value), most = cap && num(f.total) ? cap * num(f.total) : 0
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const body = {
      name: f.name.trim(), ...(f.code.trim() ? { code: f.code.trim().toUpperCase() } : {}), startsAt: fromInput(f.from), endsAt: fromInput(f.to), kind: f.kind, value: num(f.value),
      maxDiscount: f.kind === 'percent' && f.max ? num(f.max) : null, minAmount: num(f.min) || 0, total: num(f.total), productIds: f.only.length ? f.only : null,
    }
    try {
      await (c ? api('PATCH', `/api/admin/merch-campaigns/${c.id}`, body) : api('POST', '/api/admin/merch-campaigns', body))
      onDone(`“${body.name}” is saved as a draft. Nobody can use it until you launch it.`)
    } catch (x) {
      setError(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={c ? 'Edit campaign' : 'New campaign'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="adm-form-grid">
          <Field id="v-name" label="Name"><input id="v-name" required maxLength={80} value={f.name} onChange={set('name')} /></Field>
          <Field id="v-code" label="Code, optional" help="4 to 20 letters or digits. Left empty, one is made for you."><input id="v-code" maxLength={20} autoCapitalize="characters" autoComplete="off" spellCheck={false} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} /></Field>
          <Field id="v-total" label="Quantity (how many orders can use it)"><input id="v-total" required inputMode="numeric" value={f.total} onChange={set('total')} /></Field>
          <Field id="v-kind" label="Discount"><select id="v-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Campaign['kind'], value: '' })}><option value="amount">A fixed amount (VND)</option><option value="percent">A percentage</option></select></Field>
          <Field id="v-value" label={f.kind === 'amount' ? 'Amount in VND' : 'Percent'}><input id="v-value" required inputMode="numeric" value={f.value} onChange={set('value')} /></Field>
          {f.kind === 'percent' && <Field id="v-max" label="At most, in VND" help="Without a limit, one large order can take a large discount."><input id="v-max" inputMode="numeric" value={f.max} onChange={set('max')} /></Field>}
          <Field id="v-min" label="Order from, in VND, optional"><input id="v-min" inputMode="numeric" value={f.min} onChange={set('min')} /></Field>
          <Field id="v-from" label="Scheduled opening (Vietnam time)" help="Used only if you open it with the scheduled window."><input id="v-from" type="datetime-local" required value={f.from} onChange={set('from')} /></Field>
          <Field id="v-to" label="Scheduled closing"><input id="v-to" type="datetime-local" required value={f.to} onChange={set('to')} /></Field>
        </div>
        <fieldset className="adm-fieldset"><legend>Only for these items (none ticked: every item)</legend>
          <div className="adm-checks">{products.map((p) => <label key={p.id} className="adm-check"><input type="checkbox" checked={f.only.includes(p.id)} onChange={(e) => setF({ ...f, only: e.target.checked ? [...f.only, p.id] : f.only.filter((x) => x !== p.id) })} /> {p.name}</label>)}</div>
        </fieldset>
        {most > 0 && <p className="adm-help">If every place is used, this campaign costs at most {vnd(most)}.</p>}
        {error && <Status kind="error">{error}</Status>}
        <div className="adm-actions"><button className="adm-btn adm-primary" disabled={busy}>Save draft</button><button type="button" className="adm-btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  )
}
