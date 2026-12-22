import { useEffect, useState } from 'react'
import { formatUnits } from 'viem'
import { shares, type FundingOptions } from './chain'
import { liveBaskets, readSplit } from './montra'

const unit = 10n ** 18n
export const roles = ['Designer', 'Developer', 'Writer']
export const example = { values: ['5', '3', '2'], choices: [0, 1, 2], usdc: '10', inner: '1' }
export type Quote = Awaited<ReturnType<typeof readSplit>>
type Recipe = NonNullable<FundingOptions['recipe']>

// Live redemption amounts for each person, all read at one block.
export function useSplit(index: number, amounts: bigint[], recipe?: Recipe, valid = true) {
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<{ key: string; quote?: Quote }>()
  const quantities = recipe ? amounts.map((n) => n * recipe.inner / unit) : amounts
  const key = [index, valid, ...quantities, revision].join('/')
  useEffect(() => {
    if (!valid) return
    let stale = false
    const timer = setTimeout(() => {
      readSplit(index, quantities).then(
        (quote) => { if (!stale) setResult({ key, quote }) },
        () => { if (!stale) setResult({ key }) },
      )
    }, 300)
    return () => { stale = true; clearTimeout(timer) }
  }, [key])
  const quote = result?.key === key ? result.quote : undefined
  return { quote, failed: result?.key === key && !quote, refresh: () => refresh(revision + 1) }
}

// What one person receives. Choice 0 keeps the shares. Choice 1 opens a USDC package
// or redeems plain shares. Choice 2 unpacks every token, or leaves plain shares unclaimed.
export function outcome(index: number, amount: bigint, choice: number, recipe?: Recipe, tokens?: readonly bigint[]) {
  const { symbol, assets } = liveBaskets[index]
  const all = () => assets.map((t, i) => ({ symbol: t.symbol, amount: tokens && formatUnits(tokens[i], t.decimals) }))
  if (tokens?.some((n) => !n)) tokens = undefined
  if (!recipe) return choice === 1 ? all() : [{ symbol, amount: shares(amount) }]
  if (!choice) return [{ symbol: 'shares', amount: shares(amount) }]
  const usdc = { symbol: 'USDC', amount: formatUnits(amount * recipe.usdc / unit, 6) }
  return choice === 1 ? [usdc, { symbol, amount: shares(amount * recipe.inner / unit) }] : [usdc, ...all()]
}
