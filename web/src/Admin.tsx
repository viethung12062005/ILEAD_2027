import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import DOMPurify from 'dompurify'
import { API_ORIGIN } from './api'

/* Internal admin page for OC F&L / OC Delegation. Reached only by /admin, not linked anywhere.
   The admin token lives in memory and sessionStorage only. It is never put in a URL, a log or an error message. */

const TOKEN_KEY = 'ilead_admin_token'
const NAME_KEY = 'ilead_admin_by'

let memoryToken = ''
try {
  memoryToken = sessionStorage.getItem(TOKEN_KEY) ?? ''
} catch {
  memoryToken = ''
}
const setToken = (t: string) => {
  memoryToken = t
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    /* sessionStorage unavailable: memory only */
  }
}

class ApiError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

let onUnauthorized: () => void = () => {}

async function api<T>(method: string, path: string, body?: unknown, tokenOverride?: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_ORIGIN}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${tokenOverride ?? memoryToken}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection and the API address above.')
  }
  let data: { ok?: boolean; error?: unknown; code?: unknown; fields?: Record<string, string> } | null = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  if (res.ok && data && data.ok !== false) return data as T
  if (res.status === 401) {
    if (tokenOverride === undefined) onUnauthorized()
    throw new ApiError(401, 'unauthorized', 'Your session ended. Sign in again.')
  }
  if (res.status === 404 && path.startsWith('/api/admin') && !(data && typeof data.code === 'string' && data.code !== 'not_found')) {
    if (!(data && typeof data.code === 'string')) throw new ApiError(404, 'admin_disabled', 'Admin is disabled on this server.')
  }
  const code = data && typeof data.code === 'string' ? data.code : 'error'
  const msg = data && typeof data.error === 'string' && data.error.length < 300 ? data.error : `Request failed (status ${res.status}).`
  const failure = new ApiError(res.status, code, msg)
  if (data && data.fields && typeof data.fields === 'object') failure.fields = data.fields
  throw failure
}

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong.')

/* ---------- types ---------- */
type Order = {
  code: string
  stage: string
  proofSubmitted: boolean
  transferContent: string
  amount: number
  packageId: string
  voucherCode: string | null
  name: string
  email: string
  createdAt: string | number
  paidAt: string | number | null
  cancelledAt?: number | null
  adjustments?: { total: number; active: number; cancellations: number }
  nation?: string
  overdue?: boolean
  dueAt?: string | null
  reviewedAt?: string | null
  reviewedBy?: string | null
  confirmedBy?: string | null
  paidMethod?: string | null
  paidReference?: string | null
  cancelRequestStatus?: 'pending' | 'approved' | 'declined' | null
  cancelRequestedAt?: string | null
  cancelRequestReason?: string | null
}
type OrderFile = { id: string | number; kind: string; contentType: string; size: number; url: string; expiresInSeconds: number; downloadName?: string; originalName?: string | null; nameOk?: boolean | null; expectedName?: string | null }
type Voucher = {
  code: string
  label: string
  type: 'unlock' | 'percent' | 'price' | 'amount'
  percent?: number | null
  amountOff?: number | null
  price?: { north?: number; south?: number; all?: number } | null
  appliesTo: string[]
  delegateTypes: string[]
  regions: string[] | null
  entities: string[] | null
  quota: number | null
  used: number
  left: number | null
  validFrom: string | null
  validUntil: string | null
  active: boolean
  updatedAt?: string
  updatedBy?: string | null
}

const STAGES = [
  ['in_review', 'In review'],
  ['awaiting_payment', 'Awaiting payment'],
  ['proof_submitted', 'Proof submitted'],
  ['paid', 'Paid'],
  ['overdue', 'Overdue'],
  ['cancel_requested', 'Cancel requests'],
  ['expired', 'Expired'],
] as const
const STAGE_LABEL: Record<string, string> = Object.fromEntries(STAGES)
/* Which stage tab carries which number from GET /api/admin/counts */
const COUNT_KEY: Record<string, string> = { in_review: 'inReview', awaiting_payment: 'awaitingPayment', proof_submitted: 'proofSubmitted', overdue: 'overdue', cancel_requested: 'cancelRequested' }
type Opts = { packages: { id: string; name: string; delegateType: string; needsVoucher: boolean }[]; entities: string[]; types: string[] }
type Preset = 'early' | 'ocip' | 'discountVn' | 'discountIdg' | 'discountAmount' | 'price' | 'custom'
const PRESETS: [Preset, string][] = [
  ['early', 'Early Bird'],
  ['ocip', 'OCIP for one LC'],
  ['discountVn', 'Discount % for Vietnamese delegates'],
  ['discountIdg', 'Discount % for IDG'],
  ['discountAmount', 'Discount fixed amount (VND)'],
  ['price', 'Fixed price'],
  ['custom', 'Custom'],
]
const vnd = (n: number) => `${new Intl.NumberFormat('en-US').format(n)} VND`
const when = (s: string | number | null | undefined) => (s == null || s === '' ? '' : typeof s === 'number' ? new Date(s).toISOString().replace('T', ' ').slice(0, 16) : s.replace('T', ' ').slice(0, 16))

/* ---------- small pieces ---------- */
function Status({ kind, children }: { kind: 'error' | 'ok' | 'info'; children: ReactNode }) {
  const mark = kind === 'error' ? 'Error: ' : kind === 'ok' ? 'Done: ' : ''
  return (
    <p className={`adm-msg adm-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span className="adm-vh">{mark}</span>
      {children}
    </p>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    } catch {
      window.prompt('Copy this text', text)
    }
  }
  return (
    <button type="button" className="adm-btn adm-small" onClick={copy} aria-label={`Copy ${label}`}>
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'adm-dialog adm-dialog-wide' : 'adm-dialog'} aria-labelledby="adm-dlg-title" onClose={onClose}>
      <div className="adm-dlg-head">
        <h2 id="adm-dlg-title" className="adm-h2">
          {title}
        </h2>
        {wide && (
          <button type="button" className="adm-btn adm-small" onClick={() => ref.current?.close()}>
            Close
          </button>
        )}
      </div>
      {children}
    </dialog>
  )
}

/* ---------- sign in ---------- */
type Role = 'owner' | 'promo' | 'dele' | 'fl'
const ROLE_LABEL: Record<Role, string> = { owner: 'Admin', promo: 'OC Promo', dele: 'OC Dele', fl: 'OC F&L' }
const ROLE_NOTE: Record<Role, string> = {
  owner: 'Everything, including settings and accounts',
  promo: 'Dashboard, analytics and vouchers',
  dele: 'Registrations, approvals, documents and the payment mail',
  fl: 'Registrations and finance: confirm payments, fines and refunds'
}
type Me = { id?: number | null; email?: string; name: string; role: Role; roleLabel?: string; permissions?: string[]; legacyToken?: boolean }
const can = (me: Me, perm: string) => me.role === 'owner' || !!me.permissions?.includes(perm)
/* The signed-in account, for hiding buttons its role cannot use. The server refuses them anyway (default deny); this only keeps the screen honest. */
let activeMe: Me | null = null
const may = (perm: string) => !!activeMe && can(activeMe, perm)

function Brand({ large }: { large?: boolean }) {
  return (
    <div className={large ? 'adm-brand adm-brand-lg' : 'adm-brand'}>
      <span className="adm-mark" aria-hidden="true">
        I
      </span>
      <div>
        <strong>ILEAD 2027</strong>
        <small>Admin</small>
      </div>
    </div>
  )
}

function SignIn({ notice, onDone }: { notice: string; onDone: (me: Me) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!email.trim() || !password) return setErr('Enter your user and password.')
    setBusy(true)
    try {
      const r = await api<{ token: string; user: Me }>('POST', '/api/admin/login', { email: email.trim(), password }, '')
      setToken(r.token)
      setPassword('')
      onDone(r.user)
    } catch (x) {
      setErr(x instanceof ApiError && x.status === 401 ? 'Wrong user or password.' : errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-auth">
      <form className="adm-auth-card" onSubmit={submit} noValidate>
        <Brand large />
        <h1 className="adm-h1">Sign in</h1>
        {notice && <Status kind="info">{notice}</Status>}
        <label htmlFor="adm-email">User</label>
        <input id="adm-email" type="text" autoCapitalize="none" spellCheck={false} autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="adm-password">Password</label>
        <input id="adm-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <Status kind="error">{err}</Status>}
        <button className="adm-btn adm-primary adm-wide" disabled={busy}>
          {busy ? 'Signing in' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}

/* ---------- orders ---------- */
/* Readable name for an upload kind: id_front, id_back_2, portrait_3 ... Members 2 and 3 carry a _2 or _3 suffix. */
function fileKindLabel(kind: string): string {
  const m = /^(id_front|id_back|portrait)(?:_([23]))?$/.exec(kind)
  if (!m) return kind.replace(/_/g, ' ')
  const base = m[1] === 'id_front' ? 'ID card, front' : m[1] === 'id_back' ? 'ID card, back' : 'Portrait'
  return m[2] ? `${base} (member ${m[2]})` : base
}

function OrderFiles({ code, refresh }: { code: string; refresh?: number }) {
  const [files, setFiles] = useState<OrderFile[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    setErr('')
    try {
      const r = await api<{ files: OrderFile[] }>('GET', `/api/admin/orders/${encodeURIComponent(code)}/files`)
      setFiles(r.files)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }, [code])
  useEffect(() => {
    void load()
  }, [load, refresh])
  return (
    <div className="adm-files">
      <h3 className="adm-h3">Files</h3>
      {err && <Status kind="error">{err}</Status>}
      {files === null && !err && <p className="adm-help">Loading files</p>}
      {files && files.length === 0 && <p className="adm-help">No files uploaded for this registration.</p>}
      {files && files.length > 0 && (
        <ul>
          {files.map((f) => (
            <li key={f.id}>
              <a href={f.url} target="_blank" rel="noopener noreferrer">
                {fileKindLabel(f.kind)}
                {f.downloadName ? `: ${f.downloadName}` : ''} (opens in a new tab)
              </a>{' '}
              <span className="adm-help">
                {f.contentType}, {Math.max(1, Math.round(f.size / 1024))} KB, link valid {Math.round(f.expiresInSeconds / 60)} min
              </span>
              {f.nameOk === false && (
                <p className="adm-msg adm-error">
                  File name does not follow the format. Uploaded as "{f.originalName || 'unknown'}", expected "{f.expectedName}".
                </p>
              )}
              {f.nameOk === true && <span className="adm-help"> File name OK.</span>}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="adm-btn adm-small" onClick={load} disabled={busy}>
        {busy ? 'Refreshing' : 'Refresh links'}
      </button>
    </div>
  )
}


/* Registration answers, read-only. Loaded only when the admin opens the section; never logged. */
const ANSWER_LABELS: [string, string][] = [
  ['date_of_birth', 'Date of birth'], ['gender', 'Gender'], ['gender_other', 'Gender (own words)'], ['id_number', 'National ID number'], ['social_link', 'Facebook link'],
  ['function', 'Function'], ['role', 'Role'], ['expected_role', 'Expected role'], ['why_attend', 'Why attend'], ['contribution', 'Contribution'],
  ['agenda_expectation', 'Agenda expectations'], ['tribe_expectation', 'Tribe expectations'], ['food_preference', 'Food preference'], ['medical', 'Medical conditions'],
  ['room_arrangement', 'Room arrangement'], ['emergency_contact', 'Emergency contact'], ['night_expectation', 'Night expectations'], ['night_suggestion', 'Night suggestion'],
  ['message', 'Message to the OC'], ['consent_at', 'Consent recorded at'],
]
/* The order window: everything about one order in one dialog. Facts, actions, files (with upload), answers (editable) and adjustments. */
const CORE_FIELDS = ['full_name', 'email', 'phone', 'entity', 'nation', 'role', 'tshirt_size', 'arrival', 'departure']
const LONG_FIELDS = new Set(['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'organizing_expectation', 'medical', 'emergency_contact', 'night_expectation', 'night_suggestion', 'join_fully_reason', 'newbie_letter', 'vat_information', 'message'])
const HIDE_FIELDS = new Set(['consent', 'form', 'ack_english', 'package', 'voucher_code', 'half', 'group_code'])
const FIELD_LABEL: Record<string, string> = {
  ...Object.fromEntries(ANSWER_LABELS),
  full_name: 'Full name', email: 'E-mail', phone: 'Phone', entity: 'Entity', nation: 'Nation', tshirt_size: 'T-shirt size', arrival: 'Arrival', departure: 'Departure',
  first_name: 'First name', surname: 'Surname', citizenship: 'Citizenship', aiesec_country: 'AIESEC country',
  arrive_date: 'Arrival date', arrive_time: 'Arrival time', leave_date: 'Departure date', leave_time: 'Departure time',
}
const labelOf = (k: string) => FIELD_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')
const WARN_TEXT: Record<string, string> = {
  topup_needed: 'The new package costs more. An "extra payment" entry was added to Adjustments for the OC to collect.',
  refund_needed: 'The new package costs less. A "refund" entry was added to Adjustments for the OC to pay back.',
  amount_changed: 'The registration amount changed.',
  approved_amount_changed: 'This registration was already approved. Check the new amount before confirming payment.',
  voucher_dropped: 'The voucher no longer applies to the new package and was removed.',
}
type EditChoices = {
  packages: { id: string; name: string; price: number; currency: string; halfChoice: boolean; standalone: boolean }[]
  halves: { id: string; name: string }[]
  packageLocked: boolean
  editableFields: string[]
  memberFields: string[]
  earlyBird?: { eligible: boolean; active: boolean; remaining: number; amount: number; baseAmount: number }
}
const money = (n: number, cur: string) => `${new Intl.NumberFormat('en-US').format(n)} ${cur}`

/* What can be added to an order depends on its type: an international order has a passport and a Newbie letter, a Vietnam order has the two sides of the ID card, and only a group order has files for members 2 and 3. */
function uploadKinds(international: boolean, members: number): [string, string][] {
  const out: [string, string][] = [['payment_proof', 'Payment proof']]
  if (international) {
    out.push(['id_front', 'Identity card'], ['passport', 'Passport'], ['portrait', 'Portrait'], ['newbie_letter', 'Newbie letter'])
    return out
  }
  out.push(['id_front', 'ID card, front'], ['id_back', 'ID card, back'], ['portrait', 'Portrait'])
  for (let n = 2; n <= Math.min(3, members + 1); n++) out.push([`id_front_${n}`, `ID card, front (member ${n})`], [`id_back_${n}`, `ID card, back (member ${n})`], [`portrait_${n}`, `Portrait (member ${n})`])
  return out
}

const fileSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function OrderUpload({ code, international, onDone }: { code: string; international: boolean; onDone: () => void }) {
  const [members, setMembers] = useState(0)
  const [kind, setKind] = useState('payment_proof')
  const [picked, setPicked] = useState<File | null>(null)
  useEffect(() => {
    let live = true
    api<{ registration: { members?: unknown } | null }>('GET', `/api/admin/orders/${encodeURIComponent(code)}/registration`)
      .then((r) => {
        const m = r.registration?.members
        if (live) setMembers(Array.isArray(m) ? m.length : 0)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [code])
  const kinds = uploadKinds(international, members)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const send = async () => {
    const f = picked
    if (!f) {
      setErr('Choose a file first.')
      return
    }
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${memoryToken}`, 'Content-Type': f.type || 'application/octet-stream' }
      if (/^[\x20-\x7e]{1,200}$/.test(f.name)) headers['X-File-Name'] = f.name
      const res = await fetch(`${API_ORIGIN}/api/admin/orders/${encodeURIComponent(code)}/files/${kind}`, { method: 'POST', headers, body: f, cache: 'no-store' })
      if (res.status === 401) {
        onUnauthorized()
        throw new ApiError(401, 'unauthorized', 'Your session ended. Sign in again.')
      }
      const data = await res.json().catch(() => null)
      if (!res.ok || (data && data.ok === false)) {
        throw new ApiError(res.status, 'error', data && typeof data.error === 'string' ? data.error : `Upload failed (status ${res.status}).`)
      }
      setMsg('File added.')
      setPicked(null)
      if (input.current) input.current.value = ''
      onDone()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-upload">
      <h3 className="adm-h3">Add a file</h3>
      <p className="adm-help">JPG, PNG or PDF, up to 10 MB. The file is stored with the registration and the change is written to its history.</p>
      <div className="adm-upload-row">
        <div className="adm-field">
          <label htmlFor={`adm-up-kind-${code}`}>Type</label>
          <select id={`adm-up-kind-${code}`} className="adm-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="adm-field adm-file-field">
          <span id={`adm-up-lab-${code}`}>File</span>
          <div className="adm-file">
            <input id={`adm-up-file-${code}`} ref={input} type="file" accept="image/jpeg,image/png,application/pdf" className="adm-vh" aria-labelledby={`adm-up-lab-${code}`} onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
            <label htmlFor={`adm-up-file-${code}`} className="adm-btn adm-small">
              {picked ? 'Change file' : 'Choose file'}
            </label>
            <span className={picked ? 'adm-file-name' : 'adm-file-name adm-muted'}>{picked ? `${picked.name} · ${fileSize(picked.size)}` : 'JPG, PNG or PDF'}</span>
          </div>
        </div>
        <button type="button" className="adm-btn adm-primary" onClick={send} disabled={busy || !picked}>
          {busy ? 'Uploading' : 'Upload'}
        </button>
      </div>
      {err && <Status kind="error">{err}</Status>}
      {msg && <Status kind="ok">{msg}</Status>}
    </div>
  )
}

function OrderFacts({ o }: { o: Order }) {
  return (
    <dl className="adm-dl adm-facts">
      <dt>Stage</dt>
      <dd>
        <StageChip o={o} />
      </dd>
      <dt>Package</dt>
      <dd>
        {o.packageId}
        {o.voucherCode ? `, voucher ${o.voucherCode}` : ''}
      </dd>
      <dt>Amount</dt>
      <dd>{vnd(o.amount)}</dd>
      <dt>Transfer content</dt>
      <dd>
        <span className="adm-tc">{o.transferContent}</span> <CopyButton text={o.transferContent} label={`transfer content for ${o.code}`} />
      </dd>
      {o.reviewedAt && (
        <>
          <dt>Approved</dt>
          <dd>
            {when(o.reviewedAt)}
            {o.reviewedBy ? ` by ${o.reviewedBy}` : ''}
          </dd>
        </>
      )}
      {o.dueAt && o.stage !== 'paid' && (
        <>
          <dt>Payment due</dt>
          <dd>{when(o.dueAt)}</dd>
        </>
      )}
      {o.paidAt && (
        <>
          <dt>Paid</dt>
          <dd>
            {when(o.paidAt)}
            {o.paidMethod ? ` (${o.paidMethod})` : ''}
            {o.confirmedBy ? ` confirmed by ${o.confirmedBy}` : ''}
            {o.paidReference ? `, ref ${o.paidReference}` : ''}
          </dd>
        </>
      )}
      {o.cancelRequestStatus && (
        <>
          <dt>Cancellation request</dt>
          <dd>
            {o.cancelRequestStatus}
            {o.cancelRequestedAt ? `, asked ${when(o.cancelRequestedAt)}` : ''}
            {o.cancelRequestReason ? `: ${o.cancelRequestReason}` : ''}
          </dd>
        </>
      )}
      {o.cancelledAt ? (
        <>
          <dt>Cancelled</dt>
          <dd>{when(o.cancelledAt)} (recorded by the OC; the registration itself is unchanged)</dd>
        </>
      ) : null}
      {o.adjustments && o.adjustments.total > 0 && (
        <>
          <dt>Adjustments</dt>
          <dd>
            {o.adjustments.active} active of {o.adjustments.total}
          </dd>
        </>
      )}
    </dl>
  )
}

function OrderDetails({ o, onEdited }: { o: Order; onEdited: (m: string) => void }) {
  const code = o.code
  const base = `/api/admin/orders/${encodeURIComponent(code)}`
  const [data, setData] = useState<Record<string, string> | null | undefined>(undefined)
  const [choices, setChoices] = useState<EditChoices | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [pkg, setPkg] = useState('')
  const [half, setHalf] = useState('')
  const [voucher, setVoucher] = useState('')
  const [eb, setEb] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState<string[] | null>(null)

  const loadAnswers = useCallback(async () => {
    try {
      const r = await api<{ registration: Record<string, string> | null }>('GET', `${base}/registration`)
      setData(r.registration)
    } catch (x) {
      setErr(errText(x))
    }
  }, [base])
  useEffect(() => {
    void loadAnswers()
  }, [loadAnswers])

  const startEdit = async () => {
    setBusy(true)
    setErr('')
    setSaved(null)
    try {
      const c = await api<EditChoices>('GET', `${base}/edit`)
      const d = data ?? {}
      const rank = (k: string) => (CORE_FIELDS.includes(k) ? CORE_FIELDS.indexOf(k) : 99)
      const keys = c.editableFields.filter((k) => CORE_FIELDS.includes(k) || (d[k] != null && d[k] !== '')).sort((a, b) => rank(a) - rank(b))
      const next: Record<string, string> = {}
      for (const k of keys) next[k] = d[k] == null ? '' : String(d[k])
      setChoices(c)
      setDraft(next)
      setPkg(o.packageId)
      setHalf(d.half ? String(d.half) : '')
      setVoucher(o.voucherCode ?? '')
      setEb(Boolean(c.earlyBird?.active))
      setReason('')
      setEditing(true)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const chosen = choices?.packages.find((p) => p.id === pkg)
  const save = async () => {
    if (!data || !choices) return
    const fields: Record<string, string> = {}
    for (const [k, v] of Object.entries(draft)) if (v !== String(data[k] ?? '')) fields[k] = v
    const body: Record<string, unknown> = {}
    if (Object.keys(fields).length) body.fields = fields
    if (!choices.packageLocked) {
      if (pkg !== o.packageId) body.package = pkg
      if (chosen?.halfChoice && (pkg !== o.packageId || half !== String(data.half ?? ''))) body.half = half
      if (voucher.trim() !== (o.voucherCode ?? '')) body.voucherCode = voucher.trim() || null
    }
    if (!Object.keys(body).length) {
      setErr('Nothing changed yet.')
      return
    }
    if (choices.earlyBird && eb !== choices.earlyBird.active) body.earlyBird = eb
    if (reason.trim()) body.note = reason.trim()
    setBusy(true)
    setErr('')
    try {
      const r = await api<{ warnings?: string[] }>('PATCH', base, body)
      setSaved(r.warnings ?? [])
      setEditing(false)
      await loadAnswers()
      onEdited(`Registration ${code} updated.`)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const shownKeys = data ? [...CORE_FIELDS.filter((k) => data[k]), ...ANSWER_LABELS.map(([k]) => k).filter((k) => data[k] && !CORE_FIELDS.includes(k)), ...Object.keys(data).filter((k) => data[k] && !CORE_FIELDS.includes(k) && !ANSWER_LABELS.some(([x]) => x === k) && !HIDE_FIELDS.has(k))] : []

  return (
    <div className="adm-files">
      <div className="adm-dlg-head">
        <h3 className="adm-h3">Registration answers</h3>
        {!editing && data && (
          <button type="button" className="adm-btn adm-small" onClick={startEdit} disabled={busy || !may('orders.manage')}>
            {busy ? 'Loading' : 'Edit registration'}
          </button>
        )}
      </div>
      {err && <Status kind="error">{err}</Status>}
      {saved && <Status kind="ok">Saved. The change is in the registration history.</Status>}
      {saved && saved.map((w) => <Status key={w} kind="info">{WARN_TEXT[w] ?? w}</Status>)}
      {data === undefined && !err && <p className="adm-help">Loading answers</p>}
      {data === null && <p className="adm-help">No answers stored for this registration.</p>}
      {data && !editing && (
        <dl className="adm-dl">
          {shownKeys.map((k) => (
            <Fragment key={k}>
              <dt>{labelOf(k)}</dt>
              <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{String(data[k])}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {data && editing && choices && (
        <form
          className="adm-edit"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {choices.packageLocked ? (
            <p className="adm-help">The package of a group or international registration cannot be changed here.</p>
          ) : (
            <fieldset className="adm-fieldset">
              <legend>Package</legend>
              <Field id={`adm-e-pkg-${code}`} label="Package">
                <select id={`adm-e-pkg-${code}`} value={pkg} onChange={(e) => setPkg(e.target.value)}>
                  {choices.packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({money(p.price, p.currency)})
                    </option>
                  ))}
                </select>
              </Field>
              {chosen?.halfChoice && (
                <Field id={`adm-e-half-${code}`} label="Half choice">
                  <select id={`adm-e-half-${code}`} value={half} onChange={(e) => setHalf(e.target.value)}>
                    <option value="">Choose</option>
                    {choices.halves.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field id={`adm-e-voucher-${code}`} label="Voucher code" help="Leave empty to remove the voucher.">
                <input id={`adm-e-voucher-${code}`} type="text" autoCapitalize="characters" spellCheck={false} value={voucher} onChange={(e) => setVoucher(e.target.value)} />
              </Field>
              {pkg !== o.packageId && chosen && (
                <p className="adm-summary">
                  Now {vnd(o.amount)}, new price {money(chosen.price, chosen.currency)} before any voucher. If the registration is paid or has a proof, the difference is added to Adjustments as a refund or an extra payment, handled by hand.
                </p>
              )}
            </fieldset>
          )}
          {choices.earlyBird && (choices.earlyBird.eligible || choices.earlyBird.active) && (
            <fieldset className="adm-fieldset">
              <legend>Early Bird</legend>
              <label className="adm-check">
                <input type="checkbox" checked={eb} onChange={(e) => setEb(e.target.checked)} />
                <span>Early Bird price for this registration</span>
              </label>
              <p className="adm-help">
                {choices.earlyBird.active ? 'This registration holds an Early Bird place.' : `${choices.earlyBird.remaining} Early Bird place${choices.earlyBird.remaining === 1 ? '' : 's'} left.`}
              </p>
              {eb !== choices.earlyBird.active && (
                <p className="adm-summary">
                  Now {vnd(o.amount)}, new price {vnd(eb ? choices.earlyBird.amount : choices.earlyBird.baseAmount)}. If the registration is paid or has a proof, the difference is added to Adjustments for the OC to {eb ? 'refund' : 'collect'}.
                </p>
              )}
            </fieldset>
          )}
          {Object.keys(draft).map((k) => (
            <Field key={k} id={`adm-e-${k}-${code}`} label={labelOf(k)}>
              {LONG_FIELDS.has(k) || draft[k].length > 80 ? (
                <textarea id={`adm-e-${k}-${code}`} rows={4} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
              ) : (
                <input id={`adm-e-${k}-${code}`} type="text" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
              )}
            </Field>
          ))}
          <Field id={`adm-e-reason-${code}`} label="Reason for the change (optional)" help="Kept in the registration history, not shown to the delegate.">
            <input id={`adm-e-reason-${code}`} type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="adm-actions">
            <button className="adm-btn adm-primary" disabled={busy}>
              {busy ? 'Saving' : 'Save changes'}
            </button>
            <button type="button" className="adm-btn" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function OrderWindow({ o, onClose, onChanged, onEdited }: { o: Order; onClose: () => void; onChanged: (m: string) => void; onEdited: (m: string) => void }) {
  const [files, setFiles] = useState(0)
  return (
    <Modal wide title={`Order ${o.code}`} onClose={onClose}>
      <p className="adm-sub">
        {o.name} · {o.email}
        {o.nation ? ` · ${o.nation}` : ''}
      </p>
      <OrderFacts o={o} />
      <OrderActions order={o} onChanged={onChanged} />
      <OrderDetails o={o} onEdited={onEdited} />
      <OrderFiles code={o.code} refresh={files} />
      {may('orders.manage') && <OrderUpload code={o.code} international={o.packageId === 'idg'} onDone={() => setFiles((n) => n + 1)} />}
      {o.stage !== 'in_review' && may('adjustments.view') && <OrderAdjustments code={o.code} />}
    </Modal>
  )
}

function CsvDownload() {
  const [full, setFull] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async () => {
    setBusy(true)
    setErr('')
    try {
      const res = await fetch(`${API_ORIGIN}/api/admin/orders/export.csv?stage=all${full ? '&full=1' : ''}`, { headers: { Authorization: `Bearer ${memoryToken}` }, cache: 'no-store' })
      if (res.status === 401) {
        onUnauthorized()
        throw new ApiError(401, 'unauthorized', 'Your session ended. Sign in again.')
      }
      if (!res.ok) throw new ApiError(res.status, 'error', `Export failed (status ${res.status}).`)
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = 'ilead-2027-registrations.csv'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-actions">
      <button type="button" className="adm-btn" onClick={run} disabled={busy}>
        {busy ? 'Preparing CSV' : 'Download CSV'}
      </button>
      <label className="adm-check">
        <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Include ID number, date of birth, emergency contact and medical notes
      </label>
      {err && <Status kind="error">{err}</Status>}
    </div>
  )
}

type Act = 'approve' | 'unapprove' | 'confirm' | 'cancel-approved' | 'cancel-declined'
const ACT_TITLE: Record<Act, string> = {
  approve: 'Approve registration',
  unapprove: 'Send back to review',
  confirm: 'Confirm payment',
  'cancel-approved': 'Approve the cancellation request',
  'cancel-declined': 'Decline the cancellation request',
}
const ACT_HELP: Record<Act, string> = {
  approve: 'The delegate is told the registration was approved and can pay. The payment deadline starts now.',
  unapprove: 'Moves the registration back to review. The delegate can no longer pay until you approve it again.',
  confirm: 'Marks the registration paid and e-mails the delegate. Your name is recorded as the person who confirmed.',
  'cancel-approved': 'Records your decision. It does not change the registration or refund anything by itself.',
  'cancel-declined': 'Records your decision. The registration stays as it is.',
}

function OrderActions({ order, onChanged }: { order: Order; onChanged: (msg: string) => void }) {
  const [dlg, setDlg] = useState<Act | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const base = `/api/admin/orders/${encodeURIComponent(order.code)}`
  const close = () => {
    setDlg(null)
    setNote('')
    setErr('')
  }
  const resend = async () => {
    setBusy(true)
    try {
      const r = await api<{ to: string }>('POST', `${base}/payment-mail`, {})
      onChanged(`${order.code}: payment mail sent to ${r.to}.`)
    } catch (x) {
      onChanged(`${order.code}: ${x instanceof ApiError && x.code === 'pay2s_off' ? 'Pay2S is not switched on, so no payment mail was sent.' : errText(x)}`)
    } finally {
      setBusy(false)
    }
  }
  const run = async () => {
    if (!dlg) return
    setBusy(true)
    setErr('')
    try {
      if (dlg === 'approve') await api('POST', `${base}/approve`, {})
      else if (dlg === 'unapprove') await api('POST', `${base}/unapprove`, {})
      else if (dlg === 'confirm') await api('POST', `${base}/confirm`, note.trim() ? { note: note.trim() } : {})
      else await api('POST', `${base}/cancel-request/decide`, { decision: dlg === 'cancel-approved' ? 'approved' : 'declined', ...(note.trim() ? { note: note.trim() } : {}) })
      const done: Record<Act, string> = {
        approve: 'approved',
        unapprove: 'sent back to review',
        confirm: 'confirmed as paid',
        'cancel-approved': 'cancellation request approved',
        'cancel-declined': 'cancellation request declined',
      }
      onChanged(`${order.code}: ${done[dlg]}.`)
      close()
    } catch (x) {
      if (x instanceof ApiError && x.status === 409) {
        const m: Record<string, string> = {
          already_paid: 'This registration is already paid.',
          not_pending: 'This registration is not waiting for payment any more.',
          already_decided: 'This request was already decided.',
        }
        setErr(m[x.code] ?? x.message)
      } else setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  const st = order.stage
  const pendingCancel = order.cancelRequestStatus === 'pending'
  const withNote = dlg === 'confirm' || dlg === 'cancel-approved' || dlg === 'cancel-declined'
  return (
    <div className="adm-actions">
      {st === 'in_review' && may('orders.manage') && (
        <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('approve')}>
          Approve
        </button>
      )}
      {st === 'awaiting_payment' && may('orders.manage') && (
        <button type="button" className="adm-btn" onClick={() => setDlg('unapprove')}>
          Send back to review
        </button>
      )}
      {(st === 'awaiting_payment' || st === 'proof_submitted' || st === 'overdue') && may('payments.manage') && (
        <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('confirm')}>
          Confirm payment
        </button>
      )}
      {st === 'awaiting_payment' && order.packageId !== 'idg' && may('payments.manage') && (
        <button type="button" className="adm-btn" disabled={busy} onClick={resend}>
          {busy ? 'Sending' : 'Resend payment mail'}
        </button>
      )}
      {pendingCancel && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn" onClick={() => setDlg('cancel-approved')}>
            Approve cancellation
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('cancel-declined')}>
            Decline cancellation
          </button>
        </>
      )}
      {dlg && (
        <Modal title={ACT_TITLE[dlg]} onClose={close}>
          <dl className="adm-dl">
            <dt>Code</dt>
            <dd>{order.code}</dd>
            <dt>Delegate</dt>
            <dd>{order.name}</dd>
            <dt>Amount</dt>
            <dd>{vnd(order.amount)}</dd>
            {dlg === 'confirm' && (
              <>
                <dt>Transfer content</dt>
                <dd>{order.transferContent}</dd>
              </>
            )}
            {dlg.startsWith('cancel') && order.cancelRequestReason && (
              <>
                <dt>Reason given</dt>
                <dd>{order.cancelRequestReason}</dd>
              </>
            )}
          </dl>
          {withNote && (
            <>
              <label htmlFor="adm-act-note">Note (optional)</label>
              <input id="adm-act-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          <p className="adm-help">{ACT_HELP[dlg]}</p>
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button type="button" className="adm-btn adm-primary" onClick={run} disabled={busy}>
              {busy ? 'Saving' : ACT_TITLE[dlg]}
            </button>
            <button type="button" className="adm-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function StageChip({ o }: { o: Order }) {
  const kind = o.stage === 'paid' ? 'adm-chip adm-chip-ok' : o.stage === 'expired' ? 'adm-chip adm-chip-off' : o.overdue ? 'adm-chip adm-chip-bad' : o.stage === 'in_review' || o.stage === 'proof_submitted' ? 'adm-chip adm-chip-warn' : 'adm-chip'
  return <span className={kind}>{STAGE_LABEL[o.stage] ?? o.stage.replace(/_/g, ' ')}</span>
}

const dayOf = (v: string | number | null | undefined) => (v == null || v === '' ? '' : when(v).slice(0, 10))

function Orders() {
  const [stage, setStage] = useState<string>('in_review')
  const [rows, setRows] = useState<Order[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [pkg, setPkg] = useState('')
  const [newest, setNewest] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const snap = useRef<Order | null>(null)
  const [note, setNote] = useState('')
  const reqId = useRef(0)

  const loadCounts = useCallback(async () => {
    try {
      const r = await api<{ counts: Record<string, number> }>('GET', '/api/admin/counts')
      setCounts(r.counts)
    } catch {
      /* the numbers are a convenience; the list shows real errors */
    }
  }, [])
  const load = useCallback(
    async (s: string) => {
      const id = ++reqId.current
      setRows(null)
      setErr('')
      void loadCounts()
      try {
        const r = await api<{ orders: Order[] }>('GET', `/api/admin/orders?stage=${encodeURIComponent(s)}`)
        if (id === reqId.current) setRows(r.orders)
      } catch (x) {
        if (id === reqId.current) setErr(errText(x))
      }
    },
    [loadCounts]
  )
  useEffect(() => {
    void load(stage)
  }, [stage, load])

  /* Every package of the catalogue, so the filter does not depend on which orders happen to be loaded. */
  const [catalog, setCatalog] = useState<{ id: string; name: string }[]>([])
  useEffect(() => {
    api<Opts>('GET', '/api/admin/voucher-options')
      .then((r) => setCatalog(r.packages.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => {})
  }, [])
  const packages = useMemo(() => {
    const known = new Set(catalog.map((p) => p.id))
    const extra = Array.from(new Set((rows ?? []).map((o) => o.packageId).filter((x): x is string => !!x && !known.has(x)))).sort()
    return [...catalog, ...extra.map((id) => ({ id, name: id }))]
  }, [catalog, rows])
  const shown = useMemo(() => {
    if (!rows) return null
    const t = q.trim().toLowerCase()
    let list = rows.filter((o) => (!t || `${o.code} ${o.name} ${o.email} ${o.nation ?? ''} ${o.transferContent}`.toLowerCase().includes(t)) && (!pkg || o.packageId === pkg))
    const key = (o: Order) => (typeof o.createdAt === 'number' ? o.createdAt : Date.parse(String(o.createdAt)) || 0)
    list = [...list].sort((a, b) => (newest ? key(b) - key(a) : key(a) - key(b)))
    return list
  }, [rows, q, pkg, newest])
  const total = useMemo(() => (shown ?? []).reduce((n, o) => n + (o.amount || 0), 0), [shown])

  const winOrder = open ? ((rows ?? []).find((x) => x.code === open) ?? (snap.current?.code === open ? snap.current : null)) : null
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1
    if (n < 0) return
    const j = (n + STAGES.length) % STAGES.length
    setStage(STAGES[j][0])
    setOpen(null)
    tabRefs.current[j]?.focus()
    e.preventDefault()
  }

  return (
    <section aria-labelledby="adm-orders-h">
      <h2 id="adm-orders-h" className="adm-h2">
        Registrations
      </h2>
      <div role="tablist" aria-label="Registration stage" className="adm-tabs">
        {STAGES.map(([id, label], i) => {
          const n = counts[COUNT_KEY[id]]
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[i] = el
              }}
              role="tab"
              id={`adm-tab-${id}`}
              aria-selected={stage === id}
              aria-controls="adm-orders-panel"
              tabIndex={stage === id ? 0 : -1}
              className="adm-tab"
              onClick={() => {
                setStage(id)
                setOpen(null)
              }}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {label}
              {n ? <span className="adm-count">{n}</span> : null}
            </button>
          )
        })}
      </div>
      <div id="adm-orders-panel" role="tabpanel" aria-labelledby={`adm-tab-${stage}`}>
        <div className="adm-bar">
          <label htmlFor="adm-search" className="adm-vh">
            Search loaded registrations by code, name, e-mail, nation or transfer content
          </label>
          <input id="adm-search" type="search" placeholder="Search code, name, e-mail, nation" value={q} onChange={(e) => setQ(e.target.value)} />
          <label htmlFor="adm-pkg" className="adm-vh">
            Package
          </label>
          <select id="adm-pkg" value={pkg} onChange={(e) => setPkg(e.target.value)}>
            <option value="">All packages</option>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name === p.id ? p.id : `${p.name} (${p.id})`}
              </option>
            ))}
          </select>
          <label htmlFor="adm-sort" className="adm-vh">
            Sort
          </label>
          <select id="adm-sort" value={newest ? 'new' : 'old'} onChange={(e) => setNewest(e.target.value === 'new')}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
          </select>
          <button type="button" className="adm-btn" onClick={() => load(stage)}>
            Reload
          </button>
        </div>
        <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
        {err && <Status kind="error">{err}</Status>}
        {!err && shown === null && <p className="adm-help adm-block">Loading registrations</p>}
        {shown && shown.length === 0 && <p className="adm-help adm-block">{rows && rows.length ? 'No loaded registration matches the filters.' : 'No registrations in this stage.'}</p>}
        {shown && shown.length > 0 && (
          <>
            <p className="adm-help adm-tally">
              {shown.length} {shown.length === 1 ? 'registration' : 'registrations'}
              {rows && shown.length !== rows.length ? ` of ${rows.length}` : ''} · {vnd(total)}
            </p>
            <div className="adm-scroll">
              <table className="adm-table">
                <caption className="adm-vh">Registrations in stage {STAGE_LABEL[stage] ?? stage}</caption>
                <thead>
                  <tr>
                    {['Registration', 'Delegate', 'Nation', 'Package', 'Amount', 'Created', 'Status', ''].map((h, i) => (
                      <th key={i} scope="col" className={h === 'Amount' ? 'adm-num' : undefined}>
                        {h || <span className="adm-vh">Details</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((o) => (
                    <OrderRow
                      key={o.code}
                      o={o}
                      isOpen={open === o.code}
                      toggle={() => {
                        snap.current = o
                        setOpen(open === o.code ? null : o.code)
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {winOrder && (
          <OrderWindow
            key={winOrder.code}
            o={winOrder}
            onClose={() => setOpen(null)}
            onChanged={(m) => {
              setNote(m)
              setOpen(null)
              void load(stage)
            }}
            onEdited={(m) => {
              setNote(m)
              void load(stage)
            }}
          />
        )}
        <CsvDownload />
      </div>
    </section>
  )
}

function OrderRow({ o, isOpen, toggle }: { o: Order; isOpen: boolean; toggle: () => void }) {
  return (
    <>
      <tr className={isOpen ? 'adm-row-open' : undefined}>
        <th scope="row">
          <span className="adm-code">{o.code}</span>
          <CopyButton text={o.code} label={`code ${o.code}`} />
        </th>
        <td>
          <div>{o.name}</div>
          <div className="adm-sub">{o.email}</div>
        </td>
        <td>{o.nation || ''}</td>
        <td>
          <div>{o.packageId ?? ''}</div>
          {o.voucherCode && <div className="adm-sub">Voucher {o.voucherCode}</div>}
        </td>
        <td className="adm-num">{vnd(o.amount)}</td>
        <td>{dayOf(o.createdAt)}</td>
        <td>
          <div className="adm-flags">
            <StageChip o={o} />
            {o.proofSubmitted && o.stage !== 'proof_submitted' && o.stage !== 'paid' && <span className="adm-chip adm-chip-warn">Proof</span>}
            {o.overdue && o.stage !== 'overdue' && <span className="adm-chip adm-chip-bad">Overdue</span>}
            {o.cancelRequestStatus === 'pending' && <span className="adm-chip adm-chip-bad">Cancel request</span>}
            {o.cancelledAt ? <span className="adm-chip adm-chip-off">Cancelled</span> : null}
          </div>
        </td>
        <td className="adm-row-actions">
          <button type="button" className="adm-btn adm-small" aria-haspopup="dialog" onClick={toggle}>
            Open
            <span className="adm-vh"> details for {o.code}</span>
          </button>
        </td>
      </tr>
    </>
  )
}

/* ---------- settings (booklet links) ---------- */
function SettingsTab({ me }: { me: Me }) {
  const [vn, setVn] = useState('')
  const [idg, setIdg] = useState('')
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    api<{ bookletUrlVn: string; bookletUrlIdg: string }>('GET', '/api/admin/settings').then(
      (r) => { setVn(r.bookletUrlVn || ''); setIdg(r.bookletUrlIdg || ''); setLoaded(true) },
      (x) => setErr(errText(x)),
    )
  }, [])
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(''); setNote(''); setFieldErr({})
    try {
      const r = await api<{ bookletUrlVn: string; bookletUrlIdg: string }>('PUT', '/api/admin/settings', { bookletUrlVn: vn.trim(), bookletUrlIdg: idg.trim() })
      setVn(r.bookletUrlVn || ''); setIdg(r.bookletUrlIdg || '')
      setNote('Booklet links saved. The registration forms use them straight away.')
    } catch (x) {
      const f = (x as { fields?: Record<string, string> }).fields
      if (f) setFieldErr(f)
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-labelledby="adm-s-h">
      <h2 id="adm-s-h" className="adm-h2">Settings</h2>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      <form className="adm-card" onSubmit={save} noValidate>
        <h3 className="adm-h3">Booklet links</h3>
        <p className="adm-help">Shown to delegates at the start of each registration form. Leave a field empty to hide the link (the international form then falls back to its default link).</p>
        <Field id="set-vn" label="Vietnam delegates booklet link" error={fieldErr.bookletUrlVn} help="A full link that starts with https://">
          <input id="set-vn" type="url" value={vn} onChange={(e) => setVn(e.target.value)} disabled={!loaded} aria-invalid={fieldErr.bookletUrlVn ? true : undefined} aria-describedby={`set-vn-d`} />
        </Field>
        <Field id="set-idg" label="International delegates (IDG) booklet link" error={fieldErr.bookletUrlIdg} help="A full link that starts with https://">
          <input id="set-idg" type="url" value={idg} onChange={(e) => setIdg(e.target.value)} disabled={!loaded} aria-invalid={fieldErr.bookletUrlIdg ? true : undefined} aria-describedby={`set-idg-d`} />
        </Field>
        <button className="adm-btn adm-primary" disabled={busy || !loaded}>{busy ? 'Saving' : 'Save booklet links'}</button>
      </form>
    </section>
  )
}

/* ---------- e-mail template editor ---------- */
type MailTpl = { key: string; subject: string; body_html: string; updatedAt: string | null; updatedBy: string | null; isDefault?: boolean }
/* Untrusted mail HTML goes through DOMPurify and is inserted as a DOM fragment (no innerHTML write). */
const fillHtml = (el: HTMLElement, h: string) => {
  const frag = DOMPurify.sanitize(h, { ADD_ATTR: ['style', 'target'], RETURN_DOM_FRAGMENT: true })
  if (frag) el.replaceChildren(frag)
}
type MailHist = { id: number; subject: string; body_html: string; savedAt: string; savedBy: string | null }
const MAIL_KEY = 'payment_request'
const MAIL_TOKENS: [string, string][] = [
  ['{name}', 'Delegate name'],
  ['{code}', 'Registration code'],
  ['{amount}', 'Amount to pay'],
  ['{memo}', 'Transfer content'],
  ['{qr}', 'Pay2S QR code image'],
]

/* An image chosen in the editor is shrunk and re-encoded in the browser, then embedded in the mail itself. */
function shrinkImage(file: File, maxWidth = 560): Promise<string> {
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

function MailEditor({ me }: { me: Me }) {
  const box = useRef<HTMLDivElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [tpl, setTpl] = useState<MailTpl | null>(null)
  const [subject, setSubject] = useState('')
  const [dirty, setDirty] = useState(false)
  const [hist, setHist] = useState<MailHist[] | null>(null)
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null)
  const [to, setTo] = useState(me.email && me.email.includes('@') ? me.email : '')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const base = `/api/admin/mail-templates/${MAIL_KEY}`
  const load = useCallback(async () => {
    try {
      const r = await api<{ template: MailTpl }>('GET', base)
      setTpl(r.template)
      setSubject(r.template.subject)
      if (box.current) fillHtml(box.current, r.template.body_html)
      setDirty(false)
    } catch (x) {
      setErr(errText(x))
    }
  }, [base])
  useEffect(() => { void load() }, [load])
  const html = () => box.current?.innerHTML ?? ''
  const cmd = (c: string, v?: string) => {
    box.current?.focus()
    document.execCommand(c, false, v)
    setDirty(true)
  }
  const addLink = () => {
    const u = window.prompt('Link address (starts with https://)')
    if (u && /^(https:\/\/|mailto:)/i.test(u.trim())) cmd('createLink', u.trim())
  }
  const addToken = (t: string) => cmd('insertText', t)
  const addImage = async (f: File | undefined) => {
    if (!f) return
    setErr('')
    try {
      const src = await shrinkImage(f)
      if (src.length > 700_000) { setErr('That image is too large even after shrinking. Use a smaller one.'); return }
      cmd('insertHTML', `<img src="${src}" alt="">`)
    } catch {
      setErr('That file could not be read as an image.')
    }
    if (pick.current) pick.current.value = ''
  }
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setErr(''); setNote('')
    try { await fn() } catch (x) { setErr(errText(x)) } finally { setBusy('') }
  }
  const save = () => run('save', async () => {
    const r = await api<{ template: MailTpl }>('PUT', base, { subject: subject.trim(), body_html: html() })
    setTpl(r.template)
    setSubject(r.template.subject)
    if (box.current) fillHtml(box.current, r.template.body_html)
    setDirty(false); setHist(null)
    setNote('Saved. New payment mails use this text from now on.')
  })
  const showPreview = () => run('preview', async () => {
    const r = await api<{ subject: string; html: string }>('POST', `${base}/preview`, { subject: subject.trim(), body_html: html() })
    setPreview(r)
  })
  const sendTest = () => run('test', async () => {
    await api('POST', `${base}/test`, { subject: subject.trim(), body_html: html(), to: to.trim() })
    setNote(`Test mail sent to ${to.trim()}. It uses sample data and no real QR code.`)
  })
  const reset = () => {
    if (!window.confirm('Go back to the built-in text? The current version stays in the history.')) return
    void run('reset', async () => {
      const r = await api<{ template: MailTpl }>('POST', `${base}/reset`, {})
      setTpl(r.template); setSubject(r.template.subject)
      if (box.current) fillHtml(box.current, r.template.body_html)
      setDirty(false); setHist(null)
      setNote('Back to the built-in text.')
    })
  }
  const openHistory = () => run('hist', async () => {
    const r = await api<{ history: MailHist[] }>('GET', `${base}/history`)
    setHist(r.history)
  })
  const restore = (h: MailHist) => {
    setSubject(h.subject)
    if (box.current) fillHtml(box.current, h.body_html)
    setDirty(true)
    setNote('Version loaded into the editor. Press Save to use it.')
  }
  return (
    <div className="adm-card adm-mail">
      <h3 className="adm-h3">Payment mail</h3>
      <p className="adm-help">
        Sent to a Vietnam delegate when their registration is approved. The header, footer and layout are fixed. You write the subject and the body here, and you can paste straight from Google Docs.
        {tpl?.isDefault ? ' Now showing the built-in text.' : tpl?.updatedBy ? ` Last saved by ${tpl.updatedBy}.` : ''}
      </p>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      <Field id="mail-subject" label="Subject">
        <input id="mail-subject" value={subject} maxLength={200} autoComplete="off" onChange={(e) => { setSubject(e.target.value); setDirty(true) }} />
      </Field>
      <div className="adm-mail-bar" role="toolbar" aria-label="Formatting">
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('bold')}>Bold</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('italic')}>Italic</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('formatBlock', 'h3')}>Heading</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('insertUnorderedList')}>Bullets</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('insertOrderedList')}>Numbers</button>
        <button type="button" className="adm-btn adm-small" onClick={addLink}>Link</button>
        <button type="button" className="adm-btn adm-small" onClick={() => pick.current?.click()}>Image</button>
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/gif" hidden onChange={(e) => void addImage(e.target.files?.[0])} />
      </div>
      <div className="adm-mail-tokens">
        <span className="adm-help">Insert:</span>
        {MAIL_TOKENS.map(([t, label]) => (
          <button key={t} type="button" className="adm-chip" title={label} onClick={() => addToken(t)}>{t}</button>
        ))}
      </div>
      <div
        ref={box}
        className="adm-mail-body"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Mail body"
        onInput={() => setDirty(true)}
      />
      <p className="adm-help">Put <code>{'{qr}'}</code> where the payment QR code should appear. Colours and fonts from a pasted doc are dropped so every mail looks the same.</p>
      <div className="adm-actions">
        <button type="button" className="adm-btn adm-primary" disabled={!!busy || !dirty} onClick={save}>{busy === 'save' ? 'Saving' : 'Save'}</button>
        <button type="button" className="adm-btn" disabled={!!busy} onClick={showPreview}>{busy === 'preview' ? 'Loading' : 'Preview'}</button>
        <button type="button" className="adm-btn" disabled={!!busy} onClick={openHistory}>History</button>
        <button type="button" className="adm-btn" disabled={!!busy || !!tpl?.isDefault} onClick={reset}>Use built-in text</button>
      </div>
      <div className="adm-mail-test">
        <Field id="mail-to" label="Send a test to" help="Uses sample data. The draft above is sent, saved or not.">
          <input id="mail-to" type="email" value={to} autoComplete="off" onChange={(e) => setTo(e.target.value)} />
        </Field>
        <button type="button" className="adm-btn" disabled={!!busy || !to.includes('@')} onClick={sendTest}>{busy === 'test' ? 'Sending' : 'Send test'}</button>
      </div>
      {hist && (
        <div className="adm-mail-hist">
          <h4 className="adm-h4">Saved versions</h4>
          {hist.length === 0 ? <p className="adm-help">Nothing saved yet.</p> : (
            <ul>
              {hist.map((h) => (
                <li key={h.id}>
                  <span>{new Date(h.savedAt).toLocaleString('en-GB')}{h.savedBy ? `, ${h.savedBy}` : ''}: {h.subject}</span>
                  <button type="button" className="adm-btn adm-small" onClick={() => restore(h)}>Load</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {preview && (
        <Modal title="Preview" wide onClose={() => setPreview(null)}>
          <p className="adm-help">Subject: <strong>{preview.subject}</strong></p>
          <iframe className="adm-mail-frame" title="Mail preview" sandbox="" srcDoc={preview.html} />
          <div className="adm-actions">
            <button type="button" className="adm-btn" onClick={() => setPreview(null)}>Close</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

/* ---------- vouchers ---------- */
type Form = {
  code: string
  label: string
  type: 'unlock' | 'percent' | 'price' | 'amount'
  percent: string
  amountOff: string
  priceAll: string
  priceNorth: string
  priceSouth: string
  appliesTo: string[]
  delegateTypes: string[]
  regions: string[]
  entities: string
  quota: string
  validFrom: string
  validUntil: string
  active: boolean
  preset: Preset
}
const emptyForm: Form = {
  code: '',
  label: '',
  type: 'unlock',
  percent: '',
  amountOff: '',
  priceAll: '',
  priceNorth: '',
  priceSouth: '',
  appliesTo: [],
  delegateTypes: ['vn'],
  regions: [],
  entities: '',
  quota: '',
  validFrom: '2026-12-12',
  validUntil: '2026-12-20',
  active: true,
  preset: 'custom',
}
const posInt = (s: string) => /^\d+$/.test(s.trim()) && Number(s) > 0
const splitList = (s: string) => s.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean)

function validate(f: Form, creating: boolean): Record<string, string> {
  const e: Record<string, string> = {}
  if (creating && !/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(f.code.trim().toUpperCase())) e.code = 'Use 2 to 40 letters, digits, dash or underscore.'
  if (!f.label.trim()) e.label = 'Enter a label.'
  else if (f.label.length > 80) e.label = 'Keep the label under 80 characters.'
  if (creating) {
    if (f.type === 'percent' && !(posInt(f.percent) && Number(f.percent) <= 100)) e.percent = 'Enter a whole percent from 1 to 100.'
    if (f.type === 'amount' && !posInt(f.amountOff)) e.amountOff = 'Enter the discount as a whole number of VND, 1 or more.'
    if (f.type === 'price') {
      const hasAll = f.priceAll.trim() !== ''
      const hasReg = f.priceNorth.trim() !== '' || f.priceSouth.trim() !== ''
      if (hasAll === hasReg) e.price = 'Enter one price for all regions, or both north and south.'
      else if (hasAll && !posInt(f.priceAll)) e.price = 'Price must be a positive whole number of VND.'
      else if (hasReg && !(posInt(f.priceNorth) && posInt(f.priceSouth))) e.price = 'Enter both north and south as positive whole numbers.'
    }
    if (f.appliesTo.length === 0) e.appliesTo = 'Pick at least one package.'
    if (f.delegateTypes.length === 0) e.delegateTypes = 'Pick at least one delegate type.'
  }
  if (creating && f.preset === 'ocip' && !posInt(f.quota)) e.quota = 'OCIP slots need a quota (whole number, 1 or more).'
  if (creating && f.preset === 'ocip' && splitList(f.entities).length !== 1) e.entities = 'Pick the LC this voucher is for.'
  if (f.quota.trim() !== '' && !/^\d+$/.test(f.quota.trim())) e.quota = 'Whole number, or leave empty for unlimited.'
  if (f.validFrom && f.validUntil && f.validUntil < f.validFrom) e.validUntil = 'End date is before the start date.'
  return e
}

function toPayload(f: Form, creating: boolean) {
  const entities = splitList(f.entities)
  const base = {
    label: f.label.trim(),
    quota: f.quota.trim() === '' ? null : Number(f.quota),
    validFrom: f.validFrom || null,
    validUntil: f.validUntil || null,
    entities: entities.length ? entities : null,
    active: f.active,
  }
  if (!creating) return base
  const regions = f.regions.length === 0 || f.regions.length === 2 ? null : f.regions
  return {
    ...base,
    code: f.code.trim().toUpperCase(),
    type: f.type,
    ...(f.type === 'percent' ? { percent: Number(f.percent) } : {}),
    ...(f.type === 'amount' ? { amountOff: Number(f.amountOff) } : {}),
    ...(f.type === 'price' ? { price: f.priceAll.trim() ? { all: Number(f.priceAll) } : { north: Number(f.priceNorth), south: Number(f.priceSouth) } } : {}),
    appliesTo: f.appliesTo,
    delegateTypes: f.delegateTypes,
    regions,
  }
}

function Field({ id, label, error, help, children }: { id: string; label: string; error?: string; help?: string; children: ReactNode }) {
  return (
    <div className="adm-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {help && !error && (
        <p id={`${id}-d`} className="adm-help">
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-d`} className="adm-msg adm-error">
          <span className="adm-vh">Error: </span>
          {error}
        </p>
      )}
    </div>
  )
}

function Checks({ legend, name, options, labels, value, onChange, error }: { legend: string; name: string; options: string[]; labels?: Record<string, string>; value: string[]; onChange: (v: string[]) => void; error?: string }) {
  return (
    <fieldset className="adm-field">
      <legend>{legend}</legend>
      <div className="adm-checks">
        {options.map((o) => (
          <label key={o} className="adm-check">
            <input type="checkbox" name={name} checked={value.includes(o)} onChange={(e) => onChange(e.target.checked ? [...value, o] : value.filter((x) => x !== o))} /> {labels?.[o] ?? o}
          </label>
        ))}
      </div>
      {error && (
        <p className="adm-msg adm-error">
          <span className="adm-vh">Error: </span>
          {error}
        </p>
      )}
    </fieldset>
  )
}

const DM = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDate = (d: string) => (/^\d{4}-\d\d-\d\d$/.test(d) ? `${Number(d.slice(8))} ${DM[Number(d.slice(5, 7)) - 1]}` : d)
function summary(f: Form, creating: boolean, opts: Opts | null): string {
  const name = (id: string) => opts?.packages.find((p) => p.id === id)?.name ?? id
  const pk = f.appliesTo.map(name).join(', ') || 'no package yet'
  const what =
    f.type === 'percent' ? `${f.percent || '?'}% off ${pk}` : f.type === 'amount' ? `${f.amountOff && posInt(f.amountOff) ? vnd(Number(f.amountOff)) : '? VND'} off ${pk}` : f.type === 'price' ? `fixed price for ${pk}` : `unlocks ${pk}`
  const ents = splitList(f.entities)
  const who = ents.length ? `, only for ${ents.join(', ')}` : ''
  const slots = f.quota.trim() === '' ? 'unlimited slots' : `${f.quota} slot${f.quota.trim() === '1' ? '' : 's'}`
  const dates = f.validFrom || f.validUntil ? `${f.validFrom ? shortDate(f.validFrom) : 'any time'} to ${f.validUntil ? shortDate(f.validUntil) : 'no end'}` : 'no date limit'
  return `${f.label.trim() || f.code.trim().toUpperCase() || 'This voucher'}: ${creating ? what : 'changes apply to label, slots, dates, LCs and status'}${creating ? who : ''}, ${slots}, ${dates}${f.active ? '' : ', inactive'}.`
}

function applyPreset(p: Preset, opts: Opts | null, prev: Form): Form {
  const vnPk = opts ? opts.packages.filter((x) => x.delegateType !== 'idg' && !x.needsVoucher && x.id !== 'night').map((x) => x.id) : []
  const base: Form = { ...emptyForm, validFrom: prev.validFrom, validUntil: prev.validUntil, active: prev.active, preset: p }
  switch (p) {
    case 'early':
      return { ...base, code: 'EARLYBIRD', label: 'Early Bird', type: 'unlock', appliesTo: ['early'], delegateTypes: ['vn'] }
    case 'ocip':
      return { ...base, type: 'unlock', appliesTo: ['ocip'], delegateTypes: ['vn'] }
    case 'discountVn':
      return { ...base, type: 'percent', appliesTo: vnPk, delegateTypes: ['vn'] }
    case 'discountIdg':
      return { ...base, type: 'percent', appliesTo: ['idg'], delegateTypes: ['idg'] }
    case 'discountAmount':
      return { ...base, type: 'amount', appliesTo: vnPk, delegateTypes: ['vn'] }
    case 'price':
      return { ...base, type: 'price', delegateTypes: ['vn'] }
    default:
      return base
  }
}

function VoucherForm({ initial, creating, onSaved, onCancel, code, opts }: { initial: Form; creating: boolean; onSaved: (m: string) => void; onCancel?: () => void; code?: string; opts?: Opts | null }) {
  const [f, setF] = useState<Form>(initial)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const errors = validate(f, creating)
  const upd = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }))
  const show = (k: string) => (touched ? errors[k] : undefined)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    setErr('')
    if (Object.keys(errors).length) return
    setBusy(true)
    try {
      const by = (() => {
        try {
          return sessionStorage.getItem(NAME_KEY) ?? undefined
        } catch {
          return undefined
        }
      })()
      if (creating) await api('POST', '/api/admin/vouchers', { ...toPayload(f, true), ...(by ? { by } : {}) })
      else await api('PATCH', `/api/admin/vouchers/${encodeURIComponent(code!)}`, { ...toPayload(f, false), ...(by ? { by } : {}) })
      onSaved(creating ? `Voucher ${f.code.trim().toUpperCase()} created.` : `Voucher ${code} saved.`)
      if (creating) {
        setF(emptyForm)
        setTouched(false)
      }
    } catch (x) {
      if (x instanceof ApiError && x.status === 409) {
        setErr(x.code === 'voucher_exists' ? 'A voucher with this code already exists.' : x.code === 'quota_below_used' ? `${x.message} Quota cannot go below the number already used.` : x.message)
      } else setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  const p = creating ? 'new' : `ed-${code}`
  return (
    <form onSubmit={submit} noValidate className="adm-form">
      {creating && (
        <Field id="new-preset" label="Start from" help="Pre-fills the form. You can change every field after.">
          <select id="new-preset" value={f.preset} onChange={(e) => { setF((prev) => applyPreset(e.target.value as Preset, opts ?? null, prev)); setTouched(false); setErr('') }} aria-describedby="new-preset-d">
            {PRESETS.map(([id, l]) => (
              <option key={id} value={id}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="adm-grid">
        {creating && (
          <Field id={`${p}-code`} label="Code" error={show('code')} help="Stored in capitals.">
            <input id={`${p}-code`} value={f.code} onChange={(e) => upd('code', e.target.value)} autoComplete="off" aria-invalid={!!show('code')} aria-describedby={`${p}-code-d`} />
          </Field>
        )}
        <Field id={`${p}-label`} label="Label" error={show('label')}>
          <input id={`${p}-label`} value={f.label} onChange={(e) => upd('label', e.target.value)} aria-invalid={!!show('label')} aria-describedby={`${p}-label-d`} />
        </Field>
        {creating && (
          <Field id={`${p}-type`} label="Type" help="Unlock: lets the buyer take a voucher-only package. Percent: percent off. Amount: fixed amount off in VND. Price: fixed price.">
            <select id={`${p}-type`} value={f.type} onChange={(e) => upd('type', e.target.value as Form['type'])} aria-describedby={`${p}-type-d`}>
              <option value="unlock">unlock</option>
              <option value="percent">percent</option>
              <option value="amount">amount off (VND)</option>
              <option value="price">price</option>
            </select>
          </Field>
        )}
        {creating && f.type === 'percent' && (
          <Field id={`${p}-pct`} label="Percent off" error={show('percent')}>
            <input id={`${p}-pct`} inputMode="numeric" value={f.percent} onChange={(e) => upd('percent', e.target.value)} aria-invalid={!!show('percent')} aria-describedby={`${p}-pct-d`} />
          </Field>
        )}
        {creating && f.type === 'amount' && (
          <Field id={`${p}-amt`} label="Amount off (VND)" error={show('amountOff')} help="Taken off the package price. It must stay below the lowest package price, so the final price is above 0.">
            <input id={`${p}-amt`} inputMode="numeric" value={f.amountOff} onChange={(e) => upd('amountOff', e.target.value)} aria-invalid={!!show('amountOff')} aria-describedby={`${p}-amt-d`} />
          </Field>
        )}
        {creating && f.type === 'price' && (
          <Field id={`${p}-pall`} label="Price, all regions (VND)" error={show('price')} help="Or fill north and south below, not both.">
            <input id={`${p}-pall`} inputMode="numeric" value={f.priceAll} onChange={(e) => upd('priceAll', e.target.value)} aria-invalid={!!show('price')} aria-describedby={`${p}-pall-d`} />
            <label htmlFor={`${p}-pn`}>Price north (VND)</label>
            <input id={`${p}-pn`} inputMode="numeric" value={f.priceNorth} onChange={(e) => upd('priceNorth', e.target.value)} />
            <label htmlFor={`${p}-ps`}>Price south (VND)</label>
            <input id={`${p}-ps`} inputMode="numeric" value={f.priceSouth} onChange={(e) => upd('priceSouth', e.target.value)} />
          </Field>
        )}
        <Field id={`${p}-quota`} label="Quota" error={show('quota')} help="Empty means unlimited.">
          <input id={`${p}-quota`} inputMode="numeric" value={f.quota} onChange={(e) => upd('quota', e.target.value)} aria-invalid={!!show('quota')} aria-describedby={`${p}-quota-d`} />
        </Field>
        <Field id={`${p}-from`} label="Valid from">
          <input id={`${p}-from`} type="date" value={f.validFrom} onChange={(e) => upd('validFrom', e.target.value)} />
        </Field>
        <Field id={`${p}-until`} label="Valid until" error={show('validUntil')}>
          <input id={`${p}-until`} type="date" value={f.validUntil} onChange={(e) => upd('validUntil', e.target.value)} aria-invalid={!!show('validUntil')} aria-describedby={`${p}-until-d`} />
        </Field>
        {!(opts && opts.entities.length) && (
          <Field id={`${p}-ent`} label="Entities (LC names)" error={show('entities')} help="Comma or one per line. Empty means any LC. Write each LC as in the registration form.">
            <textarea id={`${p}-ent`} rows={2} value={f.entities} onChange={(e) => upd('entities', e.target.value)} aria-describedby={`${p}-ent-d`} />
          </Field>
        )}
      </div>
      {opts && opts.entities.length > 0 &&
        (f.preset === 'ocip' ? (
          <Field id={`${p}-lc`} label="Local committee (LC)" error={show('entities')}>
            <select id={`${p}-lc`} value={splitList(f.entities)[0] ?? ''} onChange={(e) => setF((prev) => ({ ...prev, entities: e.target.value, label: prev.label || (e.target.value ? `OCIP ${e.target.value}` : '') }))} aria-describedby={`${p}-lc-d`}>
              <option value="">Choose an LC</option>
              {opts.entities.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Checks legend="Limit to LCs (none ticked means any LC)" name="entities" options={opts.entities} value={splitList(f.entities)} onChange={(v) => upd('entities', v.join('\n'))} />
        ))}
      {creating &&
        (opts ? (
          <>
            <Checks legend="Applies to packages" name="appliesTo" options={opts.packages.map((x) => x.id)} labels={Object.fromEntries(opts.packages.map((x) => [x.id, x.name]))} value={f.appliesTo} onChange={(v) => upd('appliesTo', v)} error={show('appliesTo')} />
            <Checks legend="Delegate types" name="delegateTypes" options={['vn', 'idg']} value={f.delegateTypes} onChange={(v) => upd('delegateTypes', v)} error={show('delegateTypes')} />
            <Checks legend="Regions (none ticked means all)" name="regions" options={['north', 'south']} value={f.regions} onChange={(v) => upd('regions', v)} />
          </>
        ) : (
          <>
            <Field id={`${p}-pk`} label="Applies to packages (package ids, comma separated)" error={show('appliesTo')} help="The package list could not be loaded from the server, so type the ids, for example ocip, early.">
              <input id={`${p}-pk`} value={f.appliesTo.join(', ')} onChange={(e) => upd('appliesTo', splitList(e.target.value))} aria-invalid={!!show('appliesTo')} aria-describedby={`${p}-pk-d`} />
            </Field>
            <Checks legend="Delegate types" name="delegateTypes" options={['vn', 'idg']} value={f.delegateTypes} onChange={(v) => upd('delegateTypes', v)} error={show('delegateTypes')} />
            <Checks legend="Regions (none ticked means all)" name="regions" options={['north', 'south']} value={f.regions} onChange={(v) => upd('regions', v)} />
          </>
        ))}
      <label className="adm-check">
        <input type="checkbox" checked={f.active} onChange={(e) => upd('active', e.target.checked)} /> Active
      </label>
      <p className="adm-summary" aria-live="polite">
        <strong>Summary:</strong> {summary(f, creating, opts ?? null)}
      </p>
      {err && <Status kind="error">{err}</Status>}
      <div className="adm-actions">
        <button className="adm-btn adm-primary" disabled={busy}>
          {busy ? 'Saving' : creating ? 'Create voucher' : 'Save changes'}
        </button>
        {onCancel && (
          <button type="button" className="adm-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

const formFromVoucher = (v: Voucher): Form => ({
  ...emptyForm,
  code: v.code,
  label: v.label,
  type: v.type,
  quota: v.quota === null ? '' : String(v.quota),
  validFrom: v.validFrom ?? '',
  validUntil: v.validUntil ?? '',
  entities: (v.entities ?? []).join('\n'),
  active: v.active,
})

type BulkRow = { line: number; lc: string; code: string; quota: string; error?: string }
function parseBulk(text: string): BulkRow[] {
  const rows: BulkRow[] = []
  const seen = new Set<string>()
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return
    const parts = (raw.includes('\t') ? raw.split('\t') : raw.split(',')).map((x) => x.trim())
    if (i === 0 && parts.length >= 3 && !/^\d+$/.test(parts[parts.length - 1]) && /quota/i.test(parts[parts.length - 1])) return
    const row: BulkRow = { line: i + 1, lc: '', code: '', quota: '' }
    if (parts.length < 3) {
      rows.push({ ...row, lc: raw.trim(), error: 'Expected: LC name, CODE, quota.' })
      return
    }
    row.quota = parts[parts.length - 1]
    row.code = parts[parts.length - 2].toUpperCase()
    row.lc = parts.slice(0, -2).join(', ')
    if (!row.lc) row.error = 'LC name is empty.'
    else if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(row.code)) row.error = 'Code: 2 to 40 letters, digits, dash or underscore.'
    else if (!/^\d+$/.test(row.quota)) row.error = 'Quota must be a whole number.'
    else if (seen.has(row.code)) row.error = 'Duplicate code in this list.'
    seen.add(row.code)
    rows.push(row)
  })
  return rows
}

function BulkAdd({ onSaved }: { onSaved: (m: string) => void }) {
  const [text, setText] = useState('')
  const [from, setFrom] = useState('2026-12-12')
  const [until, setUntil] = useState('2026-12-20')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const rows = useMemo(() => parseBulk(text), [text])
  const bad = rows.some((r) => r.error) || (from && until && until < from)
  const flagged = useMemo(() => (err ? rows.filter((r) => err.toUpperCase().includes(r.code) && r.code).map((r) => r.line) : []), [err, rows])
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!rows.length || bad) return
    setBusy(true)
    setErr('')
    try {
      const vouchers = rows.map((r) => ({
        code: r.code,
        label: `OCIP ${r.lc}`,
        type: 'unlock',
        appliesTo: ['ocip'],
        delegateTypes: ['vn'],
        regions: null,
        entities: [r.lc],
        quota: Number(r.quota),
        validFrom: from || null,
        validUntil: until || null,
        active: true,
      }))
      const r = await api<{ created: number }>('POST', '/api/admin/vouchers/bulk', { vouchers })
      setText('')
      onSaved(`${r.created} OCIP vouchers created.`)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} noValidate className="adm-form">
      <Field id="bulk-text" label="One line per LC: LC name, CODE, quota" help="Comma or tab separated, so you can paste from a Sheet. Each line becomes an OCIP voucher limited to that LC.">
        <textarea id="bulk-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-describedby="bulk-text-d" />
      </Field>
      <div className="adm-grid">
        <Field id="bulk-from" label="Valid from">
          <input id="bulk-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field id="bulk-until" label="Valid until" error={from && until && until < from ? 'End date is before the start date.' : undefined}>
          <input id="bulk-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} aria-describedby="bulk-until-d" />
        </Field>
      </div>
      {rows.length > 0 && (
        <div className="adm-scroll">
          <table className="adm-table">
            <caption className="adm-vh">Preview of vouchers to create</caption>
            <thead>
              <tr>
                {['Line', 'LC', 'Code', 'Quota', 'Check'].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.line}>
                  <th scope="row">{r.line}</th>
                  <td>{r.lc}</td>
                  <td>{r.code}</td>
                  <td>{r.quota}</td>
                  <td>{r.error ? `Problem: ${r.error}` : flagged.includes(r.line) ? 'Problem: named in the server error' : 'OK'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {err && <Status kind="error">{err}</Status>}
      <button className="adm-btn adm-primary" disabled={busy || !rows.length || !!bad}>
        {busy ? 'Creating' : rows.length ? `Create ${rows.length} vouchers` : 'Create vouchers'}
      </button>
    </form>
  )
}

function Vouchers() {
  const [rows, setRows] = useState<Voucher[] | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  const [opts, setOpts] = useState<Opts | null>(null)
  const [optsMissing, setOptsMissing] = useState(false)
  useEffect(() => {
    api<Opts>('GET', '/api/admin/voucher-options').then(
      (o) => setOpts(o),
      () => setOptsMissing(true),
    )
  }, [])
  const load = useCallback(async () => {
    setErr('')
    try {
      const r = await api<{ vouchers: Voucher[] }>('GET', '/api/admin/vouchers')
      setRows(r.vouchers)
    } catch (x) {
      setErr(errText(x))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const saved = (m: string) => {
    setNote(m)
    setEdit(null)
    void load()
  }
  const price = (v: Voucher) => (v.type === 'percent' ? `${v.percent}% off` : v.type === 'amount' && v.amountOff ? `${vnd(v.amountOff)} off` : v.type === 'price' && v.price ? Object.entries(v.price).map(([k, n]) => `${k} ${vnd(n as number)}`).join(', ') : 'unlock')
  return (
    <section aria-labelledby="adm-v-h">
      <h2 id="adm-v-h" className="adm-h2">
        Vouchers
      </h2>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      {!err && rows === null && <p className="adm-help adm-block">Loading vouchers</p>}
      {rows && rows.length === 0 && <p className="adm-help adm-block">No vouchers yet.</p>}
      {rows && rows.length > 0 && (
        <div className="adm-scroll">
          <table className="adm-table">
            <caption className="adm-vh">All vouchers</caption>
            <thead>
              <tr>
                {['Code', 'Label', 'Type', 'Packages', 'Entities', 'Quota', 'Used', 'Left', 'Valid', 'Active', 'Edit'].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <VoucherRow key={v.code} v={v} price={price(v)} editing={edit === v.code} onEdit={() => setEdit(edit === v.code ? null : v.code)} onSaved={saved} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {may('vouchers.manage') && <details className="adm-card">
        <summary>New voucher</summary>
        {optsMissing && <Status kind="info">Package and LC lists could not be loaded from the server. Type package ids and LC names by hand.</Status>}
        {!opts && !optsMissing ? <p className="adm-help">Loading options</p> : <VoucherForm initial={emptyForm} creating onSaved={saved} opts={opts} />}
      </details>}
      {may('vouchers.manage') && <details className="adm-card">
        <summary>Bulk add OCIP vouchers per LC</summary>
        <BulkAdd onSaved={saved} />
      </details>}
    </section>
  )
}

function VoucherRow({ v, price, editing, onEdit, onSaved }: { v: Voucher; price: string; editing: boolean; onEdit: () => void; onSaved: (m: string) => void }) {
  return (
    <>
      <tr>
        <th scope="row">{v.code}</th>
        <td>{v.label}</td>
        <td>{price}</td>
        <td>{v.appliesTo.join(', ')}</td>
        <td>{v.entities?.length ? v.entities.join(', ') : 'any'}</td>
        <td className="adm-num">{v.quota ?? 'unlimited'}</td>
        <td className="adm-num">{v.used}</td>
        <td className="adm-num">{v.left ?? 'unlimited'}</td>
        <td>
          {v.validFrom ?? '?'} to {v.validUntil ?? '?'}
        </td>
        <td>{v.active ? 'Active' : 'Inactive'}</td>
        <td>
          <button type="button" className="adm-btn adm-small" aria-expanded={editing} onClick={onEdit} hidden={!may('vouchers.manage')}>
            {editing ? 'Close' : 'Edit'}
            <span className="adm-vh"> {v.code}</span>
          </button>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={11} className="adm-detail">
            <p className="adm-help">Used so far: {v.used}. Quota cannot go below this.</p>
            <VoucherForm initial={formFromVoucher(v)} creating={false} code={v.code} onSaved={onSaved} onCancel={onEdit} />
          </td>
        </tr>
      )}
    </>
  )
}

/* ---------- adjustments: late fines and cancellations, recorded by hand (nothing is charged, refunded or e-mailed by the system) ---------- */
type Adj = {
  id: string
  orderCode: string
  kind: 'late_fine' | 'cancellation' | 'other' | 'package_refund' | 'package_topup'
  amount: number
  suggestedAmount: number | null
  reason: string
  status: 'recorded' | 'collected' | 'refunded' | 'waived' | 'voided'
  releaseSlot: boolean
  slotReleased: boolean
  slotReleaseNote: string | null
  createdAt: number
  createdBy: string | null
  updatedAt: number
  updatedBy: string | null
  notifiedAt: number | null
  voidReason: string | null
  name?: string
  email?: string
  packageId?: string | null
  packageName?: string | null
}
type CancelSuggestion = {
  tier: 'free' | 'half' | 'full_fee' | null
  feePercent: number | null
  refundAmount: number | null
  paidAmount: number | null
  freeUntil: string | null
  cutoff: string | null
  note: string
  slotRelease?: { willRelease: boolean; note: string }
}
type LateSuggestion = { amount: number; baseAmount: number; merchAmount: number; withMerchAmount?: number; delegateType: string }
type Suggestions = { lateFine: LateSuggestion | null; cancellation: CancelSuggestion | null }
const KIND_LABEL: Record<string, string> = { late_fine: 'Late fine', cancellation: 'Cancellation', other: 'Other', package_refund: 'Package change: refund', package_topup: 'Package change: extra payment' }
const STATUS_LABEL: Record<string, string> = { recorded: 'Recorded', collected: 'Collected', refunded: 'Refunded', waived: 'Waived', voided: 'Voided' }
const TIER_LABEL: Record<string, string> = { free: 'Free cancellation', half: '50% cancellation fee', full_fee: '100% fee (nothing to refund)' }
const readBy = () => {
  try {
    return sessionStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}
const saveBy = (n: string) => {
  try {
    sessionStorage.setItem(NAME_KEY, n)
  } catch {
    /* ignore */
  }
}
const adjError = (x: unknown) => {
  if (x instanceof ApiError && x.status === 409) {
    const m: Record<string, string> = {
      already_cancelled: 'This registration already has an active cancellation. Void it first if it was a mistake.',
      adjustment_voided: 'This case is voided and cannot be changed.',
    }
    return m[x.code] ?? x.message
  }
  return errText(x)
}

function AdjustmentActions({ a, onChanged }: { a: Adj; onChanged: (m: string) => void }) {
  const [dlg, setDlg] = useState<'void' | 'edit' | null>(null)
  const [by, setBy] = useState(readBy)
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState(String(a.amount))
  const [status, setStatus] = useState<string>(a.status)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const close = () => {
    setDlg(null)
    setErr('')
  }
  const go = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setErr('')
    try {
      await fn()
      setDlg(null)
      onChanged(done)
    } catch (x) {
      setErr(adjError(x))
    } finally {
      setBusy(false)
    }
  }
  const needBy = () => {
    const n = by.trim()
    if (!n) throw new ApiError(0, 'by', 'Enter your name.')
    saveBy(n)
    return n
  }
  const voided = a.status === 'voided'
  return (
    <div className="adm-actions">
      {!voided && may('payments.manage') && (
        <button type="button" className="adm-btn adm-small" onClick={() => setDlg('edit')}>
          Edit<span className="adm-vh"> case {a.id}</span>
        </button>
      )}
      {!voided && may('payments.manage') && (
        <button type="button" className="adm-btn adm-small" onClick={() => setDlg('void')}>
          Void<span className="adm-vh"> case {a.id}</span>
        </button>
      )}
      {!a.notifiedAt && may('payments.manage') && (
        <button
          type="button"
          className="adm-btn adm-small"
          disabled={busy}
          onClick={() => go(async () => api('POST', `/api/admin/adjustments/${encodeURIComponent(a.id)}/notified`, { by: readBy() || undefined }), 'Marked as notified (no e-mail is sent by the system).')}
        >
          Mark notified<span className="adm-vh"> for case {a.id}</span>
        </button>
      )}
      {dlg === 'void' && (
        <Modal title="Void this case" onClose={close}>
          <p>
            {KIND_LABEL[a.kind]} for {a.orderCode}, {vnd(a.amount)}. The case stays in the history with your reason. Voiding does not return a released voucher slot.
          </p>
          <label htmlFor="adm-void-reason">Reason (required)</label>
          <textarea id="adm-void-reason" value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
          <label htmlFor="adm-void-by">Your name</label>
          <input id="adm-void-by" value={by} maxLength={80} autoComplete="off" onChange={(e) => setBy(e.target.value)} />
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button
              type="button"
              className="adm-btn adm-primary"
              disabled={busy}
              onClick={() =>
                go(async () => {
                  if (!reason.trim()) throw new ApiError(0, 'reason', 'Enter a reason.')
                  await api('POST', `/api/admin/adjustments/${encodeURIComponent(a.id)}/void`, { reason: reason.trim(), by: needBy() })
                }, 'Case voided and kept in the history.')
              }
            >
              {busy ? 'Saving' : 'Void case'}
            </button>
            <button type="button" className="adm-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {dlg === 'edit' && (
        <Modal title="Edit case" onClose={close}>
          <label htmlFor="adm-edit-amount">Amount (VND)</label>
          <input id="adm-edit-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <p className="adm-help">The suggested amount ({a.suggestedAmount == null ? 'none' : vnd(a.suggestedAmount)}) stays stored for the record.</p>
          <label htmlFor="adm-edit-status">Status</label>
          <select id="adm-edit-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {['recorded', 'collected', 'refunded', 'waived'].map((k) => (
              <option key={k} value={k}>
                {STATUS_LABEL[k]}
              </option>
            ))}
          </select>
          <label htmlFor="adm-edit-by">Your name</label>
          <input id="adm-edit-by" value={by} maxLength={80} autoComplete="off" onChange={(e) => setBy(e.target.value)} />
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button
              type="button"
              className="adm-btn adm-primary"
              disabled={busy}
              onClick={() =>
                go(async () => {
                  if (!/^\d+$/.test(amount.trim())) throw new ApiError(0, 'amount', 'Amount must be a whole number of VND, 0 or more.')
                  await api('PATCH', `/api/admin/adjustments/${encodeURIComponent(a.id)}`, { amount: Number(amount), status, by: needBy() })
                }, 'Case updated.')
              }
            >
              {busy ? 'Saving' : 'Save'}
            </button>
            <button type="button" className="adm-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {err && !dlg && <Status kind="error">{err}</Status>}
    </div>
  )
}

function AdjTable({ rows, withOrder, onChanged }: { rows: Adj[]; withOrder: boolean; onChanged: (m: string) => void }) {
  return (
    <div className="adm-scroll">
      <table className="adm-table">
        <caption className="adm-vh">Adjustment cases</caption>
        <thead>
          <tr>
            {[...(withOrder ? ['Registration', 'Delegate'] : []), 'Recorded', 'Kind', 'Amount', 'Suggested', 'Status', 'Reason', 'Voucher slot', 'Notified', 'Actions'].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              {withOrder && (
                <>
                  <th scope="row">{a.orderCode}</th>
                  <td>
                    {a.name}
                    <br />
                    <span className="adm-help">
                      {a.email}
                      {a.packageName ? `, ${a.packageName}` : ''}
                    </span>
                  </td>
                </>
              )}
              {!withOrder ? <th scope="row">{when(a.createdAt)}</th> : <td>{when(a.createdAt)}</td>}
              <td>{KIND_LABEL[a.kind]}</td>
              <td className="adm-num">{vnd(a.amount)}</td>
              <td className="adm-num">{a.suggestedAmount == null ? 'none' : vnd(a.suggestedAmount)}</td>
              <td>
                {STATUS_LABEL[a.status]}
                {a.status === 'voided' && a.voidReason ? <span className="adm-help"> ({a.voidReason})</span> : null}
              </td>
              <td>
                {a.reason}
                <br />
                <span className="adm-help">by {a.createdBy ?? 'unknown'}</span>
              </td>
              <td>{a.kind === 'cancellation' ? (a.slotReleased ? 'Released' : 'Not released') + (a.slotReleaseNote ? `: ${a.slotReleaseNote}` : '') : 'n/a'}</td>
              <td>{a.notifiedAt ? when(a.notifiedAt) : 'Not yet'}</td>
              <td>
                <AdjustmentActions a={a} onChanged={onChanged} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function OrderAdjustments({ code }: { code: string }) {
  const [data, setData] = useState<{ adjustments: Adj[]; suggestions: Suggestions } | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [kind, setKind] = useState<'late_fine' | 'cancellation' | 'other'>('late_fine')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [by, setBy] = useState(readBy)
  const [release, setRelease] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ferr, setFerr] = useState('')
  const base = `/api/admin/orders/${encodeURIComponent(code)}/adjustments`
  const load = useCallback(async () => {
    setErr('')
    try {
      setData(await api<{ adjustments: Adj[]; suggestions: Suggestions }>('GET', base))
    } catch (x) {
      setErr(errText(x))
    }
  }, [base])
  useEffect(() => {
    void load()
  }, [load])
  const sug = data?.suggestions
  const suggestedFor = (k: string): number | null => (k === 'late_fine' ? (sug?.lateFine?.amount ?? null) : k === 'cancellation' ? (sug?.cancellation?.refundAmount ?? null) : null)
  const pickKind = (k: 'late_fine' | 'cancellation' | 'other') => {
    setKind(k)
    const v = suggestedFor(k)
    setAmount(v == null ? '' : String(v))
  }
  const check = (): boolean => {
    if (!/^\d+$/.test(amount.trim())) return setFerr('Enter the amount as a whole number of VND, 0 or more.'), false
    if (!reason.trim()) return setFerr('Enter a reason.'), false
    if (!by.trim()) return setFerr('Enter your name.'), false
    setFerr('')
    return true
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!check()) return
    if (kind === 'cancellation') setConfirm(true)
    else void send()
  }
  const send = async () => {
    setBusy(true)
    setFerr('')
    try {
      saveBy(by.trim())
      const r = await api<{ adjustment: Adj; slotReleased: boolean }>('POST', base, {
        kind,
        amount: Number(amount),
        reason: reason.trim(),
        by: by.trim(),
        ...(kind === 'cancellation' ? { releaseSlot: release } : {}),
      })
      setConfirm(false)
      setReason('')
      setNote(`${KIND_LABEL[kind]} recorded.${kind === 'cancellation' ? ` Voucher slot: ${r.adjustment.slotReleased ? 'released' : 'not released'}${r.adjustment.slotReleaseNote ? ` (${r.adjustment.slotReleaseNote})` : ''}.` : ''}`)
      await load()
    } catch (x) {
      setConfirm(false)
      setFerr(adjError(x))
    } finally {
      setBusy(false)
    }
  }
  const c = sug?.cancellation
  const l = sug?.lateFine
  const slotText = !release ? 'The voucher slot will NOT be released (you unticked the box).' : c?.slotRelease ? (c.slotRelease.willRelease ? `Voucher slot will be released (${c.slotRelease.note}).` : `No slot released: ${c.slotRelease.note}.`) : ''
  return (
    <div className="adm-adjust">
      <h3 className="adm-h3">Adjustments</h3>
      <p className="adm-help">Late fines and cancellations are handled by hand. Recording a case does not charge, refund or e-mail anyone. Cases are never deleted; a mistake is voided.</p>
      {err && <Status kind="error">{err}</Status>}
      {!data && !err && <p className="adm-help">Loading adjustments</p>}
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {data && (
        <>
          {data.adjustments.length === 0 ? <p className="adm-help">No cases recorded for this registration.</p> : <AdjTable rows={data.adjustments} withOrder={false} onChanged={(m) => { setNote(m); void load() }} />}
          <div className="adm-summary">
            <strong>Suggestions (server time, you can override)</strong>
            <ul>
              <li>{l ? `Late fine: ${vnd(l.amount)}${l.merchAmount ? ` (plus ${vnd(l.merchAmount)} if merchandise is late too, ${vnd(l.withMerchAmount ?? l.amount)})` : ''}.` : 'Late fine: no suggestion for this order.'}</li>
              <li>
                {c
                  ? c.tier
                    ? `Cancellation: ${TIER_LABEL[c.tier]}, suggested refund ${vnd(c.refundAmount ?? 0)} of ${vnd(c.paidAmount ?? 0)} paid. Free until ${when(c.freeUntil)} UTC, fee-bearing until ${when(c.cutoff)} UTC.`
                    : `Cancellation: no suggestion. ${c.note}`
                  : 'Cancellation: no suggestion for this registration.'}
              </li>
            </ul>
          </div>
          <form className="adm-card" onSubmit={submit} noValidate aria-labelledby="adm-adj-form-h" hidden={!may('payments.manage')}>
            <h4 id="adm-adj-form-h" className="adm-h3">
              Record a case
            </h4>
            <div className="adm-grid">
              <div>
                <label htmlFor={`adm-adj-kind-${code}`}>Kind</label>
                <select id={`adm-adj-kind-${code}`} value={kind} onChange={(e) => pickKind(e.target.value as 'late_fine' | 'cancellation' | 'other')}>
                  <option value="late_fine">Late fine (amount to collect)</option>
                  <option value="cancellation">Cancellation (amount to refund)</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor={`adm-adj-amount-${code}`}>Amount (VND)</label>
                <input id={`adm-adj-amount-${code}`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby={`adm-adj-amount-help-${code}`} />
                <p id={`adm-adj-amount-help-${code}`} className="adm-help">
                  Prefilled from the suggestion when there is one. Change it if the OC decides otherwise.
                </p>
              </div>
              <div>
                <label htmlFor={`adm-adj-by-${code}`}>Your name</label>
                <input id={`adm-adj-by-${code}`} value={by} maxLength={80} autoComplete="off" onChange={(e) => setBy(e.target.value)} />
              </div>
            </div>
            <label htmlFor={`adm-adj-reason-${code}`}>Reason (required, 500 characters at most)</label>
            <textarea id={`adm-adj-reason-${code}`} value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
            {kind === 'cancellation' && (
              <label className="adm-check">
                <input type="checkbox" checked={release} onChange={(e) => setRelease(e.target.checked)} />
                Give the voucher slot back (only done while the voucher is still valid)
              </label>
            )}
            {ferr && <Status kind="error">{ferr}</Status>}
            <div className="adm-actions">
              <button className="adm-btn adm-primary" disabled={busy}>
                {busy ? 'Saving' : 'Record case'}
              </button>
            </div>
          </form>
          {confirm && (
            <Modal title="Record this cancellation" onClose={() => setConfirm(false)}>
              <dl className="adm-dl">
                <dt>Registration</dt>
                <dd>{code}</dd>
                <dt>Refund amount</dt>
                <dd>{vnd(Number(amount))}</dd>
                <dt>Voucher slot</dt>
                <dd>{slotText || 'No voucher or promo slot on this registration.'}</dd>
              </dl>
              <p className="adm-help">The registration stays as it is and all files are kept. Nothing is refunded by the system and the delegate is not e-mailed.</p>
              <div className="adm-actions">
                <button type="button" className="adm-btn adm-primary" onClick={() => void send()} disabled={busy}>
                  {busy ? 'Saving' : 'Record cancellation'}
                </button>
                <button type="button" className="adm-btn" onClick={() => setConfirm(false)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  )
}

function AdjustmentsTab() {
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [unnotified, setUnnotified] = useState(false)
  const [rows, setRows] = useState<Adj[] | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const reqId = useRef(0)
  const load = useCallback(async () => {
    const id = ++reqId.current
    setRows(null)
    setErr('')
    const p = new URLSearchParams()
    if (kind) p.set('kind', kind)
    if (status) p.set('status', status)
    if (unnotified) p.set('notified', 'false')
    try {
      const r = await api<{ adjustments: Adj[] }>('GET', `/api/admin/adjustments?${p.toString()}`)
      if (id === reqId.current) setRows(r.adjustments)
    } catch (x) {
      if (id === reqId.current) setErr(errText(x))
    }
  }, [kind, status, unnotified])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <section aria-labelledby="adm-adjtab-h">
      <h2 id="adm-adjtab-h" className="adm-h2">
        Adjustments
      </h2>
      <p className="adm-help">Late fines and cancellations across all registrations. Add a case from a registration's details (Registrations tab).</p>
      <div className="adm-bar">
        <label htmlFor="adm-f-kind">Kind</label>
        <select id="adm-f-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All</option>
          <option value="late_fine">Late fine</option>
          <option value="cancellation">Cancellation</option>
          <option value="other">Other</option>
          <option value="package_refund">Package change: refund</option>
          <option value="package_topup">Package change: extra payment</option>
        </select>
        <label htmlFor="adm-f-status">Status</label>
        <select id="adm-f-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="adm-check">
          <input type="checkbox" checked={unnotified} onChange={(e) => setUnnotified(e.target.checked)} />
          Not yet notified
        </label>
        <button type="button" className="adm-btn" onClick={() => void load()}>
          Reload
        </button>
      </div>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      {!err && rows === null && <p className="adm-help adm-block">Loading cases</p>}
      {rows && rows.length === 0 && <p className="adm-help adm-block">No cases match these filters.</p>}
      {rows && rows.length > 0 && (
        <AdjTable
          rows={rows}
          withOrder
          onChanged={(m) => {
            setNote(m)
            void load()
          }}
        />
      )}
    </section>
  )
}

/* ---------- page ---------- */
/* ---------- team (owner only) ---------- */
type AdminUser = { id: number; email: string; name: string; role: Role; active: boolean; createdAt: string | null; createdBy: string | null; lastLoginAt: string | null }

const fmtWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

/* 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I). Shown once to the owner, who hands it over. */
function makePassword(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const a = new Uint32Array(16)
  crypto.getRandomValues(a)
  return Array.from(a, (n) => chars[n % chars.length]).join('')
}

function PasswordField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <>
      <label htmlFor={id}>Password</label>
      <div className="adm-inline">
        <input id={id} type="text" autoComplete="new-password" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-help`} />
        <button type="button" className="adm-btn" onClick={() => onChange(makePassword())}>
          Generate
        </button>
      </div>
      <p id={`${id}-help`} className="adm-help">
        12 to 200 characters. Give it to the person yourself; it is not shown again.
      </p>
    </>
  )
}

function AddAccount({ onAdded }: { onAdded: (m: string, password: string) => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('dele')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!name.trim() || !email.trim()) return setErr('Enter a name and a user.')
    if (password.length < 12) return setErr('The password needs at least 12 characters.')
    setBusy(true)
    try {
      await api('POST', '/api/admin/users', { name: name.trim(), email: email.trim(), role, password })
      onAdded(`Account created for ${email.trim()}.`, password)
      setName('')
      setEmail('')
      setPassword('')
      setRole('dele')
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="adm-card" onSubmit={submit} noValidate>
      <h2 className="adm-h2">Add an account</h2>
      <div className="adm-grid">
        <div className="adm-field">
          <label htmlFor="adm-new-name">Name</label>
          <input id="adm-new-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <div className="adm-field">
          <label htmlFor="adm-new-email">User</label>
          <input id="adm-new-email" type="text" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </div>
        <div className="adm-field">
          <label htmlFor="adm-new-role">Role</label>
          <select id="adm-new-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <small className="adm-help">{ROLE_NOTE[role]}</small>
        </div>
      </div>
      <PasswordField id="adm-new-pass" value={password} onChange={setPassword} />
      {err && <Status kind="error">{err}</Status>}
      <button className="adm-btn adm-primary" disabled={busy}>
        {busy ? 'Creating' : 'Create account'}
      </button>
    </form>
  )
}

function ResetPassword({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: (m: string, password: string) => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 12) return setErr('The password needs at least 12 characters.')
    setBusy(true)
    setErr('')
    try {
      await api('PATCH', `/api/admin/users/${user.id}`, { password })
      onDone(`New password set for ${user.email}.`, password)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={`Reset password for ${user.name}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <PasswordField id="adm-reset-pass" value={password} onChange={setPassword} />
        {err && <Status kind="error">{err}</Status>}
        <div className="adm-actions">
          <button className="adm-btn adm-primary" disabled={busy}>
            {busy ? 'Saving' : 'Set password'}
          </button>
          <button type="button" className="adm-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

function TeamTab({ me }: { me: Me }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string; password?: string } | null>(null)
  const [reset, setReset] = useState<AdminUser | null>(null)
  const load = useCallback(async () => {
    try {
      const r = await api<{ users: AdminUser[] }>('GET', '/api/admin/users')
      setUsers(r.users)
    } catch (x) {
      setMsg({ kind: 'error', text: errText(x) })
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const patch = async (u: AdminUser, body: Record<string, unknown>, done: string) => {
    setMsg(null)
    try {
      await api('PATCH', `/api/admin/users/${u.id}`, body)
      setMsg({ kind: 'ok', text: done })
      await load()
    } catch (x) {
      setMsg({ kind: 'error', text: errText(x) })
    }
  }
  const added = (text: string, password: string) => {
    setReset(null)
    setMsg({ kind: 'ok', text, password })
    void load()
  }
  return (
    <>
      {msg && (
        <Status kind={msg.kind}>
          {msg.text}
          {msg.password && (
            <>
              {' '}
              Password: <code>{msg.password}</code> <CopyButton text={msg.password} label="the password" />
            </>
          )}
        </Status>
      )}
      <div className="adm-scroll">
        <table className="adm-table adm-table-narrow">
          <thead>
            <tr>
              <th>Name</th>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
              <th>Last sign-in</th>
              <th>
                <span className="adm-vh">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(users ?? []).map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td className="adm-tc">{u.email}</td>
                <td>
                  <span className="adm-chip">{ROLE_LABEL[u.role] || u.role}</span>
                </td>
                <td>
                  <span className={u.active ? 'adm-chip adm-chip-ok' : 'adm-chip adm-chip-off'}>{u.active ? 'Active' : 'Deactivated'}</span>
                </td>
                <td>{fmtWhen(u.lastLoginAt)}</td>
                <td className="adm-row-actions">
                  <button type="button" className="adm-btn adm-small" onClick={() => setReset(u)}>
                    Reset password
                  </button>
                  <select
                    className="adm-small-select"
                    aria-label={`Role of ${u.name}`}
                    value={u.role}
                    onChange={(e) => patch(u, { role: e.target.value }, `${u.name} is now ${ROLE_LABEL[e.target.value as Role]}.`)}
                  >
                    {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="adm-btn adm-small" onClick={() => patch(u, { active: !u.active }, u.active ? `${u.name} can no longer sign in.` : `${u.name} can sign in again.`)}>
                    {u.active ? 'Deactivate' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
            {users && users.length === 0 && (
              <tr>
                <td colSpan={6} className="adm-empty">
                  No accounts yet. Add the first owner below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <AddAccount onAdded={added} />
      {reset && <ResetPassword user={reset} onClose={() => setReset(null)} onDone={added} />}
    </>
  )
}

/* ---------- analytics: visits, clicks and UTM links ---------- */
type Split = { vn: number; other: number }
type TopRow = { key: string; vn: number; other: number; total: number }
type Campaign = { source: string; medium: string; campaign: string; content: string; views: number; clicks: number; orders: number; vn: number; other: number; registered: boolean; linkId: number | null; name: string; driveUrl: string; imageUrl: string }
type Summary = {
  range: { from: string; to: string; group: string }
  totals: { views: Split; visitors: Split; clicks: Split; orders: Split }
  series: { t: string; vn: number; other: number }[]
  pages: TopRow[]
  clicks: TopRow[]
  referrers: TopRow[]
  countries: TopRow[]
  campaigns: Campaign[]
  untagged: { registered: number }
  funnel: { visit: Split; registerPage: Split; order: Split }
}
type UtmLink = { id: number; name: string; url: string; baseUrl: string; source: string; medium: string; campaign: string; content: string; driveUrl: string; imageUrl: string; note: string; archived: boolean; views: number; clicks: number; orders: number }

const sum2 = (s: Split) => s.vn + s.other
const isoDay = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)

function Tile({ label, value, split }: { label: string; value: number; split: Split }) {
  return (
    <div className="adm-tile">
      <span className="adm-tile-l">{label}</span>
      <strong className="adm-tile-v">{value.toLocaleString('en-GB')}</strong>
      <small>
        Vietnam {split.vn.toLocaleString('en-GB')} · Abroad {split.other.toLocaleString('en-GB')}
      </small>
    </div>
  )
}

/* Two lines on a plain grid: Vietnam in the ink colour, abroad in a muted blue. The table below the chart carries the same numbers for screen readers. */
function LineChart({ rows }: { rows: { t: string; vn: number; other: number }[] }) {
  const W = 720
  const H = 220
  const L = 36
  const B = 24
  const max = Math.max(1, ...rows.map((r) => Math.max(r.vn, r.other)))
  const x = (i: number) => L + (rows.length <= 1 ? 0 : (i * (W - L - 8)) / (rows.length - 1))
  const y = (v: number) => 8 + (1 - v / max) * (H - B - 8)
  const path = (k: 'vn' | 'other') => rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r[k]).toFixed(1)}`).join(' ')
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f))
  const every = Math.max(1, Math.ceil(rows.length / 8))
  return (
    <figure className="adm-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Page views over time, Vietnam and abroad">
        {ticks.map((tv) => (
          <g key={tv}>
            <line x1={L} x2={W - 8} y1={y(tv)} y2={y(tv)} className="adm-grid" />
            <text x={L - 6} y={y(tv) + 4} textAnchor="end" className="adm-axis">
              {tv}
            </text>
          </g>
        ))}
        {rows.map((r, i) =>
          i % every === 0 ? (
            <text key={r.t} x={x(i)} y={H - 6} textAnchor="middle" className="adm-axis">
              {r.t.length > 10 ? r.t.slice(11, 16) : r.t.slice(5)}
            </text>
          ) : null,
        )}
        <path d={path('other')} className="adm-line adm-line-b" fill="none" />
        <path d={path('vn')} className="adm-line adm-line-a" fill="none" />
      </svg>
      <figcaption className="adm-legend">
        <span className="adm-key adm-key-a" /> Vietnam <span className="adm-key adm-key-b" /> Abroad
      </figcaption>
    </figure>
  )
}

function TopTable({ title, rows, empty }: { title: string; rows: TopRow[]; empty: string }) {
  return (
    <section className="adm-card">
      <h3 className="adm-h3">{title}</h3>
      <div className="adm-scroll">
      <table className="adm-table adm-top">
        <thead>
          <tr>
            <th>Name</th>
            <th className="adm-num">Vietnam</th>
            <th className="adm-num">Abroad</th>
            <th className="adm-num">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="adm-tc">{r.key}</td>
              <td className="adm-num">{r.vn}</td>
              <td className="adm-num">{r.other}</td>
              <td className="adm-num">{r.total}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="adm-empty">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
    </section>
  )
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span className="adm-muted">none</span>
  )
}

const EMPTY_LINK = { name: '', baseUrl: 'https://aivconference.com/', source: '', medium: '', campaign: '', content: '', driveUrl: '', imageUrl: '', note: '' }

function LinkForm({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState(EMPTY_LINK)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof EMPTY_LINK) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      await api('POST', '/api/admin/utm-links', Object.fromEntries(Object.entries(v).filter(([, val]) => val.trim() !== '')))
      setV(EMPTY_LINK)
      setMsg({ kind: 'ok', text: 'UTM link saved.' })
      onDone()
    } catch (x) {
      setMsg({ kind: 'error', text: errText(x) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="adm-card adm-form-grid" onSubmit={submit}>
      <h3 className="adm-h3">New UTM link</h3>
      {msg && <Status kind={msg.kind}>{msg.text}</Status>}
      <Field id="ul-name" label="Name">
        <input id="ul-name" className="adm-input" value={v.name} onChange={set('name')} maxLength={120} required />
      </Field>
      <Field id="ul-base" label="Base address" help="The page the link opens. Must start with https://">
        <input id="ul-base" className="adm-input" value={v.baseUrl} onChange={set('baseUrl')} maxLength={500} />
      </Field>
      <Field id="ul-src" label="Source (utm_source)" help="Where it is posted: facebook, instagram, newsletter">
        <input id="ul-src" className="adm-input" value={v.source} onChange={set('source')} maxLength={60} required />
      </Field>
      <Field id="ul-med" label="Medium (utm_medium)" help="Kind of channel: social, email, qr">
        <input id="ul-med" className="adm-input" value={v.medium} onChange={set('medium')} maxLength={60} />
      </Field>
      <Field id="ul-cam" label="Campaign (utm_campaign)" help="For example early_bird">
        <input id="ul-cam" className="adm-input" value={v.campaign} onChange={set('campaign')} maxLength={60} required />
      </Field>
      <Field id="ul-con" label="Content (utm_content)" help="Tells posts of one campaign apart: post1, story2">
        <input id="ul-con" className="adm-input" value={v.content} onChange={set('content')} maxLength={60} />
      </Field>
      <Field id="ul-drv" label="Google Drive content link" help="The folder or file with the post content">
        <input id="ul-drv" className="adm-input" value={v.driveUrl} onChange={set('driveUrl')} maxLength={500} placeholder="https://drive.google.com/..." />
      </Field>
      <Field id="ul-img" label="Post image link" help="The image that was published">
        <input id="ul-img" className="adm-input" value={v.imageUrl} onChange={set('imageUrl')} maxLength={500} placeholder="https://..." />
      </Field>
      <Field id="ul-note" label="Note">
        <input id="ul-note" className="adm-input" value={v.note} onChange={set('note')} maxLength={300} />
      </Field>
      <div>
        <button type="submit" className="adm-btn adm-primary" disabled={busy}>
          {busy ? 'Saving' : 'Save link'}
        </button>
      </div>
    </form>
  )
}

function AnalyticsTab() {
  const [days, setDays] = useState(30)
  const [group, setGroup] = useState<'day' | 'hour'>('day')
  const [data, setData] = useState<Summary | null>(null)
  const [links, setLinks] = useState<UtmLink[] | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    setErr('')
    const to = new Date()
    const from = new Date(to.getTime() - (days - 1) * 86400_000)
    try {
      const [s, l] = await Promise.all([
        api<Summary>('GET', `/api/admin/analytics?from=${isoDay(from)}&to=${isoDay(to)}&group=${group}`),
        api<{ links: UtmLink[] }>('GET', '/api/admin/utm-links'),
      ])
      setData(s)
      setLinks(l.links)
    } catch (x) {
      setErr(errText(x))
    }
  }, [days, group])
  useEffect(() => {
    void load()
  }, [load])
  const archive = async (l: UtmLink) => {
    try {
      await api('PATCH', `/api/admin/utm-links/${l.id}`, { archived: !l.archived })
      await load()
    } catch (x) {
      setErr(errText(x))
    }
  }
  const unregistered = (data?.campaigns ?? []).filter((c) => !c.registered).length
  return (
    <>
      <div className="adm-toolbar">
        <label>
          Period{' '}
          <select className="adm-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        <label>
          Chart by{' '}
          <select className="adm-input" value={group} onChange={(e) => setGroup(e.target.value as 'day' | 'hour')}>
            <option value="day">Day</option>
            <option value="hour">Hour</option>
          </select>
        </label>
      </div>
      {err && <Status kind="error">{err}</Status>}
      {data && (
        <>
          <div className="adm-tiles">
            <Tile label="Page views" value={sum2(data.totals.views)} split={data.totals.views} />
            <Tile label="Visitors (counted per day)" value={sum2(data.totals.visitors)} split={data.totals.visitors} />
            <Tile label="Link clicks" value={sum2(data.totals.clicks)} split={data.totals.clicks} />
            <Tile label="Registrations placed" value={sum2(data.totals.orders)} split={data.totals.orders} />
          </div>
          <section className="adm-card">
            <h3 className="adm-h3">Page views over time</h3>
            <LineChart rows={data.series} />
            <p className="adm-help">
              Funnel: {sum2(data.funnel.visit)} visits, {sum2(data.funnel.registerPage)} opened the registration page, {sum2(data.funnel.order)} submitted a registration. Payment is not tracked here.
            </p>
          </section>
          <div className="adm-two">
            <TopTable title="Pages" rows={data.pages} empty="No views yet." />
            <TopTable title="Links clicked" rows={data.clicks} empty="No clicks yet." />
            <TopTable title="Referring sites" rows={data.referrers} empty="No referrers yet." />
            <TopTable title="Countries" rows={data.countries} empty="No countries yet." />
          </div>
          <section className="adm-card">
            <h3 className="adm-h3">Campaign audit</h3>
            {unregistered > 0 && <Status kind="info">{unregistered} campaign(s) bring traffic but have no saved link below, so nobody can check what was posted.</Status>}
            <div className="adm-scroll">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Campaign</th>
                    <th>Content</th>
                    <th className="adm-num">Views</th>
                    <th className="adm-num">Clicks</th>
                    <th className="adm-num">Registrations</th>
                    <th>Saved link</th>
                    <th>Drive content</th>
                    <th>Post image</th>
                  </tr>
                </thead>
                <tbody>
                  {data.campaigns.map((c) => (
                    <tr key={`${c.source}|${c.medium}|${c.campaign}|${c.content}`}>
                      <td>{c.source}</td>
                      <td>{c.campaign}</td>
                      <td>{c.content || ''}</td>
                      <td className="adm-num">{c.views}</td>
                      <td className="adm-num">{c.clicks}</td>
                      <td className="adm-num">{c.orders}</td>
                      <td>{c.registered ? c.name || 'Saved' : <span className="adm-chip adm-chip-off">Not saved</span>}</td>
                      <td>
                        <ExtLink href={c.driveUrl}>Open</ExtLink>
                      </td>
                      <td>
                        <ExtLink href={c.imageUrl}>Open</ExtLink>
                      </td>
                    </tr>
                  ))}
                  {data.campaigns.length === 0 && (
                    <tr>
                      <td colSpan={9} className="adm-empty">
                        No tagged traffic in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <section className="adm-card">
        <h3 className="adm-h3">Saved UTM links</h3>
        <div className="adm-scroll">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Campaign</th>
                <th className="adm-num">Views</th>
                <th className="adm-num">Clicks</th>
                <th className="adm-num">Registrations</th>
                <th>Drive content</th>
                <th>Post image</th>
                <th>
                  <span className="adm-vh">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(links ?? []).map((l) => (
                <tr key={l.id} className={l.archived ? 'adm-dim' : undefined}>
                  <td>{l.name}</td>
                  <td>
                    {l.source} / {l.campaign}
                    {l.content ? ` / ${l.content}` : ''}
                  </td>
                  <td className="adm-num">{l.views}</td>
                  <td className="adm-num">{l.clicks}</td>
                  <td className="adm-num">{l.orders}</td>
                  <td>
                    <ExtLink href={l.driveUrl}>Open</ExtLink>
                  </td>
                  <td>
                    <ExtLink href={l.imageUrl}>Open</ExtLink>
                  </td>
                  <td className="adm-row-actions">
                    <CopyButton text={l.url} label="the link" />
                    <button type="button" className="adm-btn adm-small" onClick={() => archive(l)}>
                      {l.archived ? 'Restore' : 'Archive'}
                    </button>
                  </td>
                </tr>
              ))}
              {links && links.length === 0 && (
                <tr>
                  <td colSpan={8} className="adm-empty">
                    No saved links yet. Add the first one below.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <LinkForm onDone={() => void load()} />
    </>
  )
}

type DashData = {
  totals: { registrations: number; approved: number; paid: number; cancelled: number; voucherUsed: number; cancelRequestsPending: number }
  funnel: { key: string; label: string; n: number }[]
  byStage: Record<string, number>
  byAudience: Record<'vn' | 'intl', { total: number; paid: number }>
  byPackage: { id: string; name: string; audience: string; total: number; paid: number }[]
  series: { day: string; registered: number; paid: number }[]
  slots: Record<string, number>
  money?: { paidVnd: number }
}

function Dashboard() {
  const [d, setD] = useState<DashData | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    api<DashData>('GET', '/api/admin/dashboard')
      .then(setD)
      .catch((x) => setErr(errText(x)))
  }, [])
  if (err) return <Status kind="error">{err}</Status>
  if (!d) return <p className="adm-help adm-loading">Loading</p>
  const t = d.totals
  const top = Math.max(1, ...d.series.map((s) => Math.max(s.registered, s.paid)))
  const fmt = (n: number) => n.toLocaleString('en-US')
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–')
  const tiles: [string, string, string?][] = [
    ['Registrations', fmt(t.registrations)],
    ['Approved', fmt(t.approved), pct(t.approved, t.registrations) + ' of registered'],
    ['Paid', fmt(t.paid), pct(t.paid, t.registrations) + ' of registered'],
    ['Cancelled', fmt(t.cancelled)],
    ['Voucher used', fmt(t.voucherUsed)]
  ]
  if (d.money) tiles.push(['Collected', fmt(d.money.paidVnd) + ' VND'])
  return (
    <>
      <div className="adm-kpis">
        {tiles.map(([k, v, sub]) => (
          <div className="adm-kpi" key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
            {sub && <small>{sub}</small>}
          </div>
        ))}
      </div>
      {t.cancelRequestsPending > 0 && <Status kind="info">{t.cancelRequestsPending} cancellation request(s) are waiting for a decision.</Status>}
      <div className="adm-card">
        <h2 className="adm-h2">Funnel</h2>
        {d.funnel.map((f) => (
          <div className="adm-bar-row" key={f.key}>
            <span>{f.label}</span>
            <div className="adm-bar-track">
              <div className="adm-bar-fill" style={{ width: `${d.funnel[0].n ? (f.n / d.funnel[0].n) * 100 : 0}%` }} />
            </div>
            <b>{fmt(f.n)}</b>
          </div>
        ))}
      </div>
      <div className="adm-card">
        <h2 className="adm-h2">Per day, last 45 days</h2>
        <div className="adm-days" role="img" aria-label="Registered and paid per day">
          {d.series.map((s) => (
            <div className="adm-day" key={s.day} title={`${s.day}: ${s.registered} registered, ${s.paid} paid`}>
              <i className="adm-day-reg" style={{ height: `${(s.registered / top) * 100}%` }} />
              <i className="adm-day-paid" style={{ height: `${(s.paid / top) * 100}%` }} />
            </div>
          ))}
        </div>
        <p className="adm-help">
          <span className="adm-key adm-key-reg" /> Registered <span className="adm-key adm-key-paid" /> Paid. Days are in Vietnam time.
        </p>
      </div>
      <div className="adm-card">
        <h2 className="adm-h2">By package</h2>
        <table className="adm-table">
          <thead>
            <tr>
              <th>Package</th>
              <th>Audience</th>
              <th>Registered</th>
              <th>Paid</th>
              <th>Left</th>
            </tr>
          </thead>
          <tbody>
            {d.byPackage.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.audience === 'intl' ? 'International' : 'Vietnam'}</td>
                <td>{fmt(p.total)}</td>
                <td>{fmt(p.paid)}</td>
                <td>{d.slots[p.id] ?? '–'}</td>
              </tr>
            ))}
            {d.byPackage.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-empty">
                  No registrations yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="adm-help">
          Vietnam {fmt(d.byAudience.vn.total)} registered, {fmt(d.byAudience.vn.paid)} paid. International {fmt(d.byAudience.intl.total)} registered, {fmt(d.byAudience.intl.paid)} paid.
        </p>
      </div>
    </>
  )
}

type View = 'dashboard' | 'mail' | 'orders' | 'analytics' | 'vouchers' | 'adjustments' | 'settings' | 'team'
const VIEW_TITLE: Record<View, string> = { dashboard: 'Dashboard', mail: 'Payment mail', orders: 'Registrations', analytics: 'Analytics', vouchers: 'Vouchers', adjustments: 'Adjustments', settings: 'Settings', team: 'Team' }

export function AdminPage() {
  const [me, setMe] = useState<Me | null>(null)
  const [checking, setChecking] = useState(!!memoryToken)
  const [view, setView] = useState<View | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    document.title = 'Admin | ILEAD 2027'
    onUnauthorized = () => {
      setToken('')
      setMe(null)
      setNotice('Your session ended. Sign in again.')
    }
    if (memoryToken) {
      api<{ user: Me }>('GET', '/api/admin/me')
        .then((r) => setMe(r.user))
        .catch(() => {})
        .finally(() => setChecking(false))
    }
    return () => {
      onUnauthorized = () => {}
    }
  }, [])
  const signOut = () => {
    setToken('')
    setMe(null)
    setNotice('')
    setView(null)
  }
  if (checking) {
    return (
      <div className="adm">
        <p className="adm-help adm-loading">Loading</p>
      </div>
    )
  }
  if (!me) {
    return (
      <div className="adm">
        <SignIn notice={notice} onDone={(u) => {
          setNotice('')
          /* The sign-in reply has no permission list; /me does. Fall back to the reply if /me fails. */
          api<{ user: Me }>('GET', '/api/admin/me').then((r) => setMe(r.user)).catch(() => setMe(u))
        }} />
      </div>
    )
  }
  const NEED: Record<View, string> = { dashboard: 'dashboard.view', mail: 'mail.manage', orders: 'orders.view', analytics: 'analytics.view', vouchers: 'vouchers.view', adjustments: 'adjustments.view', settings: 'settings.manage', team: 'users.manage' }
  activeMe = me
  const views = (Object.keys(NEED) as View[]).filter((v) => can(me, NEED[v]))
  const current: View | null = view && views.includes(view) ? view : views[0] || null
  return (
    <div className="adm">
      <div className="adm-shell">
        <aside className="adm-side">
          <Brand />
          <nav aria-label="Admin sections" className="adm-nav">
            {views.map((v) => (
              <button key={v} type="button" className="adm-nav-item" aria-current={current === v ? 'page' : undefined} onClick={() => setView(v)}>
                {VIEW_TITLE[v]}
              </button>
            ))}
          </nav>
          <div className="adm-user">
            <strong>{me.name}</strong>
            <small>{me.roleLabel || ROLE_LABEL[me.role]}</small>
            <button type="button" className="adm-btn adm-small" onClick={signOut}>
              Sign out
            </button>
          </div>
        </aside>
        <div className="adm-content">
          <header className="adm-top">
            <h1 className="adm-h1">{current ? VIEW_TITLE[current] : 'No access'}</h1>
          </header>
          <main className="adm-main">
            {current === 'dashboard' ? <Dashboard /> : current === 'orders' ? <Orders /> : current === 'mail' ? <MailEditor me={me} /> : current === 'analytics' ? <AnalyticsTab /> : current === 'vouchers' ? <Vouchers /> : current === 'settings' ? <SettingsTab me={me} /> : current === 'team' ? <TeamTab me={me} /> : current === 'adjustments' ? <AdjustmentsTab /> : <p className="adm-help">This account has no sections yet. Ask an Admin to check its role.</p>}
          </main>
        </div>
      </div>
    </div>
  )
}
