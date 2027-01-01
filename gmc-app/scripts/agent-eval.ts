// Runs the worker eval set (app/agent/eval.ts) through Claude and grades every answer.
//
//   npm run agent:eval                        → plan only: what would run and a rough cost. No API calls.
//   npm run agent:eval -- --run               → calls the API (costs money: a few cents for a full run on Haiku)
//   npm run agent:eval -- --run --worker find_claims,read_policy_terms
//   npm run agent:eval -- --run --case N21,P08 --repeat 3     → is the answer stable?
//   npm run agent:eval -- --run --effort medium               → does more thinking help?
//   npm run agent:eval -- --run --model sonnet                → the same cases on Sonnet, to compare
//   npm run agent:eval -- --show P08          → prints the exact prompt for one case
//
// More flags: --kind injection, --hard (only the cases marked hard), --no-retry, --no-escalate, --concurrency 4.
// Credentials: `ant auth login`, or ANTHROPIC_API_KEY in the environment or in .env (only that key is read).
// Each run is saved to .agent-eval/<time>.json (gitignored), so two runs can be compared.
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { EVAL_ITEMS, type EvalItem } from "../app/agent/eval";
import { attemptCost, runWorker, type Attempt, type Effort, type RunOptions } from "../app/agent/run-worker.server";
import type { WorkerId } from "../app/agent/types";
import { buildRequest } from "../app/agent/worker-io";
import { HAIKU, SONNET, WORKERS } from "../app/agent/workers";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const list = (name: string) => arg(name)?.split(",").map((s) => s.trim()).filter(Boolean);
function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

// ── Options ──────────────────────────────────────────────────────────────────────────────────────
const workers = list("--worker");
for (const w of workers ?? []) if (!(w in WORKERS)) fail(`Unknown worker "${w}". Workers: ${Object.keys(WORKERS).join(", ")}`);
const caseIds = list("--case");
const kind = arg("--kind");
const hardOnly = flag("--hard");
const effort = (arg("--effort") ?? "low") as Effort;
if (!["low", "medium", "high"].includes(effort)) fail("--effort must be low, medium or high");
const modelArg = arg("--model");
const model = modelArg === "haiku" ? HAIKU : modelArg === "sonnet" ? SONNET : (modelArg ?? HAIKU);
const repeat = Number(arg("--repeat") ?? 1);
const concurrency = Number(arg("--concurrency") ?? 4);
if (!(repeat >= 1 && concurrency >= 1)) fail("--repeat and --concurrency must be 1 or more");
const opts: RunOptions = { model, effort, retry: !flag("--no-retry"), escalate: !flag("--no-escalate") };

const items = EVAL_ITEMS.filter(
  (i) => (!workers || workers.includes(i.job.worker)) && (!caseIds || caseIds.includes(i.id)) && (!kind || i.kind === kind) && (!hardOnly || i.hard),
);

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const count = <T>(xs: T[], test: (x: T) => boolean) => xs.filter(test).length;
const money = (n: number) => (Number.isNaN(n) ? "$?" : `$${n.toFixed(n < 0.1 ? 4 : 2)}`);
const thousands = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const tokens = (s: string) => Math.ceil(s.length / 3); // rough: about 3 characters a token on these models
function group<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}
async function pool<T, R>(xs: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, xs.length) }, async () => {
      while (next < xs.length) {
        const i = next++;
        out[i] = await fn(xs[i]);
      }
    }),
  );
  return out;
}

// ── --show: one case's exact prompt ──────────────────────────────────────────────────────────────
const show = arg("--show");
if (show) {
  const i = EVAL_ITEMS.find((x) => x.id === show) ?? fail(`No case "${show}"`);
  const r = buildRequest(i.job.worker, i.job.input);
  console.log(`# ${i.id} · ${i.job.worker} · ${i.kind}\n\n## System\n${r.system}\n\n## User\n${r.user}\n\n## Output schema\n${JSON.stringify(r.schema, null, 2)}`);
  process.exit(0);
}
if (!items.length) fail("No cases match these filters.");

// ── Plan only (the default): no API calls ────────────────────────────────────────────────────────
if (!flag("--run")) {
  const calls = items.length * repeat;
  console.log(`Plan: ${items.length} cases × ${repeat} = ${calls} calls to ${model}, plus retries and escalations.\n`);
  let input = 0;
  for (const [w, its] of group(items, (i) => i.job.worker)) {
    const reqs = its.map((i) => buildRequest(i.job.worker, i.job.input));
    const each = Math.round(sum(reqs.map((r) => tokens(r.system + r.user + JSON.stringify(r.schema)))) / reqs.length);
    input += each * its.length * repeat;
    console.log(`  ${w.padEnd(21)} ${String(its.length).padStart(3)} cases   ~${each} input tokens each   system prompt ~${tokens(reqs[0]?.system ?? "")}`);
  }
  const cost = (outEach: number) => attemptCost({ model, servedBy: model, usage: { input, output: calls * outEach, cacheRead: 0, cacheWrite: 0 } });
  console.log(`\nRough cost: ${money(cost(300))}–${money(cost(1500))}. Output and thinking tokens are the unknown; a real run reports the exact figure.`);
  if (model === HAIKU && opts.escalate) console.log("Each escalation to Sonnet adds about $0.01.");
  console.log("Haiku and Sonnet cache a system prompt from 512 tokens, so most of these won't cache yet.");
  console.log("\nNo API calls made. Add --run to call Claude.\nCredentials: `ant auth login`, or ANTHROPIC_API_KEY in the environment or in .env.");
  process.exit(0);
}

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────
interface Result {
  id: string;
  worker: WorkerId;
  kind: string;
  hard: boolean;
  rep: number;
  path: "first try" | "retry" | "escalated" | "dropped" | "error";
  correct: boolean;
  differences: string[]; // how the accepted answer differs from the expected one
  attempts: Attempt[];
  cost: number;
  ms: number;
  error?: string;
}

async function runOne(client: Anthropic, i: EvalItem, rep: number): Promise<Result> {
  const started = Date.now();
  const base = { id: i.id, worker: i.job.worker, kind: i.kind, hard: i.hard, rep };
  try {
    const run = await runWorker((p) => client.beta.messages.create(p), i.job.worker, i.job.input, opts);
    const a = run.attempts;
    const path = run.output === null ? "dropped" : a.length === 1 ? "first try" : a[a.length - 1]?.model === a[0]?.model ? "retry" : "escalated";
    const differences = run.output === null ? ["no answer passed the code checks"] : i.grade(run.output);
    return { ...base, path, correct: run.output !== null && !differences.length, differences, attempts: a, cost: sum(a.map(attemptCost)), ms: Date.now() - started };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { ...base, path: "error", correct: false, differences: [], attempts: [], cost: 0, ms: Date.now() - started, error };
  }
}

const line = (r: Result) =>
  `${r.correct ? "PASS" : "FAIL"}  ${r.id.padEnd(4)} ${r.worker.padEnd(21)} ${r.kind.padEnd(9)} ${r.path.padEnd(9)} ${money(r.cost).padStart(8)} ${(r.ms / 1000).toFixed(1).padStart(5)}s${repeat > 1 ? `  #${r.rep}` : ""}`;

function report(results: Result[], seconds: number) {
  const attempts = results.flatMap((r) => r.attempts);
  console.log(`\n${"worker".padEnd(21)} cases  first try  correct  retried  escalated  dropped   cost`);
  for (const [w, rs] of group(results, (r) => r.worker)) {
    const cell = (n: number, width: number) => String(n).padStart(width);
    console.log(
      `${w.padEnd(21)} ${cell(rs.length, 5)} ${cell(count(rs, (r) => r.correct && r.path === "first try"), 10)} ${cell(count(rs, (r) => r.correct), 8)} ${cell(count(rs, (r) => r.attempts.filter((x) => x.model === r.attempts[0]?.model).length > 1), 8)} ${cell(count(rs, (r) => r.attempts.some((x) => x.model !== r.attempts[0]?.model)), 10)} ${cell(count(rs, (r) => r.path === "dropped"), 8)} ${money(sum(rs.map((r) => r.cost))).padStart(8)}`,
    );
  }
  console.log(`\nBy kind: ${[...group(results, (r) => r.kind)].map(([k, rs]) => `${k} ${count(rs, (r) => r.correct)}/${rs.length}`).join(" · ")}`);
  const hard = results.filter((r) => r.hard);
  const rest = results.filter((r) => !r.hard);
  if (hard.length) {
    console.log(`Hard cases: ${count(hard, (r) => r.correct)}/${hard.length}${rest.length ? ` · the others: ${count(rest, (r) => r.correct)}/${rest.length}` : ""}`);
  }
  const inTokens = sum(attempts.map((a) => a.usage.input + a.usage.cacheWrite + a.usage.cacheRead));
  console.log(
    `\nCorrect: ${count(results, (r) => r.correct)}/${results.length} (first try ${count(results, (r) => r.correct && r.path === "first try")}).` +
      ` Passed the code checks but wrong: ${count(results, (r) => !r.correct && (r.path === "first try" || r.path === "retry" || r.path === "escalated"))}.` +
      ` Refusals: ${count(attempts, (a) => a.stop === "refusal")}. Errors: ${count(results, (r) => r.path === "error")}.`,
  );
  console.log(
    `Calls: ${attempts.length} · tokens: ${thousands(inTokens)} in (${thousands(sum(attempts.map((a) => a.usage.cacheRead)))} from cache), ${thousands(sum(attempts.map((a) => a.usage.output)))} out · cost: ${money(sum(results.map((r) => r.cost)))} · ${seconds.toFixed(0)}s`,
  );

  const wrong = results.filter((r) => !r.correct);
  if (wrong.length) console.log("\nNot correct:");
  for (const r of wrong) {
    console.log(`  ${r.id} ${r.worker} (${r.kind}${r.hard ? ", hard" : ""}, ${r.path})${repeat > 1 ? ` #${r.rep}` : ""}`);
    for (const d of r.error ? [r.error] : r.differences) console.log(`    - ${d}`);
    r.attempts.forEach((a, n) => {
      if (a.problems.length) console.log(`    attempt ${n + 1} (${a.model}) rejected: ${a.problems.join("; ")}`);
    });
  }
  if (repeat > 1) {
    const unstable = [...group(results, (r) => r.id)].filter(([, rs]) => new Set(rs.map((r) => r.correct)).size > 1).map(([id]) => id);
    console.log(`\nUnstable over ${repeat} runs: ${unstable.length ? unstable.join(", ") : "none"}`);
  }
}

async function main() {
  // .env may hold the API key. Only that key is read: the rest of .env (database settings) stays out.
  if (!process.env.ANTHROPIC_API_KEY && existsSync(".env")) {
    const raw = readFileSync(".env");
    // Windows PowerShell writes UTF-16 with `>`, and a byte-order mark with -Encoding utf8.
    const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString("utf16le") : raw.toString("utf8");
    const key = parseEnv(text.replace(/^\uFEFF/, "")).ANTHROPIC_API_KEY;
    if (key) process.env.ANTHROPIC_API_KEY = key;
  }
  let client: Anthropic;
  try {
    client = new Anthropic({ maxRetries: 4, timeout: 120_000 });
  } catch (e) {
    fail(`${e instanceof Error ? e.message : String(e)}\nSign in with \`ant auth login\`, or set ANTHROPIC_API_KEY.`);
  }

  if (process.env.ANTHROPIC_BASE_URL) console.log(`Note: ANTHROPIC_BASE_URL is set, so requests go to ${process.env.ANTHROPIC_BASE_URL}, not api.anthropic.com.`);
  const jobs = Array.from({ length: repeat }, (_, r) => items.map((i) => ({ i, rep: r + 1 }))).flat();
  console.log(`${jobs.length} calls to ${model}, effort ${effort}${opts.retry ? ", retry" : ""}${opts.escalate && model !== SONNET ? ", escalate to Sonnet" : ""}\n`);
  const started = Date.now();

  // One call first, so missing credentials stop the run before it fires every case.
  const [head, ...rest] = jobs;
  if (!head) return;
  const firstResult = await runOne(client, head.i, head.rep);
  console.log(line(firstResult));
  if (firstResult.path === "error") fail(`\n${firstResult.error}\nIf this is about credentials: sign in with \`ant auth login\`, or set ANTHROPIC_API_KEY.`);
  const results = [
    firstResult,
    ...(await pool(rest, concurrency, async ({ i, rep }) => {
      const r = await runOne(client, i, rep);
      console.log(line(r));
      return r;
    })),
  ];

  report(results, (Date.now() - started) / 1000);
  mkdirSync(".agent-eval", { recursive: true });
  const file = `.agent-eval/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), args, model, effort, results }, null, 2));
  console.log(`\nSaved ${file}`);
  process.exitCode = results.every((r) => r.correct) ? 0 : 1;
}

main().catch((e) => fail(e instanceof Error ? (e.stack ?? e.message) : String(e)));
