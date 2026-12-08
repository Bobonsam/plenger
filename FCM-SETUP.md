# FCM-SETUP.md — Push notification alarm Plenger (FASE 2)

Notifikasi alarm Plenger HARUS tampil seperti notifikasi Muse: muncul di
**lock screen**, dengan **ikon aplikasi + nama aplikasi "Plenger"**, judul dan
isi yang jelas, terlihat tanpa buka aplikasi. Contoh yang bobon tunjukkan:
`Kei 🌸 • Muse • sekarang` + isi pesan.

Semua langkah di bawah ini **bobon yang lakukan sendiri** (butuh login Google
+ kartu kredit untuk Blaze). Kei tidak bisa melakukannya dari sini, dan TIDAK
ADA kredensial apa pun yang disimpan di repo ini.

## 0. Yang perlu disiapkan dulu

- Akun Google bobon.
- Kartu kredit/debit untuk paket Blaze (lihat langkah 2 — biayanya kecil,
  tapi kartu wajib didaftarkan).
- Aplikasi v1 sudah terpasang di HP (package `id.bobonsam.plenger`).

## 1. Buat project Firebase

1. Buka https://console.firebase.google.com/ → **Add project** → nama
   **Plenger** → lanjutkan sampai selesai.
2. Di project itu, buka **Build → Firestore Database** → **Create database**
   → pilih lokasi terdekat (mis. `asia-southeast1`) → **Start in production
   mode**.

## 2. PENTING: upgrade ke Blaze (wajib untuk fungsi terjadwal)

Fungsi watcher (`functions/index.js`) jalan tiap 1 menit memakai Cloud
Scheduler. **Paket Spark (gratis) TIDAK bisa menjalankan fungsi terjadwal.**
Jadi project harus di-upgrade ke **Blaze (pay as you go)**:

1. Di console Firebase → kiri bawah **⚙️ → Usage and billing** →
   **Modify plan** → pilih **Blaze**.
2. Daftarkan kartu (Google hanya menagih pemakaian di atas kuota gratis).
3. Perkiraan biaya untuk Plenger (satu watcher tiap menit):
   - Cloud Functions: ~43.200 invokasi/bulan — masih dalam kuota gratis
     (2 juta invokasi/bulan), jadi **$0**.
   - Cloud Scheduler: 1 job ≈ **$0,10/bulan**.
   - Firestore: baca ~43.200 dokumen/bulan + tulis kecil — dalam kuota
     gratis, **$0**.
   - **Total perkiraan: sekitar $0,10/bulan** (sepuluh sen). Kalau tagihan
     tiba-tiba naik, cek halaman Usage di console.
4. Kalau tidak mau Blaze: fase 2 TIDAK jalan. Aplikasi v1 tetap berfungsi —
   alarm dicek tiap kali aplikasi dibuka dan tiap 60 detik saat aplikasi
   terbuka, dengan notifikasi lokal di layar kunci.

## 3. Daftarkan aplikasi Android + ambil google-services.json

1. Di console Firebase → **Project Overview** → **Add app → Android**.
2. **Android package name: `id.bobonsam.plenger`** (harus persis ini).
3. App nickname: `Plenger`.
4. Download **`google-services.json`**.
5. Taruh file itu di `android/app/google-services.json` (di komputer yang
   membangun APK).
6. **JANGAN PERNAH commit file ini ke GitHub** — `.gitignore` repo ini
   sudah menutupinya. Kalau suatu hari build CI butuh file ini, simpan
   sebagai **GitHub Secret** (bukan file di repo) dan instruksikan workflow
   untuk menulisnya saat build.

## 4. Aktifkan Cloud Messaging + Firestore rules

1. **Build → Cloud Messaging**: tidak ada tombol khusus — FCM aktif begitu
   aplikasi Android terdaftar (langkah 3).
2. **Firestore → Rules**: tempel aturan ini (ganti dengan aturan yang lebih
   ketat kalau sudah paham):

```js
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Alarm + perangkat hanya bisa dibaca/ditulis dari aplikasi lewat
    // Admin SDK (functions) dan client yang sudah login Firebase Auth.
    // Untuk v2 awal (tanpa Auth), batasi tulis hanya dari aplikasi:
    match /alarms/{alarmId} {
      allow read, write: if request.auth != null;
    }
    match /devices/{deviceId} {
      allow read, write: if request.auth != null;
    }
  }
}
```

> Catatan: kalau aplikasi belum memakai Firebase Auth, client harus login
> anonim dulu (`signInAnonymously`) sebelum menulis token/alarm. Itu bagian
> dari implementasi client fase 2 (lihat langkah 6).

## 5. Deploy fungsi watcher

1. Instal Firebase CLI di komputer: `npm install -g firebase-tools`
2. Login: `firebase login` (bobon login dengan akun Google-nya sendiri).
3. Di folder repo ini: `firebase use --add` → pilih project **Plenger**.
4. Instal dependensi fungsi: `cd functions && npm install && cd ..`
5. Deploy: `firebase deploy --only functions`
6. Cek log: `firebase functions:log` — harus ada baris
   `Watcher selesai: … alarm dicek …` tiap menit.

Skema Firestore yang dipakai watcher (`functions/index.js`):

```
alarms/{alarmId}:
  assetId: "bitcoin" | "ethereum" | "solana" | "binancecoin" |
           "hyperliquid" | "ripple" | "gold" | "silver" | "usdidr"
  symbol: "BTC" | "ETH" | "SOL" | "BNB" | "HYPE" | "XRP" | "XAU" | "XAG" | "USD/IDR"
  condition: "above" | "below"
  targetUsd: number (alarm USD/IDR menyimpan Rp per $1)
  note: string (maks 80 karakter, boleh kosong)
  status: "active" | "triggered"
  fcmTokens: string[]   ← token FCM perangkat yang memasang alarm
  createdAt, triggeredAt, triggeredPrice

devices/{deviceId}:
  fcmTokens: string[]
  updatedAt
```

## 6. Yang harus ditambahkan ke aplikasi (implementasi client fase 2)

Ini daftar kerja untuk build berikutnya (bukan v1):

1. Tambah plugin: `@capacitor/push-notifications`.
2. Saat aplikasi start: minta izin notifikasi → `PushNotifications.register()`
   → ambil token FCM → simpan ke `devices/{deviceId}` di Firestore dan
   sertakan token itu di setiap alarm yang dibuat (field `fcmTokens`).
3. Buat notification channel Android saat start (sekali saja):
   - channelId: **`plenger_alarms`**
   - nama: **"Alarm Harga Plenger"**
   - importance: **HIGH**, visibility: **public** (tampil di lock screen),
     suara default, getar aktif.
   - Di v1 channel ini sudah dibuat oleh plugin LocalNotifications dengan
     id yang sama — fase 2 memakai channel yang sama.
4. Ikon kecil notifikasi: `ic_notification` (monogram AP putih, sudah dibuat
   workflow dari `assets/notification-icon.svg`).
5. Saat notifikasi diketuk, buka aplikasi ke halaman utama (banner alarm
   sudah menampilkan alarm yang kena).

## 7. Spesifikasi notifikasi (sudah diterapkan di functions/index.js)

| Elemen | Nilai |
|---|---|
| Judul | `🔔 BTC menyentuh $40.000` (simbol + kondisi + target) |
| Isi | `Harga saat kena $40.123 — catatan alarm` (tanpa catatan: tanpa "— …") |
| Prioritas Android | `high` |
| Channel | `plenger_alarms` |
| Suara | default |
| Visibility | `public` (tampil di lock screen) |
| Ikon kecil | `ic_notification` |
| Warna aksen | `#B44DFF` (ungu Plenger) |
| Nama aplikasi | otomatis dari sistem Android: **Plenger** |
| Tombol "Balas" | **tidak ada** (itu khusus chat) |
| Data payload | `type=price-alarm`, `alarmId`, `assetId`, `symbol`, `target`, `price` |

## 8. Uji end-to-end

1. Pasang alarm dengan target sangat dekat harga sekarang (mis. BTC $1 di
   atas harga live).
2. Kunci HP.
3. Dalam ≤ 1 menit, notifikasi harus muncul di lock screen dengan ikon
   Plenger + judul + isi seperti tabel di atas.
4. Ketuk notifikasi → aplikasi terbuka, banner amber "🔔 Alarm kena!"
   tampil.

## 9. Kalau tidak jalan

- Cek `firebase functions:log` — apakah watcher jalan tiap menit?
- Cek Firestore: apakah alarm berstatus `active` dan punya `fcmTokens`?
- Cek HP: izin notifikasi Plenger aktif? (Pengaturan → Aplikasi → Plenger →
  Notifikasi → aktif + channel "Alarm Harga Plenger" importance High.)
- Token FCM berubah tiap install ulang — pastikan token terbaru tersimpan.
