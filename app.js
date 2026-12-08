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
    learnClass: 'crypto',
    learnArc: 0,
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
      state.alarms = Array.isArray(parsed) ? parsed.filter(function (a) {
        return a && typeof a.id === 'number' && ASSETS.some(function (x) { return x.id === a.assetId; });
      }) : [];
    } catch (e) { state.alarms = []; }
  }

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

  /** Salin alarm ke native + jadwalkan/batalkan rantai exact alarm. */
  function syncNativeAlarms() {
    var prefs = capacitorPlugin('Preferences');
    if (!prefs || typeof prefs.set !== 'function') return;
    prefs.set({ key: NATIVE_ALARMS_KEY, value: JSON.stringify(state.alarms) })
      .then(function () { updateMonitorService(); })
      .catch(function () { /* abaikan — alarm lokal tetap jalan */ });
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
    if (!prefs || typeof prefs.get !== 'function') { syncNativeAlarms(); return; }
    prefs.get({ key: NATIVE_ALARMS_KEY }).then(function (result) {
      var nativeAlarms = [];
      try {
        var parsed = result && result.value ? JSON.parse(result.value) : [];
        if (Array.isArray(parsed)) nativeAlarms = parsed;
      } catch (e) { nativeAlarms = []; }
      var changed = false;
      nativeAlarms.forEach(function (na) {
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
        // State mode langkah dari native menang bila lebih baru, supaya
        // bucket/level terakhir tidak mundur sesudah background check.
        if (na.mode === 'step' && local.mode === 'step' &&
            typeof na.stateUpdatedAt === 'number' &&
            na.stateUpdatedAt > (local.stateUpdatedAt || 0)) {
          ['lastBucket', 'lastPrice', 'lastNotifiedLevel', 'lastNotifiedDirection',
           'lastStepAt', 'lastStepPrice', 'lastStepLevel', 'stateUpdatedAt']
            .forEach(function (key) { local[key] = na[key] === undefined ? null : na[key]; });
          changed = true;
        }
      });
      if (changed) {
        try { window.localStorage.setItem(ALARMS_KEY, JSON.stringify(state.alarms)); } catch (e) { /* abaikan */ }
        render();
      }
      syncNativeAlarms();
    }).catch(function () { syncNativeAlarms(); });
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
      change1h: changeSince(3600, 5400),
      change24h: changeSince(86400, 21600),
      change7d: first > 0 ? ((last - first) / first) * 100 : null,
      high24h: high24h,
      low24h: low24h,
    };
  }

  function fetchYahoo(symbol) {
    /* 7 hari interval 60 menit: cukup untuk chart + 1 jam/24 jam/7 hari
       + tertinggi/terendah 24 jam dalam satu respons. */
    var path = '/v8/finance/chart/' + symbol + '?range=7d&interval=60m';
    var headers = { 'User-Agent': YAHOO_UA, accept: 'application/json' };
    var urls = [
      'https://query2.finance.yahoo.com' + path,
      'https://query1.finance.yahoo.com' + path,
    ];
    var attempt = function (i) {
      if (i >= urls.length) return Promise.reject(new Error('Yahoo Finance tidak terjangkau.'));
      var native = nativeHttpGetJson(urls[i], headers);
      var request = native || fetchJson(urls[i], { 'User-Agent': YAHOO_UA });
      return request.catch(function () { return attempt(i + 1); });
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
            // Yahoo gagal: perubahan "—", sparkline kosong — harga spot tetap tampil.
            return {
              id: spec.def.id, symbol: spec.def.symbol, name: spec.def.name, kind: 'metal',
              priceUsd: price,
              priceIdr: usdIdr ? price * usdIdr : null,
              change1h: null, change24h: null, change7d: null,
              high24h: null, low24h: null,
              sparkline: [], sparklineDates: [], asOf: asOf, image: null,
            };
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
    var latestUrl = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR';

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
    });

    var latestPromise = fetchJson(latestUrl).then(function (raw) {
      var rate = raw && raw.rates && typeof raw.rates.IDR === 'number' ? raw.rates.IDR : null;
      var date = raw && typeof raw.date === 'string' ? raw.date : null;
      if (!accept(rate)) throw new Error('Kurs terbaru Frankfurter ditolak validasi.');
      return { rate: rate, date: date };
    }).catch(function () { return null; });

    return Promise.all([pointsPromise.catch(function () { return null; }), latestPromise])
      .then(function (results) {
        var points = results[0];
        var latest = results[1];
        if (points && points.length >= 2) {
          if (latest && latest.date) {
            var last = points[points.length - 1];
            if (latest.date > last.date) {
              points.push({ date: latest.date, rate: latest.rate });
            } else if (latest.date === last.date) {
              points[points.length - 1] = { date: latest.date, rate: latest.rate };
            }
          }
          var finalLast = points[points.length - 1];
          var prev = points[points.length - 2];
          if (!finalLast || !accept(finalLast.rate)) throw new Error('Kurs akhir Frankfurter ditolak validasi.');
          return fxRow(
            points,
            finalLast.rate,
            prev ? pctChange(prev.rate, finalLast.rate) : null,
            changeSinceDays(points, 7),
            latest && latest.date ? new Date(latest.date + 'T00:00:00Z').toISOString() : new Date(finalLast.date + 'T00:00:00Z').toISOString(),
            now
          );
        }
        // Frankfurter gagal total tapi kurs terbaru ada: tampilkan kurs tanpa chart.
        if (latest) {
          return fxRow(
            [{ date: latest.date || isoDay(now), rate: latest.rate }],
            latest.rate, null, null,
            latest.date ? new Date(latest.date + 'T00:00:00Z').toISOString() : now.toISOString(),
            now
          );
        }
        // Frankfurter gagal tapi kurs tersirat CoinGecko ada: tampilkan tanpa chart.
        if (impliedRate !== null && plausibleRate(impliedRate)) {
          return fxRow([], impliedRate, null, null, now.toISOString(), now);
        }
        return null;
      });
  }

  /* ================= Refresh & alarm ================= */

  function refreshPrices() {
    if (state.refreshing) return Promise.resolve();
    state.refreshing = true;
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
   * Transisi alarm "Notif tiap langkah". Level adalah kelipatan langkah:
   * mulai 47.000 langkah 500 naik -> 47.500, lalu 48.000. Turun dari
   * 47.000 -> 46.500. Lompat beberapa level menghasilkan satu event
   * ringkas pada level terjauh. Level yang baru dinotifikasi tidak
   * diulang selama harga masih berosilasi dalam setengah langkah dari
   * level itu; sesudah menjauh >= setengah langkah, level boleh kena lagi.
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
    if (typeof alarm.lastNotifiedLevel === 'number' &&
        Math.abs(price - alarm.lastNotifiedLevel) >= step * 0.5) {
      alarm.lastNotifiedLevel = null;
      alarm.lastNotifiedDirection = null;
      changed = true;
    }
    var prev = alarm.lastPrice;
    var event = null;
    var direction = alarm.direction || 'up';
    if (price > prev) {
      var firstUp = (Math.floor(prev / step + 1e-9) + 1) * step;
      if (price >= firstUp) {
        var levelUp = Math.floor(price / step + 1e-9) * step;
        if ((direction === 'up' || direction === 'both') &&
            levelUp !== alarm.lastNotifiedLevel) {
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
            levelDown !== alarm.lastNotifiedLevel) {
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
      var title = '🔔 ' + alarm.symbol + (event.direction === 'up' ? ' naik melewati ' : ' turun melewati ') +
        alarmMoney(alarm.assetId, event.level);
      var body = 'Harga sekarang ' + alarmMoney(alarm.assetId, event.price) +
        ' · langkah ' + alarmMoney(alarm.assetId, alarm.stepUsd) +
        (event.crossedCount > 1 ? ' · melewati ' + event.crossedCount + ' level sekaligus' : '') +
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
    // Angka target yang sedang diketik ikut dikonversi, biar tidak salah tafsir.
    // Target kurs selalu Rupiah per $1, jadi tidak ikut dikonversi.
    var formIsFx = state.formAsset === 'usdidr';
    var rate = usdIdrRate();
    ['formTarget', 'formStep'].forEach(function (key) {
      var typed = parseTarget(state[key]);
      if (!formIsFx && typed !== null && rate !== null) {
        var converted = next === 'idr' ? typed * rate : typed / rate;
        state[key] = next === 'idr'
          ? String(Math.round(converted))
          : String(Math.round(converted * 10000) / 10000);
      }
    });
    state.currency = next;
    try { window.localStorage.setItem(CURRENCY_KEY, next); } catch (e) { /* abaikan */ }
    render();
  }

  function startAlarmFor(assetId) {
    state.tab = 'alarm';
    state.editingId = null;
    state.formAsset = assetId;
    state.formError = null;
    state.confirmDeleteId = null;
    render();
    scrollToForm();
  }

  function startEdit(alarm) {
    state.tab = 'alarm';
    var rate = usdIdrRate();
    state.editingId = alarm.id;
    state.formAsset = alarm.assetId;
    state.formMode = alarm.mode === 'step' ? 'step' : 'target';
    state.formCondition = alarm.condition || 'above';
    state.formDirection = alarm.direction || 'up';
    state.formTarget = alarm.assetId !== 'usdidr' && state.currency === 'idr' && rate !== null
      ? String(Math.round((alarm.targetUsd || 0) * rate))
      : String(alarm.targetUsd || '');
    state.formStep = alarm.mode === 'step'
      ? (alarm.assetId !== 'usdidr' && state.currency === 'idr' && rate !== null
        ? String(Math.round(alarm.stepUsd * rate))
        : String(alarm.stepUsd))
      : '';
    state.formNote = alarm.note || '';
    state.formError = null;
    render();
    scrollToForm();
  }

  function scrollToForm() {
    setTimeout(function () {
      var form = document.getElementById('alarm-form');
      if (form && form.scrollIntoView) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 0);
  }

  function submitAlarm() {
    var formIsFx = state.formAsset === 'usdidr';
    var isStep = state.formMode === 'step';
    var typed = parseTarget(isStep ? state.formStep : state.formTarget);
    if (typed === null) {
      state.formError = isStep
        ? (formIsFx
          ? 'Isi besar langkah yang benar dulu, contoh: 100.'
          : state.currency === 'idr'
            ? 'Isi besar langkah yang benar dulu, contoh: 1000000.'
            : 'Isi besar langkah yang benar dulu, contoh BTC: 500.')
        : formIsFx
          ? 'Isi kurs target yang benar dulu, contoh: 19000.'
          : state.currency === 'idr'
            ? 'Isi harga target yang benar dulu, contoh: 800000000.'
            : 'Isi harga target yang benar dulu, contoh: 50000 atau 0,75.';
      render();
      return;
    }
    if (typed > 10000000 && !isStep) {
      state.formError = 'Target maksimal 10.000.000.';
      render();
      return;
    }
    if (isStep && typed > 100000000) {
      state.formError = 'Besar langkah maksimal 100.000.000.';
      render();
      return;
    }
    var rate = usdIdrRate();
    if (!formIsFx && state.currency === 'idr' && rate === null) {
      state.formError = 'Kurs Rupiah belum tersedia. Perbarui harga dulu, atau ganti ke USD.';
      render();
      return;
    }
    var note = (state.formNote || '').trim();
    if (note.length > 80) {
      state.formError = 'Catatan maksimal 80 karakter.';
      render();
      return;
    }
    var storedValue = !formIsFx && state.currency === 'idr' && rate ? typed / rate : typed;
    var def = ASSETS.find(function (a) { return a.id === state.formAsset; });
    if (!def) {
      state.formError = 'Aset tidak dikenal.';
      render();
      return;
    }
    var currentAsset = assetById(def.id);
    var currentPrice = currentAsset ? currentAsset.priceUsd : null;
    var alarm;
    if (state.editingId !== null) {
      alarm = state.alarms.find(function (a) { return a.id === state.editingId; });
    }
    if (!alarm) {
      alarm = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        createdAt: new Date().toISOString(),
      };
      state.alarms.push(alarm);
    }
    alarm.assetId = def.id;
    alarm.symbol = def.symbol;
    alarm.mode = isStep ? 'step' : 'target';
    alarm.condition = isStep
      ? (state.formDirection === 'down' ? 'below' : 'above')
      : state.formCondition;
    alarm.direction = isStep ? state.formDirection : null;
    alarm.targetUsd = isStep ? null : storedValue;
    alarm.stepUsd = isStep ? storedValue : null;
    alarm.note = note || null;
    alarm.status = 'active';
    alarm.triggeredAt = null;
    alarm.triggeredPrice = null;
    alarm.lastBucket = isStep && currentPrice !== null
      ? Math.floor(currentPrice / storedValue + 1e-9) : null;
    alarm.lastPrice = isStep ? currentPrice : null;
    alarm.lastNotifiedLevel = null;
    alarm.lastNotifiedDirection = null;
    alarm.lastStepAt = null;
    alarm.lastStepPrice = null;
    alarm.lastStepLevel = null;
    alarm.stateUpdatedAt = Date.now();
    saveAlarms();
    state.editingId = null;
    state.formTarget = '';
    state.formStep = '';
    state.formNote = '';
    state.formError = null;
    render();
    evaluateAlarms();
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

  function assetIconHtml(assetId, name, symbol, size) {
    size = size || 44;
    var style = 'width:' + size + 'px;height:' + size + 'px;';
    if (assetId === 'usdidr') {
      return '<span class="asset-icon indonesia-icon" style="' + style + '" role="img" aria-label="Bendera Indonesia">' +
        indonesiaFlagHtml('indonesia-flag-asset') + '</span>';
    }
    if (assetId === 'gold') {
      return '<span class="asset-icon" style="' + style + 'background:#fff8e6" aria-hidden="true"><span class="metal-bar gold">Au</span></span>';
    }
    if (assetId === 'silver') {
      return '<span class="asset-icon" style="' + style + 'background:#f4f6f8" aria-hidden="true"><span class="metal-bar silver">Ag</span></span>';
    }
    var asset = assetById(assetId);
    var src = (asset && asset.image) || FALLBACK_ICONS[assetId] || '';
    if (!src) {
      return '<span class="asset-icon" style="' + style + '" aria-hidden="true">' + esc(symbol) + '</span>';
    }
    return '<span class="asset-icon" style="' + style + '">' +
      '<img src="' + esc(src) + '" alt="Simbol ' + esc(name) + ' (' + esc(symbol) + ')" width="' + size + '" height="' + size + '" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\'">' +
      '<span class="fallback-sym">' + esc(symbol) + '</span>' +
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
            '<button type="button" class="toggle-btn' + (state.currency === 'usd' ? ' active' : '') + '" aria-pressed="' + (state.currency === 'usd') + '" aria-label="Tampilkan harga dalam USD (dolar)" data-action="toggle-currency" data-value="usd">$ USD</button>' +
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
      '<div class="fx-foot"><p>Data per ' + esc(fmtTime(fx.asOf)) + '</p>' +
      '<button type="button" class="btn-alarm" data-action="alarm-for" data-id="usdidr">Pasang alarm kurs</button></div>';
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
        '<button type="button" class="btn-alarm" data-action="alarm-for" data-id="' + esc(asset.id) + '">Pasang alarm ' + esc(asset.symbol) + '</button>' +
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

  function hintText() {
    if (state.formMode === 'step') {
      var stepTyped = parseTarget(state.formStep);
      if (stepTyped === null) return '';
      var stepRate = usdIdrRate();
      var stepStored = state.formAsset !== 'usdidr' && state.currency === 'idr' && stepRate
        ? stepTyped / stepRate : stepTyped;
      var asset = assetById(state.formAsset);
      var levels = asset ? nextStepLevels(state.formAsset, stepStored, asset.priceUsd) : null;
      if (!levels) return 'Notif muncul tiap harga melewati kelipatan langkah ini.';
      var parts = [];
      if (state.formDirection !== 'down') parts.push('naik berikutnya ' + alarmMoney(state.formAsset, levels.up));
      if (state.formDirection !== 'up' && levels.down > 0) parts.push('turun berikutnya ' + alarmMoney(state.formAsset, levels.down));
      return 'Level ' + parts.join(' · ') + '.';
    }
    var typed = parseTarget(state.formTarget);
    if (typed === null) return '';
    if (state.formAsset === 'usdidr') {
      return 'Alarm kena kalau $1 menyentuh ' + fmtIdr(typed);
    }
    var rate = usdIdrRate();
    if (rate === null) return '';
    return state.currency === 'idr'
      ? fmtIdr(typed) + ' ≈ ' + fmtUsd(typed / rate)
      : fmtUsd(typed) + ' ≈ ' + fmtIdr(typed * rate);
  }

  function alarmSectionHtml() {
    var sorted = state.alarms.slice().sort(function (a, b) {
      if (a.status === b.status) return 0;
      return a.status === 'triggered' ? -1 : 1;
    });
    var html = '<div class="section-head alarm-head"><h2 class="section-title alarm-title">Alarm harga</h2><span class="category-pill">Notifikasi</span></div>' +
      '<p class="alarm-desc">Pasang alarm target sekali, atau mode Notif tiap langkah (mis. BTC tiap 500). ' +
      'Angka ikut tombol mata uang di atas; khusus kurs USD/IDR, target/langkah dalam Rupiah per $1. ' +
      'Selama ada alarm aktif, harga dicek sekitar tiap 45 detik di latar belakang ' +
      'tanpa notifikasi pantauan persisten — notifikasi hanya muncul saat target kena. ' +
      'Kalau kena, muncul banner di sini dan notifikasi di layar kunci.</p>' +
      monitorChecklistHtml();
    if (sorted.length === 0) {
      html += '<p class="alarm-empty">Belum ada alarm. Contoh: kasih tahu aku kalau BTC naik menyentuh ' + esc(money(50000)) + '.</p>';
    } else {
      html += '<ul class="alarm-list">' + sorted.map(function (alarm) {
        var item = '<li class="alarm-item' + (alarm.status === 'triggered' ? ' triggered' : '') + '">' +
          '<div class="alarm-item-top">' + assetIconHtml(alarm.assetId, alarm.symbol, alarm.symbol, 44) +
          '<div class="alarm-item-main">' +
            '<p class="alarm-item-title">' + esc(alarm.symbol) + ' · ' +
              (alarm.mode === 'step'
                ? 'Notif tiap langkah ' + esc(alarmMoney(alarm.assetId, alarm.stepUsd)) + ' · ' +
                  (alarm.direction === 'down' ? 'Turun saja' : alarm.direction === 'both' ? 'Naik + turun' : 'Naik saja')
                : (alarm.condition === 'above' ? 'Naik ke' : 'Turun ke') + ' ' + esc(alarmMoney(alarm.assetId, alarm.targetUsd))) +
              (alarm.note ? ' <span class="note">· ' + esc(alarm.note) + '</span>' : '') + '</p>' +
            '<p class="alarm-item-status">' + (alarm.mode === 'step'
              ? (function () {
                  var asset = assetById(alarm.assetId);
                  var price = asset && asset.priceUsd !== null ? asset.priceUsd : alarm.lastPrice;
                  var levels = nextStepLevels(alarm.assetId, alarm.stepUsd, price);
                  var next = [];
                  if (levels && alarm.direction !== 'down') next.push('naik ' + alarmMoney(alarm.assetId, levels.up));
                  if (levels && alarm.direction !== 'up' && levels.down > 0) next.push('turun ' + alarmMoney(alarm.assetId, levels.down));
                  return 'Aktif' + (next.length ? ' · level berikutnya ' + esc(next.join(' · ')) : '') +
                    (alarm.lastStepAt ? ' · terakhir kena ' + esc(alarmMoney(alarm.assetId, alarm.lastStepLevel)) + ' ' + esc(fmtTime(alarm.lastStepAt)) : '');
                })()
              : alarm.status === 'triggered'
                ? 'Kena ' + esc(fmtTime(alarm.triggeredAt)) + (alarm.triggeredPrice !== null && alarm.triggeredPrice !== undefined ? ' di harga ' + esc(alarmMoney(alarm.assetId, alarm.triggeredPrice)) : '')
                : 'Aktif · dipasang ' + esc(fmtTime(alarm.createdAt))) + '</p>' +
          '</div></div>' +
          '<div class="alarm-actions">';
        if (alarm.status === 'triggered') {
          item += '<button type="button" class="btn-primary" style="padding:6px 14px;font-size:14px" data-action="reactivate" data-id="' + alarm.id + '">Aktifkan lagi</button>';
        }
        item += '<button type="button" class="btn-secondary" data-action="edit-alarm" data-id="' + alarm.id + '">Ubah</button>';
        if (state.confirmDeleteId === alarm.id) {
          item += '<button type="button" class="btn-danger" data-action="delete-confirm" data-id="' + alarm.id + '">Ya, hapus</button>' +
            '<button type="button" class="btn-secondary" data-action="delete-cancel">Batal</button>';
        } else {
          item += '<button type="button" class="btn-danger-text" data-action="delete-request" data-id="' + alarm.id + '">Hapus</button>';
        }
        return item + '</div></li>';
      }).join('') + '</ul>';
    }
    return html + alarmFormHtml();
  }

  function alarmFormHtml() {
    var formIsFx = state.formAsset === 'usdidr';
    var formAssetData = assetById(state.formAsset);
    var options = ASSETS.map(function (a) {
      return '<option value="' + a.id + '"' + (state.formAsset === a.id ? ' selected' : '') + '>' +
        esc(a.name) + ' (' + esc(a.symbol) + ')' + (a.id === 'usdidr' ? ' · Indonesia' : '') + '</option>';
    }).join('');
    var currentLine = '';
    if (formAssetData) {
      if (formIsFx) {
        currentLine = '<p class="form-current">' + assetIconHtml(formAssetData.id, formAssetData.name, formAssetData.symbol, 28) +
          'Kurs sekarang: <strong>$1 = ' + esc(fmtIdr(formAssetData.priceUsd)) + '</strong></p>';
      } else {
        currentLine = '<p class="form-current">' + assetIconHtml(formAssetData.id, formAssetData.name, formAssetData.symbol, 28) +
          'Harga ' + esc(formAssetData.symbol) + ' sekarang: <strong>' + esc(fmtPrice(formAssetData, state.currency)) + '</strong>' +
          (state.currency === 'idr' && formAssetData.priceUsd !== null ? ' (' + esc(fmtUsd(formAssetData.priceUsd)) + ')' :
            formAssetData.priceIdr !== null ? ' (' + esc(fmtIdr(formAssetData.priceIdr)) + ')' : '') + '</p>';
      }
    }
    return '<form class="alarm-form" id="alarm-form" aria-label="' + (state.editingId !== null ? 'Ubah alarm' : 'Pasang alarm baru') + '">' +
      '<p class="form-title">' + (state.editingId !== null ? 'Ubah alarm' : 'Pasang alarm baru') + '</p>' +
      '<label for="alarm-asset">Aset</label>' +
      '<select id="alarm-asset">' + options + '</select>' +
      currentLine +
      '<span class="field-label" id="alarm-mode-label">Mode alarm</span>' +
      '<div class="segmented" role="group" aria-labelledby="alarm-mode-label">' +
        '<button type="button" class="seg-btn' + (state.formMode === 'target' ? ' active' : '') + '" aria-pressed="' + (state.formMode === 'target') + '" data-action="set-mode" data-value="target">Alarm target</button>' +
        '<button type="button" class="seg-btn' + (state.formMode === 'step' ? ' active' : '') + '" aria-pressed="' + (state.formMode === 'step') + '" data-action="set-mode" data-value="step">Notif tiap langkah</button>' +
      '</div>' +
      (state.formMode === 'step'
        ? '<span class="field-label" id="alarm-direction-label">Arah notifikasi</span>' +
          '<div class="segmented segmented-3" role="group" aria-labelledby="alarm-direction-label">' +
            '<button type="button" class="seg-btn' + (state.formDirection === 'up' ? ' active' : '') + '" aria-pressed="' + (state.formDirection === 'up') + '" data-action="set-direction" data-value="up">▲ Naik saja</button>' +
            '<button type="button" class="seg-btn' + (state.formDirection === 'down' ? ' active' : '') + '" aria-pressed="' + (state.formDirection === 'down') + '" data-action="set-direction" data-value="down">▼ Turun saja</button>' +
            '<button type="button" class="seg-btn' + (state.formDirection === 'both' ? ' active' : '') + '" aria-pressed="' + (state.formDirection === 'both') + '" data-action="set-direction" data-value="both">Naik + turun</button>' +
          '</div>' +
          '<label for="alarm-step">Besar langkah (' + (formIsFx ? 'Rupiah per $1' : state.currency === 'idr' ? 'Rupiah' : 'USD') + ')</label>' +
          '<input id="alarm-step" inputmode="decimal" placeholder="' + (formIsFx ? 'Contoh: 100' : state.currency === 'idr' ? 'Contoh: 1000000' : 'Contoh BTC: 500') + '" value="' + esc(state.formStep) + '">' +
          '<p class="hint" id="target-hint">' + esc(hintText()) + '</p>'
        : '<span class="field-label" id="alarm-condition-label">Kondisi</span>' +
          '<div class="segmented" role="group" aria-labelledby="alarm-condition-label">' +
            '<button type="button" class="seg-btn' + (state.formCondition === 'above' ? ' active' : '') + '" aria-pressed="' + (state.formCondition === 'above') + '" data-action="set-condition" data-value="above">▲ Naik menyentuh</button>' +
            '<button type="button" class="seg-btn' + (state.formCondition === 'below' ? ' active' : '') + '" aria-pressed="' + (state.formCondition === 'below') + '" data-action="set-condition" data-value="below">▼ Turun menyentuh</button>' +
          '</div>' +
          '<label for="alarm-target">' + (formIsFx ? 'Kurs target (Rupiah per $1)' : 'Harga target (' + (state.currency === 'idr' ? 'Rupiah' : 'USD') + ')') + '</label>' +
          '<input id="alarm-target" inputmode="decimal" placeholder="' + (formIsFx ? 'Contoh: 19000' : state.currency === 'idr' ? 'Contoh: 800000000' : 'Contoh: 50000') + '" value="' + esc(state.formTarget) + '">' +
          '<p class="hint" id="target-hint">' + esc(hintText()) + '</p>') +
      '<label for="alarm-note">Catatan (boleh kosong)</label>' +
      '<input id="alarm-note" placeholder="Contoh: buat bahan poster" maxlength="80" value="' + esc(state.formNote) + '">' +
      (state.formError ? '<p class="form-error" role="alert">' + esc(state.formError) + '</p>' : '') +
      '<div class="form-actions">' +
        '<button type="submit" class="btn-primary">' + (state.editingId !== null ? 'Simpan perubahan' : 'Pasang alarm') + '</button>' +
        (state.editingId !== null ? '<button type="button" class="btn-secondary" style="padding:12px 20px" data-action="cancel-edit">Batal</button>' : '') +
      '</div>' +
    '</form>';
  }


  /* ================= Belajar (Academy Plenger, offline) ================= */
  var LEARN_CLASSES = [
    { id:'crypto', icon:'🪙', level:'LV. 01 — FONDASI', title:'Crypto & Blockchain',
      short:'Dari “apa itu Bitcoin?” sampai bisa baca proyek dan jaga wallet sendiri.',
      tags:['Wallet','Spot','DYOR'],
      desc:'Kelas paling rame di Academy Plenger. Kamu akan paham cara kerja uang digital dari akarnya — bukan sekadar ikut-ikutan beli koin yang lagi viral.',
      points:['Bikin & amankan wallet (seed phrase = nyawa, jangan pernah dibagikan)','Bedakan Bitcoin, altcoin, stablecoin, dan memecoin','Baca whitepaper & cek proyek: DYOR sebelum beli apa pun','Spot trading dasar: limit order, candlestick, dan kapan TIDAK beli','Kenali scam: rug pull, phishing, dan airdrop palsu','Praktik garap testnet & free mint dengan wallet khusus'],
      link:'https://pintu.co.id/academy', linkLabel:'Materi belajar — Pintu Academy' },
    { id:'forex', icon:'💹', level:'LV. 02 — TEKNIKAL', title:'Forex & Gold (XAUUSD)',
      short:'Baca candle, support–resistance, dan disiplin stop loss. Satu posisi, rencana jelas.',
      tags:['XAUUSD','H1','Stop Loss'],
      desc:'Fokus kami di gold (XAUUSD) timeframe H1. Pelajarannya keras soal disiplin: lot kecil, stop loss wajib, satu posisi saja dalam satu waktu.',
      points:['Candlestick & pola pin bar, engulfing, dan rejection','Support, resistance, dan area supply–demand','Aturan emas: SL wajib, lot kecil, satu posisi saja','Jurnal setiap entry: alasan masuk, hasil, dan pelajaran','Hindari revenge trading & overtrade saat emosi','Bedah setup bareng di grup sebelum eksekusi'],
      link:'https://blog.hsb.co.id/forex/rangkuman-cara-trading-dengan-support-dan-resistance/', linkLabel:'Materi belajar — HSB Investasi' },
    { id:'saham', icon:'📊', level:'LV. 03 — FONDASI', title:'Saham',
      short:'Fondasi pasar modal: baca laporan sederhana, bedakan investasi vs spekulasi.',
      tags:['Fundamental','Dividen','Jangka Panjang'],
      desc:'Fondasi pasar modal buat yang mau jalur lebih tenang dan jangka panjang. Bukan buat kaya mendadak — buat paham apa yang kamu pegang.',
      points:['Cara kerja bursa & membaca kode saham','Fundamental sederhana: laba, utang, dan dividen','Bedakan investasi, swing, dan spekulasi murni','Bangun watchlist & evaluasi berkala','Psikologi pasar: kenapa harga naik-turun karena berita','Strategi nabung saham bertahap sesuai kemampuan'],
      link:'https://academy-plenger.github.io/', linkLabel:'Academy Plenger versi web' },
    { id:'airdrop', icon:'🪂', level:'LV. 04 — GARAPAN', title:'Airdrop Hunter',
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
    ['🌱','Rank 1','Newbie Plenger','Baru masuk grup dan mulai Arc Fondasi. Misinya: paham istilah dasar, punya wallet yang aman, dan berani bertanya. Belum perlu modal sama sekali.'],
    ['⚔️','Rank 2','Trader Magang','Sudah bisa baca candle dan trend sendiri. Misinya: latihan konsisten di simulasi, mulai jurnal trading, dan ikut bedah chart mingguan.'],
    ['🔮','Rank 3','Analyst Plenger','Analisa mulai rapi dan punya rencana sebelum entry: area, SL, TP, dan alasan. Misinya: disiplin risiko dan evaluasi jurnal tiap minggu.'],
    ['👑','Rank 4','Plenger Master','Mandiri, tenang, dan jadi tempat bertanya member baru. Bukan soal paling profit — soal paling disiplin dan paling bisa jaga diri dari scam & FOMO.']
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
          '<span class="learn-icon" aria-hidden="true">' + c.icon + '</span><small>' + esc(c.level) + '</small>' +
          '<strong>' + esc(c.title) + '</strong><span>' + esc(c.short) + '</span>' +
          '<span class="learn-tags">' + c.tags.map(function (t) { return '<i>' + esc(t) + '</i>'; }).join('') + '</span></button>';
      }).join('') + '</div>';
    html += '<section class="learn-detail" aria-label="Detail kelas ' + esc(active.title) + '">' +
      '<p class="learn-kicker">' + esc(active.level) + '</p><h3>' + active.icon + ' ' + esc(active.title) + '</h3>' +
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
        return '<article class="rank-card"><span aria-hidden="true">' + r[0] + '</span><div><small>' + esc(r[1]) + '</small><h3>' + esc(r[2]) + '</h3><p>' + esc(r[3]) + '</p></div></article>';
      }).join('') + '</div>';
    html += '<div class="section-head"><h2 class="section-title">Kecil, rapat, nggak jualan mimpi</h2></div>' +
      '<div class="learn-values">' +
      '<article><h3>🛡️ Anti-Scam Dulu</h3><p>Setiap proyek dan airdrop kami verifikasi bareng dulu: cek kontrak, cek komunitas, cek risikonya. Yang mencurigakan? Skip, titik.</p></article>' +
      '<article><h3>📓 Jurnal &amp; Evaluasi</h3><p>Semua entry dicatat dan dievaluasi. Salah itu wajar — yang nggak wajar itu nggak belajar dari kesalahannya.</p></article>' +
      '<article><h3>🤝 Komunitas Kecil</h3><p>Grupnya rapat dan saling kenal. Tanya apa pun nggak bakal diketawain — semua orang pernah jadi pemula di sini.</p></article></div>';
    html += '<p class="learn-risk">⚠️ Ingat selalu: trading crypto, forex, dan saham itu berisiko tinggi — harga bisa turun drastis dan uang bisa hilang. Academy Plenger adalah komunitas belajar, bukan penasihat keuangan dan tidak pernah menjanjikan profit. Jangan pernah pakai uang kebutuhan hidup, jangan FOMO, dan selalu riset sendiri (DYOR).</p>';
    html += '<div class="section-head"><h2 class="section-title">Sering ditanyakan</h2></div><div class="faq-list">' +
      LEARN_FAQ.map(function (f) { return '<details><summary>' + esc(f[0]) + '</summary><p>' + esc(f[1]) + '</p></details>'; }).join('') + '</div>';
    html += '<section class="learn-cta"><h3>Siap mulai Arc pertamamu?</h3><p>Masuk grup WhatsApp Academy Plenger, kenalan dulu, lalu mulai dari Arc Fondasi. Gratis, santai, dan nggak ada paksaan garap apa pun.</p>' +
      '<a class="btn-primary learn-cta-btn" href="https://chat.whatsapp.com/FY3KjvZ12ki741aLBceRw2" target="_blank" rel="noopener noreferrer">Gabung Grup WhatsApp</a>' +
      '<a class="learn-link" href="https://academy-plenger.github.io/" target="_blank" rel="noopener noreferrer">Buka Academy Plenger versi web ↗</a></section>';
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
    if (state.tab === 'alarm') {
      app.innerHTML = triggeredBannerHtml() + alarmSectionHtml() + footer;
      return;
    }
    var crypto = state.assets.filter(function (a) { return a.kind === 'crypto'; });
    var metals = state.assets.filter(function (a) { return a.kind === 'metal'; });
    var html = heroHtml() + triggeredBannerHtml();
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
    } else if (action === 'toggle-expand') {
      state.expandedId = state.expandedId === id ? null : id;
      render();
    } else if (action === 'alarm-for') {
      startAlarmFor(id);
    } else if (action === 'reactivate') {
      var ra = state.alarms.find(function (a) { return a.id === Number(id); });
      if (ra) { ra.status = 'active'; ra.triggeredAt = null; ra.triggeredPrice = null; saveAlarms(); render(); }
    } else if (action === 'edit-alarm') {
      var ea = state.alarms.find(function (a) { return a.id === Number(id); });
      if (ea) startEdit(ea);
    } else if (action === 'delete-request') {
      state.confirmDeleteId = Number(id);
      render();
    } else if (action === 'delete-confirm') {
      state.alarms = state.alarms.filter(function (a) { return a.id !== Number(id); });
      state.confirmDeleteId = null;
      saveAlarms();
      render();
    } else if (action === 'delete-cancel') {
      state.confirmDeleteId = null;
      render();
    } else if (action === 'set-condition') {
      state.formCondition = el.getAttribute('data-value');
      render();
    } else if (action === 'set-mode') {
      state.formMode = el.getAttribute('data-value');
      state.formError = null;
      render();
    } else if (action === 'set-direction') {
      state.formDirection = el.getAttribute('data-value');
      render();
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
    } else if (action === 'cancel-edit') {
      state.editingId = null;
      state.formMode = 'target';
      state.formTarget = '';
      state.formStep = '';
      state.formNote = '';
      state.formError = null;
      render();
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'alarm-target' || t.id === 'alarm-step') {
      if (t.id === 'alarm-target') state.formTarget = t.value;
      else state.formStep = t.value;
      var hint = document.getElementById('target-hint');
      if (hint) hint.textContent = hintText();
    } else if (t.id === 'alarm-note') {
      state.formNote = t.value;
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.id === 'alarm-asset') {
      state.formAsset = t.value;
      render();
    }
  });

  document.addEventListener('submit', function (e) {
    if (e.target && e.target.id === 'alarm-form') {
      e.preventDefault();
      submitAlarm();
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
  loadCache();
  render();
  ensureAlarmChannel();
  mergeNativeAlarms();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) mergeNativeAlarms();
  });
  // Alarm dicek tiap kali aplikasi dibuka — termasuk terhadap harga cache terakhir.
  if (state.assets.length > 0) {
    var hitOnLoad = evaluateAlarms();
    if (hitOnLoad.length > 0) render();
  }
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
  setInterval(function () { refreshPrices(); }, 60000);
})();
