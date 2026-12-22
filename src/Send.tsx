import { formatUnits, getAddress, isAddress, isAddressEqual, zeroAddress, toHex, type Hash, type Address } from 'viem'
import { useState, useEffect, useMemo, useRef } from 'react'
import {
  shares,
  short,
  sum,
  toAmount,
  dateTime,
  isProtocolAddress,
  vestingStep,
  type Basket,
  type FundingOptions,
  type HypeQuote,
  type Payout,
  type Person,
  type Session,
  isPlaceholder,
  placeholder,
} from './chain'
import { Back, Breakdown, compact, CopyText, Loading, Modal, PersonRow, useClaimFee, useQuote, useTuck } from './ui'
import { basketIcon, Portrait } from './Art'
import Coin from './Coin'
import './send.css'
import {
  UploadSimple,
  Plus,
  PencilSimple,
  CalendarBlank,
  ArrowRight,
  CaretDown,
  Check,
  LockKey,
  X,
} from './icons'

const durations = [1, 3, 7, 14, 30]
const unit = 10n ** 18n
// The rounded maximum must never read lower than what the wallet sends.
const tick = 10n ** 13n
const installments = Array.from({ length: 11 }, (_, i) => i + 2)
type Recipe = NonNullable<FundingOptions['recipe']>
function reward({ usdc, inner }: Recipe, amount: bigint, symbol: string) {
  return formatUnits((amount * usdc) / unit, 6) + ' USDC + ' + shares((amount * inner) / unit) + ' ' + symbol
}

function Schedule({ periods, amounts, symbol, step }: {
  periods: number; amounts: bigint[]; symbol: string; step: bigint
}) {
  const { view } = useTuck()
  const estimate = (n: number) => new Date((view.now + n * 30 * 86400) * 1000)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <div className="release-plan">
      <small>The first installment unlocks 30 days after you pay. Claims never expire.</small>
      <strong className="irrevocable">You can’t cancel a payout in installments.</strong>
      {(periods > 3 || !amounts.length) && <small>Estimated from {estimate(1)} to {estimate(periods)}</small>}
      {amounts.length > 0 && (
        <details open={periods <= 3}>
          <summary>{periods} installments over {periods * 30} days</summary>
          <div className="between asset-head"><span>Estimated date</span><span>Installment</span></div>
          {Array.from({ length: periods }, (_, i) => {
            const unlocked = amounts.reduce((n, amount) =>
              n + (amount * BigInt(i + 1) / BigInt(periods) / step -
                amount * BigInt(i) / BigInt(periods) / step) * step, 0n)
            return (
              <div className="between token" key={i}>
                <span>{estimate(i + 1)}</span>
                <b>{shares(unlocked)} {symbol}</b>
              </div>
            )
          })}
        </details>
      )}
    </div>
  )
}
type Entry = { person: Person; value: string }
type Draft = {
  basket: string
  source?: string
  payHype?: boolean
  custom?: boolean
  usdc?: string
  inner?: string
  periods?: number
  cover?: boolean
  rows: [Address, string][]
  days: number
  note: string
  request: Hash
  deadline: number
}
const newRequest = () => toHex(crypto.getRandomValues(new Uint8Array(32)))
function allowed(address: Address, sender: Address, escrow: Address, held?: Basket) {
  return !isProtocolAddress(address) && ![sender, escrow, zeroAddress, held?.address].some((a) => a && isAddressEqual(address, a))
}
function restore(key: string, sender: Address, escrow: Address, held?: Basket) {
  try {
    const d: Draft = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (
      d &&
      /^0x[0-9a-f]{64}$/.test(d.request) &&
      typeof d.note === 'string' &&
      (d.payHype === undefined || typeof d.payHype === 'boolean') &&
      (d.custom === undefined || typeof d.custom === 'boolean') &&
      (d.usdc === undefined || typeof d.usdc === 'string') &&
      (d.inner === undefined || typeof d.inner === 'string') &&
      (d.cover === undefined || typeof d.cover === 'boolean') &&
      (d.periods === undefined || d.periods === 0 || installments.includes(d.periods)) &&
      durations.includes(d.days) &&
      Number.isSafeInteger(d.deadline) &&
      Array.isArray(d.rows) &&
      d.rows.length <= 50 &&
      (!d.deadline || d.rows.length > 0) &&
      d.rows.every(([a, v]) => isAddress(a) && (isPlaceholder(a) || allowed(a, sender, escrow, held)) && typeof v === 'string') &&
      new Set(d.rows.map(([a]) => a.toLowerCase())).size === d.rows.length
    )
      return d
  } catch {}
}
const draftKey = (session: Session, scope: string | number = 0) =>
  ['tuck.draft', session.setup.session, session.me.address, scope].join('.')
const fresh = (rows: [Address, string][]) => rows.length === 1 && isPlaceholder(rows[0][0]) && rows[0][1] === '1'
// Moves a draft when a wallet connects or leaves, so the form stays as it was.
export function carryDraft(guest: Session, session: Session, { restored = false, reviewAt = 0 } = {}) {
  try {
    const d: Draft = JSON.parse(sessionStorage.getItem(draftKey(guest)) || 'null')
    // A returning wallet keeps its own draft unless this one already names people.
    if (!d || fresh(d.rows) || (restored && d.rows.every(([a]) => isPlaceholder(a)))) return
    d.deadline = reviewAt && reviewAt + d.days * 86400
    const own = d.rows.findIndex(([a]) => isAddressEqual(a, session.me.address))
    if (own >= 0) {
      // Nobody can pay their own wallet. Leave that row for the sender to fill in again.
      const free = d.rows.map((_, i) => placeholder(i).address).find((a) => !d.rows.some(([b]) => a === b))!
      d.rows[own][0] = free
      d.deadline = 0
    }
    sessionStorage.setItem(draftKey(session), JSON.stringify(d))
    sessionStorage.removeItem(draftKey(guest))
  } catch {}
}
// A split from the demo: SYMBOL / amounts / USDC per unit / basket shares per unit.
function readRoute([symbol, amounts, usdc, inner]: string[]) {
  const values = amounts && amounts.length < 2000 ? amounts.split(',') : []
  const ok = values.length > 0 && values.length <= 50 && values.every(toAmount)
  return { symbol, values: ok ? values : undefined,
    recipe: ok && toAmount(usdc ?? '') && toAmount(inner ?? '') ? { usdc, inner } : undefined }
}
export default function Send({
  previous,
  route,
  held,
  onConnect,
}: {
  previous?: Payout
  route: string[]
  held?: Basket
  onConnect?: () => void
}) {
  const { me, session, view, busy, offline, transact, connecting } = useTuck()
  const key = draftKey(session, held?.address || previous?.id || 0)
  const link = readRoute(held ? [] : route)
  const initial = link.symbol
  const source = !held && initial ? route.join('/') : undefined
  const [draft] = useState(() => {
    const saved = restore(key, me.address, session.setup.contract, held)
    // A new split from the demo replaces an unfinished draft, but never a reviewed one.
    return link.values && saved?.source !== source && !saved?.deadline ? undefined : saved
  })
  const [request, setRequest] = useState<Hash>(() => draft?.request ?? newRequest())
  // Preserve the basket once the sender has entered an allocation.
  const hasDraft = draft && (!fresh(draft.rows) || draft.note || draft.days !== 7 || !!draft.periods)
  const restoreBasket = previous || !initial || draft?.deadline || draft?.source === source || hasDraft
  const startBasket = restoreBasket ? draft?.basket : initial
  const [chosenBasket, setBasket] = useState(
    session.baskets.find((b) => b.symbol === startBasket) ?? previous?.basket.inner ?? previous?.basket ?? session.baskets[0],
  )
  const basket = held?.inner ?? chosenBasket
  const priorRecipe = previous?.basket.recipe
  const [createCustom, setCustom] = useState(
    (restoreBasket ? draft?.custom : undefined) ?? (previous ? !!priorRecipe : !initial || !!link.recipe),
  )
  const custom = !!held || createCustom
  const [usdc, setUsdc] = useState(draft?.usdc ?? link.recipe?.usdc ?? (priorRecipe ? formatUnits(priorRecipe.usdc, 6) : '10'))
  const [inner, setInner] = useState(draft?.inner ?? link.recipe?.inner ?? (priorRecipe ? shares(priorRecipe.inner) : '1'))
  const [periods, setPeriods] = useState(draft?.periods ?? previous?.periods ?? 0)
  const [cover, setCover] = useState(draft?.cover ?? true)
  const fee = useClaimFee(periods)
  const claimFee = cover ? fee : 0n
  const options = useMemo<FundingOptions>(() => ({
    periods,
    claimFee,
    recipe: custom && !held ? { usdc: toAmount(usdc) / 10n ** 12n, inner: toAmount(inner) } : undefined,
  }), [custom, held, usdc, inner, periods, claimFee])
  const recipe = held?.recipe ?? options.recipe
  const step = vestingStep(recipe)
  const label = custom ? 'TUCK' : basket.symbol
  const [exact, setExact] = useState(false)
  // Shares of a package read as "5 shares"; TUCK is only the name a wallet shows.
  const count = (n: bigint) => shares(n) + ' ' + (custom ? (n === unit ? 'share' : 'shares') : basket.symbol)
  const hype = (n: bigint) => (exact ? shares(n) : compact(shares(n))) + ' HYPE'
  const balance = held ? view.holdings[held.address] ?? 0n : view.balances[basket.index]
  const [preferHype, setPayHype] = useState(draft?.payHype ?? (!draft?.deadline && (!!link.values || balance === 0n)))
  const payHype = !held && (custom || preferHype)
  const [entries, setEntries] = useState<Entry[]>(
    () =>
      draft?.rows.map(([a, value]) => ({ person: session.person(a), value })) ??
      link.values?.map((value, i) => ({ person: placeholder(i), value })) ??
      previous?.allocations.map((a) => ({
        person: session.person(a.person.address),
        value: shares(a.amount),
      })) ?? [{ person: placeholder(0), value: '1' }],
  )
  const [days, setDays] = useState(draft?.days ?? 7)
  const [note, setNote] = useState(draft?.note ?? '')
  const [csv, setCsv] = useState('')
  const csvFile = useRef<HTMLInputElement>(null)
  const [split, setSplit] = useState('')
  const [problem, setProblem] = useState('')
  const [recovered, setRecovered] = useState(0)
  const [unsaved, setUnsaved] = useState(false)
  function save(deadline: number) {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        request,
        source,
        payHype: preferHype,
        custom: createCustom, usdc, inner, periods, cover,
        basket: basket.symbol,
        rows: entries.map((e) => [e.person.address, e.value]),
        days,
        note,
        deadline,
      }),
    )
  }
  function clearDraft() {
    // Storage can be unavailable in wallet browsers, even after settlement.
    try { sessionStorage.removeItem(key) } catch {}
  }
  const [writing, setWriting] = useState(false)
  const [modal, setModal] = useState('')
  const [address, setAddress] = useState('')
  const destination = isAddress(address) ? getAddress(address) : undefined
  const invalidAddress = !destination
    ? 'Enter a valid wallet address.'
    : !allowed(destination, me.address, session.setup.contract, held)
      ? 'You can’t send to this address. Enter the recipient’s wallet address.'
      : entries.some((e, i) => i !== Number(modal) && isAddressEqual(e.person.address, destination))
        ? 'You’ve already added this wallet.'
        : ''
  function choose(p: Person) {
    if (modal === 'add') setEntries([...entries, {
      person: p, value: entries[0]?.value || '1',
    }])
    else replace(Number(modal), { ...entries[Number(modal)], person: p })
    setAddress('')
    setModal('')
  }
  // Keep the review step in drafts even when vesting has no claim deadline.
  // Review needs a wallet, so a visitor who left while connecting returns to the form.
  const [reviewUntil, setReviewUntil] = useState(onConnect ? 0 : draft?.deadline ?? 0)
  const review = reviewUntil > 0
  const deadline = periods ? 0 : reviewUntil
  useEffect(() => {
    let active = true
    if (draft?.request === request || review)
      session
        .funded(me, request)
        .then((id) => {
          if (active && id) {
            setRecovered(id)
            clearDraft()
          }
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [view.block, request, review, me])
  useEffect(() => {
    if (recovered) return
    try {
      save(reviewUntil)
      setUnsaved(false)
    } catch {
      setUnsaved(true)
    }
  }, [request, entries, basket, days, note, reviewUntil, preferHype, createCustom, usdc, inner, periods, cover, recovered])
  async function readFile(file?: File) {
    if (!file) return
    setCsv('')
    setProblem('')
    if (file.size > 40000) return setProblem('Choose a CSV file of 40 KB or less.')
    try {
      const text = await file.text()
      if (!text.trim()) return setProblem('This file is empty. Choose a CSV with at least one recipient.')
      setCsv(text)
    } catch {
      setProblem('Tuck couldn’t read this file. Paste the rows below.')
    }
  }
  function importRows() {
    const lines = csv
      .trim()
      .split(/[\r\n]+/)
      .filter((row) => row.trim())
    if (!lines.length) return setProblem('Add 1 to 50 recipients, one per row.')
    const receipt = lines[0].startsWith('payout,sender,recipient,shares,basket,')
    if (receipt || lines[0].trim() === 'address,shares,basket') {
      lines.shift()
      for (const [i, row] of lines.entries()) {
        const [address, shares, symbol, ...extra] = row.split(',').slice(receipt ? 2 : 0)
        if ((symbol !== 'TUCK' && !session.baskets.some((b) => b.symbol === symbol)) || (!receipt && extra.length))
          return setProblem('Row ' + (i + 1) + '. Check the basket symbol and CSV columns.')
        if (symbol === 'TUCK' && !custom)
          return setProblem('Choose USDC + basket and set the amounts in each share before importing this file.')
        if (symbol !== label)
          return setProblem('Choose ' + symbol + ' as the basket, then import this file again.')
        lines[i] = address + ',' + shares
      }
    } else if (/^address[,\t ]+shares$/i.test(lines[0].trim())) lines.shift()
    if (!lines.length || lines.length > 50) return setProblem('Add 1 to 50 recipients, one per row.')
    const rows: Entry[] = []
    for (const [i, line] of lines.entries()) {
      const [addr, value, ...extra] = line.trim().split(/\s*[,\t]\s*| +/)
      const why =
        !isAddress(addr) || !allowed(addr, me.address, session.setup.contract, held)
          ? 'Enter the recipient’s wallet address.'
          : rows.some((e) => isAddressEqual(e.person.address, addr))
            ? 'This wallet appears in an earlier row.'
            : extra.length || !value || !toAmount(value)
              ? 'Enter one address and a share amount greater than zero.'
              : ''
      if (why) return setProblem('Row ' + (i + 1) + '. ' + why)
      rows.push({ person: session.person(getAddress(addr)), value })
    }
    setEntries(rows)
    setModal('')
    setCsv('')
  }
  function divide() {
    const n = BigInt(entries.length),
      amount = toAmount(split)
    if (!n || amount < n * step || amount % step || (!payHype && amount > balance)) return
    const parts = amount / step
    setEntries(
      entries.map((e, i) => ({ ...e, value: shares(step * (parts / n + (BigInt(i) < parts % n ? 1n : 0n))) })),
    )
    setModal('')
  }
  const allocations = useMemo(
    () => entries.map((e) => ({ person: e.person, amount: toAmount(e.value), state: 0 })),
    [entries],
  )
  const total = sum(allocations)
  const recipeError = !held && recipe && (
    recipe.usdc < 1_000_000n || (usdc.split('.')[1]?.length ?? 0) > 3
      ? 'Enter at least 1 USDC per share. Use up to 3 decimal places.'
      : recipe.inner < 1_000_000n || (inner.split('.')[1]?.length ?? 0) > 15
        ? 'Enter at least 0.000000000001 ' + basket.symbol + ' per share. Use up to 15 decimal places.'
        : ''
  )
  const offStep = allocations.find((a) => a.amount % step)
  const splitError = toAmount(split) % step ? 'Use a multiple of ' + shares(step) + ' shares.' : ''
  const [showOne, setShowOne] = useState(false)
  const perUnit = showOne || !entries.length
  const previewAmount = perUnit ? unit : total
  const quote = useQuote(
    basket,
    recipeError || offStep ? [] : allocations.map((a) => recipe ? (a.amount * recipe.inner) / unit : a.amount),
  )
  const oneUnitQuote = useQuote(basket, perUnit && recipe && !recipeError ? recipe.inner : 0n)
  const previewQuote = perUnit ? oneUnitQuote : quote
  const limited = quote?.restricted?.map((i) => short(entries[i].person.address)).join(', ')
  const warning = limited
    ? 'The shares for ' +
      limited +
      ' are too few to redeem for every token. Increase the amount or let the recipient keep the shares.'
    : quote?.error
      ? 'Tuck couldn’t check the token amounts. Recipients can still claim their shares.'
      : ''
  const noteSize = new TextEncoder().encode(note).length
  const invalid = entries.some((e, i) => !allocations[i].amount && e.value !== '' && e.value !== '.')
  function validate() {
    if (recipeError) return recipeError
    if (entries.some((e) => view.payouts.some((p) => isAddressEqual(e.person.address, p.basket.address))))
      return 'A basket can’t claim a payout. Replace its address with the recipient’s wallet.'
    if (invalid) return 'Enter a positive share amount with up to 18 decimal places.'
    if (offStep)
      return 'Use a multiple of ' + shares(step) + ' shares for ' + offStep.person.name + ' so both amounts are exact.'
    if (custom && !held && total > 0n && total < unit) return 'Allocate at least 1 share in total to create the basket.'
    if (periods && allocations.some((a) => a.amount > 0n && a.amount < BigInt(periods) * step))
      return 'Allocate at least ' + count(BigInt(periods) * step) + ' to each wallet so every installment releases shares.'
    if (held && view.holdings[held.address] === undefined) return 'Tuck couldn’t check your share balance. Refresh the wallet.'
    if (held && total > balance) return 'You have ' + count(balance) + ' in this basket. Lower the total.'
    if (!payHype && total > balance)
      return 'You have ' + shares(balance) + ' ' + basket.symbol + '. Lower the total or pay with HYPE.'
    if (noteSize > 280) return 'Your note is ' + (noteSize - 280) + ' bytes too long.'
    return ''
  }
  const error = validate()
  const invalidDeadline = !periods && (deadline <= view.now || deadline > view.now + 30 * 86400)
  const replace = (i: number, e: Entry) => setEntries(entries.map((item, j) => (i === j ? e : item)))
  const priced = entries.length > 0 && !error && allocations.every((a) => a.amount > 0n)
  const missing = entries.findIndex((e) => isPlaceholder(e.person.address))
  const valid = priced && missing < 0
  const fees = claimFee && claimFee * BigInt(entries.length)
  // Freeze the reviewed price across wallet polls. Only a new review or an explicit refresh can replace it.
  const [hypeQuote, setHypeQuote] = useState<HypeQuote>()
  const [quoteError, setQuoteError] = useState('')
  const [refresh, setRefresh] = useState(0)
  // A live price for the form. It sends amounts only, so it needs no wallet or recipients.
  const [cost, setCost] = useState<{ key: string; hype?: bigint }>()
  const costKey = [basket.address, custom, usdc, inner, periods, ...allocations.map((a) => a.amount)].join('/')
  useEffect(() => {
    if (review || !payHype || !priced) return
    let stale = false
    const timer = setTimeout(() => {
      session.price(basket, allocations.map((a) => a.amount), options).then(
        (hype) => { if (!stale) setCost({ key: costKey, hype }) },
        () => { if (!stale) setCost({ key: costKey }) },
      )
    }, 400)
    return () => { stale = true; clearTimeout(timer) }
  }, [costKey, Math.floor(view.now / 30), review, payHype, priced, session])
  const needsPrice = payHype && review && valid && claimFee !== undefined && !invalidDeadline && !recovered
  useEffect(() => {
    setHypeQuote(undefined)
    setQuoteError('')
    if (!needsPrice) return
    let active = true
    session.quoteHype(basket, allocations, deadline, note.trim(), request, options).then(
      (price) => {
        if (active) setHypeQuote(price)
      },
      (err) => {
        if (!active) return
        setQuoteError(
          err instanceof Error && err.name === 'WalletConnection'
            ? err.message
            : 'Tuck couldn’t get a HYPE quote. Try again or reduce the payout.',
        )
      },
    )
    return () => {
      active = false
    }
  }, [needsPrice, session, basket, allocations, deadline, note, request, refresh, options])
  const secondsLeft = hypeQuote ? hypeQuote.expires - view.now : 0
  let hypeError = quoteError
  // An old price renews itself, so nobody has to notice that it expired.
  const stale = !!hypeQuote && secondsLeft <= 0
  useEffect(() => { if (stale && !busy) setRefresh((n) => n + 1) }, [stale, !busy])
  if (hypeQuote && !stale) {
    if (view.hype === undefined) hypeError = 'Tuck couldn’t read your HYPE balance. Check your wallet connection.'
    else if (
      view.hype < hypeQuote.maximum ||
      (view.hype === hypeQuote.maximum && session.setup.mode === 'settlement')
    )
      hypeError = 'You have ' + shares(view.hype) + ' HYPE. Add HYPE or reduce the payout to cover the maximum and gas.'
  }
  const feeError = !payHype && !!fees && (view.hype === undefined || view.hype <= fees)
    ? 'You need ' + compact(shares(fees)) + ' HYPE to cover claim fees. Add HYPE, or edit the payout and turn this off.' : ''
  const canFund = valid && !busy && !offline && quote && !invalidDeadline && claimFee !== undefined && !feeError &&
    (!payHype || (hypeQuote && !stale && hypeQuote.basket === basket && hypeQuote.amount === total && !hypeError))
  const schedule = periods > 0 && (
    <Schedule periods={periods} symbol={custom ? 'shares' : label} step={step} amounts={priced ? allocations.map((a) => a.amount) : []} />
  )
  function fund() {
    if (!canFund) return
    transact({
      title: 'Sending your payout', done: 'Payout sent',
      result: (entries.length === 1 ? 'Your recipient' : 'All ' + entries.length + ' people') + ' can claim now. Copy the payout link and send it to them.',
    }, async (progress) => {
      const id = await session.fund(
        me,
        held ?? basket,
        allocations,
        deadline,
        note.trim(),
        request,
        progress,
        payHype ? hypeQuote : undefined,
        options,
      )
      clearDraft()
      return id
    })
  }
  if (held && (!held.inner || !held.recipe))
    return <main className="page"><h1>Unknown basket</h1><a className="text" href="#wallet">Back to wallet</a></main>
  if (recovered)
    return (
      <main className="page">
        <h1>Already funded</h1>
        <p>You already funded payout #{recovered}. You don’t need to pay again.</p>
        <a className="primary" href={'#payout/' + recovered + '/' + session.setup.session}>
          View payout
        </a>
      </main>
    )
  return (
    <main className={'workspace compose' + (review ? ' review' : '')}>
      {review ? (
        <header>
          <Back onClick={() => setReviewUntil(0)}>Edit payout</Back>
          <h1>Review payout</h1>
          {!periods && <p>Recipients can claim their shares until {dateTime(deadline)}.</p>}
        </header>
      ) : (
        <header>
          <h1>{held ? 'Split your shares' : previous ? 'Pay again' : 'New payout'}</h1>
          <p>
            {held
              ? 'Send shares you already hold. The basket stays intact until each recipient decides how to claim.'
              : previous
                ? 'This draft uses the basket and recipient list from payout #' +
                  previous.id +
                  '. Check the amounts and payment schedule.'
                : custom
                  ? 'Pay everyone in USDC and a basket of tokens. Tuck buys both with HYPE in one transaction.'
                  : 'Choose how many shares each person gets. They can keep them or redeem them for tokens.'}
          </p>
        </header>
      )}
      <section className="controls surface">
        {unsaved && <p className="error" role="alert">This browser couldn’t save your draft. Check Sent before retrying a payment.</p>}
        {review ? (
          <>
            {!!periods && schedule}
            <div className="summary big">
              <img src={basketIcon({ symbol: label })} alt="" />
              <div>
                {count(total)}
                <small>From {short(me.address)}</small>
                {recipe && <small>1 share = {reward(recipe, unit, basket.symbol)}. Wallets show the shares as TUCK.</small>}
              </div>
            </div>
            {held && (
              <div className="address-line">
                <code>{held.address}</code>
                <CopyText compact label="Copy basket address" value={held.address} />
              </div>
            )}
            {allocations.map((a) => (
              <div className="summary" key={a.person.address}>
                <PersonRow person={a.person} />
                <b>
                  {count(a.amount)}
                  {recipe && <small>{reward(recipe, a.amount, basket.symbol)}</small>}
                </b>
              </div>
            ))}
            <details className="verify" open>
              <summary>Check recipient addresses</summary>
              {allocations.map((a) => (
                <div key={a.person.address} className="address-line">
                  <code>{a.person.address}</code>
                  <CopyText compact label="Copy recipient address" value={a.person.address} />
                </div>
              ))}
            </details>
            {note.trim() && <blockquote>{note.trim()}</blockquote>}
            {!payHype && (
              <p className="hint">
                If you approved a different amount before, your wallet will ask you to reset it first.
                Approve {count(total)} if prompted. Then sign the deposit.
                {!periods && ' After the claim deadline, you can reclaim any shares left over.'}
              </p>
            )}
            {session.setup.mode === 'settlement' && (
              <>
                <p className="hint">
                  Your wallet and the network’s RPC can see the addresses, amounts, note and schedule.
                  These details become public on Elysium when you fund the payout. You pay the network fee
                  (gas) in HYPE. Check the escrow address before you sign.
                </p>
                <div className="address-line">
                  <code>{session.setup.contract}</code>
                  <CopyText compact label="Copy escrow address" value={session.setup.contract} />
                </div>
              </>
            )}
            {warning && <p className="error">{warning}</p>}
            {error && <p className="error">{error}</p>}
            {invalidDeadline && (
              <p className="error">Edit the payout and choose a claim deadline within the next 30 days.</p>
            )}
            {cover ? (
              <div className="claim-fees">
                <div className="between"><span>Claim fees for {entries.length} {entries.length === 1 ? 'person' : 'people'}</span>
                  <b>{fees ? hype(fees) : 'Checking…'}</b></div>
                <small>Enough for each person to claim. They keep what’s left over.</small>
              </div>
            ) : <p className="hint">You aren’t covering claim fees. Each person needs a little HYPE of their own to claim.</p>}
            {feeError && <p className="error">{feeError}</p>}
            {needsPrice && (
              <div className="hype-quote" aria-live="polite">
                {recipe && (
                  <>
                    <div className="between"><span>Held for your team</span><b>{count(total)}</b></div>
                    <div className="between"><span>Locked permanently by Montra</span><b>0.001 shares</b></div>
                    <small>The lock adds {reward(recipe, unit / 1000n, basket.symbol)} to the purchase.</small>
                  </>
                )}
                {hypeQuote && secondsLeft > 0 && (
                  <>
                    <div className="between">
                      <span>Estimated cost of the payout</span>
                      <b>{hype(hypeQuote.cost)}</b>
                    </div>
                    <div className="between">
                      <span>Maximum{cover && ', with claim fees'}</span>
                      <b>{exact ? hype(hypeQuote.maximum) : shares((hypeQuote.maximum + tick - 1n) / tick * tick) + ' HYPE'}</b>
                    </div>
                    <small>
                      Your wallet sends the maximum, plus the network fee. Each token can cost up to 1% more than quoted.
                      Tuck returns unused HYPE in the same transaction.
                      {!periods && ' After the claim deadline, you can reclaim any shares left over.'}
                    </small>
                  </>
                )}
                {hypeError && <p className="error">{hypeError}</p>}
                {hypeQuote || quoteError ? (
                  <div className="quote-links">
                    {hypeQuote && secondsLeft > 0 && (
                      <small>Quote expires in {Math.floor(secondsLeft / 60)}m {secondsLeft % 60}s</small>
                    )}
                    {hypeQuote && secondsLeft > 0 && <button className="text" onClick={() => setExact(!exact)}>
                      {exact ? 'Round amounts' : 'All decimals'}
                    </button>}
                    <button className="text" disabled={!!busy} onClick={() => setRefresh(refresh + 1)}>
                      Refresh quote
                    </button>
                  </div>
                ) : (
                  <Loading>Getting your HYPE price…</Loading>
                )}
              </div>
            )}
            <button className="primary" disabled={!canFund} onClick={fund}>
              <LockKey weight="bold" />
              {busy ? busy + '…' : payHype ? needsPrice && !hypeQuote && !hypeError ? 'Getting the price…' : 'Pay with HYPE' : 'Pay with shares'}
            </button>
          </>
        ) : (
          <>
            {held && recipe ? (
              <>
                <div className="summary big">
                  <img src={basketIcon(held)} alt="" />
                  <div>
                    {view.holdings[held.address] === undefined ? view.partial ? 'Checking your balance…' : 'Balance unavailable' : count(balance) + ' available'}
                    <small>1 share = {reward(recipe, unit, basket.symbol)}</small>
                  </div>
                </div>
                <div className="address-line">
                  <code>{held.address}</code>
                  <CopyText compact label="Copy basket address" value={held.address} />
                </div>
              </>
            ) : (
              <>
                <div className="switcher basket-mode" role="group" aria-label="Payout type">
                  <button aria-pressed={custom} onClick={() => setCustom(true)}>USDC + basket</button>
                  <button aria-pressed={!custom} onClick={() => setCustom(false)}>Basket only</button>
                </div>
                <div className="fieldset">
                  <div className="between">
                    <label>{custom ? 'Basket to pair with USDC' : 'Basket'}</label>
                  </div>
                  <button
                    className="field"
                    onClick={() => setModal('basket')}
                    aria-label={'Choose basket, ' + basket.name}
                  >
                    <img src={basketIcon(basket)} alt="" />
                    <span>{basket.name}</span>
                    <CaretDown />
                  </button>
                </div>
                {recipe ? (
                  <div className="fieldset">
                    <div className="between"><label>Inside each share</label></div>
                    <div className="recipe-inputs">
                      <label>USDC
                        <input className="manual" inputMode="decimal" autoComplete="off" maxLength={20}
                          value={usdc} onChange={(e) => setUsdc(e.target.value.replace(',', '.').trim())} />
                      </label>
                      <label>{basket.symbol} shares
                        <input className="manual" inputMode="decimal" autoComplete="off" maxLength={32}
                          value={inner} onChange={(e) => setInner(e.target.value.replace(',', '.').trim())} />
                      </label>
                    </div>
                    {recipeError
                      ? <p className="error" role="alert">{recipeError}</p>
                      : <small>Montra permanently locks an extra {reward(recipe, unit / 1000n, basket.symbol)} at creation.</small>}
                    {!onConnect && <small>{view.hype === undefined ? 'HYPE balance unavailable' : compact(shares(view.hype)) + ' HYPE available'}</small>}
                  </div>
                ) : !onConnect && (
                  <div className="fieldset">
                    <div className="between">
                      <label id="fund-with">Pay with</label>
                      <span className="available">
                        {payHype
                          ? view.hype === undefined
                            ? 'HYPE balance unavailable'
                            : compact(shares(view.hype)) + ' HYPE available'
                          : compact(shares(balance)) + (shares(balance) === '1' ? ' share' : ' shares') + ' available'}
                      </span>
                    </div>
                    <div className="switcher" role="group" aria-labelledby="fund-with">
                      <button aria-pressed={payHype} onClick={() => setPayHype(true)}>
                        HYPE
                      </button>
                      <button aria-pressed={!payHype} onClick={() => setPayHype(false)}>
                        {basket.symbol} shares
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            <div className="fieldset">
              <div className="between">
                <label>Shares per person</label>
                <div className="batch-actions">
                  {entries.length > 1 && (
                    <button
                      className="text"
                      onClick={() => {
                        setModal('split')
                        setSplit(shares(held && total > balance ? balance : total))
                      }}
                    >
                      Split evenly
                    </button>
                  )}
                  <button
                    className="text"
                    onClick={() => {
                      setModal('import')
                      setProblem('')
                    }}
                  >
                    <UploadSimple />
                    Import CSV
                  </button>
                </div>
              </div>
              {entries.map((e, i) => (
                <div
                  className={'field entry' + (e.value.length > 12 ? ' full-amount' : '')}
                  key={e.person.address}
                >
                  <button
                    className="change"
                    aria-label={'Change recipient, ' + short(e.person.address)}
                    title={e.person.address}
                    onClick={() => {
                      setAddress(isPlaceholder(e.person.address) ? '' : e.person.address)
                      setModal(String(i))
                    }}
                  >
                    {isPlaceholder(e.person.address)
                      ? <><Plus className="add-wallet" weight="bold" />Add wallet</>
                      : <><Portrait p={e.person} />{short(e.person.address)}<CaretDown /></>}
                  </button>
                  <input
                    aria-label={'Shares for ' + short(e.person.address)}
                    inputMode="decimal"
                    placeholder="0"
                    maxLength={35}
                    autoComplete="off"
                    value={e.value}
                    onChange={(ev) => replace(i, { ...e, value: ev.target.value.replace(',', '.').trim() })}
                  />
                  <button
                    className="remove icon"
                    aria-label={'Remove ' + short(e.person.address)}
                    onClick={() => setEntries(entries.filter((x) => x !== e))}
                  >
                    <X />
                  </button>
                </div>
              ))}
              <div className="between extras">
                {entries.length < 50 && (
                  <button className="text" onClick={() => setModal('add')}>
                    <Plus weight="bold" />
                    Add recipient
                  </button>
                )}
                {entries.length > 1 && <b>Total {shares(total)}</b>}
              </div>
            </div>
            <div className="switcher payout-timing" role="group" aria-label="Payment schedule">
              <button aria-pressed={!periods} onClick={() => setPeriods(0)}>All at once</button>
              <button aria-pressed={!!periods} onClick={() => setPeriods(periods || 6)}>Monthly installments</button>
            </div>
            {schedule}
            <div className="extras-row">
              <button className="text" onClick={() => setWriting(!writing)}>
                <PencilSimple />
                {writing ? 'Close note' : note ? 'Edit note' : 'Add a note'}
              </button>
              {periods ? <label className="expiry">
                <CalendarBlank />
                {periods} installments
                <CaretDown />
                <select aria-label="Number of installments" value={periods} onChange={(e) => setPeriods(Number(e.target.value))}>
                  {installments.map((n) => <option key={n} value={n}>{n} installments</option>)}
                </select>
              </label> : <label className="expiry">
                <CalendarBlank />
                Claim within {days} {days === 1 ? 'day' : 'days'}
                <CaretDown />
                <select
                  aria-label="Time to claim"
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  {durations.map((d) => (
                    <option value={d} key={d}>
                      {d} {d === 1 ? 'day' : 'days'}
                    </option>
                  ))}
                </select>
              </label>}
            </div>
            {writing && (
              <div className="writing">
                <textarea
                  placeholder="Write a note"
                  aria-label="Note"
                  autoFocus
                  value={note}
                  maxLength={280}
                  rows={3}
                  onChange={(e) => setNote(e.target.value)}
                />
                <small>Public when you fund the payout · {noteSize}/280 bytes</small>
              </div>
            )}
            {!recipeError && (error || warning) && (
              <p className="error" role="alert">
                {error || warning}
              </p>
            )}
            <label className="cover-fees">
              <input type="checkbox" checked={cover} onChange={(e) => setCover(e.target.checked)} />
              <span>Cover their claim fees
                <small>{!cover ? 'Each person will need a little HYPE of their own to claim.'
                  : (fees ? compact(shares(fees)) + ' HYPE. ' : '') + 'They keep what’s left over.'}</small>
              </span>
            </label>
            {payHype && (
              <div className="between live-cost" aria-live="polite">
                <span>Estimated cost</span>
                <b>{!priced ? '—' : cost?.key !== costKey ? 'Checking…'
                  : cost.hype ? compact(shares(cost.hype + (fees || 0n))) + ' HYPE' : 'Unavailable right now'}</b>
              </div>
            )}
            {!held && !payHype && total > balance && !invalid && !onConnect && (
              <a
                className="text shortfall"
                href={
                  '#wallet/' +
                  basket.symbol +
                  '/mint/' +
                  shares(total - balance) +
                  (previous ? '/' + previous.id : '')
                }
              >
                See which tokens you need to mint {shares(total - balance)} {basket.symbol} <ArrowRight />
              </a>
            )}
            {draft && hasDraft && request === draft.request && !previous && (
              <button
                className="text discard"
                onClick={() => {
                  setEntries((link.values ?? ['1']).map((value, i) => ({ person: placeholder(i), value })))
                  setBasket(session.baskets.find((b) => b.symbol === initial) ?? session.baskets[0])
                  setNote('')
                  setDays(7)
                  setCustom(!initial || !!link.recipe)
                  setUsdc(link.recipe?.usdc ?? '10')
                  setInner(link.recipe?.inner ?? '1')
                  setCover(true)
                  setPeriods(0)
                  setWriting(false)
                  setRequest(newRequest())
                }}
              >
                Start over
              </button>
            )}
            <button
              className="primary"
              disabled={!priced || !!busy || connecting}
              onClick={() => {
                if (missing >= 0) {
                  setAddress('')
                  return setModal(String(missing))
                }
                const until = view.now + days * 86400
                if (onConnect) return onConnect()
                setShowOne(false)
                setReviewUntil(until)
                window.scrollTo(0, 0)
              }}
            >
              {missing >= 0 ? 'Add wallets' : connecting ? 'Connecting…' : onConnect ? 'Connect wallet to pay' : 'Review payout'} <ArrowRight weight="bold" />
            </button>
          </>
        )}
      </section>
      {recipe ? (
        <section className="surface composition reward-preview" aria-label="Reward breakdown">
          <div className="between">
            <h2>{perUnit ? 'One share' : 'Payout summary'}</h2>
            {!!entries.length && total !== unit && (
              <button className="text" onClick={() => setShowOne(!showOne)}>
                {perUnit ? 'View total' : 'View one share'}
              </button>
            )}
          </div>
          <div className={'asset-total ' + (shares(previewAmount).length > 12 ? 'exact' : '')}>
            <img src={basketIcon({ symbol: 'TUCK' })} alt="" />
            <span><strong key={previewAmount}>{shares(previewAmount)}</strong> {previewAmount === unit ? 'share' : 'shares'}</span>
            {!perUnit && <small>{entries.length} {entries.length === 1 ? 'recipient' : 'recipients'}</small>}
          </div>
          {!perUnit && entries.length > 1 && total > 0n && (
            <div className="split-track shares-track" role="img"
              aria-label={'Shares per person: ' + allocations.map((a) => shares(a.amount)).join(', ')}>
              {allocations.map((a) => (
                <span key={a.person.address} title={a.person.address + ' · ' + shares(a.amount)}
                  style={{ width: Number(a.amount) * 100 / Number(total) + '%' }}>
                  {entries.length <= 5 && a.amount * 10n >= total && shares(a.amount).length < 6 && shares(a.amount)}
                </span>
              ))}
            </div>
          )}
          {recipeError || (!perUnit && (offStep || !allocations.every((a) => a.amount))) ? (
            <small>Check the amounts to preview this split.</small>
          ) : (
            <>
              <div className="token between">
                <span className="token-title"><Coin symbol="USDC" />USDC</span>
                <span className="quantity" key={usdc + previewAmount}>{formatUnits(recipe.usdc * previewAmount / unit, 6)}</span>
              </div>
              <div className="token between">
                <span className="token-title"><Coin symbol={basket.symbol} />{basket.symbol}</span>
                <span className="quantity" key={inner + previewAmount}>{shares(recipe.inner * previewAmount / unit)}</span>
              </div>
              <details open>
                <summary>Inside {basket.symbol}</summary>
                <Breakdown inline basket={basket} amount={recipe.inner * previewAmount / unit} quote={previewQuote}>
                  <small>{previewQuote ? 'Estimated tokens' : 'Checking token amounts…'}</small>
                </Breakdown>
              </details>
              <small>Each person can keep their shares, take the USDC and {basket.symbol}, or unpack every token.</small>
            </>
          )}
        </section>
      ) : <Breakdown basket={basket} amount={total} quote={quote} split={allocations}>
        <small>
          {limited
            ? 'Some recipients can only keep shares'
            : entries.length > 1
              ? 'Estimated total if everyone redeems'
              : 'Estimated tokens if the recipient redeems'}
        </small>
      </Breakdown>}
      {modal === 'import' ? (
        <Modal title="Import recipients" close={() => setModal('')}>
          <p>
            Choose a CSV file or paste one wallet address and share amount per row. You can import up to
            50 recipients. This replaces your current list.
            {recipe && ' Only the wallet addresses and quantities are imported. Check the amounts in each share before funding.'}
          </p>
          <input
            hidden
            ref={csvFile}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              readFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button className="text" onClick={() => csvFile.current?.click()}>
            <UploadSimple />
            Choose CSV file
          </button>
          <textarea
            aria-label="Wallet addresses and shares"
            rows={6}
            value={csv}
            maxLength={40000}
            onChange={(e) => {
              setCsv(e.target.value)
              setProblem('')
            }}
            placeholder={'address,shares\n0x…,1.5'}
          />
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <button className="primary" disabled={!csv.trim()} onClick={importRows}>
            Import recipients
          </button>
        </Modal>
      ) : modal === 'split' ? (
        <Modal title="Split evenly" close={() => setModal('')}>
          <p>
            Split the shares among {entries.length} wallets. If the amounts don’t divide evenly,
            the first wallets on the list get the extra fractions.
          </p>
          <label htmlFor="split">Total {label}</label>
          <input
            className="manual"
            id="split"
            inputMode="decimal"
            autoFocus
            value={split}
            onChange={(e) => setSplit(e.target.value)}
          />
          {!payHype && toAmount(split) > balance && (
            <p className="error">You have {count(balance)} available.</p>
          )}
          {splitError && <p className="error">{splitError}</p>}
          <button
            className="primary"
            disabled={!!splitError || toAmount(split) < BigInt(entries.length) * step || (!payHype && toAmount(split) > balance)}
            onClick={divide}
          >
            Apply split
          </button>
        </Modal>
      ) : modal === 'basket' ? (
        <Modal title="Choose a basket" close={() => setModal('')}>
          {session.baskets.map((b) => (
            <button
              key={b.address}
              className="choice"
              onClick={() => {
                setBasket(b)
                setModal('')
              }}
            >
              <img src={basketIcon(b)} alt="" />
              <span className="grow">
                {b.name}
                <small>{b.assets.map((a) => a.symbol).join(', ')}</small>
              </span>
              {b === basket && <Check />}
            </button>
          ))}
        </Modal>
      ) : (
        modal && (
          <Modal
            title={modal === 'add' ? 'Add recipient' : isPlaceholder(entries[Number(modal)].person.address)
              ? 'Wallet for ' + short(entries[Number(modal)].person.address) : 'Change recipient'}
            close={() => {
              setAddress('')
              setModal('')
            }}
          >
            <form
              className="paste"
              onSubmit={(e) => {
                e.preventDefault()
                if (destination && !invalidAddress) choose(session.person(destination))
              }}
            >
              <label htmlFor="address">Recipient wallet address</label>
              <input
                className="manual"
                id="address"
                autoFocus
                autoComplete="off"
                placeholder="0x…"
                spellCheck="false"
                value={address}
                onChange={(e) => setAddress(e.target.value.trim())}
              />
              {address && invalidAddress && (
                <p role="alert" className="error">
                  {invalidAddress}
                </p>
              )}
              <small>
                The recipient must connect this wallet to{' '}
                {session.setup.mode === 'fork' ? 'the local fork' : 'Elysium'} to claim.
              </small>
              <button type="submit" className="primary" disabled={!!invalidAddress}>
                Use address
              </button>
            </form>
          </Modal>
        )
      )}
    </main>
  )
}
