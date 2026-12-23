// Until 2026-12-22 a store's in-app scans and review requests were filed under the address its storefront
// ended up at. The merchant controls that address (it can redirect anywhere), so one store could end up
// sharing another store's history. Now they are filed under the signed-in shop (see shopkey.server.ts).
import type { PrismaClient } from "@prisma/client";

/**
 * Moves a store's older rows to `key`, and only the rows that are provably its own: AppScanDetail.shop has
 * always been written from the signed-in shop, so it says which scans this store ran itself.
 * Run both in one transaction, before any AppScanDetail row is deleted. Safe to run again.
 */
export function refileOwnHistory(db: Pick<PrismaClient, "$executeRaw">, shop: string, key: string) {
  return [
    db.$executeRaw`UPDATE "Scan" SET "shopKey" = ${key} WHERE "shopKey" <> ${key} AND "id" IN (SELECT "scanId" FROM "AppScanDetail" WHERE "shop" = ${shop})`,
    db.$executeRaw`UPDATE "ReviewAttempt" SET "shopKey" = ${key} WHERE "shopKey" <> ${key} AND "snapshotScanId" IN (SELECT "scanId" FROM "AppScanDetail" WHERE "shop" = ${shop})`,
  ];
}
