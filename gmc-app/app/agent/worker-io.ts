// What each worker gets and gives back, and the code checks on its answers.
// Production and the eval build requests here, so both send exactly the same prompt.
import type { Status } from "../engine/types";
import { PLAYBOOKS } from "./playbooks";
import type { WorkerId } from "./types";
import { dummyPhones, inventedFacts, missingQuotes, normalize, outcomeClaims, placeholderMismatch, unfilled } from "./validate";
import {
  TERM_FIELDS,
  WORKER_RULES,
  WORKERS,
  type ClaimType,
  type IdentityField,
  type TemplateType,
  type TermField,
} from "./workers";

export interface Page {
  url: string;
  text: string;
}

// Keys are the slot names in workers.ts (WorkerTask.input).
export interface WorkerInputs {
  classify_notice: { NOTICE: string; ISSUES: Array<{ id: string; title: string; names: string[] }> };
  find_policy_products: { POLICY: string; CATEGORIES: string[]; PRODUCTS: Array<{ handle: string; title: string; text: string }> };
  read_policy_terms: { POLICIES: string };
  compare_identity: { PAGES: Page[]; MERCHANT_CENTER: { name: string; address: string; phone: string; email: string } };
  find_claims: { PAGES: Page[] };
  find_template_text: { STORE: { name: string; domain: string }; PAGES: Page[] };
  draft_policy: { SECTION: PolicySection; FACTS: Record<string, string>; CURRENT: string; MISSING: string[] };
  summarize_changes: { DIFF: Array<{ checkId: string; title: string; before: Status; after: Status; evidence: string }> };
}

// The shapes of the JSON schemas in workers.ts. Structured outputs make the model's JSON match them.
export interface WorkerOutputs {
  classify_notice: { issues: Array<{ id: string; quote: string }>; language: string };
  find_policy_products: { matches: Array<{ handle: string; category: string; quote: string }> };
  read_policy_terms: { terms: Record<TermField, { value: string; quote: string; specific: boolean }> };
  compare_identity: {
    facts: Array<{ field: IdentityField; value: string; url: string; quote: string }>;
    conflicts: Array<{ field: IdentityField; fact: number; with: number | "merchant_center"; why: string }>;
  };
  find_claims: { claims: Array<{ url: string; quote: string; type: ClaimType }> };
  find_template_text: { items: Array<{ url: string; quote: string; type: TemplateType }> };
  draft_policy: { text: string; placeholders: string[] };
  summarize_changes: { lines: Array<{ checkId: string; text: string }> };
}

/** One worker task with its input, for code that handles many workers. */
export type WorkerJob = { [W in WorkerId]: { worker: W; input: WorkerInputs[W] } }[WorkerId];

/** The issues classify_notice picks from: every playbook Google can name. */
export const NOTICE_ISSUES = PLAYBOOKS.filter((p) => p.issueNames.length).map((p) => ({ id: p.id, title: p.title, names: p.issueNames }));

export interface WorkerRequest {
  system: string; // the same on every call of a worker, so it can be cached
  user: string;
  schema: Record<string, unknown>;
}

export function buildRequest<W extends WorkerId>(worker: W, input: WorkerInputs[W]): WorkerRequest {
  const task = WORKERS[worker];
  return {
    system: `${WORKER_RULES}\n\n${task.instructions}`,
    // JSON keeps store text inside string values, where it can't pass for the prompt's own words.
    user: `<input>\n${JSON.stringify(input, null, 2)}\n</input>`,
    schema: task.output,
  };
}

export const isNotStated = (value: string) => normalize(value) === "not stated";

/** Each term in the merchant's words, as it appears in a [FILL IN: ...]. */
export const TERM_LABELS: Record<TermField, string> = {
  return_window: "how many days customers have to return an item",
  return_method: "how to start a return",
  return_shipping_cost: "who pays for return shipping",
  restocking_fee: "any restocking fee",
  refund_method: "how refunds are paid",
  refund_timing: "how many days refunds take",
  shipping_cost: "shipping costs",
  delivery_time: "delivery times",
  ships_from: "where orders ship from",
  international_returns: "how international returns work",
};

// What a drafted section must state. SHP-01 checks the shipping terms on the live store; RET-02
// ("window, method, fees, timing") will check the refund terms once it is written.
export const SECTION_TERMS = {
  "Return and refund policy": ["return_window", "return_method", "return_shipping_cost", "refund_method", "refund_timing"],
  "Shipping policy": ["shipping_cost", "delivery_time"],
} as const satisfies Record<string, readonly TermField[]>;
export type PolicySection = keyof typeof SECTION_TERMS;

/**
 * MISSING for draft_policy: the section's terms that FACTS doesn't answer and CURRENT doesn't state
 * specifically. FACTS keys that are term fields count as answers; current is read_policy_terms on CURRENT.
 */
export function missingTerms(section: PolicySection, facts: Record<string, string>, current?: WorkerOutputs["read_policy_terms"]["terms"]): string[] {
  const stated = (f: TermField) => !!facts[f]?.trim() || (!!current && !isNotStated(current[f].value) && current[f].specific);
  return SECTION_TERMS[section].filter((f) => !stated(f)).map((f) => TERM_LABELS[f]);
}

// Status order for summarize_changes. "na" means the check couldn't run, so anything is better.
const RANK: Record<Status, number> = { na: -1, fail: 0, warn: 1, pass: 2 };

// What the code checks read from one answer. Each worker lists the validators that apply (workers.ts).
interface AnswerParts {
  quotes?: Array<{ quote: string; source: string; where: string }>;
  ids?: Array<{ value: string; allowed: readonly string[]; what: string }>;
  texts?: string[]; // text the merchant reads
  draft?: { text: string; listed: string[]; sources: string };
  unfilled?: string[]; // MISSING items the draft has no placeholder for
  phones?: Array<{ where: string; number: string; listed: boolean }>; // dummy phone numbers code found on the pages
  problems?: string[]; // the worker's own rules, which always apply
}

const urlsOf = (pages: Page[]) => pages.map((p) => p.url);
const digitsOf = (s: string) => s.replace(/\D/g, "");
const textAt = (pages: Page[], url: string) => pages.find((p) => p.url === url)?.text ?? "";
const MC_FIELD: Record<IdentityField, keyof WorkerInputs["compare_identity"]["MERCHANT_CENTER"] | null> = {
  business_name: "name",
  address: "address",
  phone: "phone",
  email: "email",
  ships_from: null,
};

const PARTS: { [W in WorkerId]: (input: WorkerInputs[W], output: WorkerOutputs[W]) => AnswerParts } = {
  classify_notice: (i, o) => ({
    quotes: o.issues.map((x) => ({ quote: x.quote, source: i.NOTICE, where: x.id })),
    ids: o.issues.map((x) => ({ value: x.id, allowed: i.ISSUES.map((s) => s.id), what: "issue id" })),
  }),

  find_policy_products: (i, o) => {
    const product = (handle: string) => i.PRODUCTS.find((p) => p.handle === handle);
    return {
      // The quote must come from the flagged product itself, not from another product.
      quotes: o.matches.map((m) => {
        const p = product(m.handle);
        return { quote: m.quote, source: p ? `${p.title}\n${p.text}` : "", where: m.handle };
      }),
      ids: o.matches.flatMap((m) => [
        { value: m.handle, allowed: i.PRODUCTS.map((p) => p.handle), what: "handle" },
        { value: m.category, allowed: i.CATEGORIES, what: "category" },
      ]),
    };
  },

  read_policy_terms: (i, o) => {
    const terms = TERM_FIELDS.map((field) => ({ field, ...o.terms[field] }));
    return {
      quotes: terms.filter((t) => !isNotStated(t.value)).map((t) => ({ quote: t.quote, source: i.POLICIES, where: t.field })),
      problems: terms.filter((t) => isNotStated(t.value) && t.quote.trim()).map((t) => `${t.field}: "not stated" needs an empty quote`),
    };
  },

  compare_identity: (i, o) => {
    const isFact = (n: number) => Number.isInteger(n) && n >= 0 && n < o.facts.length;
    return {
      quotes: o.facts.map((f) => ({ quote: f.quote, source: textAt(i.PAGES, f.url), where: `${f.field} on ${f.url}` })),
      ids: o.facts.map((f) => ({ value: f.url, allowed: urlsOf(i.PAGES), what: "url" })),
      problems: o.conflicts.flatMap((c) => {
        if (!isFact(c.fact)) return [`conflict: there is no fact ${c.fact}`];
        if (c.with !== "merchant_center") return isFact(c.with) && c.with !== c.fact ? [] : [`conflict: there is no other fact ${c.with}`];
        const key = MC_FIELD[c.field];
        return key && i.MERCHANT_CENTER[key].trim() ? [] : [`conflict: MERCHANT_CENTER has no ${c.field}`];
      }),
    };
  },

  find_claims: (i, o) => ({
    quotes: o.claims.map((c) => ({ quote: c.quote, source: textAt(i.PAGES, c.url), where: c.url })),
    ids: o.claims.map((c) => ({ value: c.url, allowed: urlsOf(i.PAGES), what: "url" })),
  }),

  find_template_text: (i, o) => ({
    quotes: o.items.map((x) => ({ quote: x.quote, source: textAt(i.PAGES, x.url), where: x.url })),
    ids: o.items.map((x) => ({ value: x.url, allowed: urlsOf(i.PAGES), what: "url" })),
    phones: i.PAGES.flatMap((p) =>
      dummyPhones(p.text).map((number) => ({
        where: p.url,
        number,
        listed: o.items.some((x) => x.url === p.url && x.type === "placeholder" && digitsOf(x.quote).includes(digitsOf(number))),
      })),
    ),
  }),

  draft_policy: (i, o) => ({
    texts: [o.text],
    draft: { text: o.text, listed: o.placeholders, sources: [...Object.values(i.FACTS), i.CURRENT].join("\n") },
    unfilled: unfilled(o.text, i.MISSING),
  }),

  summarize_changes: (i, o) => {
    const item = (checkId: string) => i.DIFF.find((d) => d.checkId === checkId);
    return {
      ids: o.lines.map((l) => ({ value: l.checkId, allowed: i.DIFF.map((d) => d.checkId), what: "checkId" })),
      texts: o.lines.map((l) => l.text),
      problems: o.lines.flatMap((l) => {
        const d = item(l.checkId);
        return d && RANK[d.after] <= RANK[d.before] ? [`${l.checkId}: its status didn't get better`] : [];
      }),
    };
  },
};

/** What the code checks find wrong with a worker answer. [] = Fixlog can use it. */
export function checkAnswer<W extends WorkerId>(worker: W, input: WorkerInputs[W], output: WorkerOutputs[W]): string[] {
  let parts: AnswerParts;
  try {
    parts = PARTS[worker](input, output);
  } catch {
    return ["the answer doesn't have the fields the schema asks for"];
  }
  const problems = [...(parts.problems ?? [])];
  for (const v of WORKERS[worker].validators) {
    if (v === "quotes_exist") {
      for (const q of parts.quotes ?? []) {
        if (missingQuotes([q.quote], q.source).length) problems.push(`${q.where}: this quote isn't in the input: "${q.quote}"`);
      }
    }
    if (v === "ids_known") {
      for (const x of parts.ids ?? []) if (!x.allowed.includes(x.value)) problems.push(`unknown ${x.what}: "${x.value}"`);
    }
    if (v === "no_outcome_claims") {
      for (const t of parts.texts ?? []) for (const c of outcomeClaims(t)) problems.push(`predicts what Google will do: "${c}"`);
    }
    if (v === "placeholders_listed" && parts.draft) {
      for (const p of placeholderMismatch(parts.draft.text, parts.draft.listed)) problems.push(`placeholder must be in both text and the list: ${p}`);
    }
    if (v === "facts_from_input" && parts.draft) {
      for (const f of inventedFacts(parts.draft.text, parts.draft.sources)) problems.push(`not in FACTS or CURRENT: "${f}"`);
    }
    if (v === "missing_filled") {
      for (const m of parts.unfilled ?? []) problems.push(`MISSING item without its placeholder: [FILL IN: ${m}]`);
    }
    if (v === "dummy_phones_listed") {
      for (const p of parts.phones ?? []) if (!p.listed) problems.push(`${p.where}: "${p.number}" is a dummy phone number; list it as a placeholder`);
    }
  }
  return problems;
}
