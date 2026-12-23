// Public web checker at /scan, the home page of fixlog.me. No Shopify auth: anyone can scan a public Shopify storefront.
// Never throws to the user: every failure becomes a friendly message (App Store req 2.1.1 mindset).
// Page frame and design tokens: components/site (SiteShell, site.module.css). Notes: docs/site-redesign-brief.md.
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction, ShouldRevalidateFunction } from "react-router";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  data,
  useActionData,
  useFetcher,
  useLoaderData,
  useNavigation,
  useSearchParams,
} from "react-router";
import { randomBytes } from "node:crypto";

import prisma from "../../db.server";
import { crawlStore, CrawlError } from "../../engine/crawl.server";
import { CHECK_INFO, CHECKS, ENGINE_VERSION, runAll } from "../../engine/run";
import { FIX, REF } from "../../engine/refs";
import { legacyHostRedirect, siteOrigin } from "../../lib/site.server";
import type { Finding, Status } from "../../engine/types";
import { shopKey } from "../../lib/shopkey.server";
import { clientIp, rateLimit } from "../../lib/ratelimit.server";
import { LABELS } from "../../lib/labels";
import { ALL_PASS_NOTE, allPassed, checkSummary, COOLDOWN, REVIEW_TIME } from "../../lib/wording";
import { PASS_DAYS, PASS_PRICE_USD } from "../../lib/pass";
import { Icon, type IconName } from "../../components/site/Icon";
import { GUIDE_PATH, SiteShell, cx } from "../../components/site/SiteShell";
import site from "../../components/site/site.module.css";

import styles from "./styles.module.css";

const TITLE = "Shopify GMC misrepresentation check (free) – Fixlog";
const DESCRIPTION =
  "Free check of a Shopify store against Google Merchant Center's website rules. Every finding links to Google's rule and says where to fix it.";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const moved = legacyHostRedirect(request);
  if (moved) throw moved;
  return { canonical: `${siteOrigin(request)}/scan` };
};

// The loader only returns the canonical URL, so a scan or waitlist post never needs to re-run it.
// This also keeps a scan started on the old host from being redirected away from its result.
export const shouldRevalidate: ShouldRevalidateFunction = ({ formMethod, defaultShouldRevalidate }) =>
  formMethod ? false : defaultShouldRevalidate;

export const meta: MetaFunction<typeof loader> = ({ loaderData }) => [
  { title: TITLE },
  { name: "description", content: DESCRIPTION },
  ...(loaderData ? [{ tagName: "link", rel: "canonical", href: loaderData.canonical }] : []),
  { property: "og:title", content: TITLE },
  { property: "og:description", content: DESCRIPTION },
  { property: "og:type", content: "website" },
  ...(loaderData
    ? [
        {
          "script:ld+json": {
            "@context": "https://schema.org",
            "@type": "WebApplication",
            name: "Fixlog storefront check",
            url: loaderData.canonical,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            description: DESCRIPTION,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          },
        },
      ]
    : []),
];

const GROUP_ORDER = ["Site", "Identity", "Contact", "Policies", "Pricing", "Claims"] as const;

type ScanResult =
  | { intent: "scan"; ok: true; scanId: string; origin: string; findings: Finding[] }
  | { intent: "scan"; ok: false; error: string };
type WaitlistResult = { intent: "waitlist"; ok: true; optedIn: boolean } | { intent: "waitlist"; ok: false; error: string };
type AnswerResult = { intent: "answer"; ok: boolean };
type ActionResult = ScanResult | WaitlistResult | AnswerResult;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Link tag for the 7-day test, e.g. /scan?ref=reddit-ppc. Anything else is dropped. */
const cleanRef = (v: FormDataEntryValue | null) => {
  const r = String(v ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(r) ? r : null;
};
const SUSPENDED = new Set(["yes", "no", "unsure"]);

export async function action({ request }: ActionFunctionArgs) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return data<ActionResult>({ intent: "scan", ok: false, error: "Something went wrong. Please try again." }, { status: 400 });
  }
  const intent = String(form.get("intent") ?? "scan");
  if (intent !== "waitlist" && intent !== "answer") return runScan(request, form);
  // Both write to the database without a sign-in, so they are limited per network like scans.
  if (!rateLimit(`form:${clientIp(request)}`, 30).ok) {
    return intent === "answer"
      ? data<ActionResult>({ intent, ok: false }, { status: 429 })
      : data<ActionResult>({ intent, ok: false, error: "Too many requests from your network. Please try again in a few minutes." }, { status: 429 });
  }
  return intent === "waitlist" ? joinWaitlist(form) : saveAnswer(form);
}

async function runScan(request: Request, form: FormData) {
  const storeUrl = String(form.get("storeUrl") ?? "").slice(0, 300);
  const gmcBusinessName = String(form.get("gmcBusinessName") ?? "").trim().slice(0, 120) || undefined;

  const limit = rateLimit(`scan:${clientIp(request)}`);
  if (!limit.ok) {
    const mins = Math.ceil(limit.retryAfterSec / 60);
    return data<ActionResult>(
      { intent: "scan", ok: false, error: `Too many scans from your network. Try again in about ${mins} minute${mins === 1 ? "" : "s"}.` },
      { status: 429 },
    );
  }

  try {
    const snapshot = await crawlStore(storeUrl);
    const findings = runAll(snapshot, { gmcBusinessName });
    const origin = snapshot.origin ?? storeUrl;
    const results = Object.fromEntries(findings.map((f) => [f.checkId, f.status]));
    const scan = await prisma.scan.create({
      data: {
        shopKey: shopKey(new URL(origin).hostname),
        engineVersion: ENGINE_VERSION,
        results: JSON.stringify(results),
        source: "web",
        gmcNameProvided: Boolean(gmcBusinessName),
      },
    });
    try {
      await prisma.scanContext.create({ data: { scanId: scan.id, channel: cleanRef(form.get("ref")) } });
    } catch (e) {
      console.error("[scan] context not saved", e); // never block the report on stats
    }
    return data<ActionResult>({ intent: "scan", ok: true, scanId: scan.id, origin, findings });
  } catch (e) {
    if (e instanceof CrawlError) return data<ActionResult>({ intent: "scan", ok: false, error: e.message });
    console.error("[scan] unexpected error", e);
    return data<ActionResult>({ intent: "scan", ok: false, error: "We couldn't finish this scan. Please try again in a minute." });
  }
}

/** The two optional questions, saved as soon as they're answered, with or without an email. */
async function saveAnswer(form: FormData) {
  const scanId = String(form.get("scanId") ?? "").slice(0, 40);
  const suspendedRaw = String(form.get("suspended") ?? "");
  const labelRaw = String(form.get("label") ?? "");
  if (!scanId) return data<ActionResult>({ intent: "answer", ok: false }, { status: 400 });
  try {
    const res = await prisma.scanContext.updateMany({
      where: { scanId },
      data: {
        suspended: SUSPENDED.has(suspendedRaw) ? suspendedRaw : null,
        label: labelRaw in LABELS ? labelRaw : null,
      },
    });
    return data<ActionResult>({ intent: "answer", ok: res.count > 0 });
  } catch (e) {
    console.error("[scan] answer not saved", e);
    return data<ActionResult>({ intent: "answer", ok: false });
  }
}

async function joinWaitlist(form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  if (!EMAIL_RE.test(email)) {
    return data<ActionResult>({ intent: "waitlist", ok: false, error: "Please enter a valid email address." }, { status: 400 });
  }
  const suspendedRaw = String(form.get("suspended") ?? "");
  const suspended = suspendedRaw === "yes" ? true : suspendedRaw === "no" ? false : null;
  const labelRaw = String(form.get("label") ?? "");
  const label = labelRaw in LABELS ? labelRaw : null;
  const scanId = String(form.get("scanId") ?? "").slice(0, 40) || null;
  const optedIn = form.get("outcomeOptIn") === "on";
  const outcome = optedIn
    ? { outcomeEmailOptIn: true, outcomeEmailSendAfter: new Date(Date.now() + 14 * 24 * 3600_000), outcomeToken: randomBytes(24).toString("base64url") }
    : { outcomeEmailOptIn: false, outcomeEmailSendAfter: null, outcomeToken: null };

  try {
    const fields = { scanId, suspended, label, priceShown: 2900, ...outcome };
    await prisma.waitlistEntry.upsert({
      where: { email },
      create: { email, ...fields },
      // Never reset `unsubscribed`: anyone can type any address here, so an unsubscribe sticks.
      update: fields,
    });
    return data<ActionResult>({ intent: "waitlist", ok: true, optedIn });
  } catch (e) {
    console.error("[waitlist] save failed", e);
    return data<ActionResult>({ intent: "waitlist", ok: false, error: "We couldn't save that. Please try again." });
  }
}

// ---------------------------------------------------------------- UI

// Same words as the app's badges. Each status always shows its icon and its word, never color alone.
const STATUS: Record<Status, { label: string; icon: IconName }> = {
  fail: { label: "Fix", icon: "xCircle" },
  warn: { label: "Check", icon: "alertTriangle" },
  pass: { label: "Pass", icon: "checkCircle" },
  na: { label: "Not checked", icon: "minusCircle" },
};

type Group = (typeof GROUP_ORDER)[number];

// One line per group for "What the check looks at". Each line only names what that group's checks look at.
const GROUP_META: Record<Group, { icon: IconName; blurb: string }> = {
  Site: {
    icon: "layout",
    blurb: "Your store is open to visitors, with no placeholder text, broken links or empty social links.",
  },
  Identity: {
    icon: "idCard",
    blurb: "Your site uses the same business name as Merchant Center, in a format Google accepts.",
  },
  Contact: { icon: "mail", blurb: "Visitors can find a contact page, an email on your own domain and an About page." },
  Policies: {
    icon: "fileText",
    blurb: "Refund, shipping, privacy and terms pages exist, and policies have no template text left.",
  },
  Pricing: { icon: "tag", blurb: "Prices are in the HTML your store sends, and the structured data matches the page." },
  Claims: {
    icon: "messageAlert",
    blurb: "Product pages make no unreliable claims and show no badges that imply Google endorses you.",
  },
};

const NEEDS_NOTE: Record<string, string> = {
  gmcName: "uses the business name you type above",
  app: "in the Shopify app only",
};

const hostOf = (origin: string) => {
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
};

/** A <details> fold the report's summary tiles can open before jumping to it. */
function openFold(id: string) {
  const el = document.getElementById(id);
  if (el instanceof HTMLDetailsElement) el.open = true;
}

function StatusPill({ status }: { status: Status }) {
  return (
    <span className={cx(site.pill, site[`pill_${status}`])}>
      <Icon name={STATUS[status].icon} size={14} />
      {STATUS[status].label}
    </span>
  );
}

/** "Shopify admin → Settings → Policies; Merchant Center → …" drawn as one small breadcrumb per path. */
function FixPaths({ text }: { text: string }) {
  const paths = text
    .split(/;\s*/)
    .map((p) => p.split(/\s*→\s*/).filter(Boolean))
    .filter((p) => p.length);
  return (
    <div className={styles.fixPaths}>
      {paths.map((segments, i) => (
        <ol key={i} className={site.path}>
          {segments.map((seg, j) => (
            <li key={j}>{seg}</li>
          ))}
        </ol>
      ))}
    </div>
  );
}

function ExternalMark() {
  return (
    <>
      <Icon name="externalLink" size={14} />
      <span className={site.srOnly}> (opens in a new tab)</span>
    </>
  );
}

function FindingCard({ f }: { f: Finding }) {
  const info = CHECK_INFO[f.checkId];
  const showFix = (f.status === "fail" || f.status === "warn") && f.shopifyFix;
  return (
    <li className={cx(styles.finding, styles[`finding_${f.status}`])}>
      <div className={styles.findingHead}>
        <StatusPill status={f.status} />
        <h4 className={styles.findingTitle}>{info?.title ?? f.checkId}</h4>
        <span className={styles.findingMeta}>
          {info?.group ? `${info.group} · ` : null}
          <code>{f.checkId}</code>
        </span>
      </div>
      <dl className={styles.kv}>
        <div className={styles.kvRow}>
          <dt>What we saw</dt>
          <dd className={styles.evidence}>{f.evidence}</dd>
        </div>
        {showFix && (
          <div className={styles.kvRow}>
            <dt>Where to fix</dt>
            <dd>
              <FixPaths text={f.shopifyFix} />
            </dd>
          </div>
        )}
      </dl>
      {f.googleRef && (
        <a className={styles.refLink} href={f.googleRef} target="_blank" rel="noreferrer">
          Google&apos;s rule
          <ExternalMark />
        </a>
      )}
    </li>
  );
}

function FindingGroup({
  id,
  status,
  title,
  desc,
  items,
}: {
  id: string;
  status: Status;
  title: string;
  desc: string;
  items: Finding[];
}) {
  return (
    <div id={id} className={styles.findingGroup}>
      <div className={styles.findingGroupHead}>
        <h3 className={cx(styles.findingGroupTitle, styles[`tone_${status}`])}>
          <Icon name={STATUS[status].icon} size={22} />
          {title}
          <span className={site.srOnly}>: </span>
          <span className={styles.count}>{items.length}</span>
        </h3>
        <p className={site.small}>{desc}</p>
      </div>
      <ul className={styles.findings}>
        {items.map((f) => (
          <FindingCard key={f.checkId} f={f} />
        ))}
      </ul>
    </div>
  );
}

function Fold({
  id,
  title,
  items,
  open,
  note,
}: {
  id: string;
  title: string;
  items: Finding[];
  open?: boolean;
  note?: string;
}) {
  return (
    <details id={id} className={styles.fold} open={open}>
      <summary className={styles.foldSummary}>
        <h3 className={styles.foldTitle}>
          {title}
          <span className={site.srOnly}>: </span>
          <span className={styles.count}>{items.length}</span>
        </h3>
        <Icon name="chevronDown" className={styles.foldChevron} />
      </summary>
      <div className={styles.foldBody}>
        {note && <p className={site.small}>{note}</p>}
        <ul className={styles.findings}>
          {items.map((f) => (
            <FindingCard key={f.checkId} f={f} />
          ))}
        </ul>
      </div>
    </details>
  );
}

function Report({ origin, findings, scanId }: { origin: string; findings: Finding[]; scanId: string }) {
  const statuses = findings.map((f) => f.status);
  const of = (s: Status) => findings.filter((f) => f.status === s);
  const fails = of("fail");
  const warns = of("warn");
  const passes = of("pass");
  const notChecked = of("na");
  const heading = useRef<HTMLHeadingElement>(null);

  // A new report: move focus (and the view) to its heading, so keyboard and screen reader users land on it too.
  useEffect(() => {
    heading.current?.focus();
  }, [scanId]);

  const tiles: Array<{ status: Status; id: string; label: string; n: number }> = [
    { status: "fail", id: "to-fix", label: "To fix", n: fails.length },
    { status: "warn", id: "to-check", label: "To check", n: warns.length },
    { status: "pass", id: "passed", label: "Passed", n: passes.length },
    { status: "na", id: "not-checked", label: "Not checked", n: notChecked.length },
  ];

  // Same summary sentence as the app (lib/wording checkSummary): the total first, then each status.
  return (
    <section id="report" className={styles.report} aria-labelledby="report-title">
      <div className={styles.reportHead}>
        <p className={site.eyebrow}>
          <Icon name="fileText" size={16} />
          Scan report
        </p>
        <h2 id="report-title" ref={heading} tabIndex={-1} className={styles.reportTitle}>
          Report for {hostOf(origin)}
        </h2>
        <p className={styles.reportSummary}>{checkSummary(statuses)}</p>
      </div>

      <ul className={styles.stats} aria-label="Results by status">
        {tiles.map((t) => {
          const body = (
            <>
              <span className={styles.statLabel}>
                <Icon name={STATUS[t.status].icon} size={16} />
                {t.label}
              </span>
              <span className={styles.statNum}>{t.n}</span>
            </>
          );
          return (
            <li key={t.id}>
              {t.n > 0 ? (
                <a
                  href={`#${t.id}`}
                  className={cx(styles.stat, styles[`stat_${t.status}`])}
                  onClick={() => openFold(t.id)}
                >
                  {body}
                </a>
              ) : (
                <div className={cx(styles.stat, styles.statZero)}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>

      {allPassed(statuses) && (
        <div className={cx(site.callout, site.callout_pass)}>
          <Icon name="checkCircle" />
          <p>{ALL_PASS_NOTE}</p>
        </div>
      )}

      {fails.length > 0 && (
        <FindingGroup
          id="to-fix"
          status="fail"
          title="To fix"
          desc="Start here. Each one says what we saw, where to fix it in Shopify and which Google help page it comes from."
          items={fails}
        />
      )}
      {warns.length > 0 && (
        <FindingGroup
          id="to-check"
          status="warn"
          title="To check"
          desc="These may be fine for your store. Look at each one and decide."
          items={warns}
        />
      )}
      {passes.length > 0 && <Fold id="passed" title="Passed" items={passes} open={fails.length + warns.length === 0} />}
      {notChecked.length > 0 && (
        <Fold
          id="not-checked"
          title="Not checked"
          items={notChecked}
          note="Each one says why it couldn't run. Some need details only you have, like your Merchant Center business name or contact details."
        />
      )}

      <div className={cx(site.callout, site.callout_info)}>
        <Icon name="clock" />
        <p>
          <strong>Before you request a review:</strong> {REVIEW_TIME} {COOLDOWN} Fix everything you can first, then
          request once.
        </p>
      </div>

      <Waitlist scanId={scanId} />
    </section>
  );
}

function Waitlist({ scanId }: { scanId: string }) {
  const fetcher = useFetcher<typeof action>();
  const answers = useFetcher<typeof action>();
  const [suspended, setSuspended] = useState("");
  const [label, setLabel] = useState("");
  const res = fetcher.data as ActionResult | undefined;
  if (res?.intent === "waitlist" && res.ok) return <WaitlistThanks optedIn={res.optedIn} />;

  // Save the answers on change, so they count even if the visitor never leaves an email.
  const save = (next: { suspended?: string; label?: string }) => {
    const s = next.suspended ?? suspended;
    const l = next.label ?? label;
    if (next.suspended !== undefined) setSuspended(s);
    if (next.label !== undefined) setLabel(l);
    answers.submit({ intent: "answer", scanId, suspended: s, label: l }, { method: "post" });
  };
  const busy = fetcher.state !== "idle";

  return (
    <div className={styles.next}>
      <div className={styles.nextCopy}>
        <span className={cx(site.pill, site.pill_info)}>
          <Icon name="clock" size={14} />
          Coming soon to the Shopify App Store
        </span>
        <h3 className={styles.nextTitle}>Next: track your fixes before you request a review</h3>
        <p className={site.muted}>
          The Shopify app (coming soon) takes a snapshot right before you request a review: a fresh scan compared with
          your first one. It turns what changed into a review kit, a dated record you can paste into your review request
          and keep between attempts.
        </p>
        <ul className={styles.ticks}>
          <li>
            <Icon name="check" size={18} />
            <span>
              <strong>Free in the app:</strong> unlimited scans, and the snapshot and review kit for your first review
              request.
            </span>
          </li>
          <li>
            <Icon name="check" size={18} />
            <span>
              <strong>Review Pass: ${PASS_PRICE_USD} once</strong> for a snapshot and kit for every later request, for{" "}
              {PASS_DAYS} days.
            </span>
          </li>
        </ul>
      </div>

      <fetcher.Form method="post" className={styles.nextForm}>
        <input type="hidden" name="intent" value="waitlist" />
        <input type="hidden" name="scanId" value={scanId} />
        <div className={styles.nextFormHead}>
          <p className={styles.nextFormTitle}>Join the waitlist</p>
          <p className={site.small}>
            The app isn&apos;t in the Shopify App Store yet. We&apos;ll email you when it is.
          </p>
        </div>

        <fieldset className={styles.chips}>
          <legend className={site.label}>
            Is your Merchant Center account currently suspended or warned?{" "}
            <span className={site.optional}>(optional)</span>
          </legend>
          <div className={styles.chipRow}>
            {[
              ["yes", "Yes"],
              ["no", "No"],
              ["unsure", "Not sure"],
            ].map(([value, text]) => (
              <label key={value} className={styles.chip}>
                <input
                  type="radio"
                  name="suspended"
                  value={value}
                  className={styles.chipInput}
                  checked={suspended === value}
                  onChange={() => save({ suspended: value })}
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className={site.field}>
          <label htmlFor="wl-label" className={site.label}>
            Which issue does Merchant Center show? <span className={site.optional}>(optional)</span>
          </label>
          <select
            id="wl-label"
            name="label"
            className={site.select}
            value={label}
            onChange={(e) => save({ label: e.currentTarget.value })}
          >
            <option value="">Choose an issue</option>
            {Object.entries(LABELS).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className={site.field}>
          <label htmlFor="wl-email" className={site.label}>
            Email
          </label>
          <input
            id="wl-email"
            type="email"
            name="email"
            required
            autoComplete="email"
            maxLength={254}
            placeholder="you@yourstore.com"
            className={site.input}
          />
        </div>
        <label className={site.checkbox}>
          <input type="checkbox" name="outcomeOptIn" />
          <span>Email me in 14 days to ask how my review went (one question, one click).</span>
        </label>
        {res?.intent === "waitlist" && !res.ok && (
          <div role="alert" className={cx(site.callout, site.callout_fail)}>
            <Icon name="alertTriangle" />
            <p>{res.error}</p>
          </div>
        )}
        <button className={cx(site.btn, site.btnPrimary, site.btnBlock)} type="submit" disabled={busy}>
          {busy ? (
            <>
              <Icon name="loader" className={site.spin} />
              Saving…
            </>
          ) : (
            "Join the waitlist"
          )}
        </button>
        <p className={site.small}>
          We use your email only for the launch email and, if you tick the box, the 14-day question. See our{" "}
          <Link to="/privacy">privacy policy</Link>.
        </p>
      </fetcher.Form>
    </div>
  );
}

function WaitlistThanks({ optedIn }: { optedIn: boolean }) {
  return (
    <div className={cx(site.callout, site.callout_pass, styles.thanks)} role="status">
      <Icon name="checkCircle" size={22} />
      <div>
        <p className={styles.thanksTitle}>You&apos;re on the waitlist.</p>
        <p>
          We&apos;ll email you when the Shopify app is available. Nothing is charged now.
          {optedIn && " In 14 days we'll send one question asking how your review went."}
        </p>
      </div>
    </div>
  );
}

/** Shown while the scan runs. The wait can pass 10 seconds, so say what is happening and count real seconds. */
function ScanProgress({ store }: { store: string }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => setSecs(Math.round((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const host = store
    .trim()
    .replace(/^https?:\/\//i, "")
    .split(/[/?#]/)[0];
  return (
    <div className={styles.progress}>
      <div className={styles.progressHead}>
        <p role="status">Scanning {host || "your store"}…</p>
        <span className={styles.elapsed} aria-hidden="true">
          {secs}s
        </span>
      </div>
      <div className={styles.progressTrack} aria-hidden="true">
        <span className={styles.progressBar} />
      </div>
      <p className={styles.progressText}>
        Reading the home page, contact and about pages, policies and up to 3 product pages. This can take up to 30
        seconds.
      </p>
    </div>
  );
}

function ScanForm({ error }: { error?: string }) {
  const [params] = useSearchParams();
  const nav = useNavigation();
  const scanning = nav.state !== "idle" && nav.formData?.get("intent") === "scan";
  const describedBy = error ? "storeUrl-hint scan-error" : "storeUrl-hint";

  return (
    <Form method="post" id="scan" className={styles.scanCard} aria-label="Scan your store">
      <input type="hidden" name="intent" value="scan" />
      <input type="hidden" name="ref" value={params.get("ref") ?? ""} />
      <div className={site.field}>
        <label htmlFor="storeUrl" className={site.label}>
          Store address
        </label>
        <div className={site.inputIconWrap}>
          <Icon name="globe" size={18} />
          <input
            id="storeUrl"
            name="storeUrl"
            className={site.input}
            required
            placeholder="yourstore.com"
            inputMode="url"
            autoComplete="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={300}
            aria-describedby={describedBy}
          />
        </div>
        <p id="storeUrl-hint" className={site.hint}>
          The address customers visit, like yourstore.com.
        </p>
      </div>
      <div className={site.field}>
        <label htmlFor="gmcBusinessName" className={site.label}>
          Business name in Merchant Center <span className={site.optional}>(optional)</span>
        </label>
        <input
          id="gmcBusinessName"
          name="gmcBusinessName"
          className={site.input}
          placeholder="e.g. ABC Company"
          maxLength={120}
          autoComplete="organization"
          aria-describedby="gmcName-hint"
        />
        <p id="gmcName-hint" className={site.hint}>
          We check that your site shows the same name. We don&apos;t store it.
        </p>
      </div>
      {error && (
        <div id="scan-error" role="alert" className={cx(site.callout, site.callout_fail)}>
          <Icon name="alertTriangle" />
          <p>{error}</p>
        </div>
      )}
      <button type="submit" className={cx(site.btn, site.btnPrimary, site.btnLg, site.btnBlock)} disabled={scanning}>
        {scanning ? (
          <>
            <Icon name="loader" className={site.spin} />
            Scanning…
          </>
        ) : (
          <>
            Scan my store
            <Icon name="arrowRight" />
          </>
        )}
      </button>
      {scanning ? (
        <ScanProgress store={String(nav.formData?.get("storeUrl") ?? "")} />
      ) : (
        <ul className={styles.micro}>
          <li>
            <Icon name="check" size={16} />
            Free, no sign-up
          </li>
          <li>
            <Icon name="check" size={16} />
            Up to 30 seconds
          </li>
          <li>
            <Icon name="check" size={16} />
            Public pages only
          </li>
        </ul>
      )}
    </Form>
  );
}

// Example findings: real check titles, and the evidence and fix text the engine writes for these results.
const EXAMPLE: Array<{ checkId: string; status: Status; evidence: string; fix?: string }> = [
  {
    checkId: "ABT-01",
    status: "fail",
    evidence: 'No About page found (looked for an "about" link on the home page and /pages/about-us)',
    fix: `${FIX.pages}; ${FIX.navigation}`,
  },
  {
    checkId: "CON-04",
    status: "warn",
    evidence:
      "Only free-mail addresses found (yourstore@gmail.com); Google asks for your own domain in the customer service email",
  },
  { checkId: "RET-01", status: "pass", evidence: "Refund policy loads (412 words) and is linked from the home page" },
];

/** A static picture of what a report looks like, labelled as an example. */
function ExampleReport() {
  const counts: Array<[Status, number, string]> = [
    ["fail", 2, "To fix"],
    ["warn", 3, "To check"],
    ["pass", CHECKS.length - 5, "Passed"],
  ];
  return (
    <figure className={styles.example} aria-labelledby="example-caption">
      <div className={styles.exampleWindow}>
        <div className={styles.exampleBar} aria-hidden="true">
          <span />
          <span />
          <span />
          <span className={styles.exampleUrl}>fixlog.me/scan</span>
        </div>
        <div className={styles.exampleBody}>
          <div className={styles.exampleTop}>
            <div>
              <p className={styles.exampleKicker}>Report for</p>
              <p className={styles.exampleHost}>yourstore.com</p>
            </div>
            <span className={cx(site.pill, site.pill_na)}>Example</span>
          </div>
          <ul className={styles.exampleStats}>
            {counts.map(([status, n, text]) => (
              <li key={status} className={styles[`exampleStat_${status}`]}>
                <span className={styles.exampleStatNum}>{n}</span>
                <span className={styles.exampleStatLabel}>
                  <Icon name={STATUS[status].icon} size={14} />
                  {text}
                </span>
              </li>
            ))}
          </ul>
          <ul className={styles.exampleList}>
            {EXAMPLE.map((e) => (
              <li key={e.checkId} className={cx(styles.exampleRow, styles[`finding_${e.status}`])}>
                <div className={styles.exampleRowHead}>
                  <StatusPill status={e.status} />
                  <span className={styles.exampleRowTitle}>{CHECK_INFO[e.checkId]?.title}</span>
                </div>
                <p className={styles.exampleEvidence}>{e.evidence}</p>
                {e.fix && <FixPaths text={e.fix} />}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <figcaption id="example-caption" className={styles.exampleCaption}>
        Example report. Yours lists all {CHECKS.length} checks, each with the Google page it comes from.
      </figcaption>
    </figure>
  );
}

function TrustStrip() {
  const items: Array<{ icon: IconName; title: string; text: ReactNode }> = [
    {
      icon: "bookOpen",
      title: `${CHECKS.length} checks from Google's help pages`,
      text: "Every finding links to the Merchant Center page it comes from.",
    },
    {
      icon: "code",
      title: "Reads what your store sends",
      text: "The HTML your store sends, before any JavaScript runs.",
    },
    { icon: "store", title: "Free, no sign-up", text: "Nothing to install. Only public pages are read." },
    { icon: "userCheck", title: "Independent", text: "Not affiliated with Google or Shopify. Built by Long Nguyen." },
  ];
  return (
    <section className={styles.trust} aria-label="About this check">
      <ul className={cx(site.container, styles.trustList)}>
        {items.map((it) => (
          <li key={it.title} className={styles.trustItem}>
            <span className={styles.trustIcon}>
              <Icon name={it.icon} />
            </span>
            <span>
              <strong>{it.title}</strong>
              {it.text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HowItWorks() {
  const steps: Array<{ title: string; text: string }> = [
    { title: "Enter your store address", text: "The address customers visit. No account, nothing to install." },
    {
      title: "We read your public pages",
      text: "The home page, contact and about pages, your policies and up to 3 product pages, as the HTML your store sends. We also check the links on your home page.",
    },
    {
      title: "Fix what the report shows",
      text: "Each finding shows what we saw, where to fix it in Shopify and the Google help page it comes from. Then scan again.",
    },
  ];
  return (
    <section id="how" className={site.section} aria-labelledby="how-title">
      <div className={site.container}>
        <div className={site.sectionHead}>
          <p className={site.eyebrow}>How it works</p>
          <h2 id="how-title" className={site.sectionTitle}>
            From store address to a list of fixes
          </h2>
        </div>
        <ol className={styles.steps}>
          {steps.map((s, i) => (
            <li key={s.title} className={styles.step}>
              <span className={styles.stepNum} aria-hidden="true">
                {i + 1}
              </span>
              <h3 className={styles.stepTitle}>{s.title}</h3>
              <p className={site.muted}>{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** The list of checks, from the engine itself, so search engines and visitors see what is covered. */
function WhatWeCheck() {
  const active = CHECKS.map(([id]) => id);
  return (
    <section id="checks" className={cx(site.section, site.sectionAlt)} aria-labelledby="checks-title">
      <div className={site.container}>
        <div className={site.sectionHead}>
          <p className={site.eyebrow}>What the check looks at</p>
          <h2 id="checks-title" className={site.sectionTitle}>
            {active.length} checks, each taken from a Google Merchant Center help page
          </h2>
          <p className={site.sectionLede}>
            They cover the website side of Merchant Center reviews (often labelled &quot;Misrepresentation&quot; or
            &quot;Website needs improvement&quot;), not your product feed or account verification.
          </p>
        </div>
        <div className={styles.groupGrid}>
          {GROUP_ORDER.map((group) => {
            const ids = active.filter((id) => CHECK_INFO[id]?.group === group);
            if (!ids.length) return null;
            const meta = GROUP_META[group];
            return (
              <div key={group} className={styles.groupCard}>
                <div className={styles.groupCardHead}>
                  <span className={styles.groupIcon}>
                    <Icon name={meta.icon} />
                  </span>
                  <div>
                    <h3 className={styles.groupName}>{group}</h3>
                    <p className={styles.groupCount}>
                      {ids.length} check{ids.length === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <p className={styles.groupBlurb}>{meta.blurb}</p>
                <ul className={styles.checkList}>
                  {ids.map((id) => {
                    const info = CHECK_INFO[id];
                    return (
                      <li key={id} className={styles.checkItem}>
                        <span className={styles.checkName}>
                          {info.title}
                          {info.needs ? <span className={styles.checkNeeds}>{NEEDS_NOTE[info.needs]}</span> : null}
                        </span>
                        <a
                          className={styles.checkRef}
                          href={info.ref}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Google's page for "${info.title}" (opens in a new tab)`}
                        >
                          Google
                          <Icon name="externalLink" size={13} />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
        <p className={styles.guideLink}>
          <Link to={GUIDE_PATH}>
            Read the checklist: what Google&apos;s help pages list for Shopify stores, and where to fix each item
            <Icon name="arrowRight" size={16} />
          </Link>
        </p>
      </div>
    </section>
  );
}

/** The next step after a free scan, shown before anyone scans too (feedback round 2, point 12). */
function ShopifyApp() {
  const features: Array<{ icon: IconName; title: string; text: string }> = [
    { icon: "store", title: "The same checks, in your Shopify admin", text: "Unlimited scans while you fix things." },
    {
      icon: "camera",
      title: "A snapshot before each review request",
      text: "Right before you request a review, the app takes a fresh scan and compares it with your first one.",
    },
    {
      icon: "clipboard",
      title: "A review kit you can paste",
      text: "What changed becomes a dated record you can paste into your review request and keep between attempts.",
    },
  ];
  return (
    <section id="app" className={site.section} aria-labelledby="app-title">
      <div className={cx(site.container, styles.appGrid)}>
        <div className={styles.appCopy}>
          <span className={cx(site.pill, site.pill_info)}>
            <Icon name="clock" size={14} />
            Coming soon to the Shopify App Store
          </span>
          <h2 id="app-title" className={site.sectionTitle}>
            After the scan: the Fixlog app for Shopify
          </h2>
          <ul className={styles.features}>
            {features.map((f) => (
              <li key={f.title} className={styles.feature}>
                <span className={styles.featureIcon}>
                  <Icon name={f.icon} />
                </span>
                <div>
                  <h3 className={styles.featureTitle}>{f.title}</h3>
                  <p className={site.muted}>{f.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.plans}>
          <div className={styles.plan}>
            <h3 className={styles.planName}>Free</h3>
            <p className={styles.planPrice}>$0</p>
            <ul className={styles.planList}>
              <li>
                <Icon name="check" size={18} />
                Unlimited scans
              </li>
              <li>
                <Icon name="check" size={18} />
                Snapshot and review kit for your first review request
              </li>
            </ul>
          </div>
          <div className={cx(styles.plan, styles.planFeatured)}>
            <h3 className={styles.planName}>Review Pass</h3>
            <p className={styles.planPrice}>
              ${PASS_PRICE_USD} <span>once, no subscription</span>
            </p>
            <ul className={styles.planList}>
              <li>
                <Icon name="check" size={18} />A snapshot and kit for every later review request
              </li>
              <li>
                <Icon name="check" size={18} />
                Lasts {PASS_DAYS} days
              </li>
            </ul>
          </div>
          <div className={styles.plansNote}>
            <p className={site.small}>
              The app isn&apos;t in the Shopify App Store yet. Scan your store to join the waitlist.
            </p>
            <a href="#scan" className={cx(site.btn, site.btnSecondary)}>
              Scan my store
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

function FaqItem({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className={styles.faqItem}>
      <summary className={styles.faqSummary}>
        <h3 className={styles.faqQuestion}>{q}</h3>
        <Icon name="plus" className={styles.faqIcon} />
      </summary>
      <div className={styles.faqBody}>
        <p>{children}</p>
      </div>
    </details>
  );
}

function Faq() {
  return (
    <section id="faq" className={cx(site.section, site.sectionAlt)} aria-labelledby="faq-title">
      <div className={cx(site.container, styles.faqGrid)}>
        <div className={site.sectionHead}>
          <p className={site.eyebrow}>FAQ</p>
          <h2 id="faq-title" className={site.sectionTitle}>
            Questions
          </h2>
        </div>
        <div className={styles.faq}>
          <FaqItem q="Does a clean report mean Google will reinstate my account?">
            No. Google alone decides. The check covers Google&apos;s published website rules only; a suspension can also
            come from product data, the feed or account verification, which Merchant Center shows in its own issue
            details.
          </FaqItem>
          <FaqItem q="Why read the HTML before JavaScript runs?">
            Google&apos;s{" "}
            <a href={REF.priceMismatch} target="_blank" rel="noreferrer">
              price mismatch help page
              <span className={site.srOnly}> (opens in a new tab)</span>
            </a>{" "}
            says data passed with JavaScript after the page loads will trigger an error. So the check reads what your
            store sends before any script runs.
          </FaqItem>
          <FaqItem q="How long does a Merchant Center review take?">
            Google&apos;s{" "}
            <a href={REF.requestReview} target="_blank" rel="noreferrer">
              review page
              <span className={site.srOnly}> (opens in a new tab)</span>
            </a>{" "}
            says to wait 7 business days and that a review may take up to 2 weeks. If issues aren&apos;t resolved by the
            second attempt, a one-week cool-down may begin, and it may grow with each unsuccessful review. Fix
            everything you can before you ask.
          </FaqItem>
          <FaqItem q="What do you store?">
            The result of each check (pass, fix or check), stored under a keyed hash of the store address instead of the
            address itself. That makes it pseudonymous, not anonymous: we can tell whether a store we&apos;re given was
            scanned before, but we can&apos;t list the stores. We don&apos;t store the page content or the business name
            you type. See the <Link to="/privacy">privacy policy</Link>.
          </FaqItem>
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className={styles.cta} aria-labelledby="cta-title">
      <div className={cx(site.container, styles.ctaInner)}>
        <div className={styles.ctaCopy}>
          <h2 id="cta-title" className={styles.ctaTitle}>
            Check your store before you request a review
          </h2>
          <p>Free, and every finding links to the Google help page it comes from.</p>
        </div>
        <a href="#scan" className={cx(site.btn, site.btnInverse, site.btnLg)}>
          Scan my store
          <Icon name="arrowRight" />
        </a>
      </div>
    </section>
  );
}

export default function ScanPage() {
  useLoaderData<typeof loader>(); // canonical URL for meta only
  const result = useActionData<typeof action>() as ActionResult | undefined;
  // Keep the last scan on screen. In-page links (#checks, #to-fix…) count as navigations for React Router,
  // and any navigation clears the action data, which would hide the report.
  const [lastScan, setLastScan] = useState<ScanResult | undefined>(undefined);
  if (result?.intent === "scan" && result !== lastScan) setLastScan(result);
  const scan = result?.intent === "scan" ? result : lastScan;
  const report = scan?.ok ? scan : null;

  return (
    <SiteShell current="scan">
      <section className={styles.hero} aria-labelledby="page-title">
        <div className={cx(site.container, styles.heroGrid, report && styles.heroSolo)}>
          <div className={styles.heroMain}>
            <p className={styles.heroEyebrow}>
              <Icon name="shieldCheck" size={16} />
              Free check for Shopify stores
            </p>
            <h1 id="page-title" className={styles.h1}>
              Check your Shopify store against Google Merchant Center&apos;s website rules
            </h1>
            <p className={styles.lede}>
              Warned or suspended for misrepresentation? Fixlog reads your public pages and checks them against the
              rules on Google&apos;s own help pages. Every finding says what we saw and where to fix it in Shopify.
            </p>
            <ScanForm error={scan && !scan.ok ? scan.error : undefined} />
          </div>
          {!report && <ExampleReport />}
        </div>
      </section>

      {report && (
        <div className={styles.reportBand}>
          <div className={site.container}>
            <Report key={report.scanId} origin={report.origin} findings={report.findings} scanId={report.scanId} />
          </div>
        </div>
      )}
      {/* JS-disabled fallback: the waitlist form posts as a normal navigation and lands here. */}
      {result?.intent === "waitlist" && (
        <div className={styles.reportBand}>
          <div className={site.container}>
            {result.ok ? (
              <WaitlistThanks optedIn={result.optedIn} />
            ) : (
              <div role="alert" className={cx(site.callout, site.callout_fail)}>
                <Icon name="alertTriangle" />
                <p>{result.error}</p>
              </div>
            )}
          </div>
        </div>
      )}

      <TrustStrip />
      <HowItWorks />
      <WhatWeCheck />
      <ShopifyApp />
      <Faq />
      <FinalCta />
    </SiteShell>
  );
}
