/* Small input helpers shared by the two registration forms. */

/* Delegates paste "facebook.com/name" or type a WhatsApp number: turn that into the https:// link the server and the OC expect.
   Anything that does not look like a web address is returned as typed, so validation can still say what is wrong. */
export function fixLink(value: string, platform?: string): string {
  const s = value.trim()
  if (platform === 'Whatsapp' && /^\+?[0-9 ().-]{7,20}$/.test(s)) return `https://wa.me/${s.replace(/\D/g, '')}`
  if (/^http:\/\//i.test(s)) return `https://${s.slice(7)}`
  if (/^([a-z0-9-]+\.)+(com|me|in|net|org|vn)([/?]|$)/i.test(s)) return `https://${s}`
  return s
}

/* International form: a link to any social platform. "vk.ru/name" typed without https:// is completed; the server has the same rule. */
export function fixSocialLink(value: string): string {
  const s = fixLink(value)
  return /^([a-z0-9-]+\.)+[a-z]{2,}\/./i.test(s) ? `https://${s}` : s
}
export function socialLinkError(value: string): string {
  try {
    const u = new URL(value.trim())
    if (/^https?:$/.test(u.protocol) && /[^.]\.[^.]/.test(u.hostname)) return ''
  } catch {
    /* not a web address: the message below */
  }
  return 'Please enter a full link, for example https://instagram.com/yourname'
}

/* The Vietnam form asks for a Facebook profile link only. The same rule runs on the server (backend/src/registration-validation.js). */
const FACEBOOK_HOSTS = ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'www.fb.com', 'fb.me']
export const FACEBOOK_HINT = 'Paste the link to your Facebook profile, not Instagram or other platforms.'
export const FACEBOOK_MSG = 'Please enter your Facebook profile link'
/* Returns '' when the link is acceptable (call it on the value after fixLink), otherwise the message to show. */
export function facebookLinkError(value: string): string {
  const s = value.trim()
  if (!s) return 'This field is required.'
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return FACEBOOK_MSG
  }
  if (!/^https?:$/.test(u.protocol) || !FACEBOOK_HOSTS.includes(u.hostname.toLowerCase())) return FACEBOOK_MSG
  if ((u.pathname === '/' || u.pathname === '') && !u.search) return FACEBOOK_MSG
  return ''
}

/* After a refused step: bring the first field marked invalid into view. Falls back to the error summary. Call after the errors have rendered. */
export function showFirstError(summary: HTMLElement | null) {
  const field = document.querySelector<HTMLElement>('form.card [aria-invalid="true"]')
  if (!field) return summary?.focus()
  field.focus({ preventScroll: true })
  ;(field.closest('.field, label, fieldset') ?? field).scrollIntoView({ block: 'center' })
}
