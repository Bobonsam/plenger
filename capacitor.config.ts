import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "id.bobonsam.plenger",
  appName: "Plenger",
  webDir: "www",
  backgroundColor: "#0a0f0d",
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_notification",
      iconColor: "#B44DFF",
    },
  },
};

export default config;
