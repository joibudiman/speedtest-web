/**
 * Web Speedtest — versi Cloudflare Worker.
 *
 * Static UI (folder public/) dilayani lewat binding ASSETS,
 * sedangkan endpoint tes diimplementasikan di Worker ini:
 *   GET  /api/ping               -> {"ok":true,"t":...}
 *   GET  /api/download?bytes=N   -> stream N byte (maks 500 MB)
 *   POST /api/upload             -> {"received":N,"ms":...}
 *   GET  /api/info               -> IP klien + colo edge Cloudflare
 *
 * Deploy:  npx wrangler login && npx wrangler deploy
 * (lihat wrangler.toml — binding ASSETS menunjuk ./public)
 */

// Buffer pola 1 MB dipakai ulang untuk semua request download.
const CHUNK = new Uint8Array(1024 * 1024);
for (let i = 0; i < CHUNK.length; i++) CHUNK[i] = i & 0xff;

const MAX_DOWNLOAD = 500 * 1024 * 1024;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function handleDownload(url) {
  let total = parseInt(url.searchParams.get("bytes") || "25000000", 10);
  if (!Number.isFinite(total) || total < 0) total = 0;
  total = Math.min(total, MAX_DOWNLOAD);

  let sent = 0;
  // pull() dipanggil runtime saat konsumen siap — menghormati backpressure,
  // tidak menumpuk seluruh payload di memori sekaligus.
  const stream = new ReadableStream({
    pull(controller) {
      if (sent >= total) {
        controller.close();
        return;
      }
      const n = Math.min(CHUNK.length, total - sent);
      controller.enqueue(n === CHUNK.length ? CHUNK : CHUNK.slice(0, n));
      sent += n;
    },
    cancel() {
      sent = total; // klien berhenti di tengah jalan — tes dibatalkan, selesai.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(total),
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

async function handleUpload(request) {
  const start = Date.now();
  let received = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
    }
  } else {
    const buf = await request.arrayBuffer();
    received = buf.byteLength;
  }
  return json({ received, ms: Date.now() - start });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/ping") {
      return json({ ok: true, t: Date.now() });
    }

    if (url.pathname === "/api/info") {
      const ip =
        request.headers.get("cf-connecting-ip") ||
        (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
        "";
      return json({
        ip,
        colo: request.cf?.colo || null,
        serverPort: 443,
      });
    }

    if (url.pathname === "/api/download" && request.method === "GET") {
      return handleDownload(url);
    }

    if (url.pathname === "/api/upload") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
          },
        });
      }
      if (request.method === "POST") {
        return handleUpload(request);
      }
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "endpoint tidak ditemukan" }, 404);
    }

    // Sisanya: static assets (index.html, style.css, app.js, screenshot.jpg)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Binding ASSETS tidak tersedia. Deploy dengan wrangler.toml yang disertakan.", {
      status: 500,
    });
  },
};
