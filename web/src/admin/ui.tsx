import { useEffect, useRef, useState, type ReactNode } from 'react'
import { STAGE_LABEL } from './constants'
import { mailCount, marksOf, when } from './format'
import { MailKind, Order, Split } from './types'

/* ---------- small pieces ---------- */
export function Status({ kind, children }: { kind: 'error' | 'ok' | 'info'; children: ReactNode }) {
  const mark = kind === 'error' ? 'Error: ' : kind === 'ok' ? 'Done: ' : ''
  return (
    <p className={`adm-msg adm-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span className="adm-vh">{mark}</span>
      {children}
    </p>
  )
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    } catch {
      window.prompt('Copy this text', text)
    }
  }
  return (
    <button type="button" className="adm-btn adm-small" onClick={copy} aria-label={`Copy ${label}`}>
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'adm-dialog adm-dialog-wide' : 'adm-dialog'} aria-labelledby="adm-dlg-title" onClose={onClose}>
      <div className="adm-dlg-head">
        <h2 id="adm-dlg-title" className="adm-h2">
          {title}
        </h2>
        {wide && (
          <button type="button" className="adm-btn adm-small" onClick={() => ref.current?.close()}>
            Close
          </button>
        )}
      </div>
      {children}
    </dialog>
  )
}

export function Brand({ large }: { large?: boolean }) {
  return (
    <div className={large ? 'adm-brand adm-brand-lg' : 'adm-brand'}>
      <span className="adm-mark" aria-hidden="true">
        I
      </span>
      <div>
        <strong>ILEAD 2027</strong>
        <small>Admin</small>
      </div>
    </div>
  )
}

export function MailChip({ o }: { o: Order }) {
  const n = mailCount(o)
  if (o.members) {
    /* A member counts as mailed when the system sent it or the OC marked it as sent by hand. */
    const sent = o.members.filter((m) => m.paymentMailAt || marksOf(o, 'result_pass', m.position)).length
    return <span className={sent === o.members.length ? 'adm-chip adm-chip-ok' : 'adm-chip adm-chip-warn'}>Pass mail sent {sent}/{o.members.length}</span>
  }
  if (n > 0) return <span className="adm-chip adm-chip-ok">Pass mail sent ×{n}</span>
  if (marksOf(o, 'result_pass')) return <span className="adm-chip adm-chip-ok">Pass mail sent by hand</span>
  return <span className="adm-chip adm-chip-warn">Pass mail not sent</span>
}

/* "Marked as sent manually by <admin>, date": a mail the OC sent outside the system. It never replaces the system's own "Sent" line. */
export function ManualMarks({ o, kind }: { o: Order; kind: MailKind }) {
  const marks = (o.mailMarks ?? []).filter((m) => m.kind === kind)
  if (!marks.length) return null
  return (
    <>
      {marks.map((m) => (
        <span key={m.position} className="adm-sub">
          {' '}
          {m.position ? `Member ${m.position}: ` : ''}Marked as sent manually by {m.lastBy}, {when(m.lastAt)}
          {m.marks > 1 ? ` (marked ${m.marks} times)` : ''}
          {m.note ? `, ${m.note}` : ''}
        </span>
      ))}
    </>
  )
}

/* Paid people who still have no "payment confirmed" mail: confirming never sends it. */
export function unmailedPaid(o: Order) {
  if (o.stage !== 'paid' && o.stage !== 'awaiting_payment') return 0
  if (o.members) return o.members.filter((m) => m.paid && !m.paidMailAt && !marksOf(o, 'payment_confirmed', m.position)).length
  return o.stage === 'paid' && !o.paidMailAt && !marksOf(o, 'payment_confirmed') ? 1 : 0
}

export function PaidMailChip({ o }: { o: Order }) {
  const n = unmailedPaid(o)
  if (!n) return null
  return <span className="adm-chip adm-chip-warn">{o.members ? `Confirmed mail not sent: ${n} paid` : 'Confirmed mail not sent'}</span>
}

export function StageChip({ o }: { o: Order }) {
  const kind =
    o.stage === 'paid'
      ? 'adm-chip adm-chip-ok'
      : o.stage === 'expired' || o.stage === 'cancelled'
        ? 'adm-chip adm-chip-off'
        : o.stage === 'rejected' || o.overdue
          ? 'adm-chip adm-chip-bad'
          : o.stage === 'in_review'
            ? 'adm-chip adm-chip-warn'
            : 'adm-chip'
  return <span className={kind}>{STAGE_LABEL[o.stage] ?? o.stage.replace(/_/g, ' ')}</span>
}

export function Field({ id, label, error, help, children }: { id: string; label: string; error?: string; help?: string; children: ReactNode }) {
  return (
    <div className="adm-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {help && !error && (
        <p id={`${id}-d`} className="adm-help">
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-d`} className="adm-msg adm-error">
          <span className="adm-vh">Error: </span>
          {error}
        </p>
      )}
    </div>
  )
}

export function Tile({ label, value, split }: { label: string; value: number; split: Split }) {
  return (
    <div className="adm-tile">
      <span className="adm-tile-l">{label}</span>
      <strong className="adm-tile-v">{value.toLocaleString('en-GB')}</strong>
      <small>
        Vietnam {split.vn.toLocaleString('en-GB')} · Abroad {split.other.toLocaleString('en-GB')}
      </small>
    </div>
  )
}

export function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span className="adm-muted">none</span>
  )
}
