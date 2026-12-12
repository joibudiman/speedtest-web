#!/usr/bin/env python3
"""Web Speedtest — server tanpa dependency (Python 3 saja).

Jalankan:  python3 server.py [port]     (default 3000, atau env PORT)
Lalu buka: http://localhost:3000
"""
import json
import os
import socket
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "3000"))
PUBLIC_DIR = Path(__file__).resolve().parent / "public"

# Buffer pola 1 MB dipakai ulang untuk semua request download.
CHUNK = bytes(range(256)) * 4096

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # redam log per-request
        pass

    # ---------- util ----------
    def send_json(self, obj):
        body = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    # ---------- routing ----------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/ping":
            self.send_json({"ok": True, "t": int(time.time() * 1000)})
            return

        if path == "/api/info":
            self.send_json({"ip": self.client_address[0], "serverPort": PORT})
            return

        if path == "/api/download":
            try:
                total = int(parse_qs(parsed.query).get("bytes", ["25000000"])[0])
            except ValueError:
                total = 25_000_000
            total = max(0, min(total, 500 * 1024 * 1024))
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(total))
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            sent = 0
            try:
                while sent < total:
                    n = min(len(CHUNK), total - sent)
                    self.wfile.write(CHUNK if n == len(CHUNK) else CHUNK[:n])
                    sent += n
            except (BrokenPipeError, ConnectionResetError):
                pass  # klien berhenti di tengah jalan — normal saat tes dibatalkan
            return

        # --- file statis ---
        rel = "index.html" if path == "/" else path.lstrip("/")
        file_path = (PUBLIC_DIR / rel).resolve()
        if PUBLIC_DIR.resolve() not in file_path.parents and file_path != PUBLIC_DIR.resolve():
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if not file_path.is_file():
            body = "404 — file tidak ditemukan".encode()
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        data = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(file_path.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if urlparse(self.path).path != "/api/upload":
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        length = int(self.headers.get("Content-Length") or 0)
        received = 0
        start = time.time()
        try:
            while received < length:
                chunk = self.rfile.read(min(1024 * 1024, length - received))
                if not chunk:
                    break
                received += len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.send_json({"received": received, "ms": int((time.time() - start) * 1000)})

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()


def local_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return ips


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print("\n  Web Speedtest berjalan di:", flush=True)
    print(f"    http://localhost:{PORT}", flush=True)
    for ip in local_ips():
        print(f"    http://{ip}:{PORT}  (jaringan lokal)", flush=True)
    print("\n  Tekan Ctrl+C untuk berhenti.\n", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Berhenti.")
