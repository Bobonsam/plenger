package id.bobonsam.plenger;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Plugin Capacitor kustom: start/stop foreground service pantauan harga.
 * Dipanggil dari JS sebagai Capacitor.Plugins.PlengerMonitor.start()/stop().
 * Tanpa server, tanpa Firebase/Blaze — semua jalan di HP.
 */
@CapacitorPlugin(name = "PlengerMonitor")
public class PlengerMonitorPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        try {
            Context context = getContext();
            Intent intent = new Intent(context, PriceMonitorService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal memulai pantauan latar belakang: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            Context context = getContext();
            context.stopService(new Intent(context, PriceMonitorService.class));
            call.resolve();
        } catch (Exception e) {
            call.reject("Gagal menghentikan pantauan latar belakang: " + e.getMessage());
        }
    }
}
