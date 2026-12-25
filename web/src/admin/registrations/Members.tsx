import { useState } from 'react'
import { UNCONFIRM_HELP } from '../constants'
import { marksOf, vnd, when } from '../format'
import { api, errText, may } from '../session'
import { MailKind, MemberPayment, Order } from '../types'
import { CopyButton, Modal, Status } from '../ui'

const at = (v: number | string) => when(Number(v))

/* Combo 3: each member pays their own share, is confirmed on their own, and is mailed only when an admin sends it. */
function ByHand({ order, kind, position }: { order: Order; kind: MailKind; position: number }) {
  const m = marksOf(order, kind, position)
  return m ? <span className="adm-sub"> Marked as sent manually by {m.lastBy}, {when(m.lastAt)}</span> : null
}

export function MemberPayments({ order, onChanged }: { order: Order; onChanged: (msg: string) => void }) {
  const [pick, setPick] = useState<MemberPayment | null>(null)
  const [mailTo, setMailTo] = useState<MemberPayment | null>(null)
  const [paidTo, setPaidTo] = useState<MemberPayment | null>(null)
  const [undo, setUndo] = useState<MemberPayment | null>(null)
  const [reason, setReason] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const members = order.members ?? []
  if (!members.length) return null
  const waiting = order.stage === 'awaiting_payment'
  const canConfirm = waiting && may('payments.manage')
  const canSend = waiting && may('orders.manage')
  const canMailPaid = (waiting || order.stage === 'paid') && may('payments.manage')
  const canUndo = canMailPaid // paid members of a partly or fully paid registration
  const base = `/api/admin/registrations/${encodeURIComponent(order.code)}/members`

  const close = () => {
    setPick(null)
    setMailTo(null)
    setPaidTo(null)
    setUndo(null)
    setReason('')
    setReference('')
    setNote('')
    setErr('')
  }

  const confirm = async () => {
    if (!pick) return
    setBusy(true)
    setErr('')
    try {
      const body: Record<string, string> = {}
      if (reference.trim()) body.reference = reference.trim()
      if (note.trim()) body.note = note.trim()
      await api('POST', `${base}/${pick.position}/confirm`, body)
      onChanged(`${order.code}: ${pick.name} confirmed as paid (no mail sent yet: use Send payment confirmed mail).`)
      close()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const send = async () => {
    if (!mailTo) return
    setBusy(true)
    setErr('')
    try {
      await api('POST', `${base}/${mailTo.position}/result-mail`, { confirm: true })
      onChanged(`${order.code}: pass mail sent to ${mailTo.email}.`)
      close()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const sendPaid = async () => {
    if (!paidTo) return
    setBusy(true)
    setErr('')
    try {
      await api('POST', `${base}/${paidTo.position}/paid-mail`, { confirm: true })
      onChanged(`${order.code}: payment confirmed mail sent to ${paidTo.email}.`)
      close()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const sendBack = async () => {
    if (!undo) return
    setBusy(true)
    setErr('')
    try {
      await api('POST', `${base}/${undo.position}/unconfirm`, { reason: reason.trim() })
      onChanged(`${order.code}: ${undo.name} sent back to awaiting payment (no mail sent).`)
      close()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const details = (m: MemberPayment) => (
    <>
      <dt>Member</dt>
      <dd>{m.name}</dd>
      <dt>To</dt>
      <dd>{m.email}</dd>
      <dt>Amount</dt>
      <dd>{vnd(m.amount)}</dd>
      <dt>Transfer content</dt>
      <dd>{m.transferContent}</dd>
    </>
  )

  return (
    <section className="adm-members">
      <h3>
        Paid {members.filter((m) => m.paid).length} of {members.length}
      </h3>
      <ul>
        {members.map((m) => (
          <li key={m.position} aria-label={`Member ${m.position}: ${m.name}`}>
            <div className="adm-member-head">
              <strong>
                Member {m.position}: {m.name}
              </strong>
              <span className={m.paid ? 'adm-chip adm-chip-ok' : 'adm-chip adm-chip-warn'}>
                {m.paid ? `Paid${m.paidAt ? ` ${at(m.paidAt)}` : ''}` : waiting ? 'Waiting for payment' : 'Not paid'}
              </span>
            </div>
            <div className="adm-sub">{m.email}</div>
            <dl className="adm-dl">
              <dt>Fee</dt>
              <dd>{vnd(m.amount)}</dd>
              <dt>Transfer content</dt>
              <dd>
                {m.transferContent}
                <CopyButton text={m.transferContent} label={`transfer content of ${m.name}`} />
              </dd>
              <dt>Pass mail</dt>
              <dd>
                {m.paymentMailAt ? `Sent by system, ${at(m.paymentMailAt)}` : marksOf(order, 'result_pass', m.position) ? '' : 'Not sent'}
                <ByHand order={order} kind="result_pass" position={m.position} />
              </dd>
              <dt>Payment confirmed mail</dt>
              <dd>
                {m.paidMailAt ? `Sent by system, ${at(m.paidMailAt)}` : m.paid && !marksOf(order, 'payment_confirmed', m.position) ? <span className="adm-chip adm-chip-warn">Not sent</span> : m.paid ? '' : 'After payment is confirmed'}
                <ByHand order={order} kind="payment_confirmed" position={m.position} />
              </dd>
              {m.confirmedBy && (
                <>
                  <dt>Confirmed by</dt>
                  <dd>{m.confirmedBy}</dd>
                </>
              )}
            </dl>
            {m.paid && canUndo && (
              <div className="adm-actions">
                {!m.paidMailAt && (
                  <button type="button" className="adm-btn adm-primary" onClick={() => setPaidTo(m)}>
                    Send payment confirmed mail
                  </button>
                )}
                <button type="button" className="adm-btn" onClick={() => setUndo(m)}>
                  Send back to awaiting payment
                </button>
              </div>
            )}
            {!m.paid && (canSend || canConfirm) && (
              <div className="adm-actions">
                {canSend && (
                  <button type="button" className={m.paymentMailAt ? 'adm-btn' : 'adm-btn adm-primary'} onClick={() => setMailTo(m)}>
                    {m.paymentMailAt ? 'Resend pass mail' : 'Send pass mail'}
                  </button>
                )}
                {canConfirm && (
                  <button type="button" className="adm-btn" onClick={() => setPick(m)}>
                    Confirm payment
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {mailTo && (
        <Modal title={mailTo.paymentMailAt ? 'Resend pass mail' : 'Send pass mail'} onClose={close}>
          <dl className="adm-dl">{details(mailTo)}</dl>
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => void send()}>
              {busy ? 'Sending' : mailTo.paymentMailAt ? 'Resend pass mail' : 'Send pass mail'}
            </button>
            <button type="button" className="adm-btn" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {paidTo && (
        <Modal title="Send payment confirmed mail" onClose={close}>
          <dl className="adm-dl">{details(paidTo)}</dl>
          <p className="adm-help">Sends the payment confirmed e-mail to this member only, once. Nothing is sent until you press the button below.</p>
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => void sendPaid()}>
              {busy ? 'Sending' : 'Send payment confirmed mail'}
            </button>
            <button type="button" className="adm-btn" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {undo && (
        <Modal title={`Send back to awaiting payment: ${undo.name}`} onClose={close}>
          <dl className="adm-dl">{details(undo)}</dl>
          {undo.paidMailAt && <Status kind="info">A payment confirmed e-mail was sent on {at(undo.paidMailAt)}. It cannot be recalled, so tell the delegate yourself.</Status>}
          <label htmlFor="adm-member-reason">Reason (required)</label>
          <input id="adm-member-reason" value={reason} required maxLength={500} autoComplete="off" onChange={(e) => setReason(e.target.value)} />
          <p className="adm-help">Only this member is affected. {UNCONFIRM_HELP}</p>
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button type="button" className="adm-btn" disabled={busy || !reason.trim()} onClick={() => void sendBack()}>
              {busy ? 'Saving' : 'Send back to awaiting payment'}
            </button>
            <button type="button" className="adm-btn" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {pick && (
        <Modal title={`Confirm payment: ${pick.name}`} onClose={close}>
          <dl className="adm-dl">{details(pick)}</dl>
          <label htmlFor="adm-member-ref">Bank reference (optional)</label>
          <input id="adm-member-ref" value={reference} maxLength={120} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
          <label htmlFor="adm-member-note">Note (optional)</label>
          <input id="adm-member-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
          <Status kind="info">Marks this member paid. No e-mail is sent: use Send payment confirmed mail afterwards. To undo it, use Send back to awaiting payment.</Status>
          {err && <Status kind="error">{err}</Status>}
          <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Saving' : 'Confirm payment'}
          </button>
        </Modal>
      )}
    </section>
  )
}
