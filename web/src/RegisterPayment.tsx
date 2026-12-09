import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, apiJson, apiUpload } from './api'

/* Payment step of the Register page: transfer details, QR, proof upload, ID photo uploads and the live status.
   Manual flow: the delegate transfers, uploads a proof, the OC F&L team confirms after checking the bank statement. */

export type PaymentInfo = {
  method?: string
  amount?: number
  currency?: string
  orderCurrency?: string
  bank?: string
  accountNo?: string
  accountName?: string
  beneficiary?: string
  reference?: string
  transferContent?: string
  qrUrl?: string | null
  detailsByEmail?: boolean
  message?: string
  holdDays?: number
  expiresAt?: number
}

export type OrderInfo = { code: string; amount: number; status: string; stage: string; expiresAt?: number; packageId?: string | null; voucherCode?: string | null }
export type Session = { code: string; pollToken: string; plan?: PlanItem[]; idg?: boolean; people?: number; finished?: boolean }
/* One planned ID photo upload. The plan (without the File objects) is kept in sessionStorage with the order token, so a refreshed page knows what is
   still missing and asks for exactly those files again. kind is the API kind: id_front, id_back, id_front_2 ... id_back_3. */
export type PlanItem = { id: number; kind: string; label: string; name: string; done: boolean }
export type PendingFile = PlanItem & { file?: File; type?: string; state: 'waiting' | 'sending' | 'done' | 'error' | 'missing'; progress: number; error?: string }

export const SESSION_KEY = 'ilead27.order'
const vnd = (n: number) => `${n.toLocaleString('en-US')} VND`

const STAGES: Record<string, string> = {
  awaiting_payment: 'Awaiting payment',
  proof_submitted: 'Proof received, waiting for confirmation',
  paid: 'Payment confirmed',
  submitted_to_host: 'Submitted to the host platform',
  expired: 'Expired',
  review: 'Under review',
  pending: 'Awaiting payment',
}
const DONE_STAGES = ['paid', 'submitted_to_host', 'expired']

const PROOF_TYPES = ['image/jpeg', 'image/png', 'application/pdf']
export const MAX_PROOF = 5 * 1024 * 1024

/* The server decides by the first bytes, so the declared type must match them. */
export async function sniffType(file: File): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length > 5 && String.fromCharCode(b[0], b[1], b[2], b[3], b[4]) === '%PDF-') return 'application/pdf'
  return null
}

const UPLOAD_ERR: Record<string, string> = {
  file_too_large: 'This file is too large.',
  unsupported_media_type: 'Only JPG, PNG or PDF files are accepted.',
  type_mismatch: 'This file does not look like a JPG, PNG or PDF. Choose another file.',
  too_many_files: 'The maximum number of files for this order has been reached. Contact the OC team if you need to send another.',
  empty_file: 'This file is empty.',
  rate_limited: 'Too many uploads. Wait a few minutes and try again.',
  unconfigured: 'File upload is not available right now. Try again later or contact the OC team.',
}
export const uploadMessage = (e: unknown) => (e instanceof ApiError ? UPLOAD_ERR[e.code] ?? e.message : 'Upload failed. Try again.')

/* Submitting screen: shown from the moment the delegate presses Register until the order exists AND every ID photo is uploaded.
   There is no success message before that. Each file has its own progress and its own retry. */
export function Submitting({ code, creating, files, error, onRetry, onPick }: {
  code: string | null
  creating: boolean
  files: PendingFile[]
  error: string
  onRetry: (id: number) => void
  onPick: (id: number, file: File | undefined) => void
}) {
  const done = files.filter((f) => f.state === 'done').length
  const total = files.length
  const part = files.reduce((a, f) => a + (f.state === 'done' ? 1 : f.state === 'sending' ? f.progress : 0), 0)
  const overall = creating ? 0.02 : (1 + part) / (1 + total)
  const failed = files.some((f) => f.state === 'error')
  return (
    <div className="submitting">
      <h3>Submitting your registration</h3>
      <progress value={overall} max={1} aria-label="Overall progress" />
      <p aria-live="polite" role="status">
        {creating && 'Creating your order'}
        {!creating && total === 0 && 'Order created.'}
        {!creating && total > 0 && done < total && `Order ${code} created. Uploading ID photos: ${done} of ${total} done.`}
        {!creating && total > 0 && done === total && `All ${total} ID photos uploaded.`}
      </p>
      {error && <p className="field-err" role="alert">{error}</p>}
      {total > 0 && (
        <ul className="files">
          {files.map((f) => (
            <li key={f.id}>
              <span>{f.label}: {f.name}</span>
              {f.state === 'sending' && <progress value={f.progress} max={1} aria-label={`Uploading ${f.name}`} />}
              <span aria-live="polite" className={f.state === 'error' ? 'field-err' : 'hint'}>
                {f.state === 'waiting' && 'Waiting'}
                {f.state === 'sending' && `${Math.round(f.progress * 100)}%`}
                {f.state === 'done' && 'Uploaded'}
                {f.state === 'error' && (f.error || 'Failed')}
                {f.state === 'missing' && 'Choose this file again to finish'}
              </span>
              {f.state === 'error' && <button type="button" className="btn-outline" onClick={() => onRetry(f.id)}>Try again</button>}
              {f.state === 'missing' && (
                <input type="file" accept=".jpg,.jpeg,.png,.pdf" aria-label={`Choose ${f.label} again`} onChange={(e) => { onPick(f.id, e.target.files?.[0]); e.target.value = '' }} />
              )}
            </li>
          ))}
        </ul>
      )}
      {!creating && done < total && (
        <p className="hint">
          Your registration is already created. Keep this page open until every photo shows Uploaded{failed ? ', and try the failed ones again' : ''}. You see the payment details as soon as the last photo is in.
        </p>
      )}
    </div>
  )
}

function CopyRow({ label, value, announce }: { label: string; value: string; announce: (t: string) => void }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      announce(`${label} copied`)
    } catch {
      announce(`Could not copy ${label.toLowerCase()}. Select the text and copy it by hand.`)
    }
  }
  return (
    <div className="kv">
      <dt>{label}</dt>
      <dd>{value}</dd>
      <button type="button" className="btn-outline" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
        Copy
      </button>
    </div>
  )
}

export function Payment({
  session,
  idg,
  initialPayment,
  initialOrder,
  holdDays,
  files,
  onRetryFile,
  onForget,
  onDone,
  people,
}: {
  session: Session
  idg: boolean
  initialPayment: PaymentInfo | null
  initialOrder: OrderInfo | null
  holdDays: number
  files: PendingFile[]
  onRetryFile: (id: number) => void
  onForget: () => void
  onDone: () => void
  people: number
}) {
  const [payment, setPayment] = useState<PaymentInfo | null>(initialPayment)
  const [stage, setStage] = useState<string>(initialOrder?.stage ?? 'awaiting_payment')
  const [amount, setAmount] = useState<number | null>(initialOrder?.amount ?? initialPayment?.amount ?? null)
  const [expiresAt, setExpiresAt] = useState<number | undefined>(initialOrder?.expiresAt ?? initialPayment?.expiresAt)
  const [copied, setCopied] = useState('')
  const [proof, setProof] = useState<{ state: 'idle' | 'sending' | 'done' | 'error'; progress: number; message: string }>({ state: 'idle', progress: 0, message: '' })
  const [pollError, setPollError] = useState(false)
  const delay = useRef(15000)
  const timer = useRef<number | undefined>(undefined)
  const alive = useRef(true)
  const headers = { 'X-Order-Token': session.pollToken }

  const poll = useCallback(async () => {
    window.clearTimeout(timer.current)
    if (!alive.current) return
    let next = delay.current
    try {
      const r = await apiJson<{ order: { stage: string; amount: number; expiresAt?: number } }>('GET', `/api/orders/${encodeURIComponent(session.code)}/status`, undefined, { 'X-Order-Token': session.pollToken })
      if (!alive.current) return
      setStage(r.order.stage)
      setAmount(r.order.amount)
      setExpiresAt(r.order.expiresAt)
      setPollError(false)
      delay.current = 15000
      next = 15000
      if (DONE_STAGES.includes(r.order.stage)) return
    } catch (e) {
      if (!alive.current) return
      setPollError(true)
      if (e instanceof ApiError && e.status === 404) return // the order is gone: stop asking
      delay.current = Math.min(delay.current * 2, 120000)
      next = delay.current
    }
    if (document.visibilityState === 'visible') timer.current = window.setTimeout(poll, next)
  }, [session.code, session.pollToken])

  useEffect(() => {
    alive.current = true
    poll()
    const onVis = () => {
      if (document.visibilityState === 'visible') poll()
      else window.clearTimeout(timer.current)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      alive.current = false
      window.clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [poll])

  /* After a refresh the payment block is fetched again with the order token. */
  useEffect(() => {
    if (payment) return
    apiJson<{ payment: PaymentInfo | null }>('GET', `/api/orders/${encodeURIComponent(session.code)}/payment`, undefined, { 'X-Order-Token': session.pollToken })
      .then((r) => alive.current && setPayment(r.payment))
      .catch(() => undefined)
  }, [payment, session.code, session.pollToken])

  const announce = (t: string) => {
    setCopied('')
    window.setTimeout(() => setCopied(t), 30)
  }

  const sendProof = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_PROOF) return setProof({ state: 'error', progress: 0, message: 'This file is larger than 5 MB.' })
    const type = await sniffType(file)
    if (!type || !PROOF_TYPES.includes(type)) return setProof({ state: 'error', progress: 0, message: 'Choose a JPG, PNG or PDF file.' })
    setProof({ state: 'sending', progress: 0, message: '' })
    try {
      await apiUpload(`/api/orders/${encodeURIComponent(session.code)}/files/payment_proof`, file, type, headers, (f) => setProof({ state: 'sending', progress: f, message: '' }))
      setProof({ state: 'done', progress: 1, message: 'Payment proof uploaded.' })
      setStage((s) => (s === 'awaiting_payment' ? 'proof_submitted' : s))
      delay.current = 15000
      poll()
    } catch (e) {
      setProof({ state: 'error', progress: 0, message: uploadMessage(e) })
    }
  }

  const unpaid = stage === 'awaiting_payment' || stage === 'proof_submitted'
  const label = STAGES[stage] ?? stage
  const days = payment?.holdDays ?? holdDays
  const until = expiresAt ? new Date(Number(expiresAt)).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''

  return (
    <div className="pay">
      <h2>Payment</h2>
      <p className="badge-row">
        <span className="badge" data-stage={stage}>
          {label}
        </span>
        <span className="hint" aria-live="polite">
          {pollError ? 'Status could not be refreshed. We will try again.' : ''}
        </span>
      </p>
      <p>
        Order code <strong>{session.code}</strong>. Keep it: you need it if you contact the OC team.
      </p>

      {stage === 'expired' && (
        <p className="notice" role="status">
          This order expired and its voucher slot was released. You can start a new registration.
        </p>
      )}
      {(stage === 'paid' || stage === 'submitted_to_host') && (
        <p role="status">
          Your payment is confirmed. A confirmation e-mail with your check-in code has been sent to you.
        </p>
      )}

      {unpaid && !idg && (
        <p className="notice" role="note">
          Payment is part of registering. Pay now with the details below: your place is not secured until the OC confirms your transfer.{people > 1 ? ` One payment covers all ${people} members.` : ''}
        </p>
      )}
      {unpaid && idg && (
        <p role="note">
          You can pay later: the same details are in the e-mail we sent you, and the order is held for {days} days. When you have paid, upload the proof below.
        </p>
      )}
      {unpaid && payment && (
        <>
          {amount != null && (
            <p className="pay-amount">
              Amount to pay: <strong>{vnd(amount)}</strong>
            </p>
          )}
          {payment.qrUrl && (
            <figure className="qr">
              <img src={payment.qrUrl} width={280} height={280} alt={`VietQR code for order ${session.code}, ${vnd(amount ?? 0)}. The bank details are listed below.`} />
              <figcaption className="hint">Scan with your banking app. The amount and transfer content are filled in.</figcaption>
            </figure>
          )}
          {payment.detailsByEmail && <p>{payment.message || 'Payment details will be sent to you by e-mail.'}</p>}
          <dl className="bank">
            {amount != null && <CopyRow label="Amount" value={String(amount)} announce={announce} />}
            {(payment.beneficiary || payment.accountName) && (
              <div className="kv kv-plain">
                <dt>{idg ? 'Beneficiary' : 'Account name'}</dt>
                <dd>{payment.beneficiary || payment.accountName}</dd>
              </div>
            )}
            {payment.bank && (
              <div className="kv kv-plain">
                <dt>Bank</dt>
                <dd>{payment.bank}</dd>
              </div>
            )}
            {payment.accountNo && <CopyRow label="Account number" value={payment.accountNo} announce={announce} />}
            {payment.reference && (
              <div className="kv kv-plain">
                <dt>Reference</dt>
                <dd>{payment.reference}</dd>
              </div>
            )}
            {payment.transferContent && <CopyRow label="Transfer content" value={payment.transferContent} announce={announce} />}
          </dl>
          <p className="hint">
            Type the transfer content exactly as shown. The amount above is in VND.
          </p>
          <p className="sr-only" aria-live="polite" role="status">
            {copied}
          </p>
          <p className="copied" aria-hidden="true">
            {copied}
          </p>
          <p>
            We hold your registration for {days} days{until ? ` (until ${until})` : ''}. After you pay, upload a screenshot or PDF of the transfer below. The OC F&amp;L
            team confirms your payment after checking the bank statement, so this can take some time.
          </p>

          <div className="upload">
            <label htmlFor="proof-file" className="upload-label">
              {proof.state === 'done' || stage === 'proof_submitted' ? 'Upload another proof (replace or add)' : 'Payment proof (JPG, PNG or PDF, up to 5 MB)'}
            </label>
            <input id="proof-file" type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" disabled={proof.state === 'sending'} onChange={(e) => { void sendProof(e.target.files?.[0]); e.target.value = '' }} />
            {proof.state === 'sending' && <progress value={proof.progress} max={1} aria-label="Upload progress" />}
            <p className={proof.state === 'error' ? 'field-err' : 'hint'} role={proof.state === 'error' ? 'alert' : 'status'} aria-live="polite">
              {proof.state === 'sending' && `Uploading ${Math.round(proof.progress * 100)}%`}
              {proof.state !== 'sending' && proof.message}
            </p>
            {stage === 'proof_submitted' && <p role="status">Waiting for confirmation. You can close this page: we will e-mail you when it is confirmed.</p>}
          </div>
        </>
      )}

      {files.length > 0 && files.every((f) => f.state === 'done') && <p className="hint">All {files.length} ID photos are uploaded.</p>}
      {files.some((f) => f.state !== 'done') && (
        <p className="field-err" role="alert">
          Some ID photos are not uploaded yet.{' '}
          <button type="button" className="link-btn" onClick={() => files.filter((f) => f.state === 'error').forEach((f) => onRetryFile(f.id))}>Try again</button>
        </p>
      )}

      {idg && unpaid && (
        <p>
          <button type="button" className="btn-primary" onClick={onDone}>
            Done
          </button>
        </p>
      )}
      {(idg || DONE_STAGES.includes(stage)) && (
        <p>
          <button type="button" className="link-btn" onClick={onForget}>
            Start a new registration
          </button>
        </p>
      )}
    </div>
  )
}
