// Public guide at /guides/gmc-misrepresentation-shopify: what Google's Merchant Center help pages list
// for a store's website, and where each item lives in Shopify. Every quote was checked against the
// linked Google page on 2026-11-23 (keep quotes short and re-check them when you edit this page).
// Words we never use here: get reinstated, fix your suspension, guaranteed, approval chance.
import type { ReactNode } from "react";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { Link, useLoaderData } from "react-router";

import { Icon, type IconName } from "../../components/site/Icon";
import { SiteShell, cx } from "../../components/site/SiteShell";
import site from "../../components/site/site.module.css";
import { FIX, REF } from "../../engine/refs";
import { legacyHostRedirect, siteOrigin } from "../../lib/site.server";

import styles from "./styles.module.css";

const TITLE = "Shopify GMC misrepresentation: what Google's help pages list";
const DESCRIPTION =
  "A checklist for Shopify stores from Google Merchant Center's own help pages, with the Shopify admin path for each fix and what to know before you request a review.";
const CHECKED_ON = "2026-11-23";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const moved = legacyHostRedirect(request);
  if (moved) throw moved;
  return { canonical: `${siteOrigin(request)}/guides/gmc-misrepresentation-shopify` };
};

export const meta: MetaFunction<typeof loader> = ({ loaderData }) => [
  { title: `${TITLE} – Fixlog` },
  { name: "description", content: DESCRIPTION },
  ...(loaderData ? [{ tagName: "link", rel: "canonical", href: loaderData.canonical }] : []),
  { property: "og:title", content: TITLE },
  { property: "og:description", content: DESCRIPTION },
  { property: "og:type", content: "article" },
  ...(loaderData
    ? [
        {
          "script:ld+json": {
            "@context": "https://schema.org",
            "@type": "Article",
            headline: TITLE,
            description: DESCRIPTION,
            dateModified: CHECKED_ON,
            mainEntityOfPage: loaderData.canonical,
            publisher: { "@type": "Organization", name: "Fixlog" },
          },
        },
      ]
    : []),
];

function Source({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
      <span className={site.srOnly}> (opens in a new tab)</span>
    </a>
  );
}

/** A Shopify admin or Merchant Center path, set apart from the sentence around it. */
function P({ children }: { children: ReactNode }) {
  return <span className={site.pathInline}>{children}</span>;
}

const ITEMS = [
  { id: "contact", title: "Contact details" },
  { id: "refunds", title: "Return and refund policy" },
  { id: "business-name", title: "One business name everywhere" },
  { id: "about", title: "About page and social links" },
  { id: "placeholders", title: "Placeholder text and broken links" },
  { id: "prices", title: "Prices on product pages" },
  { id: "open-store", title: "The store has to be open" },
] as const;

type ItemId = (typeof ITEMS)[number]["id"];

function Item({
  id,
  children,
  todo,
  todoTitle = "In Shopify",
  todoIcon = "store",
}: {
  id: ItemId;
  children: ReactNode;
  todo: ReactNode[];
  todoTitle?: string;
  todoIcon?: IconName;
}) {
  const n = ITEMS.findIndex((i) => i.id === id) + 1;
  const title = ITEMS[n - 1].title;
  return (
    <section id={id} className={styles.item} aria-labelledby={`${id}-title`}>
      <div className={styles.itemHead}>
        <span className={styles.itemNum} aria-hidden="true">
          {n}
        </span>
        <h2 id={`${id}-title`} className={styles.itemTitle}>
          <span className={site.srOnly}>{n}. </span>
          {title}
        </h2>
      </div>
      <div className={styles.itemBody}>{children}</div>
      <div className={styles.todo}>
        <p className={styles.todoTitle}>
          <Icon name={todoIcon} size={18} />
          {todoTitle}
        </p>
        <ul className={styles.todoList}>
          {todo.map((t, i) => (
            <li key={i}>
              <Icon name="chevronRight" size={18} />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default function Guide() {
  useLoaderData<typeof loader>(); // canonical URL for meta only
  return (
    <SiteShell current="guide">
      <header className={styles.hero}>
        <div className={site.container}>
          <nav aria-label="Breadcrumb">
            <ol className={styles.crumbs}>
              <li>
                <Link to="/scan">Fixlog</Link>
              </li>
              <li>
                <span aria-current="page">Guide</span>
              </li>
            </ol>
          </nav>
          <div className={styles.heroInner}>
            <h1 className={styles.h1}>{TITLE}, and where to fix each item in Shopify</h1>
            <p className={styles.lede}>
              A Merchant Center suspension notice is short. Google&apos;s help pages are more specific about what a
              store&apos;s website should show. Below is each item, the Google page it comes from, and the Shopify
              setting that controls it. Only Google decides on reviews; this list covers the website side, not your
              product feed or account verification.
            </p>
            <ul className={styles.meta}>
              <li>
                <Icon name="clock" size={16} />
                Checked against Google&apos;s help pages on {CHECKED_ON}
              </li>
              <li>
                <Icon name="clipboard" size={16} />
                {ITEMS.length} items
              </li>
            </ul>
          </div>
        </div>
      </header>

      <div className={styles.body}>
        <div className={cx(site.container, styles.layout)}>
          <nav className={styles.toc} aria-labelledby="toc-title">
            <p id="toc-title" className={styles.tocTitle}>
              On this page
            </p>
            <ol className={styles.tocList}>
              {ITEMS.map((item, i) => (
                <li key={item.id}>
                  <a href={`#${item.id}`}>
                    <span className={styles.tocNum} aria-hidden="true">
                      {i + 1}
                    </span>
                    {item.title}
                  </a>
                </li>
              ))}
              <li>
                <a href="#before-review">
                  <span className={styles.tocNum} aria-hidden="true">
                    <Icon name="clock" size={14} />
                  </span>
                  Before you request a review
                </a>
              </li>
            </ol>
          </nav>

          <article className={styles.article}>
            <Item
              id="contact"
              todo={[
                <>
                  Create a Contact page: <P>{FIX.pages}</P>. Link it in the header or footer: <P>{FIX.navigation}</P>.
                </>,
                <>
                  Show the same email, phone and address that Merchant Center has (<P>{FIX.gmcBusinessInfo}</P>),
                  written the same way.
                </>,
              ]}
            >
              <p>
                Google&apos;s <Source href={REF.editorial}>editorial requirements</Source> ask you to &quot;provide
                clear, accessible contact details on your online store.&quot; Its{" "}
                <Source href={REF.businessInfo}>business information page</Source> also asks you to include your domain
                name in the customer service email field in Merchant Center.
              </p>
            </Item>

            <Item
              id="refunds"
              todo={[
                <>
                  Edit the policy in <P>{FIX.refund}</P>. State the number of days, how to send items back, who pays
                  return shipping, and when refunds are issued.
                </>,
                <>
                  Link the policy in your footer menu: <P>{FIX.navigation}</P>.
                </>,
              ]}
            >
              <p>
                The <Source href={REF.editorial}>same page</Source> asks you to outline return conditions, including
                &quot;acceptable timeframes, return methods, associated shipping fees&quot; and how refunds are
                processed.
              </p>
            </Item>

            <Item
              id="business-name"
              todo={[
                <>
                  Use one exact name in Merchant Center, your store name (<P>{FIX.storeDetails}</P>), the footer and
                  your policies. &quot;ABC Company&quot; in Merchant Center but &quot;abccompany.com&quot; on the site
                  is a mismatch.
                </>,
              ]}
            >
              <p>
                Google&apos;s <Source href={REF.trust}>trust page</Source> says to &quot;provide the official business
                name that you use across the web.&quot; Its <Source href={REF.businessName}>business name rules</Source>{" "}
                also limit what the name in Merchant Center may contain.
              </p>
            </Item>

            <Item
              id="about"
              todo={[
                <>
                  Add an About page that says who runs the store: <P>{FIX.pages}</P>.
                </>,
                <>
                  Check the social icons in your theme (<P>{FIX.theme}</P>) and fix any that still point to a theme
                  default or to an empty profile.
                </>,
              ]}
            >
              <p>
                The <Source href={REF.trust}>trust page</Source> also suggests an &quot;about us&quot; page and linking
                your social media profiles. The <Source href={REF.websiteFix}>store functionality page</Source> says to
                &quot;check that your social media pages are linked correctly on your website.&quot;
              </p>
            </Item>

            <Item
              id="placeholders"
              todo={[
                <>
                  Open each theme section (<P>{FIX.theme}</P>) and replace default text such as &quot;Talk about your
                  brand&quot;.
                </>,
                <>
                  Click every header and footer link (<P>{FIX.navigation}</P>) and fix any that fail or land on the home
                  page.
                </>,
                <>
                  Check your policies for template text left in brackets (<P>{FIX.policies}</P>).
                </>,
              ]}
            >
              <p>
                Google&apos;s <Source href={REF.websiteFix}>store functionality page</Source> says to check your site
                for &quot;Lorem Ipsum&quot; text or default template images, and that links shouldn&apos;t lead to 404
                errors or redirect back to the home page instead of the intended destination.
              </p>
            </Item>

            <Item
              id="prices"
              todoTitle="To check"
              todoIcon="search"
              todo={[
                <>
                  Test a product page with Google&apos;s{" "}
                  <Source href="https://search.google.com/test/rich-results">Rich Results Test</Source>: the price in
                  the structured data should equal the price shown on the page.
                </>,
                <>
                  If a price app or theme script changes prices after the page loads, check what the page shows before
                  it runs.
                </>,
              ]}
            >
              <p>
                Google&apos;s <Source href={REF.priceMismatch}>price mismatch page</Source> says data passed with
                JavaScript after the page is loaded will trigger an error.
              </p>
            </Item>

            <Item
              id="open-store"
              todo={[
                <>
                  Turn off password protection before you request a review: <P>{FIX.preferences}</P>.
                </>,
              ]}
            >
              <p>A password page means visitors, including Google, can&apos;t see your products or policies.</p>
            </Item>

            <section id="before-review" className={styles.before} aria-labelledby="before-review-title">
              <h2 id="before-review-title" className={styles.beforeTitle}>
                <Icon name="clock" size={22} />
                Before you click &quot;Request review&quot;
              </h2>
              <p>
                Google&apos;s <Source href={REF.requestReview}>review page</Source> says to &quot;wait 7 business
                days&quot; and that &quot;the review may take up to 2 weeks to complete.&quot; If issues aren&apos;t
                resolved by the second review attempt, a one-week cool-down may begin, and &quot;the cool down period
                may increase with each unsuccessful review.&quot; So fix everything you can first, keep a dated list of
                what you changed, and request once.
              </p>
            </section>

            <section className={styles.cta} aria-labelledby="guide-cta-title">
              <div className={styles.ctaCopy}>
                <h2 id="guide-cta-title" className={styles.ctaTitle}>
                  Check your store against this list
                </h2>
                <p>
                  Fixlog&apos;s free check reads your public pages and shows every finding with the Google page it comes
                  from and where to fix it in Shopify. It can&apos;t tell you whether Google will reinstate you.
                </p>
              </div>
              <Link to="/scan#scan" className={cx(site.btn, site.btnInverse, site.btnLg)}>
                Check my store for free
                <Icon name="arrowRight" />
              </Link>
            </section>

            <p className={styles.footnote}>
              Independent guide, not affiliated with Google. Google alone decides on reviews and reinstatement. Quotes
              are from the linked Google pages as read on {CHECKED_ON}; Google may change them.
            </p>
          </article>
        </div>
      </div>
    </SiteShell>
  );
}
