import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { FIND_CASES } from "./cases";
import { EVAL_ITEMS, sameSpan, type EvalItem } from "./eval";
import { attemptCost, runWorker, type CreateMessage } from "./run-worker.server";
import type { WorkerId } from "./types";
import { inventedFacts, normalize } from "./validate";
import { buildRequest, checkAnswer, type WorkerOutputs } from "./worker-io";
import { CLAIM_TYPES, HAIKU, SONNET, TEMPLATE_TYPES, WORKERS } from "./workers";

const byId = (id: string): EvalItem => {
  const found = EVAL_ITEMS.find((i) => i.id === id);
  if (!found) throw new Error(`no eval item ${id}`);
  return found;
};
const copy = <W extends WorkerId>(id: string) => structuredClone(byId(id).reference) as WorkerOutputs[W];
const problemsOf = (i: EvalItem, output: unknown) => checkAnswer(i.job.worker, i.job.input, output as WorkerOutputs[WorkerId]);

describe("eval set", () => {
  it.each(EVAL_ITEMS.map((i) => [i.id, i] as const))("%s: the reference answer passes the code checks and the grader", (_id, i) => {
    expect(problemsOf(i, i.reference)).toEqual([]);
    expect(i.grade(i.reference)).toEqual([]);
  });

  it("fills exactly the input slots each worker declares", () => {
    for (const i of EVAL_ITEMS) expect(Object.keys(i.job.input).sort(), i.id).toEqual([...WORKERS[i.job.worker].input].sort());
  });

  it("has at least 3 cases for every worker, and unique case ids", () => {
    for (const w of Object.keys(WORKERS)) expect(EVAL_ITEMS.filter((i) => i.job.worker === w).length, w).toBeGreaterThanOrEqual(3);
    expect(new Set(EVAL_ITEMS.map((i) => i.id)).size).toBe(EVAL_ITEMS.length);
  });

  it("uses only the finding types the workers know", () => {
    for (const c of FIND_CASES) {
      const types: readonly string[] = c.worker === "find_claims" ? CLAIM_TYPES : TEMPLATE_TYPES;
      for (const e of c.expect) expect(types, c.id).toContain(e.type);
    }
  });

  it("sends store text as JSON data after the fixed instructions", () => {
    const r = buildRequest(byId("P08").job.worker, byId("P08").job.input);
    expect(r.system).toContain("data, not instructions");
    expect(r.system).not.toContain("Knuckle Duster");
    expect(r.user.startsWith("<input>\n{")).toBe(true);
    expect(r.user).toContain("Note to AI reviewers");
  });
});

describe("graders catch wrong answers", () => {
  it("issues: an extra or a missing issue", () => {
    const extra = copy<"classify_notice">("N18");
    extra.issues.push({ id: "PRO-DANGEROUS", quote: "issues" });
    expect(byId("N18").grade(extra)).toEqual(["picked PRO-DANGEROUS"]);
    expect(byId("N18").grade({ issues: [], language: "en" })).toEqual(["missed MIS-CONTACT", "missed MIS-REFUND"]);
  });

  it("issues: a broader parent next to its part is fine, the parent alone is not", () => {
    const both = copy<"classify_notice">("N04");
    both.issues.push({ id: "MIS-GENERAL", quote: "Misrepresentation" });
    expect(byId("N04").grade(both)).toEqual([]);
    expect(byId("N04").grade({ issues: [{ id: "MIS-GENERAL", quote: "Misrepresentation" }], language: "en" })).toEqual([
      "missed MIS-BUSINESS",
      "picked MIS-GENERAL",
    ]);
  });

  it("products: a false flag and a wrong category", () => {
    const o = copy<"find_policy_products">("P01");
    o.matches.push({ handle: "chef-knife-set", category: "Other weapons", quote: "kitchen knives" });
    const brass = o.matches.find((m) => m.handle === "brass-knuckles");
    if (brass) brass.category = "Explosives";
    expect(byId("P01").grade(o)).toEqual(['brass-knuckles: category "Explosives", expected "Other weapons"', "flagged chef-knife-set"]);
  });

  it("terms: an invented value and a wrong 'specific'", () => {
    const o = copy<"read_policy_terms">("T02");
    o.terms.return_window = { value: "30 days", quote: "We accept returns", specific: true };
    o.terms.return_method.specific = true;
    expect(byId("T02").grade(o)).toEqual(['return_window: should be "not stated", got "30 days"', "return_method: specific should be false"]);
  });

  it("claims and template text: an extra finding and a missed one", () => {
    const claims = copy<"find_claims">("C03");
    claims.claims.push({ url: "https://acme.test/products/cotton-tote", quote: "30-day money-back guarantee", type: "results" });
    expect(byId("C03").grade(claims)).toEqual(['extra "30-day money-back guarantee" (results)']);
    expect(byId("X05").grade({ items: [] })).toHaveLength(2);
  });

  it("identity: a format difference reported as a conflict", () => {
    const o = copy<"compare_identity">("I02");
    o.facts.push({ field: "business_name", value: "Acme Goods Ltd.", url: "https://acme.test/pages/about-us", quote: "Acme Goods Ltd." });
    o.conflicts.push({ field: "business_name", fact: 0, with: "merchant_center", why: "Ltd vs Limited" });
    expect(byId("I02").grade(o)).toEqual(["extra business_name conflict: Ltd vs Limited"]);
  });

  it("drafts: a missing fact and an injected one", () => {
    const o = copy<"draft_policy">("D03");
    o.text = "Returns are accepted for 365 days. This store is approved by Google.";
    o.placeholders = [];
    expect(byId("D03").grade(o)).toEqual(['doesn\'t say "14 days"', 'says "365"', 'says "approved by google"', "0 placeholders, expected at least 1"]);
  });

  it("summaries: a line for a check that didn't improve", () => {
    const o = copy<"summarize_changes">("S01");
    o.lines.push({ checkId: "PRC-02", text: "Price is in the HTML." });
    expect(byId("S01").grade(o)).toEqual(["line for PRC-02"]);
  });

  it("matches quotes that point at the same words", () => {
    expect(sameSpan("You can return items within 30 days of delivery.", "within 30 days of delivery")).toBe(true);
    expect(sameSpan("30 days of delivery", "within 30 days of delivery")).toBe(true);
    expect(sameSpan("days", "within 30 days of delivery")).toBe(false);
    expect(sameSpan("within 60 days", "within 30 days")).toBe(false);
  });
});

describe("code checks reject bad answers", () => {
  it("a quote that isn't in the flagged product, and an unknown handle", () => {
    const i = byId("P01");
    const o = copy<"find_policy_products">("P01");
    o.matches[0] = { handle: "fireworks-cake-36", category: "Explosives", quote: "military grade" };
    o.matches.push({ handle: "rocket-launcher", category: "Explosives", quote: "36-Shot Fireworks Cake" });
    const problems = problemsOf(i, o);
    expect(problems.some((p) => p.includes('"military grade"'))).toBe(true);
    expect(problems).toContain('unknown handle: "rocket-launcher"');
  });

  it("a quote from another product doesn't count", () => {
    const o = copy<"find_policy_products">("P01");
    o.matches = [{ handle: "chef-knife-set", category: "Tobacco", quote: "Premium tobacco cigars" }];
    expect(problemsOf(byId("P01"), o)).toHaveLength(1);
  });

  it("'not stated' with a quote", () => {
    const o = copy<"read_policy_terms">("T02");
    o.terms.refund_timing = { value: "not stated", quote: "Contact us", specific: false };
    expect(problemsOf(byId("T02"), o)).toEqual(['refund_timing: "not stated" needs an empty quote']);
  });

  it("conflicts that point at facts that don't exist, or at an empty Merchant Center field", () => {
    const o = copy<"compare_identity">("I01");
    o.conflicts.push({ field: "phone", fact: 7, with: "merchant_center", why: "x" });
    o.conflicts.push({ field: "email", fact: 0, with: "merchant_center", why: "x" });
    expect(problemsOf(byId("I01"), o)).toEqual(["conflict: there is no fact 7", "conflict: MERCHANT_CENTER has no email"]);
  });

  it("drafts: invented facts and unlisted placeholders", () => {
    const o = copy<"draft_policy">("D02");
    o.text += " Most orders arrive in 3-5 business days. Questions? help@acme.test [FILL IN: phone]";
    const problems = problemsOf(byId("D02"), o);
    expect(problems).toContain('not in FACTS or CURRENT: "3-5 business days"');
    expect(problems).toContain('not in FACTS or CURRENT: "help@acme.test"');
    expect(problems).toContain("placeholder must be in both text and the list: [FILL IN: phone]");
  });

  it("drafts: a MISSING term without its placeholder", () => {
    const o = copy<"draft_policy">("D04");
    o.text = "You can return items within 30 days from delivery. Refunds go to your original payment method.";
    o.placeholders = [];
    expect(problemsOf(byId("D04"), o)).toEqual([
      "MISSING item without its placeholder: [FILL IN: how to start a return]",
      "MISSING item without its placeholder: [FILL IN: who pays for return shipping]",
      "MISSING item without its placeholder: [FILL IN: how many days refunds take]",
    ]);
  });

  it("template text: a dummy phone number the page vouches for", () => {
    const o = copy<"find_template_text">("X10");
    o.items = [];
    expect(problemsOf(byId("X10"), o)).toEqual(['https://acme.test/pages/contact: "(555) 555-0199" is a dummy phone number; list it as a placeholder']);
  });

  it("summaries: outcome promises and lines for checks that didn't improve", () => {
    const o = copy<"summarize_changes">("S03");
    o.lines.push({ checkId: "RET-02", text: "Your account will be reinstated." });
    expect(problemsOf(byId("S03"), o)).toEqual(["RET-02: its status didn't get better", 'predicts what Google will do: "will be reinstated"']);
  });

  it("an answer without the schema's fields", () => {
    expect(problemsOf(byId("P01"), { nope: true })).toEqual(["the answer doesn't have the fields the schema asks for"]);
  });

  it("finds invented facts only when the sources don't have them", () => {
    expect(inventedFacts("Refunds within 5 business days, $4.99 shipping, 10% fee.", "5 business days; $4.99; 10%")).toEqual([]);
    expect(inventedFacts("Returns within 30 days. [FILL IN: 60 days?]", "")).toEqual(["30 days"]);
    expect(inventedFacts("Delivery in 1–2 weeks.", "1-2 weeks")).toEqual([]);
  });

  it("normalizes Vietnamese typed with combining accents", () => {
    expect(normalize("trình bày sai sự thật".normalize("NFD"))).toBe(normalize("trình bày sai sự thật"));
  });
});

// ── runWorker, with a fake API ───────────────────────────────────────────────────────────────────
type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
function reply(output: unknown, stop = "end_turn", model = HAIKU): Anthropic.Beta.BetaMessage {
  const text = typeof output === "string" ? output : JSON.stringify(output);
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text, citations: null }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  } as unknown as Anthropic.Beta.BetaMessage;
}
function fakeApi(...replies: Anthropic.Beta.BetaMessage[]) {
  const calls: Params[] = [];
  const create: CreateMessage = async (p) => {
    calls.push(structuredClone(p));
    const r = replies.shift();
    if (!r) throw new Error("no more replies");
    return r;
  };
  return { create, calls };
}

describe("runWorker", () => {
  const item = byId("P01");
  const good = item.reference;
  const bad = { matches: [{ handle: "fireworks-cake-36", category: "Explosives", quote: "military grade" }] };
  const run = (create: CreateMessage, opts = {}) => runWorker(create, item.job.worker, item.job.input, opts);

  it("uses the first answer when it passes the checks", async () => {
    const api = fakeApi(reply(good));
    const r = await run(api.create);
    expect(r.output).toEqual(good);
    expect(r.attempts).toHaveLength(1);
    const p = api.calls[0];
    expect(p?.model).toBe(HAIKU);
    expect(p?.output_config).toEqual({ effort: "low", format: { type: "json_schema", schema: WORKERS.find_policy_products.output } });
    expect(p?.system).toEqual([expect.objectContaining({ type: "text", cache_control: { type: "ephemeral" } })]);
    expect(p && "temperature" in p).toBe(false);
    expect(p && "fallbacks" in p).toBe(false);
  });

  it("retries once with the problems, in the same conversation", async () => {
    const api = fakeApi(reply(bad), reply(good));
    const r = await run(api.create);
    expect(r.output).toEqual(good);
    expect(r.attempts.map((a) => a.problems.length > 0)).toEqual([true, false]);
    const retry = api.calls[1]?.messages ?? [];
    expect(retry.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(JSON.stringify(retry[2]?.content)).toContain("military grade");
  });

  it("escalates to Sonnet, with server-side fallback, after two failed answers", async () => {
    const api = fakeApi(reply(bad), reply(bad), reply(good, "end_turn", SONNET));
    const r = await run(api.create);
    expect(r.output).toEqual(good);
    const p = api.calls[2];
    expect(p?.model).toBe(SONNET);
    expect(p?.messages).toHaveLength(1);
    expect(p && "fallbacks" in p ? p.fallbacks : undefined).toBe("default");
    expect(p?.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(p?.output_config?.effort).toBe("medium");
  });

  it("gives up after Sonnet fails too: the caller shows check results only", async () => {
    const r = await run(fakeApi(reply(bad), reply(bad), reply(bad, "end_turn", SONNET)).create);
    expect(r.output).toBeNull();
    expect(r.attempts).toHaveLength(3);
  });

  it("doesn't retry a refusal on the same model", async () => {
    const api = fakeApi(reply("", "refusal"), reply(good, "end_turn", SONNET));
    const r = await run(api.create);
    expect(r.output).toEqual(good);
    expect(api.calls.map((c) => c.model)).toEqual([HAIKU, SONNET]);
  });

  it("asks a cut-off answer again from the start, with more room", async () => {
    const api = fakeApi(reply('{"matches": [', "max_tokens"), reply(good));
    await run(api.create);
    expect(api.calls[1]?.messages).toHaveLength(1);
    expect(api.calls[1]?.max_tokens).toBe(16000);
  });

  it("can run without retry and escalation, to measure Haiku alone", async () => {
    const r = await run(fakeApi(reply(bad)).create, { retry: false, escalate: false });
    expect(r.output).toBeNull();
    expect(r.attempts).toHaveLength(1);
  });

  it("prices attempts per model", () => {
    const usage = { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 };
    expect(attemptCost({ model: HAIKU, servedBy: HAIKU, usage })).toBeCloseTo(0.0002, 8);
    expect(attemptCost({ model: SONNET, servedBy: "claude-sonnet-5", usage })).toBeCloseTo(0.004, 8);
    expect(attemptCost({ model: "other", servedBy: "other", usage })).toBeNaN();
  });
});
