import { useEffect, useRef, useState } from 'react'
import { vnd, when } from '../format'
import { api, errText, may } from '../session'
import { GradingConfig, Order } from '../types'
import { CopyButton, Modal, Status } from '../ui'
import { SliceGroup, gradingLate, odJoined, odPeople, passes, resultMailLate, resultMailMissing } from './slicers'

const baseOf = (o: Order) => `/api/admin/registrations/${encodeURIComponent(o.code)}`

/* ---------- tag filters above the list ---------- */
export function Slicers({ groups, rows, picked, onChange }: { groups: SliceGroup[]; rows: Order[]; picked: string[]; onChange: (next: string[]) => void }) {
  const now = Date.now()
  if (!groups.length) return null
  return (
    <div className="adm-slicers">
      {groups.map((g) => {
        /* The number says how many rows the tag would show with the other groups as they are. */
        const pool = rows.filter((o) => passes(o, groups, picked, now, g.id))
        return (
          <div key={g.id} role="group" aria-label={g.label} className="adm-slicer">
            <span className="adm-slicer-name">{g.label}</span>
            {g.slices.map((s) => {
              const key = `${g.id}:${s.id}`
              const on = picked.includes(key)
              const n = pool.filter((o) => s.test(o, now)).length
              return (
                <button key={key} type="button" className="adm-slice" aria-pressed={on} disabled={!n && !on} onClick={() => onChange(on ? picked.filter((k) => k !== key) : [...picked, key])}>
                  {s.label} <b>{n}</b>
                </button>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

/* ---------- chips of the SOP time limits ---------- */
const left = (iso: string, now: number) => {
  const h = Math.abs(Date.parse(iso) - now) / 3600_000
  return h < 1 ? 'under 1h' : h < 48 ? `${Math.floor(h)}h` : `${Math.floor(h / 24)}d`
}
export function DeadlineChips({ o }: { o: Order }) {
  const now = Date.now()
  if (o.stage === 'in_review' && o.gradeDueAt) {
    return gradingLate(o, now) ? (
      <span className="adm-chip adm-chip-bad">Grading {left(o.gradeDueAt, now)} late</span>
    ) : (
      <span className="adm-chip">Grade within {left(o.gradeDueAt, now)}</span>
    )
  }
  if (!o.mailDueAt || !resultMailMissing(o)) return null
  return resultMailLate(o, now) ? <span className="adm-chip adm-chip-bad">Result mail {left(o.mailDueAt, now)} late</span> : <span className="adm-chip">Mail within {left(o.mailDueAt, now)}</span>
}

/* ---------- joined the OD group ---------- */
export function OdTick({ o, member, onSaved }: { o: Order; member?: { position: number; name: string }; onSaved: (o: Order, joined: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const people = member ? [member] : odPeople(o)
  const n = member ? ((o.odGroup ?? []).some((x) => x.position === member.position) ? 1 : 0) : odJoined(o)
  const some = n > 0 && n < people.length
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some
  })
  if (!o.odGroup || !people.length) return null
  const all = n === people.length
  const label = member ? `${member.position}. ${member.name}` : people.length > 1 ? `In OD group ${n}/${people.length}` : 'In OD group'
  if (!may('orders.manage')) return <span className={all ? 'adm-chip adm-chip-ok' : 'adm-chip'}>{all || some ? label : `${member ? `${label}: n` : 'N'}ot in OD group`}</span>
  const save = async () => {
    setBusy(true)
    setErr('')
    try {
      await api('POST', `${baseOf(o)}/od-group`, { joined: !all, ...(member && o.members ? { member: member.position } : {}) })
      onSaved(o, !all)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <label className={all ? 'adm-od adm-od-on' : 'adm-od'}>
        <input ref={ref} type="checkbox" checked={all} disabled={busy} onChange={() => void save()} />
        {label}
        <span className="adm-vh"> {o.code}</span>
      </label>
      {err && <Status kind="error">{err}</Status>}
    </>
  )
}

/* ---------- the same two facts in the details window ---------- */
export function TrackingFacts({ o, grading, onChanged }: { o: Order; grading: GradingConfig | null; onChanged: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (o.pic === undefined) return null
  const people = odPeople(o)
  const save = async (pic: string | null) => {
    setBusy(true)
    setErr('')
    try {
      await api('POST', `${baseOf(o)}/pic`, { pic })
      onChanged(`${o.code}: ${pic ? `PIC is now ${pic}` : 'PIC is automatic again'}.`)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  const names = grading?.graders.map((g) => g.name) ?? []
  return (
    <>
      <dl className="adm-dl adm-facts">
        <dt>
          <label htmlFor="adm-pic-set">PIC (grader)</label>
        </dt>
        <dd>
          {may('orders.manage') && names.length ? (
            <select id="adm-pic-set" className="adm-small-select" value={o.picManual ? (o.pic ?? '') : ''} disabled={busy} onChange={(e) => void save(e.target.value || null)}>
              <option value="">Automatic: {o.picAuto ?? 'nobody'}</option>
              {o.picManual && o.pic && !names.includes(o.pic) && <option value={o.pic}>{o.pic}</option>}
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          ) : (
            (o.pic ?? 'Nobody')
          )}
        </dd>
        {o.stage === 'in_review' && o.gradeDueAt && (
          <>
            <dt>Grade by</dt>
            <dd>
              {when(o.gradeDueAt)} <DeadlineChips o={o} />
            </dd>
          </>
        )}
        {o.mailDueAt && resultMailMissing(o) && (
          <>
            <dt>Send the result mail by</dt>
            <dd>
              {when(o.mailDueAt)} <DeadlineChips o={o} />
            </dd>
          </>
        )}
        {people.length > 0 && o.odGroup && (
          <>
            <dt>OD group</dt>
            <dd>
              {o.members ? (
                people.map((p) => (
                  <div key={p.position}>
                    <OdTick o={o} member={p} onSaved={(_, j) => onChanged(`${p.name}: ${j ? 'in the OD group' : 'taken off the OD group list'}.`)} />
                  </div>
                ))
              ) : (
                <OdTick o={o} onSaved={(_, j) => onChanged(`${o.name}: ${j ? 'in the OD group' : 'taken off the OD group list'}.`)} />
              )}
              {o.odGroup.length > 0 && (
                <div className="adm-sub">
                  Last ticked by {o.odGroup[o.odGroup.length - 1].by}, {when(o.odGroup[o.odGroup.length - 1].at)}
                </div>
              )}
            </dd>
          </>
        )}
      </dl>
      {err && <Status kind="error">{err}</Status>}
    </>
  )
}

/* ---------- "Mark paid" straight from the list (one person; a Combo 3 is confirmed member by member in the details window) ---------- */
export function MarkPaid({ o, onClose, onDone }: { o: Order; onClose: () => void; onDone: (m: string) => void }) {
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    setBusy(true)
    setErr('')
    try {
      await api('POST', `${baseOf(o)}/confirm`, { ...(reference.trim() ? { reference: reference.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(`${o.code}: marked as paid. No mail sent.`)
    } catch (x) {
      setErr(errText(x))
      setBusy(false)
    }
  }
  return (
    <Modal title={`Mark ${o.code} as paid`} onClose={() => !busy && onClose()}>
      <dl className="adm-dl">
        <dt>Delegate</dt>
        <dd>{o.name}</dd>
        <dt>Amount</dt>
        <dd>{vnd(o.amount)}</dd>
        <dt>Transfer content</dt>
        <dd>
          <span className="adm-tc">{o.transferContent}</span> <CopyButton text={o.transferContent} label={`transfer content for ${o.code}`} />
        </dd>
      </dl>
      <label htmlFor="adm-mp-ref">Bank reference (optional)</label>
      <input id="adm-mp-ref" value={reference} maxLength={120} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
      <label htmlFor="adm-mp-note">Note (optional, internal only)</label>
      <input id="adm-mp-note" value={note} maxLength={500} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
      <p className="adm-help">Check that the money has arrived first. The registration moves to Paid. No e-mail is sent automatically.</p>
      {err && <Status kind="error">{err}</Status>}
      <div className="adm-actions">
        <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving' : 'Confirm paid'}
        </button>
        <button type="button" className="adm-btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}
