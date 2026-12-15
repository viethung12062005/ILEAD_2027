import { useCallback, useEffect, useRef, useState } from 'react'
import { API_ORIGIN } from '../../api'
import { fileKindLabel, fileSize, uploadKinds } from '../format'
import { ApiError, api, errText, getToken, notifyUnauthorized } from '../session'
import { OrderFile } from '../types'
import { Status } from '../ui'

export function OrderFiles({ code, refresh }: { code: string; refresh?: number }) {
  const [files, setFiles] = useState<OrderFile[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    setErr('')
    try {
      const r = await api<{ files: OrderFile[] }>('GET', `/api/admin/registrations/${encodeURIComponent(code)}/files`)
      setFiles(r.files)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }, [code])
  useEffect(() => {
    void load()
  }, [load, refresh])
  return (
    <div className="adm-files">
      <h3 className="adm-h3">Files</h3>
      {err && <Status kind="error">{err}</Status>}
      {files === null && !err && <p className="adm-help">Loading files</p>}
      {files && files.length === 0 && <p className="adm-help">No files uploaded for this registration.</p>}
      {files && files.length > 0 && (
        <ul>
          {files.map((f) => (
            <li key={f.id}>
              <a href={f.url} target="_blank" rel="noopener noreferrer">
                {fileKindLabel(f.kind)}
                {f.downloadName ? `: ${f.downloadName}` : ''} (opens in a new tab)
              </a>{' '}
              <span className="adm-help">
                {f.contentType}, {Math.max(1, Math.round(f.size / 1024))} KB, link valid {Math.round(f.expiresInSeconds / 60)} min
              </span>
              {f.nameOk === false && (
                <p className="adm-msg adm-error">
                  File name does not follow the format. Uploaded as "{f.originalName || 'unknown'}", expected "{f.expectedName}".
                </p>
              )}
              {f.nameOk === true && <span className="adm-help"> File name OK.</span>}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="adm-btn adm-small" onClick={load} disabled={busy}>
        {busy ? 'Refreshing' : 'Refresh links'}
      </button>
    </div>
  )
}

export function OrderUpload({ code, international, onDone }: { code: string; international: boolean; onDone: () => void }) {
  const [members, setMembers] = useState(0)
  const [kind, setKind] = useState('payment_proof')
  const [picked, setPicked] = useState<File | null>(null)
  useEffect(() => {
    let live = true
    api<{ registration: { members?: unknown } | null }>('GET', `/api/admin/registrations/${encodeURIComponent(code)}/registration`)
      .then((r) => {
        const m = r.registration?.members
        if (live) setMembers(Array.isArray(m) ? m.length : 0)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [code])
  const kinds = uploadKinds(international, members)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const send = async () => {
    const f = picked
    if (!f) {
      setErr('Choose a file first.')
      return
    }
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${getToken()}`, 'Content-Type': f.type || 'application/octet-stream' }
      if (/^[\x20-\x7e]{1,200}$/.test(f.name)) headers['X-File-Name'] = f.name
      const res = await fetch(`${API_ORIGIN}/api/admin/registrations/${encodeURIComponent(code)}/files/${kind}`, { method: 'POST', headers, body: f, cache: 'no-store' })
      if (res.status === 401) {
        notifyUnauthorized()
        throw new ApiError(401, 'unauthorized', 'Your session ended. Sign in again.')
      }
      const data = await res.json().catch(() => null)
      if (!res.ok || (data && data.ok === false)) {
        throw new ApiError(res.status, 'error', data && typeof data.error === 'string' ? data.error : `Upload failed (status ${res.status}).`)
      }
      setMsg('File added.')
      setPicked(null)
      if (input.current) input.current.value = ''
      onDone()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-upload">
      <h3 className="adm-h3">Add a file</h3>
      <p className="adm-help">JPG, PNG or PDF, up to 10 MB. The file is stored with the registration and the change is written to its history.</p>
      <div className="adm-upload-row">
        <div className="adm-field">
          <label htmlFor={`adm-up-kind-${code}`}>Type</label>
          <select id={`adm-up-kind-${code}`} className="adm-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="adm-field adm-file-field">
          <span id={`adm-up-lab-${code}`}>File</span>
          <div className="adm-file">
            <input id={`adm-up-file-${code}`} ref={input} type="file" accept="image/jpeg,image/png,application/pdf" className="adm-vh" aria-labelledby={`adm-up-lab-${code}`} onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
            <label htmlFor={`adm-up-file-${code}`} className="adm-btn adm-small">
              {picked ? 'Change file' : 'Choose file'}
            </label>
            <span className={picked ? 'adm-file-name' : 'adm-file-name adm-muted'}>{picked ? `${picked.name} · ${fileSize(picked.size)}` : 'JPG, PNG or PDF'}</span>
          </div>
        </div>
        <button type="button" className="adm-btn adm-primary" onClick={send} disabled={busy || !picked}>
          {busy ? 'Uploading' : 'Upload'}
        </button>
      </div>
      {err && <Status kind="error">{err}</Status>}
      {msg && <Status kind="ok">{msg}</Status>}
    </div>
  )
}

export function CsvDownload() {
  const [full, setFull] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async () => {
    setBusy(true)
    setErr('')
    try {
      const res = await fetch(`${API_ORIGIN}/api/admin/registrations/export.csv?stage=all${full ? '&full=1' : ''}`, { headers: { Authorization: `Bearer ${getToken()}` }, cache: 'no-store' })
      if (res.status === 401) {
        notifyUnauthorized()
        throw new ApiError(401, 'unauthorized', 'Your session ended. Sign in again.')
      }
      if (!res.ok) throw new ApiError(res.status, 'error', `Export failed (status ${res.status}).`)
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = 'ilead-2027-registrations.csv'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-actions">
      <button type="button" className="adm-btn" onClick={run} disabled={busy}>
        {busy ? 'Preparing CSV' : 'Download CSV'}
      </button>
      <label className="adm-check">
        <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Include ID number, date of birth, emergency contact and medical notes
      </label>
      {err && <Status kind="error">{err}</Status>}
    </div>
  )
}
