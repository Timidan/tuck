import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPublicClient, getAddress, http, numberToHex, parseAbi, parseEventLogs, walletActions } from 'viem'
import { foundry } from 'viem/chains'
import { startSandbox } from './sandbox.mjs'

const factory = '0x8263e6da770ee872c48a57e934fc633f519205ab'
const token = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function assets() view returns (address[])',
  'function previewRedeem(uint256) view returns (uint256[])',
])

test('one funded payout delivers shares, underlying assets and the unclaimed remainder', async t => {
  const { abi, bytecode, runtime } = JSON.parse(readFileSync(new URL('../.local/Tuck.json', import.meta.url)))
  const port = 18548
  const sandbox = await startSandbox({ port })
  t.after(() => sandbox.process.kill('SIGTERM'))
  const [sender, holder, redeemer, lateRecipient] = sandbox.accounts
  const [basket] = sandbox.baskets
  const client = createPublicClient({
    chain: foundry, transport: http('http://127.0.0.1:' + port), cacheTime: 0, pollingInterval: 100,
  }).extend(walletActions)
  assert.equal(await client.getChainId(), 31337)
  const confirmed = async pending => {
    const receipt = await client.waitForTransactionReceipt({ hash: await pending })
    assert.equal(receipt.status, 'success')
    return receipt
  }
  // Simulate creation and use its return value only in this disposable EVM.
  const escrow = '0x00000000000000000000000000000000000070cc'
  assert.equal((await client.call({ data: bytecode, account: sender })).data, runtime)
  await client.request({ method: 'anvil_setCode', params: [escrow, runtime] })
  const read = (address, functionName, ...args) =>
    client.readContract({ address, abi: address === escrow ? abi : token, functionName, args })
  const send = (account, functionName, ...args) =>
    confirmed(client.writeContract({ address: escrow, abi, account, functionName, args }))
  const errors = parseAbi(['error UnderMin(address asset,uint256 amount,uint256 min)'])
  const simulate = (account, functionName, ...args) => client.simulateContract({
    account, address: escrow, abi: [...abi, ...errors], functionName, args,
  })
  const events = (receipt, eventName) => parseEventLogs({
    abi, eventName, logs: receipt.logs.filter(log => log.address === escrow),
  }).map(log => log.args)
  const delivery = (recipient, asset, amount) => ({
    id: 1n, recipient: getAddress(recipient), asset: getAddress(asset), amount,
  })
  const balance = account => read(basket, 'balanceOf', account)
  const amounts = [1n, 2n, 3n].map(n => n * 10n ** 18n)
  const total = amounts.reduce((a, b) => a + b)
  const original = await balance(sender)
  const deadline = (await client.getBlock()).timestamp + 3600n
  const requestId = '0x' + 'ab'.repeat(32)
  const validate = recipient => simulate(sender, 'validatePayout', {
    composite: basket, recipients: [recipient], amounts: [total], deadline, note: '', request: requestId, periods: 0,
  })
  assert.equal((await validate(holder)).result, total)
  await assert.rejects(validate('0x0000000000000000000000000000000000000001'), /InvalidRecipient/)
  await confirmed(client.writeContract({
    account: sender, address: basket, abi: token, functionName: 'approve', args: [escrow, total],
  }))
  const payout = [basket, [holder, redeemer, lateRecipient], amounts, deadline, 'Thank you', requestId]
  assert.equal(await read(escrow, 'factory'), getAddress(factory))
  for (const address of sandbox.baskets) assert.equal(await read(escrow, 'supported', address), true)
  const check = (token, who, until) => simulate(sender, 'fund', token, [who], [1n], until, '', requestId)
  await assert.rejects(check(basket, sender, deadline), /InvalidRecipient/)
  await assert.rejects(check(basket, basket, deadline), /InvalidRecipient/)
  await assert.rejects(check(factory, holder, deadline), /NotComposite/)
  await assert.rejects(check(basket, holder, deadline + 30n * 86400n), /DeadlineTooFar/)
  assert.equal(await read(escrow, 'count'), 0n)
  assert.equal(await balance(escrow), 0n)
  const funded = await send(sender, 'fund', ...payout)
  assert.deepEqual(events(funded, 'Funded'), [{
    id: 1n, sender: getAddress(sender), composite: getAddress(basket), shares: total, requestId,
  }])
  assert.deepEqual(events(funded, 'Allocated'), payout[1].map((recipient, i) => ({
    id: 1n, recipient: getAddress(recipient), shares: amounts[i],
  })))
  assert.equal(await read(escrow, 'fundedByRequest', sender, requestId), 1n)
  assert.equal(await read(escrow, 'fundedByRequest', holder, requestId), 0n)
  assert.equal(await balance(escrow), total)
  assert.equal(await balance(sender), original - total)

  const initial = await balance(holder)
  const kept = await send(holder, 'claim', 1n, false, [])
  assert.equal(await balance(holder), initial + amounts[0])
  assert.deepEqual(events(kept, 'Delivered'), [delivery(holder, basket, amounts[0])])
  const assets = await read(basket, 'assets')
  const minimums = await read(basket, 'previewRedeem', amounts[1])
  const holdings = () => Promise.all(assets.map(asset => read(asset, 'balanceOf', redeemer)))
  const before = await holdings()

  await t.test('retries and invalid claims leave the original payout untouched', async () => {
    await assert.rejects(simulate(sender, 'fund', ...payout), /AlreadyFunded/)
    await assert.rejects(simulate(sender, 'claim', 1n, false, []), /NotRecipient/)
    await assert.rejects(simulate(sender, 'reclaim', 1n), /NotExpired/)
    await assert.rejects(simulate(holder, 'claim', 1n, false, []), /AlreadyClaimed/)
    await assert.rejects(simulate(redeemer, 'claim', 1n, true, minimums.map(n => n + 1n)), /UnderMin/)
    assert.deepEqual((await read(escrow, 'getPayout', 1n))[6], [1, 0, 0])
  })

  // Set slightly lower floors so a receipt that echoed them would fail.
  const opened = await send(redeemer, 'claim', 1n, true, minimums.map(n => n - 1n))
  const received = (await holdings()).map((n, i) => n - before[i])
  assert.deepEqual(received, minimums)
  assert.deepEqual(events(opened, 'Delivered'), assets.map((asset, i) => delivery(redeemer, asset, received[i])))
  assert.equal(await balance(escrow), amounts[2])
  await client.request({ method: 'evm_setNextBlockTimestamp', params: [numberToHex(deadline)] })
  await client.request({ method: 'evm_mine', params: [] })
  assert.equal((await client.getBlock()).timestamp, deadline)
  await assert.rejects(simulate(lateRecipient, 'claim', 1n, false, []), /Expired/)
  await assert.rejects(simulate(lateRecipient, 'reclaim', 1n), /NotSender/)
  await simulate(sender, 'reclaim', 1n)
  const returned = await send(sender, 'reclaim', 1n)
  assert.deepEqual(events(returned, 'Delivered'), [delivery(sender, basket, amounts[2])])
  await assert.rejects(simulate(sender, 'reclaim', 1n), /NothingToReclaim/)
  assert.equal(await balance(sender), original - amounts[0] - amounts[1])
  assert.equal(await balance(escrow), 0n)
  assert.deepEqual((await read(escrow, 'getPayout', 1n))[6], [1, 2, 3])
})
