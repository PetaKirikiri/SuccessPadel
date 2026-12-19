import os from 'node:os'
import { readFile } from 'node:fs/promises'
import postcss from 'postcss'
import cssHasPseudo from 'css-has-pseudo'
import { tvCssRuntimePlugin } from './scripts/tvCssRuntime.mjs'
import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import { handleFeedback } from './server/coaching/feedback.mjs'
import { handleCompetitionPage } from './server/sharing/competitionPage'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { viteDebugIngestPlugin } from './scripts/viteDebugIngestPlugin'

function lanAddress(): string | undefined {
  for (const iface of Object.values(os.networkInterfaces())) {
    if (!iface) continue
    for (const net of iface) {
      if (net.family === 'IPv4' && !net.internal) return net.address
    }
  }
  return undefined
}

const lan = lanAddress()
const phoneDev = process.env.VITE_DEV_PHONE === '1'

function flattenCssLayers(css: string): string {
  const root = postcss.parse(css)

  root.walkAtRules('layer', (rule) => {
    if (rule.nodes?.length) {
      rule.replaceWith(...rule.nodes)
    } else {
      rule.remove()
    }
  })

  return root.toString()
}

function legacyTvCssPlugin(): Plugin {
  return {
    name: 'success-padel-legacy-tv-css',
    enforce: 'post',
    async generateBundle(_, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== 'asset' || !asset.fileName.endsWith('.css')) continue
        const compatible = await postcss([cssHasPseudo({ preserve: true })]).process(
          flattenCssLayers(String(asset.source)), { from: undefined },
        )
        asset.source = compatible.css
      }
    },
  }
}

function serveBookingCalendar(server: ViteDevServer | PreviewServer) {
  server.middlewares.use((req, _res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (/^\/(?:book|bookings?)\/?$/.test(url.pathname)) {
      req.url = '/booking/index.html' + url.search
    }
    next()
  })
}

export default defineConfig({
  plugins: [
    {
      name: 'booking-calendar-routes',
      configureServer: serveBookingCalendar,
      configurePreviewServer: serveBookingCalendar,
    },
    {
      name: 'competition-share-metadata',
      configureServer(server) {
        const env = { ...loadEnv(server.config.mode, process.cwd(), ''), ...process.env }
        server.middlewares.use((req, res, next) => {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const matches = (/^\/competitive\/?$/.test(url.pathname) && url.searchParams.has('competition'))
            || /^\/competitions\/[^/]+(?:\/join)?\/?$/.test(url.pathname)
            || /^\/c\/[^/]+\/?$/.test(url.pathname)
            || url.pathname === '/api/competition-share'
          if (!matches) return next()
          void handleCompetitionPage(req, res, env, async () => server.transformIndexHtml(
            req.url ?? '/', await readFile('index.html', 'utf8'),
          )).catch(next)
        })
      },
    },
    {
      name: 'coach-feedback-server',
      configureServer(server) {
        // Only this server-side closure receives the private OpenAI key.
        const env = { ...loadEnv(server.config.mode, process.cwd(), ''), ...process.env }
        server.middlewares.use('/api/coach-feedback', (req, res) => { void handleFeedback(req, res, env) })
      },
    },
    react(),
    tailwindcss(),
    viteDebugIngestPlugin(),
    legacyTvCssPlugin(),
    tvCssRuntimePlugin(),
    // HTTPS for phone/iPad camera over LAN — getUserMedia needs a secure origin.
    ...(phoneDev ? [basicSsl()] : []),
  ],
  build: {
    rollupOptions: { input: ["index.html", "rewards/index.html"] },
    manifest: true,
    cssTarget: 'chrome61',
  },
  server: {
    host: phoneDev ? true : undefined,
    port: 5173,
    strictPort: true,
    // Allow cloudflared tunnel host so `npm run dev:tunnel` serves the app (else Vite 403s).
    allowedHosts: ['.trycloudflare.com'],
    // LAN HMR only for npm run dev:phone — avoids ws://172.x on localhost Mac dev.
    hmr: phoneDev && lan ? { host: lan, port: 5173 } : undefined,
  },
})
