'use strict';
/**
 * Plenger — pantau harga kripto, logam mulia, dan kurs USD/IDR.
 * Aplikasi web statis (bagian web dari aplikasi Android Capacitor).
 * Semua harga diambil langsung dari sumber publik, tanpa kunci API,
 * tanpa backend. Tidak ada angka yang dikarang: kalau sumber gagal,
 * yang tampil cache terakhir + pemberitahuan, bukan angka tebakan.
 */
(function () {
  /* ================= Format (port dari client/src/format.ts) ================= */

  var usdFmt = function (digits) {
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  };
  var idrFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

  function fmtUsd(value) {
    if (value === null || value === undefined) return '—';
    var digits = value >= 1000 ? 0 : value >= 10 ? 2 : value >= 1 ? 3 : 4;
    return '$' + usdFmt(digits).format(value);
  }

  function fmtIdr(value) {
    if (value === null || value === undefined) return '—';
    return 'Rp' + idrFmt.format(value);
  }

  function fmtPrice(asset, currency) {
    return currency === 'usd' ? fmtUsd(asset.priceUsd) : fmtIdr(asset.priceIdr);
  }

  /** Format jumlah USD dalam mata uang pilihan, dikonversi dengan kurs live USD→IDR. */
  function fmtMoney(valueUsd, currency, usdIdrRate) {
    if (valueUsd === null || valueUsd === undefined) return '—';
    if (currency === 'idr' && usdIdrRate !== null && usdIdrRate > 0) {
      return fmtIdr(valueUsd * usdIdrRate);
    }
    return fmtUsd(valueUsd);
  }

  function fmtPct(value) {
    if (value === null || value === undefined) return '—';
    var sign = value > 0 ? '+' : '';
    return sign + value.toFixed(2).replace('.', ',') + '%';
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return d.toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  /** Format tanggal chart ("2026-12-07" atau ISO datetime) ala Indonesia: "7 Des". */
  function fmtChartDate(iso, withYear) {
    var d = /^\d{4}-\d{2}-\d{2}$/.test(iso)
      ? new Date(iso + 'T00:00:00')
      : new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
    });
  }

  /** Parse target harga yang diketik ala Indonesia: "50.000", "0,75", "3785.5". */
  function parseTarget(raw) {
    var s = String(raw || '').trim().replace(/\s/g, '').replace(/^\$/, '');
    if (!s) return null;
    var normalized;
    if (s.indexOf(',') !== -1) {
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      normalized = s.replace(/\./g, '');
    } else {
      normalized = s;
    }
    var value = Number(normalized);
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /* CALC_LOGIC_START */
  /** Parse angka kalkulator ala Indonesia: "1.837.800", "0,01", "47.500", "100".
   *  Boleh 0; negatif/kosong/rusak = null. */
  function parseCalcNumber(raw) {
    var s = String(raw === null || raw === undefined ? '' : raw).trim()
      .replace(/\s/g, '').replace(/^Rp/i, '').replace(/^\$/, '');
    if (!s) return null;
    var normalized;
    if (s.indexOf(',') !== -1) {
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      normalized = s.replace(/\./g, '');
    } else {
      normalized = s;
    }
    var value = Number(normalized);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  /** Konversi USD<->Rupiah dengan kurs live (Rp per $1). Null bila kurs belum ada. */
  function convertUsdIdr(amount, from, rate) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 ||
        typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
    return from === 'usd' ? amount * rate : amount / rate;
  }
  var TROY_OUNCE_GRAMS = 31.1034768;
  /** Harga logam per gram dari spot USD/troy ons + kurs. idr null bila kurs belum ada. */
  function metalPerGram(spotUsdPerOz, rate) {
    if (typeof spotUsdPerOz !== 'number' || !Number.isFinite(spotUsdPerOz) || spotUsdPerOz <= 0) return null;
    var usd = spotUsdPerOz / TROY_OUNCE_GRAMS;
    return { usd: usd, idr: convertUsdIdr(usd, 'usd', rate) };
  }
  /** Nilai jumlah aset dalam USD + Rupiah dari harga live per unit. */
  function assetValue(amount, priceUsd, rate) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 ||
        typeof priceUsd !== 'number' || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
    var usd = amount * priceUsd;
    return { usd: usd, idr: convertUsdIdr(usd, 'usd', rate) };
  }
  /** Untung/rugi sederhana: (jual - beli) x jumlah + persen dari harga beli. */
  function profitLoss(buy, sell, qty) {
    if ([buy, sell, qty].some(function (v) {
      return typeof v !== 'number' || !Number.isFinite(v) || v < 0;
    }) || buy <= 0) return null;
    var diff = sell - buy;
    return { total: diff * qty, pct: (diff / buy) * 100, perUnit: diff };
  }
  /* CALC_LOGIC_END */

  /* ================= Data & konstanta ================= */

  var ASSETS = [
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', kind: 'crypto' },
    { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', kind: 'crypto' },
    { id: 'solana', symbol: 'SOL', name: 'Solana', kind: 'crypto' },
    { id: 'binancecoin', symbol: 'BNB', name: 'BNB', kind: 'crypto' },
    { id: 'hyperliquid', symbol: 'HYPE', name: 'Hyperliquid', kind: 'crypto' },
    { id: 'ripple', symbol: 'XRP', name: 'XRP', kind: 'crypto' },
    { id: 'gold', symbol: 'XAU', name: 'Emas', kind: 'metal' },
    { id: 'silver', symbol: 'XAG', name: 'Perak', kind: 'metal' },
    { id: 'usdidr', symbol: 'USD/IDR', name: 'Dolar ke Rupiah', kind: 'fx' },
  ];
  var CRYPTO_IDS = ASSETS.filter(function (a) { return a.kind === 'crypto'; })
    .map(function (a) { return a.id; }).join(',');
  var COIN_IDS = ['bitcoin', 'ethereum', 'solana', 'binancecoin', 'hyperliquid', 'ripple'];

  /** Ikon cadangan kalau respons CoinGecko tidak membawa URL gambar. */
  var FALLBACK_ICONS = {
    bitcoin: 'https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png',
    ethereum: 'https://coin-images.coingecko.com/coins/images/279/large/ethereum.png',
    solana: 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png',
    binancecoin: 'https://coin-images.coingecko.com/coins/images/825/large/bnb-icon2_2x.png',
    hyperliquid: 'https://coin-images.coingecko.com/coins/images/50882/large/hyperliquid.png',
    ripple: 'https://coin-images.coingecko.com/coins/images/44/large/xrp-symbol-white-128.png',
  };

  var CACHE_KEY = 'plenger-price-cache';
  var ALARMS_KEY = 'plenger-alarms';
  var CURRENCY_KEY = 'pantau-harga-currency';
  var STALE_MS = 2 * 60 * 1000;
  var YAHOO_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

  /* ================= State ================= */

  var state = {
    currency: 'usd',
    assets: [],
    fetchedAt: null,
    refreshError: null,
    loading: true,
    refreshing: false,
    expandedId: null,
    confirmDeleteId: null,
    formError: null,
    editingId: null,
    formAsset: 'bitcoin',
    formMode: 'target',
    formCondition: 'above',
    formDirection: 'up',
    formTarget: '',
    formStep: '',
    formNote: '',
    alarms: [],
    monitorStatus: null,
    tab: 'harga',
    calcUsd: '100',
    calcIdr: '',
    calcGrams: '1',
    calcAsset: 'bitcoin',
    calcAssetAmount: '0,01',
    calcBuy: '47.000',
    calcSell: '',
    calcQty: '1',
    learnClass: 'crypto',
    learnArc: 0,
    chat: [],
    chatLoading: false,
    chatError: '',
    market: null,
  };

  function loadCurrency() {
    try {
      state.currency = window.localStorage.getItem(CURRENCY_KEY) === 'idr' ? 'idr' : 'usd';
    } catch (e) { state.currency = 'usd'; }
  }

  function loadAlarms() {
    try {
      var raw = window.localStorage.getItem(ALARMS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      // Koreksi final bobon: alarm manual dihapus. Alarm lama selain
      // preset BTC otomatis dibuang saat migrasi dan tidak dijalankan lagi.
      state.alarms = Array.isArray(parsed) ? parsed.filter(function (a) {
        return a && (a.id === 500000500 || a.preset === 'btc-step-500' || a.preset === 'btc-round-1000');
      }) : [];
    } catch (e) { state.alarms = []; }
    ensureBtcAutoPreset(state.alarms);
  }

  /* PRESET_BTC_LOGIC_START */
  /** Preset bawaan: notif harga BTC gaya bursa (Bitget/Trust Wallet) —
   *  ambang bulat $1.000 terdekat dari harga asli, dua arah, aktif sendiri
   *  sejak aplikasi dibuka/diperbarui — tanpa isi form. Alarm manual dihapus sesuai koreksi final bobon.
   *  Pilihan pengguna mematikan preset (status 'off') dipertahankan. */
  var BTC_AUTO_PRESET_ID = 500000500;
  function ensureBtcAutoPreset(alarms, nowMs) {
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var found = null;
    for (var i = alarms.length - 1; i >= 0; i--) {
      var a = alarms[i];
      if (a && (a.id === BTC_AUTO_PRESET_ID || a.preset === 'btc-step-500' || a.preset === 'btc-round-1000')) {
        if (!found || (a.stateUpdatedAt || 0) > (found.stateUpdatedAt || 0)) {
          if (found) alarms.splice(alarms.indexOf(found), 1);
          found = a;
        } else {
          alarms.splice(i, 1); // duplikat preset: buang
        }
      }
    }
    if (!found) {
      found = {
        id: BTC_AUTO_PRESET_ID, preset: 'btc-round-1000',
        assetId: 'bitcoin', symbol: 'BTC', mode: 'step', direction: 'both',
        condition: null, targetUsd: null, stepUsd: 1000, note: null,
        status: 'active', createdAt: new Date(now).toISOString(),
        triggeredAt: null, triggeredPrice: null,
        lastBucket: null, lastPrice: null,
        lastNotifiedLevel: null, lastNotifiedDirection: null,
        lastStepAt: null, lastStepPrice: null, lastStepLevel: null,
        stateUpdatedAt: now,
      };
      alarms.unshift(found);
      return found;
    }
    // Normalisasi identitas preset; state + pilihan off pengguna dipertahankan.
    found.id = BTC_AUTO_PRESET_ID;
    found.preset = 'btc-round-1000';
    found.assetId = 'bitcoin';
    found.symbol = 'BTC';
    found.mode = 'step';
    found.direction = 'both';
    if (found.stepUsd !== 1000) {
      // Migrasi tangga $500 -> ambang bulat $1.000: jangkar ulang diam-diam
      // dari harga berikutnya supaya level lama ($47.500) tidak bunyi lagi.
      found.stepUsd = 1000;
      found.lastPrice = null;
      found.lastBucket = null;
      found.lastNotifiedLevel = null;
      found.lastNotifiedDirection = null;
      found.lastNotifiedUpLevel = null;
      found.lastNotifiedDownLevel = null;
      found.stateUpdatedAt = now;
    }
    found.targetUsd = null;
    if (found.status !== 'off') found.status = 'active';
    return found;
  }
  function btcAutoPreset(alarms) {
    return alarms.find(function (a) { return a && a.preset === 'btc-round-1000'; }) || null;
  }
  /* PRESET_BTC_LOGIC_END */

  function saveAlarms() {
    try { window.localStorage.setItem(ALARMS_KEY, JSON.stringify(state.alarms)); } catch (e) { /* abaikan */ }
    syncNativeAlarms();
  }

  /* ===== Pantauan latar belakang (exact alarm, tanpa Blaze) =====
   * JS menyalin alarm ke @capacitor/preferences (SharedPreferences
   * "CapacitorStorage", key di bawah) supaya receiver native bisa membacanya
   * saat aplikasi tidak dibuka. Service menandai alarm yang kena sebagai
   * triggered di salinan itu; JS membacanya kembali saat boot/resume agar
   * banner/list konsisten dan alarm tidak bunyi berulang. */
  var NATIVE_ALARMS_KEY = 'plenger-alarms-native';

  function capacitorPlugin(name) {
    try {
      var cap = window.Capacitor;
      return (cap && cap.Plugins && cap.Plugins[name]) || null;
    } catch (e) { return null; }
  }

  var nativeMergeDone = false;

  /** Adopsi state langkah native yang lebih baru ke lokal (anti mundur).
   *  Inilah akar notif level lama berulang: salinan JS yang basi menimpa
   *  state native terbaru, lalu native mendeteksi lintasan yang sama lagi. */
  function adoptNativeStepState(nativeAlarms) {
    var changed = false;
    (nativeAlarms || []).forEach(function (na) {
      if (!na) return;
      var local = state.alarms.find(function (a) { return a.id === na.id; });
      if (!local) return;
      if (na.status === 'triggered' && local.status === 'active') {
        local.status = 'triggered';
        local.triggeredAt = na.triggeredAt || local.triggeredAt;
        local.triggeredPrice = (typeof na.triggeredPrice === 'number')
          ? na.triggeredPrice : local.triggeredPrice;
        changed = true;
      }
      if (na.mode === 'step' && local.mode === 'step' &&
          typeof na.stateUpdatedAt === 'number' &&
          na.stateUpdatedAt > (local.stateUpdatedAt || 0)) {
        ['lastBucket', 'lastPrice', 'lastNotifiedLevel', 'lastNotifiedDirection',
         'lastNotifiedUpLevel', 'lastNotifiedDownLevel',
         'lastStepAt', 'lastStepPrice', 'lastStepLevel', 'stateUpdatedAt']
          .forEach(function (key) { local[key] = na[key] === undefined ? null : na[key]; });
        changed = true;
      }
    });
    return changed;
  }

  /** Salin alarm ke native + jadwalkan/batalkan rantai exact alarm.
   *  Baca-dulu: state native yang lebih baru diadopsi sebelum menulis,
   *  supaya tulisan JS tidak pernah memundurkan state alarm. */
  function syncNativeAlarms() {
    var prefs = capacitorPlugin('Preferences');
    if (!prefs || typeof prefs.set !== 'function') return;
    var write = function () {
      prefs.set({ key: NATIVE_ALARMS_KEY, value: JSON.stringify(state.alarms) })
        .then(function () { updateMonitorService(); })
        .catch(function () { /* abaikan — alarm lokal tetap jalan */ });
    };
    if (typeof prefs.get !== 'function') { write(); return; }
    prefs.get({ key: NATIVE_ALARMS_KEY }).then(function (result) {
      try {
        var parsed = result && result.value ? JSON.parse(result.value) : [];
        if (Array.isArray(parsed) && adoptNativeStepState(parsed)) {
          try { window.localStorage.setItem(ALARMS_KEY, JSON.stringify(state.alarms)); } catch (e) { /* abaikan */ }
        }
      } catch (e) { /* abaikan */ }
      write();
    }).catch(write);
  }

  function updateMonitorService() {
    var monitor = capacitorPlugin('PlengerMonitor');
    if (!monitor) return;
    var hasActive = state.alarms.some(function (a) { return a.status === 'active'; });
    try {
      var result = hasActive ? monitor.start() : monitor.stop();
      if (result && typeof result.then === 'function') {
        result.then(function (status) {
          if (status && typeof status === 'object') {
            var before = JSON.stringify(state.monitorStatus);
            state.monitorStatus = status;
            if (JSON.stringify(status) !== before) render();
          }
        }).catch(function () { /* abaikan */ });
      }
    } catch (e) { /* abaikan */ }
  }

  function monitorChecklistHtml() {
    var status = state.monitorStatus;
    var hasActive = state.alarms.some(function (a) { return a.status === 'active'; });
    if (!hasActive || !status) return '';
    var items = [];
    if (status.exactAlarmAllowed === false) {
      items.push('<li><span>Izinkan <strong>Alarm &amp; pengingat</strong> agar cek harga benar-benar sekitar 45 detik. Tanpa izin ini cek tetap jalan, tapi bisa tertunda.</span>' +
        '<button type="button" class="btn-secondary" data-action="open-exact-settings">Buka pengaturan</button></li>');
    }
    if (status.notificationsAllowed === false) {
      items.push('<li><span>Izinkan <strong>notifikasi</strong> Plenger agar alarm yang kena bisa muncul.</span>' +
        '<button type="button" class="btn-secondary" data-action="open-app-settings">Buka pengaturan</button></li>');
    }
    if (status.batteryOptimizationIgnored === false) {
      items.push('<li><span>Di Xiaomi, atur baterai Plenger ke <strong>tanpa batas</strong> dan izinkan autostart bila alarm telat bunyi.</span>' +
        '<button type="button" class="btn-secondary" data-action="open-battery-settings">Pengaturan baterai</button></li>');
    }
    if (items.length === 0) return '';
    return '<div class="monitor-checklist" role="note"><p class="monitor-checklist-title">Biar alarm background tepat waktu</p><ul>' +
      items.join('') + '</ul></div>';
  }

  /** Baca kembali status triggered dari salinan native (boot/resume). */
  function mergeNativeAlarms() {
    var prefs = capacitorPlugin('Preferences');
    if (!prefs || typeof prefs.get !== 'function') {
      nativeMergeDone = true;
      syncNativeAlarms();
      return Promise.resolve();
    }
    return prefs.get({ key: NATIVE_ALARMS_KEY }).then(function (result) {
      var nativeAlarms = [];
      try {
        var parsed = result && result.value ? JSON.parse(result.value) : [];
        if (Array.isArray(parsed)) nativeAlarms = parsed;
      } catch (e) { nativeAlarms = []; }
      if (adoptNativeStepState(nativeAlarms)) {
        try { window.localStorage.setItem(ALARMS_KEY, JSON.stringify(state.alarms)); } catch (e) { /* abaikan */ }
        render();
      }
      nativeMergeDone = true;
      syncNativeAlarms();
    }).catch(function () { nativeMergeDone = true; syncNativeAlarms(); });
  }

  function loadCache() {
    try {
      var raw = window.localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.assets)) return;
      var byId = {};
      parsed.assets.forEach(function (a) { if (a && a.id) byId[a.id] = a; });
      state.assets = ASSETS.map(function (def) {
        var a = byId[def.id];
        if (!a) return null;
        return normalizeAsset(def, a);
      }).filter(Boolean);
      if (state.assets.length > 0) {
        state.fetchedAt = parsed.fetchedAt || null;
        state.loading = false;
      }
    } catch (e) { /* cache rusak: mulai dari kosong */ }
  }

  function saveCache() {
    try {
      window.localStorage.setItem(CACHE_KEY, JSON.stringify({
        fetchedAt: state.fetchedAt,
        assets: state.assets,
      }));
    } catch (e) { /* abaikan */ }
  }

  function normalizeAsset(def, a) {
    var numOrNull = function (v) {
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };
    return {
      id: def.id,
      symbol: def.symbol,
      name: def.name,
      kind: def.kind,
      priceUsd: numOrNull(a.priceUsd),
      priceIdr: numOrNull(a.priceIdr),
      change1h: numOrNull(a.change1h),
      change24h: numOrNull(a.change24h),
      change7d: numOrNull(a.change7d),
      high24h: numOrNull(a.high24h),
      low24h: numOrNull(a.low24h),
      sparkline: Array.isArray(a.sparkline) ? a.sparkline.filter(function (p) { return typeof p === 'number' && Number.isFinite(p); }) : [],
      sparklineDates: Array.isArray(a.sparklineDates) ? a.sparklineDates.filter(function (d) { return typeof d === 'string'; }) : [],
      asOf: typeof a.asOf === 'string' ? a.asOf : null,
      image: typeof a.image === 'string' ? a.image : null,
    };
  }

  /* ================= Util ================= */

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Downsample persis seperti server (actions.ts): maks 48 titik, titik terakhir dipertahankan. */
  function downsample(points, max) {
    max = max || 48;
    var clean = points.filter(function (p) { return Number.isFinite(p); });
    if (clean.length <= max) return clean;
    var step = clean.length / max;
    var out = [];
    for (var i = 0; i < max; i++) {
      var v = clean[Math.floor(i * step)];
      if (v !== undefined) out.push(v);
    }
    var last = clean[clean.length - 1];
    if (last !== undefined && out[out.length - 1] !== last) out.push(last);
    return out;
  }

  function assetById(id) {
    for (var i = 0; i < state.assets.length; i++) {
      if (state.assets[i].id === id) return state.assets[i];
    }
    return null;
  }

  function fxAsset() { return assetById('usdidr'); }
  function fxRate() {
    var fx = fxAsset();
    return fx ? fx.priceUsd : null;
  }

  /** Kurs USD→Rupiah buat menampilkan harga dalam Rupiah: kurs USD/IDR langsung,
   *  cadangan rasio harga BTC (IDR/USD) — sama seperti v3. */
  function usdIdrRate() {
    var rate = fxRate();
    if (rate !== null) return rate;
    for (var i = 0; i < state.assets.length; i++) {
      var a = state.assets[i];
      if (a.kind !== 'fx' && a.priceUsd !== null && a.priceUsd > 0 && a.priceIdr !== null) {
        return a.priceIdr / a.priceUsd;
      }
    }
    return null;
  }

  function money(valueUsd) {
    return fmtMoney(valueUsd, state.currency, usdIdrRate());
  }

  function alarmMoney(assetId, value) {
    return assetId === 'usdidr' ? fmtIdr(value) : money(value);
  }

  function changeClass(value) {
    if (value === null || value === undefined) return 'flat';
    return value >= 0 ? 'up' : 'down';
  }

  function changeArrow(value) {
    if (value === null || value === undefined) return '•';
    return value >= 0 ? '▲' : '▼';
  }

  /* ================= Fetch (port logika server/src/actions.ts) ================= */

  function fetchJson(url, extraHeaders) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 20000);
    var headers = { accept: 'application/json' };
    if (extraHeaders) {
      Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
    }
    return fetch(url, { headers: headers, signal: ctrl.signal })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status + ' dari ' + url);
        return res.json();
      })
      .finally(function () { clearTimeout(timer); });
  }

  function fetchCrypto(now) {
    return Promise.all([
      fetchJson('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' + CRYPTO_IDS + '&price_change_percentage=1h,24h,7d&sparkline=true'),
      fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=' + CRYPTO_IDS + '&vs_currencies=usd,idr'),
    ]).then(function (results) {
      var marketsRaw = results[0];
      var simpleRaw = results[1];
      if (!Array.isArray(marketsRaw)) throw new Error('Respons CoinGecko markets bukan array.');
      var simple = (simpleRaw && typeof simpleRaw === 'object') ? simpleRaw : {};
      var usdIdr = null;
      var btcSimple = simple.bitcoin;
      if (btcSimple && btcSimple.usd && btcSimple.idr) usdIdr = btcSimple.idr / btcSimple.usd;
      var byId = {};
      marketsRaw.forEach(function (m) { if (m && m.id) byId[m.id] = m; });
      var rows = [];
      COIN_IDS.forEach(function (id) {
        var def = ASSETS.find(function (a) { return a.id === id; });
        var m = byId[id];
        if (!m || typeof m.current_price !== 'number') return;
        var idr = simple[id] && typeof simple[id].idr === 'number' ? simple[id].idr : null;
        rows.push({
          id: def.id, symbol: def.symbol, name: def.name, kind: 'crypto',
          priceUsd: m.current_price,
          priceIdr: idr !== null ? idr : (usdIdr ? m.current_price * usdIdr : null),
          change1h: typeof m.price_change_percentage_1h_in_currency === 'number' ? m.price_change_percentage_1h_in_currency : null,
          change24h: typeof m.price_change_percentage_24h_in_currency === 'number' ? m.price_change_percentage_24h_in_currency : null,
          change7d: typeof m.price_change_percentage_7d_in_currency === 'number' ? m.price_change_percentage_7d_in_currency : null,
          high24h: typeof m.high_24h === 'number' ? m.high_24h : null,
          low24h: typeof m.low_24h === 'number' ? m.low_24h : null,
          sparkline: downsample(m.sparkline_in_7d && Array.isArray(m.sparkline_in_7d.price) ? m.sparkline_in_7d.price : []),
          sparklineDates: [],
          asOf: m.last_updated ? new Date(m.last_updated).toISOString() : now.toISOString(),
          image: (typeof m.image === 'string' && m.image) ? m.image : (FALLBACK_ICONS[id] || null),
        });
      });
      if (rows.length === 0) throw new Error('CoinGecko tidak mengembalikan harga kripto.');
      return { rows: rows, usdIdr: usdIdr };
    });
  }

  /** GET JSON lewat HTTP native Capacitor (bebas CORS WebView).
   *  Yahoo Finance tidak mengirim header CORS, jadi fetch biasa dari
   *  WebView Android selalu gagal — jalur native ini yang membuatnya jalan.
   *  Di browser biasa plugin tidak ada: kembalikan null, pemanggil fallback fetch. */
  function nativeHttpGetJson(url, headers) {
    var plugin = capacitorPlugin('CapacitorHttp');
    if (!plugin || typeof plugin.get !== 'function') return null;
    return plugin.get({ url: url, headers: headers || {}, connectTimeout: 15000, readTimeout: 15000 })
      .then(function (res) {
        if (!res || typeof res.status !== 'number' || res.status < 200 || res.status >= 300) {
          throw new Error('HTTP ' + (res && res.status) + ' dari ' + url);
        }
        var data = res.data;
        if (typeof data === 'string') data = JSON.parse(data);
        return data;
      });
  }

  function parseYahoo(raw) {
    var result = raw && raw.chart && Array.isArray(raw.chart.result) ? raw.chart.result[0] : null;
    if (!result) throw new Error('Respons Yahoo Finance kosong.');
    var meta = result.meta || {};
    var quote = result.indicators && Array.isArray(result.indicators.quote) ? result.indicators.quote[0] : null;
    var stamps = Array.isArray(result.timestamp) ? result.timestamp : [];
    var points = [];
    stamps.forEach(function (t, i) {
      var close = quote && Array.isArray(quote.close) ? quote.close[i] : null;
      if (typeof t !== 'number' || typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return;
      var high = quote && Array.isArray(quote.high) ? quote.high[i] : null;
      var low = quote && Array.isArray(quote.low) ? quote.low[i] : null;
      points.push({
        t: t, close: close,
        high: typeof high === 'number' && Number.isFinite(high) ? high : close,
        low: typeof low === 'number' && Number.isFinite(low) ? low : close,
      });
    });
    if (points.length < 2) throw new Error('Riwayat Yahoo Finance terlalu pendek.');
    var lastPoint = points[points.length - 1];
    var last = lastPoint.close;
    var first = points[0].close;
    /* Perubahan dari titik terdekat ke target waktu (toleransi pasar tutup). */
    function changeSince(secondsAgo, toleranceSeconds) {
      var target = lastPoint.t - secondsAgo;
      var best = null;
      points.forEach(function (p) {
        if (p === lastPoint) return;
        if (!best || Math.abs(p.t - target) < Math.abs(best.t - target)) best = p;
      });
      if (!best || Math.abs(best.t - target) > toleranceSeconds) return null;
      return ((last - best.close) / best.close) * 100;
    }
    var dayPoints = points.filter(function (p) { return p.t >= lastPoint.t - 86400; });
    var high24h = dayPoints.length
      ? Math.max.apply(null, dayPoints.map(function (p) { return p.high; }))
      : (typeof meta.regularMarketDayHigh === 'number' ? meta.regularMarketDayHigh : null);
    var low24h = dayPoints.length
      ? Math.min.apply(null, dayPoints.map(function (p) { return p.low; }))
      : (typeof meta.regularMarketDayLow === 'number' ? meta.regularMarketDayLow : null);
    return {
      closes: points.map(function (p) { return p.close; }),
      lastClose: last,
      lastTime: lastPoint.t,
      marketPrice: typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
        ? meta.regularMarketPrice : null,
      marketTime: typeof meta.regularMarketTime === 'number' && meta.regularMarketTime > 0
        ? meta.regularMarketTime : null,
      change1h: changeSince(3600, 5400),
      /* 24 jam: titik seri terdekat; bila celah pasar tutup terlalu lebar,
         cadangan penutupan sebelumnya dari meta Yahoo. */
      change24h: changeSince(86400, 21600) !== null
        ? changeSince(86400, 21600)
        : (typeof meta.previousClose === 'number' && meta.previousClose > 0
          ? ((last - meta.previousClose) / meta.previousClose) * 100 : null),
      change7d: first > 0 ? ((last - first) / first) * 100 : null,
      high24h: high24h,
      low24h: low24h,
    };
  }

  function fetchYahoo(symbol) {
    /* 7 hari interval 60 menit: cukup untuk chart + 1 jam/24 jam/7 hari
       + tertinggi/terendah 24 jam dalam satu respons. */
    var path = '/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=7d&interval=60m';
    var headers = { 'User-Agent': YAHOO_UA, accept: 'application/json' };
    var urls = [
      'https://query2.finance.yahoo.com' + path,
      'https://query1.finance.yahoo.com' + path,
    ];
    /* Tiap host dicoba lewat HTTP native DAN fetch biasa: jalur native bisa
       gagal sendiri (plugin/header) padahal fetch jalan, dan sebaliknya. */
    var attempt = function (i) {
      if (i >= urls.length) return Promise.reject(new Error('Yahoo Finance tidak terjangkau.'));
      var native = nativeHttpGetJson(urls[i], headers);
      var first = native || fetchJson(urls[i], { 'User-Agent': YAHOO_UA });
      return first.catch(function () {
        if (!native) return attempt(i + 1);
        return fetchJson(urls[i], { 'User-Agent': YAHOO_UA })
          .catch(function () { return attempt(i + 1); });
      });
    };
    return attempt(0).then(parseYahoo);
  }

  /** Logam mulia: harga spot dari gold-api; perubahan + sparkline dari Yahoo Finance.
   *  Harga Yahoo TIDAK PERNAH dipakai sebagai harga tampil — spot tetap gold-api. */
  function fetchMetals(now, usdIdr) {
    var specs = [
      { def: ASSETS[6], code: 'XAU', yahoo: 'GC=F' },
      { def: ASSETS[7], code: 'XAG', yahoo: 'SI=F' },
    ];
    return Promise.all(specs.map(function (spec) {
      return fetchJson('https://api.gold-api.com/price/' + spec.code)
        .then(function (spot) {
          var price = spot && typeof spot.price === 'number' ? spot.price : null;
          if (price === null || !Number.isFinite(price) || price <= 0) return null;
          var asOf = now.toISOString();
          if (spot && typeof spot.timestamp === 'number' && spot.timestamp > 0) {
            asOf = new Date(spot.timestamp * 1000).toISOString();
          } else if (spot && typeof spot.updatedAt === 'string' && !Number.isNaN(Date.parse(spot.updatedAt))) {
            asOf = new Date(spot.updatedAt).toISOString();
          }
          return fetchYahoo(spec.yahoo).then(function (yh) {
            /* Seri Yahoo = futures (GC=F/SI=F), harganya beda tipis dari spot.
               Skalakan chart + tertinggi/terendah ke level spot gold-api supaya
               konsisten dengan harga tampil; persen perubahan tidak berubah. */
            var scale = yh.lastClose > 0 ? price / yh.lastClose : 1;
            return {
              id: spec.def.id, symbol: spec.def.symbol, name: spec.def.name, kind: 'metal',
              priceUsd: price,
              priceIdr: usdIdr ? price * usdIdr : null,
              change1h: yh.change1h, change24h: yh.change24h, change7d: yh.change7d,
              high24h: yh.high24h !== null ? yh.high24h * scale : null,
              low24h: yh.low24h !== null ? yh.low24h * scale : null,
              sparkline: downsample(yh.closes.map(function (c) { return c * scale; })),
              sparklineDates: [], asOf: asOf, image: null,
            };
          }).catch(function () {
            /* Yahoo gagal total: persen 24 jam cadangan dari token logam
               CoinGecko (PAX Gold / Kinesis Silver, harga mengikuti spot
               logamnya) supaya persen tidak tampil "—". Harga tampil tetap
               spot gold-api; yang dipinjam hanya persen perubahannya. */
            var cgId = spec.code === 'XAU' ? 'pax-gold' : 'kinesis-silver';
            var row = {
              id: spec.def.id, symbol: spec.def.symbol, name: spec.def.name, kind: 'metal',
              priceUsd: price,
              priceIdr: usdIdr ? price * usdIdr : null,
              change1h: null, change24h: null, change7d: null,
              high24h: null, low24h: null,
              sparkline: [], sparklineDates: [], asOf: asOf, image: null,
            };
            return fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=' + cgId +
              '&vs_currencies=usd&include_24hr_change=true')
              .then(function (cg) {
                var ch = cg && cg[cgId] ? cg[cgId].usd_24h_change : null;
                if (typeof ch === 'number' && Number.isFinite(ch)) row.change24h = ch;
                return row;
              })
              .catch(function () { return row; });
          });
        })
        .catch(function () { return null; });
    })).then(function (rows) { return rows.filter(Boolean); });
  }

  /** Kurs USD/IDR yang masuk akal: ribuan Rupiah per $1, bukan kebalikannya. */
  function plausibleRate(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 1000 && value < 100000;
  }

  function pctChange(from, to) {
    return from > 0 ? ((to - from) / from) * 100 : null;
  }

  /** Perubahan persen dari titik terakhir pada/sebelum `days` hari sebelum titik akhir. */
  function changeSinceDays(points, days) {
    var last = points[points.length - 1];
    if (!last) return null;
    var lastTime = Date.parse(last.date);
    if (Number.isNaN(lastTime)) return null;
    var target = lastTime - days * 86400000;
    var base;
    points.forEach(function (point) {
      var time = Date.parse(point.date);
      if (!Number.isNaN(time) && time <= target) base = point;
    });
    if (!base || base === last) return null;
    return pctChange(base.rate, last.rate);
  }

  function fxRow(points, rate, change24h, change7d, asOf, now) {
    var chart = points.slice(-30);
    return {
      id: 'usdidr', symbol: 'USD/IDR', name: 'Dolar ke Rupiah', kind: 'fx',
      priceUsd: rate, priceIdr: rate,
      change1h: null, change24h: change24h, change7d: change7d,
      high24h: null, low24h: null,
      sparkline: chart.map(function (p) { return p.rate; }),
      sparklineDates: chart.map(function (p) { return p.date; }),
      asOf: asOf, image: null,
    };
  }

  function fetchFx(now, impliedRate) {
    var accept = function (rate) {
      return plausibleRate(rate) &&
        (impliedRate === null || Math.abs(rate / impliedRate - 1) <= 0.05);
    };
    var isoDay = function (d) { return d.toISOString().slice(0, 10); };
    var start = new Date(now.getTime() - 45 * 86400000);
    var rangeUrl = 'https://api.frankfurter.dev/v1/' + isoDay(start) + '..' + isoDay(now) + '?base=USD&symbols=IDR';

    /* Riwayat chart: Frankfurter (kurs referensi harian ECB — terbit hari
       kerja saja, jadi akhir pekan/Senin pagi titik terakhirnya Jumat lalu).
       Kurs TAMPIL tidak boleh dari situ: harus real-time (arahan bobon
       14 Des 2026), diambil dari sumber intraday di bawah. */
    var pointsPromise = fetchJson(rangeUrl).then(function (raw) {
      var rates = raw && raw.rates && typeof raw.rates === 'object' ? raw.rates : null;
      if (!rates) throw new Error('Respons Frankfurter kosong.');
      var points = Object.keys(rates).map(function (date) {
        var v = rates[date];
        return { date: date, rate: v && typeof v.IDR === 'number' ? v.IDR : null };
      }).filter(function (p) { return plausibleRate(p.rate); })
        .sort(function (a, b) { return a.date.localeCompare(b.date); });
      if (points.length < 2) throw new Error('Riwayat Frankfurter terlalu pendek.');
      return points;
    }).catch(function () { return null; });

    /* Kurs real-time berlapis:
       1. Yahoo Finance USDIDR=X intraday (jalur native yang sama dengan logam)
       2. exchangerate.fun (update per jam)
       3. open.er-api.com (update harian, tapi tanggalnya hari berjalan)
       4. Frankfurter latest (referensi ECB, cadangan terakhir) */
    var livePromise = fetchYahoo('USDIDR=X').then(function (yh) {
      var rate = yh.marketPrice || yh.lastClose;
      var t = yh.marketTime || yh.lastTime;
      if (!accept(rate)) throw new Error('Kurs Yahoo ditolak validasi.');
      return { rate: rate, asOfMs: t ? t * 1000 : now.getTime(), change24h: yh.change24h };
    }).catch(function () {
      return fetchJson('https://api.exchangerate.fun/latest?base=USD').then(function (raw) {
        var rate = raw && raw.rates && typeof raw.rates.IDR === 'number' ? raw.rates.IDR : null;
        if (!accept(rate)) throw new Error('Kurs exchangerate.fun ditolak validasi.');
        return {
          rate: rate,
          asOfMs: typeof raw.timestamp === 'number' ? raw.timestamp * 1000 : now.getTime(),
          change24h: null,
        };
      });
    }).catch(function () {
      return fetchJson('https://open.er-api.com/v6/latest/USD').then(function (raw) {
        var rate = raw && raw.rates && typeof raw.rates.IDR === 'number' ? raw.rates.IDR : null;
        if (!accept(rate)) throw new Error('Kurs er-api ditolak validasi.');
        return {
          rate: rate,
          asOfMs: typeof raw.time_last_update_unix === 'number'
            ? raw.time_last_update_unix * 1000 : now.getTime(),
          change24h: null,
        };
      });
    }).catch(function () {
      return fetchJson('https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR').then(function (raw) {
        var rate = raw && raw.rates && typeof raw.rates.IDR === 'number' ? raw.rates.IDR : null;
        if (!accept(rate)) throw new Error('Kurs Frankfurter ditolak validasi.');
        return {
          rate: rate,
          asOfMs: raw && typeof raw.date === 'string'
            ? Date.parse(raw.date + 'T00:00:00Z') : now.getTime(),
          change24h: null,
        };
      });
    }).catch(function () { return null; });

    return Promise.all([pointsPromise, livePromise]).then(function (results) {
      var points = results[0];
      var live = results[1];
      if (live) {
        var liveDate = isoDay(new Date(live.asOfMs));
        var chart = points ? points.slice() : [];
        var lastPoint = chart[chart.length - 1];
        if (lastPoint && lastPoint.date === liveDate) {
          chart[chart.length - 1] = { date: liveDate, rate: live.rate };
        } else if (!lastPoint || liveDate > lastPoint.date) {
          chart.push({ date: liveDate, rate: live.rate });
        }
        var prev = chart.length >= 2 ? chart[chart.length - 2] : null;
        return fxRow(
          chart,
          live.rate,
          live.change24h !== null && live.change24h !== undefined
            ? live.change24h
            : (prev ? pctChange(prev.rate, live.rate) : null),
          chart.length >= 2 ? changeSinceDays(chart, 7) : null,
          new Date(live.asOfMs).toISOString(),
          now
        );
      }
      if (points && points.length >= 2) {
        var finalLast = points[points.length - 1];
        var prevPoint = points[points.length - 2];
        if (!accept(finalLast.rate)) throw new Error('Kurs akhir Frankfurter ditolak validasi.');
        return fxRow(
          points, finalLast.rate,
          prevPoint ? pctChange(prevPoint.rate, finalLast.rate) : null,
          changeSinceDays(points, 7),
          new Date(finalLast.date + 'T00:00:00Z').toISOString(), now
        );
      }
      if (impliedRate !== null && plausibleRate(impliedRate)) {
        return fxRow([], impliedRate, null, null, now.toISOString(), now);
      }
      return null;
    });
  }


  /* ================= Kartu pasar (Market cap / CMC20 / Liquidations / Fear & Greed) =================
     Sumber gratis tanpa kunci, nilai live:
     - Market cap: CoinMarketCap data-api global-metrics (fallback CoinGecko /global)
     - CMC20: token indeks CMC20 via CoinGecko simple/price
     - Liquidations 24 jam: Blockmetric ringkasan likuidasi (trial tanpa kunci,
       batas harian per IP — karena itu hasil di-cache 30 menit)
     - Fear & Greed: alternative.me
     Gagal sebagian: kartu itu tampil "—", bukan angka karangan. */
  var MARKET_KEY = 'plenger-market-cache';
  var MARKET_TTL_MS = 30 * 60 * 1000;
  var marketFetching = false;

  function loadMarketCache() {
    try {
      var raw = window.localStorage.getItem(MARKET_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.fetchedAtMs === 'number') state.market = parsed;
    } catch (e) { /* abaikan */ }
  }

  function fetchMarketCap() {
    return fetchJson('https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/latest')
      .then(function (raw) {
        var q = raw && raw.data && Array.isArray(raw.data.quotes) ? raw.data.quotes[0] : null;
        if (!q || typeof q.totalMarketCap !== 'number') throw new Error('CMC global kosong');
        return { value: q.totalMarketCap, change24h: typeof q.totalMarketCapYesterdayPercentageChange === 'number' ? q.totalMarketCapYesterdayPercentageChange : null };
      })
      .catch(function () {
        return fetchJson('https://api.coingecko.com/api/v3/global').then(function (raw) {
          var d = raw && raw.data ? raw.data : null;
          var v = d && d.total_market_cap ? d.total_market_cap.usd : null;
          if (typeof v !== 'number') throw new Error('CoinGecko global kosong');
          return { value: v, change24h: typeof d.market_cap_change_percentage_24h_usd === 'number' ? d.market_cap_change_percentage_24h_usd : null };
        });
      });
  }

  function fetchCmc20() {
    return fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=coinmarketcap-20-index-dtf&vs_currencies=usd&include_24hr_change=true')
      .then(function (raw) {
        var d = raw && raw['coinmarketcap-20-index-dtf'] ? raw['coinmarketcap-20-index-dtf'] : null;
        if (!d || typeof d.usd !== 'number') throw new Error('CMC20 kosong');
        return { value: d.usd, change24h: typeof d.usd_24h_change === 'number' ? d.usd_24h_change : null };
      });
  }

  function fetchLiquidations() {
    return fetchJson('https://api.blockmetric.io/v1/liquidations/summary?hours=24', { 'X-Blockmetric-Access': 'public' })
      .then(function (raw) {
        var d = raw && raw.data ? raw.data : null;
        if (!d || typeof d.totalUsd !== 'number') throw new Error('Likuidasi kosong');
        var prev = null;
        if (Array.isArray(d.hourlySumsBefore) && d.hourlySumsBefore.length) {
          prev = d.hourlySumsBefore.reduce(function (a, b) { return a + (typeof b === 'number' ? b : 0); }, 0);
        }
        return {
          value: d.totalUsd,
          longUsd: typeof d.longUsd === 'number' ? d.longUsd : null,
          shortUsd: typeof d.shortUsd === 'number' ? d.shortUsd : null,
          change24h: prev && prev > 0 ? ((d.totalUsd - prev) / prev) * 100 : null,
        };
      });
  }

  function fetchFearGreed() {
    return fetchJson('https://api.alternative.me/fng/?limit=1')
      .then(function (raw) {
        var d = raw && Array.isArray(raw.data) ? raw.data[0] : null;
        var v = d ? Number(d.value) : NaN;
        if (!Number.isFinite(v)) throw new Error('Fear & Greed kosong');
        return { value: v, label: typeof d.value_classification === 'string' ? d.value_classification : '' };
      });
  }

  function refreshMarketCards(force) {
    if (marketFetching) return Promise.resolve();
    if (!force && state.market && Date.now() - state.market.fetchedAtMs < MARKET_TTL_MS) return Promise.resolve();
    marketFetching = true;
    var settle = function (p) { return p.then(function (v) { return v; }).catch(function () { return null; }); };
    return Promise.all([settle(fetchMarketCap()), settle(fetchCmc20()), settle(fetchLiquidations()), settle(fetchFearGreed())])
      .then(function (r) {
        var old = state.market || {};
        state.market = {
          fetchedAtMs: Date.now(),
          marketCap: r[0] || old.marketCap || null,
          cmc20: r[1] || old.cmc20 || null,
          liquidations: r[2] || old.liquidations || null,
          fearGreed: r[3] || old.fearGreed || null,
        };
        try { window.localStorage.setItem(MARKET_KEY, JSON.stringify(state.market)); } catch (e) { /* abaikan */ }
        render();
      })
      .finally(function () { marketFetching = false; });
  }

  /* ================= Refresh & alarm ================= */

  function refreshPrices() {
    if (state.refreshing) return Promise.resolve();
    state.refreshing = true;
    refreshMarketCards(false);
    render();
    var now = new Date();
    return fetchCrypto(now).then(function (cryptoResult) {
      var usdIdr = cryptoResult.usdIdr;
      return Promise.all([
        fetchMetals(now, usdIdr).catch(function () { return []; }),
        fetchFx(now, usdIdr).catch(function () { return null; }),
      ]).then(function (results) {
        var metalRows = results[0];
        var fx = results[1];
        var freshById = {};
        cryptoResult.rows.concat(metalRows).forEach(function (r) { freshById[r.id] = r; });
        if (fx) freshById[fx.id] = fx;
        // Kurs: kalau Frankfurter gagal total dan tidak ada cache kurs,
        // pakai kurs tersirat CoinGecko tanpa chart (cache ber-chart tidak ditimpa).
        if (!freshById.usdidr && usdIdr && plausibleRate(usdIdr) && !assetById('usdidr')) {
          freshById.usdidr = fxRow([], usdIdr, null, null, now.toISOString(), now);
        }
        state.assets = ASSETS.map(function (def) {
          var fresh = freshById[def.id];
          if (fresh) return normalizeAsset(def, fresh);
          return assetById(def.id);
        }).filter(Boolean);
        state.fetchedAt = now.toISOString();
        state.refreshError = null;
        state.loading = false;
        saveCache();
        evaluateAlarms();
      });
    }).catch(function () {
      state.loading = false;
      state.refreshError = state.assets.length === 0
        ? 'Harga belum bisa diambil. Coba tombol Perbarui sebentar lagi.'
        : 'Gagal memperbarui — yang tampil harga terakhir yang berhasil diambil.';
    }).finally(function () {
      state.refreshing = false;
      render();
    });
  }


  /* STEP_ALARM_LOGIC_START */
  /**
   * Transisi notif harga gaya bursa: ambang = angka bulat kelipatan
   * langkah ($1.000 untuk BTC) terdekat dari harga asli. Turun menembus
   * 47.000 -> notif "di bawah $47.000, kini $46.995". Level yang sama
   * pada arah yang sama TIDAK PERNAH diulang (osilasi di sekitar ambang
   * tidak spam); notif berikutnya hanya ambang bulat baru mengikuti
   * harga asli terbaru.
   */
  function stepAlarmTransition(alarm, price, nowMs) {
    var step = alarm && alarm.stepUsd;
    if (!alarm || typeof price !== 'number' || !Number.isFinite(price) || price <= 0 ||
        typeof step !== 'number' || !Number.isFinite(step) || step <= 0) {
      return { changed: false, event: null };
    }
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var bucket = Math.floor(price / step + 1e-9);
    if (typeof alarm.lastPrice !== 'number' || !Number.isFinite(alarm.lastPrice)) {
      alarm.lastPrice = price;
      alarm.lastBucket = bucket;
      alarm.stateUpdatedAt = now;
      return { changed: true, event: null };
    }
    var changed = false;
    var prev = alarm.lastPrice;
    var event = null;
    var direction = alarm.direction || 'up';
    if (price > prev) {
      var firstUp = (Math.floor(prev / step + 1e-9) + 1) * step;
      if (price >= firstUp) {
        var levelUp = Math.floor(price / step + 1e-9) * step;
        if ((direction === 'up' || direction === 'both') &&
            levelUp !== alarm.lastNotifiedUpLevel) {
          event = {
            direction: 'up', level: levelUp, price: price,
            crossedCount: Math.max(1, Math.round((levelUp - firstUp) / step) + 1),
          };
        }
      }
    } else if (price < prev) {
      var firstDown = (Math.ceil(prev / step - 1e-9) - 1) * step;
      if (firstDown > 0 && price <= firstDown) {
        var levelDown = Math.ceil(price / step - 1e-9) * step;
        if ((direction === 'down' || direction === 'both') &&
            levelDown !== alarm.lastNotifiedDownLevel) {
          event = {
            direction: 'down', level: levelDown, price: price,
            crossedCount: Math.max(1, Math.round((firstDown - levelDown) / step) + 1),
          };
        }
      }
    }
    if (bucket !== alarm.lastBucket) changed = true;
    alarm.lastPrice = price;
    alarm.lastBucket = bucket;
    if (event) {
      alarm.lastNotifiedLevel = event.level;
      alarm.lastNotifiedDirection = event.direction;
      if (event.direction === 'up') alarm.lastNotifiedUpLevel = event.level;
      else alarm.lastNotifiedDownLevel = event.level;
      alarm.lastStepAt = new Date(now).toISOString();
      alarm.lastStepPrice = price;
      alarm.lastStepLevel = event.level;
      changed = true;
    }
    if (changed) alarm.stateUpdatedAt = now;
    return { changed: changed, event: event };
  }
  /* STEP_ALARM_LOGIC_END */

  /** Cek semua alarm aktif terhadap harga terbaru. Mengembalikan alarm yang baru kena. */
  function evaluateAlarms() {
    // Jangan nilai alarm dari state lokal basi sebelum state native
    // terbaru teradopsi — itu yang membunyikan level lama berulang.
    if (!nativeMergeDone && capacitorPlugin('Preferences')) return [];
    var priceById = {};
    state.assets.forEach(function (a) { priceById[a.id] = a.priceUsd; });
    var newly = [];
    var stepEvents = [];
    var stateChanged = false;
    var nowIso = new Date().toISOString();
    state.alarms.forEach(function (alarm) {
      if (alarm.status !== 'active') return;
      var price = priceById[alarm.assetId];
      if (price === undefined || price === null) return;
      if (alarm.mode === 'step') {
        var transition = stepAlarmTransition(alarm, price);
        if (transition.changed) stateChanged = true;
        if (transition.event) stepEvents.push({ alarm: alarm, event: transition.event });
        return;
      }
      var hit = alarm.condition === 'above' ? price >= alarm.targetUsd : price <= alarm.targetUsd;
      if (!hit) return;
      alarm.status = 'triggered';
      alarm.triggeredAt = nowIso;
      alarm.triggeredPrice = price;
      newly.push(alarm);
    });
    if (newly.length > 0 || stateChanged) saveAlarms();
    newly.forEach(function (alarm) { notifyAlarm(alarm); });
    stepEvents.forEach(function (item) { notifyStepAlarm(item.alarm, item.event); });
    return newly;
  }

  /** Notifikasi sistem — hanya kalau berjalan di Capacitor; di browser biasa
   *  banner kuning di halaman sudah cukup. Tidak pernah membuat aplikasi crash. */
  function notifyAlarm(alarm) {
    try {
      var cap = window.Capacitor;
      var LN = cap && cap.Plugins && cap.Plugins.LocalNotifications;
      if (!LN || typeof LN.schedule !== 'function') return;
      var title = '🔔 ' + alarm.symbol + ' menyentuh ' + alarmMoney(alarm.assetId, alarm.targetUsd);
      var body = 'Harga saat kena ' + alarmMoney(alarm.assetId, alarm.triggeredPrice) +
        (alarm.note ? ' — ' + alarm.note : '');
      LN.schedule({
        notifications: [{
          id: (alarm.id % 2147483647) || 1,
          title: title,
          body: body,
          schedule: { at: new Date(Date.now() + 1000) },
          channelId: 'plenger_alarms',
          smallIcon: 'ic_notification',
        }],
      }).catch(function () { /* abaikan */ });
    } catch (e) { /* abaikan — banner tetap tampil */ }
  }

  function notifyStepAlarm(alarm, event) {
    try {
      var cap = window.Capacitor;
      var LN = cap && cap.Plugins && cap.Plugins.LocalNotifications;
      if (!LN || typeof LN.schedule !== 'function') return;
      var title = 'Harga ' + alarm.symbol + (event.direction === 'up' ? ' naik' : ' turun');
      var body = alarm.symbol + (event.direction === 'up' ? ' naik di atas ' : ' turun di bawah ') +
        alarmMoney(alarm.assetId, event.level) + ', kini berada di ' +
        alarmMoney(alarm.assetId, event.price) + '.' +
        (alarm.note ? ' — ' + alarm.note : '');
      LN.schedule({
        notifications: [{
          id: (alarm.id % 2147483647) || 1,
          title: title,
          body: body,
          schedule: { at: new Date(Date.now() + 1000) },
          channelId: 'plenger_alarms',
          smallIcon: 'ic_notification',
        }],
      }).catch(function () { /* abaikan */ });
    } catch (e) { /* abaikan */ }
  }

  function changeCurrency(next) {
    if (next === state.currency) return;
    state.currency = next;
    try { window.localStorage.setItem(CURRENCY_KEY, next); } catch (e) { /* abaikan */ }
    render();
  }

  /* ================= Render ================= */

  function sparklineSvg(points, up, height, strokeWidth) {
    height = height || 36;
    strokeWidth = strokeWidth || 2;
    if (!points || points.length < 2) {
      return '<div style="height:' + height + 'px" aria-hidden="true"></div>';
    }
    var min = Math.min.apply(null, points);
    var max = Math.max.apply(null, points);
    var range = max - min || 1;
    var w = 100;
    var coords = points.map(function (p, i) {
      var x = (i / (points.length - 1)) * w;
      var y = height - 3 - ((p - min) / range) * (height - 6);
      return x.toFixed(2) + ',' + y.toFixed(2);
    });
    var color = up ? 'var(--up)' : 'var(--down)';
    return '<svg viewBox="0 0 ' + w + ' ' + height + '" preserveAspectRatio="none" style="width:100%;height:' + height + 'px;display:block" aria-hidden="true">' +
      '<polygon points="0,' + height + ' ' + coords.join(' ') + ' ' + w + ',' + height + '" fill="' + color + '" opacity="0.14"></polygon>' +
      '<polyline points="' + coords.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="' + strokeWidth + '" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"></polyline>' +
      '</svg>';
  }

  function indonesiaFlagHtml(extraClass) {
    return '<span class="indonesia-flag' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"></span>';
  }

  /** Bendera Amerika Serikat SVG inline (stripes + canton + bintang),
   *  bukan emoji agar render Android konsisten. */
  function usaFlagHtml(extraClass) {
    var stars = '';
    for (var row = 0; row < 4; row++) {
      for (var col = 0; col < 5; col++) {
        stars += '<circle cx="' + (3 + col * 4) + '" cy="' + (3 + row * 4) + '" r="1.05" fill="#fff"></circle>';
      }
    }
    return '<span class="usa-flag' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true">' +
      '<svg viewBox="0 0 38 26" preserveAspectRatio="none" focusable="false">' +
      '<rect width="38" height="26" fill="#fff"></rect>' +
      '<path d="M0 0h38v4H0zM0 8h38v4H0zM0 16h38v4H0zM0 24h38v2H0z" fill="#b31942"></path>' +
      '<rect width="20" height="14" fill="#0a3161"></rect>' + stars + '</svg></span>';
  }

  /** Logo/simbol asli tiap aset sebagai SVG inline. Ini fallback offline
   *  di belakang logo CoinGecko; bukan lagi tulisan ticker dalam lingkaran. */
  function assetLogoSvg(assetId) {
    var logos = {
      bitcoin: '<circle cx="24" cy="24" r="24" fill="#f7931a"></circle>' +
        '<g fill="#fff"><rect x="18.2" y="9" width="3" height="7"></rect><rect x="24.2" y="9" width="3" height="7"></rect>' +
        '<rect x="18.2" y="32" width="3" height="7"></rect><rect x="24.2" y="32" width="3" height="7"></rect></g>' +
        '<path d="M15 14h12.2c4.6 0 7.6 2.2 7.6 5.5 0 2.5-1.5 4.2-3.9 4.9 3 .6 5.1 2.6 5.1 5.5 0 3.7-3.2 6.1-8.2 6.1H15zM20.6 18.4v4.8h6.2c1.9 0 3-1 3-2.4s-1.1-2.4-3-2.4zM20.6 26.8v5.3h6.8c2.2 0 3.5-1.1 3.5-2.7s-1.3-2.6-3.5-2.6z" fill="#fff" fill-rule="evenodd" transform="rotate(14 24 24)"></path>',
      ethereum: '<circle cx="24" cy="24" r="24" fill="#627eea"></circle>' +
        '<polygon points="24,7 35,24 24,30" fill="#fff" opacity=".92"></polygon>' +
        '<polygon points="24,7 13,24 24,30" fill="#dbe4ff"></polygon>' +
        '<polygon points="24,33 35,27 24,42" fill="#fff"></polygon>' +
        '<polygon points="24,33 13,27 24,42" fill="#b9c8ff"></polygon>',
      solana: '<circle cx="24" cy="24" r="24" fill="#111318"></circle>' +
        '<polygon points="15,13 34,13 29,19 10,19" fill="#9945ff"></polygon>' +
        '<polygon points="10,21 29,21 34,27 15,27" fill="#19b5fe"></polygon>' +
        '<polygon points="15,29 34,29 29,35 10,35" fill="#14f195"></polygon>',
      binancecoin: '<circle cx="24" cy="24" r="24" fill="#1e2329"></circle>' +
        '<g fill="#f0b90b"><polygon points="24,17 31,24 24,31 17,24"></polygon>' +
        '<polygon points="24,5 29,10 24,15 19,10"></polygon>' +
        '<polygon points="24,33 29,38 24,43 19,38"></polygon>' +
        '<polygon points="5,24 10,19 15,24 10,29"></polygon>' +
        '<polygon points="33,24 38,19 43,24 38,29"></polygon></g>',
      hyperliquid: '<circle cx="24" cy="24" r="24" fill="#072723"></circle>' +
        '<path d="M31.5 7c4.8 6.2 8.5 11.4 8.5 17.2C40 33.6 33.2 40 24.8 40 16.9 40 10.5 34.2 10.5 26.7c0-5.2 3.1-9.6 7.5-11.7-1 3.2-.5 6.2 1.4 8.7 1.5 2 3.7 3.1 6.1 3.1 3.3 0 6-2.7 6-6 0-2.4-1.4-4.5-3.4-5.5C29.6 12.7 30.8 9.9 31.5 7z" fill="#97fce4"></path>',
      ripple: '<circle cx="24" cy="24" r="24" fill="#111"></circle>' +
        '<path d="M13 12l7.2 8.1c1.7 1.9 4.1 1.9 5.8 0L33 12h-6.2l-3.8 4.3L19.2 12zM13 36l7.2-8.1c1.7-1.9 4.1-1.9 5.8 0L33 36h-6.2l-3.8-4.3L19.2 36z" fill="#fff"></path>',
      gold: '<circle cx="24" cy="24" r="24" fill="#fff4d6"></circle>' +
        '<polygon points="15,17 33,17 39,32 9,32" fill="#d99a1f"></polygon>' +
        '<polygon points="15,17 33,17 36,24 12,24" fill="#f6c453"></polygon>' +
        '<polygon points="12,24 36,24 39,32 9,32" fill="#b54708" opacity=".55"></polygon>',
      silver: '<circle cx="24" cy="24" r="24" fill="#eef2f5"></circle>' +
        '<polygon points="15,17 33,17 39,32 9,32" fill="#9fb0bc"></polygon>' +
        '<polygon points="15,17 33,17 36,24 12,24" fill="#e5edf2"></polygon>' +
        '<polygon points="12,24 36,24 39,32 9,32" fill="#71828f" opacity=".55"></polygon>',
    };
    if (!logos[assetId]) return '';
    return '<svg class="asset-logo-svg" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' + logos[assetId] + '</svg>';
  }

  function assetIconHtml(assetId, name, symbol, size) {
    size = size || 44;
    var style = 'width:' + size + 'px;height:' + size + 'px;';
    if (assetId === 'usdidr') {
      return '<span class="asset-icon fx-pair-icon" style="width:' + Math.round(size * 1.45) + 'px;height:' + size + 'px;" role="img" aria-label="Bendera Amerika Serikat dan Indonesia">' +
        usaFlagHtml('usa-flag-asset') + indonesiaFlagHtml('indonesia-flag-asset') + '</span>';
    }
    var logo = assetLogoSvg(assetId);
    if (assetId === 'gold' || assetId === 'silver') {
      return '<span class="asset-icon asset-logo-icon" style="' + style + '" role="img" aria-label="Logo ' + esc(name) + '">' + logo + '</span>';
    }
    var asset = assetById(assetId);
    var src = (asset && asset.image) || FALLBACK_ICONS[assetId] || '';
    if (!src) {
      return '<span class="asset-icon asset-logo-icon" style="' + style + '" role="img" aria-label="Logo ' + esc(name) + '">' + logo + '</span>';
    }
    return '<span class="asset-icon asset-logo-icon" style="' + style + '">' +
      '<span class="asset-logo-fallback" aria-hidden="true">' + logo + '</span>' +
      '<img src="' + esc(src) + '" alt="Logo ' + esc(name) + ' (' + esc(symbol) + ')" width="' + size + '" height="' + size + '" loading="lazy" onerror="this.style.display=\'none\'">' +
      '</span>';
  }

  function changePillHtml(value, hero) {
    var cls = changeClass(value);
    return '<span class="pill ' + cls + '">' +
      '<span aria-hidden="true">' + changeArrow(value) + '</span>' + fmtPct(value) + '</span>';
  }

  function fxChartSvg(chart) {
    var W = 360, H = 180, padL = 48, padR = 10, padT = 10, padB = 24;
    var rates = chart.map(function (p) { return p.rate; });
    var min = Math.min.apply(null, rates);
    var max = Math.max.apply(null, rates);
    var range = max - min || 1;
    var yMin = min - range * 0.1;
    var yMax = max + range * 0.1;
    var n = chart.length;
    var x = function (i) { return padL + (i / (n - 1)) * (W - padL - padR); };
    var y = function (v) { return padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB); };
    var up = rates[n - 1] >= rates[0];
    var color = up ? 'var(--up)' : 'var(--down)';
    var parts = [];
    parts.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Chart kurs dolar ke rupiah, ' + n + ' titik">');
    for (var k = 0; k < 4; k++) {
      var tv = min + (k * (max - min)) / 3;
      var ty = y(tv);
      parts.push('<line x1="' + padL + '" y1="' + ty.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + ty.toFixed(1) + '" stroke="var(--border)" stroke-width="1"></line>');
      parts.push('<text x="' + (padL - 6) + '" y="' + (ty + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--dim)">' + ((tv / 1000).toFixed(1).replace('.', ',') + 'rb') + '</text>');
    }
    var tickIdx = [0, Math.floor((n - 1) / 3), Math.floor(2 * (n - 1) / 3), n - 1].filter(function (v, i, arr) { return arr.indexOf(v) === i; });
    tickIdx.forEach(function (i) {
      parts.push('<text x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="var(--dim)">' + esc(fmtChartDate(chart[i].date)) + '</text>');
    });
    var pts = chart.map(function (p, i) { return x(i).toFixed(1) + ',' + y(p.rate).toFixed(1); }).join(' ');
    parts.push('<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></polyline>');
    chart.forEach(function (p, i) {
      parts.push('<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.rate).toFixed(1) + '" r="7" fill="transparent"><title>' + esc(fmtChartDate(p.date, true)) + ' · $1 = ' + esc(fmtIdr(p.rate)) + '</title></circle>');
    });
    var lastPt = chart[n - 1];
    parts.push('<circle cx="' + x(n - 1).toFixed(1) + '" cy="' + y(lastPt.rate).toFixed(1) + '" r="4" fill="' + color + '"></circle>');
    parts.push('</svg>');
    return parts.join('');
  }


  function fmtCompactUsd(value) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    if (value >= 1e12) return '$' + (value / 1e12).toFixed(2) + 'T';
    if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
    if (value >= 1e6) return '$' + (value / 1e6).toFixed(2) + 'M';
    return fmtUsd(value);
  }

  function marketChangeHtml(change) {
    if (change === null || change === undefined) return '<p class="market-change flat">24 jam</p>';
    return '<p class="market-change ' + changeClass(change) + '"><span aria-hidden="true">' + changeArrow(change) + '</span> ' + esc(fmtPct(change).replace(/^[+-]/, '')) + '</p>';
  }

  function fearGreedGaugeSvg(value) {
    var colors = ['#ea3943', '#ea8c00', '#f3d42f', '#93d900', '#16c784'];
    var cx = 50, cy = 46, r = 38, w = 9;
    var parts = ['<svg viewBox="0 0 100 54" class="fg-gauge" role="img" aria-label="Fear and Greed ' + value + ' dari 100">'];
    for (var i = 0; i < 5; i++) {
      var a0 = Math.PI - (i * Math.PI) / 5;
      var a1 = Math.PI - ((i + 1) * Math.PI) / 5;
      var gap = 0.035;
      var x0 = cx + r * Math.cos(a0 - gap), y0 = cy - r * Math.sin(a0 - gap);
      var x1 = cx + r * Math.cos(a1 + gap), y1 = cy - r * Math.sin(a1 + gap);
      parts.push('<path d="M ' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' A ' + r + ' ' + r + ' 0 0 1 ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + '" fill="none" stroke="' + colors[i] + '" stroke-width="' + w + '"></path>');
    }
    var t = Math.max(0, Math.min(100, value)) / 100;
    var ang = Math.PI - t * Math.PI;
    var px = cx + r * Math.cos(ang), py = cy - r * Math.sin(ang);
    parts.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="5" fill="#ffffff" stroke="#0a0f0d" stroke-width="2"></circle>');
    parts.push('</svg>');
    return parts.join('');
  }

  function fearGreedLabelId(label, value) {
    var map = { 'Extreme Fear': 'Takut Ekstrem', 'Fear': 'Takut', 'Neutral': 'Netral', 'Greed': 'Serakah', 'Extreme Greed': 'Serakah Ekstrem' };
    if (map[label]) return map[label];
    if (value <= 24) return 'Takut Ekstrem';
    if (value <= 44) return 'Takut';
    if (value <= 55) return 'Netral';
    if (value <= 74) return 'Serakah';
    return 'Serakah Ekstrem';
  }

  function marketCardsHtml() {
    var m = state.market || {};
    var mc = m.marketCap, cmc = m.cmc20, liq = m.liquidations, fg = m.fearGreed;
    var liqSub = liq && liq.change24h !== null && liq.change24h !== undefined
      ? marketChangeHtml(liq.change24h)
      : '<p class="market-change flat">24 jam</p>';
    return '<section class="market-cards" aria-label="Kondisi pasar crypto hari ini">' +
      '<div class="market-card"><p class="market-label">Market cap</p>' +
        '<p class="market-value">' + esc(fmtCompactUsd(mc ? mc.value : null)) + '</p>' +
        marketChangeHtml(mc ? mc.change24h : null) + '</div>' +
      '<div class="market-card"><p class="market-label">CMC20</p>' +
        '<p class="market-value">' + esc(cmc ? '$' + cmc.value.toFixed(1) : '—') + '</p>' +
        marketChangeHtml(cmc ? cmc.change24h : null) + '</div>' +
      '<div class="market-card"><p class="market-label">Liquidations</p>' +
        '<p class="market-value">' + esc(fmtCompactUsd(liq ? liq.value : null)) + '</p>' +
        liqSub + '</div>' +
      '<div class="market-card"><p class="market-label">Fear &amp; Greed</p>' +
        (fg ? fearGreedGaugeSvg(fg.value) +
          '<p class="market-fg-value">' + esc(String(Math.round(fg.value))) + '</p>' +
          '<p class="market-fg-label">' + esc(fearGreedLabelId(fg.label, fg.value)) + '</p>'
          : '<p class="market-value">—</p><p class="market-change flat">sentimen</p>') +
      '</div>' +
    '</section>';
  }

  function currencyToggleHtml() {
    return '<section class="currency-toggle" aria-label="Pilihan mata uang harga">' +
      '<p class="currency-label" id="currency-label">Mata uang</p>' +
      '<div class="toggle-group" role="group" aria-labelledby="currency-label">' +
        '<button type="button" class="toggle-btn' + (state.currency === 'usd' ? ' active' : '') + '" aria-pressed="' + (state.currency === 'usd') + '" aria-label="Tampilkan harga dalam USD (dolar)" data-action="toggle-currency" data-value="usd">' + usaFlagHtml('usa-flag-toggle') + '<span>$ USD</span></button>' +
        '<button type="button" class="toggle-btn' + (state.currency === 'idr' ? ' active' : '') + '" aria-pressed="' + (state.currency === 'idr') + '" aria-label="Tampilkan harga dalam Rupiah (IDR)" data-action="toggle-currency" data-value="idr">' + indonesiaFlagHtml('indonesia-flag-toggle') + '<span>Rp Rupiah</span></button>' +
      '</div>' +
      '<div class="currency-foot">' +
        '<p>' + (state.fetchedAt ? 'Diperbarui ' + esc(fmtTime(state.fetchedAt)) : 'Mengambil harga…') + '</p>' +
        '<button type="button" class="refresh-btn" data-action="refresh"' + (state.refreshing ? ' disabled' : '') + '>' + (state.refreshing ? 'Memperbarui…' : '↻ Perbarui') + '</button>' +
      '</div>' +
    '</section>';
  }

  function heroHtml() {
    var btc = assetById('bitcoin');
    var price = state.loading && !btc ? '…' : (btc ? fmtPrice(btc, state.currency) : '—');
    var priceCls = state.currency === 'idr' ? 'idr' : 'usd';
    return '<section class="hero" aria-label="Harga Bitcoin">' +
      '<div class="hero-top">' +
        '<div style="min-width:0">' +
          '<p class="hero-eyebrow">Pasar hari ini</p>' +
          '<p class="hero-label">' + assetIconHtml('bitcoin', 'Bitcoin', 'BTC', 36) + 'Bitcoin · BTC</p>' +
          '<p class="hero-price ' + priceCls + '">' + esc(price) + '</p>' +
          '<div class="hero-pill-row">' + changePillHtml(btc ? btc.change24h : null) +
            '<span class="hint">24 jam terakhir</span></div>' +
        '</div>' +
        '<div class="currency-box">' +
          '<p class="currency-label" id="currency-label">Mata uang</p>' +
          '<div class="toggle-group" role="group" aria-labelledby="currency-label">' +
            '<button type="button" class="toggle-btn' + (state.currency === 'usd' ? ' active' : '') + '" aria-pressed="' + (state.currency === 'usd') + '" aria-label="Tampilkan harga dalam USD (dolar)" data-action="toggle-currency" data-value="usd">' + usaFlagHtml('usa-flag-toggle') + '<span>$ USD</span></button>' +
            '<button type="button" class="toggle-btn' + (state.currency === 'idr' ? ' active' : '') + '" aria-pressed="' + (state.currency === 'idr') + '" aria-label="Tampilkan harga dalam Rupiah (IDR)" data-action="toggle-currency" data-value="idr">' + indonesiaFlagHtml('indonesia-flag-toggle') + '<span>Rp Rupiah</span></button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="hero-spark">' + sparklineSvg(btc ? btc.sparkline : [], (btc ? (btc.change24h || 0) : 0) >= 0, 72, 2.5) + '</div>' +
      '<div class="hero-foot">' +
        '<p>' + (state.fetchedAt ? 'Diperbarui ' + esc(fmtTime(state.fetchedAt)) : 'Mengambil harga…') + '</p>' +
        '<button type="button" class="refresh-btn" data-action="refresh"' + (state.refreshing ? ' disabled' : '') + '>' + (state.refreshing ? 'Memperbarui…' : '↻ Perbarui') + '</button>' +
      '</div>' +
    '</section>';
  }

  function triggeredBannerHtml() {
    var triggered = state.alarms.filter(function (a) { return a.status === 'triggered'; });
    if (triggered.length === 0) return '';
    var items = triggered.map(function (a) {
      return '<li>' + assetIconHtml(a.assetId, a.symbol, a.symbol, 24) +
        '<span>' + esc(a.symbol) + ' ' + (a.condition === 'above' ? 'naik menyentuh' : 'turun menyentuh') + ' ' +
        esc(alarmMoney(a.assetId, a.targetUsd)) +
        (a.triggeredPrice !== null && a.triggeredPrice !== undefined ? ' (harga saat kena ' + esc(alarmMoney(a.assetId, a.triggeredPrice)) + ')' : '') +
        (a.note ? ' — ' + esc(a.note) : '') + '</span></li>';
    }).join('');
    return '<section class="banner-amber" aria-label="Alarm yang kena">' +
      '<p class="banner-title">🔔 Alarm kena!</p><ul>' + items + '</ul></section>';
  }

  function fxCardHtml() {
    var fx = fxAsset();
    if (!fx) return '';
    var rate = fxRate();
    var points = fx.sparkline || [];
    var dates = fx.sparklineDates || [];
    var chart = points.map(function (r, i) { return { date: dates[i] || '', rate: r }; })
      .filter(function (p) { return p.date !== ''; });
    var first = points.length ? points[0] : undefined;
    var last = points.length ? points[points.length - 1] : undefined;
    var periodChange = (first !== undefined && last !== undefined && points.length >= 2)
      ? ((last - first) / first) * 100 : null;
    var fxMin = points.length ? Math.min.apply(null, points) : null;
    var fxMax = points.length ? Math.max.apply(null, points) : null;
    var fxUp = (periodChange !== null ? periodChange : (fx.change24h || 0)) >= 0;

    var html = '<section class="fx-card" aria-label="Kurs dolar ke rupiah">' +
      '<div class="fx-head">' + assetIconHtml('usdidr', 'Dolar ke Rupiah', 'USD/IDR', 44) +
        '<div class="fx-title-wrap"><h2>Kurs Dolar ke Rupiah</h2>' +
        '<p class="fx-sub">USD/IDR · $1 berapa Rupiah</p></div>' +
        '<span class="fx-pill ' + changeClass(fx.change24h) + '"><span aria-hidden="true">' + changeArrow(fx.change24h) + '</span>' + fmtPct(fx.change24h) + '</span>' +
      '</div>';
    if (rate === null) {
      html += '<p class="fx-note">Kurs dolar–rupiah belum bisa diambil. Ketuk tombol Perbarui di atas ya bon.</p>';
    } else {
      html += '<p class="fx-big">$1 = ' + esc(fmtIdr(rate)) + '</p>' +
        '<p class="fx-sub2">$10 = ' + esc(fmtIdr(rate * 10)) + ' · $100 = ' + esc(fmtIdr(rate * 100)) + '</p>';
      if (chart.length >= 2) {
        html += '<div class="fx-chart" role="img" aria-label="Chart kurs dolar ke rupiah dari ' +
          esc(fmtChartDate(chart[0].date, true)) + ' sampai ' + esc(fmtChartDate(chart[chart.length - 1].date, true)) +
          ', terendah ' + esc(fmtIdr(fxMin)) + ', tertinggi ' + esc(fmtIdr(fxMax)) +
          ', berubah ' + esc(fmtPct(periodChange)) + ' selama periode chart.">' + fxChartSvg(chart) + '</div>' +
          '<p class="fx-caption">Chart ' + esc(fmtChartDate(chart[0].date)) + ' – ' + esc(fmtChartDate(chart[chart.length - 1].date)) +
          ' · terendah ' + esc(fmtIdr(fxMin)) + ' · tertinggi ' + esc(fmtIdr(fxMax)) + '</p>';
      } else if (points.length >= 2) {
        html += '<div style="margin-top:12px">' + sparklineSvg(points, fxUp, 88, 2.5) + '</div>';
      } else {
        html += '<p class="fx-note">Grafik kursnya belum tersedia, angkanya di atas tetap kurs terakhir ya.</p>';
      }
      var stats = [
        ['Hari terakhir', fx.change24h],
        ['7 hari', fx.change7d],
        ['Selama chart', periodChange],
      ];
      html += '<dl class="stats-grid">' + stats.map(function (s) {
        return '<div><dt>' + s[0] + '</dt><dd class="' + changeClass(s[1]) + '">' + fmtPct(s[1]) + '</dd></div>';
      }).join('') + '</dl>' +
      '<div class="fx-foot"><p>Data per ' + esc(fmtTime(fx.asOf)) + '</p></div>';
    }
    return html + '</section>';
  }

  function assetRowHtml(asset, index) {
    var expanded = state.expandedId === asset.id;
    var up = (asset.change24h || 0) >= 0;
    var html = '<li class="asset-item">' +
      '<button type="button" class="asset-btn" aria-expanded="' + expanded + '" aria-label="' +
        esc(asset.name) + ' ' + esc(asset.symbol) + ', harga ' + esc(fmtPrice(asset, state.currency)) +
        ', perubahan 24 jam ' + esc(fmtPct(asset.change24h)) + '. Ketuk untuk detail."' +
        ' data-action="toggle-expand" data-id="' + esc(asset.id) + '">' +
        '<span class="asset-num">' + String(index + 1).padStart(2, '0') + '</span>' +
        assetIconHtml(asset.id, asset.name, asset.symbol, 44) +
        '<span class="asset-name-wrap"><span class="asset-name">' + esc(asset.name) + '</span>' +
        '<span class="asset-sub">' + esc(asset.symbol) + ' · ' + (asset.kind === 'metal' ? 'per troy ons · % 24 jam' : '% 24 jam · grafik 7 hari') + '</span></span>' +
        '<span class="row-spark">' + sparklineSvg(asset.sparkline, up, 32) + '</span>' +
        '<span class="asset-price-wrap"><span class="asset-price">' + esc(fmtPrice(asset, state.currency)) + '</span>' +
        '<span class="asset-change ' + changeClass(asset.change24h) + '">' +
          (asset.change24h === null ? '—' : (up ? '▲ ' : '▼ ') + fmtPct(asset.change24h)) +
        '</span></span>' +
      '</button>';
    if (expanded) {
      var cells = [
        ['1 jam', asset.change1h],
        ['24 jam', asset.change24h],
        ['7 hari', asset.change7d],
      ].filter(function (c) { return c[1] !== null && c[1] !== undefined; });
      var priceCls = state.currency === 'idr' ? 'idr' : 'usd';
      html += '<div class="asset-detail">' +
        '<p class="detail-price ' + priceCls + '">' + esc(fmtPrice(asset, state.currency)) + '</p>' +
        '<div class="detail-pill-row">' + changePillHtml(asset.change24h) +
          '<span class="hint">24 jam terakhir' + (asset.kind === 'metal' ? ' · per troy ons' : '') + '</span></div>' +
        (asset.sparkline && asset.sparkline.length >= 2
          ? '<div class="detail-chart">' + sparklineSvg(asset.sparkline, up, 88, 2.5) + '</div>' +
            '<p class="detail-chart-caption">Grafik 7 hari</p>'
          : '<p class="detail-note">Grafiknya belum tersedia, harga di atas tetap harga terakhir ya.</p>') +
        (cells.length
          ? '<dl class="stats-grid">' + cells.map(function (c) {
              return '<div><dt>' + c[0] + '</dt><dd class="' + changeClass(c[1]) + '">' + fmtPct(c[1]) + '</dd></div>';
            }).join('') + '</dl>'
          : '<p class="detail-note">Statistik perubahan belum tersedia.</p>') +
        (asset.high24h !== null && asset.low24h !== null
          ? '<p class="detail-highlow">Tertinggi 24 jam: <strong>' + esc(money(asset.high24h)) + '</strong> · Terendah: <strong>' + esc(money(asset.low24h)) + '</strong></p>'
          : '') +
        '<p class="detail-asof">Data per ' + esc(fmtTime(asset.asOf)) + (asset.kind === 'metal' ? ' · harga spot per troy ons' : '') + '</p>' +
      '</div>';
    }
    return html + '</li>';
  }

  function nextStepLevels(assetId, stepStored, price) {
    if (!stepStored || price === null || price === undefined) return null;
    return {
      up: (Math.floor(price / stepStored + 1e-9) + 1) * stepStored,
      down: (Math.ceil(price / stepStored - 1e-9) - 1) * stepStored,
    };
  }

  /** Kartu preset notif harga BTC gaya bursa + saklar. Alarm manual dihapus (koreksi final bobon). */
  function btcPresetCardHtml() {
    var preset = btcAutoPreset(state.alarms);
    if (!preset) return '';
    var on = preset.status === 'active';
    var asset = assetById('bitcoin');
    var price = asset && asset.priceUsd !== null ? asset.priceUsd : preset.lastPrice;
    var levels = on ? nextStepLevels('bitcoin', 1000, price) : null;
    var status = on
      ? 'Aktif otomatis' + (levels ? ' · ambang berikutnya naik di atas ' + alarmMoney('bitcoin', levels.up) +
          ' · turun di bawah ' + alarmMoney('bitcoin', levels.down) : ' · menunggu harga pertama') +
        (preset.lastStepAt ? ' · terakhir kena ' + alarmMoney('bitcoin', preset.lastStepLevel) + ' ' + fmtTime(preset.lastStepAt) : '')
      : 'Nonaktif — ketuk saklar untuk menghidupkan lagi';
    return '<div class="preset-card' + (on ? ' on' : '') + '">' +
      '<div class="alarm-item-top">' + assetIconHtml('bitcoin', 'Bitcoin', 'BTC', 44) +
      '<div class="alarm-item-main">' +
        '<p class="alarm-item-title">Notif harga BTC</p>' +
        '<p class="alarm-item-status">' + esc(status) + '</p>' +
        '<p class="preset-note">Harga BTC sekarang: <strong>' + esc(price !== null && price !== undefined ? alarmMoney('bitcoin', price) : '—') + '</strong>. ' +
        'Turun di bawah / naik di atas angka bulat $1.000 terdekat langsung notifikasi harga aslinya. Tanpa isi form.</p>' +
      '</div>' +
      '<button type="button" class="preset-switch' + (on ? ' on' : '') + '" role="switch" aria-checked="' + on + '"' +
        ' aria-label="Notif harga BTC" data-action="toggle-btc-preset"><span></span></button>' +
      '</div></div>';
  }

  /* ================= Alat (kalkulator, tanpa update konten) ================= */

  function calcField(label, id, value, placeholder, labelHtml) {
    return '<label class="calc-field"><span class="calc-label">' + (labelHtml || esc(label)) + '</span>' +
      '<input type="text" inputmode="decimal" autocomplete="off" id="' + id + '"' +
      ' data-calc="' + id + '" value="' + esc(value) + '" placeholder="' + esc(placeholder || '') + '"></label>';
  }

  function calcResults() {
    var rate = usdIdrRate();
    var noLive = 'Harga live belum tersedia — ketuk Perbarui di tab Harga ya bon.';
    var out = {};

    var usdAmt = parseCalcNumber(state.calcUsd);
    var idrFromUsd = usdAmt === null ? null : convertUsdIdr(usdAmt, 'usd', rate);
    out.fx = rate === null ? noLive
      : (usdAmt === null ? 'Isi jumlahnya dulu ya bon.'
        : '$' + usdFmt(usdAmt % 1 ? 2 : 0).format(usdAmt) + ' = ' + fmtIdr(idrFromUsd) +
          '  ·  kurs $1 = ' + fmtIdr(rate));

    var grams = parseCalcNumber(state.calcGrams);
    [['gold', 'Emas XAU'], ['silver', 'Perak XAG']].forEach(function (pair) {
      var asset = assetById(pair[0]);
      var per = asset ? metalPerGram(asset.priceUsd, rate) : null;
      if (!per || grams === null) {
        out[pair[0]] = !per ? noLive : 'Isi jumlah gramnya dulu ya bon.';
      } else {
        out[pair[0]] = pair[1] + ' per gram: ' + fmtUsd(per.usd) +
          (per.idr !== null ? ' · ' + fmtIdr(per.idr) : ' · Rupiah menunggu kurs') +
          (grams !== 1 ? ' — ' + String(state.calcGrams) + ' gram = ' + fmtUsd(per.usd * grams) +
            (per.idr !== null ? ' · ' + fmtIdr(per.idr * grams) : '') : '');
      }
    });

    var calcAsset = assetById(state.calcAsset);
    var amount = parseCalcNumber(state.calcAssetAmount);
    var val = calcAsset ? assetValue(amount, calcAsset.priceUsd, rate) : null;
    out.asset = !calcAsset || calcAsset.priceUsd === null ? noLive
      : (amount === null ? 'Isi jumlahnya dulu ya bon.'
        : String(state.calcAssetAmount) + ' ' + calcAsset.symbol + ' = ' + fmtUsd(val.usd) +
          (val.idr !== null ? ' · ' + fmtIdr(val.idr) : ' · Rupiah menunggu kurs') +
          '  (harga ' + fmtUsd(calcAsset.priceUsd) + (calcAsset.kind === 'metal' ? '/troy ons' : '') + ')');

    var buy = parseCalcNumber(state.calcBuy);
    var sell = parseCalcNumber(state.calcSell);
    var btc = assetById('bitcoin');
    var sellUsed = sell !== null ? sell : (btc ? btc.priceUsd : null);
    var qty = parseCalcNumber(state.calcQty);
    var pl = (buy === null || sellUsed === null || qty === null)
      ? null : profitLoss(buy, sellUsed, qty);
    if (!pl) {
      out.pl = sellUsed === null && sell === null ? noLive : 'Isi harga beli, harga jual, dan jumlahnya dulu ya bon.';
      out.plClass = 'flat';
    } else {
      var idrTotal = convertUsdIdr(Math.abs(pl.total), 'usd', rate);
      out.pl = (pl.total >= 0 ? 'Untung ' : 'Rugi ') + fmtUsd(Math.abs(pl.total)) +
        (idrTotal !== null ? ' · ' + fmtIdr(idrTotal) : '') +
        ' (' + fmtPct(pl.pct) + ')' +
        (sell === null ? ' — harga jual memakai BTC sekarang ' + fmtUsd(sellUsed) : '');
      out.plClass = pl.total >= 0 ? 'up' : 'down';
    }
    return out;
  }

  function updateCalcResults() {
    var r = calcResults();
    var set = function (id, text, cls) {
      var el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      if (cls) el.className = 'calc-result ' + cls;
    };
    set('calc-fx-result', r.fx);
    set('calc-gold-result', r.gold);
    set('calc-silver-result', r.silver);
    set('calc-asset-result', r.asset);
    set('calc-pl-result', r.pl, r.plClass);
  }

  function alatHtml() {
    var r = calcResults();
    var rate = usdIdrRate();
    var idrValue = state.calcIdr;
    if (idrValue === '' && rate !== null) {
      var usdAmt = parseCalcNumber(state.calcUsd);
      var conv = usdAmt === null ? null : convertUsdIdr(usdAmt, 'usd', rate);
      if (conv !== null) idrValue = String(Math.round(conv));
    }
    var assetOptions = ASSETS.filter(function (a) { return a.kind !== 'fx'; })
      .map(function (a) {
        return '<option value="' + a.id + '"' + (a.id === state.calcAsset ? ' selected' : '') + '>' +
          esc(a.name) + ' (' + esc(a.symbol) + ')</option>';
      }).join('');
    return '<div class="section-head"><h2 class="section-title">Alat hitung</h2><span class="category-pill">Kalkulator</span></div>' +
      '<p class="learn-intro">Hitungan cepat memakai harga live yang sama dengan tab Harga. ' +
      'Angka boleh ditulis ala Indonesia, contoh 1.500.000 atau 0,01.</p>' +

      '<section class="calc-card" aria-label="Konversi dolar rupiah">' +
        '<h3 class="calc-fx-title">' + usaFlagHtml('usa-flag-calc') + '<span>Dolar</span><span aria-hidden="true">↔</span>' + indonesiaFlagHtml('indonesia-flag-calc') + '<span>Rupiah</span></h3>' +
        '<div class="calc-grid">' +
          calcField('USD ($)', 'calcUsd', state.calcUsd, '100', usaFlagHtml('usa-flag-label') + '<span>USD ($)</span>') +
          calcField('Rupiah (Rp)', 'calcIdr', idrValue, '1.500.000', indonesiaFlagHtml('indonesia-flag-label') + '<span>Rupiah (Rp)</span>') +
        '</div><p class="calc-result" id="calc-fx-result">' + esc(r.fx) + '</p></section>' +

      '<section class="calc-card" aria-label="Emas dan perak per gram">' +
        '<h3>Emas &amp; perak per gram</h3>' +
        '<div class="calc-grid">' + calcField('Jumlah (gram)', 'calcGrams', state.calcGrams, '1') + '</div>' +
        '<p class="calc-result" id="calc-gold-result">' + esc(r.gold) + '</p>' +
        '<p class="calc-result" id="calc-silver-result">' + esc(r.silver) + '</p>' +
        '<p class="calc-note">Dari harga spot per troy ons (31,1034768 gram) + kurs live.</p></section>' +

      '<section class="calc-card" aria-label="Konversi jumlah aset">' +
        '<h3>Jumlah aset jadi uang</h3>' +
        '<div class="calc-grid">' +
          '<label class="calc-field"><span>Aset</span><select id="calcAsset" data-calc="calcAsset">' + assetOptions + '</select></label>' +
          calcField('Jumlah', 'calcAssetAmount', state.calcAssetAmount, '0,01') +
        '</div><p class="calc-result" id="calc-asset-result">' + esc(r.asset) + '</p></section>' +

      '<section class="calc-card" aria-label="Hitung untung rugi">' +
        '<h3>Untung / rugi sederhana</h3>' +
        '<div class="calc-grid">' +
          calcField('Harga beli (USD)', 'calcBuy', state.calcBuy, '47.000') +
          calcField('Harga sekarang/jual (USD)', 'calcSell', state.calcSell, 'kosong = BTC sekarang') +
          calcField('Jumlah', 'calcQty', state.calcQty, '1') +
        '</div><p class="calc-result ' + r.plClass + '" id="calc-pl-result">' + esc(r.pl) + '</p>' +
        '<p class="calc-note">Belum termasuk fee/slippage ya bon.</p></section>';
  }

  /* ================= Belajar (Academy Plenger, offline) ================= */
  var LEARN_CLASSES = [
    { id:'crypto', level:'LV. 01 — FONDASI', title:'Crypto & Blockchain',
      short:'Dari “apa itu Bitcoin?” sampai bisa baca proyek dan jaga wallet sendiri.',
      tags:['Wallet','Spot','DYOR'],
      desc:'Kelas paling rame di Academy Plenger. Kamu akan paham cara kerja uang digital dari akarnya — bukan sekadar ikut-ikutan beli koin yang lagi viral.',
      points:['Bikin & amankan wallet (seed phrase = nyawa, jangan pernah dibagikan)','Bedakan Bitcoin, altcoin, stablecoin, dan memecoin','Baca whitepaper & cek proyek: DYOR sebelum beli apa pun','Spot trading dasar: limit order, candlestick, dan kapan TIDAK beli','Kenali scam: rug pull, phishing, dan airdrop palsu','Praktik garap testnet & free mint dengan wallet khusus'],
      link:'https://pintu.co.id/academy', linkLabel:'Materi belajar — Pintu Academy' },
    { id:'forex', level:'LV. 02 — TEKNIKAL', title:'Forex & Gold (XAUUSD)',
      short:'Baca candle, support–resistance, dan disiplin stop loss. Satu posisi, rencana jelas.',
      tags:['XAUUSD','H1','Stop Loss'],
      desc:'Fokus kami di gold (XAUUSD) timeframe H1. Pelajarannya keras soal disiplin: lot kecil, stop loss wajib, satu posisi saja dalam satu waktu.',
      points:['Candlestick & pola pin bar, engulfing, dan rejection','Support, resistance, dan area supply–demand','Aturan emas: SL wajib, lot kecil, satu posisi saja','Jurnal setiap entry: alasan masuk, hasil, dan pelajaran','Hindari revenge trading & overtrade saat emosi','Bedah setup bareng di grup sebelum eksekusi'],
      link:'https://blog.hsb.co.id/forex/rangkuman-cara-trading-dengan-support-dan-resistance/', linkLabel:'Materi belajar — HSB Investasi' },
    { id:'saham', level:'LV. 03 — FONDASI', title:'Saham',
      short:'Fondasi pasar modal: baca laporan sederhana, bedakan investasi vs spekulasi.',
      tags:['Fundamental','Dividen','Jangka Panjang'],
      desc:'Fondasi pasar modal buat yang mau jalur lebih tenang dan jangka panjang. Bukan buat kaya mendadak — buat paham apa yang kamu pegang.',
      points:['Cara kerja bursa & membaca kode saham','Fundamental sederhana: laba, utang, dan dividen','Bedakan investasi, swing, dan spekulasi murni','Bangun watchlist & evaluasi berkala','Psikologi pasar: kenapa harga naik-turun karena berita','Strategi nabung saham bertahap sesuai kemampuan'],
      link:'https://academy-plenger.github.io/', linkLabel:'Academy Plenger versi web' },
    { id:'airdrop', level:'LV. 04 — GARAPAN', title:'Airdrop Hunter',
      short:'Garap airdrop & free mint dengan aman: verifikasi dulu, jangan asal tanda tangan.',
      tags:['Testnet','Free Mint','Anti-Scam'],
      desc:'Berburu airdrop dan free mint itu seru — tapi juga ladang scam. Di kelas ini, verifikasi selalu jalan sebelum garap.',
      points:['Cara kerja airdrop, testnet, dan program poin','Verifikasi proyek: situs resmi, komunitas, dan kontrak on-chain','Pakai wallet khusus garapan — jangan wallet utama','Jangan pernah tanda tangan / approve yang tidak dipahami','Catat semua garapan: deadline, syarat, dan status klaim','Bedakan garapan gratis vs yang diam-diam berbayar'],
      link:'https://academy-plenger.github.io/', linkLabel:'Academy Plenger versi web' }
  ];
  var LEARN_ARCS = [
    ['01','Arc Fondasi','Istilah dasar, cara kerja pasar, bikin akun & wallet dengan aman. Target: nggak bingung lagi lihat chart.','https://pintu.co.id/academy','Materi belajar — Pintu Academy'],
    ['02','Arc Teknikal','Candlestick, trend, support–resistance, indikator sederhana. Latihan tiap hari dan bedah chart bareng.','https://blog.hsb.co.id/forex/rangkuman-cara-trading-dengan-support-dan-resistance/','Materi belajar — HSB Investasi'],
    ['03','Arc Disiplin','Manajemen risiko, jurnal trading, stop loss wajib, lot kecil. Arc paling penting — di sini kebanyakan orang gugur.','https://blog.hsb.co.id/pengetahuan-keuangan/pengertian-manajemen-risiko/','Materi belajar — HSB Investasi'],
    ['04','Arc Mandiri','Bikin rencana sendiri, evaluasi sendiri, bantu member baru. Kamu bukan murid lagi — kamu senpai.','https://academy-plenger.github.io/','Academy Plenger versi web']
  ];
  var LEARN_RANKS = [
    ['','Rank 1','Newbie Plenger','Baru masuk grup dan mulai Arc Fondasi. Misinya: paham istilah dasar, punya wallet yang aman, dan berani bertanya. Belum perlu modal sama sekali.'],
    ['','Rank 2','Trader Magang','Sudah bisa baca candle dan trend sendiri. Misinya: latihan konsisten di simulasi, mulai jurnal trading, dan ikut bedah chart mingguan.'],
    ['','Rank 3','Analyst Plenger','Analisa mulai rapi dan punya rencana sebelum entry: area, SL, TP, dan alasan. Misinya: disiplin risiko dan evaluasi jurnal tiap minggu.'],
    ['','Rank 4','Plenger Master','Mandiri, tenang, dan jadi tempat bertanya member baru. Bukan soal paling profit — soal paling disiplin dan paling bisa jaga diri dari scam & FOMO.']
  ];
  var LEARN_FAQ = [
    ['Saya benar-benar pemula, boleh gabung?','Boleh banget — justru Academy Plenger dibuat untuk pemula. Mulai dari Arc Fondasi, semua istilah dijelaskan pakai bahasa sehari-hari, tanpa jargon yang bikin pusing.'],
    ['Apakah ada jaminan profit?','Tidak ada, dan hati-hati sama siapa pun yang menjanjikan itu. Di sini kami belajar membaca pasar dan mengelola risiko. Profit atau rugi tetap tanggung jawab masing-masing.'],
    ['Belajarnya di mana?','Di grup WhatsApp Academy Plenger: materi dibagikan di grup, chart dibedah bareng, dan garapan airdrop dibahas bersama sebelum dieksekusi.'],
    ['Harus punya modal besar?','Tidak. Tahap awal fokusnya belajar dan latihan membaca chart — tanpa modal pun bisa ikut. Kalau nanti praktik, mulai dari nominal paling kecil yang rela hilang, dan jangan pernah pakai uang kebutuhan.'],
    ['Airdrop itu aman?','Tidak selalu. Banyak airdrop palsu yang tujuannya menguras wallet. Di kelas Airdrop Hunter kami belajar cara verifikasi proyek dulu sebelum garap apa pun.']
  ];

  function learnHtml() {
    var active = LEARN_CLASSES.find(function (c) { return c.id === state.learnClass; }) || LEARN_CLASSES[0];
    var arc = LEARN_ARCS[state.learnArc] || LEARN_ARCS[0];
    var html = '<section class="learn-hero" aria-label="Academy Plenger">' +
      '<p class="hero-eyebrow">Academy Plenger</p>' +
      '<h2>Naik level jadi trader,<br>pelan-pelan tapi paham.</h2>' +
      '<p>Belajar crypto, forex, saham &amp; airdrop dari nol sampai paham — bareng komunitas kecil yang serius. Materi dibedah pelan-pelan, chart dibaca bareng, risiko selalu nomor satu.</p>' +
      '<div class="learn-pills"><span>4 jalur belajar</span><span>Pemula friendly</span><span>Anti-scam dulu</span></div></section>';
    html += '<div class="section-head"><h2 class="section-title">Empat kelas</h2><span class="category-pill">Paham dulu</span></div>' +
      '<p class="learn-intro">Ketuk kartu buat lihat kurikulumnya. Semua kelas mulai dari dasar banget — belum pernah trading pun aman.</p>' +
      '<div class="learn-grid">' + LEARN_CLASSES.map(function (c) {
        return '<button type="button" class="learn-card' + (c.id === active.id ? ' active' : '') + '" data-action="learn-class" data-id="' + c.id + '" aria-pressed="' + (c.id === active.id) + '">' +
          '<small class="learn-level">' + esc(c.level) + '</small>' +
          '<strong>' + esc(c.title) + '</strong><span>' + esc(c.short) + '</span>' +
          '<span class="learn-tags">' + c.tags.map(function (t) { return '<i>' + esc(t) + '</i>'; }).join('') + '</span></button>';
      }).join('') + '</div>';
    html += '<section class="learn-detail" aria-label="Detail kelas ' + esc(active.title) + '">' +
      '<p class="learn-kicker">' + esc(active.level) + '</p><h3 class="learn-detail-title">' + esc(active.title) + '</h3>' +
      '<p>' + esc(active.desc) + '</p><ul>' + active.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' +
      '<a class="learn-link" href="' + esc(active.link) + '" target="_blank" rel="noopener noreferrer">' + esc(active.linkLabel) + ' ↗</a></section>';
    html += '<div class="section-head"><h2 class="section-title">Roadmap arc</h2><span class="category-pill">4 arc</span></div>' +
      '<p class="learn-intro">Empat arc. Nggak loncat-loncat. Selesaikan satu arc, baru buka arc berikutnya.</p>' +
      '<div class="arc-list">' + LEARN_ARCS.map(function (a, i) {
        return '<button type="button" class="arc-card' + (i === state.learnArc ? ' active' : '') + '" data-action="learn-arc" data-id="' + i + '" aria-pressed="' + (i === state.learnArc) + '">' +
          '<span>' + a[0] + '</span><strong>' + esc(a[1]) + '</strong></button>';
      }).join('') + '</div>' +
      '<section class="learn-detail arc-detail"><p class="learn-kicker">Arc ' + arc[0] + '</p><h3>' + esc(arc[1]) + '</h3><p>' + esc(arc[2]) + '</p>' +
      '<a class="learn-link" href="' + esc(arc[3]) + '" target="_blank" rel="noopener noreferrer">' + esc(arc[4]) + ' ↗</a></section>';
    html += '<div class="section-head"><h2 class="section-title">Sistem rank</h2><span class="category-pill">XP &amp; misi</span></div>' +
      '<p class="learn-intro">Belajar di sini kayak naik level di anime: ada XP, ada rank, ada misi.</p>' +
      '<div class="rank-list">' + LEARN_RANKS.map(function (r) {
        return '<article class="rank-card"><img class="rank-logo" src="assets/logo-ap-original.jpg" alt="Logo Academy Plenger" width="44" height="44"><div><small>' + esc(r[1]) + '</small><h3>' + esc(r[2]) + '</h3><p>' + esc(r[3]) + '</p></div></article>';
      }).join('') + '</div>';
    html += '<div class="section-head"><h2 class="section-title">Kecil, rapat, nggak jualan mimpi</h2></div>' +
      '<div class="learn-values">' +
      '<article><h3>Anti-Scam Dulu</h3><p>Setiap proyek dan airdrop kami verifikasi bareng dulu: cek kontrak, cek komunitas, cek risikonya. Yang mencurigakan? Skip, titik.</p></article>' +
      '<article><h3>Jurnal &amp; Evaluasi</h3><p>Semua entry dicatat dan dievaluasi. Salah itu wajar — yang nggak wajar itu nggak belajar dari kesalahannya.</p></article>' +
      '<article><h3>Komunitas Kecil</h3><p>Grupnya rapat dan saling kenal. Tanya apa pun nggak bakal diketawain — semua orang pernah jadi pemula di sini.</p></article></div>';
    html += '<p class="learn-risk">Ingat selalu: trading crypto, forex, dan saham itu berisiko tinggi — harga bisa turun drastis dan uang bisa hilang. Academy Plenger adalah komunitas belajar, bukan penasihat keuangan dan tidak pernah menjanjikan profit. Jangan pernah pakai uang kebutuhan hidup, jangan FOMO, dan selalu riset sendiri (DYOR).</p>';
    html += '<div class="section-head"><h2 class="section-title">Sering ditanyakan</h2></div><div class="faq-list">' +
      LEARN_FAQ.map(function (f) { return '<details><summary>' + esc(f[0]) + '</summary><p>' + esc(f[1]) + '</p></details>'; }).join('') + '</div>';
    html += '<section class="learn-cta"><h3>Siap mulai Arc pertamamu?</h3><p>Masuk grup WhatsApp Academy Plenger, kenalan dulu, lalu mulai dari Arc Fondasi. Gratis, santai, dan nggak ada paksaan garap apa pun.</p>' +
      '<a class="btn-primary learn-cta-btn" href="https://chat.whatsapp.com/FY3KjvZ12ki741aLBceRw2" target="_blank" rel="noopener noreferrer">Gabung Grup WhatsApp</a>' +
      '<a class="learn-link" href="https://academy-plenger.github.io/" target="_blank" rel="noopener noreferrer">Buka Academy Plenger versi web ↗</a></section>';
    return html;
  }

  /* ================= Chat with AI (proxy Cloudflare) =================
     Perintah bobon 14 Des 2026: tanpa kolom key di aplikasi.
     Chat langsung POST ke proxy Cloudflare Worker milik bobon
     (plenger-chat); key OpenRouter tersimpan sebagai secret di
     Cloudflare, TIDAK di APK/repo. */
  var CHAT_PROXY_URL = 'https://plenger-chat.bangbobon84.workers.dev';
  var CHAT_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
  /* Bot dibatasi seputar APK Academy Plenger saja (perintah bobon
     14 Des 2026: "botnya biar di seputar apk academy aja"). */
  var CHAT_SYSTEM = 'Kamu asisten ramah di aplikasi Plenger (Academy Plenger). ' +
    'Fokusmu HANYA seputar aplikasi Academy Plenger: fitur aplikasi (tab Harga, Belajar, AI, Alat), ' +
    'harga aset yang tampil di aplikasi, dan belajar crypto/trading dari materi Academy. ' +
    'Jawab dalam Bahasa Indonesia yang santai dan jelas, bersih seperti chat biasa. ' +
    'Kalau ditanya hal di luar itu (misalnya resep masakan, gosip, tugas sekolah, politik, atau topik umum lain), ' +
    'jangan dijawab isinya — tolak dengan sopan dan arahkan balik, contoh: ' +
    '"Maaf, aku khusus bantu seputar Academy Plenger saja. Tanya soal harga, fitur aplikasi, atau materi belajarnya yuk." ' +
    'Kalau ditanya soal investasi/crypto, beri info umum saja dan ingatkan ini bukan saran keuangan.';

  /* Harga live aplikasi disuntikkan ke konteks chat tiap kirim pesan
     (keluhan bobon 14 Des 2026: AI bilang tidak punya akses harga
     real-time). Angka diambil dari state.assets — sumber yang sama
     dengan tab Harga (CoinGecko, gold-api spot, kurs) — tidak dikarang. */
  function chatPriceContext() {
    var rows = (state.assets || []).filter(function (a) {
      return a && typeof a.priceUsd === 'number' && Number.isFinite(a.priceUsd);
    });
    if (!rows.length) return '';
    var when = state.fetchedAt
      ? new Date(state.fetchedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB'
      : 'baru saja';
    var lines = rows.map(function (a) {
      var label = a.id === 'gold' ? 'Emas XAUUSD' : a.id === 'silver' ? 'Perak XAGUSD'
        : a.id === 'usdidr' ? 'USD/IDR' : a.name + ' (' + a.symbol + ')';
      var price = a.id === 'usdidr'
        ? 'Rp' + Math.round(a.priceUsd).toLocaleString('id-ID')
        : '$' + a.priceUsd.toLocaleString('en-US', { maximumFractionDigits: a.priceUsd < 10 ? 4 : 2 });
      var chg = typeof a.change24h === 'number' && Number.isFinite(a.change24h)
        ? ', perubahan 24 jam ' + (a.change24h >= 0 ? '+' : '') + a.change24h.toFixed(2) + '%'
        : '';
      return '- ' + label + ': ' + price + chg;
    });
    return '\n\nDATA HARGA LIVE APLIKASI PLENGER (diambil ' + when + '):\n' +
      lines.join('\n') +
      '\nPakai angka di atas kalau ditanya harga sekarang atau analisa timeframe, ' +
      'dan sebutkan waktu datanya. Jangan bilang tidak punya akses harga real-time. ' +
      'Jangan mengarang harga di luar data ini; aset yang tidak ada di daftar, ' +
      'bilang datanya tidak tersedia di aplikasi.';
  }

  function sendChat(text) {
    var msg = (text || '').trim();
    if (!msg || state.chatLoading) return;
    state.chat.push({ role: 'user', content: msg });
    state.chatLoading = true; state.chatError = '';
    render();
    // Segarkan harga dulu kalau data sudah basi (>2 menit) supaya
    // konteks yang disuntikkan benar-benar harga terbaru.
    var stale = !state.fetchedAt ||
      (Date.now() - new Date(state.fetchedAt).getTime() > STALE_MS);
    var ready = stale ? refreshPrices().catch(function () {}) : Promise.resolve();
    ready.then(function () {
    var messages = [{ role: 'system', content: CHAT_SYSTEM + chatPriceContext() }]
      .concat(state.chat.slice(-12));
    var url = CHAT_PROXY_URL;
    var headers = { 'Content-Type': 'application/json' };
    fetch(url, {
      method: 'POST', headers: headers,
      body: JSON.stringify({ model: CHAT_MODEL, messages: messages })
    }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (j) {
      var reply = j && j.choices && j.choices[0] && j.choices[0].message
        ? j.choices[0].message.content : '';
      state.chat.push({ role: 'assistant', content: reply || '(jawaban kosong, coba lagi ya)' });
    }).catch(function () {
      state.chatError = 'Gagal menghubungi AI. Cek koneksi kamu, lalu coba lagi.';
    }).then(function () {
      state.chatLoading = false;
      if (state.tab === 'chat') render();
    });
    });
  }
  /* Render markdown jawaban AI jadi teks rapi seperti chat biasa
     (keluhan bobon 14 Des 2026: tanda ** dan ### tampil mentah).
     Teks di-escape dulu, baru tanda markdown diubah jadi format
     beneran — tidak ada tanda mentah yang terlihat pengguna. */
  function chatMdInline(s) {
    var t = esc(s);
    t = t.replace(/`([^`]+)`/g, '<code class="chat-md-code">$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    t = t.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1');
    t = t.replace(/\*\*/g, '').replace(/###+/g, '');
    return t;
  }
  function chatMdHtml(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var html = '', para = [], list = null, listTag = '';
    function flushPara() {
      if (para.length) {
        html += '<p class="chat-md-p">' + para.map(chatMdInline).join('<br>') + '</p>';
        para = [];
      }
    }
    function flushList() {
      if (list) {
        html += '<' + listTag + ' class="chat-md-list">' + list.map(function (li) {
          return '<li>' + chatMdInline(li) + '</li>';
        }).join('') + '</' + listTag + '>';
        list = null; listTag = '';
      }
    }
    function flushAll() { flushPara(); flushList(); }
    function isTableSep(line) {
      return /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.indexOf('-') >= 0;
    }
    function tableCells(line) {
      return line.trim().replace(/^\||\|$/g, '').split('|').map(function (c) {
        return c.trim();
      });
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var trimmed = line.trim();
      if (!trimmed) { flushAll(); continue; }
      // Tabel markdown -> tabel beneran, bisa digeser di HP
      if (trimmed.charAt(0) === '|' && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushAll();
        var head = tableCells(line);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim().charAt(0) === '|') {
          rows.push(tableCells(lines[i])); i++;
        }
        i--;
        html += '<div class="chat-md-table-wrap"><table class="chat-md-table"><thead><tr>' +
          head.map(function (c) { return '<th>' + chatMdInline(c) + '</th>'; }).join('') +
          '</tr></thead><tbody>' + rows.map(function (r) {
            return '<tr>' + r.map(function (c) {
              return '<td>' + chatMdInline(c) + '</td>';
            }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>';
        continue;
      }
      var heading = trimmed.match(/^#{1,6}\s+(.*)$/);
      if (heading) {
        flushAll();
        html += '<p class="chat-md-h">' + chatMdInline(heading[1]) + '</p>';
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushAll();
        html += '<hr class="chat-md-hr">';
        continue;
      }
      var ul = trimmed.match(/^[-*•]\s+(.*)$/);
      var ol = trimmed.match(/^\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        var tag = ul ? 'ul' : 'ol';
        if (!list || listTag !== tag) { flushList(); list = []; listTag = tag; }
        list.push((ul || ol)[1]);
        continue;
      }
      flushList();
      para.push(trimmed.replace(/^>\s?/, ''));
    }
    flushAll();
    return html || '<p class="chat-md-p"></p>';
  }

  function chatHtml() {
    var html = '<div class="section-head"><h2 class="section-title">Chat with AI</h2>' +
      '<span class="category-pill">Plenger AI</span></div>' +
      '<p class="calc-note">Tanya seputar Academy Plenger — harga, fitur aplikasi, ' +
      'dan materi belajar. Jawaban AI bisa keliru, bukan saran keuangan ya.</p>';
    if (state.chat.length === 0) {
      html += '<div class="chat-empty">Halo! Tanya seputar Academy Plenger — harga aset, ' +
        'fitur aplikasi, atau materi belajar crypto dan trading.</div>';
    }
    html += '<div class="chat-list" id="chatList">' + state.chat.map(function (m) {
      return '<div class="chat-bubble ' + (m.role === 'user' ? 'chat-me' : 'chat-ai') + '">' +
        (m.role === 'user' ? esc(m.content) : chatMdHtml(m.content)) + '</div>';
    }).join('') +
    (state.chatLoading ? '<div class="chat-bubble chat-ai chat-typing">Mengetik…</div>' : '') +
    '</div>';
    if (state.chatError) html += '<p class="notice-amber" role="alert">' + esc(state.chatError) + '</p>';
    html += '<div class="chat-input-row">' +
      '<input id="chatInput" type="text" placeholder="Tulis pesan…" autocomplete="off" ' +
      (state.chatLoading ? 'disabled' : '') + '>' +
      '<button type="button" class="btn-primary" data-action="chat-send"' +
      (state.chatLoading ? ' disabled' : '') + '>Kirim</button></div>';
    return html;
  }

  function render() {
    var app = document.getElementById('app');
    if (!app) return;
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-value') === state.tab;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    var footer = '<p class="footer">Harga kripto dari CoinGecko · emas &amp; perak harga spot XAU/XAG · ' +
      'kurs dolar–rupiah USD/IDR. Harga bisa berubah sewaktu-waktu, bukan saran keuangan ya bon.</p>';
    if (state.tab === 'belajar') {
      app.innerHTML = learnHtml() + footer;
      return;
    }
    if (state.tab === 'alat') {
      app.innerHTML = alatHtml() + footer;
      return;
    }
    if (state.tab === 'chat') {
      app.innerHTML = chatHtml();
      var list = document.getElementById('chatList');
      if (list) list.scrollTop = list.scrollHeight;
      return;
    }
    var crypto = state.assets.filter(function (a) { return a.kind === 'crypto'; });
    var metals = state.assets.filter(function (a) { return a.kind === 'metal'; });
    var html = marketCardsHtml() + currencyToggleHtml() + triggeredBannerHtml() + btcPresetCardHtml() + monitorChecklistHtml();
    if (state.refreshError) {
      html += '<p class="notice-amber" role="alert">' + esc(state.refreshError) + '</p>';
    }
    if (state.assets.length === 0) {
      if (state.loading) {
        html += '<p class="loading-text">Mengambil harga terbaru…</p>';
      } else {
        html += '<div class="error-block"><p>Harga belum bisa dimuat.</p>' +
          '<button type="button" class="btn-primary" style="margin-top:12px" data-action="refresh">Coba lagi</button></div>';
      }
    } else {
      html += fxCardHtml();
      html += '<div class="section-head"><h2 class="section-title">Kripto</h2><span class="category-pill">6 aset</span></div><ul class="asset-list">' +
        crypto.map(function (a, i) { return assetRowHtml(a, i); }).join('') + '</ul>';
      html += '<div class="section-head"><h2 class="section-title">Logam mulia</h2><span class="category-pill">Spot</span></div><ul class="asset-list">' +
        metals.map(function (a, i) { return assetRowHtml(a, crypto.length + i); }).join('') + '</ul>';
    }
    app.innerHTML = html + footer;
  }

  /* ================= Events (delegasi — tahan re-render) ================= */

  document.addEventListener('input', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-calc]') : null;
    if (!el) return;
    var key = el.getAttribute('data-calc');
    state[key] = el.value;
    var rate = usdIdrRate();
    if (key === 'calcUsd' && rate !== null) {
      var amt = parseCalcNumber(el.value);
      var conv = amt === null ? null : convertUsdIdr(amt, 'usd', rate);
      state.calcIdr = conv === null ? '' : String(Math.round(conv));
      var idrEl = document.getElementById('calcIdr');
      if (idrEl) idrEl.value = state.calcIdr;
    } else if (key === 'calcIdr' && rate !== null) {
      var amtIdr = parseCalcNumber(el.value);
      var convUsd = amtIdr === null ? null : convertUsdIdr(amtIdr, 'idr', rate);
      state.calcUsd = convUsd === null ? '' : String(Math.round(convUsd * 100) / 100);
      var usdEl = document.getElementById('calcUsd');
      if (usdEl) usdEl.value = state.calcUsd;
    }
    updateCalcResults();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.id === 'chatInput') {
      sendChat(e.target.value);
    }
  });

  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var action = el.getAttribute('data-action');
    var id = el.getAttribute('data-id');
    if (action === 'tab') {
      state.tab = el.getAttribute('data-value') || 'harga';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (action === 'learn-class') {
      state.learnClass = id;
      render();
    } else if (action === 'learn-arc') {
      state.learnArc = Number(id) || 0;
      render();
    } else if (action === 'toggle-currency') {
      changeCurrency(el.getAttribute('data-value'));
    } else if (action === 'refresh') {
      refreshPrices();
    } else if (action === 'chat-send') {
      var inp = document.getElementById('chatInput');
      sendChat(inp ? inp.value : '');
    } else if (action === 'toggle-expand') {
      state.expandedId = state.expandedId === id ? null : id;
      render();
    } else if (action === 'toggle-btc-preset') {
      var preset = btcAutoPreset(state.alarms);
      if (preset) {
        if (preset.status === 'active') {
          preset.status = 'off';
        } else {
          preset.status = 'active';
          // Inisialisasi bucket diam-diam dari harga sekarang: tidak notif palsu.
          var btc = assetById('bitcoin');
          preset.lastPrice = btc && btc.priceUsd !== null ? btc.priceUsd : null;
          preset.lastBucket = preset.lastPrice !== null ? Math.floor(preset.lastPrice / 1000 + 1e-9) : null;
          preset.lastNotifiedLevel = null;
          preset.lastNotifiedDirection = null;
          preset.lastNotifiedUpLevel = null;
          preset.lastNotifiedDownLevel = null;
        }
        preset.stateUpdatedAt = Date.now();
        saveAlarms();
        render();
      }
    } else if (action === 'open-exact-settings' || action === 'open-battery-settings' || action === 'open-app-settings') {
      var monitor = capacitorPlugin('PlengerMonitor');
      var method = action === 'open-exact-settings' ? 'openExactAlarmSettings'
        : action === 'open-battery-settings' ? 'openBatterySettings' : 'openAppSettings';
      if (monitor && typeof monitor[method] === 'function') {
        try {
          var opened = monitor[method]();
          if (opened && typeof opened.catch === 'function') opened.catch(function () { /* abaikan */ });
        } catch (e) { /* abaikan */ }
      }
    }
  });

  /** Buat channel notifikasi alarm (Android 8+) + minta izin tampil
   *  (Android 13+) saat aplikasi dibuka. Tanpa channel ini, notifikasi
   *  yang dijadwalkan ke channel 'plenger_alarms' TIDAK tampil di layar
   *  kunci. Hanya jalan di Capacitor; di browser biasa diabaikan. */
  function ensureAlarmChannel() {
    try {
      var cap = window.Capacitor;
      var LN = cap && cap.Plugins && cap.Plugins.LocalNotifications;
      if (!LN) return;
      if (typeof LN.createChannel === "function") {
        LN.createChannel({
          id: "plenger_alarms",
          name: "Alarm Harga Plenger",
          description: "Notifikasi saat harga menyentuh target alarm.",
          importance: 5,
          visibility: 1,
          sound: "default",
          vibration: true,
          lights: true,
          lightColor: "#B44DFF",
        }).catch(function () { /* abaikan */ });
      }
      if (typeof LN.checkPermissions === "function" &&
          typeof LN.requestPermissions === "function") {
        LN.checkPermissions().then(function (perm) {
          if (perm && perm.display === "prompt") {
            LN.requestPermissions().catch(function () { /* abaikan */ });
          }
        }).catch(function () { /* abaikan */ });
      }
    } catch (e) { /* abaikan — banner tetap tampil */ }
  }

  /* ================= Boot ================= */

  loadCurrency();
  loadAlarms();
  // Preset notif harga BTC tersimpan lokal; sinkron ke native dilakukan
  // mergeNativeAlarms() sesudah membaca state native yang mungkin lebih baru.
  try { window.localStorage.setItem(ALARMS_KEY, JSON.stringify(state.alarms)); } catch (e) { /* abaikan */ }
  loadCache();
  loadMarketCache();
  render();
  ensureAlarmChannel();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) mergeNativeAlarms();
  });
  // Alarm dicek tiap kali aplikasi dibuka — sesudah state native terbaru
  // teradopsi, terhadap harga cache terakhir.
  mergeNativeAlarms().then(function () {
    if (state.assets.length > 0) {
      var hitOnLoad = evaluateAlarms();
      if (hitOnLoad.length > 0) render();
    }
  });
  var splashStarted = Date.now();
  var splashHidden = false;
  function hideSplash() {
    if (splashHidden) return;
    splashHidden = true;
    var splash = document.getElementById('splash');
    if (!splash) return;
    splash.classList.add('splash-hide');
    setTimeout(function () { splash.remove(); }, 500);
  }
  setTimeout(hideSplash, 1900);
  Promise.resolve(refreshPrices()).catch(function () { /* error tetap masuk */ }).finally(function () {
    var wait = Math.max(0, 950 - (Date.now() - splashStarted));
    setTimeout(hideSplash, wait);
  });

  /* Pull-to-refresh (arahan bobon 14 Des 2026): tarik ke bawah dari atas
     layar untuk memperbarui data. Hanya aktif saat halaman di posisi
     paling atas dan tidak sedang refresh; ambang 72px. */
  (function setupPullToRefresh() {
    var el = document.getElementById('ptr');
    if (!el) return;
    var text = el.querySelector('.ptr-text');
    var startY = null, pulling = false, dist = 0;
    var THRESHOLD = 72;
    function show(d, refreshing) {
      var y = Math.min(d, 96) - 64;
      el.style.transform = 'translate(-50%, ' + y + 'px)';
      el.style.opacity = d > 8 || refreshing ? '1' : '0';
      el.classList.toggle('ptr-refreshing', !!refreshing);
      if (text) {
        text.textContent = refreshing ? 'Memperbarui…'
          : d >= THRESHOLD ? 'Lepas untuk memperbarui' : 'Tarik untuk memperbarui';
      }
    }
    function hide() {
      el.style.transform = 'translate(-50%, -64px)';
      el.style.opacity = '0';
      el.classList.remove('ptr-refreshing');
    }
    document.addEventListener('touchstart', function (e) {
      if (state.refreshing || window.scrollY > 0 || e.touches.length !== 1) {
        startY = null; return;
      }
      startY = e.touches[0].clientY; pulling = false; dist = 0;
    }, { passive: true });
    document.addEventListener('touchmove', function (e) {
      if (startY === null || state.refreshing) return;
      dist = e.touches[0].clientY - startY;
      if (dist > 0 && window.scrollY <= 0) {
        pulling = true;
        if (e.cancelable) e.preventDefault();
        show(dist * 0.55, false);
      } else if (pulling) {
        pulling = false; hide();
      }
    }, { passive: false });
    document.addEventListener('touchend', function () {
      if (startY === null) return;
      var fire = pulling && dist * 0.55 >= THRESHOLD && !state.refreshing;
      startY = null; pulling = false; dist = 0;
      if (!fire) { hide(); return; }
      show(72, true);
      refreshMarketCards(true);
      Promise.resolve(refreshPrices()).catch(function () { /* error tetap masuk */ })
        .finally(hide);
    }, { passive: true });
    document.addEventListener('touchcancel', function () {
      startY = null; pulling = false; dist = 0; hide();
    }, { passive: true });
  })();
  setInterval(function () { refreshPrices(); }, 60000);
})();
