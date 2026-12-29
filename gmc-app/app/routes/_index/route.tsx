// App root "/".
// - Opened from Shopify admin (has ?shop=...): go to the embedded app, as the template does.
// - Already inside the app (the app's name in the admin sidebar leads here, without ?shop=): go to the
//   app too. App Bridge adds the session token to every request the open app makes, and visitors of the
//   public site never send one. /app checks the token; here it only picks the destination.
// - Anyone else: go to the public storefront check at /scan.
// The template's "type your shop domain" login form was removed: App Store requirement 2.3.1
// says apps must not ask merchants to enter their myshopify.com URL manually.
import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

import { legacyHostRedirect } from "../../lib/site.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (url.searchParams.get("shop") || request.headers.has("authorization")) {
    throw redirect(`/app${url.search}`);
  }
  const moved = legacyHostRedirect(request);
  if (moved) throw moved;
  throw redirect("/scan", 301); // permanent, so search engines index /scan as the home page
};
