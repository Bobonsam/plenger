# Plenger

Pantau harga kripto, logam mulia, dan kurs dolar–rupiah — aplikasi Android
buatan bobon (Academy Plenger). Tiga tab, Bahasa Indonesia, tanpa
akun, tanpa kunci API.

## Fitur v1.2.4

- **Harga live**: BTC, ETH, SOL, BNB, HYPE, XRP (CoinGecko), emas XAU dan
  perak XAG (spot, gold-api.com), kurs USD/IDR (Frankfurter).
- **Tab Harga | Belajar | Alat**: materi Academy Plenger inti tertanam
  offline (4 kelas, roadmap 4 arc, rank, anti-scam/jurnal/komunitas,
  FAQ, DYOR), loading masuk aplikasi berlogo asli, dan tab Alat berisi
  kalkulator USD↔Rupiah, emas/perak per gram, konversi jumlah aset,
  dan untung/rugi sederhana memakai harga live.
- **Hero Bitcoin** gelap: logo Bitcoin oranye asli, harga raksasa, % 24 jam, sparkline 7 hari. Logo ETH/SOL/BNB/HYPE/XRP/emas/perak juga simbol aslinya, dengan fallback SVG offline.
- **Toggle mata uang** bendera Amerika Serikat + $ USD / bendera Indonesia + Rp Rupiah (tersimpan di perangkat).
- **Grafik kurs** 30 titik + statistik hari terakhir / 7 hari / selama chart.
- **Detail tiap aset**: % 1 jam / 24 jam / 7 hari, tertinggi–terendah 24 jam.
- **BTC otomatis tiap $500**: preset bawaan aktif sendiri sejak aplikasi
  dibuka/diperbarui — naik/turun melewati kelipatan $500 langsung
  notifikasi, tanpa isi form. Status + saklar mematikan/menghidupkan
  lagi ada sebagai kartu kecil di tab Harga (pilihan tersimpan).
- **Ringkasan koin tiap 4 jam**: satu notifikasi background berisi
  ETH, SOL, BNB, HYPE, XRP (isi notifikasi BTC ringkas tanpa label
  langkah). Jadwal persisten, dipulihkan sesudah reboot/update, dan
  tidak ada notifikasi pantauan persisten.
- **Menu Alarm + alarm manual tidak ada** (keputusan final bobon):
  navigasi hanya Harga | Belajar | Alat. Alarm manual lama dibuang
  saat migrasi dan tidak dijalankan lagi.
- Refresh otomatis tiap 60 detik saat aplikasi terbuka; cache 2 menit;
  kalau sumber gagal, tampil harga terakhir yang berhasil diambil + pesan
  kesalahan — **tidak ada angka yang dikarang**.

## Status jujur (v1.2.4 — notif biasa tanpa Blaze)

- **Alarm bunyi juga saat aplikasi tidak dibuka**, memakai rantai
  exact alarm Android: harga dicek sekitar tiap 45 detik langsung dari HP
  dan **tidak ada notifikasi pantauan persisten** — notifikasi hanya muncul
  saat target kena. Tanpa server, tanpa Firebase Blaze, tanpa kartu.
- Izin exact alarm memakai `SCHEDULE_EXACT_ALARM` (bobon izinkan lewat
  Settings bila diminta), bukan `USE_EXACT_ALARM` yang peruntukannya
  dibatasi aplikasi alarm/kalender. Tanpa izin itu cek tetap dijadwalkan
  sebagai fallback, tetapi waktunya tidak dijamin 45 detik.
- Kalau target kena: notifikasi prioritas tinggi di layar kunci
  (ikon Plenger + judul + harga pemicu + catatan), banner amber di aplikasi.
- **Trade-off**: baterai/data kepakai sedikit selama alarm aktif.
  Xiaomi (dan OEM lain) dapat menunda alarm latar belakang —
  izinkan autostart + baterai tanpa batas untuk Plenger bila perlu.
  Doze/baterai tetap bisa menunda cek pada sebagian perangkat.
- FCM (`functions/` + `FCM-SETUP.md`) tetap opsi masa depan saja dan
  **tidak aktif** di v1.2.4.
- **Sengaja TIDAK ada polling background 15 menit** (perintah bobon).

## Sumber data

| Data | Sumber | Kunci |
|---|---|---|
| Kripto | CoinGecko public API | tidak perlu |
| Emas/perak spot | gold-api.com | tidak perlu |
| Perubahan emas/perak 24j/7h | Yahoo Finance chart API | tidak perlu |
| Kurs USD/IDR | Frankfurter API | tidak perlu |

Kalau suatu sumber gagal, field yang bersangkutan tampil "—" — tidak pernah
diisi angka karangan.

## Struktur repo

```
index.html / app.js / styles.css   Aplikasi web (vanilla, tanpa build step)
assets/logo-ap-original.jpg        Logo Academy Plenger ASLI buatan bobon (1600×1600)
capacitor.config.ts                appId id.bobonsam.plenger, webDir www
package.json                       Capacitor 7 + local-notifications + preferences
native/                            Plugin + exact alarm receiver/checker (Java)
scripts/inject-android.mjs         Injeksi kode native ke android/ saat build
functions/                         Watcher FCM opsi masa depan (tidak aktif)
firebase.json                      Konfigurasi deploy functions
FCM-SETUP.md                       Opsi Firebase masa depan (tidak aktif di v1.2.4)
.github/workflows/build-apk.yml    Build APK otomatis → GitHub Releases
```

Catatan: folder `android/` dan `www/` TIDAK masuk repo (dibuat saat build).
Ikon launcher/adaptive/notifikasi, favicon, dan logo header semuanya
diturunkan langsung dari `assets/logo-ap-original.jpg` — logo Academy
Plenger asli buatan bobon, bukan gambar ulang/teks AP.

## Build

### Otomatis (GitHub Actions)

Setiap push ke `main` + tombol manual: build APK debug → Release
`v1.2.4` dengan `app-debug.apk`. Unduh di tab **Releases** repo ini.

### Lokal

```bash
npm install
npm run sync:web        # salin file web ke www/
npx cap add android     # sekali saja (butuh Android SDK)
npx cap sync android
node scripts/inject-android.mjs   # plugin + exact alarm receiver + manifest
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Butuh: Node 20+, Java 21, Android SDK (API 35).

## Keamanan

- Tidak ada kunci API, token, atau kredensial apa pun di repo ini.
- `google-services.json` dan service-account key **dilarang masuk repo**
  (sudah ditutup `.gitignore`).
- Alarm tersimpan lokal di perangkat (localStorage + salinan
  SharedPreferences untuk receiver native). Tidak ada server.

## Bukan saran keuangan

Harga bisa berubah sewaktu-waktu. Aplikasi ini hanya menampilkan harga —
bukan saran keuangan.
