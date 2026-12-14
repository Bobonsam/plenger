# Plenger Chat Bot — Deploy Proxy Cloudflare (jalur 1, dipilih bobon 14 Des 2026)

Status: kode siap + teruji lokal. APK BELUM dirilis — tunggu proxy hidup + teruji.
`CHAT_PROXY_URL` di `app.js` masih kosong, diisi setelah URL worker didapat.

## Langkah bobon (dari HP, ±5 menit)

1. Daftar/login gratis: https://dash.cloudflare.com/sign-up
2. Menu **Workers & Pages** → **Create** → **Worker** → nama: `plenger-chat` → **Deploy**
3. **Edit code** → hapus isi bawaan → tempel isi `chat-proxy-worker.js` → **Deploy**
   (Kei kirim isi filenya di chat dalam blok kode siap copy.)
4. Buat key OpenRouter BARU khusus Plenger: https://openrouter.ai/keys
   → Create Key, nama `plenger-chat`. Salin key-nya, JANGAN kirim ke chat.
5. Balik ke Worker `plenger-chat` → **Settings** → **Variables and Secrets**
   → **Add** → tipe **Secret**, nama persis: `OPENROUTER_KEY`
   → tempel key dari langkah 4 → **Deploy/Save**
6. Salin URL worker-nya (bentuknya `https://plenger-chat.<nama-akun>.workers.dev`)
   dan kirim URL itu saja ke Kei. Key jangan dikirim.

## Sesudah URL diterima Kei

1. Isi `CHAT_PROXY_URL` di `app.js`, kolom key pengguna otomatis hilang dari UI.
2. Tes proxy hidup: POST satu pesan, pastikan balasan AI masuk + rate-limit jalan.
3. Baru rilis Plenger v1.3.0 (push repo Bobonsam/plenger → GitHub Actions build APK).

## Alternatif CLI (kalau pakai laptop)

```sh
cd pantau-harga-crypto
npx wrangler login
npx wrangler deploy
npx wrangler secret put OPENROUTER_KEY
```

## Keamanan

- Key hanya sebagai secret Cloudflare; tidak ada di repo, APK, atau chat.
- Model dikunci ke `nvidia/nemotron-3-ultra-550b-a55b:free` (gratis),
  max 800 token/balasan, 10 pesan/menit per IP, pesan maks 4.000 karakter.
- CORS dibuka agar APK (Capacitor) bisa memanggil proxy.
