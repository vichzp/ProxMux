# Two fake HTTP proxies that answer every request with their own name.
import http.server, socketserver, threading, sys, socket, select
def make(name):
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = f"via-{name} {self.path}".encode()
            self.send_response(200); self.send_header("Content-Type","text/plain")
            self.send_header("Content-Length",str(len(body))); self.end_headers(); self.wfile.write(body)
        def log_message(self,*a): sys.stderr.write(f"[{name}] {self.requestline}\n")
        def do_CONNECT(self):
            # Real tunnel, so health-check probes (upgraded to https by Firefox) can pass
            host, _, port = self.path.partition(":")
            try:
                up = socket.create_connection((host, int(port or 443)), timeout=10)
            except OSError:
                self.send_error(502); return
            self.send_response(200, "Connection established"); self.end_headers()
            conns = [self.connection, up]
            try:
                while True:
                    r, _, x = select.select(conns, [], conns, 30)
                    if x or not r: break
                    for c in r:
                        data = c.recv(65536)
                        if not data: return
                        (up if c is self.connection else self.connection).sendall(data)
            finally:
                up.close()
    return H
class T(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads=True
# Usage: proxies.py [NAME:PORT ...]  (default A:18081 B:18082)
specs=[a.split(":") for a in sys.argv[1:]] or [("A","18081"),("B","18082")]
for name,port in ((n,int(p)) for n,p in specs):
    s=T(("127.0.0.1",port),make(name)); threading.Thread(target=s.serve_forever,daemon=True).start()
threading.Event().wait()
