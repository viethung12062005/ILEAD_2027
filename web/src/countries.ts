/* Countries for the registration forms: the English name is what gets stored, the aliases are only for searching. */
import { getCountries, getCountryCallingCode } from 'libphonenumber-js/min'

export type Option = { value: string; label: string; aliases?: string[]; pinned?: boolean }

const ALIASES: Record<string, string[]> = {
  AE: ['UAE', 'Emirates'], BA: ['Bosnia'], CD: ['DRC', 'DR Congo'], CG: ['Congo Brazzaville'], CI: ['Ivory Coast', "Cote d'Ivoire"],
  CN: ['Mainland China', 'PRC'], CV: ['Cape Verde'], CZ: ['Czech Republic'], GB: ['UK', 'Great Britain', 'Britain', 'England', 'Scotland', 'Wales'],
  HK: ['Hong Kong'], KP: ['North Korea'], KR: ['South Korea', 'Korea'], LA: ['Lao'], MK: ['Macedonia'], MM: ['Burma'], MO: ['Macau', 'Macao'],
  NL: ['Holland'], PS: ['Palestine'], RU: ['Russian Federation'], SZ: ['Swaziland'], TL: ['East Timor'], TR: ['Turkey', 'Turkiye'],
  US: ['USA', 'US', 'America', 'United States of America'], VN: ['Vietnam', 'Viet Nam', 'VN'],
}
/* Entities that send delegates most often: listed first while nothing is typed. */
const PINNED = ['VN', 'KH', 'CN', 'IN', 'ID', 'JP', 'MY', 'PH', 'SG', 'KR', 'TW', 'TH']

const names = new Intl.DisplayNames(['en'], { type: 'region' })
const all = getCountries()
  .map((iso) => ({ iso, name: names.of(iso) ?? iso, dial: `+${getCountryCallingCode(iso)}`, aliases: ALIASES[iso] ?? [], pinned: PINNED.includes(iso) }))
  .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').replace(/\./g, '').trim().toLowerCase()

export const COUNTRY_OPTIONS: Option[] = all.map((c) => ({ value: c.name, label: c.name, aliases: c.aliases, pinned: c.pinned }))
/* One entry per country, so that "Canada" can be searched even though it shares +1 with the United States. */
export const DIAL_OPTIONS: Option[] = all.map((c) => ({ value: c.iso, label: `${c.name} ${c.dial}`, aliases: [...c.aliases, c.name, c.dial, c.dial.slice(1)], pinned: c.pinned }))

export const dialOfIso = (iso: string) => all.find((c) => c.iso === iso)?.dial ?? ''
export const dialFor = (name: string) => {
  const q = fold(name)
  return q ? all.find((c) => [c.name, ...c.aliases].some((n) => fold(n) === q))?.dial ?? '' : ''
}
/* The country shown for a code that several share: the usual one, not the first in the alphabet. */
const MAIN: Record<string, string> = { '+1': 'US', '+7': 'RU', '+44': 'GB', '+39': 'IT', '+47': 'NO', '+61': 'AU', '+262': 'RE', '+590': 'GP', '+599': 'CW' }
export const isoOfDial = (dial: string) => MAIN[dial] ?? all.find((c) => c.dial === dial)?.iso ?? ''

/* "+856 20 555" or "+84900000000" into code and national number; null when no known code starts it. */
export function splitPhone(value: string): { dial: string; number: string } | null {
  const m = /^\s*(?:\+|00)(.*)$/.exec(value)
  if (!m) return null
  const rest = m[1]!.replace(/^[ ().-]+/, '')
  for (let n = 4; n >= 1; n--) {
    const dial = `+${rest.slice(0, n)}`
    if (/^\+\d+$/.test(dial) && all.some((c) => c.dial === dial)) return { dial, number: rest.slice(n).replace(/^[ .-]+/, '').replace(/^\(0\)\s*/, '') }
  }
  return null
}
/* The single string the server gets. A national trunk 0 is dropped, except where it belongs to the number. */
export function joinPhone(dial: string, number: string) {
  const n = number.trim()
  if (!n) return ''
  if (!dial || n.startsWith('+')) return n
  return `${dial} ${['+39', '+225', '+242'].includes(dial) ? n : n.replace(/^0[ .-]*/, '')}`
}
