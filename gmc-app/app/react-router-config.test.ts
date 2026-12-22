import { describe, expect, it } from "vitest";
import config from "../react-router.config";

// See react-router.config.ts: behind Render's proxy request.url is http:// while the browser's Origin is https://,
// so react-router aborts every action with a 400 unless the app's own hosts are listed.
describe("react-router config", () => {
  it("allows action POSTs from the app's own hosts", () => {
    expect(config.allowedActionOrigins).toEqual(expect.arrayContaining(["fixlog.me", "gmc-checker-wgme.onrender.com"]));
  });

  it("doesn't open actions to every origin", () => {
    for (const host of config.allowedActionOrigins ?? []) expect(host).not.toMatch(/\*/);
  });
});
