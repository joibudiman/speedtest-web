# ⚡ Web Speedtest

Web speedtest mandiri untuk mengukur **ping, jitter, download, dan upload** secara real-time
di browser — dengan tampilan minimalis ala fast.com, riwayat tes, dan tombol salin/bagikan hasil.
Tanpa dependency sama sekali — pilih salah satu:

<p align="center">
  <img src="screenshot.jpg" width="480" alt="Tampilan Web Speedtest — angka kecepatan besar dan tombol GO" />
</p>

## Cara menjalankan

```bash
python3 server.py   # cara termudah: Python 3 sudah ada di mana-mana (tanpa Node)
# atau, bila Node.js ≥ 18 terpasang:
npm start
```

Lalu buka di browser:

- `http://localhost:3000` (di mesin ini)
- `http://<IP-lokal>:3000` (dari HP/perangkat lain di jaringan Wi-Fi yang sama —
  IP-nya ditampilkan server saat start)

> Meng-host server ini di jaringan lokal akan mengukur kecepatan **perangkat → server lokal**.
> Untuk mengukur kecepatan internet sungguhan dari mana saja, pilih **Cloudflare** pada
> bagian *Pengaturan* di halaman (atau buka `index.html` langsung — mode otomatis akan
> memakai Cloudflare bila server lokal tidak terjangkau).

## Fitur

- **Ping & jitter** — 10× pengukuran, dilaporkan sebagai median + jitter rata-rata.
- **Download** — 4 koneksi paralel streaming, dihitung byte-per-detik secara real-time.
- **Upload** — 4 koneksi paralel via `XMLHttpRequest` dengan progres byte real-time.
- **UI minimalis ala fast.com** — satu angka besar di tengah layar + tombol lingkaran **GO**;
  ping, upload, kualitas, dan riwayat tersembunyi di balik *"Tampilkan info lainnya"*,
  sedangkan pengaturan (server & durasi) lewat ikon gear ⚙ di pojok kanan atas.
- **Durasi fleksibel**: 5 detik (cepat), 10 detik (normal), 20 detik (teliti).
  Hasil akhir dihitung dari sampel stabil (25% awal dibuang agar ramp-up koneksi tidak menekan hasil).
- **Riwayat** tersimpan di `localStorage` (10 tes terakhir).
- **Salin / Bagikan** hasil ke clipboard atau Web Share API.

## Struktur

```
.
├── server.py          # Server statis + API tes (Python 3, tanpa dependency) ← pakai ini
├── server.js          # Versi sama dalam Node.js (tanpa framework)
├── worker.js          # Versi Cloudflare Worker (API tes di edge)
├── wrangler.toml      # Konfigurasi Workers + Static Assets
├── package.json
└── public/
    ├── index.html     # Struktur halaman (minimalis, satu angka besar + GO)
    ├── style.css      # Tampilan terang ala fast.com, responsif
    └── app.js         # Logika tes: ping, download, upload, riwayat
```

## Deploy ke Cloudflare Workers

Bisa — UI dilayani sebagai **Workers Static Assets** dan endpoint tes
(`/api/ping`, `/api/download`, `/api/upload`, `/api/info`) diimplementasikan
di `worker.js` (download di-stream dengan `ReadableStream` pull-based,
upload dihitung dari body stream — hemat CPU & memori).

```bash
npx wrangler login     # sekali saja, login lewat browser
npx wrangler deploy    # atau: npm run deploy
```

Hasilnya di `https://speedtest-web.<akun-kamu>.workers.dev`.
Mode “Server lokal” di halaman lalu menunjuk ke Worker ini
(artinya: kecepatanmu ke edge Cloudflare terdekat).
Uji lokal tanpa deploy: `npx wrangler dev` (`npm run worker:dev`).
Tentu saja mode **Cloudflare** tetap bisa dipakai di deploy mana pun.

## API server (`server.py` / `server.js` / `worker.js` — endpoint sama)

| Endpoint | Fungsi |
|---|---|
| `GET /api/ping` | Balasan JSON ringan untuk pengukuran latensi |
| `GET /api/download?bytes=N` | Stream `N` byte (maks 500 MB) untuk tes download |
| `POST /api/upload` | Menerima body & melaporkan jumlah byte yang diterima |
| `GET /api/info` | IP klien yang terlihat server |

Port bisa diganti: `python3 server.py 8080` atau `PORT=8080 npm start`.

## Catatan akurasi

- Hasil dipengaruhi Wi-Fi, jarak ke router, beban jaringan, dan spesifikasi server.
- Untuk angka internet yang mewakili ISP-mu, gunakan mode Cloudflare — atau host
  `server.js` di VPS / deploy `worker.js` ke Cloudflare Workers (edge terdekat).
- Tes ini mengunduh/mengunggah data uji dalam jumlah besar (puluhan–ratusan MB);
  hati-hati bila kuota internet terbatas.
