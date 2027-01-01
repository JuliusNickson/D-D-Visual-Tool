import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { STARTER_ASSET_FILES } from './src/engine/starterAssets'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const api = process.env.VTT_API_URL ?? 'http://127.0.0.1:3001'
const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/generated/starter-kit')

// Share one explicit catalog between the dev server and production build.
// Never map a request path directly onto a file in the source checkout.
function starterKitPlugin(): Plugin {
  const files = new Map<string, Buffer>()
  for (const name of [...Object.values(STARTER_ASSET_FILES), 'manifest.json']) {
    const file = path.join(kitRoot, name)
    if (!fs.lstatSync(file).isFile()) throw new Error(`Expected a regular starter asset: ${name}`)
    files.set(`/assets/starter-kit/${name}`, fs.readFileSync(file))
  }
  return {
    name: 'starter-kit-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]
        const data = files.get(url)
        if (!data) return next()
        res.setHeader('Content-Type', url.endsWith('.glb') ? 'model/gltf-binary' : 'application/json')
        res.end(data)
      })
    },
    generateBundle() {
      for (const [url, source] of files) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source })
      }
    },
  }
}

export default defineConfig(({ mode }) => ({
  build:
    mode === 'guest'
      ? {
          outDir: 'dist/guest',
          emptyOutDir: true,
          rollupOptions: {
            input: 'guest.html',
            output: { inlineDynamicImports: true, entryFileNames: 'guest.js', assetFileNames: 'guest.[ext]' },
          },
        }
      : {},
  plugins: [react(), tailwindcss(), starterKitPlugin()],
  server: {
    host: '127.0.0.1',
    fs: { allow: [path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')] },
    proxy: { '/health': api, '/api': { target: api, ws: true } },
  },
}))
