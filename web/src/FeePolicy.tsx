import { useState, type ReactNode } from 'react'
import { Head } from './Pages'
import { useRegion } from './region'
import { Art, Scene } from './ui'
import { HALVES, INCLUDED_VN, NIGHT, NOT_INCLUDED } from './inclusions'

/* Fee Policy page. Every price, round, deadline and fine is the server's answer for this visitor's audience (GET /api/registration/config
   returns one audience only), so no amount or date lives in this bundle. What is written here are the rules and the steps: durations and
   percentages, never money, bank details or contact people (those stay in the full Fee Policy document the page links to). */

type Pkg = { id: string; base: string; name: string; region: string; price: number; currency: string; note: string }
type Round = { id: string; name: string; from: string; to: string; label: string; open: boolean; state?: 'upcoming' | 'open' | 'closed'; packages: string[] }
type Deadline = { deadline?: string; id: string; name: string; label: string; roundIds?: string[] }
type Payment = { feeDeadlines?: Deadline[]; dueDaysAfterEmail?: number; lateFineVnd?: number; lateFineMerchVnd?: number; lateFineUsdApprox?: number; violatorFineVnd?: number; cancelBy?: { date: string; label: string }; feeUsd?: number; feePolicyUrl?: string }
type Cfg = { serverTime?: string; packages?: Pkg[]; rounds?: Round[]; payment?: Payment }

const REGION_LABEL: Record<string, string> = { north: 'North Region', south: 'Other regions (Ho Chi Minh, Da Nang, Can Tho)', all: 'All regions', intl: 'International Delegate Fee' }
const money = (n: number, cur: string) => `${new Intl.NumberFormat('en-US').format(n)} ${cur}`

const INCLUDED_INTL = [
  'A T-shirt of ILEAD 2027 & Delegate Welcome Kit',
  'Meals and accommodation for 5 days 4 nights at the venue (lunch and dinner on day 1, three meals a day from day 2 to day 4, breakfast and lunch on day 5)',
  'Transportation from Hanoi to the venue on day 1 and back to Hanoi on day 5',
  'New friends and unforgettable memories',
]
/** What one package includes. Vietnam packages share the Domestic Delegation Fee Policy list (Early Bird, OCIP and Combo 3 carry it unchanged); the international list is its own. */
const includedFor = (vn: boolean) => (vn ? INCLUDED_VN : INCLUDED_INTL)
/** Packages that carry the full programme. The others (half, award night) have their own lists. */
const FULL_BASES = ['full', 'early', 'ocip', 'group3', 'idg']
/** Packages that show an Included / Not included sheet (the price note under the tiles is then redundant). */
const hasSheet = (base: string) => FULL_BASES.includes(base) || base === 'half' || base === 'night'

/** The Vietnam delegate page follows the open round. While none is open it stays on the last round that started, or on this one before any has. */
const PINNED_ROUND = 'round1'

export function FeePolicy() {
  const r = useRegion()
  const cfg = (r.status === 'ready' ? r.config : {}) as Cfg
  const rounds = cfg.rounds ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const vn = r.status === 'ready' && r.region === 'vn'
  /* On the Vietnam page the round that is open now (the last one that started when none is) is shown selected and the other rounds cannot be opened. The international page is not pinned. */
  const live = rounds.find((x) => x.open && x.id !== 'idg')
  const today = new Date(Date.parse(cfg.serverTime ?? '') + 7 * 3600_000 || 0).toISOString().slice(0, 10) // Vietnam day
  const last = rounds.filter((x) => x.id !== 'idg' && x.from <= today).at(-1)
  const pinned = vn ? (live ? live.id : last ? last.id : rounds.some((x) => x.id === PINNED_ROUND) ? PINNED_ROUND : undefined) : undefined
  const round = rounds.find((x) => x.id === pinned) ?? rounds.find((x) => x.id === picked) ?? rounds.find((x) => x.open) ?? rounds[0]

  return (
    <>
      <Head
        tone="water"
        eyebrow="ILEAD 2027"
        title="Fee Policy"
        art={<Art name="ribbon-d" className="drift reg-ribbon" style={{ right: '-7%', top: '34%', width: '24vw' }} speed={0.08} />}
      >
        <p>{r.status === 'ready' ? (vn ? 'What a delegate from Vietnam pays, and how payment, late payment and cancellation work.' : 'What an international delegate pays, and how payment, late payment and cancellation work.') : 'The fee for each registration round.'}</p>
      </Head>
      <Scene tone="water">
        {r.status === 'loading' && <p className="fine">Loading the fees</p>}
        {r.status === 'error' && <p className="fine">The fees could not be loaded. Please try again in a moment.</p>}
        {r.status === 'ready' && round && <Rounds cfg={cfg} rounds={rounds} round={round} vn={vn} pinned={pinned} onPick={setPicked} />}
        {r.status === 'ready' && !round && <p>The fees will be announced soon.</p>}
        {r.status === 'ready' && <Rules pay={cfg.payment ?? {}} vn={vn} />}
      </Scene>
    </>
  )
}

/** A round that has not started cannot be opened yet: its prices and rules are not shown until it begins. */
function roundState(x: Round, serverTime?: string): 'open' | 'closed' | 'soon' {
  if (x.open) return 'open'
  if (x.state) return x.state === 'upcoming' ? 'soon' : 'closed'
  const today = (serverTime ?? '').slice(0, 10)
  if (today && x.to < today) return 'closed'
  return 'soon'
}

function Rounds({ cfg, rounds, round, vn, pinned, onPick }: { cfg: Cfg; rounds: Round[]; round: Round; vn: boolean; pinned?: string; onPick: (id: string) => void }) {
  const pkgs = cfg.packages ?? []
  const pay = cfg.payment ?? {}
  // One group per package family: the north and south prices of the same package sit side by side.
  const groups: { base: string; name: string; note: string; prices: { region: string; price: number; currency: string }[] }[] = []
  for (const id of round.packages) {
    const p = pkgs.find((x) => x.id === id)
    if (!p) continue
    let g = groups.find((x) => x.base === p.base)
    if (!g) groups.push((g = { base: p.base, name: p.name, note: p.note, prices: [] }))
    g.prices.push({ region: p.region, price: p.price, currency: p.currency })
  }
  const deadlineOf = (id: string) => (pay.feeDeadlines ?? []).find((d) => (d.roundIds ?? [d.id]).includes(id))
  const deadline = deadlineOf(round.id)
  /** Payment deadline of a round as a Vietnam day, for its card in the timeline. */
  const due = (id: string) => {
    const t = Date.parse(deadlineOf(id)?.deadline ?? '')
    return Number.isNaN(t) ? null : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' })
  }
  const single = rounds.length === 1
  const usable = rounds.filter((x) => roundState(x, cfg.serverTime) !== 'soon' && (!pinned || x.id === pinned))
  const onKey = (e: React.KeyboardEvent, id: string) => {
    const i = usable.findIndex((x) => x.id === id)
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1
    if (n < 0 || !usable.length) return
    const next = usable[(n + usable.length) % usable.length].id
    onPick(next)
    document.getElementById(`fee-tab-${next}`)?.focus()
    e.preventDefault()
  }

  return (
    <>
      <h2 className="fee-h">{single ? 'Key dates' : 'Registration timeline'}</h2>
      {single && (
        <div className="fee-facts">
          <div>
            <small>Registration window</small>
            <strong>{round.label}</strong>
          </div>
          {!vn && pay.dueDaysAfterEmail ? (
            <div>
              <small>Payment due</small>
              <strong>{pay.dueDaysAfterEmail} days</strong>
              <span>after you receive the confirmation e-mail</span>
            </div>
          ) : null}
        </div>
      )}
      <div role="tablist" aria-label="Registration round" className="fee-tabs" hidden={single}>
        {rounds.map((x) => {
          const state = roundState(x, cfg.serverTime)
          const locked = pinned && rounds.some((y) => y.id === pinned) ? x.id !== pinned : state === 'soon'
          return (
            <button key={x.id} id={`fee-tab-${x.id}`} role="tab" type="button" disabled={locked} aria-selected={x.id === round.id} aria-controls="fee-panel" tabIndex={x.id === round.id ? 0 : -1} data-state={state} onClick={() => onPick(x.id)} onKeyDown={(e) => onKey(e, x.id)}>
              <small>{x.name}</small>
              <span>{x.label}</span>
              {due(x.id) && <em>Pay by {due(x.id)}</em>}
            </button>
          )
        })}
      </div>

      <div id="fee-panel" role="tabpanel" aria-labelledby={single ? undefined : `fee-tab-${round.id}`}>
        {deadline && (
          <p className="fee-due">
            Pay the full fee {deadline.label}.{deadline.name && <small> Applies to {deadline.name}.</small>}
          </p>
        )}
        {!vn && !single && pay.dueDaysAfterEmail ? <p className="fee-due">Pay within {pay.dueDaysAfterEmail} days after you receive the confirmation e-mail.</p> : null}

        {groups.map((g) => (
          <section key={g.base} className="fee-group">
            <h3>{g.name}</h3>
            <div className="fee-tiles">
              {g.prices.map((p) => (
                <div key={p.region} className="fee-tile">
                  <small>{REGION_LABEL[p.region] ?? p.region}</small>
                  <strong>
                    {/* International delegates see the dollar price first, with the VND amount they transfer beside it. */}
                    {!vn && p.region === 'intl' && p.currency === 'VND' && pay.feeUsd ? `$${pay.feeUsd} (${money(p.price, p.currency)})` : money(p.price, p.currency)}
                  </strong>
                </div>
              ))}
            </div>
            {g.note && !hasSheet(g.base) && <p className="fine">{g.note}</p>}
            {g.base === 'half' &&
              HALVES.map((h) => (
                <div key={h.id} className="fee-sheet">
                  <h3>{h.name}</h3>
                  <h4>Included</h4>
                  <ul>{h.included.map((t) => <li key={t}>{t}</li>)}</ul>
                  <h4>Not included</h4>
                  <ul>{h.notIncluded.map((t) => <li key={t}>{t}</li>)}</ul>
                </div>
              ))}
            {hasSheet(g.base) && g.base !== 'half' && (
              <div className="fee-sheet">
                <h4>Included</h4>
                <ul>{(g.base === 'night' ? NIGHT.included : includedFor(vn)).map((t) => <li key={t}>{t}</li>)}</ul>
                <h4>Not included</h4>
                <ul>{(g.base === 'night' ? NIGHT.notIncluded : NOT_INCLUDED).map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
          </section>
        ))}
      </div>
    </>
  )
}

type Step = { title: string; text: ReactNode }

/** Numbered steps joined by arrows (stacked on a phone). */
function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="fee-steps">
      {steps.map((s, i) => (
        <li key={s.title}>
          <span className="fee-no" aria-hidden="true">
            {i + 1}
          </span>
          <h4>{s.title}</h4>
          <p>{s.text}</p>
        </li>
      ))}
    </ol>
  )
}

const Note = ({ title = 'Important note', children }: { title?: string; children: ReactNode }) => (
  <aside className="fee-note">
    <h4>{title}</h4>
    <ul>{children}</ul>
  </aside>
)

/** The rules after the prices: payment, late payment, cancellation, refund, substitution and attending without a fee. */
function Rules({ pay, vn }: { pay: Payment; vn: boolean }) {
  const fine = pay.lateFineVnd ? `${money(pay.lateFineVnd, 'VND')}${!vn && pay.lateFineUsdApprox ? ` (about $${pay.lateFineUsdApprox})` : ''}` : null
  const merchFine = vn && pay.lateFineMerchVnd ? money(pay.lateFineMerchVnd, 'VND') : null
  const days = pay.dueDaysAfterEmail ?? 7
  /* An older backend does not send the date: the page then points to the full policy. */
  const by = pay.cancelBy
  return (
    <>
      <section className="fee-block">
        <h2 className="fee-h">Payment process</h2>
        <Steps
          steps={[
            { title: 'Registration result', text: 'The organising committee reviews your registration and e-mails you the result.' },
            { title: 'Complete payment', text: vn ? 'If you pass, transfer the fee with the payment QR code in that e-mail, before the payment deadline of your round.' : `If you pass, transfer the fee in VND to the bank account in that e-mail, using the transfer content it gives, within ${days} days of receiving it. The OC accepts VND only.` },
            ...(vn ? [{ title: 'Send the evidence', text: 'Send your transfer evidence to the OCP OCIP of your LC/OE, who also answers questions about the fee. Never transfer the fee itself to them.' }] : []),
            { title: 'Payment verification', text: 'We match your transfer with the bank statement and e-mail you a confirmation. Keep it as your proof of submission.' },
          ]}
        />
      </section>

      <section className="fee-block">
        <h2 className="fee-h">Late payment policy</h2>
        <p className="fee-lead">{vn ? 'For delegates who pay after the deadline of the round they registered in.' : 'For delegates who pay or send the evidence after the deadline in the confirmation e-mail.'}</p>
        <Steps
          steps={
            vn
              ? [
                  { title: 'You miss the deadline', text: `${fine ? `If you pay late without previous notice, a fine of ${fine} per delegate applies to the delegation fee.` : 'If you pay late without previous notice, a fine applies to the delegation fee. The amount is in the full Fee Policy.'}${merchFine ? ` A late fine of ${merchFine} per delegate also applies to the merchandise fee.` : ''}` },
                  { title: 'Pay within 24 hours', text: "Transfer the fine to the organising committee's bank account within 24 hours after the deadline of your round." },
                  { title: 'If the fine is late too', text: 'Your Local Committee has to cover 100% of the late payment fine to the host Local Committee.' },
                ]
              : [
                  { title: 'You miss the deadline', text: fine ? `The deadline is the date in your confirmation e-mail. If you pay late without previous notice, a fine of ${fine} per delegate applies to the delegation fee.` : 'The deadline is the date in your confirmation e-mail. If you pay late without previous notice, a fine applies to the delegation fee.' },
                  { title: 'Send the fine quickly', text: 'Send the fine to OC Finance and Legal with the transfer evidence as soon as possible, no later than 3 days after the deadline.' },
                  { title: 'Payment confirmed', text: 'We check the transfer and e-mail you a confirmation, which is your proof of submission.' },
                ]
          }
        />
        {vn && (
          <Note>
            <li>If you passed a round but pay late, you cannot cancel that registration and apply for another round.</li>
          </Note>
        )}
      </section>

      {vn && (
        <section className="fee-block">
          <h2 className="fee-h">VAT invoice</h2>
          <p className="fee-lead">If you need a VAT invoice, follow both steps. Without them, no invoice is issued.</p>
          <Steps
            steps={[
              { title: 'Mark it on the form and in the transfer', text: "Tick the VAT invoice box on the registration form and write 'VAT' at the end of your bank transfer content. Without 'VAT' in the transfer content, no VAT invoice is issued." },
              { title: 'Give correct details', text: 'Enter your exact home address (the address after the administrative merger), full name, phone number and e-mail on the form, in Vietnamese with full accents. If the name or address is missing or wrong, no VAT invoice is issued.' },
            ]}
          />
        </section>
      )}

      <section className="fee-block">
        <h2 className="fee-h">Cancellation policy</h2>
        <p className="fee-lead">A cancellation counts only after you receive the official confirmation e-mail.</p>
        <Steps
          steps={[
            { title: 'Submit a request', text: 'Send the cancellation request from the e-mail address you registered with to the OC Finance and Legal team. Contacts are in the full Fee Policy.' },
            { title: 'Wait for confirmation', text: vn ? 'You are told within 3 days whether it is approved. If nothing arrives after 3 days, contact the team again.' : 'You are told within 3 days whether it is approved. If nothing arrives after 3 days, contact the team again.' },
            { title: 'Refund or fee settled', text: vn ? 'If you have paid, the refund is sent back through OC Finance and Legal. If not, pay any cancellation fee within 3 days after the confirmation.' : 'If you have paid, the refund is sent back through OC Finance and Legal. If not, pay any cancellation fee within 3 days after the confirmation.' },
          ]}
        />
        <div className="fee-table" role="table" aria-label="Cancellation fee">
          <div role="row" className="fee-th">
            <span role="columnheader">If you request</span>
            <span role="columnheader">Cancellation fee</span>
          </div>
          <div role="row">
            <span role="cell">{vn ? 'No later than 5 days after the deadline of your round' : 'No later than 5 days after you register'}</span>
            <span role="cell" className="ok">No cancellation fee</span>
          </div>
          <div role="row">
            <span role="cell">{by ? `After that, until ${by.label}` : 'After that, up to the cancellation deadline'}</span>
            <span role="cell" className="mid">50% of the delegation fee</span>
          </div>
          <div role="row">
            <span role="cell">{by ? `After ${by.label}` : 'After the cancellation deadline'}</span>
            <span role="cell" className="bad">100% of the delegation fee</span>
          </div>
        </div>
        <Note>
          <li>If you have not paid yet, you still have to pay the cancellation fee.</li>
          <li>If the cancellation fee is not paid on time, you owe 100% of the delegation fee.</li>
          <li>After the cancellation deadline, only an emergency with proof will be considered. Anyone who has attended and then leaves is not refunded.</li>
        </Note>
      </section>

      <section className="fee-block">
        <h2 className="fee-h">Refund policy</h2>
        <Steps
          steps={[
            { title: 'Ask in time', text: 'Send the refund request within 2 weeks of your payment. After that, only force majeure with valid proof is considered.' },
            { title: 'Sign the record', text: 'A VAT invoice adjustment record must be completed and signed before the refund is processed.' },
            { title: 'Receive the refund', text: 'It takes 1 week once all procedures and documents are complete.' },
          ]}
        />
        <Note>
          <li>If you transfer more than the fee, a small excess may not be refunded.</li>
        </Note>
      </section>

      {(
        <section className="fee-block">
          <h2 className="fee-h">Delegate substitution</h2>
          <p className="fee-lead">If you cannot come but you find someone to take your place, you can ask the OC to change the delegate.</p>
          <Steps
            steps={[
              { title: 'Request the change', text: 'E-mail the OC Delegation with all the details of the person who replaces you, and copy that person in.' },
              { title: 'Wait for confirmation', text: 'The request counts only after the delegation fee is paid and you receive the official confirmation e-mail.' },
              { title: 'You are covered', text: 'The OC updates the delegate information with what you provided.' },
            ]}
          />
          <Note>
            <li>{by ? `The last day to ask for a substitution is ${by.date}.` : 'The substitution has to be requested before the substitution deadline in the full Fee Policy.'}</li>
          </Note>
        </section>
      )}

      {(
        <section className="fee-block">
          <h2 className="fee-h">Attending without a delegation fee</h2>
          <Note title="Warning">
            <li>Attending ILEAD 2027 without a delegation fee is strictly prohibited, except for the conference team and special cases the OC accepts.</li>
            <li>Anyone attending without a delegation fee gets none of the delegate experience or benefits, including delegate activities, sessions and digital goodies.</li>
            <li>Your confirmation e-mail is the proof of submission. Without it you are not an official delegate.</li>
            <li>{vn ? `The violator is charged the full delegation fee, and their Local Committee is charged ${pay.violatorFineVnd ? `${money(pay.violatorFineVnd, 'VND')} per violator` : 'a further fine. The amount is in the full Fee Policy'}.` : 'The violator is charged the full delegation fee.'}</li>
            {vn && <li>The OC sends the violator list within 3 days after ILEAD. The LCVP Finance and Legal pays the penalty within 5 days of receiving it.</li>}
          </Note>
        </section>
      )}

      {pay.feePolicyUrl && (
        <p className="fine fee-link">
          The complete rules, dates and contacts are in the{' '}
          <a href={pay.feePolicyUrl} target="_blank" rel="noopener noreferrer">
            full Fee Policy
          </a>
          .
        </p>
      )}
    </>
  )
}
