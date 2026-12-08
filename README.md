# Plenger

Pantau harga kripto, logam mulia, dan kurs dolar–rupiah — aplikasi Android
buatan bobon (Academy Plenger). Satu halaman, Bahasa Indonesia, tanpa
akun, tanpa kunci API.

## Fitur v1

- **Harga live**: BTC, ETH, SOL, BNB, HYPE, XRP (CoinGecko), emas XAU dan
  perak XAG (spot, gold-api.com), kurs USD/IDR (Frankfurter).
- **Hero Bitcoin** gelap: harga raksasa, % 24 jam, sparkline 7 hari.
- **Toggle mata uang** $ USD / Rp Rupiah (tersimpan di perangkat).
- **Grafik kurs** 30 titik + statistik hari terakhir / 7 hari / selama chart.
- **Detail tiap aset**: % 1 jam / 24 jam / 7 hari, tertinggi–terendah 24 jam.
- **Alarm harga**: pasang target naik/turun per aset (termasuk kurs),
  catatan maks 80 karakter. Alarm yang kena muncul sebagai banner amber
  + notifikasi sistem.
- Refresh otomatis tiap 60 detik saat aplikasi terbuka; cache 2 menit;
  kalau sumber gagal, tampil harga terakhir yang berhasil diambil + pesan
  kesalahan — **tidak ada angka yang dikarang**.

## Status jujur (staging v1)

- **Alarm v1 HANYA dicek saat aplikasi terbuka** (tiap 60 detik) dan saat
  aplikasi dibuka kembali. Kalau kena saat aplikasi terbuka, notifikasi
  lokal langsung muncul di layar kunci (ikon Plenger + judul + isi).
- **Belum ada push saat aplikasi tertutup.** Itu fase 2 (Firebase Cloud
  Messaging) — watcher sudah disiapkan di `functions/`, langkahnya di
  `FCM-SETUP.md`. Bobon yang mengerjakan langkah Firebase-nya sendiri
  (butuh akun Google + paket Blaze, ~$0,10/bulan).
- **Sengaja TIDAK ada polling background 15 menit** di v1 (perintah bobon).
  Alarm latar belakang datang lewat FCM di fase 2, bukan lewat polling.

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
assets/icon.svg                    Logo AP Plenger (ungu #B44DFF di atas hitam)
assets/favicon.svg                 Favicon (varian logo yang sama)
assets/notification-icon.svg       Ikon kecil notifikasi (AP putih)
capacitor.config.ts                appId id.bobonsam.plenger, webDir www
package.json                       Capacitor 7 + local-notifications
functions/                         Watcher FCM fase 2 (Cloud Functions, Node 20)
firebase.json                      Konfigurasi deploy functions
FCM-SETUP.md                       Langkah Firebase yang bobon lakukan sendiri
.github/workflows/build-apk.yml    Build APK otomatis → GitHub Releases
```

Catatan: folder `android/` dan `www/` TIDAK masuk repo (dibuat saat build).
Logo asli AP (JPG 1600×1600 buatan bobon) adalah sumber desain
`assets/icon.svg`; file JPG-nya sendiri tidak masuk repo (biner).

## Build

### Otomatis (GitHub Actions)

Setiap push ke `main` + tombol manual: build APK debug → Release
`v1.0.0` dengan `app-debug.apk`. Unduh di tab **Releases** repo ini.

### Lokal

```bash
npm install
npm run sync:web        # salin file web ke www/
npx cap add android     # sekali saja (butuh Android SDK)
npx cap sync android
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Butuh: Node 20+, Java 17, Android SDK (API 35).

## Keamanan

- Tidak ada kunci API, token, atau kredensial apa pun di repo ini.
- `google-services.json` dan service-account key **dilarang masuk repo**
  (sudah ditutup `.gitignore`).
- Alarm tersimpan lokal di perangkat (localStorage) di v1; di fase 2
  alarm tersimpan di Firestore milik project Firebase bobon sendiri.

## Bukan saran keuangan

Harga bisa berubah sewaktu-waktu. Aplikasi ini hanya menampilkan harga —
bukan saran keuangan.
