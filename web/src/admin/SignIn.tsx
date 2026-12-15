import { useState, type FormEvent } from 'react'
import { ApiError, Me, api, errText, setToken } from './session'
import { Brand, Status } from './ui'

export function SignIn({ notice, onDone }: { notice: string; onDone: (me: Me) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!email.trim() || !password) return setErr('Enter your user and password.')
    setBusy(true)
    try {
      const r = await api<{ token: string; user: Me }>('POST', '/api/admin/login', { email: email.trim(), password }, '')
      setToken(r.token)
      setPassword('')
      onDone(r.user)
    } catch (x) {
      setErr(x instanceof ApiError && x.status === 401 ? 'Wrong user or password.' : errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="adm-auth">
      <form className="adm-auth-card" onSubmit={submit} noValidate>
        <Brand large />
        <h1 className="adm-h1">Sign in</h1>
        {notice && <Status kind="info">{notice}</Status>}
        <label htmlFor="adm-email">User</label>
        <input id="adm-email" type="text" autoCapitalize="none" spellCheck={false} autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="adm-password">Password</label>
        <input id="adm-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <Status kind="error">{err}</Status>}
        <button className="adm-btn adm-primary adm-wide" disabled={busy}>
          {busy ? 'Signing in' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
