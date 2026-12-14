import { describe, it, expect, beforeEach, vi } from 'vitest'
import { seal, open, peek } from '../sync/envelope'
import { browserBackend, webdavBackend, backendFor } from '../sync/backends'

vi.mock('../ruleset', () => ({ fetchRuleSetContent: vi.fn() }))

function memoryArea() {
  let data = {}
  return {
    get: vi.fn(async (keys) => {
      if (keys == null) return { ...data }
      const list = Array.isArray(keys) ? keys : [keys]
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, data[k]]))
    }),
    set: vi.fn(async (obj) => void Object.assign(data, JSON.parse(JSON.stringify(obj)))),
    remove: vi.fn(async (keys) => [].concat(keys).forEach((k) => delete data[k])),
    _reset: () => (data = {})
  }
}
const local = memoryArea()
const sync = memoryArea()
global.chrome = { storage: { local, sync, session: memoryArea() }, alarms: { clear: vi.fn(), create: vi.fn() } }

const meta = { version: 7, timestamp: 1, device: 'Test' }
const payload = { version: 7, proxies: { a: { label: 'A', auth: { password: 'secret' } } } }

describe('sync envelope', () => {
  it('round-trips unencrypted', async () => {
    const text = await seal(payload, meta)
    expect(peek(text)).toEqual({ meta, encrypted: false })
    expect(await open(text)).toEqual({ meta, payload })
  })

  it('encrypts and round-trips with the passphrase', async () => {
    const text = await seal(payload, meta, 'correct horse')
    expect(text).not.toContain('secret')
    expect(peek(text).encrypted).toBe(true)
    expect((await open(text, 'correct horse')).payload).toEqual(payload)
  })

  it('rejects a wrong or missing passphrase', async () => {
    const text = await seal(payload, meta, 'correct horse')
    await expect(open(text, 'wrong')).rejects.toThrow('SYNC_PASSPHRASE')
    await expect(open(text)).rejects.toThrow('SYNC_PASSPHRASE')
  })

  it('binds the readable meta to the ciphertext', async () => {
    const env = JSON.parse(await seal(payload, meta, 'pw'))
    env.meta.version = 99
    await expect(open(JSON.stringify(env), 'pw')).rejects.toThrow('SYNC_PASSPHRASE')
  })
})

describe('browser backend', () => {
  beforeEach(() => sync._reset())

  it('chunks under the per-item quota and reads back', async () => {
    const be = browserBackend()
    const big = 'x'.repeat(30000)
    const etag = await be.write(big, { ifMatch: null })
    const all = await sync.get(null)
    expect(all.sync_meta.count).toBeGreaterThan(3)
    expect(await be.read()).toEqual({ text: big, etag })
  })

  it('detects a concurrent write', async () => {
    const be = browserBackend()
    const first = await be.write('one', { ifMatch: null })
    await be.write('two', { ifMatch: first })
    await expect(be.write('three', { ifMatch: first })).rejects.toThrow('SYNC_CONFLICT')
  })

  it('drops stale chunks when the data shrinks', async () => {
    const be = browserBackend()
    await be.write('y'.repeat(30000))
    await be.write('small')
    const keys = Object.keys(await sync.get(null)).filter((k) => k.startsWith('sync_chunk_'))
    expect(keys).toEqual(['sync_chunk_0'])
  })
})

describe('webdav backend', () => {
  let store, calls
  beforeEach(() => {
    store = null
    calls = []
    global.fetch = vi.fn(async (url, init = {}) => {
      const h = init.headers || {}
      calls.push({ method: init.method, h })
      const res = (status, body = '', headers = {}) => new Response(status === 204 ? null : body, { status, headers })
      if (init.method === 'GET') return store ? res(200, store.text, { ETag: store.etag }) : res(404)
      if (init.method === 'PUT') {
        if (h['If-None-Match'] === '*' && store) return res(412)
        if (h['If-Match'] && (!store || store.etag !== h['If-Match'])) return res(412)
        store = { text: init.body, etag: `"${calls.length}"` }
        return res(201, '', { ETag: store.etag })
      }
      if (init.method === 'DELETE') return (store = null), res(204)
      return res(405)
    })
  })

  it('sends basic auth and conditional headers', async () => {
    const be = backendFor({ type: 'webdav', url: 'https://dav.test/p/config.json', username: 'u', password: 'p' })
    const etag = await be.write('a', { ifMatch: null })
    expect(calls[0].h.Authorization).toBe(`Basic ${btoa('u:p')}`)
    expect(calls[0].h['If-None-Match']).toBe('*')
    await be.write('b', { ifMatch: etag })
    await expect(be.write('c', { ifMatch: etag })).rejects.toThrow('SYNC_CONFLICT')
    expect((await be.read()).text).toBe('b')
  })

  it('creates the parent collection when missing', async () => {
    let parentMade = false
    const inner = global.fetch
    global.fetch = vi.fn(async (url, init = {}) => {
      if (init.method === 'MKCOL') return (parentMade = true), new Response(null, { status: 201 })
      if (init.method === 'PUT' && !parentMade) return new Response(null, { status: 409 })
      return inner(url, init)
    })
    await webdavBackend({ url: 'https://dav.test/new/config.json' }).write('a')
    expect(parentMade).toBe(true)
  })
})

describe('syncToCloud / readCloud', () => {
  beforeEach(() => {
    local._reset()
    sync._reset()
  })

  it('pushes encrypted data and reads it back; locked without the passphrase', async () => {
    const { syncToCloud, readCloud } = await import('../storage/sync')
    await local.set({ syncBackend: { type: 'browser', passphrase: 'pw' } })
    await syncToCloud({ version: 3, proxies: { a: { label: 'A' } }, sync: { enabled: true } })
    const cloud = await readCloud()
    expect(cloud.meta.version).toBe(3)
    expect(cloud.payload.proxies.a.label).toBe('A')
    expect(cloud.payload.sync).toBeUndefined()
    const locked = await readCloud({ type: 'browser', passphrase: '' })
    expect(locked.payload).toBeNull()
    expect(locked.meta.locked).toBe(true)
  })

  it('refuses to overwrite a newer cloud version unless forced', async () => {
    const { syncToCloud } = await import('../storage/sync')
    await syncToCloud({ version: 5 })
    // Another device pushed v8 since this device last synced v5
    await local.set({ sync_state: { lastSyncedVersion: 5 } })
    const other = await seal({ version: 8 }, { version: 8, timestamp: 2, device: 'Other' })
    await browserBackend().write(other)
    await expect(syncToCloud({ version: 6 })).rejects.toThrow('SYNC_CONFLICT')
    await syncToCloud({ version: 6 }, true)
  })

  it('reads the Oasis-era raw format', async () => {
    const { readCloud } = await import('../storage/sync')
    await browserBackend().write(JSON.stringify({ version: 4, updatedAt: 9, proxies: {} }))
    const cloud = await readCloud()
    expect(cloud.meta).toEqual({ version: 4, timestamp: 9 })
    expect(cloud.payload.version).toBe(4)
  })
})
