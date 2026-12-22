import { useEffect, useState } from 'react'
import { formatUnits } from 'viem'
import { basketIcon } from './Art'
import { Plan } from './Home'
import { liveBaskets } from './montra'
import { shares, showcase, toAmount, vestingStep } from './chain'
import { example, outcome, roles, useSplit } from './split'
import { compact, CopyText, Shell, useSending } from './ui'
import { ArrowClockwise, ArrowRight, Receipt } from './icons'
import Coin from './Coin'
import './try.css'

const unit = 10n ** 18n
const options = ['Keep shares', 'Redeem', 'Miss deadline']

type Start = { index: number; values: string[]; choices: number[]; packageLink?: boolean; usdc?: string; inner?: string }
function initialSplit(route: string[]): Start | undefined {
  if (!route[1]) return { index: 0, packageLink: true, ...example }
  const index = liveBaskets.findIndex((b) => b.symbol === (route[1]))
  const quantity = route[2] ?? '1'
  const packageLink = route.length === 6
  if (index < 0 || (route.length > 4 && !packageLink)) return
  if (packageLink && (!toAmount(route[4]) || !toAmount(route[5]))) return
  if (route[3] === undefined && /^(?:[1-9]|[1-4][0-9]|50)$/.test(quantity)) {
    const total = toAmount(quantity)
    return { index, values: example.values.map((n) => shares(BigInt(n) * total / 10n)), choices: example.choices }
  }
  if (quantity.length > 107 || !/^[012]{3}$/.test(route[3] ?? '')) return
  const values = quantity.split(',')
  if (values.length !== 3 || !values.every(toAmount)) return
  return { index, values, choices: route[3].split('').map(Number),
    packageLink, usdc: route[4], inner: route[5] }
}

export default function TryPayout({ route }: { route: string[] }) {
  const start = initialSplit(route)
  if (!start)
    return <Shell><main className="boot"><h1>This preview link doesn’t work</h1>
      <a className="text" href="#try">Start a new preview</a>
    </main></Shell>
  return <Preview {...start} />
}

function Preview(start: Start) {
  const [index, setIndex] = useState(start.index)
  const [values, setValues] = useState(start.values)
  const [choices, setChoices] = useState(start.choices)
  const [custom, setCustom] = useState(!!start.packageLink)
  const [usdc, setUsdc] = useState(start.usdc ?? '10')
  const [inner, setInner] = useState(start.inner ?? '1')
  const [modal, setModal] = useState('')
  const [exact, setExact] = useState(false)
  const sending = useSending()
  const basket = liveBaskets[index]
  const amounts = values.map(toAmount)
  const total = amounts.reduce((a, b) => a + b)
  const recipe = { usdc: toAmount(usdc) / 10n ** 12n, inner: toAmount(inner) }
  const step = vestingStep(recipe)
  const issue = custom && (recipe.usdc < 1_000_000n || (usdc.split('.')[1]?.length ?? 0) > 3
    ? 'Use at least 1 USDC, with up to 3 decimal places.'
    : recipe.inner < 1_000_000n || (inner.split('.')[1]?.length ?? 0) > 15
      ? 'Enter at least 0.000000000001 basket shares with up to 15 decimal places.'
      : total < unit ? 'You need at least 1 share in total.'
        : amounts.some((n) => n % step) ? 'Use multiples of ' + shares(step) + ' so the split is exact.' : '')
  const valid = !issue && amounts.every((n) => n > 0n)
  const { quote, failed, refresh } = useSplit(index, amounts, custom ? recipe : undefined, valid)
  const url = location.origin + location.pathname + '#try/' + basket.symbol + '/' +
    amounts.map(shares).join(',') + '/' + choices.join('') + (custom ? '/' + usdc + '/' + inner : '')
  useEffect(() => {
    document.title = 'Try a team payout · Tuck'
  }, [])
  const error = issue || (!valid
    ? 'Give each person more than zero shares. Use up to 18 decimal places.'
    : !custom && quote && total > quote.supply
      ? 'This basket has fewer shares than your plan needs. Lower the total.'
      : '')
  const show = (s: string) => exact ? s : compact(s)
  return (
    <Shell>
      <main className="try-payout">
        <section className="split-inputs">
          <h1>Try a team payout</h1>
          <p>Change the split to see what each person would get. You don’t need a wallet or any HYPE.</p>
          <div className="switcher trial-mode" role="group" aria-label="Payout type">
            <button aria-pressed={custom} onClick={() => setCustom(true)}>USDC + basket</button>
            <button aria-pressed={!custom} onClick={() => setCustom(false)}>Basket only</button>
          </div>
          <label className="trial-basket">
            <img src={basketIcon(basket)} alt="" />
            <select aria-label="Basket" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {liveBaskets.map((b, i) => <option key={b.symbol} value={i}>{b.name}</option>)}
            </select>
          </label>
          {custom && <>
            <strong>Inside each share</strong>
            <div className="recipe-inputs">
              <label>USDC<input className="manual" value={usdc} inputMode="decimal" maxLength={20}
                onChange={(e) => setUsdc(e.target.value.replace(',', '.'))} /></label>
              <label>{basket.symbol} shares<input className="manual" value={inner} inputMode="decimal" maxLength={32}
                onChange={(e) => setInner(e.target.value.replace(',', '.'))} /></label>
            </div>
          </>}
          {values.map((value, i) => (
            <div className="split-row" key={i}>
              <label>
                {roles[i]}
                <input
                  aria-label={'Shares for ' + roles[i]}
                  inputMode="decimal"
                  maxLength={35}
                  value={value}
                  onChange={(e) => setValues(values.with(i, e.target.value.replace(',', '.')))}
                />
              </label>
              <div role="group" aria-label={'What the ' + roles[i].toLowerCase() + ' takes'}>
                {(custom ? ['Keep shares', 'USDC + basket', 'Every token'] : options).map((label, j) => (
                  <button key={label} aria-pressed={choices[i] === j} onClick={() => setChoices(choices.with(i, j))}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <a className="text fork-proof" href="#receipt">
            <Receipt /> {showcase ? 'See a real payout' : 'See a test payout'}
          </a>
        </section>
        <section className="outcomes" aria-label="Payout preview">
          <div className="between">
            <h2>{valid ? show(shares(total)) : '—'} {custom ? 'shares' : basket.symbol}</h2>
            <button className="text" onClick={() => setExact(!exact)}>{exact ? 'Round amounts' : 'All decimals'}</button>
          </div>
          <div className="split-rail" aria-hidden="true">
            {amounts.map((n, i) => <span key={i} style={{ flexGrow: total ? Number(n) / Number(total) : 0 }} />)}
          </div>
          <div aria-live="polite">
            {error ? <p className="error" role="alert">{error}</p> : choices.map((choice, i) => (
              <div className="split-outcome" key={i}>
                <strong>{roles[i]}</strong>
                <div key={choice}>
                  {outcome(index, amounts[i], choice, custom ? recipe : undefined, quote?.payouts[i]).map((t) =>
                    t.amount ? <b key={t.symbol}>{show(t.amount)} <Coin symbol={t.symbol} /> {t.symbol}</b>
                      : <small key={t.symbol}>{quote ? 'Too few shares for ' : failed ? 'No estimate for ' : 'Checking '}{t.symbol}</small>)}
                  {!custom && choice === 2 && <small>The sender can take these shares back</small>}
                  {custom && choice === 0 && <small>Holding {show(formatUnits(amounts[i] * recipe.usdc / unit, 6))} USDC
                    and {show(shares(amounts[i] * recipe.inner / unit))} {basket.symbol}</small>}
                </div>
              </div>
            ))}
          </div>
          <div className="between trial-source" role="status">
            <small>{!valid ? 'Check the share amounts' : failed ? 'Couldn’t get a quote from Montra' :
              quote ? 'Estimate at Elysium block ' + quote.blockNumber.toLocaleString('en-US') : 'Checking the basket…'}</small>
            {valid && <button onClick={refresh} disabled={!quote && !failed}>
              {failed ? 'Retry' : 'Refresh'} <ArrowClockwise />
            </button>}
          </div>
          <div className="trial-actions">
            {sending
              ? <a className="primary" aria-disabled={!!error} href={error ? undefined : '#send/' + basket.symbol + '/' +
                  amounts.map(shares).join(',') + (custom ? '/' + usdc + '/' + inner : '')}>
                  Use this split <ArrowRight />
                </a>
              : !custom && <button className="text" disabled={!quote || !!error} onClick={() => setModal('plan')}>Save as CSV</button>}
            {valid && !error && <CopyText value={url} key={url} label="Copy preview link" />}
          </div>
        </section>
      </main>
      {modal === 'plan' && <Plan start={index} initial={1} split={amounts.map(shares)} close={() => setModal('')} />}
    </Shell>
  )
}
