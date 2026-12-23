// Shopify's library expects something at /auth/login. The template's page asked merchants to type their shop
// domain, which App Store requirement 2.3.1 forbids, so this route has no page and only redirects:
// - with ?shop=…: on to Shopify's own install page for that shop;
// - anything else: to the public storefront check.
import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

import { login } from "../../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // login() throws the redirect to Shopify. It only returns when the value isn't a Shopify shop.
  if (new URL(request.url).searchParams.get("shop")) await login(request);
  throw redirect("/scan");
};
