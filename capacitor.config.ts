import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "id.bobonsam.plenger",
  appName: "Plenger",
  webDir: "www",
  backgroundColor: "#0a0f0d",
  plugins: {
    // HTTP native: Yahoo Finance (chart emas/perak) tidak memberi CORS,
    // jadi request-nya harus lewat jalur native, bukan fetch WebView.
    CapacitorHttp: {
      enabled: true,
    },
    LocalNotifications: {
      smallIcon: "ic_notification",
      iconColor: "#B44DFF",
    },
  },
};

export default config;
