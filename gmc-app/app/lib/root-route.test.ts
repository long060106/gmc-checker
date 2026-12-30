// "/" serves two audiences: merchants opening the app in Shopify admin, and everyone else.
import { describe, expect, it } from "vitest";

import { loader } from "../routes/_index/route";

/** Where opening this address sends the visitor, and with which status. */
async function sentTo(path: string, headers: Record<string, string> = {}) {
  const args = { request: new Request(`https://fixlog.me${path}`, { headers }), params: {}, context: {} };
  const res = await loader(args as never).catch((thrown: unknown) => thrown);
  expect(res).toBeInstanceOf(Response);
  return [(res as Response).status, (res as Response).headers.get("location")];
}

describe("/", () => {
  it("opens the app when Shopify admin loads it, keeping Shopify's parameters", async () => {
    expect(await sentTo("/?shop=demo.myshopify.com&host=abc&embedded=1")).toEqual([
      302,
      "/app?shop=demo.myshopify.com&host=abc&embedded=1",
    ]);
  });

  // Clicking the app's name in the admin sidebar while the app is open moves it to "/" without ?shop=.
  // It used to land on the public /scan page, which has no app menu, so the merchant was stuck.
  it("goes to the app's home page when a merchant already inside the app returns to it", async () => {
    const inApp = { authorization: "Bearer session-token" };
    expect(await sentTo("/", inApp)).toEqual([302, "/app"]);
    expect(await sentTo("/?appLoadId=1", inApp)).toEqual([302, "/app?appLoadId=1"]);
  });

  it("sends everyone else to the public storefront check, permanently", async () => {
    expect(await sentTo("/")).toEqual([301, "/scan"]);
    expect(await sentTo("/?ref=forum")).toEqual([301, "/scan"]);
  });
});
