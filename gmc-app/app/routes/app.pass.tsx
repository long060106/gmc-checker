// Review Pass: $29 one time, 60 days. Charged through Shopify Billing (App Store rule 1.2.1).
// Copy rules: say what it unlocks, never that it improves the odds. Google alone decides.
// Refund: within 7 days, once per store, for the tool (never tied to the review outcome).
// Asking ends the pass at once; the money goes back manually from the Partner Dashboard (see SETUP.md §9).
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getPass } from "../lib/pass.server";
import { canBuy, FREE_ATTEMPTS, PASS_DAYS, PASS_PLAN, PASS_PRICE_USD, REFUND_DAYS, refundable, type ReturnNotice } from "../lib/pass";

const DAY = 24 * 3600_000;

const NOTICES: Record<ReturnNotice, { tone: "info" | "warning"; heading: string; text: string }> = {
  declined: {
    tone: "info",
    heading: "No purchase was completed",
    text: "Nothing was charged. You can get the pass whenever you need it.",
  },
  processing: {
    tone: "info",
    heading: "Shopify hasn't confirmed the purchase yet",
    text: "If you approved the charge, reload this page in a minute. Otherwise nothing was charged.",
  },
  refunded: {
    tone: "info",
    heading: "This pass has ended",
    text: "You asked for a refund on this purchase, so the pass is no longer active.",
  },
  unknown: {
    tone: "warning",
    heading: "We couldn't check your purchase",
    text: "Shopify didn't answer just now. If you approved the charge, it is saved with Shopify: reload this page in a minute.",
  },
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  // Shopify sends the merchant back here with ?charge_id=… after they approve or decline.
  const chargeId = new URL(request.url).searchParams.get("charge_id");
  const { pass, testStore, priorRefunds, notice } = await getPass(admin, session.shop, chargeId);
  const canRefund = refundable(pass, priorRefunds);
  return {
    pass,
    testStore,
    notice,
    canRefund,
    refundUsed: priorRefunds > 0, // the 7-day refund is once per store
    refundUntil: canRefund && pass.active ? new Date(Date.parse(pass.purchasedAt) + REFUND_DAYS * DAY).toISOString() : null,
  };
};

type ActionResult =
  | { intent: "buy"; error: string }
  | { intent: "refund"; ok: true; test: boolean }
  | { intent: "refund"; ok: false; error: string }
  | null;

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session, admin, billing } = await authenticate.admin(request);
  const form = await request.formData();
  const { pass, testStore, priorRefunds } = await getPass(admin, session.shop);

  if (form.get("intent") === "refund") {
    if (!pass.active || !refundable(pass, priorRefunds)) {
      return {
        intent: "refund",
        ok: false,
        error: `The in-app refund is for the first ${REFUND_DAYS} days after buying, once per store. Nothing was changed.`,
      };
    }
    const reason = String(form.get("reason") ?? "").trim().slice(0, 500) || null;
    try {
      await prisma.refundRequest.create({
        data: { shop: session.shop, purchaseId: pass.purchaseId, test: pass.test, reason },
      });
    } catch (e) {
      // P2002 = this purchase already has a request (double click): same result for the merchant.
      if ((e as { code?: string }).code !== "P2002") {
        console.error("[refund] could not save request", e);
        return { intent: "refund", ok: false, error: "We couldn't record the request. Nothing was changed. Please try again." };
      }
    }
    // Shows up in the Render logs; `npm run refunds` lists everything still to refund.
    console.log(`[refund] requested shop=${session.shop} purchase=${pass.purchaseId} test=${pass.test}`);
    return { intent: "refund", ok: true, test: pass.test };
  }

  if (!canBuy(pass)) return null; // already paid; don't charge twice
  const store = session.shop.replace(".myshopify.com", "");
  try {
    // On success this throws a redirect Response to Shopify's approval page; Shopify then returns the merchant here.
    await billing.request({
      plan: PASS_PLAN,
      isTest: testStore,
      returnUrl: `https://admin.shopify.com/store/${store}/apps/${process.env.SHOPIFY_API_KEY}/app/pass`,
    });
  } catch (e) {
    if (e instanceof Response) throw e; // the redirect, not an error
    // App Store rule 2.1.1: no error pages. Log the details, show a plain message.
    console.error("[pass] billing request failed", e, (e as { errorData?: unknown }).errorData);
    return { intent: "buy", error: "We couldn't start the purchase. Nothing was charged. Please try again in a few minutes." };
  }
  return null;
};

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

export default function Pass() {
  const { pass, testStore, notice, canRefund, refundUsed, refundUntil } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const busy = nav.state !== "idle";
  const busyIntent = nav.formData?.get("intent");
  const [reason, setReason] = useState("");

  const refunded = result?.intent === "refund" && result.ok ? result : null;

  return (
    <s-page heading={PASS_PLAN}>
      {result?.intent === "buy" ? (
        <s-banner tone="critical" heading="Purchase not started">
          <s-paragraph>{result.error}</s-paragraph>
        </s-banner>
      ) : null}
      {result?.intent === "refund" && !result.ok ? (
        <s-banner tone="critical" heading="Refund not requested">
          <s-paragraph>{result.error}</s-paragraph>
        </s-banner>
      ) : null}
      {refunded ? (
        <s-banner tone="success" heading="Refund requested. Your pass has ended.">
          <s-paragraph>
            {refunded.test
              ? "This was a test purchase, so there is no money to return."
              : `The $${PASS_PRICE_USD} will be refunded through Shopify, or removed from your Shopify bill if it hasn't been paid yet, within 3 business days. Your scans and review history stay.`}
          </s-paragraph>
        </s-banner>
      ) : null}

      {pass.active ? (
        <s-banner tone="success" heading={`Your pass is active until ${fmtDate(pass.expiresAt)}`}>
          <s-paragraph>
            A snapshot and review kit for every review request until then.
            {pass.test ? " (Test purchase: no money was charged.)" : ""}
          </s-paragraph>
        </s-banner>
      ) : notice && !refunded ? (
        <s-banner tone={NOTICES[notice].tone} heading={NOTICES[notice].heading}>
          <s-paragraph>{NOTICES[notice].text}</s-paragraph>
        </s-banner>
      ) : null}

      <s-section heading={`$${PASS_PRICE_USD} once, for ${PASS_DAYS} days`}>
        <s-stack direction="block" gap="base">
          <s-paragraph>
            A suspension can take more than one round of fix, request a review, wait. Scans are free and unlimited, and so
            is the kit for your first request. The pass covers every request after that for {PASS_DAYS} days, with no
            subscription to remember to cancel.
          </s-paragraph>
          <s-table>
            <s-table-header-row>
              <s-table-header>&nbsp;</s-table-header>
              <s-table-header>Free</s-table-header>
              <s-table-header>Pass</s-table-header>
            </s-table-header-row>
            <s-table-body>
              <s-table-row>
                <s-table-cell>Every finding, with Google&apos;s rule and where to fix it in Shopify</s-table-cell>
                <s-table-cell>Yes</s-table-cell>
                <s-table-cell>Yes</s-table-cell>
              </s-table-row>
              <s-table-row>
                <s-table-cell>Store scans</s-table-cell>
                <s-table-cell>Unlimited</s-table-cell>
                <s-table-cell>Unlimited</s-table-cell>
              </s-table-row>
              <s-table-row>
                <s-table-cell>
                  Pre-review snapshot and review kit: what changed, what is still flagged and where to fix it, earlier
                  requests
                </s-table-cell>
                <s-table-cell>{FREE_ATTEMPTS === 1 ? "First request" : `First ${FREE_ATTEMPTS} requests`}</s-table-cell>
                <s-table-cell>Every request</s-table-cell>
              </s-table-row>
              <s-table-row>
                <s-table-cell>History of your review requests and outcomes</s-table-cell>
                <s-table-cell>Yes</s-table-cell>
                <s-table-cell>Yes</s-table-cell>
              </s-table-row>
            </s-table-body>
          </s-table>
          {canBuy(pass) ? (
            <Form method="post">
              <input type="hidden" name="intent" value="buy" />
              <s-button
                type="submit"
                variant={pass.active ? "secondary" : "primary"}
                {...(busy && busyIntent === "buy" ? { loading: true } : {})}
              >
                {pass.active ? "Test the purchase again" : `Get the pass for $${PASS_PRICE_USD}`}
              </s-button>
            </Form>
          ) : null}
          {pass.active && pass.test ? (
            <s-paragraph>
              <s-text color="subdued">
                Your last purchase was a test purchase, so you can go through it again, for example after reinstalling
                the app. Shopify&apos;s approval page says whether you&apos;ll be billed.
              </s-text>
            </s-paragraph>
          ) : null}
          {!pass.active ? (
            <s-paragraph>
              <s-text color="subdued">
                {refundUsed
                  ? "This store has already used its refund, so a new pass can't be refunded."
                  : `${REFUND_DAYS}-day refund: if the pass isn't useful, ask for your money back on this page within ${REFUND_DAYS} days. One click, no questions needed. Shopify's approval screen will say the purchase is non-refundable: that's Shopify's standard text for one-time charges. Fixlog's refund still applies, and we send it back through Shopify.`}
              </s-text>
            </s-paragraph>
          ) : null}
          {testStore && !pass.active ? (
            <s-paragraph>
              <s-text color="subdued">Development store: this will be a test charge, no money moves.</s-text>
            </s-paragraph>
          ) : null}
        </s-stack>
      </s-section>

      {canRefund && refundUntil ? (
        <s-section heading="Changed your mind?">
          <Form method="post">
            <input type="hidden" name="intent" value="refund" />
            <input type="hidden" name="reason" value={reason} />
            <s-stack direction="block" gap="base">
              <s-paragraph>
                {`You can get a full refund until ${fmtDate(refundUntil)}. Your pass ends as soon as you ask; your scans and review history stay. The refund is for the tool, so it doesn't depend on what Google decides.`}
              </s-paragraph>
              <s-text-field
                label="What didn't work for you? (optional)"
                details="Helps us fix the app. Please don't include customer details."
                value={reason}
                onInput={(e) => setReason(e.currentTarget.value)}
                onChange={(e) => setReason(e.currentTarget.value)}
              ></s-text-field>
              <s-button type="submit" tone="critical" {...(busy && busyIntent === "refund" ? { loading: true } : {})}>
                {`Request a refund of $${PASS_PRICE_USD}`}
              </s-button>
            </s-stack>
          </Form>
        </s-section>
      ) : null}

      <s-section slot="aside" heading="What the pass doesn't do">
        <s-paragraph>
          It doesn&apos;t change how Google reviews your account or how long a review takes, and it can&apos;t promise
          reinstatement. Google alone decides. It gives you a careful check of Google&apos;s published website rules and a
          dated record of what you changed.
        </s-paragraph>
      </s-section>
      <s-section slot="aside" heading="Billing">
        <s-paragraph>
          {`Charged once through your Shopify bill, in USD. It doesn't renew. When it ends, you're back on the free plan: scans stay unlimited and all your history stays. Changed your mind? Ask for a refund on this page within ${REFUND_DAYS} days of buying (once per store), even though Shopify's approval screen calls the purchase non-refundable. We return it through Shopify.`}
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
