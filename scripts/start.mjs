import { createServer, preview } from 'vite'

const isPreview = process.argv.includes('--preview')
const fork = process.argv.includes('--fork')
const port = Number(process.env.TUCK_PORT || (isPreview ? 4173 : fork ? 5175 : 5173))
const url = 'http://127.0.0.1:' + port
let server,
  local,
  exiting = false

async function stop(status = 0) {
  if (exiting) return
  exiting = true
  process.exitCode = status
  try {
    await server?.close()
    await local?.close()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    local?.child.kill('SIGTERM')
  }
}

process.once('SIGTERM', () => stop())
process.once('SIGINT', () => stop())
process.once('exit', () => local?.child.kill('SIGTERM'))

try {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid app port')
  if (fork) {
    const { startFork } = await import('./fork.mjs')
    local = await startFork(() => stop(1), url)
  }
  if (exiting) local?.child.kill('SIGTERM')
  else {
    // No signer, transaction relay, wallet records or admin methods in the HTTP service.
    const metadata = JSON.stringify(local?.info ?? { mode: 'live', chainId: 99901 })
    const install = (srv) => {
      srv.middlewares.use((req, res, next) => {
        const { host, origin } = req.headers
        const site = req.headers['sec-fetch-site']
        function reject(code) {
          res.writeHead(code, { 'Cache-Control': 'no-store' })
          res.end()
        }
        if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) return reject(403)
        if (req.method !== 'GET' && req.method !== 'HEAD') return reject(405)
        if (!/^\/api(?:[/?]|$)/.test(req.url)) return next()
        if ((origin && origin !== 'http://' + host) || (site && site !== 'same-origin' && site !== 'none'))
          return reject(403)
        if (req.url !== '/api/session') return reject(404)
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff',
        })
        res.end(metadata)
      })
    }
    const options = { host: '127.0.0.1', port, strictPort: true, cors: false }
    const config = {
      server: options,
      preview: options,
      plugins: [
        { name: 'tuck-network', enforce: 'pre', configureServer: install, configurePreviewServer: install },
      ],
    }
    server = isPreview ? await preview(config) : await createServer(config)
    if (exiting) await server.close()
    else {
      if (!isPreview) await server.listen()
      console.log('Tuck is running at ' + url + (fork ? '/#send' : ''))
    }
  }
} catch (error) {
  console.error(error.shortMessage || error.message)
  await stop(1)
}
