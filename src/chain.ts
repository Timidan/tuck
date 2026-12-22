import {
  type Block,
  createWalletClient,
  custom,
  defineChain,
  encodeFunctionData,
  type Hex,
  pad,
  toHex,
  getAddress,
  type EIP1193Provider,
  type PublicClient,
  createPublicClient,
  isHash,
  isAddress,
  zeroAddress,
  keccak256,
  parseAbi,
  erc20Abi,
  parseEventLogs,
  formatUnits,
  http,
  parseUnits,
  isAddressEqual,
  type Address,
  type Hash,
} from 'viem'
import { foundry } from 'viem/chains'
import { escrowCodeHash, tuckAbi } from './contract'
import { liveBaskets, montraFactory, quoteAbi, readMontra } from './montra'

export { liveBaskets, quoteLive } from './montra'

type Deployment = {
  session: string
  deploymentHash: Hash
  codeHash: Hash
  contract: Address
  deploymentBlock: number
}
type Settlement = Deployment & { mode: 'settlement'; chainId: 99901 }
export type Setup =
  | Settlement
  | (Deployment & {
      mode: 'fork'
      chainId: 31337
      persistent: boolean
      block: number
      chainPort: number
    })
const elysium = defineChain({
  id: 99901,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.montramarkets.xyz'] } },
  blockExplorers: { default: { name: 'Elysium Explorer', url: 'https://elysium.kinetiq.xyz' } },
})
declare const __TUCK_DEPLOYMENT__: Settlement | null
declare const __TUCK_SHOWCASE__: number | null
// A payout the build confirmed on the public network. Null means only the test run can be shown.
export const showcase = __TUCK_SHOWCASE__
export const settlementEnabled = __TUCK_DEPLOYMENT__ !== null
// Known at build time, so a live page never waits for it.
export const pinned: Setup | undefined = __TUCK_DEPLOYMENT__ ?? undefined
// A published build made before launch. Never true for a live or fork build.
export const previewOnly = import.meta.env.PROD && !settlementEnabled
export const montraZap = '0x8D92c4691A737840C7555Fc00FbbB84df5190490'
const usdc: Token = { address: '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65', symbol: 'USDC', decimals: 6 }
export const isProtocolAddress = (address: Address) =>
  isAddressEqual(address, montraFactory) || isAddressEqual(address, montraZap) ||
  isAddressEqual(address, usdc.address) || isAddressEqual(address, '0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1') ||
  BigInt(address) <= 0xffffn || isPlaceholder(address) ||
  liveBaskets.some((b) => isAddressEqual(address, b.address) || b.assets.some((a) => isAddressEqual(address, a.address)))

export async function network(): Promise<Setup | { mode: 'live'; chainId: 99901 }> {
  // The public HTTP service cannot turn on live signing. Static builds pin
  // an independently verified deployment, or stay in planner mode.
  if (__TUCK_DEPLOYMENT__) return __TUCK_DEPLOYMENT__
  if (import.meta.env.PROD) return { mode: 'live', chainId: 99901 }
  const response = await fetch('/api/session', { cache: 'no-store', credentials: 'omit', redirect: 'error' })
  if (!response.ok) throw Error('Network metadata unavailable')
  const info = await response.json()
  if (info.mode === 'live' && info.chainId === 99901) return info
  if (
    info.mode !== 'fork' ||
    info.chainId !== 31337 ||
    !isAddress(info.contract) ||
    info.contract === zeroAddress ||
    !Number.isSafeInteger(info.chainPort) ||
    info.chainPort < 1 ||
    info.chainPort > 65535 ||
    !Number.isSafeInteger(info.block) ||
    info.block <= 0 ||
    info.deploymentBlock !== info.block + 1 ||
    !isHash(info.deploymentHash) ||
    info.codeHash !== escrowCodeHash ||
    info.session !== info.deploymentHash.slice(2, 26)
  )
    throw Error('Invalid fork metadata')
  return info
}
export type Token = { symbol: string; decimals: number; address: Address }
// claimFee is HYPE for each recipient, sent with the payout.
export type FundingOptions = { periods: number; recipe?: { usdc: bigint; inner: bigint }; claimFee?: bigint }
export type Basket = Token & {
  name: string; assets: Token[]; index: number
  inner?: Basket; recipe?: FundingOptions['recipe']
}
export function vestingStep(recipe?: FundingOptions['recipe']) {
  function gcd(a: bigint, b: bigint): bigint {
    return b ? gcd(b, a % b) : a
  }
  return recipe ? 10n ** 18n / gcd(gcd(10n ** 18n, recipe.usdc), recipe.inner) : 1n
}
export function available(p: Payout, a: Allocation, now: number) {
  if (a.state || (!p.periods && now >= p.deadline)) return 0n
  if (!p.periods) return a.amount
  const count = Math.max(0, Math.min(p.periods, Math.floor((now - p.start) / (30 * 86400))))
  const step = vestingStep(p.basket.recipe)
  return a.amount * BigInt(count) / BigInt(p.periods) / step * step - (a.claimed ?? 0n)
}
export type Person = { address: Address; name: string }
export type Allocation = { person: Person; amount: bigint; state: number; claimed?: bigint }
export type Payout = {
  id: number
  sender: Person
  basket: Basket
  deadline: number
  start: number
  periods: number
  parentId: number
  note: string
  allocations: Allocation[]
}
export type Approval = { token: Token; spender: Address; amount: bigint }
export type HypeQuote = {
  basket: Basket
  amount: bigint
  cost: bigint
  fees: bigint
  maximum: bigint
  expires: number
  limits: readonly bigint[]
  data: Hex
}
export type View = {
  payouts: Payout[]
  // Set until a newly connected wallet's payouts arrive.
  loading?: boolean
  // Set on the first list of payouts, until approvals and package balances arrive.
  partial?: boolean
  hype: bigint | undefined
  balances: bigint[]
  holdings: Partial<Record<Address, bigint>>
  incompleteApprovals: boolean
  approvals: Approval[]
  block: bigint
  now: number
}
const abi = [
  ...quoteAbi,
  ...parseAbi([
    'function redeem(uint256 shares,address to,uint256 skipMask,uint256[] minOut)',
    'function mint(uint256 shares,address to,uint256[] maxIn)',
  ]),
] as const
export const sum = (list: Allocation[]) => list.reduce((total, a) => total + a.amount, 0n)
export const short = (address: string) => address.length === 42 && isPlaceholder(address as Address)
  ? 'Person ' + (BigInt(address) - firstPlaceholder + 1n) : address.slice(0, 6) + '…' + address.slice(-4)
export const shares = (amount: bigint) => formatUnits(amount, 18)
export function toAmount(value: string) {
  return /^(?:[0-9]{1,16}(?:\.[0-9]{0,18})?|\.[0-9]{1,18})$/.test(value) ? parseUnits(value, 18) : 0n
}
export const dateTime = (t: number) =>
  new Date(t * 1000).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
export function link(id: number, session: string) {
  return location.origin + location.pathname + '#payout/' + id + '/' + session
}
function walletError(message: string): never {
  const error = new Error(message)
  error.name = 'WalletConnection'
  throw error
}

export function browserProvider() {
  return (window as Window & { ethereum?: EIP1193Provider }).ethereum
}
export type BrowserWallet = { id: string; name: string; icon?: string; provider: EIP1193Provider }
// Several wallet extensions can be installed, and only one of them owns window.ethereum (EIP-6963).
const announced = new Map<string, BrowserWallet>()
window.addEventListener('eip6963:announceProvider', (event) => {
  const { info, provider } = (event as CustomEvent).detail ?? {}
  if (typeof info?.rdns !== 'string' || typeof info.name !== 'string' || !provider?.request) return
  announced.set(info.rdns, { id: info.rdns, name: info.name.slice(0, 40), provider,
    icon: /^data:image\//.test(info.icon) ? info.icon : undefined })
})
window.dispatchEvent(new Event('eip6963:requestProvider'))
export function browserWallets(): BrowserWallet[] {
  const provider = browserProvider()
  return announced.size ? [...announced.values()] : provider ? [{ id: 'browser', name: 'Browser wallet', provider }] : []
}
const accountAccess = [{ eth_accounts: {} }]
type Ask = (request: { method: string; params?: unknown }) => Promise<unknown>
// Wallets such as Rabby offer their account list only to a site they aren't connected to.
export async function release({ provider }: BrowserWallet) {
  await (provider.request as Ask)({ method: 'wallet_revokePermissions', params: accountAccess }).catch(() => {})
}
const declined = (e: unknown) => (e as { code?: number })?.code === 4001
function cancelled(): never {
  const error = new Error('Cancelled')
  error.name = 'WalletCancelled'
  throw error
}

type Events = ReturnType<typeof parseEventLogs<typeof tuckAbi, true>>
// An incomplete log response must not turn a partial receipt into a full one.
function complete(payout: Payout, logs: Events) {
  let returned = 0n
  for (const row of payout.allocations) {
    const claimed = logs.reduce((total, e) =>
      (e.eventName === 'Claimed' || e.eventName === 'Redistributed') &&
        isAddressEqual(e.args.recipient, row.person.address) ? total + e.args.shares : total, 0n)
    if (claimed !== row.claimed) return false
    if (row.state === 3) returned += row.amount
  }
  return logs.some((e) => e.eventName === 'Funded') &&
    returned === (logs.find((e) => e.eventName === 'Reclaimed')?.args.shares ?? 0n)
}
function payoutArgs(basket: Basket, allocations: Allocation[], deadline: number, note: string, requestId: Hash) {
  return [
    basket.address,
    allocations.map((a) => a.person.address),
    allocations.map((a) => a.amount),
    BigInt(deadline),
    note,
    requestId,
  ] as const
}
function purchaseCall(args: ReturnType<typeof payoutArgs>, options: FundingOptions, limits: readonly bigint[], expires: number) {
  const [basket, recipients, amounts, deadline, note, request] = args
  return options.periods || options.recipe
    ? { functionName: 'fundPackage', args: [basket, recipients, amounts, deadline, note, request,
        options.periods, options.recipe?.usdc ?? 0n, options.recipe?.inner ?? 0n, limits, BigInt(expires), options.claimFee ?? 0n] } as const
    : { functionName: 'fundWithHype', args: [...args, limits, BigInt(expires), options.claimFee ?? 0n] } as const
}

// Unnamed rows and price checks use these addresses. They are never funded.
const firstPlaceholder = 0x7475636b00000000n
export function placeholder(i: number): Person {
  const address = getAddress(pad(toHex(firstPlaceholder + BigInt(i)), { size: 20 }))
  return { address, name: short(address) }
}
export const isPlaceholder = (address: Address) =>
  BigInt(address) >= firstPlaceholder && BigInt(address) < firstPlaceholder + 50n
// The most expensive claim unpacks a COMPUTE package, measured at 468,028 gas on a fork.
const claimGas = 470_000n
// Holds native HYPE and accepts refunds, so any RPC can price a payout with it as the sender.
const priceAccount = liveBaskets[0].assets[1].address

// Everything Tuck reads. It works with a wallet's provider or the public RPC.
// A package's contents never change, so each one is verified once.
const verified = new Map<string, Basket>()
function reader(client: PublicClient, setup: Setup, baskets: readonly Basket[], person: (address: Address) => Person) {
  const escrow = { address: setup.contract, abi: tuckAbi }
  const tag = setup.mode === 'fork' ? 'pending' as const : 'latest' as const
  const chain = setup.mode === 'fork' ? foundry : elysium
  const target = setup.mode === 'fork' ? 'the local fork at http://127.0.0.1:' + setup.chainPort : 'Elysium'
  async function verifyNetwork() {
    // Another network may not have this block, so check which network it is before any read error.
    const [id, details] = await Promise.all([client.getChainId(), Promise.allSettled([
      client.getBlock({ blockNumber: BigInt(setup.deploymentBlock) }),
      client.getCode({ address: setup.contract }),
    ])])
    if (id !== chain.id) return walletError('Select ' + target + ' (chain ' + chain.id + ').')
    const [found, bytes] = details
    if (found.status === 'rejected') throw found.reason
    if (bytes.status === 'rejected') throw bytes.reason
    const block = found.value, code = bytes.value
    if (
      block.hash !== setup.deploymentHash ||
      setup.codeHash !== escrowCodeHash ||
      !code ||
      keccak256(code) !== escrowCodeHash
    )
      return walletError('The payout contract doesn’t match the one Tuck expects. Check the network in your wallet.')
  }
  async function readBasket(address: Address, blockNumber?: bigint): Promise<Basket> {
    const key = setup.contract + getAddress(address)
    const known = baskets.find((b) => isAddressEqual(b.address, address)) ?? verified.get(key)
    if (known) return known
    const [[source, stable, qty], registered, parent, contents] = await Promise.all([
      client.readContract({ ...escrow, blockNumber, functionName: 'recipes', args: [address] }),
      client.readContract({ abi, address: montraFactory, blockNumber, functionName: 'isComposite', args: [address] }),
      client.readContract({ abi, address, blockNumber, functionName: 'factory' }),
      client.readContract({ abi, address, blockNumber, functionName: 'assets' }),
    ])
    const inner = baskets.find((b) => isAddressEqual(b.address, source))
    if (!inner || !stable || !qty || !registered || !isAddressEqual(parent, montraFactory))
      throw Error('Unrecognized reward package')
    const assets = BigInt(source) < BigInt(usdc.address) ? [inner, usdc] : [usdc, inner]
    if (contents.length !== 2 || contents.some((t, i) => !isAddressEqual(t, assets[i].address)))
      throw Error('Unexpected reward assets')
    const basket: Basket = { index: -1, address, symbol: 'TUCK', name: 'USDC + ' + inner.symbol,
      inner, assets, recipe: { usdc: stable, inner: qty }, decimals: 18 }
    verified.set(key, basket)
    return basket
  }
  async function readPayout(id: number, blockNumber?: bigint): Promise<Payout> {
    const [[sender, composite, deadline, note, recipients, amounts, states], [start, periods, claimed], parentId] = await Promise.all([
      client.readContract({ ...escrow, blockNumber, functionName: 'getPayout', args: [BigInt(id)] }),
      client.readContract({ ...escrow, blockNumber, functionName: 'vesting', args: [BigInt(id)] }),
      client.readContract({ ...escrow, blockNumber, functionName: 'parentOf', args: [BigInt(id)] }),
    ])
    const basket = await readBasket(composite, blockNumber)
    const allocations = recipients.map((r, j) => ({
      person: person(r),
      amount: amounts[j],
      state: states[j],
      claimed: claimed[j],
    }))
    return { id, basket, deadline: Number(deadline), sender: person(sender), note, allocations,
      start: Number(start), periods, parentId: Number(parentId) }
  }
  // Topic 1 is always the payout ID. Topic 2 is the sender or recipient.
  let pageSize = 90_000n
  async function logPage(from: bigint, to: bigint, topics: (null | Hex | Hex[])[]): Promise<Events> {
    try {
      const page = await client.request({
        method: 'eth_getLogs',
        params: [{ address: setup.contract, topics, fromBlock: toHex(from), toBlock: toHex(to) }],
      })
      return parseEventLogs({ abi: tuckAbi, logs: page, strict: true }) as Events
    } catch (error) {
      // Some networks allow a smaller range than Montra's.
      // Never turn an RPC failure into an apparently empty inbox.
      if (
        to === from ||
        !/block range|too many (?:logs|results)|response size|query returned more/i.test(String(error))
      )
        throw error
      pageSize = (to - from + 1n) / 2n
      const middle = from + pageSize - 1n
      return (await Promise.all([logPage(from, middle, topics), logPage(middle + 1n, to, topics)])).flat()
    }
  }
  async function events(start: bigint, end: bigint, topics: (null | Hex | Hex[])[], done?: (logs: Events) => boolean) {
    const pages: [bigint, bigint][] = []
    for (let from = start; from <= end; from += pageSize)
      pages.push([from, from + pageSize - 1n < end ? from + pageSize - 1n : end])
    // Read every page at once, unless the search can stop early.
    if (!done) return (await Promise.all(pages.map(([from, to]) => logPage(from, to, topics)))).flat()
    const logs: Events = []
    for (const [from, to] of pages) {
      logs.push(...(await logPage(from, to, topics)))
      if (done(logs)) break
    }
    return logs
  }
  async function preview(basket: Basket, amount: bigint, mint = false, blockNumber?: bigint) {
    return client.readContract({
      abi,
      address: basket.address,
      // A page opened a moment ago has no block yet. Use the latest.
      blockNumber: blockNumber || undefined,
      functionName: mint ? 'previewMint' : 'previewRedeem',
      args: [amount],
    })
  }
  // Enough for every claim at three times today's price. People keep what they do not use.
  async function claimFee(periods: number) {
    return (await client.getGasPrice()) * claimGas * 3n * BigInt(Math.max(1, periods))
  }
  // The price depends on the amounts alone, so no recipient leaves the browser.
  async function price(basket: Basket, amounts: bigint[], options: FundingOptions) {
    const [block, balance] = await Promise.all([
      client.getBlock({ blockTag: tag }), client.getBalance({ address: priceAccount }),
    ])
    const value = balance / 2n
    const now = Number(block.timestamp)
    const rows = amounts.map((amount, i) => ({ person: placeholder(i), amount, state: 0 }))
    const args = payoutArgs(basket, rows, options.periods ? 0 : now + 86400, '', toHex(1n, { size: 32 }))
    const limits = Array<bigint>(basket.assets.length + (options.recipe ? 1 : 0)).fill(value)
    const call = purchaseCall(args, { ...options, claimFee: 0n }, limits, now + 300)
    const params = { ...escrow, blockTag: tag, account: priceAccount, value }
    const { result: [, spent] } = call.functionName === 'fundPackage'
      ? await client.simulateContract({ ...params, ...call })
      : await client.simulateContract({ ...params, ...call })
    return spent.reduce((a, b) => a + b)
  }
  async function history(payout: Payout) {
    const head = await client.getBlockNumber({ cacheTime: 0 })
    // Start near the funding block, then stop once every recorded claim is accounted for.
    let low = BigInt(setup.deploymentBlock)
    for (let high = head; high - low > pageSize;) {
      const middle = (low + high) / 2n
      if (Number((await client.getBlock({ blockNumber: middle })).timestamp) < payout.start) low = middle
      else high = middle
    }
    const logs = await events(low, head, [null, toHex(payout.id, { size: 32 })], (found) => complete(payout, found))
    if (!complete(payout, logs)) throw Error('Incomplete payout history')
    const deliveries = logs.filter((e) => e.eventName === 'Delivered')
    const purchase = logs.find((e) => e.eventName === 'HypePaid')
    const covered = logs.find((e) => e.eventName === 'ClaimFeesSent')
    return logs
      .filter((e) => e.eventName !== 'Delivered' && e.eventName !== 'Allocated' &&
        e.eventName !== 'HypePaid' && e.eventName !== 'ClaimFeesSent')
      .map((e) => {
        const basket = payout.basket
        const from = payout.sender.address
        const received = deliveries.filter((d) => d.transactionHash === e.transactionHash &&
          isAddressEqual(d.args.recipient, e.eventName === 'Claimed' ? e.args.recipient : from))
        const has = (token: Token) => received.some((d) => isAddressEqual(d.args.asset, token.address))
        const unpacked = e.eventName === 'Claimed' && e.args.open && basket.inner && !has(basket.inner)
        if (e.eventName === 'Claimed' || e.eventName === 'Reclaimed') {
          const expected = e.eventName === 'Reclaimed' || !e.args.open ? [basket]
            : unpacked && basket.inner ? [usdc, ...basket.inner.assets] : basket.assets
          if (received.length !== expected.length || !expected.every(has)) throw Error('Incomplete delivery receipt')
        }
        const transfers =
          e.eventName === 'Funded'
            ? [
                {
                  from: payout.parentId ? setup.contract : purchase ? zeroAddress : from,
                  to: setup.contract,
                  symbol: basket.symbol,
                  asset: basket.address,
                  amount: shares(e.args.shares),
                },
              ]
            : e.eventName === 'Redistributed'
              ? [{ from: setup.contract, to: setup.contract, symbol: basket.symbol, asset: basket.address, amount: shares(e.args.shares) }]
              : received.map(({ args }) => {
                  const t = [basket, ...basket.assets, ...basket.inner?.assets ?? []].find((t) => isAddressEqual(t.address, args.asset))!
                  return {
                    from: t === basket || (unpacked && t === usdc)
                      ? setup.contract :
                      basket.inner?.assets.includes(t) ? basket.inner.address : basket.address,
                    to: args.recipient,
                    symbol: t.symbol,
                    asset: t.address,
                    amount: formatUnits(args.amount, t.decimals),
                  }
                })
        const account = e.eventName === 'Claimed' || e.eventName === 'Redistributed' ? person(e.args.recipient) : payout.sender
        return {
          event: e.eventName,
          shares: shares(e.args.shares),
          childId: e.eventName === 'Redistributed' ? Number(e.args.childId) : undefined,
          account,
          block: Number(e.blockNumber),
          hash: e.transactionHash,
          hype: e.eventName === 'Funded' && purchase
            ? { spent: shares(purchase.args.spent), refunded: shares(purchase.args.refunded) }
            : undefined,
          fees: e.eventName === 'Funded' && covered
            ? { each: shares(covered.args.each), total: shares(covered.args.total) }
            : undefined,
          transfers,
        }
      })
  }
  // The newest payouts from anyone. Everything in them is public.
  async function recent() {
    const count = Number(await client.readContract({ ...escrow, functionName: 'count' }))
    return Promise.all(Array.from({ length: Math.min(5, count) }, (_, i) => readPayout(count - i)))
  }
  // A second opinion from Montra's lens contract. No wallet, recipients or notes
  // are attached, and these values are never used for signing.
  async function compare(b: Basket, amount: bigint, mint: boolean) {
    if (!isAddressEqual(b.address, liveBaskets[b.index].address)) throw Error('Different basket')
    const { basket, blockNumber, values } = await readMontra(b.index, amount, mint)
    if (
      basket.assets.length !== b.assets.length ||
      basket.assets.some(
        (token, i) =>
          !isAddressEqual(token.address, b.assets[i].address) ||
          token.symbol !== b.assets[i].symbol ||
          token.decimals !== b.assets[i].decimals,
      )
    )
      throw Error('Different basket')
    return { blockNumber, values }
  }
  return { target, verifyNetwork, readBasket, readPayout, events, history, preview, claimFee, price, recent, compare }
}

// The newest block this page has read.
let tip: { head: Block<bigint, false, 'latest'>; at: number } | undefined
const catalog: Basket[] = liveBaskets.map((b, index) => ({ ...b, assets: [...b.assets], decimals: 18, index }))
function publicClient(setup: Setup) {
  const url = setup.mode === 'fork' ? 'http://127.0.0.1:' + setup.chainPort : 'https://rpc.montramarkets.xyz'
  return createPublicClient({
    chain: setup.mode === 'fork' ? foundry : elysium,
    cacheTime: 0,
    transport: http(url, {
      batch: { wait: 8, batchSize: 12 },
      timeout: 20000,
      // Montra's RPC sometimes answers "busy; try again in a second". Waits about 4.5 s in all.
      retryCount: 4,
      retryDelay: 300,
      fetchOptions: { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store' },
    }),
  }) as PublicClient
}
export function openReceipts(setup: Setup) {
  const client = publicClient(setup)
  const reads = reader(client, setup, catalog, (address) => ({ address, name: short(address) }))
  return { ...reads, client }
}
// Prices and drafts a payout before any wallet connects. It cannot sign.
export function visit(setup: Setup) {
  const client = publicClient(setup)
  const me: Person = { address: '0x000000000000000000000000000000000000dEaD', name: 'No wallet' }
  const reads = reader(client, setup, catalog, (address) => ({ address, name: short(address) }))
  // The page draws from this at once, then follows the network.
  let last: View = { payouts: [], hype: undefined, balances: catalog.map(() => 0n), holdings: {}, incompleteApprovals: false,
    approvals: [], block: 0n, now: Math.floor(Date.now() / 1000) }
  const snapshot = async (): Promise<View> => {
    const head = await client.getBlock()
    const { number, timestamp } = head
    tip = { head, at: Date.now() }
    return last = { ...last, block: number, now: Number(timestamp) }
  }
  const session = {
    ...reads, setup, me, guest: true, baskets: catalog, snapshot,
    person: (address: Address): Person => ({ address, name: short(address) }),
    watch: () => () => {},
    verify: reads.verifyNetwork,
    funded: async () => 0,
    latest: () => client.getBlockNumber({ cacheTime: 0 }),
    pendingTime: async () => Number((await client.getBlock({ blockTag: 'pending' })).timestamp),
  }
  // Pages check session.guest before they use the signing half.
  return { session: session as unknown as Session, last: () => last }
}

// The wallet chooses the account and signs. Balances and payouts come from the
// public RPC, which answers in batches. Before each signature, the wallet's own
// network must show the same payout contract.
export async function connect(setup: Setup, wallet: BrowserWallet, ask = true, report: (stage: string) => void = () => {}) {
  const { provider } = wallet
  const transport = custom(provider, { retryCount: 0 })
  const chain = setup.mode === 'fork' ? foundry : elysium
  const client = publicClient(setup)
  const browser = createWalletClient({ chain, transport })
  const escrow = { address: setup.contract, abi: tuckAbi }
  // Identities verified at build time. They are checked again below before the wallet can be used.
  const baskets = catalog
  let me: Person
  const person = (addr: Address): Person =>
    isAddressEqual(addr, me.address) ? me : { address: addr, name: short(addr) }
  const reads = reader(client, setup, baskets, person)
  const { readBasket, readPayout, events } = reads
  const own = createPublicClient({ chain, transport, cacheTime: 0 }) as PublicClient
  const { verifyNetwork } = reader(own, setup, baskets, person)
  // One transaction runs at a time. Its progress goes to whoever started it.
  let notify: (update: Update) => void = () => {}
  async function useChain() {
    if (setup.mode === 'fork' || (await own.getChainId()) === chain.id) return
    report('Approve the switch to Elysium in your wallet')
    notify({ detail: 'Approve the switch to Elysium in your wallet.' })
    try {
      await browser.switchChain(chain).catch(async (e) => {
        if (declined(e)) throw e
        // Wallets report an unknown network in different ways. Some add it without selecting it.
        await browser.addChain({ chain })
        if ((await own.getChainId()) !== chain.id) await browser.switchChain(chain)
      })
    } catch (e) {
      return walletError(declined(e)
        ? 'Tuck runs on Elysium. Try again and approve the switch in your wallet.'
        : 'Your wallet couldn’t switch to Elysium. Select Elysium (chain ' + chain.id + ') in your wallet, then try again.')
    }
  }
  if (ask) {
    report('Approve the connection in your wallet')
    await release(wallet)
    await (provider.request as Ask)({ method: 'wallet_requestPermissions', params: accountAccess })
      .catch((e) => { if (declined(e)) return cancelled() })
  }
  const [raw] = await (ask ? browser.requestAddresses() : browser.getAddresses())
    .catch((e) => declined(e) ? cancelled() : Promise.reject(e))
  if (!raw || !isAddress(raw) || raw === zeroAddress) return ask ? walletError('Choose a wallet to continue.') : cancelled()
  if (ask) await useChain()
  report('Checking your balances…')
  me = { address: getAddress(raw), name: short(raw) }
  let closed = false
  // Calls back with true when the wallet moved to another account, or false when it left.
  function watch(changed: (switched: boolean) => void) {
    const accounts = (list: readonly string[]) => {
      if (list[0] && isAddress(list[0]) && isAddressEqual(list[0], me.address)) return
      closed = true
      changed(!!list[0])
    }
    provider.on?.('accountsChanged', accounts)
    return () => {
      closed = true
      provider.removeListener?.('accountsChanged', accounts)
    }
  }
  async function verify() {
    const [address] = await browser.getAddresses()
    if (closed || !address || !isAddressEqual(address, me.address))
      return walletError('Your wallet changed. Reconnect the original account to continue.')
  }
  async function signer(p: Person) {
    if (closed || p !== me) return walletError('Reconnect your wallet to continue.')
    await useChain()
    await verifyNetwork()
    await verify()
    return browser
  }
  async function token(address: Address): Promise<Token> {
    const [symbol, decimals] = await Promise.all([
      client.readContract({ abi: erc20Abi, address, functionName: 'symbol' }),
      client.readContract({ abi: erc20Abi, address, functionName: 'decimals' }),
    ])
    if (!/^[A-Za-z0-9]{1,32}$/.test(symbol) || decimals > 36) throw Error('Invalid token metadata')
    return { address, symbol, decimals }
  }
  async function checkContracts() {
    const [factory] = await Promise.all([
      client.readContract({ ...escrow, functionName: 'factory' }),
      reads.verifyNetwork(),
      ...liveBaskets.map(async ({ address, symbol, assets }) => {
        const [factory, allowed, underlying, data] = await Promise.all([
          client.readContract({ abi, address, functionName: 'factory' }),
          client.readContract({ abi, address: montraFactory, functionName: 'isComposite', args: [address] }),
          client.readContract({ abi, address, functionName: 'assets' }),
          token(address),
        ])
        if (
          !allowed ||
          !isAddressEqual(factory, montraFactory) ||
          data.decimals !== 18 ||
          data.symbol !== symbol ||
          underlying.length !== assets.length ||
          underlying.some((a, i) => !isAddressEqual(a, assets[i].address))
        )
          throw Error('Unverified composite')
      }),
    ])
    if (!isAddressEqual(factory, montraFactory))
      return walletError('Tuck couldn’t verify the contract that creates Montra baskets.')
  }

  const assets = Array.from(
    new Map(baskets.flatMap((b) => b.assets.map((t) => [t.address, t] as const))).values(),
  )
  const permits = baskets.flatMap((b) => [
    { token: b, spender: setup.contract },
    ...b.assets.map((token) => ({ token, spender: b.address })),
  ])
  let cache: { block: bigint; hash: Hash; payouts: Payout[] } | undefined
  // This wallet's payouts at a block. Only blocks after prev are searched.
  async function inbox(blockNumber: bigint, prev?: typeof cache) {
    if (prev?.block === blockNumber) return prev.payouts
    const start = prev ? prev.block + 1n : BigInt(setup.deploymentBlock)
    // Discover only this wallet's allocations. Follow previously open payouts by ID
    // as well, since another participant can change their state.
    const changes = await events(start, blockNumber, [null, null, pad(me.address)])
    const pending =
      prev?.payouts.filter((p) => p.allocations.some((a) => a.state === 0)).map((p) => p.id) ?? []
    for (let i = 0; i < pending.length; i += 50)
      changes.push(...(await events(start, blockNumber, [null, pending.slice(i, i + 50).map((n) => toHex(n, { size: 32 }))])))
    const ids = new Set(changes.map((e) => Number(e.args.id)))
    const next = await Promise.all([...ids].map((id) => readPayout(id, blockNumber)))
    return next.concat(prev?.payouts.filter((l) => !ids.has(l.id)) ?? []).sort((a, b) => b.id - a.id)
  }
  // The first view has balances only, which take one round trip. The search for
  // payouts starts at the same time, and the next snapshot returns its result.
  let early: Promise<View> | undefined
  async function start(): Promise<View> {
    const balance = (address: Address) =>
      client.readContract({ abi: erc20Abi, address, functionName: 'balanceOf', args: [me.address] })
    // A visitor's page already follows the chain, so begin from the block it just read.
    const head = tip && Date.now() - tip.at < 10_000 ? Promise.resolve(tip.head) : client.getBlock()
    const found = head.then((block) => inbox(block.number))
    found.catch(() => {})
    const [block, hype, balances, tokens] = await Promise.all([
      head,
      client.getBalance({ address: me.address }).catch(() => undefined),
      Promise.all(baskets.map((b) => balance(b.address))),
      Promise.all(assets.map(async (t) => [t.address, await balance(t.address).catch(() => undefined)] as const)),
      checkContracts(),
      verify(),
    ])
    const view: View = { payouts: [], loading: true, hype, balances, holdings: Object.fromEntries(tokens),
      incompleteApprovals: false, approvals: [], block: block.number, now: Number(block.timestamp) }
    early = found.then((payouts) => {
      cache = { block: block.number, hash: block.hash, payouts }
      return { ...view, payouts, loading: false, partial: true }
    })
    early.catch(() => {})
    return view
  }
  function snapshot(): Promise<View> {
    const next = early ?? read()
    early = undefined
    return next
  }
  async function read(): Promise<View> {
    const block = await client.getBlock()
    const blockNumber = block.number
    const prev =
      cache &&
      cache.block <= blockNumber &&
      (cache.block === blockNumber
        ? block.hash
        : (await client.getBlock({ blockNumber: cache.block })).hash) === cache.hash
        ? cache
        : undefined
    const balance = (token: Token) =>
      client.readContract({
        abi: erc20Abi,
        address: token.address,
        blockNumber,
        functionName: 'balanceOf',
        args: [me.address],
      })
    const allowance = (address: Address, spender: Address) =>
      client.readContract({ abi: erc20Abi, address, blockNumber, functionName: 'allowance', args: [me.address, spender] })
        .catch(() => undefined)
    const payouts = inbox(blockNumber, prev)
    const [all, hype, balances, tokens, permissions, packages, stable] = await Promise.all([
      payouts,
      client.getBalance({ address: me.address, blockNumber }).catch(() => undefined),
      Promise.all(baskets.map(balance)),
      Promise.all(assets.map(async (t) => [t.address, await balance(t).catch(() => undefined)] as const)),
      Promise.all(
        permits.map(async (a) => ({
          ...a,
          amount: await allowance(a.token.address, a.spender),
        })),
      ),
      payouts.then((all) => Promise.all(
        [...new Map(all.filter((p) => p.basket.inner).map((p) => [p.basket.address, p.basket])).values()].map(async (token) => {
          const [held, amount] = await Promise.all([
            balance(token).catch(() => undefined), allowance(token.address, setup.contract),
          ])
          return { token, held, amount }
        }),
      )),
      balance(usdc).catch(() => undefined),
    ])
    const rewards: (readonly [Address, bigint | undefined])[] = packages.map((p) => [p.token.address, p.held])
    for (const { token, amount } of packages) permissions.push({ token, spender: setup.contract, amount })
    if (packages.length) {
      rewards.push([usdc.address, stable])
      baskets.forEach((b, i) => rewards.push([b.address, balances[i]]))
    }
    cache = { block: blockNumber, hash: block.hash, payouts: all }
    return {
      payouts: all,
      hype,
      balances,
      holdings: Object.fromEntries([...tokens, ...rewards]),
      incompleteApprovals: permissions.some((a) => a.amount === undefined),
      approvals: permissions.filter((a): a is Approval => a.amount !== undefined && a.amount > 0n),
      block: blockNumber,
      now: Number(block.timestamp),
    }
  }
  // Invert Montra's per-token ceiling. Pin reserves and holdings to the
  // same block, then let previewMint supply the exact approval limits.
  async function maxMint(b: Basket, view: View) {
    const blockNumber = view.block
    const [supply, ...reserves] = await Promise.all([
      client.readContract({ abi: erc20Abi, address: b.address, blockNumber, functionName: 'totalSupply' }),
      ...b.assets.map((t) =>
        client.readContract({
          abi: erc20Abi,
          address: t.address,
          blockNumber,
          functionName: 'balanceOf',
          args: [b.address],
        }),
      ),
    ])
    if (!supply || reserves.some((n) => n === 0n)) return 0n
    return reserves
      .map((n, i) => {
        const held = view.holdings[b.assets[i].address]
        if (held === undefined) throw Error('Unknown holding')
        return (held * supply) / n
      })
      .reduce((a, b) => (a < b ? a : b))
  }
  async function submit(p: Person, to: Address, data: Hex, value = 0n, checks?: Promise<unknown>) {
    notify({ step: 0 })
    const call = { account: p.address, to, data, value }
    const blockTag = setup.mode === 'fork' ? 'pending' : 'latest'
    // An estimate alone does not check the reviewed limits or claim state.
    // Recheck the account and network after simulation and before every wallet prompt.
    const ready = Promise.all([signer(p), checks])
    ready.catch(() => {})
    if (value) {
      const [balance, gas, price] = await Promise.all([
        client.getBalance({ address: p.address }),
        client.estimateGas({ ...call, blockTag }).catch(() =>
          walletError('We couldn’t confirm this payment. Refresh the quote or review the details before you sign.'),
        ),
        client.getGasPrice(),
      ])
      if (balance < value + gas * price)
        return walletError('You need enough HYPE to cover the maximum and the network fee. Reduce the payout or add HYPE.')
    }
    await Promise.all([ready, client.call({ ...call, blockTag })])
    if (closed || p !== me) return walletError('Reconnect your wallet to continue.')
    await useChain()
    await verify()
    notify({ step: 1, detail: '' })
    const hash = await browser.sendTransaction({ ...call, chain })
    if (!isHash(hash)) return walletError('Your wallet didn’t return a transaction ID. Check your wallet history before you try again.')
    notify({ step: 2, hash })
    // An idle fork may mine no further block after a wallet submits a transaction.
    // Check this exact hash instead of waiting for another head notification.
    const until = Date.now() + 45000
    do {
      if (closed) return walletError('Wallet disconnected. Check the transaction before retrying.')
      const receipt = await client.request({ method: 'eth_getTransactionReceipt', params: [hash] })
      if (receipt) {
        if (
          receipt.transactionHash !== hash ||
          !isAddressEqual(receipt.from, me.address) ||
          !receipt.to ||
          !isAddressEqual(receipt.to, to) ||
          receipt.status !== '0x1'
        )
          throw Error('Transaction not confirmed')
        const [block, transaction] = await Promise.all([
          client.getBlock({ blockNumber: BigInt(receipt.blockNumber) }),
          client.getTransaction({ hash }),
        ])
        if (
          closed ||
          block.hash !== receipt.blockHash ||
          transaction.hash !== hash ||
          !transaction.to ||
          !isAddressEqual(transaction.to, to) ||
          !isAddressEqual(transaction.from, me.address) ||
          transaction.blockHash !== block.hash ||
          transaction.input !== data ||
          transaction.value !== value
        )
          return walletError('Could not verify the transaction details. Check your wallet before retrying.')
        return receipt
      }
      await new Promise((resolve) => setTimeout(resolve, 650))
    } while (Date.now() < until)
    return walletError('Confirmation pending. Check your wallet before retrying.')
  }
  async function approve(p: Person, token: Token, spender: Address, amount: bigint) {
    const account = p.address
    if (!permits.some((item) => item.token === token && isAddressEqual(item.spender, spender))) {
      const verified = await readBasket(token.address)
      if (!verified.inner || !isAddressEqual(spender, setup.contract)) throw Error('Unknown approval target')
    }
    const allowance = () =>
      client.readContract({
        abi: erc20Abi,
        address: token.address,
        functionName: 'allowance',
        args: [account, spender],
      })
    const current = await allowance()
    if (
      amount > 0n &&
      (await client.readContract({
        abi: erc20Abi,
        address: token.address,
        functionName: 'balanceOf',
        args: [account],
      })) < amount
    ) {
      return walletError(
        'Your ' + token.symbol + ' balance changed. Check Wallet before approving this amount.',
      )
    }
    if (current === amount) return
    async function setAllowance(value: bigint) {
      await submit(
        p,
        token.address,
        encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [spender, value],
        }),
      )
      if ((await allowance()) !== value)
        return walletError('The approved amount changed. Open Wallet to check it before you continue.')
    }
    if (current && amount) await setAllowance(0n)
    await setAllowance(amount)
  }
  async function checkAssets(b: Basket) {
    await Promise.all(
      b.assets.map(async (expected) => {
        const actual = await token(expected.address)
        if (actual.symbol !== expected.symbol || actual.decimals !== expected.decimals)
          return walletError('The token details changed. Check the basket before you redeem any shares.')
      }),
    )
  }
  async function exchange(
    p: Person,
    b: Basket,
    amount: bigint,
    mint: boolean,
    limits: readonly bigint[],
    progress: (s: string) => void,
  ) {
    if (amount <= 0n || limits.length !== b.assets.length || limits.some((v) => v <= 0n))
      throw Error('Invalid quote')
    const account = p.address
    await checkAssets(b)
    if (mint) {
      for (const [i, t] of b.assets.entries()) {
        progress('Approving ' + t.symbol + ' (' + (i + 1) + ' of ' + limits.length + ')…')
        await approve(p, t, b.address, limits[i])
      }
      progress('Minting ' + b.symbol + '…')
    }
    const data = mint
      ? encodeFunctionData({ abi, functionName: 'mint', args: [amount, account, limits] })
      : encodeFunctionData({ abi, functionName: 'redeem', args: [amount, account, 0n, limits] })
    const receipt = await submit(p, b.address, data)
    return receipt.transactionHash
  }
  async function funded(from: Person, requestId: Hash) {
    return Number(
      await client.readContract({
        ...escrow,
        functionName: 'fundedByRequest',
        args: [from.address, requestId],
      }),
    )
  }
  async function quoteHype(
    basket: Basket, allocations: Allocation[], deadline: number, note: string, requestId: Hash,
    options: FundingOptions = { periods: 0 },
  ): Promise<HypeQuote> {
    const fork = setup.mode === 'fork'
    const blockTag = fork ? 'pending' as const : 'latest' as const
    const [block, balance] = await Promise.all([
      client.getBlock({ blockTag }), client.getBalance({ address: me.address, blockTag }), signer(me),
    ])
    const at = fork ? { blockTag: 'pending' as const } : { blockNumber: block.number ?? undefined }
    const expires = Number(block.timestamp) + 300
    const args = payoutArgs(basket, allocations, deadline, note, requestId)
    // Price the actual escrow call, including shared pools, harvesting and
    // refund handling. Never send this exploratory budget to the signer.
    const count = basket.assets.length + (options.recipe ? 1 : 0)
    const fees = (options.claimFee ?? 0n) * BigInt(allocations.length)
    const simulate = async (budget: bigint) => {
      const call = purchaseCall(args, options, Array<bigint>(count).fill(budget), expires)
      const value = budget + fees
      const params = { ...escrow, ...at, account: me.address, value }
      const response = call.functionName === 'fundPackage'
        ? await client.simulateContract({ ...params, ...call })
        : await client.simulateContract({ ...params, ...call })
      return response.result[1]
    }
    // Montra's public RPC rejects state overrides, so quote against the wallet's own balance.
    const spent = await (balance > fees ? simulate(balance - fees) : Promise.reject(Error('No HYPE'))).catch(async (failure) => {
      const cost = await reads.price(basket, allocations.map((a) => a.amount), options).catch(() => 0n)
      if (cost + fees > balance)
        return walletError('This payout needs about ' + Number(formatUnits(cost + fees, 18)).toFixed(4) +
          ' HYPE plus the network fee. You have ' + shares(balance) + ' HYPE.')
      throw failure
    })
    if (spent.length !== count || spent.some((n) => n <= 0n))
      return walletError('We couldn’t get a price for every token. Try fewer shares.')
    const limits = spent.map((n) => n + n / 100n)
    const maximum = limits.reduce((a, b) => a + b) + fees
    const data = encodeFunctionData({
      abi: tuckAbi, ...purchaseCall(args, options, limits, expires),
    })
    return { basket, amount: sum(allocations), cost: spent.reduce((a, b) => a + b), fees, maximum, expires, limits, data }
  }
  async function fund(
    from: Person,
    basket: Basket,
    allocations: Allocation[],
    deadline: number,
    note: string,
    requestId: Hash,
    progress: (s: string) => void,
    hype?: HypeQuote,
    options: FundingOptions = { periods: 0 },
  ) {
    const total = sum(allocations)
    const account = from.address
    const fees = (options.claimFee ?? 0n) * BigInt(allocations.length)
    async function recover() {
      await signer(from)
      const previous = await funded(from, requestId)
      if (!previous) return 0
      const l = await readPayout(previous)
      if (
        !isAddressEqual(l.sender.address, account) ||
        l.periods !== options.periods ||
        (options.recipe
          ? !l.basket.inner || !isAddressEqual(l.basket.inner.address, basket.address) ||
            l.basket.recipe?.usdc !== options.recipe.usdc || l.basket.recipe?.inner !== options.recipe.inner
          : !isAddressEqual(l.basket.address, basket.address)) ||
        l.deadline !== deadline ||
        l.note !== note ||
        l.allocations.length !== allocations.length ||
        l.allocations.some(
          (a, i) =>
            !isAddressEqual(a.person.address, allocations[i].person.address) ||
            a.amount !== allocations[i].amount,
        )
      )
        return walletError(
          'You already funded this payout with different details. Check Sent before you start another payout.',
        )
      return previous
    }
    if (allocations.some((a) => isPlaceholder(a.person.address))) throw Error('Missing a recipient wallet')
    const existing = await recover()
    if (existing) return existing
    const args = payoutArgs(basket, allocations, deadline, note, requestId)
    if (options.recipe && !hype) throw Error('A custom purchase needs a HYPE quote')
    const data = hype
      ? encodeFunctionData({ abi: tuckAbi, ...purchaseCall(args, options, hype.limits, hype.expires) })
      : options.periods
        ? encodeFunctionData({ abi: tuckAbi, functionName: 'fundVested',
            args: [args[0], args[1], args[2], options.periods, note, requestId] })
        : encodeFunctionData({ abi: tuckAbi, functionName: 'fund', args })
    if (hype) {
      if (hype.data !== data || hype.maximum !== hype.limits.reduce((a, b) => a + b, hype.fees) || hype.fees !== fees || !hype.maximum)
        return walletError('The payout changed. Refresh your HYPE quote.')
    } else {
      // Avoid granting an allowance for an allocation the escrow would refuse.
      // Use pending time on an idle fork, just as the signed transaction will.
      progress('Checking the recipients and schedule…')
      const checked = await client.readContract({
        ...escrow, account, functionName: 'validatePayout',
        blockTag: setup.mode === 'fork' ? 'pending' : 'latest',
        args: [{ composite: args[0], recipients: args[1], amounts: args[2], deadline: args[3],
          note, request: requestId, periods: options.periods }],
      }).catch((error) => {
        if (/InvalidRecipient/.test(String(error)))
          return walletError('Use a wallet for each recipient. A token or basket can’t claim shares.')
        return walletError('Tuck couldn’t verify the payout. Check the recipients and schedule before approving shares.')
      })
      if (checked !== total) return walletError('The total changed. Review the payout again.')
      progress('Approving ' + basket.symbol + '…')
      await approve(from, basket, setup.contract, total)
      progress('Funding payout…')
    }
    try {
      const receipt = await submit(from, setup.contract, data, hype?.maximum ?? fees)
      const logs = receipt.logs.filter((e) => isAddressEqual(e.address, setup.contract))
      const event = parseEventLogs({ abi: tuckAbi, logs, eventName: 'Funded' }).find(
        (e) =>
          e.args.requestId === requestId &&
          isAddressEqual(e.args.sender, account) &&
          (!!options.recipe || isAddressEqual(e.args.composite, basket.address)) &&
          e.args.shares === total,
      )
      if (!event) throw Error('Missing funding receipt')
      const sent = parseEventLogs({ abi: tuckAbi, logs, eventName: 'ClaimFeesSent' }).find((e) => e.args.id === event.args.id)
      if (fees && sent?.args.each !== options.claimFee) throw Error('Could not verify the claim fees')
      if (hype) {
        const payment = parseEventLogs({ abi: tuckAbi, logs, eventName: 'HypePaid' }).find(
          (e) => e.args.id === event.args.id && isAddressEqual(e.args.sender, account),
        )
        if (!payment || payment.args.spent + payment.args.refunded + (sent?.args.total ?? 0n) !== hype.maximum)
          throw Error('Could not verify HYPE payment')
      }
      if (options.recipe && await recover() !== Number(event.args.id)) throw Error('Missing reward basket')
      return Number(event.args.id)
    } catch (error) {
      // The chain can commit before a lost response. Verify the stored
      // allocation using the same request ID before reporting a failure.
      const id = await recover().catch(() => 0)
      if (id) return id
      throw error
    }
  }
  async function claim(p: Person, id: number, open: boolean | 'full', minimums: readonly bigint[],
    reviewed: { claimed: bigint; amount: bigint }) {
    const payout = await readPayout(id)
    if (open === 'full' && !payout.basket.inner) throw Error('Expected a nested basket')
    const checks = Promise.all([
      open && checkAssets(payout.basket),
      open === 'full' && checkAssets(payout.basket.inner!),
    ])
    const mode = open === 'full' ? 4 : open ? 2 : 1
    await submit(p, setup.contract, encodeFunctionData({
      abi: tuckAbi, functionName: 'claimAmount', args: [BigInt(id), reviewed.claimed, reviewed.amount, mode, minimums],
    }), 0n, checks)
  }
  async function redistribute(p: Person, id: number, claimed: bigint, rows: Allocation[], deadline: number, note: string, requestId: Hash, claimFee: bigint) {
    const recipients = rows.map((a) => a.person.address)
    const amounts = rows.map((a) => a.amount)
    async function recover() {
      await signer(p)
      const existing = await funded(p, requestId)
      if (!existing) return 0
      const child = await readPayout(existing)
      if (child.parentId !== id || child.note !== note || child.deadline !== deadline ||
          child.allocations.length !== rows.length || child.allocations.some((a, i) =>
            !isAddressEqual(a.person.address, recipients[i]) || a.amount !== amounts[i]))
        return walletError('A different split already used this request. Check Sent.')
      return existing
    }
    const existing = await recover()
    if (existing) return existing
    try {
      await submit(p, setup.contract, encodeFunctionData({
        abi: tuckAbi, functionName: 'redistribute',
        args: [BigInt(id), claimed, recipients, amounts, BigInt(deadline), note, requestId],
      }), claimFee * BigInt(rows.length))
    } catch (error) {
      const found = await recover().catch(() => 0)
      if (found) return found
      throw error
    }
    const child = await recover()
    if (!child) throw Error('Split confirmation missing')
    return child
  }
  async function reclaim(p: Person, id: number) {
    try {
      await submit(
        p,
        setup.contract,
        encodeFunctionData({
          abi: tuckAbi,
          functionName: 'reclaim',
          args: [BigInt(id)],
        }),
      )
    } catch (error) {
      await signer(p)
      const payout = await readPayout(id)
      if (!isAddressEqual(payout.sender.address, p.address) || !payout.allocations.some((a) => a.state === 3))
        throw error
    }
  }
  return {
    ...reads,
    setup,
    me,
    guest: false,
    person,
    watch,
    track: (listener: (update: Update) => void) => { notify = listener },
    verify,
    wallet,
    baskets,
    assets,
    start,
    snapshot,
    maxMint,
    quoteHype,
    fund,
    funded,
    exchange,
    approve,
    claim,
    redistribute,
    reclaim,
    pendingTime: async () => Number((await client.getBlock({ blockTag: 'pending' })).timestamp),
    latest: () => client.getBlockNumber({ cacheTime: 0 }),
  }
}
export type Session = Awaited<ReturnType<typeof connect>>
// Steps: 0 checks the call, 1 waits for the wallet, 2 waits for the network.
export type Update = { step?: 0 | 1 | 2; detail?: string; hash?: Hash }
export type Reader = ReturnType<typeof openReceipts>
export type History = Awaited<ReturnType<Reader['history']>>
