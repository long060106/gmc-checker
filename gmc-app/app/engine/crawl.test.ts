import { describe, expect, it } from "vitest";
import { ABOUT_WORDS, CONTACT_WORDS, CrawlError, findPageLink, findShippingInfoLink, isPrivateIp, normalizeStoreUrl } from "./crawl.server";
import { extractJsonLd, extractLinks, mainText, productOffers, textOf } from "./html";

describe("SSRF guard", () => {
  it("blocks private and metadata addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });
  it("allows public addresses", () => {
    expect(isPrivateIp("23.227.38.65")).toBe(false); // a Shopify edge IP
    expect(isPrivateIp("2606:4700::1")).toBe(false);
  });
});

describe("normalizeStoreUrl", () => {
  it("adds https and keeps only the origin", () => {
    expect(normalizeStoreUrl("acme.test/products/mug?x=1").toString()).toBe("https://acme.test/");
    expect(normalizeStoreUrl("http://acme.test").protocol).toBe("https:");
  });
  it("rejects empty input with a friendly error", () => {
    expect(() => normalizeStoreUrl("  ")).toThrow(CrawlError);
  });
});

describe("findShippingInfoLink", () => {
  const L = (path: string, text: string) => ({ href: `https://acme.test${path}`, text });
  it("finds a store page linked as shipping info, without its #anchor", () =>
    expect(findShippingInfoLink([L("/pages/contact", "Contact"), L("/pages/help#template--1__heading", "Shipping + Delivery")])).toBe(
      "https://acme.test/pages/help",
    ));
  it("matches on the path too", () =>
    expect(findShippingInfoLink([L("/pages/shipping-returns", "Help")])).toBe("https://acme.test/pages/shipping-returns"));
  it("skips the policy page itself and products like shipping protection", () =>
    expect(
      findShippingInfoLink([L("/policies/shipping-policy", "Shipping"), L("/products/shipping-protection", "Shipping Protection")]),
    ).toBeUndefined());
});

describe("html helpers", () => {
  it("textOf drops scripts and decodes entities", () => {
    expect(textOf("<p>Hi&nbsp;there</p><script>var x=1</script>")).toBe("Hi there");
  });
  it("extractLinks resolves relative links and skips mailto/#", () => {
    const links = extractLinks(`<a href="/pages/about">About</a><a href="mailto:a@b.c">m</a><a href="#top">t</a>`, "https://acme.test/");
    expect(links).toEqual([{ href: "https://acme.test/pages/about", text: "About" }]);
  });
  it("extractJsonLd flattens @graph and survives bad JSON", () => {
    const html = `<script type="application/ld+json">{"@graph":[{"@type":"Organization"}]}</script><script type="application/ld+json">{bad</script>`;
    expect(extractJsonLd(html).map((o) => o["@type"])).toContain("Organization");
  });
  it("productOffers reads offers arrays", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","offers":[{"price":"9.50","priceCurrency":"USD"}]}</script>`;
    expect(productOffers(html)).toEqual([{ price: "9.50", priceCurrency: "USD", availability: undefined }]);
  });
  it("mainText prefers the Shopify policy body", () => {
    const html = `<header>NAV NAV</header><main><div class="shopify-policy__body"><p>Policy text</p></div></main><footer>FOOT</footer>`;
    expect(mainText(html)).toBe("Policy text");
  });
});

describe("findPageLink (About and Contact)", () => {
  const L = (path: string, text: string) => ({ href: `https://acme.test${path}`, text });
  it("prefers a page whose path matches over a product whose text says 'about'", () =>
    expect(
      findPageLink([L("/en-us/products/300-stories", "300 stories about running"), L("/pages/about-us", "Our team")], ABOUT_WORDS),
    ).toBe("https://acme.test/pages/about-us"));
  it("never picks a product, collection or blog post by its text", () =>
    expect(findPageLink([L("/products/x", "All about mugs"), L("/blogs/news/y", "About our glaze")], ABOUT_WORDS)).toBeUndefined());
  it("finds German About and Contact pages", () => {
    expect(findPageLink([L("/pages/ueber-uns", "Über uns")], ABOUT_WORDS)).toBe("https://acme.test/pages/ueber-uns");
    expect(findPageLink([L("/pages/kontakt", "Kontakt")], CONTACT_WORDS)).toBe("https://acme.test/pages/kontakt");
  });
  it("matches on link text for a page with an unusual handle", () =>
    expect(findPageLink([L("/pages/meet-us", "About us")], ABOUT_WORDS)).toBe("https://acme.test/pages/meet-us"));
});
