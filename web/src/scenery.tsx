import { useRef, type ReactNode } from 'react'
import { asset } from './ui'

/** A wide landscape in a white frame, washed with ocean colour so the words sit on the picture. */
export function Panorama({ name, alt, title, children }: { name: string; alt: string; title: string; children: ReactNode }) {
  return (
    <figure className="panorama reveal">
      <div className="panorama-view">
        <img src={asset(`photos/${name}.webp`)} alt={alt} loading="lazy" />
        <figcaption>
          <h2>{title}</h2>
          {children}
        </figcaption>
      </div>
      <img className="panorama-silk" src={asset('art/ribbon-a.webp')} alt="" />
    </figure>
  )
}

/** A real photograph, colour-graded into the artwork palette, as a scene background. */
export function Backdrop({ name, position = 'center' }: { name: string; position?: string }) {
  return (
    <div className="backdrop" aria-hidden="true">
      <img src={asset(`backdrops/${name}.webp`)} alt="" style={{ objectPosition: position }} />
    </div>
  )
}

export type Place ={ photo: string; name: string; note: string }

/** Tall landscape cards in a sideways rail. Colour clears on hover or focus. */
export function Rail({ title, places }: { title: string; places: Place[] }) {
  const list = useRef<HTMLUListElement>(null)
  const move = (direction: number) => list.current?.scrollBy({ left: direction * 320, behavior: 'smooth' })
  return (
    <div className="rail reveal">
      <div className="rail-head">
        <h2>{title}</h2>
        <div>
          <button type="button" onClick={() => move(-1)} aria-label="Previous places">
            ←
          </button>
          <button type="button" onClick={() => move(1)} aria-label="Next places">
            →
          </button>
        </div>
      </div>
      <ul ref={list}>
        {places.map((place) => (
          <li key={place.photo} tabIndex={0}>
            <img src={asset(`photos/${place.photo}.webp`)} alt="" loading="lazy" />
            <h3>{place.name}</h3>
            <p>{place.note}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}

export const TAM_CHUC: Place[] = [
  { photo: 's1b', name: 'On the lake', note: 'Boats cross between the islets' },
  { photo: 'tc2', name: 'The great courtyard', note: 'Halls climbing the hillside' },
  { photo: 'tc3', name: 'After dark', note: 'Golden roofs, blue sky' },
  { photo: 's1a', name: 'From above', note: 'Low cloud over still water' },
  { photo: 'tc1', name: 'The long axis', note: 'From the lake to the peaks' },
]

export const VIETNAM: Place[] = [
  { photo: 'sp', name: 'Sa Pa', note: 'Terraces in the northern hills' },
  { photo: 'hl2', name: 'Ha Long Bay', note: 'Limestone islands at sea' },
  { photo: 'nb', name: 'Ninh Binh', note: 'Temples below the cliffs' },
  { photo: 'tl', name: 'Temple of Literature', note: 'Hanoi, the first university' },
  { photo: 'op', name: 'One Pillar Pagoda', note: 'A lotus on a single column' },
  { photo: 'hk', name: 'Hoan Kiem Lake', note: 'The heart of old Hanoi' },
]
