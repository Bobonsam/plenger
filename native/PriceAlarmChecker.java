package id.bobonsam.plenger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.TimeZone;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Pemeriksa alarm harga Plenger untuk rantai exact alarm (tanpa Blaze).
 *
 * TIDAK ada notifikasi pantauan persisten. Kelas ini hanya dipanggil
 * PriceAlarmReceiver sekitar tiap 45 detik; satu-satunya notifikasi yang
 * dibuat adalah alarm prioritas tinggi saat target kena.
 * Fetch hanya aset beralarm aktif; kegagalan jaringan tidak alarm palsu.
 */
public final class PriceAlarmChecker {

    private static final String PREFS_NAME = "CapacitorStorage";
    private static final String PREFS_KEY = "plenger-alarms-native";
    private static final String ALARM_CHANNEL = "plenger_alarms";
    private static final String SUMMARY_CHANNEL = "plenger_summary";
    private static final int SUMMARY_NOTIFICATION_ID = 41004;
    private static final String[] SUMMARY_IDS = {
        "ethereum", "solana", "binancecoin", "hyperliquid", "ripple"
    };
    private static final String[] SUMMARY_SYMBOLS = {
        "ETH", "SOL", "BNB", "HYPE", "XRP"
    };
    private static final int OLD_MONITOR_NOTIFICATION_ID = 41001;
    private static final int ACCENT = 0xFFB44DFF;

    private final Context context;

    private PriceAlarmChecker(Context context) {
        this.context = context.getApplicationContext();
    }

    /** Cek sekali; return true bila masih ada alarm aktif untuk rantai berikutnya. */
    public static boolean checkOnce(Context context) {
        PriceAlarmChecker checker = new PriceAlarmChecker(context);
        checker.createAlarmChannel();
        try {
            return checker.poll();
        } catch (Exception e) {
            // Jaringan/parse gagal: jangan alarm palsu, rantai tetap lanjut
            // selama masih ada alarm aktif.
            return checker.hasActiveAlarms();
        }
    }

    public static boolean hasActiveAlarms(Context context) {
        return new PriceAlarmChecker(context).hasActiveAlarms();
    }

    /**
     * Ringkasan harga ETH/SOL/BNB/HYPE/XRP dalam SATU notifikasi.
     * Hanya dikirim bila kelima harga berhasil diambil — tidak ada
     * angka karangan/parsial. Return true bila notifikasi terkirim.
     */
    public static boolean sendCoinSummary(Context context) {
        PriceAlarmChecker checker = new PriceAlarmChecker(context);
        try {
            Map<String, Double> prices = new HashMap<>();
            List<String> ids = new ArrayList<>();
            for (String id : SUMMARY_IDS) ids.add(id);
            checker.fetchCrypto(ids, prices);
            StringBuilder body = new StringBuilder();
            for (int i = 0; i < SUMMARY_IDS.length; i++) {
                Double price = prices.get(SUMMARY_IDS[i]);
                if (price == null || Double.isNaN(price) || price <= 0) return false;
                if (body.length() > 0) body.append(" · ");
                body.append(SUMMARY_SYMBOLS[i]).append(" ").append(checker.fmtUsd(price));
            }
            checker.notifyCoinSummary(body.toString());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /* ================= Channel + notifikasi alarm saja ================= */

    private void createAlarmChannel() {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        // Bersihkan sisa v1.1.0: notifikasi pantauan persisten + channelnya.
        nm.cancel(OLD_MONITOR_NOTIFICATION_ID);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        nm.deleteNotificationChannel("plenger_monitor");
        NotificationChannel alarm = new NotificationChannel(
            ALARM_CHANNEL, "Alarm Harga Plenger", NotificationManager.IMPORTANCE_HIGH);
        alarm.setDescription("Notifikasi saat harga menyentuh target alarm.");
        alarm.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        alarm.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), null);
        alarm.enableVibration(true);
        alarm.enableLights(true);
        alarm.setLightColor(ACCENT);
        nm.createNotificationChannel(alarm);
    }

    private void createSummaryChannel() {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel summary = new NotificationChannel(
            SUMMARY_CHANNEL, "Ringkasan Harga Plenger",
            NotificationManager.IMPORTANCE_DEFAULT);
        summary.setDescription("Ringkasan harga ETH, SOL, BNB, HYPE, XRP tiap 4 jam.");
        summary.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(summary);
    }

    private void notifyCoinSummary(String body) {
        createSummaryChannel();
        Notification notification = new NotificationCompat.Builder(context, SUMMARY_CHANNEL)
            .setSmallIcon(smallIconRes())
            .setColor(ACCENT)
            .setContentTitle("Ringkasan harga koin")
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent())
            .build();
        NotificationManager nm =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(SUMMARY_NOTIFICATION_ID, notification);
    }

    private int smallIconRes() {
        int res = context.getResources().getIdentifier("ic_notification", "drawable", context.getPackageName());
        return res != 0 ? res : android.R.drawable.ic_dialog_info;
    }

    private PendingIntent openAppIntent() {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void notifyAlarm(JSONObject alarm, double price) {
        try {
            String assetId = alarm.optString("assetId", "");
            String symbol = alarm.optString("symbol", assetId);
            double target = alarm.optDouble("targetUsd", Double.NaN);
            String note = alarm.isNull("note") ? "" : alarm.optString("note", "");
            String title = "🔔 " + symbol + " menyentuh " + alarmMoney(assetId, target);
            String body = "Harga saat kena " + alarmMoney(assetId, price)
                + (note.isEmpty() ? "" : " — " + note);
            long id = alarm.optLong("id", 1);
            int notificationId = (int) (id % 2147483647L);
            if (notificationId == 0) notificationId = 1;
            Notification notification = new NotificationCompat.Builder(context, ALARM_CHANNEL)
                .setSmallIcon(smallIconRes())
                .setColor(ACCENT)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
                .setAutoCancel(true)
                .setContentIntent(openAppIntent())
                .build();
            NotificationManager nm =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(notificationId, notification);
        } catch (Exception e) {
            // Notifikasi gagal tidak boleh menjatuhkan receiver.
        }
    }

    private void notifyStepAlarm(JSONObject alarm, double level, double price,
                                   String direction, int crossedCount) {
        try {
            String assetId = alarm.optString("assetId", "");
            String symbol = alarm.optString("symbol", assetId);
            String note = alarm.isNull("note") ? "" : alarm.optString("note", "");
            String title = "Harga " + symbol
                + ("up".equals(direction) ? " naik" : " turun");
            String body = symbol
                + ("up".equals(direction) ? " naik di atas " : " turun di bawah ")
                + alarmMoney(assetId, level) + ", kini berada di "
                + alarmMoney(assetId, price) + "."
                + (note.isEmpty() ? "" : " — " + note);
            long id = alarm.optLong("id", 1);
            int notificationId = (int) (id % 2147483647L);
            if (notificationId == 0) notificationId = 1;
            Notification notification = new NotificationCompat.Builder(context, ALARM_CHANNEL)
                .setSmallIcon(smallIconRes())
                .setColor(ACCENT)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_SOUND | NotificationCompat.DEFAULT_VIBRATE)
                .setAutoCancel(true)
                .setContentIntent(openAppIntent())
                .build();
            NotificationManager nm =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(notificationId, notification);
        } catch (Exception e) {
            // Notifikasi gagal tidak boleh menjatuhkan receiver.
        }
    }

    /* ================= Alarm dari SharedPreferences ================= */

    private JSONArray readAlarms() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(PREFS_KEY, "[]");
            JSONArray parsed = new JSONArray(raw == null ? "[]" : raw);
            return parsed;
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private void writeAlarms(JSONArray alarms) {
        try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putString(PREFS_KEY, alarms.toString()).apply();
        } catch (Exception e) {
            // abaikan
        }
    }

    private boolean hasActiveAlarms() {
        JSONArray alarms = readAlarms();
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject a = alarms.optJSONObject(i);
            if (a != null && "active".equals(a.optString("status"))) return true;
        }
        return false;
    }

    /* ================= Polling harga ================= */

    private boolean poll() throws Exception {
        JSONArray alarms = readAlarms();
        List<JSONObject> active = new ArrayList<>();
        List<String> cryptoIds = new ArrayList<>();
        boolean needGold = false;
        boolean needSilver = false;
        boolean needFx = false;
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject a = alarms.optJSONObject(i);
            if (a == null || !"active".equals(a.optString("status"))) continue;
            active.add(a);
            String assetId = a.optString("assetId", "");
            if (isCrypto(assetId)) {
                if (!cryptoIds.contains(assetId)) cryptoIds.add(assetId);
            } else if ("gold".equals(assetId)) {
                needGold = true;
            } else if ("silver".equals(assetId)) {
                needSilver = true;
            } else if ("usdidr".equals(assetId)) {
                needFx = true;
            }
        }
        if (active.isEmpty()) {
            return false;
        }

        Map<String, Double> prices = new HashMap<>();
        if (!cryptoIds.isEmpty()) fetchCrypto(cryptoIds, prices);
        if (needGold) fetchMetal("gold", "XAU", prices);
        if (needSilver) fetchMetal("silver", "XAG", prices);
        if (needFx) fetchFx(prices);

        boolean changed = false;
        boolean anyActiveLeft = false;
        for (JSONObject alarm : active) {
            String assetId = alarm.optString("assetId", "");
            Double price = prices.get(assetId);
            if (price == null || Double.isNaN(price) || price <= 0) {
                anyActiveLeft = true;
                continue;
            }
            if ("step".equals(alarm.optString("mode"))) {
                // Alarm langkah tetap aktif sesudah notifikasi; state
                // bucket/level terakhir persisten di SharedPreferences.
                anyActiveLeft = true;
                if (stepAlarmTransition(alarm, price)) changed = true;
                continue;
            }
            double target = alarm.optDouble("targetUsd", Double.NaN);
            if (Double.isNaN(target) || target <= 0) {
                anyActiveLeft = true;
                continue;
            }
            boolean hit = "above".equals(alarm.optString("condition"))
                ? price >= target
                : price <= target;
            if (!hit) {
                anyActiveLeft = true;
                continue;
            }
            alarm.put("status", "triggered");
            alarm.put("triggeredAt", isoNow());
            alarm.put("triggeredPrice", price.doubleValue());
            changed = true;
            notifyAlarm(alarm, price);
        }
        if (changed) writeAlarms(alarms);
        return anyActiveLeft;
    }

    /**
     * Mirror stepAlarmTransition di app.js. Ambang = angka bulat
     * kelipatan $1.000 terdekat dari harga asli (gaya Bitget/Trust
     * Wallet). Level sama + arah sama tidak pernah diulang.
     */
    private boolean stepAlarmTransition(JSONObject alarm, double price) throws Exception {
        double step = alarm.optDouble("stepUsd", Double.NaN);
        if (Double.isNaN(step) || step <= 0) return false;
        if (step == 500) {
            // Migrasi tangga $500 -> ambang bulat $1.000 gaya bursa:
            // jangkar ulang diam-diam, level lama tidak bunyi lagi.
            step = 1000;
            alarm.put("stepUsd", 1000);
            alarm.put("preset", "btc-round-1000");
            alarm.put("lastPrice", price);
            alarm.put("lastBucket", (long) Math.floor(price / step + 1e-9));
            alarm.put("lastNotifiedLevel", JSONObject.NULL);
            alarm.put("lastNotifiedDirection", JSONObject.NULL);
            alarm.put("lastNotifiedUpLevel", JSONObject.NULL);
            alarm.put("lastNotifiedDownLevel", JSONObject.NULL);
            alarm.put("stateUpdatedAt", System.currentTimeMillis());
            return true;
        }
        long now = System.currentTimeMillis();
        long bucket = (long) Math.floor(price / step + 1e-9);
        if (alarm.isNull("lastPrice") || Double.isNaN(alarm.optDouble("lastPrice", Double.NaN))) {
            alarm.put("lastPrice", price);
            alarm.put("lastBucket", bucket);
            alarm.put("stateUpdatedAt", now);
            return true;
        }
        boolean changed = false;
        // Level sama + arah sama tidak pernah diulang (anti spam osilasi).
        double lastNotifiedUp = alarm.isNull("lastNotifiedUpLevel")
            ? Double.NaN : alarm.optDouble("lastNotifiedUpLevel", Double.NaN);
        double lastNotifiedDown = alarm.isNull("lastNotifiedDownLevel")
            ? Double.NaN : alarm.optDouble("lastNotifiedDownLevel", Double.NaN);
        double prev = alarm.optDouble("lastPrice");
        String direction = alarm.optString("direction", "up");
        String eventDirection = null;
        double eventLevel = Double.NaN;
        int crossedCount = 0;
        if (price > prev) {
            double firstUp = (Math.floor(prev / step + 1e-9) + 1) * step;
            if (price >= firstUp) {
                double levelUp = Math.floor(price / step + 1e-9) * step;
                if (("up".equals(direction) || "both".equals(direction))
                        && levelUp != lastNotifiedUp) {
                    eventDirection = "up";
                    eventLevel = levelUp;
                    crossedCount = Math.max(1,
                        (int) Math.round((levelUp - firstUp) / step) + 1);
                }
            }
        } else if (price < prev) {
            double firstDown = (Math.ceil(prev / step - 1e-9) - 1) * step;
            if (firstDown > 0 && price <= firstDown) {
                double levelDown = Math.ceil(price / step - 1e-9) * step;
                if (("down".equals(direction) || "both".equals(direction))
                        && levelDown != lastNotifiedDown) {
                    eventDirection = "down";
                    eventLevel = levelDown;
                    crossedCount = Math.max(1,
                        (int) Math.round((firstDown - levelDown) / step) + 1);
                }
            }
        }
        if (alarm.isNull("lastBucket") || alarm.optLong("lastBucket", Long.MIN_VALUE) != bucket) {
            changed = true;
        }
        alarm.put("lastPrice", price);
        alarm.put("lastBucket", bucket);
        if (eventDirection != null) {
            alarm.put("lastNotifiedLevel", eventLevel);
            alarm.put("lastNotifiedDirection", eventDirection);
            alarm.put("up".equals(eventDirection)
                ? "lastNotifiedUpLevel" : "lastNotifiedDownLevel", eventLevel);
            alarm.put("lastStepAt", isoNow());
            alarm.put("lastStepPrice", price);
            alarm.put("lastStepLevel", eventLevel);
            changed = true;
            notifyStepAlarm(alarm, eventLevel, price, eventDirection, crossedCount);
        }
        if (changed) alarm.put("stateUpdatedAt", now);
        return changed;
    }

    private boolean isCrypto(String assetId) {
        return "bitcoin".equals(assetId) || "ethereum".equals(assetId)
            || "solana".equals(assetId) || "binancecoin".equals(assetId)
            || "hyperliquid".equals(assetId) || "ripple".equals(assetId);
    }

    private void fetchCrypto(List<String> ids, Map<String, Double> prices) {
        try {
            StringBuilder joined = new StringBuilder();
            for (String id : ids) {
                if (joined.length() > 0) joined.append(",");
                joined.append(id);
            }
            JSONObject raw = fetchJson(
                "https://api.coingecko.com/api/v3/simple/price?ids=" + joined + "&vs_currencies=usd");
            for (String id : ids) {
                JSONObject row = raw.optJSONObject(id);
                if (row == null) continue;
                double price = row.optDouble("usd", Double.NaN);
                if (!Double.isNaN(price) && price > 0) prices.put(id, price);
            }
        } catch (Exception e) {
            // harga kripto dianggap tidak ada putaran ini
        }
    }

    private void fetchMetal(String assetId, String code, Map<String, Double> prices) {
        try {
            JSONObject raw = fetchJson("https://api.gold-api.com/price/" + code);
            double price = raw.optDouble("price", Double.NaN);
            if (!Double.isNaN(price) && price > 0) prices.put(assetId, price);
        } catch (Exception e) {
            // abaikan
        }
    }

    private void fetchFx(Map<String, Double> prices) {
        try {
            JSONObject raw = fetchJson(
                "https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR");
            JSONObject rates = raw.optJSONObject("rates");
            if (rates == null) return;
            double rate = rates.optDouble("IDR", Double.NaN);
            // Validasi sama seperti JS: kurs masuk akal ribuan Rupiah per $1.
            if (!Double.isNaN(rate) && rate > 1000 && rate < 100000) {
                prices.put("usdidr", rate);
            }
        } catch (Exception e) {
            // abaikan
        }
    }

    private JSONObject fetchJson(String url) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("User-Agent", "Plenger/1.2.4 Android");
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            InputStream in = conn.getInputStream();
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(in, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line);
            reader.close();
            return new JSONObject(sb.toString());
        } finally {
            conn.disconnect();
        }
    }

    private String isoNow() {
        SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        return fmt.format(new Date());
    }

    /* ================= Format uang (selaras fmtUsd/fmtIdr di app.js) ================= */

    private String alarmMoney(String assetId, double value) {
        if (Double.isNaN(value)) return "—";
        return "usdidr".equals(assetId) ? fmtIdr(value) : fmtUsd(value);
    }

    private String fmtUsd(double value) {
        if (value >= 1000) {
            NumberFormat fmt = NumberFormat.getNumberInstance(new Locale("id", "ID"));
            fmt.setMaximumFractionDigits(0);
            return "$" + fmt.format(value);
        }
        int digits = value >= 10 ? 2 : value >= 1 ? 3 : 4;
        NumberFormat fmt = NumberFormat.getNumberInstance(Locale.US);
        fmt.setMinimumFractionDigits(digits);
        fmt.setMaximumFractionDigits(digits);
        return "$" + fmt.format(value);
    }

    private String fmtIdr(double value) {
        NumberFormat fmt = NumberFormat.getNumberInstance(new Locale("id", "ID"));
        fmt.setMaximumFractionDigits(0);
        return "Rp" + fmt.format(value);
    }
}
