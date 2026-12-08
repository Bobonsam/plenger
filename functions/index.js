// Plenger — alarm watcher (FASE 2, Firebase Cloud Functions).
//
// Fungsi terjadwal tiap 1 menit: ambil harga live (CoinGecko + Frankfurter +
// gold-api.com), baca alarm aktif dari Firestore, kirim FCM ke token perangkat
// yang alarmnya kena, lalu tandai alarm sebagai triggered.
//
// SPESIFIKASI NOTIFIKASI (perintah bobon, WA 8 Des 2026 — tampil seperti
// notifikasi Muse di lock screen): judul jelas + isi jelas, ikon aplikasi +
// nama aplikasi "Plenger" otomatis dari sistem Android, prioritas tinggi,
// suara default, visibility public supaya tampil di lock screen.
// TIDAK ada tombol "Balas" (itu khusus chat).
//
// Skema Firestore:
//   alarms/{alarmId}: { assetId, symbol, condition: "above"|"below",
//     targetUsd (number; alarm USD/IDR menyimpan Rp per $1), note,
//     status: "active"|"triggered", fcmTokens: string[],
//     createdAt, triggeredAt, triggeredPrice }
//   devices/{deviceId}: { fcmTokens: string[], updatedAt }
//
// Fungsi ini TIDAK berisi kredensial apa pun. Admin SDK memakai kredensial
// default lingkungan Firebase (service account project saat deploy).
// JANGAN commit google-services.json atau service-account key ke repo.

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const COINGECKO_IDS = "bitcoin,ethereum,solana,binancecoin,hyperliquid,ripple";

const usdFmt = (digits) =>
  new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const idrFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });

function fmtUsd(value) {
  if (value === null || value === undefined) return "—";
  const digits = value >= 1000 ? 0 : value >= 10 ? 2 : value >= 1 ? 3 : 4;
  return `$${usdFmt(digits).format(value)}`;
}

function fmtIdr(value) {
  if (value === null || value === undefined) return "—";
  return `Rp${idrFmt.format(Math.round(value))}`;
}

/** Kurs USD/IDR yang masuk akal: ribuan Rupiah per $1, bukan kebalikannya. */
function plausibleRate(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 1000 &&
    value < 100000
  );
}

async function fetchJson(url, timeoutMs = 20000) {
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} dari ${url}`);
  return res.json();
}

/** Harga live semua aset yang bisa dipasangi alarm. Nilai null = sumber gagal. */
async function fetchPrices() {
  const prices = {};

  // Kripto — CoinGecko (tanpa key).
  try {
    const markets = await fetchJson(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${COINGECKO_IDS}&price_change_percentage=1h,24h,7d&sparkline=false`,
    );
    for (const m of markets) {
      if (m && m.id && typeof m.current_price === "number") {
        prices[m.id] = m.current_price;
      }
    }
  } catch (e) {
    console.warn("CoinGecko gagal:", e.message);
  }

  // Logam mulia — spot gold-api.com.
  for (const [assetId, symbol] of [
    ["gold", "XAU"],
    ["silver", "XAG"],
  ]) {
    try {
      const data = await fetchJson(`https://api.gold-api.com/price/${symbol}`);
      if (data && typeof data.price === "number") prices[assetId] = data.price;
    } catch (e) {
      console.warn(`gold-api ${symbol} gagal:`, e.message);
    }
  }

  // Kurs USD/IDR — Frankfurter /v1/latest, divalidasi terhadap kurs tersirat BTC.
  try {
    const simple = await fetchJson(
      `https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd,idr`,
    );
    const btc = simple && simple.bitcoin;
    const implied =
      btc && btc.usd && btc.idr ? btc.idr / btc.usd : null;

    const fx = await fetchJson(
      "https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR",
    );
    const rate = fx && fx.rates && fx.rates.IDR;
    if (
      plausibleRate(rate) &&
      (implied === null || Math.abs(rate / implied - 1) <= 0.05)
    ) {
      prices.usdidr = rate;
    } else if (plausibleRate(implied)) {
      // Frankfurter ditolak validasi → pakai kurs tersirat CoinGecko.
      prices.usdidr = implied;
    }
  } catch (e) {
    console.warn("Frankfurter gagal:", e.message);
  }

  return prices;
}

function formatTarget(assetId, target) {
  return assetId === "usdidr" ? fmtIdr(target) : fmtUsd(target);
}

function formatPrice(assetId, price) {
  return assetId === "usdidr" ? fmtIdr(price) : fmtUsd(price);
}

exports.checkPriceAlarms = onSchedule("every 1 minutes", async () => {
  const db = getFirestore();
  const messaging = getMessaging();

  const prices = await fetchPrices();
  console.log("Harga live:", JSON.stringify(prices));

  const snap = await db
    .collection("alarms")
    .where("status", "==", "active")
    .get();

  let checked = 0;
  let triggered = 0;
  let notified = 0;

  for (const doc of snap.docs) {
    const alarm = doc.data();
    checked += 1;
    const price = prices[alarm.assetId];
    if (typeof price !== "number") continue;

    const hit =
      alarm.condition === "above"
        ? price >= alarm.targetUsd
        : price <= alarm.targetUsd;
    if (!hit) continue;
    triggered += 1;

    const tokens = Array.isArray(alarm.fcmTokens)
      ? alarm.fcmTokens.filter((t) => typeof t === "string" && t.length > 0)
      : [];

    // Tanpa token perangkat, alarm TIDAK ditandai triggered — kalau tidak,
    // alarm akan hilang tanpa pernah memberi tahu siapa pun.
    if (tokens.length === 0) {
      console.warn(`Alarm ${doc.id} kena tapi tanpa fcmTokens — dilewati.`);
      continue;
    }

    const title = `🔔 ${alarm.symbol} menyentuh ${formatTarget(
      alarm.assetId,
      alarm.targetUsd,
    )}`;
    const body =
      `Harga saat kena ${formatPrice(alarm.assetId, price)}` +
      (alarm.note ? ` — ${alarm.note}` : "");

    const message = {
      tokens,
      notification: { title, body },
      data: {
        type: "price-alarm",
        alarmId: doc.id,
        assetId: String(alarm.assetId),
        symbol: String(alarm.symbol),
        target: String(alarm.targetUsd),
        price: String(price),
      },
      android: {
        priority: "high",
        notification: {
          channelId: "plenger_alarms",
          sound: "default",
          visibility: "public",
          icon: "ic_notification",
          color: "#B44DFF",
          tag: `plenger-alarm-${doc.id}`,
        },
      },
      apns: {
        payload: { aps: { sound: "default" } },
      },
    };

    try {
      const res = await messaging.sendEachForMulticast(message);
      console.log(
        `Alarm ${doc.id}: ${res.successCount}/${tokens.length} terkirim.`,
      );
      if (res.successCount > 0) {
        notified += 1;
        await doc.ref.update({
          status: "triggered",
          triggeredAt: new Date(),
          triggeredPrice: price,
        });
      } else {
        console.warn(`Alarm ${doc.id}: semua token gagal.`, res.responses);
      }
    } catch (e) {
      console.error(`Alarm ${doc.id}: gagal kirim FCM:`, e.message);
    }
  }

  console.log(
    `Watcher selesai: ${checked} alarm dicek, ${triggered} kena, ${notified} diberi notifikasi.`,
  );
});
