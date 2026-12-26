/* The T-shirt size chart, shared by the Vietnamese and international forms. */
const HEAD = ['Size', 'Weight (kg)', 'Height (cm)', 'Shirt length (cm)', 'Chest width (cm)', 'Sleeve length (cm)', 'Sleeve width (cm)']
const ROWS = [
  ['XS', '<50', '<155', '65', '47', '23', '20'],
  ['S', '50-60', '155-160', '67', '49', '23', '20'],
  ['M', '60-65', '160-165', '69', '51', '23', '20'],
  ['L', '65-70', '165-170', '72', '54', '23', '20'],
  ['XL', '70-75', '170-175', '72', '58', '24', '21'],
  ['2XL', '75-80', '175-180', '74', '60', '26', '22'],
  ['3XL', '>80', '>180', '76', '62', '28', '24'],
]

/* The baseball jersey is cut differently from the T-shirts, so it has its own measurements. */
const JERSEY_HEAD = ['Size', 'Weight (kg)', 'Height (cm)', 'Shirt length (cm)', 'Chest width (cm)']
const JERSEY_ROWS = [
  ['S', '<50', '<155', '69', '53'],
  ['M', '50-60', '155-165', '71', '55'],
  ['L', '60-75', '165-175', '73', '57'],
  ['XL', '75-85', '>170', '75', '59'],
  ['2XL', '85-99', '>180', '77', '61'],
]

/** The table alone, for the shop's "Sizing" dialog; `mark` highlights the row of the chosen size. */
export function SizeTable({ mark, jersey }: { mark?: string; jersey?: boolean }) {
  const head = jersey ? JERSEY_HEAD : HEAD, rows = jersey ? JERSEY_ROWS : ROWS, label = jersey ? 'Jersey size chart' : 'T-shirt size chart'
  return (
    <div className="size-chart-scroll" role="region" aria-label={label} tabIndex={0}>
      <table>
        <caption>{label}</caption>
        <colgroup>
          <col className="size-col" />
          {head.slice(1).map((x) => <col key={x} />)}
        </colgroup>
        <thead><tr>{head.map((x) => <th scope="col" key={x}>{x}</th>)}</tr></thead>
        <tbody>{rows.map(([size, ...values]) => <tr key={size} className={size === mark ? 'is-mine' : undefined}><th scope="row">{size}</th>{values.map((value, i) => <td key={i}>{value}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

export function SizeChart() {
  return (
    <details className="full size-chart">
      <summary>Size chart</summary>
      <p className="hint">Scroll horizontally to see all sizes.</p>
      <SizeTable />
    </details>
  )
}
