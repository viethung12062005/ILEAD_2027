import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, apiJson, apiUpload } from './api'
import { Payment, SESSION_KEY, Submitting, sniffType, uploadMessage, type OrderInfo, type PaymentInfo, type PendingFile, type PlanItem, type Session } from './RegisterPayment'
import { Scene } from './ui'

/* International delegate (IDG) registration. It mirrors the IDG Google Form page by page:
   Welcome, Notice, I Personal information, II Moving sensing, III Registration, IV Organizing preference, V Closing, then Review and Pay.
   Options, dates, location and links come from GET /api/registration/config (idgForm). The price is the server's (POST /api/quote). */

type IdgCfg = {
  genders: string[]; socialPlatforms: string[]; functions: string[]; roles: string[]; commissions: string[]; tshirtSizes: string[]; rooms: string[]
  newbieRole: string; arrivalCity: string; location: string; timezoneNote: string
  event: { name: string; dates: string; nights: string; venue: string }
  deadline: string; bookletUrl: string; feePolicyUrl: string; intro: string[]; signoff: string[]
}
type Pkg = { id: string; name: string; price: number; currency: string; note: string }
type Config = {
  idgForm: IdgCfg
  packages: Pkg[]
  hold: { idgDays: number }
  uploads: { idg: { kinds: string[]; maxBytes: number } }
  registrationOpen: boolean
}
type F = Record<string, string>
type Voucher = { state: 'idle' | 'checking' | 'ok' | 'bad'; code: string; message: string }
type Quote = { state: 'idle' | 'loading' | 'ok' | 'error'; message: string; amount?: number; base?: number; discount?: number; voucher?: string }
type Picked = { file: File; type: string }

const STEPS = ['Welcome', 'Notice', 'Personal', 'Moving', 'Registration', 'Organizing', 'Closing', 'Review', 'Pay']
const TITLES = ['Welcome', 'Registration form notice', 'I. Personal information', 'II. Moving sensing', 'III. Registration', 'IV. Organizing preference', 'V. Closing', 'Review your registration', 'Payment']
const REVIEW = 7
const PAY = 8
const DRAFT_KEY = 'ilead27.idg.draft'
/* Kept on this device while typing. Dates of birth, phone, medical notes, emergency contact and files are never kept. */
const DRAFT_FIELDS = ['first_name', 'surname', 'gender', 'social_platform', 'social_platform_other', 'social_link', 'email', 'aiesec_country', 'citizenship', 'lc_oe_ig', 'function', 'role', 'commission', 'tshirt_size', 'join_fully', 'join_fully_reason', 'transport_support', 'why_attend', 'contribution', 'agenda_expectation', 'needs_visa', 'needs_invitation_letter', 'visa_apply_place', 'organizing_expectation', 'food_preference', 'room_arrangement', 'tribe_expectation', 'accompany_preference', 'night_expectation', 'night_suggestion', 'message']

const LABELS: Record<string, string> = {
  first_name: 'First name', surname: 'Surname', date_of_birth: 'Date of birth', gender: 'Gender', social_platform: 'Social platform', social_platform_other: 'Social platform name', social_link: 'Social account link',
  phone: 'Phone number', email: 'Email', aiesec_country: 'AIESEC country', citizenship: 'Country of citizenship', lc_oe_ig: 'LC / OE / IG', function: 'Function', role: 'Role', commission: 'Commission',
  tshirt_size: 'T-shirt size', newbie_letter: 'Newbie letter', file_id_front: 'Identity card photo', file_passport: 'Passport photo', file_portrait: 'Portrait photo', file_newbie_letter: 'Newbie letter',
  join_fully: 'Joining the whole conference', join_fully_reason: 'Reason', transport_support: 'Transport support', why_attend: 'Why you attend', contribution: 'Contribution', agenda_expectation: 'Agenda expectations',
  needs_visa: 'Visa', needs_invitation_letter: 'Invitation letter', visa_apply_place: 'Where you apply for the visa', organizing_expectation: 'Organizing expectations', food_preference: 'Food preference',
  medical: 'Medical conditions', room_arrangement: 'Room arrangement', tribe_expectation: 'Tribe activities', accompany_preference: 'Who you travel with', emergency_contact: 'Emergency contact',
  arrive_date: 'Arrival date', arrive_time: 'Arrival time', leave_date: 'Departure date', leave_time: 'Departure time', night_expectation: 'Night activities', consent: 'Consent', ack_english: 'English acknowledgement', voucher: 'Voucher', package: 'Package',
}
const STEP_OF: Record<string, number> = {
  ack_english: 1, consent: 1,
  first_name: 2, surname: 2, date_of_birth: 2, gender: 2, social_platform: 2, social_platform_other: 2, social_link: 2, phone: 2, email: 2, aiesec_country: 2, citizenship: 2, lc_oe_ig: 2, function: 2, role: 2, commission: 2,
  tshirt_size: 2, newbie_letter: 2, file_id_front: 2, file_passport: 2, file_portrait: 2, file_newbie_letter: 2,
  join_fully: 3, join_fully_reason: 3, transport_support: 3,
  why_attend: 4, contribution: 4, agenda_expectation: 4,
  needs_visa: 5, needs_invitation_letter: 5, visa_apply_place: 5, organizing_expectation: 5, food_preference: 5, medical: 5, room_arrangement: 5, tribe_expectation: 5, accompany_preference: 5, emergency_contact: 5,
  arrive_date: 5, arrive_time: 5, leave_date: 5, leave_time: 5, night_expectation: 5, night_suggestion: 5, message: 6, voucher: REVIEW, package: REVIEW, name: 2,
}
const REQUIRED: Record<number, string[]> = {
  2: ['first_name', 'surname', 'date_of_birth', 'gender', 'social_platform', 'social_link', 'phone', 'email', 'aiesec_country', 'citizenship', 'lc_oe_ig', 'function', 'role', 'commission', 'tshirt_size'],
  3: ['join_fully', 'transport_support'],
  4: ['why_attend', 'contribution', 'agenda_expectation'],
  5: ['needs_visa', 'needs_invitation_letter', 'visa_apply_place', 'organizing_expectation', 'food_preference', 'medical', 'room_arrangement', 'tribe_expectation', 'accompany_preference', 'emergency_contact', 'arrive_date', 'arrive_time', 'leave_date', 'leave_time', 'night_expectation'],
}
const FILE_KINDS: { kind: string; label: string; hint: string }[] = [
  { kind: 'id_front', label: 'Identity card photo', hint: 'A clear photo or scan of your ID card.' },
  { kind: 'passport', label: 'Passport photo', hint: 'The page with your photo and details.' },
  { kind: 'portrait', label: 'Portrait photo', hint: 'A clear portrait for your name card.' },
]
const ERR_BY_CODE: Record<string, string> = {
  duplicate_email: 'This email is already registered. Use another email or contact the OC team.',
  closed: 'Registration is closed right now.',
  round_closed: 'Registration is not open in the current round.',
  voucher_required: 'This package needs a valid voucher code.',
  voucher_single: 'Only one voucher can be used per order.',
  voucher_exhausted: 'This voucher has no slots left. Remove it to pay the regular price.',
  voucher_expired: 'This voucher has expired.',
  voucher_unknown: 'We do not recognise this voucher code.',
  voucher_not_applicable: 'This voucher does not apply to this package.',
  voucher_wrong_delegate: 'This voucher is not valid for international delegates.',
  voucher_not_started: 'This voucher is not active yet.',
  voucher_misconfigured: 'This voucher has a setup problem. Contact the OC team.',
}
const VOUCHER_MSG: Record<string, string> = {
  voucher_exhausted: 'This voucher has no slots left. The regular price applies.',
  voucher_expired: 'This voucher has expired.',
  voucher_unknown: 'We do not recognise this code. Check it and try again.',
  voucher_missing: 'Enter a voucher code.',
  voucher_not_applicable: 'This voucher does not apply to this package.',
  voucher_wrong_delegate: 'This voucher is not valid for international delegates.',
  voucher_not_started: 'This voucher is not active yet.',
  voucher_misconfigured: 'This voucher has a setup problem. Contact the OC team.',
}

const money = (n: number, cur: string) => `${n.toLocaleString('en-US')} ${cur}`
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
const todayIso = () => new Date().toISOString().slice(0, 10)

function loadDraft(): F {
  const d: F = {}
  try {
    const j = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
    for (const k of DRAFT_FIELDS) if (typeof j[k] === 'string') d[k] = j[k]
  } catch {
    /* an unreadable draft is ignored */
  }
  return d
}
function loadSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    if (!s || typeof s.code !== 'string' || typeof s.pollToken !== 'string' || !s.idg) return null
    const plan: PlanItem[] | undefined = Array.isArray(s.plan) ? s.plan.filter((x: PlanItem) => x && typeof x.kind === 'string') : undefined
    return { code: s.code, pollToken: s.pollToken, plan, idg: true, people: 1, finished: !!s.finished }
  } catch {
    return null
  }
}
const saveSession = (s: Session) => {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s))
  } catch {
    /* private mode: the page works until it is reloaded */
  }
}

export function RegisterIdg({ onVietnam }: { onVietnam: () => void }) {
  const [cfg, setCfg] = useState<Config | null>(null)
  const [cfgErr, setCfgErr] = useState(false)
  const [session, setSession] = useState<Session | null>(loadSession)
  const [v, setV] = useState<F>(loadDraft)
  const [ack, setAck] = useState(false)
  const [consent, setConsent] = useState(false)
  const [honeypot, setHoneypot] = useState('')
  const [picked, setPicked] = useState<Record<string, Picked>>({})
  const [errors, setErrors] = useState<F>({})
  const [formError, setFormError] = useState('')
  const [voucher, setVoucher] = useState<Voucher>({ state: 'idle', code: '', message: '' })
  const [voucherInput, setVoucherInput] = useState('')
  const [quote, setQuote] = useState<Quote>({ state: 'idle', message: '' })
  const [phase, setPhase] = useState<'form' | 'submitting'>(() => (session?.plan?.some((p) => !p.done) ? 'submitting' : 'form'))
  const [step, setStep] = useState(session ? (session.plan?.some((p) => !p.done) ? REVIEW : PAY) : 0)
  const [creating, setCreating] = useState(false)
  const [payment, setPayment] = useState<PaymentInfo | null>(null)
  const [order, setOrder] = useState<OrderInfo | null>(null)
  const [uploads, setUploads] = useState<PendingFile[]>(() =>
    (loadSession()?.plan ?? []).map((p): PendingFile => ({ ...p, state: p.done ? 'done' : 'missing', progress: p.done ? 1 : 0 })),
  )
  const summary = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const seq = useRef(0)
  const quoteSeq = useRef(0)
  const submitting = useRef(false)
  const sessionRef = useRef<Session | null>(session)
  const uploadsRef = useRef<PendingFile[]>(uploads)

  useEffect(() => {
    apiJson<Config>('GET', '/api/registration/config').then(setCfg).catch(() => setCfgErr(true))
  }, [])
  useEffect(() => {
    if (session) return
    const d: F = {}
    for (const k of DRAFT_FIELDS) if (v[k]) d[k] = v[k]
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    } catch {
      /* the draft is optional */
    }
  }, [v, session])
  useEffect(() => {
    heading.current?.focus()
  }, [step, phase])

  const f = cfg?.idgForm
  const pkg = cfg?.packages.find((p) => p.id === 'idg')
  const isNewbie = !!f && v.role === f.newbieRole
  const val = (k: string) => v[k] ?? ''
  const clearErr = (k: string) => setErrors((p) => { if (!p[k]) return p; const n = { ...p }; delete n[k]; return n })
  const set = (k: string, x: string) => { setV((p) => ({ ...p, [k]: x })); clearErr(k) }
  const maxLen = 2000
  const maxBytes = cfg?.uploads.idg.maxBytes ?? 10 * 1048576
  const mb = Math.round(maxBytes / 1048576)

  /* ---- voucher and price ---- */
  const validate = useCallback(async (code: string) => {
    const c = code.trim()
    if (!c) return
    const my = ++seq.current
    setVoucher({ state: 'checking', code: c, message: '' })
    try {
      const r = await apiJson<{ valid: boolean; reason?: string; message?: string; code?: string }>('POST', '/api/vouchers/validate', { code: c, package: 'idg', delegateType: 'idg' })
      if (my !== seq.current) return
      if (r.valid) setVoucher({ state: 'ok', code: r.code || c, message: '' })
      else setVoucher({ state: 'bad', code: c, message: VOUCHER_MSG[r.reason || ''] || r.message || 'This voucher cannot be used.' })
    } catch (e) {
      if (my !== seq.current) return
      setVoucher({ state: 'bad', code: c, message: e instanceof ApiError && e.status === 429 ? 'Too many checks. Wait a minute and try again.' : 'We could not check the voucher. Try again.' })
    }
  }, [])
  const removeVoucher = () => { seq.current++; setVoucher({ state: 'idle', code: '', message: '' }); setVoucherInput('') }
  const voucherCode = voucher.state === 'ok' ? voucher.code : ''
  useEffect(() => {
    if (phase !== 'form' || step !== REVIEW || !cfg || voucher.state === 'checking' || voucher.state === 'bad') return
    const my = ++quoteSeq.current
    setQuote((q) => ({ ...q, state: 'loading', message: '' }))
    apiJson<{ amount: number; basePerPerson: number; discountPerPerson: number; voucher: { code: string } | null }>('POST', '/api/quote', { registration: { form: 'v2', package: 'idg' }, voucherCode: voucherCode || undefined })
      .then((r) => { if (my === quoteSeq.current) setQuote({ state: 'ok', message: '', amount: r.amount, base: r.basePerPerson, discount: r.discountPerPerson, voucher: r.voucher?.code }) })
      .catch((e) => { if (my === quoteSeq.current) setQuote({ state: 'error', message: ERR_BY_CODE[e instanceof ApiError ? e.code : ''] || 'We could not get the price from the server. Try again in a moment.' }) })
  }, [phase, step, cfg, voucherCode, voucher.state])

  /* ---- validation per step (the server validates everything again) ---- */
  const check = (s: number): F => {
    const e: F = {}
    if (s === 1) {
      if (!ack) e.ack_english = 'Please confirm that you will fill in the form in English.'
      if (!consent) e.consent = 'You need to accept the consent notice to register.'
    }
    for (const k of REQUIRED[s] ?? []) if (!val(k).trim()) e[k] = `${LABELS[k]} is required.`
    if (s === 2) {
      if (val('email') && !isEmail(val('email').trim())) e.email = 'Enter a valid email address.'
      if (val('phone') && !/^\+?[0-9 ().-]{7,20}$/.test(val('phone'))) e.phone = 'Enter a valid phone number, for example +84 777 573 024.'
      if (val('social_platform') === 'Other' && !val('social_platform_other').trim()) e.social_platform_other = 'Tell us which platform you use.'
      if (val('date_of_birth')) {
        const age = (Date.now() - new Date(val('date_of_birth')).getTime()) / 31557600000
        if (!(age >= 14 && age <= 100)) e.date_of_birth = 'Enter your real date of birth.'
      }
      for (const { kind, label } of FILE_KINDS) if (!picked[kind]) e[`file_${kind}`] = `${label} is required.`
      if (isNewbie && !picked.newbie_letter) e.file_newbie_letter = 'The Newbie letter is required for Newbies.'
    }
    if (s === 3 && val('join_fully') === 'other' && !val('join_fully_reason').trim()) e.join_fully_reason = 'Tell us why you cannot join the whole conference.'
    if (s === 5 && val('arrive_date') && val('leave_date')) {
      const a = `${val('arrive_date')}T${val('arrive_time') || '00:00'}`
      const l = `${val('leave_date')}T${val('leave_time') || '00:00'}`
      if (l <= a) e.leave_date = 'Your departure must be after your arrival.'
    }
    if (s === REVIEW && voucher.state === 'checking') e.voucher = 'Wait for the voucher check to finish.'
    if (s === REVIEW && voucher.state === 'bad') e.voucher = 'Fix or remove the voucher before you register.'
    return e
  }
  const fail = (e: F, goStep?: number) => {
    setErrors(e)
    if (goStep !== undefined) setStep(goStep)
    window.setTimeout(() => summary.current?.focus(), 0)
  }
  const go = (s: number) => { setErrors({}); setFormError(''); setStep(s); window.scrollTo(0, 0) }

  /* ---- submit: create the order, then the files, then the Pay step ---- */
  const plan = (): PlanItem[] => {
    const kinds = [...FILE_KINDS.map((x) => x.kind), ...(isNewbie ? ['newbie_letter'] : [])]
    return kinds.filter((k) => picked[k]).map((k, i) => ({ id: i + 1, kind: k, label: k === 'newbie_letter' ? 'Newbie letter' : FILE_KINDS.find((x) => x.kind === k)?.label ?? k, name: picked[k].file.name, done: false }))
  }
  const setUp = (items: PendingFile[]) => {
    uploadsRef.current = items
    setUploads(items)
    const s = sessionRef.current
    if (!s) return
    const next: Session = { ...s, plan: items.map(({ id, kind, label, name, state }) => ({ id, kind, label, name, done: state === 'done' })) }
    sessionRef.current = next
    saveSession(next)
  }
  const patchUpload = (id: number, p: Partial<PendingFile>) => setUp(uploadsRef.current.map((x) => (x.id === id ? { ...x, ...p } : x)))

  const submit = async () => {
    if (submitting.current || !cfg || !f) return
    for (const s of [1, 2, 3, 4, 5, 6, REVIEW]) {
      const e = check(s)
      if (Object.keys(e).length) return fail(e, s)
    }
    submitting.current = true
    setFormError('')
    setCreating(true)
    setPhase('submitting')
    const registration: Record<string, unknown> = { form: 'v2', package: 'idg', consent: true, ack_english: true }
    for (const k of Object.keys(LABELS)) {
      if (k.startsWith('file_') || ['consent', 'ack_english', 'voucher', 'package', 'email', 'phone', 'newbie_letter', 'social_platform_other', 'join_fully_reason'].includes(k)) continue
      if (val(k).trim()) registration[k] = val(k).trim()
    }
    for (const k of ['night_suggestion', 'message']) if (val(k).trim()) registration[k] = val(k).trim()
    if (val('social_platform') === 'Other') registration.social_platform_other = val('social_platform_other').trim()
    if (val('join_fully') === 'other') registration.join_fully_reason = val('join_fully_reason').trim()
    if (isNewbie && picked.newbie_letter) registration.newbie_letter = 'yes'
    if (voucher.state === 'ok') registration.voucher_code = voucher.code
    try {
      const r = await apiJson<{ order: OrderInfo; payment: PaymentInfo | null; pollToken: string }>('POST', '/api/orders', {
        kind: 'registration',
        paymentMethod: 'bank',
        customer: { name: `${val('first_name').trim()} ${val('surname').trim()}`, email: val('email').trim(), phone: val('phone').trim() },
        registration,
        website: honeypot,
      })
      const items = plan()
      const s: Session = { code: r.order.code, pollToken: r.pollToken, plan: items, idg: true, people: 1 }
      sessionRef.current = s
      saveSession(s)
      localStorage.removeItem(DRAFT_KEY)
      setSession(s)
      setOrder(r.order)
      setPayment(r.payment)
      const queued = items.map((p): PendingFile => ({ ...p, file: picked[p.kind].file, type: picked[p.kind].type, state: 'waiting', progress: 0 }))
      setUp(queued)
      setPicked({})
      setCreating(false)
      void runQueue(s)
    } catch (e) {
      setCreating(false)
      setPhase('form')
      handleSubmitError(e)
    } finally {
      submitting.current = false
    }
  }
  const handleSubmitError = (e: unknown) => {
    if (!(e instanceof ApiError)) return setFormError('Something went wrong. Try again.')
    if (e.status === 429) return setFormError('Too many requests from your connection. Wait a few minutes and try again.')
    if (e.status === 0) return setFormError(e.message)
    const m: F = {}
    if (e.fields) for (const [k, x] of Object.entries(e.fields)) m[k === 'name' ? 'first_name' : k] = e.status === 409 && ERR_BY_CODE[e.code] ? ERR_BY_CODE[e.code] : String(x)
    if ((e.status === 400 || e.status === 409) && Object.keys(m).length) return fail(m, Math.min(...Object.keys(m).map((k) => STEP_OF[k] ?? REVIEW)))
    const msg = ERR_BY_CODE[e.code] || e.message
    if (e.status === 409 || e.status === 400) {
      const key = e.code === 'duplicate_email' ? 'email' : e.code.startsWith('voucher_') ? 'voucher' : 'package'
      return fail({ [key]: msg }, STEP_OF[key] ?? REVIEW)
    }
    setFormError(msg)
  }
  const sendOne = async (s: Session, item: PendingFile): Promise<boolean> => {
    if (!item.file || !item.type) return false
    patchUpload(item.id, { state: 'sending', progress: 0, error: undefined })
    try {
      await apiUpload(`/api/orders/${encodeURIComponent(s.code)}/files/${item.kind}`, item.file, item.type, { 'X-Order-Token': s.pollToken }, (p) => patchUpload(item.id, { progress: p }))
      patchUpload(item.id, { state: 'done', progress: 1 })
      return true
    } catch (e) {
      patchUpload(item.id, { state: 'error', error: uploadMessage(e) })
      return false
    }
  }
  const finishIfDone = () => {
    if (uploadsRef.current.every((x) => x.state === 'done')) { setPhase('form'); go(PAY) }
  }
  const runQueue = async (s: Session) => {
    for (const it of uploadsRef.current.slice()) if (it.state !== 'done') await sendOne(s, it)
    finishIfDone()
  }
  const retryFile = async (id: number, p?: Picked) => {
    const s = sessionRef.current
    if (!s) return
    if (p) patchUpload(id, { file: p.file, type: p.type, name: p.file.name })
    const it = uploadsRef.current.find((x) => x.id === id)
    if (it && (await sendOne(s, it))) finishIfDone()
  }
  const pickAgain = async (id: number, file: File | undefined) => {
    if (!file) return
    const type = await sniffType(file)
    if (!type) return patchUpload(id, { state: 'error', error: 'This file does not look like a JPG, PNG or PDF. Choose another file.' })
    if (file.size > maxBytes) return patchUpload(id, { state: 'error', error: `This file is larger than ${mb} MB.` })
    void retryFile(id, { file, type })
  }
  const forget = () => {
    sessionStorage.removeItem(SESSION_KEY)
    sessionRef.current = null
    uploadsRef.current = []
    setSession(null); setOrder(null); setPayment(null); setUploads([]); setPicked({}); setV({}); setAck(false); setConsent(false); setPhase('form'); setQuote({ state: 'idle', message: '' })
    removeVoucher()
    go(0)
  }
  const setFinished = (finished: boolean) => {
    const s = sessionRef.current
    if (!s) return
    const next = { ...s, finished }
    sessionRef.current = next
    saveSession(next)
    setSession(next)
  }
  const choose = async (kind: string, list: FileList | null) => {
    const file = list?.[0]
    if (!file) return
    const key = `file_${kind}`
    const bad = (m: string) => setErrors((p) => ({ ...p, [key]: m }))
    if (file.size > maxBytes) return bad(`${file.name} is larger than ${mb} MB.`)
    const type = await sniffType(file)
    if (!type) return bad(`${file.name} is not a JPG, PNG or PDF file.`)
    setPicked((p) => ({ ...p, [kind]: { file, type } }))
    clearErr(key)
  }
  const onContinue = (e: FormEvent) => {
    e.preventDefault()
    if (phase === 'submitting') return
    if (step === REVIEW) return void submit()
    const err = check(step)
    if (Object.keys(err).length) return fail(err)
    go(step + 1)
  }

  /* ---- field helpers ---- */
  const errList = Object.entries(errors).filter(([, m]) => m)
  const ctl = (k: string) => ({ id: `f-${k}`, 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `e-${k}` : undefined })
  const errMsg = (k: string) => (errors[k] ? <span className="field-err" id={`e-${k}`}>{errors[k]}</span> : null)
  const Req = () => <span aria-hidden="true"> *</span>
  const text = (k: string, o: { type?: string; auto?: string; hint?: ReactNode; optional?: boolean; full?: boolean; label?: string; min?: string; max?: string } = {}) => (
    <label className={o.full ? 'full' : undefined}>
      <span>{o.label ?? LABELS[k]}{o.optional ? ' (optional)' : <Req />}</span>
      {o.hint && <span className="hint">{o.hint}</span>}
      <input {...ctl(k)} type={o.type ?? 'text'} min={o.min} max={o.max} required={!o.optional} autoComplete={o.auto ?? 'off'} value={val(k)} onChange={(e) => set(k, e.target.value)} />
      {errMsg(k)}
    </label>
  )
  const pick = (k: string, options: string[], o: { label?: string; hint?: ReactNode; full?: boolean } = {}) => (
    <label className={o.full ? 'full' : undefined}>
      <span>{o.label ?? LABELS[k]}<Req /></span>
      {o.hint && <span className="hint">{o.hint}</span>}
      <select {...ctl(k)} required value={val(k)} onChange={(e) => set(k, e.target.value)}>
        <option value="" disabled>Choose</option>
        {options.map((x) => <option key={x}>{x}</option>)}
      </select>
      {errMsg(k)}
    </label>
  )
  const radios = (k: string, options: { value: string; label: string }[], o: { label?: string; hint?: ReactNode } = {}) => (
    <fieldset className="full" aria-describedby={errors[k] ? `e-${k}` : undefined}>
      <legend>{o.label ?? LABELS[k]}<Req /></legend>
      {o.hint && <span className="hint block">{o.hint}</span>}
      {options.map((x, i) => (
        <label key={x.value} className="check-row">
          <input id={i === 0 ? `f-${k}` : undefined} type="radio" name={k} checked={val(k) === x.value} onChange={() => set(k, x.value)} aria-invalid={errors[k] ? true : undefined} /> <span>{x.label}</span>
        </label>
      ))}
      {errMsg(k)}
    </fieldset>
  )
  const long = (k: string, o: { label?: string; hint?: ReactNode; optional?: boolean } = {}) => (
    <label className="full">
      <span>{o.label ?? LABELS[k]}{o.optional ? ' (optional)' : <Req />}</span>
      {o.hint && <span className="hint">{o.hint}</span>}
      <textarea {...ctl(k)} rows={4} maxLength={maxLen} required={!o.optional} value={val(k)} onChange={(e) => set(k, e.target.value)} />
      <span className="hint">{val(k).length} / {maxLen}</span>
      {errMsg(k)}
    </label>
  )
  const file = (kind: string, label: string, hint: string, optional?: boolean) => {
    const key = `file_${kind}`
    return (
      <label className="full" key={kind}>
        <span>{label}{optional ? ' (optional)' : <Req />}</span>
        <span className="hint">{hint} JPG, PNG or PDF, up to {mb} MB.</span>
        <input id={`f-${key}`} type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={(e) => { void choose(kind, e.target.files); e.target.value = '' }} aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `e-${key}` : undefined} />
        {picked[kind] && <span className="hint">{picked[kind].file.name}</span>}
        {errMsg(key)}
      </label>
    )
  }
  const yesNo = [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }]
  const stamp = (a: string, b: string) => (val(a) ? `${val(a)}${val(b) ? `, ${val(b)}` : ''}` : '')

  /* ---- steps ---- */
  let body: ReactNode = null
  if (step === 0 && f)
    body = (
      <div className="form">
        <div className="full idg-facts">
          <h3>{f.event.name}</h3>
          <dl className="summary">
            <div><dt>Timeline</dt><dd>{f.event.dates} ({f.event.nights})</dd></div>
            <div><dt>Location</dt><dd>{f.location}</dd></div>
            <div><dt>Registration deadline</dt><dd>{f.deadline} ({f.timezoneNote})</dd></div>
            {pkg && <div><dt>Fee</dt><dd>{money(pkg.price, pkg.currency)}</dd></div>}
            {f.bookletUrl && <div><dt>Delegate booklet</dt><dd><a href={f.bookletUrl} target="_blank" rel="noreferrer">Open the booklet</a></dd></div>}
            {f.feePolicyUrl && <div><dt>Fee policy</dt><dd><a href={f.feePolicyUrl} target="_blank" rel="noreferrer">Read the fee policy</a></dd></div>}
          </dl>
        </div>
        {f.intro.map((p, i) => <p className="full" key={i}>{p}</p>)}
        {f.signoff.length > 0 && <p className="full"><em>{f.signoff.join(' ')}</em></p>}
        {pkg?.note && <p className="full hint block">{pkg.note}</p>}
        <p className="full notice">You can pay right after you register, or later: your order is held for {cfg?.hold.idgDays} days.</p>
        <p className="full hint">Your answers are saved as a draft on this device while you type. Dates of birth, phones, medical notes, emergency contacts and files are not saved.</p>
        <p className="full"><button type="button" className="link-btn" onClick={onVietnam}>Registering as a Vietnam delegate? Use the Vietnam form</button></p>
      </div>
    )
  if (step === 1)
    body = (
      <div className="form">
        <label className="full">
          <span><input {...ctl('ack_english')} type="checkbox" className="check" checked={ack} onChange={(e) => { setAck(e.target.checked); clearErr('ack_english') }} /> Yes, I am fully aware that I have to fill in this form in English. Any other language might result in disqualification of the registration form.<Req /></span>
          {errMsg('ack_english')}
        </label>
        <div className="full">
          <p className="label-like">Consent notice<Req /></p>
          <p>By joining this conference, you agree to allow the organizing team to securely store certain information as internal data for AIESEC purposes.</p>
          <p>Additionally, you consent to photos and videos being taken during the event, which may be used for promotional materials for ILEAD and future AIESEC events.</p>
        </div>
        <label className="full">
          <span><input {...ctl('consent')} type="checkbox" className="check" checked={consent} onChange={(e) => { setConsent(e.target.checked); clearErr('consent') }} /> Yes, I am fully aware of this notice.<Req /></span>
          {errMsg('consent')}
        </label>
      </div>
    )
  if (step === 2 && f)
    body = (
      <div className="form">
        {text('first_name', { auto: 'given-name', hint: 'For example: Alex' })}
        {text('surname', { auto: 'family-name', hint: 'For example: Nguyen' })}
        {text('date_of_birth', { type: 'date', auto: 'bday', min: '1920-01-01', max: todayIso() })}
        {pick('gender', f.genders, { hint: 'Used for room allocation.' })}
        {pick('social_platform', f.socialPlatforms, { hint: 'Your delegate group will be on the platform you choose.' })}
        {val('social_platform') === 'Other' && text('social_platform_other')}
        {text('social_link', { full: true, hint: 'Paste the link to your profile.' })}
        {file('id_front', FILE_KINDS[0].label, FILE_KINDS[0].hint)}
        {file('passport', FILE_KINDS[1].label, FILE_KINDS[1].hint)}
        {text('phone', { type: 'tel', auto: 'tel', hint: 'Include your country code, for example +84 777 573 024.' })}
        {text('email', { type: 'email', auto: 'email', hint: 'If you have an AIESEC email, use it. Newbies and alumni use a personal email.' })}
        {text('aiesec_country', { hint: 'The country of your AIESEC entity.' })}
        {text('citizenship', { hint: 'The country on your passport.' })}
        {text('lc_oe_ig', { full: true, hint: 'Your local committee, outgoing entity or international group.' })}
        {pick('function', f.functions)}
        {pick('role', f.roles)}
        {pick('commission', f.commissions, { full: true })}
        {isNewbie && file('newbie_letter', 'Newbie letter', 'A letter from your local committee president confirming you as a Newbie.')}
        {file('portrait', FILE_KINDS[2].label, FILE_KINDS[2].hint)}
        {pick('tshirt_size', f.tshirtSizes, { hint: 'Choose the size you normally wear.' })}
      </div>
    )
  if (step === 3)
    body = (
      <div className="form">
        <p className="full hint block">Tell us whether you can be with us for the whole conference, so we can plan the programme and the stay.</p>
        {radios('join_fully', [{ value: 'yes', label: 'Yes, I can join the whole conference' }, { value: 'other', label: 'Other (tell us why)' }], { label: 'Can you join the whole conference?' })}
        {val('join_fully') === 'other' && long('join_fully_reason', { label: 'Your reason' })}
        {text('transport_support', { full: true, hint: 'Tell us if you need transport support from the airport or station. Write N/A if you do not.' })}
      </div>
    )
  if (step === 4 && f)
    body = (
      <div className="form">
        {long('why_attend', { label: `Why do you want to attend ${f.event.name}?` })}
        {long('contribution', { label: `How do you think ${f.event.name} can contribute to your success in the next 6 months and/or your future plan?` })}
        {long('agenda_expectation', { label: `What are your current expectations towards the ${f.event.name} agenda?`, hint: 'In terms of sessions you want to hear, mood, flow and activities during sessions.' })}
      </div>
    )
  if (step === 5 && f)
    body = (
      <div className="form">
        {radios('needs_visa', yesNo, { label: 'Do you need a visa to enter Vietnam?' })}
        {radios('needs_invitation_letter', yesNo, { label: 'Do you need an invitation letter from the organizing team?' })}
        {text('visa_apply_place', { full: true, label: 'Where do you plan to apply for your visa?', hint: 'A city or an embassy. Write N/A if you do not need a visa.' })}
        {long('organizing_expectation', { label: `What are your current expectations towards ${f.event.name} organizing?`, hint: 'In terms of venue, transportation, delegation process, agenda, content and welcome mood, especially what you expect from the organizing team.' })}
        {text('food_preference', { full: true, hint: 'Allergies, what you prefer to eat, or anything you do not like (too spicy, vegetarian and so on).' })}
        {text('medical', { full: true, label: 'Medical conditions', hint: 'Tell us about any health problems we should take notice of. If you have none, type N/A. Shared only with the organizing team.' })}
        {radios('room_arrangement', f.rooms.map((x) => ({ value: x, label: x })), { label: `Do you have any preference for room arrangement at ${f.event.name}?` })}
        {long('tribe_expectation', { label: `What are your expectations for tribe activities at ${f.event.name}?`, hint: 'A tribe is a group of delegates from different entities formed into a team, with cross-entity and networking goals. There are tribe activities and challenges you can do together during the conference.' })}
        {radios('accompany_preference', [{ value: 'Accompany Vietnamese AIESEC members', label: 'I would like to travel with Vietnamese AIESEC members' }, { value: 'Accompany other international delegates', label: 'I would like to travel with other international delegates' }, { value: 'No preference', label: 'No preference' }], { label: 'Would you like to be accompanied by Vietnamese AIESEC members or by other international delegates?' })}
        {text('emergency_contact', { full: true, hint: 'Write: [name] - [phone number] - [relationship with you]. If anything happens, we contact this person, so share your schedule with them in advance.' })}
        <fieldset className="full when">
          <legend>Arrival in {f.arrivalCity}<Req /></legend>
          <span className="hint block">{f.timezoneNote}. Use the local time of your arrival in Vietnam.</span>
          <div className="when-row">
            {text('arrive_date', { type: 'date', label: 'Date', min: todayIso() })}
            {text('arrive_time', { type: 'time', label: 'Time' })}
          </div>
        </fieldset>
        <fieldset className="full when">
          <legend>Departure from {f.arrivalCity}<Req /></legend>
          <span className="hint block">{f.timezoneNote}. Your departure must be after your arrival.</span>
          <div className="when-row">
            {text('leave_date', { type: 'date', label: 'Date', min: val('arrive_date') || todayIso() })}
            {text('leave_time', { type: 'time', label: 'Time' })}
          </div>
        </fieldset>
        {long('night_expectation', { label: 'What are your expectations towards the night activities?', hint: 'About agenda, organizing, content and welcome mood, especially what you expect from the organizing team.' })}
        {long('night_suggestion', { label: 'Do you have any suggestions for the organizing team about the night activities?', optional: true })}
      </div>
    )
  if (step === 6)
    body = (
      <div className="form">
        <p className="full">Almost there. One last, friendly question before you review your answers.</p>
        {long('message', { label: 'Do you have anything to say to the organizing team?', hint: 'You can ask us questions, raise concerns or give suggestions for a better experience, or tell us how you feel right now.', optional: true })}
      </div>
    )
  if (step === REVIEW && f) {
    const row = (label: string, x: string, to: number) => <div key={label}><dt>{label}</dt><dd>{x || 'Not provided'} <button type="button" className="link-btn" onClick={() => go(to)} aria-label={`Edit ${label}`}>Edit</button></dd></div>
    body = (
      <div>
        <dl className="summary review">
          {row('Name', `${val('first_name')} ${val('surname')}`.trim(), 2)}
          {row('Date of birth', val('date_of_birth'), 2)}
          {row('Gender', val('gender'), 2)}
          {row('Social platform', val('social_platform') === 'Other' ? `Other: ${val('social_platform_other')}` : val('social_platform'), 2)}
          {row('Social account link', val('social_link'), 2)}
          {row('Phone number', val('phone'), 2)}
          {row('Email', val('email'), 2)}
          {row('AIESEC country', val('aiesec_country'), 2)}
          {row('Citizenship', val('citizenship'), 2)}
          {row('LC / OE / IG', val('lc_oe_ig'), 2)}
          {row('Function, role', `${val('function')}, ${val('role')}`, 2)}
          {row('Commission', val('commission'), 2)}
          {row('T-shirt size', val('tshirt_size'), 2)}
          {row('Files', Object.keys(picked).map((k) => LABELS[`file_${k}`]).join(', '), 2)}
          {row('Joining the whole conference', val('join_fully') === 'other' ? `Other: ${val('join_fully_reason')}` : val('join_fully') === 'yes' ? 'Yes' : '', 3)}
          {row('Transport support', val('transport_support'), 3)}
          {row('Why you attend', val('why_attend'), 4)}
          {row('Contribution', val('contribution'), 4)}
          {row('Agenda expectations', val('agenda_expectation'), 4)}
          {row('Visa, invitation letter', `${val('needs_visa')}, ${val('needs_invitation_letter')}`, 5)}
          {row('Visa application place', val('visa_apply_place'), 5)}
          {row('Organizing expectations', val('organizing_expectation'), 5)}
          {row('Food preference', val('food_preference'), 5)}
          {row('Medical conditions', val('medical'), 5)}
          {row('Room arrangement', val('room_arrangement'), 5)}
          {row('Tribe activities', val('tribe_expectation'), 5)}
          {row('Travelling with', val('accompany_preference'), 5)}
          {row('Emergency contact', val('emergency_contact'), 5)}
          {row('Arrival', stamp('arrive_date', 'arrive_time'), 5)}
          {row('Departure', stamp('leave_date', 'leave_time'), 5)}
          {row('Night activities', val('night_expectation'), 5)}
          {row('Night suggestions', val('night_suggestion'), 5)}
          {row('Message to the organizing team', val('message'), 6)}
        </dl>
        <div className="full voucher">
          <label htmlFor="f-voucher-in">Voucher code (optional)</label>
          <div className="voucher-row">
            <input id="f-voucher-in" value={voucherInput} onChange={(e) => setVoucherInput(e.target.value)} disabled={voucher.state === 'ok'} autoCapitalize="characters" autoComplete="off" aria-describedby="voucher-msg" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (voucher.state !== 'ok') void validate(voucherInput) } }} />
            {voucher.state === 'ok' ? <button type="button" className="btn-outline" onClick={removeVoucher}>Remove</button> : <button type="button" className="btn-outline" disabled={!voucherInput.trim() || voucher.state === 'checking'} onClick={() => validate(voucherInput)}>Apply</button>}
          </div>
          <p id="voucher-msg" aria-live="polite" className={voucher.state === 'bad' ? 'field-err' : 'hint'}>
            {voucher.state === 'checking' && 'Checking the code'}
            {voucher.state === 'ok' && `Voucher ${voucher.code} applied.`}
            {voucher.state === 'bad' && voucher.message}
          </p>
          {errors.voucher && <span className="field-err" id="e-voucher">{errors.voucher}</span>}
        </div>
        <div className="full price-box" aria-live="polite">
          {quote.state === 'error' && <p className="field-err">{quote.message}</p>}
          {quote.amount != null && pkg && (
            <dl className="summary">
              <div><dt>Fee</dt><dd>{money(quote.base ?? quote.amount, pkg.currency)}</dd></div>
              {(quote.discount ?? 0) > 0 && <div><dt>Voucher {quote.voucher ?? ''}</dt><dd>-{money(quote.discount ?? 0, pkg.currency)}</dd></div>}
              <div className="total"><dt>To pay</dt><dd>{money(quote.amount, pkg.currency)}</dd></div>
            </dl>
          )}
          <p className="hint">This is the price from the server. The payment details and amount are shown again after you register.</p>
        </div>
        <p className="hint">Press Register to create your order. You can pay in the next step or later: we hold your order for {cfg?.hold.idgDays} days.</p>
        {formError && <p className="field-err" role="alert">{formError}</p>}
      </div>
    )
  }
  if (phase === 'submitting')
    body = <Submitting code={session?.code ?? null} creating={creating} files={uploads} error="" onRetry={(id) => void retryFile(id)} onPick={(id, x) => void pickAgain(id, x)} />
  if (step === PAY && session && phase === 'form')
    body = session.finished ? (
      <div className="pay">
        <h2>Registration complete</h2>
        <p>Your order {session.code} is created and your files are uploaded. Payment details are in the e-mail we sent. You can pay later and upload the proof from this page while this tab stays open.</p>
        <p><button type="button" className="btn-outline" onClick={() => setFinished(false)}>Show payment details</button></p>
        <p><button type="button" className="link-btn" onClick={forget}>Start a new registration</button></p>
      </div>
    ) : (
      <Payment session={session} idg initialPayment={payment} initialOrder={order} holdDays={cfg?.hold.idgDays ?? 7} files={uploads} onRetryFile={(id) => void retryFile(id)} onForget={forget} onDone={() => setFinished(true)} people={1} />
    )

  const showNav = step < PAY && phase === 'form'
  return (
    <Scene tone="lake">
      <div className="register idg">
        <h1>Register</h1>
        <p className="notice">International delegates: fill in the form in English. Payment is by bank transfer and confirmed by the OC team by hand.</p>
        <ol className="steps idg-steps">
          {STEPS.map((name, i) => (
            <li key={name} data-n={i + 1} className={i <= step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>{i + 1}. {name}</li>
          ))}
        </ol>
        {cfgErr && !session && <p className="field-err" role="alert">We could not load the registration options. Reload the page or try again later.</p>}
        {!cfg && !cfgErr && !session && <p role="status">Loading</p>}
        {cfg && !cfg.registrationOpen && !session && <p className="notice" role="status">Registration is closed right now.</p>}
        {(cfg && cfg.registrationOpen) || session ? (
          <form className="card" onSubmit={onContinue} noValidate>
            <h2 tabIndex={-1} ref={heading} className="step-title">{phase === 'submitting' ? 'Submitting' : TITLES[step]}</h2>
            {step >= 2 && step <= 5 && phase === 'form' && <p className="hint">* marks a required question.</p>}
            {errList.length > 0 && phase === 'form' && (
              <div className="error-summary" role="alert" tabIndex={-1} ref={summary}>
                <p><strong>Please fix {errList.length === 1 ? 'this' : 'these'} before you continue.</strong></p>
                <ul>
                  {errList.map(([k, m]) => (
                    <li key={k}><a href={`#f-${k === 'voucher' ? 'voucher-in' : k}`} onClick={(e) => { e.preventDefault(); document.getElementById(`f-${k === 'voucher' ? 'voucher-in' : k}`)?.focus() }}>{LABELS[k] ?? 'Field'}: {m}</a></li>
                  ))}
                </ul>
              </div>
            )}
            {body}
            <input type="text" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
            {showNav && (
              <div className="form-nav">
                <button type="button" className="link-btn" onClick={() => go(step - 1)} hidden={step === 0}>Back</button>
                <span />
                <button type="submit" className="btn-primary" disabled={!cfg}>{step === REVIEW ? 'Register' : step === 0 ? 'Start' : 'Continue'}</button>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </Scene>
  )
}
