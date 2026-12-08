package id.bobonsam.plenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Jadwalkan ulang rantai cek alarm sesudah reboot / update aplikasi. */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? "" : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        Context appContext = context.getApplicationContext();
        // Ringkasan 4 jam selalu dipulihkan sesudah reboot/update.
        PriceAlarmScheduler.ensureSummaryScheduled(appContext);
        if (PriceAlarmChecker.hasActiveAlarms(appContext)) {
            PriceAlarmScheduler.scheduleNext(appContext, 5_000L);
        }
    }
}
