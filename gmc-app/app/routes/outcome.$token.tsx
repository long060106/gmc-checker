// Public page reached from the day-14 outcome email: /outcome/<token>
// Email security scanners open every link in an email, so a GET never records anything.
// The answer is saved only when the person presses a button (POST).
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from "react-router";
import { Form, data, useActionData, useLoaderData, useNavigation } from "react-router";

import { Icon } from "../components/site/Icon";
import { SiteShell, cx } from "../components/site/SiteShell";
import site from "../components/site/site.module.css";
import prisma from "../db.server";

export const meta: MetaFunction = () => [
  { title: "Did Google finish your review?" },
  { name: "robots", content: "noindex, nofollow" },
];

const ANSWERS = {
  reinstated: "Reinstated",
  rejected: "Rejected",
  pending: "Still waiting",
} as const;
type Answer = keyof typeof ANSWERS;
const isAnswer = (v: unknown): v is Answer => typeof v === "string" && v in ANSWERS;

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const token = params.token ?? "";
  const entry = token
    ? await prisma.waitlistEntry.findUnique({
        where: { outcomeToken: token },
        select: { outcomeAnswer: true },
      })
    : null;
  if (!entry) return data({ found: false as const }, { status: 404 });
  const picked = new URL(request.url).searchParams.get("a");
  return {
    found: true as const,
    previous: isAnswer(entry.outcomeAnswer) ? entry.outcomeAnswer : null,
    picked: isAnswer(picked) ? picked : null, // from the email link; only highlights a button
  };
};

export const action = async ({ params, request }: ActionFunctionArgs) => {
  const token = params.token ?? "";
  const form = await request.formData();
  const answer = form.get("answer");
  if (!isAnswer(answer)) return data({ ok: false as const, error: "Please pick one of the three answers." }, { status: 400 });
  const { count } = await prisma.waitlistEntry.updateMany({
    where: { outcomeToken: token },
    data: { outcomeAnswer: answer, outcomeAnsweredAt: new Date() },
  });
  if (!count) return data({ ok: false as const, error: "This link is no longer valid." }, { status: 404 });
  return { ok: true as const, answer };
};

export default function OutcomePage() {
  const loaded = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();

  if (!loaded.found) {
    return (
      <SiteShell>
        <div className={cx(site.container, site.utility)}>
          <div className={site.utilityCard}>
            <span className={cx(site.utilityIcon, site.utilityIcon_na)}>
              <Icon name="minusCircle" size={24} />
            </span>
            <h1 className={site.utilityTitle}>This link is no longer valid</h1>
            <p className={site.muted}>It may have expired or been typed incorrectly. Nothing was recorded.</p>
          </div>
        </div>
      </SiteShell>
    );
  }

  if (result?.ok) {
    return (
      <SiteShell>
        <div className={cx(site.container, site.utility)}>
          <div className={site.utilityCard} role="status">
            <span className={cx(site.utilityIcon, site.utilityIcon_pass)}>
              <Icon name="checkCircle" size={24} />
            </span>
            <h1 className={site.utilityTitle}>Thanks, your answer is saved</h1>
            <p>
              You answered: <strong>{ANSWERS[result.answer]}</strong>.{" "}
              {result.answer === "pending"
                ? "Reviews can take up to 2 weeks or longer. You can come back to this link later and update your answer."
                : "You can change it by opening this link again."}
            </p>
            <p className={site.small}>
              We only use answers as counts (for example, how many people were reinstated). We never publish your email
              or your store.
            </p>
          </div>
        </div>
      </SiteShell>
    );
  }

  const order: Answer[] = loaded.picked
    ? [loaded.picked, ...(Object.keys(ANSWERS) as Answer[]).filter((a) => a !== loaded.picked)]
    : (Object.keys(ANSWERS) as Answer[]);
  const busy = nav.state !== "idle";

  return (
    <SiteShell>
      <div className={cx(site.container, site.utility)}>
        <div className={site.utilityCard}>
          <span className={cx(site.utilityIcon, site.utilityIcon_info)}>
            <Icon name="clipboard" size={24} />
          </span>
          <h1 className={site.utilityTitle}>Did Google finish reviewing your Merchant Center account?</h1>
          <p className={site.muted}>One click. This tells us what happened after the fixes, nothing else.</p>
          {loaded.previous && (
            <p className={site.small}>
              Your last answer was <strong>{ANSWERS[loaded.previous]}</strong>. Pick again to update it.
            </p>
          )}
          <Form method="post" className={site.choices}>
            {order.map((a) => (
              <button
                key={a}
                className={cx(
                  site.btn,
                  a === loaded.picked ? site.btnPrimary : site.btnSecondary,
                  site.btnLg,
                  site.btnBlock,
                )}
                type="submit"
                name="answer"
                value={a}
                disabled={busy}
              >
                {ANSWERS[a]}
              </button>
            ))}
          </Form>
          {result && !result.ok && (
            <div role="alert" className={cx(site.callout, site.callout_fail)}>
              <Icon name="alertTriangle" />
              <p>{result.error}</p>
            </div>
          )}
        </div>
      </div>
    </SiteShell>
  );
}
