// Upload a package to an existing Microsoft Edge Add-ons product and publish it for review (Update REST API v1.1).
// Usage: node tools/edge-publish.mjs <package.zip>
// Env: EDGE_CLIENT_ID, EDGE_API_KEY (Partner Center > Edge > Publish API), EDGE_PRODUCT_ID.
import { readFileSync } from 'node:fs'

const API = 'https://api.addons.microsoftedge.microsoft.com'
const { EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_PRODUCT_ID } = process.env
const pkg = process.argv[2]
if (!pkg || !EDGE_CLIENT_ID || !EDGE_API_KEY || !EDGE_PRODUCT_ID) {
  console.error('usage: node tools/edge-publish.mjs <package.zip> (needs EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_PRODUCT_ID)')
  process.exit(2)
}

const NOTES =
  'No account needed. ProxMux routes traffic through proxy servers the user configures. To test: open Options, ' +
  'add a proxy host (any reachable HTTP or SOCKS proxy), create an Auto switch rule for a site, then select that ' +
  'profile from the toolbar popup. The Request Monitor shows which rule and proxy handled each request. ' +
  'Source: https://github.com/vichzp/ProxMux'

const base = `${API}/v1/products/${EDGE_PRODUCT_ID}/submissions`
const auth = { Authorization: `ApiKey ${EDGE_API_KEY}`, 'X-ClientID': EDGE_CLIENT_ID }

// Starts an async operation and returns its id, which the API sends back in the Location header.
async function start(url, body, contentType) {
  const res = await fetch(url, { method: 'POST', body, headers: { ...auth, 'content-type': contentType } })
  if (res.status !== 202) throw new Error(`POST ${url.replace(API, '')} -> ${res.status}: ${await res.text()}`)
  const op = res.headers.get('location')
  if (!op) throw new Error(`POST ${url.replace(API, '')} returned no operation id`)
  return op.split('/').pop()
}

async function wait(what, url) {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 10000))
    const res = await fetch(url, { headers: auth })
    const text = await res.text()
    if (!res.ok) throw new Error(`GET ${url.replace(API, '')} -> ${res.status}: ${text}`)
    const st = JSON.parse(text)
    console.log(`${what}: ${st.status}`)
    if (st.status === 'Succeeded') return st
    if (st.status === 'Failed') {
      const errs = (st.errors || []).map((e) => e.message).filter(Boolean)
      throw new Error(`${what} failed: ${st.errorCode || ''} ${st.message || ''} ${errs.join('; ')}`.trim())
    }
  }
  throw new Error(`${what} still in progress after 10 minutes`)
}

const up = await start(`${base}/draft/package`, readFileSync(pkg), 'application/zip')
await wait('upload', `${base}/draft/package/operations/${up}`)

const pub = await start(base, JSON.stringify({ notes: NOTES }), 'application/json')
const done = await wait('publish', `${base}/operations/${pub}`)
if (done.message) console.log(done.message)
