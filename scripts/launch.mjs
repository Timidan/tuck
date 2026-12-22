// The owner's launch page. Local only: the server reads the public network and holds
// no key. The browser wallet signs and sends the one creation transaction.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createPublicClient, getContractAddress, http, isAddress, isHash, keccak256 } from 'viem'
import './compile.mjs'
import { preflight } from './preflight.mjs'

const port = Number(process.env.TUCK_PORT || 5180)
const { bytecode, codeHash } = JSON.parse(readFileSync('.local/Tuck.json', 'utf8'))
const client = createPublicClient({
  cacheTime: 0,
  transport: http('https://rpc.montramarkets.xyz', { batch: { batchSize: 20 }, timeout: 15000, retryCount: 2 }),
})
// Checks the wallet's last 300 transactions for an earlier launch.
const lookback = 300

// Find a contract this wallet already created with this exact code. The public RPC
// keeps too little old state to look up its transaction, so the page asks for the hash.
async function existing(from, count) {
  const nonces = Array.from({ length: Math.min(count, lookback) }, (_, i) => BigInt(count - 1 - i))
  const found = await Promise.all(nonces.map(async (nonce) => {
    const address = getContractAddress({ from, nonce })
    return keccak256(await client.getCode({ address }) ?? '0x') === codeHash && address
  }))
  return found.find(Boolean) || null
}

async function wallet(address) {
  const [balance, count, pending, gasPrice, gas] = await Promise.all([
    client.getBalance({ address }),
    client.getTransactionCount({ address }),
    client.getTransactionCount({ address, blockTag: 'pending' }),
    client.getGasPrice(),
    client.estimateGas({ account: address, data: bytecode }),
  ])
  return { balance, count, pending, gas, fee: gas * gasPrice, launched: await existing(address, count) }
}

async function transaction(hash) {
  const receipt = await client.getTransactionReceipt({ hash }).catch((error) => {
    if (error.name === 'TransactionReceiptNotFoundError') return null
    throw error
  })
  if (!receipt) {
    const known = await client.getTransaction({ hash }).catch((error) => {
      if (error.name === 'TransactionNotFoundError') return null
      throw error
    })
    return { state: known ? 'pending' : 'unknown' }
  }
  if (receipt.status !== 'success') return { state: 'failed' }
  const { contract } = await preflight(hash)
  return { state: 'verified', contract, paid: receipt.gasUsed * receipt.effectiveGasPrice }
}

await preflight()
const page = readFileSync(new URL('launch.html', import.meta.url))
createServer(async (req, res) => {
  const site = req.headers['sec-fetch-site']
  const url = new URL(req.url, 'http://127.0.0.1')
  const send = (status, type, body) => res.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'",
  }).end(body)
  const json = (status, value) => send(status, 'application/json',
    JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v))
  if (req.headers.host !== '127.0.0.1:' + port || req.method !== 'GET' || (site && !['same-origin', 'none'].includes(site)))
    return json(403, { error: 'Refused' })
  if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', page)
  const [, api, value] = url.pathname.split('/')
  try {
    if (api === 'creation') return json(200, { bytecode, codeHash })
    if (api === 'wallet' && isAddress(value)) return json(200, await wallet(value))
    if (api === 'tx' && isHash(value)) return json(200, await transaction(value))
    json(404, { error: 'Not found' })
  } catch (error) {
    json(502, { error: error.shortMessage ?? error.message })
  }
}).listen(port, '127.0.0.1', () => console.log('\nLaunch page: http://127.0.0.1:' + port))
