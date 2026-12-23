// App Store requirement 2.3.1: the app never asks a merchant to type their shop address.
import { describe, expect, it, vi } from "vitest";

vi.mock("../shopify.server", async () => {
  // Shopify's real login(), so this also notices if a library update changes where it sends people.
  await import("@shopify/shopify-app-react-router/adapters/node");
  const { ApiVersion, AppDistribution, shopifyApp } = await import("@shopify/shopify-app-react-router/server");
  const { login } = shopifyApp({
    apiKey: "client-id",
    apiSecretKey: "secret",
    apiVersion: ApiVersion.October26,
    appUrl: "https://fixlog.me",
    authPathPrefix: "/auth",
    distribution: AppDistribution.AppStore,
    sessionStorage: {
      storeSession: async () => true,
      loadSession: async () => undefined,
      deleteSession: async () => true,
      deleteSessions: async () => true,
      findSessionsByShop: async () => [],
    },
  });
  return { login };
});

const route = () => import("../routes/auth.login/route");

/** Where opening this address sends the visitor. */
async function sentTo(path: string): Promise<string | null> {
  const { loader } = await route();
  const args = { request: new Request(`https://fixlog.me${path}`), params: {}, context: {} };
  const res = await loader(args as never).catch((thrown: unknown) => thrown);
  expect(res).toBeInstanceOf(Response);
  expect((res as Response).status).toBe(302);
  return (res as Response).headers.get("location");
}

describe("/auth/login", () => {
  it("has no page and accepts no form", async () => {
    expect(Object.keys(await route())).toEqual(["loader"]);
  });

  it("sends visitors to the public storefront check", async () => {
    expect(await sentTo("/auth/login")).toBe("/scan");
    expect(await sentTo("/auth/login?shop=")).toBe("/scan");
  });

  it("sends a named shop on to Shopify's own install page", async () => {
    expect(await sentTo("/auth/login?shop=demo.myshopify.com")).toBe(
      "https://admin.shopify.com/store/demo/oauth/install?client_id=client-id",
    );
  });

  it("never sends anyone to an address that isn't a Shopify shop", async () => {
    expect(await sentTo("/auth/login?shop=evil.example")).toBe("/scan");
    expect(await sentTo("/auth/login?shop=evil.example/demo.myshopify.com")).toBe("/scan");
  });
});
