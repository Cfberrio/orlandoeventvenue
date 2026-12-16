/** Pure helper for static-pages-plugin: no Vite import, so tests can load it. */
const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const SITE_URL = "https://orlandoeventvenue.org";

interface Page {
  path: string;
  title: string;
  description: string;
  body: string;
}

/** Replaces exactly one match; a template that changed shape must fail the build, not ship the homepage tags. */
function swap(html: string, pattern: RegExp, value: string): string {
  const found = html.match(new RegExp(pattern.source, "g"))?.length ?? 0;
  if (found !== 1) throw new Error(`index.html: expected 1 match for ${pattern}, found ${found}`);
  return html.replace(pattern, () => value);
}

export function injectStaticPage(template: string, page: Page): string {
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const url = `${SITE_URL}${page.path}`;
  let html = template;
  html = swap(html, /<!--home-shell-->[\s\S]*?<!--\/home-shell-->/, `<div id="root">${page.body}</div>`);
  html = swap(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
  html = swap(html, /<link rel="canonical" href="[^"]*" ?\/?>/, `<link rel="canonical" href="${url}" />`);
  html = swap(html, /<meta property="og:url" content="[^"]*" ?\/?>/, `<meta property="og:url" content="${url}" />`);
  html = swap(html, /<meta name="description" content="[^"]*" ?\/?>/, `<meta name="description" content="${description}" />`);
  for (const attr of ['property="og:title"', 'name="twitter:title"']) {
    html = swap(html, new RegExp(`<meta ${attr} content="[^"]*" ?/?>`), `<meta ${attr} content="${title}" />`);
  }
  for (const attr of ['property="og:description"', 'name="twitter:description"']) {
    html = swap(html, new RegExp(`<meta ${attr} content="[^"]*" ?/?>`), `<meta ${attr} content="${description}" />`);
  }
  return html;
}
