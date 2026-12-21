import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { COUNT_KEY, PKG_NAMES, STAGES, STAGE_LABEL } from '../constants'
import { dayOf, pkgName, vnd } from '../format'
import { OrderWindow } from './Details'
import { PageMode } from './PageMode'
import { CsvDownload } from './Files'
import { api, errText, may } from '../session'
import { Opts, Order } from '../types'
import { CopyButton, MailChip, Modal, PaidMailChip, StageChip, Status } from '../ui'

export function Orders() {
  const [stage, setStage] = useState<string>('in_review')
  const [overdueOnly, setOverdueOnly] = useState(false)
  const [vatFilter, setVatFilter] = useState('')
  const [rows, setRows] = useState<Order[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [pkg, setPkg] = useState('')
  const [newest, setNewest] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const [quickAct, setQuickAct] = useState<{ order: Order; act: 'approve' | 'reject' } | null>(null)
  const [quickReason, setQuickReason] = useState('')
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickErr, setQuickErr] = useState('')
  const snap = useRef<Order | null>(null)
  const [note, setNote] = useState('')
  const reqId = useRef(0)

  const loadCounts = useCallback(async () => {
    try {
      const r = await api<{ counts: Record<string, number> }>('GET', '/api/admin/counts')
      setCounts(r.counts)
    } catch {
      /* the numbers are a convenience; the list shows real errors */
    }
  }, [])
  const load = useCallback(
    async (s: string, ov: boolean, vat: string) => {
      const id = ++reqId.current
      setRows(null)
      setErr('')
      void loadCounts()
      const params = new URLSearchParams({ stage: s })
      if (s === 'awaiting_payment' && ov) params.set('overdue', '1')
      if (s === 'paid' && vat) params.set('vat', vat)
      try {
        const r = await api<{ orders: Order[] }>('GET', `/api/admin/registrations?${params.toString()}`)
        if (id === reqId.current) setRows(r.orders)
      } catch (x) {
        if (id === reqId.current) setErr(errText(x))
      }
    },
    [loadCounts]
  )
  useEffect(() => {
    void load(stage, overdueOnly, vatFilter)
  }, [stage, overdueOnly, vatFilter, load])

  /* Every package of the catalogue, so the filter does not depend on which orders happen to be loaded. */
  const [catalog, setCatalog] = useState<{ id: string; name: string }[]>([])
  useEffect(() => {
    /* The options belong to the editor: a role that cannot edit gets the packages from the loaded rows. */
    if (!may('orders.manage')) return
    api<Opts>('GET', '/api/admin/order-options')
      .then((r) => {
        for (const p of r.packages) PKG_NAMES[p.id] = p.name
        setCatalog(r.packages.map((p) => ({ id: p.id, name: p.name })))
      })
      .catch(() => {})
  }, [])
  const packages = useMemo(() => {
    const known = new Set(catalog.map((p) => p.id))
    const extra = Array.from(new Set((rows ?? []).map((o) => o.packageId).filter((x): x is string => !!x && !known.has(x)))).sort()
    return [...catalog, ...extra.map((id) => ({ id, name: pkgName(id) }))]
  }, [catalog, rows])
  const shown = useMemo(() => {
    if (!rows) return null
    const t = q.trim().toLowerCase()
    let list = rows.filter((o) => (!t || `${o.code} ${o.name} ${o.email} ${o.nation ?? ''} ${o.transferContent}`.toLowerCase().includes(t)) && (!pkg || o.packageId === pkg))
    const key = (o: Order) => (typeof o.createdAt === 'number' ? o.createdAt : Date.parse(String(o.createdAt)) || 0)
    list = [...list].sort((a, b) => (newest ? key(b) - key(a) : key(a) - key(b)))
    return list
  }, [rows, q, pkg, newest])
  const total = useMemo(() => (shown ?? []).reduce((n, o) => n + (o.amount || 0), 0), [shown])

  /* The open registration is re-read after every action, so the window shows its new state even when it left this stage.
     A server without the single-registration route keeps the last row we have. */
  const [fresh, setFresh] = useState<Order | null>(null)
  const refreshOpen = async (code: string) => {
    try {
      const r = await api<{ order: Order }>('GET', `/api/admin/registrations/${encodeURIComponent(code)}`)
      setFresh(r.order)
    } catch {
      /* keep what is shown */
    }
  }
  const winOrder = open ? ((fresh?.code === open ? fresh : null) ?? (rows ?? []).find((x) => x.code === open) ?? (snap.current?.code === open ? snap.current : null)) : null
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1
    if (n < 0) return
    const j = (n + STAGES.length) % STAGES.length
    setStage(STAGES[j][0])
    setOpen(null)
    tabRefs.current[j]?.focus()
    e.preventDefault()
  }

  return (
    <section aria-labelledby="adm-orders-h">
      <h2 id="adm-orders-h" className="adm-h2">
        Registrations
      </h2>
      <PageMode />
      <div role="tablist" aria-label="Registration stage" className="adm-tabs">
        {STAGES.map(([id, label], i) => {
          const n = counts[COUNT_KEY[id]]
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[i] = el
              }}
              role="tab"
              id={`adm-tab-${id}`}
              aria-selected={stage === id}
              aria-controls="adm-orders-panel"
              tabIndex={stage === id ? 0 : -1}
              className="adm-tab"
              onClick={() => {
                setStage(id)
                setOpen(null)
              }}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {label}
              {n ? <span className="adm-count">{n}</span> : null}
            </button>
          )
        })}
      </div>
      <div id="adm-orders-panel" role="tabpanel" aria-labelledby={`adm-tab-${stage}`}>
        <div className="adm-bar">
          <label htmlFor="adm-search" className="adm-vh">
            Search loaded registrations by code, name, e-mail, nation or transfer content
          </label>
          <input id="adm-search" type="search" placeholder="Search code, name, e-mail, nation" value={q} onChange={(e) => setQ(e.target.value)} />
          <label htmlFor="adm-pkg" className="adm-vh">
            Package
          </label>
          <select id="adm-pkg" value={pkg} onChange={(e) => setPkg(e.target.value)}>
            <option value="">All packages</option>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <label htmlFor="adm-sort" className="adm-vh">
            Sort
          </label>
          <select id="adm-sort" value={newest ? 'new' : 'old'} onChange={(e) => setNewest(e.target.value === 'new')}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
          </select>
          {stage === 'awaiting_payment' && (
            <label className="adm-check">
              <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
              Overdue only{counts.overdue ? ` (${counts.overdue})` : ''}
            </label>
          )}
          {stage === 'paid' && (
            <>
              <label htmlFor="adm-vat" className="adm-vh">
                VAT invoice filter
              </label>
              <select id="adm-vat" value={vatFilter} onChange={(e) => setVatFilter(e.target.value)}>
                <option value="">All VAT</option>
                <option value="requested_missing">VAT invoice requested, not attached</option>
                <option value="attached">VAT attached</option>
                <option value="none">No VAT</option>
              </select>
            </>
          )}
          <button type="button" className="adm-btn" onClick={() => load(stage, overdueOnly, vatFilter)}>
            Reload
          </button>
        </div>
        <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
        {err && <Status kind="error">{err}</Status>}
        {!err && shown === null && <p className="adm-help adm-block">Loading registrations</p>}
        {shown && shown.length === 0 && <p className="adm-help adm-block">{rows && rows.length ? 'No loaded registration matches the filters.' : 'No registrations in this stage.'}</p>}
        {shown && shown.length > 0 && (
          <>
            <p className="adm-help adm-tally">
              {shown.length} {shown.length === 1 ? 'registration' : 'registrations'}
              {rows && shown.length !== rows.length ? ` of ${rows.length}` : ''} · {vnd(total)}
            </p>
            <div className="adm-scroll">
              <table className="adm-table">
                <caption className="adm-vh">Registrations in stage {STAGE_LABEL[stage] ?? stage}</caption>
                <thead>
                  <tr>
                    {['Registration', 'Delegate', 'Nation', 'Package', 'Amount', 'Created', 'Status', ''].map((h, i) => (
                      <th key={i} scope="col" className={h === 'Amount' ? 'adm-num' : undefined}>
                        {h || <span className="adm-vh">Details</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((o) => (
                    <OrderRow
                      key={o.code}
                      o={o}
                      isOpen={open === o.code}
                      toggle={() => {
                        snap.current = o
                        setFresh(null)
                        setOpen(open === o.code ? null : o.code)
                      }}
                      onQuick={(act) => {
                        setQuickAct({ order: o, act })
                        setQuickReason('')
                        setQuickErr('')
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {winOrder && (
          <OrderWindow
            key={winOrder.code}
            o={winOrder}
            onClose={() => setOpen(null)}
            onChanged={(m) => {
              setNote(m)
              void refreshOpen(winOrder.code)
              void load(stage, overdueOnly, vatFilter)
            }}
            onEdited={(m) => {
              setNote(m)
              void refreshOpen(winOrder.code)
              void load(stage, overdueOnly, vatFilter)
            }}
          />
        )}
        {quickAct && (
          <Modal
            title={quickAct.act === 'approve' ? `Pass registration ${quickAct.order.code}` : `Fail registration ${quickAct.order.code}`}
            onClose={() => !quickBusy && setQuickAct(null)}
          >
            <dl className="adm-dl">
              <dt>Delegate</dt>
              <dd>{quickAct.order.name}</dd>
              <dt>E-mail</dt>
              <dd>{quickAct.order.email}</dd>
              <dt>Amount</dt>
              <dd>{quickAct.order.members ? `${vnd(quickAct.order.members[0].amount)} per member (${quickAct.order.members.length} members)` : vnd(quickAct.order.amount)}</dd>
            </dl>
            {quickAct.act === 'reject' && (
              <>
                <label htmlFor="adm-q-reason">Reason (optional, internal only)</label>
                <input id="adm-q-reason" value={quickReason} maxLength={500} autoComplete="off" onChange={(e) => setQuickReason(e.target.value)} />
              </>
            )}
            <p className="adm-help">
              {quickAct.act === 'approve'
                ? 'Moves the registration to Awaiting payment. No e-mail is sent automatically.'
                : 'Moves the registration to Failed and frees its ID number and held slots. No e-mail is sent automatically.'}
            </p>
            {quickErr && <Status kind="error">{quickErr}</Status>}
            <div className="adm-actions">
              <button
                type="button"
                className="adm-btn adm-primary"
                disabled={quickBusy}
                onClick={async () => {
                  setQuickBusy(true)
                  setQuickErr('')
                  try {
                    const base = `/api/admin/registrations/${encodeURIComponent(quickAct.order.code)}`
                    if (quickAct.act === 'approve') await api('POST', `${base}/approve`, {})
                    else await api('POST', `${base}/reject`, quickReason.trim() ? { reason: quickReason.trim() } : {})
                    setNote(`${quickAct.order.code}: ${quickAct.act === 'approve' ? 'passed (awaiting payment)' : 'marked Fail'}. No mail sent.`)
                    setQuickAct(null)
                    void load(stage, overdueOnly, vatFilter)
                  } catch (x) {
                    setQuickErr(errText(x))
                  } finally {
                    setQuickBusy(false)
                  }
                }}
              >
                {quickBusy ? 'Saving' : quickAct.act === 'approve' ? 'Confirm Pass' : 'Confirm Fail'}
              </button>
              <button type="button" className="adm-btn" disabled={quickBusy} onClick={() => setQuickAct(null)}>
                Cancel
              </button>
            </div>
          </Modal>
        )}
        {may('orders.export') && <CsvDownload />}
      </div>
    </section>
  )
}

export function OrderRow({ o, isOpen, toggle, onQuick }: { o: Order; isOpen: boolean; toggle: () => void; onQuick: (act: 'approve' | 'reject') => void }) {
  return (
    <>
      <tr className={isOpen ? 'adm-row-open' : undefined}>
        <th scope="row">
          <span className="adm-code">{o.code}</span>
          <CopyButton text={o.code} label={`code ${o.code}`} />
        </th>
        <td>
          <div>{o.name}</div>
          <div className="adm-sub">{o.email}</div>
        </td>
        <td>{o.nation || ''}</td>
        <td>
          <div>{pkgName(o.packageId)}</div>
        </td>
        <td className="adm-num">
          {vnd(o.amount)}
          {o.members && <div className="adm-sub">{o.members.filter((m) => m.paid).length}/{o.members.length} paid</div>}
        </td>
        <td>{dayOf(o.createdAt)}</td>
        <td>
          <div className="adm-flags">
            <StageChip o={o} />
            {o.stage === 'awaiting_payment' && <MailChip o={o} />}
            <PaidMailChip o={o} />
            {o.overdue && o.stage === 'awaiting_payment' && <span className="adm-chip adm-chip-bad">Overdue</span>}
            {o.discountApplied && <span className="adm-chip">Applied for discount</span>}
            {o.vatAttached ? (
              <span className="adm-chip adm-chip-ok">VAT attached</span>
            ) : o.vatRequested && o.stage === 'paid' ? (
              <span className="adm-chip adm-chip-warn">VAT missing</span>
            ) : o.vatRequested ? (
              <span className="adm-chip">VAT requested</span>
            ) : null}
          </div>
        </td>
        <td className="adm-row-actions">
          {o.stage === 'in_review' && may('orders.manage') && (
            <>
              <button type="button" className="adm-btn adm-small adm-primary" onClick={() => onQuick('approve')}>
                Pass<span className="adm-vh"> {o.code}</span>
              </button>{' '}
              <button type="button" className="adm-btn adm-small" onClick={() => onQuick('reject')}>
                Fail<span className="adm-vh"> {o.code}</span>
              </button>{' '}
            </>
          )}
          <button type="button" className="adm-btn adm-small" aria-haspopup="dialog" onClick={toggle}>
            Open
            <span className="adm-vh"> details for {o.code}</span>
          </button>
        </td>
      </tr>
    </>
  )
}
