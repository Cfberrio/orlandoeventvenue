import type { CapacitorConfig } from "@capacitor/cli";

// OEV Ops (iOS and Android). The same Vite SPA, built with `bun run mobile:build` into
// dist-mobile/ and bundled in the app (no server.url in a shipped build).
// Live reload, dev only: CAP_SERVER_URL=http://<LAN-IP>:8080 bun run mobile:sync
// Never set it for a build that gets uploaded.
const devServerUrl = process.env.CAP_SERVER_URL;

const config: CapacitorConfig = {
  appId: "com.trellis.oev",
  appName: "OEV Ops",
  webDir: "dist-mobile",
  ...(devServerUrl ? { server: { url: devServerUrl, cleartext: true } } : {}),
  android: {
    // Pinch zoom, as in iOS (accessibility).
    zoomEnabled: true,
  },
  ios: {
    // iOS 27 WKWebView reads env(safe-area-inset-top) as 0 even with
    // viewport-fit=cover; "always" keeps content below the status bar. The
    // bottom inset comes from SceneDelegate's CSS bridge.
    contentInset: "always",
  },
  plugins: {
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};

export default config;
