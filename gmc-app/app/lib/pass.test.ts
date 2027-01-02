import { describe, expect, it } from "vitest";
import {
  billingTestMode,
  canBuy,
  PASS_PLAN,
  passFromPurchases,
  refundable,
  snapshotAllowed,
  type Purchase,
} from "./pass";

const NOW = new Date("2026-11-15T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 3600_000).toISOString();
const buy = (over: Partial<Purchase> = {}): Purchase => ({
  id: "gid://shopify/AppPurchaseOneTime/1",
  name: PASS_PLAN,
  status: "ACTIVE",
  test: false,
  createdAt: daysAgo(1),
  ...over,
});

describe("passFromPurchases", () => {
  it("is inactive with no purchases", () => {
    expect(passFromPurchases([], NOW)).toEqual({ active: false });
  });

  it("is active for 60 days after an approved purchase", () => {
    const s = passFromPurchases([buy({ createdAt: daysAgo(59) })], NOW);
    expect(s.active).toBe(true);
    if (s.active) expect(s.expiresAt).toBe(new Date(NOW.getTime() + 24 * 3600_000).toISOString());
  });

  it("expires after 60 days", () => {
    expect(passFromPurchases([buy({ createdAt: daysAgo(61) })], NOW).active).toBe(false);
  });

  it("ignores purchases that were not approved", () => {
    for (const status of ["PENDING", "DECLINED", "EXPIRED", "CANCELLED"]) {
      expect(passFromPurchases([buy({ status })], NOW).active).toBe(false);
    }
  });

  it("ignores other plans", () => {
    expect(passFromPurchases([buy({ name: "Something else" })], NOW).active).toBe(false);
  });

  it("counts an approved test charge, whatever the store", () => {
    expect(passFromPurchases([buy({ test: true })], NOW)).toMatchObject({ active: true, test: true });
    expect(passFromPurchases([buy({ test: true, status: "DECLINED" })], NOW).active).toBe(false);
  });

  it("uses the latest purchase when a merchant buys again", () => {
    const s = passFromPurchases(
      [buy({ id: "a", createdAt: daysAgo(70) }), buy({ id: "b", createdAt: daysAgo(10) })],
      NOW,
    );
    expect(s.active && s.expiresAt).toBe(new Date(NOW.getTime() + 50 * 24 * 3600_000).toISOString());
  });

  it("replaces a test purchase with the next purchase, so refunding the newest one ends the pass", () => {
    const first = buy({ id: "a", test: true, createdAt: daysAgo(3) });
    const second = buy({ id: "b", test: true });
    expect(passFromPurchases([first, second], NOW)).toMatchObject({ active: true, purchaseId: "b" });
    expect(passFromPurchases([first, second], NOW, new Set(["b"])).active).toBe(false);
    // A newer charge that wasn't approved replaces nothing.
    const declined = buy({ id: "b", test: true, status: "DECLINED" });
    expect(passFromPurchases([first, declined], NOW)).toMatchObject({ active: true, purchaseId: "a" });
  });

  it("keeps an older paid purchase when a newer one is refunded", () => {
    const paid = [buy({ id: "a", createdAt: daysAgo(3) }), buy({ id: "b" })];
    expect(passFromPurchases(paid, NOW, new Set(["b"]))).toMatchObject({ active: true, purchaseId: "a" });
  });
});

describe("canBuy", () => {
  it("never opens a second charge during a paid pass, but lets a test purchase be repeated", () => {
    const test = buy({ id: "a", test: true, createdAt: daysAgo(3) });
    expect(canBuy(passFromPurchases([], NOW))).toBe(true);
    expect(canBuy(passFromPurchases([test], NOW))).toBe(true);
    expect(canBuy(passFromPurchases([buy()], NOW))).toBe(false);
    expect(canBuy(passFromPurchases([test, buy({ id: "b" })], NOW))).toBe(false); // paid after testing
  });
});

describe("refunds", () => {
  it("revokes the pass as soon as a refund is requested", () => {
    const p = buy({ id: "gid://shopify/AppPurchaseOneTime/9" });
    expect(passFromPurchases([p], NOW, new Set([p.id])).active).toBe(false);
  });

  it("allows one refund within 7 days of buying", () => {
    const fresh = passFromPurchases([buy({ createdAt: daysAgo(6) })], NOW);
    const old = passFromPurchases([buy({ createdAt: daysAgo(8) })], NOW);
    expect(refundable(fresh, 0, NOW)).toBe(true);
    expect(refundable(old, 0, NOW)).toBe(false);
    expect(refundable(fresh, 1, NOW)).toBe(false); // already refunded once on this store
    expect(refundable({ active: false }, 0, NOW)).toBe(false);
  });
});

describe("free plan", () => {
  const free = { active: false } as const;
  const paid = { active: true, expiresAt: daysAgo(-30), test: false, purchaseId: "x", purchasedAt: daysAgo(30) } as const;

  it("allows the first snapshot free and later ones with a pass", () => {
    expect(snapshotAllowed(1, free)).toBe(true);
    expect(snapshotAllowed(2, free)).toBe(false);
    expect(snapshotAllowed(2, paid)).toBe(true);
  });
});

describe("billingTestMode", () => {
  it("always uses test charges on development stores", () => {
    expect(billingTestMode(true, { NODE_ENV: "production" })).toBe(true);
    expect(billingTestMode(true, {})).toBe(true);
  });

  it("ignores BILLING_TEST in production, so a real store is always asked for a real charge", () => {
    expect(billingTestMode(false, { NODE_ENV: "production", BILLING_TEST: "true" })).toBe(false);
  });

  it("honours BILLING_TEST outside production", () => {
    expect(billingTestMode(false, { NODE_ENV: "development", BILLING_TEST: " true " })).toBe(true);
    expect(billingTestMode(false, { NODE_ENV: "development" })).toBe(false);
    expect(billingTestMode(false, { BILLING_TEST: "false" })).toBe(false);
  });
});
