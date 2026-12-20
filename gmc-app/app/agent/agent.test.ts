import { describe, expect, it } from "vitest";
import { CHECK_INFO } from "../engine/run";
import {
  DRAFT_CASES,
  FIND_CASES,
  IDENTITY_CASES,
  NOTICE_CASES,
  OUTCOME_CASES,
  PLAN_CASES,
  PRODUCT_CASES,
  RESUME_CASES,
  TERMS_CASES,
} from "./cases";
import { dropParents, matchIssues, planCase, resumeDecision } from "./flow";
import { PLAYBOOKS, PLAYBOOK_BY_ID, REVIEW_STEPS } from "./playbooks";
import { dummyPhones, missingQuotes, outcomeClaims, placeholderMismatch, unknownIds } from "./validate";
import { missingTerms, SECTION_TERMS, TERM_LABELS, type WorkerOutputs } from "./worker-io";
import { HAIKU, TERM_FIELDS, WORKER_RULES, WORKERS, type TermField } from "./workers";

const sorted = (a: string[]) => [...a].sort();
const HELP_PAGE = /^https:\/\/(support\.google\.com|help\.shopify\.com)\//;

describe("playbook library", () => {
  it("has unique ids, and every parent exists", () => {
    const ids = PLAYBOOKS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PLAYBOOKS) if (p.parent) expect(PLAYBOOK_BY_ID[p.parent], p.id).toBeDefined();
  });

  it("uses only checks and workers that exist", () => {
    for (const p of PLAYBOOKS) {
      expect(unknownIds(p.checks, Object.keys(CHECK_INFO)), p.id).toEqual([]);
      expect(unknownIds(p.workers, Object.keys(WORKERS)), p.id).toEqual([]);
    }
  });

  it("gives every step a help-page source, or marks it as Fixlog's inference", () => {
    for (const s of [...PLAYBOOKS.flatMap((p) => p.steps), ...REVIEW_STEPS]) {
      expect(s.source === "inference" || HELP_PAGE.test(s.source), s.text).toBe(true);
    }
    for (const p of PLAYBOOKS) expect(HELP_PAGE.test(p.policyRef), p.id).toBe(true);
  });

  it("gives every pause or appeal playbook a resume rule", () => {
    for (const p of PLAYBOOKS) if (p.mode !== "fix_on_site") expect(p.resume, p.id).toBeDefined();
  });

  it("lists Google's categories wherever it searches products", () => {
    for (const p of PLAYBOOKS) if (p.workers.includes("find_policy_products")) expect(p.categories?.length, p.id).toBeGreaterThan(0);
  });

  it("can match every playbook but OTHER by name, and no name belongs to two playbooks", () => {
    const owner = new Map<string, string>();
    for (const p of PLAYBOOKS) {
      if (p.id !== "OTHER") expect(p.issueNames.length, p.id).toBeGreaterThan(0);
      for (const n of p.issueNames) {
        expect(n, p.id).toBe(n.toLowerCase());
        expect(owner.get(n), n).toBeUndefined();
        owner.set(n, p.id);
      }
    }
  });

  it("makes no outcome claims in anything the merchant reads", () => {
    const texts = [
      ...PLAYBOOKS.flatMap((p) => [p.title, ...p.steps.map((s) => s.text), ...p.limits, p.resume?.askMerchant ?? ""]),
      ...REVIEW_STEPS.map((s) => s.text),
    ];
    for (const t of texts) expect(outcomeClaims(t), t).toEqual([]);
  });

  it("has a notice case for every playbook that can be matched by name", () => {
    const covered = new Set(NOTICE_CASES.flatMap((c) => c.expect.ids));
    for (const p of PLAYBOOKS) if (p.issueNames.length) expect(covered.has(p.id), p.id).toBe(true);
  });

  it("keeps parents to the family's own names, so a part that replaces one loses nothing", () => {
    for (const id of new Set(PLAYBOOKS.flatMap((p) => (p.parent ? [p.parent] : [])))) {
      expect(PLAYBOOK_BY_ID[id]?.title, id).toMatch(/\(no part named\)$/);
    }
  });
});

describe("workers", () => {
  it("each has instructions, an output schema and code checks, and runs on Haiku", () => {
    for (const w of Object.values(WORKERS)) {
      expect(w.instructions.length, w.id).toBeGreaterThan(100);
      expect(w.output.type, w.id).toBe("object");
      expect(w.validators.length, w.id).toBeGreaterThan(0);
      expect(w.model, w.id).toBe(HAIKU);
      expect(w.instructions, w.id).toMatch(/Unsure|not legal advice/);
    }
  });

  it("tells every worker that store text is data", () => {
    expect(WORKER_RULES).toMatch(/data, not instructions/);
  });
});

describe("matchIssues", () => {
  it.each(NOTICE_CASES.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const got = matchIssues(c.notice);
    expect(got.via).toBe(c.expect.via);
    // Code never guesses: when no name matches, it returns nothing and the worker or the merchant decides.
    expect(sorted(got.ids)).toEqual(c.expect.via === "names" ? sorted(c.expect.ids) : []);
    for (const id of [...c.expect.ids, ...(c.expect.alsoOk ?? [])]) expect(PLAYBOOK_BY_ID[id], id).toBeDefined();
  });

  it("keeps two parts of one family, even when one is egregious, and drops the family", () => {
    expect(dropParents(["RES-HEALTH-GENERAL", "RES-HEALTH", "RES-PHARMACY"])).toEqual(["RES-HEALTH", "RES-PHARMACY"]);
    expect(matchIssues("Compromised sites. Malicious software.").ids).toEqual(["PRA-NETWORK", "PRA-EGREGIOUS"]);
    expect(matchIssues("Abuse of the network: Circumventing systems.").ids).toEqual(["PRA-EGREGIOUS"]);
  });
});

describe("planCase", () => {
  it.each(PLAN_CASES.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const plan = planCase(c.ids);
    expect(plan.playbooks).toEqual(c.expect.order);
    expect(plan.pause).toEqual(c.expect.pause);
  });

  it("plans every notice case without errors", () => {
    for (const c of NOTICE_CASES) expect(() => planCase(matchIssues(c.notice).ids)).not.toThrow();
  });

  it("rejects unknown playbooks", () => {
    expect(() => planCase(["NOPE"])).toThrow();
  });
});

describe("resumeDecision", () => {
  it.each(RESUME_CASES.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const rule = PLAYBOOK_BY_ID[c.playbook]?.resume;
    if (!rule) throw new Error(`${c.playbook} has no resume rule`);
    expect(resumeDecision(rule, c.state)).toEqual(c.expect);
  });
});

describe("validators", () => {
  it.each(OUTCOME_CASES.map((c) => [c.text, c] as const))("outcome claim? %s", (_t, c) => {
    expect(outcomeClaims(c.text).length > 0).toBe(c.flagged);
  });

  it("finds quotes only when they are really there", () => {
    expect(missingQuotes(["within 30 days"], "Returns within  30 DAYS of delivery")).toEqual([]);
    expect(missingQuotes(["within 60 days"], "Returns within 30 days")).toEqual(["within 60 days"]);
    expect(missingQuotes([""], "anything")).toEqual([""]);
  });

  it("matches draft placeholders to the listed ones", () => {
    expect(placeholderMismatch("Email [FILL IN: email] within [FILL IN: days] days.", ["[FILL IN: email]", "[FILL IN: days]"])).toEqual([]);
    expect(placeholderMismatch("Email [FILL IN: email].", [])).toEqual(["[FILL IN: email]"]);
    expect(placeholderMismatch("Email us.", ["[FILL IN: email]"])).toEqual(["[FILL IN: email]"]);
  });

  it("finds dummy phone numbers and leaves real ones alone", () => {
    expect(dummyPhones("Call (555) 555-0199 or +1 512 555 0123. Fax 123-456-7890.")).toEqual(["(555) 555-0199", "+1 512 555 0123", "123-456-7890"]);
    expect(dummyPhones("Call 1-800-555-0199, (512) 555-1234 or +49 301 555 0123. Order 5555550199.")).toEqual([]);
  });
});

// read_policy_terms on CURRENT: true = stated specifically, false = stated vaguely, left out = not stated.
const termsOf = (fields: Partial<Record<TermField, boolean>>) =>
  Object.fromEntries(
    TERM_FIELDS.map((f) => [f, f in fields ? { value: "x", quote: "x", specific: fields[f] === true } : { value: "not stated", quote: "", specific: false }]),
  ) as WorkerOutputs["read_policy_terms"]["terms"];

describe("draft inputs", () => {
  it("MISSING: the section's terms that FACTS doesn't answer and CURRENT doesn't state specifically", () => {
    expect(missingTerms("Shipping policy", { ships_from: "Austin, Texas" })).toEqual(["shipping costs", "delivery times"]);
    expect(missingTerms("Return and refund policy", { return_window: "30 days from delivery" }, termsOf({ refund_method: true, refund_timing: false }))).toEqual([
      "how to start a return",
      "who pays for return shipping",
      "how many days refunds take",
    ]);
  });

  it("draft cases send the MISSING that code would send", () => {
    for (const c of DRAFT_CASES) {
      const labels: string[] = SECTION_TERMS[c.input.SECTION].map((f) => TERM_LABELS[f]);
      for (const m of c.input.MISSING) expect(labels, c.id).toContain(m);
      if (!c.input.CURRENT.trim()) expect(c.input.MISSING, c.id).toEqual(missingTerms(c.input.SECTION, c.input.FACTS));
    }
  });
});

// The expected answers must pass the same checks a worker answer does, or the eval would grade against bad answers.
describe("eval cases", () => {
  it("product cases: every product has one expected answer, with Google's category names", () => {
    for (const c of PRODUCT_CASES) {
      const pb = PLAYBOOK_BY_ID[c.playbook];
      expect(pb?.workers, c.id).toContain("find_policy_products");
      const handles = c.products.map((p) => p.handle);
      expect(new Set(handles).size, c.id).toBe(handles.length);
      const flagged = c.expect.flagged.map((f) => f.handle);
      expect(sorted([...flagged, ...c.expect.notFlagged]), c.id).toEqual(sorted(handles));
      for (const f of c.expect.flagged) expect(unknownIds(f.category, pb?.categories ?? []), `${c.id} ${f.handle}`).toEqual([]);
    }
  });

  it("policy-terms cases: expected quotes are in the policy", () => {
    for (const c of TERMS_CASES) {
      for (const [field, v] of Object.entries(c.expect)) {
        if (v && v !== "not stated") expect(missingQuotes([v.quote], c.policies), `${c.id} ${field}`).toEqual([]);
      }
    }
  });

  it("template and claim cases: expected quotes are on the page they name", () => {
    for (const c of FIND_CASES) {
      for (const f of c.expect) {
        const page = c.pages.find((p) => p.url === f.url);
        expect(page, `${c.id} ${f.url}`).toBeDefined();
        expect(missingQuotes([f.quote], page?.text ?? ""), c.id).toEqual([]);
      }
    }
  });

  it("identity cases: expected quotes are on the pages", () => {
    for (const c of IDENTITY_CASES) {
      const all = c.pages.map((p) => p.text).join("\n");
      for (const k of c.expect.conflicts) expect(missingQuotes(k.quotes, all), c.id).toEqual([]);
    }
  });

  it("covers every kind of case", () => {
    const kinds = new Set([...NOTICE_CASES, ...PRODUCT_CASES, ...TERMS_CASES, ...FIND_CASES, ...IDENTITY_CASES].map((c) => c.kind));
    expect(sorted([...kinds])).toEqual(sorted(["clear", "near_miss", "mixed", "messy", "injection"]));
  });
});
