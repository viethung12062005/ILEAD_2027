import { useState } from 'react'
import { ACT_HELP, ACT_TITLE } from '../constants'
import { mailCount, vnd, when } from '../format'
import { ApiError, api, errText, may } from '../session'
import { Act, Order } from '../types'
import { Modal, Status } from '../ui'

export function OrderActions({ order, onChanged }: { order: Order; onChanged: (msg: string) => void }) {
  const [dlg, setDlg] = useState<Act | null>(null)
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const base = `/api/admin/registrations/${encodeURIComponent(order.code)}`
  const st = order.stage
  const isPaid = st === 'paid'

  const close = () => {
    setDlg(null)
    setNote('')
    setReference('')
    setAmountInput('')
    setErr('')
  }

  const run = async () => {
    if (!dlg) return
    setBusy(true)
    setErr('')
    try {
      let sentTo = ''
      if (dlg === 'approve') await api('POST', `${base}/approve`, {})
      else if (dlg === 'reject') await api('POST', `${base}/reject`, note.trim() ? { reason: note.trim() } : {})
      else if (dlg === 'unreject') await api('POST', `${base}/unreject`, {})
      else if (dlg === 'send-mail') sentTo = (await api<{ to: string }>('POST', `${base}/payment-mail`, { confirm: true })).to
      else if (dlg === 'send-reminder') sentTo = (await api<{ to: string }>('POST', `${base}/payment-reminder`, { confirm: true })).to
      else if (dlg === 'result-mail') sentTo = (await api<{ to: string }>('POST', `${base}/result-mail`, { confirm: true })).to
      else if (dlg === 'paid-mail') sentTo = (await api<{ to: string }>('POST', `${base}/paid-mail`, { confirm: true })).to
      else if (dlg === 'unapprove') await api('POST', `${base}/unapprove`, {})
      else if (dlg === 'confirm') {
        const body: Record<string, string> = {}
        if (reference.trim()) body.reference = reference.trim()
        if (note.trim()) body.note = note.trim()
        await api('POST', `${base}/confirm`, body)
      } else if (dlg === 'cancel') {
        if (!note.trim()) {
          setErr('Enter a reason for cancelling.')
          setBusy(false)
          return
        }
        const body: Record<string, unknown> = { reason: note.trim() }
        if (amountInput.trim() !== '') {
          if (!/^\d+$/.test(amountInput.trim())) {
            setErr('Enter the amount as a whole number of VND, 0 or more.')
            setBusy(false)
            return
          }
          body[isPaid ? 'refundAmount' : 'feeAmount'] = Number(amountInput.trim())
        }
        await api('POST', `${base}/cancel`, body)
      }
      const done: Record<Act, string> = {
        approve: 'approved',
        reject: 'rejected (no mail sent)',
        unreject: 're-opened to review',
        'send-mail': `payment mail sent to ${sentTo}`,
        'send-reminder': `payment reminder sent to ${sentTo}`,
        'result-mail': `result mail sent to ${sentTo}`,
        'paid-mail': `payment confirmed mail sent to ${sentTo}`,
        unapprove: 'sent back to review',
        confirm: 'confirmed as paid (no mail sent)',
        cancel: 'cancelled (no mail sent)',
      }
      onChanged(`${order.code}: ${done[dlg]}.`)
      close()
    } catch (x) {
      if (x instanceof ApiError && x.status === 409) {
        const m: Record<string, string> = {
          already_paid: 'This registration is already paid.',
          not_pending: 'This registration is not waiting for payment any more.',
          bank_unconfigured: 'The bank account is not set up, so no payment mail was sent.',
          duplicate_id: 'Another live registration already uses this ID number.',
          vat_adjustment_missing: 'Attach a signed VAT adjustment record before cancelling or refunding a registration with a VAT invoice.',
        }
        setErr(m[x.code] ?? x.message)
      } else setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const canCancel = (st === 'in_review' || st === 'awaiting_payment') ? may('orders.manage') : st === 'paid' ? may('payments.manage') : false
  return (
    <div className="adm-actions">
      {st === 'in_review' && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('approve')}>
            Approve
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('reject')}>
            Reject
          </button>
        </>
      )}
      {st === 'rejected' && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('result-mail')}>
            Send fail mail
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('unreject')}>
            Re-open to review
          </button>
        </>
      )}
      {st === 'awaiting_payment' && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('result-mail')}>
            Send pass mail (with QR)
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('unapprove')}>
            Send back to review
          </button>
        </>
      )}
      {st === 'awaiting_payment' && may('payments.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('confirm')}>
            Confirm payment
          </button>
          <button type="button" className={mailCount(order) > 0 ? 'adm-btn' : 'adm-btn adm-primary'} onClick={() => setDlg('send-mail')}>
            {mailCount(order) > 0 ? `Send payment mail again (sent ×${mailCount(order)})` : 'Send payment mail'}
          </button>
          {mailCount(order) > 0 && (
            <button type="button" className="adm-btn" onClick={() => setDlg('send-reminder')}>
              Send reminder
            </button>
          )}
        </>
      )}
      {st === 'paid' && may('payments.manage') && (
        <button type="button" className="adm-btn" onClick={() => setDlg('paid-mail')}>
          Send payment confirmed mail
        </button>
      )}
      {canCancel && (
        <button type="button" className="adm-btn" onClick={() => setDlg('cancel')}>
          Cancel registration
        </button>
      )}
      {dlg && (
        <Modal title={ACT_TITLE[dlg]} onClose={close}>
          <dl className="adm-dl">
            <dt>Code</dt>
            <dd>{order.code}</dd>
            <dt>Delegate</dt>
            <dd>{order.name}</dd>
            <dt>Amount</dt>
            <dd>{vnd(order.amount)}</dd>
            {(dlg === 'send-mail' || dlg === 'send-reminder' || dlg === 'paid-mail' || dlg === 'result-mail') && (
              <>
                <dt>To</dt>
                <dd>{order.email}</dd>
              </>
            )}
            {(dlg === 'confirm' || dlg === 'send-mail') && (
              <>
                <dt>Transfer content</dt>
                <dd>{order.transferContent}</dd>
              </>
            )}
          </dl>
          {dlg === 'confirm' && (
            <>
              <label htmlFor="adm-act-ref">Bank reference (optional)</label>
              <input id="adm-act-ref" value={reference} maxLength={120} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
              <label htmlFor="adm-act-note">Note (optional)</label>
              <input id="adm-act-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          {dlg === 'reject' && (
            <>
              <label htmlFor="adm-act-note">Reason (optional, internal only)</label>
              <input id="adm-act-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          {dlg === 'cancel' && (
            <>
              <label htmlFor="adm-act-note">Reason (required)</label>
              <input id="adm-act-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
              <label htmlFor="adm-act-amt">{isPaid ? 'Refund amount in VND (leave blank for policy suggestion)' : 'Cancellation fee in VND (optional, 0 if free)'}</label>
              <input id="adm-act-amt" inputMode="numeric" value={amountInput} autoComplete="off" onChange={(e) => setAmountInput(e.target.value)} />
            </>
          )}
          {dlg === 'send-mail' && mailCount(order) > 0 && (
            <Status kind="info">
              A payment mail was already sent {mailCount(order)} {mailCount(order) === 1 ? 'time' : 'times'}
              {order.paymentMail?.lastAt ? `, last on ${when(order.paymentMail.lastAt)}` : ''}. Sending again gives the delegate another copy.
            </Status>
          )}
          <p className="adm-help">{ACT_HELP[dlg]}</p>
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button type="button" className="adm-btn adm-primary" onClick={run} disabled={busy}>
              {busy ? (dlg === 'send-mail' || dlg === 'send-reminder' ||dlg === 'paid-mail' || dlg === 'result-mail' ? 'Sending' : 'Saving') : dlg === 'send-mail' && mailCount(order) > 0 ? 'Send again' : ACT_TITLE[dlg]}
            </button>
            <button type="button" className="adm-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
