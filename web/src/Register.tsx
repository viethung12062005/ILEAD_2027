import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, apiJson, apiUpload } from './api'
import { Payment, SESSION_KEY, sniffType, uploadMessage, type OrderInfo, type PaymentInfo, type PendingFile, type Session } from './RegisterPayment'
import { Scene } from './ui'

/* Public Register page. Options, packages and rounds come from GET /api/registration/config. Prices shown after a voucher check or an
   order are the server's values; the client never computes a price. */

type Pkg = { id: string; base: string; name: string; region: string; price: number; currency: string; note: string; needsVoucher: boolean; halfChoice: boolean; groupSize: number; standalone: boolean; delegateType: string; tshirt: boolean }
type Config = {
  form: { functions: string[]; roles: string[]; expectedRoles: string[]; expectedTerm: string; genders: string[]; rooms: string[]; tshirtSizes: string[]; entities: string[]; southEntities: string[]; maxTextLength: number }
  packages: Pkg[]
  halves: { id: string; name: string; dates: string }[]
  hold: { domesticDays: number; idgDays: number }
  uploads: { idPhoto: { maxFiles: number; maxBytes: number } }
  registrationOpen: boolean
  rounds: { id: string; name: string; label: string; open: boolean; packages: string[] }[]
}
type Voucher = {
  state: 'idle' | 'checking' | 'ok' | 'bad'
  code: string
  message: string
  data?: { label: string; currency: string; basePrice: number; price: number; discount: number; slotsLeft: number | null }
}
type F = Record<string, string>

const STEPS = ['Notice', 'About you', 'Answers', 'Stay', 'Package', 'Review', 'Pay']
const DRAFT_KEY = 'ilead27.draft'
/* Only these are kept in the draft on this device. ID number, date of birth, phone, medical notes, emergency contact and files never are. */
const DRAFT_FIELDS = ['full_name', 'email', 'social_link', 'gender', 'entity', 'nation', 'function', 'role', 'expected_role', 'tshirt_size', 'why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'food_preference', 'room_arrangement', 'night_expectation', 'night_suggestion', 'message', 'delegate', 'base', 'half']

const FIELD_STEP: Record<string, number> = {
  ack_english: 0, consent: 0,
  full_name: 1, email: 1, phone: 1, date_of_birth: 1, gender: 1, gender_other: 1, id_number: 1, social_link: 1, entity: 1, nation: 1, function: 1, role: 1, expected_role: 1, tshirt_size: 1, id_photos: 1,
  why_attend: 2, contribution: 2, agenda_expectation: 2, tribe_expectation: 2,
  food_preference: 3, medical: 3, room_arrangement: 3, emergency_contact: 3, night_expectation: 3, night_suggestion: 3, message: 3,
  package: 4, half: 4, voucher: 4,
}
const LABELS: Record<string, string> = {
  full_name: 'Full name', email: 'Email', phone: 'Phone number', date_of_birth: 'Date of birth', gender: 'Gender', gender_other: 'Gender, in your words', id_number: 'National ID number',
  social_link: 'Facebook link', entity: 'LC / OE', nation: 'Nation', function: 'Function', role: 'Current role', expected_role: 'Expected role', tshirt_size: 'T-shirt size',
  why_attend: 'Why you attend', contribution: 'Your contribution', agenda_expectation: 'Agenda expectations', tribe_expectation: 'Tribe expectations',
  food_preference: 'Food preference', medical: 'Medical conditions', room_arrangement: 'Room arrangement', emergency_contact: 'Emergency contact', night_expectation: 'Night expectations',
  consent: 'Consent', ack_english: 'English acknowledgement', package: 'Package', half: 'Half', id_photos: 'ID card photos',
}
const REQUIRED: Record<number, string[]> = {
  1: ['full_name', 'email', 'phone', 'date_of_birth', 'gender', 'id_number', 'social_link', 'function', 'role', 'expected_role'],
  2: ['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation'],
  3: ['food_preference', 'medical', 'room_arrangement', 'emergency_contact', 'night_expectation'],
}
const EMPTY: F = { delegate: 'vn' }

const ERR_BY_CODE: Record<string, string> = {
  duplicate_email: 'This email is already registered. Use another email or contact the OC team.',
  duplicate_id_number: 'This ID number is already registered. If this is a mistake, contact the OC team.',
  closed: 'Registration is closed right now.',
  round_closed: 'This package is not open in the current round. Choose another package.',
  voucher_required: 'This package needs a valid voucher code.',
  voucher_single: 'Only one voucher can be used per order.',
  voucher_exhausted: 'This voucher has no slots left. Remove it to pay the regular price where the package allows.',
  voucher_expired: 'This voucher has expired.',
  voucher_unknown: 'We do not recognise this voucher code.',
  voucher_not_applicable: 'This voucher does not apply to this package.',
  voucher_wrong_entity: 'This voucher is not valid for your LC / OE.',
  voucher_wrong_delegate: 'This voucher is not valid for this delegate type.',
  voucher_wrong_region: 'This voucher is not valid for your region.',
  voucher_not_started: 'This voucher is not active yet.',
  voucher_misconfigured: 'This voucher has a setup problem. Contact the OC team.',
  half_required: 'Choose which half you attend.',
  card_unavailable: 'Card payment is not available. Pay by bank transfer.',
}
const VOUCHER_MSG: Record<string, string> = {
  voucher_exhausted: 'This voucher has no slots left.',
  voucher_expired: 'This voucher has expired.',
  voucher_unknown: 'We do not recognise this code. Check it and try again.',
  voucher_missing: 'Enter a voucher code.',
  voucher_not_applicable: 'This voucher does not apply to the selected package.',
  voucher_wrong_delegate: 'This voucher is not valid for this delegate type.',
  voucher_wrong_region: 'This voucher is not valid for your region.',
  voucher_wrong_entity: 'This voucher is not valid for your LC / OE.',
  voucher_not_started: 'This voucher is not active yet.',
  voucher_misconfigured: 'This voucher has a setup problem. Contact the OC team.',
}

const vnd = (n: number) => `${n.toLocaleString('en-US')} VND`
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

function loadDraft(): F {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
    const out: F = { ...EMPTY }
    for (const k of DRAFT_FIELDS) if (typeof d[k] === 'string') out[k] = d[k]
    return out
  } catch {
    return { ...EMPTY }
  }
}
function loadSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    return s && typeof s.code === 'string' && typeof s.pollToken === 'string' ? { code: s.code, pollToken: s.pollToken } : null
  } catch {
    return null
  }
}

export function Register() {
  const [cfg, setCfg] = useState<Config | null>(null)
  const [cfgErr, setCfgErr] = useState(false)
  const [session, setSession] = useState<Session | null>(loadSession)
  const [step, setStep] = useState(session ? 6 : 0)
  const [f, setF] = useState<F>(loadDraft)
  const [ack, setAck] = useState(false)
  const [consent, setConsent] = useState(false)
  const [dob, setDob] = useState('')
  const [idNo, setIdNo] = useState('')
  const [phone, setPhone] = useState('')
  const [medical, setMedical] = useState('')
  const [emergency, setEmergency] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [idFiles, setIdFiles] = useState<{ kind: 'id_front' | 'id_back'; file: File; type: string }[]>([])
  const [errors, setErrors] = useState<F>({})
  const [formError, setFormError] = useState('')
  const [voucher, setVoucher] = useState<Voucher>({ state: 'idle', code: '', message: '' })
  const [voucherInput, setVoucherInput] = useState('')
  const [sending, setSending] = useState(false)
  const [payment, setPayment] = useState<PaymentInfo | null>(null)
  const [order, setOrder] = useState<OrderInfo | null>(null)
  const [uploads, setUploads] = useState<PendingFile[]>([])
  const summary = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const seq = useRef(0)
  const submitting = useRef(false)

  useEffect(() => {
    apiJson<Config>('GET', '/api/registration/config')
      .then(setCfg)
      .catch(() => setCfgErr(true))
  }, [])

  /* Draft autosave: non-sensitive fields only. */
  useEffect(() => {
    if (session) return
    const d: F = {}
    for (const k of DRAFT_FIELDS) if (f[k]) d[k] = f[k]
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    } catch {
      /* storage full or blocked: the draft is optional */
    }
  }, [f, session])

  const set = (k: string, v: string) => {
    setF((p) => ({ ...p, [k]: v }))
    setErrors((p) => {
      if (!p[k]) return p
      const n = { ...p }
      delete n[k]
      return n
    })
  }
  const value = (k: string) => (k === 'date_of_birth' ? dob : k === 'id_number' ? idNo : k === 'phone' ? phone : k === 'medical' ? medical : k === 'emergency_contact' ? emergency : f[k] ?? '')
  const setValue = (k: string, v: string) => {
    if (k === 'date_of_birth') setDob(v)
    else if (k === 'id_number') setIdNo(v)
    else if (k === 'phone') setPhone(v)
    else if (k === 'medical') setMedical(v)
    else if (k === 'emergency_contact') setEmergency(v)
    set(k, v)
    if (['date_of_birth', 'id_number', 'phone', 'medical', 'emergency_contact'].includes(k)) {
      setErrors((p) => {
        const n = { ...p }
        delete n[k]
        return n
      })
    }
  }

  const idg = f.delegate === 'idg'
  const south = !idg && !!cfg && cfg.form.southEntities.includes(f.entity || '')
  const pkgId = idg ? 'idg' : f.base ? f.base + (south ? '-south' : '') : ''
  const pkg = cfg?.packages.find((p) => p.id === pkgId)
  const openIds = new Set((cfg?.rounds ?? []).filter((r) => r.open).flatMap((r) => r.packages))
  const choices = (cfg?.packages ?? []).filter((p) => !idg && p.delegateType === 'vn' && p.region === 'north' && !p.standalone && p.groupSize === 0)
  const idgPkg = cfg?.packages.find((p) => p.id === 'idg')

  /* Voucher: validate on the server, and again whenever the package, LC or delegate type changes. */
  const validate = useCallback(
    async (code: string) => {
      const c = code.trim()
      if (!c || !pkgId) return
      const my = ++seq.current
      setVoucher({ state: 'checking', code: c, message: '' })
      try {
        const r = await apiJson<{ valid: boolean; reason?: string; message?: string; code?: string; label?: string; currency?: string; basePrice?: number; price?: number; discount?: number; slotsLeft?: number | null }>(
          'POST', '/api/vouchers/validate', { code: c, package: pkgId, delegateType: idg ? 'idg' : 'vn', entity: idg ? undefined : f.entity },
        )
        if (my !== seq.current) return
        if (r.valid) setVoucher({ state: 'ok', code: r.code || c, message: '', data: { label: r.label || c, currency: r.currency || 'VND', basePrice: r.basePrice ?? 0, price: r.price ?? 0, discount: r.discount ?? 0, slotsLeft: r.slotsLeft ?? null } })
        else {
          const base = VOUCHER_MSG[r.reason || ''] || r.message || 'This voucher cannot be used.'
          const extra = r.reason === 'voucher_exhausted' ? (pkg?.needsVoucher ? ' This package is only sold with a voucher.' : ' The regular price applies.') : ''
          setVoucher({ state: 'bad', code: c, message: base + extra })
        }
      } catch (e) {
        if (my !== seq.current) return
        const m = e instanceof ApiError && e.status === 429 ? 'Too many checks. Wait a minute and try again.' : 'We could not check the voucher. Try again.'
        setVoucher({ state: 'bad', code: c, message: m })
      }
    },
    [pkgId, idg, f.entity, pkg?.needsVoucher],
  )
  const lastKey = useRef('')
  useEffect(() => {
    const key = `${pkgId}|${idg}|${f.entity}`
    if (key !== lastKey.current) {
      lastKey.current = key
      if (voucher.code && voucher.state !== 'checking') void validate(voucher.code)
    }
  }, [pkgId, idg, f.entity, voucher.code, voucher.state, validate])

  useEffect(() => {
    heading.current?.focus()
  }, [step])

  const removeVoucher = () => {
    seq.current++
    setVoucher({ state: 'idle', code: '', message: '' })
    setVoucherInput('')
  }

  /* Per-step validation (the server validates everything again). */
  const check = (s: number): F => {
    const e: F = {}
    if (s === 0) {
      if (!ack) e.ack_english = 'Please confirm that you will fill in the form in English.'
      if (!consent) e.consent = 'You need to accept the consent notice to register.'
    }
    if (s >= 1 && s <= 3)
      for (const k of REQUIRED[s]) if (!value(k).trim()) e[k] = `${LABELS[k]} is required.`
    if (s === 1) {
      if (f.email && !isEmail(f.email.trim())) e.email = 'Enter a valid email address.'
      if (phone && !/^\+?[0-9 ().-]{7,20}$/.test(phone)) e.phone = 'Enter a valid phone number.'
      if (f.gender === 'Other' && !(f.gender_other || '').trim()) e.gender_other = 'Describe your gender in your own words.'
      if (idg ? !(f.nation || '').trim() : !f.entity) e[idg ? 'nation' : 'entity'] = idg ? 'Nation is required.' : 'Choose your LC / OE.'
      if (pkg?.tshirt !== false && !idg && !f.tshirt_size) e.tshirt_size = 'T-shirt size is required.'
      if (!idFiles.some((x) => x.kind === 'id_front')) e.id_photos = 'Add a photo or scan of the front of your ID card.'
      else if (!idFiles.some((x) => x.kind === 'id_back')) e.id_photos = 'Add a photo or scan of the back of your ID card.'
    }
    if (s === 4) {
      if (!pkg) e.package = 'Choose a package.'
      else {
        if (!idg && !openIds.has(pkg.id)) e.package = 'This package is not open in the current round.'
        if (pkg.halfChoice && !f.half) e.half = 'Choose which half you attend.'
        if (pkg.needsVoucher && voucher.state !== 'ok') e.voucher = voucher.state === 'bad' ? voucher.message : 'This package needs a valid voucher code. Enter it and press Apply.'
        if (voucher.state === 'checking') e.voucher = 'Wait for the voucher check to finish.'
        if (voucher.state === 'bad' && !pkg.needsVoucher) e.voucher = 'Fix or remove the voucher before continuing.'
      }
    }
    return e
  }

  const fail = (e: F) => {
    setErrors(e)
    window.setTimeout(() => summary.current?.focus(), 0)
  }
  const go = (s: number) => {
    setErrors({})
    setFormError('')
    setStep(s)
    window.scrollTo(0, 0)
  }
  const keyOf = (k: string) => (k === 'name' ? 'full_name' : k)

  const submit = async () => {
    if (submitting.current || !cfg || !pkg) return
    for (const s of [0, 1, 2, 3, 4]) {
      const e = check(s)
      if (Object.keys(e).length) {
        go(s)
        fail(e)
        return
      }
    }
    submitting.current = true
    setSending(true)
    setFormError('')
    const registration: Record<string, string | boolean> = {
      form: 'v2', package: pkg.id, consent: true, ack_english: true,
      date_of_birth: dob, id_number: idNo.trim(), medical: medical.trim(), emergency_contact: emergency.trim(),
    }
    for (const k of ['gender', 'gender_other', 'social_link', 'entity', 'nation', 'function', 'role', 'expected_role', 'tshirt_size', 'why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'food_preference', 'room_arrangement', 'night_expectation', 'night_suggestion', 'message', 'half'] as const) {
      if (k === 'entity' && idg) continue
      if (k === 'nation' && !idg) continue
      if (k === 'tshirt_size' && idg) continue
      if (k === 'half' && !pkg.halfChoice) continue
      if (k === 'gender_other' && f.gender !== 'Other') continue
      if ((f[k] || '').trim()) registration[k] = f[k].trim()
    }
    if (voucher.state === 'ok') registration.voucher_code = voucher.code
    try {
      const r = await apiJson<{ order: OrderInfo; payment: PaymentInfo | null; pollToken: string }>('POST', '/api/orders', {
        kind: 'registration',
        paymentMethod: idg ? 'bank' : 'vietqr',
        customer: { name: (f.full_name || '').trim(), email: f.email.trim(), phone: phone.trim() },
        registration,
        website: honeypot,
      })
      const s: Session = { code: r.order.code, pollToken: r.pollToken }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(s))
      localStorage.removeItem(DRAFT_KEY)
      setSession(s)
      setOrder(r.order)
      setPayment(r.payment)
      const queued: PendingFile[] = idFiles.map((x, i) => ({ id: i + 1, kind: x.kind, file: x.file, type: x.type, state: 'waiting', progress: 0 }))
      setUploads(queued)
      setIdFiles([])
      go(6)
      void sendQueue(s, queued)
    } catch (e) {
      handleSubmitError(e)
    } finally {
      submitting.current = false
      setSending(false)
    }
  }

  const handleSubmitError = (e: unknown) => {
    if (!(e instanceof ApiError)) return setFormError('Something went wrong. Try again.')
    if (e.status === 400 && e.fields) {
      const m: F = {}
      for (const [k, v] of Object.entries(e.fields)) m[keyOf(k)] = v
      const steps = Object.keys(m).map((k) => FIELD_STEP[k] ?? 4)
      go(Math.min(...steps))
      fail(m)
      return
    }
    if (e.status === 429) return setFormError('Too many requests from your connection. Wait a few minutes and try again.')
    if (e.status === 0) return setFormError(e.message)
    const msg = ERR_BY_CODE[e.code] || e.message
    const target = e.code === 'duplicate_email' ? 1 : e.code === 'duplicate_id_number' ? 1 : 4
    const key = e.code === 'duplicate_email' ? 'email' : e.code === 'duplicate_id_number' ? 'id_number' : e.code.startsWith('voucher_') ? 'voucher' : 'package'
    if (e.status === 409 || e.status === 400) {
      go(target)
      fail({ [key]: msg })
      return
    }
    setFormError(msg)
  }

  /* ID card photos are sent one after another once the order exists (uploads need the order token). */
  const sendOne = async (s: Session, item: PendingFile) => {
    const patch = (p: Partial<PendingFile>) => setUploads((u) => u.map((x) => (x.id === item.id ? { ...x, ...p } : x)))
    patch({ state: 'sending', progress: 0, error: undefined })
    try {
      await apiUpload(`/api/orders/${encodeURIComponent(s.code)}/files/${item.kind}`, item.file, item.type, { 'X-Order-Token': s.pollToken }, (p) => patch({ progress: p }))
      patch({ state: 'done', progress: 1 })
    } catch (e) {
      patch({ state: 'error', error: uploadMessage(e) })
    }
  }
  const sendQueue = async (s: Session, items: PendingFile[]) => {
    for (const it of items) await sendOne(s, it)
  }
  const retryFile = (id: number) => {
    const it = uploads.find((x) => x.id === id)
    if (it && session) void sendOne(session, it)
  }

  const forget = () => {
    sessionStorage.removeItem(SESSION_KEY)
    setSession(null)
    setOrder(null)
    setPayment(null)
    setUploads([])
    setF({ ...EMPTY })
    setAck(false)
    setConsent(false)
    setDob('')
    setIdNo('')
    setPhone('')
    setMedical('')
    setEmergency('')
    removeVoucher()
    go(0)
  }

  const addIds = async (kind: 'id_front' | 'id_back', list: FileList | null) => {
    if (!list || !cfg) return
    const max = cfg.uploads.idPhoto.maxFiles
    const limit = cfg.uploads.idPhoto.maxBytes
    const next = [...idFiles]
    let msg = ''
    for (const file of Array.from(list)) {
      if (next.length >= max) {
        msg = `You can add up to ${max} files.`
        break
      }
      if (file.size > limit) {
        msg = `${file.name} is larger than ${Math.round(limit / 1048576)} MB.`
        continue
      }
      const type = await sniffType(file)
      if (!type) {
        msg = `${file.name} is not a JPG, PNG or PDF file.`
        continue
      }
      next.push({ kind, file, type })
    }
    setIdFiles(next)
    setErrors((p) => {
      const n = { ...p }
      if (msg) n.id_photos = msg
      else delete n.id_photos
      return n
    })
  }

  const onContinue = (e: FormEvent) => {
    e.preventDefault()
    if (step === 5) return void submit()
    const err = check(step)
    if (Object.keys(err).length) return fail(err)
    go(step + 1)
  }

  const errList = Object.entries(errors)
  const max = cfg?.form.maxTextLength ?? 2000

  /* ----- small field helpers ----- */
  const err = (k: string) => errors[k]
  const ctl = (k: string) => ({ id: `f-${k}`, 'aria-invalid': err(k) ? true : undefined, 'aria-describedby': err(k) ? `e-${k}` : undefined })
  const errMsg = (k: string) => (err(k) ? <span className="field-err" id={`e-${k}`}>{err(k)}</span> : null)
  const Req = () => <span aria-hidden="true"> *</span>
  const text = ({ k, label, type = 'text', auto, hint, optional, full }: { k: string; label: string; type?: string; auto?: string; hint?: string; optional?: boolean; full?: boolean }) => (
    <label className={full ? 'full' : undefined}>
      <span>{label}{optional ? ' (optional)' : <Req />}</span>
      <input {...ctl(k)} type={type} required={!optional} autoComplete={auto} value={value(k)} onChange={(e) => setValue(k, e.target.value)} />
      {hint && <span className="hint">{hint}</span>}
      {errMsg(k)}
    </label>
  )
  const pick = ({ k, label, options, optional }: { k: string; label: string; options: string[]; optional?: boolean }) => (
    <label>
      <span>{label}{optional ? ' (optional)' : <Req />}</span>
      <select {...ctl(k)} required={!optional} value={value(k)} onChange={(e) => setValue(k, e.target.value)}>
        <option value="" disabled>Choose</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
      {errMsg(k)}
    </label>
  )
  const long = ({ k, label, optional, hint }: { k: string; label: string; optional?: boolean; hint?: string }) => (
    <label className="full">
      <span>{label}{optional ? ' (optional)' : <Req />}</span>
      {hint && <span className="hint">{hint}</span>}
      <textarea {...ctl(k)} rows={4} maxLength={max} required={!optional} value={value(k)} onChange={(e) => setValue(k, e.target.value)} />
      <span className="hint">{value(k).length} / {max}</span>
      {errMsg(k)}
    </label>
  )

  /* ----- steps ----- */
  let body: ReactNode = null
  if (step === 0)
    body = (
      <div className="form">
        <p className="full notice">Fill in this form in English. If you skip questions or write in another language, the OC may ask you to resubmit.</p>
        <p className="full">After you register, you pay by bank transfer and upload a proof. The OC F&amp;L team confirms your payment by hand after checking the bank statement, so confirmation is not instant.</p>
        <fieldset className="full delegate">
          <legend>Delegate type</legend>
          <label className="check-row"><input type="radio" name="delegate" checked={!idg} onChange={() => set('delegate', 'vn')} /> <span>Vietnam delegate (AIESEC in Vietnam)</span></label>
          <label className="check-row"><input type="radio" name="delegate" checked={idg} onChange={() => { set('delegate', 'idg'); set('base', '') }} /> <span>International delegate (IDG)</span></label>
        </fieldset>
        <label className="full">
          <span><input {...ctl('ack_english')} type="checkbox" className="check" checked={ack} onChange={(e) => { setAck(e.target.checked); setErrors((p) => ({ ...p, ack_english: '' })) }} /> I will fill in this form in English.<Req /></span>
          {errMsg('ack_english')}
        </label>
        <label className="full">
          <span><input {...ctl('consent')} type="checkbox" className="check" checked={consent} onChange={(e) => { setConsent(e.target.checked); setErrors((p) => ({ ...p, consent: '' })) }} /> I agree that my data is used for AIESEC internal purposes and that event photos may be used for ILEAD.<Req /></span>
          {errMsg('consent')}
        </label>
        <p className="full hint">Your answers are saved as a draft on this device while you type. Your ID number, date of birth, phone, medical notes and files are not saved.</p>
      </div>
    )
  if (step === 1 && cfg)
    body = (
      <div className="form">
        {text({ k: 'full_name', label: 'Full name', auto: 'name', full: true })}
        {text({ k: 'email', label: 'Email', type: 'email', auto: 'email' })}
        {text({ k: 'phone', label: 'Phone number', type: 'tel', auto: 'tel' })}
        {text({ k: 'date_of_birth', label: 'Date of birth', type: 'date', auto: 'bday' })}
        {pick({ k: 'gender', label: 'Gender', options: cfg.form.genders })}
        {f.gender === 'Other' && text({ k: 'gender_other', label: 'Gender, in your own words' })}
        {text({ k: 'id_number', label: 'National ID number', hint: 'Used only to check for duplicate registrations.' })}
        {text({ k: 'social_link', label: 'Facebook link', type: 'url', hint: 'Start with https://' })}
        {idg ? text({ k: 'nation', label: 'Nation' }) : pick({ k: 'entity', label: 'LC / OE', options: cfg.form.entities })}
        {pick({ k: 'function', label: 'Function', options: cfg.form.functions })}
        {pick({ k: 'role', label: 'Current role', options: cfg.form.roles })}
        {pick({ k: 'expected_role', label: `Expected role, ${cfg.form.expectedTerm}`, options: cfg.form.expectedRoles })}
        {!idg && pick({ k: 'tshirt_size', label: 'T-shirt size', options: cfg.form.tshirtSizes })}
        <div className="full">
          <p className="label-like">ID card photos<Req /></p>
          <p className="hint">Front and back, JPG, PNG or PDF, up to {Math.round(cfg.uploads.idPhoto.maxBytes / 1048576)} MB each, {cfg.uploads.idPhoto.maxFiles} files at most. They are uploaded after you submit and are visible only to the OC.</p>
          <div className="upload-grid">
            <label>
              <span>Front</span>
              <input id="f-id_photos" type="file" accept=".jpg,.jpeg,.png,.pdf" multiple onChange={(e) => { void addIds('id_front', e.target.files); e.target.value = '' }} aria-describedby={err('id_photos') ? 'e-id_photos' : undefined} aria-invalid={err('id_photos') ? true : undefined} />
            </label>
            <label>
              <span>Back</span>
              <input type="file" accept=".jpg,.jpeg,.png,.pdf" multiple onChange={(e) => { void addIds('id_back', e.target.files); e.target.value = '' }} />
            </label>
          </div>
          <ul className="files">
            {idFiles.map((x, i) => (
              <li key={i}>
                <span>{x.kind === 'id_front' ? 'Front' : 'Back'}: {x.file.name}</span>
                <button type="button" className="link-btn" onClick={() => setIdFiles(idFiles.filter((_, j) => j !== i))} aria-label={`Remove ${x.file.name}`}>Remove</button>
              </li>
            ))}
          </ul>
          {errMsg('id_photos')}
        </div>
      </div>
    )
  if (step === 2)
    body = (
      <div className="form">
        {long({ k: 'why_attend', label: 'Why do you want to attend ILEAD 2027?' })}
        {long({ k: 'contribution', label: 'What will you contribute to the conference?' })}
        {long({ k: 'agenda_expectation', label: 'What do you expect from the agenda?' })}
        {long({ k: 'tribe_expectation', label: 'What do you expect from your tribe?' })}
      </div>
    )
  if (step === 3 && cfg)
    body = (
      <div className="form">
        {text({ k: 'food_preference', label: 'Food preference', full: true })}
        {text({ k: 'medical', label: 'Medical conditions', hint: 'Write N/A if none. Shared only with the OC.', full: true })}
        {pick({ k: 'room_arrangement', label: 'Room arrangement', options: cfg.form.rooms })}
        {text({ k: 'emergency_contact', label: 'Emergency contact', hint: 'Name - phone - relationship' })}
        {long({ k: 'night_expectation', label: 'What do you expect from the night programme?' })}
        {long({ k: 'night_suggestion', label: 'Any suggestion for the night programme?', optional: true })}
        {long({ k: 'message', label: 'Message to the OC', optional: true })}
      </div>
    )
  if (step === 4 && cfg)
    body = (
      <div className="form">
        {idg ? (
          <div className="full">
            <p><strong>{idgPkg?.name ?? 'International delegate'}</strong>: {idgPkg ? vnd(idgPkg.price) : ''}. {idgPkg?.note}</p>
          </div>
        ) : (
          <fieldset className="full pkgs">
            <legend>Package<Req /></legend>
            {!f.entity && <p className="hint">Choose your LC / OE on the About you step so we can show the price for your region.</p>}
            {choices.map((p) => {
              const real = cfg.packages.find((x) => x.id === p.base + (south ? '-south' : '')) ?? p
              const open = openIds.has(real.id)
              const locked = real.needsVoucher
              return (
                <label key={p.base} className="check-row pkg">
                  <input type="radio" name="pkg" checked={f.base === p.base} disabled={!open && !locked} onChange={() => set('base', p.base)} />
                  <span>
                    <strong>{real.name}</strong>, {vnd(real.price)}{locked ? ' (needs a voucher)' : ''}{!open && !locked ? ' (closed in this round)' : ''}
                    <span className="hint block">{real.note}</span>
                  </span>
                </label>
              )
            })}
            {errMsg('package')}
          </fieldset>
        )}
        {pkg?.halfChoice && (
          <label className="full">
            <span>Which half?<Req /></span>
            <select {...ctl('half')} value={f.half || ''} onChange={(e) => set('half', e.target.value)}>
              <option value="" disabled>Choose</option>
              {cfg.halves.map((h) => <option key={h.id} value={h.id}>{h.name}: {h.dates}</option>)}
            </select>
            {errMsg('half')}
          </label>
        )}
        <div className="full voucher">
          <label htmlFor="f-voucher-in">Voucher code{pkg?.needsVoucher ? <Req /> : ' (optional)'}</label>
          <div className="voucher-row">
            <input id="f-voucher-in" value={voucherInput} onChange={(e) => setVoucherInput(e.target.value)} disabled={voucher.state === 'ok'} autoCapitalize="characters" autoComplete="off" aria-describedby="voucher-msg" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (voucher.state !== 'ok') void validate(voucherInput) } }} />
            {voucher.state === 'ok' ? (
              <button type="button" className="btn-outline" onClick={removeVoucher}>Remove</button>
            ) : (
              <button type="button" className="btn-outline" disabled={!pkgId || !voucherInput.trim() || voucher.state === 'checking'} onClick={() => validate(voucherInput)}>Apply</button>
            )}
          </div>
          <p id="voucher-msg" aria-live="polite" className={voucher.state === 'bad' ? 'field-err' : 'hint'}>
            {voucher.state === 'checking' && 'Checking the code'}
            {voucher.state === 'ok' && `Voucher ${voucher.code} applied.`}
            {voucher.state === 'bad' && voucher.message}
            {voucher.state === 'idle' && !pkgId && 'Choose a package first.'}
          </p>
          {errMsg('voucher')}
        </div>
        {voucher.state === 'ok' && voucher.data && (
          <dl className="summary full">
            <div><dt>Price</dt><dd>{vnd(voucher.data.basePrice)}</dd></div>
            <div><dt>Voucher discount</dt><dd>{voucher.data.discount ? `-${vnd(voucher.data.discount)}` : 'None'}</dd></div>
            <div className="total"><dt>To pay</dt><dd>{vnd(voucher.data.price)}</dd></div>
          </dl>
        )}
        {voucher.state !== 'ok' && pkg && (
          <p className="full">Price: <strong>{vnd(pkg.price)}</strong>. The final amount is shown again after you register.</p>
        )}
      </div>
    )
  if (step === 5 && cfg) {
    const row = (label: string, v: string, to: number) => (
      <div key={label}><dt>{label}</dt><dd>{v || 'Not provided'} <button type="button" className="link-btn" onClick={() => go(to)} aria-label={`Edit ${label}`}>Edit</button></dd></div>
    )
    body = (
      <div>
        <h3>Review your registration</h3>
        <dl className="summary review">
          {row('Delegate type', idg ? 'International delegate' : 'Vietnam delegate', 0)}
          {row('Name', f.full_name || '', 1)}
          {row('Email', f.email || '', 1)}
          {row('Phone', phone, 1)}
          {row('Date of birth', dob, 1)}
          {row('Gender', f.gender === 'Other' ? `Other: ${f.gender_other || ''}` : f.gender || '', 1)}
          {row('National ID number', idNo, 1)}
          {row('Facebook link', f.social_link || '', 1)}
          {row(idg ? 'Nation' : 'LC / OE', (idg ? f.nation : f.entity) || '', 1)}
          {row('Function', f.function || '', 1)}
          {row('Current role', f.role || '', 1)}
          {row('Expected role', f.expected_role || '', 1)}
          {!idg && row('T-shirt size', f.tshirt_size || '', 1)}
          {row('ID card photos', `${idFiles.filter((x) => x.kind === 'id_front').length} front, ${idFiles.filter((x) => x.kind === 'id_back').length} back`, 1)}
          {row('Why you attend', f.why_attend || '', 2)}
          {row('Your contribution', f.contribution || '', 2)}
          {row('Agenda expectations', f.agenda_expectation || '', 2)}
          {row('Tribe expectations', f.tribe_expectation || '', 2)}
          {row('Food preference', f.food_preference || '', 3)}
          {row('Medical conditions', medical, 3)}
          {row('Room arrangement', f.room_arrangement || '', 3)}
          {row('Emergency contact', emergency, 3)}
          {row('Night expectations', f.night_expectation || '', 3)}
          {row('Night suggestion', f.night_suggestion || '', 3)}
          {row('Message to the OC', f.message || '', 3)}
          {row('Package', pkg ? `${pkg.name}${pkg.halfChoice ? `, ${cfg.halves.find((h) => h.id === f.half)?.name ?? ''}` : ''}` : '', 4)}
          {row('Voucher', voucher.state === 'ok' ? voucher.code : 'None', 4)}
          <div className="total"><dt>{voucher.state === 'ok' ? 'To pay (confirmed by the server)' : 'Price'}</dt><dd>{vnd(voucher.state === 'ok' && voucher.data ? voucher.data.price : pkg?.price ?? 0)}</dd></div>
        </dl>
        <p className="hint">Press Register to create your order. You pay in the next step. We hold your order for {idg ? cfg.hold.idgDays : cfg.hold.domesticDays} days.</p>
        {formError && <p className="field-err" role="alert">{formError}</p>}
      </div>
    )
  }
  if (step === 6 && session)
    body = <Payment session={session} idg={idg} initialPayment={payment} initialOrder={order} holdDays={cfg?.hold.domesticDays ?? 7} files={uploads} onRetryFile={retryFile} onForget={forget} />

  return (
    <Scene tone="lake">
      <div className="register">
        <h1>Register</h1>
        <p className="notice">Fill in the form in English. Payment is by bank transfer and confirmed by the OC F&amp;L team by hand, so it takes some time.</p>
        <ol className="steps">
          {STEPS.map((name, i) => (
            <li key={name} data-n={i + 1} className={i <= step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>
              {i + 1}. {name}
            </li>
          ))}
        </ol>
        {cfgErr && !session && <p className="field-err" role="alert">We could not load the registration options. Reload the page or try again later.</p>}
        {!cfg && !cfgErr && !session && <p role="status">Loading</p>}
        {cfg && !cfg.registrationOpen && !session && <p className="notice" role="status">Registration is closed right now.</p>}
        {(cfg && cfg.registrationOpen) || session ? (
          <form className="card" onSubmit={onContinue} noValidate>
            <h2 tabIndex={-1} ref={heading} className="step-title">{STEPS[step]}</h2>
            {errList.some(([, v]) => v) && (
              <div className="error-summary" role="alert" tabIndex={-1} ref={summary}>
                <p><strong>Please fix {errList.filter(([, v]) => v).length === 1 ? 'this' : 'these'} before you continue.</strong></p>
                <ul>
                  {errList.filter(([, v]) => v).map(([k, v]) => (
                    <li key={k}>
                      <a href={`#f-${k === 'voucher' ? 'voucher-in' : k}`} onClick={(e) => { const el = document.getElementById(`f-${k === 'voucher' ? 'voucher-in' : k}`); if (el) { e.preventDefault(); el.focus() } }}>
                        {LABELS[k] ?? 'Field'}: {v}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {body}
            <input type="text" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
            {step < 6 && (
              <div className="form-nav">
                <button type="button" className="link-btn" onClick={() => go(step - 1)} hidden={step === 0}>Back</button>
                <span />
                <button type="submit" className="btn-primary" disabled={sending || !cfg}>
                  {step === 5 ? (sending ? 'Registering' : 'Register') : 'Continue'}
                </button>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </Scene>
  )
}
