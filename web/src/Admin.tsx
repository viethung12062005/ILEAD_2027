import './styles.css'
import './admin/admin.css'
import './admin/insights.css'
import './admin/sop.css'
import { useEffect, useState } from 'react'
import { AdjustmentsTab } from './admin/Adjustments'
import { AnalyticsTab } from './admin/Analytics'
import { Dashboard } from './admin/Dashboard'
import { RoundsTab } from './admin/Rounds'
import { MerchTab } from './admin/Merch'
import { MailEditor, SettingsTab } from './admin/Settings'
import { SignIn } from './admin/SignIn'
import { SopTab } from './admin/Sop'
import { TeamTab } from './admin/Team'
import { Orders } from './admin/registrations/List'
import { Me, ROLE_LABEL, api, can, getToken, setActiveMe, setOnUnauthorized, setToken } from './admin/session'
import { ListStart, View } from './admin/types'
import { Brand } from './admin/ui'

/* Internal admin page for OC F&L / OC Delegation. Reached only by /admin, not linked anywhere.
   The admin token lives in memory and sessionStorage only. It is never put in a URL, a log or an error message. */

const VIEW_TITLE: Record<View, string> = { dashboard: 'Dashboard', mail: 'Payment mail', orders: 'Registrations', merch: 'Merchandise', analytics: 'Analytics', adjustments: 'Adjustments', rounds: 'Rounds', sop: 'SOP and grading', settings: 'Settings', team: 'Team' }

export function AdminPage() {
  const [me, setMe] = useState<Me | null>(null)
  const [checking, setChecking] = useState(!!getToken())
  const [view, setView] = useState<View | null>(null)
  const [listStart, setListStart] = useState<ListStart | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    document.title = 'Admin | ILEAD 2027'
    setOnUnauthorized(() => {
      setToken('')
      setMe(null)
      setNotice('Your session ended. Sign in again.')
    })
    if (getToken()) {
      api<{ user: Me }>('GET', '/api/admin/me')
        .then((r) => setMe(r.user))
        .catch(() => {})
        .finally(() => setChecking(false))
    }
    return () => {
      setOnUnauthorized(() => {})
    }
  }, [])
  const signOut = () => {
    setToken('')
    setMe(null)
    setNotice('')
    setView(null)
  }
  if (checking) {
    return (
      <div className="adm">
        <p className="adm-help adm-loading">Loading</p>
      </div>
    )
  }
  if (!me) {
    return (
      <div className="adm">
        <SignIn notice={notice} onDone={(u) => {
          setNotice('')
          /* The sign-in reply has no permission list; /me does. Fall back to the reply if /me fails. */
          api<{ user: Me }>('GET', '/api/admin/me').then((r) => setMe(r.user)).catch(() => setMe(u))
        }} />
      </div>
    )
  }
  const NEED: Record<View, string> = { dashboard: 'dashboard.view', mail: 'mail.manage', orders: 'orders.view', merch: 'orders.manage', analytics: 'analytics.view', adjustments: 'adjustments.view', rounds: 'orders.view', sop: 'orders.view', settings: 'settings.manage', team: 'users.manage' }
  setActiveMe(me)
  const views = (Object.keys(NEED) as View[]).filter((v) => can(me, NEED[v]))
  const current: View | null = view && views.includes(view) ? view : views[0] || null
  return (
    <div className="adm">
      <div className="adm-shell">
        <aside className="adm-side">
          <Brand />
          <nav aria-label="Admin sections" className="adm-nav">
            {views.map((v) => (
              <button key={v} type="button" className="adm-nav-item" aria-current={current === v ? 'page' : undefined} onClick={() => { setListStart(null); setView(v) }}>
                {VIEW_TITLE[v]}
              </button>
            ))}
          </nav>
          <div className="adm-user">
            <strong>{me.name}</strong>
            <small>{me.roleLabel || ROLE_LABEL[me.role]}</small>
            <button type="button" className="adm-btn adm-small" onClick={signOut}>
              Sign out
            </button>
          </div>
        </aside>
        <div className="adm-content">
          <header className="adm-top">
            <h1 className="adm-h1">{current ? VIEW_TITLE[current] : 'No access'}</h1>
          </header>
          <main className="adm-main">
            {current === 'dashboard' ? <Dashboard onOpen={(v, start) => { setListStart(start ?? null); setView(v) }} /> : current === 'orders' ? <Orders start={listStart} /> : current === 'merch' ? <MerchTab me={me} /> : current === 'mail' ? <MailEditor me={me} /> : current === 'analytics' ? <AnalyticsTab /> : current === 'settings' ? <SettingsTab /> : current === 'team' ? <TeamTab /> : current === 'adjustments' ? <AdjustmentsTab /> : current === 'rounds' ? <RoundsTab canEdit={can(me, 'orders.manage')} /> : current === 'sop' ? <SopTab canEdit={can(me, 'orders.manage')} /> : <p className="adm-help">This account has no sections yet. Ask an Admin to check its role.</p>}
          </main>
        </div>
      </div>
    </div>
  )
}
