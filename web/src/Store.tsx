import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import { ApiError, apiJson } from './api'
import { fixSocialLink, socialLinkError } from './formHelp'
import { Art } from './ui'
import { SizeTable } from './SizeChart'
import {
  askForLink, basket, clearBasket, clock, dayClock, extraOf, finishSignIn, forgetOrder, inBasket, isCombo, keepOrder, mine, placed, preview, put, serverSaid, session, signOut, updateOrder, useSecond, vnd, worth,
  type Campaign, type Campaigns, type Combo, type Line, type Placed, type Product,
  type Stage,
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

/* ---------- items ---------- */
const ZOOM = 2.6, GLASS = 80 /* magnification, and radius of the loupe in px */

function Modal({ title, onClose, className = '', children }: { title: string; onClose: () => void; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className={`shop-dialog ${className}`} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      {children}
      <button type="button" className="modal-x" aria-label="Close" onClick={onClose}>×</button>
    </dialog>
  )
}

/* The picture, with a loupe that follows the pointer so every stitch and print can be checked up close. */
function Lens({ children }: { children: ReactNode }) {
  const glass = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null)
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || !glass.current || !inner.current) return
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
    glass.current.style.transform = `translate(${x - GLASS}px, ${y - GLASS}px)`
    const nat = inner.current.querySelector('img')?.naturalWidth || 0, zoom = nat ? Math.max(1.5, Math.min(ZOOM, nat / r.width)) : ZOOM /* never magnify past the photo's own pixels */
    inner.current.style.cssText = `width:${r.width}px;height:${r.height}px;transform:translate(${GLASS - x * zoom}px,${GLASS - y * zoom}px) scale(${zoom})`
    glass.current.dataset.on = '1'
  }
  const leave = () => { if (glass.current) delete glass.current.dataset.on }
  return (
    <div className="ware-stage">
      <div className="lens" onPointerMove={move} onPointerDown={move} onPointerLeave={leave} onPointerCancel={leave}>
        <div className="lens-base">{children}</div>
        <div className="lens-glass" ref={glass} aria-hidden="true"><div className="lens-inner" ref={inner}>{children}</div></div>
      </div>
    </div>
  )
}

/* Taken off the shelf for now. Add an id here to hide a product, remove it to bring it back. The catalog and the cart still know them. */
const HIDDEN = ['tshirt', 'premium']

function Ware({ p, sizes: all, qty }: { p: Product; sizes: string[]; qty: number }) {
  const sizes = p.sizes ?? all
  const [size, setSize] = useState(''), [ask, setAsk] = useState(false), [added, setAdded] = useState(''), [chart, setChart] = useState(false), sized = p.type === 'sizes'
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
  /* Each card rises into place the first time it scrolls into view, like the other pages. */
  const card = useRef<HTMLElement>(null), [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const el = card.current
    if (seen || !el) return
    const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); o.disconnect() } }, { threshold: 0.12 })
    o.observe(el)
    return () => o.disconnect()
  }, [seen])
  return (
    <article ref={card} className={`${qty ? 'ware ware-in' : 'ware'} ${seen ? 'ware-up' : 'ware-wait'}`}>
      <span className="ware-peg" aria-hidden="true" />
      <Lens>{p.image ? <img className="ware-photo" src={p.image} alt="" loading="lazy" draggable={false} /> : <Drawing p={p} />}</Lens>
      {p.tag && <span className="ware-flag">{p.tag}</span>}
      <h3>{p.name}</h3>
      {(sized || qty > 0) && <p className="ware-tags">
        {sized && <span>{`Sizes ${sizes[0]} to ${sizes[sizes.length - 1]}`}</span>}
        {qty > 0 && <span className="ware-mine">In your order: {qty}</span>}
      </p>}
      {p.blurb && <p className="ware-blurb">{p.blurb}</p>}
      {sized && (
        <div className="sizes">
          <div className="sizes-head">
            <span id={`size-${p.id}`}>Size{size && <>: <b>{size}</b></>}</span>
            <button type="button" className="sizing" onClick={() => setChart(true)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="8" width="19" height="8" rx="1" /><path d="M6 8v3M10 8v4M14 8v3M18 8v4" /></svg>Sizing
            </button>
          </div>
          <div role="radiogroup" aria-labelledby={`size-${p.id}`} aria-describedby={ask ? `ask-${p.id}` : undefined} className="size-tiles">
            {sizes.map((s) => (
              <label key={s}>
                <input type="radio" name={`size-${p.id}`} checked={size === s} onChange={() => { setSize(s); setAsk(false) }} />
                <span>{s}</span>
              </label>
            ))}
          </div>
          {Object.entries(p.sizeExtra ?? {}).map(([s, n]) => <p className="ware-extra" key={s}>Size {s}: +{vnd(n)}</p>)}
          {ask && <p className="ware-ask" id={`ask-${p.id}`} role="alert">Choose a size first.</p>}
        </div>
      )}
      <div className="ware-foot">
        <strong>{vnd(p.price + extraOf(p, size))}</strong>
        <button type="button" className={added ? 'shop-btn is-added' : 'shop-btn'} onClick={add} aria-label={`Add ${p.name} to your cart`}>{added || (qty ? 'Add another' : 'Add to cart')}</button>
      </div>
      <span className="sr-only" role="status">{added && `${p.name}. ${added}.`}</span>
      {chart && (
        <Modal title="Size Guide" onClose={() => setChart(false)} className="drawer">
          <div className="size-chart sizing-sheet">
            <h2>Size Guide</h2>
            <p>{size ? `Your size ${size} is marked.` : 'Find your size by height and weight.'} {p.id === 'jersey' ? 'Jersey' : 'Shirt'} measurements in cm.</p>
            <SizeTable mark={size} jersey={p.id === 'jersey'} />
          </div>
        </Modal>
      )}
    </article>
  )
}

/* ---------- combos ---------- */
/* A set of items at one price. It stays out of the page until an admin has turned one on. */
function ComboCard({ c, products, sizes, taken }: { c: Combo; products: Product[]; sizes: string[]; taken: boolean }) {
  const pieces = c.items.flatMap((i) => Array.from({ length: i.qty }, () => i)), shirts = pieces.filter((i) => i.type === 'sizes')
  const [picked, setPicked] = useState<string[]>(() => shirts.map(() => '')), [ask, setAsk] = useState(false), [added, setAdded] = useState(false)
  useEffect(() => {
    if (!added) return
    const t = window.setTimeout(() => setAdded(false), 2200)
    return () => window.clearTimeout(t)
  }, [added])
  const extra = shirts.reduce((n, s, k) => n + extraOf(products.find((p) => p.id === s.id), picked[k]), 0)
  const gone = c.left === 0, off = c.listPrice > c.price ? Math.round((1 - c.price / c.listPrice) * 100) : 0
  const add = () => {
    if (picked.some((x) => !x)) return setAsk(true)
    basket.set([...basket.get().filter((l) => l.id !== c.id), { id: c.id, sizes: picked, qty: 1 }])
    setAdded(true)
  }
  const shown = c.items.map((i) => products.find((p) => p.id === i.id)).filter((p): p is Product => !!p)
  return (
    <article className={taken ? 'ware ware-in combo' : 'ware combo'}>
      <span className="ware-peg" aria-hidden="true" />
      <p className="combo-tags"><span className="combo-chip">Combo{c.left != null ? ` · ${c.left} ${c.left === 1 ? 'slot' : 'slots'} left` : ''}</span>{off > 0 && <span className="combo-chip combo-off">{off}% off</span>}</p>
      <div className="combo-pic">
        {c.image ? <img className="ware-photo" src={c.image} alt="" loading="lazy" draggable={false} /> : shown.slice(0, 4).map((p) => <span key={p.id}>{p.image ? <img className="ware-photo" src={p.image} alt="" loading="lazy" draggable={false} /> : <Drawing p={p} />}</span>)}
      </div>
      <h3>{c.name}</h3>
      {c.blurb && <p className="ware-blurb">{c.blurb}</p>}
      <ul className="combo-items">{c.items.map((i) => <li key={i.id}><span><b>{i.qty} ×</b> {i.name}</span></li>)}</ul>
      {shirts.map((s, n) => (
        <div className="sizes" key={n}>
          <div className="sizes-head"><span id={`cs-${c.id}-${n}`}>{shirts.length > 1 ? `${s.name} ${n + 1}, size` : `${s.name}, size`}{picked[n] && <>: <b>{picked[n]}</b></>}</span></div>
          <div role="radiogroup" aria-labelledby={`cs-${c.id}-${n}`} className="size-tiles">
            {(products.find((x) => x.id === s.id)?.sizes ?? sizes).map((z) => (
              <label key={z}><input type="radio" name={`cs-${c.id}-${n}`} checked={picked[n] === z} onChange={() => { setPicked(picked.map((x, k) => (k === n ? z : x))); setAsk(false) }} /><span>{z}</span></label>
            ))}
          </div>
        </div>
      ))}
      {ask && <p className="ware-ask" role="alert">Choose a size for each shirt first.</p>}
      <div className="ware-foot">
        <span className="combo-price"><strong>{vnd(c.price + extra)}</strong>{off > 0 && <s>{vnd(c.listPrice + extra)}</s>}</span>
        <button type="button" className={added ? 'shop-btn is-added' : 'shop-btn'} disabled={gone} onClick={add} aria-label={`Add ${c.name} to your cart`}>{gone ? 'Sold out' : added ? 'Added' : taken ? 'Change' : 'Add to cart'}</button>
      </div>
      <span className="sr-only" role="status">{added && `${c.name} added.`}</span>
    </article>
  )
}

/* ---------- vouchers ---------- */
function Until({ to }: { to: number }) {
  const left = Math.max(0, to - useSecond(true)), s = Math.floor(left / 1000), two = (n: number) => String(n).padStart(2, '0')
  if (left > 86_400_000) return <>{dayClock(to)}</>
  return <span className="until">{s >= 3600 && `${Math.floor(s / 3600)}:`}{two(Math.floor(s / 60) % 60)}:{two(s % 60)}</span>
}

function Lantern({ data, products, onChanged, onSignIn }: { data: Campaigns; products: Product[]; onChanged: () => void; onSignIn: () => void }) {
  const me = session.use(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const kept = data.myVoucher && !data.myVoucher.used && !data.myVoucher.expired ? data.myVoucher : null
  /* The round that is on; else a voucher still to be used; else the next round. */
  const c = data.current ?? kept?.campaign ?? data.next
  if (!c) return null
  const live = c !== data.next, own = c.myVoucher ?? (kept?.campaignId === c.id ? kept : null), names = c.productIds?.map((id) => products.find((p) => p.id === id)?.name ?? id)
  const take = async () => {
    if (!me) return onSignIn()
    setBusy(true)
    setError('')
    try {
      await apiJson('POST', `/api/merch/campaigns/${c.id}/claim`, {}, mine())
    } catch (e) {
      setError(said(e))
    }
    setBusy(false)
    onChanged()
  }
  let answer: ReactNode
  if (own?.used) answer = <p><strong>You used your voucher</strong> in order {own.usedOrder}.</p>
  else if (own) answer = <p><strong>Your voucher is ready.</strong> It is taken off your order below, until {dayClock(own.expiresAt)}.</p>
  else if (!live) answer = <>
    <p className="lantern-when">Opens in <Until to={c.startsAt} /></p>
    {me ? <p>You are signed in. The button appears here at {clock(c.startsAt)}.</p> : <button type="button" className="shop-btn shop-btn-gold" onClick={onSignIn}>Sign in to be ready</button>}
  </>
  else if (!c.remaining) answer = <p><strong>All {c.total} vouchers are taken.</strong>{data.next && ` The next round opens at ${dayClock(data.next.startsAt)}.`}</p>
  else answer = <>
    <button type="button" className="shop-btn shop-btn-gold lantern-take" disabled={busy} onClick={take}>{busy ? 'Taking it' : me ? 'Take a voucher' : 'Sign in to take a voucher'}</button>
    <p className="lantern-left"><strong>{c.remaining} of {c.total}</strong> left. Closes in <Until to={c.endsAt} />.</p>
  </>
  return (
    <section className={live ? 'lantern lantern-lit' : 'lantern'} aria-labelledby="lantern-title">
      <Art name="lantern" className="lantern-art" style={{ position: 'static' }} />
      <div className="lantern-what">
        <h2 id="lantern-title">{c.name}</h2>
        <p className="lantern-worth">{worth(c)}</p>
        <p>{names ? `For ${names.join(', ')}` : 'For every item'}{c.minAmount ? `, from ${vnd(c.minAmount)}` : ''}. One voucher per person.</p>
      </div>
      <div className="lantern-do" aria-live="polite">{answer}{error && <p className="lantern-error" role="alert">{error}</p>}</div>
    </section>
  )
}

function SignIn({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), me = session.use()
  const [email, setEmail] = useState(''), [sent, setSent] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal() }, [])
  /* The link was opened in another tab of this browser: this tab is signed in too. */
  useEffect(() => { if (me) onClose() }, [me, onClose])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await askForLink(email.trim())
      setSent(email.trim())
    } catch (x) {
      setError(said(x))
    }
    setBusy(false)
  }
  return (
    <dialog ref={ref} className="shop-dialog" aria-labelledby="signin-title" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div>
        <h2 id="signin-title">{sent ? 'Check your inbox' : 'Sign in for vouchers'}</h2>
        {sent ? (
          <>
            <p>A sign-in link is on its way to <strong>{sent}</strong>. Open it in this browser. It works once, for 15 minutes.</p>
            <div className="shop-row"><button type="button" className="shop-btn" onClick={onClose}>Back to the shop</button><button type="button" className="shop-link" onClick={() => setSent('')}>Use another e-mail</button></div>
          </>
        ) : (
          <form onSubmit={send}>
            <p>A voucher belongs to one e-mail address. There is no password: we send you a link.</p>
            <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            {error && <p className="shop-error" role="alert">{error}</p>}
            <div className="shop-row"><button className="shop-btn" disabled={busy}>{busy ? 'Sending' : 'Send me a link'}</button><button type="button" className="shop-link" onClick={onClose}>Not now</button></div>
          </form>
        )}
      </div>
    </dialog>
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

const LABEL: Record<Stage, string> = { awaiting: 'Awaiting transfer', proof: 'Proof received', paid: 'Paid', completed: 'Order placed', cancelled: 'Cancelled' }
/** An order is named by what is in it, so no one has to remember a code. */
const mineName = (o: Placed) => { const n = o.items.map((l) => l.name); return n.length > 1 ? `${n[0]} and ${n.length - 1} more` : n[0] ?? 'Order' }
const STEPS: { stage: Stage; label: string }[] = [{ stage: 'awaiting', label: 'Awaiting transfer' }, { stage: 'proof', label: 'Proof received' }, { stage: 'paid', label: 'Paid' }, { stage: 'completed', label: 'Order placed' }]
const stageOf = (o: Placed): Stage => o.stage ?? (o.status === 'PAID' ? 'paid' : o.status === 'PENDING' ? 'awaiting' : 'cancelled')
const SAY: Record<Stage, string> = { awaiting: 'Transfer the amount below, then add your proof of payment and confirm the order.', proof: 'We have your receipt. We confirm it by hand, usually within a day.', paid: 'Payment confirmed. We are placing your order.', completed: 'Your order is placed. Collect it at the merchandise desk during the conference.', cancelled: 'This order was cancelled.' }
/** Photos from a phone are large: one over 1.5 MB is shrunk to a 1600 px JPEG before it is sent. */
async function shrink(f: File): Promise<Blob> {
  if (!f.type.startsWith('image/') || f.size < 1_500_000) return f
  try {
    const bmp = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas')
    c.width = Math.round(bmp.width * k)
    c.height = Math.round(bmp.height * k)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? f), 'image/jpeg', 0.82))
  } catch { return f }
}

function Pay({ o, fresh }: { o: Placed; fresh: boolean }) {
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (fresh) head.current?.focus() }, [fresh])
  const code = o.code, token = o.token, stage = stageOf(o), cancelled = stage === 'cancelled'
  const [sending, setSending] = useState(false), [problem, setProblem] = useState(''), [file, setFile] = useState<File | null>(null), [shot, setShot] = useState('')
  useEffect(() => {
    if (!file?.type.startsWith('image/')) { setShot(''); return }
    const url = URL.createObjectURL(file)
    setShot(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const take = (r: { order: Pick<Placed, 'status' | 'stage' | 'hasProof'> }) => {
    const cur = placed.get().find((x) => x.code === code)
    if (cur && (cur.status !== r.order.status || cur.stage !== r.order.stage || cur.hasProof !== r.order.hasProof)) updateOrder(code, { status: r.order.status, stage: r.order.stage, hasProof: r.order.hasProof })
  }
  const check = useCallback(async () => {
    try { take(await apiJson('GET', `/api/merch/orders/${code}/status`, undefined, { 'X-Order-Token': token })) } catch { /* the next look answers */ }
  }, [code, token])
  useEffect(() => {
    if (stage === 'completed' || cancelled) return
    const look = () => { if (document.visibilityState === 'visible') void check() }
    look()
    const i = window.setInterval(look, 45_000)
    document.addEventListener('visibilitychange', look)
    return () => { window.clearInterval(i); document.removeEventListener('visibilitychange', look) }
  }, [check, stage, cancelled])
  const send = async () => {
    if (!file) { setProblem('Add a photo or PDF of your receipt first.'); return }
    setSending(true)
    setProblem('')
    try { take(await apiJson('POST', `/api/merch/orders/${code}/proof`, await shrink(file), { 'X-Order-Token': token })); setFile(null) } catch (x) { setProblem(said(x)) }
    setSending(false)
  }
  const at = STEPS.findIndex((s) => s.stage === stage)
  const details = o.bank.accountNo ? (
    <>
      {o.bank.vietQrPayload && <Qr data={o.bank.vietQrPayload} />}
      <dl className="slip-rows">
        <div><dt>Transfer content</dt><dd><strong>{o.bank.memo}</strong></dd><Copy text={o.bank.memo} what="transfer content" /></div>
        <div><dt>Amount</dt><dd>{vnd(o.amount)}</dd><Copy text={String(o.amount)} what="amount" /></div>
        <div><dt>Account</dt><dd>{o.bank.accountNo}<small>{o.bank.bankId}, {o.bank.accountName}</small></dd><Copy text={o.bank.accountNo} what="account number" /></div>
      </dl>
      <p className="slip-note">Keep the transfer content as it is: it is how we find your payment.</p>
    </>
  ) : <p>Your order is saved. Write to <a href={`mailto:${HELP}?subject=${o.code}`}>{HELP}</a> for the payment details.</p>
  return (
    <section className="slip" aria-labelledby={`pay-${code}`}>
      <h2 className="pay-title" id={`pay-${code}`} ref={head} tabIndex={-1}>{cancelled ? 'Cancelled' : STEPS[at].label}</h2>
      {!cancelled && <ol className="pay-steps" aria-label="Order progress">{STEPS.map((s, i) => <li key={s.stage} aria-current={i === at ? 'step' : undefined} data-done={i <= at}>{s.label}</li>)}</ol>}
      <p role="status">{SAY[stage]}</p>
      {stage === 'awaiting' && details}
      {(stage === 'awaiting' || stage === 'proof') && (
        <section className="pay-proof" aria-labelledby={`proof-${code}`}>
          <h3 id={`proof-${code}`}>{stage === 'proof' ? 'Send another receipt' : 'Submit your proof of payment'}</h3>
          <p>{stage === 'proof' ? 'Only if the first one was wrong or unclear. The new file replaces it.' : 'A screenshot or photo of your transfer receipt. JPG, PNG or PDF, up to 5 MB.'}</p>
          <label className={`proof-pick${file ? ' has-file' : ''}`}>
            <input type="file" accept="image/*,application/pdf" disabled={sending} aria-describedby={problem ? `proof-err-${code}` : undefined} onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setProblem('') } e.target.value = '' }} />
            {shot && <img src={shot} alt="Your receipt" onError={() => setShot('')} />}
            <span className="proof-btn">{file ? 'Replace' : 'Choose file'}</span>
            <span className="proof-name">{file ? file.name : 'No file chosen yet'}</span>
          </label>
          {problem && <p className="shop-error" id={`proof-err-${code}`} role="alert">{problem}</p>}
          {(stage === 'awaiting' || file) && <button type="button" className="shop-btn proof-send" disabled={sending} onClick={() => void send()}>{sending ? 'Sending…' : stage === 'proof' ? 'Send the new receipt' : 'Confirm order'}</button>}
        </section>
      )}
      {stage === 'proof' && <details className="slip-items"><summary>Transfer again</summary>{details}</details>}
      {(stage === 'paid' || stage === 'completed') && <details className="slip-items"><summary>Show the transfer details again</summary>{details}</details>}
      <details className="slip-items">
        <summary>What is in this order</summary>
        <ul>{o.items.map((l, i) => <li key={i}><span>{l.qty} × {l.name}{l.size && `, ${l.size}`}{l.detail && <small>{l.detail}</small>}</span><span>{vnd(l.price * l.qty)}</span></li>)}{o.discount > 0 && <li><span>Voucher</span><span>−{vnd(o.discount)}</span></li>}</ul>
      </details>
      <button type="button" className="shop-link" onClick={() => { if (stage !== 'awaiting' || window.confirm('This order stays valid, but this page stops showing its payment details. Note the transfer content first.')) forgetOrder(o.code) }}>Hide this order</button>
    </section>
  )
}

/* The same list the registration uses (site-config entities). */
const LCS = ['Hanoi', 'FHN', 'NEU', 'Danang', 'HCMC', 'FHCMC', 'HCME', 'HCMS', 'Cantho', 'International entity', 'Conference Team', 'MC Team', 'Alumni']
const FUNCTIONS = ['YE (Youth Engagement)', 'iGV (incoming Global Volunteer)', 'iGT (incoming Global Talent/Teacher)', 'oGV (outgoing Global Volunteer)', 'oGTa (outgoing Global Talent)', 'F&L (Finance & Legality)', 'TM (Talent Management)', 'ER/BD/BrD/PD (External Relations)', 'EwA (Engagement with AIESEC)', 'LC/OE President', 'Conference Team / MC Vietnam']

function Order({ lines, products, combos, campaign: owned, onChanged, onPlaced }: { onPlaced: (code: string) => void; lines: Line[]; products: Product[]; combos: Combo[]; campaign: { rule: Campaign; code: string } | null; onSignIn: () => void; onChanged: () => void }) {
  const me = session.use()
  /* A voucher is taken from the code alone: typed once, it is looked up and applied. One taken while signed in is applied by itself. */
  const [typed, setTyped] = useState(''), [applied, setApplied] = useState<{ rule: Campaign; code: string } | null>(null), [vBusy, setVBusy] = useState(false), [vError, setVError] = useState('')
  const campaign = applied ?? owned
  const useCode = async () => {
    setVBusy(true)
    setVError('')
    try {
      const r = await apiJson<{ code: string; rule: Campaign }>('POST', '/api/merch/vouchers/check', { code: typed.trim() })
      setApplied({ code: r.code, rule: r.rule })
      setTyped('')
    } catch (x) { setVError(said(x)) }
    setVBusy(false)
  }
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState(''), [lc, setLc] = useState(''),
    [facebook, setFacebook] = useState(''), [fn, setFn] = useState(''), [registered, setRegistered] = useState<'' | 'yes' | 'no'>(''), [vat, setVat] = useState(false), [vatKind, setVatKind] = useState<'person' | 'company'>('person'),
    [vatCompany, setVatCompany] = useState(''), [vatTaxCode, setVatTaxCode] = useState(''), [vatAddress, setVatAddress] = useState(''), [vatEmail, setVatEmail] = useState(''), [remark, setRemark] = useState(''), [checked, setChecked] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const full = lines.flatMap((l) => {
    const p = products.find((x) => x.id === l.id), c = p ? undefined : combos.find((x) => x.id === l.id)
    if (p) return [{ ...l, name: p.name, price: p.price + extraOf(p, l.size) }]
    const shirts = c?.items.flatMap((i) => (i.type === 'sizes' ? Array.from({ length: i.qty }, () => products.find((x) => x.id === i.id)) : [])) ?? []
    return c ? [{ ...l, name: c.name, price: c.price + shirts.reduce((n, x, k) => n + extraOf(x, l.sizes?.[k]), 0) }] : []
  })
  const hasCombo = full.some((l) => isCombo(l.id))
  const sum = full.reduce((n, l) => n + l.price * l.qty, 0), cut = campaign && full.length && !hasCombo ? preview(campaign.rule, full) : null
  const order = async (e: FormEvent) => {
    e.preventDefault()
    const link = fixSocialLink(facebook), badLink = socialLinkError(link)
    if (badLink) return setError(`Social media profile: ${badLink}`)
    setBusy(true)
    setError('')
    try {
      const r = await apiJson<{ order: Omit<Placed, 'token' | 'bank'>; pollToken: string; paymentInstructions: Placed['bank'] }>('POST', '/api/merch/orders', {
        customer: { name: name.trim(), email: me?.email ?? email.trim(), phone: phone.trim(), lc: lc.trim(), facebook: link, function: fn, registered: registered === 'yes', remark: remark.trim(), vatInvoice: vat,
          ...(vat ? { vatIndividual: vatKind === 'person', vatCompany: vatCompany.trim(), vatTaxCode: vatKind === 'company' ? vatTaxCode.trim() : '', vatAddress: vatAddress.trim(), vatEmail: (vatEmail || me?.email || email).trim() } : {}) },
        items: full.map(({ id, size, sizes, qty }) => ({ id, size, sizes, qty })),
        ...(cut?.off ? { voucherCode: campaign!.code } : {}),
      }, mine())
      const { code, amount, subtotal, discount, status, stage, items } = r.order
      keepOrder({ code, amount, subtotal, discount, status, stage, items, token: r.pollToken, bank: r.paymentInstructions })
      clearBasket()
      setApplied(null)
      setChecked(false)
      onPlaced(code)
      onChanged()
    } catch (x) {
      setError(said(x))
      onChanged()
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
        {full.map((l) => <li key={l.id + (l.size ?? '') + (l.sizes ?? []).join()}><span>{l.name}{l.size && <small>Size {l.size}</small>}{l.sizes && l.sizes.length > 0 && <small>Sizes {l.sizes.join(', ')}</small>}</span>{isCombo(l.id) ? <button type="button" className="shop-link" aria-label={`Remove ${l.name}`} onClick={() => put(l, 0)}>Remove</button> : <Count line={{ id: l.id, ...(l.size ? { size: l.size } : {}), qty: l.qty }} name={l.name} />}<span className="slip-price">{vnd(l.price * l.qty)}</span></li>)}
      </ul>
      {cut && cut.off > 0 && <p className="slip-sum"><span>Voucher, {worth(campaign!.rule)}</span><span>−{vnd(cut.off)}</span></p>}
      {cut?.why && <p className="slip-note">{cut.why}</p>}
      {hasCombo && campaign && <p className="slip-note">A voucher does not apply to a combo. Take the combo out to use it.</p>}
      <p className="slip-sum slip-total"><span>Total</span><strong>{vnd(sum - (cut?.off ?? 0))}</strong></p>
      <form onSubmit={order}>
        <label>Full name<input required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Local committee (LC)<select required value={lc} onChange={(e) => setLc(e.target.value)}><option value="">Choose one</option>{LCS.map((c) => <option key={c}>{c}</option>)}</select></label>
        {me ? <p className="slip-me"><span>{me.email}</span><button type="button" className="shop-link" onClick={signOut}>Sign out</button></p>
          : <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>}
        <label>Phone number<input type="tel" required maxLength={30} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label>Social media profile link<input inputMode="url" required maxLength={200} placeholder="https://facebook.com/yourname" value={facebook} onChange={(e) => setFacebook(e.target.value)} onBlur={() => setFacebook(fixSocialLink(facebook))} /><small>Facebook, Instagram or any other platform.</small></label>
        <label>Your function in AIESEC<select required value={fn} onChange={(e) => setFn(e.target.value)}><option value="">Choose one</option>{FUNCTIONS.map((f) => <option key={f} value={f}>{f.startsWith('ER/') ? 'ER/BD/Brand/Marketing' : f}</option>)}</select><small>Alumni: choose your last function.</small></label>
        <fieldset className="choice"><legend>Have you registered for ILEAD 2027?</legend>
          <label><input type="radio" name="registered" required checked={registered === 'yes'} onChange={() => setRegistered('yes')} />Yes</label>
          <label><input type="radio" name="registered" required checked={registered === 'no'} onChange={() => setRegistered('no')} />No</label>
        </fieldset>
        <fieldset className="choice"><legend>Do you want a VAT invoice?</legend>
          <label><input type="radio" name="vat" checked={!vat} onChange={() => setVat(false)} />No</label>
          <label><input type="radio" name="vat" checked={vat} onChange={() => setVat(true)} />Yes</label>
        </fieldset>
        {vat && (
          <div className="vat-box">
            <p className="slip-note">An invoice cannot be changed once issued, so fill in complete and accurate details, in Vietnamese.</p>
            <fieldset className="choice"><legend>The invoice is for</legend>
              <label><input type="radio" name="vatkind" checked={vatKind === 'person'} onChange={() => setVatKind('person')} />An individual</label>
              <label><input type="radio" name="vatkind" checked={vatKind === 'company'} onChange={() => setVatKind('company')} />A company</label>
            </fieldset>
            <label>{vatKind === 'person' ? 'Full name on the invoice' : 'Company name'}<input required maxLength={160} value={vatCompany} onChange={(e) => setVatCompany(e.target.value)} /></label>
            {vatKind === 'company' && <label>Tax code (MST)<input required inputMode="numeric" pattern="[0-9 .\-]{10,20}" maxLength={20} value={vatTaxCode} onChange={(e) => setVatTaxCode(e.target.value)} /><small>10 digits, or 13 digits for a branch.</small></label>}
            <label>Address<textarea required rows={2} maxLength={300} value={vatAddress} onChange={(e) => setVatAddress(e.target.value)} /><small>The full address after the administrative merger. Example: 15 D5, Thanh My Tay Ward, HCMC.</small></label>
            <label>E-mail for the invoice<input type="email" required maxLength={120} placeholder={me?.email ?? (email || 'name@example.com')} value={vatEmail} onChange={(e) => setVatEmail(e.target.value)} /><small>Left empty, it goes to your e-mail above.</small></label>
          </div>
        )}
        <label>Anything to tell the Conference Team?<textarea rows={2} maxLength={1000} value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
        <label className="check"><input type="checkbox" required checked={checked} onChange={(e) => setChecked(e.target.checked)} />I have checked my items. An order cannot be altered or cancelled once placed.</label>
        {error && <p className="shop-error" role="alert">{error}</p>}
        <button className="shop-btn shop-btn-wide" disabled={busy}>{busy ? 'Placing your order' : 'Place order'}</button>
        <p className="slip-note">You pay by bank transfer on the next step, and collect at Tam Chúc.</p>
        {campaign ? <p className="slip-me"><span>Voucher {campaign.code} applied</span>{applied && <button type="button" className="shop-link" onClick={() => setApplied(null)}>Remove</button>}</p> : (
          <div className="voucher-box">
            <label>Voucher code<input value={typed} maxLength={40} autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (typed.trim()) void useCode() } }} /></label>
            <button type="button" className="shop-btn" disabled={vBusy || !typed.trim()} onClick={() => void useCode()}>{vBusy ? 'Checking' : 'Apply'}</button>
            {vError && <p className="shop-error" role="alert">{vError}</p>}
          </div>
        )}
      </form>
    </section>
  )
}

/* ---------- the page ---------- */
export function Shop() {
  const [goods, setGoods] = useState<{ sizes: string[]; products: Product[]; combos?: Combo[] } | null>(null), [failed, setFailed] = useState('')
  const [offers, setOffers] = useState<Campaigns | null>(null)
  const [signIn, setSignIn] = useState(false), [notice, setNotice] = useState('')
  const lines = basket.use(), orders = placed.use(), [fresh, setFresh] = useState(''), me = session.use(), [panel, setPanel] = useState<'' | 'cart' | 'orders'>(''), cart = panel !== ''

  const load = useCallback(() => {
    setFailed('')
    apiJson<{ sizes: string[]; products: Product[]; combos?: Combo[] }>('GET', '/api/merch/catalog').then(setGoods).catch((e) => setFailed(said(e)))
  }, [])
  const look = useCallback(() => apiJson<Campaigns>('GET', '/api/merch/campaigns', undefined, mine()).then((r) => {
    serverSaid(r.serverTime)
    setOffers(r)
  }).catch(() => {}), [])
  useEffect(load, [load])
  useEffect(() => { finishSignIn().then(() => look()).catch((e) => setNotice(said(e))) }, [look])
  useEffect(() => { void look() }, [me, look])
  /* Every 30 seconds while the page is open, and at the moment a round opens or closes (spread over 2 seconds, so not every visitor asks at once). */
  const edge = offers?.current?.endsAt ?? offers?.next?.startsAt ?? 0
  useEffect(() => {
    const visible = () => { if (document.visibilityState === 'visible') void look() }
    const i = window.setInterval(visible, 30_000), wait = edge && offers ? edge - offers.serverTime : 0
    const once = wait > 0 && wait < 86_400_000 ? window.setTimeout(visible, wait + 200 + Math.random() * 1800) : 0
    document.addEventListener('visibilitychange', visible)
    return () => { window.clearInterval(i); window.clearTimeout(once); document.removeEventListener('visibilitychange', visible) }
  }, [edge, offers, look])

  /* A combo that an admin turned off while it sat in the basket leaves the basket. */
  useEffect(() => {
    if (!goods) return
    const gone = basket.get().filter((l) => isCombo(l.id) && !goods.combos?.some((c) => c.id === l.id))
    if (gone.length) basket.set(basket.get().filter((l) => !gone.includes(l)))
  }, [goods, lines])
  const count = lines.reduce((n, l) => n + l.qty, 0)
  const v = offers?.myVoucher, own = v && !v.used && !v.expired ? { rule: v.campaign, code: v.code } : null, unpaid = orders.find((o) => o.status === 'PENDING')
  const close = useCallback(() => setSignIn(false), [])
  useEffect(() => {
    if (!cart) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel('') }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [cart])
  return (
    <section className="scene scene-market stall">
      <div className="wrap">
        <div className="stall-head">
          <div>
            <p className="eyebrow">Store</p>
            <h1>The night market</h1>
            <div className="stall-lead">
              <p>Welcome to the official ILEAD 2027 Merchandise Store!</p>
              <p>We believe that some of the best things we take away from a conference are the memories, the people we meet, and the little moments that stay with us long after it ends. And sometimes, it's the little things that help us hold on to those memories.</p>
              <p>Here, you'll find a collection of ILEAD 2027 merchandise made for you to bring a little piece of this journey home. Take your time to explore, find something you love, and place your order ahead of the conference. We'd love for you to have something that reminds you of the five days we get to share together.</p>
              <p>A little reminder before you check out: please double-check your selections, as all confirmed orders are final and cannot be modified or cancelled.</p>
              <p>We can't wait to welcome you home at ILEAD 2027!</p>
            </div>
          </div>
        </div>
        {notice && <p className="stall-notice" role="alert">{notice} Ask for a new link below.</p>}
        {offers && <Lantern data={offers} products={goods?.products ?? []} onChanged={() => void look()} onSignIn={() => setSignIn(true)} />}
        {failed && <p className="stall-notice" role="alert">{failed} <button type="button" className="shop-link" onClick={load}>Try again</button></p>}
        {!goods && !failed && <p role="status">Opening the stalls</p>}
        {goods && (
          <div className="stall-grid">
            <div>
              {!!goods.combos?.length && <>
                <h2 className="ware-group">Combo items</h2>
                <div className="wares">{goods.combos.map((c) => <ComboCard key={c.id} c={c} products={goods.products} sizes={goods.sizes} taken={lines.some((l) => l.id === c.id)} />)}</div>
              </>}
              <h2 className="ware-group">Individual items</h2>
              <div className="wares">{goods.products.filter((p) => !HIDDEN.includes(p.id)).map((p) => <Ware key={p.id} p={p} sizes={goods.sizes} qty={lines.filter((l) => l.id === p.id).reduce((n, l) => n + l.qty, 0)} />)}</div>
            </div>
          </div>
        )}
      </div>
      <Art name="market" className="stall-row stall-foot" style={{}} />
      {goods && createPortal(<div className="cart-root">
        <div className={cart ? 'cart-veil is-open' : 'cart-veil'} onClick={() => setPanel('')} />
        <div className="cart-dock">
          <button type="button" className="cart-fab" aria-expanded={panel === 'orders'} aria-controls="cart-drawer" onClick={() => setPanel(panel === 'orders' ? '' : 'orders')}>
            <span>Orders</span><b>{orders.length}</b>{unpaid && <i aria-label="An order waits for payment" />}
          </button>
          <button type="button" className="cart-fab" aria-expanded={panel === 'cart'} aria-controls="cart-drawer" onClick={() => setPanel(panel === 'cart' ? '' : 'cart')}>
            <span>Cart</span><b>{count}</b>
          </button>
        </div>
        <aside id="cart-drawer" className={cart ? 'slip-side is-open' : 'slip-side'} aria-label={panel === 'orders' ? 'Your orders' : 'Your cart'} aria-hidden={!cart} inert={!cart}>
              <div className="cart-top"><h2>{panel === 'orders' ? 'Orders' : 'Cart'}</h2><button type="button" className="shop-link" onClick={() => setPanel('')}>Close</button></div>
              {panel === 'cart' && (count > 0 || !orders.length) && <Order lines={lines} products={goods.products} combos={goods.combos ?? []} campaign={own} onSignIn={() => setSignIn(true)} onChanged={() => void look()} onPlaced={(c) => { setFresh(c); setPanel('orders') }} />}
              {panel === 'cart' && count === 0 && orders.length > 0 && <p className="slip-note">Your cart is empty. Pick items on the shelf, then come back here.</p>}
              {panel === 'orders' && !orders.length && <p className="slip-note">No orders yet. Once you place one, it appears here with its transfer details.</p>}
              {panel === 'orders' && orders.map((o) => (
                <details key={o.code} className="mine" open={o.status === 'PENDING' || o.code === fresh}>
                  <summary><span>{mineName(o)}</span><span className="mine-end"><b>{vnd(o.amount)}</b><i className={`mine-chip mine-${stageOf(o)}`}>{LABEL[stageOf(o)]}</i></span></summary>
                  <Pay o={o} fresh={o.code === fresh} />
                </details>
              ))}
            </aside>
      </div>, document.body)}
      {signIn && <SignIn onClose={close} />}
    </section>
  )
}
