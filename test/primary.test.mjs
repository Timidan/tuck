import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicClient, erc20Abi, http, parseAbi, walletActions } from 'viem'
import { foundry } from 'viem/chains'
import { startSandbox } from './sandbox.mjs'

const abi = [...erc20Abi, ...parseAbi([
  'function assets() view returns (address[])',
  'function previewRedeem(uint256) view returns (uint256[])',
  'function redeem(uint256,address,uint256,uint256[]) returns (uint256[])',
  'function previewMint(uint256) view returns (uint256[])',
  'function mint(uint256,address,uint256[]) returns (uint256[])',
])]

test('each local basket can mint a share from the tokens redeemed for two', async t => {
  const port = 18557
  const sandbox = await startSandbox({ port })
  t.after(() => sandbox.process.kill('SIGTERM'))
  const [account] = sandbox.accounts
  const client = createPublicClient({
    chain: foundry, transport: http('http://127.0.0.1:' + port), pollingInterval: 100,
  }).extend(walletActions)
  assert.equal(await client.getChainId(), 31337)
  assert.equal(sandbox.baskets.length, 4)
  const read = (address, functionName, ...args) => client.readContract({ address, abi, functionName, args })
  const send = async (address, functionName, ...args) => {
    const hash = await client.writeContract({ account, address, abi, functionName, args })
    assert.equal((await client.waitForTransactionReceipt({ hash })).status, 'success')
  }
  const balance = address => read(address, 'balanceOf', account)
  const share = 10n ** 18n

  for (const basket of sandbox.baskets) {
    const assets = await read(basket, 'assets')
    const holdings = () => Promise.all(assets.map(balance))
    const allowance = asset => read(asset, 'allowance', account, basket)
    const original = await balance(basket)
    const before = await holdings()
    const outputs = await read(basket, 'previewRedeem', 2n * share)
    await send(basket, 'redeem', 2n * share, account, 0n, outputs)
    const redeemed = await holdings()
    assert.equal(await balance(basket), original - 2n * share)
    assert.deepEqual(redeemed, before.map((n, i) => n + outputs[i]))

    const caps = await read(basket, 'previewMint', share)
    for (const [i, asset] of assets.entries()) {
      assert(caps[i] > 0n && caps[i] <= outputs[i])
      await send(asset, 'approve', basket, caps[i])
      assert.equal(await allowance(asset), caps[i])
    }
    await send(basket, 'mint', share, account, caps)
    assert.equal(await balance(basket), original - share)
    assert.deepEqual(await holdings(), redeemed.map((n, i) => n - caps[i]))
    for (const asset of assets) assert.equal(await allowance(asset), 0n)
  }
})
