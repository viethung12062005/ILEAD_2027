/* Country code picker beside the number. The form keeps one string, "+<code> <number>". */
import { useEffect, useRef, useState } from 'react'
import { Combobox } from './Combobox'
import { DIAL_OPTIONS, dialOfIso, isoOfDial, joinPhone, splitPhone } from './countries'

type Props = {
  id: string; value: string; defaultDial: string; onChange: (value: string) => void
  autoComplete?: string; invalid?: boolean; describedBy?: string
}

export function PhoneInput({ id, value, defaultDial, onChange, autoComplete, invalid, describedBy }: Props) {
  const parsed = splitPhone(value)
  const [chosen, setChosen] = useState(() => (parsed ? isoOfDial(parsed.dial) : ''))
  const [typed, setTyped] = useState(parsed ? parsed.number : value)
  /* What is typed (a leading 0, a half-typed "+8") stays on screen as long as it still means the stored value. */
  const code = parsed?.dial ?? (dialOfIso(chosen) || defaultDial)
  const number = joinPhone(code, typed) === value || (!value && !typed.trim()) ? typed : parsed?.number ?? value
  const iso = dialOfIso(chosen) === code ? chosen : isoOfDial(code)

  const take = (raw: string, pasted: boolean) => {
    /* A full number pasted, autofilled or typed with its own code: move the code into the picker. */
    const full = splitPhone(raw)
    if (full && (pasted || full.number.replace(/\D/g, '').length >= 7)) {
      setChosen(isoOfDial(full.dial))
      setTyped(full.number)
      return onChange(joinPhone(full.dial, full.number))
    }
    setTyped(raw)
    onChange(code ? joinPhone(code, raw) : raw)
  }

  /* A restored or older number without a code gets the default one. */
  useEffect(() => {
    const tidy = parsed ? joinPhone(parsed.dial, parsed.number) : value.startsWith('+') || !code ? value : joinPhone(code, value)
    if (tidy !== value) onChange(tidy)
  }, [])
  /* The default follows the entity or citizenship until another code is picked. */
  const before = useRef(defaultDial)
  useEffect(() => {
    const old = before.current
    before.current = defaultDial
    if (old === defaultDial || !defaultDial || chosen) return
    const n = parsed?.number ?? value
    if (n && (!parsed || parsed.dial === old)) onChange(joinPhone(defaultDial, n))
  }, [defaultDial])

  return (
    <div className="phone-row">
      <Combobox id={`${id}-code`} label="Country code" options={DIAL_OPTIONS} value={iso} display={code} invalid={invalid && !code}
        onChange={(next) => { setChosen(next); setTyped(number); onChange(joinPhone(dialOfIso(next), number)) }} />
      <input id={id} type="tel" inputMode="tel" autoComplete={autoComplete} required aria-invalid={invalid ? true : undefined} aria-describedby={describedBy}
        value={number} onChange={(e) => take(e.target.value, false)} onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (splitPhone(text)) { e.preventDefault(); take(text, true) }
        }}
        onBlur={() => { if (splitPhone(number)) take(number, true); else setTyped(parsed?.number ?? number) }} />
    </div>
  )
}
