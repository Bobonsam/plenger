import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Ambil fungsi asli dari app.js agar tes menguji logika yang benar-benar
// dipakai UI foreground; native PriceAlarmChecker adalah mirror-nya.
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = app.indexOf('/* STEP_ALARM_LOGIC_START */');
const end = app.indexOf('/* STEP_ALARM_LOGIC_END */');
assert.ok(start >= 0 && end > start, 'penanda logika langkah tidak ditemukan');
const stepAlarmTransition = new Function(
  `${app.slice(start, end)}\nreturn stepAlarmTransition;`,
)();

function run(direction, prices, stepUsd = 500) {
  const alarm = {
    mode: 'step', stepUsd, direction, status: 'active',
    lastPrice: null, lastBucket: null,
    lastNotifiedLevel: null, lastNotifiedDirection: null,
  };
  const events = [];
  prices.forEach((price, i) => {
    const result = stepAlarmTransition(alarm, price, 1_700_000_000_000 + i * 45_000);
    if (result.event) events.push(result.event);
  });
  return { alarm, events };
}

// Naik: 47.000 -> 47.500 -> 48.000.
let r = run('up', [47000, 47499, 47500, 47999, 48000]);
assert.deepEqual(r.events.map((e) => [e.direction, e.level]), [
  ['up', 47500], ['up', 48000],
]);

// Turun: 47.000 -> 46.500 -> 46.000 (bukan langsung kena di 46.999).
r = run('down', [47000, 46999, 46500, 46000]);
assert.deepEqual(r.events.map((e) => [e.direction, e.level]), [
  ['down', 46500], ['down', 46000],
]);

// Dua arah: naik melewati 47.500, menjauh, lalu turun melewati 47.500 lagi.
r = run('both', [47000, 47510, 47800, 47490]);
assert.deepEqual(r.events.map((e) => [e.direction, e.level]), [
  ['up', 47500], ['down', 47500],
]);

// Osilasi di sekitar level tidak spam.
r = run('both', [47000, 47510, 47490, 47520, 47480, 47530]);
assert.equal(r.events.length, 1);
assert.equal(r.events[0].level, 47500);

// Sesudah menjauh >= setengah langkah, level yang sama boleh kena lagi.
r = run('up', [47000, 47510, 47240, 47500]);
assert.deepEqual(r.events.map((e) => e.level), [47500, 47500]);

// Lompat beberapa level = satu event ringkas di level terjauh.
r = run('up', [47000, 49200]);
assert.equal(r.events.length, 1);
assert.equal(r.events[0].level, 49000);
assert.equal(r.events[0].crossedCount, 4);
r = run('down', [47000, 44800]);
assert.equal(r.events.length, 1);
assert.equal(r.events[0].level, 45000);
assert.equal(r.events[0].crossedCount, 4);

// Arah dibatasi dengan benar.
assert.equal(run('up', [47000, 46000]).events.length, 0);
assert.equal(run('down', [47000, 48000]).events.length, 0);

// State persisten: bucket/level terakhir tersimpan di objek alarm yang
// disalin JS <-> native lewat Preferences/SharedPreferences.
r = run('up', [47000, 47500]);
assert.equal(r.alarm.lastBucket, 95);
assert.equal(r.alarm.lastPrice, 47500);
assert.equal(r.alarm.lastNotifiedLevel, 47500);
assert.ok(r.alarm.stateUpdatedAt > 0);

// Mirror native harus membawa field + aturan yang sama.
const native = readFileSync(new URL('../native/PriceAlarmChecker.java', import.meta.url), 'utf8');
for (const needle of [
  'stepAlarmTransition', 'lastBucket', 'lastNotifiedLevel',
  'stateUpdatedAt', 'notifyStepAlarm', 'crossedCount',
]) {
  assert.ok(native.includes(needle), `native kehilangan ${needle}`);
}

console.log('test-step-alarm: semua skenario lolos');

// ===== Preset BTC otomatis tiap $500 (v1.2.1) =====
const pStart = app.indexOf('/* PRESET_BTC_LOGIC_START */');
const pEnd = app.indexOf('/* PRESET_BTC_LOGIC_END */');
assert.ok(pStart >= 0 && pEnd > pStart, 'penanda preset BTC tidak ditemukan');
const { ensureBtcAutoPreset, btcAutoPreset } = new Function(
  `${app.slice(pStart, pEnd)}\nreturn { ensureBtcAutoPreset, btcAutoPreset };`,
)();

// Tanpa alarm manual: preset langsung aktif sendiri.
let alarms = [];
let preset = ensureBtcAutoPreset(alarms, 1_700_000_000_000);
assert.equal(alarms.length, 1);
assert.equal(preset.status, 'active');
assert.equal(preset.assetId, 'bitcoin');
assert.equal(preset.stepUsd, 500);
assert.equal(preset.direction, 'both');
assert.equal(preset.mode, 'step');

// Boot/update berulang tidak menduplikat preset.
ensureBtcAutoPreset(alarms); ensureBtcAutoPreset(alarms);
assert.equal(alarms.filter((a) => a.preset === 'btc-step-500').length, 1);

// Koreksi final bobon: alarm manual dihapus. Migrasi loadAlarms hanya
// mempertahankan preset; UI tidak punya form/jalan membuat alarm manual.
assert.ok(app.includes("a.id === 500000500 || a.preset === 'btc-step-500'"),
  'migrasi harus membuang alarm manual lama');
for (const banned of ['Pasang alarm', 'alarm-form', 'submitAlarm', 'Notif tiap langkah</button>']) {
  assert.ok(!app.includes(banned), `UI manual masih ada: ${banned}`);
}
assert.ok(app.includes('BTC otomatis tiap $500'), 'kartu preset hilang');
assert.ok(app.includes('toggle-btc-preset'), 'saklar preset hilang');

// Duplikat preset dari migrasi dibersihkan, state terbaru menang.
alarms.push({ ...preset, lastPrice: 47100, stateUpdatedAt: 9999999999999 });
ensureBtcAutoPreset(alarms);
assert.equal(alarms.filter((a) => a.preset === 'btc-step-500').length, 1);
assert.equal(btcAutoPreset(alarms).lastPrice, 47100);

// Saklar off persisten: ensure tidak menghidupkan paksa.
preset = btcAutoPreset(alarms);
preset.status = 'off';
ensureBtcAutoPreset(alarms);
assert.equal(btcAutoPreset(alarms).status, 'off');

// Preset aktif: inisialisasi diam-diam, lalu 47.500 -> 48.000, turun kena juga.
alarms = [];
preset = ensureBtcAutoPreset(alarms);
const presetEvents = [];
[47000, 47499, 47500, 48000, 47490, 47480, 46900].forEach((price, i) => {
  const t = stepAlarmTransition(preset, price, 1_700_000_000_000 + i * 45_000);
  if (t.event) presetEvents.push([t.event.direction, t.event.level]);
});
assert.deepEqual(presetEvents, [['up', 47500], ['up', 48000], ['down', 47500], ['down', 47000]]);

// Osilasi preset tidak spam.
alarms = []; preset = ensureBtcAutoPreset(alarms);
let count = 0;
[47000, 47510, 47490, 47520, 47480].forEach((price, i) => {
  if (stepAlarmTransition(preset, price, 1_700_000_000_000 + i * 45_000).event) count++;
});
assert.equal(count, 1);

console.log('test-preset-btc-500: semua skenario lolos');


// ===== Tab Alat + navigasi Harga|Belajar|Alat (v1.2.2) =====
const cStart = app.indexOf('/* CALC_LOGIC_START */');
const cEnd = app.indexOf('/* CALC_LOGIC_END */');
assert.ok(cStart >= 0 && cEnd > cStart, 'penanda logika kalkulator tidak ditemukan');
const { parseCalcNumber, convertUsdIdr, metalPerGram, assetValue, profitLoss } = new Function(
  `${app.slice(cStart, cEnd)}\nreturn { parseCalcNumber, convertUsdIdr, metalPerGram, assetValue, profitLoss };`,
)();

// Parsing angka Indonesia.
assert.equal(parseCalcNumber('1.837.800'), 1837800);
assert.equal(parseCalcNumber('0,01'), 0.01);
assert.equal(parseCalcNumber('47.500'), 47500);
assert.equal(parseCalcNumber('Rp18.378'), 18378);
assert.equal(parseCalcNumber('0'), 0);
assert.equal(parseCalcNumber(''), null);
assert.equal(parseCalcNumber('-5'), null);
assert.equal(parseCalcNumber('abc'), null);

// USD <-> Rupiah kurs live.
assert.equal(convertUsdIdr(100, 'usd', 18378), 1837800);
assert.ok(Math.abs(convertUsdIdr(1837800, 'idr', 18378) - 100) < 1e-9);
assert.equal(convertUsdIdr(100, 'usd', null), null);

// Emas/perak per gram dari spot troy ons.
const gold = metalPerGram(3783, 18378);
assert.ok(Math.abs(gold.usd - 3783 / 31.1034768) < 1e-9);
assert.ok(Math.abs(gold.idr - gold.usd * 18378) < 1e-6);
const silver = metalPerGram(45.7, null);
assert.ok(Math.abs(silver.usd - 45.7 / 31.1034768) < 1e-9);
assert.equal(silver.idr, null);
assert.equal(metalPerGram(null, 18378), null);

// Konversi jumlah aset.
const btcVal = assetValue(0.01, 47524, 18378);
assert.ok(Math.abs(btcVal.usd - 475.24) < 1e-9);
assert.ok(Math.abs(btcVal.idr - 475.24 * 18378) < 1e-6);
assert.equal(assetValue(1, null, 18378), null);

// Untung/rugi.
let pl = profitLoss(47000, 47524, 1);
assert.equal(pl.total, 524);
assert.ok(Math.abs(pl.pct - (524 / 47000) * 100) < 1e-9);
pl = profitLoss(48000, 47524, 2);
assert.equal(pl.total, -952);
assert.ok(pl.pct < 0);
assert.equal(profitLoss(0, 47524, 1), null);

// Navigasi: Harga | Belajar | Alat, menu Alarm hilang, kartu preset di Harga.
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
for (const needle of ['data-value="harga"', 'data-value="belajar"', 'data-value="alat"']) {
  assert.ok(index.includes(needle), `nav kehilangan ${needle}`);
}
assert.ok(!index.includes('data-value="alarm"'), 'menu Alarm masih ada di index');
assert.ok(!app.includes('alarmSectionHtml'), 'seksi Alarm masih ada');
assert.ok(!app.includes('data-value="alarm"'), 'tombol ke tab Alarm masih ada');
assert.ok(app.includes("state.tab === 'alat'"), 'tab Alat tidak dirender');
assert.ok(app.includes('heroHtml() + triggeredBannerHtml() + btcPresetCardHtml()'),
  'kartu status BTC otomatis harus di tab Harga sesudah hero');
for (const banned of ['Pasang alarm', 'alarm-form', 'submitAlarm']) {
  assert.ok(!app.includes(banned), `form manual masih ada: ${banned}`);
}

console.log('test-alat-kalkulator: semua skenario lolos');

// ===== Logo aset asli + bendera AS/Indonesia (v1.2.3) =====
for (const needle of [
  "bitcoin: '<circle cx=\"24\" cy=\"24\" r=\"24\" fill=\"#f7931a\">",
  'ethereum:', 'solana:', 'binancecoin:', 'hyperliquid:', 'ripple:', 'gold:', 'silver:',
  'function usaFlagHtml', "usaFlagHtml('usa-flag-toggle')",
  "usaFlagHtml('usa-flag-asset') + indonesiaFlagHtml('indonesia-flag-asset')",
  "usaFlagHtml('usa-flag-calc')", "indonesiaFlagHtml('indonesia-flag-calc')",
  "usaFlagHtml('usa-flag-label')", "indonesiaFlagHtml('indonesia-flag-label')",
]) {
  assert.ok(app.includes(needle), `logo/bendera hilang: ${needle}`);
}
for (const banned of ['fallback-sym', 'metal-bar', ">Au</span>", ">Ag</span>"]) {
  assert.ok(!app.includes(banned), `badge teks lama masih ada: ${banned}`);
}
assert.ok(!app.includes("indonesiaFlagHtml('indonesia-flag-calc') + ' Dolar"),
  'bendera Indonesia tidak boleh mendahului kata Dolar di Alat');
console.log('test-logo-aset-bendera: semua skenario lolos');

// ===== Notifikasi ringkas + ringkasan koin 4 jam (v1.2.4) =====
const checker = readFileSync(new URL('../native/PriceAlarmChecker.java', import.meta.url), 'utf8');
const scheduler = readFileSync(new URL('../native/PriceAlarmScheduler.java', import.meta.url), 'utf8');
const summaryReceiver = readFileSync(new URL('../native/CoinSummaryReceiver.java', import.meta.url), 'utf8');
const bootReceiver = readFileSync(new URL('../native/BootReceiver.java', import.meta.url), 'utf8');
const inject = readFileSync(new URL('./inject-android.mjs', import.meta.url), 'utf8');
assert.ok(!app.includes('· langkah '), 'label langkah masih ada di notifikasi JS');
assert.ok(!checker.includes('· langkah '), 'label langkah masih ada di notifikasi native');
for (const needle of ['"ethereum", "solana", "binancecoin", "hyperliquid", "ripple"',
  '"ETH", "SOL", "BNB", "HYPE", "XRP"', 'sendCoinSummary', 'Ringkasan harga koin']) {
  assert.ok(checker.includes(needle), `ringkasan koin hilang: ${needle}`);
}
assert.ok(scheduler.includes('SUMMARY_INTERVAL_MS = 4L * 60L * 60L * 1000L'),
  'interval ringkasan harus tepat 4 jam');
assert.ok(scheduler.includes('ensureSummaryScheduled') && scheduler.includes('scheduleNextSummary'),
  'rantai ringkasan tidak lengkap');
assert.ok(summaryReceiver.includes('scheduleNextSummary') && summaryReceiver.includes('sendCoinSummary'),
  'receiver ringkasan harus menjadwalkan putaran berikutnya + mengirim ringkasan');
assert.ok(bootReceiver.includes('ensureSummaryScheduled'),
  'ringkasan harus dipulihkan sesudah reboot/update');
assert.ok(inject.includes('CoinSummaryReceiver.java') && inject.includes('.CoinSummaryReceiver'),
  'receiver ringkasan harus disalin + didaftarkan di manifest');
console.log('test-ringkasan-koin-4jam: semua skenario lolos');
