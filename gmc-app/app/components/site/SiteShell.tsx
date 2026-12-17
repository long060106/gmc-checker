// Frame for every public page on fixlog.me (/scan, the guide, /privacy and the pages linked from emails):
// skip link, header, footer, and the design tokens in site.module.css. The embedded Shopify app (/app)
// does not use it: it has Polaris. Design notes: docs/site-redesign-brief.md at the repo root.
import type { ReactNode } from "react";
import { Link } from "react-router";

import { LogoMark } from "./Icon";
import s from "./site.module.css";

/** Joins class names, skipping empty ones. */
export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");

export const GUIDE_PATH = "/guides/gmc-misrepresentation-shopify";

type Current = "scan" | "guide" | "privacy" | null;

// In-page links on /scan are hidden on narrow screens: the sections they point to are just below.
const NAV: Array<{ to: string; label: string; page?: Current; wide?: boolean }> = [
  { to: "/scan#how", label: "How it works", wide: true },
  { to: "/scan#checks", label: "What we check", wide: true },
  { to: "/scan#app", label: "Shopify app", wide: true },
  { to: GUIDE_PATH, label: "Guide", page: "guide" },
];

export function Brand({ size = 28 }: { size?: number }) {
  return (
    <Link to="/scan" className={s.brand}>
      <LogoMark size={size} className={s.logo} />
      <span>Fixlog</span>
    </Link>
  );
}

export function SiteShell({ children, current = null }: { children: ReactNode; current?: Current }) {
  return (
    <div className={s.site}>
      <a href="#main" className={s.skipLink}>
        Skip to main content
      </a>
      <header className={s.header}>
        <div className={cx(s.container, s.headerInner)}>
          <Brand />
          <nav aria-label="Main" className={s.nav}>
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={cx(s.navLink, item.wide && s.navWide)}
                aria-current={item.page && item.page === current ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Link to="/scan#scan" className={cx(s.btn, s.btnPrimary, s.btnSm, s.headerCta)}>
            Scan my store
          </Link>
        </div>
      </header>

      <main id="main" tabIndex={-1} className={s.main}>
        {children}
      </main>

      <footer className={s.footer}>
        <div className={s.container}>
          <div className={s.footerGrid}>
            <div className={s.footerBrand}>
              <Brand size={24} />
              <p>
                Free checks of a Shopify store&apos;s public pages against Google Merchant Center&apos;s website rules.
              </p>
            </div>
            <nav aria-label="Product">
              <p className={s.footerTitle}>Product</p>
              <ul className={s.footerLinks}>
                <li>
                  <Link to="/scan#scan">Free store check</Link>
                </li>
                <li>
                  <Link to="/scan#checks">What we check</Link>
                </li>
                <li>
                  <Link to="/scan#app">Shopify app</Link>
                </li>
              </ul>
            </nav>
            <nav aria-label="Resources">
              <p className={s.footerTitle}>Resources</p>
              <ul className={s.footerLinks}>
                <li>
                  <Link to={GUIDE_PATH}>Merchant Center guide</Link>
                </li>
                <li>
                  <Link to="/privacy">Privacy and contact</Link>
                </li>
              </ul>
            </nav>
          </div>
          <div className={s.footerBottom}>
            <p>
              Independent tool, not affiliated with Google or Shopify. Google alone decides on reviews and
              reinstatement. A clean report means the published criteria we check look fine, not that your account will
              be approved.
            </p>
            <p>Fixlog is built by Long Nguyen, an independent developer.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
