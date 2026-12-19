import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ApiError, apiJson, apiUpload, preCheckPersonal } from './api'
import { loadRegionConfig } from './region'
import { SizeChart } from './SizeChart'
import { fixLink, showFirstError } from './formHelp'
import { Combobox } from './Combobox'
import { PhoneInput } from './PhoneInput'
import { COUNTRY_OPTIONS, dialFor } from './countries'
import { PaymentStep, PrepareNotice, ShareJourney, Received, SESSION_KEY, Submitting, sniffType, uploadMessage, type IntlPayment, type PendingFile, type PlanItem, type Session } from './RegisterPayment'
import { RegisterArt, Scene } from './ui'
import { DatePicker } from './DatePicker'
import { journeyToShare, resetSteps, trackStep } from './track'

/* International delegate (IDG) registration. It mirrors the IDG Google Form page by page:
   Welcome, Notice, I Personal information, II Moving sensing, III Registration, IV Organizing preference, Discount application (optional), V Closing, then Payment (information only) and Registration received.
   The page never shows a QR, a bank account or a payment proof upload: the OC reviews the form and e-mails a QR code for the exact order.
   Options, dates, location and links come from GET /api/registration/config (idgForm). The price is the server's (POST /api/quote). */

type IdgCfg = {
  genders: string[]; socialPlatforms: string[]; functions: string[]; roles: string[]; commissions: string[]; tshirtSizes: string[]; rooms: string[]
  hrApproval?: { roles: string[]; templateUrl: string }
  newbieRole: string; arrivalCity: string; location: string; timezoneNote: string
  event: { name: string; dates: string; nights: string; venue: string }
  deadline: string; bookletUrl: string; feePolicyUrl: string; intro: string[]; signoff: string[]
}
type Pkg = { id: string; name: string; price: number; currency: string; note: string }
type Config = {
  idgForm: IdgCfg
  packages: Pkg[]
  payment?: IntlPayment
  uploads: { idg: { kinds: string[]; maxBytes: number } }
  registrationOpen: boolean
}
type F = Record<string, string>
type Quote = { state: 'idle' | 'loading' | 'ok' | 'error'; message: string; amount?: number; base?: number }
type Picked = { file: File; type: string }

const STEPS = ['Introduction', 'Personal Information', 'Moving Plan', 'Registration', 'Organizing Preference', 'Discount (optional)', 'Closing', 'Payment']
/* The progress bar uses the short name so that eight steps fit on one line. */
const TITLES = STEPS.map((s, i) => (i === 5 ? 'Discount application (optional)' : s))
const PAY = 7
const DONE = 8
const DRAFT_KEY = 'ilead27.idg.draft3'
/* Every typed answer is kept on this device while typing, date of birth, phone and medical notes included, together with the step and the two ticks. Files are never kept. */
const DRAFT_FIELDS = ['first_name', 'surname', 'date_of_birth', 'phone', 'medical', 'emergency_contact', 'gender', 'social_platform', 'social_platform_other', 'social_link', 'email', 'aiesec_country', 'citizenship', 'lc_oe_ig', 'function', 'role', 'commission', 'tshirt_size', 'join_fully', 'join_fully_reason', 'transport_support', 'why_attend', 'contribution', 'agenda_expectation', 'needs_visa', 'needs_invitation_letter', 'visa_apply_place', 'organizing_expectation', 'food_preference', 'room_arrangement', 'tribe_expectation', 'accompany_preference', 'night_expectation', 'night_suggestion', 'message', 'arrive_date', 'arrive_time', 'leave_date', 'leave_time', 'discount_apply', 'discount_reason', 'discount_support', 'discount_learning', 'discount_contribution', 'discount_regular_fee']

const LABELS: Record<string, string> = {
  first_name: 'First name', surname: 'Surname', date_of_birth: 'Date of birth', gender: 'Gender', social_platform: 'Most used social media', social_platform_other: 'Social platform name', social_link: 'Social account link',
  phone: 'Phone number', email: 'Email', aiesec_country: 'AIESEC Home Entity', citizenship: 'Country of citizenship', lc_oe_ig: 'LC / OE / IG', function: 'Function', role: 'Role', commission: 'Commission',
  tshirt_size: 'T-shirt size', newbie_letter: 'HR Approval letter', file_id_front: 'Identity card photo', file_passport: 'Passport 1', file_passport2: 'Passport 2', file_passport3: 'Passport 3', file_hr_approval: 'HR Approval letter', file_portrait: 'Portrait photo', file_newbie_letter: 'HR Approval letter',
  join_fully: 'Joining the whole conference', join_fully_reason: 'Reason', transport_support: 'Transport support', why_attend: 'Why you attend', contribution: 'Contribution', agenda_expectation: 'Agenda expectations',
  needs_visa: 'Visa', needs_invitation_letter: 'Invitation letter', visa_apply_place: 'Where you apply for the visa', organizing_expectation: 'Organizing expectations', food_preference: 'Food preference',
  medical: 'Medical conditions', room_arrangement: 'Room arrangement', tribe_expectation: 'Tribe activities', accompany_preference: 'Who you travel with', emergency_contact: 'Emergency contact',
  arrive_date: 'Arrival date', arrive_time: 'Arrival time', leave_date: 'Departure date', leave_time: 'Departure time', night_expectation: 'Night activities', consent: 'Consent', ack_english: 'English acknowledgement', package: 'Package',
  discount_apply: 'Discount application', discount_reason: 'Why you are interested', discount_support: 'How the discount would support you', discount_learning: 'Your biggest learning', discount_contribution: 'Your contribution or project', discount_regular_fee: 'Joining at the regular fee',
}
/* Asked only of those who apply for the 15% discount; all required then. */
const DISCOUNT_DETAILS = ['discount_reason', 'discount_support', 'discount_learning', 'discount_contribution', 'discount_regular_fee']
const STEP_OF: Record<string, number> = {
  ack_english: 0, consent: 0,
  first_name: 1, surname: 1, date_of_birth: 1, gender: 1, social_platform: 1, social_platform_other: 1, social_link: 1, phone: 1, email: 1, aiesec_country: 1, citizenship: 1, lc_oe_ig: 1, function: 1, role: 1, commission: 1, tshirt_size: 1, newbie_letter: 1, file_id_front: 1, file_passport: 1, file_portrait: 1, file_newbie_letter: 1, file_hr_approval: 1, name: 1,
  join_fully: 2, join_fully_reason: 2, transport_support: 2,
  why_attend: 3, contribution: 3, agenda_expectation: 3,
  needs_visa: 4, needs_invitation_letter: 4, visa_apply_place: 4, organizing_expectation: 4, food_preference: 4, medical: 4, room_arrangement: 4, tribe_expectation: 4, accompany_preference: 4, emergency_contact: 4, arrive_date: 4, arrive_time: 4, leave_date: 4, leave_time: 4, night_expectation: 4, night_suggestion: 4,
  discount_apply: 5, discount_reason: 5, discount_support: 5, discount_learning: 5, discount_contribution: 5, discount_regular_fee: 5,
  message: 6, package: 6,
}
const REQUIRED: Record<number, string[]> = {
  1: ['first_name', 'surname', 'date_of_birth', 'gender', 'social_platform', 'social_link', 'phone', 'email', 'aiesec_country', 'citizenship', 'lc_oe_ig', 'function', 'role', 'commission', 'tshirt_size'],
  2: ['join_fully', 'transport_support'],
  3: ['why_attend', 'contribution', 'agenda_expectation'],
  4: ['needs_visa', 'needs_invitation_letter', 'visa_apply_place', 'organizing_expectation', 'food_preference', 'medical', 'room_arrangement', 'tribe_expectation', 'accompany_preference', 'emergency_contact', 'arrive_date', 'arrive_time', 'leave_date', 'leave_time', 'night_expectation'],
}
const FILE_KINDS: { kind: string; label: string; hint: string }[] = [
  { kind: 'id_front', label: 'Identity card photo', hint: 'A clear photo or scan of your ID card.' },
  { kind: 'passport', label: 'Passport 1', hint: 'The page with your photo and details.' },
  { kind: 'portrait', label: 'Portrait photo', hint: 'A clear portrait for your name card.' },
]
const ERR_BY_CODE: Record<string, string> = {
  duplicate_email: 'This email is already registered. Use another email or contact the OC team.',
  closed: 'Registration is closed right now.',
  round_closed: 'Registration is not open at the moment.',
}

const REQUIRED_MSG = 'This field is required.'
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
const socialDomains: Record<string, string[]> = { Facebook: ['facebook.com', 'fb.com'], Instagram: ['instagram.com'], Whatsapp: ['whatsapp.com', 'wa.me'], LinkedIn: ['linkedin.com', 'lnkd.in'], TikTok: ['tiktok.com'], 'X/Twitter': ['x.com', 'twitter.com'] }
function validSocialLink(platform: string, value: string) {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') return false
    return platform.split(',').map((x) => x.trim()).some((selected) => {
      const domains = socialDomains[selected]
      return !domains || domains.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))
    })
  } catch { return false }
}
const todayIso = () => new Date().toISOString().slice(0, 10)

function loadDraft(): { v: F; step: number; ack: boolean; consent: boolean; share: boolean } {
  const v: F = {}
  let step = 0
  let ack = false
  let consent = false
  let share = false
  try {
    const j = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
    for (const k of DRAFT_FIELDS) if (typeof j[k] === 'string') v[k] = j[k]
    /* Files are never kept, so a restored draft resumes no further than Personal Information, where they are chosen again. */
    if (Number.isInteger(j.step) && j.step > 0) step = 1
    ack = j.ack === true
    consent = j.consent === true
    share = j.share === true
  } catch {
    /* an unreadable draft is ignored */
  }
  return { v, step, ack, consent, share }
}
function loadSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    if (!s || typeof s.code !== 'string' || typeof s.pollToken !== 'string' || !s.idg) return null
    const plan: PlanItem[] | undefined = Array.isArray(s.plan) ? s.plan.filter((x: PlanItem) => x && typeof x.kind === 'string') : undefined
    return { code: s.code, pollToken: s.pollToken, plan, idg: true, people: 1, amount: typeof s.amount === 'number' ? s.amount : undefined, packageName: typeof s.packageName === 'string' ? s.packageName : undefined }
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

export function RegisterIdg() {
  const [cfg, setCfg] = useState<Config | null>(null)
  const [cfgErr, setCfgErr] = useState(false)
  const [session, setSession] = useState<Session | null>(loadSession)
  const initial = useRef(loadDraft()).current
  const [v, setV] = useState<F>(initial.v)
  const [ack, setAck] = useState(initial.ack)
  const [consent, setConsent] = useState(initial.consent)
  const [share, setShare] = useState(initial.share)
  const [picked, setPicked] = useState<Record<string, Picked>>({})
  const [errors, setErrors] = useState<F>({})
  const [formError, setFormError] = useState('')
  const [quote, setQuote] = useState<Quote>({ state: 'idle', message: '' })
  const [phase, setPhase] = useState<'form' | 'submitting'>(() => (session?.plan?.some((p) => !p.done) ? 'submitting' : 'form'))
  const [step, setStep] = useState(session ? (session.plan?.some((p) => !p.done) ? PAY : DONE) : initial.step)
  const [creating, setCreating] = useState(false)
  const [checking, setChecking] = useState(false)
  const [uploads, setUploads] = useState<PendingFile[]>(() =>
    (loadSession()?.plan ?? []).map((p): PendingFile => ({ ...p, state: p.done ? 'done' : 'missing', progress: p.done ? 1 : 0 })),
  )
  const summary = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const quoteSeq = useRef(0)
  const submitting = useRef(false)
  const sessionRef = useRef<Session | null>(session)
  const uploadsRef = useRef<PendingFile[]>(uploads)

  useEffect(() => {
    loadRegionConfig().then((c) => setCfg(c as unknown as Config)).catch(() => setCfgErr(true))
  }, [])
  useEffect(() => {
    if (session) return
    const d: Record<string, unknown> = { step: Math.min(step, PAY - 1), ack, consent, share }
    for (const k of DRAFT_FIELDS) if (v[k]) d[k] = v[k]
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    } catch {
      /* the draft is optional */
    }
  }, [v, session, step, ack, consent, share])
  useEffect(() => {
    heading.current?.focus()
  }, [step, phase])
  /* Anonymous drop-off count: which step the form reached. */
  const ready = Boolean(cfg)
  useEffect(() => {
    if (ready && !session && phase === 'form') trackStep('idg', step)
  }, [ready, session, phase, step])

  const f = cfg?.idgForm
  const pkg = cfg?.packages.find((p) => p.id === 'idg')
  /* The HR Approval letter rule comes from the server (src/hr-approval.js): newbies only (replaces newbie_letter). */
  const val = (k: string) => v[k] ?? ''
  const needsHr = !!f?.hrApproval?.roles.includes(val('role'))
  const clearErr = (k: string) => setErrors((p) => { if (!p[k]) return p; const n = { ...p }; delete n[k]; return n })
  const set = (k: string, x: string) => {
    setV((p) => ({ ...p, [k]: x }))
    clearErr(k)
  }
  const maxLen = 2000
  const maxBytes = cfg?.uploads.idg.maxBytes ?? 10 * 1048576
  const mb = Math.round(maxBytes / 1048576)

  /* ---- price ---- */
  useEffect(() => {
    if (phase !== 'form' || (step !== 6 && step !== PAY) || !cfg) return
    const my = ++quoteSeq.current
    setQuote((q) => ({ ...q, state: 'loading', message: '' }))
    apiJson<{ amount: number; basePerPerson: number }>('POST', '/api/quote', { registration: { form: 'v2', package: 'idg' } })
      .then((r) => { if (my === quoteSeq.current) setQuote({ state: 'ok', message: '', amount: r.amount, base: r.basePerPerson }) })
      .catch((e) => { if (my === quoteSeq.current) setQuote({ state: 'error', message: ERR_BY_CODE[e instanceof ApiError ? e.code : ''] || 'We could not get the price from the server. Try again in a moment.' }) })
  }, [phase, step, cfg])

  /* ---- validation per step (the server validates everything again) ---- */
  const check = (s: number): F => {
    const e: F = {}
    if (s === 0) {
      if (!ack) e.ack_english = 'Please confirm that you will fill in the form in English.'
      if (!consent) e.consent = 'You need to accept the consent notice to register.'
    }
    for (const k of REQUIRED[s] ?? []) if (!val(k).trim()) e[k] = REQUIRED_MSG
    if (s === 1) {
      if (val('email') && !isEmail(val('email').trim())) e.email = 'Enter a valid email address.'
      if (val('phone') && !/^\+?[0-9 ().-]{7,20}$/.test(val('phone'))) e.phone = 'Enter a valid phone number, for example 777 573 024.'
      else if (val('phone') && !val('phone').startsWith('+')) e.phone = 'Choose your country code.'
      if (val('social_platform').split(', ').includes('Other') && !val('social_platform_other').trim()) e.social_platform_other = 'Tell us which platform you use.'
      if (val('social_link') && !validSocialLink(val('social_platform'), fixLink(val('social_link'), val('social_platform').split(', ').includes('Whatsapp') ? 'Whatsapp' : val('social_platform')))) e.social_link = 'Enter an https:// link for your selected platform.'
      if (val('date_of_birth')) {
        const age = (Date.now() - new Date(val('date_of_birth')).getTime()) / 31557600000
        if (!(age >= 14 && age <= 100)) e.date_of_birth = 'Enter your real date of birth.'
      }
      if (picked.passport3 && !picked.passport2) e.file_passport2 = 'Add Passport 2 before Passport 3.'
      for (const { kind } of FILE_KINDS) if (!picked[kind]) e[`file_${kind}`] = REQUIRED_MSG
      if (needsHr && !picked.hr_approval) e.file_hr_approval = 'The signed HR Approval letter is required for Newbies.'
    }
    if (s === 2 && val('join_fully') === 'other' && !val('join_fully_reason').trim()) e.join_fully_reason = 'Tell us why you cannot join the whole conference.'
    if (s === 4 && val('arrive_date') && val('leave_date')) {
      const a = `${val('arrive_date')}T${val('arrive_time') || '00:00'}`
      const l = `${val('leave_date')}T${val('leave_time') || '00:00'}`
      if (l <= a) e.leave_date = 'Your departure must be after your arrival.'
    }
    if (s === 5 && val('discount_apply') === 'Yes') for (const k of DISCOUNT_DETAILS) if (!val(k).trim()) e[k] = REQUIRED_MSG
    return e
  }
  const fail = (e: F, goStep?: number) => {
    /* flushSync: after an await the fields must be marked before showFirstError looks for the one to focus. */
    flushSync(() => {
      setErrors(e)
      if (goStep !== undefined) setStep(goStep)
    })
    window.setTimeout(() => showFirstError(summary.current), 0)
  }
  const go = (s: number) => { setErrors({}); setFormError(''); setStep(s); window.scrollTo(0, 0) }

  /* ---- submit: create the order, then the files, then the Registration received screen ---- */
  const plan = (): PlanItem[] => {
    const kinds = [...FILE_KINDS.map((x) => x.kind), 'passport2', 'passport3', ...(needsHr ? ['hr_approval'] : [])]
    return kinds.filter((k) => picked[k]).map((k, i) => ({ id: i + 1, kind: k.startsWith('passport') ? 'passport' : k, label: k.startsWith('passport') ? `Passport ${k === 'passport' ? '1' : k.slice(-1)}` : k === 'hr_approval' ? 'HR Approval letter' : FILE_KINDS.find((x) => x.kind === k)?.label ?? k, name: picked[k].file.name, done: false }))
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

  const orderBody = () => {
    const registration: Record<string, unknown> = { form: 'v2', package: 'idg', consent: true, ack_english: true }
    for (const k of Object.keys(LABELS)) {
      if (k.startsWith('file_') || ['consent', 'ack_english', 'package', 'email', 'phone', 'newbie_letter', 'social_platform_other', 'join_fully_reason', 'discount_apply', ...DISCOUNT_DETAILS].includes(k)) continue
      if (val(k).trim()) registration[k] = val(k).trim()
    }
    for (const k of ['night_suggestion', 'message']) if (val(k).trim()) registration[k] = val(k).trim()
    registration.discount_apply = val('discount_apply') === 'Yes' ? 'Yes' : 'No'
    if (registration.discount_apply === 'Yes') for (const k of DISCOUNT_DETAILS) registration[k] = val(k).trim()
    registration.social_link = fixLink(val('social_link'), val('social_platform').split(', ').includes('Whatsapp') ? 'Whatsapp' : val('social_platform'))
    if (val('social_platform').split(', ').includes('Other')) registration.social_platform_other = val('social_platform_other').trim()
    if (val('join_fully') === 'other') registration.join_fully_reason = val('join_fully_reason').trim()
    if (needsHr && picked.hr_approval) registration.newbie_letter = 'yes'
    return { customer: { name: `${val('first_name').trim()} ${val('surname').trim()}`, email: val('email').trim(), phone: val('phone').trim() }, registration }
  }
  /* The server's field names as this form's error keys. */
  const formKeys = (fields: Record<string, string>): F => Object.fromEntries(Object.entries(fields).map(([k, x]) => [k === 'name' ? 'first_name' : k, x]))

  const submit = async () => {
    if (submitting.current || !cfg || !f) return
    for (const s of [1, 2, 3, 4, 5, 6, 7]) {
      const e = check(s)
      if (Object.keys(e).length) return fail(e, s)
    }
    submitting.current = true
    setFormError('')
    setCreating(true)
    setPhase('submitting')
    try {
      const r = await apiJson<{ order: { code: string; amount: number }; pollToken: string }>('POST', '/api/registrations', {
        kind: 'registration',
        ...orderBody(),
        attribution: share ? journeyToShare() : undefined,
      })
      trackStep('idg', STEPS.length)
      resetSteps('idg')
      const items = plan()
      const s: Session = { code: r.order.code, pollToken: r.pollToken, plan: items, idg: true, people: 1, amount: r.order.amount, packageName: pkg?.name }
      sessionRef.current = s
      saveSession(s)
      localStorage.removeItem(DRAFT_KEY)
      setSession(s)
      const queued = items.map((p): PendingFile => ({ ...p, file: picked[p.kind === 'passport' ? (p.label === 'Passport 1' ? 'passport' : `passport${p.label.slice(-1)}`) : p.kind].file, type: picked[p.kind === 'passport' ? (p.label === 'Passport 1' ? 'passport' : `passport${p.label.slice(-1)}`) : p.kind].type, state: 'waiting', progress: 0 }))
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
    const dup = e.status === 409 ? ERR_BY_CODE[e.code] : ''
    const m = formKeys(Object.fromEntries(Object.entries(e.fields ?? {}).map(([k, x]) => [k, dup || x])))
    if ((e.status === 400 || e.status === 409) && Object.keys(m).length) return fail(m, Math.min(...Object.keys(m).map((k) => STEP_OF[k] ?? 6)))
    const msg = ERR_BY_CODE[e.code] || e.message
    if (e.status === 409 || e.status === 400) {
      const key = e.code === 'duplicate_email' ? 'email' : e.code === 'round_closed' ? 'package' : ''
      if (key) return fail({ [key]: msg }, STEP_OF[key] ?? 6)
    }
    setFormError(msg)
  }
  const sendOne = async (s: Session, item: PendingFile): Promise<boolean> => {
    if (!item.file || !item.type) return false
    patchUpload(item.id, { state: 'sending', progress: 0, error: undefined })
    try {
      await apiUpload(`/api/registrations/${encodeURIComponent(s.code)}/files/${item.kind}`, item.file, item.type, { 'X-Order-Token': s.pollToken }, (p) => patchUpload(item.id, { progress: p }))
      patchUpload(item.id, { state: 'done', progress: 1 })
      return true
    } catch (e) {
      patchUpload(item.id, { state: 'error', error: uploadMessage(e) })
      return false
    }
  }
  const finishIfDone = () => {
    if (uploadsRef.current.every((x) => x.state === 'done')) { setPhase('form'); go(DONE) }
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
    const it = uploadsRef.current.find((x) => x.id === id)
    const type = await sniffType(file, it?.kind === 'hr_approval')
    if (!type) return patchUpload(id, { state: 'error', error: 'This file does not look like an accepted type. Choose another file.' })
    if (file.size > maxBytes) return patchUpload(id, { state: 'error', error: `This file is larger than ${mb} MB.` })
    void retryFile(id, { file, type })
  }
  const forget = () => {
    sessionStorage.removeItem(SESSION_KEY)
    sessionRef.current = null
    uploadsRef.current = []
    setSession(null); setUploads([]); setPicked({}); setV({}); setAck(false); setConsent(false); setShare(false); setPhase('form'); setQuote({ state: 'idle', message: '' })
    go(0)
  }
  const choose = async (kind: string, list: FileList | null) => {
    const file = list?.[0]
    if (!file) return
    const key = `file_${kind}`
    const bad = (m: string) => setErrors((p) => ({ ...p, [key]: m }))
    if (file.size > maxBytes) return bad(`${file.name} is larger than ${mb} MB.`)
    const type = await sniffType(file, false)
    if (!type) return bad(kind === 'hr_approval' ? `${file.name} is not a PDF file.` : `${file.name} is not a JPG, PNG or PDF file.`)
    if (kind === 'hr_approval' && type !== 'application/pdf') return bad('The HR Approval letter must be a PDF file.')
    setPicked((p) => ({ ...p, [kind]: { file, type } }))
    clearErr(key)
  }
  /* Personal Information also asks the server, so what Register would refuse is shown here. */
  const continuePersonal = async () => {
    const local = check(1)
    setChecking(true)
    const found = formKeys(await preCheckPersonal(orderBody()))
    const err = { ...found, ...local }
    setChecking(false)
    if (Object.keys(err).length) return fail(err)
    go(2)
  }
  const onContinue = (e: FormEvent) => {
    e.preventDefault()
    if (checking || phase === 'submitting') return
    if (step === PAY) return void submit()
    if (step === 1) return void continuePersonal()
    const err = check(step)
    if (Object.keys(err).length) return fail(err)
    go(step + 1)
  }

  /* ---- field helpers ---- */
  const errList = Object.entries(errors).filter(([, m]) => m)
  const ctl = (k: string) => ({ id: `f-${k}`, 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `e-${k}` : undefined })
  const errMsg = (k: string) => (errors[k] ? <span className="field-err" id={`e-${k}`}>{errors[k]}</span> : null)
  const Req = () => <span aria-hidden="true"> *</span>
  const text = (k: string, o: { type?: string; auto?: string; hint?: ReactNode; optional?: boolean; full?: boolean; label?: string; min?: string; max?: string; list?: string; placeholder?: string; onBlur?: () => void } = {}) => (
    <label className={o.full ? 'full' : undefined}>
      <span>{o.label ?? LABELS[k]}{o.optional ? ' (optional)' : <Req />}</span>
      {o.hint && <span className="hint">{o.hint}</span>}
      {o.type === 'date'
        ? <DatePicker id={`f-${k}`} label={o.label ?? LABELS[k]} value={val(k)} onChange={(v) => set(k, v)} min={o.min} max={o.max} invalid={!!errors[k]} describedBy={errors[k] ? `e-${k}` : undefined} />
        : <input {...ctl(k)} type={o.type ?? 'text'} min={o.min} max={o.max} list={o.list} placeholder={o.placeholder} required={!o.optional} autoComplete={o.auto ?? 'off'} value={val(k)} onChange={(e) => set(k, e.target.value)} onBlur={o.onBlur} />}
      {errMsg(k)}
    </label>
  )
  const field = (k: string, hint: string, control: ReactNode) => (
    <div className="field">
      <label htmlFor={`f-${k}`}><span>{LABELS[k]}<Req /></span></label>
      {control}
      <span className="hint" id={`h-${k}`}>{hint}</span>
      {errMsg(k)}
    </div>
  )
  const country = (k: string, hint: string) => field(k, hint,
    <Combobox id={`f-${k}`} label={LABELS[k]!} free required options={COUNTRY_OPTIONS} value={val(k)} onChange={(x) => set(k, x)} invalid={!!errors[k]} describedBy={errors[k] ? `h-${k} e-${k}` : `h-${k}`} />)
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
  const radios = (k: string, options: { value: string; label: string }[], o: { label?: string; hint?: ReactNode; fallback?: string } = {}) => (
    <fieldset className="full" aria-describedby={errors[k] ? `e-${k}` : undefined}>
      <legend>{o.label ?? LABELS[k]}{o.fallback ? null : <Req />}</legend>
      {o.hint && <span className="hint block">{o.hint}</span>}
      {options.map((x, i) => (
        <label key={x.value} className="check-row">
          <input id={i === 0 ? `f-${k}` : undefined} type="radio" name={k} checked={(val(k) || o.fallback) === x.value} onChange={() => set(k, x.value)} aria-invalid={errors[k] ? true : undefined} /> <span>{x.label}</span>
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
    const pdfOnly = kind === 'hr_approval'
    return (
      <label className="full" key={kind}>
        <span>{label}{optional ? ' (optional)' : <Req />}</span>
        <span className="hint">{hint} {pdfOnly ? 'PDF only' : 'JPG, PNG or PDF'}, up to {mb} MB.</span>
        {/* The native control is invisible on top of this row: it is reset after each pick and would always say "No file chosen". */}
        <span className={`file-pick${picked[kind] ? ' has-file' : ''}`}>
          <input id={`f-${key}`} type="file" accept={pdfOnly ? '.pdf,application/pdf' : '.jpg,.jpeg,.png,.pdf'} onChange={(e) => { void choose(kind, e.target.files); e.target.value = '' }} aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `e-${key}` : undefined} />
          <span className="file-btn" aria-hidden="true">{picked[kind] ? 'Replace' : 'Choose file'}</span>
          <span className="file-name">{picked[kind] ? picked[kind].file.name : 'No file chosen yet'}</span>
        </span>
        {errMsg(key)}
      </label>
    )
  }
  const yesNo = [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }]

  /* ---- steps ---- */
  let body: ReactNode = null
  if (step === 0 && f)
    body = (
      <div className="form intro-step">
        <div className="full intro-letter">
          {f.intro.map((p, i) => <p key={i}>{p}</p>)}
          {f.signoff.length > 0 && <p className="intro-signoff"><em>{f.signoff.join(' ')}</em></p>}
        </div>
        <PrepareNotice idg templateUrl={f.hrApproval?.templateUrl ?? ''} />
        <div className="full intro-section">
          <p className="intro-subhead">Consent notice<Req /></p>
          <p className="intro-prose">AIESEC in Vietnam collects and uses the information and files in this form, including your ID and health details, to process your registration and run ILEAD. Photos and videos taken during the event may be used to promote ILEAD and future AIESEC events.</p>
        </div>
        <div className="full intro-section intro-consents">
          <div className="consent-item">
            <label className="check-row">
              <input {...ctl('ack_english')} type="checkbox" checked={ack} onChange={(e) => { setAck(e.target.checked); clearErr('ack_english') }} />
              <span>Yes, I am fully aware that I have to fill in this form in English. Any other language might result in disqualification of the registration form.<Req /></span>
            </label>
            {errMsg('ack_english')}
          </div>
          <div className="consent-item">
            <label className="check-row">
              <input {...ctl('consent')} type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); clearErr('consent') }} />
              <span>Yes, I am fully aware of this notice and agree to it.<Req /></span>
            </label>
            {errMsg('consent')}
          </div>
          <ShareJourney checked={share} onChange={setShare} />
        </div>
      </div>
    )
  if (step === 1 && f)
    body = (
      <div className="form">
        {initial.step === 1 && <p className="full notice" role="status">Your saved answers were restored. Photos are not saved, so please choose them again.</p>}
        {text('first_name', { auto: 'given-name', hint: 'For example: Alex' })}
        {text('surname', { auto: 'family-name', hint: 'For example: Nguyen' })}
        {text('date_of_birth', { type: 'date', auto: 'bday', min: '1920-01-01', max: todayIso() })}
        {pick('gender', f.genders, { hint: 'Used for room allocation.' })}
        <fieldset className="full" aria-describedby={errors.social_platform ? 'e-social_platform' : undefined}>
          <legend>Most used social media<Req /></legend>
          {f.socialPlatforms.map((platform, i) => <label className="check-row" key={platform}><input id={i === 0 ? 'f-social_platform' : undefined} aria-invalid={errors.social_platform ? true : undefined} type="checkbox" checked={val('social_platform').split(', ').includes(platform)} onChange={(e) => { const selected = val('social_platform').split(', ').filter(Boolean).filter((x) => x !== platform); if (e.target.checked) selected.push(platform); set('social_platform', selected.join(', ')) }} /> {platform}</label>)}
          {errMsg('social_platform')}
        </fieldset>
        {val('social_platform').split(', ').includes('Other') && text('social_platform_other')}
        {text('social_link', { full: true, hint: 'Paste the link to your profile, for example facebook.com/yourname.', onBlur: () => { if (val('social_link')) set('social_link', fixLink(val('social_link'), val('social_platform').split(', ').includes('Whatsapp') ? 'Whatsapp' : val('social_platform'))) } })}
        {file('id_front', FILE_KINDS[0].label, FILE_KINDS[0].hint)}
        {file('passport', 'Passport 1', FILE_KINDS[1].hint)}
        {file('passport2', 'Passport 2', 'Additional passport page.', true)}
        {file('passport3', 'Passport 3', 'Additional passport page.', true)}
        {field('phone', 'Choose your country code, then type your number.',
          <PhoneInput id="f-phone" autoComplete="tel" value={val('phone')} defaultDial={dialFor(val('aiesec_country')) || dialFor(val('citizenship'))} onChange={(x) => set('phone', x)} invalid={!!errors.phone} describedBy={errors.phone ? 'h-phone e-phone' : 'h-phone'} />)}
        {text('email', { type: 'email', auto: 'email', hint: 'If you have an AIESEC email, use it. Newbies and alumni use a personal email.' })}
        {country('aiesec_country', 'The country of your AIESEC entity.')}
        {country('citizenship', 'The country on your passport.')}
        {text('lc_oe_ig', { full: true, hint: 'Your Local Committee, Official Expansion or Initiative Group' })}
        {pick('function', f.functions)}
        {pick('role', f.roles)}
        {pick('commission', f.commissions, { full: true })}
        {needsHr && file('hr_approval', 'HR Approval letter', 'The filled in and signed HR Approval letter for Newbies.')}
        {needsHr && f.hrApproval?.templateUrl && <p className="full"><a className="intro-link intro-link-lg" href={f.hrApproval.templateUrl} target="_blank" rel="noreferrer noopener">Download the HR Approval letter template</a></p>}
        {file('portrait', FILE_KINDS[2].label, FILE_KINDS[2].hint)}
        {pick('tshirt_size', f.tshirtSizes, { hint: 'Choose the size you normally wear.' })}
        <SizeChart />
      </div>
    )
  if (step === 2)
    body = (
      <div className="form">
        <p className="full hint block">We're so excited to welcome you to Vietnam and have you be part of ILEAD 2027! As you prepare for your journey to Hanoi, we'd love to know a little more about your travel plans so we can make the necessary arrangements and ensure your stay is as comfortable and memorable as possible.</p>
        <p className="full hint block">Whether you'll be joining us for the entire conference or arriving a little earlier or staying longer, please share your plans with us below. We can't wait to meet you!</p>
        {radios('join_fully', [{ value: 'yes', label: "Yes, I'll be there for the entire conference!" }, { value: 'other', label: 'No, I can only join part of the conference. (Please specify why and your expected attendance dates.)' }], { label: 'Can you join us for the full duration of ILEAD 2027?' })}
        {val('join_fully') === 'other' && text('join_fully_reason', { full: true, label: 'Your availability', placeholder: 'Tell us a little more about your availability here:' })}
        {text('transport_support', { full: true, hint: 'Tell us if you need transport support from the airport or station. Write N/A if you do not.' })}
      </div>
    )
  if (step === 3 && f)
    body = (
      <div className="form">
        {long('why_attend', { label: `Why do you want to attend ${f.event.name}?` })}
        {long('contribution', { label: `How do you think ${f.event.name} can contribute to your success in the next 6 months and/or your future plan?` })}
        {long('agenda_expectation', { label: `What are your current expectations towards ${f.event.name} agenda?`, hint: 'In terms of sessions you want to hear, mood, flow, activities during sessions,...' })}
      </div>
    )
  if (step === 4 && f)
    body = (
      <div className="form">
        {radios('needs_visa', yesNo, { label: 'Do you need a visa to enter Vietnam?' })}
        {radios('needs_invitation_letter', yesNo, { label: 'Do you need an invitation letter from the organizing team?' })}
        {text('visa_apply_place', { full: true, label: 'Where do you plan to apply for your visa?', hint: 'A city or an embassy. Write N/A if you do not need a visa.' })}
        {long('organizing_expectation', { label: `What are your current expectations towards ${f.event.name} organizing?`, hint: `In terms of venue, transportation, delegation process, agenda, organizing, content, welcome mood, especially your expectation about OC service when you join ${f.event.name} with us!` })}
        {text('food_preference', { full: true, label: 'Food preference', hint: 'If you are allergic to certain foods, what kind of food you prefer to eat, how much for each meal, or any kinds of food you particularly do not like (too spicy, vegetarian, etc.), let us know!' })}
        {text('medical', { full: true, label: 'Medical conditions', hint: 'Please let us know if you have any health problems that we should take notice of! If you don\'t have any medical problems, please type "N/A". Shared only with the organizing team.' })}
        {radios('room_arrangement', f.rooms.map((x) => ({ value: x, label: x })), { label: `Do you have any preference for room arrangement at ${f.event.name}?` })}
        {long('tribe_expectation', { label: `What are your expectations for tribe activities at ${f.event.name}?`, hint: 'A tribe is a group of delegates from different entities formed into a team, with cross-entity and networking goals. There are tribe activities and challenges you can do together during the conference.' })}
        {radios('accompany_preference', [{ value: 'Accompany Vietnamese AIESEC members', label: 'I would like to travel with Vietnamese AIESEC members' }, { value: 'Accompany other international delegates', label: 'I would like to travel with other international delegates' }, { value: 'No preference', label: 'No preference' }], { label: 'Would you like to be accompanied by Vietnamese AIESEC members or by other international delegates?' })}
        {text('emergency_contact', { full: true, hint: 'Write: [name] - [phone number] - [relationship with you]. If anything happens, we contact this person, so share your schedule with them in advance.' })}
        <fieldset className="full trip-when">
          <legend>Arrival in {f.arrivalCity}<Req /></legend>
          <span className="hint block">{f.timezoneNote}. Use the local time of your arrival in Vietnam.</span>
          <div className="when-row">
            {text('arrive_date', { type: 'date', label: 'Date', min: todayIso() })}
            {text('arrive_time', { type: 'time', label: 'Time' })}
          </div>
        </fieldset>
        <fieldset className="full trip-when">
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
  if (step === 5)
    body = (
      <div className="form">
        <p className="full">ILEAD 2027 offers a 15% delegate fee discount. Applying is completely optional. You can skip this step and continue with your registration.</p>
        {radios('discount_apply', [{ value: 'Yes', label: '15% fee discount' }, { value: 'No', label: 'No discount' }], { label: 'Would you like to apply for the 15% delegate fee discount?', fallback: 'No' })}
        {val('discount_apply') === 'Yes' && (
          <>
            {long('discount_reason', { label: 'What makes you interested in applying for this discount?' })}
            {long('discount_support', { label: 'How would this discount support your participation in ILEAD 2027?' })}
            {long('discount_learning', { label: 'What has been your biggest learning from your AIESEC journey in the past 6 months?' })}
            {long('discount_contribution', { label: 'Share one contribution or project you are proud of.' })}
            {radios('discount_regular_fee', [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }], { label: 'If the discount is not awarded, would you still be able to join at the regular fee?', hint: 'This only helps us plan ahead.' })}
          </>
        )}
      </div>
    )
  if (step === 6)
    body = (
      <div className="form">
        <p className="full">Almost there. One last, friendly question.</p>
        {long('message', { label: 'Do you have anything to say to the organizing team?', hint: 'You can ask us questions, raise concerns or give suggestions for a better experience, or tell us how you feel right now.', optional: true })}
      </div>
    )
  if (step === PAY && phase === 'form')
    body = (
      <div>
        <PaymentStep idg quote={quote.amount != null ? { base: quote.base ?? quote.amount, discount: 0, amount: quote.amount, people: 1, usd: cfg?.payment?.feeUsd && quote.base ? { base: cfg.payment.feeUsd, discount: 0, amount: Math.round(cfg.payment.feeUsd * (quote.amount / quote.base) * 100) / 100 } : undefined } : null} packageName={pkg?.name ?? 'International delegate'} intl={cfg?.payment} />
        {quote.state === 'error' && <p className="field-err" role="alert">{quote.message}</p>}
        {formError && <p className="field-err" role="alert">{formError}</p>}
      </div>
    )
  if (phase === 'submitting')
    body = <Submitting code={session?.code ?? null} creating={creating} files={uploads} error="" onRetry={(id) => void retryFile(id)} onPick={(id, x) => void pickAgain(id, x)} />
  if (step === DONE && session && phase === 'form') body = <Received session={session} intl={cfg?.payment} onForget={forget} />

  const showNav = step < DONE && phase === 'form'
  return (
    <Scene tone="lake" art={<RegisterArt />}>
      <div className="register idg">
        <h1>Register</h1>
        <ol className="steps idg-steps">
          {STEPS.map((name, i) => (
            <li key={name} data-n={i + 1} className={i <= step ? 'on' : ''} aria-current={i === Math.min(step, PAY) ? 'step' : undefined}>{i + 1}. {name}</li>
          ))}
        </ol>
        {cfgErr && !session && <p className="field-err" role="alert">We could not load the registration options. Reload the page or try again later.</p>}
        {!cfg && !cfgErr && !session && <p role="status">Loading</p>}
        {cfg && !cfg.registrationOpen && !session && <p className="notice" role="status">Registration is closed right now.</p>}
        {(cfg && cfg.registrationOpen) || session ? (
          <form className="card" onSubmit={onContinue} noValidate>
            <h2 tabIndex={-1} ref={heading} className="step-title">{phase === 'submitting' ? 'Submitting' : step === DONE ? 'Registration received' : TITLES[step]}</h2>
            {step >= 1 && step <= 5 && phase === 'form' && <p className="hint">* marks a required question.</p>}
            {errList.length > 0 && phase === 'form' && (
              <div className="error-summary" role="alert" tabIndex={-1} ref={summary}>
                <p><strong>Please fix {errList.length === 1 ? 'this' : 'these'} before you continue.</strong></p>
                <ul>
                  {errList.map(([k, m]) => (
                    <li key={k}><a href={`#f-${k}`} onClick={(e) => { e.preventDefault(); if (!document.getElementById(`f-${k}`)) setStep(STEP_OF[k] ?? 6); window.setTimeout(() => document.getElementById(`f-${k}`)?.focus(), 0) }}>{LABELS[k] ? `${LABELS[k]}: ` : ''}{m}</a></li>
                  ))}
                </ul>
              </div>
            )}
            {body}
            {showNav && (
              <div className="form-nav">
                <button type="button" className="link-btn" onClick={() => go(step - 1)} hidden={step === 0} disabled={checking}>Back</button>
                <span />
                <button type="submit" className="btn-primary" disabled={!cfg || checking}>{checking ? 'Checking' : step === PAY ? 'Register' : step === 0 ? 'Start' : 'Continue'}</button>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </Scene>
  )
}
