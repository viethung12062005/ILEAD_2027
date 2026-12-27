import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PKG_NAMES, STAGES, STAGE_LABEL } from '../constants'
import { dayOf, pkgName, vnd } from '../format'
import { DateFilter, NO_DATE, NO_PIC, dateRange, lcOptions, matches, picOptions, stageCounts } from './filters'
import { Picked, passes, slicersOf, startPicked } from './slicers'
import { DeadlineChips, MarkPaid, OdTick, Slicers } from './Tracking'
import { OrderWindow } from './Details'
import { PageMode } from './PageMode'
import { CsvDownload } from './Files'
import { ApiError, api, errText, may } from '../session'
import { GradingConfig, GradingReply, ListStart, Opts, Order } from '../types'
import { CopyButton, MailChip, Modal, PaidMailChip, StageChip, Status } from '../ui'

/* A grader picks their name once per browser and keeps seeing their own forms. */
const PIC_KEY = 'ilead-admin-pic'
const savedPic = () => {
  try {
    return localStorage.getItem(PIC_KEY) ?? ''
  } catch {
    return ''
  }
}

export function Orders({ start }: { start?: ListStart | null }) {
  const [stage, setStage] = useState<string>(start?.stage ?? 'in_review')
  const [picked, setPicked] = useState<Picked>(() => startPicked(start))
  /* Opened from a dashboard card: show what the card counted, not only one grader's part. */
  const [pic, setPicFilter] = useState(() => (start ? '' : savedPic()))
  const [grading, setGrading] = useState<GradingConfig | null>(null)
  const [payOrder, setPayOrder] = useState<Order | null>(null)
  const [rows, setRows] = useState<Order[] | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [pkg, setPkg] = useState('')
  const [date, setDate] = useState<DateFilter>(NO_DATE)
  const [lc, setLc] = useState('')
  const [newest, setNewest] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const [quickAct, setQuickAct] = useState<{ order: Order; act: 'approve' | 'reject' } | null>(null)
  const [quickReason, setQuickReason] = useState('')
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickErr, setQuickErr] = useState('')
  const snap = useRef<Order | null>(null)
  const [note, setNote] = useState('')
  const reqId = useRef(0)

  /* Every stage is loaded once, so the filters apply to the list, the totals and the tab numbers alike. */
  const load = useCallback(async () => {
    const id = ++reqId.current
    setErr('')
    const get = (s: string) => api<{ orders: Order[] }>('GET', `/api/admin/registrations?stage=${s}`)
    try {
      let list: Order[]
      try {
        list = (await get('all')).orders
      } catch (x) {
        if (!(x instanceof ApiError && x.status === 400)) throw x
        /* A server without stage=all: ask for each stage. */
        list = (await Promise.all(STAGES.map(([s]) => get(s)))).flatMap((r) => r.orders)
      }
      if (id === reqId.current) setRows(list)
    } catch (x) {
      if (id === reqId.current) setErr(errText(x))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [stage, load])

  const setPic = (v: string) => {
    setPicFilter(v)
    try {
      localStorage.setItem(PIC_KEY, v)
    } catch {
      /* private window */
    }
  }
  useEffect(() => {
    /* A server without grading settings has no PIC: the filter stays hidden. */
    api<GradingReply>('GET', '/api/admin/grading')
      .then((r) => setGrading(r.config))
      .catch(() => {})
  }, [])
  const pics = useMemo(() => picOptions(rows ?? [], grading?.graders.map((g) => g.name) ?? []), [rows, grading])
  const hasPic = useMemo(() => (rows ?? []).some((o) => o.pic !== undefined), [rows])
  const picFilter = hasPic && (pic === NO_PIC || pics.includes(pic)) ? pic : ''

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
  const lcs = useMemo(() => lcOptions(rows ?? []), [rows])
  const range = dateRange(date, Date.now())
  /* Rows of every stage that pass the filters; the tabs count these. */
  const found = useMemo(
    () => (rows ? rows.filter((o) => matches(o, { q, pkg, lc, pic: picFilter, from: range.from, to: range.to })) : null),
    [rows, q, pkg, lc, picFilter, range.from, range.to]
  )
  const counts = useMemo(() => stageCounts(found ?? []), [found])
  const inStage = useMemo(() => (rows ? rows.filter((o) => o.stage === stage).length : 0), [rows, stage])
  const stageRows = useMemo(() => (found ?? []).filter((o) => o.stage === stage), [found, stage])
  const groups = useMemo(() => slicersOf(stage, rows ?? []), [stage, rows])
  const tags = useMemo(() => picked[stage] ?? [], [picked, stage])
  const shown = useMemo(() => {
    if (!found) return null
    const now = Date.now()
    const list = stageRows.filter((o) => passes(o, groups, tags, now))
    const key = (o: Order) => (typeof o.createdAt === 'number' ? o.createdAt : Date.parse(String(o.createdAt)) || 0)
    return [...list].sort((a, b) => (newest ? key(b) - key(a) : key(a) - key(b)))
  }, [found, stageRows, groups, tags, newest])
  const filtered = !!(q.trim() || pkg || lc || picFilter || date.preset || tags.length)
  const clearFilters = () => {
    setQ('')
    setPkg('')
    setLc('')
    setDate(NO_DATE)
    setPic('')
    setPicked({})
  }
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
          const n = counts[id]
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
          <label htmlFor="adm-date" className="adm-vh">
            Created date (Vietnam time)
          </label>
          <select id="adm-date" value={date.preset} onChange={(e) => setDate({ ...date, preset: e.target.value as DateFilter['preset'] })}>
            <option value="">Created: all time</option>
            <option value="today">Created today</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="custom">Custom range</option>
          </select>
          {date.preset === 'custom' && (
            <>
              <label className="adm-date">
                From
                <input type="date" value={date.from} max={date.to || undefined} onChange={(e) => setDate({ ...date, from: e.target.value })} />
              </label>
              <label className="adm-date">
                To
                <input type="date" value={date.to} min={date.from || undefined} onChange={(e) => setDate({ ...date, to: e.target.value })} />
              </label>
            </>
          )}
          <label htmlFor="adm-lc" className="adm-vh">
            LC / OE
          </label>
          <select id="adm-lc" value={lc} onChange={(e) => setLc(e.target.value)}>
            <option value="">All LC / OE</option>
            {lcs.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          {hasPic && (
            <>
              <label htmlFor="adm-pic" className="adm-vh">
                PIC (grader)
              </label>
              <select id="adm-pic" value={picFilter} onChange={(e) => setPic(e.target.value)}>
                <option value="">All PICs</option>
                {pics.map((n) => (
                  <option key={n} value={n}>
                    PIC: {n}
                  </option>
                ))}
                <option value={NO_PIC}>No PIC</option>
              </select>
            </>
          )}
          <label htmlFor="adm-sort" className="adm-vh">
            Sort
          </label>
          <select id="adm-sort" value={newest ? 'new' : 'old'} onChange={(e) => setNewest(e.target.value === 'new')}>
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
          </select>
          {filtered && (
            <button type="button" className="adm-btn" onClick={clearFilters}>
              Clear filters
            </button>
          )}
          <button type="button" className="adm-btn" onClick={() => load()}>
            Reload
          </button>
        </div>
        <Slicers groups={groups} rows={stageRows} picked={tags} onChange={(next) => setPicked({ ...picked, [stage]: next })} />
        <div aria-live="polite">{note && <Status kind="ok">{note}</Status>}</div>
        {err && <Status kind="error">{err}</Status>}
        {!err && shown === null && <p className="adm-help adm-block">Loading registrations</p>}
        {shown && (
          <p className="adm-help adm-tally">
            {shown.length} {shown.length === 1 ? 'registration' : 'registrations'}
            {shown.length !== inStage ? ` of ${inStage}` : ''} · {vnd(total)}
          </p>
        )}
        {shown && shown.length === 0 && <p className="adm-help adm-block">{inStage ? 'No registration in this stage matches the filters.' : 'No registrations in this stage.'}</p>}
        {shown && shown.length > 0 && (
          <>
            <div className="adm-reg-wrap">
              <table className="adm-reg">
                <caption className="adm-vh">Registrations in stage {STAGE_LABEL[stage] ?? stage}</caption>
                <thead>
                  <tr>
                    {['Delegate', 'Package', 'PIC', 'Amount', 'Created', 'Status', ''].map((h, i) => (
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
                      onPaid={() => {
                        /* A Combo 3 is confirmed member by member, in the details window. */
                        if (!o.members) return setPayOrder(o)
                        snap.current = o
                        setFresh(null)
                        setOpen(o.code)
                      }}
                      onOd={(who, joined) => {
                        setNote(`${who.name}: ${joined ? 'in the OD group' : 'taken off the OD group list'}.`)
                        void load()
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
            grading={grading}
            onClose={() => setOpen(null)}
            onChanged={(m) => {
              setNote(m)
              void refreshOpen(winOrder.code)
              void load()
            }}
            onEdited={(m) => {
              setNote(m)
              void refreshOpen(winOrder.code)
              void load()
            }}
          />
        )}
        {payOrder && (
          <MarkPaid
            o={payOrder}
            onClose={() => setPayOrder(null)}
            onDone={(m) => {
              setPayOrder(null)
              setNote(m)
              void load()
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
                    void load()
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

type RowProps = { o: Order; isOpen: boolean; toggle: () => void; onQuick: (act: 'approve' | 'reject') => void; onPaid: () => void; onOd: (o: Order, joined: boolean) => void }
export function OrderRow({ o, isOpen, toggle, onQuick, onPaid, onOd }: RowProps) {
  const paidMembers = (o.members ?? []).filter((m) => m.paid).length
  return (
    <>
      <tr className={isOpen ? 'adm-row-open' : undefined}>
        <th scope="row" className="adm-c-who">
          <div className="adm-reg-name">{o.name}</div>
          <div className="adm-sub">{o.email}</div>
          <div className="adm-reg-code">
            <span className="adm-code">{o.code}</span>
            <CopyButton text={o.code} label={`code ${o.code}`} />
          </div>
        </th>
        <td className="adm-c-pkg">
          <div>{pkgName(o.packageId)}</div>
          <div className="adm-sub">{o.nation || (o.entities ?? []).join(', ')}</div>
        </td>
        <td className="adm-c-pic">{o.pic ?? <span className="adm-sub">{o.pic === null ? 'No PIC' : ''}</span>}</td>
        <td className="adm-num adm-c-amount">
          {vnd(o.amount)}
          {o.members && <div className="adm-sub">{o.members.filter((m) => m.paid).length}/{o.members.length} paid</div>}
        </td>
        <td className="adm-c-date">{dayOf(o.createdAt)}</td>
        <td className="adm-c-status">
          <div className="adm-flags">
            <StageChip o={o} />
            {o.stage === 'paid' && o.paidAt && <span className="adm-sub">on {dayOf(o.paidAt)}</span>}
            {o.stage === 'paid' && o.latePaid && <span className="adm-chip adm-chip-warn">Paid late</span>}
            {o.stage === 'awaiting_payment' && paidMembers > 0 && (
              <span className="adm-chip adm-chip-ok">
                Paid {paidMembers} of {o.members!.length}
              </span>
            )}
            <DeadlineChips o={o} />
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
          {o.stage === 'paid' && <OdTick o={o} onSaved={onOd} />}
        </td>
        <td className="adm-c-act">
          {o.stage === 'in_review' && may('orders.manage') && (
            <>
              <button type="button" className="adm-btn adm-small adm-primary" onClick={() => onQuick('approve')}>
                Pass<span className="adm-vh"> {o.code}</span>
              </button>
              <button type="button" className="adm-btn adm-small" onClick={() => onQuick('reject')}>
                Fail<span className="adm-vh"> {o.code}</span>
              </button>
            </>
          )}
          {o.stage === 'awaiting_payment' && may('payments.manage') && (
            <button type="button" className="adm-btn adm-small adm-primary" aria-haspopup="dialog" onClick={onPaid}>
              Mark paid<span className="adm-vh"> {o.code}</span>
            </button>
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
