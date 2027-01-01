// Review Pass: pure rules (no network, no database) so they can be unit-tested.
// Shopify Billing records the one-time purchase; we decide what it unlocks and for how long.
//
// Free:  unlimited scans with every finding, plus the snapshot and review kit for the first review request.
// Pass:  $29 one time, PASS_DAYS days of snapshots and review kits for every review request.
// Scans are never paywalled (only rate-limited per shop against runaway clicking, see app._index.tsx).
// Shopify one-time purchases never expire on Shopify's side, so the 60 days are counted from the
// purchase's createdAt here.

export const PASS_PLAN = "Review Pass"; // must match the key in shopify.server.ts billing config
export const PASS_PRICE_USD = 29;
export const PASS_DAYS = 60;
export const FREE_ATTEMPTS = 1;
/** Money back on request within this many days of buying, no questions asked. Asking ends the pass. */
export const REFUND_DAYS = 7;

const DAY_MS = 24 * 3600_000;

export interface Purchase {
  id: string;
  name: string;
  status: string; // ACTIVE once the merchant approved it
  test: boolean; // no money moves; see passFromPurchases
  createdAt: string; // ISO
}

export type PassStatus =
  | { active: true; expiresAt: string; test: boolean; purchaseId: string; purchasedAt: string }
  | { active: false };

/**
 * The pass is active if an approved purchase of the plan was made in the last PASS_DAYS days.
 * An approved test charge counts like any other. Only this app creates charges, and it asks for a test charge
 * only where billingTestMode() says so; beyond that, Shopify itself decides which stores aren't billed. Its app
 * reviewers' stores are such stores without being development stores, so refusing their test charges showed
 * "No purchase was completed" after they had approved. Purchases in `revoked` (refund requested) never count.
 * Test purchases can be repeated (see canBuy), so each purchase replaces the test purchases before it. Otherwise
 * a refund on the newest one would only bring back the one before.
 */
export function passFromPurchases(
  purchases: Purchase[],
  now: Date = new Date(),
  revoked: ReadonlySet<string> = new Set(),
): PassStatus {
  const bought = (p: Purchase) => Date.parse(p.createdAt);
  const expires = (p: Purchase) => bought(p) + PASS_DAYS * DAY_MS;
  const newestFirst = purchases
    .filter((p) => p.name === PASS_PLAN && p.status === "ACTIVE" && !Number.isNaN(bought(p)))
    .sort((a, b) => bought(b) - bought(a));
  const p = newestFirst.find((x, i) => (i === 0 || !x.test) && !revoked.has(x.id) && expires(x) > now.getTime());
  return p
    ? { active: true, expiresAt: new Date(expires(p)).toISOString(), test: p.test, purchaseId: p.id, purchasedAt: p.createdAt }
    : { active: false };
}

/**
 * Whether the app may open Shopify's approval page. Not during a paid pass, so nobody pays twice. A test purchase
 * can be repeated: App Store rule 1.2.2 asks for approval to be requested again on reinstall, but Shopify keeps
 * one-time purchases through an uninstall, so without this an app reviewer's store has no way back to that page.
 */
export function canBuy(pass: PassStatus): boolean {
  return !pass.active || pass.test;
}

/** What to tell a merchant who came back from Shopify's approval page and has no active pass. */
export type ReturnNotice = "declined" | "processing" | "refunded" | "unknown";

/**
 * `chargeId` is the ?charge_id=… Shopify adds to the return address; it stays there when the page is reloaded.
 * `purchases` is null when Shopify couldn't be asked. Display only: nothing is unlocked from the address.
 */
export function returnNotice(
  chargeId: string | null,
  purchases: Purchase[] | null,
  revoked: ReadonlySet<string> = new Set(),
): ReturnNotice | null {
  if (!chargeId) return null;
  if (!purchases) return "unknown";
  const p = purchases.find((x) => x.id.endsWith(`/${chargeId}`));
  if (!p || p.status === "PENDING") return "processing";
  if (revoked.has(p.id)) return "refunded";
  return p.status === "ACTIVE" ? null : "declined"; // ACTIVE without a pass: its 60 days are over
}

/**
 * Whether the merchant can still ask for their money back on the current pass:
 * within REFUND_DAYS of buying, and only once per store (buy, use, refund, repeat is not a free plan).
 */
export function refundable(pass: PassStatus, priorRefunds: number, now: Date = new Date()): boolean {
  return pass.active && priorRefunds === 0 && now.getTime() - Date.parse(pass.purchasedAt) < REFUND_DAYS * DAY_MS;
}

/**
 * Whether the app should ask Shopify for a test charge on this shop.
 * Development stores always use test charges. BILLING_TEST=true forces test charges everywhere, but only
 * outside production: on the live server a real store must always be asked for a real charge.
 */
export function billingTestMode(
  partnerDevelopment: boolean,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (partnerDevelopment) return true;
  if (env.NODE_ENV === "production") return false;
  return env.BILLING_TEST?.trim() === "true";
}

/** Whether the merchant may record review attempt number `attemptNo` (1-based). */
export function snapshotAllowed(attemptNo: number, pass: PassStatus): boolean {
  return pass.active || attemptNo <= FREE_ATTEMPTS;
}
