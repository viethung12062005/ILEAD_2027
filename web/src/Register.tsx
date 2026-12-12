import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, apiJson, apiUpload } from './api'
import { loadRegionConfig, useRegion } from './region'
import { PaymentStep, Received, SESSION_KEY, Submitting, sniffType, uploadMessage, type PendingFile, type PlanItem, type Session, type VnPayment } from './RegisterPayment'
import { Scene } from './ui'
import { RegisterIdg } from './RegisterIdg'
import { expectedIdName, idNameOk } from './fileName'

/* Public Register page. Options, packages and rounds come from GET /api/registration/config. Every price shown is the server's:
   POST /api/quote on the Package and Review steps, and the order response after Register. The client never computes a price.
   A group of 3 (Vietnam only) is one wizard and one order: three people fill in the About you, Answers and Stay steps one after another.
   Payment is information only: the OC reviews the form, then e-mails a QR code for the exact order. The page never shows a QR, a bank account or an upload for proof. */

type Pkg = { id: string; base: string; name: string; region: string; price: number; currency: string; note: string; needsVoucher: boolean; halfChoice: boolean; groupSize: number; standalone: boolean; delegateType: string; tshirt: boolean }
type Config = {
  form: { functions: string[]; roles: string[]; expectedRoles: string[]; expectedTerm: string; genders: string[]; rooms: string[]; tshirtSizes: string[]; entities: string[]; southEntities: string[]; maxTextLength: number }
  packages: Pkg[]
  halves: { id: string; name: string; dates: string }[]
  openPackages: string[]
  payment?: VnPayment
  uploads: { idPhoto: { maxFiles: number; maxBytes: number } }
  registrationOpen: boolean
  rounds: { id: string; name: string; label: string; open: boolean; packages: string[] }[]
  bookletUrls?: { vn?: string; idg?: string }
}
type Voucher = { state: 'idle' | 'checking' | 'ok' | 'bad'; code: string; message: string }
type Quote = {
  state: 'idle' | 'loading' | 'ok' | 'error'
  message: string
  data?: { amount: number; perPerson: number; basePerPerson: number; discountPerPerson: number; people: number; group: boolean; voucher: { code: string; label: string } | null }
}
type F = Record<string, string>
type IdFile = { person: number; side: 'front' | 'back'; file: File; type: string }

const STEPS = ['Notice', 'About you', 'Package', 'Answers', 'Stay', 'Review', 'Payment']
const PKG_STEP = 2
const REVIEW_STEP = 5
const PAY_STEP = 6
const DONE_STEP = 7
const PERSON_STEPS = [1, 3, 4]
const DRAFT_KEY = 'ilead27.draft'
const GROUP = 3
/* Only these are kept in the draft on this device. ID number, date of birth, phone, medical notes, emergency contact and files never are. */
const DRAFT_FIELDS = ['full_name', 'email', 'social_link', 'gender', 'entity', 'nation', 'function', 'role', 'expected_role', 'tshirt_size', 'why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'food_preference', 'room_arrangement', 'night_expectation', 'night_suggestion', 'organizing_expectation', 'message']
const SHARED_FIELDS = ['delegate', 'base', 'half', 'mode']
const PERSON_KEYS = ['gender', 'gender_other', 'social_link', 'entity', 'nation', 'function', 'role', 'expected_role', 'tshirt_size', 'why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'food_preference', 'room_arrangement', 'night_expectation', 'night_suggestion', 'organizing_expectation', 'message']

const FIELD_STEP: Record<string, number> = {
  ack_english: 0, consent: 0,
  full_name: 1, email: 1, phone: 1, date_of_birth: 1, gender: 1, gender_other: 1, id_number: 1, social_link: 1, entity: 1, nation: 1, function: 1, role: 1, expected_role: 1, tshirt_size: 1, id_photos: 1,
  why_attend: 3, contribution: 3, agenda_expectation: 3, tribe_expectation: 3, organizing_expectation: 3,
  food_preference: 4, medical: 4, room_arrangement: 4, emergency_contact: 4, night_expectation: 4, night_suggestion: 4, message: 4,
  package: 2, half: 2, voucher: 2, members: 2,
}
const LABELS: Record<string, string> = {
  full_name: 'Full name', email: 'Email', phone: 'Phone number', date_of_birth: 'Date of birth', gender: 'Gender', gender_other: 'Gender, in your words', id_number: 'National ID number',
  social_link: 'Facebook link', entity: 'LC / OE', nation: 'Nation', function: 'Function', role: 'Current role', expected_role: 'Expected role', tshirt_size: 'T-shirt size',
  why_attend: 'Why you attend', contribution: 'Your contribution', agenda_expectation: 'Agenda expectations', tribe_expectation: 'Tribe expectations', organizing_expectation: 'Organizing expectations',
  food_preference: 'Food preference', medical: 'Medical conditions', room_arrangement: 'Room arrangement', emergency_contact: 'Emergency contact', night_expectation: 'Night expectations',
  consent: 'Consent', ack_english: 'English acknowledgement', package: 'Package', half: 'Half', id_photos: 'ID card photos', voucher: 'Voucher', members: 'Group',
}
const REQUIRED: Record<number, string[]> = {
  1: ['full_name', 'email', 'phone', 'date_of_birth', 'gender', 'id_number', 'social_link', 'function', 'role', 'expected_role'],
  3: ['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation'],
  4: ['food_preference', 'medical', 'room_arrangement', 'emergency_contact', 'night_expectation'],
}
const EMPTY_SHARED: F = { delegate: 'vn' }

const ERR_BY_CODE: Record<string, string> = {
  duplicate_email: 'This email is already registered. Use another email or contact the OC team.',
  duplicate_id_number: 'This ID number is already registered. If this is a mistake, contact the OC team.',
  closed: 'Registration is closed right now.',
  round_closed: 'This package is closed in this round. Choose another package.',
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
  group_invalid: 'A group needs exactly three people. Check the members.',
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
/* Error keys: the lead's are the plain field name, member n (n = 1 or 2) uses "p<n>.<field>". */
const ek = (k: string, person: number) => (person === 0 ? k : `p${person}.${k}`)
const splitKey = (key: string): { person: number; field: string } => {
  const m = /^p(\d)\.(.+)$/.exec(key)
  return m ? { person: Number(m[1]), field: m[2] } : { person: 0, field: key }
}
const kindOf = (person: number, side: 'front' | 'back') => `id_${side}${person === 0 ? '' : `_${person + 1}`}`
const emptyPeople = (): F[] => [{}, {}, {}]

function loadDraft(): { sh: F; people: F[] } {
  const sh: F = { ...EMPTY_SHARED }
  const people = emptyPeople()
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}')
    for (const k of SHARED_FIELDS) if (typeof d.sh?.[k] === 'string') sh[k] = d.sh[k]
    sh.delegate = 'vn'
    for (let i = 0; i < GROUP; i++) for (const k of DRAFT_FIELDS) if (typeof d.people?.[i]?.[k] === 'string') people[i][k] = d.people[i][k]
  } catch {
    /* an unreadable draft is ignored */
  }
  return { sh, people }
}
function loadSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')
    if (!s || typeof s.code !== 'string' || typeof s.pollToken !== 'string') return null
    const plan: PlanItem[] | undefined = Array.isArray(s.plan) ? s.plan.filter((x: PlanItem) => x && typeof x.kind === 'string') : undefined
    return { code: s.code, pollToken: s.pollToken, plan, idg: !!s.idg, people: typeof s.people === 'number' ? s.people : 1, amount: typeof s.amount === 'number' ? s.amount : undefined, packageName: typeof s.packageName === 'string' ? s.packageName : undefined, early: !!s.early }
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
  const [ack, setAck] = useState(false)
  const [consent, setConsent] = useState(false)
  const [honeypot, setHoneypot] = useState('')
  const [idFiles, setIdFiles] = useState<IdFile[]>([])
  const [errors, setErrors] = useState<F>({})
  const [formError, setFormError] = useState('')
  const [voucher, setVoucher] = useState<Voucher>({ state: 'idle', code: '', message: '' })
  const [voucherInput, setVoucherInput] = useState('')
  const [quote, setQuote] = useState<Quote>({ state: 'idle', message: '' })
  /* 'form' = the wizard, 'submitting' = order being created / photos being uploaded, then the Registration received screen */
  const [phase, setPhase] = useState<'form' | 'submitting'>(() => (session?.plan?.some((p) => !p.done) ? 'submitting' : 'form'))
  const [step, setStep] = useState(session ? (session.plan?.some((p) => !p.done) ? PAY_STEP : DONE_STEP) : 0)
  const [creating, setCreating] = useState(false)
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
    loadRegionConfig()
      .then((c) => setCfg(c as unknown as Config))
      .catch(() => setCfgErr(true))
  }, [])

  /* Draft autosave: non-sensitive fields only. */
  useEffect(() => {
    if (session) return
    const d: { sh: F; people: F[] } = { sh: {}, people: emptyPeople() }
    for (const k of SHARED_FIELDS) if (sh[k]) d.sh[k] = sh[k]
    ppl.forEach((p, i) => { for (const k of DRAFT_FIELDS) if (p[k]) d.people[i][k] = p[k] })
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    } catch {
      /* storage full or blocked: the draft is optional */
    }
  }, [sh, ppl, session])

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
  const value = (k: string) => ppl[cur]?.[k] ?? ''
  const setValue = (k: string, v: string) => {
    setPpl((p) => p.map((x, i) => (i === cur ? { ...x, [k]: v } : x)))
    clearErr(ek(k, cur))
  }

  const idg = sh.delegate === 'idg'
  const group = !idg && sh.mode === 'group'
  const people = group ? GROUP : 1
  const regionOf = (entity: string) => !!cfg && cfg.form.southEntities.includes(entity)
  const south = !idg && regionOf(ppl[0].entity || '')
  const pkgId = idg ? 'idg' : group ? (south ? 'group3-south' : 'group3') : sh.base ? sh.base + (south ? '-south' : '') : ''
  const pkg = cfg?.packages.find((p) => p.id === pkgId) ?? (sh.base && !group && !idg ? cfg?.packages.find((p) => p.id === sh.base) : undefined)
  /* Open or closed is one static list kept by the server (openPackages in site-config.js). The page only reads it. */
  const openIds = new Set(cfg?.openPackages ?? [])
  const choices = (cfg?.packages ?? []).filter((p) => !idg && p.delegateType === 'vn' && (p.region === 'north' || p.region === 'all') && p.groupSize === 0)
  const groupBase = cfg?.packages.find((p) => p.id === 'group3')
  const groupOpen = !!groupBase && openIds.has('group3')
  const idgPkg = cfg?.packages.find((p) => p.id === 'idg')
  const voucherCode = voucher.state === 'ok' ? voucher.code : ''

  /* Voucher: validate on the server, and again whenever the package, LC or delegate type changes. */
  const validate = useCallback(
    async (code: string) => {
      const c = code.trim()
      if (!c || !pkgId) return
      const my = ++seq.current
      setVoucher({ state: 'checking', code: c, message: '' })
      try {
        const r = await apiJson<{ valid: boolean; reason?: string; message?: string; code?: string }>(
          'POST', '/api/vouchers/validate', { code: c, package: pkgId, delegateType: idg ? 'idg' : 'vn', entity: idg ? undefined : ppl[0].entity },
        )
        if (my !== seq.current) return
        if (r.valid) setVoucher({ state: 'ok', code: r.code || c, message: '' })
        else {
          const base = VOUCHER_MSG[r.reason || ''] || r.message || 'This voucher cannot be used.'
          const extra = r.reason === 'voucher_exhausted' ? ' The regular price applies.' : ''
          setVoucher({ state: 'bad', code: c, message: base + extra })
        }
      } catch (e) {
        if (my !== seq.current) return
        const m = e instanceof ApiError && e.status === 429 ? 'Too many checks. Wait a minute and try again.' : 'We could not check the voucher. Try again.'
        setVoucher({ state: 'bad', code: c, message: m })
      }
    },
    [pkgId, idg, ppl],
  )
  const lastKey = useRef('')
  const leadEntity = ppl[0].entity
  useEffect(() => {
    const key = `${pkgId}|${idg}|${leadEntity}`
    if (key !== lastKey.current) {
      lastKey.current = key
      if (voucher.code && voucher.state !== 'checking') void validate(voucher.code)
    }
  }, [pkgId, idg, leadEntity, voucher.code, voucher.state, validate])

  /* Server price (POST /api/quote): the same pricing code as order creation. Asked on the Package, Review and Payment steps. */
  const half = sh.half || ''
  const needsHalf = !!pkg?.halfChoice
  const quoteReady = !!pkgId && !!cfg && !(needsHalf && !half) && voucher.state !== 'checking' && voucher.state !== 'bad'
  useEffect(() => {
    if (phase !== 'form' || (step !== PKG_STEP && step !== REVIEW_STEP && step !== PAY_STEP)) return
    if (!quoteReady) {
      setQuote({ state: 'idle', message: '' })
      return
    }
    const my = ++quoteSeq.current
    setQuote((q) => ({ state: 'loading', message: '', data: q.data }))
    const registration: Record<string, string> = { form: 'v2', package: pkgId }
    if (!idg && leadEntity) registration.entity = leadEntity
    if (needsHalf && half) registration.half = half
    apiJson<NonNullable<Quote['data']>>('POST', '/api/quote', { registration, voucherCode: voucherCode || undefined })
      .then((r) => {
        if (my === quoteSeq.current) setQuote({ state: 'ok', message: '', data: r })
      })
      .catch((e) => {
        if (my !== quoteSeq.current) return
        const code = e instanceof ApiError ? e.code : ''
        setQuote({ state: 'error', message: ERR_BY_CODE[code] || 'We could not get the price from the server. Try again in a moment.' })
      })
  }, [phase, step, quoteReady, pkgId, idg, half, voucherCode, needsHalf, leadEntity])

  useEffect(() => {
    heading.current?.focus()
  }, [step, phase])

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
      if (group && !groupOpen) e.package = 'The group package is closed in this round.'
    }
    if (PERSON_STEPS.includes(s)) {
      for (let i = 0; i < people; i++) {
        const p = ppl[i]
        const put = (k: string, m: string) => { e[ek(k, i)] = m }
        for (const k of REQUIRED[s]) if (!(p[k] || '').trim()) put(k, `${LABELS[k]} is required.`)
        if (s === 1) {
          if (p.email && !isEmail(p.email.trim())) put('email', 'Enter a valid email address.')
          if (p.phone && !/^\+?[0-9 ().-]{7,20}$/.test(p.phone)) put('phone', 'Enter a valid phone number.')
          if (p.gender === 'Other' && !(p.gender_other || '').trim()) put('gender_other', 'Describe your gender in your own words.')
          if (idg ? !(p.nation || '').trim() : !p.entity) put(idg ? 'nation' : 'entity', idg ? 'Nation is required.' : 'Choose your LC / OE.')
          if (pkg?.tshirt !== false && !idg && !p.tshirt_size) put('tshirt_size', 'T-shirt size is required.')
          if (!idFiles.some((x) => x.person === i && x.side === 'front')) put('id_photos', idg ? 'Add a photo or scan of your passport photo page.' : 'Add a photo or scan of the front of your ID card.')
          else if (!idFiles.some((x) => x.person === i && x.side === 'back')) put('id_photos', idg ? 'Add a second photo or scan of your passport (any other page).' : 'Add a photo or scan of the back of your ID card.')
          else if (!idg) {
            const wrong = idFiles.find((x) => x.person === i && idNameOk(x.file.name, expectedIdName(p.full_name || '', p.entity || '', x.side)) === false)
            if (wrong) put('id_photos', `Rename "${wrong.file.name}" to "${expectedIdName(p.full_name || '', p.entity || '', wrong.side)}" (keep the extension), then choose it again.`)
          }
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
      if (!pkg) e.package = 'Choose a package.'
      else {
        if (!idg && !openIds.has(pkg.id)) e.package = 'This package is closed in this round.'
        if (pkg.halfChoice && !sh.half) e.half = 'Choose which half you attend.'
        if (voucher.state === 'checking') e.voucher = 'Wait for the voucher check to finish.'
        if (voucher.state === 'bad') e.voucher = 'Fix or remove the code before continuing.'
        if (group) for (let i = 1; i < GROUP; i++) if (ppl[i].entity && regionOf(ppl[i].entity) !== south) e[ek('entity', i)] = 'Every member must be in the same region as member 1 for the group price.'
      }
    }
    return e
  }

  const firstPersonWithErrors = (m: F) => {
    const ps = Object.keys(m).filter((k) => m[k]).map((k) => splitKey(k).person)
    return ps.length ? Math.min(...ps) : cur
  }
  const fail = (e: F, goStep?: number) => {
    setErrors(e)
    setCur(firstPersonWithErrors(e))
    if (goStep !== undefined) setStep(goStep)
    window.setTimeout(() => summary.current?.focus(), 0)
  }
  const go = (s: number) => {
    setErrors({})
    setFormError('')
    setStep(s)
    window.scrollTo(0, 0)
  }
  const stepOfKey = (key: string) => FIELD_STEP[splitKey(key).field] ?? PKG_STEP

  /* ---------- submit: create the order, then the ID photos, then the Registration received screen ---------- */
  const personReg = (p: F, forMember: boolean): Record<string, string> => {
    const r: Record<string, string> = { date_of_birth: p.date_of_birth || '', id_number: (p.id_number || '').trim(), medical: (p.medical || '').trim(), emergency_contact: (p.emergency_contact || '').trim() }
    for (const k of PERSON_KEYS) {
      if (k === 'entity' && idg) continue
      if (k === 'nation' && !idg) continue
      if (k === 'tshirt_size' && idg) continue
      if (k === 'gender_other' && p.gender !== 'Other') continue
      if ((p[k] || '').trim()) r[k] = p[k].trim()
    }
    if (forMember) {
      r.full_name = (p.full_name || '').trim()
      r.email = (p.email || '').trim()
      r.phone = (p.phone || '').trim()
    }
    return r
  }

  const planOf = (files: IdFile[]): PlanItem[] =>
    files.map((x, i) => ({ id: i + 1, kind: kindOf(x.person, x.side), label: `${people > 1 ? `Member ${x.person + 1}, ` : ''}${x.side === 'front' ? (idg ? 'Passport photo page' : 'ID front') : idg ? 'Passport second page' : 'ID back'}`, name: x.file.name, done: false }))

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
    const lead = ppl[0]
    const registration: Record<string, unknown> = { form: 'v2', package: pkg.id, consent: true, ack_english: true, ...personReg(lead, false) }
    if (pkg.halfChoice && sh.half) registration.half = sh.half
    if (group) registration.members = [personReg(ppl[1], true), personReg(ppl[2], true)]
    if (voucher.state === 'ok') registration.voucher_code = voucher.code
    try {
      const r = await apiJson<{ order: { code: string; amount: number }; pollToken: string }>('POST', '/api/orders', {
        kind: 'registration',
        customer: { name: (lead.full_name || '').trim(), email: (lead.email || '').trim(), phone: (lead.phone || '').trim() },
        registration,
        website: honeypot,
      })
      const files = idFiles
      const plan = planOf(files)
      const s: Session = { code: r.order.code, pollToken: r.pollToken, plan, idg, people, amount: r.order.amount, packageName: pkg.name, early: pkg.base === 'early' || pkg.base === 'ocip' }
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
    const m: F = {}
    if (e.fields) {
      for (const [k, v] of Object.entries(e.fields)) {
        const dup = e.status === 409 && ERR_BY_CODE[e.code] ? ERR_BY_CODE[e.code] : v
        const mm = /^members\.(\d)\.(.+)$/.exec(k)
        if (mm) m[ek(mm[2] === 'package' ? 'entity' : mm[2], Number(mm[1]))] = mm[2] === 'package' ? 'This member is in a different region than the group package.' : dup
        else m[k === 'name' ? 'full_name' : k] = dup
      }
    }
    if (e.status === 429) return setFormError('Too many requests from your connection. Wait a few minutes and try again.')
    if (e.status === 0) return setFormError(e.message)
    if ((e.status === 400 || e.status === 409) && Object.keys(m).length) return fail(m, Math.min(...Object.keys(m).map(stepOfKey)))
    const msg = ERR_BY_CODE[e.code] || e.message
    if (e.status === 409 || e.status === 400) {
      const key = e.code === 'duplicate_email' ? 'email' : e.code === 'duplicate_id_number' ? 'id_number' : e.code.startsWith('voucher_') ? 'voucher' : e.code === 'group_invalid' ? 'members' : 'package'
      return fail({ [key]: msg }, FIELD_STEP[key] ?? PKG_STEP)
    }
    setFormError(msg)
  }

  /* ID photos are sent one after another once the order exists (uploads need the order token). The confirmation shows only when all are done. */
  const sendOne = async (s: Session, item: PendingFile): Promise<boolean> => {
    if (!item.file || !item.type) return false
    patchUpload(item.id, { state: 'sending', progress: 0, error: undefined })
    try {
      await apiUpload(`/api/orders/${encodeURIComponent(s.code)}/files/${item.kind}`, item.file, item.type, { 'X-Order-Token': s.pollToken, 'X-File-Name': encodeURIComponent(item.file.name.slice(0, 200)) }, (p) => patchUpload(item.id, { progress: p }))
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
    setPhase('form')
    setQuote({ state: 'idle', message: '' })
    removeVoucher()
    go(0)
  }
  const addId = async (side: 'front' | 'back', list: FileList | null) => {
    if (!list || !list[0] || !cfg) return
    const file = list[0]
    const limit = cfg.uploads.idPhoto.maxBytes
    const key = ek('id_photos', cur)
    const bad = (m: string) => setErrors((p) => ({ ...p, [key]: m }))
    if (file.size > limit) return bad(`${file.name} is larger than ${Math.round(limit / 1048576)} MB.`)
    const type = await sniffType(file)
    if (!type) return bad(`${file.name} is not a JPG, PNG or PDF file.`)
    const who = cur
    setIdFiles((p) => [...p.filter((x) => !(x.person === who && x.side === side)), { person: who, side, file, type }])
    clearErr(key)
  }

  const onContinue = (e: FormEvent) => {
    e.preventDefault()
    if (phase === 'submitting') return
    if (step === PAY_STEP) return void submit()
    const err = check(step)
    if (Object.keys(err).length) return fail(err)
    go(step + 1)
  }

  const errList = Object.entries(errors).filter(([, v]) => v)
  const max = cfg?.form.maxTextLength ?? 2000
  const personName = (i: number) => (ppl[i].full_name || '').trim().split(/\s+/)[0] || ''
  const hasErr = (i: number) => errList.some(([k]) => splitKey(k).person === i)

  /* ----- small field helpers ----- */
  const err = (k: string) => errors[ek(k, cur)]
  const ctl = (k: string) => ({ id: `f-${ek(k, cur)}`, 'aria-invalid': err(k) ? true : undefined, 'aria-describedby': err(k) ? `e-${ek(k, cur)}` : undefined })
  const errMsg = (k: string) => (err(k) ? <span className="field-err" id={`e-${ek(k, cur)}`}>{err(k)}</span> : null)
  const Req = () => <span aria-hidden="true"> *</span>
  const text = ({ k, label, type = 'text', auto, hint, optional, full }: { k: string; label: string; type?: string; auto?: string; hint?: string; optional?: boolean; full?: boolean }) => (
    <label className={full ? 'full' : undefined}>
      <span>{label}{optional ? ' (optional)' : <Req />}</span>
      <input {...ctl(k)} type={type} required={!optional} autoComplete={group && cur > 0 ? 'off' : auto} value={value(k)} onChange={(e) => setValue(k, e.target.value)} />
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
  /* Switcher shown above the About you, Answers and Stay steps for a group: the same questions are asked for each of the three members. */
  const members = group && PERSON_STEPS.includes(step) ? (
    <div className="members full" role="group" aria-label="Group members">
      <p className="hint">Group of 3: answer these questions for each member. Switch member below. Everyone needs their own email and ID number.</p>
      <div className="member-tabs">
        {Array.from({ length: GROUP }, (_, i) => (
          <button key={i} type="button" className={`member-tab${i === cur ? ' on' : ''}`} aria-pressed={i === cur} onClick={() => setCur(i)}>
            Member {i + 1}{personName(i) ? `: ${personName(i)}` : ''}{hasErr(i) ? ' (fix)' : ''}
          </button>
        ))}
      </div>
    </div>
  ) : null

  /* Server price block, used on the Package and Review steps. */
  const priceBlock = (
    <div className="full price-box" aria-live="polite">
      {quote.state === 'loading' && !quote.data && <p className="hint">Getting the price from the server</p>}
      {quote.state === 'error' && <p className="field-err">{quote.message}</p>}
      {(quote.state === 'ok' || quote.state === 'loading') && quote.data && (
        <dl className="summary">
          <div><dt>{quote.data.people > 1 ? `Price per person (${quote.data.people} people)` : 'Price'}</dt><dd>{vnd(quote.data.basePerPerson)}</dd></div>
          {quote.data.discountPerPerson > 0 && <div><dt>Voucher {quote.data.voucher?.code ?? ''}{quote.data.people > 1 ? ', per person' : ''}</dt><dd>-{vnd(quote.data.discountPerPerson)}</dd></div>}
          {quote.data.people > 1 && <div><dt>Per person to pay</dt><dd>{vnd(quote.data.perPerson)}</dd></div>}
          <div className="total"><dt>{quote.data.people > 1 ? `To pay, all ${quote.data.people} members` : 'To pay'}</dt><dd>{vnd(quote.data.amount)}</dd></div>
        </dl>
      )}
      {!quoteReady && !quote.data && <p className="hint">The price appears here once you choose a package{needsHalf && !half ? ' and a half' : ''}.</p>}
      <p className="hint">This is the price for the type you chose. The OC team confirms Early Bird and OCIP eligibility while it reviews your form, and the e-mail it sends states the final amount.</p>
    </div>
  )

  /* ----- steps ----- */
  let body: ReactNode = null
  if (step === 0)
    body = (
      <div className="form">
        <p className="full notice">Fill in this form in English. If you skip questions or write in another language, the OC may ask you to resubmit.</p>
        <p className="full">You do not pay on this website. The OC team reviews your form first. If it passes, we e-mail you a QR code for your exact order, and you pay with that e-mail only.</p>
        {!idg && cfg?.bookletUrls?.vn && <p className="full">Read the <a href={cfg.bookletUrls.vn} target="_blank" rel="noreferrer noopener">ILEAD 2027 delegate booklet</a> before you register.</p>}
        {!idg && (
          <fieldset className="full delegate">
            <legend>Who are you registering?</legend>
            <label className="check-row"><input type="radio" name="mode" checked={!group} onChange={() => { setSh((p) => ({ ...p, mode: '', base: p.base === 'group3' ? '' : p.base })); setCur(0) }} /> <span>Just me</span></label>
            <label className="check-row">
              <input type="radio" name="mode" checked={group} disabled={!!cfg && !groupOpen} onChange={() => setSh((p) => ({ ...p, mode: 'group', base: 'group3' }))} />
              <span>
                A group of 3 (Vietnam delegates)
                <span className="hint block">{groupOpen || !cfg ? 'One form, one order and one payment for three people. You fill in the details of all three, and each needs their own email and ID number.' : 'Not open in the current round.'}</span>
              </span>
            </label>
            {errMsg('package')}
          </fieldset>
        )}
        <label className="full">
          <span><input {...ctl('ack_english')} type="checkbox" className="check" checked={ack} onChange={(e) => { setAck(e.target.checked); clearErr('ack_english') }} /> I will fill in this form in English.<Req /></span>
          {errMsg('ack_english')}
        </label>
        <label className="full">
          <span><input {...ctl('consent')} type="checkbox" className="check" checked={consent} onChange={(e) => { setConsent(e.target.checked); clearErr('consent') }} /> {group ? 'I agree, for myself and on behalf of the two other members, that our data is used for AIESEC internal purposes and that event photos may be used for ILEAD.' : 'I agree that my data is used for AIESEC internal purposes and that event photos may be used for ILEAD.'}<Req /></span>
          {errMsg('consent')}
        </label>
        <p className="full hint">Your answers are saved as a draft on this device while you type. ID numbers, dates of birth, phones, medical notes and files are not saved.</p>
      </div>
    )
  if (step === 1 && cfg) {
    const mine = (side: 'front' | 'back') => idFiles.find((x) => x.person === cur && x.side === side)
    const sideLabel = (side: 'front' | 'back') => (idg ? (side === 'front' ? 'Photo page' : 'Second page') : side === 'front' ? 'Front' : 'Back')
    body = (
      <div className="form">
        {members}
        {text({ k: 'full_name', label: 'Full name', auto: 'name', full: true })}
        {text({ k: 'email', label: 'Email', type: 'email', auto: 'email' })}
        {text({ k: 'phone', label: 'Phone number', type: 'tel', auto: 'tel' })}
        {text({ k: 'date_of_birth', label: 'Date of birth', type: 'date', auto: 'bday' })}
        {pick({ k: 'gender', label: 'Gender', options: cfg.form.genders })}
        {value('gender') === 'Other' && text({ k: 'gender_other', label: 'Gender, in your own words' })}
        {text({ k: 'id_number', label: idg ? 'Passport number' : 'National ID number', hint: 'Used only to check for duplicate registrations.' })}
        {text({ k: 'social_link', label: 'Facebook link', type: 'url', hint: 'Start with https://' })}
        {idg ? text({ k: 'nation', label: 'Nation' }) : pick({ k: 'entity', label: 'LC / OE', options: cfg.form.entities })}
        {pick({ k: 'function', label: 'Function', options: cfg.form.functions })}
        {pick({ k: 'role', label: 'Current role', options: cfg.form.roles })}
        {pick({ k: 'expected_role', label: `Expected role, ${cfg.form.expectedTerm}`, options: cfg.form.expectedRoles })}
        {!idg && pick({ k: 'tshirt_size', label: 'T-shirt size', options: cfg.form.tshirtSizes })}
        <div className="full">
          <p className="label-like">{idg ? 'Passport photos' : 'ID card photos'}<Req /></p>
          <p className="hint">{idg ? 'The photo page and one more page' : 'Front and back'}, JPG, PNG or PDF, up to {Math.round(cfg.uploads.idPhoto.maxBytes / 1048576)} MB each. They are uploaded after you submit and are visible only to the OC.</p>
          {!idg && <p className="hint">Name each file <strong>[Full name] - [LC/OE] - Front</strong> or <strong>Back</strong>, for example "{expectedIdName(value('full_name') || 'Nguyen Van A', value('entity') || 'Hanoi', 'front')}".</p>}
          <div className="upload-grid">
            {(['front', 'back'] as const).map((side) => (
              <label key={`${cur}-${side}`}>
                <span>{sideLabel(side)}{group ? `, member ${cur + 1}` : ''}</span>
                <input id={side === 'front' ? `f-${ek('id_photos', cur)}` : undefined} type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={(e) => { void addId(side, e.target.files); e.target.value = '' }} aria-describedby={err('id_photos') ? `e-${ek('id_photos', cur)}` : undefined} aria-invalid={err('id_photos') ? true : undefined} />
                {mine(side) && <span className="hint">{mine(side)?.file.name}</span>}
                {!idg && mine(side) && (() => {
                  const want = expectedIdName(value('full_name'), value('entity'), side)
                  const ok = idNameOk(mine(side)!.file.name, want)
                  return ok === null ? null : ok ? <span className="name-ok">File name is correct</span> : <span className="name-bad">Rename the file to "{want}"</span>
                })()}
              </label>
            ))}
          </div>
          {errMsg('id_photos')}
        </div>
      </div>
    )
  }
  if (step === 3)
    body = (
      <div className="form">
        {members}
        {long({ k: 'why_attend', label: 'Why do you want to attend ILEAD 2027?' })}
        {long({ k: 'contribution', label: 'What will you contribute to the conference?' })}
        {long({ k: 'agenda_expectation', label: 'What do you expect from the agenda?' })}
        {long({ k: 'tribe_expectation', label: 'What do you expect from your tribe?' })}
        {long({ k: 'organizing_expectation', label: 'What do you expect from the organizing team?', optional: true })}
      </div>
    )
  if (step === 4 && cfg)
    body = (
      <div className="form">
        {members}
        {text({ k: 'food_preference', label: 'Food preference', full: true })}
        {text({ k: 'medical', label: 'Medical conditions', hint: 'Write N/A if none. Shared only with the OC.', full: true })}
        {pick({ k: 'room_arrangement', label: 'Room arrangement', options: cfg.form.rooms })}
        {text({ k: 'emergency_contact', label: 'Emergency contact', hint: 'Name - phone - relationship' })}
        {long({ k: 'night_expectation', label: 'What do you expect from the night programme?' })}
        {long({ k: 'night_suggestion', label: 'Any suggestion for the night programme?', optional: true })}
        {long({ k: 'message', label: 'Message to the OC', optional: true })}
      </div>
    )
  if (step === PKG_STEP && cfg)
    body = (
      <div className="form">
        {idg ? (
          <div className="full">
            <p><strong>{idgPkg?.name ?? 'International delegate'}</strong>: {idgPkg ? vnd(idgPkg.price) : ''}. {idgPkg?.note}</p>
          </div>
        ) : group ? (
          <div className="full">
            <p><strong>{groupBase?.name ?? 'Group of 3'}</strong>, three people, one payment.</p>
            <p className="hint block">{groupBase?.note}</p>
            {!ppl[0].entity && <p className="hint">Choose the LC / OE of member 1 on the About you step so we can show the price for your region.</p>}
            {errMsg('package')}
            {Array.from({ length: GROUP - 1 }, (_, j) => errors[ek('entity', j + 1)] && <p key={j} className="field-err">Member {j + 2}: {errors[ek('entity', j + 1)]}</p>)}
          </div>
        ) : (
          <fieldset className="full pkgs">
            <legend>Package<Req /></legend>
            {!ppl[0].entity && <p className="hint">Choose your LC / OE on the About you step so we can show the price for your region.</p>}
            {choices.map((p) => {
              const real = cfg.packages.find((x) => x.id === p.base + (south ? '-south' : '')) ?? p
              const open = openIds.has(real.id)
              return (
                <label key={p.base} className="check-row pkg">
                  <input type="radio" name="pkg" checked={sh.base === p.base} disabled={!open} onChange={() => setShared('base', p.base)} />
                  <span>
                    <strong>{real.name}</strong>, {vnd(real.price)}{!open ? ' (closed in this round)' : ''}
                    <span className="hint block">{real.note}</span>
                    {p.base === 'ocip' && <span className="hint block">The OC will check OCIP status during form review.</span>}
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
            <select id="f-half" aria-invalid={errors.half ? true : undefined} value={sh.half || ''} onChange={(e) => setShared('half', e.target.value)}>
              <option value="" disabled>Choose</option>
              {cfg.halves.map((h) => <option key={h.id} value={h.id}>{h.name}: {h.dates}</option>)}
            </select>
            {errors.half && <span className="field-err" id="e-half">{errors.half}</span>}
          </label>
        )}
        <div className="full voucher">
          <label htmlFor="f-voucher-in">Discount code (optional)</label>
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
            {voucher.state === 'ok' && `Code ${voucher.code} applied${group ? ' to every member of the group' : ''}.`}
            {voucher.state === 'bad' && voucher.message}
            {voucher.state === 'idle' && !pkgId && 'Choose a package first. You do not need a code for Early Bird or OCIP.'}
          </p>
          {errors.voucher && <span className="field-err" id="e-voucher">{errors.voucher}</span>}
        </div>
        {priceBlock}
      </div>
    )
  if (step === REVIEW_STEP && cfg) {
    const rowFor = (i: number, label: string, v: string, to: number) => (
      <div key={`${i}-${label}`}><dt>{people > 1 ? `Member ${i + 1}: ` : ''}{label}</dt><dd>{v || 'Not provided'} <button type="button" className="link-btn" onClick={() => { setCur(i); go(to) }} aria-label={`Edit ${people > 1 ? `member ${i + 1} ` : ''}${label}`}>Edit</button></dd></div>
    )
    const sec = (i: number) => {
      const p = ppl[i]
      const row = (label: string, v: string, to: number) => rowFor(i, label, v, to)
      const photos = `${idFiles.filter((x) => x.person === i && x.side === 'front').length} front, ${idFiles.filter((x) => x.person === i && x.side === 'back').length} back`
      return [
        row('Name', p.full_name || '', 1), row('Email', p.email || '', 1), row('Phone', p.phone || '', 1), row('Date of birth', p.date_of_birth || '', 1),
        row('Gender', p.gender === 'Other' ? `Other: ${p.gender_other || ''}` : p.gender || '', 1),
        row(idg ? 'Passport number' : 'National ID number', p.id_number || '', 1), row('Facebook link', p.social_link || '', 1),
        row(idg ? 'Nation' : 'LC / OE', (idg ? p.nation : p.entity) || '', 1), row('Function', p.function || '', 1), row('Current role', p.role || '', 1), row('Expected role', p.expected_role || '', 1),
        ...(!idg ? [row('T-shirt size', p.tshirt_size || '', 1)] : []),
        row(idg ? 'Passport photos' : 'ID card photos', photos, 1),
        row('Why you attend', p.why_attend || '', 3), row('Your contribution', p.contribution || '', 3), row('Agenda expectations', p.agenda_expectation || '', 3), row('Tribe expectations', p.tribe_expectation || '', 3),
        row('Organizing expectations', p.organizing_expectation || '', 3),
        row('Food preference', p.food_preference || '', 4), row('Medical conditions', p.medical || '', 4), row('Room arrangement', p.room_arrangement || '', 4), row('Emergency contact', p.emergency_contact || '', 4),
        row('Night expectations', p.night_expectation || '', 4), row('Night suggestion', p.night_suggestion || '', 4), row('Message to the OC', p.message || '', 4),
      ]
    }
    body = (
      <div>
        <h3>Review your registration</h3>
        <dl className="summary review">
          <div><dt>Delegate type</dt><dd>{idg ? 'International delegate' : group ? 'Vietnam delegate, group of 3' : 'Vietnam delegate'} <button type="button" className="link-btn" onClick={() => go(0)} aria-label="Edit delegate type">Edit</button></dd></div>
          {Array.from({ length: people }, (_, i) => sec(i))}
          <div><dt>Package</dt><dd>{pkg ? `${pkg.name}${pkg.halfChoice ? `, ${cfg.halves.find((h) => h.id === sh.half)?.name ?? ''}` : ''}` : 'Not provided'} <button type="button" className="link-btn" onClick={() => go(PKG_STEP)} aria-label="Edit package">Edit</button></dd></div>
          <div><dt>Discount code</dt><dd>{voucher.state === 'ok' ? voucher.code : 'None'} <button type="button" className="link-btn" onClick={() => go(PKG_STEP)} aria-label="Edit discount code">Edit</button></dd></div>
        </dl>
        {priceBlock}
        <p className="hint">The next step explains how payment works. You do not pay on this website.</p>
      </div>
    )
  }
  if (step === PAY_STEP && cfg && phase === 'form')
    body = (
      <div>
        <PaymentStep idg={false} quote={quote.data ? { base: quote.data.basePerPerson, discount: quote.data.discountPerPerson, code: quote.data.voucher?.code, amount: quote.data.amount, people: quote.data.people } : null} packageName={pkg?.name ?? ''} early={pkg?.base === 'early' || pkg?.base === 'ocip'} vn={cfg.payment} />
        {quote.state === 'error' && <p className="field-err" role="alert">{quote.message}</p>}
        {formError && <p className="field-err" role="alert">{formError}</p>}
      </div>
    )
  if (phase === 'submitting')
    body = <Submitting code={session?.code ?? null} creating={creating} files={uploads} error="" onRetry={(id) => void retryFile(id)} onPick={(id, f) => void pickAgain(id, f)} />
  if (step === DONE_STEP && session && phase === 'form') body = <Received session={session} vn={cfg?.payment} onForget={forget} />

  const showNav = step < DONE_STEP && phase === 'form'
  return (
    <Scene tone="lake">
      <div className="register">
        <h1>Register</h1>
        <p className="notice">Fill in the form in English. You do not pay on this website: the OC team reviews your form first and e-mails you a QR code if it passes.</p>
        <ol className="steps">
          {STEPS.map((name, i) => (
            <li key={name} data-n={i + 1} className={i <= step ? 'on' : ''} aria-current={i === Math.min(step, PAY_STEP) ? 'step' : undefined}>
              {i + 1}. {name}
            </li>
          ))}
        </ol>
        {cfgErr && !session && <p className="field-err" role="alert">We could not load the registration options. Reload the page or try again later.</p>}
        {!cfg && !cfgErr && !session && <p role="status">Loading</p>}
        {cfg && !cfg.registrationOpen && !session && <p className="notice" role="status">Registration is closed right now.</p>}
        {(cfg && cfg.registrationOpen) || session ? (
          <form className="card" onSubmit={onContinue} noValidate>
            <h2 tabIndex={-1} ref={heading} className="step-title">{phase === 'submitting' ? 'Submitting' : step === DONE_STEP ? 'Registration received' : STEPS[step]}</h2>
            {errList.length > 0 && phase === 'form' && (
              <div className="error-summary" role="alert" tabIndex={-1} ref={summary}>
                <p><strong>Please fix {errList.length === 1 ? 'this' : 'these'} before you continue.</strong></p>
                <ul>
                  {errList.map(([k, v]) => {
                    const { person, field } = splitKey(k)
                    const target = `f-${field === 'voucher' ? 'voucher-in' : k}`
                    return (
                      <li key={k}>
                        <a href={`#${target}`} onClick={(e) => { e.preventDefault(); setCur(person); window.setTimeout(() => document.getElementById(target)?.focus(), 0) }}>
                          {group && PERSON_STEPS.includes(step) && field !== 'voucher' && field !== 'package' ? `Member ${person + 1}, ` : ''}{LABELS[field] ?? 'Field'}: {v}
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {body}
            <input type="text" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
            {showNav && (
              <div className="form-nav">
                <button type="button" className="link-btn" onClick={() => go(step - 1)} hidden={step === 0}>Back</button>
                <span />
                <button type="submit" className="btn-primary" disabled={!cfg}>
                  {step === PAY_STEP ? 'Register' : 'Continue'}
                </button>
              </div>
            )}
          </form>
        ) : null}
      </div>
    </Scene>
  )
}
