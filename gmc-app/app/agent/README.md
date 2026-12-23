# Fixlog agent: playbooks, workflow and test cases

Code runs the workflow. Claude Haiku is a worker for narrow reading tasks, with fixed instructions. Code checks every worker answer before the merchant sees it. The app doesn't use this folder yet. For now it holds the spec, the code that decides each step, the worker caller and the eval.

## Flow

1. **Intake**: the merchant pastes Google's notice, or picks the issue from a list.
2. **Match** (`matchIssues`): code looks for Google's issue names in the notice. If no name matches (another language, a typo, a paraphrase), the `classify_notice` worker reads it. If nothing was pasted, the merchant picks.
3. **Plan** (`planCase`): egregious issues first (`appeal_only`), then issues the merchant must act on (`pause_for_merchant`), then site fixes (`fix_on_site`).
4. **Pause and resume**: for products that must come off Google, Fixlog shows the steps and waits. When the merchant presses Continue, `resumeDecision` re-crawls the store to see whether the flagged products are gone. If Fixlog can't confirm the fix, it takes the merchant's answer and marks it unverified. A pause never ends the case, because Google needs every issue fixed before a review.
5. **Scan**: all engine checks run, then the playbooks' workers.
6. **Report**: every finding has its source (a check or an AI read), a quote, a Google link and where to fix it in Shopify.
7. **Review**: Fixlog re-scans and diffs the results. `summarize_changes` drafts the note for Google, and `REVIEW_STEPS` shows how to request the review.

## Workers

- `workers.ts` holds each worker's instructions and JSON schema. Every call of a worker sends the same instructions.
- `worker-io.ts` builds the request and runs the code checks on the answer. The checks a worker gets are listed in its `validators`:
  - every quote is word for word in the input (for products: in the flagged product itself);
  - every id, handle, url and category comes from the input;
  - nothing predicts what Google will do;
  - a draft states no amount, time period or email that isn't in FACTS or CURRENT, and lists every `[FILL IN: ...]`;
  - a draft has a `[FILL IN: ...]` for every MISSING term. Code works MISSING out (`missingTerms`): the section's terms (`SECTION_TERMS`) that FACTS doesn't answer and CURRENT doesn't state specifically;
  - a template-text answer lists every dummy phone number that code finds on the pages (the 555 area code, 555-0100 to 555-0199, 123-456-7890), so a page can't talk the worker out of one.
- `run-worker.server.ts` makes the calls, in this order:
  1. Haiku, at effort `low`.
  2. If the answer fails the checks, one retry that shows Haiku what failed.
  3. Sonnet, at effort `medium`, with the API's server-side fallback in case Sonnet declines.
  4. If that also fails, `output` is null, and the merchant gets the check results without that AI read.
- Answers use structured outputs (`output_config.format`), so the JSON always matches the schema. The checks then test what the schema can't.

## Eval

`eval.ts` turns every worker case into a worker input, a grader and a reference answer. `npm test` runs each reference answer through its grader and the code checks, so a wrong expected answer fails there instead of grading the model against it.

```
npm run agent:eval                        # plan only: what would run and a rough cost, no API calls
npm run agent:eval -- --run               # calls Claude; a full run on Haiku costs a few cents
npm run agent:eval -- --run --worker find_policy_products --repeat 3
npm run agent:eval -- --run --hard        # only the cases marked hard
npm run agent:eval -- --run --model sonnet   # the same cases on Sonnet, to compare
npm run agent:eval -- --show P08          # the exact prompt for one case
```

- **Credentials**: sign in with `ant auth login`, or set `ANTHROPIC_API_KEY` in the environment or in `.env`. Only that key is read from `.env`.
- **Report**:
  - each case shows the path it took: first try, retry, escalated or dropped;
  - a table per worker and per kind of case, and a line for the hard cases;
  - the answers that passed the checks but were wrong, which are the ones that matter most;
  - the exact token count and cost.
- **Saved runs**: each run goes to `.agent-eval/<time>.json` (gitignored).
- **Exit code**: 1 if any case is wrong, so a later CI job can gate on it.
- **Caching**: the system prompts are around 400–500 tokens, just under the 512-token minimum for caching, so they don't cache yet. At Haiku prices that costs almost nothing.

## Adding a playbook

- Every step needs a `source`: a Google or Shopify help URL, or `"inference"` when it is Fixlog's own advice.
- `pause_for_merchant` and `appeal_only` playbooks need a `resume` rule.
- A playbook that others name as `parent` holds only the family's own names, with a title ending "(no part named)". Code drops the parent whenever one of its parts is found, so every part goes in a child (see `MIS-GENERAL`, `PRA-NETWORK-GENERAL`, `RES-HEALTH-GENERAL`).
- Add at least one notice case to `cases.ts`, or the tests fail.

## Cases (`cases.ts`)

Every case is one of five kinds: `clear`, `near_miss`, `mixed`, `messy` or `injection`.

Cases marked `hard: true` came after the first eval, where Haiku got 79 of 81 cases right through Claude Code subagents. They look for where the workers break: long inputs, other languages, matches by meaning only, and subtler injections. The report counts them on their own line. All names and data in the cases are made up, because the repository is public. X11, P15, C12 and D06 came after the fixes for that round, and test the same rules in other words. N59–N63 came with the split of the network and health playbooks into a family and its parts, and N64 with the pharmacy tie-break.

The matcher, plan, resume and validator cases run in `npm test`. The worker cases are the eval set: the eval sends them to Claude.

## Not verified yet

- The bulk-action labels for sales channels in Shopify admin, and how long Google takes to drop products that were excluded from the channel.
- The five restricted-content playbooks (sexual content, alcohol, copyrights, gambling, trademarks) share one generic shape. Each one needs its policy's own rules.
- The cases, hard ones included, are written by whoever writes the instructions, so they share the same blind spots. Real notices and store pages would test the workers better.
- The engine's placeholder checks (SITE-01, POL-02) don't look for dummy phone numbers. Only find_template_text's code check does, so a scan without the agent doesn't report them.
- `SECTION_TERMS` is Fixlog's own list. RET-02, which would check the refund terms on the live policy, isn't written yet.
- Issue names come from Google's policy pages. The wording in real notices may differ, and notices that don't match go to the worker.
- No eval run against the real API yet. `@anthropic-ai/sdk` is a dev dependency, so production (`npm ci --omit=dev`) doesn't install it. When the agent runs on the server, move it to `dependencies` and put the API key in Render's environment.
