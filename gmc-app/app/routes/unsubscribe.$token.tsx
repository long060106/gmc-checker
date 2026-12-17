// /unsubscribe/<token> — stop the outcome email.
// GET only shows a button (link scanners must not unsubscribe people by accident).
// POST unsubscribes. Mail providers' one-click unsubscribe (RFC 8058) POSTs "List-Unsubscribe=One-Click"
// to the same URL; that is handled by the same action and gets a 2xx response.
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from "react-router";
import type { ReactNode } from "react";
import { Form, data, useActionData, useLoaderData } from "react-router";

import { Icon, type IconName } from "../components/site/Icon";
import { SiteShell, cx } from "../components/site/SiteShell";
import site from "../components/site/site.module.css";
import prisma from "../db.server";

export const meta: MetaFunction = () => [
  { title: "Unsubscribe" },
  { name: "robots", content: "noindex, nofollow" },
];

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const token = params.token ?? "";
  const entry = token
    ? await prisma.waitlistEntry.findUnique({ where: { outcomeToken: token }, select: { unsubscribed: true } })
    : null;
  if (!entry) return data({ found: false as const, unsubscribed: false }, { status: 404 });
  return { found: true as const, unsubscribed: entry.unsubscribed };
};

export const action = async ({ params }: ActionFunctionArgs) => {
  // Both the page button and RFC 8058 one-click land here. The body doesn't change what we do.
  const token = params.token ?? "";
  if (token) {
    await prisma.waitlistEntry.updateMany({ where: { outcomeToken: token }, data: { unsubscribed: true } });
  }
  // Always 200: one-click clients only need a 2xx, and we don't reveal whether a token exists.
  return { done: true as const };
};

function Card({
  tone,
  icon,
  title,
  text,
  children,
}: {
  tone: "info" | "pass" | "na";
  icon: IconName;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <SiteShell>
      <div className={cx(site.container, site.utility)}>
        <div className={site.utilityCard}>
          <span className={cx(site.utilityIcon, site[`utilityIcon_${tone}`])}>
            <Icon name={icon} size={24} />
          </span>
          <h1 className={site.utilityTitle}>{title}</h1>
          <p className={site.muted}>{text}</p>
          {children}
        </div>
      </div>
    </SiteShell>
  );
}

export default function UnsubscribePage() {
  const loaded = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();

  if (result?.done || (loaded.found && loaded.unsubscribed)) {
    return (
      <Card tone="pass" icon="checkCircle" title="You're unsubscribed" text="We won't send you the outcome email." />
    );
  }
  if (!loaded.found) {
    return <Card tone="na" icon="minusCircle" title="This link is no longer valid" text="Nothing was changed." />;
  }
  return (
    <Card
      tone="info"
      icon="mail"
      title="Stop the outcome email?"
      text="This only affects the one-question email about your Merchant Center review."
    >
      <Form method="post">
        <button className={cx(site.btn, site.btnPrimary, site.btnLg, site.btnBlock)} type="submit">
          Unsubscribe
        </button>
      </Form>
    </Card>
  );
}
