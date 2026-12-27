import { Act, Preset } from './types'

export const STAGES = [
  ['in_review', 'In review'],
  ['awaiting_payment', 'Awaiting payment'],
  ['paid', 'Paid'],
  ['rejected', 'Failed'],
  ['cancelled', 'Cancelled'],
  ['expired', 'Expired'],
] as const

export const STAGE_LABEL: Record<string, string> = Object.fromEntries(STAGES)

export const PRESETS: [Preset, string][] = [
  ['early', 'Early Bird'],
  ['ocip', 'OCIP for one LC'],
  ['discountVn', 'Discount % for Vietnamese delegates'],
  ['discountIdg', 'Discount % for IDG'],
  ['discountAmount', 'Discount fixed amount (VND)'],
  ['price', 'Fixed price'],
  ['custom', 'Custom'],
]

/* The IDG discount application, shown as its own block. */
export const DISCOUNT_LABELS: [string, string][] = [
  ['discount_apply', 'Applied for the 15% discount'], ['discount_reason', 'What makes you interested'], ['discount_support', 'How it would support participation'],
  ['discount_learning', 'Biggest learning in the past 6 months'], ['discount_contribution', 'Contribution or project'], ['discount_regular_fee', 'Able to join at the regular fee'],
]

/* Registration answers, read-only. Loaded only when the admin opens the section; never logged. */
export const ANSWER_LABELS: [string, string][] = [
  ['date_of_birth', 'Date of birth'], ['gender', 'Gender'], ['gender_other', 'Gender (own words)'], ['id_number', 'National ID number'], ['id_issue_date', 'Date of issue of your National ID No.'], ['vat_invoice', 'VAT invoice requested'], ['vat_information', 'VAT invoice details'], ['social_link', 'Facebook link'],
  ['function', 'Function'], ['role', 'Role'], ['expected_role', 'Expected role'], ['why_attend', 'Why attend'], ['contribution', 'Contribution'],
  ['agenda_expectation', 'Agenda expectations'], ['tribe_expectation', 'Tribe expectations'], ['food_preference', 'Food preference'], ['medical', 'Medical conditions'],
  ['room_arrangement', 'Room arrangement'], ['emergency_contact', 'Emergency contact'], ['night_expectation', 'Night activities expectations'], ['night_suggestion', 'Night activities suggestion'],
  ['half_transport', 'Transport to or from the venue (Half Delegate)'], ['logistics_needs', 'Logistical needs'], ['arrival_departure', 'Arrival or departure arrangements'],
  ['message', 'Message to the OC'], ['consent_at', 'Consent recorded at'],
]

/* The order window: everything about one order in one dialog. Facts, actions, files (with upload), answers (editable) and adjustments. */
export const CORE_FIELDS = ['full_name', 'email', 'phone', 'entity', 'nation', 'role', 'tshirt_size', 'arrival', 'departure']

export const LONG_FIELDS = new Set(['why_attend', 'contribution', 'agenda_expectation', 'tribe_expectation', 'organizing_expectation', 'medical', 'emergency_contact', 'night_expectation', 'night_suggestion', 'half_transport', 'logistics_needs', 'arrival_departure', 'join_fully_reason', 'newbie_letter', 'vat_information', 'message'])

export const HIDE_FIELDS = new Set(['consent', 'members', 'arrive_at', 'leave_at', 'form', 'ack_english', 'package', 'voucher_code', 'half', 'group_code'])

export const FIELD_LABEL: Record<string, string> = {
  ...Object.fromEntries(ANSWER_LABELS),
  full_name: 'Full name', email: 'E-mail', phone: 'Phone', entity: 'Entity', nation: 'Nation', tshirt_size: 'T-shirt size', arrival: 'Arrival', departure: 'Departure',
  lc_oe_ig: 'Local entity', first_name: 'First name', surname: 'Surname', citizenship: 'Citizenship', aiesec_country: 'AIESEC country',
  arrive_date: 'Arrival date', arrive_time: 'Arrival time', leave_date: 'Departure date', leave_time: 'Departure time',
  social_link: 'Social media link', social_platform: 'Social media used', social_platform_other: 'Other social media', commission: 'Commission',
  join_fully: 'Joining the whole conference', join_fully_reason: 'Availability', transport_support: 'Transport support', organizing_expectation: 'Organizing expectations',
  needs_visa: 'Needs a visa', needs_invitation_letter: 'Needs an invitation letter', visa_apply_place: 'Where they apply for the visa',
  accompany_preference: 'Who they travel with', newbie_letter: 'HR Approval letter uploaded', passport: 'Passport number', half: 'Half',
}

/* Stored codes that must never reach the screen as they are. */
export const VALUE_LABEL: Record<string, Record<string, string>> = {
  join_fully: { yes: 'Yes, the entire conference', other: 'No, only part of it' },
  newbie_letter: { yes: 'Yes', no: 'No' },
  half: { half1: 'First half', half2: 'Second half' },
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
  approve: 'Pass registration',
  reject: 'Fail registration',
  unreject: 'Re-open to review',
  'send-mail': 'Send payment mail',
  'send-reminder': 'Send payment reminder',
  'result-mail': 'Send pass or fail mail',
  unapprove: 'Send back to review',
  confirm: 'Confirm payment',
  'paid-mail': 'Send payment confirmed mail',
  'mark-result': 'Mark the result mail as sent manually',
  'mark-paid': 'Mark the payment confirmed mail as sent manually',
  'mark-request': 'Mark the payment mail as sent manually',
  cancel: 'Cancel registration',
  unconfirm: 'Send back to awaiting payment',
}

export const UNCONFIRM_HELP = 'The confirmation is removed and the registration returns to Awaiting payment. The check-in code stops working. No e-mail is sent.'

export const ACT_HELP: Record<Act, string> = {
  approve: 'The registration moves to awaiting payment and the payment deadline starts now. No e-mail is sent: use Send pass mail when you are ready.',
  reject: 'Moves the registration to Failed and frees the ID number and any held slot. No e-mail is sent automatically.',
  unreject: 'Moves the failed registration back to In review if its ID number is not held by another live registration.',
  'send-mail': 'Sends the delegate the payment request with the bank details and a QR code for exactly this amount and transfer content. Nothing is sent until you press the button below.',
  'send-reminder': 'Sends the payment reminder with the bank details and QR code. Nothing is sent until you press the button below.',
  'result-mail': 'Sends the pass mail (with payment details and due date) for a passed registration, or the fail mail (without a reason) for a failed one. Nothing is sent until you confirm.',
  unapprove: 'Moves the registration back to review. The delegate can no longer pay until you pass it again.',
  confirm: 'Marks the registration paid and records your name, reference and note. No e-mail is sent: use “Send payment confirmed mail” afterwards.',
  'paid-mail': 'Sends the delegate a payment confirmation e-mail (Combo 3: paid members still waiting for it). Nothing is sent until you press the button below.',
  'mark-result': 'Use this when you already sent this mail yourself, outside the system. It records who marked it and when. Nothing is sent, and you can still send the mail from here later.',
  'mark-paid': 'Use this when you already sent this mail yourself, outside the system. It records who marked it and when. Nothing is sent, and you can still send the mail from here later.',
  'mark-request': 'Use this when you already sent this mail yourself, outside the system. It records who marked it and when. Nothing is sent, and you can still send the mail from here later.',
  cancel: 'Moves the registration to Cancelled and frees its ID number and held slots. For a paid registration, a pending refund entry is added to Adjustments. No e-mail is sent.',
  unconfirm: UNCONFIRM_HELP,
}

export const ATTACHMENT_KIND_LABEL: Record<string, string> = {
  vat_document: 'VAT invoice',
  vat_adjustment_record: 'VAT adjustment record',
  refund_proof: 'Refund proof',
  other_document: 'Other document',
}

/* Payment request and payment reminder are hidden for now (the backend keeps them): set to true to bring back their tabs and send buttons. */
export const SHOW_PAYMENT_MAILS = false

export const MAIL_KEY = 'result_pass'

const ALL_MAIL_TEMPLATES: [string, string][] = [
  ['payment_request', 'Payment request'],
  ['result_pass', 'Result: Pass'],
  ['result_fail', 'Result: Fail'],
  ['payment_reminder', 'Payment reminder'],
  ['payment_confirmed', 'Payment confirmed'],
]
export const MAIL_TEMPLATES = ALL_MAIL_TEMPLATES.filter(([k]) => SHOW_PAYMENT_MAILS || (k !== 'payment_request' && k !== 'payment_reminder'))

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
  ['{account_url}', 'Delegate account link'],
  ['{cta_banner}', 'Call-to-actions pill'],
  ['{fee_policy_here}', 'Fee policy HERE link'],
  ['{critical_notice}', 'Critical notice block'],
  ['{signature}', 'OC signature'],
  ['{package_name}', 'Package name (for example Full, Half)'],
  ['{round_name}', 'Registration round name'],
  ['{lc}', 'LC/OE of the delegate'],
  ['{included_lines}', 'What the package includes (list items)'],
  ['{not_included_lines}', 'What the package does not include (list items)'],
  ['{per_person}', '" (per person)" for Combo 3, empty otherwise'],
  ['{due_line}', 'Payment deadline line (empty without a deadline)'],
  ['{late_fine_notice}', 'Late fine line of the critical notice (empty without fine or deadline)'],
  ['{newbie_notice}', 'HR approval letter line (newbies only)'],
  ['{transfer_format}', 'Transfer content format'],
  ['{oc_representative}', 'Sender name line (removed when not set)'],
  ['{proof_bullet}', 'Payment proof upload bullet (Vietnam delegates only, removed when no folder link is set)'],
  ['{group_url}', 'Official Delegates Group link'],
  ['{register_url}', 'Registration page link'],
  ['{stay_days}', 'Number of conference days: 3 for Half Delegate, 2 for Award Night only, 5 for every other package'],
]

export const KIND_LABEL: Record<string, string> = { late_fine: 'Late fine', cancellation: 'Cancellation', other: 'Other', package_refund: 'Package change: refund', package_topup: 'Package change: extra payment', refund: 'Refund', package_diff: 'Package change: extra payment', cancellation_fee: 'Cancellation fee', package_change: 'Package change (log only)' }

export const STATUS_LABEL: Record<string, string> = { pending: 'Pending', done: 'Done', recorded: 'Recorded', collected: 'Collected', refunded: 'Refunded', waived: 'Waived', voided: 'Voided' }

export const TIER_LABEL: Record<string, string> = { free: 'Free cancellation', half: '50% cancellation fee', full_fee: '100% fee (nothing to refund)' }

export const EMPTY_LINK = { name: '', baseUrl: 'https://aivconference.com/', source: '', medium: '', campaign: '', content: '', driveUrl: '', imageUrl: '', note: '' }
