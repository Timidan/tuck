import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createPublicClient, erc20Abi, http, parseAbi, parseEther, parseEventLogs, toHex, walletActions } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import solc from 'solc'
import { launch } from '../scripts/sandbox/node.mjs'
import catalog from '../src/baskets.json' with { type: 'json' }

// Opt in separately from the offline tests. Only the throwaway Anvil process
// reads upstream state. All keys, balances and writes stay on loopback.
const wallet = () => privateKeyToAccount(generatePrivateKey())
const { address: basket, assets } = catalog.baskets[0]
async function fork(t, port, initial, gasPrice = 0n) {
  const child = await launch(port, [
    '--fork-url', 'https://rpc.montramarkets.xyz', '--no-storage-caching', '--gas-price', String(gasPrice), '--base-fee', String(gasPrice),
  ])
  t.after(() => child.kill('SIGTERM'))
  const c = createPublicClient({
    chain: foundry, cacheTime: 0,
    transport: http('http://127.0.0.1:' + port, { timeout: 150000, retryCount: 0, fetchOptions: { redirect: 'error' } }),
  }).extend(walletActions)
  assert.equal(await c.getChainId(), 31337)
  const rpc = (method, ...params) => c.request({ method, params })
  const sender = wallet()
  const escrow = wallet()
  const { abi, runtime } = JSON.parse(readFileSync(new URL('../.local/Tuck.json', import.meta.url)))
  const balance = (address, owner) => c.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })
  await rpc('anvil_setCode', escrow.address, runtime)
  await rpc('anvil_setBalance', sender.address, toHex(initial))
  await rpc('evm_mine')
  const { number, timestamp } = await c.getBlock()
  t.diagnostic('Elysium fork block ' + (number - 1n))
  for (const token of [basket, ...assets.map((a) => a.address)]) assert.equal(await balance(token, sender.address), 0n)
  async function send(call) {
    const hash = await c.writeContract({ address: escrow.address, abi, type: 'legacy', gasPrice, gas: 5000000n, ...call })
    for (let i = 0; i < 300 && !(await rpc('eth_getTransactionReceipt', hash)); i++) await delay(200)
    const receipt = await c.getTransactionReceipt({ hash })
    assert.equal(receipt.status, 'success')
    return receipt
  }
  return { c, rpc, abi, escrow, sender, timestamp, balance, send }
}

test('a HYPE-only sender funds exact Bedrock shares and gets the excess back', async (t) => {
  const initial = parseEther('2')
  const { c, abi, escrow, sender, timestamp, balance, send } = await fork(t, 18558, initial)
  const recipient = wallet()
  const amount = parseEther('1')
  const args = [basket, [recipient.address], [amount], timestamp + 86400n, '', toHex(1n, { size: 32 })]
  const buy = (caps, value) => ({
    account: sender, address: escrow.address, abi, functionName: 'fundWithHype',
    args: [...args, caps, timestamp + 300n, 0n], value,
  })
  const { result: [, spent] } = await c.simulateContract(buy(assets.map(() => initial), initial))
  const caps = spent.map((n) => n + n / 100n)
  const max = caps.reduce((a, b) => a + b)
  const cost = spent.reduce((a, b) => a + b)
  const low = [spent[0] - 1n, ...caps.slice(1)]
  await assert.rejects(c.simulateContract(buy(low, low.reduce((a, b) => a + b))), /revert/i)
  const { logs } = await send(buy(caps, max))
  const [payment] = parseEventLogs({ abi, logs, eventName: 'HypePaid' })
  assert.deepEqual(payment.args, { id: 1n, sender: sender.address, spent: cost, refunded: max - cost })
  assert.equal(await c.getBalance({ address: sender.address }), initial - cost)
  assert.equal(await c.getBalance({ address: escrow.address }), 0n)
  assert.equal(await balance(basket, escrow.address), amount)
  await send({ account: recipient, address: escrow.address, abi, functionName: 'claim', args: [1n, false, []] })
  assert.equal(await balance(basket, recipient.address), amount)
  assert.equal(await balance(basket, escrow.address), 0n)
})

test('HYPE buys a vested USDC and Bedrock package that recipients can keep, unpack or split again', async (t) => {
  const initial = parseEther('8')
  const { c, rpc, abi, escrow, sender, timestamp, balance, send } = await fork(t, 18559, initial)
  const usdc = '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65'
  assert.equal(await balance(usdc, sender.address), 0n)
  const [alice, bob, carol] = [wallet(), wallet(), wallet()]
  const unit = parseEther('1')
  const cash = 10_000_000n
  const contract = { address: escrow.address, abi }
  const buy = (caps, value) => ({
    ...contract, account: sender, functionName: 'fundPackage', value,
    args: [basket, [alice.address, bob.address, carol.address], [5n * unit, 3n * unit, 2n * unit],
      0n, 'Rewards', toHex(1n, { size: 32 }), 2, cash, unit, caps, timestamp + 300n, 0n],
  })
  const { result: [id, spent] } = await c.simulateContract(buy(Array(assets.length + 1).fill(initial), initial))
  const caps = spent.map(n => n + n / 100n)
  const maximum = caps.reduce((a, b) => a + b)
  const { logs, gasUsed } = await send(buy(caps, maximum))
  const [{ args: { spent: cost, refunded } }] = parseEventLogs({ abi, logs, eventName: 'HypePaid' })
  assert.ok(cost > 0n && cost <= maximum)
  assert.equal(refunded, maximum - cost)
  const outer = parseEventLogs({ abi, logs, eventName: 'Funded' })[0].args.composite
  assert.equal(await c.getBalance({ address: sender.address }), initial - cost)
  assert.equal(await c.getBalance({ address: escrow.address }), 0n)
  assert.equal(await balance(outer, escrow.address), 10n * unit)
  assert.equal(await balance(usdc, outer), 100_010_000n) // 10 units plus the 0.001 locked seed
  assert.equal(await balance(basket, outer), parseEther('10.001'))

  const claim = (account, payout, amount, mode, minimums = []) => ({
    ...contract, account, functionName: 'claimAmount', args: [payout, 0n, amount, mode, minimums],
  })
  const vesting = () => c.readContract({ ...contract, functionName: 'vesting', args: [id] })
  const [start, periods] = await vesting()
  assert.equal(periods, 2)
  const day = async n => {
    await rpc('evm_setNextBlockTimestamp', toHex(start + BigInt(n) * 86400n))
    await rpc('evm_mine')
  }
  const half = parseEther('2.5')
  const keep = claim(alice, id, half, 1)
  await assert.rejects(c.simulateContract(keep), /revert/i)
  await day(30)
  await send(keep)
  assert.equal(await balance(outer, alice.address), half)
  await day(60)
  // Same quantity as day 30, but a different installment.
  await assert.rejects(c.simulateContract(keep), /NotAvailable/)
  await send(claim(bob, id, 3n * unit, 2, [3n * unit, 3n * cash]))
  assert.equal(await balance(usdc, bob.address), 3n * cash)
  assert.equal(await balance(basket, bob.address), 3n * unit)
  const inner = await c.readContract({
    address: basket, abi: parseAbi(['function previewRedeem(uint256) view returns (uint256[])']),
    functionName: 'previewRedeem', args: [2n * unit],
  })
  await send(claim(carol, id, 2n * unit, 4, [2n * cash, ...inner]))
  assert.equal(await balance(usdc, carol.address), 2n * cash)
  assert.deepEqual(await Promise.all(assets.map(a => balance(a.address, carol.address))), inner)

  const split = await send({
    account: alice, functionName: 'redistribute',
    args: [id, half, [bob.address, carol.address], [unit, half - unit], start + 67n * 86400n, '', toHex(2n, { size: 32 })],
  })
  const child = parseEventLogs({ abi, logs: split.logs, eventName: 'Funded' })[0].args.id
  assert.deepEqual((await vesting())[2], [5n * unit, 3n * unit, 2n * unit])
  await send(claim(bob, child, unit, 1))
  await send(claim(carol, child, half - unit, 1))
  assert.equal(await balance(outer, bob.address), unit)
  assert.equal(await balance(outer, carol.address), half - unit)
  assert.equal(await balance(outer, escrow.address), 0n)
  t.diagnostic('HYPE paid ' + cost + ' wei before gas (' + gasUsed + ' units), nested shares ' + outer)
})

// Real gas prices from here on, so an empty wallet cannot act until its claim fee arrives.
const price = 1_000_000_000n
const usdc = '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65'

// Accepts HYPE only if calling back into Tuck failed with Reentered.
function reentrant() {
  const content = `interface T { error Reentered(); function claim(uint256, bool, uint256[] calldata) external; }
    contract R { receive() external payable {
      (bool ok, bytes memory why) = msg.sender.call(abi.encodeCall(T.claim, (1, false, new uint256[](0))));
      require(!ok && bytes4(why) == T.Reentered.selector);
    } }`
  const settings = { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { a: { R: ['evm.deployedBytecode.object'] } } }
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { a: { content } }, settings })))
  return '0x' + out.contracts.a.R.evm.deployedBytecode.object
}

test('empty wallets claim alone on the HYPE that the sender included', async (t) => {
  const initial = parseEther('20')
  const { c, rpc, abi, escrow, sender, timestamp, balance, send } = await fork(t, 18560, initial, price)
  const contract = { address: escrow.address, abi }
  const hype = (address) => c.getBalance({ address })
  const [alice, bob, carol, refuses, reenters, dave] = Array.from({ length: 6 }, wallet)
  await rpc('anvil_setCode', refuses.address, '0x5f5ffd')
  await rpc('anvil_setCode', reenters.address, reentrant())
  const people = [alice, bob, carol, refuses, reenters, dave].map((a) => a.address)
  for (const address of people) assert.equal(await hype(address), 0n)
  const unit = parseEther('1')
  const fee = parseEther('0.002')
  const fees = fee * 6n
  const buy = (caps, value) => ({
    ...contract, account: sender, functionName: 'fundPackage', value,
    args: [basket, people, people.map(() => unit), timestamp + 86400n, '', toHex(1n, { size: 32 }), 0,
      10_000_000n, unit, caps, timestamp + 300n, fee],
  })
  const { result: [id, spent] } = await c.simulateContract(buy(Array(assets.length + 1).fill(parseEther('8')), parseEther('8') + fees))
  const caps = spent.map((n) => n + n / 100n)
  const budget = caps.reduce((a, b) => a + b)
  // The fees come out first, so a value that covers only the purchase is refused.
  await assert.rejects(c.simulateContract(buy(caps, fees - 1n)), /InvalidPurchase/)
  await assert.rejects(c.simulateContract(buy(caps, budget + fees + 1n)), /InvalidPurchase/)
  const { logs, gasUsed, effectiveGasPrice } = await send(buy(caps, budget + fees))
  const [{ args: paid }] = parseEventLogs({ abi, logs, eventName: 'HypePaid' })
  const [{ args: covered }] = parseEventLogs({ abi, logs, eventName: 'ClaimFeesSent' })
  assert.deepEqual(covered, { id, each: fee, total: fee * 5n })
  assert.equal(paid.spent, spent.reduce((a, b) => a + b))
  assert.equal(paid.spent + paid.refunded + covered.total, budget + fees)
  assert.equal(await hype(sender.address), initial - paid.spent - covered.total - gasUsed * effectiveGasPrice)
  assert.equal(await hype(escrow.address), 0n)
  assert.deepEqual(await Promise.all(people.map(hype)), [fee, fee, fee, 0n, fee, fee])
  const states = async () => (await c.readContract({ ...contract, functionName: 'getPayout', args: [id] }))[6]
  assert.deepEqual(await states(), [0, 0, 0, 0, 0, 0])

  const outer = parseEventLogs({ abi, logs, eventName: 'Funded' })[0].args.composite
  const inner = await c.readContract({
    address: basket, abi: parseAbi(['function previewRedeem(uint256) view returns (uint256[])']),
    functionName: 'previewRedeem', args: [unit],
  })
  for (const [account, mode, minimums] of [
    [alice, 1, []], [bob, 2, [unit, 10_000_000n]], [carol, 4, [10_000_000n, ...inner]],
  ]) {
    const receipt = await send({ ...contract, account, functionName: 'claimAmount', args: [id, 0n, unit, mode, minimums], gas: 1000000n })
    assert.equal(await hype(account.address), fee - receipt.gasUsed * price)
    t.diagnostic('claim choice ' + mode + ' used ' + receipt.gasUsed + ' gas')
  }
  assert.deepEqual(await states(), [1, 2, 4, 0, 0, 0])
  assert.equal(await balance(outer, alice.address), unit)
  assert.equal(await balance(usdc, bob.address), 10_000_000n)
  assert.equal(await balance(basket, bob.address), unit)
  assert.deepEqual(await Promise.all(assets.map((a) => balance(a.address, carol.address))), inner)

  // A payout from existing shares can carry claim fees too.
  await rpc('anvil_setBalance', alice.address, toHex(unit))
  await send({ account: alice, address: outer, abi: erc20Abi, functionName: 'approve', args: [escrow.address, unit] })
  const friends = [wallet().address, refuses.address]
  const share = (value) => ({ ...contract, account: alice, functionName: 'fund', value,
    args: [outer, friends, [unit / 2n, unit / 2n], timestamp + 86400n, '', toHex(2n, { size: 32 })] })
  await assert.rejects(c.simulateContract(share(3n)), /InvalidPurchase/)
  const had = await hype(alice.address)
  const passed = await send(share(fee * 2n))
  assert.deepEqual(await Promise.all(friends.map(hype)), [fee, 0n])
  assert.equal(await hype(alice.address), had - fee - passed.gasUsed * price)

  // So can a split. Two empty teammates claim alone and a refused fee comes back.
  await rpc('anvil_setBalance', dave.address, toHex(unit))
  const team = [wallet(), wallet()]
  const split = (value) => ({ ...contract, account: dave, functionName: 'redistribute', value,
    args: [id, 0n, [...team.map((a) => a.address), refuses.address], [unit / 5n * 2n, unit / 5n * 2n, unit / 5n],
      timestamp + 86400n, '', toHex(3n, { size: 32 })] })
  await assert.rejects(c.simulateContract(split(4n)), /InvalidPurchase/)
  const parted = await send(split(fee * 3n))
  const [{ args: child }] = parseEventLogs({ abi, logs: parted.logs, eventName: 'ClaimFeesSent' })
  assert.deepEqual([child.each, child.total], [fee, fee * 2n])
  assert.equal(await hype(dave.address), unit - fee * 2n - parted.gasUsed * price)
  assert.equal(await hype(refuses.address), 0n)
  for (const account of team) {
    assert.equal(await hype(account.address), fee)
    await send({ ...contract, account, functionName: 'claimAmount', args: [child.id, 0n, unit / 5n * 2n, 1, []], gas: 1000000n })
    assert.equal(await balance(outer, account.address), unit / 5n * 2n)
  }
  assert.equal(await hype(escrow.address), 0n)
})

test('50 people get claim fees that last through every installment', async (t) => {
  const initial = parseEther('40')
  const { c, rpc, abi, escrow, sender, timestamp, send } = await fork(t, 18561, initial, price)
  const contract = { address: escrow.address, abi }
  const people = Array.from({ length: 50 }, wallet)
  const unit = parseEther('1')
  const fee = parseEther('0.004')
  // Load every address in parallel. A cold fork would fetch them one by one inside the call.
  await Promise.all(people.flatMap(({ address }) => [
    c.getBalance({ address }), c.getCode({ address }),
    c.readContract({ address: catalog.factory, abi: parseAbi(['function isComposite(address) view returns (bool)']), functionName: 'isComposite', args: [address] }),
  ]))
  const buy = (caps, value) => ({
    ...contract, account: sender, functionName: 'fundPackage', value, gas: 30000000n,
    args: [basket, people.map((p) => p.address), people.map(() => unit / 10n), 0n, '', toHex(1n, { size: 32 }), 2,
      10_000_000n, unit, caps, timestamp + 300n, fee],
  })
  const { result: [id, spent] } = await c.simulateContract(buy(Array(assets.length + 1).fill(parseEther('8')), parseEther('8') + fee * 50n))
  const caps = spent.map((n) => n + n / 100n)
  const { gasUsed } = await send(buy(caps, caps.reduce((a, b) => a + b) + fee * 50n))
  t.diagnostic('50 recipients with claim fees used ' + gasUsed + ' gas')
  const cost = spent.reduce((a, b) => a + b)
  assert.equal(await c.getBalance({ address: sender.address }), initial - cost - fee * 50n - gasUsed * price)
  assert.equal(await c.getBalance({ address: escrow.address }), 0n)
  const last = people.at(-1)
  assert.equal(await c.getBalance({ address: last.address }), fee)
  const [start] = await c.readContract({ ...contract, functionName: 'vesting', args: [id] })
  for (const n of [1n, 2n]) {
    await rpc('evm_setNextBlockTimestamp', toHex(start + n * 30n * 86400n))
    await rpc('evm_mine')
    await send({ ...contract, account: last, functionName: 'claimAmount', gas: 1000000n,
      args: [id, (n - 1n) * unit / 20n, unit / 20n, 1, []] })
  }
  assert.ok(await c.getBalance({ address: last.address }) > 0n)
  assert.equal((await c.readContract({ ...contract, functionName: 'getPayout', args: [id] }))[6].at(-1), 1)
})
