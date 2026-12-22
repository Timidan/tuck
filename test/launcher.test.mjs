import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

test(
  'normal startup serves public network metadata only and refuses the former write API',
  { timeout: 30000 },
  async (t) => {
    const url = 'http://127.0.0.1:4283'
    const child = spawn(process.execPath, ['scripts/start.mjs'], {
      env: { ...process.env, TUCK_PORT: '4283', TUCK_RPC_PORT: 'no-node-allowed' },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    t.after(async () => {
      if (child.exitCode === null && !child.signalCode) {
        child.kill('SIGTERM')
        await once(child, 'exit')
      }
    })
    for await (const line of createInterface({ input: child.stdout })) {
      if (!line.includes('Tuck is running at ' + url)) continue
      const meta = await fetch(url + '/api/session')
      assert.deepEqual(await meta.json(), { mode: 'live', chainId: 99901 })
      assert.equal(meta.headers.get('cache-control'), 'no-store')
      assert.equal(
        (await fetch(url + '/api/session', { headers: { Origin: 'https://example.org' } })).status,
        403,
      )
      for (const name of ['rpc', 'test-gas', 'expire']) {
        assert.equal(
          (await fetch(url + '/api/' + name, { method: 'POST', headers: { origin: url } })).status,
          405,
        )
      }
      assert.equal((await fetch(url + '/test/fixture.json')).status, 404)
      assert.equal((await fetch(url + '/.local/Tuck.json')).status, 404)
      return
    }
    assert.fail('Server stopped before startup')
  },
)
