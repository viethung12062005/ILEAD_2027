/* ID card photos must be named "[full name] - [LC/OE] - Front" or "- Back" (any extension).
   The same normalisation runs on the server (backend/src/filename.js), which only flags a mismatch. */
const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim()

export function expectedIdName(fullName: string, entity: string, side: 'front' | 'back'): string {
  const name = fullName.trim().replace(/\s+/g, ' ')
  if (!name || !entity) return ''
  return `${name} - ${entity} - ${side === 'front' ? 'Front' : 'Back'}`
}

/** null when the expected name is not known yet (name or LC/OE still empty). */
export function idNameOk(fileName: string, expected: string): boolean | null {
  if (!expected) return null
  return normalize(fileName.replace(/\.[^.]*$/, '')) === normalize(expected)
}
