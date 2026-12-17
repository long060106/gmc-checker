# Fixlog agent: playbooks, workflow and test cases

Code runs the workflow. Claude Haiku is a worker for narrow reading tasks, with fixed instructions. Code checks every worker answer before the merchant sees it. Nothing in this folder calls a model yet: it is the spec, the code that decides each step, and the test cases.

## Flow

1. **Intake**: the merchant pastes Google's notice, or picks the issue from a list.
2. **Match** (`matchIssues`): code looks for Google's issue names in the notice. If no name matches (another language, a typo, a paraphrase), the `classify_notice` worker reads it. If nothing was pasted, the merchant picks.
3. **Plan** (`planCase`): egregious issues first (`appeal_only`), then issues the merchant must act on (`pause_for_merchant`), then site fixes (`fix_on_site`).
4. **Pause and resume**: for products that must come off Google, Fixlog shows the steps and waits. When the merchant presses Continue, `resumeDecision` re-crawls the store to see whether the flagged products are gone. If Fixlog can't confirm the fix, it takes the merchant's answer and marks it unverified. A pause never ends the case, because Google needs every issue fixed before a review.
5. **Scan**: all engine checks run, then the playbooks' workers.
6. **Report**: every finding has its source (a check or an AI read), a quote, a Google link and where to fix it in Shopify.
7. **Review**: Fixlog re-scans and diffs the results. `summarize_changes` drafts the note for Google, and `REVIEW_STEPS` shows how to request the review.

## Workers (`workers.ts`)

- Each worker does one narrow job, with the same instructions on every call (so the prompt can be cached), and answers in JSON.
- Code checks each answer (`validate.ts`):
  - every quote exists word for word in the input;
  - every id comes from the lists the worker was given;
  - the text makes no outcome claims.
- If an answer fails, the worker retries once, then Sonnet gets the same task. If that also fails, the AI part is dropped and the merchant sees only the check results.

## Adding a playbook

- Every step needs a `source`: a Google or Shopify help URL, or `"inference"` when it is Fixlog's own advice.
- `pause_for_merchant` and `appeal_only` playbooks need a `resume` rule.
- Add at least one notice case to `cases.ts`, or the tests fail.

## Cases (`cases.ts`)

Cases come in five kinds: `clear`, `near_miss`, `mixed`, `messy` and `injection`.

`npm test` covers the code parts: the matcher, the plan, resume and the validators. The worker cases are the eval set for the next step, an eval runner that needs an API key. The tests also check that every expected answer passes the same validation as a worker answer.

## Not verified yet

- The bulk-action labels for sales channels in Shopify admin, and how long Google takes to drop products that were excluded from the channel.
- The five restricted-content playbooks (sexual content, alcohol, copyrights, gambling, trademarks) share one generic shape. Each one needs its policy's own rules.
- Issue names come from Google's policy pages. The wording in real notices may differ, and notices that don't match go to the worker.
