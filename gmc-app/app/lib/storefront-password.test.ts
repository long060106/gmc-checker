import { afterEach, describe, expect, it, vi } from "vitest";
import { isSealed, openPassword, sealPassword } from "./storefront-password.server";

const SHOP = "a.myshopify.com";

describe("storefront password encryption", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens for the shop that saved it, and the stored value doesn't contain it", () => {
    const stored = sealPassword("héllo-wörld 123", SHOP);
    expect(isSealed(stored)).toBe(true);
    expect(stored).not.toContain("123");
    expect(openPassword(stored, SHOP)).toBe("héllo-wörld 123");
  });

  it("gives a different stored value each time", () => {
    expect(sealPassword("same", SHOP)).not.toBe(sealPassword("same", SHOP));
  });

  it("doesn't open for another shop, after tampering, when cut short, or with another secret", () => {
    const stored = sealPassword("secret", SHOP);
    const last = stored.at(-2) === "A" ? "B" : "A";
    expect(openPassword(stored, "b.myshopify.com")).toBeNull();
    expect(openPassword(stored.slice(0, -2) + last + stored.slice(-1), SHOP)).toBeNull();
    expect(openPassword(stored.slice(0, 20), SHOP)).toBeNull();
    vi.stubEnv("SHOPKEY_SECRET", "a-different-secret");
    expect(openPassword(stored, SHOP)).toBeNull();
  });

  it("still reads a password saved before encryption", () => {
    expect(openPassword("old-plain-password", SHOP)).toBe("old-plain-password");
  });
});
