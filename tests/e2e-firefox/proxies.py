# Two fake HTTP proxies that answer every request with their own name.
import http.server, socketserver, threading, sys
def make(name):
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = f"via-{name} {self.path}".encode()
            self.send_response(200); self.send_header("Content-Type","text/plain")
            self.send_header("Content-Length",str(len(body))); self.end_headers(); self.wfile.write(body)
        def log_message(self,*a): sys.stderr.write(f"[{name}] {self.requestline}\n")
    return H
class T(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads=True
for name,port in (("A",18081),("B",18082)):
    s=T(("127.0.0.1",port),make(name)); threading.Thread(target=s.serve_forever,daemon=True).start()
threading.Event().wait()
