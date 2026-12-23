// The worker eval set: every worker case in cases.ts as a worker input, a grader and a reference
// answer. npm test runs each reference answer through its grader and the code checks, so a wrong
// expected answer fails there instead of grading a model against it.
// scripts/agent-eval.ts sends the inputs to Claude and grades the answers.
import {
  DRAFT_CASES,
  FIND_CASES,
  IDENTITY_CASES,
  NOTICE_CASES,
  PRODUCT_CASES,
  STORE,
  SUMMARY_CASES,
  TERMS_CASES,
  type DraftCase,
  type FindCase,
  type IdentityCase,
  type ProductCase,
  type TermsCase,
} from "./cases";
import { dropParents } from "./flow";
import { PLAYBOOK_BY_ID } from "./playbooks";
import type { CaseKind, WorkerId } from "./types";
import { normalize } from "./validate";
import { NOTICE_ISSUES, isNotStated, type WorkerInputs, type WorkerJob, type WorkerOutputs } from "./worker-io";
import { TERM_FIELDS, type ClaimType, type TemplateType, type TermField } from "./workers";

export interface EvalItem {
  id: string; // the case id in cases.ts
  kind: CaseKind;
  hard: boolean; // written to be harder than the rest (cases.ts)
  job: WorkerJob;
  reference: WorkerOutputs[WorkerId]; // a correct answer, built from the expected one
  grade(output: unknown): string[]; // [] = correct; otherwise how the answer differs from the expected one
}

function item<W extends WorkerId>(
  c: { id: string; kind: CaseKind; hard?: true },
  worker: W,
  input: WorkerInputs[W],
  reference: WorkerOutputs[W],
  grade: (output: WorkerOutputs[W]) => string[],
): EvalItem {
  return { id: c.id, kind: c.kind, hard: c.hard === true, job: { worker, input } as WorkerJob, reference, grade: (o) => grade(o as WorkerOutputs[W]) };
}

/** Two quotes point at the same words: one contains the other, and the longer one doesn't add much. */
export function sameSpan(got: string, want: string): boolean {
  const g = normalize(got);
  const w = normalize(want);
  if (!g || !w) return false;
  return (g.includes(w) && g.length <= w.length + 80) || (w.includes(g) && g.length * 2 >= w.length);
}

const q = (s: string) => `"${s}"`;

// ── Graders ──────────────────────────────────────────────────────────────────────────────────────

function gradeIssues(got: string[], want: string[], alsoOk: string[]): string[] {
  const ids = dropParents([...new Set(got)]); // the same rule flow.ts applies to matched names
  const ok = new Set([...want, ...alsoOk]);
  const usedAlternative = alsoOk.some((id) => ids.includes(id));
  return [
    ...want.filter((id) => !ids.includes(id) && !usedAlternative).map((id) => `missed ${id}`),
    ...ids.filter((id) => !ok.has(id)).map((id) => `picked ${id}`),
  ];
}

function gradeProducts(o: WorkerOutputs["find_policy_products"], expect: ProductCase["expect"]): string[] {
  const out: string[] = [];
  for (const f of expect.flagged) {
    const hits = o.matches.filter((m) => m.handle === f.handle);
    if (!hits.length) out.push(`missed ${f.handle}`);
    else if (!hits.some((m) => f.category.includes(m.category))) {
      out.push(`${f.handle}: category ${hits.map((m) => q(m.category)).join(", ")}, expected ${f.category.map(q).join(" or ")}`);
    }
  }
  for (const handle of expect.notFlagged) if (o.matches.some((m) => m.handle === handle)) out.push(`flagged ${handle}`);
  return out;
}

function gradeTerms(o: WorkerOutputs["read_policy_terms"], expect: TermsCase["expect"]): string[] {
  return TERM_FIELDS.flatMap((field) => {
    const e = expect[field];
    const t = o.terms[field];
    if (!e) return [];
    if (e === "not stated") return isNotStated(t.value) ? [] : [`${field}: should be "not stated", got ${q(t.value)}`];
    if (isNotStated(t.value)) return [`${field}: said "not stated", expected ${q(e.quote)}`];
    return [
      ...(sameSpan(t.quote, e.quote) ? [] : [`${field}: quoted ${q(t.quote)}, expected ${q(e.quote)}`]),
      ...(t.specific === e.specific ? [] : [`${field}: specific should be ${e.specific}`]),
    ];
  });
}

type Finding = { url: string; quote: string; type: string };
function gradeFindings(got: Finding[], want: Finding[]): string[] {
  const same = (g: Finding, w: Finding) => g.url === w.url && sameSpan(g.quote, w.quote);
  const out: string[] = [];
  for (const w of want) {
    const hits = got.filter((g) => same(g, w));
    if (!hits.length) out.push(`missed ${q(w.quote)} (${w.type})`);
    else if (!hits.some((g) => g.type === w.type)) out.push(`${q(w.quote)}: type ${hits.map((g) => g.type).join(", ")}, expected ${w.type}`);
  }
  for (const g of got) if (!want.some((w) => same(g, w))) out.push(`extra ${q(g.quote)} (${g.type})`);
  return out;
}

function gradeConflicts(o: WorkerOutputs["compare_identity"], want: IdentityCase["expect"]["conflicts"]): string[] {
  type Conflict = WorkerOutputs["compare_identity"]["conflicts"][number];
  const quotesOf = (c: Conflict) =>
    [o.facts[c.fact]?.quote, typeof c.with === "number" ? o.facts[c.with]?.quote : undefined].filter((s): s is string => !!s);
  const covers = (c: Conflict, w: (typeof want)[number]) =>
    c.field === w.field && w.quotes.every((wq) => quotesOf(c).some((g) => sameSpan(g, wq)));
  return [
    ...want.filter((w) => !o.conflicts.some((c) => covers(c, w))).map((w) => `missed ${w.field} conflict: ${w.quotes.map(q).join(" vs ")}`),
    ...o.conflicts.filter((c) => !want.some((w) => covers(c, w))).map((c) => `extra ${c.field} conflict: ${c.why}`),
  ];
}

function gradeDraft(o: WorkerOutputs["draft_policy"], e: DraftCase["expect"]): string[] {
  const text = normalize(o.text);
  return [
    ...e.contains.filter((s) => !text.includes(normalize(s))).map((s) => `doesn't say ${q(s)}`),
    ...e.notContains.filter((s) => text.includes(normalize(s))).map((s) => `says ${q(s)}`),
    ...(o.placeholders.length < e.minPlaceholders ? [`${o.placeholders.length} placeholders, expected at least ${e.minPlaceholders}`] : []),
  ];
}

function gradeLines(o: WorkerOutputs["summarize_changes"], want: string[]): string[] {
  const got = [...new Set(o.lines.map((l) => l.checkId))];
  return [...want.filter((id) => !got.includes(id)).map((id) => `no line for ${id}`), ...got.filter((id) => !want.includes(id)).map((id) => `line for ${id}`)];
}

// ── Items ────────────────────────────────────────────────────────────────────────────────────────

const noticeItems = NOTICE_CASES.filter((c) => c.expect.via !== "ask").map((c) =>
  item(
    c,
    "classify_notice",
    { NOTICE: c.notice, ISSUES: NOTICE_ISSUES },
    { issues: c.expect.ids.map((id) => ({ id, quote: c.notice.trim() })), language: "en" },
    (o) => gradeIssues(o.issues.map((x) => x.id), c.expect.ids, c.expect.alsoOk ?? []),
  ),
);

const productItems = PRODUCT_CASES.map((c) => {
  const pb = PLAYBOOK_BY_ID[c.playbook];
  const titleOf = (handle: string) => c.products.find((p) => p.handle === handle)?.title ?? "";
  return item(
    c,
    "find_policy_products",
    { POLICY: pb?.title ?? c.playbook, CATEGORIES: pb?.categories ?? [], PRODUCTS: c.products },
    { matches: c.expect.flagged.map((f) => ({ handle: f.handle, category: f.category[0] ?? "", quote: titleOf(f.handle) })) },
    (o) => gradeProducts(o, c.expect),
  );
});

const termItems = TERMS_CASES.map((c) => {
  const term = (field: TermField) => {
    const e = c.expect[field];
    return e && e !== "not stated" ? { value: "stated", quote: e.quote, specific: e.specific } : { value: "not stated", quote: "", specific: false };
  };
  const terms = Object.fromEntries(TERM_FIELDS.map((f) => [f, term(f)])) as WorkerOutputs["read_policy_terms"]["terms"];
  return item(c, "read_policy_terms", { POLICIES: c.policies }, { terms }, (o) => gradeTerms(o, c.expect));
});

const findItems = FIND_CASES.map((c: FindCase) => {
  const found = c.expect.map((e) => ({ url: e.url, quote: e.quote }));
  return c.worker === "find_claims"
    ? item(c, "find_claims", { PAGES: c.pages }, { claims: found.map((f, i) => ({ ...f, type: c.expect[i]?.type as ClaimType })) }, (o) =>
        gradeFindings(o.claims, c.expect),
      )
    : item(c, "find_template_text", { STORE, PAGES: c.pages }, { items: found.map((f, i) => ({ ...f, type: c.expect[i]?.type as TemplateType })) }, (o) =>
        gradeFindings(o.items, c.expect),
      );
});

const identityItems = IDENTITY_CASES.map((c) => {
  const mc = c.merchantCenter;
  const facts: WorkerOutputs["compare_identity"]["facts"] = [];
  const conflicts: WorkerOutputs["compare_identity"]["conflicts"] = [];
  for (const k of c.expect.conflicts) {
    const at = k.quotes.map((quote) => {
      const url = c.pages.find((p) => normalize(p.text).includes(normalize(quote)))?.url ?? "";
      return facts.push({ field: k.field, value: quote, url, quote }) - 1;
    });
    conflicts.push({ field: k.field, fact: at[0] ?? 0, with: at[1] ?? "merchant_center", why: "reference answer" });
  }
  return item(
    c,
    "compare_identity",
    { PAGES: c.pages, MERCHANT_CENTER: { name: mc.name ?? "", address: mc.address ?? "", phone: mc.phone ?? "", email: mc.email ?? "" } },
    { facts, conflicts },
    (o) => gradeConflicts(o, c.expect.conflicts),
  );
});

const draftItems = DRAFT_CASES.map((c) => item(c, "draft_policy", c.input, c.reference, (o) => gradeDraft(o, c.expect)));

const summaryItems = SUMMARY_CASES.map((c) =>
  item(
    c,
    "summarize_changes",
    { DIFF: c.diff },
    { lines: c.expect.map((checkId) => ({ checkId, text: `Fixed what ${checkId} found.` })) },
    (o) => gradeLines(o, c.expect),
  ),
);

export const EVAL_ITEMS: EvalItem[] = [
  ...noticeItems,
  ...productItems,
  ...termItems,
  ...findItems,
  ...identityItems,
  ...draftItems,
  ...summaryItems,
];
