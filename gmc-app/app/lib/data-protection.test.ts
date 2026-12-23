// One store must never see, change or erase another store's data, and what we store must be protected.
// Runs the real routes against a throwaway database and a fake web, where one store's storefront address
// redirects to another store's. Nothing here touches the network or a real database.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const VICTIM = "victim.myshopify.com";
const OTHER = "other.myshopify.com"; // its storefront address redirects to the victim's store
const LOCKED = "locked.myshopify.com"; // password-protected storefront
const PASSWORD = "open-sesame-42";
const SECRETS = ["+1 555 010 7788", "private@victim.example", "12 Hidden Lane"];

const signedIn = vi.hoisted(() => ({ shop: "", topic: "" }));

vi.mock("../shopify.server", () => ({
  authenticate: {
    admin: async () => ({
      session: { shop: signedIn.shop },
      admin: {
        graphql: async () =>
          Response.json({
            data: {
              shop: { plan: { partnerDevelopment: false }, ianaTimezone: "UTC" },
              currentAppInstallation: { oneTimePurchases: { nodes: [] } },
            },
          }),
      },
      billing: {},
    }),
    webhook: async () => ({ shop: signedIn.shop, topic: signedIn.topic, session: undefined, payload: {} }),
  },
}));

vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "93.184.216.34", family: 4 }] }));

const redirect = (to: string, headers = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });
const storePage = (title: string) =>
  new Response(`<html><head><title>${title}</title></head><body><script src="https://cdn.shopify.com/x.js"></script></body></html>`);
const passwordPage = () =>
  new Response('<script src="https://cdn.shopify.com/x.js"></script><form action="/password"><input name="password"></form>');

async function fakeWeb(input: URL | string, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url === `https://${VICTIM}/`) return redirect("https://victim.example/");
  if (url === `https://${OTHER}/`) return redirect("https://other.example/");
  if (url === "https://other.example/") return redirect("https://victim.example/");
  if (url === "https://victim.example/") return storePage("Victim");
  if (url === `https://${LOCKED}/`) {
    const unlocked = new Headers(init?.headers).get("cookie")?.includes("unlocked=1");
    return unlocked ? storePage("Locked") : redirect("/password");
  }
  if (url === `https://${LOCKED}/password`) {
    if (init?.method !== "POST") return passwordPage();
    const right = new URLSearchParams(String(init.body)).get("password") === PASSWORD;
    return redirect(right ? "/" : "/password", right ? { "set-cookie": "unlocked=1" } : {});
  }
  return new Response("not found", { status: 404 });
}

let dir: string;
let db: PrismaClient;
let shopKey: (host: string) => string;
type Handler = (args: never) => Promise<unknown>;
type RouteName = "home" | "info" | "snapshot" | "kit" | "compliance" | "uninstalled" | "scan";
let routes: Record<RouteName, { loader?: Handler; action?: Handler }>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "fixlog-test-"));
  // Always a local file, never the hosted database, whatever the environment says.
  const url = `file:${join(dir, "test.sqlite").replace(/\\/g, "/")}`;
  vi.stubEnv("TURSO_DATABASE_URL", url);
  vi.stubEnv("TURSO_AUTH_TOKEN", "");
  vi.stubGlobal("fetch", fakeWeb);
  vi.spyOn(console, "log").mockImplementation(() => {}); // the webhooks log every call

  const { createClient } = await import("@libsql/client");
  const raw = createClient({ url });
  const migrations = join(process.cwd(), "prisma", "migrations");
  for (const name of readdirSync(migrations).sort()) {
    if (!name.endsWith(".toml")) await raw.executeMultiple(readFileSync(join(migrations, name, "migration.sql"), "utf8"));
  }
  raw.close();

  db = (await import("../db.server")).default;
  shopKey = (await import("./shopkey.server")).shopKey;
  const [home, info, snapshot, kit, compliance, uninstalled, scan] = await Promise.all([
    import("../routes/app._index"),
    import("../routes/app.gmc-info"),
    import("../routes/app.snapshot"),
    import("../routes/app.kit.$attemptNo"),
    import("../routes/webhooks.compliance"),
    import("../routes/webhooks.app.uninstalled"),
    import("../routes/scan/route"),
  ]);
  routes = { home, info, snapshot, kit, compliance, uninstalled, scan } as unknown as typeof routes;
});

afterAll(async () => {
  await db?.$disconnect();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows can still hold the file open for a moment; it is only a temp folder.
  }
});

beforeEach(async () => {
  await db.attemptFix.deleteMany();
  await db.reviewAttempt.deleteMany();
  await db.scanContext.deleteMany();
  await db.scan.deleteMany();
  await db.appScanDetail.deleteMany();
  await db.shopProfile.deleteMany();
  await db.waitlistEntry.deleteMany();
});

const post = async <T>(shop: string, route: RouteName, fields: Record<string, string> = {}): Promise<T> => {
  signedIn.shop = shop;
  const request = new Request("https://fixlog.me/app", { method: "POST", body: new URLSearchParams(fields) });
  return (await routes[route].action!({ request, params: {}, context: {} } as never)) as T;
};
const get = async <T>(shop: string, route: RouteName, params: Record<string, string> = {}): Promise<T> => {
  signedIn.shop = shop;
  return (await routes[route].loader!({ request: new Request("https://fixlog.me/app"), params, context: {} } as never)) as T;
};
type Ok = { ok: boolean };
/** The app allows 10 scans per store in 10 minutes, and every test here shares that allowance. */
const scan = async (shop: string) => expect((await post<Ok>(shop, "home", { intent: "scan" })).ok).toBe(true);
const redact = (shop: string) => {
  signedIn.topic = "SHOP_REDACT";
  return post(shop, "compliance");
};
const history = async (shop: string) => (await get<{ attempts: { attemptNo: number }[] }>(shop, "snapshot")).attempts;
const kitText = async (shop: string, n: number) => JSON.stringify(await get(shop, "kit", { attemptNo: String(n) }));

/** The victim types in their Merchant Center details and records one review request. */
async function victimUsesTheApp() {
  const info = { gmcBusinessName: "Victim Ltd", gmcPhone: SECRETS[0], gmcEmail: SECRETS[1], gmcAddress: `${SECRETS[2]}, Springfield, IL 62704` };
  expect((await post<Ok>(VICTIM, "info", info)).ok).toBe(true);
  expect((await post<Ok>(VICTIM, "snapshot", { label: "misrepresentation" })).ok).toBe(true);
}

describe("a store whose address redirects to another store", () => {
  beforeEach(async () => {
    await victimUsesTheApp();
    await scan(OTHER);
  });

  it("does not see the other store's review requests", async () => {
    expect(await history(VICTIM)).toHaveLength(1);
    expect(await history(OTHER)).toEqual([]);
  });

  it("does not see the other store's review kit or Merchant Center details", async () => {
    expect(await kitText(VICTIM, 1)).toContain(SECRETS[0]);
    expect(await get(OTHER, "kit", { attemptNo: "1" })).toEqual({ found: false, attemptNo: 1 });

    await scan(VICTIM); // now the newest scan of that storefront is the victim's
    const seen = JSON.stringify(await get(OTHER, "home"));
    for (const secret of SECRETS) expect(seen).not.toContain(secret);
    expect(JSON.stringify(await get(VICTIM, "home"))).toContain(SECRETS[0]);
  });

  it("cannot change the other store's outcome", async () => {
    const { id } = await db.reviewAttempt.findFirstOrThrow();
    const fields = { intent: "outcome", attemptId: id, answer: "rejected" };
    expect((await post<Ok>(OTHER, "home", fields)).ok).toBe(false);
    expect((await db.reviewAttempt.findFirstOrThrow()).outcome).toBe("pending");
    expect((await post<Ok>(VICTIM, "home", fields)).ok).toBe(true);
  });

  it("does not add to the other store's history or use up its free snapshot", async () => {
    expect((await post<Ok>(OTHER, "snapshot", { label: "misrepresentation" })).ok).toBe(true);
    expect(await history(VICTIM)).toHaveLength(1);
    expect((await history(OTHER)).map((a) => a.attemptNo)).toEqual([1]);
  });

  it("does not erase the other store's data when it uninstalls", async () => {
    await redact(OTHER);
    expect(await history(VICTIM)).toHaveLength(1);
    expect(await kitText(VICTIM, 1)).toContain(SECRETS[0]);
  });
});

describe("rows filed by storefront address, before 2026-12-22", () => {
  it("go back only to the store that made them", async () => {
    await victimUsesTheApp();
    expect((await post<Ok>(OTHER, "snapshot", { label: "other" })).ok).toBe(true);
    // Put everything where the old code did: both stores under the address they ended up at.
    const shared = { shopKey: shopKey("victim.example") };
    await db.scan.updateMany({ data: shared });
    await db.reviewAttempt.updateMany({ data: shared });
    await db.shopProfile.updateMany({ data: shared });

    await scan(OTHER);
    await scan(VICTIM);
    expect(await kitText(VICTIM, 1)).toContain(SECRETS[0]);
    expect(await history(VICTIM)).toHaveLength(1);
    expect(await history(OTHER)).toHaveLength(1);
    expect(await kitText(OTHER, 1)).not.toContain(SECRETS[0]);
  });

  it("are erased with the store, even if it never scanned again", async () => {
    await victimUsesTheApp();
    await db.scan.updateMany({ data: { shopKey: shopKey("victim.example") } });
    await db.reviewAttempt.updateMany({ data: { shopKey: shopKey("victim.example") } });
    await redact(VICTIM);
    expect(await db.scan.count()).toBe(0);
    expect(await db.reviewAttempt.count()).toBe(0);
  });
});

describe("a store's own data", () => {
  it("compares the first snapshot with an earlier public scan of its storefront", async () => {
    const results = JSON.stringify({ "SITE-01": "fail", "SITE-04": "pass" });
    const web = { shopKey: shopKey("victim.example"), engineVersion: "old", results, source: "web", createdAt: new Date(Date.now() - 86_400_000) };
    const { id } = await db.scan.create({ data: web });
    await victimUsesTheApp();
    expect((await db.reviewAttempt.findFirstOrThrow()).baselineScanId).toBe(id);
  });

  it("is erased when Shopify asks after an uninstall", async () => {
    await victimUsesTheApp();
    await db.refundRequest.create({ data: { shop: VICTIM, purchaseId: "gid://shopify/AppPurchaseOneTime/1" } });
    const { id } = await db.reviewAttempt.findFirstOrThrow();
    await db.attemptFix.create({ data: { attemptId: id, checkId: "SITE-01" } });
    await redact(VICTIM);
    await redact(VICTIM); // Shopify can send it twice
    for (const table of ["shopProfile", "appScanDetail", "refundRequest", "reviewAttempt", "attemptFix", "scan"] as const) {
      expect([table, await (db[table] as { count: () => Promise<number> }).count()]).toEqual([table, 0]);
    }
  });
});

describe("the saved storefront password", () => {
  const saved = async (shop: string) => (await db.shopProfile.findUniqueOrThrow({ where: { shop } })).storefrontPassword;

  it("is stored encrypted, still opens the store, and is never sent back to the browser", async () => {
    const res = await post<Ok & { findings: { checkId: string }[] }>(LOCKED, "home", { intent: "storefront-password", storefrontPassword: PASSWORD });
    expect(res.ok).toBe(true);
    expect(res.findings.length).toBeGreaterThan(1);
    expect(await saved(LOCKED)).toMatch(/^enc1:/);
    expect(await saved(LOCKED)).not.toContain(PASSWORD);
    await scan(LOCKED); // reads it back from the database

    const home = await get<{ hasStorefrontPassword: boolean }>(LOCKED, "home");
    expect(home.hasStorefrontPassword).toBe(true);
    expect(JSON.stringify([res, home])).not.toContain(PASSWORD);
  });

  it("is encrypted on the next scan if it was saved before encryption", async () => {
    await db.shopProfile.create({ data: { shop: LOCKED, storefrontPassword: PASSWORD } });
    await scan(LOCKED);
    expect(await saved(LOCKED)).toMatch(/^enc1:/);
    await scan(LOCKED);
  });

  it("is asked for again when it can't be opened", async () => {
    await db.shopProfile.create({ data: { shop: LOCKED, storefrontPassword: "enc1:broken" } });
    await scan(LOCKED);
    expect((await get<{ hasStorefrontPassword: boolean }>(LOCKED, "home")).hasStorefrontPassword).toBe(false);
  });

  it("is deleted when the merchant removes it or uninstalls", async () => {
    await post(LOCKED, "home", { intent: "storefront-password", storefrontPassword: PASSWORD });
    await post(LOCKED, "home", { intent: "storefront-password", storefrontPassword: "" });
    expect(await saved(LOCKED)).toBeNull();
    await post(LOCKED, "home", { intent: "storefront-password", storefrontPassword: PASSWORD });
    await post(LOCKED, "uninstalled");
    expect(await saved(LOCKED)).toBeNull();
  });
});

describe("the public waitlist and answer forms", () => {
  it("stop accepting posts from one network after 30 in 10 minutes", async () => {
    const join = (n: number) => post<{ init: { status?: number } | null }>("", "scan", { intent: "waitlist", email: `person${n}@example.com` });
    const statuses: number[] = [];
    for (let n = 1; n <= 31; n++) statuses.push((await join(n)).init?.status ?? 200);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
    expect(await db.waitlistEntry.count()).toBe(30);
    expect((await post<{ init: { status?: number } | null }>("", "scan", { intent: "answer", scanId: "x" })).init?.status).toBe(429);
  });
});
