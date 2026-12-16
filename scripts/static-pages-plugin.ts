/**
 * Vite build plugin: after the website bundle is written, writes one HTML file
 * per event page (src/prerender/staticPages.tsx) with its own title, canonical
 * and content. Same approach as Cheese To Share.
 *
 * Each page is written twice, because static hosts resolve clean URLs
 * differently: `slug/index.html` and `slug.html`. Any other path keeps the
 * normal SPA fallback. Fails the build if a page cannot be written.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createServer, type Plugin, type ResolvedConfig } from "vite";
import { injectStaticPage } from "./inject-static-page";

export function staticPages(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "oev-static-pages",
    apply: "build",
    configResolved(resolved) {
      config = resolved;
    },
    async closeBundle() {
      const outDir = path.resolve(config.root, config.build.outDir);
      const server = await createServer({
        configFile: false,
        root: config.root,
        logLevel: "error",
        resolve: { alias: config.resolve.alias },
        esbuild: { jsx: "automatic" },
        server: { middlewareMode: true, hmr: false, watch: null },
        appType: "custom",
        optimizeDeps: { noDiscovery: true, include: [] },
      });
      try {
        const mod = (await server.ssrLoadModule(
          "/src/prerender/staticPages.tsx",
        )) as typeof import("../src/prerender/staticPages");
        const template = await fs.readFile(path.join(outDir, "index.html"), "utf8");
        const pages = mod.renderStaticPages();
        for (const page of pages) {
          const html = injectStaticPage(template, page);
          const slug = page.path.replace(/^\//, "");
          await fs.mkdir(path.join(outDir, slug), { recursive: true });
          await fs.writeFile(path.join(outDir, slug, "index.html"), html);
          await fs.writeFile(path.join(outDir, `${slug}.html`), html);
        }
        config.logger.info(`[oev-static-pages] wrote ${pages.map((p) => p.path).join(", ")}`);
      } finally {
        await server.close();
      }
    },
  };
}
