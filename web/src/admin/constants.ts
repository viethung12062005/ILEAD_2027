import { Act, Preset } from './types'

export const STAGES = [
  ['in_review', 'In review'],
  ['awaiting_payment', 'Awaiting payment'],
  ['paid', 'Paid'],
  ['rejected', 'Rejected'],
  ['cancelled', 'Cancelled'],
  ['expired', 'Expired'],
] as const

export const STAGE_LABEL: Record<string, string> = Object.fromEntries(STAGES)

/* Which stage tab carries which number from GET /api/admin/counts */
export const COUNT_KEY: Record<string, string> = {
  in_review: 'inReview',
  awaiting_payment: 'awaitingPayment',
  paid: 'paid',
  rejected: 'rejected',
  cancelled: 'cancelled',
  expired: 'expired',
}

export const PRESETS: [Preset, string][] = [
  ['early', 'Early Bird'],
  ['ocip', 'OCIP for one LC'],
  ['discountVn', 'Discount % for Vietnamese delegates'],
  ['discountIdg', 'Discount % for IDG'],
  ['discountAmount', 'Discount fixed amount (VND)'],
  ['price', 'Fixed price'],
  ['custom', 'Custom'],
]

/* Registration answers, read-only. Loaded only when the admin opens the section; never logged. */
export const ANSWER_LABELS: [string, string][] = [
  ['date_of_birth', 'Date of birth'], ['gender', 'Gender'], ['gender_other', 'Gender (own words)'], ['id_number', 'National ID number'], ['social_link', 'Facebook link'],
  ['function', 'Function'], ['role', 'Role'], ['expected_role', 'Expected role'], ['why_attend', 'Why attend'], ['contribution', 'Contribution'],
  ['agenda_expectation', 'Agenda expectations'], ['tribe_expectation', 'Tribe expectations'], ['food_preference', 'Food preference'], ['medical', 'Medical conditions'],
  ['room_arrangement', 'Room arrangement'], ['emergency_contact', 'Emergency contact'], ['night_expectation', 'Night expectations'], ['night_suggestion', 'Night suggestion'],
  ['message', 'Message to the OC'], ['consent_at', 'Consent recorded at'],
]

/* The order window: everything about one order in one dialog. Facts, actions, files (with upload), answers (editable) and adjustments. */
export const CORE_FIELDS = ['full_name', 'email', 'phone', 'entity', 'nation', 'role', 'tshirt_size', 'arrival', 'departure']

export const LONG_FIELDS = new Set(['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'organizing_expectation', 'medical', 'emergency_contact', 'night_expectation', 'night_suggestion', 'join_fully_reason', 'newbie_letter', 'vat_information', 'message'])

export const HIDE_FIELDS = new Set(['consent', 'form', 'ack_english', 'package', 'voucher_code', 'half', 'group_code'])

export const FIELD_LABEL: Record<string, string> = {
  ...Object.fromEntries(ANSWER_LABELS),
  full_name: 'Full name', email: 'E-mail', phone: 'Phone', entity: 'Entity', nation: 'Nation', tshirt_size: 'T-shirt size', arrival: 'Arrival', departure: 'Departure',
  first_name: 'First name', surname: 'Surname', citizenship: 'Citizenship', aiesec_country: 'AIESEC country',
  arrive_date: 'Arrival date', arrive_time: 'Arrival time', leave_date: 'Departure date', leave_time: 'Departure time',
}

export const WARN_TEXT: Record<string, string> = {
  topup_needed: 'The new package costs more. An "extra payment" entry was added to Adjustments for the OC to collect.',
  refund_needed: 'The new package costs less. A "refund" entry was added to Adjustments for the OC to pay back.',
  amount_changed: 'The registration amount changed.',
  approved_amount_changed: 'This registration was already approved. Check the new amount before confirming payment.',
  voucher_dropped: 'The voucher no longer applies to the new package and was removed.',
}

/* Package names come from the catalogue the registrations list loads; an unknown id falls back to the id itself. */
export const PKG_NAMES: Record<string, string> = {}

export const ACT_TITLE: Record<Act, string> = {
  approve: 'Approve registration',
  reject: 'Reject registration',
  unreject: 'Re-open to review',
  'send-mail': 'Send payment mail',
  'send-reminder': 'Send payment reminder',
  'result-mail': 'Send result mail',
  unapprove: 'Send back to review',
  confirm: 'Confirm payment',
  'paid-mail': 'Send payment confirmed mail',
  cancel: 'Cancel registration',
}

export const ACT_HELP: Record<Act, string> = {
  approve: 'The registration moves to awaiting payment and the payment deadline starts now. No e-mail is sent: use Send payment mail when you are ready.',
  reject: 'Moves the registration to Rejected and frees the ID number and any held slot. No e-mail is sent automatically.',
  unreject: 'Moves the rejected registration back to In review if its ID number is not held by another live registration.',
  'send-mail': 'Sends the delegate the payment request with the bank details and a QR code for exactly this amount and transfer content. Nothing is sent until you press the button below.',
  'send-reminder': 'Sends the payment reminder with the bank details and QR code. Nothing is sent until you press the button below.',
  'result-mail': 'Sends the pass mail (with QR code, amount, transfer content and due date) for an approved registration, or the fail mail (no rejection reason) for a rejected registration. Nothing is sent until you confirm.',
  unapprove: 'Moves the registration back to review. The delegate can no longer pay until you approve it again.',
  confirm: 'Marks the registration paid and records your name, reference and note. No e-mail is sent automatically: use Send payment confirmed mail if needed.',
  'paid-mail': 'Sends the delegate a payment confirmation e-mail. Nothing is sent until you press the button below.',
  cancel: 'Moves the registration to Cancelled and frees its ID number and held slots. For a paid registration, a pending refund entry is added to Adjustments. No e-mail is sent.',
}

export const ATTACHMENT_KIND_LABEL: Record<string, string> = {
  vat_document: 'VAT invoice',
  vat_adjustment_record: 'VAT adjustment record',
  refund_proof: 'Refund proof',
  other_document: 'Other document',
}

export const MAIL_KEY = 'payment_request'

export const MAIL_TEMPLATES: [string, string][] = [
  ['payment_request', 'Payment request'],
  ['result_pass', 'Result: Pass (with QR)'],
  ['result_fail', 'Result: Fail'],
  ['payment_reminder', 'Payment reminder'],
  ['payment_confirmed', 'Payment confirmed'],
]

export const MAIL_TOKENS: [string, string][] = [
  ['{name}', 'Delegate name'],
  ['{code}', 'Registration code'],
  ['{amount}', 'Amount to pay'],
  ['{memo}', 'Transfer content'],
  ['{due_date}', 'Payment due date'],
  ['{qr}', 'Payment QR code image'],
  ['{result_badge}', 'Pass/Fail banner'],
  ['{fee_card}', 'Fee summary card'],
  ['{fee_north}', 'Early Bird fee, North'],
  ['{fee_south}', 'Early Bird fee, other regions'],
  ['{due_date_dmy}', 'Payment deadline (dd/mm/yyyy)'],
  ['{bank_name}', 'Bank name'],
  ['{qr_image}', 'Payment QR picture only'],
  ['{oc_phone}', 'OC phone number'],
  ['{checkin_code}', 'Check-in code (payment confirmed)'],
  ['{account_url}', 'Delegate account link'],
  ['{cta_banner}', 'Call-to-actions pill'],
  ['{fee_policy_here}', 'Fee policy HERE link'],
  ['{critical_notice}', 'Critical notice block'],
  ['{signature}', 'OC signature'],
]

export const KIND_LABEL: Record<string, string> = { late_fine: 'Late fine', cancellation: 'Cancellation', other: 'Other', package_refund: 'Package change: refund', package_topup: 'Package change: extra payment', refund: 'Refund', package_diff: 'Package change: extra payment', cancellation_fee: 'Cancellation fee', package_change: 'Package change (log only)' }

export const STATUS_LABEL: Record<string, string> = { pending: 'Pending', done: 'Done', recorded: 'Recorded', collected: 'Collected', refunded: 'Refunded', waived: 'Waived', voided: 'Voided' }

export const TIER_LABEL: Record<string, string> = { free: 'Free cancellation', half: '50% cancellation fee', full_fee: '100% fee (nothing to refund)' }

export const EMPTY_LINK = { name: '', baseUrl: 'https://aivconference.com/', source: '', medium: '', campaign: '', content: '', driveUrl: '', imageUrl: '', note: '' }
