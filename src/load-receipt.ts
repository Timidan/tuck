import { formatUnits, isAddressEqual } from 'viem'
import { shares, sum, type History, type Payout, type Reader } from './chain'

type Amount = { symbol: string; amount: string }
export type Receipt = {
  id: number
  chainId: number
  contract: string
  sender: string
  now: number
  deadline: number
  periods: number
  parentId: number
  symbol: string
  total: Amount[]
  // The transaction and costs come with the history, a moment after the amounts.
  funded: { hash?: string; block?: number; time: number; spent?: string; returned?: string; fees?: { each: string; total: string } }
  people: {
    address: string
    share: Amount[]
    state: number
    claims: { choice: string; hash: string; time: number; received: Amount[]; childId?: number }[]
  }[]
}

export function worth({ basket }: Pick<Payout, 'basket'>, amount: bigint): Amount[] {
  const { recipe, inner, symbol } = basket
  if (!recipe || !inner) return [{ symbol, amount: shares(amount) }]
  return [
    { symbol: 'USDC', amount: formatUnits(amount * recipe.usdc / 10n ** 18n, 6) },
    { symbol: inner.symbol, amount: shares(amount * recipe.inner / 10n ** 18n) },
  ]
}

function choice(payout: Payout, e: History[number]) {
  const { basket } = payout
  if (e.event === 'Redistributed') return 'Split with their team'
  if (e.transfers.some((t) => isAddressEqual(t.asset, basket.address))) return 'Kept their shares'
  return basket.inner && e.transfers.some((t) => isAddressEqual(t.asset, basket.inner!.address))
    ? 'Took USDC and ' + basket.inner.symbol
    : 'Took every token'
}

// Plain values only, so the same page can show a live payout or a saved test run.
export async function loadReceipt(reader: Reader, chainId: number, contract: string, id: number,
  early?: (receipt: Receipt) => void): Promise<Receipt> {
  const verified = reader.verifyNetwork()
  verified.catch(() => {})
  const [payout, { timestamp }] = await Promise.all([reader.readPayout(id), reader.client.getBlock(), verified])
  const base = {
    id, chainId, contract,
    sender: payout.sender.address,
    now: Number(timestamp),
    deadline: payout.deadline,
    periods: payout.periods,
    parentId: payout.parentId,
    symbol: payout.basket.inner?.symbol ?? payout.basket.symbol,
    total: worth(payout, sum(payout.allocations)),
  }
  const row = (a: Payout['allocations'][number]) => ({ address: a.person.address, share: worth(payout, a.amount), state: a.state })
  early?.({ ...base, funded: { time: payout.start }, people: payout.allocations.map((a) => ({ ...row(a), claims: [] })) })
  const history = await reader.history(payout)
  const blocks = [...new Set(history.map((e) => e.block))]
  const times = new Map(await Promise.all(blocks.map(async (n) =>
    [n, Number((await reader.client.getBlock({ blockNumber: BigInt(n) })).timestamp)] as const)))
  const funded = history.find((e) => e.event === 'Funded')!
  return {
    ...base,
    funded: {
      hash: funded.hash, block: funded.block, time: times.get(funded.block)!,
      spent: funded.hype?.spent, returned: funded.hype?.refunded, fees: funded.fees,
    },
    people: payout.allocations.map((a) => ({
      ...row(a),
      claims: history
        .filter((e) => (e.event === 'Claimed' || e.event === 'Redistributed') && isAddressEqual(e.account.address, a.person.address))
        .map((e) => ({
          choice: choice(payout, e), hash: e.hash, time: times.get(e.block)!, childId: e.childId,
          received: e.event === 'Redistributed' ? []
            : e.transfers.flatMap((t) => isAddressEqual(t.asset, payout.basket.address)
              ? [{ symbol: payout.basket.inner ? (t.amount === '1' ? 'share' : 'shares') : t.symbol, amount: t.amount }] : [{ symbol: t.symbol, amount: t.amount }])
              .sort((x, y) => Number(y.symbol === 'USDC') - Number(x.symbol === 'USDC')),
        })),
    })),
  }
}
