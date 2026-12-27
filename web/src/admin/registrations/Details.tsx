import { Fragment, useCallback, useEffect, useState } from 'react'
import { OrderAdjustments } from '../Adjustments'
import { ANSWER_LABELS, CORE_FIELDS, DISCOUNT_LABELS, HIDE_FIELDS, LONG_FIELDS, WARN_TEXT } from '../constants'
import { answerText, labelOf, mailCount, money, pkgName, vnd, when } from '../format'
import { OrderActions } from './Actions'
import { MemberPayments } from './Members'
import { TrackingFacts } from './Tracking'
import { OrderAttachments, OrderFiles, OrderUpload } from './Files'
import { api, errText, may } from '../session'
import { DiscountTierId, EditChoices, GradingConfig, HowFound, Order, Visit } from '../types'
import { CopyButton, Field, MailChip, ManualMarks, Modal, PaidMailChip, StageChip, Status } from '../ui'

export function OrderFacts({ o }: { o: Order }) {
  return (
    <dl className="adm-dl adm-facts">
      <dt>Stage</dt>
      <dd>
        <StageChip o={o} />
      </dd>
      <dt>Package</dt>
      <dd>{pkgName(o.packageId)}</dd>
      <dt>Amount</dt>
      <dd>
        {vnd(o.amount)}
        {o.members ? ` for ${o.members.length} members, ${vnd(o.paidAmount ?? 0)} paid` : ''}
      </dd>
      {!o.members && (
        <>
          <dt>Transfer content</dt>
          <dd>
            <span className="adm-tc">{o.transferContent}</span> <CopyButton text={o.transferContent} label={`transfer content for ${o.code}`} />
          </dd>
        </>
      )}
      {o.reviewedAt && (
        <>
          <dt>Passed</dt>
          <dd>
            {when(o.reviewedAt)}
            {o.reviewedBy ? ` by ${o.reviewedBy}` : ''}
          </dd>
        </>
      )}
      {o.dueAt && o.stage !== 'paid' && (
        <>
          <dt>Payment due</dt>
          <dd>{when(o.dueAt)}</dd>
        </>
      )}
      {o.reviewedAt && o.stage !== 'paid' && (
        <>
          <dt>Pass mail</dt>
          <dd>
            <MailChip o={o} />
            {o.paymentMail?.lastAt ? <span className="adm-sub"> Sent by system, {mailCount(o)} {mailCount(o) === 1 ? 'time' : 'times'}, last {when(o.paymentMail.lastAt)}{o.paymentMail.lastBy ? ` by ${o.paymentMail.lastBy}` : ''}</span> : null}
            <ManualMarks o={o} kind="result_pass" />
          </dd>
        </>
      )}
      {o.paidAt && (
        <>
          <dt>Paid</dt>
          <dd>
            {when(o.paidAt)}
            {o.paidMethod && o.paidMethod !== 'manual' ? ` (${o.paidMethod})` : ''}
            {o.confirmedBy ? ` confirmed by ${o.confirmedBy}` : ''}
            {o.paidReference ? `, ref ${o.paidReference}` : ''}
          </dd>
        </>
      )}
      {!o.members && (o.paidMailAt || o.stage === 'paid') && (
        <>
          <dt>Payment confirmed mail</dt>
          <dd>
            {o.paidMailAt ? `Sent by system, ${when(o.paidMailAt)}` : <PaidMailChip o={o} />}
            <ManualMarks o={o} kind="payment_confirmed" />
          </dd>
        </>
      )}
      {o.rejectedAt ? (
        <>
          <dt>Failed</dt>
          <dd>
            {when(o.rejectedAt)}
            {o.resultMailAt ? <span className="adm-sub"> Fail mail sent by system, {when(o.resultMailAt)}</span> : null}
            <ManualMarks o={o} kind="result_fail" />
          </dd>
        </>
      ) : null}
      {o.cancelledAt ? (
        <>
          <dt>Cancelled</dt>
          <dd>{when(o.cancelledAt)}</dd>
        </>
      ) : null}
      {(o.vatRequested || o.vatAttached) && (
        <>
          <dt>VAT invoice</dt>
          <dd>
            {o.vatAttached
              ? `Attached${o.vatDocumentAt ? ` (${when(o.vatDocumentAt)})` : ''}`
              : o.stage === 'paid'
                ? 'Requested, not attached'
                : 'Requested'}
          </dd>
        </>
      )}
      {o.adjustments && o.adjustments.total > 0 && (
        <>
          <dt>Adjustments</dt>
          <dd>
            {o.adjustments.active} active of {o.adjustments.total}
          </dd>
        </>
      )}
    </dl>
  )
}

const visitText = (v: Visit) => [v.source, v.medium, v.campaign, v.content].filter(Boolean).join(' / ')

/* Shown only when the backend knows about it; null means the optional box was not ticked. */
function HowTheyFoundUs({ found }: { found: HowFound | null }) {
  return (
    <section>
      <h3 className="adm-h3">How they found us</h3>
      {found ? (
        <dl className="adm-dl">
          <dt>First source</dt>
          <dd>{visitText(found.first)} <span className="adm-sub">{when(found.first.at)}</span></dd>
          <dt>Last source</dt>
          <dd>{visitText(found.last)} <span className="adm-sub">{when(found.last.at)}</span></dd>
          <dt>First visit to submit</dt>
          <dd>{found.days === 0 ? 'Same day' : `${found.days} day${found.days === 1 ? '' : 's'}`}</dd>
          <dt>Visits</dt>
          <dd>{found.visits}</dd>
        </dl>
      ) : (
        <p className="adm-help">Not shared with this registration.</p>
      )}
    </section>
  )
}

export function OrderDetails({ o, onEdited }: { o: Order; onEdited: (m: string) => void }) {
  const code = o.code
  const base = `/api/admin/registrations/${encodeURIComponent(code)}`
  const [data, setData] = useState<Record<string, string> | null | undefined>(undefined)
  const [found, setFound] = useState<HowFound | null | undefined>(undefined)
  const [choices, setChoices] = useState<EditChoices | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [pkg, setPkg] = useState('')
  const [half, setHalf] = useState('')
  const [tier, setTier] = useState<DiscountTierId>('standard')
  const [confirmPaid, setConfirmPaid] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState<string[] | null>(null)

  const loadAnswers = useCallback(async () => {
    try {
      const r = await api<{ registration: Record<string, string> | null; attribution?: HowFound | null }>('GET', `${base}/registration`)
      setData(r.registration)
      setFound(r.attribution)
    } catch (x) {
      setErr(errText(x))
    }
  }, [base])
  useEffect(() => {
    void loadAnswers()
  }, [loadAnswers])

  const startEdit = async () => {
    setBusy(true)
    setErr('')
    setSaved(null)
    try {
      const c = await api<EditChoices>('GET', `${base}/edit`)
      const d = data ?? {}
      const rank = (k: string) => (CORE_FIELDS.includes(k) ? CORE_FIELDS.indexOf(k) : 99)
      const keys = c.editableFields.filter((k) => CORE_FIELDS.includes(k) || (d[k] != null && d[k] !== '')).sort((a, b) => rank(a) - rank(b))
      const next: Record<string, string> = {}
      for (const k of keys) next[k] = d[k] == null ? '' : String(d[k])
      setChoices(c)
      setDraft(next)
      setPkg(o.packageId)
      setHalf(d.half ? String(d.half) : '')
      setTier(c.discounts?.current ?? 'standard')
      setConfirmPaid(false)
      setReason('')
      setEditing(true)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const chosen = choices?.packages.find((p) => p.id === pkg)
  const save = async () => {
    if (!data || !choices) return
    const fields: Record<string, string> = {}
    for (const [k, v] of Object.entries(draft)) if (v !== String(data[k] ?? '')) fields[k] = v
    const body: Record<string, unknown> = {}
    if (Object.keys(fields).length) body.fields = fields
    if (!choices.packageLocked) {
      if (pkg !== o.packageId) body.package = pkg
      if (chosen?.halfChoice && (pkg !== o.packageId || half !== String(data.half ?? ''))) body.half = half
    }
    if (choices.discounts && tier !== choices.discounts.current) {
      body.discountTier = tier
      if (choices.discounts.paid) {
        if (!confirmPaid) {
          setErr('This registration is already paid. Tick the confirmation to switch it.')
          return
        }
        body.confirm = true
      }
    }
    if (!Object.keys(body).length) {
      setErr('Nothing changed yet.')
      return
    }
    if (reason.trim()) body.note = reason.trim()
    setBusy(true)
    setErr('')
    try {
      const r = await api<{ warnings?: string[] }>('PATCH', base, body)
      setSaved(r.warnings ?? [])
      setEditing(false)
      await loadAnswers()
      onEdited(`Registration ${code} updated.`)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  const shownKeys = data ? [...CORE_FIELDS.filter((k) => data[k]), ...ANSWER_LABELS.map(([k]) => k).filter((k) => data[k] && !CORE_FIELDS.includes(k)), ...Object.keys(data).filter((k) => data[k] && !CORE_FIELDS.includes(k) && !ANSWER_LABELS.some(([x]) => x === k) && !HIDE_FIELDS.has(k) && !DISCOUNT_LABELS.some(([x]) => x === k))] : []

  return (
    <div className="adm-files">
      <div className="adm-dlg-head">
        <h3 className="adm-h3">Registration answers</h3>
        {!editing && data && (
          <button type="button" className="adm-btn adm-small" onClick={startEdit} disabled={busy || !may('orders.manage')}>
            {busy ? 'Loading' : 'Edit registration'}
          </button>
        )}
      </div>
      {err && <Status kind="error">{err}</Status>}
      {saved && <Status kind="ok">Saved. The change is in the registration history.</Status>}
      {saved && saved.map((w) => <Status key={w} kind="info">{WARN_TEXT[w] ?? w}</Status>)}
      {data === undefined && !err && <p className="adm-help">Loading answers</p>}
      {data === null && <p className="adm-help">No answers stored for this registration.</p>}
      {found !== undefined && !editing && <HowTheyFoundUs found={found} />}
      {data && !editing && (
        <dl className="adm-dl">
          {shownKeys.map((k) => {
            const val = answerText(k, data[k])
            const isUrl = /^https?:\/\/\S+$/i.test(val.trim())
            return (
              <Fragment key={k}>
                <dt>{labelOf(k)}</dt>
                <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {isUrl ? (
                    <a href={val.trim()} target="_blank" rel="noopener noreferrer">
                      {val.trim()}
                    </a>
                  ) : (
                    val
                  )}
                </dd>
              </Fragment>
            )
          })}
        </dl>
      )}
      {!editing && Array.isArray(data?.members) && data.members.map((member: Record<string, unknown>, index: number) => (
        <section key={index}><h3 className="adm-h3">Member {index + 2}</h3><dl className="adm-dl">{Object.entries(member).filter(([key, value]) => value != null && value !== '' && !HIDE_FIELDS.has(key)).map(([key, value]) => <Fragment key={key}><dt>{labelOf(key)}</dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{answerText(key, value)}</dd></Fragment>)}</dl></section>
      ))}
      {data?.discount_apply && !editing && (
        <>
          <h3 className="adm-h3">Discount application</h3>
          <dl className="adm-dl">
            {DISCOUNT_LABELS.filter(([k]) => data[k]).map(([k, label]) => (
              <Fragment key={k}>
                <dt>{label}</dt>
                <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{data[k]}</dd>
              </Fragment>
            ))}
          </dl>
        </>
      )}
      {data && editing && choices && (
        <form
          className="adm-edit"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {choices.packageLocked ? (
            <p className="adm-help">The package of a Combo 3 registration cannot be changed here.</p>
          ) : choices.packages.length > 0 && (
            <fieldset className="adm-fieldset">
              <legend>Package</legend>
              <Field id={`adm-e-pkg-${code}`} label="Package">
                <select id={`adm-e-pkg-${code}`} value={pkg} onChange={(e) => setPkg(e.target.value)}>
                  {choices.packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({money(p.price, p.currency)})
                    </option>
                  ))}
                </select>
              </Field>
              {chosen?.halfChoice && (
                <Field id={`adm-e-half-${code}`} label="Half choice">
                  <select id={`adm-e-half-${code}`} value={half} onChange={(e) => setHalf(e.target.value)}>
                    <option value="">Choose</option>
                    {choices.halves.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {pkg !== o.packageId && chosen && (
                <p className="adm-summary">
                  Now {vnd(o.amount)}, new price {money(chosen.price, chosen.currency)}. If the registration is already paid, the difference is added to Adjustments as a refund or an extra payment, handled by hand.
                </p>
              )}
            </fieldset>
          )}
          {choices.discounts && (
            <fieldset className="adm-fieldset">
              <legend>Delegation fee</legend>
              {choices.discounts.tiers.map((t) => (
                <label key={t.id} className="adm-check">
                  <input type="radio" name={`adm-e-tier-${code}`} checked={tier === t.id} disabled={!t.available && t.id !== choices.discounts?.current} onChange={() => setTier(t.id)} />
                  <span>
                    {t.name} ({vnd(t.amount)})
                    {t.slots != null && ` – ${t.remaining ?? 0} of ${t.slots} left`}
                    {t.id === choices.discounts?.current && ' – current'}
                  </span>
                </label>
              ))}
              {tier !== choices.discounts.current && (
                <p className="adm-summary">
                  Now {vnd(o.amount)}, new price {vnd(choices.discounts.tiers.find((t) => t.id === tier)?.amount ?? 0)}. The payment reference changes to match while the registration is pending. If the registration is already paid, the difference is added to Adjustments for the OC to settle by hand.
                </p>
              )}
              {tier !== choices.discounts.current && choices.discounts.paid && (
                <label className="adm-check">
                  <input type="checkbox" checked={confirmPaid} onChange={(e) => setConfirmPaid(e.target.checked)} />
                  <span>This registration is paid. I understand no money is moved automatically.</span>
                </label>
              )}
            </fieldset>
          )}
          {Object.keys(draft).map((k) => (
            <Field key={k} id={`adm-e-${k}-${code}`} label={labelOf(k)}>
              {LONG_FIELDS.has(k) || draft[k].length > 80 ? (
                <textarea id={`adm-e-${k}-${code}`} rows={4} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
              ) : (
                <input id={`adm-e-${k}-${code}`} type="text" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
              )}
            </Field>
          ))}
          <Field id={`adm-e-reason-${code}`} label="Reason for the change (optional)" help="Kept in the registration history, not shown to the delegate.">
            <input id={`adm-e-reason-${code}`} type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="adm-actions">
            <button className="adm-btn adm-primary" disabled={busy}>
              {busy ? 'Saving' : 'Save changes'}
            </button>
            <button type="button" className="adm-btn" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

export function OrderWindow({ o, grading, onClose, onChanged, onEdited }: { o: Order; grading: GradingConfig | null; onClose: () => void; onChanged: (m: string) => void; onEdited: (m: string) => void }) {
  const [files, setFiles] = useState(0)
  return (
    <Modal wide title={`Registration ${o.code}`} onClose={onClose}>
      <p className="adm-sub">
        {o.name} · {o.email}
        {o.nation ? ` · ${o.nation}` : ''}
      </p>
      <div className="adm-facts-card">
        <OrderFacts o={o} />
        <TrackingFacts o={o} grading={grading} onChanged={onChanged} />
        <MemberPayments order={o} onChanged={onChanged} />
        <OrderActions order={o} onChanged={onChanged} />
      </div>
      {may('orders.manage') && <OrderUpload code={o.code} international={o.packageId === 'idg'} onDone={() => setFiles((n) => n + 1)} />}
      <OrderDetails o={o} onEdited={onEdited} />
      <OrderFiles code={o.code} refresh={files} />
      <OrderAttachments code={o.code} isPaid={o.stage === 'paid'} onChanged={() => onEdited(`Documents updated for ${o.code}.`)} />
      {may('adjustments.view') && <OrderAdjustments code={o.code} />}
    </Modal>
  )
}
