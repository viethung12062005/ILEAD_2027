import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Me, api, can, errText } from './session'
import { vnd, when } from './format'
import { CopyButton, Field, Modal, Status } from './ui'

/* Merchandise: orders from the shop (each transfer is confirmed by hand) and the voucher rounds of a megalive. */

type MerchOrder = {
  code: string; name: string; email: string; phone: string; lc: string | null; facebook: string | null; items: { id: string; name: string; size?: string; detail?: string; qty: number; price: number }[]
  subtotal: number; discount: number; amount: number; voucherCode: string | null; status: 'PENDING' | 'PAID' | 'EXPIRED'; cancelled: boolean; stage: 'awaiting' | 'proof' | 'paid' | 'completed' | 'cancelled'; hasProof: boolean; proofAt: number | null; completedAt: number | null
  transferContent: string; createdAt: number; paidAt: number | null; confirmedBy: string | null; paidReference: string | null; paidNote: string | null
}
type Round = {
  id: string; name: string; startsAt: number; endsAt: number; kind: 'amount' | 'percent'; value: number; maxDiscount: number | null; minAmount: number; total: number
  productIds: string[] | null; voucherValidUntil: number; state: 'draft' | 'open' | 'stopped'; claimed: number; remaining: number; counts?: { taken: number; used: number; expired: number }
}
type Product = { id: string; name: string; price: number }
type Say = (kind: 'error' | 'ok', text: string) => void

const stateOf = (o: MerchOrder): [string, string] =>
  o.stage === 'completed' ? ['Completed', 'adm-chip-ok'] : o.stage === 'paid' ? ['Paid, not completed', 'adm-chip-ok'] : o.stage === 'proof' ? ['Proof received', 'adm-chip-warn'] : o.stage === 'awaiting' ? ['Waiting for transfer', 'adm-chip-warn'] : ['Cancelled', 'adm-chip-off']
const roundState = (r: Round): [string, string] => {
  const t = Date.now()
  if (r.state === 'draft') return ['Draft', '']
  if (r.state === 'stopped') return ['Stopped', 'adm-chip-off']
  if (t < r.startsAt) return ['Scheduled', 'adm-chip-warn']
  if (t >= r.endsAt) return ['Ended', 'adm-chip-off']
  return r.remaining ? ['Live', 'adm-chip-ok'] : ['All taken', 'adm-chip-ok']
}
/* The inputs always speak Vietnam time, wherever the admin sits. */
const toInput = (t: number) => new Date(t + 7 * 3600_000).toISOString().slice(0, 16)
const fromInput = (s: string) => Date.parse(`${s}:00+07:00`)
const num = (s: string) => Number(s.replace(/[^\d]/g, ''))

export function MerchTab({ me }: { me: Me }) {
  const [tab, setTab] = useState<'orders' | 'combos' | 'vouchers'>('orders'), [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const say = useCallback<Say>((kind, text) => setMsg({ kind, text }), [])
  return (
    <>
      <nav className="adm-tabs" aria-label="Merchandise">
        <button type="button" className="adm-tab" aria-current={tab === 'orders' ? 'page' : undefined} onClick={() => { setTab('orders'); setMsg(null) }}>Orders</button>
        <button type="button" className="adm-tab" aria-current={tab === 'combos' ? 'page' : undefined} onClick={() => { setTab('combos'); setMsg(null) }}>Combos</button>
        <button type="button" className="adm-tab" aria-current={tab === 'vouchers' ? 'page' : undefined} onClick={() => { setTab('vouchers'); setMsg(null) }}>Vouchers</button>
      </nav>
      {msg && <Status kind={msg.kind}>{msg.text}</Status>}
      {tab === 'orders' ? <MerchOrders pay={can(me, 'payments.manage')} say={say} /> : tab === 'combos' ? <Combos say={say} /> : <Rounds say={say} />}
    </>
  )
}

/* ---------- orders ---------- */
const FILTERS = { waiting: 'Waiting for transfer or proof', paid: 'Paid, to complete', done: 'Completed', out: 'Cancelled', all: 'All' } as const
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
    return all.filter((o) => show === 'all' || (show === 'waiting' ? o.status === 'PENDING' : show === 'paid' ? o.stage === 'paid' : show === 'done' ? o.stage === 'completed' : o.stage === 'cancelled'))
  }, [all, q, show])
  /* What to buy: pieces per item and size in paid orders. */
  const pieces = useMemo(() => {
    const m = new Map<string, number>()
    for (const o of all) if (o.status === 'PAID') for (const l of o.items) { if (l.detail) { for (const part of l.detail.split(', ')) m.set(part, (m.get(part) ?? 0) + l.qty); continue } const k = l.name + (l.size ? `, ${l.size}` : ''); m.set(k, (m.get(k) ?? 0) + l.qty) }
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
                  <td>{o.items.map((l) => `${l.qty} × ${l.name}${l.size ? `, ${l.size}` : ''}${l.detail ? ` (${l.detail})` : ''}`).join('; ')}</td>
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
  const waiting = o.status === 'PENDING', toComplete = o.stage === 'paid'
  const look = async () => {
    try { window.open((await api<{ url: string }>('GET', `/api/admin/merch-orders/${o.code}/proof`)).url, '_blank', 'noopener') } catch (x) { setError(errText(x)) }
  }
  const act = async (what: 'confirm' | 'cancel' | 'complete') => {
    if (what === 'cancel' && !window.confirm(`Cancel order ${o.code}? This cannot be undone.${o.voucherCode ? ' The buyer can use the voucher again.' : ''}`)) return
    setBusy(true)
    setError('')
    try {
      await api('POST', `/api/admin/merch-orders/${o.code}/${what}`, { ...(what === 'confirm' && reference.trim() ? { reference: reference.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(what === 'confirm' ? `Order ${o.code} is paid.` : what === 'complete' ? `Order ${o.code} is completed.` : `Order ${o.code} is cancelled.`)
    } catch (x) {
      setError(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={`Order ${o.code}`} onClose={onClose} wide>
      <p className="adm-sub"><span className={`adm-chip ${stateOf(o)[1]}`}>{stateOf(o)[0]}</span>{o.completedAt ? ` ${when(o.completedAt)}` : ''}{o.paidAt ? ` ${when(o.paidAt)}, confirmed by ${o.confirmedBy ?? 'unknown'}` : ''}</p>
      <dl className="adm-dl">
        <dt>Buyer</dt><dd>{o.name}, {o.email}{o.phone && `, ${o.phone}`}</dd>
        {o.lc && <><dt>LC</dt><dd>{o.lc}</dd></>}
        {o.facebook && <><dt>Social profile</dt><dd>{/^https?:\/\//i.test(o.facebook) ? <a href={o.facebook} target="_blank" rel="noopener noreferrer">{o.facebook}</a> : o.facebook}</dd></>}
        <dt>Transfer content</dt><dd><strong>{o.transferContent}</strong> <CopyButton text={o.transferContent} label="transfer content" /></dd>
        <dt>Items</dt><dd>{o.items.map((l, i) => <div key={i}>{l.qty} × {l.name}{l.size && `, ${l.size}`}{l.detail && ` (${l.detail})`} = {vnd(l.qty * l.price)}</div>)}</dd>
        {o.discount > 0 && <><dt>Voucher {o.voucherCode}</dt><dd>−{vnd(o.discount)}</dd></>}
        <dt>Amount</dt><dd><strong>{vnd(o.amount)}</strong></dd>
        {o.hasProof && <><dt>Proof of transfer</dt><dd>Sent {when(o.proofAt ?? o.createdAt)} <button type="button" className="adm-btn adm-small" onClick={() => void look()}>View</button></dd></>}
        {o.paidReference && <><dt>Bank reference</dt><dd>{o.paidReference}</dd></>}
        {o.paidNote && <><dt>Note</dt><dd>{o.paidNote}</dd></>}
      </dl>
      {(waiting || toComplete) && (
        <>
          {waiting && pay && <div className="adm-form-grid">
            <Field id="mo-r" label="Bank reference, optional"><input id="mo-r" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
            <Field id="mo-n" label="Note, optional"><input id="mo-n" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>}
          {error && <Status kind="error">{error}</Status>}
          <div className="adm-actions">
            {!pay ? <p className="adm-help">Only OC F&amp;L and Admins confirm payments.</p> : toComplete ? <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => act('complete')}>Mark as completed</button> : <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => act('confirm')}>{vnd(o.amount)} arrived, confirm</button>}
            {waiting && <button type="button" className="adm-btn" disabled={busy} onClick={() => act('cancel')}>Cancel this order</button>}
          </div>
        </>
      )}
    </Modal>
  )
}

/* ---------- voucher rounds ---------- */
const worth = (r: Pick<Round, 'kind' | 'value' | 'maxDiscount'>) => (r.kind === 'amount' ? `${vnd(r.value)} off` : `${r.value}% off${r.maxDiscount ? `, up to ${vnd(r.maxDiscount)}` : ''}`)

function Rounds({ say }: { say: Say }) {
  const [rounds, setRounds] = useState<Round[] | null>(null), [products, setProducts] = useState<Product[]>([]), [edit, setEdit] = useState<Round | 'new' | null>(null), [change, setChange] = useState<Round | null>(null)
  const load = useCallback(async () => {
    try {
      setRounds((await api<{ campaigns: Round[] }>('GET', '/api/admin/merch-campaigns')).campaigns)
    } catch (x) {
      say('error', errText(x))
    }
  }, [say])
  useEffect(() => {
    void load()
    api<{ products: Product[] }>('GET', '/api/merch/catalog').then((r) => setProducts(r.products)).catch(() => {})
    const i = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 15_000)
    return () => window.clearInterval(i)
  }, [load])
  const act = async (r: Round, what: 'open' | 'stop') => {
    const ask = what === 'open'
      ? `Open “${r.name}”? ${r.total} vouchers, ${worth(r)}, from ${when(r.startsAt)} to ${when(r.endsAt)}. Its rules cannot change afterwards; you can only add vouchers, make it longer or stop it.`
      : `Stop “${r.name}” now? Nobody can take a voucher any more and it cannot be opened again. Vouchers already taken keep working.`
    if (!window.confirm(ask)) return
    try {
      await api('POST', `/api/admin/merch-campaigns/${r.id}/${what}`, {})
      say('ok', what === 'open' ? `“${r.name}” is open. The shop shows it now.` : `“${r.name}” is stopped.`)
    } catch (x) {
      say('error', errText(x))
    }
    void load()
  }
  const done = (text: string) => { setEdit(null); setChange(null); say('ok', text); void load() }
  if (!rounds) return <p className="adm-help">Loading</p>
  return (
    <>
      <p className="adm-sub">One round is one hunt, for example during a megalive. Each person can take one voucher per round, and the shop takes it off their order.</p>
      <div className="adm-actions"><button type="button" className="adm-btn adm-primary" onClick={() => setEdit('new')}>New round</button></div>
      <div className="adm-scroll">
        <table className="adm-table">
          <thead><tr><th>Round</th><th>Time (Vietnam)</th><th>Voucher</th><th className="adm-num">Taken</th><th className="adm-num">Used</th><th>State</th><th><span className="adm-vh">Actions</span></th></tr></thead>
          <tbody>
            {rounds.map((r) => {
              const [label, tone] = roundState(r)
              return (
                <tr key={r.id}>
                  <td><strong>{r.name}</strong></td>
                  <td>{when(r.startsAt)}<br />to {when(r.endsAt)}</td>
                  <td>{worth(r)}<br /><span className="adm-help">{r.minAmount ? `From ${vnd(r.minAmount)}. ` : ''}Valid until {when(r.voucherValidUntil)}</span></td>
                  <td className="adm-num">{r.claimed} / {r.total}</td>
                  <td className="adm-num">{r.counts?.used ?? 0}</td>
                  <td><span className={`adm-chip ${tone}`}>{label}</span></td>
                  <td className="adm-row-actions">
                    {r.state === 'draft' && <><button type="button" className="adm-btn adm-small" onClick={() => setEdit(r)}>Edit</button><button type="button" className="adm-btn adm-small adm-primary" onClick={() => act(r, 'open')}>Open</button></>}
                    {r.state === 'open' && <><button type="button" className="adm-btn adm-small" onClick={() => setChange(r)}>Add or extend</button><button type="button" className="adm-btn adm-small" onClick={() => act(r, 'stop')}>Stop</button></>}
                  </td>
                </tr>
              )
            })}
            {!rounds.length && <tr><td colSpan={7} className="adm-empty">No rounds yet. Prepare one as a draft, check it, then open it.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <RoundForm r={edit === 'new' ? null : edit} products={products} onClose={() => setEdit(null)} onDone={done} />}
      {change && <ChangeRound r={change} onClose={() => setChange(null)} onDone={done} />}
    </>
  )
}

function RoundForm({ r, products, onClose, onDone }: { r: Round | null; products: Product[]; onClose: () => void; onDone: (text: string) => void }) {
  const [f, setF] = useState(() => {
    const start = r?.startsAt ?? Math.ceil(Date.now() / 3600_000) * 3600_000 + 86400_000
    return {
      name: r?.name ?? '', from: toInput(start), to: toInput(r?.endsAt ?? start + 1800_000), until: toInput(r?.voucherValidUntil ?? start + 3 * 86400_000), kind: r?.kind ?? ('amount' as Round['kind']),
      value: r ? String(r.value) : '', max: r?.maxDiscount ? String(r.maxDiscount) : '', min: r?.minAmount ? String(r.minAmount) : '', total: r ? String(r.total) : '', only: r?.productIds ?? ([] as string[]),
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
      name: f.name.trim(), startsAt: fromInput(f.from), endsAt: fromInput(f.to), voucherValidUntil: fromInput(f.until), kind: f.kind, value: num(f.value),
      maxDiscount: f.kind === 'percent' && f.max ? num(f.max) : null, minAmount: num(f.min) || 0, total: num(f.total), productIds: f.only.length ? f.only : null,
    }
    try {
      await (r ? api('PATCH', `/api/admin/merch-campaigns/${r.id}`, body) : api('POST', '/api/admin/merch-campaigns', body))
      onDone(`“${body.name}” is saved as a draft. Nobody sees it until you open it.`)
    } catch (x) {
      setError(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={r ? 'Edit round' : 'New round'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="adm-form-grid">
          <Field id="r-name" label="Name, shown in the shop"><input id="r-name" required maxLength={80} value={f.name} onChange={set('name')} /></Field>
          <Field id="r-total" label="Number of vouchers"><input id="r-total" required inputMode="numeric" value={f.total} onChange={set('total')} /></Field>
          <Field id="r-from" label="Opens (Vietnam time)"><input id="r-from" type="datetime-local" required value={f.from} onChange={set('from')} /></Field>
          <Field id="r-to" label="Closes"><input id="r-to" type="datetime-local" required value={f.to} onChange={set('to')} /></Field>
          <Field id="r-kind" label="Discount"><select id="r-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Round['kind'], value: '' })}><option value="amount">A fixed amount (VND)</option><option value="percent">A percentage</option></select></Field>
          <Field id="r-value" label={f.kind === 'amount' ? 'Amount in VND' : 'Percent'}><input id="r-value" required inputMode="numeric" value={f.value} onChange={set('value')} /></Field>
          {f.kind === 'percent' && <Field id="r-max" label="At most, in VND" help="Without a limit, one large order can take a large discount."><input id="r-max" inputMode="numeric" value={f.max} onChange={set('max')} /></Field>}
          <Field id="r-min" label="Order from, in VND, optional"><input id="r-min" inputMode="numeric" value={f.min} onChange={set('min')} /></Field>
          <Field id="r-until" label="Vouchers can be used until"><input id="r-until" type="datetime-local" required value={f.until} onChange={set('until')} /></Field>
        </div>
        <fieldset className="adm-fieldset"><legend>Only for these items (none ticked: every item)</legend>
          <div className="adm-checks">{products.map((p) => <label key={p.id} className="adm-check"><input type="checkbox" checked={f.only.includes(p.id)} onChange={(e) => setF({ ...f, only: e.target.checked ? [...f.only, p.id] : f.only.filter((x) => x !== p.id) })} /> {p.name}</label>)}</div>
        </fieldset>
        {most > 0 && <p className="adm-help">If every voucher is used, this round costs at most {vnd(most)}.</p>}
        {error && <Status kind="error">{error}</Status>}
        <div className="adm-actions"><button className="adm-btn adm-primary" disabled={busy}>Save draft</button><button type="button" className="adm-btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  )
}

function ChangeRound({ r, onClose, onDone }: { r: Round; onClose: () => void; onDone: (text: string) => void }) {
  const [total, setTotal] = useState(String(r.total)), [to, setTo] = useState(toInput(r.endsAt)), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const more = num(total) > r.total, longer = fromInput(to) > r.endsAt
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (more) await api('POST', `/api/admin/merch-campaigns/${r.id}/total`, { total: num(total) })
      if (longer) await api('POST', `/api/admin/merch-campaigns/${r.id}/extend`, { endsAt: fromInput(to) })
      onDone(`“${r.name}” is updated.`)
    } catch (x) {
      setError(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={r.name} onClose={onClose}>
      <form onSubmit={save}>
        <p className="adm-help">A round that is open can only grow: more vouchers, or more time.</p>
        <Field id="c-total" label="Number of vouchers" help={`${r.claimed} are taken.`}><input id="c-total" inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
        <Field id="c-to" label="Closes (Vietnam time)"><input id="c-to" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        {error && <Status kind="error">{error}</Status>}
        <div className="adm-actions"><button className="adm-btn adm-primary" disabled={busy || (!more && !longer)}>Save</button><button type="button" className="adm-btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  )
}

/* ---------- combos ---------- */
type ComboRow = { id: string; name: string; blurb: string; image: string | null; price: number; listPrice: number; slots: number | null; left: number | null; sold: number; active: boolean; items: { id: string; name: string; qty: number }[] }

function Combos({ say }: { say: Say }) {
  const [rows, setRows] = useState<ComboRow[] | null>(null), [products, setProducts] = useState<Product[]>([]), [edit, setEdit] = useState<ComboRow | 'new' | null>(null)
  const load = useCallback(async () => {
    try {
      setRows((await api<{ combos: ComboRow[] }>('GET', '/api/admin/merch-combos')).combos)
    } catch (x) {
      say('error', errText(x))
    }
  }, [say])
  useEffect(() => {
    void load()
    api<{ products: Product[] }>('GET', '/api/merch/catalog').then((r) => setProducts(r.products)).catch(() => {})
  }, [load])
  const flip = async (c: ComboRow) => {
    try {
      await api('POST', `/api/admin/merch-combos/${c.id}/${c.active ? 'off' : 'on'}`, {})
      say('ok', c.active ? `${c.name} is hidden from the shop.` : `${c.name} is on sale.`)
    } catch (x) {
      say('error', errText(x))
    }
    void load()
  }
  if (!rows) return <p className="adm-help">Loading</p>
  return (
    <>
      <p className="adm-sub">A combo is several products at one price. The shop shows the Combo section only while at least one combo is on.</p>
      <div className="adm-toolbar"><button type="button" className="adm-btn adm-primary" onClick={() => setEdit('new')}>New combo</button></div>
      <div className="adm-scroll">
        <table className="adm-table">
          <thead><tr><th>Combo</th><th>Items</th><th className="adm-num">Price</th><th className="adm-num">Taken</th><th>Status</th><th><span className="adm-vh">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong></td>
                <td>{c.items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ''}${i.name}`).join(', ')}</td>
                <td className="adm-num">{vnd(c.price)}<br /><span className="adm-help">list {vnd(c.listPrice)}</span></td>
                <td className="adm-num">{c.sold}{c.slots != null ? ` of ${c.slots}` : ''}</td>
                <td><span className={`adm-chip ${c.active ? 'adm-chip-ok' : ''}`}>{c.active ? 'On sale' : 'Draft'}</span></td>
                <td className="adm-row-actions">
                  <button type="button" className="adm-btn adm-small" onClick={() => void flip(c)}>{c.active ? 'Turn off' : 'Turn on'}</button>{' '}
                  <button type="button" className="adm-btn adm-small" onClick={() => setEdit(c)} aria-label={`Edit ${c.name}`}>Edit</button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="adm-empty">No combos yet. The shop shows none.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <ComboForm combo={edit === 'new' ? null : edit} products={products} onClose={() => setEdit(null)} onDone={(text) => { setEdit(null); say('ok', text); void load() }} />}
    </>
  )
}

function ComboForm({ combo, products, onClose, onDone }: { combo: ComboRow | null; products: Product[]; onClose: () => void; onDone: (text: string) => void }) {
  const [name, setName] = useState(combo?.name ?? ''), [blurb, setBlurb] = useState(combo?.blurb ?? ''), [price, setPrice] = useState(combo ? String(combo.price) : '')
  const [slots, setSlots] = useState(combo?.slots != null ? String(combo.slots) : ''), [image, setImage] = useState(combo?.image ?? '')
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries((combo?.items ?? []).map((i) => [i.id, i.qty])))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const list = products.reduce((n, p) => n + p.price * (qty[p.id] ?? 0), 0)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const body = { name: name.trim(), blurb: blurb.trim(), price: num(price), slots: slots.trim() ? num(slots) : null, image: image.trim() || null, items: Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => ({ id, qty: n })) }
      await (combo ? api('PATCH', `/api/admin/merch-combos/${combo.id}`, body) : api('POST', '/api/admin/merch-combos', body))
      onDone(combo ? `${name.trim()} is saved.` : `${name.trim()} is saved as a draft. Turn it on to show it in the shop.`)
    } catch (x) {
      setError(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={combo ? `Edit ${combo.name}` : 'New combo'} onClose={onClose} wide>
      <form onSubmit={save}>
        <div className="adm-form-grid">
          <Field id="cb-n" label="Name"><input id="cb-n" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field id="cb-p" label="Combo price, VND"><input id="cb-p" required inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field id="cb-s" label="Slots, empty for no limit"><input id="cb-s" inputMode="numeric" value={slots} onChange={(e) => setSlots(e.target.value)} /></Field>
          <Field id="cb-i" label="Picture path, optional"><input id="cb-i" placeholder="/merch/combo.webp" value={image} onChange={(e) => setImage(e.target.value)} /></Field>
        </div>
        <Field id="cb-b" label="Short description, optional"><input id="cb-b" maxLength={200} value={blurb} onChange={(e) => setBlurb(e.target.value)} /></Field>
        <fieldset className="adm-block"><legend>Products in the combo, pieces each</legend>
          {products.map((p) => (
            <label key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '4px 0' }}>
              <input type="number" min={0} max={5} aria-label={`Pieces of ${p.name}`} style={{ width: 64 }} value={qty[p.id] ?? 0} onChange={(e) => setQty({ ...qty, [p.id]: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })} />
              <span>{p.name} <span className="adm-help">{vnd(p.price)}</span></span>
            </label>
          ))}
        </fieldset>
        <p className="adm-help">Bought separately these cost {vnd(list)}. Customers choose a size for each shirt. Vouchers do not apply to combos.{combo && combo.sold > 0 ? ` ${combo.sold} already taken.` : ''}</p>
        {error && <Status kind="error">{error}</Status>}
        <div className="adm-actions"><button className="adm-btn adm-primary" disabled={busy}>{busy ? 'Saving' : 'Save'}</button><button type="button" className="adm-btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  )
}
