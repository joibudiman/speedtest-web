"use strict";

/* =====================================================================
   Web Speedtest — UI minimalis ala fast.com
   Satu angka besar (kecepatan saat ini) + tombol GO.
   Ping, upload, riwayat, dan pengaturan ada di "info lainnya" / gear.
   ===================================================================== */

const $ = (id) => document.getElementById(id);
const els = {
  phaseLabel: $("phaseLabel"), speedValue: $("speedValue"), speedUnit: $("speedUnit"),
  speedSub: $("speedSub"), progressFill: $("progressFill"),
  progressText: $("progressText"), timerText: $("timerText"),
  mainBtn: $("mainBtn"),
  moreToggle: $("moreToggle"), moreToggleText: $("moreToggleText"), moreChevron: $("moreChevron"),
  moreInfo: $("moreInfo"),
  settingsToggle: $("settingsToggle"), settingsPanel: $("settingsPanel"),
  serverSelect: $("serverSelect"), durationSelect: $("durationSelect"), endpointHint: $("endpointHint"),
  serverInfoText: $("serverInfoText"), serverDetail: $("serverDetail"),
  resPing: $("resPing"), resJitter: $("resJitter"), resDown: $("resDown"), resUp: $("resUp"),
  resDownSub: $("resDownSub"), resUpSub: $("resUpSub"),
  resRating: $("resRating"), resVerdict: $("resVerdict"),
  copyBtn: $("copyBtn"), shareBtn: $("shareBtn"), copyHint: $("copyHint"),
  historyTable: $("historyTable"), historyBody: $("historyBody"),
  historyEmpty: $("historyEmpty"), clearHistoryBtn: $("clearHistoryBtn"),
};

/* ===================== Konstanta ===================== */
const CF_BASE = "https://speed.cloudflare.com";
const WORKERS_DOWN = 4;
const WORKERS_UP = 4;
const DOWNLOAD_CHUNK = 25 * 1024 * 1024;
const UPLOAD_CHUNK_MB = 10;
const SAMPLE_MS = 200;

/* Format angka besar ala fast.com: <10 pakai 1 desimal, selebihnya bulat. */
function fmtSpeed(v) {
  if (!isFinite(v) || v <= 0) return "0";
  return v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString("id-ID");
}

/* ===================== Endpoint ===================== */
const Endpoints = {
  local: {
    name: "Server lokal",
    pingUrl: () => `${location.origin}/api/ping`,
    downloadUrl: (bytes) => `${location.origin}/api/download?bytes=${bytes}`,
    uploadUrl: () => `${location.origin}/api/upload`,
  },
  cloudflare: {
    name: "Cloudflare",
    pingUrl: () => `${CF_BASE}/__down?bytes=0`,
    downloadUrl: (bytes) => `${CF_BASE}/__down?bytes=${bytes}&r=${Math.random()}`,
    uploadUrl: () => `${CF_BASE}/__up`,
  },
};

function fetchWithTimeout(url, ms, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...options, cache: "no-store", signal: ctrl.signal })
    .finally(() => clearTimeout(timer));
}

async function resolveEndpoint() {
  const pref = els.serverSelect.value;
  const canLocal = location.protocol === "http:" || location.protocol === "https:";
  if (pref === "local") {
    if (!canLocal) throw new Error("Mode lokal butuh server berjalan (python3 server.py), tidak bisa dari file://");
    await fetchWithTimeout(Endpoints.local.pingUrl(), 3000);
    return Endpoints.local;
  }
  if (pref === "cloudflare") return Endpoints.cloudflare;
  if (canLocal) {
    try {
      await fetchWithTimeout(Endpoints.local.pingUrl(), 2500);
      return Endpoints.local;
    } catch { /* lanjut ke Cloudflare */ }
  }
  return Endpoints.cloudflare;
}

/* ===================== Info koneksi (IP & lokasi) ===================== */
async function loadServerInfo() {
  try {
    const text = await (await fetchWithTimeout("https://www.cloudflare.com/cdn-cgi/trace", 5000)).text();
    const info = Object.fromEntries(
      text.trim().split("\n").map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1)]; })
    );
    const parts = [];
    if (info.ip) parts.push(`IP ${info.ip}`);
    if (info.loc) parts.push(info.loc);
    if (info.colo) parts.push(`server ${info.colo}`);
    els.serverInfoText.textContent = parts.join(" · ");
    els.serverDetail.textContent = parts.length ? `Koneksi terdeteksi: ${parts.join(" · ")}` : "";
  } catch {
    els.serverInfoText.textContent = "";
    els.serverDetail.textContent = "Info koneksi tidak tersedia (offline?).";
  }
}

/* ===================== Controller tes ===================== */
// `stopped` hanya berubah bila user menekan tombol saat tes berjalan.
// Pembersihan antar-fase memakai finishPhase() agar tidak ikut membatalkan tes.
let activeTest = null;

function newTestController() {
  return { stopped: false, controllers: new Set(), xhrs: new Set(), _phase: null };
}
function abortPhase(ctrl) {
  ctrl.controllers.forEach((c) => c.abort());
  ctrl.xhrs.forEach((x) => x.abort());
  ctrl.controllers.clear();
  ctrl.xhrs.clear();
}
function stopTest(ctrl) {
  ctrl.stopped = true;
  abortPhase(ctrl);
}
// View adapter untuk worker: stop bila tes dihentikan user ATAU fase selesai.
// Tanpa flag per-fase ini, worker akan memulai request baru setelah abortPhase()
// di akhir fase — sehingga Promise.allSettled(workers) tidak pernah selesai.
function phaseState(ctrl) {
  const phase = { stopped: false };
  ctrl._phase = phase;
  return {
    get stop() { return ctrl.stopped || phase.stopped; },
    controllers: ctrl.controllers,
    xhrs: ctrl.xhrs,
  };
}
function finishPhase(ctrl) {
  if (ctrl._phase) ctrl._phase.stopped = true;
  abortPhase(ctrl);
}

/* ===================== Tampilan utama ===================== */
function setPhaseUI(phase) {
  const labels = {
    ping: ["LATENSI (PING) ANDA", "ms"],
    download: ["KECEPATAN UNDUHAN ANDA", "Mbps"],
    upload: ["KECEPATAN UNGGAHAN ANDA", "Mbps"],
    done: ["KECEPATAN UNDUHAN ANDA", "Mbps"],
    idle: ["KECEPATAN UNDUHAN ANDA", "Mbps"],
  };
  const [label, unit] = labels[phase] || labels.idle;
  els.phaseLabel.textContent = label;
  els.speedUnit.textContent = unit;
}

function setProgress(frac, text) {
  els.progressFill.style.width = `${Math.round(Math.min(Math.max(frac, 0), 1) * 100)}%`;
  if (text) els.progressText.textContent = text;
}

function setMainButtonRunning(running) {
  els.mainBtn.classList.toggle("is-running", running);
  els.mainBtn.textContent = running ? "■" : "GO";
  els.mainBtn.setAttribute("aria-label", running ? "Berhenti" : "Mulai tes");
}

/* ---- Ping & jitter ---- */
async function runPing(endpoint, ctrl) {
  const samples = [];
  setPhaseUI("ping");
  for (let i = 0; i < 10 && !ctrl.stopped; i++) {
    try {
      const t0 = performance.now();
      await fetchWithTimeout(endpoint.pingUrl(), 5000);
      const ms = performance.now() - t0;
      samples.push(ms);
      els.speedValue.textContent = ms < 10 ? ms.toFixed(1) : String(Math.round(ms));
      els.speedSub.textContent = `Ping ${i + 1}/10 · terbaik ${Math.min(...samples).toFixed(1)} ms`;
      setProgress((i + 1) / 10, "Mengukur latensi…");
    } catch { /* abaikan request gagal */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  if (!samples.length) throw new Error("Gagal mengukur ping — periksa koneksi/server tes.");
  // Jitter dari urutan waktu ASLI (sebelum pengurutan untuk median).
  const ordered = [...samples];
  const jitter = ordered.length > 1
    ? ordered.slice(1).reduce((acc, v, i) => acc + Math.abs(v - ordered[i]), 0) / (ordered.length - 1)
    : 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { ping: median, jitter };
}

/* ---- Download (streaming, koneksi paralel) ---- */
async function downloadWorker(endpoint, state, counter) {
  while (!state.stop) {
    const ctrl = new AbortController();
    state.controllers.add(ctrl);
    try {
      const resp = await fetch(endpoint.downloadUrl(DOWNLOAD_CHUNK), { cache: "no-store", signal: ctrl.signal });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
      const reader = resp.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        counter.bytes += value.length;
        if (state.stop) { reader.cancel().catch(() => {}); break; }
      }
    } catch {
      if (state.stop) return;
      await new Promise((r) => setTimeout(r, 250));
    } finally {
      state.controllers.delete(ctrl);
    }
  }
}

/* ---- Upload (XHR agar progres byte terhitung real-time) ---- */
let uploadPayload = null;
function getUploadPayload() {
  if (!uploadPayload) {
    const buf = new ArrayBuffer(UPLOAD_CHUNK_MB * 1024 * 1024);
    const view = new Uint8Array(buf);
    for (let i = 0; i < view.length; i += 4096) view[i] = i & 0xff;
    uploadPayload = new Blob([buf], { type: "application/octet-stream" });
  }
  return uploadPayload;
}

function uploadOnce(url, state, counter) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    state.xhrs.add(xhr);
    let lastLoaded = 0, counted = 0;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const delta = e.loaded - lastLoaded;
        if (delta > 0) { counter.bytes += delta; counted += delta; lastLoaded = e.loaded; }
      }
    };
    xhr.onload = () => {
      if (counted === 0) counter.bytes += xhr.sendBytes || 0; // browser tanpa progres upload
      state.xhrs.delete(xhr);
      resolve();
    };
    xhr.onerror = xhr.onabort = () => { state.xhrs.delete(xhr); resolve(); };
    xhr.open("POST", url, true);
    xhr.sendBytes = UPLOAD_CHUNK_MB * 1024 * 1024;
    xhr.send(getUploadPayload());
  });
}

async function uploadWorker(endpoint, state, counter) {
  while (!state.stop) {
    await uploadOnce(endpoint.uploadUrl(), state, counter);
    if (state.stop) break;
    await new Promise((r) => setTimeout(r, 30));
  }
}

/* ---- Fase transfer: sampling kecepatan tiap 200ms ---- */
async function runTransfer(phase, endpoint, ctrl, durationSec) {
  setPhaseUI(phase);
  const state = phaseState(ctrl);
  const counter = { bytes: 0 };
  const workers = [];
  const n = phase === "download" ? WORKERS_DOWN : WORKERS_UP;
  const workerFn = phase === "download" ? downloadWorker : uploadWorker;
  for (let i = 0; i < n; i++) workers.push(workerFn(endpoint, state, counter));

  const start = performance.now();
  const end = start + durationSec * 1000;
  let lastBytes = 0, lastT = start;
  let display = 0;
  const samples = [];

  await new Promise((resolve) => {
    const tick = () => {
      const now = performance.now();
      const dt = (now - lastT) / 1000;
      if (dt >= 0.05) {
        const inst = ((counter.bytes - lastBytes) * 8) / dt / 1e6;
        lastBytes = counter.bytes; lastT = now;
        display = display === 0 ? inst : display * 0.65 + inst * 0.35; // smoothing ala fast.com
        samples.push({ t: now - start, mbps: inst });
        els.speedValue.textContent = fmtSpeed(display);
        els.speedSub.textContent = phase === "download"
          ? `${(counter.bytes / 1048576).toFixed(1)} MB terunduh`
          : `${(counter.bytes / 1048576).toFixed(1)} MB terunggah`;
      }
      const elapsed = now - start;
      setProgress(elapsed / (durationSec * 1000), `Tes ${phase}… ${Math.round(elapsed / 1000)}s / ${durationSec}s`);
      els.timerText.textContent = `${Math.max(0, (end - now) / 1000).toFixed(1)} dtk lagi`;
      if (now >= end || ctrl.stopped) resolve();
      else setTimeout(tick, SAMPLE_MS);
    };
    tick();
  });

  finishPhase(ctrl);
  await Promise.allSettled(workers);

  // Hasil akhir: rata-rata sampel setelah 25% awal (ramp-up dibuang).
  const steady = samples.filter((s) => s.t > durationSec * 250);
  const usable = steady.length >= 3 ? steady : samples;
  const mbps = usable.length ? usable.reduce((a, s) => a + s.mbps, 0) / usable.length : 0;
  return { mbps, totalMB: counter.bytes / 1048576 };
}

/* ===================== Alur utama ===================== */
let lastResult = null;

async function runTest() {
  const durationSec = parseInt(els.durationSelect.value, 10);
  const ctrl = newTestController();
  activeTest = ctrl;

  setMainButtonRunning(true);
  setPhaseUI("idle");
  els.speedValue.textContent = "0";
  setProgress(0, "Memilih server tes…");
  els.timerText.textContent = "";
  els.resPing.textContent = els.resJitter.textContent = "—";
  els.resDown.textContent = els.resUp.textContent = "—";
  els.resDownSub.textContent = els.resUpSub.textContent = "—";
  els.resRating.textContent = "—";
  els.resVerdict.textContent = "Mengukur…";
  els.copyBtn.disabled = els.shareBtn.disabled = true;
  els.copyHint.textContent = "";

  try {
    const endpoint = await resolveEndpoint();
    els.endpointHint.textContent = `Server aktif: ${endpoint.name} — ${endpoint === Endpoints.local ? location.origin : CF_BASE}`;
    if (ctrl.stopped) throw new Error("STOPPED");

    const { ping, jitter } = await runPing(endpoint, ctrl);
    if (ctrl.stopped) throw new Error("STOPPED");
    els.resPing.textContent = ping.toFixed(1);
    els.resJitter.textContent = jitter.toFixed(1);
    await new Promise((r) => setTimeout(r, 400));

    const down = await runTransfer("download", endpoint, ctrl, durationSec);
    if (ctrl.stopped) throw new Error("STOPPED");
    els.resDown.textContent = down.mbps.toFixed(2);
    els.resDownSub.textContent = `${down.totalMB.toFixed(1)} MB terunduh`;
    await new Promise((r) => setTimeout(r, 400));

    const up = await runTransfer("upload", endpoint, ctrl, durationSec);
    if (ctrl.stopped) throw new Error("STOPPED");
    els.resUp.textContent = up.mbps.toFixed(2);
    els.resUpSub.textContent = `${up.totalMB.toFixed(1)} MB terunggah`;

    // Selesai: tampilkan lagi kecepatan download sebagai angka utama, ala fast.com.
    setPhaseUI("done");
    els.speedValue.textContent = fmtSpeed(down.mbps);
    els.speedSub.textContent = "Tes selesai — tekan GO untuk tes ulang";
    setProgress(1, "Tes selesai ✓");
    els.timerText.textContent = "";

    lastResult = {
      ping: +ping.toFixed(1), jitter: +jitter.toFixed(1),
      download: +down.mbps.toFixed(2), upload: +up.mbps.toFixed(2),
      server: endpoint.name, at: new Date(),
    };
    rateResult(lastResult);
    saveHistory(lastResult);
    els.copyBtn.disabled = els.shareBtn.disabled = false;
  } catch (err) {
    if (err.message === "STOPPED" || ctrl.stopped) {
      setPhaseUI("idle");
      setProgress(0, "Tes dibatalkan.");
      els.timerText.textContent = "";
      els.speedSub.textContent = "Dibatalkan — tekan GO untuk mencoba lagi";
    } else {
      setPhaseUI("idle");
      els.speedValue.textContent = "0";
      els.speedSub.innerHTML = `⚠️ ${err.message}<br>Coba pilih Cloudflare di Pengaturan, atau jalankan <b>python3 server.py</b>.`;
      setProgress(0, "Terjadi kesalahan.");
      els.timerText.textContent = "";
    }
  } finally {
    activeTest = null;
    setMainButtonRunning(false);
  }
}

function rateResult(r) {
  let label, verdict;
  if (r.download >= 100 && r.ping < 30) {
    label = "Sangat Cepat";
    verdict = "Streaming 4K, gaming & meeting berat: lancar.";
  } else if (r.download >= 25) {
    label = "Cepat";
    verdict = "Streaming HD/4K dan video call sangat lancar.";
  } else if (r.download >= 10) {
    label = "Cukup";
    verdict = "Streaming HD oke; banyak perangkat sekaligus mulai terasa.";
  } else if (r.download >= 3) {
    label = "Lambat";
    verdict = "Cukup untuk browsing & SD video; hindari download besar.";
  } else {
    label = "Sangat Lambat";
    verdict = r.ping > 150 ? "Ping tinggi — coba router/server lain atau hubungi ISP." : "Coba tes ulang atau pindah lebih dekat ke router.";
  }
  els.resRating.textContent = label;
  els.resVerdict.textContent = verdict;
}

/* ===================== Riwayat (localStorage) ===================== */
const HISTORY_KEY = "speedtest_history_v1";

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; } catch { return []; }
}
function saveHistory(entry) {
  const list = loadHistory();
  list.unshift({ ...entry, at: entry.at.toISOString() });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 10)));
  renderHistory();
}
function renderHistory() {
  const list = loadHistory();
  els.historyEmpty.classList.toggle("hidden", list.length > 0);
  els.historyTable.classList.toggle("hidden", list.length === 0);
  els.historyBody.innerHTML = list.map((h) => {
    const t = new Date(h.at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    return `<tr><td>${t}</td><td>${h.ping} ms</td><td>${h.download} Mbps</td><td>${h.upload} Mbps</td></tr>`;
  }).join("");
}

/* ===================== Salin & bagikan ===================== */
function resultText() {
  if (!lastResult) return "";
  const r = lastResult;
  return [
    "⚡ Hasil Speedtest",
    `Ping: ${r.ping} ms (jitter ${r.jitter} ms)`,
    `Download: ${r.download} Mbps`,
    `Upload: ${r.upload} Mbps`,
    `Server: ${r.server}`,
    `Waktu: ${r.at.toLocaleString("id-ID")}`,
  ].join("\n");
}
async function copyResult() {
  try {
    await navigator.clipboard.writeText(resultText());
    els.copyHint.textContent = "✓ Hasil tersalin ke clipboard.";
  } catch {
    els.copyHint.textContent = "Gagal menyalin — browser memblokir clipboard.";
  }
}
async function shareResult() {
  if (navigator.share) {
    try { await navigator.share({ title: "Hasil Speedtest", text: resultText(), url: location.href }); } catch { /* dibatalkan */ }
  } else copyResult();
}

/* ===================== Event & init ===================== */
// Satu tombol utama: GO untuk mulai / ulangi tes, ■ untuk berhenti.
els.mainBtn.addEventListener("click", () => {
  if (activeTest) stopTest(activeTest);
  else runTest();
});

els.moreToggle.addEventListener("click", () => {
  const open = els.moreInfo.classList.toggle("hidden") === false;
  els.moreToggleText.textContent = open ? "Sembunyikan info" : "Tampilkan info lainnya";
  els.moreChevron.classList.toggle("open", open);
  els.moreToggle.setAttribute("aria-expanded", String(open));
});

els.settingsToggle.addEventListener("click", () => {
  const open = els.settingsPanel.classList.toggle("hidden") === false;
  els.settingsToggle.classList.toggle("open", open);
});

els.copyBtn.addEventListener("click", copyResult);
els.shareBtn.addEventListener("click", shareResult);
els.clearHistoryBtn.addEventListener("click", () => {
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
});

loadServerInfo();
renderHistory();
