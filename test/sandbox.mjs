import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPublicClient, encodeFunctionData, http, numberToHex, parseAbi } from 'viem'
import { launch } from '../scripts/sandbox/node.mjs'

const abi = parseAbi(['function balanceOf(address) view returns (uint256)'])
const initialShares = 12n * 10n ** 18n

// Offline contract tests only. Never imported by the app or its launcher.
export async function startSandbox({ port }) {
  const { baskets, block, contracts } = JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url)))
  const child = await launch(port, [], { accounts: 4 })
  const client = createPublicClient({
    transport: http('http://127.0.0.1:' + port, { batch: true, retryCount: 0 }),
  })
  const request = (method, ...params) => client.request({ method, params })
  try {
    assert.equal(await client.getChainId(), 31337)
    const accounts = await request('eth_accounts')
    assert.equal(accounts.length, 4)
    const sandbox = { process: child, accounts, baskets, block, addresses: Object.keys(contracts) }
    await Promise.all(
      Object.entries(contracts).flatMap(([address, { code, storage }]) => [
        request('anvil_setCode', address, code),
        ...Object.entries(storage).map(([key, value]) => request('anvil_setStorageAt', address, key, value)),
      ]),
    )
    // Give each local signer some existing shares. Leave the real supply and
    // reserves untouched so the underlying quantities per share stay accurate.
    await Promise.all(
      baskets.flatMap((to) =>
        accounts.map(async (from) => {
          const data = encodeFunctionData({ abi, functionName: 'balanceOf', args: [from] })
          const { accessList } = await request('eth_createAccessList', { to, data, from }, 'latest')
          const keys = accessList.find((item) => item.address === to)?.storageKeys
          assert.equal(keys?.length, 1, 'Unexpected Montra balance layout')
          await request('anvil_setStorageAt', to, keys[0], numberToHex(initialShares, { size: 32 }))
          const balance = await client.readContract({
            address: to,
            abi,
            functionName: 'balanceOf',
            args: [from],
          })
          assert.equal(balance, initialShares)
        }),
      ),
    )
    await request('evm_mine')
    return sandbox
  } catch (error) {
    child.kill('SIGTERM')
    throw error
  }
}
