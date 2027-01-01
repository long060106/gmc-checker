// The Review Pass page right after Shopify sends the merchant back (?charge_id=…).
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  partnerDevelopment: false,
  purchases: [] as object[],
  refunds: [] as { purchaseId: string }[],
  fail: false,
}));

vi.mock("../shopify.server", () => ({
  authenticate: {
    admin: async () => ({
      session: { shop: "review-store.myshopify.com" },
      admin: {
        graphql: async () => {
          if (state.fail) throw new Error("Shopify did not answer");
          return Response.json({
            data: {
              shop: { plan: { partnerDevelopment: state.partnerDevelopment } },
              currentAppInstallation: { oneTimePurchases: { nodes: state.purchases } },
            },
          });
        },
      },
    }),
  },
}));
vi.mock("../db.server", () => ({ default: { refundRequest: { findMany: async () => state.refunds } } }));

import { loader } from "../routes/app.pass";

const ID = "gid://shopify/AppPurchaseOneTime/42";
const bought = (over: object = {}) => ({
  id: ID,
  name: "Review Pass",
  status: "ACTIVE",
  test: false,
  createdAt: new Date(Date.now() - 60_000).toISOString(),
  ...over,
});
const open = (query = "?charge_id=42") =>
  loader({ request: new Request(`https://fixlog.me/app/pass${query}`), params: {}, context: {} } as never);

beforeEach(() => {
  Object.assign(state, { partnerDevelopment: false, purchases: [], refunds: [], fail: false });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("back from Shopify's approval page", () => {
  it("unlocks the pass for an approved charge", async () => {
    state.purchases = [bought()];
    expect((await open()).pass.active).toBe(true);
  });

  // App review, 2026-12-31: Shopify marks charges on its reviewers' stores as test charges, and those
  // stores are not development stores.
  it("unlocks the pass when Shopify turned the approved charge into a test charge", async () => {
    state.purchases = [bought({ test: true })];
    expect((await open()).pass).toMatchObject({ active: true, test: true });
  });

  it("says what happened when there is no pass", async () => {
    state.purchases = [bought({ status: "DECLINED" })];
    expect((await open()).notice).toBe("declined");
    state.purchases = [bought({ status: "PENDING" })];
    expect((await open()).notice).toBe("processing");
    state.purchases = []; // approved, but not in Shopify's list yet
    expect((await open()).notice).toBe("processing");
  });

  it("doesn't claim nothing was bought when Shopify can't be reached", async () => {
    state.fail = true;
    expect(await open()).toMatchObject({ pass: { active: false }, notice: "unknown" });
  });

  it("explains a refunded pass when the page is reloaded", async () => {
    state.purchases = [bought()];
    state.refunds = [{ purchaseId: ID }];
    expect(await open()).toMatchObject({ pass: { active: false }, notice: "refunded" });
  });

  it("shows no notice on a normal visit or with an active pass", async () => {
    expect((await open("")).notice).toBeNull();
    state.purchases = [bought()];
    expect((await open()).notice).toBeNull();
  });
});
