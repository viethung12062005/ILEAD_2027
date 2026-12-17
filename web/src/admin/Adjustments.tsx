import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { KIND_LABEL, STATUS_LABEL, TIER_LABEL } from './constants'
import { adjError, readBy, saveBy, vnd, when } from './format'
import { ApiError, api, errText, may } from './session'
import { Adj, Suggestions } from './types'
import { Modal, Status } from './ui'

export function AdjustmentActions({ a, onChanged }: { a: Adj; onChanged: (m: string) => void }) {
  const [dlg, setDlg] = useState<'void' | 'edit' | null>(null)
  const [by, setBy] = useState(readBy)
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState(String(a.amount))
  const [status, setStatus] = useState<string>(a.status)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const close = () => {
    setDlg(null)
    setErr('')
  }
  const go = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setErr('')
    try {
      await fn()
      setDlg(null)
      onChanged(done)
    } catch (x) {
      setErr(adjError(x))
    } finally {
      setBusy(false)
    }
  }
  const needBy = () => {
    const n = by.trim()
    if (!n) throw new ApiError(0, 'by', 'Enter your name.')
    saveBy(n)
    return n
  }
  const voided = a.status === 'voided'
  const logOnly = a.kind === 'package_change'
  return (
    <div className="adm-actions">
      {!voided && !logOnly && may('payments.manage') && (
        <button type="button" className="adm-btn adm-small" onClick={() => setDlg('edit')}>
          Edit<span className="adm-vh"> case {a.id}</span>
        </button>
      )}
      {!voided && may('payments.manage') && (
        <button type="button" className="adm-btn adm-small" onClick={() => setDlg('void')}>
          Void<span className="adm-vh"> case {a.id}</span>
        </button>
      )}
      {!a.notifiedAt && !logOnly && may('payments.manage') && (
        <button
          type="button"
          className="adm-btn adm-small"
          disabled={busy}
          onClick={() => go(async () => api('POST', `/api/admin/adjustments/${encodeURIComponent(a.id)}/notified`, { by: readBy() || undefined }), 'Marked as notified (no e-mail is sent by the system).')}
        >
          Mark notified<span className="adm-vh"> for case {a.id}</span>
        </button>
      )}
      {dlg === 'void' && (
        <Modal title="Void this case" onClose={close}>
          <p>
            {KIND_LABEL[a.kind]} for {a.orderCode}, {vnd(a.amount)}. The case stays in the history with your reason. Voiding does not return a released voucher slot.
          </p>
          <label htmlFor="adm-void-reason">Reason (required)</label>
          <textarea id="adm-void-reason" value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
          <label htmlFor="adm-void-by">Your name</label>
          <input id="adm-void-by" value={by} maxLength={80} autoComplete="off" onChange={(e) => setBy(e.target.value)} />
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button
              type="button"
              className="adm-btn adm-primary"
              disabled={busy}
              onClick={() =>
                go(async () => {
                  if (!reason.trim()) throw new ApiError(0, 'reason', 'Enter a reason.')
                  await api('POST', `/api/admin/adjustments/${encodeURIComponent(a.id)}/void`, { reason: reason.trim(), by: needBy() })
                }, 'Case voided and kept in the history.')
              }
            >
              {busy ? 'Saving' : 'Void case'}
            </button>
            <button type="button" className="adm-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {dlg === 'edit' && (
        <Modal title="Edit case" onClose={close}>
          <label htmlFor="adm-edit-amount">Amount (VND)</label>
          <input id="adm-edit-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <p className="adm-help">The suggested amount ({a.suggestedAmount == null ? 'none' : vnd(a.suggestedAmount)}) stays stored for the record.</p>
          <label htmlFor="adm-edit-status">Status</label>
          <select id="adm-edit-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {['pending', 'done', 'waived'].map((k) => (
              <option key={k} value={k}>
                {STATUS_LABEL[k]}
              </option>
            ))}
          </select>
          <label htmlFor="adm-edit-by">Your name</label>
          <input id="adm-edit-by" value={by} maxLength={80} autoComplete="off" onChange={(e) => setBy(e.target.value)} />
          {err && <Status kind="error">{err}</Status>}
          <div className="adm-actions">
            <button
              type="button"
              className="adm-btn adm-primary"
              disabled={busy}
              onClick={() =>
                go(async () => {
                  if (!/^\d+$/.test(amount.trim())) throw new ApiError(0, 'amount', 'Amount must be a whole number of VND, 0 or more.')
                  await api('PATCH', `/api/admin/adjustments/${encodeURIComponent(a.id)}`, { amount: Number(amount), status, by: needBy() })
                }, 'Case updated.')
              }
            >
              {busy ? 'Saving' : 'Save'}
            </button>
            <button type="button" className="adm-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {err && !dlg && <Status kind="error">{err}</Status>}
    </div>
  )
}

export function AdjTable({ rows, withOrder, onChanged }: { rows: Adj[]; withOrder: boolean; onChanged: (m: string) => void }) {
  return (
    <div className="adm-scroll">
      <table className="adm-table">
        <caption className="adm-vh">Adjustment cases</caption>
        <thead>
          <tr>
            {[...(withOrder ? ['Registration', 'Delegate'] : []), 'Recorded', 'Kind', 'Amount', 'Suggested', 'Status', 'Reason', 'Voucher slot', 'Notified', 'Actions'].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              {withOrder && (
                <>
                  <th scope="row">{a.orderCode}</th>
                  <td>
                    {a.name}
                    <br />
                    <span className="adm-help">
                      {a.email}
                      {a.packageName ? `, ${a.packageName}` : ''}
                    </span>
                  </td>
                </>
              )}
              {!withOrder ? <th scope="row">{when(a.createdAt)}</th> : <td>{when(a.createdAt)}</td>}
              <td>{KIND_LABEL[a.kind]}</td>
              <td className="adm-num">{vnd(a.amount)}</td>
              <td className="adm-num">{a.suggestedAmount == null ? 'none' : vnd(a.suggestedAmount)}</td>
              <td>
                {STATUS_LABEL[a.status]}
                {a.status === 'voided' && a.voidReason ? <span className="adm-help"> ({a.voidReason})</span> : null}
              </td>
              <td>
                {a.reason}
                <br />
                <span className="adm-help">by {a.createdBy ?? 'unknown'}</span>
              </td>
              <td>{a.kind === 'cancellation' ? (a.slotReleased ? 'Released' : 'Not released') + (a.slotReleaseNote ? `: ${a.slotReleaseNote}` : '') : 'n/a'}</td>
              <td>{a.notifiedAt ? when(a.notifiedAt) : 'Not yet'}</td>
              <td>
                <AdjustmentActions a={a} onChanged={onChanged} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function OrderAdjustments({ code }: { code: string }) {
  const [data, setData] = useState<{ adjustments: Adj[]; suggestions: Suggestions } | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [kind, setKind] = useState<'late_fine' | 'cancellation' | 'other'>('late_fine')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [by, setBy] = useState(readBy)
  const [release, setRelease] = useState(true)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ferr, setFerr] = useState('')
  const base = `/api/admin/registrations/${encodeURIComponent(code)}/adjustments`
  const load = useCallback(async () => {
    setErr('')
    try {
      setData(await api<{ adjustments: Adj[]; suggestions: Suggestions }>('GET', base))
    } catch (x) {
      setErr(errText(x))
    }
  }, [base])
  useEffect(() => {
    void load()
  }, [load])
  const sug = data?.suggestions
  const suggestedFor = (k: string): number | null => (k === 'late_fine' ? (sug?.lateFine?.amount ?? null) : k === 'cancellation' ? (sug?.cancellation?.refundAmount ?? null) : null)
  const pickKind = (k: 'late_fine' | 'cancellation' | 'other') => {
    setKind(k)
    const v = suggestedFor(k)
    setAmount(v == null ? '' : String(v))
  }
  const check = (): boolean => {
    if (!/^\d+$/.test(amount.trim())) return setFerr('Enter the amount as a whole number of VND, 0 or more.'), false
    if (!reason.trim()) return setFerr('Enter a reason.'), false
    if (!by.trim()) return setFerr('Enter your name.'), false
    setFerr('')
    return true
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!check()) return
    if (kind === 'cancellation') setConfirm(true)
    else void send()
  }
  const send = async () => {
    setBusy(true)
    setFerr('')
    try {
      saveBy(by.trim())
      const r = await api<{ adjustment: Adj; slotReleased: boolean }>('POST', base, {
        kind,
        amount: Number(amount),
        reason: reason.trim(),
        by: by.trim(),
        ...(kind === 'cancellation' ? { releaseSlot: release } : {}),
      })
      setConfirm(false)
      setReason('')
      setNote(`${KIND_LABEL[kind]} recorded.${kind === 'cancellation' ? ` Voucher slot: ${r.adjustment.slotReleased ? 'released' : 'not released'}${r.adjustment.slotReleaseNote ? ` (${r.adjustment.slotReleaseNote})` : ''}.` : ''}`)
      await load()
    } catch (x) {
      setConfirm(false)
      setFerr(adjError(x))
    } finally {
      setBusy(false)
    }
  }
  const c = sug?.cancellation
  const l = sug?.lateFine
  const slotText = !release ? 'The voucher slot will NOT be released (you unticked the box).' : c?.slotRelease ? (c.slotRelease.willRelease ? `Voucher slot will be released (${c.slotRelease.note}).` : `No slot released: ${c.slotRelease.note}.`) : ''
  return (
    <div className="adm-adjust">
      <h3 className="adm-h3">Adjustments</h3>
      <p className="adm-help">Late fines and cancellations are handled by hand. Recording a case does not charge, refund or e-mail anyone. Cases are never deleted; a mistake is voided.</p>
      {err && <Status kind="error">{err}</Status>}
      {!data && !err && <p className="adm-help">Loading adjustments</p>}
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {data && (
        <>
          {data.adjustments.length === 0 ? <p className="adm-help">No cases recorded for this registration.</p> : <AdjTable rows={data.adjustments} withOrder={false} onChanged={(m) => { setNote(m); void load() }} />}
          <div className="adm-summary">
            <strong>Suggestions (server time, you can override)</strong>
            <ul>
              <li>{l ? `Late fine: ${vnd(l.amount)}${l.merchAmount ? ` (plus ${vnd(l.merchAmount)} if merchandise is late too, ${vnd(l.withMerchAmount ?? l.amount)})` : ''}.` : 'Late fine: no suggestion for this registration.'}</li>
              <li>
                {c
                  ? c.tier
                    ? `Cancellation: ${TIER_LABEL[c.tier]}, suggested refund ${vnd(c.refundAmount ?? 0)} of ${vnd(c.paidAmount ?? 0)} paid. Free until ${when(c.freeUntil)} UTC, fee-bearing until ${when(c.cutoff)} UTC.`
                    : `Cancellation: no suggestion. ${c.note}`
                  : 'Cancellation: no suggestion for this registration.'}
              </li>
            </ul>
          </div>
          <form className="adm-card" onSubmit={submit} noValidate aria-labelledby="adm-adj-form-h" hidden={!may('payments.manage')}>
            <h4 id="adm-adj-form-h" className="adm-h3">
              Record a case
            </h4>
            <div className="adm-grid">
              <div>
                <label htmlFor={`adm-adj-kind-${code}`}>Kind</label>
                <select id={`adm-adj-kind-${code}`} value={kind} onChange={(e) => pickKind(e.target.value as 'late_fine' | 'cancellation' | 'other')}>
                  <option value="late_fine">Late fine (amount to collect)</option>
                  <option value="cancellation">Cancellation (amount to refund)</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor={`adm-adj-amount-${code}`}>Amount (VND)</label>
                <input id={`adm-adj-amount-${code}`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby={`adm-adj-amount-help-${code}`} />
                <p id={`adm-adj-amount-help-${code}`} className="adm-help">
                  Prefilled from the suggestion when there is one. Change it if the OC decides otherwise.
                </p>
              </div>
              <div>
                <label htmlFor={`adm-adj-by-${code}`}>Your name</label>
                <input id={`adm-adj-by-${code}`} value={by} maxLength={80} autoComplete="off" onChange={(e) => setBy(e.target.value)} />
              </div>
            </div>
            <label htmlFor={`adm-adj-reason-${code}`}>Reason (required, 500 characters at most)</label>
            <textarea id={`adm-adj-reason-${code}`} value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
            {kind === 'cancellation' && (
              <label className="adm-check">
                <input type="checkbox" checked={release} onChange={(e) => setRelease(e.target.checked)} />
                Give the voucher slot back (only done while the voucher is still valid)
              </label>
            )}
            {ferr && <Status kind="error">{ferr}</Status>}
            <div className="adm-actions">
              <button className="adm-btn adm-primary" disabled={busy}>
                {busy ? 'Saving' : 'Record case'}
              </button>
            </div>
          </form>
          {confirm && (
            <Modal title="Record this cancellation" onClose={() => setConfirm(false)}>
              <dl className="adm-dl">
                <dt>Registration</dt>
                <dd>{code}</dd>
                <dt>Refund amount</dt>
                <dd>{vnd(Number(amount))}</dd>
                <dt>Voucher slot</dt>
                <dd>{slotText || 'No voucher or promo slot on this registration.'}</dd>
              </dl>
              <p className="adm-help">The registration stays as it is and all files are kept. Nothing is refunded by the system and the delegate is not e-mailed.</p>
              <div className="adm-actions">
                <button type="button" className="adm-btn adm-primary" onClick={() => void send()} disabled={busy}>
                  {busy ? 'Saving' : 'Record cancellation'}
                </button>
                <button type="button" className="adm-btn" onClick={() => setConfirm(false)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  )
}

export function AdjustmentsTab() {
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [unnotified, setUnnotified] = useState(false)
  const [rows, setRows] = useState<Adj[] | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const reqId = useRef(0)
  const load = useCallback(async () => {
    const id = ++reqId.current
    setRows(null)
    setErr('')
    const p = new URLSearchParams()
    if (kind) p.set('kind', kind)
    if (status) p.set('status', status)
    if (unnotified) p.set('notified', 'false')
    try {
      const r = await api<{ adjustments: Adj[] }>('GET', `/api/admin/adjustments?${p.toString()}`)
      if (id === reqId.current) setRows(r.adjustments)
    } catch (x) {
      if (id === reqId.current) setErr(errText(x))
    }
  }, [kind, status, unnotified])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <section aria-labelledby="adm-adjtab-h">
      <h2 id="adm-adjtab-h" className="adm-h2">
        Adjustments
      </h2>
      <p className="adm-help">Late fines and cancellations across all registrations. Add a case from a registration's details (Registrations tab).</p>
      <div className="adm-bar">
        <label htmlFor="adm-f-kind">Kind</label>
        <select id="adm-f-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All</option>
          <option value="late_fine">Late fine</option>
          <option value="cancellation">Cancellation</option>
          <option value="other">Other</option>
          <option value="package_refund">Package change: refund</option>
          <option value="package_topup">Package change: extra payment</option>
          <option value="package_change">Package change (log only)</option>
          <option value="refund">Refund</option>
          <option value="package_diff">Package change: extra payment</option>
          <option value="cancellation_fee">Cancellation fee</option>
        </select>
        <label htmlFor="adm-f-status">Status</label>
        <select id="adm-f-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {Object.entries(STATUS_LABEL).filter(([k]) => !['recorded', 'collected', 'refunded'].includes(k)).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="adm-check">
          <input type="checkbox" checked={unnotified} onChange={(e) => setUnnotified(e.target.checked)} />
          Not yet notified
        </label>
        <button type="button" className="adm-btn" onClick={() => void load()}>
          Reload
        </button>
      </div>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      {!err && rows === null && <p className="adm-help adm-block">Loading cases</p>}
      {rows && rows.length === 0 && <p className="adm-help adm-block">No cases match these filters.</p>}
      {rows && rows.length > 0 && (
        <AdjTable
          rows={rows}
          withOrder
          onChanged={(m) => {
            setNote(m)
            void load()
          }}
        />
      )}
    </section>
  )
}
