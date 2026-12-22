import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createPublicClient, http, isAddressEqual, keccak256, toHex, walletActions } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import { launch } from './sandbox/node.mjs'

const source = 'https://rpc.montramarkets.xyz'
const factory = '0x8263e6da770ee872c48a57e934fc633f519205ab'

export async function startFork(onFailure, origin) {
  await import('./compile.mjs')
  const chainPort = Number(process.env.TUCK_RPC_PORT || 18555)
  if (!Number.isInteger(chainPort) || chainPort < 1 || chainPort > 65535) throw Error('Invalid fork port')
  const persistent = process.env.TUCK_FRESH !== '1'
  const path = '.local/tuck-fork-' + chainPort + '.json'
  const { abi, bytecode, codeHash: expectedHash } = JSON.parse(readFileSync('.local/Tuck.json', 'utf8'))
  const build = keccak256(bytecode)
  const saved = persistent && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
  if (
    saved &&
    (saved.build !== build || !Number.isSafeInteger(saved.block) || !saved.state || !saved.contract)
  )
    throw Error('Incompatible local fork. Use TUCK_FRESH=1 or another TUCK_RPC_PORT.')
  const upstream = createPublicClient({
    transport: http(source, { timeout: 12000, retryCount: 1, fetchOptions: { redirect: 'error' } }),
  })
  if ((await upstream.getChainId()) !== 99901) throw Error('Expected Elysium')
  const head = await upstream.getBlock(saved ? { blockNumber: BigInt(saved.block) } : { blockTag: 'latest' })
  const block = Number(head.number)
  if (!head.hash || !Number.isSafeInteger(block) || block < 1 || (saved && head.hash !== saved.sourceHash))
    throw Error('Unverified source block')
  const child = await launch(chainPort, [
    '--fork-url',
    source,
    '--fork-block-number',
    String(block),
    '--no-storage-caching',
    // Charge network fees as Elysium does, so covered claim fees are really needed.
    '--gas-price',
    String(head.baseFeePerGas),
    '--base-fee',
    String(head.baseFeePerGas),
    '--timeout',
    '12000',
    '--retries',
    '1',
  ], { origin })
  const client = createPublicClient({
    chain: foundry,
    cacheTime: 0,
    pollingInterval: 150,
    transport: http('http://127.0.0.1:' + chainPort, {
      timeout: 35000,
      retryCount: 0,
      fetchOptions: { redirect: 'error' },
    }),
  }).extend(walletActions)
  const rpc = (method, ...params) => client.request({ method, params })
  try {
    if (
      (await client.getChainId()) !== 31337 ||
      (await rpc('eth_accounts')).length ||
      (await client.getBlock()).hash !== head.hash
    )
      throw Error('Wrong fork or unlocked accounts')
    let deployment
    if (saved) {
      if (!(await rpc('anvil_loadState', saved.state))) throw Error('Could not restore fork')
      const { contract, deploymentHash, deploymentBlock, codeHash } = saved
      deployment = { contract, deploymentHash, deploymentBlock, codeHash }
    } else {
      // This key installs only the local escrow. Its test HYPE pays the local network
      // fee. No account is unlocked or retained.
      const account = privateKeyToAccount(generatePrivateKey())
      await rpc('anvil_setBalance', account.address, toHex(10n ** 18n))
      const hash = await client.deployContract({
        abi,
        bytecode,
        account,
        type: 'legacy',
        gasPrice: await client.getGasPrice(),
      })
      const until = Date.now() + 30000
      let receipt = await rpc('eth_getTransactionReceipt', hash)
      while (!receipt && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        receipt = await rpc('eth_getTransactionReceipt', hash)
      }
      const contract = receipt?.contractAddress
      if (
        !contract ||
        receipt.transactionHash !== hash ||
        receipt.status !== '0x1' ||
        Number(receipt.blockNumber) !== block + 1
      )
        throw Error('Local escrow installation failed')
      const code = await client.getCode({ address: contract })
      if (!code || code === '0x') throw Error('Missing local escrow')
      deployment = {
        contract,
        deploymentHash: receipt.blockHash,
        deploymentBlock: Number(receipt.blockNumber),
        codeHash: keccak256(code),
      }
    }
    const { contract, deploymentHash, deploymentBlock, codeHash } = deployment
    if (
      (await client.getBlock({ blockNumber: BigInt(deploymentBlock) })).hash !== deploymentHash ||
      codeHash !== expectedHash ||
      keccak256(await client.getCode({ address: contract })) !== expectedHash ||
      !isAddressEqual(
        await client.readContract({ address: contract, abi, functionName: 'factory' }),
        factory,
      ) ||
      (await rpc('eth_accounts')).length
    )
      throw Error('Unverified escrow or unlocked account')
    const info = {
      mode: 'fork',
      chainId: 31337,
      chainPort,
      block,
      persistent,
      ...deployment,
      session: deploymentHash.slice(2, 26),
    }
    let last,
      pending = Promise.resolve(),
      timer
    async function save() {
      const hash = (await client.getBlock()).hash
      if (hash === last) return
      const state = await rpc('anvil_dumpState')
      const tmp = path + '.' + randomBytes(8).toString('hex') + '.tmp'
      writeFileSync(tmp, JSON.stringify({ ...deployment, sourceHash: head.hash, block, build, state }), {
        mode: 0o600,
        flag: 'wx',
        flush: true,
      })
      renameSync(tmp, path)
      last = hash
    }
    if (persistent) {
      await save()
      timer = setInterval(() => {
        pending = pending.then(save).catch(() => {
          console.error('Could not save fork.')
          onFailure()
        })
      }, 5000).unref()
    }
    child.once('exit', onFailure)
    return {
      info,
      child,
      async close() {
        clearInterval(timer)
        child.off('exit', onFailure)
        if (persistent && child.exitCode === null && !child.signalCode) {
          await pending
          await save()
        }
      },
    }
  } catch (error) {
    child.kill('SIGTERM')
    throw error
  }
}
