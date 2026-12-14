/**
 * Sync envelope: what a remote backend stores.
 *
 *   { format: 'proxmux-sync', v: 1,
 *     meta: { version, timestamp, device },            // readable, for conflict checks and previews
 *     enc: { alg: 'AES-GCM', kdf: 'PBKDF2-SHA256', iterations, salt, iv } | undefined,
 *     data: <base64 ciphertext> | <config object when unencrypted> }
 *
 * The config holds proxy passwords, so WebDAV/S3 payloads are encrypted with a passphrase
 * that never leaves the device.
 */

export const FORMAT = 'proxmux-sync'
const ITERATIONS = 600_000

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0))

// Large buffers: avoid spreading huge arrays into String.fromCharCode
function b64Large(bytes) {
  const arr = new Uint8Array(bytes)
  let out = ''
  for (let i = 0; i < arr.length; i += 0x8000) out += String.fromCharCode(...arr.subarray(i, i + 0x8000))
  return btoa(out)
}

const keyCache = new Map()
async function deriveKey(passphrase, salt, iterations) {
  const id = `${iterations}:${b64(salt)}:${passphrase}`
  if (keyCache.has(id)) return keyCache.get(id)
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, [
    'deriveKey'
  ])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
  keyCache.clear() // keep at most one passphrase's key in memory
  keyCache.set(id, key)
  return key
}

/**
 * Wrap a config payload. With a passphrase the data is encrypted; meta stays readable.
 * The meta block is bound to the ciphertext as AES-GCM additional data, so it can't be
 * swapped without failing decryption.
 */
export async function seal(payload, meta, passphrase = '') {
  const envelope = { format: FORMAT, v: 1, meta }
  if (!passphrase) {
    envelope.data = payload
    return JSON.stringify(envelope)
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, ITERATIONS)
  const aad = new TextEncoder().encode(JSON.stringify(meta))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    new TextEncoder().encode(JSON.stringify(payload))
  )
  envelope.enc = { alg: 'AES-GCM', kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: b64(salt), iv: b64(iv) }
  envelope.data = b64Large(ct)
  return JSON.stringify(envelope)
}

/** Parse an envelope's readable part without decrypting. */
export function peek(text) {
  const env = JSON.parse(text)
  if (!env || env.format !== FORMAT) throw new Error('Not a ProxMux sync file')
  return { meta: env.meta || {}, encrypted: !!env.enc }
}

/** Unwrap an envelope; throws SYNC_PASSPHRASE when the passphrase is missing or wrong. */
export async function open(text, passphrase = '') {
  const env = JSON.parse(text)
  if (!env || env.format !== FORMAT) throw new Error('Not a ProxMux sync file')
  if (!env.enc) return { meta: env.meta || {}, payload: env.data }
  if (!passphrase) throw new Error('SYNC_PASSPHRASE')
  const key = await deriveKey(passphrase, unb64(env.enc.salt), env.enc.iterations)
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(env.enc.iv), additionalData: new TextEncoder().encode(JSON.stringify(env.meta)) },
      key,
      unb64(env.data)
    )
    return { meta: env.meta || {}, payload: JSON.parse(new TextDecoder().decode(plain)) }
  } catch {
    throw new Error('SYNC_PASSPHRASE')
  }
}
