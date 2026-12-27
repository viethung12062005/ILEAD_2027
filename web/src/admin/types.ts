import { Role } from './session'

/* ---------- types ---------- */
export type MemberPayment = {
  position: number
  name: string
  email: string
  amount: number
  transferContent: string
  paid: boolean
  paidAt: number | string | null
  confirmedBy: string | null
  paymentMailAt: number | string | null
  paidMailAt: number | string | null
}

export type Order = {
  /* Combo 3 only. */
  members?: MemberPayment[]
  paidAmount?: number
  code: string
  stage: string
  transferContent: string
  amount: number
  packageId: string
  name: string
  email: string
  createdAt: string | number
  paidAt: string | number | null
  cancelledAt?: number | null
  rejectedAt?: number | null
  adjustments?: { total: number; active: number }
  nation?: string
  entities?: string[] // LC / OE answers of a Vietnam registration
  overdue?: boolean
  latePaid?: boolean
  dueAt?: string | null
  reviewedAt?: string | null
  reviewedBy?: string | null
  confirmedBy?: string | null
  paidMethod?: string | null
  paidReference?: string | null
  vatRequested?: boolean
  discountApplied?: boolean
  vatAttached?: boolean
  vatDocumentAt?: string | null
  paymentMail?: { sent: boolean; count: number; lastAt: string | number | null; lastBy: string | null }
  paymentMailCount?: number
  paymentMailAt?: string | null
  paidMailAt?: string | null
  resultMailAt?: string | null
  /* Mails the OC sent by hand and recorded here (position 0 = the whole registration, 1 to 3 = a Combo 3 member). */
  mailMarks?: MailMark[]
  /* Grading and the OD group (GET /api/admin/grading). All absent from a backend older than migration 047. */
  pic?: string | null
  picAuto?: string | null
  picManual?: boolean
  gradeDueAt?: string
  mailDueAt?: string
  odGroup?: { position: number; at: string; by: string }[]
}

/* ---------- grading: who grades what, and the SOP time limits (GET /api/admin/grading) ---------- */
export type GradingConfig = { graders: { name: string; entities: string[] }[]; idgOrder: string[]; gradeHours: number; mailHours: number }
export type GradingReply = {
  config: GradingConfig
  entities: string[]
  feeDeadlines: { rounds: string[]; deadline: string | null }[]
  policy: { keepPercent: number | null; cutoff: string | null; lateFineVnd: number | null }
}

export type MailKind = 'result_pass' | 'result_fail' | 'payment_confirmed' | 'payment_request'
export type MailMark = { kind: MailKind; position: number; via: 'manual'; marks: number; firstAt: string; firstBy: string; lastAt: string; lastBy: string; note: string | null }

export type OrderFile = { id: string | number; kind: string; label?: string; contentType: string; size: number; url: string; expiresInSeconds: number; downloadName?: string }

export type Attachment = {
  id: string
  orderCode: string
  adjustmentId: string | null
  kind: 'vat_document' | 'vat_adjustment_record' | 'refund_proof' | 'other_document'
  name: string | null
  isLink: boolean
  url: string | null
  downloadUrl?: string
  expiresInSeconds?: number
  contentType: string | null
  size: number | null
  createdAt: number
  createdBy: string | null
}

export type Voucher = {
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

export type Opts = { packages: { id: string; name: string; delegateType: string }[]; entities: string[]; types: string[] }

export type Preset = 'early' | 'ocip' | 'discountVn' | 'discountIdg' | 'discountAmount' | 'price' | 'custom'

export type EditChoices = {
  packages: { id: string; name: string; price: number; currency: string; halfChoice: boolean; standalone: boolean }[]
  halves: { id: string; name: string }[]
  packageLocked: boolean
  editableFields: string[]
  memberFields: string[]
  earlyBird?: { eligible: boolean; active: boolean; remaining: number; amount: number; baseAmount: number }
  discounts?: {
    current: DiscountTierId
    baseAmount: number
    paid: boolean
    tiers: { id: DiscountTierId; name: string; amount: number; slots: number | null; remaining: number | null; available: boolean }[]
  }
}

export type DiscountTierId = 'standard' | 'disc25' | 'disc15'

export type Act = 'approve' | 'reject' | 'unreject' | 'send-mail' | 'send-reminder' | 'result-mail' | 'unapprove' | 'confirm' | 'paid-mail' | 'cancel' | 'unconfirm' | 'mark-result' | 'mark-paid' | 'mark-request'

/* ---------- e-mail template editor ---------- */
export type MailTpl = { key: string; subject: string; body_html: string; updatedAt: string | null; updatedBy: string | null; isDefault?: boolean }

export type MailHist = { id: number; subject: string; body_html: string; savedAt: string; savedBy: string | null }

/* ---------- adjustments: money ledger rows recorded and settled by hand ---------- */
export type Adj = {
  id: string
  orderCode: string
  kind: 'late_fine' | 'cancellation_fee' | 'refund' | 'package_diff' | 'other' | 'package_change'
  direction?: 'in' | 'out'
  amount: number
  suggestedAmount: number | null
  reason: string
  status: 'pending' | 'done' | 'waived' | 'voided'
  reference?: string | null
  doneAt?: number | null
  doneBy?: string | null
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

export type CancelSuggestion = {
  tier: 'free' | 'half' | 'full_fee' | null
  feePercent: number | null
  refundAmount: number | null
  paidAmount: number | null
  freeUntil: string | null
  cutoff: string | null
  note: string
  slotRelease?: { willRelease: boolean; note: string }
}

export type LateSuggestion = { amount: number; baseAmount: number; merchAmount: number; withMerchAmount?: number; delegateType: string }

export type Suggestions = { lateFine: LateSuggestion | null; cancellation: CancelSuggestion | null }

/* ---------- page ---------- */
/* ---------- team (owner only) ---------- */
export type AdminUser = { id: number; email: string; name: string; role: Role; active: boolean; createdAt: string | null; createdBy: string | null; lastLoginAt: string | null }

/* ---------- analytics: visits, clicks and UTM links ---------- */
export type Split = { vn: number; other: number }

export type TopRow = { key: string; vn: number; other: number; total: number }

export type Campaign = { source: string; medium: string; campaign: string; content: string; views: number; clicks: number; orders: number; vn: number; other: number; registered: boolean; linkId: number | null; name: string; driveUrl: string; imageUrl: string }

export type Summary = {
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
  /* Absent from a backend older than migration 037. */
  attribution?: { total: number; without: number; first: SourceRow[]; last: SourceRow[] }
  steps?: { vn: number[]; idg: number[] }
  /* All below: absent from a backend older than the 2026-12 analytics. */
  previous?: { views: Split; visitors: Split; registerPage: Split; orders: Split }
  orderSeries?: { t: string; vn: number; other: number }[]
  heat?: { vn: number[]; other: number[] }
  channels?: { source: string; views: Split; orders: Split }[]
  linkMarks?: { day: string; name: string }[]
}

export type SourceRow = { source: string; registrations: number; passed: number; paid: number; paidRate: number | null }

export type Visit = { source: string; medium: string; campaign: string; content: string; referrer: string; at: number }
export type HowFound = { first: Visit; last: Visit; firstSeen: number; days: number; visits: number }

export type UtmLink = { id: number; name: string; url: string; baseUrl: string; source: string; medium: string; campaign: string; content: string; driveUrl: string; imageUrl: string; note: string; archived: boolean; views: number; clicks: number; orders: number }

export type FinanceMoney = {
  collectedVnd: number
  expectedVnd: number
  refundOwedVnd: number
  refundedVnd: number
  extrasCollectedVnd: number
  extrasOwedVnd: number
  lateFinesCollectedVnd: number
  lateFinesOwedVnd: number
  cancellationFeesCollectedVnd: number
  cancellationFeesOwedVnd: number
  netVnd: number
  paidVnd?: number
  overdueVnd?: number
}

export type DashData = {
  totals: { registrations: number; approved: number; paid: number; cancelled: number; overdue: number }
  funnel: { key: string; label: string; n: number }[]
  byStage: Record<string, number>
  byAudience: Record<'vn' | 'intl', { total: number; paid: number }>
  byPackage: { id: string; name: string; audience: string; total: number; paid: number }[]
  series: { day: string; registered: number; paid: number }[]
  slots: Record<string, number>
  idgDiscounts?: { id: string; name: string; total: number; used: number; remaining: number }[]
  money?: FinanceMoney
  /* All below: absent from a backend older than the 2026-12 dashboard. */
  todo?: { overdue: { n: number; oldestDays: number }; dueSoon: { n: number }; grading: { n: number; oldestDays: number }; passMailMissing: { n: number }; refunds: { n: number } }
  week?: { registrations: number; previousRegistrations: number }
  people?: { registered: number; paid: number; newbies: number }
  passToPay?: { medianDays: number | null; previousMedianDays: number | null }
  unpaidAge?: { upTo2: number; upTo5: number; over5: number; overdue: number }
  byCommittee?: CommitteeRow[]
  groups?: { paid0: number; paid1: number; paid2: number; paid3: number }
  shirts?: { size: string; n: number }[]
  track?: { day: string; registered: number; paid: number }[]
  rounds?: { id: string; name: string }[]
  deadlines?: { day: string; rounds: string }[]
  target?: DelegateTarget | null
  today?: string
}

export type DelegateTarget = { people: number; by: string }
export type CommitteeRow = { name: string; paid: number; awaiting: number; review: number; lost: number; total: number }

/* What the registration list shows first when it is opened from a dashboard card. */
export type AwaitingFilter = '' | 'overdue' | 'due_soon' | 'unmailed'
export type ListStart = { stage: string; awaiting?: AwaitingFilter }

export type View = 'dashboard' | 'mail' | 'orders' | 'merch' | 'analytics' | 'adjustments' | 'rounds' | 'sop' | 'settings' | 'team'

/* ---------- registration rounds (GET /api/admin/rounds) ---------- */
export type RoundMode = 'auto' | 'open' | 'closed'
export type RoundSnapshot = { mode: RoundMode; from: string; to: string; packages: string[] }
export type RoundRow = {
  id: string
  name: string
  editable: boolean
  mode: RoundMode
  from: string
  to: string
  label: string
  packages: string[]
  state: 'upcoming' | 'open' | 'closed'
  onSale: string[]
  source: 'default' | 'override'
  updatedAt: string | null
  updatedBy: string | null
  defaults: { from: string; to: string; label: string; packages: string[] }
  counts: { total: number; byPackage: Record<string, number> }
}
export type RoundsReply = { registrationOpen: boolean; alwaysOpen: string[]; packages: { id: string; name: string }[]; rounds: RoundRow[] }
export type RoundLogRow = { id: number; roundId: string; roundName: string; at: string; by: string; action: 'update' | 'reset'; old: Partial<RoundSnapshot> | null; new: Partial<RoundSnapshot> | null; note: string | null }
