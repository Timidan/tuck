import { useRef, useState, useEffect } from 'react'
import { formatUnits, type Hash, isAddressEqual } from 'viem'
import { shares, short, toAmount, vestingStep, type Approval, type Basket } from './chain'
import { useTuck, useQuote, compact, Loading, Modal, CopyText } from './ui'
import { ArrowRight, ArrowUpRight, ArrowLeft, Check, ArrowsLeftRight, Stack, CaretRight } from './icons'
import { basketIcon } from './Art'
import Coin from './Coin'

export default function Wallet({
  held,
  symbol,
  mintAmount,
  origin,
}: {
  held?: Basket
  symbol?: string
  mintAmount?: string
  origin?: string
}) {
  const { me, session, view, busy, offline, transact, connect, connecting } = useTuck()
  const { baskets } = session
  const packages = Array.from(new Map(view.payouts.filter((p) => p.basket.inner).map((p) => [p.basket.address, p.basket])).values())
  const basket = held ?? baskets.find((b) => b.symbol === symbol) ?? baskets[0]
  const deficit = mintAmount && toAmount(mintAmount) > 0n ? mintAmount : undefined
  const resume = origin && /^\d+$/.test(origin) ? '#repeat/' + origin + '/' + session.setup.session : '#send'
  const [mode, setMode] = useState<'mint' | 'redeem'>(deficit ? 'mint' : 'redeem')
  const [value, setValue] = useState(deficit ?? '1')
  const [live, setLive] = useState(false)
  const [limits, setLimits] = useState<readonly bigint[]>()
  const [receipt, setReceipt] = useState<{ hash: Hash; mint: boolean; amount: bigint }>()
  const [revoke, setRevoke] = useState<Approval>()
  const [precise, setPrecise] = useState(false)
  const start = useRef(0)
  const mint = mode === 'mint',
    amount = toAmount(value)
  const holdings = view.holdings
  // Without a wallet, baskets and prices still work. Only balances are unknown.
  const balance = connect ? undefined : held ? holdings[held.address] : view.balances[basket.index]
  const balanceText = balance === undefined ? view.partial ? 'Checking…' : 'Unavailable' : shares(balance)
  const quote = useQuote(basket, amount, mint)
  // A block update must not replace the amounts under review before signing.
  const values = limits ?? quote?.values
  const [max, setMax] = useState<bigint>()
  useEffect(() => {
    setMax(undefined)
    if (!mint || connect) return
    let active = true
    session
      .maxMint(basket, view)
      .then((n) => {
        if (active) setMax(n)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [basket, mint, session, me, view.block])
  const limit = mint ? max : balance
  const step = vestingStep(basket.recipe)
  const unavailable = !connect && mint && basket.assets.some((t) => holdings[t.address] === undefined)
  const missing =
    !connect && mint && values ? basket.assets.filter((t, i) => (holdings[t.address] ?? 0n) < values[i]) : []
  const invalid =
    balance === undefined && !connect && !view.partial
      ? 'Tuck couldn’t check your TUCK balance. Refresh the page before redeeming.'
      : !amount && value
        ? 'Enter a share amount greater than zero. Use up to 18 decimal places.'
        : balance !== undefined && !mint && balance < amount
          ? 'You have ' + shares(balance) + ' ' + basket.symbol + '. Enter a smaller amount.'
          : balance !== undefined && !mint && amount < balance && amount % step
            ? 'Redeem a multiple of ' + shares(step) + ' TUCK or your full balance.'
            : !limits && quote?.error
              ? 'Tuck couldn’t get a quote. Try a smaller amount.'
              : values?.some((value) => value <= 0n)
                ? 'Enter more shares so each token amount is greater than zero.'
                : unavailable
                  ? 'Tuck couldn’t read your token balances. Refresh the page before you mint shares.'
                  : missing.length
                    ? 'You need more ' + missing.map((t) => t.symbol).join(', ') + ' to mint this amount.'
                    : ''
  const ready = !!values && !invalid && !!amount && !busy
  const approvals = view.approvals
  function exchange() {
    if (!ready) return
    setLimits(undefined)
    const what = shares(amount) + ' ' + basket.symbol
    transact({
      title: (mint ? 'Minting ' : 'Redeeming ') + what,
      done: (mint ? 'Minted ' : 'Redeemed ') + what,
      result: mint ? 'The new shares are in your wallet.' : 'The tokens are in your wallet.',
    }, async (progress) => {
      const hash = await session.exchange(me, basket, amount, mint, values, progress)
      setReceipt({ hash, mint, amount })
    })
  }
  return (
    <main className="workspace wallet">
      <section className="book">
        <div className="between">
          <h1>Wallet</h1>
          {!connect && <span className="wallet-address">
            {short(me.address)}
            <CopyText value={me.address} compact label="Copy wallet address" />
          </span>}
        </div>
        <div
          className={'pass pass-' + basket.index}
          key={basket.name}
          onTouchStart={(e) => (start.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const d = e.changedTouches[0].clientX - start.current
            if (!held && Math.abs(d) > 50)
              location.hash = 'wallet/' + baskets[(basket.index + (d < 0 ? 1 : 3)) % 4].symbol
          }}
        >
          <div className="between">
            <img src={basketIcon(basket)} alt="" />
            {basket.name}
          </div>
          {!connect && <>
            <strong key={balance} className={balanceText.length > 8 ? 'fine' : ''}>
              {balanceText}
            </strong>
            <span>
              {basket.symbol} {balance === 10n ** 18n ? 'share' : 'shares'}
            </span>
          </>}
        </div>
        <div className="bookmarks" aria-label="Wallet baskets">
          {baskets.map((b) => (
            <a href={'#wallet/' + b.symbol} key={b.address} aria-current={basket === b ? 'true' : undefined}>
              <img src={basketIcon(b)} alt="" />
              {b.name}
            </a>
          ))}
        </div>
        {packages.map((p) => {
          const owned = holdings[p.address]
          return (
            <a key={p.address} className="choice" aria-current={held?.address === p.address ? 'page' : undefined}
              href={'#wallet/TUCK/' + p.address}>
              <span className="grow">{p.name}<small>{short(p.address)}</small></span>
              {owned === undefined ? view.partial ? 'Checking…' : 'Unavailable' : shares(owned) + ' TUCK'} <CaretRight />
            </a>
          )
        })}
        {deficit ? (
          <a className="primary" href={resume}>
            <ArrowLeft />
            Back to payout
          </a>
        ) : (
          <a className="primary" href={'#send/' + basket.symbol + (held ? '/' + held.address : '')}>
            <ArrowUpRight />
            Send {basket.name}
          </a>
        )}
        {view.incompleteApprovals && (
          <p role="alert">Tuck couldn’t check all your approvals. Refresh the page to try again.</p>
        )}
        {!!approvals.length && (
          <section className="allowances">
            <h3>Active approvals</h3>
            <small>These contracts can spend the amounts shown until you revoke each approval or use it up.</small>
            {approvals.map((a) => (
              <button
                className="choice"
                key={a.token.address + a.spender}
                disabled={!!busy}
                onClick={() => setRevoke(a)}
              >
                <span className="grow">
                  {formatUnits(a.amount, a.token.decimals)} {a.token.symbol}
                  <small>Token {short(a.token.address)}</small>
                  <small>
                    Spender {baskets.find((b) => isAddressEqual(b.address, a.spender))?.name ?? 'Tuck escrow'} ({short(a.spender)})
                  </small>
                </span>
                Revoke <CaretRight />
              </button>
            ))}
          </section>
        )}
      </section>
      <section className="swap">
        {held ? <h2>Redeem your reward</h2> : <div className="switcher">
          {(['redeem', 'mint'] as const).map((op, i) => (
            <button
              key={op}
              aria-pressed={op === mode}
              disabled={!!busy}
              onClick={() => {
                setMode(op)
                setReceipt(undefined)
              }}
            >
              {i ? (
                <>
                  <Stack />
                  Mint shares
                </>
              ) : (
                <>
                  <ArrowsLeftRight />
                  Redeem shares
                </>
              )}
            </button>
          ))}
        </div>}
        <p>
          {deficit && mint
            ? 'Your payout was short ' + deficit + ' ' + basket.symbol + ' when you opened Wallet.'
            : mint
              ? 'Use the tokens in your wallet to create ' + basket.name + ' shares.'
              : 'Redeem your ' + basket.name + ' shares to receive all ' + basket.assets.length + ' tokens in the basket.'}
        </p>
        <label className="field swap-amount">
          <input
            aria-label="Share amount"
            value={value}
            placeholder="0"
            inputMode="decimal"
            maxLength={35}
            onChange={(e) => {
              setValue(e.target.value.replace(',', '.').trim())
              setReceipt(undefined)
            }}
          />
          {limit !== undefined && limit > 0n && (
            <button
              className="text"
              onClick={() => {
                setValue(shares(limit))
                setReceipt(undefined)
              }}
            >
              Max
            </button>
          )}
          {basket.symbol}
        </label>
        <div className="between token-heading">
          <b>{connect ? 'Token' : 'In your wallet'}</b>
          <b>{mint ? 'You pay up to' : 'You receive at least'}</b>
        </div>
        {basket.assets.map((t, i) => {
          const held = holdings[t.address]
          const owned = held === undefined ? undefined : formatUnits(held, t.decimals)
          const exact = values && formatUnits(values[i], t.decimals)
          return (
            <div key={t.address} className="choice rate">
              <Coin symbol={t.symbol} />
              <span className="grow">
                {t.symbol}
                {!connect && <small>{owned === undefined ? 'Unavailable' : precise ? owned : compact(owned)}</small>}
              </span>
              <b className={missing.includes(t) ? 'error' : ''} key={exact}>
                {exact ? (precise ? exact : compact(exact)) : amount && !quote ? <span className="checking">Checking…</span> : '—'}
              </b>
            </div>
          )
        })}
        <button className="precision" aria-pressed={precise} onClick={() => setPrecise(!precise)}>
          {precise ? 'Round amounts' : 'All decimals'}
        </button>
        {invalid && !receipt && (
          <p className="error" role="alert">
            {invalid}
            {mint && !!max && missing.length > 0 && <> You can mint up to {shares(max)} {basket.symbol}.</>}
          </p>
        )}
        {receipt ? (
          <div className="success" role="status">
            <h3>
              <Check weight="bold" />
              {receipt.mint ? 'Minted ' : 'Redeemed '}
              {shares(receipt.amount)} {basket.symbol}
            </h3>
            <div className="address-line">
              <code>{receipt.hash}</code>
              <CopyText value={receipt.hash} compact label="Copy transaction hash" />
            </div>
            <button className="text" onClick={() => setReceipt(undefined)}>
              Start again <ArrowRight />
            </button>
          </div>
        ) : connect ? (
          <button className="primary" disabled={connecting} onClick={() => connect()}>
            {connecting ? 'Connecting…' : 'Connect wallet'}
          </button>
        ) : (
          <button className="primary" disabled={!ready} onClick={() => setLimits(values)}>
            {busy || (amount && !quote ? 'Checking amounts…' : mint ? 'Review mint' : 'Review redemption')}
            <ArrowRight />
          </button>
        )}
        <div className="quote-links">
          {!held && <button className="text" disabled={!amount || !!busy} onClick={() => setLive(true)}>
            Check live quote
          </button>}
          {(!held || session.setup.mode !== 'fork') && <a
            className="text"
            href={'https://composites.montramarkets.xyz/c/' + basket.address}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on Montra
            <ArrowUpRight />
          </a>}
        </div>
        <details>
          <summary>Montra contract addresses</summary>
          {[basket, ...basket.assets].map((t) => (
            <div key={t.address}>
              <b>{t.symbol}</b>
              <div className="address-line">
                <code>{t.address}</code>
                <CopyText compact label={'Copy ' + t.symbol + ' address'} value={t.address} />
              </div>
            </div>
          ))}
        </details>
      </section>
      {live && <Compare index={basket.index} amount={amount} mint={mint} close={() => setLive(false)} />}
      {limits && (
        <Modal
          title={(mint ? 'Mint ' : 'Redeem ') + shares(amount) + ' ' + basket.symbol + '?'}
          close={() => {
            if (!busy) setLimits(undefined)
          }}
        >
          <p>
            {mint
              ? 'If you approved a different amount before, your wallet will ask you to reset it first. Approve the amount shown for each token. Montra will send the new shares to your wallet.'
              : 'Montra will exchange your shares for the tokens below. You’ll receive at least the amounts shown.'}
            {session.setup.mode === 'settlement' && ' You pay a network fee (gas) in HYPE for each transaction.'}
          </p>
          {basket.assets.map((t, i) => (
            <div className="summary between" key={t.address}>
              <span className="token-title">
                <Coin symbol={t.symbol} />
                {t.symbol}
              </span>
              <b>{formatUnits(limits[i], t.decimals)}</b>
            </div>
          ))}
          <div className="address-line">
            <code>{basket.address}</code>
            <CopyText value={basket.address} compact label="Copy basket address" />
          </div>
          {invalid && (
            <p role="alert" className="error">
              {invalid}
            </p>
          )}
          <button className="primary" disabled={!ready || offline} onClick={exchange}>
            {busy || (mint ? 'Confirm mint' : 'Confirm redemption')}
          </button>
        </Modal>
      )}
      {revoke && (
        <Modal
          title="Revoke approval?"
          close={() => {
            if (!busy) setRevoke(undefined)
          }}
        >
          <p>
            This contract will lose permission to spend {formatUnits(revoke.amount, revoke.token.decimals)}{' '}
            {revoke.token.symbol} from your wallet.
            {session.setup.mode === 'settlement' && ' You pay the network fee (gas) in HYPE.'}
          </p>
          <b>Token</b>
          <div className="address-line">
            <code>{revoke.token.address}</code>
            <CopyText value={revoke.token.address} compact label="Copy token address" />
          </div>
          <b>Spender</b>
          <div className="address-line">
            <code>{revoke.spender}</code>
            <CopyText value={revoke.spender} compact label="Copy spender address" />
          </div>
          <button
            className="primary"
            disabled={!!busy || offline}
            onClick={() => {
              setRevoke(undefined)
              transact({
                title: 'Revoking approval',
                done: 'Approval revoked',
                result: 'That contract can no longer spend your ' + revoke.token.symbol + '.',
              }, () => session.approve(me, revoke.token, revoke.spender, 0n))
            }}
          >
            {busy || 'Revoke approval'}
          </button>
        </Modal>
      )}
    </main>
  )
}

function Compare({
  index,
  amount,
  mint,
  close,
}: {
  index: number
  amount: bigint
  mint: boolean
  close: () => void
}) {
  const { session } = useTuck()
  const basket = session.baskets[index]
  const [result, setResult] = useState<Awaited<ReturnType<typeof session.compare>>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    session
      .compare(basket, amount, mint)
      .then((r) => {
        if (active) setResult(r)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [basket, session, mint, amount])
  return (
    <Modal title="Live Montra quote" close={close}>
      <p>
        {mint ? 'Tokens you need to mint ' : 'Tokens you’d receive for '}
        {shares(amount)} {basket.symbol} on Elysium.
      </p>
      {failed ? (
        <p role="alert" className="error">
          Tuck couldn’t verify this basket and its quote. Check your connection and open the quote again.
        </p>
      ) : result ? (
        <>
          <small>Elysium block {result.blockNumber.toLocaleString('en-US')}</small>
          {basket.assets.map((t, i) => (
            <div className="summary between" key={t.address}>
              <span className="token-title">
                <Coin symbol={t.symbol} />
                {t.symbol}
              </span>
              <b>{formatUnits(result.values[i], t.decimals)}</b>
            </div>
          ))}
        </>
      ) : (
        <Loading>Checking the basket and token amounts…</Loading>
      )}
      <p>
        Tuck checks this quote with Montra on Elysium.{' '}
        {session.setup.mode === 'fork'
          ? 'The amounts on your local fork may differ. Check them before you sign.'
          : 'Your wallet uses the limits shown at confirmation.'}
      </p>
    </Modal>
  )
}
