// Upload a package to an existing Chrome Web Store item and submit it for review (API v2).
// Usage: node tools/cws-publish.mjs <package.zip>
// Env: CWS_SERVICE_ACCOUNT_JSON (service account key JSON), CWS_PUBLISHER_ID, CWS_ITEM_ID.
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'

const API = 'https://chromewebstore.googleapis.com'
const { CWS_SERVICE_ACCOUNT_JSON, CWS_PUBLISHER_ID, CWS_ITEM_ID } = process.env
const pkg = process.argv[2]
if (!pkg || !CWS_SERVICE_ACCOUNT_JSON || !CWS_PUBLISHER_ID || !CWS_ITEM_ID) {
  console.error('usage: node tools/cws-publish.mjs <package.zip> (needs CWS_SERVICE_ACCOUNT_JSON, CWS_PUBLISHER_ID, CWS_ITEM_ID)')
  process.exit(2)
}

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')

async function accessToken() {
  const sa = JSON.parse(CWS_SERVICE_ACCOUNT_JSON)
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/chromewebstore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 600
  })}`
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` })
  })
  const body = await res.json()
  if (!res.ok || !body.access_token) throw new Error(`token exchange failed: ${res.status} ${body.error || ''}`)
  return body.access_token
}

async function call(token, method, url, body, headers = {}) {
  const res = await fetch(url, { method, body, headers: { Authorization: `Bearer ${token}`, ...headers } })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = { raw: text } }
  if (!res.ok) throw new Error(`${method} ${url.replace(API, '')} -> ${res.status}: ${JSON.stringify(json)}`)
  return json
}

const name = `publishers/${CWS_PUBLISHER_ID}/items/${CWS_ITEM_ID}`
const token = await accessToken()

let up = await call(token, 'POST', `${API}/upload/v2/${name}:upload`, readFileSync(pkg), { 'content-type': 'application/zip' })
console.log(`upload: ${up.uploadState} ${up.crxVersion || ''}`)
for (let i = 0; up.uploadState === 'IN_PROGRESS' && i < 30; i++) {
  await new Promise((r) => setTimeout(r, 10000))
  const st = await call(token, 'GET', `${API}/v2/${name}:fetchStatus`)
  up = { uploadState: st.lastAsyncUploadState }
  console.log(`upload: ${up.uploadState}`)
}
if (up.uploadState !== 'SUCCEEDED') throw new Error(`upload did not succeed: ${up.uploadState}`)

const pub = await call(token, 'POST', `${API}/v2/${name}:publish`, JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }), { 'content-type': 'application/json' })
console.log(`publish: ${pub.state}`)
for (const w of pub.warningInfo?.warnings || []) console.log(`warning: ${w.reason}: ${w.description}`)
