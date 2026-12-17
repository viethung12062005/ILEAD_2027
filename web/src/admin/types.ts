import { Role } from './session'

/* ---------- types ---------- */
export type Order = {
  code: string
  stage: string
  proofSubmitted: boolean
  transferContent: string
  amount: number
  packageId: string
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
  paymentMail?: { sent: boolean; count: number; lastAt: string | number | null; lastBy: string | null }
  paymentMailCount?: number
}

export type OrderFile = { id: string | number; kind: string; contentType: string; size: number; url: string; expiresInSeconds: number; downloadName?: string; originalName?: string | null; nameOk?: boolean | null; expectedName?: string | null }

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
}

export type Act = 'approve' | 'send-mail' | 'unapprove' | 'confirm' | 'cancel-approved' | 'cancel-declined'

/* ---------- e-mail template editor ---------- */
export type MailTpl = { key: string; subject: string; body_html: string; updatedAt: string | null; updatedBy: string | null; isDefault?: boolean }

export type MailHist = { id: number; subject: string; body_html: string; savedAt: string; savedBy: string | null }

/* ---------- adjustments: late fines and cancellations, recorded by hand (nothing is charged, refunded or e-mailed by the system) ---------- */
export type Adj = {
  id: string
  orderCode: string
  kind: 'late_fine' | 'cancellation' | 'other' | 'package_refund' | 'package_topup' | 'package_change' | 'refund' | 'package_diff' | 'cancellation_fee'
  amount: number
  suggestedAmount: number | null
  reason: string
  status: 'pending' | 'done' | 'recorded' | 'collected' | 'refunded' | 'waived' | 'voided'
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
}

export type UtmLink = { id: number; name: string; url: string; baseUrl: string; source: string; medium: string; campaign: string; content: string; driveUrl: string; imageUrl: string; note: string; archived: boolean; views: number; clicks: number; orders: number }

export type DashData = {
  totals: { registrations: number; approved: number; paid: number; cancelled: number; cancelRequestsPending: number }
  funnel: { key: string; label: string; n: number }[]
  byStage: Record<string, number>
  byAudience: Record<'vn' | 'intl', { total: number; paid: number }>
  byPackage: { id: string; name: string; audience: string; total: number; paid: number }[]
  series: { day: string; registered: number; paid: number }[]
  slots: Record<string, number>
  money?: { paidVnd: number }
}

export type View = 'dashboard' | 'mail' | 'orders' | 'analytics' | 'adjustments' | 'settings' | 'team'
