import { useEffect, useState } from 'react'
import { formatUnits, isAddressEqual } from 'viem'
import { type Payout, type History, available, link, shares, short, sum, dateTime } from './chain'
import {
  Back,
  Breakdown,
  CopyText,
  PayoutLink,
  Modal,
  PersonRow,
  isOpen,
  stateName,
  useQuote,
  Loading,
  useTuck,
} from './ui'
import { Receipt, CaretRight, Check, DownloadSimple, Stack, ArrowsLeftRight } from './icons'
import TeamSplit from './TeamSplit'
import './detail.css'

function ReceiptList({ payout, history }: { payout: Payout; history?: History }) {
  const {
    session: { setup },
    view: { now: setupNow },
  } = useTuck()
  if (!history) return <p>Loading receipts…</p>
  const network = setup.mode === 'fork' ? 'Local Anvil' : 'Elysium'
  const fundingHash = history.find((e) => e.event === 'Funded')?.hash
  const lines = payout.allocations.map((a) => {
    const events = history.filter((e) =>
      a.state === 3
        ? e.event === 'Reclaimed'
        : (e.event === 'Claimed' || e.event === 'Redistributed') &&
          isAddressEqual(e.account.address, a.person.address),
    )
    const delivered = events
      .map((event) =>
        event.childId
          ? 'Payout #' + event.childId
          : event.transfers
              .map((t) => (a.state === 3 ? shares(a.amount) : t.amount) + ' ' + t.symbol)
              .join(' / '),
      )
      .join(' | ')
    return [
      payout.id,
      payout.sender.address,
      a.person.address,
      shares(a.amount),
      payout.basket.symbol,
      payout.periods
        ? a.state
          ? 'Claimed'
          : a.claimed
            ? 'Partly claimed'
            : 'Unclaimed'
        : stateName(a.state, payout.deadline <= setupNow),
      payout.deadline ? new Date(payout.deadline * 1000).toISOString() : '',
      delivered,
      events.map((e) => e.hash).join(' | '),
      fundingHash ?? '',
      setup.chainId,
      setup.contract,
      payout.basket.address,
      payout.periods,
      payout.periods ? new Date(payout.start * 1000).toISOString() : '',
      shares(a.claimed ?? 0n),
      payout.parentId || '',
    ].join(',')
  })
  const csv = [
    'payout,sender,recipient,shares,basket,state,deadline,delivered,settlement_tx,funding_tx,chain_id,escrow,basket_address,periods_30d,start,claimed_shares,parent_payout',
    ...lines,
  ].join('\r\n')
  const json = JSON.stringify(
    {
      network,
      chainId: setup.chainId,
      sourceBlock: setup.mode === 'fork' ? setup.block : undefined,
      deploymentBlock: setup.deploymentBlock,
      deploymentBlockHash: setup.deploymentHash,
      escrow: setup.contract,
      payout: payout.id,
      parentPayout: payout.parentId || null,
      deadline: payout.deadline ? dateTime(payout.deadline) : null,
      vesting: payout.periods
        ? { startUnix: payout.start, periods: payout.periods, daysPerPeriod: 30 }
        : null,
      recipe: payout.basket.recipe && {
        usdc: formatUnits(payout.basket.recipe.usdc, 6),
        inner: payout.basket.inner?.address,
        innerShares: shares(payout.basket.recipe.inner),
      },
      basket: payout.basket.address,
      symbol: payout.basket.symbol,
      deadlineUnix: payout.deadline,
      sender: payout.sender.address,
      allocations: payout.allocations.map((a) => ({
        address: a.person.address,
        shares: shares(a.amount),
        state: a.state,
        claimedShares: shares(a.claimed ?? 0n),
      })),
      receipts: history,
    },
    null,
    2,
  )
  return (
    <>
      {history.map((e) => (
        <div className="receipt" key={e.hash + '-' + e.event + '-' + e.account.address}>
          <strong>
            {e.event} by {short(e.account.address)}
          </strong>
          <small>
            Block {e.block} on {network}
          </small>
          {e.childId && <span>New payout #{e.childId}</span>}
          {e.hype && (
            <>
              <div className="between">
                <span>HYPE spent before gas</span>
                <b>{e.hype.spent}</b>
              </div>
              <div className="between">
                <span>HYPE returned</span>
                <b>{e.hype.refunded}</b>
              </div>
            </>
          )}
          {e.fees && (
            <div className="between">
              <span>HYPE sent for claim fees</span>
              <b>{e.fees.total}</b>
            </div>
          )}
          {e.transfers.map((t, i) => (
            <div key={i} className="between">
              <span>{t.symbol}</span>
              <b>{t.amount}</b>
            </div>
          ))}
          <div className="address-line">
            <code>{e.hash}</code>
            <CopyText label="Copy transaction hash" value={e.hash} compact />
          </div>
        </div>
      ))}
      <a
        download={'tuck-' + payout.id + '.json'}
        className="secondary"
        href={'data:application/json;charset=UTF-8,' + encodeURIComponent(json)}
      >
        <DownloadSimple />
        Download receipts
      </a>
      <a
        download={'tuck-' + payout.id + '.csv'}
        className="secondary"
        href={'data:text/csv;charset=UTF-8,' + encodeURIComponent(csv)}
      >
        <DownloadSimple />
        Export payout CSV
      </a>
    </>
  )
}

function Schedule({ payout }: { payout: Payout }) {
  const { view } = useTuck()
  const { periods, start } = payout
  const step = 30 * 86400
  const unlocked = Math.max(0, Math.min(periods, Math.floor((view.now - start) / step)))
  return (
    <div className="vesting-schedule">
      <div className="between">
        <b>
          {unlocked} of {periods} installments unlocked
        </b>
        <small>Every 30 days</small>
      </div>
      <div className="payout-progress" aria-hidden="true">
        {Array.from({ length: periods }, (_, i) => (
          <span key={i} className={i < unlocked ? 'status-1' : ''} />
        ))}
      </div>
      <small>
        {unlocked < periods ? 'Next release on ' + dateTime(start + (unlocked + 1) * step) + '. ' : ''}
        Shares don’t expire and the sender can’t take them back.
      </small>
    </div>
  )
}

export default function Detail({ payout }: { payout: Payout }) {
  const { me, session, view, busy, offline, transact } = useTuck()
  const { sender, basket, id, allocations, note, deadline } = payout
  const [modal, setModal] = useState('')
  const [minimums, setMinimums] = useState<readonly bigint[]>([])
  const [history, setHistory] = useState<History>()
  const [readError, setReadError] = useState(false)
  const mine = allocations.find((a) => isAddressEqual(a.person.address, me.address))
  const sent = isAddressEqual(me.address, sender.address)
  const vesting = payout.periods > 0
  const expired = !vesting && deadline <= view.now
  const remaining = allocations.filter(isOpen).map((a) => a.amount - (a.claimed ?? 0n))
  const remainder = remaining.reduce((n, next) => n + next, 0n)
  const original = sum(allocations)
  const unlocked = mine ? available(payout, mine, view.now) : 0n
  const ready = unlocked > 0n
  const settled = !!mine && [1, 2, 4, 5].includes(mine.state)
  const reclaimed = allocations.some((a) => a.state === 3)
  const locked = mine && vesting ? mine.amount - unlocked - (mine.claimed ?? 0n) : 0n
  const amount = mine ? unlocked || locked || mine.amount : sent && remainder ? remainder : original
  const units = (n: bigint) => shares(n) + ' ' + (basket.inner ? (n === 10n ** 18n ? 'share' : 'shares') : basket.symbol)
  const quote = useQuote(
    basket,
    mine ? amount : sent && remainder ? remaining : allocations.map((a) => a.amount),
  )
  const inner = basket.inner
  const innerIndex = inner ? basket.assets.findIndex((a) => isAddressEqual(a.address, inner.address)) : -1
  const innerAmount = quote?.values?.[innerIndex] ?? 0n
  const nested = useQuote(inner ?? basket, inner && quote?.rows ? quote.rows.map((row) => row[innerIndex]) : [])
  const usd = basket.assets.find((a) => a.symbol === 'USDC')
  const usdAmount = usd ? quote?.values?.[basket.assets.indexOf(usd)] : undefined
  const allowOpen = !!quote?.values?.length && quote.values.every((v) => v > 0n)
  const full =
    inner && usd && usdAmount && nested?.values?.length && nested.values.every((v) => v > 0n)
      ? [usdAmount, ...nested.values]
      : undefined
  const claimed = mine?.claimed ?? 0n
  const [reviewed, setReviewed] = useState({ amount: 0n, claimed: 0n })
  const changed = reviewed.amount !== unlocked || reviewed.claimed !== claimed
  function status() {
    if (sent) {
      if (reclaimed) return 'Shares returned'
      if (!remainder) return 'Everyone claimed'
      return expired ? 'Payout expired' : 'Payout funded'
    }
    if (!mine) return 'Wrong wallet'
    if (ready) return vesting ? 'Ready to claim' : short(sender.address) + ' sent you a basket'
    if (vesting) return settled ? 'Fully claimed' : 'Vesting in progress'
    if (!settled) return mine.state === 3 ? 'Shares returned' : 'Payout expired'
    if (mine.state === 5) return 'Split with your team'
    return mine.state === 1 ? 'Shares received' : 'Tokens received'
  }
  function senderSummary() {
    if (reclaimed) return units(sum(allocations.filter((a) => a.state === 3))) + ' returned to your wallet.'
    if (!remainder) return 'Your team claimed all ' + units(original) + '.'
    if (vesting) return shares(original - remainder) + ' of ' + units(original) + ' claimed.'
    if (expired) return 'You can reclaim ' + units(remainder) + '.'
    return units(remainder) + ' available to claim by ' + dateTime(deadline) + '.'
  }
  const actions = history?.filter(
    (e) =>
      (e.event === 'Claimed' || e.event === 'Redistributed') && isAddressEqual(e.account.address, me.address),
  )
  const result = actions?.at(-1)
  const kept = actions?.some(
    (e) => e.event === 'Claimed' && e.transfers.some((t) => isAddressEqual(t.asset, basket.address)),
  )
  const walletRoute = inner ? (kept ? 'TUCK/' + basket.address : inner.symbol) : basket.symbol
  const delivered = !vesting && (mine?.state === 2 || mine?.state === 4) ? result?.transfers : undefined
  const unpackedAssets = inner && usd ? [usd, ...inner.assets] : basket.assets
  const reviewAssets = modal === 'full' ? unpackedAssets : basket.assets
  useEffect(() => {
    let ignore = false
    setReadError(false)
    setHistory(undefined)
    session
      .history(payout)
      .then((h) => {
        if (!ignore) setHistory(h)
      })
      .catch(() => {
        if (!ignore) setReadError(true)
      })
    return () => {
      ignore = true
    }
  }, [session, payout])
  useEffect(() => {
    setModal('')
  }, [me])
  useEffect(() => {
    if (
      !busy &&
      ((!ready && ['keep', 'open', 'full', 'split'].includes(modal)) || (!remainder && modal === 'return'))
    )
      setModal('')
  }, [busy, ready, modal, remainder])
  function review(choice: 'keep' | 'open' | 'full', floors: readonly bigint[] = []) {
    // A later block may change the claimable amount or token previews.
    setMinimums(floors)
    setReviewed({ amount: unlocked, claimed })
    setModal(choice)
  }
  function claim() {
    const open = modal === 'full' ? 'full' : modal === 'open'
    if (!ready || changed || busy || (open && minimums.length !== reviewAssets.length)) return
    setModal('')
    const what = open === 'full' || !inner ? reviewAssets.map((a) => a.symbol).join(', ') : 'USDC and ' + inner.symbol
    transact({
      title: 'Claiming ' + units(reviewed.amount),
      done: 'Claimed ' + units(reviewed.amount),
      result: open ? 'Your ' + what + ' are in your wallet.' : 'Your shares are in your wallet. You can redeem them for tokens later.',
    }, () => session.claim(me, id, open, minimums, reviewed))
  }
  function reclaim() {
    if (!sent || !expired || !remainder || busy) return
    setModal('')
    transact({ title: 'Reclaiming ' + units(remainder), done: 'Shares returned', result: units(remainder) + ' are back in your wallet.' },
      () => session.reclaim(me, id))
  }
  return (
    <main className="workspace detail">
      {modal === 'split' && ready ? (
        <TeamSplit payout={payout} amount={unlocked} claimed={claimed} close={() => setModal('')} />
      ) : (
        <section className="controls">
          <Back onClick={() => (location.hash = sent ? 'sent' : 'payouts')}>Payouts</Back>
          <h1 aria-live="polite">{status()}</h1>
          {sent ? (
            <>
              <p>{senderSummary()}</p>
              {vesting ? (
                <Schedule payout={payout} />
              ) : (
                <div className="payout-progress" aria-label="Claim status">
                  {allocations.map((a) => (
                    <span
                      key={a.person.address}
                      className={'status-' + a.state}
                      style={{ flexGrow: Number(a.amount) / Number(original) }}
                      title={a.person.address + ' · ' + stateName(a.state, expired)}
                    />
                  ))}
                </div>
              )}
              {allocations.map((a) => (
                <div key={a.person.address} className="summary">
                  <PersonRow person={a.person}>
                    <span className={'trailing state-' + a.state}>
                      {units(a.amount)}
                      <small>
                        {vesting
                          ? shares(a.claimed ?? 0n) +
                            ' claimed · ' +
                            shares(available(payout, a, view.now)) +
                            ' available'
                          : stateName(a.state, expired)}
                      </small>
                    </span>
                  </PersonRow>
                </div>
              ))}
              {!!remainder && !expired && <PayoutLink payout={payout} />}
              {!!payout.parentId && view.payouts.some((p) => p.id === payout.parentId) && (
                <a className="text split-action" href={link(payout.parentId, session.setup.session)}>
                  From payout #{payout.parentId} <CaretRight />
                </a>
              )}
              {expired && !!remainder && (
                <button className="primary" disabled={!!busy} onClick={() => setModal('return')}>
                  Reclaim {units(remainder)}
                </button>
              )}
              {!remainder && (
                <a className="primary" href={'#repeat/' + id + '/' + session.setup.session}>
                  Pay again
                </a>
              )}
            </>
          ) : mine ? (
            <>
              <p>
                {vesting ? (
                  <>
                    From {short(sender.address)} · {units(mine.amount)} total
                  </>
                ) : settled ? (
                  <>
                    {units(amount)} from {short(sender.address)}.
                  </>
                ) : ready ? (
                  <>
                    {units(amount)} reserved for you until {dateTime(deadline)}.
                  </>
                ) : (
                  'The claim deadline was ' + dateTime(deadline) + '.'
                )}
              </p>
              {vesting && (
                <>
                  <dl className="vesting-balances">
                    <div>
                      <dt>Available now</dt>
                      <dd>{units(unlocked)}</dd>
                    </div>
                    <div>
                      <dt>Still locked</dt>
                      <dd>{units(locked)}</dd>
                    </div>
                    <div>
                      <dt>Claimed</dt>
                      <dd>{units(mine.claimed ?? 0n)}</dd>
                    </div>
                  </dl>
                  <Schedule payout={payout} />
                </>
              )}
              {ready && (
                <button
                  className="mobile-assets text"
                  onClick={() => document.querySelector('.composition')?.scrollIntoView({ block: 'center' })}
                >
                  {basket.assets.map((a) => a.symbol).join(', ')}
                  <CaretRight />
                </button>
              )}
              {note && (
                <blockquote>
                  {note}
                  <footer>From {short(sender.address)}</footer>
                </blockquote>
              )}
              {ready && (
                <>
                  <button className="primary" disabled={!!busy} onClick={() => review('keep')}>
                    <Stack />
                    {inner ? 'Keep ' + units(amount) : 'Keep shares'}
                  </button>
                  <button
                    className="secondary"
                    disabled={!!busy || !allowOpen}
                    onClick={() => review('open', quote?.values)}
                  >
                    <ArrowsLeftRight />
                    {inner
                      ? usdAmount && innerAmount
                        ? 'Get ' +
                          formatUnits(usdAmount, 6) +
                          ' USDC + ' +
                          shares(innerAmount) +
                          ' ' +
                          inner.symbol
                        : 'Get USDC + ' + inner.symbol
                      : 'Redeem for tokens'}
                    {!quote && <span className="checking">Checking amounts…</span>}
                  </button>
                  {inner && (
                    <>
                      <button
                        className="secondary"
                        disabled={!!busy || !allowOpen || !full}
                        onClick={() => review('full', full)}
                      >
                        <span>
                          Unpack all tokens<small>{unpackedAssets.map((a) => a.symbol).join(' · ')}</small>
                        </span>
                      </button>
                      {nested && !full && (
                        <small>To unpack everything, every token needs a positive quote.</small>
                      )}
                    </>
                  )}
                  <button className="text split-action" disabled={!!busy} onClick={() => setModal('split')}>
                    Split with your team <CaretRight />
                  </button>
                  {quote && !allowOpen && (
                    <p className="error">
                      You can still keep your shares. To redeem them, you need a quote above zero for every
                      token.
                    </p>
                  )}
                </>
              )}
              {settled && !history && !readError && <Loading>Loading what you received…</Loading>}
              {result && (
                <div className="received">
                  {vesting && result.transfers.length > 0 && <small>Last claim</small>}
                  {!delivered &&
                    result.transfers
                      .filter((t) => isAddressEqual(t.to, me.address))
                      .map((t) => (
                        <div className="summary" key={t.asset}>
                          <Check />
                          <span className="grow">{t.symbol}</span>
                          <b>+{t.amount}</b>
                        </div>
                      ))}
                  {actions?.map((e) =>
                    e.childId ? (
                      <a key={e.hash} className="text" href={link(e.childId, session.setup.session)}>
                        Team payout #{e.childId} <CaretRight />
                      </a>
                    ) : null,
                  )}
                  {actions?.some((e) => e.event === 'Claimed') && (
                    <a className="text" href={'#wallet/' + walletRoute}>
                      Go to wallet <CaretRight />
                    </a>
                  )}
                </div>
              )}
            </>
          ) : (
            <p>Switch to the wallet the sender chose for this payout.</p>
          )}
          <div className="tools">
            <button className="text" onClick={() => setModal('receipt')}>
              <Receipt />
              View receipts
            </button>
            <a className="text" href={'#receipt/' + id}>Public receipt <CaretRight /></a>
          </div>
        </section>
      )}
      <Breakdown
        basket={delivered && mine?.state === 4 ? { ...basket, assets: unpackedAssets } : basket}
        amount={amount}
        delivered={delivered}
        title={
          delivered
            ? 'Redeemed'
            : settled || reclaimed || !remainder
              ? 'Original amount'
              : mine
                ? vesting
                  ? ready
                    ? 'Available now'
                    : 'Still locked'
                  : 'Your share'
                : sent
                  ? 'Unclaimed shares'
                  : 'Payout amount'
        }
        quote={quote}
        after={
          inner && (
            <>
              {!delivered && innerAmount > 0n && (
                <details className="unpack-preview" open>
                  <summary>Inside {inner.symbol}</summary>
                  <Breakdown inline basket={inner} amount={innerAmount} quote={nested} />
                </details>
              )}
              <details>
                <summary>TUCK basket address</summary>
                <div className="address-line">
                  <code>{basket.address}</code>
                  <CopyText label="Copy basket address" value={basket.address} compact />
                </div>
              </details>
            </>
          )
        }
      >
        <small>
          {delivered
            ? 'Tokens you received'
            : settled || reclaimed || !remainder
              ? 'Estimated token amounts today'
              : 'Estimated tokens if redeemed'}
        </small>
      </Breakdown>
      {modal && modal !== 'split' && (
        <Modal
          close={() => {
            if (!busy) setModal('')
          }}
          title={
            modal === 'receipt'
              ? 'Payout #' + id
              : modal === 'return'
                ? 'Reclaim shares?'
                : modal === 'keep'
                  ? 'Keep shares?'
                  : modal === 'full'
                    ? 'Unpack all tokens?'
                    : inner
                      ? 'Get USDC + ' + inner.symbol + '?'
                      : 'Redeem for tokens?'
          }
        >
          {modal === 'receipt' ? (
            <>
              <p>Escrow contract on {session.setup.mode === 'fork' ? 'the local fork' : 'Elysium'}</p>
              <div className="address-line">
                <code>{session.setup.contract}</code>
                <CopyText compact label="Copy escrow address" value={session.setup.contract} />
              </div>
              {readError ? (
                <p className="error">Tuck couldn’t load the receipts. Refresh the page to try again.</p>
              ) : (
                <ReceiptList payout={payout} history={history} />
              )}
            </>
          ) : modal === 'return' ? (
            <>
              <p>
                You’ll get {units(remainder)} back in your wallet. Recipients keep everything
                they’ve claimed.
                {session.setup.mode === 'settlement' && ' You pay the network fee (gas) in HYPE.'}
              </p>
              <button className="primary" disabled={!!busy || offline || !remainder} onClick={reclaim}>
                {busy || 'Reclaim shares'}
              </button>
            </>
          ) : (
            <>
              <p>
                {modal === 'keep'
                  ? 'You’ll receive ' +
                    units(reviewed.amount) +
                    ' in your wallet. You can redeem your shares for tokens later.'
                  : 'Redeem ' +
                    units(reviewed.amount) +
                    ' now. You’ll receive at least the amounts shown below. If any amount is too low, the claim fails.'}
                {' The network fee comes from the HYPE in your wallet.'}
              </p>
              {modal !== 'keep' &&
                reviewAssets.map((t, i) => (
                  <div className="summary between" key={t.address}>
                    <span>{t.symbol}</span>
                    <b>{formatUnits(minimums[i], t.decimals)}</b>
                  </div>
                ))}
              {changed && (
                <p className="error">
                  Your available shares changed. Close this window and review the new amounts.
                </p>
              )}
              <button
                className="primary"
                disabled={!!busy || offline || !ready || changed}
                onClick={claim}
              >
                {busy || 'Confirm claim'}
              </button>
            </>
          )}
        </Modal>
      )}
    </main>
  )
}
