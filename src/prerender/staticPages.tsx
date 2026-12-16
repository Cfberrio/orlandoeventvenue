/**
 * Build-time HTML for the event pages (SEO 1dfqjx6yvnb). The site is rendered
 * in the browser, so without this every address returns the homepage title and
 * an empty page to crawlers and link previews that skip JavaScript.
 *
 * Used by scripts/static-pages-plugin.ts (Vite, website build only). React's
 * createRoot() replaces this markup when the app starts.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { EventPageView } from "@/components/events/EventPageView";
import { EVENT_PAGES } from "@/lib/eventPages";

export interface StaticPage {
  path: string;
  title: string;
  description: string;
  body: string;
}

export function renderStaticPages(): StaticPage[] {
  return EVENT_PAGES.map((page) => ({
    path: page.path,
    title: page.title,
    description: page.description,
    body: renderToStaticMarkup(
      <div className="oev">
        <nav className="oev-nav">
          <div className="wrap oev-nav-in">
            <a href="/" className="brand">
              <img src="/favicon.svg" alt="" />
              <span>Orlando Event Venue</span>
            </a>
          </div>
        </nav>
        <main>
          <EventPageView page={page} rates={null} />
        </main>
        <footer className="oev-footer">
          <div className="wrap">
            <p>Orlando Event Venue, 3847 E Colonial Dr, Orlando, FL 32803. 407-974-5979</p>
          </div>
        </footer>
      </div>,
    ),
  }));
}
