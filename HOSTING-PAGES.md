# Hosting web UI PQ Attest — langkah aktivasi (butuh persetujuan Raza)

Paket statis sudah siap di `docs/` (`index.html` + `app.js` 29,6 KB +
`logo-256.png`), hasil `cd web && npm run build`. Belum ada yang
dipublikasikan; langkah di bawah hanya dijalankan setelah Raza menyetujui.

## 1. Push file baru ke repo `robetz1487/pq-attest`

File yang perlu naik (branch `main`):

- `docs/index.html`, `docs/app.js`, `docs/logo-256.png` (paket hosting)
- `web/index.html`, `web/src/app.js`, `web/src/core.js`,
  `web/test-core.mjs`, `web/package.json`, `web/package-lock.json`
  (sumber + cara rebuild; `web/node_modules/` jangan ikut — sudah
  tertutup `.gitignore`)
- `README.md` (bagian Web UI baru)

Commit message usulan: `Add bundled web UI with wallet submission and Pages package`

## 2. Aktifkan GitHub Pages

Di https://github.com/robetz1487/pq-attest :

1. **Settings** → **Pages** (menu kiri, bagian "Code and automation")
2. **Build and deployment → Source:** `Deploy from a branch`
3. **Branch:** `main`, folder: `/docs` → **Save**
4. Tunggu 1–2 menit; URL situs: **https://robetz1487.github.io/pq-attest/**

## 3. Verifikasi setelah live

- Buka URL di atas: status registry harus "● live", jumlah atestasi ≥ 1,
  tabel menampilkan atestasi #0 handle Robetz1487.
- Klik Generate → Load sample scan JSON → Sign → Verify: hasil harus
  VALID (testnet), VALID (mainnet), REJECTED (tanda tangan dirusak).
- URL ini yang dipakai sebagai "Project website link" di submit final
  form hackathon (target 4 Jan 2027), menggantikan placeholder repo.

## Catatan

- Tidak ada biaya hosting; GitHub Pages gratis untuk repo publik.
- Setiap rebuild UI: `cd web && npm run build`, lalu push `docs/` lagi.
- Setelah deploy mainnet, alamat registry mainnet diisi di
  `web/src/core.js` (`NETWORKS.mainnet.registry`) dan UI diarahkan ke
  chain 196 untuk submit; verifikasi precompile mainnet sudah bekerja
  sekarang.
