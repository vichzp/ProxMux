import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { crx } from '@crxjs/vite-plugin'
import manifest from './src/manifest.json'
import { resolve } from 'path'
import fs from 'fs'
import path from 'path'

import { viteStaticCopy } from 'vite-plugin-static-copy'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const isSelfHosted = process.env.VITE_SELF_HOSTED === 'true'

  if (isSelfHosted) {
    // Self-hosted (CRX) build: update URL and public key come from the environment so the
    // extension ID is ours, not upstream's. PROXMUX_EXT_KEY is the base64 DER public key.
    const updateUrl = process.env.PROXMUX_UPDATE_URL
    const extKey = process.env.PROXMUX_EXT_KEY
    if (!updateUrl || !extKey) {
      throw new Error('build:self needs PROXMUX_UPDATE_URL and PROXMUX_EXT_KEY')
    }
    manifest.update_url = updateUrl
    manifest.key = extKey
  }

  return {
    plugins: [
      vue(),
      crx({ manifest }),
      viteStaticCopy({
        targets: [
          {
            src: 'src/_locales',
            dest: ''
          }
        ]
      }),
      {
        name: 'remove-dot-vite',
        closeBundle() {
          const dotVitePath = path.resolve(__dirname, 'dist/.vite')
          if (fs.existsSync(dotVitePath)) {
            fs.rmSync(dotVitePath, { recursive: true, force: true })
            console.log(`[vite] Removed ${dotVitePath}`)
          }
        }
      }
    ],
    build: {
      rollupOptions: {
        input: {
          monitor: resolve(__dirname, 'src/monitor/index.html')
        }
      }
    }
  }
})
