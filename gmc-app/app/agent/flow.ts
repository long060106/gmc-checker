// The case workflow, in code. Haiku reads; these functions decide what happens next.
//   notice → matchIssues → planCase → [pause ↔ resumeDecision] → full scan + workers → report → review
import { PLAYBOOKS, PLAYBOOK_BY_ID } from "./playbooks";
import type { Playbook, PlaybookMode, ResumeRule, WorkerId } from "./types";
import { normalize } from "./validate";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// One whole-word pattern per issue name, built once.
const NAME_PATTERNS = PLAYBOOKS.flatMap((pb) =>
  pb.issueNames.map((name) => ({ id: pb.id, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(normalize(name))}(?![\\p{L}\\p{N}])`, "gu") })),
);

export interface IssueMatch {
  ids: string[];
  // names: code found Google's issue names in the notice.
  // worker: there is text but no known name (another language, a typo, a paraphrase): classify_notice reads it.
  // ask: nothing pasted; the merchant picks the issue from the list.
  via: "names" | "worker" | "ask";
}

export function matchIssues(notice: string): IssueMatch {
  const text = normalize(notice);
  if (!text) return { ids: [], via: "ask" };
  const hits: Array<{ id: string; start: number; end: number }> = [];
  for (const { id, re } of NAME_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      hits.push({ id, start, end: start + m[0].length });
    }
  }
  // A name inside a longer name of another playbook doesn't count on its own.
  const kept = hits.filter(
    (h) => !hits.some((o) => o.id !== h.id && o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start),
  );
  kept.sort((a, b) => a.start - b.start);
  const found = [...new Set(kept.map((h) => h.id))];
  // A part replaces its broader parent ("Misrepresentation: Unreliable claims" → MIS-CLAIMS only).
  const ids = found.filter((id) => !found.some((other) => PLAYBOOK_BY_ID[other]?.parent === id));
  return ids.length ? { ids, via: "names" } : { ids: [], via: "worker" };
}

// Egregious issues first (the merchant should know before spending time), then merchant actions, then site fixes.
const MODE_ORDER: Record<PlaybookMode, number> = { appeal_only: 0, pause_for_merchant: 1, fix_on_site: 2 };

export interface CasePlan {
  playbooks: string[]; // in the order Fixlog works through them
  pause: string[]; // playbooks the merchant acts on before Fixlog continues, in order
  checks: string[]; // the checks that matter most across all playbooks (the full scan still runs)
  workers: WorkerId[];
}

// Google needs every issue fixed before a review, so a pause never ends the case: after it, the plan continues.
export function planCase(ids: string[]): CasePlan {
  const list: Playbook[] = [...new Set(ids.length ? ids : ["OTHER"])].map((id) => {
    const pb = PLAYBOOK_BY_ID[id];
    if (!pb) throw new Error(`Unknown playbook: ${id}`);
    return pb;
  });
  const ordered = list
    .map((pb, i) => ({ pb, i }))
    .sort((a, b) => MODE_ORDER[a.pb.mode] - MODE_ORDER[b.pb.mode] || a.i - b.i)
    .map(({ pb }) => pb);
  return {
    playbooks: ordered.map((pb) => pb.id),
    pause: ordered.filter((pb) => pb.mode !== "fix_on_site").map((pb) => pb.id),
    checks: [...new Set(ordered.flatMap((pb) => pb.checks))],
    workers: [...new Set(ordered.flatMap((pb) => pb.workers))],
  };
}

export type ResumeNext = "continue" | "continue_unverified" | "still_paused";

export interface ResumeState {
  flagged: string[]; // product handles Fixlog flagged before the pause
  stillVisible: string[]; // of those, the ones still on the public store after a fresh crawl
  merchantConfirmed: boolean; // the merchant said yes to the playbook's askMerchant question
}

// What happens when the merchant presses Continue on a paused playbook.
// continue = Fixlog confirmed the fix itself. continue_unverified = on the merchant's word, and the report says so.
export function resumeDecision(rule: ResumeRule, s: ResumeState): { next: ResumeNext; waitingOn: string[] } {
  if (rule.autoCheck === "flagged_products_gone" && s.flagged.length) {
    const still = s.flagged.filter((h) => s.stillVisible.includes(h));
    if (!still.length) return { next: "continue", waitingOn: [] };
    // A product taken off the Google & YouTube channel stays on the store, and Fixlog can't see channel settings.
    return s.merchantConfirmed ? { next: "continue_unverified", waitingOn: [] } : { next: "still_paused", waitingOn: still };
  }
  // Nothing Fixlog can check by itself, or it flagged nothing and may have missed products.
  return s.merchantConfirmed ? { next: "continue_unverified", waitingOn: [] } : { next: "still_paused", waitingOn: [] };
}
