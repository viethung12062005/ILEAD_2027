import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { MAIL_KEY, MAIL_TEMPLATES, MAIL_TOKENS } from './constants'
import { fillHtml, shrinkImage } from './format'
import { Me, api, errText } from './session'
import { MailHist, MailTpl } from './types'
import { Field, Modal, Status } from './ui'

/* ---------- settings (booklet links) ---------- */
export function SettingsTab() {
  const [vn, setVn] = useState('')
  const [idg, setIdg] = useState('')
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    api<{ bookletUrlVn: string; bookletUrlIdg: string }>('GET', '/api/admin/settings').then(
      (r) => { setVn(r.bookletUrlVn || ''); setIdg(r.bookletUrlIdg || ''); setLoaded(true) },
      (x) => setErr(errText(x)),
    )
  }, [])
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(''); setNote(''); setFieldErr({})
    try {
      const r = await api<{ bookletUrlVn: string; bookletUrlIdg: string }>('PUT', '/api/admin/settings', { bookletUrlVn: vn.trim(), bookletUrlIdg: idg.trim() })
      setVn(r.bookletUrlVn || ''); setIdg(r.bookletUrlIdg || '')
      setNote('Booklet links saved. The registration forms use them straight away.')
    } catch (x) {
      const f = (x as { fields?: Record<string, string> }).fields
      if (f) setFieldErr(f)
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-labelledby="adm-s-h">
      <h2 id="adm-s-h" className="adm-h2">Settings</h2>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      <form className="adm-card" onSubmit={save} noValidate>
        <h3 className="adm-h3">Booklet links</h3>
        <p className="adm-help">Shown to delegates at the start of each registration form. Leave a field empty to hide the link (the international form then falls back to its default link).</p>
        <Field id="set-vn" label="Vietnam delegates booklet link" error={fieldErr.bookletUrlVn} help="A full link that starts with https://">
          <input id="set-vn" type="url" value={vn} onChange={(e) => setVn(e.target.value)} disabled={!loaded} aria-invalid={fieldErr.bookletUrlVn ? true : undefined} aria-describedby={`set-vn-d`} />
        </Field>
        <Field id="set-idg" label="International delegates (IDG) booklet link" error={fieldErr.bookletUrlIdg} help="A full link that starts with https://">
          <input id="set-idg" type="url" value={idg} onChange={(e) => setIdg(e.target.value)} disabled={!loaded} aria-invalid={fieldErr.bookletUrlIdg ? true : undefined} aria-describedby={`set-idg-d`} />
        </Field>
        <button className="adm-btn adm-primary" disabled={busy || !loaded}>{busy ? 'Saving' : 'Save booklet links'}</button>
      </form>
    </section>
  )
}

export function MailEditor({ me }: { me: Me }) {
  const box = useRef<HTMLDivElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [tplKey, setTplKey] = useState<string>(MAIL_KEY)
  const [tpl, setTpl] = useState<MailTpl | null>(null)
  const [subject, setSubject] = useState('')
  const [dirty, setDirty] = useState(false)
  const [hist, setHist] = useState<MailHist[] | null>(null)
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null)
  const [to, setTo] = useState(me.email && me.email.includes('@') ? me.email : '')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const base = `/api/admin/mail-templates/${tplKey}`
  const load = useCallback(async () => {
    try {
      const r = await api<{ template: MailTpl }>('GET', base)
      setTpl(r.template)
      setSubject(r.template.subject)
      if (box.current) fillHtml(box.current, r.template.body_html)
      setDirty(false)
    } catch (x) {
      setErr(errText(x))
    }
  }, [base])
  useEffect(() => { void load() }, [load])
  const html = () => box.current?.innerHTML ?? ''
  const cmd = (c: string, v?: string) => {
    box.current?.focus()
    document.execCommand(c, false, v)
    setDirty(true)
  }
  const addLink = () => {
    const u = window.prompt('Link address (starts with https://)')
    if (u && /^(https:\/\/|mailto:)/i.test(u.trim())) cmd('createLink', u.trim())
  }
  const addToken = (t: string) => cmd('insertText', t)
  const addImage = async (f: File | undefined) => {
    if (!f) return
    setErr('')
    try {
      const src = await shrinkImage(f)
      if (src.length > 700_000) { setErr('That image is too large even after shrinking. Use a smaller one.'); return }
      cmd('insertHTML', `<img src="${src}" alt="">`)
    } catch {
      setErr('That file could not be read as an image.')
    }
    if (pick.current) pick.current.value = ''
  }
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setErr(''); setNote('')
    try { await fn() } catch (x) { setErr(errText(x)) } finally { setBusy('') }
  }
  const save = () => run('save', async () => {
    const r = await api<{ template: MailTpl }>('PUT', base, { subject: subject.trim(), body_html: html() })
    setTpl(r.template)
    setSubject(r.template.subject)
    if (box.current) fillHtml(box.current, r.template.body_html)
    setDirty(false); setHist(null)
    setNote('Saved. New payment mails use this text from now on.')
  })
  const showPreview = () => run('preview', async () => {
    const r = await api<{ subject: string; html: string }>('POST', `${base}/preview`, { subject: subject.trim(), body_html: html() })
    setPreview(r)
  })
  const sendTest = () => run('test', async () => {
    await api('POST', `${base}/test`, { subject: subject.trim(), body_html: html(), to: to.trim() })
    setNote(`Test mail sent to ${to.trim()}. It uses sample data and no real QR code.`)
  })
  const reset = () => {
    if (!window.confirm('Go back to the built-in text? The current version stays in the history.')) return
    void run('reset', async () => {
      const r = await api<{ template: MailTpl }>('POST', `${base}/reset`, {})
      setTpl(r.template); setSubject(r.template.subject)
      if (box.current) fillHtml(box.current, r.template.body_html)
      setDirty(false); setHist(null)
      setNote('Back to the built-in text.')
    })
  }
  const openHistory = () => run('hist', async () => {
    const r = await api<{ history: MailHist[] }>('GET', `${base}/history`)
    setHist(r.history)
  })
  const restore = (h: MailHist) => {
    setSubject(h.subject)
    if (box.current) fillHtml(box.current, h.body_html)
    setDirty(true)
    setNote('Version loaded into the editor. Press Save to use it.')
  }
  return (
    <div className="adm-card adm-mail">
      <div className="adm-dlg-head">
        <h3 className="adm-h3">E-mail templates</h3>
        <div role="tablist" aria-label="Mail template" className="adm-tabs">
          {MAIL_TEMPLATES.map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tplKey === k}
              className="adm-tab"
              onClick={() => {
                if (dirty && !window.confirm('Discard unsaved edits to switch template?')) return
                setTplKey(k)
                setHist(null)
                setPreview(null)
                setErr('')
                setNote('')
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="adm-help">
        You write the subject and the body here, and you can paste straight from Google Docs. Colours, sizes and the outer frame are added when the mail is made; use Preview to see the result.
        {tpl?.isDefault ? ' Now showing the built-in text.' : tpl?.updatedBy ? ` Last saved by ${tpl.updatedBy}.` : ''}
      </p>
      <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
      {err && <Status kind="error">{err}</Status>}
      <Field id="mail-subject" label="Subject">
        <input id="mail-subject" value={subject} maxLength={200} autoComplete="off" onChange={(e) => { setSubject(e.target.value); setDirty(true) }} />
      </Field>
      <div className="adm-mail-bar" role="toolbar" aria-label="Formatting">
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('bold')}>Bold</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('italic')}>Italic</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('formatBlock', 'h3')}>Heading</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('insertUnorderedList')}>Bullets</button>
        <button type="button" className="adm-btn adm-small" onClick={() => cmd('insertOrderedList')}>Numbers</button>
        <button type="button" className="adm-btn adm-small" onClick={addLink}>Link</button>
        <button type="button" className="adm-btn adm-small" onClick={() => pick.current?.click()}>Image</button>
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/gif" hidden onChange={(e) => void addImage(e.target.files?.[0])} />
      </div>
      <div className="adm-mail-tokens">
        <span className="adm-help">Insert:</span>
        {MAIL_TOKENS.map(([t, label]) => (
          <button key={t} type="button" className="adm-chip" title={label} onClick={() => addToken(t)}>{t}</button>
        ))}
      </div>
      <div
        ref={box}
        className="adm-mail-body"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Mail body"
        onInput={() => setDirty(true)}
      />
      <p className="adm-help">Put <code>{'{qr}'}</code> where the payment QR code should appear. Colours and fonts from a pasted doc are dropped so every mail looks the same. Add pictures with the Image button: pictures pasted from a doc stop working after a while.</p>
      <div className="adm-actions">
        <button type="button" className="adm-btn adm-primary" disabled={!!busy || !dirty} onClick={save}>{busy === 'save' ? 'Saving' : 'Save'}</button>
        <button type="button" className="adm-btn" disabled={!!busy} onClick={showPreview}>{busy === 'preview' ? 'Loading' : 'Preview'}</button>
        <button type="button" className="adm-btn" disabled={!!busy} onClick={openHistory}>History</button>
        <button type="button" className="adm-btn" disabled={!!busy || !!tpl?.isDefault} onClick={reset}>Use built-in text</button>
      </div>
      <div className="adm-mail-test">
        <Field id="mail-to" label="Send a test to" help="Uses sample data. The draft above is sent, saved or not.">
          <input id="mail-to" type="email" value={to} autoComplete="off" onChange={(e) => setTo(e.target.value)} />
        </Field>
        <button type="button" className="adm-btn" disabled={!!busy || !to.includes('@')} onClick={sendTest}>{busy === 'test' ? 'Sending' : 'Send test'}</button>
      </div>
      {hist && (
        <div className="adm-mail-hist">
          <h4 className="adm-h4">Saved versions</h4>
          {hist.length === 0 ? <p className="adm-help">Nothing saved yet.</p> : (
            <ul>
              {hist.map((h) => (
                <li key={h.id}>
                  <span>{new Date(h.savedAt).toLocaleString('en-GB')}{h.savedBy ? `, ${h.savedBy}` : ''}: {h.subject}</span>
                  <button type="button" className="adm-btn adm-small" onClick={() => restore(h)}>Load</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {preview && (
        <Modal title="Preview" wide onClose={() => setPreview(null)}>
          <p className="adm-help">Subject: <strong>{preview.subject}</strong></p>
          <iframe className="adm-mail-frame" title="Mail preview" sandbox="" srcDoc={preview.html} />
          <div className="adm-actions">
            <button type="button" className="adm-btn" onClick={() => setPreview(null)}>Close</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
