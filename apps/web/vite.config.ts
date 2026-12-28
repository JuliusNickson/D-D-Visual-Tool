import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const api = process.env.VTT_API_URL ?? 'http://127.0.0.1:3001'
const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/generated/starter-kit')

function isInsideKit(file: string) {
  const relative = path.relative(kitRoot, file)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function attachStarterKit(middlewares: Connect.Server) {
  middlewares.use('/assets/starter-kit', (req, res, next) => {
    const raw = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/')
    const relative = raw.replace(/^\/+/, '')
    if (!relative || relative.includes('\0')) {
      next()
      return
    }
    const file = path.resolve(kitRoot, relative)
    if (!isInsideKit(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      next()
      return
    }
    if (file.endsWith('.glb')) res.setHeader('Content-Type', 'model/gltf-binary')
    else if (file.endsWith('.json')) res.setHeader('Content-Type', 'application/json')
    fs.createReadStream(file).pipe(res)
  })
}

function starterKitPlugin(): Plugin {
  return {
    name: 'starter-kit-assets',
    configureServer(server) {
      attachStarterKit(server.middlewares)
    },
    configurePreviewServer(server) {
      attachStarterKit(server.middlewares)
    },
    generateBundle() {
      for (const name of fs.readdirSync(kitRoot)) {
        const file = path.join(kitRoot, name)
        if (!fs.statSync(file).isFile()) continue
        this.emitFile({
          type: 'asset',
          fileName: `assets/starter-kit/${name}`,
          source: fs.readFileSync(file),
        })
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), starterKitPlugin()],
  server: {
    host: '127.0.0.1',
    proxy: { '/health': api, '/api': { target: api, ws: true } },
  },
})
