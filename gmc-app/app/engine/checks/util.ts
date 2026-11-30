import type { Page, StoreSnapshot } from "../types";
import { extractLinks, type Link } from "../html";

export const ok = (p: Page | undefined): p is Page & { status: 200 } => !!p && p.status === 200;

/**
 * The store didn't answer for this page this time: rate-limited (429), a server error (5xx), or no
 * response. That says nothing about whether the page exists, so checks report "not checked", never "missing".
 */
export const unreadable = (p: Page | undefined): boolean => !!p && (p.status === 0 || p.status === 429 || p.status >= 500);

export const unreadableNote = (p: Page | undefined) =>
  `The store didn't answer for ${p ? pathOf(p) : "this page"} (${p?.status === 429 ? "HTTP 429, too many requests" : p?.status ? `HTTP ${p.status}` : "no response"}), so this wasn't checked. Scan again in a minute.`;

/** The store's language from <html lang>, e.g. "en", "de". Undefined when the home page doesn't say. */
export function storeLanguage(s: StoreSnapshot): string | undefined {
  const html = s.pages.home?.html ?? "";
  return /<html\b[^>]*\blang=["']?([a-z]{2})/i.exec(html)?.[1]?.toLowerCase();
}

export const pathOf = (p: Page) => {
  try {
    return new URL(p.finalUrl ?? p.url).pathname;
  } catch {
    return p.url;
  }
};

/** All links on the home page (any domain), resolved to absolute URLs. */
export function homeLinks(s: StoreSnapshot): Link[] {
  const home = s.pages.home;
  if (!ok(home)) return [];
  return extractLinks(home.html, home.finalUrl ?? home.url);
}

/** Does the home page link to this path (e.g. "/policies/refund-policy")? */
export function homeLinksTo(s: StoreSnapshot, path: string): boolean {
  return homeLinks(s).some((l) => {
    try {
      return new URL(l.href).pathname.replace(/\/+$/, "") === path.replace(/\/+$/, "");
    } catch {
      return false;
    }
  });
}
