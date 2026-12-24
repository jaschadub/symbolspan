#!/usr/bin/env python3
"""python3 git-server.py <bare-repos-dir> <port>: read-only git over HTTP that only lets in user "reader"."""
import base64, os, subprocess, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT, PORT = sys.argv[1], int(sys.argv[2])
AUTH = 'Basic ' + base64.b64encode(b'reader:' + os.environ['GIT_PASSWORD'].encode()).decode()
class H(BaseHTTPRequestHandler):
    def go(self):
        path, _, query = self.path.partition('?')
        with open(os.environ['GIT_LOG'], 'a') as f: f.write(f'{self.command} {self.path} {self.headers.get("Authorization") == AUTH}\n')
        if self.headers.get('Authorization') != AUTH:
            self.send_response(401); self.send_header('WWW-Authenticate', 'Basic realm="git"'); self.send_header('Content-Length', '0'); self.end_headers(); return
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        env = {**os.environ, 'GIT_PROJECT_ROOT': ROOT, 'GIT_HTTP_EXPORT_ALL': '1', 'PATH_INFO': path, 'QUERY_STRING': query, 'REQUEST_METHOD': self.command,
               'CONTENT_TYPE': self.headers.get('Content-Type') or '', 'CONTENT_LENGTH': str(len(body)), 'HTTP_CONTENT_ENCODING': self.headers.get('Content-Encoding') or '',
               'GIT_PROTOCOL': self.headers.get('Git-Protocol') or '', 'REMOTE_ADDR': '127.0.0.1'}
        out = subprocess.run(['git', 'http-backend'], input=body, stdout=subprocess.PIPE, env=env).stdout
        head, _, data = out.partition(b'\r\n\r\n'); status = 200; hs = []
        for l in head.decode().split('\r\n'):
            k, _, v = l.partition(': ')
            if k.lower() == 'status': status = int(v.split()[0])
            elif k: hs.append((k, v))
        self.send_response(status); [self.send_header(*h) for h in hs]; self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
    do_GET = do_POST = go
    def log_message(self, *a): pass
ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
