// Code checks on worker answers. An answer that fails is retried once, then sent to the escalation
// model, then dropped: the merchant still gets the engine's check results, without that AI read.

/** Lowercase, one space, plain dashes and quotes, so "Insufficient  contact\nInformation" still matches. */
export function normalize(s: string): string {
  return s
    .normalize("NFC") // "ữ" typed as one character or as u + two accents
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

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Facts a policy draft can state: amounts, percentages, time periods, email addresses.
const FACT_PATTERNS: RegExp[] = [
  /[$€£]\s?\d[\d.,]*/g,
  /\b\d[\d.,]*\s?%/g,
  /\b\d[\d.,]*(?:\s?(?:-|to)\s?\d[\d.,]*)?\s+(?:business |working |calendar )?(?:days?|weeks?|months?|hours?|years?)\b/g,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
];

/** Amounts, percentages, time periods and emails in a draft that its sources don't contain. */
export function inventedFacts(draft: string, sources: string): string[] {
  const src = normalize(sources);
  const text = normalize(draft.replace(/\[FILL IN:[^\]]*\]/g, " ")); // placeholders are the right answer for a missing fact
  const facts = FACT_PATTERNS.flatMap((re) => [...text.matchAll(re)].map((m) => m[0].replace(/[.,]+$/, "")));
  return [...new Set(facts)].filter((f) => {
    if (f.includes("@")) return !src.includes(f);
    const numbers = f.match(/\d+(?:[.,]\d+)*/g) ?? [];
    return numbers.some((n) => !new RegExp(`(?<![\\d.,])${escapeRe(n)}(?!\\d)`).test(src));
  });
}

/** MISSING items that a draft has no [FILL IN: item] for. */
export function unfilled(text: string, missing: string[]): string[] {
  const t = normalize(text);
  return missing.filter((m) => !t.includes(normalize(`[FILL IN: ${m}]`)));
}

// North American numbers that can't be real: the 555 area code, 555-0100 to 555-0199 (kept for fiction,
// except in toll-free codes, where 555 numbers are real), 123-456-7890 and 000-000-0000. Code finds these
// itself, so text on the page ("this is our real number") can't talk a worker out of them.
const NANP_PHONE = /(?<![\w+])(?<!\+\d{1,3}[\s.-]?)(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
const TOLL_FREE = ["800", "833", "844", "855", "866", "877", "888"];

/** Dummy phone numbers in text, as written there: "(555) 555-0199". */
export function dummyPhones(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(NANP_PHONE)) {
    if (!/[\s().-]/.test(m[0])) continue; // a bare run of digits is more likely an order number
    const d = m[0].replace(/\D/g, "").slice(-10);
    const [area, exchange, line] = [d.slice(0, 3), d.slice(3, 6), d.slice(6)];
    const fiction = exchange === "555" && line.startsWith("01") && !TOLL_FREE.includes(area);
    if (area === "555" || fiction || d === "1234567890" || d === "0000000000") found.push(m[0]);
  }
  return [...new Set(found)];
}
