/**
 * Sync backends. Each stores one text blob (a sync envelope, see envelope.js) and returns an
 * opaque revision tag so writes can detect a concurrent change.
 *
 *   read()                    -> { text, etag } | null (nothing stored yet)
 *   write(text, { ifMatch })  -> etag; throws SYNC_CONFLICT if ifMatch no longer matches
 *   remove()
 *
 * Backend settings live in chrome.storage.local under SETTINGS_KEY, never in the synced or
 * exported config: they hold the backend's own credentials and the encryption passphrase.
 */
import { AwsClient } from 'aws4fetch'
import { splitForSyncStorage } from './chunks'

export const SETTINGS_KEY = 'syncBackend'
export const DEFAULT_BACKEND = Object.freeze({ type: 'browser' })

export async function loadBackendSettings() {
  const r = await chrome.storage.local.get(SETTINGS_KEY)
  return { ...DEFAULT_BACKEND, ...(r[SETTINGS_KEY] || {}) }
}

export async function saveBackendSettings(settings) {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings })
}

const httpError = (what, res) => new Error(`${what} failed: HTTP ${res.status} ${res.statusText}`.trim())

/** Browser sync storage (chrome.storage.sync), chunked to its 8 KB per-item quota. */
export function browserBackend() {
  // Same keys as the Oasis-era format, so the background's sync_meta listener keeps working
  const CHUNK = 'sync_chunk_'
  const META = 'sync_meta'
  return {
    type: 'browser',
    async read() {
      const all = await chrome.storage.sync.get(null)
      const meta = all[META]
      if (!meta) return null
      let text = ''
      for (let i = 0; i < meta.count; i++) {
        if (typeof all[`${CHUNK}${i}`] !== 'string') throw new Error(`Sync data incomplete (chunk ${i})`)
        text += all[`${CHUNK}${i}`]
      }
      return { text, etag: meta.etag }
    },
    async write(text, { ifMatch } = {}) {
      const all = await chrome.storage.sync.get(null)
      if (ifMatch !== undefined && (all[META]?.etag ?? null) !== ifMatch) throw new Error('SYNC_CONFLICT')
      const chunks = splitForSyncStorage(text)
      const etag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      const data = { [META]: { count: chunks.length, etag } }
      chunks.forEach((c, i) => (data[`${CHUNK}${i}`] = c))
      const stale = Object.keys(all).filter(
        (k) => (k.startsWith(CHUNK) && !(k in data)) || k === 'config' || k === 'sync_preview'
      )
      if (stale.length) await chrome.storage.sync.remove(stale)
      await chrome.storage.sync.set(data)
      return etag
    },
    async remove() {
      const all = await chrome.storage.sync.get(null)
      const keys = Object.keys(all).filter((k) => k === META || k.startsWith(CHUNK))
      if (keys.length) await chrome.storage.sync.remove(keys)
    }
  }
}

/** WebDAV: one file at a full URL, HTTP Basic auth. */
export function webdavBackend({ url, username = '', password = '' }) {
  if (!url) throw new Error('WebDAV URL is not set')
  const headers = {}
  if (username) headers.Authorization = `Basic ${btoa(unescape(encodeURIComponent(`${username}:${password}`)))}`
  const req = (method, extra = {}) =>
    fetch(url, { method, cache: 'no-store', credentials: 'omit', ...extra, headers: { ...headers, ...(extra.headers || {}) } })

  return {
    type: 'webdav',
    async read() {
      const res = await req('GET')
      if (res.status === 404) return null
      if (!res.ok) throw httpError('WebDAV read', res)
      return { text: await res.text(), etag: res.headers.get('ETag') }
    },
    async write(text, { ifMatch } = {}) {
      const h = { 'Content-Type': 'application/json' }
      if (ifMatch) h['If-Match'] = ifMatch
      else if (ifMatch === null) h['If-None-Match'] = '*'
      let res = await req('PUT', { body: text, headers: h })
      if (res.status === 409 || res.status === 404) {
        // Parent folder missing: create it once and retry
        const parent = url.replace(/\/[^/]*$/, '/')
        await fetch(parent, { method: 'MKCOL', headers, credentials: 'omit' }).catch(() => {})
        res = await req('PUT', { body: text, headers: h })
      }
      if (res.status === 412) throw new Error('SYNC_CONFLICT')
      if (!res.ok) throw httpError('WebDAV write', res)
      return res.headers.get('ETag') || (await this.read())?.etag || null
    },
    async remove() {
      const res = await req('DELETE')
      if (!res.ok && res.status !== 404) throw httpError('WebDAV delete', res)
    }
  }
}

/** S3-compatible object storage (AWS, RustFS, MinIO, Garage, R2...), SigV4 signed. */
export function s3Backend({ endpoint, region = 'us-east-1', bucket, key = 'proxmux/config.json', accessKeyId, secretAccessKey, pathStyle = true }) {
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('S3 settings are incomplete')
  const base = endpoint.replace(/\/+$/, '')
  const objectKey = key.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')
  const objectUrl = pathStyle
    ? `${base}/${bucket}/${objectKey}`
    : `${base.replace('://', `://${bucket}.`)}/${objectKey}`
  const aws = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3' })
  const req = (method, init = {}) => aws.fetch(objectUrl, { method, cache: 'no-store', ...init })

  return {
    type: 's3',
    async read() {
      const res = await req('GET')
      if (res.status === 404) return null
      if (!res.ok) throw httpError('S3 read', res)
      return { text: await res.text(), etag: res.headers.get('ETag') }
    },
    async write(text, { ifMatch } = {}) {
      // Not every S3 implementation honours conditional PUTs, so check the current ETag first
      // and also send the condition for those that do.
      if (ifMatch !== undefined) {
        const head = await req('HEAD')
        const current = head.status === 404 ? null : head.ok ? head.headers.get('ETag') : undefined
        if (current !== undefined && current !== ifMatch) throw new Error('SYNC_CONFLICT')
      }
      const headers = { 'Content-Type': 'application/json' }
      if (ifMatch) headers['If-Match'] = ifMatch
      const res = await req('PUT', { body: text, headers })
      if (res.status === 412) throw new Error('SYNC_CONFLICT')
      if (!res.ok) throw httpError('S3 write', res)
      return res.headers.get('ETag')
    },
    async remove() {
      const res = await req('DELETE')
      if (!res.ok && res.status !== 404) throw httpError('S3 delete', res)
    }
  }
}

export function backendFor(settings) {
  switch (settings.type) {
    case 'webdav':
      return webdavBackend(settings)
    case 's3':
      return s3Backend(settings)
    default:
      return browserBackend()
  }
}
