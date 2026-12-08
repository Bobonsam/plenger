package id.bobonsam.plenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Penerima ringkasan harga koin tiap 4 jam: jadwalkan putaran berikutnya
 * dulu (rantai tidak putus walau fetch gagal), lalu ambil harga
 * ETH/SOL/BNB/HYPE/XRP di thread latar dan kirim SATU notifikasi ringkas.
 * Tidak ada notifikasi pantauan persisten.
 */
public class CoinSummaryReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context appContext = context.getApplicationContext();
        // Rantai berikutnya dipasang sebelum fetch: kegagalan jaringan
        // tidak menghentikan jadwal 4 jam berikutnya.
        PriceAlarmScheduler.scheduleNextSummary(appContext);
        final PendingResult pending = goAsync();
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    PriceAlarmChecker.sendCoinSummary(appContext);
                } catch (Exception ignored) {
                    // Fetch gagal: tidak ada notifikasi karangan putaran ini.
                } finally {
                    pending.finish();
                }
            }
        }).start();
    }
}
