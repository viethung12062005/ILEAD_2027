/* A small searchable list under a text field (ARIA combobox), instead of the browser's datalist popup.
   With `free`, the field holds whatever is typed and the list only helps; without it, typing only searches. */
import { useEffect, useRef, useState } from 'react'
import { fold, type Option } from './countries'

type Props = {
  id: string; value: string; options: Option[]; onChange: (value: string) => void
  free?: boolean; display?: string; label: string; invalid?: boolean; describedBy?: string; required?: boolean
}

const namesOf = (o: Option) => [o.label, ...(o.aliases ?? [])].map(fold)
const rank = (o: Option, q: string) => {
  const names = namesOf(o)
  return names.includes(q) ? 0 : names.some((n) => n.startsWith(q)) ? 1 : names.some((n) => n.includes(q)) ? 2 : 3
}

export function Combobox({ id, value, options, onChange, free, display, label, invalid, describedBy, required }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const q = fold(query)
  const shown = q ? options.map((o) => [rank(o, q), o] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, o]) => o) : options

  /* Keep the highlighted row visible by moving the list only, never the page. */
  useEffect(() => {
    const box = list.current
    const row = box?.children[active] as HTMLElement | undefined
    if (!box || !row) return
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight
  }, [active, open])

  const show = () => {
    if (open) return
    setQuery('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const choose = (o: Option) => {
    onChange(o.value)
    setQuery('')
    setOpen(false)
  }
  /* "usa" or "viet nam" typed and left: take the listed name. */
  const leave = () => {
    const typed = fold(free ? value : query)
    const hit = typed && options.find((o) => namesOf(o).includes(typed))
    if (hit && hit.value !== value) onChange(hit.value)
    setQuery('')
    setOpen(false)
  }

  return (
    <div className="combo">
      <input id={id} type="text" role="combobox" aria-label={label} aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${id}-o${active}` : undefined} aria-invalid={invalid ? true : undefined} aria-describedby={describedBy}
        autoComplete="off" autoCorrect="off" spellCheck={false} required={required}
        value={free ? value : open ? query : display ?? value} placeholder={free ? 'Type to search' : display ?? 'Code'}
        onClick={show} onFocus={show} onBlur={leave}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(document.activeElement === e.target); if (free) onChange(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!open) return show()
            setActive((a) => Math.min(Math.max(a + (e.key === 'ArrowDown' ? 1 : -1), 0), Math.max(shown.length - 1, 0)))
          } else if (e.key === 'Enter' && open) {
            e.preventDefault()
            if (shown[active]) choose(shown[active])
            else setOpen(false)
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            setOpen(false)
          }
        }} />
      {open && (
        <ul className="combo-list" id={`${id}-list`} role="listbox" aria-label={label} ref={list} onMouseDown={(e) => e.preventDefault()}>
          {shown.map((o, i) => (
            <li key={o.value} id={`${id}-o${i}`} role="option" aria-selected={i === active} className={!q && o.pinned && !shown[i + 1]?.pinned ? 'last-pinned' : undefined}
              onClick={() => choose(o)} onMouseMove={() => setActive(i)}>{o.label}</li>
          ))}
          {!shown.length && <li className="none" role="presentation">{free ? 'No match. What you typed is kept.' : 'No match.'}</li>}
        </ul>
      )}
    </div>
  )
}
