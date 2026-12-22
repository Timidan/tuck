import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { formatUnits } from 'viem'
import {
  type Basket,
  type Allocation,
  type History,
  type Payout,
  type Person,
  type Session,
  type View,
  short,
  shares,
  link,
  network,
  settlementEnabled,
} from './chain'
import Coin from './Coin'
import { basketIcon, Logo, Portrait } from './Art'
import { X, Check, Copy, ArrowLeft } from './icons'

type State = {
  session: Session
  me: Person
  view: View
  transact: (action: Action, fn: (progress: (text: string) => void) => Promise<number | void>) => void
  busy: string
  offline: boolean
  // Set only while no wallet is connected.
  connect?: (review?: boolean) => void
  connecting: boolean
}
// What a transaction is called while it runs, and what it achieved.
export type Action = { title: string; done: string; result: string }
export const Context = createContext<State | null>(null)
export const useTuck = () => useContext(Context)!
// The header for pages that work without a wallet.
export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="trial">
      <header className="between">
        <a href="#home" aria-label="Tuck home"><Logo /></a>
        <Montra />
      </header>
      {children}
    </div>
  )
}
export function Loading({ children }: { children: ReactNode }) {
  return <p className="loading" role="status"><Spinner />{children}</p>
}
export const Spinner = () => <i className="spinner" aria-hidden="true" />
export const explorer = 'https://elysium.kinetiq.xyz/'
export const montra = 'https://composites.montramarkets.xyz'
export function Montra({ dark = false }: { dark?: boolean }) {
  return (
    <a className="montra-credit" href={montra} target="_blank" rel="noreferrer">
      Built on <img alt="Montra" src={dark ? '/montra-wordmark-light.png' : '/montra-wordmark.png'} />
    </a>
  )
}
// True when this build can pay: a pinned deployment, or a local fork in development.
export function useSending() {
  const [sending, setSending] = useState(settlementEnabled)
  useEffect(() => {
    if (import.meta.env.DEV) network().then((n) => setSending(n.mode !== 'live')).catch(() => {})
  }, [])
  return sending
}
export function useClaimFee(periods: number) {
  const { session } = useTuck()
  const [fee, setFee] = useState<bigint>()
  useEffect(() => {
    let stale = false
    setFee(undefined)
    session.claimFee(periods).then((n) => { if (!stale) setFee(n) }, () => {})
    return () => { stale = true }
  }, [session, periods])
  return fee
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const offline = useContext(Context)?.offline
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section className="modal">
        <div className="between">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {offline && <p className="error" role="alert">Connection lost. Wait for balances to refresh before signing.</p>}
        {children}
      </section>
    </dialog>
  )
}
export function CopyText({
  value,
  label = 'Copy link',
  compact = false,
}: {
  value: string
  label?: string
  compact?: boolean
}) {
  const [state, setState] = useState('')
  useEffect(() => {
    if (state) {
      const t = setTimeout(() => setState(''), 2600)
      return () => clearTimeout(t)
    }
  }, [state])
  return (
    <>
      {state === 'manual' ? (
        <input
          aria-label="Select to copy"
          className="manual"
          value={value}
          onFocus={(e) => e.target.select()}
          readOnly
          autoFocus
        />
      ) : (
        <button
          className={compact ? 'copy' : 'secondary'}
          title={label}
          aria-label={state || label}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setState('Copied')
            } catch {
              setState('manual')
            }
          }}
        >
          {state ? <Check /> : <Copy />}
          {!compact && (state || label)}
        </button>
      )}
    </>
  )
}
export function Back({ onClick, children = 'Back' }: { onClick: () => void; children?: ReactNode }) {
  const { busy } = useTuck()
  return (
    <button className="back" disabled={!!busy} onClick={onClick}>
      <ArrowLeft />
      {children}
    </button>
  )
}
export function PersonRow({ person, children }: { person: Person; children?: ReactNode }) {
  return (
    <>
      <Portrait p={person} />
      <span className="grow" title={person.address}>
        {short(person.address)}
      </span>
      {children}
    </>
  )
}
type Quote = {
  key: string
  values?: readonly bigint[]
  rows?: readonly (readonly bigint[])[]
  restricted?: number[]
  error?: boolean
}
// Survives connecting and disconnecting, so known amounts stay on screen.
const lastQuotes = new Map<string, Quote>()
export function useQuote(basket: Basket, amount: bigint | bigint[], mint = false) {
  const { session, view } = useTuck()
  const amounts = Array.isArray(amount) ? amount : [amount]
  // The amounts stay while a new block refreshes them.
  const key = String(mint) + basket.address + '-' + amounts.join(',')
  const [quote, setQuote] = useState<Quote>()
  useEffect(() => {
    if (!amounts.length || amounts.some((n) => n <= 0n)) return
    let ignore = false
    // Each claim is a separate redemption and rounds down separately.
    const timer = setTimeout(
      () =>
        Promise.all(amounts.map((n) => session.preview(basket, n, mint, view.block)))
          .then((rows) => {
            const values = basket.assets.map((_, i) => rows.reduce((v, r) => v + r[i], 0n))
            const restricted = rows.flatMap((r, i) => (r.some((n) => !n) ? [i] : []))
            if (ignore) return
            const next = { key, values, rows, restricted }
            if (lastQuotes.size > 40) lastQuotes.clear()
            lastQuotes.set(key, next)
            setQuote(next)
          })
          .catch(() => {
            // One missed refresh doesn't make known amounts wrong.
            if (!ignore) setQuote(lastQuotes.get(key) ?? { key, error: true })
          }),
      60,
    )
    return () => {
      ignore = true
      clearTimeout(timer)
    }
  }, [basket, key, session, view.block])
  return quote?.key === key ? quote : lastQuotes.get(key)
}
export function compact(exact: string) {
  const [whole, frac = ''] = exact.split('.')
  const precision = whole === '0' ? Math.max(5, frac.search(/[1-9]/) + 5) : 5
  if (frac.length <= precision) return exact
  const rounded = BigInt(whole + frac.slice(0, precision)) + (Number(frac[precision]) >= 5 ? 1n : 0n)
  return '≈ ' + formatUnits(rounded, precision)
}
export function PayoutLink({ payout }: { payout: Payout }) {
  const { session } = useTuck()
  return <CopyText value={link(payout.id, session.setup.session)} label="Copy payout link" />
}
export const dateShort = (t: number) =>
  new Date(t * 1000).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
export const isOpen = (a: { state: number }) => a.state === 0
export const stateName = (state: number, expired: boolean) =>
  [expired ? 'Expired' : 'Unclaimed', 'Kept shares', 'Redeemed', 'Returned', 'Unpacked', 'Split with team'][state]

export function Breakdown({
  basket,
  amount,
  quote,
  title,
  inline = false,
  delivered,
  after,
  split,
  children,
}: {
  basket: Basket
  amount: bigint
  quote: ReturnType<typeof useQuote>
  title?: string
  inline?: boolean
  delivered?: History[number]['transfers']
  after?: ReactNode
  split?: Allocation[]
  children?: ReactNode
}) {
  const [precise, setPrecise] = useState(false)
  const values = basket.assets.map(
    (t, i) =>
      delivered
        ? delivered.find((d) => d.asset === t.address)?.amount
        : quote?.values && formatUnits(quote.values[i], t.decimals),
  )
  const waiting = !quote && !delivered && amount > 0n && (!split || split.every((a) => a.amount > 0n))
  const rounded = values.some((v) => v && compact(v) !== v)
  const n = shares(amount)
  return (
    <section
      className={inline ? 'composition' : 'composition surface'}
      aria-label={delivered ? 'Tokens received' : 'Tokens in this basket'}
    >
      {!inline && (
        <>
          <div className="between">
            <h2>{title ?? 'Payout summary'}</h2>
            {split && (
              <small>
                {split.length} {split.length === 1 ? 'recipient' : 'recipients'}
              </small>
            )}
          </div>
          <div className={'asset-total ' + (n.length > 12 ? 'exact' : '')} key={basket.symbol}>
            <img src={basketIcon(basket)} alt="" />
            <span>
              <strong key={n}>{n}</strong> {basket.inner ? (n === '1' ? 'share' : 'shares') : basket.symbol}
            </span>
          </div>
          {split && split.length > 1 && amount > 0n && (
            <div className="split-track" aria-label="How the shares are split">
              {split.map((a) => (
                <span
                  key={a.person.address}
                  title={a.person.address + ' · ' + shares(a.amount)}
                  style={{ width: (Number(a.amount) * 100) / Number(amount) + '%' }}
                />
              ))}
            </div>
          )}
        </>
      )}
      <div className="between asset-head">
        <span>{delivered ? 'Token received' : 'Token'}</span>
        <span>Amount</span>
      </div>
      <div className="asset-table" key={basket.symbol} aria-live="polite">
        {basket.assets.map((asset, i) => (
          <div className="token between" key={asset.address}>
            <span className="token-title">
              <Coin symbol={asset.symbol} />
              {asset.symbol}
            </span>
            <span className="quantity" key={values[i] && compact(values[i])}>
              {values[i] ? (precise ? values[i] : compact(values[i])) : waiting ? <span className="checking">Checking…</span> : '—'}
            </span>
          </div>
        ))}
      </div>
      <div className="quote-footer">
        {quote?.error ? <p className="error">We couldn’t check the token amounts. Try fewer shares.</p> : children}
        {rounded && (
          <button className="precision" aria-pressed={precise} onClick={() => setPrecise(!precise)}>
            {precise ? 'Round amounts' : 'All decimals'}
          </button>
        )}
      </div>
      {after}
    </section>
  )
}
