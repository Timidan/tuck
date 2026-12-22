// Regenerate the offline fixture from a pinned fork. All RPC methods here target
// loopback. Only Anvil itself contacts Elysium, for public reads.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createPublicClient, encodeFunctionData, http, numberToHex, parseAbi, zeroAddress } from 'viem'
import { launch } from '../scripts/sandbox/node.mjs'

const block = 27_656_285
const rpc = 'https://rpc.elysium.kinetiq.xyz'
const factory = '0x8263e6da770ee872c48a57e934fc633f519205ab'
const baskets = [
  '0x78688be7f30a2c57614ea3ac62ad48bcc8c69806', // Bedrock
  '0xc76051ec06d24f434d8cca2929c90af32fee3a66', // Megacap
  '0x78dcc3cd151357faf207bdc126bef46ef5d01df1', // Compute
  '0x6b248cc3b33f9ca98bfe64fa2f46e18379c0caa4', // Elon
]
const abi = parseAbi([
  'function name() view returns (string)', 'function symbol() view returns (string)',
  'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)',
  'function assets() view returns (address[])', 'function claimMask() view returns (uint256)',
  'function isComposite(address) view returns (bool)', 'function balanceOf(address) view returns (uint256)',
  'function previewRedeem(uint256) view returns (uint256[])',
  'function redeem(uint256,address,uint256,uint256[]) returns (uint256[])',
])
const port = 18546
const node = await launch(port, ['--fork-url', rpc, '--fork-block-number', String(block), '--no-storage-caching'], {accounts:4})
const client = createPublicClient({ transport: http('http://127.0.0.1:' + port, { timeout: 120000, retryCount: 0 }) })
const request = (method, ...params) => client.request({ method, params })
const touched = new Map()
const units = 10n ** 18n

try {
  const [sender, recipient] = await request('eth_accounts')
  const header = await client.getBlock()
  assert.equal(Number(header.number), block)
  const read = (address, functionName, args = []) => client.readContract({ address, abi, functionName, args })

  // An access list reports the actual implementation, proxy and token storage
  // touched by a call. This avoids collecting unrelated users' balances.
  async function trace(to, functionName, args = []) {
    const data = encodeFunctionData({ abi, functionName, args })
    const response = await request('eth_createAccessList', { from: sender, to, data }, 'latest')
    assert(!response.error, functionName + ': ' + response.error)
    for (const { address, storageKeys } of response.accessList) {
      if (!touched.has(address)) touched.set(address, new Set())
      for (const key of storageKeys) touched.get(address).add(key)
    }
    return response.accessList.find(item => item.address === to)?.storageKeys
  }

  const tokens = new Set(baskets)
  const previews = {}
  const balanceSlots = {}
  await Promise.all(baskets.map(async basket => {
    assert(await read(factory, 'isComposite', [basket]))
    const assets = await read(basket, 'assets')
    for (const asset of assets) tokens.add(asset.toLowerCase())
    const [slot] = await trace(basket, 'balanceOf', [sender])
    balanceSlots[basket] = slot
    // Only on this local fork. Restore the original slot before capture.
    const original = await client.getStorageAt({ address: basket, slot })
    await request('anvil_setStorageAt', basket, slot, numberToHex(units, { size: 32 }))
    assert.equal(await read(basket, 'balanceOf', [sender]), units)
    const amounts = await read(basket, 'previewRedeem', [units])
    previews[basket] = amounts.map(String)
    await Promise.all([
      trace(factory, 'isComposite', [basket]), trace(basket, 'assets'),
      trace(basket, 'claimMask'), trace(basket, 'previewRedeem', [units]),
      trace(basket, 'redeem', [units, recipient, 0n, amounts]),
    ])
    await request('anvil_setStorageAt', basket, slot, original)
    console.log(await read(basket, 'symbol'), previews[basket])
  }))

  for (const token of tokens) {
    await Promise.all(['symbol', 'name', 'decimals', 'totalSupply'].map(fn => trace(token, fn)))
  }
  const contracts = {}
  for (const address of [...touched.keys()].sort()) {
    const code = await client.getCode({ address })
    if (!code || address === zeroAddress) continue
    const storage = {}
    for (const slot of [...touched.get(address)].sort()) {
      if (slot === balanceSlots[address]) continue
      const value = await client.getStorageAt({ address, slot })
      if (value && BigInt(value)) storage[slot] = value
    }
    contracts[address] = { code, storage }
  }
  const fixture = { chainId: 99901, block, hash: header.hash, factory, baskets, contracts }
  await writeFile(new URL('./fixture.json', import.meta.url), JSON.stringify(fixture, null, 2) + '\n')
  console.log('Captured', Object.keys(contracts).length, 'addresses from', header.hash)
} finally {
  node.kill('SIGTERM')
}
