// Code checks on worker answers. An answer that fails is retried once, then sent to the escalation
// model, then dropped: the merchant still gets the engine's check results, without that AI read.

/** Lowercase, one space, plain dashes and quotes, so "Insufficient  contact\nInformation" still matches. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Quotes that don't appear word for word in the source. An empty quote counts as missing. */
export function missingQuotes(quotes: string[], source: string): string[] {
  const src = normalize(source);
  return quotes.filter((q) => {
    const n = normalize(q);
    return !n || !src.includes(n);
  });
}

/** Values that aren't in the allowed list (playbook ids, product handles, page urls, categories). */
export function unknownIds(values: string[], allowed: string[]): string[] {
  const ok = new Set(allowed);
  return values.filter((v) => !ok.has(v));
}

// Wording that predicts or promises an outcome Fixlog doesn't control. Fixlog never says these.
const OUTCOME_CLAIMS: RegExp[] = [
  /\b(?:will|would|should|going to)\b[^.!?]{0,30}\b(?:be |get |been )?(?:reinstated|approved|unsuspended)\b/i,
  /\bguarantee[sd]?\b[^.!?]{0,40}\b(?:reinstat|approv|review|unsuspend|pass)/i,
  /\b(?:reinstat\w*|approv\w*|review\w*|unsuspend\w*)\b[^.!?]{0,40}\bguarantee[sd]?\b/i,
  /\b(?:approval|reinstatement|success|pass(?:ing)?)\s+(?:chance|odds|rate|probability|likelihood)\b/i,
  /\bchances?\s+(?:of|for)\s+(?:approval|reinstatement|success|passing)\b/i,
  /\breadiness\s+score\b/i,
  /\bready\s+(?:to|for)\s+(?:submit|submission|review|appeal)\b/i,
  /\b(?:will|would)\s+pass\b/i,
  /\b\d{1,3}\s?%\s+(?:chance|likely|probability|sure)\b/i,
];

/** Outcome claims in text Fixlog shows the merchant (reports, summaries, playbook steps). */
export function outcomeClaims(text: string): string[] {
  const t = normalize(text);
  return OUTCOME_CLAIMS.flatMap((re) => {
    const m = t.match(re);
    return m ? [m[0]] : [];
  });
}

/** [FILL IN: ...] placeholders in a draft that the worker didn't list, and listed ones that aren't in the draft. */
export function placeholderMismatch(text: string, listed: string[]): string[] {
  const found = [...text.matchAll(/\[FILL IN:[^\]]*\]/g)].map((m) => m[0]);
  return [...found.filter((f) => !listed.includes(f)), ...listed.filter((l) => !found.includes(l))];
}
