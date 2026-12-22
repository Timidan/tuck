import { useEffect, useState, type ReactNode } from 'react'
import { dateTime, openReceipts, short, showcase, type Setup } from './chain'
import { loadReceipt, type Receipt } from './load-receipt'
import testRun from './test-receipt.json'
import { Loading, Shell, compact, explorer } from './ui'
import { ArrowClockwise, ArrowUpRight } from './icons'
import Coin from './Coin'
import './receipt.css'

const choices = ['Waiting to claim', 'Claimed', 'Claimed', 'Returned to the sender', 'Claimed', 'Claimed']
const seen = new Map<number, Receipt>()

function Amounts({ of }: { of: Receipt['total'] }) {
  return <span className="amounts">{of.map((t) => (
    <span key={t.symbol} title={t.amount + ' ' + t.symbol}><Coin symbol={t.symbol} />{compact(t.amount)} {t.symbol}</span>
  ))}</span>
}

function Summary({ receipt: r, connect, connecting, note }: { receipt: Receipt; connect?: () => void; connecting?: boolean; note?: ReactNode }) {
  const live = r.chainId === 99901
  const Transaction = ({ hash }: { hash: string }) => live
    ? <a className="text" href={explorer + 'tx/' + hash} target="_blank" rel="noreferrer">Transaction <ArrowUpRight /></a>
    : <code title={hash}>{short(hash)}</code>
  const claimed = r.people.filter((p) => p.claims.length).length
  const expired = !r.periods && r.now >= r.deadline
  return (
    <main className="public-receipt">
      <h1>{live ? 'Payout #' + r.id : 'Test payout'}</h1>
      {!live && <p className="test-run">Test run on a private copy of Elysium. These transactions aren’t on the public network.</p>}
      {connect && <button className="primary" disabled={connecting} onClick={() => connect()}>
        {connecting ? 'Connecting…' : !expired && r.people.some((p) => !p.state) ? 'Connect wallet to claim' : 'Connect wallet'}
      </button>}
      {note}
      <section className="receipt-payment">
        <h2><Amounts of={r.total} /></h2>
        <p>{short(r.sender)} paid {r.people.length} {r.people.length === 1 ? 'person' : 'people'} in one transaction
          {' '}on {dateTime(r.funded.time)}.{r.periods > 0 && ' It unlocks in ' + r.periods + ' monthly installments.'}</p>
        {r.funded.hash ? <Transaction hash={r.funded.hash} /> : <Loading>Loading transactions and claims…</Loading>}
      </section>
      <ol className="receipt-people" aria-label={claimed + ' of ' + r.people.length + ' claimed'}>
        {r.people.map((p) => (
          <li key={p.address} className={p.claims.length ? 'claimed' : ''}>
            <div>
              {live
                ? <a href={explorer + 'address/' + p.address} target="_blank" rel="noreferrer">{short(p.address)}</a>
                : <strong>{short(p.address)}</strong>}
              <Amounts of={p.share} />
            </div>
            <div>
              {p.claims.map((c) => (
                <div className="receipt-claim" key={c.hash}>
                  <b>{c.choice}</b>
                  <Amounts of={c.received} />
                  <small>{dateTime(c.time)}</small>
                  {!!c.childId && <a className="text" href={'#receipt/' + c.childId}>Payout #{c.childId}</a>}
                  <Transaction hash={c.hash} />
                </div>
              ))}
              {!p.claims.length && <b className="waiting">{expired && !p.state ? 'Not claimed in time' : choices[p.state]}</b>}
            </div>
          </li>
        ))}
      </ol>
      {(r.funded.spent || r.funded.fees) && (
        <dl className="receipt-costs">
          {r.funded.spent && <div><dt>HYPE spent on the payout</dt><dd title={r.funded.spent}>{compact(r.funded.spent)}</dd></div>}
          {r.funded.fees && <div><dt>HYPE sent to cover claim fees</dt><dd title={r.funded.fees.total}>{compact(r.funded.fees.total)}</dd></div>}
          {r.funded.returned && <div><dt>HYPE returned to the sender</dt><dd title={r.funded.returned}>{compact(r.funded.returned)}</dd></div>}
        </dl>
      )}
      {live && <a className="text" href={explorer + 'address/' + r.contract} target="_blank" rel="noreferrer">Tuck contract <ArrowUpRight /></a>}
    </main>
  )
}

// Reads the public network, so anyone can open it without a wallet.
export default function ReceiptPage({ setup, id, session, connect, connecting, inside, note }: {
  setup?: Setup; id?: string; session?: string; connect?: () => void; connecting?: boolean; inside?: boolean; note?: ReactNode
}) {
  // Inside the app the page already has a header.
  const Frame = inside ? Plain : Shell
  const number = id ? Number(id) : setup?.mode === 'settlement' ? showcase : null
  const wrong = !!id && (!/^[1-9][0-9]{0,8}$/.test(id) || (!!session && session !== setup?.session))
  const [receipt, setReceipt] = useState<Receipt | undefined>(number && !wrong ? seen.get(number) : undefined)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { document.title = 'Tuck · Payout receipt' }, [])
  useEffect(() => {
    setReceipt(number && !wrong ? seen.get(number) : undefined)
    setFailed(false)
    if (!setup || !number || wrong) return
    let stale = false
    const show = (r: Receipt) => { if (r.funded.hash || !seen.has(number)) seen.set(number, r); if (!stale) setReceipt((old) => r.funded.hash || !old?.funded.hash ? r : old) }
    loadReceipt(openReceipts(setup), setup.chainId, setup.contract, number, show)
      .then(show, () => { if (!stale) { setReceipt(undefined); setFailed(true) } })
    return () => { stale = true }
  }, [setup, number, wrong, attempt])
  if (!wrong && (!number || !setup)) return <Shell><Summary receipt={testRun as Receipt} /></Shell>
  return (
    <Frame>
      {receipt ? <Summary receipt={receipt} connect={connect} connecting={connecting} note={note} /> : (
        <main className="public-receipt">
          <h1>{wrong ? 'This payout link doesn’t work' : 'Payout #' + number}</h1>
          {wrong ? <p>Ask the sender for a new link, or <a href="#try">try a payout</a>.</p>
            : failed ? <>
              <p role="alert">Tuck couldn’t find this payout or reach the network.</p>
              <button className="text" onClick={() => setAttempt(attempt + 1)}>Try again <ArrowClockwise /></button>
              {connect && <button className="primary" disabled={connecting} onClick={() => connect()}>Connect wallet</button>}
            </> : <Loading>Loading the payout…</Loading>}
        </main>
      )}
    </Frame>
  )
}
function Plain({ children }: { children: ReactNode }) {
  return <div className="trial">{children}</div>
}
