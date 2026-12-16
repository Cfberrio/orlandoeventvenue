import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { readFileSync } from "fs";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { staticPages } from "./scripts/static-pages-plugin";

// OEV Ops iOS build (phase 5): `bun run mobile:build` sets
// OEV_BUILD_TARGET=mobile. Output goes to dist-mobile/ (Capacitor's webDir) and
// the Lovable-generated Supabase client is swapped for the native one, whose
// sessions live in app storage. The website build (what Lovable publishes) is
// unchanged: no target, no extra alias, default outDir.
const isMobileBuild = process.env.OEV_BUILD_TARGET === "mobile";
const GOOGLE_FONT_IMPORT = /^@import url\("(https:\/\/fonts\.googleapis\.com\/[^"]+)"\);\n?/gm;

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
    // The app draws under the status bar (contentInset handles the top); the
    // public site keeps its viewport, so its safe-area CSS stays at 0.
    // maximum-scale/user-scalable: iOS zooms into any focused field under 16px
    // and never zooms back out, and Capacitor cuts a pinch off halfway; both
    // left the page stuck at an odd scale. WKWebView honors these, Safari does not.
    isMobileBuild && {
      name: "oev-mobile-viewport",
      transformIndexHtml: (html: string) =>
        html.replace(
          'content="width=device-width, initial-scale=1.0"',
          'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"',
        ),
    },
    // src/index.css @imports Google Fonts, and a stylesheet waits for its
    // imports: on a slow or dead connection the app showed raw, unstyled pages
    // wider than the phone. The app ships its CSS without them and loads the
    // same fonts on the side; until they arrive the system font is used.
    isMobileBuild && {
      name: "oev-mobile-fonts",
      enforce: "pre" as const,
      transform: (code: string, id: string) =>
        id.split("?")[0].endsWith("/src/index.css") ? { code: code.replace(GOOGLE_FONT_IMPORT, ""), map: null } : undefined,
      transformIndexHtml: () =>
        [...readFileSync(path.resolve(__dirname, "./src/index.css"), "utf8").matchAll(GOOGLE_FONT_IMPORT)].map(([, href]) => ({
          tag: "link",
          attrs: { rel: "stylesheet", href, media: "print", onload: "this.media='all'" },
          injectTo: "head" as const,
        })),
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
