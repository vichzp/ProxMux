// Stub HTTP proxies for the browser tests. Each answers every proxied request with "via-<NAME> <url>",
// so a test page's text says which proxy carried it. One proxy demands Basic credentials.
import http from 'node:http'
import net from 'node:net'

export const PORTS = { A: 18081, B: 18082, C: 18083, AUTH: 18084, DEAD: 18089 }
export const AUTH = { username: 'e2e-user', password: 'e2e-pass' }

function stub(name, { auth } = {}) {
  const want = auth && 'Basic ' + Buffer.from(`${auth.username}:${auth.password}`).toString('base64')
  const server = http.createServer((req, res) => {
    if (want && req.headers['proxy-authorization'] !== want) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="e2e"', 'Content-Length': 0 })
      return res.end()
    }
    const body = `via-${name} ${req.url}`
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(body)
  })
  // Health probes may be upgraded to https; tunnel CONNECT so they still reach a real answer
  server.on('connect', (req, sock, head) => {
    if (want && req.headers['proxy-authorization'] !== want) {
      return sock.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="e2e"\r\n\r\n')
    }
    const [host, port] = req.url.split(':')
    const up = net.connect(Number(port) || 443, host, () => {
      sock.write('HTTP/1.1 200 Connection established\r\n\r\n')
      up.write(head)
      up.pipe(sock).pipe(up)
    })
    up.on('error', () => sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'))
    sock.on('error', () => up.destroy())
  })
  return server
}

export async function startProxy(name, port, opts) {
  const s = stub(name, opts)
  await new Promise((r) => s.listen(port, '127.0.0.1', r))
  return s
}

export async function startAll() {
  return Promise.all([
    startProxy('A', PORTS.A),
    startProxy('B', PORTS.B),
    startProxy('AUTH', PORTS.AUTH, { auth: AUTH })
  ])
}
