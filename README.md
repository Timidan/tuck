# Tuck

Pay a team in USDC and a [Montra basket](https://composites.montramarkets.xyz/) together. One HYPE transaction buys both, reserves each person’s share and covers their claim fees. Each person chooses how to take their share, all at once or in monthly installments.

**[Open Tuck](https://tuck.timidan.xyz)** · **[See the first real payout](https://tuck.timidan.xyz/#receipt/1)** · **[Watch the 38-second demo](https://tuck.timidan.xyz/demo.mp4)**

None of them needs a wallet.

## Live on Elysium

Tuck launched on Elysium, chain 99901, on 22 December 2026. The same day, payout #1 paid three wallets in one transaction and all three claimed.

![Payout #1: three wallets paid in USDC and BEDROCK, with what each one took](docs/payout-1.png)

| Step | What happened | Transaction |
|---|---|---|
| Launch | Contract [`0xf1ee…6e97`](https://elysium.kinetiq.xyz/address/0xf1ee569a62d78680cfafdf3242795eab21c76e97) created | [`0x0dd6…9d97`](https://elysium.kinetiq.xyz/tx/0x0dd65e00e69a939b885104c1385dc1c3758650ac64bdca75e18c545775e59d97) |
| Payout #1 | A new composite of 1 USDC and 0.01 BEDROCK per share, split 0.4, 0.3 and 0.3 | [`0xf5f6…04b9`](https://elysium.kinetiq.xyz/tx/0xf5f6ee2662427d2bb6aa362607771b9bc6dab1360899e6a6227cfb5b7ddf04b9) |
| Claim | `0xDcfa…3270` took 0.3 USDC and 0.003 BEDROCK | [`0x9b09…d6ca`](https://elysium.kinetiq.xyz/tx/0x9b09179d53c052581588329592aaf4eda6808e60a973d850e7c1473e4417d6ca) |
| Claim | `0x86F7…1200` unpacked every token: USDC, MONTRA, WHYPE and KNTQ | [`0xb64e…2fc6`](https://elysium.kinetiq.xyz/tx/0xb64e50c81204ce6bd54c7d0994265b0a20b86fec6f27aac1c0625e492b842fc6) |
| Claim | `0x9671…F5eD` took 0.4 USDC and 0.004 BEDROCK | [`0xbbc5…c92f`](https://elysium.kinetiq.xyz/tx/0xbbc5e0a13baee17fabcfb4a734e163b1af636e2c0898c49898a2a45f3573c92f) |

- **Nobody needed gas.** All three wallets held 0 HYPE before the payout. Each received 0.000705 HYPE with it, and claiming cost them between 0.000109 and 0.000207.
- **Unused HYPE came back.** The purchase spent 0.017197 HYPE and returned 0.000172 to the sender in the same transaction.

## Why composites

Each custom payout is a composite that holds another composite. [TUCK](https://elysium.kinetiq.xyz/address/0xDfbb9B6bf53803789697EdBAd129690d0A9fcF5B) from payout #1 holds USDC and BEDROCK, and BEDROCK holds MONTRA, WHYPE and KNTQ. Each person opens only the layers they want: keep the package, open one layer, or open both.

Sending USDC and BEDROCK’s three tokens to three people separately would take 12 transfers. Tuck uses one transaction.

## How a payout works

Send starts with **USDC + basket**. Set how much USDC and how many BEDROCK, MEGACAP, COMPUTE or ELON shares belong in each share of the payout. Each new package is a separate Montra composite, named TUCK in wallets. Check its address and contents, since the symbol alone does not identify a package.

- **Pay with HYPE** buys the basket shares through CompositeZapV3 and the USDC through the fixed HYPE/USDC pool. Tuck creates a composite, mints the shares, reserves the full allocation and refunds unused HYPE in the same transaction. The sender needs no USDC, basket shares or separate approvals.
- **Choose the amounts.** A new package requires at least one share in total. Each share contains at least 1 USDC and 0.000000000001 basket shares. USDC supports up to three decimal places per share and the basket up to 15. Montra permanently locks an extra 0.001 share at creation. For ten shares of 10 USDC and one BEDROCK each, the purchase covers 100.01 USDC and 10.001 BEDROCK. The team receives all ten shares.
- **Cover their claim fees** is on by default. The payout sends each person three times the gas of the most expensive claim at the current gas price, multiplied by the number of installments. They can claim from an empty wallet and keep what is left over. If a recipient is a contract that refuses HYPE, their part returns to the sender.
- **Choose the schedule.** One-time payouts expire after 1–30 days. Monthly payouts release 2–12 installments every 30 days, starting 30 days after funding. The sender cannot cancel or recover a monthly payout, and its claims never expire. Each cumulative release rounds down to the smallest precise split of both assets. Any remainder unlocks by the final installment.
- **Claim.** Keep the shares, take the USDC and basket, or unpack both layers into USDC and every underlying token. Check the amounts before signing. The market value can change.
- **Split with your team** assigns all currently available shares to a new payout without opening or selling them. The person splitting sets the allocations and can cover the claim fees. Teammates have seven days to claim, after which the person who split can recover any unclaimed shares. Future installments stay with the original recipient. A recipient who already kept their shares can send them again from Wallet without paying another creation lock.
- **Public receipt.** `#receipt/<payout number>` shows who was paid, what each person chose and received, and the HYPE spent, returned and sent for claim fees. It needs no wallet.

## Try it

1. [Try a payout](https://tuck.timidan.xyz/#try) to change the amounts, split and claim choices with live estimates from Elysium. No wallet needed.
2. [Send](https://tuck.timidan.xyz/#send) shows the live HYPE cost before you connect. Add up to 50 wallets by hand or import a CSV of `address,shares`.
3. Connect a wallet holding HYPE, review the payout and sign once. Share the payout link with the people you paid.

## Run it locally

Use Node.js 22.13 or newer and npm.

```sh
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:5173/). It reads [Montra’s public RPC](https://rpc.montramarkets.xyz). To build the live version, pass the launch transaction. The build checks the chain, receipt, deployed code, factory and baskets, and stops if any check fails.

```sh
TUCK_DEPLOYMENT_TX=0x0dd65e00e69a939b885104c1385dc1c3758650ac64bdca75e18c545775e59d97 npm run build
```

Without that hash, the build is a read-only planner.

To sign payouts without spending real funds, install [Foundry](https://getfoundry.sh/) and run `npm run sandbox`. It starts [a local fork of Elysium](http://127.0.0.1:5175/#send) at `http://127.0.0.1:18555`, chain ID `31337`. Balances come from the pinned block, so use an address that holds HYPE. Nothing done there reaches Elysium.

## HYPE quotes and refunds

Review simulates the full payout over the public RPC, including the recipient list and note. Tuck uses [Montra’s CompositeZapV3](https://composites.montramarkets.xyz/docs/integrate#buy-with-hype-zapin) with fixed pool routes for the four supported baskets. The estimate covers those routes only. If a pool cannot fill your order, reduce the size or use shares.

Each quote lasts five minutes of chain time. Tuck caps each asset at 1% above its quoted cost, rounded down to whole wei. The wallet sends the sum of those caps plus the claim fees. The escrow verifies the exact shares received and refunds unused HYPE to the sender within the purchase. If a price exceeds its cap, the quote lapses or the wallet refuses the refund, the entire payout reverts. A reverted transaction can still cost gas. Receipts show the actual HYPE spent, returned and sent for claim fees. After a one-time payout expires, the sender recovers any unclaimed **shares**.

## Contract

[Tuck.sol](contracts/Tuck.sol) has no owner and no upgrade path. It takes no constructor arguments and uses Montra’s factory, zap and pool routes. It accepts Bedrock, Megacap, Compute, Elon and packages created through Tuck. Use `fund` for shares, `fundWithHype` for HYPE or `fundPackage` for USDC and a basket. A direct token transfer creates no allocation and has no recovery function.

- **Fund** assigns positive amounts to 1–50 distinct wallets other than the sender, escrow, factory, zap, pool manager, registered composites, USDC or any constituent of the four supported baskets. Tuck also excludes addresses from zero through `0xffff` to avoid system and burn addresses. Verify that each address can claim before you fund a vested payout. For a one-time payout the deadline must be in the future and within 30 days. Vested payouts have no deadline. Share amounts, recipients and the note become public. The public RPC sees these details during simulation. For share deposits, a different nonzero approval is cleared before setting the exact new amount.
- **Claim** takes intact shares or redeems with a positive minimum for every constituent. No asset is skipped. If redemption fails, the recipient can still take intact shares before the deadline. At or after a one-time payout’s deadline only the sender can recover unclaimed shares. Vested shares remain claimable. For installments, `claimAmount` and `redistribute` take the amount already claimed at review time as `expectedClaimed`. If another claim or split settles first, review the new balance before signing again.
- **If a wallet loses its response**, check the original request and wallet history before starting a new payout. Review any unused approvals under Wallet.

## Tests

```sh
npm test
npm run test:fork
```

`npm test` runs offline with Foundry against an isolated contract fixture in `test/`. `npm run test:fork` runs the contract against current Montra pools on a private fork: a HYPE purchase with price protection and refund, a USDC and BEDROCK package with two installments, early and stale claim rejections, all three claim choices, a second payout to teammates, claims from empty wallets and fees for 50 people.

`npm run preflight` compiles the contract and checks Montra’s registry, factory, zap and basket code on Elysium. It takes no key and sends nothing.

## Artwork

The Montra mark and wordmark come from [Montra Markets](https://montramarkets.xyz/). Basket and token artwork comes from [Montra Composites](https://composites.montramarkets.xyz/). Tuck serves these assets locally.
