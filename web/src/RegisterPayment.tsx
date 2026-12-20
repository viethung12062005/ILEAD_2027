import { ApiError } from './api'

/* Last steps of the Register page. Nothing here shows a QR code, a bank account or an upload for payment proof: the OC team reviews the form first
   and e-mails payment information only if the form passes. This file holds the info-only payment step, the final confirmation
   and the ID photo submitting screen. */

export type OrderInfo = { code: string; amount: number; status: string; stage: string; expiresAt?: number; packageId?: string | null; voucherCode?: string | null }
export type Session = { code: string; pollToken: string; plan?: PlanItem[]; idg?: boolean; newbie?: boolean; people?: number; amount?: number; packageName?: string; early?: boolean; ocip?: boolean }
/* One planned ID photo upload. The plan (without the File objects) is kept in sessionStorage with the order token, so a refreshed page knows what is
   still missing and asks for exactly those files again. kind is the API kind: id_front, id_back, id_front_2 ... id_back_3. */
export type PlanItem = { id: number; kind: string; label: string; name: string; done: boolean }
export type PendingFile = PlanItem & { file?: File; type?: string; state: 'waiting' | 'sending' | 'done' | 'error' | 'missing'; progress: number; error?: string }

export const SESSION_KEY = 'ilead27.order'
const vnd = (n: number) => `${n.toLocaleString('en-US')} VND`

/* The server decides by the first bytes, so the declared type must match them. */
export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export async function sniffType(file: File, allowDocx = false): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length > 5 && String.fromCharCode(b[0], b[1], b[2], b[3], b[4]) === '%PDF-') return 'application/pdf'
  /* A Word document is a ZIP; the server checks its contents. */
  if (allowDocx && b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return DOCX_TYPE
  return null
}

const UPLOAD_ERR: Record<string, string> = {
  file_too_large: 'This file is too large.',
  unsupported_media_type: 'This file type is not accepted. Use JPG, PNG or PDF (a Word .docx or PDF for the HR Approval letter).',
  type_mismatch: 'This file does not look like the type it claims to be. Choose another file.',
  too_many_files: 'The maximum number of files for this registration has been reached. Contact the OC team if you need to send another.',
  empty_file: 'This file is empty.',
  rate_limited: 'Too many uploads. Wait a few minutes and try again.',
  unconfigured: 'File upload is not available right now. Try again later or contact the OC team.',
}
export const uploadMessage = (e: unknown) => (e instanceof ApiError ? UPLOAD_ERR[e.code] ?? e.message : 'Upload failed. Try again.')

/* Submitting screen: shown from the moment the delegate presses Register until the order exists AND every ID photo is uploaded.
   There is no success message before that. Each file has its own progress and its own retry. */
export function Submitting({ code, creating, files, error, onRetry, onPick }: {
  code: string | null
  creating: boolean
  files: PendingFile[]
  error: string
  onRetry: (id: number) => void
  onPick: (id: number, file: File | undefined) => void
}) {
  const done = files.filter((f) => f.state === 'done').length
  const total = files.length
  const part = files.reduce((a, f) => a + (f.state === 'done' ? 1 : f.state === 'sending' ? f.progress : 0), 0)
  const overall = creating ? 0.02 : (1 + part) / (1 + total)
  const failed = files.some((f) => f.state === 'error')
  return (
    <div className="submitting">
      <h3>Submitting your registration</h3>
      <progress value={overall} max={1} aria-label="Overall progress" />
      <p aria-live="polite" role="status">
        {creating && 'Creating your registration'}
        {!creating && total === 0 && 'Registration created.'}
        {!creating && total > 0 && done < total && `Registration ${code} created. Uploading ID photos: ${done} of ${total} done.`}
        {!creating && total > 0 && done === total && `All ${total} ID photos uploaded.`}
      </p>
      {error && <p className="field-err" role="alert">{error}</p>}
      {total > 0 && (
        <ul className="files">
          {files.map((f) => (
            <li key={f.id}>
              <span>{f.label}: {f.name}</span>
              {f.state === 'sending' && <progress value={f.progress} max={1} aria-label={`Uploading ${f.name}`} />}
              <span aria-live="polite" className={f.state === 'error' ? 'field-err' : 'hint'}>
                {f.state === 'waiting' && 'Waiting'}
                {f.state === 'sending' && `${Math.round(f.progress * 100)}%`}
                {f.state === 'done' && 'Uploaded'}
                {f.state === 'error' && (f.error || 'Failed')}
                {f.state === 'missing' && 'Choose this file again to finish'}
              </span>
              {f.state === 'error' && <button type="button" className="btn-outline" onClick={() => onRetry(f.id)}>Try again</button>}
              {f.state === 'missing' && (
                <input type="file" accept=".jpg,.jpeg,.png,.pdf" aria-label={`Choose ${f.label} again`} onChange={(e) => { onPick(f.id, e.target.files?.[0]); e.target.value = '' }} />
              )}
            </li>
          ))}
        </ul>
      )}
      {!creating && done < total && (
        <p className="hint">
          Your registration is already created. Keep this page open until every photo shows Uploaded{failed ? ', and try the failed ones again' : ''}. You see the confirmation as soon as the last photo is in.
        </p>
      )}
    </div>
  )
}

/* What the payment block of GET /api/registration/config looks like for each audience. Only the matching audience ever receives its own block. */
export type VnPayment = { feeDeadlines: { id: string; name: string; label: string; open?: boolean }[]; lateFineVnd: number; feePolicyUrl?: string }
export type IntlPayment = { feeDeadlines?: { id: string; name: string; label: string; open?: boolean }[]; dueDaysAfterEmail: number; lateFineVnd: number; lateFineUsdApprox: number; feeVnd: number; feeUsd?: number; feePolicyUrl?: string }

const DEFAULT_HR_TEMPLATE_URL = 'https://docs.google.com/document/d/1CLxkgNwstoKXk0jVV868TLyE6r8VthkSF2wo133XbOI/edit?tab=t.0'

function HrTemplateLink({ url, children }: { url?: string; children: string }) {
  return <a className="intro-link" href={url || DEFAULT_HR_TEMPLATE_URL} target="_blank" rel="noreferrer noopener">{children}</a>
}

/* Vietnam only. The HR Approval letter is never uploaded on that form: newbies send it after the pass e-mail, as a reply to it. */
export function HrLetterReminder({ templateUrl }: { templateUrl?: string }) {
  return (
    <div className="full hr-reminder">
      <p className="intro-prose"><strong>HR Approval Letter</strong></p>
      <p className="intro-prose">If you are a newbie, please inform your VP to provide you with an HR Approval Letter using the template below.</p>
      <p className="hint">(You are considered a newbie if you have been in AIESEC for less than 3 months.)</p>
      <p className="intro-prose"><HrTemplateLink url={templateUrl}>Open the HR Approval Letter template</HrTemplateLink></p>
      <p className="intro-prose">Submit the letter after you receive the e-mail saying your registration form passed, by replying to that e-mail.</p>
    </div>
  )
}

function NextSteps({ idg, newbie, people = 1, templateUrl }: { idg: boolean; newbie?: boolean; people?: number; templateUrl?: string }) {
  return (
    <ol className="next-steps">
      <li>The OC team reviews your registration form.</li>
      <li className="next-email">
        {/* One wrapper: the list item is a flex row, so the newbie note would otherwise sit beside the sentence. */}
        <div>
          <strong>{idg ? "If your form passes, we send you a confirmation e-mail with the bank account and transfer content for your registration." : "If your form passes, we send you a confirmation e-mail with a ready-made QR code for your exact registration."}</strong>
          {!idg && newbie && (
            <p>
              {people > 1 ? 'Each newbie member: after receiving' : 'After you receive'} that e-mail, prepare the HR Approval Letter using <HrTemplateLink url={templateUrl}>this template</HrTemplateLink> and submit it back to the OC team by replying to the e-mail.
            </p>
          )}
        </div>
      </li>
      <li>{idg ? "You pay using the bank account and transfer content in that e-mail, within the days stated in that e-mail." : "You pay using only the QR code in that e-mail, before the deadline for your fee round."}</li>
      <li>Your place is confirmed after the OC team checks your payment.</li>
    </ol>
  )
}

function PolicyLink({ url }: { url?: string }) {
  if (!url) return null
  return <p><a className="policy-link" href={url} target="_blank" rel="noopener noreferrer">Read the Fee Policy for your delegate type</a></p>
}

function Terms({ idg, ocip, vn, intl }: { idg: boolean; ocip?: boolean; vn?: VnPayment; intl?: IntlPayment }) {
  /* Same layout for both audiences: the deadline of the round that is open now, then the late fine, then the Fee Policy link. A server that does not mark rounds yet shows them all. */
  const deadlines = (idg ? intl?.feeDeadlines : vn?.feeDeadlines) ?? []
  const shown = deadlines.filter((d) => (deadlines.some((x) => x.open !== undefined) ? d.open : true))
  return (
    <div className="pay-terms">
      {shown.map((d) => <p key={d.id}>{ocip ? 'Delegate' : d.name} fee: pay {d.label}.</p>)}
      {idg && <p>Pay within {intl?.dueDaysAfterEmail ?? 7} days after you receive the confirmation e-mail. The exact date is written in that e-mail.</p>}
      {idg
        ? intl && intl.lateFineVnd > 0 && <p>Paying late carries a fine of {vnd(intl.lateFineVnd)}{intl.lateFineUsdApprox ? ` (about $${intl.lateFineUsdApprox})` : ''} per delegate.</p>
        : vn && vn.lateFineVnd > 0 && <p>Paying late carries a fine of {vnd(vn.lateFineVnd)} per delegate.</p>}
      <PolicyLink url={idg ? intl?.feePolicyUrl : vn?.feePolicyUrl} />
    </div>
  )
}

/* Numbers of the server quote (POST /api/quote). Nothing here is computed on the client. */
export type QuoteLines = { base: number; discount: number; label?: string; amount: number; people: number; memberAmounts?: number[]; memberNames?: string[]; usd?: { base: number; discount: number; amount: number } }
const usdText = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`

/* Info-only payment step. The amount is the server quote for the chosen type. The Early Bird and OCIP prices are requests: the OC confirms who gets them. */
export function PaymentStep({ idg, quote, packageName, eligibility, vn, intl, newbie, people, templateUrl }: {
  idg: boolean
  newbie?: boolean
  people?: number
  templateUrl?: string
  quote: QuoteLines | null
  packageName: string
  eligibility?: 'Early Bird' | 'OCIP'
  vn?: VnPayment
  intl?: IntlPayment
}) {
  /* One price and no discount: the line is the price, a Total row would only repeat it. */
  const mixedGroup = !!quote?.memberAmounts && new Set(quote.memberAmounts).size > 1
  const showTotal = !!quote && quote.discount > 0
  return (
    <div className="pay pay-step">
      <section className="pay-card" aria-labelledby="pay-amount-h">
        <h3 id="pay-amount-h">Amount to pay</h3>
        {quote ? (
          <dl className="pay-rows">
            {mixedGroup ? (
              quote.memberAmounts!.map((amt, i) => (
                <div key={i}><dt>{packageName}, {quote.memberNames?.[i] || `Member ${i + 1}`}</dt><dd>{vnd(amt)}</dd></div>
              ))
            ) : (
              <>
                <div className={showTotal ? undefined : 'pay-single'}><dt>{packageName}{quote.people > 1 ? `, per person (${quote.people} members)` : ''}</dt><dd>{vnd(quote.base)}{quote.usd ? ` (${usdText(quote.usd.base)})` : ''}</dd></div>
                {quote.discount > 0 && <div><dt>{quote.label ?? 'Discount'}</dt><dd>-{vnd(quote.discount)}{quote.usd ? ` (-${usdText(quote.usd.discount)})` : ''}</dd></div>}
                {showTotal && <div className="pay-total"><dt>{quote.people > 1 ? 'Per person after discount' : 'Total'}</dt><dd>{vnd(quote.amount / quote.people)}{quote.usd ? ` (${usdText(quote.usd.amount)})` : ''}</dd></div>}
              </>
            )}
          </dl>
        ) : (
          <p className="hint">Getting the price from the server</p>
        )}
        <p className="hint">Final amount and deadline are confirmed in the e-mail after the review.</p>
        {eligibility && <p className="hint">The OC team confirms your eligibility for {eligibility} while it reviews your form.</p>}
      </section>
      <h3>What happens next</h3>
      <NextSteps idg={idg} newbie={newbie} people={people} templateUrl={templateUrl} />
      {(quote?.people ?? 1) > 1 && <p>Each member receives their own e-mail and pays their own share.</p>}
      <Terms idg={idg} ocip={eligibility === 'OCIP'} vn={vn} intl={intl} />
      <p className="notice pay-warning" role="note">
        Do not transfer money yet. Payment details are sent by e-mail only after your form passes review.
      </p>
    </div>
  )
}

/* Final confirmation after the order and the ID photos are in. No upload, no polling, no countdown. */
export function Received({ session, vn, intl, templateUrl, onForget }: { session: Session; vn?: VnPayment; intl?: IntlPayment; templateUrl?: string; onForget: () => void }) {
  const idg = !!session.idg
  return (
    <div className="pay">
      <p role="status">
        Registration code <strong>{session.code}</strong>. Keep it: you need it if you contact the OC team.
      </p>
      {session.amount != null && (
        <p className="pay-amount">
          {session.packageName || 'Registration'}{(session.people ?? 1) > 1 ? ', per person' : ''}: <strong>{vnd(session.amount / (session.people ?? 1))}</strong>
        </p>
      )}
      <p>
        {session.ocip || session.early ? `The OC team confirms your eligibility for ${session.ocip ? 'OCIP' : 'Early Bird'} while it reviews your form. ` : ''}
        The confirmation e-mail states the final amount and the payment deadline.
      </p>
      <NextSteps idg={idg} newbie={session.newbie} people={session.people} templateUrl={templateUrl} />
      {(session.people ?? 1) > 1 && <p>Each member receives their own e-mail and pays their own share.</p>}
      <p className="notice" role="note">Do not transfer any money before you receive that e-mail.</p>
      <Terms idg={idg} ocip={session.ocip} vn={vn} intl={intl} />
      <p>
        <button type="button" className="link-btn" onClick={onForget}>Start a new registration</button>
      </p>
    </div>
  )
}

/* Shown at the very start of both registration forms: what to have ready. Newbies only are asked for the HR Approval letter:
   international delegates upload it with the form, Vietnam delegates send it after the pass e-mail. */
/* The optional consent below the required one on both forms. */
export function ShareJourney({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="full share-journey">
      <label className="check-row">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>I am happy for the Organizing Committee to keep some information about how I came to ILEAD, including my visits to this website, with my registration to improve how we reach delegates. This is optional and does not affect my registration.</span>
      </label>
    </div>
  )
}

export function PrepareNotice({ idg, templateUrl }: { idg: boolean; templateUrl: string }) {
  return (
    <div className="full intro-section" role="note">
      <p className="intro-subhead">Have these ready before you start</p>
      <ul className="intro-list">
        {idg ? (
          <>
            <li><strong>Identity card:</strong> a clear photo or scan of your national identity card (JPG, PNG or PDF).</li>
            <li><strong>Passport photo page:</strong> a clear photo or scan of your passport information page (JPG, PNG or PDF).</li>
          </>
        ) : (
          <li><strong>ID card (front and back):</strong> clear photos or scans of both sides of your ID card (JPG, PNG or PDF).</li>
        )}
        <li><strong>Portrait photo:</strong> a clear portrait photo for your delegate namecard (JPG or PNG).</li>
        {idg ? (
          <li>
            <strong>HR Approval letter (only required for Newbies with less than 3 months in AIESEC):</strong>{' '}
            <a className="intro-link" href={templateUrl || DEFAULT_HR_TEMPLATE_URL} target="_blank" rel="noreferrer noopener">
              Open the HR Approval letter template
            </a>
            , fill it in, have it signed, and export it as a PDF.
          </li>
        ) : (
          <li>
            <strong>HR Approval Letter:</strong> If you are a newbie (less than 3 months in AIESEC), please inform your VP to provide you with an HR Approval Letter using{' '}
            <HrTemplateLink url={templateUrl}>the HR Approval Letter template</HrTemplateLink>. Submit the letter after you receive the e-mail saying your registration form passed, by replying to that e-mail.
          </li>
        )}
      </ul>
    </div>
  )
}
