import { montraFactory } from './montra'
import { useState, useEffect, useMemo, useRef } from 'react'
import {
  available,
  connect,
  liveBaskets,
  montraZap,
  network,
  browserWallets,
  link,
  pinned,
  release,
  short,
  shares,
  sum,
  visit,
  type BrowserWallet,
  type Payout,
  type Setup,
  type Session,
  type Update,
  type View,
} from './chain'
import { Logo, Portrait, basketIcon } from './Art'
import { Context, Montra, Shell, useTuck, Modal, Loading, Spinner, explorer, type Action, stateName, dateShort, CopyText } from './ui'
import { ArrowClockwise, Check, CaretDown, CaretRight, Flask, ListBullets, X, ArrowUpRight, Info } from './icons'
import Detail from './Detail'
import Send, { carryDraft } from './Send'
import Home from './Home'
import ReceiptPage from './Receipt'
import TryPayout from './TryPayout'
import { worth } from './load-receipt'
import { Wallet as WalletIcon } from './icons'
import './style.css'
import './home.css'
import Wallet from './Wallet'
import './finish.css'

let latest: Payout[] | undefined
function RecentPayouts() {
  const { session, connect, connecting } = useTuck()
  const [list, setList] = useState(latest)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let stale = false
    setFailed(false)
    session.recent().then((next) => { latest = next; if (!stale) setList(next) },
      () => { if (!stale) setFailed(true) })
    return () => { stale = true }
  }, [session, attempt])
  return (
    <main className="page payouts">
      <div className="between recent-head">
        <h1>Payouts</h1>
        <button className="text" disabled={connecting} onClick={() => connect!()}>
          {connecting ? 'Connecting…' : 'Connect to see yours'}
        </button>
      </div>
      <h2>Latest on Tuck</h2>
      {!list ? failed
        ? <p role="alert">Tuck couldn’t load the payouts. <button className="text" onClick={() => setAttempt(attempt + 1)}>Try again <ArrowClockwise /></button></p>
        : <Loading>Loading payouts…</Loading> : !list.length ? <p>No payouts yet.</p> : list.map((p) => (
        <a key={p.id} href={link(p.id, session.setup.session)} className="payment">
          <img src={basketIcon(p.basket)} alt="" />
          <span className="grow">
            {short(p.sender.address)} paid {p.allocations.length} {p.allocations.length === 1 ? 'person' : 'people'}
            <small>{p.allocations.filter((a) => a.state !== 0 && a.state !== 3).length} of {p.allocations.length} claimed</small>
          </span>
          <span className="trailing">
            {worth(p, sum(p.allocations)).map((t) => t.amount + ' ' + t.symbol).join(' + ')}
            <small>{dateShort(p.start)}</small>
          </span>
          <CaretRight />
        </a>
      ))}
    </main>
  )
}

function Payouts({ sent }: { sent: boolean }) {
  const { me, view, session } = useTuck()
  const payouts = view.payouts.filter((l) =>
    sent ? l.sender === me : l.allocations.some((a) => a.person === me),
  )
  return (
    <main className="page payouts">
      <h1>Payouts</h1>
      <div className="tabs">
        <a href="#payouts" aria-current={!sent ? 'page' : undefined}>
          Received
        </a>
        <a href="#sent" aria-current={sent ? 'page' : undefined}>
          Sent
        </a>
      </div>
      {view.loading ? <Loading>{sent ? 'Checking for payouts you sent…' : 'Checking for payouts to claim…'}</Loading> : payouts.length === 0 ? (
        <div className="empty">
          <ListBullets />
          <h2>{sent ? 'You haven’t sent a payout yet' : 'No payouts yet'}</h2>
          <p>
            {sent
              ? 'Once you fund a payout, you can see who’s claimed their shares here.'
              : 'When someone sends a payout to ' + me.name + ', you’ll see it here.'}
          </p>
          <a className="text" href="#send">
            New payout
            <CaretRight />
          </a>
        </div>
      ) : (
        payouts.map((l) => {
          const mine = l.allocations.find((a) => a.person === me)
          const claimed = l.allocations.filter((a) => a.state !== 0 && a.state !== 3).length
          const expired = !l.periods && l.deadline <= view.now
          const state = sent
            ? l.allocations.some((a) => a.state === 3)
              ? 'Returned'
              : expired && claimed < l.allocations.length
                ? 'Expired'
                : claimed + ' of ' + l.allocations.length + ' claimed'
            : !mine?.state && !expired
              ? available(l, mine!, view.now) ? 'Ready to claim' : 'Vesting'
              : l.periods ? 'Fully claimed' : stateName(mine!.state, expired)
          return (
            <a key={l.id} href={link(l.id, session.setup.session)} className="payment">
              <img src={basketIcon(l.basket)} alt="" />
              <span className="grow">
                {sent ? 'To ' + l.allocations.map((a) => a.person.name).join(', ') : 'From ' + l.sender.name}
                <small>{state}</small>
              </span>
              <span className="trailing">
                {shares(mine?.amount ?? sum(l.allocations))} {l.basket.symbol}
                <small>
                  {l.periods ? l.periods + ' installments' : (expired ? 'Ended ' : 'Claim by ') + dateShort(l.deadline)}
                </small>
              </span>
              <CaretRight />
            </a>
          )
        })
      )}
    </main>
  )
}

// setup is missing when this build has no payout contract.
function About({ setup }: { setup?: Setup }) {
  return (
    <main className="workspace about">
      <section className="controls">
        <h1>How Tuck works</h1>
        <h2>Pay everyone at once</h2>
        <p>
          Choose the USDC and basket amounts in each share, then how many shares each person gets. A basket
          is one token that holds several others. Tuck buys everything with HYPE and pays the whole team in
          one transaction. You get any unused HYPE back.
        </p>
        <h2>Each person chooses</h2>
        <p>
          They can keep their shares, take the USDC and basket, unpack every token, or split unlocked shares
          with their own teammates. Token amounts can change before they claim.
        </p>
        <h2>Claim fees are covered</h2>
        <p>
          Claiming costs a small network fee in HYPE. Tuck sends each person enough to claim, so they can
          start with an empty wallet. They keep what’s left over. You can turn this off.
        </p>
        <h2>All at once or monthly</h2>
        <p>
          You can take back unclaimed shares after the deadline of a one-time payout. Monthly installments
          unlock every 30 days. They never expire and you can’t cancel them.
        </p>
        <h2>What’s public</h2>
        <p>
          Anyone can see the addresses, amounts and payout note on the network. When you create a package,
          Montra permanently locks an extra 0.001 share of it.
        </p>
        <a className="primary" href={setup ? '#send' : '#try'}>
          {setup ? 'Send a payout' : 'Try a payout'}
        </a>
      </section>
      <section className="surface info-panel">
        <div className="assets">
          {!setup ? (
            <>
              <h3>Elysium</h3>
              <p>The amounts in the demo come from Montra’s baskets on Elysium, checked live.</p>
            </>
          ) : setup.mode === 'fork' ? (
            <>
              <h3>
                <Flask />
                Local fork
              </h3>
              <p>
                This is a test copy of Elysium at block {setup.block.toLocaleString('en-US')}.
                Your wallet signs on the local network (chain 31337). No real funds move.{' '}
                {setup.persistent
                  ? 'Your payouts and links still work after a restart.'
                  : 'Restarting clears your test payouts.'}
              </p>
            </>
          ) : (
            <>
              <h3>Elysium</h3>
              <p>
                Payments on Elysium (chain {setup.chainId}) use real funds. Network fees are paid in HYPE.
                Check the contract addresses before you sign.
              </p>
            </>
          )}
          <details>
            <summary>Contract addresses</summary>
            {[
              ...(setup ? [['Tuck escrow', setup.contract]] : []),
              ['Montra factory', montraFactory],
              ['Montra CompositeZapV3', montraZap],
              ...liveBaskets.map((b) => [b.name, b.address]),
            ].map(([name, address]) => (
              <div key={name}>
                <b>{name}</b>
                <div className="address-line">
                  <code>{address}</code>
                  <CopyText compact label={'Copy ' + name + ' address'} value={address} />
                </div>
              </div>
            ))}
          </details>
        </div>
      </section>
    </main>
  )
}
function useRoute() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const change = () => {
      setHash(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  return hash.slice(1).split('/')
}
type Tx = Action & Omit<Update, 'step'> & { step: 0 | 1 | 2 | 3; error?: string }
function Progress({ tx, fork, close }: { tx: Tx; fork: boolean; close: () => void }) {
  const finished = tx.step === 3
  const steps = ['Check the details', 'Approve it in your wallet', 'Confirm on ' + (fork ? 'the local fork' : 'Elysium')]
  return (
    <Modal title={tx.error ? 'Not completed' : finished ? tx.done : tx.title} close={close}>
      {tx.detail && !tx.error && <p>{tx.detail}</p>}
      <ol className="tx-steps" aria-live="polite">
        {steps.map((label, i) => (
          <li key={label} aria-current={i === tx.step ? 'step' : undefined}>
            <span>{i < tx.step ? <Check weight="bold" /> : i > tx.step ? null : tx.error ? <X weight="bold" /> : <Spinner />}</span>
            {label}
          </li>
        ))}
      </ol>
      {tx.error ? <p className="error" role="alert">{tx.error}</p> : finished && <p role="status">{tx.result}</p>}
      {tx.hash && !fork && (
        <a className="text" href={explorer + 'tx/' + tx.hash} target="_blank" rel="noreferrer">View transaction <ArrowUpRight /></a>
      )}
      {(finished || tx.error) && <button className="primary" onClick={close}>{tx.error ? 'Close' : 'Done'}</button>}
    </Modal>
  )
}
function Workspace({
  session,
  start,
  route,
  connect,
  connecting,
  stage,
  asked,
  issue,
  dismiss,
  disconnect,
  changed,
}: {
  session: Session
  start: View
  route: string[]
  connect?: (review?: boolean) => void
  connecting: boolean
  stage: string
  // True when someone just connected, false when Tuck restored their wallet.
  asked: boolean
  issue: string
  dismiss: () => void
  disconnect: () => void
  changed: (switched: boolean) => void
}) {
  const [page, id, sid, amount, origin] = route
  const [wallet, setWallet] = useState(false)
  const me = session.me
  useEffect(() => {
    if (session.guest)
      session.verify().catch((e) => {
        if (e instanceof Error && e.name === 'WalletConnection') setError('Tuck couldn’t verify its payout contract. Don’t send a payout until this clears.')
      })
    return session.watch(changed)
  }, [session])
  const [data, setData] = useState(start)
  const fork = session.setup.mode === 'fork'
  const [forkTime, setForkTime] = useState(start.now)
  const now = fork ? Math.max(data.now, forkTime) : data.now
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const lock = useRef(false)
  const view = { ...data, now }
  const [tx, setTx] = useState<Tx>()
  const [hidden, setHidden] = useState(false)
  const claimable = view.payouts.filter(
    (l) => l.allocations.some((a) => a.person === me && available(l, a, now) > 0n),
  )
  const pending = claimable.length
  const payout = view.payouts.find((l) => String(l.id) === id && sid === session.setup.session)
  const payouts = ['payouts', 'sent'].includes(page)
  const repeat = page === 'repeat' && payout?.sender === me ? payout : undefined

  const send = page === 'send' || !!repeat
  const reward = id === 'TUCK' && ['send', 'wallet'].includes(page)
  const held = reward ? view.payouts.find((p) => p.basket.inner &&
    p.basket.address.toLowerCase() === sid?.toLowerCase())?.basket : undefined
  useEffect(() => {
    document.title =
      'Tuck · ' +
      (page === 'wallet'
        ? 'Wallet'
        : send
          ? 'New payout'
          : payouts
            ? 'Payouts'
            : page === 'about'
              ? 'How it works'
              : 'Payout')
    setWallet(false)
    setError('')
    setNews(undefined)
  }, [page])
  // Say what the search for payouts found, unless the page already shows it.
  const [news, setNews] = useState<number>()
  const searching = !session.guest && !!data.loading
  const showsPayouts = payouts || page === 'payout'
  const searched = useRef(searching)
  useEffect(() => {
    if (searching || !searched.current) return
    searched.current = false
    if (showsPayouts || (!pending && !asked)) return
    setNews(pending)
    if (!pending) {
      const timer = setTimeout(() => setNews(undefined), 5000)
      return () => clearTimeout(timer)
    }
  }, [searching])
  useEffect(() => {
    let active = true
    let reading = false
    // A restored or time-shifted fork can differ from the browser clock.
    // Quote expiry and claims use the timestamp Anvil will actually mine.
    async function update() {
      if (reading || lock.current || document.hidden) return
      reading = true
      try {
        const block = data.loading || data.partial ? undefined : await session.latest()
        if (!active || lock.current) return
        if (block !== data.block) {
          const latest = await session.snapshot()
          if (active && !lock.current) setData(latest)
        } else if (fork) {
          const next = await session.pendingTime()
          if (active && !lock.current) setForkTime(next)
        }
        if (active) setOffline(false)
      } catch {
        if (active) setOffline(true)
      } finally {
        reading = false
      }
    }
    if (fork || !data.block || data.loading || data.partial) void update()
    const t = setInterval(update, 2800)
    window.addEventListener('focus', update)
    return () => {
      active = false
      clearInterval(t)
      window.removeEventListener('focus', update)
    }
  }, [data, session, fork])
  async function transact(
    action: Action,
    fn: (progress: (text: string) => void) => Promise<number | void>,
  ) {
    if (lock.current || offline) return
    setError('')
    lock.current = true
    setBusy(action.title)
    setNews(undefined)
    setHidden(false)
    let at: Tx = { ...action, step: 0 }
    const show = (update: Partial<Tx>) => setTx(at = { ...at, ...update })
    show({})
    session.track(show)
    let confirmed = false
    let fundedId: number | void = undefined
    try {
      fundedId = await fn((detail) => show({ detail }))
      confirmed = true
      show({ step: 3, detail: '' })
      setData(await session.snapshot())
    } catch (e) {
      const declined = e instanceof Error && /denied|rejected|cancelled/i.test(e.message)
      if (!confirmed) {
        show({ error: e instanceof Error && e.name === 'WalletConnection' ? e.message
          : declined && at.step === 1 ? at.hash
            ? 'You declined this request. Open Wallet to check any approvals you already gave.'
            : 'You declined the request, so nothing was sent.'
          : !at.step && !at.hash ? 'Tuck’s check failed, so nothing was sent. Close this window and try again.'
          : 'We couldn’t confirm the transaction. Check the payout and your wallet before you try again.' })
        setHidden(false)
      }
      try {
        setData(await session.snapshot())
      } catch {
        setOffline(true)
      }
    } finally {
      // Keep the confirmed route even if refreshing balances failed. It also
      // lets a reload recover the payout without reopening a funding form.
      if (fundedId) location.hash = 'payout/' + fundedId + '/' + session.setup.session
      lock.current = false
      setBusy('')
    }
  }
  return (
    <Context.Provider value={{ session, me, view, busy, offline, transact, connect, connecting }}>
      <header className="header" inert={!!busy}>
        <div className="navframe">
          <a className="home" href="#home" aria-label="Tuck home">
            <Logo />
          </a>
          <nav>
            <a href="#send" aria-current={send ? 'page' : undefined}>
              <ArrowUpRight />
              Send
            </a>
            <a href="#payouts" aria-current={payouts || page === 'payout' ? 'page' : undefined}>
              <ListBullets />
              Payouts{pending > 0 && <sup>{pending}</sup>}
            </a>
            <a href="#wallet" aria-current={page === 'wallet' ? 'page' : undefined}>
              <WalletIcon />
              Wallet
            </a>
            <a href="#about" aria-current={page === 'about' ? 'page' : undefined}>
              <Info />
              How it works
            </a>
          </nav>
          <a href="#about" className="local">
            {fork && <Flask />}
            {fork ? 'Local fork' : 'Elysium'}
          </a>
          {connect ? <button className="user" disabled={connecting} onClick={() => connect()}>{connecting ? 'Connecting…' : 'Connect wallet'}</button> : <button
            className="user"
            disabled={!!busy}
            onClick={() => setWallet(true)}
            aria-label={'Wallet details, ' + me.name}
          >
            <Portrait p={me} />
            {me.name}
            <CaretDown />
          </button>}
        </div>
      </header>
      {issue && (
        <div className="notice" role="alert">
          {issue}
          <button className="icon" aria-label="Dismiss" onClick={dismiss}>
            <X />
          </button>
        </div>
      )}
      {(error || offline) && (
        <div className="notice" role="alert">
          {offline ? 'Tuck lost its connection to Elysium and is trying again. Balances may be out of date.' : error}
          {!offline && (
            <button className="icon" aria-label="Dismiss" onClick={() => setError('')}>
              <X />
            </button>
          )}
        </div>
      )}
      <div className="activity" role="status">
        {connecting ? <><Spinner />{stage}</>
          : busy && hidden ? <><Spinner />{tx?.step === 3 ? 'Updating your balances…' : busy + '…'}
            {tx?.step !== 3 && <button onClick={() => setHidden(false)}>Show</button>}</>
          : searching && !showsPayouts ? <><Spinner />Checking for payouts to claim…</>
          : news !== undefined && <>
            {news ? 'You have ' + news + (news === 1 ? ' payout' : ' payouts') + ' to claim' : 'No payouts to claim right now'}
            {news > 0 && <a href={news === 1 && claimable[0] ? link(claimable[0].id, session.setup.session) : '#payouts'}>View</a>}
            <button className="icon" aria-label="Dismiss" onClick={() => setNews(undefined)}><X /></button>
          </>}
      </div>
      {tx && !hidden && <Progress tx={tx} fork={fork} close={() => busy ? setHidden(true) : setTx(undefined)} />}
      {session.guest && (reward || page === 'repeat') ? (
        <main className="page"><h1>Connect your wallet</h1>
          <p>This page uses the shares and payouts in your wallet.</p>
          <button className="primary" disabled={connecting} onClick={() => connect!()}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
        </main>
      ) : view.loading && (reward || page === 'repeat') ? (
        <main className="page"><Loading>Loading your payouts…</Loading></main>
      ) : reward && !held ? (
        <main className="page"><h1>Reward unavailable</h1>
          <p>This wallet has no matching Tuck payout. Check the package address.</p>
          <a href="#payouts" className="text">View payouts</a>
        </main>
      ) : page === 'wallet' ? (
        <Wallet
          held={held}
          key={me.address + '-' + location.hash}
          symbol={id}
          mintAmount={sid === 'mint' ? amount : undefined}
          origin={origin}
        />
      ) : send ? (
        <Send
          held={held}
          key={me.address + '-' + repeat?.id + '-' + route.slice(1).join('/')}
          route={repeat ? [] : route.slice(1)}
          previous={repeat}
          onConnect={connect && (() => connect(true))}
        />
      ) : payouts && session.guest ? (
        <RecentPayouts />
      ) : payouts ? (
        <Payouts sent={page === 'sent'} />
      ) : page === 'about' ? (
        <About setup={session.setup} />
      ) : page === 'payout' && !payout && offline ? (
        <main className="page"><h1>Waiting for payout #{id}</h1><p>Check your wallet history before sending again.</p></main>
      ) : page === 'payout' && payout ? (
        <Detail key={payout.id + '-' + me.address} payout={payout} />
      ) : page === 'payout' ? (
        <ReceiptPage inside setup={session.setup} id={id || '0'} session={sid} connect={connect} connecting={connecting}
          note={searching ? <Loading>Checking if this payout is yours…</Loading>
            : !session.guest && <p>{me.name} isn’t on this payout. If the sender paid another wallet, switch to it.</p>} />
      ) : (
        <main className="page">
          <h1>Payout unavailable</h1>
          <p>Check the link and make sure you connected the wallet for this payout.</p>
          <a className="text" href="#payouts">
            Go to payouts
          </a>
        </main>
      )}
      {wallet && (
        <Modal title="Connected wallet" close={() => setWallet(false)}>
          <div className="address-line">
            <code>{me.address}</code>
            <CopyText compact label="Copy address" value={me.address} />
          </div>
          <p>
            {session.setup.mode === 'fork'
              ? 'Local fork of Elysium at block ' + session.setup.block.toLocaleString('en-US')
              : 'Elysium, chain ' + session.setup.chainId}
            .
          </p>
          <button className="primary" onClick={disconnect}>
            Disconnect
          </button>
        </Modal>
      )}
    </Context.Provider>
  )
}

export default function App() {
  const route = useRoute()
  const [page, id] = route
  const [config, setConfig] = useState<Awaited<ReturnType<typeof network>> | undefined>(pinned)
  const [failure, setFailure] = useState(false)
  useEffect(() => {
    if (!config) network().then(setConfig, () => setFailure(true))
  }, [])
  const setup = config?.mode === 'live' ? undefined : config
  const guest = useMemo(() => setup && visit(setup), [setup])
  const [boot, setBoot] = useState<{ session: Session; start: View; asked: boolean }>()
  const [connecting, setConnecting] = useState(false)
  const [stage, setStage] = useState('')
  const [issue, setIssue] = useState('')
  // The payout form asked for the wallet, so go on to its review.
  const [choosing, setChoosing] = useState<{ review: boolean }>()
  useEffect(() => setIssue(''), [route.join('/')])
  async function attach(wallet: BrowserWallet, { ask = true, review = false } = {}) {
    if (!setup || !guest) return
    setChoosing(undefined)
    setIssue('')
    setConnecting(true)
    setStage('Reconnecting your wallet…')
    try {
      const session = await connect(setup, wallet, ask, setStage)
      const start = await session.start()
      carryDraft(guest.session, session, { restored: !ask, reviewAt: review ? start.now : 0 })
      remember(wallet.id)
      settle()
      setBoot({ session, start, asked: ask })
      if (review) window.scrollTo(0, 0)
    } catch (e) {
      const name = e instanceof Error ? e.name : ''
      if (!name.startsWith('Wallet')) console.error(e)
      if (ask && name !== 'WalletCancelled')
        setIssue(name === 'WalletConnection' ? (e as Error).message
          : 'We couldn’t connect your wallet. Check your connection and try again.')
    } finally {
      setConnecting(false)
    }
  }
  function choose(review = false) {
    const wallets = browserWallets()
    if (wallets.length > 1) return setChoosing({ review })
    if (wallets[0]) return void attach(wallets[0], { review })
    setIssue('Tuck couldn’t find a wallet. Install a wallet extension, or open this page in your wallet’s browser.')
  }
  function leave() {
    if (!boot || !guest) return
    carryDraft(boot.session, guest.session)
    remember('')
    settle()
    setBoot(undefined)
  }
  // Return to the wallet used last time. This never opens a wallet window.
  useEffect(() => {
    const id = setup && remembered()
    if (!id) return
    const timer = setTimeout(() => {
      const wallet = browserWallets().find((w) => w.id === id)
      if (wallet) void attach(wallet, { ask: false })
    }, 150)
    return () => clearTimeout(timer)
  }, [setup])

  if (page === 'try') return <TryPayout key={route.join('/')} route={route} />
  if (!page || page === 'home') return <Home />
  if (config && page === 'receipt') return <ReceiptPage setup={setup} id={id} />
  if (config && !setup) {
    if (page === 'wallet') return <Home key="wallet" initialOverlay="balances" />
    if (page === 'about') return <Shell><About /></Shell>
    const [title, text] = unopened[page] ?? ['Page not found', 'Check the link, or try a payout with live amounts.']
    return (
      <main className="boot">
        <Logo />
        <h1>{title}</h1>
        <p>{text} You don’t need a wallet.</p>
        <a href="#try" className="primary">Try a payout</a>
        <a href="#home" className="text">Back to Tuck</a>
      </main>
    )
  }
  if (!guest)
    return (
      <main className="boot">
        <Logo />
        {failure ? (
          <>
            <p>We couldn’t reach the network. Check your connection and reload.</p>
            <a className="text" href="#home">
              Back to Tuck
            </a>
          </>
        ) : (
          <Loading>Checking network…</Loading>
        )}
      </main>
    )
  const { session, start } = boot ?? { session: guest.session, start: guest.last() }
  return (
    <>
      <Workspace
        key={session.me.address}
        session={session}
        start={start}
        route={route}
        connect={boot ? undefined : choose}
        connecting={connecting}
        stage={stage}
        asked={!!boot?.asked}
        issue={issue}
        dismiss={() => setIssue('')}
        disconnect={() => {
          void release(session.wallet)
          leave()
        }}
        changed={(switched) => {
          const { wallet } = session
          leave()
          if (switched) void attach(wallet, { ask: false })
        }}
      />
      {choosing && (
        <Modal title="Connect a wallet" close={() => setChoosing(undefined)}>
          <div className="wallet-choices">
            {browserWallets().map((w) => (
              <button className="choice" key={w.id} onClick={() => attach(w, choosing)}>
                {w.icon ? <img src={w.icon} alt="" /> : <WalletIcon />}
                <span className="grow">{w.name}</span>
                <CaretRight />
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}

// What to say in builds that can't pay yet.
const unopened: Record<string, [string, string]> = {
  send: ['Sending isn’t open yet', 'It opens when Tuck launches on Elysium. Until then, try a payout with live amounts.'],
  payouts: ['There are no payouts yet', 'Payouts you can claim will show here once Tuck launches on Elysium. Until then, try one with live amounts.'],
}
unopened.sent = unopened.payout = unopened.payouts

// Storage can be unavailable in wallet browsers. Then each visit starts disconnected.
function remembered() {
  try { return localStorage.getItem('tuck.wallet') } catch {}
}
function remember(id: string) {
  try { id ? localStorage.setItem('tuck.wallet', id) : localStorage.removeItem('tuck.wallet') } catch {}
}
// The same page redraws when a wallet connects or leaves, so skip its entrance motion.
const settle = () => document.body.classList.add('settled')
