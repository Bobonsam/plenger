package id.bobonsam.plenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Penerima rantai exact alarm: cek harga di thread latar (goAsync),
 * kirim notifikasi hanya bila target kena, lalu jadwalkan cek berikutnya
 * sekitar 45 detik bila masih ada alarm aktif. Tidak ada notifikasi
 * pantauan persisten.
 */
public class PriceAlarmReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context appContext = context.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    boolean anyActiveLeft = PriceAlarmChecker.checkOnce(appContext);
                    if (anyActiveLeft) {
                        PriceAlarmScheduler.scheduleNext(
                            appContext, PriceAlarmScheduler.INTERVAL_MS);
                    } else {
                        PriceAlarmScheduler.cancel(appContext);
                    }
                } catch (Exception e) {
                    // Jangan putus rantai karena kegagalan sesaat.
                    try {
                        if (PriceAlarmChecker.hasActiveAlarms(appContext)) {
                            PriceAlarmScheduler.scheduleNext(
                                appContext, PriceAlarmScheduler.INTERVAL_MS);
                        }
                    } catch (Exception ignored) {
                        // abaikan
                    }
                } finally {
                    pending.finish();
                }
            }
        }).start();
    }
}
