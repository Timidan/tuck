import { useState } from 'react'
import { getAddress, isAddress, isAddressEqual, toHex, zeroAddress, type Hash } from 'viem'
import { dateTime, isProtocolAddress, shares, toAmount, vestingStep, type Payout } from './chain'
import { Back, compact, useClaimFee, useTuck } from './ui'
import { Plus, X } from './icons'

type Row = { address: string; units: string }
const blank = { address: '', units: '' }

export default function TeamSplit({
  payout,
  amount,
  claimed,
  close,
}: {
  payout: Payout
  amount: bigint
  claimed: bigint
  close: () => void
}) {
  const { me, view, session, busy, offline, transact } = useTuck()
  const { basket, id } = payout
  const [rows, setRows] = useState<Row[]>([blank, blank])
  const [review, setReview] = useState<{ request: Hash; deadline: number; amount: bigint; claimed: bigint }>()
  const step = vestingStep(basket.recipe)
  const name = basket.inner ? 'shares' : basket.symbol
  const fee = useClaimFee(0)
  const fees = fee && fee * BigInt(rows.length)
  // Leave the splitter one fee's worth of HYPE for their own transaction.
  const affordable = !!fee && !!fees && view.hype !== undefined && view.hype >= fees + fee
  const [wantsCover, setCover] = useState(true)
  const cover = wantsCover && affordable
  const total = rows.reduce((n, row) => n + toAmount(row.units), 0n)
  const remaining = amount - total
  const excluded = [
    zeroAddress,
    me.address,
    session.setup.contract,
    ...view.payouts.map((p) => p.basket.address),
  ]
  const errors = rows.map(({ address, units }, i) => {
    if (!address || !units) return ''
    if (!isAddress(address) || isProtocolAddress(address) || excluded.some((a) => isAddressEqual(address, a)))
      return 'Use a recipient’s wallet address.'
    if (rows.slice(0, i).some((r) => r.address.toLowerCase() === address.toLowerCase()))
      return 'This wallet already has an allocation.'
    const n = toAmount(units)
    if (!n) return 'Enter a positive amount with up to 18 decimals.'
    return n % step ? 'Use a multiple of ' + shares(step) + ' ' + name + '.' : ''
  })
  const valid = !errors.some(Boolean) && !remaining && rows.every((row) => row.address && row.units)
  function edit(i: number, patch: Partial<Row>) {
    setRows(rows.map((row, index) => (index === i ? { ...row, ...patch } : row)))
  }
  function divide() {
    const n = BigInt(rows.length)
    const units = amount / step
    setRows(
      rows.map((row, i) => ({
        ...row,
        units: shares(step * (units / n + (BigInt(i) < units % n ? 1n : 0n))),
      })),
    )
  }
  function confirm() {
    if (!valid || !review || busy || changed) return
    const allocations = rows.map(({ address, units }) => ({
      person: session.person(getAddress(address)),
      amount: toAmount(units),
      state: 0,
    }))
    transact({ title: 'Splitting your shares', done: 'Shares split', result: 'Each teammate can now claim their part.' }, () =>
      session.redistribute(me, id, review.claimed, allocations, review.deadline, 'Split from payout #' + id, review.request, cover ? fee! : 0n),
    )
  }
  const changed = review && (amount !== review.amount || claimed !== review.claimed || review.deadline <= view.now)
  return (
    <section className="controls team-split">
      <Back onClick={review ? () => setReview(undefined) : close}>
        {review ? 'Edit split' : 'Your payout'}
      </Back>
      <h1>{review ? 'Review split' : 'Split with your team'}</h1>
      <p>
        {shares(amount)} {name} from payout #{id}. Each teammate can keep or redeem their shares.
      </p>
      {review ? (
        <>
          {rows.map(({ address, units }) => (
            <div className="split-confirm" key={address}>
              <b>
                {units} {name}
              </b>
              <code>{getAddress(address)}</code>
            </div>
          ))}
          <p>
            They can claim until {dateTime(review.deadline)}. You can reclaim unclaimed shares after that.
          </p>
          <p>
            {cover
              ? 'You also send ' + compact(shares(fees!)) + ' HYPE to cover their claim fees. They keep what’s left over.'
              : 'Your teammates will need a little HYPE of their own to claim.'}
          </p>
          <small>The split is public. You pay the network fee in HYPE.</small>
          {changed && (
            <p className="error">Your available shares or claim window changed. Review the split again.</p>
          )}
          <button className="primary" onClick={confirm} disabled={!!busy || offline || !valid || changed}>
            {busy || 'Confirm split'}
          </button>
        </>
      ) : (
        <>
          {rows.map(({ address, units }, i) => (
            <div className="split-recipient" key={i}>
              <div className="between">
                <label htmlFor={'team-' + i}>Recipient {i + 1}</label>
                {rows.length > 1 && (
                  <button
                    className="icon"
                    aria-label={'Remove recipient ' + (i + 1)}
                    onClick={() => setRows(rows.filter((_, index) => index !== i))}
                  >
                    <X />
                  </button>
                )}
              </div>
              <div className="split-fields">
                <input
                  id={'team-' + i}
                  className="manual"
                  placeholder="Wallet address"
                  spellCheck={false}
                  value={address}
                  onChange={(e) => edit(i, { address: e.target.value.trim() })}
                />
                <input
                  className="manual"
                  aria-label={'Shares for recipient ' + (i + 1)}
                  inputMode="decimal"
                  placeholder="Shares"
                  value={units}
                  onChange={(e) => edit(i, { units: e.target.value.trim() })}
                />
              </div>
              {errors[i] && <p className="error">{errors[i]}</p>}
            </div>
          ))}
          <div className="between split-tools">
            {rows.length < 50 && (
              <button className="text" onClick={() => setRows([...rows, blank])}>
                <Plus />
                Add recipient
              </button>
            )}
            {amount >= step * BigInt(rows.length) && (
              <button className="text" onClick={divide}>
                Divide evenly
              </button>
            )}
          </div>
          <div className="between split-total" aria-live="polite">
            <span>
              {shares(total)} {name} allocated
            </span>
            <b>
              {shares(remaining < 0n ? -remaining : remaining)} {name}{' '}
              {remaining < 0n ? 'over' : 'left'}
            </b>
          </div>
          <label className="cover-fees">
            <input type="checkbox" checked={cover} disabled={!affordable} onChange={(e) => setCover(e.target.checked)} />
            <span>Cover their claim fees
              <small>
                {cover
                  ? compact(shares(fees!)) + ' HYPE. They keep what’s left over.'
                  : (fee && !affordable ? 'You don’t have enough HYPE for this. ' : '') +
                    'Your teammates will need a little HYPE of their own to claim.'}
              </small>
            </span>
          </label>
          <button
            className="primary"
            disabled={!valid || !!busy}
            onClick={() =>
              setReview({
                amount,
                claimed,
                request: toHex(crypto.getRandomValues(new Uint8Array(32))),
                deadline: view.now + 7 * 86400,
              })
            }
          >
            Review split
          </button>
        </>
      )}
    </section>
  )
}
