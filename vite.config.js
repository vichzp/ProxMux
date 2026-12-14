import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { crx } from '@crxjs/vite-plugin'
import baseManifest from './src/manifest.json'
import { resolve } from 'path'
import fs from 'fs'
import path from 'path'

import { viteStaticCopy } from 'vite-plugin-static-copy'

// https://vitejs.dev/config/
// Chromium-only manifest entries, and what Firefox gets instead
const CHROMIUM_ONLY_PERMISSIONS = ['sidePanel', 'publicSuffix', 'webRequestAuthProvider']

function firefoxManifest(base) {
  const m = structuredClone(base)
  m.permissions = m.permissions
    .filter((p) => !CHROMIUM_ONLY_PERMISSIONS.includes(p))
    .concat(['webRequestBlocking', 'dns'])
  // Firefox MV3 runs an event page, not a service worker
  m.background = { scripts: [base.background.service_worker], type: 'module' }
  delete m.side_panel
  m.sidebar_action = {
    default_panel: base.side_panel.default_path,
    default_title: '__MSG_extName__',
    open_at_install: false
  }
  m.browser_specific_settings = {
    gecko: {
      id: 'proxmux@vichzp.github.io',
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['none'] }
    },
    gecko_android: { strict_min_version: '142.0' }
  }
  return m
}

export default defineConfig(({ mode }) => {
  const isSelfHosted = process.env.VITE_SELF_HOSTED === 'true'
  const isFirefox = process.env.TARGET === 'firefox'
  const outDir = isFirefox ? 'dist-firefox' : 'dist'
  const manifest = isFirefox ? firefoxManifest(baseManifest) : structuredClone(baseManifest)

  if (isSelfHosted && !isFirefox) {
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
      crx({ manifest, browser: isFirefox ? 'firefox' : 'chrome' }),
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
          const dotVitePath = path.resolve(__dirname, outDir, '.vite')
          if (fs.existsSync(dotVitePath)) {
            fs.rmSync(dotVitePath, { recursive: true, force: true })
            console.log(`[vite] Removed ${dotVitePath}`)
          }
        }
      }
    ],
    define: {
      __FIREFOX__: JSON.stringify(isFirefox)
    },
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: {
          monitor: resolve(__dirname, 'src/monitor/index.html')
        }
      }
    }
  }
})
