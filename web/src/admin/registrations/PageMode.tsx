import { useEffect, useState } from 'react'
import { api, errText, may } from '../session'
import { Status } from '../ui'

/* Switch for the public Vietnam registration page: Preview (first page only, no Continue) or Open. The server refuses public registrations in Preview. */
type Mode = 'preview' | 'open'

export function PageMode() {
  const [mode, setMode] = useState<Mode | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const canSet = may('orders.manage')
  useEffect(() => {
    let live = true
    api<{ uiMode: Mode }>('GET', '/api/admin/registration-mode')
      .then((r) => { if (live) setMode(r.uiMode) })
      .catch((x) => { if (live) setErr(errText(x)) })
    return () => { live = false }
  }, [])
  const set = async (next: Mode) => {
    if (next === mode || busy) return
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      const r = await api<{ uiMode: Mode }>('PUT', '/api/admin/registration-mode', { uiMode: next })
      setMode(r.uiMode)
      setMsg('Saved.')
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-files" role="group" aria-label="Registration page mode">
      <p>
        <strong>Registration page:</strong> {mode === null ? 'loading' : mode === 'preview' ? 'Preview (first page only)' : 'Open'}
      </p>
      {canSet && mode && (
        <p>
          <button type="button" className={mode === 'preview' ? 'adm-btn adm-primary' : 'adm-btn'} aria-pressed={mode === 'preview'} disabled={busy} onClick={() => void set('preview')}>Preview (first page only)</button>{' '}
          <button type="button" className={mode === 'open' ? 'adm-btn adm-primary' : 'adm-btn'} aria-pressed={mode === 'open'} disabled={busy} onClick={() => void set('open')}>Open</button>
        </p>
      )}
      <p className="adm-help">In Preview delegates see the first page and what to prepare, but cannot continue or submit.</p>
      {err && <Status kind="error">{err}</Status>}
      {msg && <Status kind="ok">{msg}</Status>}
    </div>
  )
}
