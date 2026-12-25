import { useState } from 'react'
import { ACT_HELP, ACT_TITLE, SHOW_PAYMENT_MAILS } from '../constants'
import { mailCount, vnd, when } from '../format'
import { ApiError, api, errText, may } from '../session'
import { Act, Order } from '../types'
import { Modal, Status, unmailedPaid } from '../ui'

export function OrderActions({ order, onChanged }: { order: Order; onChanged: (msg: string) => void }) {
  const [dlg, setDlg] = useState<Act | null>(null)
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const base = `/api/admin/registrations/${encodeURIComponent(order.code)}`
  const st = order.stage
  const group = order.members ?? []
  const anyPaid = group.some((m) => m.paid)
  const isPaid = st === 'paid' || anyPaid // a partly paid Combo 3 is cancelled with a refund, like a paid registration
  const unmailed = unmailedPaid(order)
  const resultName = st === 'rejected' ? 'fail mail' : 'pass mail'
  /* Who a mail dialog will really write to, and the fee it is about. A Combo 3 is billed per member. */
  const targets = group.filter((m) => (dlg === 'paid-mail' ? m.paid && !m.paidMailAt : dlg === 'result-mail' && st !== 'rejected' ? !m.paid && !m.paymentMailAt : true))
  const billed = dlg === 'paid-mail' ? targets : group
  const groupFee = billed.every((m) => m.amount === billed[0]?.amount) && billed.length > 0 ? `${vnd(billed[0].amount)} per member (${billed.length} ${billed.length === 1 ? 'member' : 'members'})` : billed.map((m) => vnd(m.amount)).join(', ')
  const title = (act: Act) => (act === 'result-mail' ? `Send ${resultName}` : act === 'mark-result' ? `Mark ${resultName} as sent manually` : ACT_TITLE[act])
  /* "Mark as sent manually": the mail kind of each dialog, and what is already known about it (a system send or an earlier mark). */
  const markKind = (act: Act) => (act === 'mark-result' ? (st === 'rejected' ? 'result_fail' : 'result_pass') : act === 'mark-paid' ? 'payment_confirmed' : act === 'mark-request' ? 'payment_request' : null)
  const alreadySent = (act: Act): string => {
    const kind = markKind(act)
    if (!kind) return ''
    const mark = (order.mailMarks ?? []).filter((m) => m.kind === kind).sort((a, b) => b.lastAt.localeCompare(a.lastAt))[0]
    const system = kind === 'payment_confirmed' ? order.paidMailAt : kind === 'result_fail' ? order.resultMailAt : kind === 'payment_request' || kind === 'result_pass' ? order.paymentMailAt : null
    const date = system || mark?.lastAt
    return date ? when(date) : ''
  }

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
      else if (markKind(dlg)) await api('POST', `${base}/mail-sent`, { kind: markKind(dlg), confirm: true, ...(note.trim() ? { note: note.trim() } : {}) })
      else if (dlg === 'unapprove') await api('POST', `${base}/unapprove`, {})
      else if (dlg === 'unconfirm') {
        if (!note.trim()) {
          setErr('Enter a reason for sending it back.')
          setBusy(false)
          return
        }
        await api('POST', `${base}/unconfirm`, { reason: note.trim() })
      }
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
        approve: 'passed (no mail sent)',
        reject: 'marked Fail (no mail sent)',
        unreject: 're-opened to review',
        'send-mail': `payment mail sent to ${sentTo}`,
        'send-reminder': `payment reminder sent to ${sentTo}`,
        'result-mail': `${resultName} sent to ${sentTo}`,
        'paid-mail': `payment confirmed mail sent to ${sentTo}`,
        'mark-result': `${resultName} marked as sent manually (nothing was sent)`,
        'mark-paid': 'payment confirmed mail marked as sent manually (nothing was sent)',
        'mark-request': 'payment mail marked as sent manually (nothing was sent)',
        unapprove: 'sent back to review',
        confirm: 'confirmed as paid (no mail sent yet: use Send payment confirmed mail)',
        cancel: 'cancelled (no mail sent)',
        unconfirm: 'sent back to awaiting payment (no mail sent)',
      }
      onChanged(`${order.code}: ${done[dlg]}.`)
      close()
    } catch (x) {
      if (x instanceof ApiError && x.status === 409) {
        const m: Record<string, string> = {
          already_paid: 'This registration is already paid.',
          not_pending: 'This registration is not waiting for payment any more.',
          bank_unconfigured: 'The bank account is not set up, so no payment mail was sent.',
          vat_adjustment_missing: 'Attach a signed VAT adjustment record before cancelling or refunding a registration with a VAT invoice.',
        }
        setErr(m[x.code] ?? x.message)
      } else setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const canCancel = anyPaid || st === 'paid' ? may('payments.manage') : st === 'in_review' || st === 'awaiting_payment' ? may('orders.manage') : false
  return (
    <div className="adm-actions">
      {st === 'in_review' && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('approve')}>
            Pass
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('reject')}>
            Fail
          </button>
        </>
      )}
      {st === 'rejected' && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('result-mail')}>
            Send fail mail
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('mark-result')}>
            Mark as sent manually
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('unreject')}>
            Re-open to review
          </button>
        </>
      )}
      {st === 'awaiting_payment' && may('orders.manage') && (
        <>
          <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('result-mail')}>
            Send pass mail
          </button>
          <button type="button" className="adm-btn" onClick={() => setDlg('mark-result')}>
            Mark as sent manually
          </button>
          {!anyPaid && (
            <button type="button" className="adm-btn" onClick={() => setDlg('unapprove')}>
              Send back to review
            </button>
          )}
        </>
      )}
      {st === 'awaiting_payment' && may('payments.manage') && (
        <>
          {!group.length && (
            <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('confirm')}>
              Confirm payment
            </button>
          )}
          {SHOW_PAYMENT_MAILS && (
            <>
              <button type="button" className={mailCount(order) > 0 ? 'adm-btn' : 'adm-btn adm-primary'} onClick={() => setDlg('send-mail')}>
                {mailCount(order) > 0 ? `Send payment mail again (sent ×${mailCount(order)})` : 'Send payment mail'}
              </button>
              {mailCount(order) > 0 && (
                <button type="button" className="adm-btn" onClick={() => setDlg('send-reminder')}>
                  Send reminder
                </button>
              )}
              <button type="button" className="adm-btn" onClick={() => setDlg('mark-request')}>
                Mark as sent manually
              </button>
            </>
          )}
        </>
      )}
      {unmailed > 0 && may('payments.manage') && (
        <button type="button" className="adm-btn adm-primary" onClick={() => setDlg('paid-mail')}>
          {group.length ? `Send payment confirmed mail to all paid (${unmailed})` : 'Send payment confirmed mail'}
        </button>
      )}
      {unmailed > 0 && may('payments.manage') && (
        <button type="button" className="adm-btn" onClick={() => setDlg('mark-paid')}>
          Mark as sent manually
        </button>
      )}
      {st === 'paid' && !group.length && may('payments.manage') && (
        <button type="button" className="adm-btn" onClick={() => setDlg('unconfirm')}>
          Send back to awaiting payment
        </button>
      )}
      {canCancel && (
        <button type="button" className="adm-btn" onClick={() => setDlg('cancel')}>
          Cancel registration
        </button>
      )}
      {dlg && (
        <Modal title={title(dlg)} onClose={close}>
          <dl className="adm-dl">
            <dt>Code</dt>
            <dd>{order.code}</dd>
            <dt>Delegate</dt>
            <dd>{order.name}</dd>
            <dt>Amount</dt>
            <dd>{group.length ? groupFee || 'No member needs this mail' : vnd(order.amount)}</dd>
            {(dlg === 'send-mail' || dlg === 'send-reminder' || dlg === 'paid-mail' || dlg === 'result-mail') && (
              <>
                <dt>To</dt>
                <dd>{group.length ? targets.map((m) => m.email).join(', ') || 'No member needs this mail' : order.email}</dd>
              </>
            )}
            {(dlg === 'confirm' || dlg === 'send-mail') && !group.length && (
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
          {dlg === 'unconfirm' && (
            <>
              {order.paidMailAt && (
                <Status kind="info">A payment confirmed e-mail was sent on {when(order.paidMailAt)}. It cannot be recalled, so tell the delegate yourself.</Status>
              )}
              <label htmlFor="adm-act-note">Reason (required)</label>
              <input id="adm-act-note" value={note} required maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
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
          {markKind(dlg) && (
            <>
              {alreadySent(dlg) && <Status kind="info">This mail was already sent on {alreadySent(dlg)}. Marking it again only adds a line to the history.</Status>}
              <label htmlFor="adm-act-note">Note (optional, for example where you sent it from)</label>
              <input id="adm-act-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          {dlg === 'send-mail' && mailCount(order) > 0 && (
            <Status kind="info">
              A payment mail was already sent {mailCount(order)} {mailCount(order) === 1 ? 'time' : 'times'}
              {order.paymentMail?.lastAt ? `, last on ${when(order.paymentMail.lastAt)}` : ''}. Sending again gives the delegate another copy.
            </Status>
          )}
          {group.length > 0 && ['send-mail', 'send-reminder', 'result-mail', 'paid-mail'].includes(dlg) && (
            <Status kind="info">Combo 3: each member gets their own e-mail with their own share. Members who do not need it, or already got it, are skipped.</Status>
          )}
          <p className="adm-help">{ACT_HELP[dlg]}</p>
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button type="button" className={dlg === 'unconfirm' ? 'adm-btn' : 'adm-btn adm-primary'} onClick={run} disabled={busy || (dlg === 'unconfirm' && !note.trim()) || (group.length > 0 && (dlg === 'paid-mail' || dlg === 'result-mail') && targets.length === 0)}>
              {busy ? (dlg === 'send-mail' || dlg === 'send-reminder' ||dlg === 'paid-mail' || dlg === 'result-mail' ? 'Sending' : 'Saving') : dlg === 'send-mail' && mailCount(order) > 0 ? 'Send again' : title(dlg)}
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
