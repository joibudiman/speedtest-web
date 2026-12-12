const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

// Buffer pola 1 MB dipakai ulang untuk semua request download.
const CHUNK = Buffer.alloc(1024 * 1024);
for (let i = 0; i < CHUNK.length; i++) CHUNK[i] = i & 0xff;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

function sendJson(res, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(200, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // --- API: Ping ---
  if (url.pathname === "/api/ping") {
    sendJson(res, { ok: true, t: Date.now() });
    return;
  }

  // --- API: Info klien ---
  if (url.pathname === "/api/info") {
    const ip =
      req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      "";
    sendJson(res, { ip: ip.replace(/^::ffff:/, ""), serverPort: Number(PORT) });
    return;
  }

  // --- API: Download — stream sejumlah byte ---
  // Contoh: /api/download?bytes=25000000
  if (url.pathname === "/api/download") {
    const total = Math.min(
      Math.max(parseInt(url.searchParams.get("bytes") || "25000000", 10) || 0, 0),
      500 * 1024 * 1024
    );
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": total,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      Pragma: "no-cache",
      "Access-Control-Allow-Origin": "*",
    });
    let sent = 0;
    const writeMore = () => {
      let ok = true;
      while (sent < total && ok) {
        const n = Math.min(CHUNK.length, total - sent);
        sent += n;
        ok = res.write(n === CHUNK.length ? CHUNK : CHUNK.subarray(0, n));
      }
      if (sent >= total) res.end();
    };
    res.on("drain", writeMore);
    req.on("close", () => res.destroy());
    writeMore();
    return;
  }

  // --- API: Upload — hitung byte yang masuk ---
  if (url.pathname === "/api/upload") {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      return res.end();
    }
    let received = 0;
    const start = Date.now();
    req.on("data", (chunk) => {
      received += chunk.length;
    });
    req.on("end", () => {
      sendJson(res, { received, ms: Date.now() - start });
    });
    req.on("error", () => res.destroy());
    return;
  }

  // --- File statis dari public/ ---
  let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
  filePath = path.normalize(path.join(PUBLIC_DIR, filePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("404 — file tidak ditemukan");
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
});

server.listen(PORT, () => {
  const nets = Object.values(os.networkInterfaces())
    .flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal)
    .map((n) => n.address);
  console.log(`\n  Web Speedtest berjalan di:`);
  console.log(`    http://localhost:${PORT}`);
  nets.forEach((ip) => console.log(`    http://${ip}:${PORT}  (jaringan lokal)`));
  console.log(`\n  Tekan Ctrl+C untuk berhenti.\n`);
});
