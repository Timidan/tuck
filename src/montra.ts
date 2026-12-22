import {
  createPublicClient,
  erc20Abi,
  http,
  isAddress,
  isAddressEqual,
  parseAbi,
  zeroAddress,
  type Address,
} from 'viem'
import type { Basket, Token } from './chain'
import catalog from './baskets.json'

export const montraFactory = catalog.factory as Address
export const liveBaskets = catalog.baskets as readonly {
  name: string
  symbol: string
  address: Address
  assets: Token[]
}[]

export const quoteAbi = parseAbi([
  'function assets() view returns (address[])',
  'function factory() view returns (address)',
  'function previewRedeem(uint256 shares) view returns (uint256[])',
  'function previewMint(uint256 shares) view returns (uint256[])',
  'function isComposite(address) view returns (bool)',
])

// No injected provider, signing account, local RPC headers or session state.
async function publicBlock() {
  const live = createPublicClient({
    transport: http('https://rpc.montramarkets.xyz', {
      batch: { wait: 8, batchSize: 12 },
      timeout: 9000,
      retryCount: 0,
      fetchOptions: {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        cache: 'no-store',
      },
    }),
  })
  const [chain, blockNumber] = await Promise.all([live.getChainId(), live.getBlockNumber()])
  if (chain !== 99901 || blockNumber <= 0n) throw Error('Wrong network')
  async function token(address: Address): Promise<Token> {
    const erc20 = { abi: erc20Abi, address, blockNumber }
    const [symbol, decimals] = await Promise.all([
      live.readContract({ ...erc20, functionName: 'symbol' }),
      live.readContract({ ...erc20, functionName: 'decimals' }),
    ])
    if (!/^[A-Za-z0-9]{1,32}$/.test(symbol) || decimals > 36) throw Error('Invalid token metadata')
    return { address, symbol, decimals }
  }
  async function verifiedShare({ address, symbol }: (typeof liveBaskets)[number]) {
    const [registered, factory, share] = await Promise.all([
      live.readContract({
        abi: quoteAbi,
        address: montraFactory,
        blockNumber,
        functionName: 'isComposite',
        args: [address],
      }),
      live.readContract({ abi: quoteAbi, address, blockNumber, functionName: 'factory' }),
      token(address),
    ])
    if (
      !registered ||
      !isAddressEqual(factory, montraFactory) ||
      share.symbol !== symbol ||
      share.decimals !== 18
    )
      throw Error('Unverified Montra basket')
    return share
  }
  return { live, blockNumber, token, verifiedShare }
}

export async function readPortfolio(address: Address) {
  if (
    typeof address !== 'string' ||
    !isAddress(address, { strict: true }) ||
    isAddressEqual(address, zeroAddress)
  )
    throw Error('Invalid portfolio address')
  const { live, blockNumber, verifiedShare } = await publicBlock()
  const shares = await Promise.all(liveBaskets.map(verifiedShare))
  // Only request balances after all four contracts check out.
  const [hype, ...balances] = await Promise.all([
    live.getBalance({ address, blockNumber }),
    ...shares.map((share) =>
      live.readContract({
        abi: erc20Abi,
        address: share.address,
        blockNumber,
        functionName: 'balanceOf',
        args: [address],
      }),
    ),
  ])
  if ([hype, ...balances].some((value) => typeof value !== 'bigint' || value < 0n || value > 10n ** 36n))
    throw Error('Invalid Montra balance')
  return { blockNumber, balances, hype }
}

// Redemption rounds separately for each claim. Read every amount at the same block.
export async function readSplit(index: number, amounts: readonly bigint[], mint = false) {
  const selected = liveBaskets[index]
  if (
    !Number.isInteger(index) ||
    !selected ||
    !amounts.length || amounts.length > 3 ||
    amounts.some((n) => typeof n !== 'bigint' || n <= 0n || n > 10n ** 36n)
  )
    throw Error('Invalid basket or share amount')
  const { live, blockNumber, token, verifiedShare } = await publicBlock()
  const { address } = selected
  const source = { abi: quoteAbi, address, blockNumber }
  const [assets, share, supply, payouts] = await Promise.all([
    live.readContract({ ...source, functionName: 'assets' }),
    verifiedShare(selected),
    live.readContract({ abi: erc20Abi, address, blockNumber, functionName: 'totalSupply' }),
    Promise.all(amounts.map((amount) =>
      live.readContract({ ...source, functionName: mint ? 'previewMint' : 'previewRedeem', args: [amount] }),
    )),
  ])
  if (
    supply <= 0n ||
    assets.length !== selected.assets.length ||
    assets.some((a, i) => !isAddressEqual(a, selected.assets[i].address)) ||
    assets.length < 2 ||
    assets.length > 16 ||
    assets.some((asset, i) => BigInt(asset) <= (i ? BigInt(assets[i - 1]) : 0n)) ||
    payouts.some((values) => values.length !== assets.length)
  )
    throw Error('Unverified Montra basket')
  const basket: Basket = {
    ...share,
    index,
    name: selected.name,
    assets: await Promise.all(assets.map(token)),
  }
  if (
    basket.assets.some(
      (a, i) => a.symbol !== selected.assets[i].symbol || a.decimals !== selected.assets[i].decimals,
    )
  )
    throw Error('Unexpected token metadata')
  return { basket, blockNumber, payouts, supply }
}

export async function readMontra(index: number, amount: bigint, mint: boolean) {
  const { payouts, ...snapshot } = await readSplit(index, [amount], mint)
  return { ...snapshot, values: payouts[0] }
}

export async function quoteLive(index: number, amount: bigint) {
  return readMontra(index, amount, false)
}
