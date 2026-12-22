// Public reads only. No key, signer, wallet client, transaction or RPC relay.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  createPublicClient,
  getContractAddress,
  http,
  isAddressEqual,
  isHash,
  keccak256,
  parseAbi,
  stringToHex,
} from 'viem'
import catalog from '../src/baskets.json' with { type: 'json' }

const registry = '0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7'
const zap = '0x8D92c4691A737840C7555Fc00FbbB84df5190490'
const implementation = '0x8a9a58A362e829E5fb4c2f6e206ae86093AcA5d5'
const abi = parseAbi([
  'function get(bytes32) view returns (address)',
  'function isComposite(address) view returns (bool)',
  'function factory() view returns (address)',
  'function zap() view returns (address)',
  'function wrapped() view returns (address)',
  'function poolManager() view returns (address)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function assets() view returns (address[])',
  'function previewRedeem(uint256) view returns (uint256[])',
])

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await preflight(process.env.TUCK_DEPLOYMENT_TX, process.env.TUCK_SHOWCASE_PAYOUT)
  } catch (error) {
    console.error(error.shortMessage ?? error.message)
    process.exitCode = 1
  }
}

export async function preflight(tx, chosen) {
  if (tx !== undefined && !isHash(tx)) throw Error('TUCK_DEPLOYMENT_TX must be a transaction hash')
  const artifact = JSON.parse(readFileSync('.local/Tuck.json', 'utf8'))
  const client = createPublicClient({
    transport: http('https://rpc.montramarkets.xyz', {
      batch: { batchSize: 10 },
      timeout: 15000,
      retryCount: 1,
      fetchOptions: { redirect: 'error' },
    }),
  })
  assert.equal(await client.getChainId(), 99901, 'Expected Elysium')
  const head = await client.getBlock()
  const blockNumber = head.number
  assert(
    head.hash && blockNumber > 0n && Math.abs(Date.now() / 1000 - Number(head.timestamp)) < 180,
    'Stale head',
  )
  const read = (address, functionName, ...args) =>
    client.readContract({ abi, address, functionName, args, blockNumber })
  const code = (address) => client.getCode({ address, blockNumber })
  const factory = await read(registry, 'get', stringToHex('compositeFactory', { size: 32 }))
  assert(isAddressEqual(catalog.factory, factory), 'Registry factory changed')
  const [registeredZap, manager, zapCode, zapManager, wrapped, zapWrapped] = await Promise.all([
    read(registry, 'get', stringToHex('compositeZap', { size: 32 })),
    read(registry, 'get', stringToHex('poolManager', { size: 32 })),
    code(zap),
    read(zap, 'poolManager'),
    read(factory, 'wrapped'),
    read(zap, 'wrapped'),
  ])
  assert.equal(registeredZap, zap, 'Registry zap changed')
  assert.equal(keccak256(zapCode), '0x77962559d2828ae008943b02d6e27b71bd2e4dfc508d3d933e16928a5e7815d9')
  assert.equal(zapManager, manager, 'Zap pool manager changed')
  assert.equal(manager, '0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1', 'Unexpected USDC pool manager')
  const usdc = '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65'
  assert.equal(await read(usdc, 'symbol'), 'USDC')
  assert.equal(await read(usdc, 'decimals'), 6)
  assert.equal(zapWrapped, wrapped, 'Incompatible wrapped HYPE')
  console.log('CompositeZapV3', zap, 'pool manager', manager)
  // Compare with the reviewed factory, implementation and EIP-1167 clones.
  assert.equal(
    keccak256(await code(factory)),
    '0x2838f71d9da34617ef2654f038f04bdcd519127e6d984f559be4c42c94f17247',
  )
  assert.equal(
    keccak256(await code(implementation)),
    '0x6023346f7b47727f5109add14f2021bf4a361e25295f0f2e5ca15e69cf56a437',
  )
  console.log('Elysium', String(blockNumber), head.hash, 'factory', factory)
  for (const { address, symbol, assets: expected } of catalog.baskets) {
    const [clone, registered, parent, name, decimals, assets, amounts] = await Promise.all([
      code(address),
      read(factory, 'isComposite', address),
      read(address, 'factory'),
      read(address, 'symbol'),
      read(address, 'decimals'),
      read(address, 'assets'),
      read(address, 'previewRedeem', 10n ** 18n),
    ])
    assert.equal(
      clone,
      '0x363d3d373d3d3d363d73' + implementation.slice(2).toLowerCase() + '5af43d82803e903d91602b57fd5bf3',
    )
    assert(registered && isAddressEqual(parent, factory) && symbol === name && decimals === 18, symbol)
    assert(assets.length >= 2 && assets.length <= 16 && amounts.length === assets.length, symbol)
    assert(
      assets.every((a, i) => BigInt(a) > (i ? BigInt(assets[i - 1]) : 0n) && amounts[i] > 0n),
      symbol,
    )
    assert.deepEqual(
      assets,
      expected.map((asset) => asset.address),
      'Basket contents changed',
    )
    await Promise.all(
      expected.map(async (asset) => {
        const [name, decimals] = await Promise.all([
          read(asset.address, 'symbol'),
          read(asset.address, 'decimals'),
        ])
        assert.equal(name, asset.symbol)
        assert.equal(decimals, asset.decimals)
      }),
    )
    console.log(symbol, address, assets.length, 'assets')
  }
  const { data } = await client.call({ data: artifact.bytecode, blockNumber })
  assert.equal(keccak256(data), artifact.codeHash, 'Constructor simulation mismatch')
  console.log('Creation hash', keccak256(artifact.bytecode), 'runtime hash', artifact.codeHash)
  assert.equal((await client.getBlock({ blockNumber })).hash, head.hash, 'Snapshot changed')
  if (tx === undefined) {
    console.log('No deployment selected. Read-only mode.')
    return null
  }

  const [receipt, creation] = await Promise.all([
    client.getTransactionReceipt({ hash: tx }),
    client.getTransaction({ hash: tx }),
  ])
  const contract = receipt.contractAddress
  assert(receipt.status === 'success' && contract && receipt.to === null && receipt.transactionHash === tx)
  assert(
    creation.to === null &&
      creation.hash === tx &&
      creation.value === 0n &&
      creation.input === artifact.bytecode,
  )
  assert(creation.chainId === 99901 && isAddressEqual(creation.from, receipt.from))
  const expected = getContractAddress({ from: creation.from, nonce: BigInt(creation.nonce) })
  assert(isAddressEqual(contract, expected), 'Unexpected creation address')
  const deploymentBlock = receipt.blockNumber
  assert(
    deploymentBlock > 0n &&
      deploymentBlock <= blockNumber &&
      creation.blockHash === receipt.blockHash &&
      creation.blockNumber === deploymentBlock,
  )
  assert.equal((await client.getBlock({ blockNumber: deploymentBlock })).hash, receipt.blockHash)
  assert.equal(keccak256(await code(contract)), artifact.codeHash, 'Unexpected escrow runtime')
  assert(isAddressEqual(await read(contract, 'factory'), factory))
  assert.equal(await read(contract, 'zap'), zap)
  for (const { address } of catalog.baskets) {
    assert(
      await client.readContract({
        address: contract,
        abi: artifact.abi,
        functionName: 'supported',
        args: [address],
        blockNumber,
      }),
    )
  }
  console.log('Verified Elysium escrow', contract, tx)
  // #receipt shows this payout. Until payout 1 exists, the build shows the test run instead.
  if (chosen !== undefined && !/^[1-9][0-9]{0,8}$/.test(chosen)) throw Error('TUCK_SHOWCASE_PAYOUT must be a payout number')
  const count = await client.readContract({ address: contract, abi: artifact.abi, functionName: 'count', blockNumber })
  const showcase = Number(chosen ?? 1)
  if (chosen !== undefined && count < BigInt(showcase)) throw Error('Payout ' + chosen + ' does not exist yet')
  return {
    mode: 'settlement',
    chainId: 99901,
    contract,
    deploymentBlock: Number(deploymentBlock),
    deploymentHash: receipt.blockHash,
    codeHash: artifact.codeHash,
    session: tx.slice(2, 26),
    showcase: count < BigInt(showcase) ? null : showcase,
  }
}
