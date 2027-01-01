// Reads the shop's Review Pass from Shopify (the source of truth for what was paid). Rules live in ./pass.ts.
import prisma from "../db.server";
import { billingTestMode, passFromPurchases, returnNotice, type PassStatus, type Purchase, type ReturnNotice } from "./pass";

/** The `admin` object from authenticate.admin(request). */
type AdminGraphql = { graphql: (query: string) => Promise<Response> };

const PASS_QUERY = `#graphql
  query ReviewPass {
    shop { plan { partnerDevelopment } }
    currentAppInstallation {
      oneTimePurchases(first: 25, reverse: true) {
        nodes { id name status test createdAt }
      }
    }
  }`;

export interface PassInfo {
  pass: PassStatus;
  /** True where the app asks for a test charge (development stores). */
  testStore: boolean;
  /** Refunds this store already asked for (the 7-day refund is once per store). */
  priorRefunds: number;
  /** Set when `chargeId` was given but there is no active pass. */
  notice: ReturnNotice | null;
}

export async function getPass(admin: AdminGraphql, shop: string, chargeId: string | null = null): Promise<PassInfo> {
  try {
    const [res, refunds] = await Promise.all([
      admin.graphql(PASS_QUERY),
      prisma.refundRequest.findMany({ where: { shop }, select: { purchaseId: true } }),
    ]);
    const revoked = new Set(refunds.map((r) => r.purchaseId));
    const body = (await res.json()) as {
      data?: {
        shop?: { plan?: { partnerDevelopment?: boolean } };
        currentAppInstallation?: { oneTimePurchases?: { nodes?: Purchase[] } };
      };
    };
    const testStore = billingTestMode(Boolean(body.data?.shop?.plan?.partnerDevelopment));
    const purchases = body.data?.currentAppInstallation?.oneTimePurchases?.nodes ?? [];
    const pass = passFromPurchases(purchases, new Date(), revoked);
    const notice = pass.active ? null : returnNotice(chargeId, purchases, revoked);
    if (notice) {
      // Someone is back from the approval page without a pass: keep what Shopify said, to explain it later.
      const p = purchases.find((x) => x.id.endsWith(`/${chargeId}`));
      console.warn(`[pass] not active after approval page shop=${shop} notice=${notice} status=${p?.status ?? "not listed"} test=${p?.test}`);
    }
    return { pass, testStore, priorRefunds: refunds.length, notice };
  } catch (e) {
    // Never block the app on a billing lookup failure: treat as no pass (free limits still apply).
    console.error("[pass] could not read purchases", e);
    return { pass: { active: false }, testStore: billingTestMode(false), priorRefunds: 0, notice: returnNotice(chargeId, null) };
  }
}
