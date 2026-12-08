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
