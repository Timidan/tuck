import { spawn } from 'node:child_process'

// Never attach to a pre-existing RPC. Wait for this exact child to bind.
export function launch(port, args = [], { accounts = 0, detached = false, origin } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid Anvil port')
  const host = '127.0.0.1'
  return new Promise((resolve, reject) => {
    const child = spawn(
      'anvil',
      [
        '--host',
        host,
        '--port',
        String(port),
        '--chain-id',
        '31337',
        '--accounts',
        String(accounts),
        // Only the local app may read this node from a browser.
        ...(origin ? ['--allow-origin', origin] : ['--no-cors']),
        ...args,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], detached },
    )
    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error('Anvil did not bind to ' + host + ':' + port))
    }, 60_000)
    let errors = ''
    child.stderr.on('data', (chunk) => {
      errors = (errors + chunk).slice(-1000)
    })
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('exit', () => {
      clearTimeout(timeout)
      reject(new Error('Local node stopped. ' + errors))
    })
    const onStart = (chunk) => {
      if (!chunk.toString().includes('Listening on ' + host + ':' + port)) return
      clearTimeout(timeout)
      child.stdout.off('data', onStart)
      child.stdout.resume()
      resolve(child)
    }
    child.stdout.on('data', onStart)
  })
}
