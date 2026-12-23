// Scans the merchant's own store from inside the Shopify admin.
// Same engine as the public /scan page. The scan is filed under the shop Shopify signed in, so it stays private to it.
import type { Scan } from "@prisma/client";
import prisma from "../db.server";
import { crawlStore, CrawlError } from "../engine/crawl.server";
import { ENGINE_VERSION, runAll } from "../engine/run";
import type { CheckInput, Finding, Status } from "../engine/types";
import { refileOwnHistory } from "./shophistory.server";
import { shopKey } from "./shopkey.server";
import { isSealed, openPassword, sealPassword } from "./storefront-password.server";

export type ScanShopResult =
  | {
      ok: true;
      scan: Scan;
      findings: Finding[];
      origin: string;
      /** This store's private rows. */
      shopKey: string;
      /** Public web scans of the address the storefront ended up at. Only ever use it to read source "web". */
      storefrontKey: string;
    }
  | { ok: false; error: string };

/** The Merchant Center fields the merchant typed in, as engine input. */
export async function profileInput(shop: string): Promise<CheckInput> {
  const p = await prisma.shopProfile.findUnique({ where: { shop } });
  return {
    gmcBusinessName: p?.gmcBusinessName ?? undefined,
    gmcPhone: p?.gmcPhone ?? undefined,
    gmcEmail: p?.gmcEmail ?? undefined,
    gmcAddress: p?.gmcAddress ?? undefined,
  };
}

/** The saved storefront password, if there is one. A password saved before they were encrypted is encrypted now. */
async function storefrontPassword(shop: string, stored: string | null | undefined): Promise<string | undefined> {
  if (!stored) return undefined;
  const password = openPassword(stored, shop) ?? undefined;
  if (password && !isSealed(stored)) {
    await prisma.shopProfile.update({ where: { shop }, data: { storefrontPassword: sealPassword(password, shop) } });
  }
  return password;
}

/** Never throws: every failure becomes a friendly message (App Store req 2.1.1 — no 500s). */
export async function scanShop(shopDomain: string, input: CheckInput): Promise<ScanShopResult> {
  try {
    const profile = await prisma.shopProfile.findUnique({
      where: { shop: shopDomain },
      select: { storefrontPassword: true, shopKey: true },
    });
    const snapshot = await crawlStore(`https://${shopDomain}`, {
      storefrontPassword: await storefrontPassword(shopDomain, profile?.storefrontPassword),
    });
    const findings = runAll(snapshot, input);
    const origin = snapshot.origin ?? `https://${shopDomain}`;
    const key = shopKey(shopDomain);
    const results = Object.fromEntries(findings.map((f) => [f.checkId, f.status]));
    const scan = await prisma.scan.create({
      data: {
        shopKey: key,
        engineVersion: ENGINE_VERSION,
        results: JSON.stringify(results),
        source: "app",
        gmcNameProvided: Boolean(input.gmcBusinessName),
      },
    });
    if (profile?.shopKey && profile.shopKey !== key) await prisma.$transaction(refileOwnHistory(prisma, shopDomain, key));
    await prisma.shopProfile.upsert({
      where: { shop: shopDomain },
      create: { shop: shopDomain, shopKey: key },
      update: { shopKey: key },
    });
    // Full findings (with evidence) stay in an app-only table, never in the shared Scan table.
    await prisma.appScanDetail.create({ data: { scanId: scan.id, shop: shopDomain, findings: JSON.stringify(findings) } });
    return { ok: true, scan, findings, origin, shopKey: key, storefrontKey: shopKey(new URL(origin).hostname) };
  } catch (e) {
    if (e instanceof CrawlError) return { ok: false, error: e.message };
    console.error("[appscan] unexpected error", e);
    return { ok: false, error: "We couldn't finish this scan. Please try again in a minute." };
  }
}

export function parseResults(scan: Pick<Scan, "results">): Record<string, Status> {
  try {
    return JSON.parse(scan.results) as Record<string, Status>;
  } catch {
    return {};
  }
}
