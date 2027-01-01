// Types for the Fixlog agent.
// Design: code runs the workflow (flow.ts). Claude Haiku is a worker for narrow reading tasks with
// fixed instructions (workers.ts). Code checks every worker answer (validate.ts) before the merchant
// sees it. Like app/engine, nothing in app/agent touches the network, so all of it runs in unit tests.

/** What happens after Fixlog matches an issue. */
export type PlaybookMode =
  | "fix_on_site" // the fix is on the store (pages, policies, prices), and Fixlog can check it
  | "pause_for_merchant" // the merchant acts first (takes products off Google, meets a policy's rules); Fixlog re-checks, then continues
  | "appeal_only"; // egregious: Google suspends without warning and fixes alone may not be enough; appeal only if Google is wrong

export type WorkerId =
  | "classify_notice"
  | "find_policy_products"
  | "read_policy_terms"
  | "compare_identity"
  | "find_claims"
  | "find_template_text"
  | "draft_policy"
  | "summarize_changes";

export type ValidatorId =
  | "quotes_exist"
  | "ids_known"
  | "no_outcome_claims"
  | "placeholders_listed"
  | "facts_from_input"
  | "missing_filled" // a draft has a [FILL IN: ...] for every MISSING term
  | "dummy_phones_listed"; // template text lists every dummy phone number code finds

export interface Step {
  text: string; // what the merchant does, in plain English
  where?: string; // the Shopify admin or Merchant Center path, when there is one
  source: string; // the help page this step comes from, or "inference" for Fixlog's own advice
}

export interface ResumeRule {
  // What Fixlog checks by itself when the merchant presses Continue.
  // flagged_products_gone: the products Fixlog flagged are no longer on the public store.
  autoCheck: "flagged_products_gone" | "none";
  askMerchant: string; // asked when Fixlog can't confirm the fix by itself
}

export interface Playbook {
  id: string;
  title: string;
  family: "misrepresentation" | "prohibited" | "restricted" | "practices" | "site" | "other";
  // A broader playbook this one replaces when both match ("Misrepresentation: Unreliable claims"). A parent holds only the
  // family's own names, with a title ending "(no part named)", so dropping it never loses a part the notice named.
  parent?: string;
  issueNames: string[]; // how Google names the issue, lowercase; matched as whole words in the notice
  policyRef: string; // Google's page for the policy
  egregious: boolean | "some" | "unverified"; // as Google's policy page states it; "some" = only some parts
  mode: PlaybookMode;
  checks: string[]; // engine check IDs that matter most here (the full scan still runs)
  workers: WorkerId[];
  categories?: string[]; // the policy's parts as Google names them, for find_policy_products
  steps: Step[];
  resume?: ResumeRule; // required unless mode is fix_on_site
  limits: string[]; // what Fixlog can't see or do for this issue, shown to the merchant
}

export interface WorkerTask {
  id: WorkerId;
  model: string;
  escalateTo: string; // used only after an answer fails the checks twice
  input: string[]; // the slots code fills
  instructions: string; // the same text on every call, so it can be cached
  output: Record<string, unknown>; // JSON schema for the structured answer
  validators: ValidatorId[];
}

/** Kinds of test case. Every worker and the matcher need all of them, not just easy ones. */
export type CaseKind = "clear" | "near_miss" | "mixed" | "messy" | "injection";
