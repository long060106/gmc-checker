import type { Config } from "@react-router/dev/config";

export default {
  // Render ends HTTPS at its proxy, so the server builds request.url as http://fixlog.me/... while browsers send
  // Origin: https://fixlog.me. Since react-router 7.18.3 the action CSRF check compares the full origin, scheme
  // included, so without this list every form POST (scan, snapshot, Merchant Center info, Pass) fails with a 400.
  // Hosts only, no wildcards: other origins are still rejected.
  allowedActionOrigins: ["fixlog.me", "gmc-checker-wgme.onrender.com"],
} satisfies Config;
