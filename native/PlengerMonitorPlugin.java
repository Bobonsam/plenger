package id.bobonsam.plenger;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Plugin Capacitor kustom rantai exact alarm Plenger.
 * start() menjadwalkan cek harga pertama ~1 detik lagi lalu berantai
 * sekitar tiap 45 detik; stop() membatalkan rantai. TIDAK ada foreground
 * service dan TIDAK ada notifikasi pantauan persisten — notifikasi hanya
 * muncul saat target alarm kena.
 */
@CapacitorPlugin(name = "PlengerMonitor")
public class PlengerMonitorPlugin extends Plugin {

    private JSObject statusObject(Context context, boolean exactUsed) {
        JSObject result = new JSObject();
        result.put("exactAlarmAllowed", PriceAlarmScheduler.canScheduleExactAlarms(context));
        result.put("exactAlarmUsed", exactUsed);
        result.put("batteryOptimizationIgnored",
            PriceAlarmScheduler.isIgnoringBatteryOptimizations(context));
        boolean notificationsAllowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notificationsAllowed = ContextCompat.checkSelfPermission(
                context, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        NotificationManager nm =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && !nm.areNotificationsEnabled()) notificationsAllowed = false;
        result.put("notificationsAllowed", notificationsAllowed);
        result.put("summaryNextAt", PriceAlarmScheduler.summaryNextAt(context));
        result.put("summaryIntervalMs", PriceAlarmScheduler.SUMMARY_INTERVAL_MS);
        return result;
    }

    @PluginMethod
    public void start(PluginCall call) {
        try {
            Context context = getContext();
            PriceAlarmScheduler.ensureSummaryScheduled(context);
            boolean exactUsed = PriceAlarmScheduler.scheduleNext(context, 1_000L);
            call.resolve(statusObject(context, exactUsed));
        } catch (Exception e) {
            call.reject("Gagal menjadwalkan pantauan alarm: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            Context context = getContext();
            // stop() hanya menghentikan rantai alarm BTC; ringkasan
            // koin tiap 4 jam tetap jalan.
            PriceAlarmScheduler.ensureSummaryScheduled(context);
            PriceAlarmScheduler.cancel(context);
            NotificationManager nm =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(41001); // sisa notif persisten v1.1.0
            call.resolve(statusObject(context, false));
        } catch (Exception e) {
            call.reject("Gagal menghentikan pantauan alarm: " + e.getMessage());
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        try {
            Context context = getContext();
            call.resolve(statusObject(context,
                PriceAlarmScheduler.canScheduleExactAlarms(context)));
        } catch (Exception e) {
            call.reject("Gagal membaca status pantauan alarm: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        try {
            PriceAlarmScheduler.openExactAlarmSettings(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal membuka pengaturan alarm tepat waktu: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            PriceAlarmScheduler.openBatterySettings(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal membuka pengaturan baterai: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            PriceAlarmScheduler.openAppSettings(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal membuka pengaturan aplikasi: " + e.getMessage());
        }
    }
}
