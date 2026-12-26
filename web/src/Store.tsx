import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import qrcode from 'qrcode-generator'
import { ApiError, apiJson } from './api'
import { Art } from './ui'
import { SizeChart } from './SizeChart'
import {
  basket, clearBasket, dayClock, finishSignIn, forgetOrder, inBasket, keepOrder, mine, placed, put, session, signOut, updateOrder, vnd,
  type Applied, type Line, type Placed, type Product,
} from './shop'
import './store.css'

const HELP = 'ocilead27@aiesec.net'
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')

/* ---------- drawings, until an item has its photo ---------- */
const Weave = ({ y, from, to }: { y: number; from: number; to: number }) => (
  <g>
    <path d={`M${from} ${y}H${to}M${from} ${y + 16}H${to}`} stroke="#F2B544" strokeWidth="2" />
    {Array.from({ length: Math.floor((to - from) / 12) }, (_, i) => (
      <path key={i} d={`M${from + 6 + i * 12} ${y + 2.5}l5 5.5-5 5.5-5-5.5z`} fill={i % 2 ? '#EF8294' : '#6CC5D6'} />
    ))}
  </g>
)
function Drawing({ p }: { p: Product }) {
  const cloth = p.id === 'premium' ? '#123F65' : '#F8E8D2'
  return (
    <svg viewBox="0 0 200 170" aria-hidden="true" className="ware-art">
      {p.type === 'sizes' ? (
        <>
          <path d="M72 22 38 38 18 76l26 14 10-14v76h92V76l10 14 26-14-20-38-34-16c-6 12-16 17-28 17S78 34 72 22z" fill={cloth} stroke="#0D2944" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M72 22c6 12 16 17 28 17s22-5 28-17" fill="none" stroke="#0D2944" strokeWidth="2.5" />
          <Weave y={82} from={56} to={144} />
        </>
      ) : p.id === 'keychain' ? (
        <>
          <circle cx="100" cy="30" r="17" fill="none" stroke="#C98E22" strokeWidth="5" />
          <path d="M100 47v18" stroke="#C98E22" strokeWidth="5" />
          <path d="m100 62 44 46-44 46-44-46z" fill="#123F65" stroke="#0D2944" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="m100 80 27 28-27 28-27-28z" fill="none" stroke="#F2B544" strokeWidth="3" />
          <path d="m100 95 12 13-12 13-12-13z" fill="#EF8294" />
        </>
      ) : (
        <>
          <g transform="rotate(-9 74 92)"><rect x="34" y="46" width="80" height="80" rx="8" fill="#fff" /><rect x="41" y="53" width="66" height="66" rx="4" fill="#1686A3" /><path d="M41 96c12-9 22-9 33 0s21 9 33 0v19a4 4 0 0 1-4 4H45a4 4 0 0 1-4-4z" fill="#CFE0D8" /></g>
          <g transform="rotate(8 130 84)"><circle cx="130" cy="84" r="42" fill="#fff" /><circle cx="130" cy="84" r="35" fill="#EF8294" /><path d="m130 60 23 24-23 24-23-24z" fill="#F8E8D2" /><path d="m130 73 11 11-11 11-11-11z" fill="#123F65" /></g>
        </>
      )}
    </svg>
  )
}

const Count = ({ line, name, max = 20 }: { line: Line; name: string; max?: number }) => (
  <span className="count-set" role="group" aria-label={`Quantity of ${name}${line.size ? `, size ${line.size}` : ''}`}>
    <button type="button" aria-label="One less" onClick={() => put(line, line.qty - 1)}>−</button>
    <output aria-live="polite">{line.qty}</output>
    <button type="button" aria-label="One more" disabled={line.qty >= max} onClick={() => put(line, line.qty + 1)}>+</button>
  </span>
)

function Ware({ p, sizes, qty }: { p: Product; sizes: string[]; qty: number }) {
  const [size, setSize] = useState(''), [ask, setAsk] = useState(false), [added, setAdded] = useState(''), sized = p.type === 'sizes'
  useEffect(() => {
    if (!added) return
    const t = window.setTimeout(() => setAdded(''), 2200)
    return () => window.clearTimeout(t)
  }, [added])
  const add = () => {
    if (sized && !size) return setAsk(true)
    const line = { id: p.id, ...(sized ? { size } : {}), qty: 1 }
    put(line, inBasket(line) + 1)
    setAdded(sized ? `Size ${size} added` : 'Added')
  }
  return (
    <article className="ware">
      <span className="ware-peg" aria-hidden="true" />
      {p.image ? <img className="ware-photo" src={p.image} alt={p.name} loading="lazy" /> : <Drawing p={p} />}
      <h3>{p.name}</h3>
      {p.blurb && <p className="ware-blurb">{p.blurb}</p>}
      {sized && (
        <fieldset className="sizes" aria-describedby={ask ? `ask-${p.id}` : undefined}>
          <legend>Size</legend>
          {sizes.map((s) => (
            <label key={s}>
              <input type="radio" name={`size-${p.id}`} checked={size === s} onChange={() => { setSize(s); setAsk(false) }} />
              <span>{s}</span>
            </label>
          ))}
          {ask && <p className="ware-ask" id={`ask-${p.id}`} role="alert">Choose a size first.</p>}
        </fieldset>
      )}
      <div className="ware-foot">
        <strong>{vnd(p.price)}</strong>
        <button type="button" className="shop-btn" onClick={add} aria-label={`Add ${p.name} to your order`}>{added || (qty ? `Add another` : 'Add')}</button>
      </div>
      <span className="sr-only" role="status">{added && `${p.name}. ${added}.`}</span>
    </article>
  )
}

/* ---------- the order ---------- */
function Copy({ text, what }: { text: string; what: string }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" className="shop-link" aria-label={done ? `${what} copied` : `Copy the ${what}`} onClick={() => {
      navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500) }).catch(() => window.prompt('Copy this text', text))
    }}>{done ? 'Copied' : 'Copy'}</button>
  )
}
function Qr({ data }: { data: string }) {
  const q = qrcode(0, 'M')
  q.addData(data)
  q.make()
  const n = q.getModuleCount()
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
  return <svg className="pay-qr" viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label="VietQR code for this transfer" shapeRendering="crispEdges"><path d={`M-4-4h${n + 8}v${n + 8}h-${n + 8}z`} fill="#fff" /><path d={d} fill="#081F33" /></svg>
}

function Pay({ o, fresh }: { o: Placed; fresh: boolean }) {
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (fresh) head.current?.focus() }, [fresh])
  const waiting = o.status === 'PENDING', code = o.code, token = o.token
  const check = useCallback(async () => {
    try {
      const r = await apiJson<{ order: Pick<Placed, 'status' | 'expiresAt'> }>('GET', `/api/merch/orders/${code}/status`, undefined, { 'X-Order-Token': token })
      if (placed.get().some((x) => x.code === code && x.status !== r.order.status)) updateOrder(code, { status: r.order.status, expiresAt: r.order.expiresAt })
    } catch { /* the next look answers */ }
  }, [code, token])
  /* A late transfer can still be confirmed, so an order that ran out is looked at too. */
  useEffect(() => {
    if (o.status === 'PAID') return
    const look = () => { if (document.visibilityState === 'visible') void check() }
    look()
    const i = window.setInterval(look, 45_000)
    document.addEventListener('visibilitychange', look)
    return () => { window.clearInterval(i); document.removeEventListener('visibilitychange', look) }
  }, [check, o.status])
  return (
    <section className="slip" aria-labelledby={`pay-${code}`}>
      <h2 className="pay-title" id={`pay-${code}`} ref={head} tabIndex={-1}>{o.status === 'PAID' ? 'Paid. See you at Tam Chúc' : waiting ? `Transfer ${vnd(o.amount)}` : 'This order ran out'}</h2>
      {o.status === 'PAID' && <p>Show order <strong>{o.code}</strong> at the merchandise desk during the conference to collect your items.</p>}
      {o.status === 'EXPIRED' && <p>Nobody confirmed a transfer in time. If you did transfer, write to <a href={`mailto:${HELP}?subject=${o.code}`}>{HELP}</a> with order {o.code}. Your payment can still be matched.</p>}
      {waiting && (o.bank.accountNo ? (
        <>
          <p>Scan with your banking app, or copy the details. We hold this order until {dayClock(o.expiresAt)}.</p>
          {o.bank.vietQrPayload && <Qr data={o.bank.vietQrPayload} />}
          <dl className="slip-rows">
            <div><dt>Transfer content</dt><dd><strong>{o.bank.memo}</strong></dd><Copy text={o.bank.memo} what="transfer content" /></div>
            <div><dt>Amount</dt><dd>{vnd(o.amount)}</dd><Copy text={String(o.amount)} what="amount" /></div>
            <div><dt>Account</dt><dd>{o.bank.accountNo}<small>{o.bank.bankId}, {o.bank.accountName}</small></dd><Copy text={o.bank.accountNo} what="account number" /></div>
          </dl>
          <p className="slip-note" role="status">Keep the transfer content as it is: it is how we find your payment. We check transfers by hand, and this page then says “Paid”.</p>
        </>
      ) : <p>Your order {o.code} is saved. Write to <a href={`mailto:${HELP}?subject=${o.code}`}>{HELP}</a> for the payment details.</p>)}
      <details className="slip-items">
        <summary>Order {o.code}</summary>
        <ul>{o.items.map((l, i) => <li key={i}><span>{l.qty} × {l.name}{l.size && `, ${l.size}`}</span><span>{vnd(l.price * l.qty)}</span></li>)}{o.discount > 0 && <li><span>Voucher</span><span>−{vnd(o.discount)}</span></li>}</ul>
      </details>
      <button type="button" className="shop-link" onClick={() => { if (!waiting || window.confirm(`Order ${o.code} stays valid, but this page stops showing its payment details. Note the code first.`)) forgetOrder(o.code) }}>Hide this order</button>
    </section>
  )
}

function Order({ lines, products, onPlaced }: { onPlaced: (code: string) => void; lines: Line[]; products: Product[] }) {
  const me = session.use()
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [typed, setTyped] = useState(''), [applied, setApplied] = useState<Applied | null>(null), [codeError, setCodeError] = useState(''), [checking, setChecking] = useState(false)
  const full = lines.flatMap((l) => { const p = products.find((x) => x.id === l.id); return p ? [{ ...l, name: p.name, price: p.price }] : [] })
  const sum = full.reduce((n, l) => n + l.price * l.qty, 0)
  const sent = useRef<{ id: string; size?: string; qty: number }[]>([])
  sent.current = full.map(({ id, size, qty }) => ({ id, size, qty }))
  const basketKey = full.map((l) => `${l.id}:${l.size ?? ''}:${l.qty}`).join('|')
  /* One small request when the buyer applies a code, and again when the basket changes. It takes nothing from the quantity: the order does. */
  const check = useCallback(async (code: string) => {
    if (!code) return
    setChecking(true)
    setCodeError('')
    try {
      const r = await apiJson<Applied>('POST', '/api/merch/voucher/check', { code, items: sent.current })
      setApplied(r)
      setTyped(r.code)
    } catch (x) {
      setApplied(null)
      setCodeError(said(x))
    }
    setChecking(false)
  }, [basketKey])
  const applyKey = applied?.code
  useEffect(() => { if (applyKey && basketKey) void check(applyKey) }, [basketKey, applyKey, check])
  const order = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await apiJson<{ order: Omit<Placed, 'token' | 'bank'>; pollToken: string; paymentInstructions: Placed['bank'] }>('POST', '/api/merch/orders', {
        customer: { name: name.trim(), email: me?.email ?? email.trim(), phone: phone.trim() },
        items: full.map(({ id, size, qty }) => ({ id, size, qty })),
        ...(applied ? { voucherCode: applied.code } : {}),
      }, mine())
      const { code, amount, subtotal, discount, status, expiresAt, items } = r.order
      keepOrder({ code, amount, subtotal, discount, status, expiresAt, items, token: r.pollToken, bank: r.paymentInstructions })
      clearBasket()
      onPlaced(code)
    } catch (x) {
      setError(said(x))
    }
    setBusy(false)
  }
  if (!full.length) return (
    <section className="slip slip-empty" aria-labelledby="order-title"><h2 id="order-title">Your order</h2><p>Nothing here yet. Pick an item and it appears on this slip.</p></section>
  )
  return (
    <section className="slip" aria-labelledby="order-title">
      <h2 id="order-title">Your order</h2>
      <ul className="slip-lines">
        {full.map((l) => <li key={l.id + (l.size ?? '')}><span>{l.name}{l.size && <small>Size {l.size}</small>}</span><Count line={{ id: l.id, ...(l.size ? { size: l.size } : {}), qty: l.qty }} name={l.name} /><span className="slip-price">{vnd(l.price * l.qty)}</span></li>)}
      </ul>
      <div className="voucher-code">
        <label>Voucher code
          <span className="voucher-row">
            <input value={typed} maxLength={20} autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} onChange={(e) => { setTyped(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setCodeError('') }} />
            {applied ? <button type="button" className="shop-link" onClick={() => { setApplied(null); setTyped('') }}>Remove</button>
              : <button type="button" className="shop-btn" disabled={!typed || checking} onClick={() => void check(typed)}>{checking ? 'Checking' : 'Apply'}</button>}
          </span>
        </label>
        {codeError && <p className="shop-error" role="alert">{codeError}</p>}
        {applied && <p className="slip-note" role="status">{applied.name} applied. {applied.remaining} left right now.</p>}
      </div>
      {applied && applied.discount > 0 && <p className="slip-sum"><span>Voucher {applied.code}</span><span>−{vnd(applied.discount)}</span></p>}
      <p className="slip-sum slip-total"><span>Total</span><strong>{vnd(applied ? applied.amount : sum)}</strong></p>
      <form onSubmit={order}>
        <label>Full name<input required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        {me ? <p className="slip-me"><span>{me.email}</span><button type="button" className="shop-link" onClick={signOut}>Sign out</button></p>
          : <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
        <label>Phone, optional<input type="tel" maxLength={30} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        {error && <p className="shop-error" role="alert">{error}</p>}
        <button className="shop-btn shop-btn-wide" disabled={busy}>{busy ? 'Placing your order' : 'Place order'}</button>
        <p className="slip-note">You pay by bank transfer on the next step, and collect at Tam Chúc.</p>
      </form>
    </section>
  )
}

/* ---------- the page ---------- */
export function Shop() {
  const [goods, setGoods] = useState<{ sizes: string[]; products: Product[] } | null>(null), [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  const lines = basket.use(), orders = placed.use(), [fresh, setFresh] = useState(''), slip = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    setFailed('')
    apiJson<{ sizes: string[]; products: Product[] }>('GET', '/api/merch/catalog').then(setGoods).catch((e) => setFailed(said(e)))
  }, [])
  useEffect(load, [load])
  /* A sign-in link from an older e-mail still works: it only fills in the buyer's address. */
  useEffect(() => { finishSignIn().catch((e) => setNotice(said(e))) }, [])

  const count = lines.reduce((n, l) => n + l.qty, 0), total = lines.reduce((n, l) => n + l.qty * (goods?.products.find((p) => p.id === l.id)?.price ?? 0), 0)
  const unpaid = orders.find((o) => o.status === 'PENDING')
  return (
    <section className="scene scene-market stall">
      <div className="wrap">
        <div className="stall-head">
          <div>
            <p className="eyebrow">Store</p>
            <h1>The night market</h1>
            <p className="stall-lead">Order here, pay by bank transfer and collect your items at Tam{'\u00a0'}Chúc.</p>
          </div>
          <Art name="market" className="stall-row" style={{ position: 'relative' }} />
        </div>
        {notice && <p className="stall-notice" role="alert">{notice}</p>}
        {failed && <p className="stall-notice" role="alert">{failed} <button type="button" className="shop-link" onClick={load}>Try again</button></p>}
        {!goods && !failed && <p role="status">Opening the stalls</p>}
        {goods && (
          <div className="stall-grid">
            <div>
              <div className="wares">{goods.products.map((p) => <Ware key={p.id} p={p} sizes={goods.sizes} qty={lines.filter((l) => l.id === p.id).reduce((n, l) => n + l.qty, 0)} />)}</div>
              {goods.products.some((p) => !p.image) && <p className="stall-fine">The drawings hold the place of the photos. They are not the final designs.</p>}
              {goods.products.some((p) => p.type === 'sizes') && <SizeChart />}
            </div>
            <div className="slip-side" ref={slip}>
              {(count > 0 || !orders.length) && <Order lines={lines} products={goods.products} onPlaced={setFresh} />}
              {orders.map((o) => <Pay key={o.code} o={o} fresh={o.code === fresh} />)}
            </div>
          </div>
        )}
      </div>
      {goods && (count > 0 || unpaid) && (
        <button type="button" className="slip-bar" onClick={() => slip.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })}>
          <span>{count ? `${count} ${count === 1 ? 'item' : 'items'}, ${vnd(total)}` : `To transfer: ${vnd(unpaid!.amount)}`}</span><strong>{count ? 'View order' : 'View details'}</strong>
        </button>
      )}
    </section>
  )
}
