import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { staticPages } from "./scripts/static-pages-plugin";

// OEV Ops app build (phase 5): `bun run mobile:build` sets
// OEV_BUILD_TARGET=mobile. Output goes to dist-mobile/ (Capacitor's webDir) and
// the Lovable-generated Supabase client is swapped for the native one, whose
// sessions live in app storage. The website build (what Lovable publishes) is
// unchanged: no target, no extra alias, default outDir.
const isMobileBuild = process.env.OEV_BUILD_TARGET === "mobile";
// Android (`mobile:build:android`) keeps the site's viewport: without
// viewport-fit=cover Capacitor pads the web view clear of the system bars,
// which is what contentInset "always" does on iOS. With it, the page would sit
// under the clock.
const isAndroidBuild = isMobileBuild && process.env.OEV_MOBILE_PLATFORM === "android";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    // HTML for the event pages, website only: the iOS app has no marketing pages.
    !isMobileBuild && staticPages(),
    // The iPhone app draws under the status bar (contentInset handles the top); the
    // public site keeps its viewport, so its safe-area CSS stays at 0.
    // maximum-scale/user-scalable: iOS zooms into any focused field under 16px
    // and never zooms back out, and Capacitor cuts a pinch off halfway; both
    // left the page stuck at an odd scale. WKWebView honors these, Safari does not.
    isMobileBuild && !isAndroidBuild && {
      name: "oev-mobile-viewport",
      transformIndexHtml: (html: string) =>
        html.replace(
          'content="width=device-width, initial-scale=1.0"',
          'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"',
        ),
    },
  ].filter(Boolean),
  resolve: {
    alias: [
      // Exact match only: "@/integrations/supabase/types" etc. stay as they are.
      ...(isMobileBuild
        ? [
            {
              find: /^@\/integrations\/supabase\/client$/,
              replacement: path.resolve(__dirname, "./src/integrations/supabase/native-client.ts"),
            },
          ]
        : []),
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
  build: isMobileBuild ? { outDir: "dist-mobile", emptyOutDir: true } : undefined,
}));
