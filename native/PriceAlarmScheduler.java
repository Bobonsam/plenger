package id.bobonsam.plenger;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

/**
 * Rantai exact alarm Plenger: cek harga sekitar tiap 45 detik tanpa
 * foreground service dan tanpa notifikasi pantauan persisten.
 *
 * Pilihan izin: SCHEDULE_EXACT_ALARM (diberikan bobon lewat Settings),
 * bukan USE_EXACT_ALARM. USE_EXACT_ALARM memang otomatis di Android 13+,
 * tetapi peruntukannya dibatasi untuk aplikasi alarm/kalender; untuk APK
 * sideload ini jalur yang jujur adalah izin exact alarm biasa + UI yang
 * mengarahkan ke Settings bila belum diizinkan. Bila izin ditolak, fallback
 * setAndAllowWhileIdle tetap menjadwalkan cek, tetapi waktunya tidak
 * dijamin 45 detik (bisa tertunda Doze/baterai Xiaomi).
 */
public final class PriceAlarmScheduler {

    public static final long INTERVAL_MS = 45_000L;
    private static final int REQUEST_CODE = 41002;

    private PriceAlarmScheduler() {}

    private static PendingIntent pendingIntent(Context context) {
        Intent intent = new Intent(context, PriceAlarmReceiver.class);
        intent.setAction("id.bobonsam.plenger.CHECK_PRICE_ALARMS");
        return PendingIntent.getBroadcast(
            context, REQUEST_CODE, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static boolean canScheduleExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    public static boolean isIgnoringBatteryOptimizations(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    /** Jadwalkan cek berikutnya; return true bila exact alarm dipakai. */
    public static boolean scheduleNext(Context context, long delayMs) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        long triggerAt = System.currentTimeMillis() + Math.max(1_000L, delayMs);
        PendingIntent pi = pendingIntent(context);
        if (canScheduleExactAlarms(context)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pi);
            }
            return true;
        }
        // Fallback jujur tanpa izin exact: tetap jalan, waktu tidak dijamin.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        } else {
            am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        }
        return false;
    }

    public static void cancel(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pendingIntent(context));
    }

    public static void openExactAlarmSettings(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
        Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
        intent.setData(android.net.Uri.parse("package:" + context.getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }

    public static void openBatterySettings(Context context) {
        Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }

    public static void openAppSettings(Context context) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(android.net.Uri.parse("package:" + context.getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }
}
