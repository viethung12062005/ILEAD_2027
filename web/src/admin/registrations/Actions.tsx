import { useState } from 'react'
import { ACT_HELP, ACT_TITLE } from '../constants'
import { mailCount, vnd, when } from '../format'
import { ApiError, api, errText, may } from '../session'
import { Act, Order } from '../types'
import { Modal, Status } from '../ui'

export function OrderActions({ order, onChanged }: { order: Order; onChanged: (msg: string) => void }) {
  const [dlg, setDlg] = useState<Act | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const base = `/api/admin/registrations/${encodeURIComponent(order.code)}`
  const close = () => {
    setDlg(null)
    setNote('')
    setErr('')
  }
  const run = async () => {
    if (!dlg) return
    setBusy(true)
    setErr('')
    try {
      let sentTo = ''
      if (dlg === 'approve') await api('POST', `${base}/approve`, {})
      else if (dlg === 'send-mail') sentTo = (await api<{ to: string }>('POST', `${base}/payment-mail`, { confirm: true })).to
      else if (dlg === 'unapprove') await api('POST', `${base}/unapprove`, {})
      else if (dlg === 'confirm') await api('POST', `${base}/confirm`, note.trim() ? { note: note.trim() } : {})
      else await api('POST', `${base}/cancel-request/decide`, { decision: dlg === 'cancel-approved' ? 'approved' : 'declined', ...(note.trim() ? { note: note.trim() } : {}) })
      const done: Record<Act, string> = {
        approve: 'approved',
        'send-mail': `payment mail sent to ${sentTo}`,
        unapprove: 'sent back to review',
        confirm: 'confirmed as paid',
        'cancel-approved': 'cancellation request approved',
        'cancel-declined': 'cancellation request declined',
      }
      onChanged(`${order.code}: ${done[dlg]}.`)
      close()
    } catch (x) {
      if (x instanceof ApiError && x.status === 409) {
        const m: Record<string, string> = {
          already_paid: 'This registration is already paid.',
          not_pending: 'This registration is not waiting for payment any more.',
          bank_unconfigured: 'The bank account is not set up, so no payment mail was sent.',
          already_decided: 'This request was already decided.',
        }
        setErr(m[x.code] ?? x.message)
      } else setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  const st = order.stage
  const pendingCancel = order.cancelRequestStatus === 'pending'
  const withNote = dlg === 'confirm' || dlg === 'cancel-approved' || dlg === 'cancel-declined'
  return (
    <div className="adm-actions">
      {st === 'in_review' && may('orders.manage') && (
        <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('approve')}>
          Approve
        </button>
      )}
      {st === 'awaiting_payment' && may('orders.manage') && (
        <button type="button" className="adm-btn" onClick={() => setDlg('unapprove')}>
          Send back to review
        </button>
      )}
      {(st === 'awaiting_payment' || st === 'proof_submitted' || st === 'overdue') && may('payments.manage') && (
        <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('confirm')}>
          Confirm payment
        </button>
      )}
      {st === 'awaiting_payment' && may('payments.manage') && (
        <button type="button" className={mailCount(order) > 0 ? 'adm-btn' : 'adm-btn adm-primary'} onClick={() => setDlg('send-mail')}>
          {mailCount(order) > 0 ? `Send payment mail again (sent ×${mailCount(order)})` : 'Send payment mail'}
        </button>
      )}
      {pendingCancel && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn" onClick={() => setDlg('cancel-approved')}>
            Approve cancellation
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('cancel-declined')}>
            Decline cancellation
          </button>
        </>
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
            {dlg === 'send-mail' && (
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
            {dlg.startsWith('cancel') && order.cancelRequestReason && (
              <>
                <dt>Reason given</dt>
                <dd>{order.cancelRequestReason}</dd>
              </>
            )}
          </dl>
          {withNote && (
            <>
              <label htmlFor="adm-act-note">Note (optional)</label>
              <input id="adm-act-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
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
              {busy ? (dlg === 'send-mail' ? 'Sending' : 'Saving') : dlg === 'send-mail' && mailCount(order) > 0 ? 'Send again' : ACT_TITLE[dlg]}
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
