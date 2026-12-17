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

/* After a refused step: bring the first field marked invalid into view. Falls back to the error summary. Call after the errors have rendered. */
export function showFirstError(summary: HTMLElement | null) {
  const field = document.querySelector<HTMLElement>('form.card [aria-invalid="true"]')
  if (!field) return summary?.focus()
  field.focus({ preventScroll: true })
  ;(field.closest('.field, label, fieldset') ?? field).scrollIntoView({ block: 'center' })
}
