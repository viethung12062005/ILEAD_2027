import { useCallback, useEffect, useState } from 'react'
import { PKG_NAMES } from './constants'
import { when } from './format'
import { api, errText } from './session'
import { RoundLogRow, RoundMode, RoundRow, RoundsReply } from './types'
import { Field, Modal, Status } from './ui'

/* Registration rounds: which rounds are open and which packages each one sells. The server decides what is on sale (backend/README.md,
   "Registration rounds"); this screen only edits the settings. Prices never change here. */

const MODES: { id: RoundMode; label: string }[] = [
  { id: 'auto', label: 'Follow dates' },
  { id: 'open', label: 'Open now' },
  { id: 'closed', label: 'Closed' },
]
const STATE_CHIP: Record<RoundRow['state'], { cls: string; text: string }> = {
  open: { cls: 'adm-chip adm-chip-ok', text: 'Open' },
  upcoming: { cls: 'adm-chip', text: 'Not started' },
  closed: { cls: 'adm-chip adm-chip-off', text: 'Closed' },
}
const MODE_HELP: Record<RoundMode, string> = {
  auto: 'On sale only between the two dates below (Vietnam time).',
  open: 'On sale from now, whatever the dates say, until an admin changes this.',
  closed: 'Not on sale, even inside its dates.',
}

const day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : d)
const list = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

type Draft = { mode: RoundMode; from: string; to: string; packages: string[]; note: string }
const draftOf = (r: RoundRow): Draft => ({ mode: r.mode, from: r.from, to: r.to, packages: r.packages, note: '' })
const same = (a: Draft, r: RoundRow) => a.mode === r.mode && a.from === r.from && a.to === r.to && a.packages.join() === r.packages.join()

export function RoundsTab({ canEdit }: { canEdit: boolean }) {
  const [data, setData] = useState<RoundsReply | null>(null)
  const [log, setLog] = useState<RoundLogRow[]>([])
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(async () => {
    try {
      const [r, l] = await Promise.all([api<RoundsReply>('GET', '/api/admin/rounds'), api<{ log: RoundLogRow[] }>('GET', '/api/admin/rounds/log?limit=30')])
      PKG_NAMES.idg = 'International Delegate'
      for (const p of r.packages) PKG_NAMES[p.id] = p.name
      setData(r)
      setLog(l.log)
      setErr('')
    } catch (x) {
      setErr(errText(x))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  return (
    <section aria-labelledby="adm-rounds-h">
      <h2 id="adm-rounds-h" className="adm-h2">Registration rounds</h2>
      <p className="adm-help">Choose when each round is open and which packages it sells. The registration form and the server follow this straight away. Prices do not change here, and people who already registered are not affected.</p>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      {!data && !err && <p className="adm-help adm-loading">Loading</p>}
      {data && !data.registrationOpen && <Status kind="info">The master registration switch is off, so nothing is on sale whatever is set here.</Status>}
      {data?.rounds.map((r) => (
        <RoundCard key={r.id} round={r} packages={data.packages} canEdit={canEdit} onSaved={(m) => { setNote(m); void load() }} />
      ))}
      {data && (
        <div className="adm-card">
          <h3 className="adm-h3">Change log</h3>
          {log.length === 0 ? (
            <p className="adm-help">No changes yet. Every change to a round is recorded here.</p>
          ) : (
            <table className="adm-table">
              <thead>
                <tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Round</th><th scope="col">Change</th></tr>
              </thead>
              <tbody>
                {log.map((l) => (
                  <tr key={l.id}>
                    <td>{when(l.at)}</td>
                    <td>{l.by}</td>
                    <td>{l.roundName}</td>
                    <td>{logText(l)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  )
}

function logText(l: RoundLogRow) {
  const bits: string[] = []
  const o = l.old ?? {}
  const n = l.new ?? {}
  if (l.action === 'reset') bits.push('Back to the default settings.')
  if (o.mode !== n.mode && n.mode) bits.push(`Mode: ${MODES.find((m) => m.id === o.mode)?.label ?? o.mode ?? 'unknown'} to ${MODES.find((m) => m.id === n.mode)?.label}.`)
  if (o.from !== n.from || o.to !== n.to) bits.push(`Dates: ${o.from ? day(o.from) : '?'} to ${o.to ? day(o.to) : '?'} became ${n.from ? day(n.from) : '?'} to ${n.to ? day(n.to) : '?'}.`)
  if ((o.packages ?? []).join() !== (n.packages ?? []).join()) bits.push(`Packages: ${list((n.packages ?? []).map((p) => PKG_NAMES[p] ?? p)) || 'none'}.`)
  if (!bits.length) bits.push('No visible change.')
  if (l.note) bits.push(`Note: ${l.note}`)
  return bits.join(' ')
}

function RoundCard({ round, packages, canEdit, onSaved }: { round: RoundRow; packages: { id: string; name: string }[]; canEdit: boolean; onSaved: (msg: string) => void }) {
  const [d, setD] = useState<Draft>(draftOf(round))
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'save' | 'reset' | null>(null)
  useEffect(() => { setD(draftOf(round)) }, [round])
  const chip = STATE_CHIP[round.state]
  const names = (ids: string[]) => ids.map((p) => PKG_NAMES[p] ?? p)
  const dirty = !same(d, round) || d.note.trim() !== ''
  const toggle = (id: string) => setD((x) => ({ ...x, packages: packages.map((p) => p.id).filter((p) => (p === id ? !x.packages.includes(id) : x.packages.includes(p))) }))

  /* What the public will see if this is saved, in plain words. */
  const effect = () => {
    const what = list(names(d.packages))
    if (d.mode === 'closed') return `${round.name} will be closed. Nothing in it will be on sale.`
    if (!d.packages.length) return `${round.name} will have no packages, so nothing in it will be on sale.`
    if (d.mode === 'open') return `${what} will be on sale from now until an admin closes ${round.name} or sets it back to follow its dates.`
    return `${what} will be on sale from ${day(d.from)} to ${day(d.to)} (Vietnam time), and not outside those dates.`
  }
  const send = async (kind: 'save' | 'reset') => {
    setBusy(true); setErr(''); setFieldErr({})
    try {
      if (kind === 'reset') await api('POST', `/api/admin/rounds/${round.id}/reset`, {})
      else await api('PUT', `/api/admin/rounds/${round.id}`, { mode: d.mode, from: d.from, to: d.to, packages: d.packages, ...(d.note.trim() ? { note: d.note.trim() } : {}) })
      setConfirm(null)
      onSaved(kind === 'reset' ? `${round.name} is back to its default settings.` : `${round.name} saved.`)
    } catch (x) {
      setConfirm(null)
      const f = (x as { fields?: Record<string, string> }).fields
      if (f) setFieldErr(f)
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  const idp = `rd-${round.id}`
  return (
    <div className="adm-card">
      <h3 className="adm-h3">
        {round.name} <span className={chip.cls}>{chip.text}</span>
      </h3>
      <p className="adm-help">
        {round.label}. {round.source === 'override' ? `Changed by ${round.updatedBy ?? 'an admin'}${round.updatedAt ? ` on ${when(round.updatedAt)}` : ''}.` : 'Default settings.'}{' '}
        {round.counts.total} registration{round.counts.total === 1 ? '' : 's'} made in this round.
      </p>
      {round.state === 'open' && round.onSale.length > 0 && <p className="adm-help">On sale now: {list(names(round.onSale))}.</p>}
      {err && <Status kind="error">{err}</Status>}
      {!round.editable ? (
        <p className="adm-help">This round cannot be changed here.</p>
      ) : (
        <>
          <fieldset className="adm-fieldset" disabled={!canEdit || busy}>
            <legend>Round status</legend>
            {MODES.map((m) => (
              <label key={m.id} className="adm-check">
                <input type="radio" name={`${idp}-mode`} checked={d.mode === m.id} onChange={() => setD({ ...d, mode: m.id })} /> {m.label}
              </label>
            ))}
            <p className="adm-help">{MODE_HELP[d.mode]}</p>
          </fieldset>
          <div className="adm-grid">
            <Field id={`${idp}-from`} label="From (Vietnam time)" error={fieldErr.from}>
              <input id={`${idp}-from`} type="date" value={d.from} disabled={!canEdit || busy} onChange={(e) => setD({ ...d, from: e.target.value })} aria-describedby={`${idp}-from-d`} aria-invalid={fieldErr.from ? true : undefined} />
            </Field>
            <Field id={`${idp}-to`} label="To, the whole day included (Vietnam time)" error={fieldErr.to}>
              <input id={`${idp}-to`} type="date" value={d.to} disabled={!canEdit || busy} onChange={(e) => setD({ ...d, to: e.target.value })} aria-describedby={`${idp}-to-d`} aria-invalid={fieldErr.to ? true : undefined} />
            </Field>
          </div>
          {round.packagesEditable === false ? (
            <p className="adm-help">This round is for international delegates and sells only the {list(names(round.packages))} package. While this round is not open, the IDG form shows that registration is closed.</p>
          ) : <fieldset className="adm-fieldset" disabled={!canEdit || busy}>
            <legend>Packages sold in this round</legend>
            {packages.map((p) => (
              <label key={p.id} className="adm-check">
                <input type="checkbox" checked={d.packages.includes(p.id)} onChange={() => toggle(p.id)} /> {PKG_NAMES[p.id] ?? p.name}
              </label>
            ))}
            {fieldErr.packages && <p className="adm-msg adm-error">{fieldErr.packages}</p>}
          </fieldset>}
          <Field id={`${idp}-note`} label="Note for the change log (optional)" error={fieldErr.note}>
            <input id={`${idp}-note`} type="text" maxLength={200} value={d.note} disabled={!canEdit || busy} onChange={(e) => setD({ ...d, note: e.target.value })} aria-describedby={`${idp}-note-d`} />
          </Field>
          {canEdit ? (
            <div className="adm-row-actions">
              <button type="button" className="adm-btn adm-primary" disabled={busy || !dirty} onClick={() => setConfirm('save')}>Save</button>
              <button type="button" className="adm-btn" disabled={busy || round.source === 'default'} onClick={() => setConfirm('reset')}>Reset to default</button>
            </div>
          ) : (
            <p className="adm-help">Your role can look at rounds but not change them.</p>
          )}
        </>
      )}
      {confirm && (
        <Modal title={confirm === 'save' ? `Save ${round.name}?` : `Reset ${round.name}?`} onClose={() => setConfirm(null)}>
          <p>
            {confirm === 'save'
              ? effect()
              : `${round.name} will go back to its default dates and packages: ${list(names(round.defaults.packages))}, ${round.defaults.label}, following its dates.`}
          </p>
          <p className="adm-help">The change applies to new registrations straight away. Existing registrations stay as they are.</p>
          <div className="adm-row-actions">
            <button type="button" className="adm-btn" onClick={() => setConfirm(null)}>Cancel</button>
            <button type="button" className="adm-btn adm-primary" disabled={busy} onClick={() => void send(confirm)}>{busy ? 'Saving' : confirm === 'save' ? 'Confirm and save' : 'Confirm and reset'}</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
