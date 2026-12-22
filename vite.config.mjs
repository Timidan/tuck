import { defineConfig } from 'vite'

function guard(server, preview = false) {
  server.middlewares.use((req, res, next) => {
    const blocked = () => {
      res.writeHead(404)
      res.end('Not found')
    }
    let path
    try {
      path = decodeURIComponent(req.url.split('?')[0]).replaceAll('\\', '/')
    } catch {
      return blocked()
    }
    // Protect state and working files before either Vite transforms or the SPA
    // fallback run. Keep the design studio local to the development server.
    if (
      /%[0-9a-f]{2}|(?:^|\/)\.(?:\.|env(?:\.[^/]*)?|local|studio|git)(?:[/?#]|$)/i.test(path) ||
      /(?:^|\/)(?:test|scripts|contracts)(?:[/?#]|$)/i.test(path) ||
      (preview && /^\/(?:brand|src)(?:[/?#]|$)/.test(path))
    )
      return blocked()
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', preview ? 'DENY' : 'SAMEORIGIN')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    if (preview) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://rpc.montramarkets.xyz; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
      )
    }
    next()
  })
}

export default defineConfig(async ({ command }) => {
  // Only a verified creation transaction can opt a production bundle into signing.
  const deployment = command === 'build' && process.env.TUCK_DEPLOYMENT_TX !== undefined
    ? await (await import('./scripts/preflight.mjs')).preflight(process.env.TUCK_DEPLOYMENT_TX, process.env.TUCK_SHOWCASE_PAYOUT)
    : null
  const { showcase = null, ...verified } = deployment ?? {}
  return {
  define: {
    __TUCK_DEPLOYMENT__: JSON.stringify(deployment && verified),
    __TUCK_SHOWCASE__: JSON.stringify(showcase),
  },
  optimizeDeps: { entries: ['index.html', 'src/App.tsx'] },
  build: { target: 'es2022' },
  server: {
    host: '127.0.0.1',
    cors: false,
    watch: { ignored: ['**/.local/**', '**/.studio/**'] },
    fs: {
      strict: true,
      deny: [
        '**/.env',
        '**/.env.*',
        '**/*.{crt,key,pem,pfx}',
        '**/.git/**',
        '**/.studio/**',
        '**/.local/**',
        '**/test/**',
        '**/contracts/**',
        '**/scripts/**',
      ],
    },
  },
  plugins: [
    {
      name: 'local-files',
      enforce: 'pre',
      configureServer(server) {
        guard(server)
      },
      configurePreviewServer(server) {
        guard(server, true)
      },
    },
  ],
}
})
