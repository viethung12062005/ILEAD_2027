import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ApiError, apiJson, apiUpload, preCheckPersonal } from './api'
import { loadRegionConfig, useRegion } from './region'
import { SizeChart } from './SizeChart'
import { FACEBOOK_HINT, facebookLinkError, fixLink, showFirstError } from './formHelp'
import { PhoneInput } from './PhoneInput'
import { PaymentStep, Received, SESSION_KEY, Submitting, PrepareNotice, ShareJourney, HrLetterReminder, sniffType, uploadMessage, type PendingFile, type PlanItem, type Session, type VnPayment } from './RegisterPayment'
import { RegisterArt, Scene } from './ui'
import { DatePicker } from './DatePicker'
import { RegisterIdg } from './RegisterIdg'
import { journeyToShare, resetSteps, trackStep } from './track'
import { HALVES } from './inclusions'

/* Public Register page. Options, packages and rounds come from GET /api/registration/config. Every price shown is the server's:
   POST /api/quote on the Package and Payment steps, and the order response after Register. The client never computes a price.
   A group of 3 (Vietnam only) is one wizard and one order: three people fill in Personal Information, then answer shared questions once.
   Payment is information only: the OC reviews the form, then e-mails a QR code for the exact order. The page never shows a QR, a bank account or an upload for proof. */

type Pkg = { id: string; base: string; name: string; region: string; price: number; currency: string; note: string; needsVoucher: boolean; halfChoice: boolean; groupSize: number; standalone: boolean; delegateType: string; tshirt: boolean }
type Config = {
  form: { functions: string[]; roles: string[]; expectedRoles: string[]; expectedTerm: string; genders: string[]; rooms: string[]; tshirtSizes: string[]; entities: string[]; southEntities: string[]; maxTextLength: number; hrApproval?: { roles: string[]; templateUrl: string } }
  packages: Pkg[]
  halves: { id: string; name: string; dates: string }[]
  openPackages: string[]
  rulesTime: string
  payment?: VnPayment
  uploads: { idPhoto: { maxFiles: number; maxBytes: number }; portrait?: { maxBytes: number } }
  registrationOpen: boolean
  /* 'preview': the first page only, no Continue button (set by the OC in the admin). Absent or 'open': the full form. */
  uiMode?: 'preview' | 'open'
  /* state, to and onSale come from servers that support admin-controlled rounds; an older server leaves them out. */
  rounds: { id: string; name: string; from: string; to?: string; label: string; open: boolean; state?: 'upcoming' | 'open' | 'closed'; packages: string[]; onSale?: string[] }[]
  bookletUrls?: { vn?: string; idg?: string }
}
type Quote = {
  state: 'idle' | 'loading' | 'ok' | 'error'
  message: string
  data?: { amount: number; perPerson: number; basePerPerson: number; discountPerPerson: number; people: number; group: boolean; memberAmounts?: number[]; voucher: { code: string; label: string } | null }
}
type F = Record<string, string>
type IdSide = 'front' | 'back'
type IdFile = { person: number; side: IdSide | 'portrait'; file: File; type: string }

const STEPS = ['Introduction','Personal Information', 'Package', 'Registration', 'Organizing Preference', 'Payment']
const PKG_STEP = 2
const PAY_STEP = 5
const DONE_STEP = 6
const PERSON_STEPS = [1, 3, 4]
const GROUP_PERSONAL = ['food_preference', 'medical', 'room_arrangement', 'emergency_contact']
const GROUP_SHARED = ['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'organizing_expectation', 'night_expectation', 'night_suggestion', 'logistics_needs', 'arrival_departure', 'message']
const DRAFT_KEY = 'ilead27.draft'
const GROUP = 3
/* The packages offered on the Introduction step (package ids full / ocip / half, each with a -south price variant, and night).
   onlyWhenOpen: the choice is listed only while a round that sells it is open (OCIP: up to Round 2, Award Night: from Round 3 on). */
const PACKAGE_CHOICES: { base: string; name: string; onlyWhenOpen?: boolean }[] = [
  { base: 'full', name: 'Individual Package (Full Delegate)' },
  { base: 'ocip', name: 'OCIP Discount Package', onlyWhenOpen: true },
  { base: 'half', name: 'Half Delegate' },
  { base: 'night', name: 'Award Night', onlyWhenOpen: true },
]
/* Packages that have one price for every entity (no -south variant). */
const SINGLE_PRICE = ['night']
/* Every typed answer is kept in the draft on this device, ID number and medical notes included, so a reload or a later visit loses nothing. Files are never kept. */
const DRAFT_FIELDS = ['full_name', 'email', 'phone', 'date_of_birth', 'id_number', 'id_issue_date', 'medical', 'emergency_contact', 'social_link', 'gender', 'entity', 'nation', 'function', 'role', 'expected_role', 'tshirt_size', 'why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'food_preference', 'room_arrangement', 'night_expectation', 'night_suggestion', 'organizing_expectation', 'half_transport', 'logistics_needs', 'arrival_departure', 'message']
const SHARED_FIELDS = ['delegate', 'base', 'half', 'mode', 'vat_invoice', 'vat_information']
const PERSON_KEYS = ['gender', 'gender_other', 'social_link', 'entity', 'nation', 'function', 'role', 'expected_role', 'tshirt_size', 'why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'food_preference', 'room_arrangement', 'night_expectation', 'night_suggestion', 'organizing_expectation', 'half_transport', 'logistics_needs', 'arrival_departure', 'message']

const FIELD_STEP: Record<string, number> = {
  ack_english: 0, consent: 0,
  full_name: 1, email: 1, phone: 1, date_of_birth: 1, gender: 1, gender_other: 1, id_number: 1, id_issue_date: 1, social_link: 1, entity: 1, nation: 1, function: 1, role: 1, expected_role: 1, id_photos: 1, portrait: 1,
  why_attend: 3, contribution: 3, agenda_expectation: 3, tribe_expectation: 3, organizing_expectation: 4,
  food_preference: 4, medical: 4, room_arrangement: 4, emergency_contact: 4, night_expectation: 4, night_suggestion: 4, half_transport: 4, logistics_needs: 4, arrival_departure: 4, message: 4,
  package: 0, half: 2, vat_invoice: 2, vat_information: 2, members: 2, tshirt_size: PKG_STEP,
}
const LABELS: Record<string, string> = {
  full_name: 'Full name', email: 'Email', phone: 'Phone number', date_of_birth: 'Date of birth', gender: 'Gender', gender_other: 'Gender, in your own words', id_number: 'National ID number', id_issue_date: 'Date of issue of your National ID No.', vat_invoice: 'VAT invoice', vat_information: 'Invoice details',
  social_link: 'Facebook profile link', entity: 'LC / OE', nation: 'Nation', function: 'Function', role: 'Current role', expected_role: 'Expected role', tshirt_size: 'T-shirt size',
  why_attend: 'Why you attend', contribution: 'Your contribution', agenda_expectation: 'Agenda expectations', tribe_expectation: 'Tribe expectations', organizing_expectation: 'Organizing expectations',
  food_preference: 'Food preference', medical: 'Medical conditions', room_arrangement: 'Room arrangement', emergency_contact: 'Emergency contact', night_expectation: 'Night activities expectations', half_transport: 'Transport', logistics_needs: 'Logistical needs', arrival_departure: 'Arrival or departure',
  consent: 'Consent', ack_english: 'English acknowledgement', package: 'Package', half: 'Which half', id_photos: 'ID card photos', portrait: 'Portrait photo', members: 'Combo 3',
}
const REQUIRED: Record<number, string[]> = {
  1: ['full_name', 'email', 'phone', 'date_of_birth', 'gender', 'id_number', 'id_issue_date', 'social_link', 'function', 'role', 'expected_role'],
  3: ['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation'],
  4: ['food_preference', 'medical', 'room_arrangement', 'emergency_contact', 'night_expectation'],
}
/* Asked once for the whole Combo 3, so an error on them carries no member number. */
const ONE_PER_ORDER = ['package', 'half', 'vat_invoice', 'vat_information', 'members', ...GROUP_SHARED]
const REQUIRED_MSG = 'This field is required.'
const EMPTY_SHARED: F = { delegate: 'vn' }

const ERR_BY_CODE: Record<string, string> = {
  duplicate_email: 'This email is already registered. Use another email or contact the OC team.',
  closed: 'Registration is closed right now.',
  round_closed: 'This package is closed in this round. Choose another package.',
  registration_preview: 'Registration has not opened yet.',
}

const vnd = (n: number) => `${n.toLocaleString('en-US')} VND`
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
/* Error keys: the lead's are the plain field name, member n (n = 1 or 2) uses "p<n>.<field>". */
const ek = (k: string, person: number) => (person === 0 ? k : `p${person}.${k}`)
const splitKey = (key: string): { person: number; field: string } => {
  const m = /^p(\d)\.(.+)$/.exec(key)
  return m ? { person: Number(m[1]), field: m[2] } : { person: 0, field: key }
}
const kindOf = (person: number, side: IdSide | 'portrait') => `${side === 'portrait' ? 'portrait' : `id_${side}`}${person === 0 ? '' : `_${person + 1}`}`
const emptyPeople = (): F[] => [{}, {}, {}]

function loadDraft(): { sh: F; people: F[]; step: number; ack: boolean; consent: boolean; share: boolean } {
  const sh: F = { ...EMPTY_SHARED }
  const people = emptyPeople()
  let step = 0
  let ack = false
  let consent = false
  let share = false
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
    for (const k of SHARED_FIELDS) if (typeof d.sh?.[k] === 'string') sh[k] = d.sh[k]
    sh.delegate = 'vn'
    /* A saved choice that is no longer one of the packages is dropped; the person simply chooses again. */
    if (!PACKAGE_CHOICES.some((c) => c.base === sh.base)) sh.base = ''
    sh.mode = sh.base === 'group3' ? 'group' : ''
    for (let i = 0; i < GROUP; i++) for (const k of DRAFT_FIELDS) if (typeof d.people?.[i]?.[k] === 'string') people[i][k] = d.people[i][k]
    /* Resume where the person stopped, but never onto the Payment step: the order is always sent from Payment.
       Without a package, resume on the Introduction step, the only place where it is chosen. */
    if (sh.base && Number.isInteger(d.step) && d.step > 0) step = Math.min(d.step, PAY_STEP - 1)
    ack = d.ack === true
    consent = d.consent === true
    share = d.share === true
  } catch {
    /* an unreadable draft is ignored */
  }
  return { sh, people, step, ack, consent, share }
}
function loadSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    if (!s || typeof s.code !== 'string' || typeof s.pollToken !== 'string') return null
    const plan: PlanItem[] | undefined = Array.isArray(s.plan) ? s.plan.filter((x: PlanItem) => x && typeof x.kind === 'string' && !x.kind.startsWith('hr_approval')) : undefined
    return { code: s.code, pollToken: s.pollToken, plan, idg: !!s.idg, newbie: !!s.newbie, people: typeof s.people === 'number' ? s.people : 1, amount: typeof s.amount === 'number' ? s.amount : undefined, packageName: typeof s.packageName === 'string' ? s.packageName : undefined, early: !!s.early, ocip: !!s.ocip }
  } catch {
    return null
  }
}
const saveSession = (s: Session) => {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s))
  } catch {
    /* private mode: the page still works until it is reloaded */
  }
}

/* Two separate flows, one URL. The server decides the audience (config.region): visitors in Vietnam get the wizard below,
   everyone else the international delegate (IDG) form in RegisterIdg.tsx. There is no switch between them. */
const IDG_DRAFT_KEY = 'ilead27.idg.draft'

/* A stored order session or draft that belongs to the other audience is discarded before the form mounts. */
function dropOtherRegion(region: 'vn' | 'intl') {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    if (s && (region === 'vn') === !!s.idg) sessionStorage.removeItem(SESSION_KEY)
    if (region === 'vn') localStorage.removeItem(IDG_DRAFT_KEY)
    else localStorage.removeItem(DRAFT_KEY)
  } catch {
    /* storage blocked: nothing to discard */
  }
}

export function Register() {
  const r = useRegion()
  const region = r.status === 'ready' ? r.region : null
  const [cleaned, setCleaned] = useState<string | null>(null)
  useEffect(() => {
    if (region) {
      dropOtherRegion(region)
      setCleaned(region)
    }
  }, [region])
  if (r.status === 'error')
    return (
      <Scene tone="lake">
        <div className="register">
          <h1>Register</h1>
          <p className="field-err" role="alert">We could not load the registration page. Reload the page or try again later.</p>
        </div>
      </Scene>
    )
  if (!region || cleaned !== region)
    return (
      <Scene tone="lake">
        <div className="register">
          <h1>Register</h1>
          <p role="status">Loading</p>
        </div>
      </Scene>
    )
  return region === 'vn' ? <RegisterVn /> : <RegisterIdg />
}

function RegisterVn() {
  const [cfg, setCfg] = useState<Config | null>(null)
  const [cfgErr, setCfgErr] = useState(false)
  const [session, setSession] = useState<Session | null>(loadSession)
  const initial = useRef(loadDraft()).current
  const [sh, setSh] = useState<F>(initial.sh)
  const [ppl, setPpl] = useState<F[]>(initial.people)
  const [cur, setCur] = useState(0)
  const [ack, setAck] = useState(initial.ack)
  const [consent, setConsent] = useState(initial.consent)
  const [share, setShare] = useState(initial.share)
  const [idFiles, setIdFiles] = useState<IdFile[]>([])
  const [errors, setErrors] = useState<F>({})
  const [formError, setFormError] = useState('')
  const [quote, setQuote] = useState<Quote>({ state: 'idle', message: '' })
  /* 'form' = the wizard, 'submitting' = order being created / photos being uploaded, then the Registration received screen */
  const [phase, setPhase] = useState<'form' | 'submitting'>(() => (session?.plan?.some((p) => !p.done) ? 'submitting' : 'form'))
  const [step, setStep] = useState(session ? (session.plan?.some((p) => !p.done) ? PAY_STEP : DONE_STEP) : initial.step)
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
    loadRegionConfig()
      .then((c) => setCfg(c as unknown as Config))
      .catch(() => setCfgErr(true))
  }, [])

  /* Draft autosave: every answer, the step and the two ticks stay on this device. Files are never saved. */
  useEffect(() => {
    if (session) return
    const d: { sh: F; people: F[]; step: number; ack: boolean; consent: boolean; share: boolean } = { sh: {}, people: emptyPeople(), step: Math.min(step, PAY_STEP - 1), ack, consent, share }
    for (const k of SHARED_FIELDS) if (sh[k]) d.sh[k] = sh[k]
    ppl.forEach((p, i) => { for (const k of DRAFT_FIELDS) if (p[k]) d.people[i][k] = p[k] })
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    } catch {
      /* storage full or blocked: the draft is optional */
    }
  }, [sh, ppl, session, step, ack, consent, share])

  const clearErr = (key: string) =>
    setErrors((p) => {
      if (!p[key]) return p
      const n = { ...p }
      delete n[key]
      return n
    })
  const setShared = (k: string, v: string) => {
    setSh((p) => ({ ...p, [k]: v }))
    clearErr(k)
  }
  const fieldPerson = (k: string) => sh.mode === 'group' && GROUP_SHARED.includes(k) ? 0 : cur
  const value = (k: string) => ppl[fieldPerson(k)]?.[k] ?? ''
  const setValue = (k: string, v: string) => {
    setPpl((p) => p.map((x, i) => (i === fieldPerson(k) ? { ...x, [k]: v } : x)))
    clearErr(ek(k, fieldPerson(k)))
  }

  const idg = sh.delegate === 'idg'
  const group = !idg && sh.mode === 'group'
  const people = group ? GROUP : 1
  const regionOf = (entity: string) => !!cfg && cfg.form.southEntities.includes(entity)
  const south = !idg && regionOf(ppl[0].entity || '')
  const pkgId = idg ? 'idg' : group ? (south ? 'group3-south' : 'group3') : sh.base ? sh.base + (south && !SINGLE_PRICE.includes(sh.base) ? '-south' : '') : ''
  const pkg = cfg?.packages.find((p) => p.id === pkgId) ?? (sh.base && !group && !idg ? cfg?.packages.find((p) => p.id === sh.base) : undefined)
  /* The server decides what is open right now (site-config.js). The page only reads openPackages. */
  const openIds = new Set(cfg?.openPackages ?? [])
  const baseOpen = (base: string) => openIds.has(base) || openIds.has(`${base}-south`)
  /* A draft that holds a package which is closed now must not block the form: the choice is cleared and asked again. */
  const savedBase = sh.base
  useEffect(() => {
    if (cfg && savedBase && !idg && !baseOpen(savedBase)) setSh((p) => ({ ...p, base: '', mode: '' }))
  }, [cfg, savedBase])
  /* The package is chosen on the Introduction step only, so a form that has none goes back there. A submitted order keeps its step. */
  useEffect(() => {
    if (!session && phase === 'form' && !idg && !savedBase && step > 0) setStep(0)
  }, [session, phase, idg, savedBase, step])
  const idgPkg = cfg?.packages.find((p) => p.id === 'idg')
  /* Server price (POST /api/quote): the same pricing code as order creation. Asked on the Package and Payment steps. */
  const leadEntity = ppl[0].entity
  const m2Entity = ppl[1]?.entity || ''
  const m3Entity = ppl[2]?.entity || ''
  const half = sh.half || ''
  const needsHalf = !!pkg?.halfChoice
  /* The first half is the first entry of config.halves (the server's order). */
  const firstHalf = !!half && cfg?.halves[0]?.id === half
  /* What the chosen half includes (Domestic Delegation Fee Policy wording); nothing until a half is chosen. */
  const chosenHalf = HALVES.find((h) => h.id === half)
  const quoteReady = !!pkgId && !!cfg && !(needsHalf && !half)
  useEffect(() => {
    if (phase !== 'form' || (step !== PKG_STEP && step !== PAY_STEP)) return
    if (!quoteReady) {
      setQuote({ state: 'idle', message: '' })
      return
    }
    const my = ++quoteSeq.current
    setQuote((q) => ({ state: 'loading', message: '', data: q.data }))
    const registration: Record<string, unknown> = { form: 'v2', package: pkgId }
    if (!idg && leadEntity) registration.entity = leadEntity
    if (group) registration.members = [{ entity: m2Entity }, { entity: m3Entity }]
    if (needsHalf && half) registration.half = half
    apiJson<NonNullable<Quote['data']>>('POST', '/api/quote', { registration })
      .then((r) => {
        if (my === quoteSeq.current) setQuote({ state: 'ok', message: '', data: r })
      })
      .catch((e) => {
        if (my !== quoteSeq.current) return
        const code = e instanceof ApiError ? e.code : ''
        setQuote({ state: 'error', message: ERR_BY_CODE[code] || 'We could not get the price from the server. Try again in a moment.' })
      })
  }, [phase, step, quoteReady, pkgId, idg, group, half, needsHalf, leadEntity, m2Entity, m3Entity])

  useEffect(() => {
    heading.current?.focus()
  }, [step, phase])
  /* Anonymous drop-off count: which step the form reached. The preview page has no next step, so it is not counted. */
  const ready = Boolean(cfg) && cfg?.uiMode !== 'preview'
  useEffect(() => {
    if (ready && !session && phase === 'form') trackStep('vn', step)
  }, [ready, session, phase, step])

  /* Per-step validation (the server validates everything again). */
  /* Who is a newbie comes from the server rule (src/hr-approval.js). */
  const isNewbie = (i: number) => !!cfg?.form.hrApproval?.roles.includes(ppl[i]?.role ?? '')
  const check = (s: number): F => {
    const e: F = {}
    if (s === 0) {
      if (!ack) e.ack_english = 'Please confirm that you will fill in the form in English.'
      if (!consent) e.consent = 'You need to accept the consent notice to register.'
      if (!idg) {
        if (!sh.base) e.package = 'Choose a package.'
        else if (!baseOpen(sh.base)) e.package = 'This package is closed in this round. Choose another package.'
      }
    }
    if (PERSON_STEPS.includes(s)) {
      for (let i = 0; i < (group && s !== 1 ? 1 : people); i++) {
        const p = ppl[i]
        const put = (k: string, m: string) => { e[ek(k, i)] = m }
        for (const k of (group ? s === 1 ? [...REQUIRED[1], ...GROUP_PERSONAL] : REQUIRED[s].filter((k) => !GROUP_PERSONAL.includes(k)) : REQUIRED[s])) if (!(p[k] || '').trim()) put(k, REQUIRED_MSG)
        /* Half Delegate only: how the person travels on the leg the OC does not cover. */
        if (s === 4 && i === 0 && !idg && pkg?.halfChoice && !(p.half_transport || '').trim()) put('half_transport', REQUIRED_MSG)
        if (s === 1) {
          if (p.id_issue_date && p.id_issue_date > new Date().toISOString().slice(0, 10)) put('id_issue_date', 'The issue date cannot be in the future.')
          if (p.email && !isEmail(p.email.trim())) put('email', 'Enter a valid email address.')
          if (p.phone && !/^\+?[0-9 ().-]{7,20}$/.test(p.phone)) put('phone', 'Enter a valid phone number.')
          if (p.gender === 'Other' && !(p.gender_other || '').trim()) put('gender_other', 'Describe your gender in your own words.')
          if ((p.social_link || '').trim()) { const m = facebookLinkError(fixLink(p.social_link)); if (m) put('social_link', m) }
          if (idg ? !(p.nation || '').trim() : !p.entity) put(idg ? 'nation' : 'entity', REQUIRED_MSG)
          if (!idFiles.some((x) => x.person === i && x.side === 'front')) put('id_photos', idg ? 'Add a photo or scan of your passport photo page.' : 'Add a photo or scan of the front of your ID card.')
          else if (!idFiles.some((x) => x.person === i && x.side === 'back')) put('id_photos', idg ? 'Add a second photo or scan of your passport (any other page).' : 'Add a photo or scan of the back of your ID card.')

          if (!idg && !idFiles.some((x) => x.person === i && x.side === 'portrait')) put('portrait', 'Add a portrait photo for your namecard.')
        }
      }
      if (s === 1 && group) {
        const mails = ppl.slice(0, GROUP).map((p) => (p.email || '').trim().toLowerCase())
        const ids = ppl.slice(0, GROUP).map((p) => (p.id_number || '').replace(/\s+/g, '').toLowerCase())
        for (let i = 1; i < GROUP; i++) {
          if (mails[i] && mails.indexOf(mails[i]) < i) e[ek('email', i)] = 'Each member needs their own email address.'
          if (ids[i] && ids.indexOf(ids[i]) < i) e[ek('id_number', i)] = 'Each member needs their own ID number.'
        }
      }
    }
    if (s === PKG_STEP) {
      if (!idg && !['Yes', 'No'].includes(sh.vat_invoice || '')) e.vat_invoice = 'Choose Yes or No.'
      if (!idg && sh.vat_invoice === 'Yes' && !(sh.vat_information || '').trim()) e.vat_information = REQUIRED_MSG
      if (!pkg) e.package = 'Choose a package.'
      else {
        if (!idg && !openIds.has(pkg.id)) e.package = 'This package is closed in this round.'
        if (pkg.halfChoice && !sh.half) e.half = 'Choose which half you attend.'
        if (!idg && pkg.tshirt) for (let i = 0; i < people; i++) if (!ppl[i].tshirt_size) e[ek('tshirt_size', i)] = REQUIRED_MSG
      }
    }
    return e
  }

  const firstPersonWithErrors = (m: F) => {
    const ps = Object.keys(m).filter((k) => m[k]).map((k) => splitKey(k).person)
    return ps.length ? Math.min(...ps) : cur
  }
  const fail = (e: F, goStep?: number) => {
    /* flushSync: after an await the fields must be marked before showFirstError looks for the one to focus. */
    flushSync(() => {
      setErrors(e)
      setCur(firstPersonWithErrors(e))
      if (goStep !== undefined) setStep(goStep)
    })
    window.setTimeout(() => showFirstError(summary.current), 0)
  }
  const go = (s: number) => {
    setErrors({})
    setFormError('')
    setStep(s)
    if (group && (s === 3 || s === 4)) setCur(0)
    window.scrollTo(0, 0)
  }
  const stepOfKey = (key: string) => group && GROUP_PERSONAL.includes(splitKey(key).field) ? 1 : FIELD_STEP[splitKey(key).field] ?? PKG_STEP

  /* ---------- submit: create the order, then the ID photos, then the Registration received screen ---------- */
  const personReg = (p: F, forMember: boolean): Record<string, string> => {
    const r: Record<string, string> = { date_of_birth: p.date_of_birth || '', id_number: (p.id_number || '').trim(), id_issue_date: p.id_issue_date || '', medical: (p.medical || '').trim(), emergency_contact: (p.emergency_contact || '').trim() }
    for (const k of PERSON_KEYS) {
      if (k === 'entity' && idg) continue
      if (k === 'nation' && !idg) continue
      if (k === 'tshirt_size' && (idg || !pkg?.tshirt)) continue
      if (k === 'gender_other' && p.gender !== 'Other') continue
      if (k === 'half_transport' && (forMember || !pkg?.halfChoice)) continue
      if ((p[k] || '').trim()) r[k] = k === 'social_link' ? fixLink(p[k]) : p[k].trim()
    }
    if (forMember) {
      r.full_name = (p.full_name || '').trim()
      r.email = (p.email || '').trim()
      r.phone = (p.phone || '').trim()
    }
    return r
  }

  const planOf = (files: IdFile[]): PlanItem[] =>
    files.map((x, i) => ({ id: i + 1, kind: kindOf(x.person, x.side), label: `${x.side === 'portrait' ? 'Portrait photo' : x.side === 'front' ? (idg ? 'Passport photo page' : 'ID card, front') : idg ? 'Passport second page' : 'ID card, back'}${people > 1 ? `, member ${x.person + 1}` : ''}`, name: x.file.name, done: false }))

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
    const lead = ppl[0]
    const registration: Record<string, unknown> = { form: 'v2', package: pkg?.id, consent: true, ack_english: true, ...personReg(lead, false) }
    if (!idg) { registration.vat_invoice = sh.vat_invoice; if (sh.vat_invoice === 'Yes') registration.vat_information = (sh.vat_information || '').trim() }
    if (pkg?.halfChoice && sh.half) registration.half = sh.half
    if (group) registration.members = [1, 2].map((i) => personReg({ ...ppl[i], ...Object.fromEntries(GROUP_SHARED.map((k) => [k, lead[k] || ''])) }, true))
    return { customer: { name: (lead.full_name || '').trim(), email: (lead.email || '').trim(), phone: (lead.phone || '').trim() }, registration }
  }
  /* The server's field names (members.<n>.<field>, name) as this form's error keys. */
  const formKeys = (fields: Record<string, string>): F => {
    const m: F = {}
    for (const [k, v] of Object.entries(fields)) {
      const mm = /^members\.(\d)\.(.+)$/.exec(k)
      if (mm) m[ek(mm[2] === 'package' ? 'entity' : mm[2], group && GROUP_SHARED.includes(mm[2]) ? 0 : Number(mm[1]))] = v
      else m[k === 'name' ? 'full_name' : k] = v
    }
    return m
  }

  const submit = async () => {
    if (submitting.current || !cfg || !pkg) return
    for (const s of [0, 1, 2, 3, 4]) {
      const e = check(s)
      if (Object.keys(e).length) {
        fail(e, s)
        return
      }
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
      trackStep('vn', STEPS.length)
      resetSteps('vn')
      const files = idFiles
      const plan = planOf(files)
      const s: Session = { code: r.order.code, pollToken: r.pollToken, plan, idg, people, amount: r.order.amount, packageName: pkg.name, newbie: ppl.slice(0, people).some((_, i) => isNewbie(i)), early: pkg.base === 'early', ocip: pkg.base === 'ocip' }
      sessionRef.current = s
      saveSession(s)
      localStorage.removeItem(DRAFT_KEY)
      setSession(s)
      const queued: PendingFile[] = plan.map((p, i): PendingFile => ({ ...p, file: files[i].file, type: files[i].type, state: 'waiting', progress: 0 }))
      setUp(queued)
      setIdFiles([])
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
    const dup = e.status === 409 ? ERR_BY_CODE[e.code] : ''
    const m = formKeys(Object.fromEntries(Object.entries(e.fields ?? {}).map(([k, v]) => [k, dup || v])))
    if (e.status === 429) return setFormError('Too many requests from your connection. Wait a few minutes and try again.')
    if (e.status === 0) return setFormError(e.message)
    if ((e.status === 400 || e.status === 409) && Object.keys(m).length) return fail(m, Math.min(...Object.keys(m).map(stepOfKey)))
    const msg = ERR_BY_CODE[e.code] || e.message
    if (e.status === 409 || e.status === 400) {
      const key = e.code === 'duplicate_email' ? 'email' : e.code === 'group_invalid' ? 'members' : e.code === 'round_closed' ? 'package' : ''
      if (key) return fail({ [key]: msg }, FIELD_STEP[key] ?? PKG_STEP)
    }
    setFormError(msg)
  }

  /* ID photos are sent one after another once the order exists (uploads need the order token). The confirmation shows only when all are done. */
  const sendOne = async (s: Session, item: PendingFile): Promise<boolean> => {
    if (!item.file || !item.type) return false
    patchUpload(item.id, { state: 'sending', progress: 0, error: undefined })
    try {
      await apiUpload(`/api/registrations/${encodeURIComponent(s.code)}/files/${item.kind}`, item.file, item.type, { 'X-Order-Token': s.pollToken, 'X-File-Name': encodeURIComponent(item.file.name.slice(0, 200)) }, (p) => patchUpload(item.id, { progress: p }))
      patchUpload(item.id, { state: 'done', progress: 1 })
      return true
    } catch (e) {
      patchUpload(item.id, { state: 'error', error: uploadMessage(e) })
      return false
    }
  }
  const finishIfDone = () => {
    if (uploadsRef.current.every((x) => x.state === 'done')) {
      setPhase('form')
      go(DONE_STEP)
    }
  }
  const runQueue = async (s: Session) => {
    for (const it of uploadsRef.current.slice()) {
      if (it.state === 'done') continue
      await sendOne(s, it)
    }
    finishIfDone()
  }
  /* Retry one file, or choose a file again after a refresh. Finishes the step when it was the last one missing. */
  const retryFile = async (id: number, picked?: { file: File; type: string }) => {
    const s = sessionRef.current
    if (!s) return
    if (picked) patchUpload(id, { file: picked.file, type: picked.type, name: picked.file.name })
    const it = uploadsRef.current.find((x) => x.id === id)
    if (!it) return
    if (await sendOne(s, it)) finishIfDone()
  }
  const pickAgain = async (id: number, file: File | undefined) => {
    if (!file) return
    const type = await sniffType(file)
    if (!type) return patchUpload(id, { state: 'error', error: 'This file does not look like a JPG, PNG or PDF. Choose another file.' })
    if (cfg && file.size > cfg.uploads.idPhoto.maxBytes) return patchUpload(id, { state: 'error', error: `This file is larger than ${Math.round(cfg.uploads.idPhoto.maxBytes / 1048576)} MB.` })
    void retryFile(id, { file, type })
  }

  const forget = () => {
    sessionStorage.removeItem(SESSION_KEY)
    sessionRef.current = null
    uploadsRef.current = []
    setSession(null)
    setUploads([])
    setIdFiles([])
    setSh({ ...EMPTY_SHARED })
    setPpl(emptyPeople())
    setCur(0)
    setAck(false)
    setConsent(false)
    setShare(false)
    setPhase('form')
    setQuote({ state: 'idle', message: '' })
    go(0)
  }
  const addId = async (side: IdSide | 'portrait', list: FileList | null) => {
    if (!list || !list[0] || !cfg) return
    const file = list[0]
    const portrait = side === 'portrait'
    const limit = portrait ? cfg.uploads.portrait?.maxBytes ?? cfg.uploads.idPhoto.maxBytes : cfg.uploads.idPhoto.maxBytes
    const key = ek(portrait ? 'portrait' : 'id_photos', cur)
    const bad = (m: string) => setErrors((p) => ({ ...p, [key]: m }))
    if (file.size > limit) return bad(`${file.name} is larger than ${Math.round(limit / 1048576)} MB.`)
    const type = await sniffType(file)
    if (!type || (portrait && type === 'application/pdf')) return bad(portrait ? `${file.name} is not a JPG or PNG file.` : `${file.name} is not a JPG, PNG or PDF file.`)
    const who = cur
    setIdFiles((p) => [...p.filter((x) => !(x.person === who && x.side === side)), { person: who, side, file, type }])
    clearErr(key)
  }

  /* The round the page talks about while nothing is on sale: the next one that has not started (by its effective dates), else Round 1. */
  const round1 = cfg?.rounds.find((r) => r.state === 'upcoming' && r.id !== 'idg') ?? cfg?.rounds.find((r) => r.id === 'round1')
  const beforeRound1 = !!cfg && !!round1 && Date.parse(cfg.rulesTime) < Date.parse(`${round1.from}T00:00:00+07:00`)
  /* Preview: the first page only, shown even before round 1 opens. Delegates cannot advance to any later step. */
  const preview = cfg?.uiMode === 'preview' && !session
  const opensOn = round1 ? new Date(`${round1.from}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '18 December 2026'

  /* Personal Information also asks the server, so wrong details are shown here and not at Register. */
  const continuePersonal = async () => {
    const local = check(1)
    setChecking(true)
    const found = pkg ? formKeys(await preCheckPersonal(orderBody())) : {}
    const err = { ...found, ...local }
    setChecking(false)
    if (Object.keys(err).length) return fail(err)
    go(2)
  }

  const onContinue = (e: FormEvent) => {
    e.preventDefault()
    if (preview || checking || phase === 'submitting') return
    if (step === PAY_STEP) return void submit()
    if (step === 1) return void continuePersonal()
    const err = check(step)
    if (Object.keys(err).length) return fail(err)
    go(step + 1)
  }

  const errList = Object.entries(errors).filter(([, v]) => v)
  const max = cfg?.form.maxTextLength ?? 2000

  /* ----- small field helpers ----- */
  const err = (k: string) => errors[ek(k, cur)]
  const ctl = (k: string) => ({ id: `f-${ek(k, cur)}`, 'aria-invalid': err(k) ? true : undefined, 'aria-describedby': err(k) ? `e-${ek(k, cur)}` : undefined })
  const errMsg = (k: string) => (err(k) ? <span className="field-err" id={`e-${ek(k, cur)}`}>{err(k)}</span> : null)
  const Req = () => <span aria-hidden="true"> *</span>
  const text = ({ k, label, type = 'text', auto, hint, optional, full }: { k: string; label: string; type?: string; auto?: string; hint?: string; optional?: boolean; full?: boolean }) => (
    <label className={full ? 'full' : undefined}>
      <span>{label}{optional ? ' (optional)' : <Req />}</span>
      {type === 'date'
        ? <DatePicker id={`f-${ek(k, cur)}`} label={label} value={value(k)} onChange={(v) => setValue(k, v)} max={['date_of_birth', 'id_issue_date'].includes(k) ? new Date().toISOString().slice(0, 10) : undefined} invalid={!!err(k)} describedBy={err(k) ? `e-${ek(k, cur)}` : undefined} />
        : <input {...ctl(k)} type={type} required={!optional} autoComplete={group && cur > 0 ? 'off' : auto} value={value(k)} onChange={(e) => setValue(k, e.target.value)} />}
      {hint && <span className="hint">{hint}</span>}
      {errMsg(k)}
    </label>
  )
  const pick = ({ k, label, options, optional }: { k: string; label: string; options: string[]; optional?: boolean }) => (
    <label>
      <span>{label}{optional ? ' (optional)' : <Req />}</span>
      <select {...ctl(k)} required={!optional} value={value(k)} onChange={(e) => setValue(k, e.target.value)}>
        <option value="" disabled>Choose</option>
        {/* Shown under its full name; the stored answer stays "ER" (transfer content, sheets, older registrations). */}
        {options.map((o) => <option key={o} value={o}>{o === 'ER' ? 'ER/BD/Brand/Marketing' : o}</option>)}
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
  /* Personal information is collected for each group member. */
  const members = group && step === 1 ? (
    <div className="members full" role="group" aria-label="Group members">
      <p className="hint">Answer these questions for each member. Everyone needs their own email and ID number.</p>
      <div className="member-tabs">
        {Array.from({ length: GROUP }, (_, i) => (
          <button key={i} type="button" className={`member-tab${i === cur ? ' on' : ''}`} aria-pressed={i === cur} onClick={() => setCur(i)}>
            Member {i + 1}
          </button>
        ))}
      </div>
    </div>
  ) : null


  /* ----- steps ----- */
  const activeStep = preview ? 0 : step
  let body: ReactNode = null
  if (activeStep === 0)
    body = (
      <div className="form intro-step">
        <div className="full intro-letter">
          <p>Warmest greetings from the Conference Organizing Committee of ILEAD 2027!</p>
          <p>
            ILEAD 2027 is the annual national conference of AIESEC in Vietnam, bringing together members and delegates across Vietnam and abroad to connect, learn, and grow together. As one of the most anticipated conferences of the term, ILEAD serves as a platform for leadership development, shared reflection, and meaningful collaboration, empowering delegates to prepare for the exciting journey ahead.
          </p>
          <p>
            We are truly delighted to welcome you to ILEAD 2027 in Ninh Binh. We sincerely hope this conference will be a memorable experience filled with inspiration, friendships, and impactful moments. Thank you for your interest, and we look forward to meeting you soon!
          </p>
          <p className="intro-signoff">
            <em>With warm regards, Conference Organizing Committee of ILEAD 2027</em>
          </p>
        </div>
        {preview && (
          <div className="full intro-section" role="status">
            <p className="intro-subhead">{beforeRound1 ? `The next round opens on ${opensOn}` : 'Registration is currently closed'}</p>
            <p className="intro-prose">
              {beforeRound1 ? `Registration is not open yet. Please prepare the documents below and come back on ${opensOn} to complete your registration.` : 'Please prepare the documents below and check back for registration updates.'}
            </p>
          </div>
        )}
        <PrepareNotice idg={false} templateUrl={cfg?.form.hrApproval?.templateUrl ?? ''} />
        <div className="full intro-section">
          <p className="intro-prose">
            <strong>Language:</strong> Please fill in this form in English. Skipping questions or writing in another language may require resubmission.
          </p>
          <p className="intro-prose">
            <strong>Payment:</strong> You do not pay on this website. The OC team reviews your form first; if it passes, we e-mail you a personal QR code for your exact registration.
          </p>
          {!idg && cfg?.bookletUrls?.vn && (
            <p className="intro-prose">
              <strong>Delegate booklet:</strong> Read the{' '}
              <a className="intro-link" href={cfg.bookletUrls.vn} target="_blank" rel="noreferrer noopener">
                ILEAD 2027 delegate booklet
              </a>{' '}
              before you apply.
            </p>
          )}
        </div>
        {!idg && (
          <div className="full intro-section">
            <p className="intro-subhead">Tips for your application</p>
            <p className="intro-prose">To help you prepare a stronger application, here are a few tips to consider:</p>
            <p className="intro-prose">
              <strong>Explain your motivation in detail:</strong> Explain why you want to join ILEAD 2027 and how it relates to your personal interests and goals, rather than relying on generic statements.
            </p>
            <p className="intro-prose">
              <strong>Set specific expectations:</strong> Clearly state what you hope to gain from ILEAD 2027 and what you wish to achieve through this experience.
            </p>
            <p className="intro-prose">
              <strong>Be authentic:</strong> Support your answers with relevant personal experiences and make sure your answers genuinely reflect your own thoughts.
            </p>
          </div>
        )}
        {!preview && !idg && (
          <fieldset className="full intro-section delegate">
            <legend>Package<Req /></legend>
            {PACKAGE_CHOICES.filter((c) => !c.onlyWhenOpen || (!!cfg && baseOpen(c.base))).map((c) => {
              const open = !cfg || baseOpen(c.base)
              return (
                <label key={c.base} className="check-row">
                  <input type="radio" name="package" checked={sh.base === c.base} disabled={!open} onChange={() => { setSh((p) => ({ ...p, base: c.base, mode: c.base === 'group3' ? 'group' : '', half: '' })); clearErr('package'); setCur(0) }} />
                  <span>
                    {c.name}
                    {!open && <span className="hint block">Not open in the current round.</span>}
                  </span>
                </label>
              )
            })}
            {errMsg('package')}
          </fieldset>
        )}
        {!preview && (
          <div className="full intro-section intro-consents">
            <div className="consent-item">
              <label className="check-row">
                <input {...ctl('ack_english')} type="checkbox" checked={ack} onChange={(e) => { setAck(e.target.checked); clearErr('ack_english') }} />
                <span>I will fill in this form in English.<Req /></span>
              </label>
              {errMsg('ack_english')}
            </div>
            <div className="consent-item">
              <label className="check-row">
                <input {...ctl('consent')} type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); clearErr('consent') }} />
                <span>{group ? 'I agree, for myself and on behalf of the two other members, that AIESEC in Vietnam collects and uses the information and files in this form, including our ID and health details, to process our registration and run ILEAD, and that event photos and videos may be used to promote ILEAD and future AIESEC events.' : 'I agree that AIESEC in Vietnam collects and uses the information and files in this form, including my ID and health details, to process my registration and run ILEAD, and that event photos and videos may be used to promote ILEAD and future AIESEC events.'}<Req /></span>
              </label>
              {errMsg('consent')}
            </div>
            <ShareJourney checked={share} onChange={setShare} />
          </div>
        )}
      </div>
    )
  if (!preview && activeStep === 1 && cfg) {
    const mine = (side: IdSide | 'portrait') => idFiles.find((x) => x.person === cur && x.side === side)
    const sideLabel = (side: IdSide) => (idg ? (side === 'front' ? 'Photo page' : 'Second page') : side === 'front' ? 'ID card, front' : 'ID card, back')
    body = (
      <div className="form">
        {members}
        {text({ k: 'full_name', label: 'Full name', auto: 'name', full: true })}
        {text({ k: 'email', label: 'Email', type: 'email', auto: 'email' })}
        <div className="field">
          <label htmlFor={`f-${ek('phone', cur)}`}><span>Phone number<Req /></span></label>
          <PhoneInput key={cur} id={`f-${ek('phone', cur)}`} autoComplete={group && cur > 0 ? 'off' : 'tel'} value={value('phone')} defaultDial="+84" onChange={(x) => setValue('phone', x)} invalid={!!err('phone')} describedBy={err('phone') ? `e-${ek('phone', cur)}` : undefined} />
          {errMsg('phone')}
        </div>
        {text({ k: 'date_of_birth', label: 'Date of birth', type: 'date', auto: 'bday' })}
        {pick({ k: 'gender', label: 'Gender', options: cfg.form.genders })}
        {value('gender') === 'Other' && text({ k: 'gender_other', label: 'Gender, in your own words' })}
        {text({ k: 'id_number', label: idg ? 'Passport number' : 'National ID number' })}
        {!idg && text({ k: 'id_issue_date', label: 'Date of issue of your National ID No.', type: 'date' })}
        {text({ k: 'social_link', label: 'Facebook profile link', type: 'url', hint: FACEBOOK_HINT })}
        {idg ? text({ k: 'nation', label: 'Nation' }) : pick({ k: 'entity', label: 'LC / OE', options: cfg.form.entities })}
        {pick({ k: 'function', label: 'Function', options: cfg.form.functions })}
        {pick({ k: 'role', label: 'Current role', options: cfg.form.roles })}
        {pick({ k: 'expected_role', label: `Expected role, ${cfg.form.expectedTerm}`, options: cfg.form.expectedRoles })}
        {group && <>
        {text({ k: 'food_preference', label: 'Food preference', hint: 'If you are allergic to certain foods, what kind of food you prefer to eat, how much for each meal, or any kinds of food you particularly do not like (too spicy, vegetarian, etc.), let us know!', full: true })}
        {text({ k: 'medical', label: 'Medical conditions', hint: 'Please let us know if you have any health problems that we should take notice of! If you don\'t have any medical problems, please type "N/A". Shared only with the OC.', full: true })}
        {pick({ k: 'room_arrangement', label: 'Room arrangement', options: cfg.form.rooms })}
        {text({ k: 'emergency_contact', label: 'Emergency contact', hint: 'Name - phone - relationship' })}
        </>}
        <div className="full">
          <p className="label-like">{idg ? 'Passport photos' : 'ID card photos'}<Req /></p>
          <p className="hint">{idg ? 'The photo page and one more page' : 'Front and back'}, JPG, PNG or PDF, up to {Math.round(cfg.uploads.idPhoto.maxBytes / 1048576)} MB each. They are uploaded after you submit and are visible only to the OC.</p>
          <div className="upload-grid">
            {(['front', 'back'] as const).map((side) => (
              <label key={`${cur}-${side}`}>
                <span>{sideLabel(side)}{group ? `, member ${cur + 1}` : ''}</span>
                {/* The native control is invisible on top of this row: it always says "No file chosen" because it is reset after each pick, so the row shows the real state instead. */}
                <span className={`file-pick${mine(side) ? ' has-file' : ''}`}>
                  <input id={side === 'front' ? `f-${ek('id_photos', cur)}` : undefined} type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={(e) => { void addId(side, e.target.files); e.target.value = '' }} aria-describedby={err('id_photos') ? `e-${ek('id_photos', cur)}` : undefined} aria-invalid={err('id_photos') ? true : undefined} />
                  <span className="file-btn" aria-hidden="true">{mine(side) ? 'Replace' : 'Choose file'}</span>
                  <span className="file-name">{mine(side) ? mine(side)?.file.name : 'No file chosen yet'}</span>
                </span>

              </label>
            ))}
          </div>
          {errMsg('id_photos')}
        </div>
        {!idg && (
          <div className="full">
            <p className="label-like">Portrait photo<Req /></p>
            <p className="hint">A clear photo of your face for your namecard, JPG or PNG, up to {Math.round((cfg.uploads.portrait?.maxBytes ?? cfg.uploads.idPhoto.maxBytes) / 1048576)} MB. It is uploaded after you submit and is visible only to the OC.</p>
            <label key={`${cur}-portrait`}>
              <span>Portrait photo{group ? `, member ${cur + 1}` : ''}</span>
              <span className={`file-pick${mine('portrait') ? ' has-file' : ''}`}>
                <input id={`f-${ek('portrait', cur)}`} type="file" accept=".jpg,.jpeg,.png" onChange={(e) => { void addId('portrait', e.target.files); e.target.value = '' }} aria-describedby={err('portrait') ? `e-${ek('portrait', cur)}` : undefined} aria-invalid={err('portrait') ? true : undefined} />
                <span className="file-btn" aria-hidden="true">{mine('portrait') ? 'Replace' : 'Choose file'}</span>
                <span className="file-name">{mine('portrait') ? mine('portrait')?.file.name : 'No file chosen yet'}</span>
              </span>
            </label>
            {errMsg('portrait')}
          </div>
        )}
        {isNewbie(cur) && <HrLetterReminder templateUrl={cfg.form.hrApproval?.templateUrl} />}
      </div>
    )
  }
  if (!preview && activeStep === 3)
    body = (
      <div className="form">
        {long({ k: 'why_attend', label: 'Why do you want to attend ILEAD 2027?' })}
        {long({ k: 'contribution', label: 'How do you think ILEAD 2027 can contribute to your success in the next 6 months and/or your future plan?' })}
        {long({ k: 'agenda_expectation', label: 'What are your current expectations towards ILEAD 2027 agenda?', hint: 'In terms of sessions you want to hear, mood, flow, activities during sessions,...' })}
        {long({ k: 'tribe_expectation', label: 'What are your expectations for tribe activities at ILEAD 2027?', hint: 'A tribe is a group of delegates from different entities formed into a team, with cross-entity and networking goals. There are tribe activities and challenges you can do together during the conference.' })}
      </div>
    )
  if (!preview && activeStep === 4 && cfg)
    body = (
      <div className="form">
        {long({ k: 'organizing_expectation', label: 'What are your current expectations towards ILEAD 2027 organizing?', hint: 'In terms of venue, transportation, delegation process, agenda, organizing, content, welcome mood, especially your expectation about OC service when you join ILEAD 2027 with us!', optional: true })}
        {!group && <>
        {text({ k: 'food_preference', label: 'Food preference', hint: 'If you are allergic to certain foods, what kind of food you prefer to eat, how much for each meal, or any kinds of food you particularly do not like (too spicy, vegetarian, etc.), let us know!', full: true })}
        {text({ k: 'medical', label: 'Medical conditions', hint: 'Please let us know if you have any health problems that we should take notice of! If you don\'t have any medical problems, please type "N/A". Shared only with the OC.', full: true })}
        {pick({ k: 'room_arrangement', label: 'Room arrangement', options: cfg.form.rooms })}
        {text({ k: 'emergency_contact', label: 'Emergency contact', hint: 'Name - phone - relationship' })}
        </>}
        {long({ k: 'night_expectation', label: 'What do you expect from the night activities?' })}
        {long({ k: 'night_suggestion', label: 'Any suggestion for the night activities?', optional: true })}
        {!group && pkg?.halfChoice && sh.half && (firstHalf
          ? long({ k: 'half_transport', label: 'How do you plan to arrange your transportation from the venue back to Hanoi on Day 3?', hint: 'Please note that your delegate fee already includes transportation from Hanoi to the venue on Day 1. Transportation from the venue back to Hanoi is not covered by the OC.' })
          : long({ k: 'half_transport', label: 'How do you plan to arrange your transportation from Hanoi to the venue on Day 3?', hint: 'Please note that your delegate fee already includes transportation from the venue back to Hanoi on Day 5. Transportation from Hanoi to the venue is not covered by the OC.' }))}
        {long({ k: 'logistics_needs', label: 'Do you have any specific logistical needs or arrangements that OC team should know about?', optional: true })}
        {long({ k: 'arrival_departure', label: 'Do you have any specific arrival or departure arrangements that may fall outside the OC\'s scheduled transportation plan?', hint: '(If yes, please specify your expected arrival/departure time and transportation arrangements so that we can take them into consideration.)', optional: true })}
        {long({ k: 'message', label: 'Message to the OC', optional: true })}
      </div>
    )
  if (!preview && activeStep === PKG_STEP && cfg)
    body = (
      <div className="form">
        {idg ? (
          <div className="full">
            <p><strong>{idgPkg?.name ?? 'International delegate'}</strong>: {idgPkg ? vnd(idgPkg.price) : ''}. {idgPkg?.note}</p>
          </div>
        ) : (
          <div className="full">
            {group && quote.data?.memberAmounts && new Set(quote.data.memberAmounts).size > 1 ? (
              <>
                <p><strong>{pkg?.name ?? 'Combo 3'}</strong></p>
                <p className="hint block">
                  {quote.data.memberAmounts.map((amt, i) => `Member ${i + 1}${ppl[i]?.full_name?.trim() ? ` (${ppl[i].full_name.trim()})` : ''}: ${vnd(amt)}`).join(' · ')}
                </p>
              </>
            ) : (
              <p><strong>{pkg?.name ?? PACKAGE_CHOICES.find((c) => c.base === sh.base)?.name ?? 'Package'}</strong>{pkg ? `, ${vnd(pkg.price)}${group ? ' per person' : ''}` : ''}</p>
            )}
            {group && <p className="hint block">Each member pays their own share based on their LC / OE region.</p>}
            {pkg?.note && <p className="hint block">{pkg.note}</p>}
            {pkg?.halfChoice && chosenHalf && (
              <div className="hint block">
                <p><strong>{chosenHalf.name}: included</strong></p>
                <ul>{chosenHalf.included.map((t) => <li key={t}>{t}</li>)}</ul>
                <p><strong>Not included</strong></p>
                <ul>{chosenHalf.notIncluded.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
            {sh.base === 'ocip' && <p className="hint block">The OC will check OCIP status during form review.</p>}
            {!ppl[0].entity && <p className="hint">Choose the LC / OE{group ? ' of each member' : ''} on the Personal Information step so we can show the price for your region.</p>}
            <p className="hint">To change the package, go <button type="button" className="link-btn" onClick={() => go(0)}>back to the Introduction step</button>.</p>
            {errMsg('package')}
          </div>
        )}
        {!idg && <label className="full"><span>Do you want to receive VAT Invoice for your Delegate Fee?<Req /></span><select id="f-vat_invoice" required value={sh.vat_invoice || ''} onChange={(e) => setShared('vat_invoice', e.target.value)} aria-invalid={!!errors.vat_invoice}><option value="">Choose</option><option>Yes</option><option>No</option></select>{errors.vat_invoice && <span className="field-err">{errors.vat_invoice}</span>}</label>}
        {!idg && sh.vat_invoice === 'Yes' && <label className="full"><span>Invoice details (name, address, e-mail)<Req /></span><textarea id="f-vat_information" required value={sh.vat_information || ''} onChange={(e) => setShared('vat_information', e.target.value)} aria-invalid={!!errors.vat_information} />{errors.vat_information && <span className="field-err">{errors.vat_information}</span>}</label>}
        {pkg?.halfChoice && (
          <label className="full">
            <span>Which half?<Req /></span>
            <select id="f-half" aria-invalid={errors.half ? true : undefined} value={sh.half || ''} onChange={(e) => setShared('half', e.target.value)}>
              <option value="" disabled>Choose</option>
              {cfg.halves.map((h) => <option key={h.id} value={h.id}>{h.name}: {h.dates}</option>)}
            </select>
            {errors.half && <span className="field-err" id="e-half">{errors.half}</span>}
          </label>
        )}
        {!idg && pkg?.tshirt && (
          <>
            {Array.from({ length: people }, (_, i) => {
              const key = ek('tshirt_size', i)
              return (
                <label key={key} className={group ? 'full' : undefined}>
                  <span>T-shirt size{group ? `, member ${i + 1}${ppl[i].full_name?.trim() ? ` (${ppl[i].full_name.trim()})` : ''}` : ''}<Req /></span>
                  <select id={`f-${key}`} required aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `e-${key}` : undefined} value={ppl[i].tshirt_size || ''}
                    onChange={(e) => { const size = e.target.value; setPpl((p) => p.map((x, j) => (j === i ? { ...x, tshirt_size: size } : x))); clearErr(key) }}>
                    <option value="" disabled>Choose</option>
                    {cfg.form.tshirtSizes.map((o) => <option key={o}>{o}</option>)}
                  </select>
                  <span className="hint">Choose the size you normally wear.</span>
                  {errors[key] && <span className="field-err" id={`e-${key}`}>{errors[key]}</span>}
                </label>
              )
            })}
            <SizeChart />
          </>
        )}
      </div>
    )
  if (!preview && activeStep === PAY_STEP && cfg && phase === 'form')
    body = (
      <div>
        <PaymentStep idg={false} quote={quote.data ? { base: quote.data.basePerPerson, discount: quote.data.discountPerPerson, amount: quote.data.amount, people: quote.data.people, memberAmounts: quote.data.memberAmounts, memberNames: group ? ppl.slice(0, GROUP).map((p, i) => p.full_name?.trim() || `Member ${i + 1}`) : undefined } : null} packageName={pkg?.name ?? ''} eligibility={pkg?.base === 'ocip' ? 'OCIP' : pkg?.base === 'early' ? 'Early Bird' : undefined} vn={cfg.payment} newbie={ppl.slice(0, people).some((_, i) => isNewbie(i))} people={people} templateUrl={cfg.form.hrApproval?.templateUrl} />
        {quote.state === 'error' && <p className="field-err" role="alert">{quote.message}</p>}
        {formError && <p className="field-err" role="alert">{formError}</p>}
      </div>
    )
  if (phase === 'submitting')
    body = <Submitting code={session?.code ?? null} creating={creating} files={uploads} error="" onRetry={(id) => void retryFile(id)} onPick={(id, f) => void pickAgain(id, f)} />
  if (step === DONE_STEP && session && phase === 'form') body = <Received session={session} vn={cfg?.payment} templateUrl={cfg?.form.hrApproval?.templateUrl} onForget={forget} />

  const showNav = activeStep < DONE_STEP && phase === 'form'
  /* No Vietnam package is open right now: no form. A saved session of a submitted order still gets its uploads and confirmation. */
  if (cfg && cfg.openPackages.length === 0 && !session && !preview)
    return (
      <Scene tone="lake" art={<RegisterArt />}>
        <div className="register">
          <h1>Register</h1>
          <p className="notice" role="status">{beforeRound1 ? `Registration is closed for now. ${round1!.name} is open from ${round1!.label} (Vietnam time).` : 'Registration is closed.'}</p>
        </div>
      </Scene>
    )

  return (
    <Scene tone="lake" art={<RegisterArt />}>
      <div className="register">
        <h1>Register</h1>
        {!preview && (
          <ol className="steps">
            {STEPS.map((name, i) => (
              <li key={name} data-n={i + 1} className={i <= step ? 'on' : ''} aria-current={i === Math.min(step, PAY_STEP) ? 'step' : undefined}>
                {i + 1}. {name}
              </li>
            ))}
          </ol>
        )}
        {cfgErr && !session && <p className="field-err" role="alert">We could not load the registration options. Reload the page or try again later.</p>}
        {!cfg && !cfgErr && !session && <p role="status">Loading</p>}
        {cfg && !cfg.registrationOpen && !session && !preview && <p className="notice" role="status">Registration is closed right now.</p>}
        {(cfg && (cfg.registrationOpen || preview)) || session ? (
          <form className="card" onSubmit={onContinue} noValidate>
            <h2 tabIndex={-1} ref={heading} className="step-title">{phase === 'submitting' ? 'Submitting' : step === DONE_STEP ? 'Registration received' : STEPS[step]}</h2>
            {errList.length > 0 && phase === 'form' && (
              <div className="error-summary" role="alert" tabIndex={-1} ref={summary}>
                <p><strong>Please fix {errList.length === 1 ? 'this' : 'these'} before you continue.</strong></p>
                <ul>
                  {errList.map(([k, v]) => {
                    const { person, field } = splitKey(k)
                    const target = `f-${k}`
                    return (
                      <li key={k}>
                        <a href={`#${target}`} onClick={(e) => { e.preventDefault(); setCur(person); if (!document.getElementById(target)) setStep(stepOfKey(k)); window.setTimeout(() => document.getElementById(target)?.focus(), 0) }}>
                          {group && !ONE_PER_ORDER.includes(field) ? `Member ${person + 1}, ` : ''}{LABELS[field] ? `${LABELS[field]}: ` : ''}{v}
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {body}
            {showNav && !preview && (
              <div className="form-nav">
                <button type="button" className="link-btn" onClick={() => go(step - 1)} hidden={step === 0} disabled={checking}>Back</button>
                <span />
                <button type="submit" className="btn-primary" disabled={!cfg || checking}>
                  {checking ? 'Checking' : step === PAY_STEP ? 'Register' : 'Continue'}
                </button>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </Scene>
  )
}
