import { useEffect, useRef, useState } from 'react'
import { formatUnits, getAddress, isAddress, zeroAddress } from 'viem'
import {
  previewOnly,
  browserProvider,
  isProtocolAddress,
  liveBaskets,
  quoteLive,
  shares,
  short,
  showcase,
  toAmount,
} from './chain'
import { readPortfolio } from './montra'
import { compact, Modal, montra, Montra, useSending } from './ui'
import { example, outcome, roles, useSplit } from './split'
import { Logo, basketIcon } from './Art'
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDown,
  Plus,
  Pause,
  Play,
  ArrowClockwise,
  DownloadSimple,
  List,
  X,
} from './icons'
import Coin from './Coin'
import Streams from './Streams'
import './landing.css'

type Quote = Awaited<ReturnType<typeof quoteLive>>
const market = (i: number) => montra + '/c/' + liveBaskets[i].address
const describe = (q: Quote, i: number) => formatUnits(q.values[i], q.basket.assets[i].decimals)
// Hold at most one public preview per basket, never wallet data.
type Preview = { amount: bigint; time: number; quote: Quote }
const recent = new Map<number, Preview>()
function useLive(index: number, amount: bigint) {
  const [preview, setPreview] = useState<Preview>()
  const [retryId, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const key = preview?.quote.basket.index === index && preview.amount === amount ? preview : recent.get(index)
  const quote = key?.amount === amount ? key.quote : undefined
  useEffect(() => {
    if (index < 0 || amount <= 0n) return
    const last = recent.get(index)
    setFailed(false)
    if (last?.amount === amount && Date.now() - last.time < 30000 && retryId === 0) {
      setPreview(last)
      setPending(false)
      return
    }
    let ignore = false
    setPending(true)
    const timer = setTimeout(() => {
      quoteLive(index, amount)
        .then((quote) => {
          if (ignore) return
          const result = { amount, time: Date.now(), quote }
          setPreview(result)
          recent.set(index, result)
        })
        .catch(() => {
          if (!ignore) setFailed(true)
        })
        .finally(() => {
          if (!ignore) setPending(false)
        })
    }, 130)
    return () => {
      ignore = true
      clearTimeout(timer)
    }
  }, [index, amount, retryId])
  return {
    quote: failed ? undefined : quote,
    busy: pending || (!failed && !quote),
    retry: () => setRetry((n) => n + 1),
  }
}

const unit = 10n ** 18n
const amounts = example.values.map(toAmount)
const recipe = { usdc: BigInt(example.usdc) * 10n ** 6n, inner: BigInt(example.inner) * unit }
const total = amounts.reduce((a, b) => a + b)
const payment = [
  { symbol: 'USDC', amount: formatUnits(total * recipe.usdc / unit, 6) },
  { symbol: liveBaskets[0].symbol, amount: shares(total * recipe.inner / unit) },
]
const claims = ['Keep shares', 'USDC + basket', 'Every token']

// One payment, three people, three choices. The amounts are live.
function Example({ choices, choose }: { choices: number[]; choose: (person: number, choice: number) => void }) {
  const { quote, failed, refresh } = useSplit(0, amounts, recipe)
  return (
    <section className="live-widget" aria-label="Example payout">
      <h2>Example payout</h2>
      <p className="example-payment">
        {payment.map((t) => <span key={t.symbol}><Coin symbol={t.symbol} />{t.amount} {t.symbol}</span>)}
      </p>
      <svg className="routes" viewBox="0 0 420 60" preserveAspectRatio="none" aria-hidden="true">
        {[70, 210, 350].map((x) => {
          const path = 'M210 0 V6 C210 40 ' + x + ' 16 ' + x + ' 52 V60'
          return (
            <g key={x}>
              <path d={path} />
              <path className="route-current" d={path} pathLength="1" />
            </g>
          )
        })}
      </svg>
      <div className="example-people">
        {roles.map((role, i) => (
          <div key={role}>
            <h3>{role}</h3>
            <div className="example-choices" role="group" aria-label={role + ' takes'}>
              {claims.map((label, choice) => (
                <button key={label} aria-pressed={choices[i] === choice} onClick={() => choose(i, choice)}>{label}</button>
              ))}
            </div>
            <ul key={choices[i]} aria-label={role + ' receives'} aria-live="polite">
              {choices[i] === 0 && <li><span><b>{example.values[i]}</b> shares, holding</span></li>}
              {outcome(0, amounts[i], choices[i] || 1, recipe, quote?.payouts[i]).map((t) => (
                <li key={t.symbol} title={t.amount && t.amount + ' ' + t.symbol}>
                  <Coin symbol={t.symbol} />
                  <span><b>{t.amount ? brief(t.amount) : '…'}</b> {t.symbol}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <button className="example-source" onClick={refresh} disabled={!quote && !failed}>
        {failed ? 'Couldn’t load live amounts. Try again' : quote
          ? 'Live amounts from Elysium block ' + quote.blockNumber.toLocaleString('en-US') : 'Checking live amounts…'}
        <ArrowClockwise className={quote || failed ? '' : 'spinning'} />
      </button>
    </section>
  )
}
const brief = (n: string) => Number(n).toLocaleString('en-US', { maximumSignificantDigits: 3 })

// Twelve crossing lines against one. The picture is complete without any motion.
function WhyNot() {
  const tokens = ['USDC', ...liveBaskets[0].assets.map((t) => t.symbol)]
  const people = [80, 210, 340]
  const Person = ({ x, i }: { x: number; i: number }) => <text x={x} y="286" textAnchor="middle">{roles[i]}</text>
  return (
    <section className="why bound">
      <h2>Why not just send tokens?</h2>
      <div>
        <figure>
          <svg viewBox="0 0 420 300" role="img" aria-label="Four tokens each sent to three people">
            {tokens.map((t, i) => people.map((x) => (
              <path key={t + x} d={'M' + (54 + i * 104) + ' 46 L' + x + ' 262'} />
            )))}
            {tokens.map((t, i) => (
              <foreignObject key={t} x={32 + i * 104} y="2" width="44" height="44"><Coin symbol={t} /></foreignObject>
            ))}
            {people.map((x, i) => <Person key={x} x={x} i={i} />)}
          </svg>
          <figcaption><b>12 transfers</b> 4 tokens to 3 people, one by one</figcaption>
        </figure>
        <figure className="with-tuck">
          <svg viewBox="0 0 420 300" role="img" aria-label="One payment to Tuck, which reaches three people">
            {tokens.map((t, i) => <path key={t} d={'M' + (54 + i * 104) + ' 46 C' + (54 + i * 104) + ' 100 210 70 210 128'} />)}
            {people.map((x) => <path key={x} d={'M210 128 V150 C210 215 ' + x + ' 190 ' + x + ' 262'} />)}
            {tokens.map((t, i) => (
              <foreignObject key={t} x={32 + i * 104} y="2" width="44" height="44"><Coin symbol={t} /></foreignObject>
            ))}
            <image href="/tuck.svg" x="184" y="112" width="52" height="52" />
            {people.map((x, i) => <Person key={x} x={x} i={i} />)}
          </svg>
          <figcaption><b>1 payout</b> Tuck holds each share until its owner claims it</figcaption>
        </figure>
      </div>
    </section>
  )
}

function Steps() {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const section = ref.current!
    const steps = [...section.querySelectorAll('li')]
    let frame = 0
    function draw() {
      frame = 0
      const top = steps[0].getBoundingClientRect().top
      const span = steps.at(-1)!.getBoundingClientRect().top - top
      const value = Math.min(1, Math.max(0, (innerHeight * 0.54 - top) / span))
      section.style.setProperty('--distance', span + 'px')
      section.style.setProperty('--progress', String(value))
      steps.forEach((el, i) => el.classList.toggle('reached', value >= i / (steps.length - 1)))
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(section)
    draw()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])
  return (
    <section id="how" ref={ref} className="steps bound">
      <div>
        <h2>
          How payouts <br />
          work
        </h2>
        <a className="text" href="#about">
          Read the details <ArrowUpRight />
        </a>
      </div>
      <ol>
        <li>
          <span>1</span>
          <h3>Set each person’s share</h3>
          <p>Choose the USDC and basket, then add each person’s wallet. Pay it all at once or in monthly installments.</p>
        </li>
        <li>
          <span>2</span>
          <h3>Send one payment</h3>
          <p>You pay in HYPE. Tuck buys everything, reserves each share and covers the claim fees.</p>
        </li>
        <li>
          <span>3</span>
          <h3>Share the link</h3>
          <p>Each person claims the way they want. Anyone with the link can see who’s been paid.</p>
        </li>
      </ol>
    </section>
  )
}

function BasketRow({ index }: { index: number }) {
  const basket = liveBaskets[index]
  const row = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(row.current!)
    return () => observer.disconnect()
  }, [])
  const { quote, busy, retry } = useLive(visible ? index : -1, 10n ** 18n)
  return (
    <div className="market-row" ref={row}>
      <a className="basket-select" href={'#try/' + [basket.symbol, example.values.join(','), example.choices.join(''), example.usdc, example.inner].join('/')} title={'Try ' + basket.name}>
        <img alt="" src={basketIcon(basket)} />
        {basket.name}
      </a>
      {quote ? (
        <>
          <div className="asset-list">
            {quote.basket.assets.map((a) => (
              <span key={a.address}>
                <Coin symbol={a.symbol} />
                {a.symbol}
              </span>
            ))}
          </div>
          <span className="issued" title={shares(quote.supply) + ' shares at block ' + quote.blockNumber}>
            {compact(shares(quote.supply))}
            <small> shares</small>
            <span className="source-block">Block {quote.blockNumber.toLocaleString('en-US')}</span>
          </span>
        </>
      ) : (
        <div className="market-state">
          {busy ? (
            'Loading basket…'
          ) : (
            <button onClick={retry}>
              Try again <ArrowClockwise />
            </button>
          )}
        </div>
      )}
      <a
        className="outside"
        href={market(index)}
        target="_blank"
        rel="noreferrer"
        aria-label={'View ' + basket.name + ' on Montra'}
      >
        <ArrowUpRight />
      </a>
    </div>
  )
}

const questions = (sending: boolean) => [
  ...(previewOnly ? [[
    'Can I send a payout now?',
    'Not yet. You can try one with live amounts and see a receipt from a test run. Sending opens when Tuck launches on Elysium.',
  ] as const] : []),
  [
    'What is a basket?',
    <>
      A basket is one token that holds several others. BEDROCK holds {liveBaskets[0].assets.map((t) => t.symbol).join(', ').replace(/, (?=[^,]*$)/, ' and ')}.
      Montra makes the baskets. See what’s inside each one on{' '}
      <a href={montra} target="_blank" rel="noreferrer">Montra’s site</a>.
    </>,
  ],
  [
    'What happens if I keep my shares?',
    'Your shares move to your wallet and hold your part of the USDC and basket. You can turn them into tokens later. Their value changes with the tokens inside.',
  ],
  [
    'Who pays the network fees?',
    'The sender. Tuck sends each person enough HYPE to claim along with the payout, so they can start with an empty wallet. They keep what’s left over. The sender can turn this off.',
  ],
  [
    'How do monthly installments work?',
    'The first installment unlocks 30 days after the payout. The rest follow every 30 days. You can wait and claim several at once. The sender can’t cancel them.',
  ],
  [
    'What if someone doesn’t claim?',
    'A one-time payout has a deadline. After that, the sender can take back any shares nobody claimed. Monthly installments never expire.',
  ],
  ...(sending ? [[
    'Can I see the cost first?',
    'Yes. Fill in the form to see it. You connect a wallet only when you’re ready to pay.',
  ] as const] : []),
  [
    'Who can see my recipient list?',
    'It stays in your browser until you connect a wallet and review the payout. Your wallet provider sees it then. Once you pay, anyone can see the addresses, amounts and note on Elysium.',
  ],
] as const

type Portfolio = Awaited<ReturnType<typeof readPortfolio>> & { address: string }

function Balances({ close, plan }: { close: () => void; plan: (i: number, snapshot: Portfolio) => void }) {
  const [value, setValue] = useState('')
  const [snapshot, setSnapshot] = useState<Portfolio>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const provider = browserProvider()
  const address = value.trim()
  function change(next: string) {
    setValue(next)
    setError('')
    setSnapshot(undefined)
  }
  async function selectWallet() {
    setPending(true)
    change('')
    try {
      const accounts = await provider!.request({ method: 'eth_requestAccounts' })
      if (!accounts[0]) throw Error()
      change(getAddress(accounts[0]))
    } catch {
      setError('Choose a wallet or enter its public address.')
    } finally {
      setPending(false)
    }
  }
  async function check() {
    if (pending) return
    setSnapshot(undefined)
    if (!isAddress(address) || address === zeroAddress) return setError('Enter a wallet address that starts with 0x. Check that it isn’t all zeros.')
    setPending(true)
    setError('')
    try {
      const result = await readPortfolio(address)
      setSnapshot({ ...result, address: getAddress(address) })
    } catch {
      setError('We couldn’t load your balances. Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }
  return (
    <Modal title="Wallet balances" close={close}>
      <form
        className="plan lookup"
        onSubmit={(e) => {
          e.preventDefault()
          void check()
        }}
      >
        <p>
          Tuck sends this address to Montra to check your HYPE and shares on Elysium.
          You don’t need to sign anything.
        </p>
        <label>
          Public wallet address
          <input
            className="manual"
            type="text"
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            maxLength={80}
            value={value}
            disabled={pending}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        {provider && (
          <button className="text" type="button" onClick={selectWallet} disabled={pending}>
            Use browser wallet
          </button>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={pending || !address}>
          {pending ? 'Checking…' : snapshot ? 'Refresh balances' : 'Check balances'}
        </button>
        {snapshot && (
          <section aria-live="polite">
            <p>Elysium block {snapshot.blockNumber.toLocaleString('en-US')}</p>
            <div className="between">
              <span>HYPE available</span>
              <b>{shares(snapshot.hype)}</b>
            </div>
            {snapshot.balances.every((n) => n === 0n) && <p>This wallet holds no shares in these baskets.</p>}
            {liveBaskets.map((basket, i) => (
              <button
                key={basket.symbol}
                className="choice"
                type="button"
                onClick={() => plan(i, snapshot)}
                aria-label={'Plan with ' + basket.symbol}
              >
                <img src={basketIcon(basket)} alt="" />
                <span>{basket.name}</span>
                <b>{shares(snapshot.balances[i])}</b>
                <ArrowRight />
              </button>
            ))}
          </section>
        )}
      </form>
    </Modal>
  )
}
export function Plan({
  start,
  initial,
  close,
  portfolio,
  split,
}: {
  start: number
  initial: number
  close: () => void
  portfolio?: Portfolio
  split?: string[]
}) {
  const [index, setIndex] = useState(start)
  const [wallets, setWallets] = useState('')
  const [custom, setCustom] = useState(!!split)
  const [addresses, setAddresses] = useState(() => split?.map(() => '') ?? [])
  const [csv, setCsv] = useState('')
  const [precise, setPrecise] = useState(false)
  const [each, setEach] = useState(String(initial))
  const lines = csv.trim().split(/[\r\n]+/).filter((s) => s.trim())
  const withBasket = custom && lines[0]?.trim() === 'address,shares,basket'
  if (withBasket || /^address[,\t ]+shares$/i.test(lines[0]?.trim())) lines.shift()
  const rows = split
    ? split.map((n, i) => [addresses[i].trim(), n])
    : custom
      ? lines.map((row) => row.trim().split(/\s*[,\t]\s*| +/))
      : wallets.split(/[\s,]+/).filter(Boolean).map((s) => [s, each])
  const recipients = new Map<string, bigint>()
  let total = 0n
  let issue = rows.length > 50 ? 'Use up to 50 wallets per payout.' : ''
  if (!custom && !toAmount(each)) issue = 'Enter more than zero shares. Use up to 18 decimal places.'
  for (const [i, fields] of rows.entries()) {
    if (issue) break
    const [address, value, symbol] = fields
    const amount = toAmount(value || '')
    total += amount
    if (split && !address) continue
    const prefix = 'Row ' + (i + 1) + '. '
    if (!isAddress(address) || address === zeroAddress || isProtocolAddress(address))
      issue = prefix + 'Enter the recipient’s wallet address.'
    else if (recipients.has(getAddress(address))) issue = prefix + 'You already listed this wallet. Remove the duplicate.'
    else if (fields.length !== (withBasket ? 3 : 2) || !amount)
      issue = prefix + 'Enter an address, then a share amount above zero. Use up to 18 decimal places.'
    else if (withBasket && symbol !== liveBaskets[index].symbol)
      issue = prefix + 'Choose the basket in your file or use a list for ' + liveBaskets[index].symbol + '.'
    else recipients.set(getAddress(address), amount)
  }
  // One quote for the whole custom split. No recipient addresses leave the browser.
  const amount = custom ? (issue ? 0n : total) : toAmount(each)
  const { quote, busy, retry } = useLive(index, amount)
  const available = portfolio?.balances[index]
  if (!issue && quote && total > quote.supply) issue = 'This basket has fewer shares than your plan needs. Lower the total.'
  const ready = quote && !issue && recipients.size > 0 && recipients.size === rows.length
  const data = ready
    ? [
        'address,shares,basket',
        ...Array.from(recipients, ([address, n]) => [address, shares(n), quote.basket.symbol].join(',')),
      ].join('\r\n')
    : ''
  return (
    <Modal title="Plan a payout" close={close}>
      <div className="plan">
        <p>Save your plan as a CSV file. No money moves, and the addresses stay in your browser.</p>
        <div className="plan-fields">
          <label>
            Basket
            <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {liveBaskets.map((b, i) => (
                <option key={b.symbol} value={i}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          {!custom && (
            <label>
              Shares per wallet
              <input
                className="manual"
                inputMode="decimal"
                value={each}
                onChange={(e) => setEach(e.target.value.replace(',', '.'))}
                maxLength={35}
              />
            </label>
          )}
        </div>
        {portfolio && available !== undefined && (
          <small>
            {short(portfolio.address)} held {shares(available)} {liveBaskets[index].symbol} at block{' '}
            {portfolio.blockNumber.toLocaleString('en-US')}.
          </small>
        )}
        {split ? (
          split.map((value, i) => (
            <label className="plan-wallet" key={i}>
              <input
                className="manual"
                aria-label={'Wallet ' + (i + 1) + ' for ' + value + ' ' + liveBaskets[index].symbol}
                placeholder={'Wallet ' + (i + 1)}
                value={addresses[i]}
                onChange={(e) => setAddresses(addresses.map((a, j) => (i === j ? e.target.value : a)))}
                spellCheck="false"
                autoComplete="off"
              />
              <span>{value} {liveBaskets[index].symbol}</span>
            </label>
          ))
        ) : (
          <>
            <div className="between plan-precision">
              <label htmlFor="plan-list">{custom ? 'Address and shares' : 'Recipients'}</label>
              <button onClick={() => setCustom(!custom)}>
                {custom ? 'Split equally' : 'Set individual amounts'}
              </button>
            </div>
            <textarea
              id="plan-list"
              value={custom ? csv : wallets}
              rows={3}
              maxLength={6000}
              placeholder={custom ? 'Paste a Tuck CSV or enter one address and share amount per line, separated by a comma.' : 'One wallet address per line'}
              onChange={(e) => (custom ? setCsv : setWallets)(e.target.value)}
              spellCheck="false"
            />
          </>
        )}
        {!issue && amount > 0n && quote ? (
          <>
            <div className="between plan-precision">
              <h3>{custom ? 'Total if all redeem' : 'Tokens per wallet'}</h3>
              <button onClick={() => setPrecise(!precise)}>
                {precise ? 'Round amounts' : 'All decimals'}
              </button>
            </div>
            {quote.basket.assets.map((token, i) => (
              <div className="between" key={token.address}>
                <span>
                  <Coin symbol={token.symbol} />
                  {token.symbol}
                </span>
                <b>{precise ? describe(quote, i) : compact(describe(quote, i))}</b>
              </div>
            ))}
            {quote.values.some((n) => n === 0n) && (
              <small>Some token amounts round down to zero. Increase the shares so each person can redeem for every token.</small>
            )}
            <div className="between plan-total">
              <span>
                {rows.length} {rows.length === 1 ? 'wallet' : 'wallets'}
              </span>
              <b>
                {shares(total)} {quote.basket.symbol}
              </b>
            </div>
          </>
        ) : issue ? (
          <p role="alert" className="error">
            {issue}
          </p>
        ) : !amount ? null : busy ? (
          <p>Checking token amounts…</p>
        ) : (
          <button className="text" onClick={retry}>
            Try again <ArrowClockwise />
          </button>
        )}
        {available !== undefined && total > available && !issue && (
          <p className="error" role="status">
            This wallet needs {shares(total - available)} more {liveBaskets[index].symbol} to pay with shares.
            You can still save the plan.
          </p>
        )}
        {quote && !issue && (
          <small>
            Estimate at Elysium block {quote.blockNumber.toLocaleString('en-US')}.
            {custom && rows.length > 1 && ' Montra rounds down for each wallet, so the final total may be slightly lower.'}
          </small>
        )}
        {ready ? (
          <a
            className="primary"
            download={'tuck-' + quote.basket.symbol + '.csv'}
            href={'data:text/csv;charset=UTF-8,' + encodeURIComponent(data)}
          >
            <DownloadSimple />
            Download plan as CSV
          </a>
        ) : (
          <button className="primary" disabled>
            Download plan as CSV
          </button>
        )}
      </div>
    </Modal>
  )
}

export default function Home({ initialOverlay = '' }: { initialOverlay?: string }) {
  const [index, setIndex] = useState(0)
  const [choices, setChoices] = useState(example.choices)
  const [overlay, setOverlay] = useState(initialOverlay)
  const sending = useSending()
  const demo = '#try/' + [liveBaskets[0].symbol, example.values.join(','), choices.join(''), example.usdc, example.inner].join('/')
  const [portfolio, setPortfolio] = useState<Portfolio>()
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState(false)
  function closePanel() {
    setPortfolio(undefined)
    setOverlay('')
    if (initialOverlay) location.hash = 'home'
  }
  useEffect(() => {
    document.title = 'Tuck · Team payouts with Montra'
  }, [])
  function goTo(section: string) {
    setOpen(false)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    document
      .getElementById(section)
      ?.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'start' })
  }
  return (
    <div className={'landing' + (paused ? ' paused' : '')}>
      <div className="cover" id="start">
        <Streams paused={paused} />
        <header className="mast bound">
          <a href="#home" aria-label="Tuck home" onClick={() => goTo('start')}>
            <Logo />
          </a>
          <div
            className="mast-links"
            role="navigation"
            aria-label="On this page"
            id="page-links"
            data-open={open}
          >
            <button onClick={() => goTo('how')}>How it works</button>
            <button onClick={() => goTo('baskets')}>Baskets</button>
            <button onClick={() => goTo('questions')}>Questions</button>
            {sending && <button onClick={() => (location.hash = 'payouts')}>My payouts</button>}
          </div>
          <button
            className="lookup-button"
            onClick={() => {
              setOpen(false)
              setOverlay('balances')
            }}
          >
            Check wallet <ArrowUpRight weight="bold" />
          </button>
          <button
            className="page-menu"
            aria-label="Page menu"
            aria-controls="page-links"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <List />}
          </button>
        </header>
        <main className="hero bound">
          <div className="pitch">
            <Montra />
            <h1>
              One payout
              <br />
              <em>for your team.</em>
            </h1>
            <p>
              Pay everyone in one transaction, in USDC and a basket: one token that holds several others.
              Each person chooses how to take their share.
            </p>
            <div className="actions">
              <a className="primary" href={sending ? '#send' : demo}>
                {sending ? 'Send a payout' : 'Try a payout'} <ArrowRight weight="bold" />
              </a>
              <a href="#receipt">{showcase ? 'See a real payout' : 'See a test payout'}</a>
            </div>
            {previewOnly && <p className="preview-note">Preview with live amounts. Sending opens when Tuck launches on Elysium.</p>}
          </div>
          <Example choices={choices} choose={(person, choice) => setChoices(choices.with(person, choice))} />
        </main>
        <div className="motion-bar bound">
          <button
            className="motion-button"
            onClick={() => setPaused(!paused)}
            aria-label={paused ? 'Play animation' : 'Pause animation'}
          >
            {paused ? <Play weight="fill" /> : <Pause weight="fill" />}
          </button>
        </div>
      </div>
      <WhyNot />
      <Steps />
      <section id="baskets" className="markets bound">
        <div className="between">
          <h2>Montra baskets</h2>
          <a href={montra} target="_blank" rel="noreferrer">
            Explore Montra <ArrowUpRight />
          </a>
        </div>
        <div className="market-row market-head">
          <span>Basket</span>
          <span>Tokens inside</span>
          <span>Total shares</span>
        </div>
        {liveBaskets.map((b, i) => (
          <BasketRow
            key={b.address}
            index={i}
          />
        ))}
      </section>
      <section className="faq bound" id="questions">
        <h2>Questions</h2>
        <div>
          {questions(sending).map(([q, a]) => (
            <details key={q}>
              <summary>
                {q}
                <Plus />
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>
      <footer className="site-end">
        <div className="bound">
          <div className="footer-cols">
            <div>
              <a href="#home" aria-label="Tuck home" onClick={() => goTo('start')}>
                <Logo />
              </a>
              <Montra dark />
            </div>
            <div>
              <h3>Product</h3>
              <button onClick={() => goTo('how')}>How it works</button>
              <button onClick={() => goTo('baskets')}>Live baskets</button>
              <a href={demo}>Try a payout</a>
              <button onClick={() => setOverlay('plan')}>CSV planner</button>
            </div>
            <div>
              <h3>Wallet</h3>
              <button onClick={() => setOverlay('balances')}>Check balances</button>
              <button onClick={() => goTo('questions')}>Questions</button>
            </div>
            <div>
              <h3>Resources</h3>
              <a href={market(0)} target="_blank" rel="noreferrer">
                {liveBaskets[0].name} on Montra <ArrowUpRight />
              </a>
              <a href={montra} target="_blank" rel="noreferrer">
                Montra baskets <ArrowUpRight />
              </a>
              <a href="https://montramarkets.xyz/" target="_blank" rel="noreferrer">
                Montra <ArrowUpRight />
              </a>
            </div>
          </div>
          <div className="between floor">
            <span>© {new Date().getFullYear()} Tuck</span>
            <button onClick={() => goTo('start')}>
              Back to top <ArrowDown />
            </button>
          </div>
        </div>
      </footer>
      {overlay === 'balances' && (
        <Balances
          close={closePanel}
          plan={(i, snapshot) => {
            setPortfolio(snapshot)
            setIndex(i)
            setOverlay('plan')
          }}
        />
      )}
      {overlay === 'plan' && <Plan start={index} initial={1} portfolio={portfolio} close={closePanel} />}
    </div>
  )
}
