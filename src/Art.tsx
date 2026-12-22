import brand from './brand.json'
import type { Basket, Person } from './chain'

export function Logo({ symbol = false }: { symbol?: boolean }) {
  return (
    <svg
      className={symbol ? 'symbol' : 'lockup'}
      viewBox={symbol ? '0 0 100 100' : brand.box}
      role="img"
      aria-label="Tuck"
    >
      <path fill="var(--blue)" d={brand.main} />
      <path fill="var(--red)" d={brand.part} />
      {!symbol && brand.letters.map((d, i) => <path key={i} fill="currentColor" d={d} />)}
    </svg>
  )
}

export function Portrait({ p }: { p: Person }) {
  const seed = parseInt(p.address.slice(-8), 16)
  const hue = parseInt(p.address.slice(2, 6), 16) % 360
  return (
    <svg className="portrait" viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="20" fill={'hsl(' + hue + ' 65% 91%)'} />
      <g fill={'hsl(' + hue + ' 65% 33%)'}>
        {Array.from({ length: 25 }, (_, i) => {
          const x = i % 5
          const y = Math.floor(i / 5)
          const bit = y * 3 + Math.min(x, 4 - x)
          return i === 12 || (seed & (1 << bit)) ? (
            <rect key={i} x={7.5 + x * 5} y={7.5 + y * 5} width="5" height="5" />
          ) : null
        })}
      </g>
    </svg>
  )
}
export const basketIcon = (b: Pick<Basket, 'symbol'>) =>
  b.symbol === 'TUCK' ? '/tuck.svg' : '/montra/' + b.symbol + '.png'
