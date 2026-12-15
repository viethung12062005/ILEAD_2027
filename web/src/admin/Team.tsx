import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { fmtWhen, makePassword } from './format'
import { Me, ROLE_LABEL, ROLE_NOTE, Role, api, can, errText } from './session'
import { AdminUser } from './types'
import { CopyButton, Modal, Status } from './ui'

export function PasswordField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <>
      <label htmlFor={id}>Password</label>
      <div className="adm-inline">
        <input id={id} type="text" autoComplete="new-password" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-help`} />
        <button type="button" className="adm-btn" onClick={() => onChange(makePassword())}>
          Generate
        </button>
      </div>
      <p id={`${id}-help`} className="adm-help">
        12 to 200 characters. Give it to the person yourself; it is not shown again.
      </p>
    </>
  )
}

export function AddAccount({ onAdded }: { onAdded: (m: string, password: string) => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('dele')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!name.trim() || !email.trim()) return setErr('Enter a name and a user.')
    if (password.length < 12) return setErr('The password needs at least 12 characters.')
    setBusy(true)
    try {
      await api('POST', '/api/admin/users', { name: name.trim(), email: email.trim(), role, password })
      onAdded(`Account created for ${email.trim()}.`, password)
      setName('')
      setEmail('')
      setPassword('')
      setRole('dele')
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="adm-card" onSubmit={submit} noValidate>
      <h2 className="adm-h2">Add an account</h2>
      <div className="adm-grid">
        <div className="adm-field">
          <label htmlFor="adm-new-name">Name</label>
          <input id="adm-new-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <div className="adm-field">
          <label htmlFor="adm-new-email">User</label>
          <input id="adm-new-email" type="text" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </div>
        <div className="adm-field">
          <label htmlFor="adm-new-role">Role</label>
          <select id="adm-new-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <small className="adm-help">{ROLE_NOTE[role]}</small>
        </div>
      </div>
      <PasswordField id="adm-new-pass" value={password} onChange={setPassword} />
      {err && <Status kind="error">{err}</Status>}
      <button className="adm-btn adm-primary" disabled={busy}>
        {busy ? 'Creating' : 'Create account'}
      </button>
    </form>
  )
}

export function ResetPassword({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: (m: string, password: string) => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 12) return setErr('The password needs at least 12 characters.')
    setBusy(true)
    setErr('')
    try {
      await api('PATCH', `/api/admin/users/${user.id}`, { password })
      onDone(`New password set for ${user.email}.`, password)
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={`Reset password for ${user.name}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <PasswordField id="adm-reset-pass" value={password} onChange={setPassword} />
        {err && <Status kind="error">{err}</Status>}
        <div className="adm-actions">
          <button className="adm-btn adm-primary" disabled={busy}>
            {busy ? 'Saving' : 'Set password'}
          </button>
          <button type="button" className="adm-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function TeamTab({ me }: { me: Me }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string; password?: string } | null>(null)
  const [reset, setReset] = useState<AdminUser | null>(null)
  const load = useCallback(async () => {
    try {
      const r = await api<{ users: AdminUser[] }>('GET', '/api/admin/users')
      setUsers(r.users)
    } catch (x) {
      setMsg({ kind: 'error', text: errText(x) })
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const patch = async (u: AdminUser, body: Record<string, unknown>, done: string) => {
    setMsg(null)
    try {
      await api('PATCH', `/api/admin/users/${u.id}`, body)
      setMsg({ kind: 'ok', text: done })
      await load()
    } catch (x) {
      setMsg({ kind: 'error', text: errText(x) })
    }
  }
  const added = (text: string, password: string) => {
    setReset(null)
    setMsg({ kind: 'ok', text, password })
    void load()
  }
  return (
    <>
      {msg && (
        <Status kind={msg.kind}>
          {msg.text}
          {msg.password && (
            <>
              {' '}
              Password: <code>{msg.password}</code> <CopyButton text={msg.password} label="the password" />
            </>
          )}
        </Status>
      )}
      <div className="adm-scroll">
        <table className="adm-table adm-table-narrow">
          <thead>
            <tr>
              <th>Name</th>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
              <th>Last sign-in</th>
              <th>
                <span className="adm-vh">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(users ?? []).map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td className="adm-tc">{u.email}</td>
                <td>
                  <span className="adm-chip">{ROLE_LABEL[u.role] || u.role}</span>
                </td>
                <td>
                  <span className={u.active ? 'adm-chip adm-chip-ok' : 'adm-chip adm-chip-off'}>{u.active ? 'Active' : 'Deactivated'}</span>
                </td>
                <td>{fmtWhen(u.lastLoginAt)}</td>
                <td className="adm-row-actions">
                  <button type="button" className="adm-btn adm-small" onClick={() => setReset(u)}>
                    Reset password
                  </button>
                  <select
                    className="adm-small-select"
                    aria-label={`Role of ${u.name}`}
                    value={u.role}
                    onChange={(e) => patch(u, { role: e.target.value }, `${u.name} is now ${ROLE_LABEL[e.target.value as Role]}.`)}
                  >
                    {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="adm-btn adm-small" onClick={() => patch(u, { active: !u.active }, u.active ? `${u.name} can no longer sign in.` : `${u.name} can sign in again.`)}>
                    {u.active ? 'Deactivate' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
            {users && users.length === 0 && (
              <tr>
                <td colSpan={6} className="adm-empty">
                  No accounts yet. Add the first owner below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <AddAccount onAdded={added} />
      {reset && <ResetPassword user={reset} onClose={() => setReset(null)} onDone={added} />}
    </>
  )
}
